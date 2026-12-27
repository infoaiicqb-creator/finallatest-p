import admin from 'firebase-admin';
import db, { notifyCollectionChange } from '../config/db.js';
import {
  fetchCollectionFromFirestore,
  getFirebaseStatus,
  getFirestore,
} from '../config/firebase.js';

export const EXAM_STATUS_RANK = {
  UNPAID: 0,
  NOT_PURCHASED: 0,
  PAYMENT_FAILED: 0,
  FAILED: 0,
  PENDING: 1,
  PAYMENT_PENDING: 1,
  PAID: 2,
  'EXAM FAILED': 2,
  EXAM_FAILED: 2,
  FAILED_MAX_ATTEMPTS: 2,
  EXHAUSTED: 2,
  ENROLLED: 3,
  'RE-ENROLLED': 3,
  RE_ENROLLED: 3,
  IN_PROGRESS: 4,
  PASSED: 5,
  COMPLETED: 5,
};

export function isVerifiedPaidEnrollmentRecord(rec) {
  if (!rec) return false;
  if (rec.supersededByEnrollmentId) return false;

  const payTokens = [rec.paymentStatus, rec.payment_status]
    .filter(Boolean)
    .map((v) => String(v).trim().toUpperCase());
  const stTokens = [rec.status, rec.enrollmentStatus, rec.examStatus]
    .filter(Boolean)
    .map((v) => String(v).trim().toUpperCase());

  if (
    payTokens.some((t) =>
      ['UNPAID', 'PENDING', 'PAYMENT_PENDING', 'FAILED', 'PAYMENT_FAILED', 'CANCELLED', 'CANCELED', 'REFUNDED', 'REVOKED', 'NOT_PURCHASED', 'REJECTED'].includes(t)
    )
  ) {
    return false;
  }

  if (
    stTokens.some((t) =>
      ['UNPAID', 'NOT_ENROLLED', 'NOT_PURCHASED', 'PENDING', 'PAYMENT_PENDING', 'PAYMENT_FAILED', 'CANCELLED', 'CANCELED', 'REFUNDED', 'REVOKED', 'REJECTED'].includes(t)
    )
  ) {
    return false;
  }

  // Payment itself failed or pending before enrollment was ever activated
  if (
    stTokens.includes('FAILED') &&
    !payTokens.some((t) => ['PAID', 'SUCCESS', 'SUCCESSFUL', 'CAPTURED'].includes(t))
  ) {
    return false;
  }

  if (payTokens.some((t) => ['PAID', 'SUCCESS', 'SUCCESSFUL', 'CAPTURED'].includes(t))) {
    return true;
  }

  return stTokens.some((t) =>
    ['PAID', 'ACTIVE', 'ENROLLED', 'RE-ENROLLED', 'RE_ENROLLED', 'IN_PROGRESS', 'IN-PROGRESS', 'PASSED', 'COMPLETED', 'EXAM FAILED', 'EXAM_FAILED', 'EXAM_FAILED_REENROLL', 'EXHAUSTED', 'FAILED_MAX_ATTEMPTS'].includes(t)
  );
}

export function isExamFailedStatus(rec) {
  if (!rec) return false;
  const totalAllowed = Math.max(3, Number(rec.totalAttemptsAllowed || rec.allowedAttempts || 3));
  const compCount = rec.attemptsCompleted !== undefined && rec.attemptsCompleted !== null ? Number(rec.attemptsCompleted) : null;
  if (compCount !== null && compCount > 0 && compCount < totalAllowed && Number(rec.totalAttemptsAllowed || 1) < 3) {
    return false;
  }
  if (rec.reEnrollRequired === true || rec.isExhausted === true) return true;
  if (rec.attemptsRemaining !== undefined && rec.attemptsRemaining !== null && Number(rec.attemptsRemaining) === 0 && !rec.passed && String(rec.examStatus || '').toUpperCase() !== 'PASSED' && String(rec.examStatus || '').toUpperCase() !== 'COMPLETED') {
    return true;
  }
  const ex = String(rec.examStatus || '').trim().toUpperCase();
  const enr = String(rec.enrollmentStatus || '').trim().toUpperCase();
  const st = String(rec.status || '').trim().toUpperCase();
  return [ex, enr, st].some((t) =>
    ['EXAM FAILED', 'EXAM_FAILED', 'EXAM_FAILED_REENROLL', 'FAILED_MAX_ATTEMPTS', 'EXHAUSTED', 'FAILED – MAXIMUM ATTEMPTS REACHED', 'RE_ENROLL_REQUIRED'].includes(t)
  );
}

export function isExamPassedStatus(rec) {
  if (!rec) return false;
  const ex = String(rec.examStatus || '').trim().toUpperCase();
  const st = String(rec.status || '').trim().toUpperCase();
  if (rec.passed === true || rec.result?.passed === true) return true;
  if (ex === 'PASSED') return true;
  if (st === 'COMPLETED' && rec.passed !== false && rec.result?.passed !== false && !rec.reEnrollRequired) return true;
  if (ex === 'COMPLETED' && rec.result?.passed !== false && !rec.reEnrollRequired) return true;
  return false;
}

