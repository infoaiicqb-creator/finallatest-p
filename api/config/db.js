import { EventEmitter } from 'events';
import {
  getFirebaseStatus,
  getFirestore,
  syncDocToFirestore,
  updateDocInFirestore,
  deleteDocFromFirestore,
  syncCollectionToFirestore,
  fetchCollectionFromFirestore,
  incrementCounterInFirestore,
} from './firebase.js';

// Pure Firestore-backed ephemeral in-memory cache (NO runtime JSON file reads/writes)
const cache = {};
const firestoreHydratedAt = {};
const inFlightHydrations = new Map();
const pendingLocalMutations = {};
const pendingFirestoreWrites = new Set();
const perDocWriteChains = new Map();

function enqueueDocFirestoreWrite(name, docId, taskFn) {
  const key = `${name}:${String(docId)}`;
  const prev = perDocWriteChains.get(key) || Promise.resolve();
  const next = prev.then(taskFn, taskFn);
  perDocWriteChains.set(key, next.catch(() => {}));
  next.finally(() => {
    if (perDocWriteChains.get(key) === next) {
      perDocWriteChains.delete(key);
    }
  });
  trackFirestoreWrite(next);
  return next;
}

export const realtimeEvents = new EventEmitter();
realtimeEvents.setMaxListeners(200);
const collectionVersions = {};
let versionPushTimer = null;

export function notifyCollectionChange(name, op = 'upsert', id = null) {
  if (!name) return;
  const now = Date.now();
  const prev = Number(collectionVersions[name] || 0);
  const nextVersion = now > prev ? now : prev + 1;
  collectionVersions[name] = nextVersion;
  realtimeEvents.emit('change', {
    collection: name,
    op,
    id: id ? String(id) : null,
    version: nextVersion,
    at: new Date(now).toISOString(),
  });

  // Persist lightweight cross-instance sync versions doc to Firestore (debounced, never blocks mutations)
  if (name !== '_system_health' && process.env.NODE_ENV !== 'test') {
    const fbStatus = getFirebaseStatus();
    if (fbStatus.isConnected) {
      if (versionPushTimer) clearTimeout(versionPushTimer);
      versionPushTimer = setTimeout(() => {
        versionPushTimer = null;
        try {
          const fsDb = getFirestore();
          if (fsDb) {
            fsDb
              .collection('_system_health')
              .doc('realtime_sync')
              .set({ versions: { ...collectionVersions }, updatedAt: new Date().toISOString() }, { merge: true })
              .catch(() => {});
          }
        } catch (_) {}
      }, 150);
    }
  }
}

export function getLocalCollectionVersions() {
  return { ...collectionVersions };
}

export async function getGlobalCollectionVersions() {
  const merged = { ...collectionVersions };
  try {
    const fsDb = getFirestore();
    if (fsDb && getFirebaseStatus().isConnected) {
      const snap = await Promise.race([
        fsDb.collection('_system_health').doc('realtime_sync').get(),
        new Promise((resolve) => setTimeout(() => resolve(null), 1500)),
      ]);
      if (snap && snap.exists) {
        const remote = snap.data()?.versions || {};
        for (const [k, v] of Object.entries(remote)) {
          const num = Number(v || 0);
          if (num > Number(merged[k] || 0)) {
            merged[k] = num;
          }
        }
      }
    }
  } catch (_) {}
  return merged;
}

function trackFirestoreWrite(promise) {
  if (!promise || typeof promise.then !== 'function') return;
  const wrapped = Promise.resolve(promise)
    .then((res) => ({ ok: res !== false }))
    .catch(() => ({ ok: false }))
    .finally(() => {
      pendingFirestoreWrites.delete(wrapped);
    });
  pendingFirestoreWrites.add(wrapped);
}

