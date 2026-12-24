import fs from 'fs';
import path from 'path';
import { EventEmitter } from 'events';
import { fileURLToPath } from 'url';
import {
  getFirebaseStatus,
  getFirestore,
  syncDocToFirestore,
  deleteDocFromFirestore,
  syncCollectionToFirestore,
  fetchCollectionFromFirestore,
  incrementCounterInFirestore,
} from './firebase.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, '../data');

let effectiveDataDir = process.env.VERCEL ? path.resolve('/tmp/aicqb-data') : DATA_DIR;
try {
  if (!fs.existsSync(effectiveDataDir)) {
    fs.mkdirSync(effectiveDataDir, { recursive: true });
  }
} catch (e) {
  effectiveDataDir = path.resolve('/tmp/aicqb-data');
  try {
    if (!fs.existsSync(effectiveDataDir)) {
      fs.mkdirSync(effectiveDataDir, { recursive: true });
    }
  } catch (_) {}
}

// In-memory cache + file sync with mtime validation + Firestore hydration timestamps
const cache = {};
const cacheMtime = {};
const firestoreHydratedAt = {};
const inFlightHydrations = new Map();
const pendingLocalMutations = {};
const pendingFirestoreWrites = new Set();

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

function trackLocalMutation(name, id, op, doc = null) {
  if (!name || !id) return;
  if (!pendingLocalMutations[name]) pendingLocalMutations[name] = new Map();
  pendingLocalMutations[name].set(String(id), {
    op,
    doc,
    mutatedAt: Date.now(),
    expiresAt: Date.now() + (op === 'delete' ? 15000 : 60000),
  });
  // Refresh local hydration freshness when local mutations occur via this container
  firestoreHydratedAt[name] = Date.now();
}

function isTombstonedAccount(doc, deletedList) {
  if (!doc || !Array.isArray(deletedList) || deletedList.length === 0) return false;
  const docUid = String(doc.uid || '');
  const docId = String(doc.id || '');
  const docFsId = String(doc._firestoreDocId || '');
  const docCandId = String(doc.candidateId || '');
  const docEmail = String(doc.email || '').trim().toLowerCase();
  const docCreatedMs = doc.createdAt ? new Date(doc.createdAt).getTime() : 0;

  return deletedList.some((d) => {
    if (!d) return false;
    const tUid = String(d.uid || '');
    const tId = String(d.id || '');
    const tFsId = String(d._firestoreDocId || '');
    if (docUid && (docUid === tUid || docUid === tId)) return true;
    if (docId && (docId === tUid || docId === tId || (tFsId && docId === tFsId))) return true;
    if (docFsId && (docFsId === tUid || docFsId === tId || (tFsId && docFsId === tFsId))) return true;

    const delMs = d.deletedAt ? new Date(d.deletedAt).getTime() : 0;
    const createdBeforeDelete = !docCreatedMs || !delMs || docCreatedMs <= delMs + 5000;
    const tEmail = String(d.email || '').trim().toLowerCase();
    if (docEmail && tEmail && docEmail === tEmail && createdBeforeDelete) return true;
    const tCandId = String(d.candidateId || '');
    if (docCandId && tCandId && docCandId === tCandId && !docUid && createdBeforeDelete) return true;
    return false;
  });
}

