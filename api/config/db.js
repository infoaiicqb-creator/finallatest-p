import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  getFirebaseStatus,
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

function trackFirestoreWrite(promise) {
  if (!promise || typeof promise.then !== 'function') return;
  const wrapped = Promise.resolve(promise)
    .catch(() => {})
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

function trackLocalMutation(name, id, op, doc = null) {
  if (!name || !id) return;
  if (!pendingLocalMutations[name]) pendingLocalMutations[name] = new Map();
  pendingLocalMutations[name].set(String(id), {
    op,
    doc,
    mutatedAt: Date.now(),
    expiresAt: Date.now() + 60000,
  });
  // Refresh local hydration freshness when local mutations occur via this container
  firestoreHydratedAt[name] = Date.now();
}

function mergeHydratedWithLocalMutations(name, remoteDocs) {
  const localList = loadCollection(name);
  const deletedList = name === 'users' || name === 'candidates' ? loadCollection('deletedAccounts') : [];
  const deletedUids = new Set(deletedList.map(d => String(d?.uid || d?.id || '')).filter(Boolean));

  const byId = new Map();
  for (const r of remoteDocs) {
    if (!r || !r.id) continue;
    byId.set(String(r.id), r);
  }

  // For catalog/admin-managed collections already populated in Firestore, treat Firestore as
  // single source of truth so deleted or modified items never resurrect from stale bundled JSON.
  const isCatalogRemoteTruth = CATALOG_COLLECTIONS.has(name) && remoteDocs.length > 0;

  for (const localDoc of localList) {
    if (!localDoc || !localDoc.id) continue;
    const key = String(localDoc.id);
    if ((name === 'users' || name === 'candidates') && deletedUids.has(String(localDoc.uid || localDoc.id))) {
      continue;
    }
    const remoteDoc = byId.get(key);
    if (!remoteDoc) {
      if (!isCatalogRemoteTruth) {
        byId.set(key, localDoc);
      }
    } else {
      const lTime = localDoc.updatedAt ? new Date(localDoc.updatedAt).getTime() : 0;
      const rTime = remoteDoc.updatedAt ? new Date(remoteDoc.updatedAt).getTime() : 0;
      if (lTime > rTime + 500) {
        byId.set(key, localDoc);
      }
    }
  }

  // Explicitly re-apply any recent pending/in-flight local mutations (including deletes)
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
    const id = data.id || `${name}_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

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

  setSequence(sequenceName, val) {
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

  updateDoc(name, id, updates) {
    const list = loadCollection(name);
    const index = list.findIndex(item => item.id === id || item._id === id || item.uid === id || item.candidateId === id);
    if (index >= 0) {
      list[index] = {
        ...list[index],
        ...updates,
        updatedAt: new Date().toISOString(),
      };
      saveCollection(name, list);
      trackLocalMutation(name, list[index].id || id, 'upsert', list[index]);
      trackFirestoreWrite(syncDocToFirestore(name, list[index].id || id, list[index]));
      return list[index];
    }
    return null;
  },

  deleteDoc(name, id) {
    const list = loadCollection(name);
    const target = list.find(item => item.id === id || item._id === id || item.uid === id || item.candidateId === id);
    const filtered = list.filter(item => item.id !== id && item._id !== id && item.uid !== id && item.candidateId !== id);
    saveCollection(name, filtered);
    const targetId = target?.id || id;
    trackLocalMutation(name, targetId, 'delete');
    trackFirestoreWrite(deleteDocFromFirestore(name, targetId));
    return true;
  },

  async flushFirestoreWrites({ timeoutMs = 4500 } = {}) {
    if (pendingFirestoreWrites.size === 0) return;
    const batch = Array.from(pendingFirestoreWrites);
    await Promise.race([
      Promise.allSettled(batch),
      new Promise(resolve => setTimeout(resolve, timeoutMs)),
    ]);
  },

  /**
   * Hydrate a collection directly from Firebase Firestore (single source of truth).
   * In-flight deduplication and collection-aware TTL prevent redundant round-trips while keeping
   * Vercel containers and local runs strictly synchronized without dropping recent local writes.
   */
  async hydrateCollection(name, { force = false, maxAgeMs, strict = false } = {}) {
    const fbStatus = getFirebaseStatus();
    if (!fbStatus.isConnected) return loadCollection(name);

    const resolvedMaxAge =
      maxAgeMs !== undefined
        ? maxAgeMs
        : CATALOG_COLLECTIONS.has(name)
          ? 10000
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
        const docs = await fetchCollectionFromFirestore(name, null, { strict, timeoutMs: 7000 });
        if (Array.isArray(docs)) {
          const cleaned = docs.map(({ syncedToFirestoreAt, ...rest }) => rest);
          const merged = mergeHydratedWithLocalMutations(name, cleaned);
          saveCollection(name, merged);
          firestoreHydratedAt[name] = Date.now();
          return merged;
        }
        return loadCollection(name);
      } catch (err) {
        if (strict) throw err;
        return loadCollection(name);
      } finally {
        inFlightHydrations.delete(name);
      }
    })();

    inFlightHydrations.set(name, promise);
    return promise;
  },

  async hydrateCollections(names = [], opts = {}) {
    const unique = Array.from(new Set((Array.isArray(names) ? names : [names]).filter(Boolean)));
    await Promise.all(unique.map(col => this.hydrateCollection(col, opts)));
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

export default db;