const normVal = (v) => (v || '').toString().replace(/®/g, '').trim().toLowerCase();

export function normalizeLevelKey(levelName) {
  const l = (levelName || '').toString().toLowerCase().trim();
  if (l.includes('foundation') || l.includes('fnd') || l.endsWith('-cf')) return 'foundation';
  if (l.includes('expert') || l.includes('advanced') || l.includes('exp') || l.endsWith('-ce')) return 'expert';
  return 'professional';
}

export function canonicalLevelName(levelNameOrKey) {
  const key = normalizeLevelKey(levelNameOrKey);
  if (key === 'foundation') return 'Foundation Level';
  if (key === 'expert') return 'Expert Level';
  return 'Professional Level';
}

export function getLevelSuffix(levelNameOrKey) {
  const key = normalizeLevelKey(levelNameOrKey);
  if (key === 'foundation') return 'CF';
  if (key === 'expert') return 'CE';
  return 'CP';
}

export function getLevelExamCode(baseCode, levelNameOrKey) {
  const clean = (baseCode || 'AIICQB-CERT')
    .toString()
    .replace(/®/g, '')
    .replace(/-\d+$/, '')
    .replace(/-(CF|CP|CE)$/i, '')
    .trim();
  return `${clean}-${getLevelSuffix(levelNameOrKey)}`;
}

export function getScopedExamId(certificationId, levelNameOrKey) {
  const raw = String(certificationId || '').trim();
  if (!raw) return '';
  if (raw.endsWith('__foundation') || raw.endsWith('__professional') || raw.endsWith('__expert')) {
    return raw;
  }
  return `${raw}__${normalizeLevelKey(levelNameOrKey)}`;
}

export function extractBaseCertId(examId) {
  return String(examId || '').replace(/__(foundation|professional|expert)$/i, '');
}

export function sanitizeFirestoreDocId(raw) {
  return String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '_');
}

export function getExamEnrollmentDocKey(candidateKey, examId) {
  return `${sanitizeFirestoreDocId(candidateKey || 'cand')}__${sanitizeFirestoreDocId(examId || 'exam')}`;
}

export function matchesCandidateEnrollment(record, uid, candidateId, email) {
  if (!record) return false;
  const uidL = (uid || '').toString().trim().toLowerCase();
  const cidL = (candidateId || '').toString().trim().toLowerCase();
  const emailL = (email || '').toString().trim().toLowerCase();

  const recUid = (record.candidateUid || record.uid || '').toString().trim().toLowerCase();
  const recEmail = (record.candidateEmail || record.candidate_email || record.email || '').toString().trim().toLowerCase();
  const recCid = (record.candidateId || record.candidate_id || '').toString().trim().toLowerCase();

  const isGuestUid = (u) => !u || u.startsWith('guest_');
  const isGenericEmail = (e) => !e || e === 'candidate@aicqb.org' || e === 'guest@aiicqb.org';
  const isGenericCid = (c) => !c || c === 'aicqb-cand' || c === 'aiicqb-candidate' || c === 'aiicqb-guest' || c.startsWith('aicqb-cand-');

  const emailMatches = !isGenericEmail(emailL) && !isGenericEmail(recEmail) && recEmail === emailL;

  // Strict cross-account isolation: NEVER match a record explicitly owned by a different email or different non-guest UID
  if (!isGenericEmail(emailL) && !isGenericEmail(recEmail) && recEmail !== emailL) {
    return false;
  }
  if (!isGuestUid(uidL) && !isGuestUid(recUid) && recUid !== uidL && !emailMatches) {
    return false;
  }

  if (!isGuestUid(uidL) && recUid === uidL) return true;
  if (emailMatches) return true;
  if (!isGenericCid(cidL) && !isGenericCid(recCid) && recCid === cidL) return true;
  return false;
}

export function matchesRecordLevel(record, targetLevelName) {
  const recLvl = normalizeLevelKey(
    record?.examLevel || record?.levelName || record?.level || record?.certificationLevel || record?.credentialLevel || record?.selectedExamLevel || 'Professional Level'
  );
  return recLvl === normalizeLevelKey(targetLevelName);
}

