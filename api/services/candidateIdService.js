import admin from 'firebase-admin';
import db from '../config/db.js';
import { getFirestore } from '../config/firebase.js';

const HISTORICAL_DEFAULT_CANDIDATE_FLOOR = 1012943;
const DEFAULT_REGISTRATION_FLOOR = 285526;
const DEFAULT_ENROLLMENT_FLOOR = 100000;
const DEFAULT_INVOICE_FLOOR = 1000;

let idAllocChain = Promise.resolve();

function withSerializedQueue(fn) {
  const next = idAllocChain.then(fn, fn);
  idAllocChain = next.catch(() => {});
  return next;
}

/**
 * Validates whether a candidate ID is a real persisted identifier
 * (supports both historical AICQB-XXXXXXX and mandatory new AIICQB-XXXXXXX formats).
 */
export function isValidCanonicalCandidateId(id) {
  if (!id || typeof id !== 'string') return false;
  const trimmed = id.trim();
  if (!trimmed) return false;
  if (
    trimmed.startsWith('AICQB-CAND-') ||
    trimmed.startsWith('AIICQB-CAND-') ||
    trimmed === 'AICQB-CAND' ||
    trimmed === 'AIICQB-CANDIDATE' ||
    trimmed === 'AIICQB-GUEST'
  ) {
    return false;
  }
  return /^(?:AIICQB|AICQB)-\d{4,}$/.test(trimmed) || trimmed.startsWith('AIICQB-') || trimmed.startsWith('AICQB-');
}

function collectUsedCandidateNumbers() {
  const usedIds = new Set();
  const cols = ['users', 'candidates', 'payments', 'enrollments', 'results', 'certificates', 'examRegistrations', 'examEnrollments'];
  for (const col of cols) {
    for (const item of db.getCollection(col) || []) {
      const cid = String(item?.candidateId || item?.candidate_id || '').trim();
      if (cid) usedIds.add(cid);
    }
  }
  return usedIds;
}

function maxNumericSuffix(usedIds, baseFloor) {
  let maxNum = baseFloor;
  for (const id of usedIds) {
    const match = String(id).match(/(?:AIICQB|AICQB)-(\d+)$/);
    if (match) {
      const num = parseInt(match[1], 10);
      // Only consider sequential 1,000,000..1,899,999 range so random timestamp suffixes never jump the serial counter
      if (Number.isFinite(num) && num >= 1000000 && num < 1900000 && num > maxNum) {
        maxNum = num;
      }
    }
  }
  return maxNum;
}