const CATALOG_COLLECTIONS = new Set([
  'certifications',
  'certification_domains',
  'certification_levels',
  'examLevels',
  'exams',
  'questions',
  'systemSettings',
  'announcements',
  'faqs',
  'events',
  'careers',
  'resources',
  'learningMaterials',
  'pricingPlans',
  'memberships',
  'trainingPartners',
  'blogPosts',
  'syllabi',
]);

function rollbackLocalDoc(name, id) {
  if (!name || !id) return;
  const idStr = String(id);
  const mutMap = pendingLocalMutations[name];
  if (mutMap) {
    mutMap.delete(idStr);
  }
  const list = loadCollection(name);
  const filtered = list.filter(
    item => item && String(item.id || '') !== idStr && String(item._id || '') !== idStr && String(item._firestoreDocId || '') !== idStr
  );
  if (filtered.length !== list.length) {
    saveCollection(name, filtered);
  }
  delete firestoreHydratedAt[name];
}

function clearPendingUpsert(name, id) {
  if (!name || !id) return;
  const mutMap = pendingLocalMutations[name];
  if (!mutMap) return;
  const entry = mutMap.get(String(id));
  if (entry && entry.op !== 'delete') {
    mutMap.delete(String(id));
  }
}

function trackLocalMutation(name, id, op, doc = null) {
  if (!name || !id) return;
  if (!pendingLocalMutations[name]) pendingLocalMutations[name] = new Map();
  pendingLocalMutations[name].set(String(id), {
    op,
    doc,
    mutatedAt: Date.now(),
    expiresAt: Date.now() + 15000,
  });
  // Refresh local hydration freshness when local mutations occur via this container
  firestoreHydratedAt[name] = Date.now();
}

function mergeHydratedWithLocalMutations(name, remoteDocs) {
  const byId = new Map();
  for (const r of remoteDocs) {
    if (!r || !r.id) continue;
    byId.set(String(r._firestoreDocId || r.id), r);
  }

  // Firestore remoteDocs is the single source of truth.
  // Only re-apply verified in-flight local mutations for read-your-own-writes continuity within their short TTL.
  const mutMap = pendingLocalMutations[name];
  if (mutMap && mutMap.size > 0) {
    const now = Date.now();
    for (const [idKey, mut] of mutMap.entries()) {
      if (mut.expiresAt < now) {
        mutMap.delete(idKey);
        continue;
      }
      if (mut.op === 'delete') {
        byId.delete(idKey);
      } else if (mut.doc) {
        byId.set(idKey, mut.doc);
      }
    }
  }

  return Array.from(byId.values());
}

export const ALL_DB_COLLECTIONS = [
  'users',
  'candidates',
  'certifications',
  'certification_domains',
  'certification_levels',
  'certification_audit_logs',
  'examLevels',
  'exams',
  'questions',
  'certificates',
  'certificateVerification',
  'examAttempts',
  'examSchedules',
  'examRegistrations',
  'examProctoringLogs',
  'identityVerifications',
  'examinations',
  'proctoring_sessions',
  'proctoring_events',
  'identity_verifications',
  'display_monitoring_events',
  'results',
  'examFeedback',
  'payments',
  'invoices',
  'refunds',
  'enrollments',
  'examEnrollments',
  'trainingPartners',
  'partnerInquiries',
  'memberships',
  'learningMaterials',
  'announcements',
  'supportTickets',
  'syllabi',
  'auditLogs',
  'systemSettings',
  'counters',
  'paymentWebhookEvents',
  'paymentIdempotency',
  'deletedAccounts',
  'pricingPlans',
  'careers',
  'careerApplications',
  'events',
  'eventRegistrations',
  'blogPosts',
  'resources',
  'faqs',
  'otpChallenges',
];

function loadCollection(collectionName) {
  if (!Array.isArray(cache[collectionName])) {
    cache[collectionName] = [];
  }
  return cache[collectionName];
}

function saveCollection(collectionName, data) {
  cache[collectionName] = Array.isArray(data) ? data : [];
}