function buildExamEnrollmentPayload(payload = {}, existing = null) {
  const canonicalCandidateKey =
    (payload.candidateUid && !String(payload.candidateUid).startsWith('guest_') ? payload.candidateUid : null) ||
    (payload.candidateId && !String(payload.candidateId).startsWith('AICQB-CAND-') ? payload.candidateId : null) ||
    payload.candidateEmail ||
    'guest';
  const rawBaseCertId = extractBaseCertId(payload.certificationId || payload.examId || payload.certificationCode);
  if (!rawBaseCertId) return null;

  const examLevel = canonicalLevelName(payload.examLevel || payload.certificationLevel || payload.levelName || existing?.examLevel || 'Professional Level');
  const levelKey = normalizeLevelKey(examLevel);
  const examId = getScopedExamId(rawBaseCertId, levelKey);

  const docKey = existing?.id && existing.id.includes(`__${levelKey}`)
    ? existing.id
    : getExamEnrollmentDocKey(canonicalCandidateKey, examId);

  const incomingExamStatus = String(payload.examStatus || existing?.examStatus || 'NOT_PURCHASED').toUpperCase();
  const existingExamStatus = String(existing?.examStatus || 'NOT_PURCHASED').toUpperCase();
  const existingPayStatus = String(existing?.paymentStatus || 'NOT_PURCHASED').toUpperCase();

  // Never downgrade a captured/paid/enrolled/completed exam (unless explicit retake/re-enroll reset OR reset from pending/failed)
  const isProtectedPaid =
    existingPayStatus === 'PAID' ||
    ['PAID', 'ENROLLED', 'RE-ENROLLED', 'RE_ENROLLED', 'IN_PROGRESS', 'PASSED', 'COMPLETED', 'EXAM FAILED', 'EXAM_FAILED'].includes(existingExamStatus);

  const allowDowngrade =
    Boolean(payload.allowResetForRetake) ||
    Boolean(payload.isReEnrollment) ||
    (Boolean(payload.allowResetFromPending) && !isProtectedPaid && ['PAYMENT_PENDING', 'PENDING', 'PAYMENT_FAILED', 'NOT_PURCHASED', 'UNPAID', 'FAILED'].includes(existingExamStatus));

  const existingRank = EXAM_STATUS_RANK[existingExamStatus] ?? 0;
  const incomingRank = EXAM_STATUS_RANK[incomingExamStatus] ?? 0;
  const finalExamStatusRaw =
    allowDowngrade
      ? incomingExamStatus
      : existingRank > incomingRank && !['FAILED', 'PAYMENT_FAILED', 'FAILED_MAX_ATTEMPTS', 'EXHAUSTED', 'EXAM FAILED', 'EXAM_FAILED'].includes(existingExamStatus)
        ? existingExamStatus
        : incomingExamStatus;

  const preserveExactDisplayLabel = (rawUpper, incomingOrig, existingOrig) => {
    const candidate = incomingOrig || existingOrig || '';
    if (String(candidate).toUpperCase() === rawUpper) return candidate;
    if (rawUpper === 'EXAM FAILED' || rawUpper === 'EXAM_FAILED' || rawUpper === 'FAILED_MAX_ATTEMPTS' || rawUpper === 'EXHAUSTED') return 'Exam Failed';
    if (rawUpper === 'RE-ENROLLED' || rawUpper === 'RE_ENROLLED') return 'Re-Enrolled';
    if (rawUpper === 'PASSED' || rawUpper === 'COMPLETED') return 'Passed';
    return rawUpper;
  };

  const finalExamStatus = preserveExactDisplayLabel(finalExamStatusRaw, payload.examStatus, existing?.examStatus);
  const finalExamUpper = String(finalExamStatus).toUpperCase();

  const finalPaymentStatus =
    payload.paymentStatus ||
    (['PAID', 'ENROLLED', 'RE-ENROLLED', 'RE_ENROLLED', 'IN_PROGRESS', 'PASSED', 'COMPLETED', 'EXAM FAILED', 'EXAM_FAILED', 'FAILED_MAX_ATTEMPTS', 'EXHAUSTED'].includes(finalExamUpper)
      ? 'Paid'
      : ['PAYMENT_PENDING', 'PENDING'].includes(finalExamUpper)
        ? 'Pending'
        : ['PAYMENT_FAILED', 'FAILED'].includes(finalExamUpper)
          ? 'Failed'
          : existing?.paymentStatus || 'Unpaid');

  const finalEnrollmentStatus =
    payload.enrollmentStatus ||
    (['PASSED', 'COMPLETED'].includes(finalExamUpper)
      ? 'Passed'
      : ['RE-ENROLLED', 'RE_ENROLLED'].includes(finalExamUpper)
        ? 'Re-Enrolled'
        : ['PAID', 'ENROLLED', 'IN_PROGRESS'].includes(finalExamUpper)
          ? (payload.isReEnrollment || existing?.isReEnrollment ? 'Re-Enrolled' : 'Paid')
          : ['EXAM FAILED', 'EXAM_FAILED', 'FAILED_MAX_ATTEMPTS', 'EXHAUSTED'].includes(finalExamUpper)
            ? 'Exam Failed'
            : ['PAYMENT_PENDING', 'PENDING'].includes(finalExamUpper)
              ? 'Pending'
              : ['PAYMENT_FAILED', 'FAILED'].includes(finalExamUpper)
                ? 'Failed'
                : existing?.enrollmentStatus || 'Unpaid');

  const nowIso = new Date().toISOString();
  const examCode = payload.examCode || getLevelExamCode(payload.certificationCode || existing?.certificationCode || rawBaseCertId, levelKey);
  const resolvedLevelId =
    payload.levelId ||
    existing?.levelId ||
    (levelKey === 'foundation' ? 'lvl_fnd' : levelKey === 'expert' ? 'lvl_exp' : 'lvl_prf');

  return {
    ...(existing || {}),
    id: docKey,
    enrollmentId: payload.enrollmentId || existing?.enrollmentId || `ENR-AIICQB-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}`,
    candidateId: (payload.candidateId && !String(payload.candidateId).startsWith('AICQB-CAND-') && !String(payload.candidateId).startsWith('AIICQB-CAND-')) ? payload.candidateId : (existing?.candidateId || canonicalCandidateKey),
    candidateUid: (payload.candidateUid && !String(payload.candidateUid).startsWith('guest_')) ? payload.candidateUid : (existing?.candidateUid || ''),
    candidateEmail: (payload.candidateEmail && payload.candidateEmail !== 'candidate@aicqb.org' && payload.candidateEmail !== 'guest@aiicqb.org') ? payload.candidateEmail.toLowerCase() : (existing?.candidateEmail || '').toLowerCase(),
    candidateName: (payload.candidateName && payload.candidateName !== 'Candidate') ? payload.candidateName : (existing?.candidateName || 'Candidate'),
    certificationId: rawBaseCertId,
    levelId: resolvedLevelId,
    examId,
    examCode,
    certificationCode: payload.certificationCode || existing?.certificationCode || examCode,
    examName: payload.examName || existing?.examName || 'Certification Exam',
    examLevel,
    levelKey,
    examDuration: Number(payload.examDuration || existing?.examDuration || 90),
    passingPercentage: Number(payload.passingPercentage || existing?.passingPercentage || 70),
    scheduleId: payload.scheduleId || existing?.scheduleId || null,
    razorpayOrderId: payload.razorpayOrderId || existing?.razorpayOrderId || null,
    razorpayPaymentId: payload.razorpayPaymentId || existing?.razorpayPaymentId || null,
    paymentId: payload.paymentId || existing?.paymentId || null,
    paymentStatus: finalPaymentStatus,
    enrollmentStatus: finalEnrollmentStatus,
    examStatus: finalExamStatus,
    failureReason: ['PAID', 'ENROLLED', 'IN_PROGRESS', 'COMPLETED'].includes(finalExamStatus)
      ? null
      : (payload.failureReason !== undefined ? payload.failureReason : (existing?.failureReason ?? null)),
    amount: Number(payload.amount ?? existing?.amount ?? 0),
    currency: payload.currency || existing?.currency || 'INR',
    purchasedAt: payload.purchasedAt || existing?.purchasedAt || (finalPaymentStatus === 'PAID' ? nowIso : null),
    paymentTimestamp: payload.paymentTimestamp || payload.purchasedAt || existing?.paymentTimestamp || (finalPaymentStatus === 'PAID' ? nowIso : null),
    startedAt: payload.isReEnrollment ? null : (payload.startedAt || existing?.startedAt || null),
    completedAt: payload.isReEnrollment ? null : (payload.completedAt || existing?.completedAt || null),
    attemptCycle: Number(payload.attemptCycle ?? existing?.attemptCycle ?? 1),
    cycleStartedAt: payload.cycleStartedAt || existing?.cycleStartedAt || existing?.purchasedAt || nowIso,
    reEnrollmentCount: Number(payload.reEnrollmentCount ?? existing?.reEnrollmentCount ?? 0),
    attemptsCompleted: Number(payload.attemptsCompleted ?? existing?.attemptsCompleted ?? 0),
    attemptsRemaining: Number(payload.attemptsRemaining ?? existing?.attemptsRemaining ?? 3),
    totalAttemptsAllowed: Number(payload.totalAttemptsAllowed ?? existing?.totalAttemptsAllowed ?? 3),
    reEnrollRequired: payload.reEnrollRequired !== undefined ? Boolean(payload.reEnrollRequired) : (['EXAM FAILED', 'EXAM_FAILED', 'FAILED_MAX_ATTEMPTS', 'EXHAUSTED'].includes(finalExamUpper) ? true : Boolean(existing?.reEnrollRequired)),
    result: payload.isReEnrollment ? null : (payload.result !== undefined ? payload.result : (existing?.result ?? null)),
    createdAt: existing?.createdAt || payload.createdAt || nowIso,
    updatedAt: nowIso,
  };
}