async function allocateCounterNextValue(counterName, minFloor) {
  const fsDb = getFirestore();
  if (fsDb) {
    try {
      const docRef = fsDb.collection('counters').doc(counterName);
      const val = await fsDb.runTransaction(async (tx) => {
        const snap = await tx.get(docRef);
        const existing = snap.exists ? Number(snap.data()?.currentVal || 0) : 0;
        const nextVal = Math.max(existing + 1, minFloor + 1);
        tx.set(
          docRef,
          {
            id: counterName,
            name: counterName,
            currentVal: nextVal,
            updatedAt: new Date().toISOString(),
            syncedToFirestoreAt: admin.firestore.FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
        return nextVal;
      });
      db.setSequence(counterName, val, { syncToRemote: false });
      return val;
    } catch (err) {
      console.error(`[Counter] Firestore transaction failed (${counterName}):`, err.message);
      if (process.env.NODE_ENV !== 'test') {
        const counterErr = new Error(`Failed to allocate ${counterName} counter in Firestore: ${err.message}`);
        counterErr.status = 503;
        throw counterErr;
      }
    }
  } else if (process.env.NODE_ENV !== 'test') {
    const unavailableErr = new Error(`Firebase Firestore is unavailable for counter ${counterName}.`);
    unavailableErr.code = 'FIREBASE_UNAVAILABLE';
    unavailableErr.status = 503;
    throw unavailableErr;
  }

  const localNext = db.getNextSequence(counterName, minFloor + 1);
  if (localNext <= minFloor) {
    return db.setSequence(counterName, minFloor + 1);
  }
  return localNext;
}

/**
 * Resolves the permanent Candidate ID for an existing user/candidate, or atomically allocates
 * a brand-new `AIICQB-<serial>` ID using Firestore transactions (`counters/candidate_serial`).
 * Never overwrites existing historical `AICQB-` IDs on login.
 */
export async function resolveOrCreateCanonicalCandidateId({ uid, email, preferredCandidateId = '' } = {}) {
  const cleanPref = preferredCandidateId ? String(preferredCandidateId).trim() : '';
  if (isValidCanonicalCandidateId(cleanPref)) {
    const cleanEmailFast = (email || '').trim().toLowerCase();
    const cleanUidFast = uid ? String(uid).trim() : '';
    const existingFast = db.findOne(
      'users',
      (u) => u && u.candidateId === cleanPref && ((cleanUidFast && u.uid !== cleanUidFast && u.id !== cleanUidFast) || (cleanEmailFast && u.email && u.email.toLowerCase() !== cleanEmailFast))
    );
    if (!existingFast) {
      return cleanPref;
    }
  }

  return withSerializedQueue(async () => {
    await db.hydrateCollections(['users', 'candidates', 'payments', 'enrollments', 'examEnrollments'], { force: false });
    const cleanEmail = (email || '').trim().toLowerCase();
    const cleanUid = uid ? String(uid).trim() : '';

    // 1. Existing record match in local hydrated collections (by UID or normalized email)
    const matchedUsers = db.find(
      'users',
      (u) => (cleanEmail && u.email?.toLowerCase() === cleanEmail) || (cleanUid && (u.uid === cleanUid || u.id === cleanUid))
    );
    const matchedCands = db.find(
      'candidates',
      (c) => (cleanEmail && c.email?.toLowerCase() === cleanEmail) || (cleanUid && (c.uid === cleanUid || c.id === cleanUid))
    );

    const allPeople = [...(db.getCollection('users') || []), ...(db.getCollection('candidates') || [])];
    const isClaimedByEarlierOtherUser = (cidVal) => {
      if (!cidVal) return false;
      const myMatchedRec = [...matchedUsers, ...matchedCands][0];
      const myCreatedMs = myMatchedRec?.createdAt ? new Date(myMatchedRec.createdAt).getTime() : Date.now();
      return allPeople.some((other) => {
        if (!other || other.candidateId !== cidVal) return false;
        const otherEmail = (other.email || '').trim().toLowerCase();
        const otherUid = String(other.uid || other.id || '').trim();
        const isDifferentUser =
          (cleanEmail && otherEmail && otherEmail !== cleanEmail) ||
          (cleanUid && otherUid && otherUid !== cleanUid);
        if (!isDifferentUser) return false;
        const otherCreatedMs = other.createdAt ? new Date(other.createdAt).getTime() : 0;
        return otherCreatedMs > 0 && otherCreatedMs <= myCreatedMs;
      });
    };

    for (const rec of [...matchedUsers, ...matchedCands]) {
      if (isValidCanonicalCandidateId(rec?.candidateId) && !isClaimedByEarlierOtherUser(rec.candidateId.trim())) {
        return rec.candidateId.trim();
      }
    }

    // 2. Direct live Firestore lookup by UID and email (prevents duplicate IDs across devices/instances)
    const firestore = getFirestore();
    if (firestore) {
      try {
        if (cleanUid) {
          for (const col of ['users', 'candidates']) {
            const docSnap = await firestore.collection(col).doc(cleanUid).get();
            if (docSnap.exists) {
              const cid = docSnap.data()?.candidateId;
              if (isValidCanonicalCandidateId(cid) && !isClaimedByEarlierOtherUser(cid.trim())) return cid.trim();
            }
          }
        }
        if (cleanEmail) {
          for (const col of ['users', 'candidates']) {
            const snap = await firestore.collection(col).where('email', '==', cleanEmail).limit(1).get();
            if (!snap.empty) {
              const cid = snap.docs[0].data()?.candidateId;
              if (isValidCanonicalCandidateId(cid) && !isClaimedByEarlierOtherUser(cid.trim())) return cid.trim();
            }
          }
        }
      } catch (err) {
        console.warn('[CandidateID] Firestore lookup notice:', err.message);
      }
    }

    // 3. Respect explicitly provided canonical ID only if not owned by a different email
    if (isValidCanonicalCandidateId(preferredCandidateId)) {
      const takenByDifferentUser = allPeople.some(
        (rec) =>
          rec?.candidateId === preferredCandidateId &&
          ((cleanEmail && rec.email && rec.email.toLowerCase() !== cleanEmail) ||
            (cleanUid && rec.uid && rec.uid !== cleanUid))
      );
      if (!takenByDifferentUser) {
        return preferredCandidateId.trim();
      }
    }

    // 4. New candidate ID allocation: ALWAYS `AIICQB-<serial>` via backend transaction, never resetting counter
    const usedIds = collectUsedCandidateNumbers();
    const minFloor = maxNumericSuffix(usedIds, HISTORICAL_DEFAULT_CANDIDATE_FLOOR);
    const localCur = db.getCurrentSequence('candidate_serial');
    if (localCur < minFloor) {
      db.setSequence('candidate_serial', minFloor);
    }

    for (let attempt = 0; attempt < 25; attempt++) {
      const seq = await allocateCounterNextValue('candidate_serial', minFloor);
      const newId = `AIICQB-${seq}`;
      const legacyId = `AICQB-${seq}`;
      if (!usedIds.has(newId) && !usedIds.has(legacyId)) {
        // Double-check live Firestore collision for extra safety (graceful fallback on offline/transient read errors)
        if (firestore) {
          try {
            const [dupUser, dupCand] = await Promise.all([
              firestore.collection('users').where('candidateId', 'in', [newId, legacyId]).limit(1).get(),
              firestore.collection('candidates').where('candidateId', 'in', [newId, legacyId]).limit(1).get(),
            ]);
            if (!dupUser.empty || !dupCand.empty) {
              usedIds.add(newId);
              usedIds.add(legacyId);
              continue;
            }
          } catch (fsErr) {
            console.warn('[CandidateID] Firestore collision check notice:', fsErr.message);
          }
        }
        return newId;
      }
    }

    throw new Error('Unable to allocate unique Candidate ID after retries.');
  });
}

/**
 * Generates sequential Registration ID (`REG-AIICQB-YYYY-XXXXXX`) via backend transaction.
 */
export async function generateNextRegistrationId(year = new Date().getFullYear()) {
  return withSerializedQueue(async () => {
    await db.hydrateCollection('examRegistrations');
    const existingRegs = db.getCollection('examRegistrations') || [];
    const usedRegIds = new Set(existingRegs.map((r) => r?.registrationId).filter(Boolean));
    for (let attempt = 0; attempt < 15; attempt++) {
      const seq = await allocateCounterNextValue('registration_serial', DEFAULT_REGISTRATION_FLOOR);
      const regId = `REG-AIICQB-${year}-${seq}`;
      if (!usedRegIds.has(regId)) return regId;
    }
    return `REG-AIICQB-${year}-${Date.now().toString().slice(-6)}`;
  });
}

/**
 * Generates sequential Enrollment ID (`ENR-AIICQB-YYYY-XXXXXX`) via backend transaction.
 */
export async function generateNextEnrollmentId(year = new Date().getFullYear()) {
  return withSerializedQueue(async () => {
    await db.hydrateCollection('examEnrollments');
    const existing = new Set((db.getCollection('examEnrollments') || []).map((e) => e?.enrollmentId || e?.id).filter(Boolean));
    for (let attempt = 0; attempt < 15; attempt++) {
      const seq = await allocateCounterNextValue('enrollment_serial', DEFAULT_ENROLLMENT_FLOOR);
      const enrId = `ENR-AIICQB-${year}-${seq}`;
      if (!existing.has(enrId)) return enrId;
    }
    return `ENR-AIICQB-${year}-${Date.now().toString().slice(-6)}`;
  });
}

/**
 * Generates sequential Invoice ID (`INV-AIICQB-YYYY-XXXX`) via backend transaction.
 */
export async function generateNextInvoiceId(year = new Date().getFullYear()) {
  return withSerializedQueue(async () => {
    const seq = await allocateCounterNextValue('invoice_serial', DEFAULT_INVOICE_FLOOR);
    return `INV-AIICQB-${year}-${seq}`;
  });
}