export const db = {
  getCollection(name) {
    return [...loadCollection(name)];
  },

  getDoc(name, id) {
    const list = loadCollection(name);
    return list.find(item => item.id === id || item._id === id || item.uid === id || item.candidateId === id) || null;
  },

  find(name, predicate) {
    const list = loadCollection(name);
    return list.filter(predicate);
  },

  findOne(name, predicate) {
    const list = loadCollection(name);
    return list.find(predicate) || null;
  },

  setDoc(name, id, data) {
    const docData = this.hydrateDoc(name, id, {
      ...data,
      updatedAt: new Date().toISOString(),
    });
    if (name === 'payments') {
      console.log(`[PaymentWrite] op=setDoc id=${docData.id} source=${docData._writeSource || 'db.setDoc'} status=${docData.paymentStatus || docData.payment_status || ''} orderId=${docData.razorpayOrderId || ''} rzpPayId=${docData.razorpayPaymentId || ''}`);
    }
    trackLocalMutation(name, docData.id, 'upsert', docData);
    enqueueDocFirestoreWrite(name, docData.id, async () => {
      const ok = await syncDocToFirestore(name, docData.id, docData);
      if (ok) clearPendingUpsert(name, docData.id);
      return ok;
    });
    notifyCollectionChange(name, 'upsert', docData.id);
    return docData;
  },

  hydrateDoc(name, id, data) {
    const list = loadCollection(name);
    const resolvedId = id || data.id;
    const index = list.findIndex(item => item.id === resolvedId || item._id === resolvedId);
    const docData = { ...data, id: resolvedId };
    if (!docData.createdAt) {
      docData.createdAt = new Date().toISOString();
    }
    if (index >= 0) {
      list[index] = { ...list[index], ...docData };
    } else {
      list.push(docData);
    }
    saveCollection(name, list);
    return docData;
  },

  addDoc(name, data) {
    const list = loadCollection(name);
    const id = data.id || `${name}_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;

    const existingById = list.find(item => item && item.id === id);
    if (existingById && name !== 'certificates') {
      // Prevent duplicate insertion if exact ID already exists
      return this.updateDoc(name, id, data);
    }

    // Unique constraint validation for critical collections
    if (name === 'certificates') {
      const existingId = list.find(item => item && (item.id === id || item.certificateId === id));
      if (existingId) {
        throw new Error(`Database Constraint Violation: Certificate ID '${id}' already exists.`);
      }
      if (data.certificateNo) {
        const existingNo = list.find(item => item && (item.certificateNo === data.certificateNo || item.certificateNumber === data.certificateNo));
        if (existingNo) {
          throw new Error(`Database Constraint Violation: Certificate Number '${data.certificateNo}' already exists.`);
        }
      }
    }

    const docData = {
      ...data,
      id,
      createdAt: data.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    if (name === 'payments') {
      console.log(`[PaymentWrite] op=addDoc id=${docData.id} source=${docData._writeSource || 'db.addDoc'} status=${docData.paymentStatus || docData.payment_status || ''} orderId=${docData.razorpayOrderId || ''} rzpPayId=${docData.razorpayPaymentId || ''}`);
    }
    list.push(docData);
    saveCollection(name, list);
    trackLocalMutation(name, docData.id, 'upsert', docData);
    enqueueDocFirestoreWrite(name, docData.id, async () => {
      const ok = await syncDocToFirestore(name, docData.id, docData);
      if (ok) clearPendingUpsert(name, docData.id);
      return ok;
    });
    notifyCollectionChange(name, 'create', docData.id);
    return docData;
  },

  getNextSequence(sequenceName, initialVal = 1) {
    const counters = loadCollection('counters');
    let counter = counters.find(c => c && (c.id === sequenceName || c.name === sequenceName));
    if (!counter) {
      counter = { id: sequenceName, name: sequenceName, currentVal: initialVal, updatedAt: new Date().toISOString() };
      counters.push(counter);
      saveCollection('counters', counters);
      return initialVal;
    }
    counter.currentVal = Number(counter.currentVal || 0) + 1;
    counter.updatedAt = new Date().toISOString();
    saveCollection('counters', counters);
    try {
      const counter = loadCollection('counters').find(c => c && (c.id === sequenceName || c.name === sequenceName));
      if (counter) syncDocToFirestore('counters', counter.id, counter).catch(() => {});
    } catch (_) {}
    return counter.currentVal;
  },

  async getNextSequenceAsync(sequenceName, initialVal = 1) {
    const fsVal = await incrementCounterInFirestore(sequenceName, initialVal);
    if (fsVal !== null && fsVal !== undefined) {
      this.setSequence(sequenceName, fsVal);
      return fsVal;
    }
    return this.getNextSequence(sequenceName, initialVal);
  },

  getCurrentSequence(sequenceName) {
    const counters = loadCollection('counters');
    const counter = counters.find(c => c && (c.id === sequenceName || c.name === sequenceName));
    return counter ? Number(counter.currentVal || 0) : 0;
  },

  setSequence(sequenceName, val, { syncToRemote = true } = {}) {
    const counters = loadCollection('counters');
    let counter = counters.find(c => c && (c.id === sequenceName || c.name === sequenceName));
    if (!counter) {
      counter = { id: sequenceName, name: sequenceName, currentVal: Number(val), updatedAt: new Date().toISOString() };
      counters.push(counter);
    } else {
      counter.currentVal = Number(val);
      counter.updatedAt = new Date().toISOString();
    }
    saveCollection('counters', counters);
    if (syncToRemote) {
      try {
        const target = loadCollection('counters').find(c => c && (c.id === sequenceName || c.name === sequenceName));
        if (target) syncDocToFirestore('counters', target.id, target).catch(() => {});
      } catch (_) {}
    }
    return counter.currentVal;
  },

  updateDoc(name, id, updates) {
    const list = loadCollection(name);
    const index = list.findIndex(
      item =>
        item &&
        (item.id === id ||
          item._id === id ||
          item._firestoreDocId === id ||
          item.uid === id ||
          item.candidateId === id)
    );
    if (index >= 0) {
      const existing = list[index];
      const safeUpdates = { ...(updates || {}) };
      delete safeUpdates.id;
      delete safeUpdates._id;
      delete safeUpdates._firestoreDocId;
      delete safeUpdates.createdAt;

      const updatedAt = new Date().toISOString();
      const mergedDoc = {
        ...existing,
        ...safeUpdates,
        id: existing.id || existing._id || id,
        ...(existing._firestoreDocId ? { _firestoreDocId: existing._firestoreDocId } : {}),
        createdAt: existing.createdAt || safeUpdates.createdAt || updatedAt,
        updatedAt,
      };
      list[index] = mergedDoc;
      saveCollection(name, list);
      const docKey = list[index]._firestoreDocId || list[index].id || id;
      if (name === 'payments') {
        console.log(`[PaymentWrite] op=updateDoc id=${docKey} source=${safeUpdates._writeSource || 'db.updateDoc'} status=${mergedDoc.paymentStatus || mergedDoc.payment_status || ''} orderId=${mergedDoc.razorpayOrderId || ''} rzpPayId=${mergedDoc.razorpayPaymentId || ''}`);
      }
      trackLocalMutation(name, docKey, 'upsert', list[index]);
      const firestoreUpdatePayload = { ...safeUpdates, updatedAt };
      enqueueDocFirestoreWrite(name, docKey, async () => {
        const res = await updateDocInFirestore(name, docKey, firestoreUpdatePayload);
        if (res?.ok) {
          clearPendingUpsert(name, docKey);
          return true;
        }
        if (res?.notFound) {
          // Document was already deleted in Firestore — purge stale cache copy rather than resurrecting it
          rollbackLocalDoc(name, docKey);
          notifyCollectionChange(name, 'delete', docKey);
          return true;
        }
        return false;
      });
      notifyCollectionChange(name, 'update', docKey);
      return list[index];
    }
    return null;
  },

  deleteDoc(name, id) {
    const list = loadCollection(name);
    const matchesTarget = (item) =>
      item &&
      (item.id === id ||
        item._id === id ||
        item._firestoreDocId === id ||
        item.uid === id ||
        item.candidateId === id ||
        item.paymentId === id ||
        item.certificateNo === id);

    const targets = list.filter(matchesTarget);
    const filtered = list.filter(item => !matchesTarget(item));
    saveCollection(name, filtered);

    const docIdsToDelete = new Set([String(id)]);
    for (const t of targets) {
      if (t.id) docIdsToDelete.add(String(t.id));
      if (t._id) docIdsToDelete.add(String(t._id));
      if (t._firestoreDocId) docIdsToDelete.add(String(t._firestoreDocId));
    }

    for (const docId of docIdsToDelete) {
      if (name === 'payments') {
        console.log(`[PaymentWrite] op=deleteDoc id=${docId} source=db.deleteDoc`);
      }
      trackLocalMutation(name, docId, 'delete');
      enqueueDocFirestoreWrite(name, docId, async () => await deleteDocFromFirestore(name, docId));
    }
    if (targets.length > 0 || docIdsToDelete.size > 0) {
      notifyCollectionChange(name, 'delete', id);
    }
    return targets.length > 0;
  },

  evictDocsLocally(name, ids = []) {
    const idSet = new Set((Array.isArray(ids) ? ids : []).map(v => String(v)).filter(Boolean));
    if (idSet.size === 0) return [];
    const list = loadCollection(name);
    const removedIds = new Set();
    const kept = [];
    for (const item of list) {
      if (!item) continue;
      const itemKeys = [item.id, item._id, item._firestoreDocId].filter(Boolean).map(v => String(v));
      const matched = itemKeys.some(k => idSet.has(k));
      if (matched) {
        itemKeys.forEach(k => removedIds.add(k));
      } else {
        kept.push(item);
      }
    }
    idSet.forEach(k => removedIds.add(k));
    saveCollection(name, kept);
    removedIds.forEach(k => trackLocalMutation(name, k, 'delete'));
    firestoreHydratedAt[name] = Date.now();
    notifyCollectionChange(name, 'bulk_delete', null);
    return Array.from(removedIds);
  },

  async flushFirestoreWrites({ timeoutMs = 8000 } = {}) {
    if (pendingFirestoreWrites.size === 0) {
      return { ok: true, total: 0, succeeded: 0, failed: 0 };
    }
    const batch = Array.from(pendingFirestoreWrites);
    const outcomes = await Promise.race([
      Promise.allSettled(batch),
      new Promise(resolve => setTimeout(() => resolve(null), timeoutMs)),
    ]);
    if (!outcomes) {
      return { ok: false, total: batch.length, succeeded: 0, failed: batch.length, timedOut: true };
    }
    let succeeded = 0;
    let failed = 0;
    for (const o of outcomes) {
      if (o.status === 'fulfilled' && o.value?.ok !== false) succeeded += 1;
      else failed += 1;
    }
    return { ok: failed === 0, total: batch.length, succeeded, failed };
  },

  async assertFirestoreSynced(opts = {}) {
    const fbStatus = getFirebaseStatus();
    if (!fbStatus.isConnected && process.env.NODE_ENV !== 'test') {
      const err = new Error('Firebase Firestore is unavailable. Database write aborted without JSON fallback.');
      err.code = 'FIREBASE_UNAVAILABLE';
      err.status = 503;
      throw err;
    }
    const res = await this.flushFirestoreWrites(opts);
    if (process.env.NODE_ENV !== 'test' && res.failed > 0) {
      const err = new Error('Firebase Firestore synchronization failed. Please check connectivity and try again.');
      err.status = 503;
      throw err;
    }
    return res;
  },

  /**
   * Hydrate a collection directly from Firebase Firestore (single source of truth).
   * Never reads from or falls back to static JSON files when Firestore is unavailable.
   */
  async hydrateCollection(name, { force = false, maxAgeMs, strict } = {}) {
    const isStrict = strict !== undefined ? strict : process.env.NODE_ENV !== 'test';
    const fbStatus = getFirebaseStatus();
    if (!fbStatus.isConnected) {
      if (isStrict) {
        const err = new Error('Firebase Firestore is not connected on this server deployment. Configure FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY (or FIREBASE_SERVICE_ACCOUNT) environment variables.');
        err.code = 'FIREBASE_NOT_CONFIGURED';
        err.status = 503;
        throw err;
      }
      return loadCollection(name);
    }

    const resolvedMaxAge =
      maxAgeMs !== undefined
        ? maxAgeMs
        : process.env.VERCEL
          ? 15000
          : watchersStarted
            ? 60000
            : 15000;

    const now = Date.now();
    const lastSync = firestoreHydratedAt[name] || 0;
    if (!force && lastSync && now - lastSync < resolvedMaxAge && Array.isArray(cache[name])) {
      return cache[name];
    }

    if (inFlightHydrations.has(name) && !force) {
      return inFlightHydrations.get(name);
    }

    const promise = (async () => {
      try {
        const docs = await fetchCollectionFromFirestore(name, null, { strict: true, timeoutMs: 25000 });
        if (Array.isArray(docs)) {
          const cleaned = docs.map(({ syncedToFirestoreAt, ...rest }) => rest);
          const merged = mergeHydratedWithLocalMutations(name, cleaned);
          saveCollection(name, merged);
          firestoreHydratedAt[name] = Date.now();
          return merged;
        }
        throw new Error(`Invalid Firestore response while reading ${name}`);
      } catch (err) {
        if (isStrict) throw err;
        return loadCollection(name);
      } finally {
        inFlightHydrations.delete(name);
      }
    })();

    inFlightHydrations.set(name, promise);
    return promise;
  },

  rollbackDoc(name, id) {
    rollbackLocalDoc(name, id);
  },

  async hydrateCollections(names = [], opts = {}) {
    const unique = Array.from(new Set((Array.isArray(names) ? names : [names]).filter(Boolean)));
    await Promise.all(unique.map(col => this.hydrateCollection(col, opts)));
    return true;
  },

  /**
   * Fast projection reader for dashboard/summary endpoints when full base64 blobs are unneeded.
   * Uses in-memory cache immediately if fresh, otherwise fetches only requested Firestore fields.
   */
  async readLightCollection(name, selectFields = [], { maxAgeMs = 15000, limitCount = null } = {}) {
    const fbStatus = getFirebaseStatus();
    if (!fbStatus.isConnected) return loadCollection(name);

    const lastSync = firestoreHydratedAt[name] || 0;
    if (lastSync && Date.now() - lastSync < maxAgeMs && Array.isArray(cache[name])) {
      return cache[name];
    }

    const docs = await fetchCollectionFromFirestore(name, null, {
      strict: false,
      timeoutMs: 12000,
      selectFields: selectFields && selectFields.length > 0 ? selectFields : null,
      limitCount,
    });
    return Array.isArray(docs) ? docs : loadCollection(name);
  },

  isCollectionHydrated(name, maxAgeMs = 60000) {
    if (!name) return false;
    if (watchersStarted && !process.env.VERCEL && firestoreHydratedAt[name]) {
      return true;
    }
    const lastSync = firestoreHydratedAt[name] || 0;
    return Boolean(lastSync && Date.now() - lastSync < maxAgeMs);
  },

  invalidateCache(name) {
    if (name) {
      delete firestoreHydratedAt[name];
    }
  },

  async syncAllToFirestore() {
    const results = {};
    for (const col of ALL_DB_COLLECTIONS) {
      // Refresh authoritative records from Firestore first so deleted docs are NEVER pushed back from stale memory
      await this.hydrateCollection(col, { force: true }).catch(() => {});
      const items = loadCollection(col);
      results[col] = { success: true, count: items.length, collection: col, reconciledFromFirestore: true };
      notifyCollectionChange(col, 'reconcile');
    }
    return results;
  },
};

const WATCHED_FIRESTORE_COLLECTIONS = [
  'candidates',
  'users',
  'deletedAccounts',
  'certifications',
  'certification_domains',
  'certification_levels',
  'examLevels',
  'exams',
  'questions',
  'payments',
  'paymentWebhookEvents',
  'paymentIdempotency',
  'invoices',
  'refunds',
  'enrollments',
  'examEnrollments',
  'examSchedules',
  'examRegistrations',
  'examAttempts',
  'results',
  'examFeedback',
  'certificates',
  'certificateVerification',
  'supportTickets',
  'announcements',
  'blogPosts',
  'careers',
  'careerApplications',
  'events',
  'eventRegistrations',
  'resources',
  'faqs',
  'trainingPartners',
  'partnerInquiries',
  'memberships',
  'pricingPlans',
  'learningMaterials',
  'identityVerifications',
  'examProctoringLogs',
  'proctoring_sessions',
  'proctoring_events',
  'identity_verifications',
  'display_monitoring_events',
  'systemSettings',
  'counters',
  'auditLogs',
];

let activeFirestoreWatchers = [];
let watchersStarted = false;

export function stopFirestoreRealtimeWatchers() {
  for (const unsub of activeFirestoreWatchers) {
    try { unsub(); } catch (_) {}
  }
  activeFirestoreWatchers = [];
  watchersStarted = false;
}

/**
 * Starts live Firestore Admin SDK onSnapshot listeners on persistent Node servers
 * so even direct edits/deletions in Firebase Console or external serverless instances
 * immediately update local cache and push SSE real-time updates to connected UIs.
 */
export function startFirestoreRealtimeWatchers() {
  if (watchersStarted || process.env.VERCEL || process.env.NODE_ENV === 'test') {
    return false;
  }
  const fbStatus = getFirebaseStatus();
  const fsDb = getFirestore();
  if (!fbStatus.isConnected || !fsDb) {
    return false;
  }

  watchersStarted = true;
  let errorLogged = false;

  for (const col of WATCHED_FIRESTORE_COLLECTIONS) {
    try {
      let isInitial = true;
      const unsub = fsDb.collection(col).onSnapshot(
        (snap) => {
          const snapshotDocs = (snap && Array.isArray(snap.docs))
            ? snap.docs.map(doc => {
                const { syncedToFirestoreAt, ...rest } = doc.data() || {};
                return { ...rest, id: rest.id || doc.id, _firestoreDocId: doc.id };
              })
            : [];

          if (isInitial) {
            isInitial = false;
            if (!inFlightHydrations.has(col) && !firestoreHydratedAt[col]) {
              const merged = mergeHydratedWithLocalMutations(col, snapshotDocs);
              saveCollection(col, merged);
              firestoreHydratedAt[col] = Date.now();
            }
            return;
          }
          if (snap && typeof snap.docChanges === 'function' && snap.docChanges().length > 0) {
            const changes = snap.docChanges();
            for (const ch of changes) {
              if (ch.type === 'removed' && ch.doc?.id) {
                clearPendingUpsert(col, ch.doc.id);
              }
            }
            const merged = mergeHydratedWithLocalMutations(col, snapshotDocs);
            saveCollection(col, merged);
            firestoreHydratedAt[col] = Date.now();
            notifyCollectionChange(col, 'remote_sync');
          }
        },
        (err) => {
          if (!errorLogged) {
            errorLogged = true;
            console.warn('[Realtime Watcher] Firestore onSnapshot listener standby:', err?.message || 'offline');
          }
        }
      );
      activeFirestoreWatchers.push(unsub);
    } catch (_) {}
  }

  return activeFirestoreWatchers.length > 0;
}

export default db;