function findLocalMatchingExamEnrollment(payload = {}) {
  const rawBaseCertId = extractBaseCertId(payload.certificationId || payload.examId || payload.certificationCode);
  const examLevel = canonicalLevelName(payload.examLevel || payload.certificationLevel || payload.levelName || 'Professional Level');
  const levelKey = normalizeLevelKey(examLevel);
  const examId = getScopedExamId(rawBaseCertId, levelKey);

  return db.findOne(
    'examEnrollments',
    e =>
      matchesCandidateEnrollment(e, payload.candidateUid, payload.candidateId, payload.candidateEmail) &&
      (e.examId === examId ||
        (extractBaseCertId(e.certificationId || e.examId) === rawBaseCertId &&
          normalizeLevelKey(e.examLevel || 'Professional Level') === levelKey) ||
        (payload.certificationCode &&
          normVal(extractBaseCertId(e.certificationCode || e.examCode)) === normVal(extractBaseCertId(payload.certificationCode)) &&
          normalizeLevelKey(e.examLevel || 'Professional Level') === levelKey))
  );
}

/**
 * Synchronous local + async Firestore mirror upsert keyed by candidateId + examId.
 */
export function upsertExamEnrollment(payload = {}) {
  const existing = findLocalMatchingExamEnrollment(payload);
  const record = buildExamEnrollmentPayload(payload, existing);
  if (!record) return null;
  return db.setDoc('examEnrollments', record.id, record);
}

