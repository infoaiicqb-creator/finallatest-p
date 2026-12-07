import db from '../config/db.js';
import { fetchCollectionFromFirestore, getFirebaseStatus } from '../config/firebase.js';

export const EXAM_STATUS_RANK = {
  NOT_PURCHASED: 0,
  FAILED: 0,
  PAYMENT_PENDING: 1,
  PAID: 2,
  ENROLLED: 3,
  IN_PROGRESS: 4,
  COMPLETED: 5,
};

const normVal = (v) => (v || '').toString().replace(/®/g, '').trim().toLowerCase();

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
  if (uidL && ((record.candidateUid || '').toLowerCase() === uidL || (record.uid || '').toLowerCase() === uidL)) return true;
  if (cidL && ((record.candidateId || '').toLowerCase() === cidL || (record.candidate_id || '').toLowerCase() === cidL)) return true;
  if (emailL && ((record.candidateEmail || '').toLowerCase() === emailL || (record.candidate_email || '').toLowerCase() === emailL)) return true;
  return false;
}

/**
 * Create or update a canonical examEnrollments record keyed by candidateId + examId
 * to prevent duplicate enrollments and mirror immediately to Firebase Firestore.
 */
export function upsertExamEnrollment(payload = {}) {
  const canonicalCandidateKey =
    (payload.candidateId && !String(payload.candidateId).startsWith('AICQB-CAND-') ? payload.candidateId : null) ||
    payload.candidateUid ||
    payload.candidateEmail ||
    'guest';
  const examId = payload.examId || payload.certificationId || payload.certificationCode;
  if (!examId) return null;

  // Locate any existing record for the same candidate + exam across possible identifiers
  const existing = db.findOne(
    'examEnrollments',
    e =>
      matchesCandidateEnrollment(e, payload.candidateUid, payload.candidateId, payload.candidateEmail) &&
      (e.examId === examId ||
        e.certificationId === examId ||
        (payload.certificationCode && normVal(e.certificationCode || e.examCode) === normVal(payload.certificationCode)))
  );

  const docKey = existing?.id || getExamEnrollmentDocKey(canonicalCandidateKey, examId);
  const incomingExamStatus = String(payload.examStatus || existing?.examStatus || 'NOT_PURCHASED').toUpperCase();
  const existingExamStatus = String(existing?.examStatus || 'NOT_PURCHASED').toUpperCase();

  // Never let an older/pending callback downgrade an active or completed exam
  // (allow explicit retake reset OR reverting PAYMENT_PENDING on cancelled/failed payment)
  const allowDowngrade =
    Boolean(payload.allowResetForRetake) ||
    (Boolean(payload.allowResetFromPending) && existingExamStatus === 'PAYMENT_PENDING');
  const existingRank = EXAM_STATUS_RANK[existingExamStatus] ?? 0;
  const incomingRank = EXAM_STATUS_RANK[incomingExamStatus] ?? 0;
  const finalExamStatus =
    !allowDowngrade && existingRank > incomingRank && existingExamStatus !== 'FAILED'
      ? existingExamStatus
      : incomingExamStatus;

  const finalPaymentStatus =
    payload.paymentStatus ||
    existing?.paymentStatus ||
    (finalExamStatus === 'PAID' || finalExamStatus === 'ENROLLED' || finalExamStatus === 'IN_PROGRESS' || finalExamStatus === 'COMPLETED'
      ? 'PAID'
      : finalExamStatus === 'PAYMENT_PENDING'
        ? 'PAYMENT_PENDING'
        : 'NOT_PURCHASED');

  const finalEnrollmentStatus =
    payload.enrollmentStatus ||
    existing?.enrollmentStatus ||
    (['PAID', 'ENROLLED', 'IN_PROGRESS', 'COMPLETED'].includes(finalExamStatus)
      ? 'ENROLLED'
      : finalExamStatus === 'PAYMENT_PENDING'
        ? 'PENDING'
        : 'NOT_ENROLLED');

  const nowIso = new Date().toISOString();
  const record = {
    ...(existing || {}),
    id: docKey,
    enrollmentId: payload.enrollmentId || existing?.enrollmentId || `ENR-AICQB-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`,
    candidateId: payload.candidateId || existing?.candidateId || canonicalCandidateKey,
    candidateUid: payload.candidateUid || existing?.candidateUid || '',
    candidateEmail: (payload.candidateEmail || existing?.candidateEmail || '').toLowerCase(),
    candidateName: payload.candidateName || existing?.candidateName || 'Candidate',
    examId,
    certificationId: payload.certificationId || existing?.certificationId || examId,
    examCode: payload.examCode || payload.certificationCode || existing?.examCode || '',
    certificationCode: payload.certificationCode || payload.examCode || existing?.certificationCode || '',
    examName: payload.examName || existing?.examName || 'Certification Exam',
    examLevel: payload.examLevel || existing?.examLevel || 'Professional Level',
    examDuration: Number(payload.examDuration || existing?.examDuration || 90),
    passingPercentage: Number(payload.passingPercentage || existing?.passingPercentage || 70),
    scheduleId: payload.scheduleId || existing?.scheduleId || null,
    razorpayOrderId: payload.razorpayOrderId || existing?.razorpayOrderId || null,
    razorpayPaymentId: payload.razorpayPaymentId || existing?.razorpayPaymentId || null,
    paymentId: payload.paymentId || existing?.paymentId || null,
    paymentStatus: finalPaymentStatus,
    enrollmentStatus: finalEnrollmentStatus,
    examStatus: finalExamStatus,
    amount: Number(payload.amount ?? existing?.amount ?? 0),
    currency: payload.currency || existing?.currency || 'INR',
    purchasedAt: payload.purchasedAt || existing?.purchasedAt || (finalPaymentStatus === 'PAID' ? nowIso : null),
    startedAt: payload.startedAt || existing?.startedAt || null,
    completedAt: payload.completedAt || existing?.completedAt || null,
    updatedAt: nowIso,
  };

  return db.setDoc('examEnrollments', docKey, record);
}