function mergeHydratedWithLocalMutations(name, remoteDocs) {
  const deletedList =
    name === 'users' || name === 'candidates'
      ? (firestoreHydratedAt.deletedAccounts ? loadCollection('deletedAccounts') : [])
      : [];

  const byId = new Map();
  for (const r of remoteDocs) {
    if (!r || !r.id) continue;
    if (name === 'candidates' && isTombstonedAccount(r, deletedList)) {
      continue;
    }
    if (name === 'candidates' && (String(r.status || '').toLowerCase() === 'deleted' || String(r.accountStatus || '').toLowerCase() === 'deleted')) {
      continue;
    }
    byId.set(String(r._firestoreDocId || r.id), r);
  }

  // Firestore remoteDocs is the single source of truth; never let stale local JSON files override Firestore.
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
  'deletedAccounts',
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
  'results',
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

function getFilePath(collectionName) {
  const localPath = path.join(effectiveDataDir, `${collectionName}.json`);
  if (!fs.existsSync(localPath)) {
    const bundledPath = path.join(DATA_DIR, `${collectionName}.json`);
    if (fs.existsSync(bundledPath)) {
      try {
        const content = fs.readFileSync(bundledPath, 'utf-8');
        try { fs.writeFileSync(localPath, content, 'utf-8'); } catch (_) {}
        return localPath;
      } catch (_) {
        return bundledPath;
      }
    }
  }
  return localPath;
}

function loadCollection(collectionName) {
  const filePath = getFilePath(collectionName);
  try {
    if (fs.existsSync(filePath)) {
      const stats = fs.statSync(filePath);
      if (cache[collectionName] && cacheMtime[collectionName] === stats.mtimeMs) {
        return cache[collectionName];
      }
      const content = fs.readFileSync(filePath, 'utf-8');
      cache[collectionName] = JSON.parse(content || '[]');
      cacheMtime[collectionName] = stats.mtimeMs;
      return cache[collectionName];
    }
  } catch (err) {
    if (cache[collectionName]) return cache[collectionName];
    cache[collectionName] = [];
  }
  if (!cache[collectionName]) {
    cache[collectionName] = [];
    saveCollection(collectionName, []);
  }
  return cache[collectionName];
}

function saveCollection(collectionName, data) {
  cache[collectionName] = data;
  const filePath = getFilePath(collectionName);
  try {
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
    try {
      const stats = fs.statSync(filePath);
      cacheMtime[collectionName] = stats.mtimeMs;
    } catch (_) {}
  } catch (err) {
    try {
      const tmpPath = path.join('/tmp', `${collectionName}.json`);
      fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
    } catch (_) {}
  }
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
    trackLocalMutation(name, docData.id, 'upsert', docData);
    trackFirestoreWrite(syncDocToFirestore(name, docData.id, docData));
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
    list.push(docData);
    saveCollection(name, list);
    trackLocalMutation(name, docData.id, 'upsert', docData);
    trackFirestoreWrite(syncDocToFirestore(name, docData.id, docData));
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

      list[index] = {
        ...existing,
        ...safeUpdates,
        id: existing.id || existing._id || id,
        ...(existing._firestoreDocId ? { _firestoreDocId: existing._firestoreDocId } : {}),
        createdAt: existing.createdAt || safeUpdates.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      saveCollection(name, list);
      const docKey = list[index]._firestoreDocId || list[index].id || id;
      trackLocalMutation(name, docKey, 'upsert', list[index]);
      trackFirestoreWrite(syncDocToFirestore(name, docKey, list[index]));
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
      trackLocalMutation(name, docId, 'delete');
      trackFirestoreWrite(deleteDocFromFirestore(name, docId));
    }
    if (targets.length > 0 || docIdsToDelete.size > 0) {
      notifyCollectionChange(name, 'delete', id);
    }
    return targets.length > 0;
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
    const res = await this.flushFirestoreWrites(opts);
    const fbStatus = getFirebaseStatus();
    if (fbStatus.isConnected && process.env.NODE_ENV !== 'test' && res.failed > 0) {
      throw new Error('Firebase Firestore synchronization failed. Please check connectivity and try again.');
    }
    return res;
  },

  /**
   * Hydrate a collection directly from Firebase Firestore (single source of truth).
   * On Vercel serverless, defaults to 0ms TTL so multi-instance reads never serve stale /tmp caches.
   */
  async hydrateCollection(name, { force = false, maxAgeMs, strict } = {}) {
    const isStrict = strict !== undefined ? strict : Boolean(process.env.VERCEL && process.env.NODE_ENV !== 'test');
    const fbStatus = getFirebaseStatus();
    if (!fbStatus.isConnected) {
      if (isStrict && process.env.VERCEL && process.env.NODE_ENV !== 'test') {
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
          ? 0
          : CATALOG_COLLECTIONS.has(name)
            ? 5000
            : 8000;

    // When hydrating candidates or users, always ensure deletedAccounts is fresh first
    // so stale local deletedAccounts.json can never mask real remote Firestore records.
    if (name === 'candidates' || name === 'users') {
      const delLastSync = firestoreHydratedAt.deletedAccounts || 0;
      if (force || !delLastSync || Date.now() - delLastSync >= resolvedMaxAge) {
        await this.hydrateCollection('deletedAccounts', { force, maxAgeMs, strict: isStrict });
      }
    }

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
        const docs = await fetchCollectionFromFirestore(name, null, { strict: true, timeoutMs: 7000 });
        if (Array.isArray(docs)) {
          const cleaned = docs.map(({ syncedToFirestoreAt, ...rest }) => rest);
          const merged = mergeHydratedWithLocalMutations(name, cleaned);
          saveCollection(name, merged);
          firestoreHydratedAt[name] = Date.now();
          return merged;
        }
        return loadCollection(name);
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
    const needsDeletedFirst = unique.some(n => n === 'candidates' || n === 'users' || n === 'deletedAccounts');
    if (needsDeletedFirst) {
      await this.hydrateCollection('deletedAccounts', opts);
    }
    const rest = unique.filter(n => n !== 'deletedAccounts' || !needsDeletedFirst);
    await Promise.all(rest.map(col => this.hydrateCollection(col, opts)));
    return true;
  },

  invalidateCache(name) {
    if (name) {
      delete firestoreHydratedAt[name];
    }
  },

  async syncAllToFirestore() {
    const results = {};
    for (const col of ALL_DB_COLLECTIONS) {
      const items = loadCollection(col);
      if (items.length === 0) {
        results[col] = { success: true, count: 0, collection: col, skippedEmpty: true };
        continue;
      }
      const res = await syncCollectionToFirestore(col, items);
      results[col] = res;
    }
    return results;
  },
};

const WATCHED_FIRESTORE_COLLECTIONS = [
  'candidates',
  'users',
  'deletedAccounts',
  'certifications',
  'examLevels',
  'exams',
  'questions',
  'payments',
  'enrollments',
  'examEnrollments',
  'certificates',
  'supportTickets',
  'announcements',
  'trainingPartners',
  'memberships',
  'learningMaterials',
  'systemSettings',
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
 * so even direct edits in Firebase Console or external serverless instances
 * immediately invalidate caches and push SSE real-time updates to connected UIs.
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
          if (isInitial) {
            isInitial = false;
            return;
          }
          if (snap && typeof snap.docChanges === 'function' && snap.docChanges().length > 0) {
            delete firestoreHydratedAt[col];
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