/**
 * Atomic Firestore transaction upsert keyed by candidateId + examId.
 * Guarantees idempotent creation and protects captured/enrolled records across concurrent webhook/callback writes.
 */
export async function upsertExamEnrollmentAtomic(payload = {}, { strict = false } = {}) {
  const existingLocal = findLocalMatchingExamEnrollment(payload);
  const initialRecord = buildExamEnrollmentPayload(payload, existingLocal);
  if (!initialRecord) return null;

  const fsDb = getFirestore();
  if (!fsDb) {
    return db.setDoc('examEnrollments', initialRecord.id, initialRecord);
  }

  try {
    const docRef = fsDb.collection('examEnrollments').doc(String(initialRecord.id));
    const committedRecord = await fsDb.runTransaction(async (tx) => {
      const snap = await tx.get(docRef);
      const existingRemote = snap.exists ? { id: snap.id, ...snap.data() } : existingLocal;
      const merged = buildExamEnrollmentPayload(payload, existingRemote || existingLocal);
      tx.set(
        docRef,
        {
          ...merged,
          syncedToFirestoreAt: admin.firestore.FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
      return merged;
    });
    db.hydrateDoc('examEnrollments', committedRecord.id, committedRecord);
    notifyCollectionChange('examEnrollments', 'upsert', committedRecord.id);
    return committedRecord;
  } catch (err) {
    console.warn(`[examEnrollments] Transaction failure (${initialRecord.id}):`, err.message);
    if (strict) {
      throw new Error(`Firestore enrollment persistence failed: ${err.message}`);
    }
    return db.setDoc('examEnrollments', initialRecord.id, initialRecord);
  }
}

const candidateHydrationInFlight = new Map();
const candidateHydratedAt = new Map();
const CANDIDATE_HYDRATION_TTL_MS = 20000;

export function invalidateCandidateHydration(uid, candidateId, email) {
  [uid, candidateId, email ? String(email).toLowerCase().trim() : null].filter(Boolean).forEach((k) => {
    candidateHydratedAt.delete(String(k));
  });
}

/**
 * Pull candidate's cloud Firestore state across core exam/payment collections into local container cache
 * so Vercel serverless containers and multi-device logins always see Firestore as single source of truth.
 * Deduplicates concurrent bursts & applies a short TTL so portal loads stay fast.
 */
export async function hydrateCandidateStateFromFirestore(uid, candidateId, email, { strict = false, force = false } = {}) {
  const fbStatus = getFirebaseStatus();
  if (!fbStatus.isConnected) return false;

  const emailLower = email ? String(email).trim().toLowerCase() : '';
  const dedupKey = `${uid || ''}::${candidateId || ''}::${emailLower}`;
  if (!force && !strict) {
    const lastTs = Math.max(
      uid ? Number(candidateHydratedAt.get(String(uid)) || 0) : 0,
      candidateId ? Number(candidateHydratedAt.get(String(candidateId)) || 0) : 0,
      emailLower ? Number(candidateHydratedAt.get(emailLower) || 0) : 0
    );
    if (lastTs && Date.now() - lastTs < CANDIDATE_HYDRATION_TTL_MS) {
      return true;
    }
    const existingInFlight =
      candidateHydrationInFlight.get(dedupKey) ||
      (uid ? candidateHydrationInFlight.get(`uid:${uid}`) : null);
    if (existingInFlight) {
      return existingInFlight;
    }
  }

  const collections = [
    'payments',
    'enrollments',
    'examEnrollments',
    'examRegistrations',
    'examSchedules',
    'results',
    'certificates',
    'examAttempts',
  ];

  const runPromise = (async () => {
    try {
      await Promise.all(
        collections.map(async (col) => {
          const queryPromises = [];
          if (uid) queryPromises.push(fetchCollectionFromFirestore(col, ref => ref.where('candidateUid', '==', uid), { strict, timeoutMs: 5000 }));
          if (candidateId) queryPromises.push(fetchCollectionFromFirestore(col, ref => ref.where('candidateId', '==', candidateId), { strict, timeoutMs: 5000 }));
          if (emailLower) queryPromises.push(fetchCollectionFromFirestore(col, ref => ref.where('candidateEmail', '==', emailLower), { strict, timeoutMs: 5000 }));
          const batches = await Promise.all(queryPromises);
          for (const docs of batches) {
            for (const doc of docs) {
              if (!doc || !doc.id) continue;
              const localExisting = db.findOne(col, item => item.id === doc.id);
              const remotePayDone = col === 'payments' && (doc.paymentStatus === 'success' || doc.payment_status === 'successful');
              const localPayDone = col === 'payments' && localExisting && (localExisting.paymentStatus === 'success' || localExisting.payment_status === 'successful');
              const remoteUpdatedMs = doc.updatedAt ? new Date(doc.updatedAt).getTime() : 0;
              const localUpdatedMs = localExisting?.updatedAt ? new Date(localExisting.updatedAt).getTime() : 0;

              if (!localExisting || (remotePayDone && !localPayDone) || (!localPayDone && remoteUpdatedMs > localUpdatedMs + 500)) {
                db.hydrateDoc(col, doc.id, doc);
              }
            }
          }
        })
      );
      [uid, candidateId, emailLower].filter(Boolean).forEach((k) => {
        candidateHydratedAt.set(String(k), Date.now());
      });
      return true;
    } catch (err) {
      console.warn('[Firestore] Candidate state hydration warning:', err.message);
      if (strict) throw err;
      return false;
    } finally {
      candidateHydrationInFlight.delete(dedupKey);
      if (uid) candidateHydrationInFlight.delete(`uid:${uid}`);
    }
  })();

  if (!strict) {
    candidateHydrationInFlight.set(dedupKey, runPromise);
    if (uid) candidateHydrationInFlight.set(`uid:${uid}`, runPromise);
  }
  return runPromise;
}

/**
 * Fetch candidate's level-scoped examEnrollments using Firestore as single source of truth when connected.
 */
export async function getCandidateExamEnrollments(uid, candidateId, email, { strictFirestore = false } = {}) {
  const fbStatus = getFirebaseStatus();
  if (fbStatus.isConnected) {
    try {
      await hydrateCandidateStateFromFirestore(uid, candidateId, email, { strict: strictFirestore });
      const eeBatches = [db.find('examEnrollments', e => matchesCandidateEnrollment(e, uid, candidateId, email))];

      for (const docs of eeBatches) {
        for (const doc of docs) {
          if (doc && doc.id && (doc.examId || doc.certificationId)) {
            const normalizedLvl = canonicalLevelName(doc.examLevel || 'Professional Level');
            const scopedId = getScopedExamId(extractBaseCertId(doc.certificationId || doc.examId), normalizedLvl);
            const normalizedDoc = {
              ...doc,
              certificationId: extractBaseCertId(doc.certificationId || doc.examId),
              examId: scopedId,
              examLevel: normalizedLvl,
              levelKey: normalizeLevelKey(normalizedLvl),
            };
            if (!matchesCandidateEnrollment(normalizedDoc, uid, candidateId, email)) continue;
            const localExisting = db.findOne('examEnrollments', e => e.id === doc.id || (matchesCandidateEnrollment(e, uid, candidateId, email) && e.examId === scopedId));
            const localRank = EXAM_STATUS_RANK[String(localExisting?.examStatus || 'NOT_PURCHASED').toUpperCase()] ?? 0;
            const remoteRank = EXAM_STATUS_RANK[String(doc.examStatus || 'NOT_PURCHASED').toUpperCase()] ?? 0;
            const localUpdatedMs = localExisting?.updatedAt ? new Date(localExisting.updatedAt).getTime() : 0;
            const remoteUpdatedMs = doc.updatedAt ? new Date(doc.updatedAt).getTime() : 0;
            const isStaleRemotePending =
              (localExisting?.examStatus === 'NOT_PURCHASED' || localExisting?.examStatus === 'PAYMENT_FAILED') &&
              doc.examStatus === 'PAYMENT_PENDING' &&
              localUpdatedMs >= remoteUpdatedMs;
            if (!isStaleRemotePending && (!localExisting || remoteUpdatedMs > localUpdatedMs + 500 || (remoteRank > localRank && remoteUpdatedMs >= localUpdatedMs))) {
              db.hydrateDoc('examEnrollments', doc.id, normalizedDoc);
            }
          }
        }
      }
    } catch (err) {
      console.warn('[examEnrollments] Firestore sync read warning:', err.message);
      if (strictFirestore) throw err;
    }
  }

  // Backfill legacy enrollments chronologically (oldest -> newest, skipping superseded cycles and unpaid/pending/failed records)
  const enrollments = db
    .find('enrollments', e => matchesCandidateEnrollment(e, uid, candidateId, email) && !e.supersededByEnrollmentId && isVerifiedPaidEnrollmentRecord(e))
    .sort((a, b) => new Date(a.purchasedAt || a.createdAt || 0).getTime() - new Date(b.purchasedAt || b.createdAt || 0).getTime());
  const payments = db.find('payments', p => matchesCandidateEnrollment(p, uid, candidateId, email));
  const schedules = db.find('examSchedules', s => matchesCandidateEnrollment(s, uid, candidateId, email));
  const certificates = db.find('certificates', c => matchesCandidateEnrollment(c, uid, candidateId, email));
  const results = db.find('results', r => matchesCandidateEnrollment(r, uid, candidateId, email));

  for (const enr of enrollments) {
    const cId = enr.certificationId || enr.certification_id;
    const cCode = enr.certificationCode;
    const enrLevel = canonicalLevelName(enr.certificationLevel || enr.certification_level || enr.examLevel || 'Professional Level');
    const enrLvlKey = normalizeLevelKey(enrLevel);

    const matchedCert = certificates.find(
      c => (c.certificationId === cId || (cCode && normVal(c.certificationCode) === normVal(cCode))) &&
        normalizeLevelKey(c.credentialLevel || c.certificationLevel || enrLevel) === enrLvlKey
    );
    const matchedResult = results.find(
      r => (r.certificationId === cId || (cCode && normVal(r.certificationCode) === normVal(cCode))) &&
        normalizeLevelKey(r.certificationLevel || r.examLevel || enrLevel) === enrLvlKey &&
        r.passed === true
    );
    const matchedSched = schedules.find(
      s => (s.certificationId === cId || (cCode && normVal(s.certificationCode) === normVal(cCode))) &&
        normalizeLevelKey(s.level || s.examLevel || s.certificationLevel || enrLevel) === enrLvlKey
    );
    const matchedPay = payments.find(p =>
      (p.paymentId && enr.paymentId && p.paymentId === enr.paymentId) ||
      ((p.payment_status === 'successful' || p.paymentStatus === 'success') &&
        (p.certificationId === cId || (cCode && normVal(p.certificationCode) === normVal(cCode))) &&
        normalizeLevelKey(p.certificationLevel || p.levelName || enrLevel) === enrLvlKey)
    );

    const enrStatusLower = String(enr.status || '').toLowerCase();
    const enrExUpper = String(enr.examStatus || '').toUpperCase();
    const isDone =
      Boolean(matchedCert) ||
      Boolean(matchedResult) ||
      enrStatusLower === 'completed' ||
      enrExUpper === 'PASSED' ||
      (enrExUpper === 'COMPLETED' && !enr.reEnrollRequired);
    const legacyComp = enr.attemptsCompleted !== undefined && enr.attemptsCompleted !== null ? Number(enr.attemptsCompleted) : null;
    const isLegacyPrematureFail = legacyComp !== null && legacyComp > 0 && legacyComp < 3 && Number(enr.totalAttemptsAllowed || 1) < 3;
    const isFailedEnr =
      !isDone &&
      !isLegacyPrematureFail &&
      (isExamFailedStatus(enr) || enrStatusLower === 'exhausted' || enrStatusLower === 'exam_failed');
    const isInProg = !isDone && !isFailedEnr && enrExUpper === 'IN_PROGRESS';
    const isReEnr = Boolean(enr.isReEnrollment || enr.reEnrolled || Number(enr.reEnrollmentCount || 0) > 0);

    upsertExamEnrollment({
      enrollmentId: enr.enrollmentId || enr.id,
      candidateId: enr.candidateId || candidateId,
      candidateUid: enr.candidateUid || uid,
      candidateEmail: enr.candidateEmail || email,
      candidateName: enr.candidateName,
      certificationId: cId,
      examId: getScopedExamId(cId || cCode, enrLevel),
      examCode: getLevelExamCode(cCode, enrLevel),
      certificationCode: cCode,
      examName: enr.certificationName,
      examLevel: enrLevel,
      examDuration: enr.examDuration || matchedSched?.durationMinutes || 90,
      passingPercentage: enr.passingPercentage || 70,
      scheduleId: matchedSched?.id || matchedSched?.scheduleId || enr.scheduleId,
      razorpayOrderId: matchedPay?.razorpayOrderId || matchedPay?.razorpay_order_id,
      razorpayPaymentId: matchedPay?.razorpayPaymentId || matchedPay?.razorpay_payment_id,
      paymentId: matchedPay?.paymentId || enr.paymentId,
      paymentStatus: 'Paid',
      enrollmentStatus: isDone ? 'Passed' : isFailedEnr ? 'Exam Failed' : isReEnr ? 'Re-Enrolled' : 'Paid',
      examStatus: isDone ? 'Passed' : isFailedEnr ? 'Exam Failed' : isInProg ? 'IN_PROGRESS' : isReEnr ? 'Re-Enrolled' : 'ENROLLED',
      reEnrollRequired: isFailedEnr,
      attemptCycle: Number(enr.attemptCycle || matchedSched?.attemptCycle || 1),
      cycleStartedAt: enr.cycleStartedAt || matchedSched?.cycleStartedAt || enr.purchasedAt,
      reEnrollmentCount: Number(enr.reEnrollmentCount || 0),
      attemptsCompleted: Number(enr.attemptsCompleted ?? (isFailedEnr ? 3 : 0)),
      attemptsRemaining: Number(enr.attemptsRemaining ?? (isFailedEnr ? 0 : 3)),
      totalAttemptsAllowed: Math.max(3, Number(enr.totalAttemptsAllowed || 3)),
      amount: enr.amount || matchedPay?.amount || 0,
      currency: enr.currency || matchedPay?.currency || 'INR',
      purchasedAt: enr.purchasedAt || enr.enrollmentDate || enr.createdAt || matchedPay?.paidAt,
      paymentTimestamp: enr.purchasedAt || matchedPay?.paidAt || enr.createdAt,
      startedAt: enr.startedAt || null,
      completedAt: enr.completedAt || matchedCert?.issueDate || null,
      result: matchedResult ? { score: matchedResult.score, maxScore: matchedResult.maxScore, percentage: matchedResult.percentage, passed: matchedResult.passed } : null,
    });
  }

  // Recovery sweep: ensure every verified PAID payment has an ACTIVE examEnrollment even if initial write failed transiently
  const verifiedPayments = payments.filter(p => p.payment_status === 'successful' || p.paymentStatus === 'success' || String(p.paymentStatus || '').toUpperCase() === 'PAID');
  for (const pay of verifiedPayments) {
    const cId = pay.certificationId || pay.certification_id;
    const cCode = pay.certificationCode;
    if (!cId && !cCode) continue;
    const pLevel = canonicalLevelName(pay.certificationLevel || pay.certification_level || pay.levelName || 'Professional Level');
    const scopedId = getScopedExamId(cId || cCode, pLevel);
    const alreadyEe = db.findOne(
      'examEnrollments',
      e => matchesCandidateEnrollment(e, uid, candidateId, email) && e.examId === scopedId && String(e.paymentStatus || '').toUpperCase() === 'PAID'
    );
    if (!alreadyEe) {
      await upsertExamEnrollmentAtomic({
        enrollmentId: pay.enrollmentId || pay.enrollment_id,
        candidateId: pay.candidateId || candidateId,
        candidateUid: pay.candidateUid || uid,
        candidateEmail: pay.candidateEmail || email,
        candidateName: pay.candidateName,
        certificationId: cId,
        levelId: pay.levelId,
        examId: scopedId,
        examCode: getLevelExamCode(cCode, pLevel),
        certificationCode: cCode,
        examName: pay.certificationName || 'Certification Exam',
        examLevel: pLevel,
        examDuration: pay.examDuration || 90,
        passingPercentage: pay.passingPercentage || 70,
        scheduleId: pay.scheduleId || pay.schedule_id,
        razorpayOrderId: pay.razorpayOrderId || pay.razorpay_order_id,
        razorpayPaymentId: pay.razorpayPaymentId || pay.razorpay_payment_id,
        paymentId: pay.paymentId || pay.id,
        paymentStatus: 'Paid',
        enrollmentStatus: pay.isReEnrollment ? 'Re-Enrolled' : 'Paid',
        examStatus: pay.isReEnrollment ? 'Re-Enrolled' : 'ENROLLED',
        isReEnrollment: Boolean(pay.isReEnrollment),
        attemptsCompleted: 0,
        attemptsRemaining: 3,
        totalAttemptsAllowed: 3,
        amount: pay.amount || 0,
        currency: pay.currency || 'INR',
        purchasedAt: pay.paidAt || pay.createdAt,
        paymentTimestamp: pay.paymentTimestamp || pay.paidAt || pay.createdAt,
      }).catch(() => null);
    }
  }

  return db.find('examEnrollments', e => matchesCandidateEnrollment(e, uid, candidateId, email) && isVerifiedPaidEnrollmentRecord(e));
}

function decodeFirestoreRestValue(val) {
  if (!val || typeof val !== 'object') return null;
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('timestampValue' in val) return val.timestampValue;
  if ('nullValue' in val) return null;
  if ('arrayValue' in val) return (val.arrayValue?.values || []).map(decodeFirestoreRestValue);
  if ('mapValue' in val) {
    const out = {};
    for (const [k, v] of Object.entries(val.mapValue?.fields || {})) {
      out[k] = decodeFirestoreRestValue(v);
    }
    return out;
  }
  return null;
}

/**
 * Cryptographically authenticated Firestore REST read using the signed-in candidate's
 * Firebase ID token when Firebase Admin SDK is uninitialized on serverless cold starts.
 */
export async function fetchExamEnrollmentViaFirebaseUserToken({ firebaseIdToken, docIds = [], uid } = {}) {
  if (!firebaseIdToken || !docIds.length) return null;
  const projectId = process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || 'aiicqb';
  const dbId = process.env.FIRESTORE_DATABASE_ID || 'defalut';

  for (const rawDocId of docIds) {
    if (!rawDocId) continue;
    const cleanId = String(rawDocId).trim();
    try {
      const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(dbId)}/documents/examEnrollments/${encodeURIComponent(cleanId)}`;
      const resp = await fetch(url, {
        headers: { Authorization: `Bearer ${firebaseIdToken}` },
      });
      if (!resp.ok) continue;
      const docJson = await resp.json();
      if (!docJson?.fields) continue;
      const decoded = {};
      for (const [k, v] of Object.entries(docJson.fields)) {
        decoded[k] = decodeFirestoreRestValue(v);
      }
      decoded.id = cleanId;
      if (uid && decoded.candidateUid && decoded.candidateUid !== uid) continue;
      if (String(decoded.paymentStatus || '').toUpperCase() === 'PAID') {
        db.hydrateDoc('examEnrollments', cleanId, decoded);
        return decoded;
      }
    } catch (_) {}
  }
  return null;
}