/**
 * Fetch candidate's examEnrollments using Firestore as single source of truth when connected,
 * backfilling any legacy enrollments/payments/certificates cleanly.
 */
export async function getCandidateExamEnrollments(uid, candidateId, email) {
  const fbStatus = getFirebaseStatus();
  if (fbStatus.isConnected) {
    try {
      const queries = [];
      if (candidateId) {
        queries.push(fetchCollectionFromFirestore('examEnrollments', ref => ref.where('candidateId', '==', candidateId)));
      }
      if (uid) {
        queries.push(fetchCollectionFromFirestore('examEnrollments', ref => ref.where('candidateUid', '==', uid)));
      }
      if (email) {
        queries.push(fetchCollectionFromFirestore('examEnrollments', ref => ref.where('candidateEmail', '==', email.toLowerCase())));
      }
      const batches = await Promise.all(queries);
      for (const docs of batches) {
        for (const doc of docs) {
          if (doc && doc.id && doc.examId) {
            const localExisting = db.findOne('examEnrollments', e => e.id === doc.id);
            const localRank = EXAM_STATUS_RANK[String(localExisting?.examStatus || 'NOT_PURCHASED').toUpperCase()] ?? 0;
            const remoteRank = EXAM_STATUS_RANK[String(doc.examStatus || 'NOT_PURCHASED').toUpperCase()] ?? 0;
            const localUpdatedMs = localExisting?.updatedAt ? new Date(localExisting.updatedAt).getTime() : 0;
            const remoteUpdatedMs = doc.updatedAt ? new Date(doc.updatedAt).getTime() : 0;
            const isStaleRemotePending =
              localExisting?.examStatus === 'NOT_PURCHASED' &&
              doc.examStatus === 'PAYMENT_PENDING' &&
              localUpdatedMs >= remoteUpdatedMs;
            if (!isStaleRemotePending && (!localExisting || remoteRank >= localRank)) {
              db.setDoc('examEnrollments', doc.id, doc);
            }
          }
        }
      }
    } catch (err) {
      console.warn('[examEnrollments] Firestore sync read warning:', err.message);
    }
  }

  // Ensure legacy enrollments / verified payments / certificates are also reflected in examEnrollments
  const enrollments = db.find('enrollments', e => matchesCandidateEnrollment(e, uid, candidateId, email));
  const payments = db.find('payments', p => matchesCandidateEnrollment(p, uid, candidateId, email));
  const schedules = db.find('examSchedules', s => matchesCandidateEnrollment(s, uid, candidateId, email));
  const certificates = db.find('certificates', c => matchesCandidateEnrollment(c, uid, candidateId, email));

  for (const enr of enrollments) {
    const cId = enr.certificationId || enr.certification_id;
    const cCode = enr.certificationCode;
    const matchedCert = certificates.find(c => c.certificationId === cId || (cCode && normVal(c.certificationCode) === normVal(cCode)));
    const matchedSched = schedules.find(s => s.certificationId === cId || (cCode && normVal(s.certificationCode) === normVal(cCode)));
    const matchedPay = payments.find(p =>
      (p.paymentId && enr.paymentId && p.paymentId === enr.paymentId) ||
      ((p.payment_status === 'successful' || p.paymentStatus === 'success') && (p.certificationId === cId || (cCode && normVal(p.certificationCode) === normVal(cCode))))
    );

    const isDone =
      Boolean(matchedCert) ||
      String(enr.status || '').toLowerCase() === 'completed' ||
      String(enr.examStatus || '').toUpperCase() === 'PASSED' ||
      String(enr.examStatus || '').toUpperCase() === 'COMPLETED';
    const isInProg = !isDone && String(enr.examStatus || '').toUpperCase() === 'IN_PROGRESS';

    upsertExamEnrollment({
      enrollmentId: enr.enrollmentId || enr.id,
      candidateId: candidateId || enr.candidateId,
      candidateUid: uid || enr.candidateUid,
      candidateEmail: email || enr.candidateEmail,
      candidateName: enr.candidateName,
      examId: cId || cCode,
      certificationId: cId,
      examCode: cCode,
      certificationCode: cCode,
      examName: enr.certificationName,
      examLevel: enr.certificationLevel || enr.certification_level || 'Professional Level',
      examDuration: enr.examDuration || matchedSched?.durationMinutes || 90,
      passingPercentage: enr.passingPercentage || 70,
      scheduleId: matchedSched?.id || matchedSched?.scheduleId || enr.scheduleId,
      razorpayOrderId: matchedPay?.razorpayOrderId || matchedPay?.razorpay_order_id,
      razorpayPaymentId: matchedPay?.razorpayPaymentId || matchedPay?.razorpay_payment_id,
      paymentId: matchedPay?.paymentId || enr.paymentId,
      paymentStatus: 'PAID',
      enrollmentStatus: 'ENROLLED',
      examStatus: isDone ? 'COMPLETED' : isInProg ? 'IN_PROGRESS' : 'ENROLLED',
      amount: enr.amount || matchedPay?.amount || 0,
      currency: enr.currency || matchedPay?.currency || 'INR',
      purchasedAt: enr.enrollmentDate || enr.createdAt || matchedPay?.paidAt,
      startedAt: enr.startedAt || null,
      completedAt: enr.completedAt || matchedCert?.issueDate || null,
    });
  }

  return db.find('examEnrollments', e => matchesCandidateEnrollment(e, uid, candidateId, email));
}
