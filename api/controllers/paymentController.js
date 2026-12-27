import crypto from 'crypto';
import os from 'os';
import db from '../config/db.js';
import {
  getFirestore,
  syncDocToFirestore,
  updateDocInFirestore,
  fetchCollectionFromFirestore,
  getFirebaseStatus,
} from '../config/firebase.js';
import {
  razorpay,
  verifyPaymentSignature,
  verifyWebhookSignature,
  key_id,
  getRazorpayInstance,
  getRazorpayKeyId,
  validateRazorpayConfig,
} from '../config/razorpay.js';
import { logAudit } from '../middleware/auth.js';
import { resolveServerLevelPricing } from '../services/pricingService.js';
import {
  upsertExamEnrollment,
  upsertExamEnrollmentAtomic,
  hydrateCandidateStateFromFirestore,
  invalidateCandidateHydration,
  getCandidateExamEnrollments,
  matchesCandidateEnrollment,
  isVerifiedPaidEnrollmentRecord,
  isExamFailedStatus,
  isExamPassedStatus,
  normalizeLevelKey,
  canonicalLevelName,
  getScopedExamId,
  getLevelExamCode,
  matchesRecordLevel,
} from '../services/examEnrollmentService.js';
import {
  resolveOrCreateCanonicalCandidateId,
  generateNextRegistrationId,
  generateNextEnrollmentId,
  generateNextInvoiceId,
} from '../services/candidateIdService.js';
import { sendPaymentConfirmationEmail } from '../services/emailService.js';

const fulfillmentMutexMap = new Map();
async function withPaymentFulfillmentLock(lockKey, fn) {
  const key = String(lockKey || `lock_${Date.now()}`);
  const prev = fulfillmentMutexMap.get(key) || Promise.resolve();
  const next = prev.then(fn, fn);
  fulfillmentMutexMap.set(key, next.catch(() => {}));
  try {
    return await next;
  } finally {
    if (fulfillmentMutexMap.get(key) === next) {
      fulfillmentMutexMap.delete(key);
    }
  }
}

const lifecycleMutexMap = new Map();
async function withPaymentLifecycleLock(lockKey, fn) {
  const key = String(lockKey || `lifecycle_${Date.now()}`);
  const prev = lifecycleMutexMap.get(key) || Promise.resolve();
  const next = prev.then(fn, fn);
  lifecycleMutexMap.set(key, next.catch(() => {}));
  try {
    return await next;
  } finally {
    if (lifecycleMutexMap.get(key) === next) {
      lifecycleMutexMap.delete(key);
    }
  }
}

async function isPaymentDeletedTombstone({ paymentId, razorpayOrderId, razorpayPaymentId } = {}) {
  const candidates = [paymentId, razorpayOrderId, razorpayPaymentId]
    .filter(Boolean)
    .map(v => String(v).replace(/[^a-zA-Z0-9_-]/g, '_'));
  if (candidates.length === 0) return false;

  for (const key of candidates) {
    const localHit = db.findOne('paymentIdempotency', d => d && (d.id === `deleted_${key}` || d.key === key));
    if (localHit) return true;
  }

  const fsDb = getFirestore();
  if (!fsDb) return false;
  try {
    const checks = await Promise.all(
      candidates.map(key => fsDb.collection('paymentIdempotency').doc(`deleted_${key}`).get().catch(() => null))
    );
    for (let i = 0; i < checks.length; i++) {
      const snap = checks[i];
      if (snap && snap.exists) {
        db.hydrateDoc('paymentIdempotency', snap.id, { id: snap.id, ...snap.data() });
        return true;
      }
    }
  } catch (_) {}
  return false;
}

async function claimPaymentEventIdempotency({ razorpayPaymentId, razorpayOrderId, paymentId, source }) {
  const fsDb = getFirestore();
  const rzpKey = razorpayPaymentId ? `rzp_${String(razorpayPaymentId).replace(/[^a-zA-Z0-9_-]/g, '_')}` : null;
  if (!fsDb || !rzpKey) return { allowed: true };
  try {
    const ref = fsDb.collection('paymentIdempotency').doc(rzpKey);
    return await fsDb.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (snap.exists) {
        const data = snap.data() || {};
        if (data.deleted === true) {
          return { allowed: false, reason: 'deleted_payment', paymentId: data.paymentId || null };
        }
        if (data.status === 'completed' || data.status === 'processing') {
          return { allowed: false, duplicate: true, existingPaymentId: data.paymentId || null };
        }
      }
      tx.set(ref, {
        id: rzpKey,
        razorpayPaymentId,
        razorpayOrderId: razorpayOrderId || null,
        paymentId: paymentId || null,
        status: 'processing',
        source: source || 'unknown',
        claimedAt: new Date().toISOString(),
      }, { merge: true });
      return { allowed: true };
    });
  } catch (_) {
    return { allowed: true };
  }
}

async function finalizePaymentEventIdempotency({ razorpayPaymentId, paymentId, status = 'completed' }) {
  const fsDb = getFirestore();
  const rzpKey = razorpayPaymentId ? `rzp_${String(razorpayPaymentId).replace(/[^a-zA-Z0-9_-]/g, '_')}` : null;
  if (!fsDb || !rzpKey) return;
  try {
    await fsDb.collection('paymentIdempotency').doc(rzpKey).set(
      {
        status,
        paymentId: paymentId || null,
        completedAt: new Date().toISOString(),
      },
      { merge: true }
    );
  } catch (_) {}
}

async function findPaymentAcrossStores({ paymentId, razorpayOrderId, razorpayPaymentId } = {}) {
  let payment = db.findOne(
    'payments',
    p =>
      (paymentId && (p.paymentId === paymentId || p.payment_id === paymentId || p.id === paymentId || p.razorpayOrderId === paymentId)) ||
      (razorpayOrderId && (p.razorpayOrderId === razorpayOrderId || p.razorpay_order_id === razorpayOrderId)) ||
      (razorpayPaymentId && (p.razorpayPaymentId === razorpayPaymentId || p.razorpay_payment_id === razorpayPaymentId))
  );
  if (payment) return payment;

  const fsDb = getFirestore();
  if (!fsDb) return null;

  try {
    if (paymentId) {
      const snap = await fsDb.collection('payments').doc(String(paymentId)).get();
      if (snap.exists) {
        const doc = { id: snap.id, ...snap.data() };
        db.hydrateDoc('payments', doc.id, doc);
        return doc;
      }
    }
    if (razorpayOrderId) {
      const q = await fsDb.collection('payments').where('razorpayOrderId', '==', String(razorpayOrderId)).limit(1).get();
      if (!q.empty) {
        const snap = q.docs[0];
        const doc = { id: snap.id, ...snap.data() };
        db.hydrateDoc('payments', doc.id, doc);
        return doc;
      }
    }
    if (razorpayPaymentId) {
      const q = await fsDb.collection('payments').where('razorpayPaymentId', '==', String(razorpayPaymentId)).limit(1).get();
      if (!q.empty) {
        const snap = q.docs[0];
        const doc = { id: snap.id, ...snap.data() };
        db.hydrateDoc('payments', doc.id, doc);
        return doc;
      }
    }
  } catch (err) {
    console.warn('[Payments] Firestore lookup warning:', err.message);
  }
  return null;
}

async function reconcilePaymentWithRazorpay(payment, req = null) {
  if (!payment) return { fulfilled: false, payment: null };
  if (payment.paymentStatus === 'success' || payment.payment_status === 'successful') {
    return { fulfilled: true, payment };
  }

  const orderId = payment.razorpayOrderId || payment.razorpay_order_id;
  const activeRzp = getRazorpayInstance() || razorpay;
  if (!orderId || !orderId.startsWith('order_') || orderId.startsWith('order_temp_') || !activeRzp?.orders) {
    return { fulfilled: false, payment };
  }

  try {
    const orderPayments = await activeRzp.orders.fetchPayments(orderId).catch(() => null);
    const items = Array.isArray(orderPayments?.items) ? orderPayments.items : [];
    let capturedItem = items.find(i => i.status === 'captured');

    if (!capturedItem) {
      const authItem = items.find(i => i.status === 'authorized');
      if (authItem && activeRzp.payments?.capture) {
        try {
          capturedItem = await activeRzp.payments.capture(authItem.id, authItem.amount, authItem.currency || payment.currency || 'INR');
        } catch (capErr) {
          console.warn('[Razorpay] Auto-capture authorized payment note:', capErr.message);
        }
      }
    }

    if (capturedItem && (capturedItem.status === 'captured' || capturedItem.captured === true)) {
      const fulfilled = await fulfillVerifiedPayment({
        payment,
        effectiveUid: payment.candidateUid || '',
        effectiveCandidateId: payment.candidateId || payment.candidate_id || '',
        effectiveEmail: (payment.candidateEmail || payment.candidate_email || capturedItem.email || '').toLowerCase(),
        effectiveName: payment.candidateName || payment.candidate_name || 'Candidate',
        effectivePhone: payment.candidatePhone || payment.candidate_phone || capturedItem.contact || '',
        razorpayOrderId: orderId,
        razorpayPaymentId: capturedItem.id,
        paidAt: new Date().toISOString(),
        signatureVerificationStatus: 'razorpay_api_reconciled',
        req,
      });
      return { fulfilled: true, ...fulfilled };
    }

    const failedItem = items.find(i => i.status === 'failed');
    if (failedItem && payment.paymentStatus !== 'failed') {
      const updated = db.updateDoc('payments', payment.id, {
        payment_status: 'failed',
        paymentStatus: 'failed',
        status: 'Failed',
        razorpayPaymentId: failedItem.id,
        signatureVerificationStatus: failedItem.error_description || 'razorpay_failed',
        failedAt: new Date().toISOString(),
        _writeSource: 'reconcilePaymentWithRazorpay',
      });
      await db.flushFirestoreWrites({ timeoutMs: 4000 });
      return { fulfilled: false, failed: true, payment: updated };
    }
  } catch (err) {
    console.warn('[Razorpay] Order reconciliation notice:', err.message);
  }
  return { fulfilled: false, payment };
}

const reconcileInFlightMap = new Map();
const reconcileRecentMap = new Map();

export async function reconcilePendingPaymentsForCandidate(uid, candidateId, email) {
  await hydrateCandidateStateFromFirestore(uid, candidateId, email);
  const twoDaysAgoMs = Date.now() - 48 * 60 * 60 * 1000;
  const candidatePayments = db
    .find('payments', p => matchCandidateRecord(p, uid, candidateId, email))
    .filter(p => {
      const pSt = String(p.paymentStatus || p.payment_status || 'pending').toLowerCase();
      if (pSt !== 'pending') return false;
      if (!p.razorpayOrderId) return false;
      const createdMs = new Date(p.createdAt || 0).getTime();
      return !createdMs || createdMs >= twoDaysAgoMs;
    })
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
    .slice(0, 3);

  if (candidatePayments.length === 0) return 0;

  const key = String(uid || candidateId || email || 'anon');
  const lastAt = reconcileRecentMap.get(key) || 0;
  if (Date.now() - lastAt < 10000) return 0;
  if (reconcileInFlightMap.has(key)) return reconcileInFlightMap.get(key);

  const runPromise = (async () => {
    try {
      const outcomes = await Promise.race([
        Promise.all(candidatePayments.map(pay => reconcilePaymentWithRazorpay(pay, null).catch(() => null))),
        new Promise(resolve => setTimeout(() => resolve([]), 2500)),
      ]);
      reconcileRecentMap.set(key, Date.now());
      return Array.isArray(outcomes) ? outcomes.filter(r => r?.fulfilled).length : 0;
    } finally {
      reconcileInFlightMap.delete(key);
    }
  })();
  reconcileInFlightMap.set(key, runPromise);
  return runPromise;
}

export async function reconcileCandidatePaymentsEndpoint(req, res) {
  try {
    const uid = req.user?.uid;
    const candidateId = req.user?.candidateId;
    const email = req.user?.email;
    const reconciledCount = await reconcilePendingPaymentsForCandidate(uid, candidateId, email);
    const counts = syncCandidateCounters(uid, candidateId, email);
    const examEnrollments = await getCandidateExamEnrollments(uid, candidateId, email);
    return res.json({ success: true, reconciledCount, counts, examEnrollments });
  } catch (err) {
    console.error('[Razorpay] Reconcile error:', err);
    return res.status(500).json({ success: false, message: 'Failed to reconcile candidate payments.' });
  }
}

export async function recoverEnrollment(req, res) {
  try {
    const { paymentId, razorpayOrderId, razorpayPaymentId } = req.body || {};
    const uid = req.user?.uid;
    const candidateId = req.user?.candidateId;
    const email = req.user?.email;

    let payment = await findPaymentAcrossStores({ paymentId, razorpayOrderId, razorpayPaymentId });
    if (payment) {
      const isAlreadyVerified =
        payment.paymentStatus === 'success' ||
        payment.payment_status === 'successful' ||
        payment.paymentStatus === 'PAID';
      if (isAlreadyVerified) {
        const fulfilled = await fulfillVerifiedPayment({
          payment,
          effectiveUid: payment.candidateUid || uid || '',
          effectiveCandidateId: payment.candidateId || candidateId || '',
          effectiveEmail: (payment.candidateEmail || email || '').toLowerCase(),
          effectiveName: payment.candidateName || req.user?.fullName || 'Candidate',
          effectivePhone: payment.candidatePhone || '',
          razorpayOrderId: payment.razorpayOrderId || razorpayOrderId,
          razorpayPaymentId: payment.razorpayPaymentId || razorpayPaymentId,
          paidAt: payment.paidAt || payment.paymentTimestamp || new Date().toISOString(),
          signatureVerificationStatus: payment.signatureVerificationStatus || 'recovered_verified',
          req,
        });
        return res.json({ success: true, recovered: true, firebaseConnected: Boolean(getFirebaseStatus().isConnected), ...fulfilled });
      }
      const reconciled = await reconcilePaymentWithRazorpay(payment, req);
      if (reconciled?.fulfilled) {
        return res.json({ success: true, recovered: true, firebaseConnected: Boolean(getFirebaseStatus().isConnected), ...reconciled });
      }
    }

    const reconciledCount = await reconcilePendingPaymentsForCandidate(uid, candidateId, email);
    const examEnrollments = await getCandidateExamEnrollments(uid, candidateId, email);
    return res.json({ success: true, recoveredCount: reconciledCount, firebaseConnected: Boolean(getFirebaseStatus().isConnected), examEnrollments });
  } catch (err) {
    console.error('[Razorpay] Recovery error:', err.message);
    return res.status(503).json({
      success: false,
      enrollmentPendingRecovery: true,
      message: 'Payment is confirmed. Retrying enrollment synchronization shortly.',
    });
  }
}

export async function getLocalNetworkIp() {
  try {
    const ifaces = os.networkInterfaces();
    const candidates = [];
    for (const name of Object.keys(ifaces)) {
      const lower = name.toLowerCase();
      const isVirtual =
        lower.includes('vethernet') ||
        lower.includes('wsl') ||
        lower.includes('virtual') ||
        lower.includes('vmware') ||
        lower.includes('docker') ||
        lower.includes('hyper-v') ||
        lower.includes('loopback');
      for (const net of ifaces[name]) {
        if (net.family === 'IPv4' && !net.internal) {
          const priority =
            !isVirtual && net.address.startsWith('192.168.') ? 1
              : !isVirtual && net.address.startsWith('10.') ? 2
                : !isVirtual ? 3
                  : 4;
          candidates.push({ address: net.address, priority });
        }
      }
    }
    candidates.sort((a, b) => a.priority - b.priority);
    if (candidates.length > 0) return candidates[0].address;
  } catch (e) { }
  return 'localhost';
}

export async function createOrder(req, res) {
  try {
    const {
      certificationId,
      planType = 'Professional',
      certificationLevel,
      level,
      candidateName,
      candidateEmail,
      candidatePhone,
      country = 'India',
      currency = 'INR',
    } = req.body;

    const uid = req.user?.uid || `guest_${Date.now()}`;
    const candidateEmailResolved = candidateEmail || req.user?.email || '';
    const candidateId =
      (req.user?.candidateId && !String(req.user.candidateId).startsWith('AICQB-CAND-'))
        ? req.user.candidateId
        : await resolveOrCreateCanonicalCandidateId({ uid, email: candidateEmailResolved });

    const rzpConfig = validateRazorpayConfig();
    if (!rzpConfig.ok) {
      console.error(`[Razorpay CreateOrder Error] ${rzpConfig.code}: ${rzpConfig.message}`);
      return res.status(500).json({
        success: false,
        code: rzpConfig.code,
        message: rzpConfig.message,
      });
    }

    await hydrateCandidateStateFromFirestore(uid, candidateId, candidateEmailResolved);
    const pricing = await resolveServerLevelPricing({
      certificationId,
      levelName: certificationLevel || level,
      levelId: req.body.levelId,
      country,
      currency,
      fresh: true,
    });
    if (!pricing.found) {
      return res.status(404).json({ success: false, message: pricing.message || 'Certification program not found.' });
    }
    if (!pricing.active || !pricing.priceConfigured) {
      return res.status(400).json({ success: false, message: pricing.message || 'Pricing unavailable for this certification.' });
    }

    const {
      cert,
      levelConfig,
      requestedLevel,
      scopedExamId,
      scopedExamCode,
      examDuration,
      passingPercentage,
      totalQuestions,
      exchangeRate,
      isIndia,
      finalCurrency,
      baseFeeUSD,
      taxPercentage,
      taxAmount,
      listedAmountUSD,
      amount,
      amountInSubunits,
    } = pricing;
    const examLevelCode = requestedLevel.toLowerCase().includes('foundation')
      ? 'FOUNDATION'
      : (requestedLevel.toLowerCase().includes('expert') || requestedLevel.toLowerCase().includes('advanced'))
        ? 'EXPERT'
        : 'PROFESSIONAL';

    // Prevent duplicate payment per (candidateId, examId/level) while keeping Foundation, Professional & Expert independent
    const matchingExamEnrollment = db.findOne(
      'examEnrollments',
      e =>
        matchCandidateRecord(e, uid, candidateId, candidateEmail) &&
        (e.examId === scopedExamId ||
          ((e.certificationId === cert.id || (cert.code && normCodeVal(e.certificationCode) === normCodeVal(cert.code))) &&
            matchesRecordLevel(e, requestedLevel)))
    );

    const matchingEnrollments = db.find(
      'enrollments',
      e =>
        matchCandidateRecord(e, uid, candidateId, candidateEmail) &&
        (e.certificationId === cert.id || (cert.code && normCodeVal(e.certificationCode) === normCodeVal(cert.code))) &&
        matchesRecordLevel(e, requestedLevel)
    );
    const existingEnrollment = matchingEnrollments[matchingEnrollments.length - 1];

    const matchingScheduleForCycle = db.findOne(
      'examSchedules',
      s =>
        matchCandidateRecord(s, uid, candidateId, candidateEmail) &&
        (s.certificationId === cert.id || (cert.code && normCodeVal(s.certificationCode) === normCodeVal(cert.code))) &&
        matchesRecordLevel(s, requestedLevel)
    );
    const currentCycle = Number(
      existingEnrollment?.attemptCycle || matchingExamEnrollment?.attemptCycle || matchingScheduleForCycle?.attemptCycle || 1
    );
    const cycleStartRaw =
      existingEnrollment?.cycleStartedAt || matchingExamEnrollment?.cycleStartedAt || matchingScheduleForCycle?.cycleStartedAt || null;
    const cycleStartMs = cycleStartRaw ? new Date(cycleStartRaw).getTime() : 0;

    const completedAttempts = db.find(
      'examAttempts',
      a =>
        matchCandidateRecord(a, uid, candidateId, candidateEmail) &&
        (a.certificationId === cert.id || (cert.code && normCodeVal(a.certificationCode) === normCodeVal(cert.code))) &&
        matchesRecordLevel(a, requestedLevel) &&
        (a.status === 'completed' || a.submitted === true) &&
        (currentCycle > 1 || cycleStartMs > 0
          ? (a.attemptCycle !== undefined && a.attemptCycle !== null
              ? Number(a.attemptCycle) === currentCycle
              : new Date(a.submittedAt || a.startTime || a.createdAt || 0).getTime() >= cycleStartMs)
          : true)
    );

    const passedResultForLevel = db.findOne(
      'results',
      r =>
        matchCandidateRecord(r, uid, candidateId, candidateEmail) &&
        (r.certificationId === cert.id || (cert.code && normCodeVal(r.certificationCode) === normCodeVal(cert.code))) &&
        matchesRecordLevel(r, requestedLevel) &&
        r.passed === true
    );
    const issuedCertForLevel = db.findOne(
      'certificates',
      c =>
        matchCandidateRecord(c, uid, candidateId, candidateEmail) &&
        (c.certificationId === cert.id || (cert.code && normCodeVal(c.certificationCode) === normCodeVal(cert.code))) &&
        matchesRecordLevel(c, requestedLevel) &&
        String(c.status || 'Issued').toLowerCase() === 'issued'
    );

    if (passedResultForLevel || issuedCertForLevel) {
      return res.status(400).json({
        success: false,
        alreadyCompleted: true,
        examId: scopedExamId,
        examLevel: requestedLevel,
        message: `You have already passed and completed the ${requestedLevel} exam for ${cert.name}.`,
      });
    }

    let isReEnrollmentOrder = false;
    const paidCycleQuota = 3;

    if (matchingExamEnrollment && isVerifiedPaidEnrollmentRecord(matchingExamEnrollment)) {
      const eeMaxAtts = paidCycleQuota;
      const eeAttemptsUsed = Math.max(completedAttempts.length, Number(matchingExamEnrollment.attemptsCompleted || 0));
      const eeFailed =
        eeAttemptsUsed >= eeMaxAtts ||
        (isExamFailedStatus(matchingExamEnrollment) && Number(matchingExamEnrollment.totalAttemptsAllowed || 1) >= eeMaxAtts);
      const eeRemaining = eeFailed ? 0 : Math.max(0, eeMaxAtts - eeAttemptsUsed);

      if (isExamPassedStatus(matchingExamEnrollment)) {
        return res.status(400).json({
          success: false,
          alreadyCompleted: true,
          examId: scopedExamId,
          examLevel: requestedLevel,
          message: `You have already passed and completed the ${requestedLevel} exam for ${cert.name}.`,
        });
      }
      if (eeFailed || eeRemaining === 0) {
        isReEnrollmentOrder = true;
      } else {
        const existingSchedule = db.findOne(
          'examSchedules',
          s =>
            matchCandidateRecord(s, uid, candidateId, candidateEmail) &&
            s.certificationId === cert.id &&
            matchesRecordLevel(s, requestedLevel) &&
            s.status !== 'completed'
        );
        return res.status(400).json({
          success: false,
          alreadyEnrolled: true,
          examId: scopedExamId,
          examLevel: requestedLevel,
          retakeAvailable: false,
          attemptsRemaining: eeRemaining,
          totalAttemptsAllowed: eeMaxAtts,
          scheduleId: existingSchedule?.id || existingSchedule?.scheduleId || matchingExamEnrollment.scheduleId || null,
          message: `You are already enrolled in ${cert.name} (${requestedLevel}). Go to My Exams to start your examination.`,
        });
      }
    }

    if (existingEnrollment && isVerifiedPaidEnrollmentRecord(existingEnrollment) && !isReEnrollmentOrder) {
      if (isExamPassedStatus(existingEnrollment)) {
        return res.status(400).json({
          success: false,
          alreadyCompleted: true,
          examId: scopedExamId,
          examLevel: requestedLevel,
          message: `You have already passed and completed the ${requestedLevel} exam for ${cert.name}.`,
        });
      }

      const maxAtts = paidCycleQuota;
      const attUsed = Math.max(completedAttempts.length, Number(existingEnrollment.attemptsCompleted || 0));
      const hasFailedEnr =
        attUsed >= maxAtts ||
        (isExamFailedStatus(existingEnrollment) && Number(existingEnrollment.totalAttemptsAllowed || 1) >= maxAtts);
      const attRemaining = hasFailedEnr ? 0 : Math.max(0, maxAtts - attUsed);

      if (hasFailedEnr || attRemaining === 0) {
        isReEnrollmentOrder = true;
      } else {
        const existingSchedule = db.findOne(
          'examSchedules',
          s =>
            matchCandidateRecord(s, uid, candidateId, candidateEmail) &&
            s.certificationId === cert.id &&
            matchesRecordLevel(s, requestedLevel) &&
            s.status !== 'completed'
        );
        return res.status(400).json({
          success: false,
          alreadyEnrolled: true,
          examId: scopedExamId,
          examLevel: requestedLevel,
          retakeAvailable: false,
          attemptsRemaining: attRemaining,
          totalAttemptsAllowed: maxAtts,
          scheduleId: existingSchedule?.id || existingSchedule?.scheduleId || null,
          message: `You are already enrolled in ${cert.name} (${requestedLevel}). Go to My Exams to start your examination.`,
        });
      }
    }

    if (!isReEnrollmentOrder && completedAttempts.length >= paidCycleQuota) {
      isReEnrollmentOrder = true;
    }

    const receipt = `rcpt_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
    let razorpayOrderId = '';
    let isRazorpayLiveOrder = false;

    const activeRzp = getRazorpayInstance() || razorpay;
    const activeKeyId = rzpConfig.keyId || getRazorpayKeyId() || key_id;

    if (!activeRzp || !activeRzp.orders) {
      console.error('[Razorpay CreateOrder Error] Razorpay SDK instance unavailable.');
      return res.status(500).json({
        success: false,
        code: 'RAZORPAY_UNAVAILABLE',
        message: 'Razorpay payment gateway is not initialized cleanly on the server. Please verify RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.',
      });
    }

    const paymentId = `pay_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    const invoiceId = `INV-AIICQB-${new Date().getFullYear()}-${String(db.getCollection('payments').length + 1001)}`;

    try {
      const orderResponse = await activeRzp.orders.create({
        amount: amountInSubunits,
        currency: finalCurrency,
        receipt,
        notes: {
          paymentId,
          candidateUid: uid,
          candidateId,
          candidateName: candidateName || req.user?.fullName || 'Candidate',
          candidateEmail: candidateEmail || req.user?.email || 'candidate@aiicqb.org',
          country: country || 'India',
          certificationId: cert.id,
          certificationName: cert.name,
          certificationLevel: requestedLevel,
          examId: scopedExamId,
          examCode: scopedExamCode,
          listedAmountUSD: String(listedAmountUSD),
          exchangeRate: String(exchangeRate),
          convertedFromUSD: String(isIndia),
        },
      });
      if (!orderResponse || !orderResponse.id) {
        throw new Error('Razorpay API returned empty order response.');
      }
      razorpayOrderId = orderResponse.id;
      isRazorpayLiveOrder = activeKeyId.startsWith('rzp_live_') || Boolean(orderResponse.id);
    } catch (rzpErr) {
      const rzpDetail = rzpErr?.error?.description || rzpErr?.message || 'Razorpay order creation failed.';
      console.error('[Razorpay Order Creation Failed]', {
        certificationId: cert.id,
        examId: scopedExamId,
        candidateId,
        error: rzpDetail,
      });
      return res.status(502).json({
        success: false,
        code: 'RAZORPAY_ORDER_FAILED',
        message: `Unable to initiate Razorpay payment order: ${rzpDetail}`,
      });
    }

    const fullName = candidateName || req.user?.fullName || 'Candidate';
    const email = candidateEmail || req.user?.email || 'candidate@aiicqb.org';
    const phone = candidatePhone || (req.user && (req.user.phoneNumber || req.user.mobileNumber)) || '';

    // Create payment entry in Pending status complying with Database Structure
    const paymentRecord = {
      id: paymentId,
      payment_id: paymentId,
      paymentId,
      candidate_id: candidateId,
      candidateId,
      candidateUid: uid,
      candidate_name: fullName,
      candidateName: fullName,
      candidate_email: email,
      candidateEmail: email,
      candidate_phone: phone,
      candidatePhone: phone,
      country: country || 'India',
      enrollment_id: null,
      enrollmentId: null,
      certification_id: cert.id,
      certificationId: cert.id,
      examId: scopedExamId,
      examCode: scopedExamCode,
      certification_name: cert.name,
      certificationName: cert.name,
      certification_level: requestedLevel,
      certificationLevel: requestedLevel,
      examLevel: requestedLevel,
      levelCode: examLevelCode,
      levelId: levelConfig?.levelId || (examLevelCode === 'FOUNDATION' ? 'lvl_fnd' : examLevelCode === 'EXPERT' ? 'lvl_exp' : 'lvl_prf'),
      levelName: requestedLevel,
      examDuration,
      passingPercentage,
      totalQuestions,
      registrationId: null,
      certificationCode: cert.code,
      amount,
      currency: finalCurrency,
      baseFeeUSD,
      taxPercentage,
      taxAmount,
      listedAmountUSD,
      exchangeRate,
      convertedFromUSD: isIndia,
      payment_gateway: 'Razorpay',
      razorpay_order_id: razorpayOrderId,
      razorpayOrderId,
      razorpay_payment_id: null,
      razorpayPaymentId: null,
      payment_status: 'pending',
      paymentStatus: 'pending',
      status: 'Pending',
      isReEnrollment: isReEnrollmentOrder,
      previousAttemptCount: isReEnrollmentOrder ? Math.max(1, completedAttempts.length) : 0,
      previousExamResults: isReEnrollmentOrder ? 'Exam Failed' : null,
      previousEnrollmentId: isReEnrollmentOrder ? (existingEnrollment?.enrollmentId || existingEnrollment?.id || null) : null,
      targetAttemptCycle: isReEnrollmentOrder ? currentCycle + 1 : currentCycle,
      paymentMethod: isIndia ? 'UPI / Cards / NetBanking' : 'International Card',
      signatureVerificationStatus: 'pending',
      invoiceId,
      created_at: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      verified_at: null,
      paidAt: null,
      refundStatus: 'none',
      refundedAmount: 0,
      _writeSource: 'createOrder',
    };

    db.addDoc('payments', paymentRecord);
    await db.flushFirestoreWrites({ timeoutMs: 5000 });

    // Do NOT add unpaid/pending candidates to enrollments or examEnrollments;
    // enrollment is created/activated ONLY after verified payment succeeds.

    const isProduction = process.env.NODE_ENV === 'production' || process.env.VERCEL;
    const localIp = getLocalNetworkIp();
    const baseUrl = process.env.CLIENT_URL || (isProduction ? 'https://www.aiicqb.org' : `http://${localIp}:5000`);
    const qrScanUrl = `${baseUrl}/api/payment/test-qr-scan?paymentId=${paymentId}&orderId=${razorpayOrderId}`;

    return res.json({
      success: true,
      order: {
        id: razorpayOrderId,
        amount: amountInSubunits,
        currency: finalCurrency,
        baseFeeUSD,
        taxPercentage,
        taxAmount,
        listedAmountUSD,
        exchangeRate,
        convertedFromUSD: isIndia,
        examLevel: examLevelCode,
        examDuration,
        passingPercentage,
        totalQuestions,
        receipt,
        key: activeKeyId,
        paymentId,
        certificationName: cert.name,
        certificationLevel: requestedLevel,
        certificationCode: cert.code,
        isRazorpayLiveOrder,
        candidateName: fullName,
        candidateEmail: email,
        candidatePhone: phone,
        country: country || 'India',
        qrScanUrl,
        localIp,
      },
    });
  } catch (err) {
    console.error('Create order error:', err);
    return res.status(500).json({ success: false, message: 'Failed to initiate payment order.' });
  }
}

const normCodeVal = (v) => (v || '').toString().replace(/®/g, '').trim().toLowerCase();

function matchCandidateRecord(item, uid, candidateId, email) {
  return matchesCandidateEnrollment(item, uid, candidateId, email);
}

export function syncCandidateCounters(uid, candidateId, email) {
  const certificates = db.find('certificates', c => matchCandidateRecord(c, uid, candidateId, email));
  const results = db.find('results', r => matchCandidateRecord(r, uid, candidateId, email) && r.passed === true);
  const enrollments = db.find('enrollments', e => matchCandidateRecord(e, uid, candidateId, email));
  const schedules = db.find('examSchedules', s => matchCandidateRecord(s, uid, candidateId, email));
  const examEnrollments = db.find('examEnrollments', ee => matchCandidateRecord(ee, uid, candidateId, email));

  const completedKeys = new Set();
  const makeScopedKey = (cId, cCode, lvl) => {
    const lKey = normalizeLevelKey(lvl);
    const keys = [];
    if (cId) keys.push(`id:${cId}__${lKey}`);
    if (cCode) keys.push(`code:${normCodeVal(cCode)}__${lKey}`);
    return keys;
  };
  const addKey = (cId, cCode, lvl) => {
    makeScopedKey(cId, cCode, lvl).forEach(k => completedKeys.add(k));
  };

  certificates.forEach(c => addKey(c.certificationId, c.certificationCode, c.certificationLevel || c.examLevel || c.levelName));
  results.forEach(r => addKey(r.certificationId, r.certificationCode, r.certificationLevel || r.examLevel || r.levelName));
  enrollments.forEach(e => {
    if (String(e.status || '').toLowerCase() === 'completed' || String(e.examStatus || '').toUpperCase() === 'PASSED' || String(e.examStatus || '').toUpperCase() === 'COMPLETED') {
      addKey(e.certificationId || e.certification_id, e.certificationCode, e.certificationLevel || e.examLevel || e.levelName);
    }
  });
  examEnrollments.forEach(ee => {
    if (String(ee.examStatus || '').toUpperCase() === 'COMPLETED') {
      addKey(ee.certificationId, ee.certificationCode, ee.examLevel);
    }
  });
  schedules.forEach(s => {
    if (s.passed === true || (s.status === 'completed' && s.certificateNo)) {
      addKey(s.certificationId || s.certification_id, s.certificationCode, s.certificationLevel || s.examLevel || s.level || s.levelName);
    }
  });

  const isCompletedItem = (cId, cCode, lvl) =>
    makeScopedKey(cId, cCode, lvl).some(k => completedKeys.has(k));

  const isExcludedRecord = (rec) => {
    if (!rec) return true;
    if (isExamFailedStatus(rec)) return true;
    const tokens = [rec?.status, rec?.paymentStatus, rec?.payment_status, rec?.enrollmentStatus, rec?.examStatus]
      .filter(Boolean)
      .map(v => String(v).toUpperCase());
    return tokens.some(t =>
      ['FAILED', 'PAYMENT_FAILED', 'FAILED_MAX_ATTEMPTS', 'FAILED – MAXIMUM ATTEMPTS REACHED', 'EXAM FAILED', 'EXAM_FAILED', 'UNPAID', 'PENDING', 'PAYMENT_PENDING', 'CANCELLED', 'CANCELED', 'REFUNDED', 'REVOKED', 'EXHAUSTED', 'REJECTED'].includes(t)
    );
  };

  const activeCertKeys = new Set();
  enrollments.forEach(e => {
    const cId = e.certificationId || e.certification_id;
    const cCode = e.certificationCode;
    const lvl = e.certificationLevel || e.examLevel || e.levelName;
    if (!isVerifiedPaidEnrollmentRecord(e) || isExcludedRecord(e) || isExamPassedStatus(e) || isCompletedItem(cId, cCode, lvl)) return;
    if (cId || cCode) activeCertKeys.add(`${cId || normCodeVal(cCode)}__${normalizeLevelKey(lvl)}`);
  });

  const upcomingCertKeys = new Set();
  schedules.forEach(s => {
    const cId = s.certificationId || s.certification_id;
    const cCode = s.certificationCode;
    const lvl = s.certificationLevel || s.examLevel || s.level || s.levelName;
    const st = String(s.status || 'scheduled').toLowerCase();
    if (!isExcludedRecord(s) && (st === 'scheduled' || st === 'in-progress') && s.attemptsRemaining !== 0 && !isCompletedItem(cId, cCode, lvl)) {
      const key = `${cId || normCodeVal(cCode)}__${normalizeLevelKey(lvl)}`;
      upcomingCertKeys.add(key);
      activeCertKeys.add(key);
    }
  });

  examEnrollments.forEach(ee => {
    const paySt = String(ee.paymentStatus || '').toUpperCase();
    const enrSt = String(ee.enrollmentStatus || '').toUpperCase();
    const exSt = String(ee.examStatus || '').toUpperCase();
    if (isExamPassedStatus(ee) || isExcludedRecord(ee)) return;
    if (paySt === 'PAID' || ['ACTIVE', 'ENROLLED', 'RE-ENROLLED', 'RE_ENROLLED'].includes(enrSt) || ['PAID', 'ENROLLED', 'RE-ENROLLED', 'RE_ENROLLED', 'IN_PROGRESS'].includes(exSt)) {
      const cId = ee.certificationId;
      const cCode = ee.certificationCode;
      if (!isCompletedItem(cId, cCode, ee.examLevel)) {
        const key = `${cId || normCodeVal(cCode)}__${normalizeLevelKey(ee.examLevel)}`;
        upcomingCertKeys.add(key);
        activeCertKeys.add(key);
      }
    }
  });

  const completedExamKeys = new Set(Array.from(completedKeys).map(k => k.replace(/^(id|code):/, '')));
  const counts = {
    activeCertifications: activeCertKeys.size,
    upcomingExams: upcomingCertKeys.size,
    completedExams: results.length > 0 || certificates.length > 0 ? Math.max(certificates.length, results.length) : completedExamKeys.size,
    earnedCertificates: certificates.length,
    totalEnrolled: activeCertKeys.size,
  };

  const candUser = db.findOne('candidates', c =>
    (uid && (c.uid === uid || c.id === uid)) ||
    (candidateId && (c.candidateId === candidateId || c.candidate_id === candidateId)) ||
    (email && c.email?.toLowerCase() === email.toLowerCase())
  );
  if (candUser) {
    db.updateDoc('candidates', candUser.id, {
      activeCertificationsCount: counts.activeCertifications,
      upcomingExamsCount: counts.upcomingExams,
      completedCertificationsCount: counts.earnedCertificates,
    });
  }

  return counts;
}

async function fulfillVerifiedPayment({
  payment,
  effectiveUid,
  effectiveCandidateId,
  effectiveEmail,
  effectiveName,
  effectivePhone = '',
  razorpayOrderId,
  razorpayPaymentId,
  paidAt = new Date().toISOString(),
  signatureVerificationStatus = 'verified',
  req = null,
}) {
  const lockKey = razorpayOrderId || payment.razorpayOrderId || payment.paymentId || payment.id;
  return await withPaymentFulfillmentLock(lockKey, async () => {
    const resolvedCandidateId =
      (effectiveCandidateId && !String(effectiveCandidateId).startsWith('AICQB-CAND-') && !String(effectiveCandidateId).startsWith('AIICQB-CAND-'))
        ? effectiveCandidateId
        : await resolveOrCreateCanonicalCandidateId({ uid: effectiveUid, email: effectiveEmail });
    effectiveCandidateId = resolvedCandidateId;

    if (await isPaymentDeletedTombstone({
      paymentId: payment.id || payment.paymentId,
      razorpayOrderId: razorpayOrderId || payment.razorpayOrderId,
      razorpayPaymentId: razorpayPaymentId || payment.razorpayPaymentId,
    })) {
      console.warn('[PaymentWrite] Blocked fulfillVerifiedPayment for deleted payment', payment.id || razorpayOrderId || razorpayPaymentId);
      return { success: false, blockedDeletedPayment: true, payment: null };
    }

    const fsDb = getFirestore();
    const orderClaimId = (razorpayOrderId || payment.razorpayOrderId || payment.id || '').toString().replace(/[^a-zA-Z0-9_-]/g, '_');
    if (fsDb && orderClaimId) {
      const claimRef = fsDb.collection('payments').doc(String(payment.id || payment.paymentId || orderClaimId));
      const claimRes = await fsDb.runTransaction(async (tx) => {
        const snap = await tx.get(claimRef);
        if (!snap.exists && !payment._newPaymentFromWebhookOrVerify) {
          return { missingDeletedDoc: true };
        }
        const existingData = snap.exists ? snap.data() : {};
        if (existingData.paymentStatus !== 'success' && existingData.payment_status !== 'successful') {
          tx.set(
            claimRef,
            {
              paymentStatus: 'success',
              payment_status: 'successful',
              razorpayOrderId: razorpayOrderId || payment.razorpayOrderId || null,
              razorpayPaymentId: razorpayPaymentId || null,
              candidateId: effectiveCandidateId,
              candidateUid: effectiveUid,
              candidateEmail: effectiveEmail,
              claimedAt: new Date().toISOString(),
              _writeSource: signatureVerificationStatus || 'fulfillVerifiedPayment',
            },
            { merge: true }
          );
        }
        return { ok: true };
      }).catch(() => ({ ok: true }));
      if (claimRes?.missingDeletedDoc) {
        console.warn('[PaymentWrite] Refused to recreate missing/deleted payment doc in fulfillVerifiedPayment:', payment.id);
        db.rollbackDoc('payments', payment.id);
        return { success: false, blockedDeletedPayment: true, payment: null };
      }
    }

  const cert = db.findOne('certifications', c => c.id === payment.certificationId || c.code === payment.certificationCode) || {
    id: payment.certificationId,
    name: payment.certificationName,
    level: payment.certificationLevel || 'Professional Level',
    code: payment.certificationCode || 'AIICQB-CERT',
  };

  await hydrateCandidateStateFromFirestore(effectiveUid, effectiveCandidateId, effectiveEmail).catch(() => false);

  const targetCertLevel = canonicalLevelName(payment.certificationLevel || payment.certification_level || payment.levelName || cert.level || 'Professional Level');
  const scopedExamId = getScopedExamId(cert.id, targetCertLevel);
  const scopedExamCode = getLevelExamCode(cert.code, targetCertLevel);
  const targetExamLevelCode = targetCertLevel.toLowerCase().includes('foundation')
    ? 'FOUNDATION'
    : (targetCertLevel.toLowerCase().includes('expert') || targetCertLevel.toLowerCase().includes('advanced'))
      ? 'EXPERT'
      : 'PROFESSIONAL';
  const allLevelsForEnroll = db.getCollection('examLevels') || [];
  const matchedLevelForEnroll = allLevelsForEnroll.find(
    l => (l.certificationId === cert.id || l.certificationCode === cert.code) && normalizeLevelKey(l.levelName) === normalizeLevelKey(targetCertLevel)
  ) || allLevelsForEnroll.find(l => normalizeLevelKey(l.levelName) === normalizeLevelKey(targetCertLevel));

  const existingEnrollmentsForLevel = db.find(
    'enrollments',
    e =>
      matchCandidateRecord(e, effectiveUid, effectiveCandidateId, effectiveEmail) &&
      (e.certificationId === cert.id || (cert.code && normCodeVal(e.certificationCode) === normCodeVal(cert.code))) &&
      matchesRecordLevel(e, targetCertLevel)
  );
  const existingExamEnrollmentForLevel = db.findOne(
    'examEnrollments',
    e =>
      matchCandidateRecord(e, effectiveUid, effectiveCandidateId, effectiveEmail) &&
      (e.examId === scopedExamId ||
        ((e.certificationId === cert.id || (cert.code && normCodeVal(e.certificationCode) === normCodeVal(cert.code))) &&
          matchesRecordLevel(e, targetCertLevel)))
  );
  const existingSchedulesForLevel = db.find(
    'examSchedules',
    s =>
      matchCandidateRecord(s, effectiveUid, effectiveCandidateId, effectiveEmail) &&
      (s.certificationId === cert.id || (cert.code && normCodeVal(s.certificationCode) === normCodeVal(cert.code))) &&
      matchesRecordLevel(s, targetCertLevel) &&
      s.status !== 'completed'
  );
  const completedAttemptsForLevelAll = db.find(
    'examAttempts',
    a =>
      matchCandidateRecord(a, effectiveUid, effectiveCandidateId, effectiveEmail) &&
      (a.examId === scopedExamId ||
        ((a.certificationId === cert.id || (cert.code && normCodeVal(a.certificationCode) === normCodeVal(cert.code))) &&
          matchesRecordLevel(a, targetCertLevel))) &&
      (a.submitted === true || ['submitted', 'completed'].includes(String(a.status || '').toLowerCase()))
  );

  let prevEnrollment = existingEnrollmentsForLevel[existingEnrollmentsForLevel.length - 1] || null;
  const maxAllowedAttemptsForCycle = 3;
  const anyExhaustedEnrollment = existingEnrollmentsForLevel.some(e =>
    isExamFailedStatus(e) ||
    String(e.status || '').toLowerCase() === 'exhausted' ||
    String(e.status || '').toLowerCase() === 'exam_failed' ||
    Number(e.attemptsRemaining) === 0
  );
  const existingExhaustedExamEnrollment = existingExamEnrollmentForLevel && (
    isExamFailedStatus(existingExamEnrollmentForLevel) ||
    Boolean(existingExamEnrollmentForLevel.reEnrollRequired) ||
    Number(existingExamEnrollmentForLevel.attemptsRemaining) === 0
  );
  const isReEnrollmentPayment = Boolean(
    payment.isReEnrollment ||
    anyExhaustedEnrollment ||
    existingExhaustedExamEnrollment ||
    completedAttemptsForLevelAll.length >= maxAllowedAttemptsForCycle
  );
  const maxCycleAcrossStores = Math.max(
    1,
    ...existingEnrollmentsForLevel.map(e => Number(e.attemptCycle || 1)),
    Number(existingExamEnrollmentForLevel?.attemptCycle || 1),
    ...existingSchedulesForLevel.map(s => Number(s.attemptCycle || 1)),
    ...completedAttemptsForLevelAll.map(a => Number(a.attemptCycle || 1))
  );
  const nextCycleNumber = isReEnrollmentPayment
    ? Math.max(maxCycleAcrossStores + 1, Number(payment.targetAttemptCycle || 2))
    : maxCycleAcrossStores;
  const prevReEnrollCount = Math.max(
    0,
    ...existingEnrollmentsForLevel.map(e => Number(e.reEnrollmentCount || 0)),
    Number(existingExamEnrollmentForLevel?.reEnrollmentCount || 0)
  );
  const nextReEnrollCount = isReEnrollmentPayment ? (prevReEnrollCount + 1) : prevReEnrollCount;

  let enrollment = isReEnrollmentPayment ? null : prevEnrollment;
  const enrollmentId = enrollment?.id || enrollment?.enrollmentId || await generateNextEnrollmentId();
  const isBrandNewEnrollment = !enrollment;

  const priorAttemptsForLevel = isReEnrollmentPayment
    ? completedAttemptsForLevelAll.map(a => ({
        attemptId: a.attemptId || a.id,
        attemptNumber: Number(a.attemptNumber || 1),
        attemptCycle: Number(a.attemptCycle || 1),
        percentage: Number(a.percentage ?? a.score ?? 0),
        passed: Boolean(a.passed),
        result: a.passed ? 'Passed' : 'Failed',
        submittedAt: a.submittedAt || a.createdAt || null,
      }))
    : [];
  const resolvedPrevAttemptCount = isReEnrollmentPayment
    ? Math.max(Number(payment.previousAttemptCount || prevEnrollment?.attemptsCompleted || 0), priorAttemptsForLevel.length)
    : 0;
  const resolvedPrevExamResults = isReEnrollmentPayment
    ? (Array.isArray(payment.previousExamResults) && payment.previousExamResults.length >= priorAttemptsForLevel.length
        ? payment.previousExamResults
        : priorAttemptsForLevel)
    : [];

  const supersededPrevEnrollments = [];
  if (!enrollment) {
    if (isReEnrollmentPayment && existingEnrollmentsForLevel.length > 0) {
      for (const oldEnr of existingEnrollmentsForLevel) {
        const updatedOldEnr = db.updateDoc('enrollments', oldEnr.id, {
          supersededByEnrollmentId: enrollmentId,
          reEnrolledAt: paidAt,
        });
        if (updatedOldEnr) supersededPrevEnrollments.push(updatedOldEnr);
      }
    }
    enrollment = {
      id: enrollmentId,
      enrollment_id: enrollmentId,
      enrollmentId,
      previousEnrollmentId: isReEnrollmentPayment ? (prevEnrollment?.enrollmentId || prevEnrollment?.id || null) : null,
      isReEnrollment: isReEnrollmentPayment,
      previousAttemptCount: resolvedPrevAttemptCount,
      previousExamResults: resolvedPrevExamResults,
      attemptCycle: nextCycleNumber,
      cycleStartedAt: paidAt,
      reEnrollmentCount: nextReEnrollCount,
      attemptsCompleted: 0,
      attemptsRemaining: maxAllowedAttemptsForCycle,
      totalAttemptsAllowed: maxAllowedAttemptsForCycle,
      reEnrollRequired: false,
      candidate_id: effectiveCandidateId,
      candidateId: effectiveCandidateId,
      candidateUid: effectiveUid,
      candidate_name: effectiveName,
      candidateName: effectiveName,
      candidate_email: effectiveEmail,
      candidateEmail: effectiveEmail,
      candidate_phone: effectivePhone,
      country: payment.country || 'India',
      certification_id: cert.id,
      certificationId: cert.id,
      examId: scopedExamId,
      examCode: scopedExamCode,
      certification_name: cert.name,
      certificationName: cert.name,
      certification_level: targetCertLevel,
      certificationLevel: targetCertLevel,
      examLevel: targetCertLevel,
      levelCode: targetExamLevelCode,
      levelId: payment.levelId || matchedLevelForEnroll?.levelId || (targetExamLevelCode === 'FOUNDATION' ? 'lvl_fnd' : targetExamLevelCode === 'EXPERT' ? 'lvl_exp' : 'lvl_prf'),
      examDuration: Number(payment.examDuration || matchedLevelForEnroll?.examDuration || parseInt(cert.duration) || 90),
      passingPercentage: Number(payment.passingPercentage || matchedLevelForEnroll?.passingPercentage || cert.passingCriteria || 50),
      totalQuestions: Number(payment.totalQuestions || matchedLevelForEnroll?.totalQuestions || 60),
      certificationCode: cert.code,
      domain: cert.domain || 'Technology',
      enrollmentDate: paidAt,
      enrolled_at: paidAt,
      paymentStatus: 'Paid',
      enrollmentStatus: isReEnrollmentPayment ? 'Re-Enrolled' : 'Paid',
      examStatus: isReEnrollmentPayment ? 'Re-Enrolled' : 'Enrolled',
      status: isReEnrollmentPayment ? 'Re-Enrolled' : 'Paid',
      reEnrolled: isReEnrollmentPayment,
      progressPercentage: 0,
      payment_id: payment.paymentId || payment.id,
      paymentId: payment.paymentId || payment.id,
      amount: payment.amount,
      amountPaid: payment.amount,
      listedAmountUSD: payment.listedAmountUSD || cert.examFeeUSD || 0,
      currency: payment.currency || 'INR',
      purchasedAt: paidAt,
      created_at: paidAt,
      createdAt: paidAt,
    };
    db.addDoc('enrollments', enrollment);
  } else if (!isExamPassedStatus(enrollment)) {
    enrollment = db.updateDoc('enrollments', enrollment.id, {
      candidateUid: effectiveUid,
      candidateId: effectiveCandidateId,
      candidateEmail: effectiveEmail,
      candidateName: effectiveName,
      certificationLevel: targetCertLevel,
      certification_level: targetCertLevel,
      examId: scopedExamId,
      examCode: scopedExamCode,
      examLevel: targetCertLevel,
      levelCode: targetExamLevelCode,
      paymentStatus: 'Paid',
      enrollmentStatus: isReEnrollmentPayment ? 'Re-Enrolled' : 'Paid',
      examStatus: isReEnrollmentPayment ? 'Re-Enrolled' : 'Enrolled',
      status: isReEnrollmentPayment ? 'Re-Enrolled' : 'Paid',
      reEnrolled: isReEnrollmentPayment,
      attemptCycle: nextCycleNumber,
      cycleStartedAt: enrollment.cycleStartedAt || paidAt,
      reEnrollmentCount: nextReEnrollCount,
      attemptsCompleted: 0,
      attemptsRemaining: maxAllowedAttemptsForCycle,
      totalAttemptsAllowed: maxAllowedAttemptsForCycle,
      reEnrollRequired: false,
      payment_id: payment.paymentId || payment.id,
      paymentId: payment.paymentId || payment.id,
      amount: payment.amount,
      amountPaid: payment.amount,
      purchasedAt: paidAt,
      enrollmentDate: paidAt,
    });
  }

  if (isBrandNewEnrollment && cert.id && db.findOne('certifications', c => c.id === cert.id)) {
    db.updateDoc('certifications', cert.id, {
      enrolledCount: (cert.enrolledCount || 0) + 1,
    });
  }

  const invoiceId = payment.invoiceId || await generateNextInvoiceId();
  let invoiceRecord = db.findOne('invoices', inv => inv.id === invoiceId || inv.paymentId === (payment.paymentId || payment.id));
  if (!invoiceRecord) {
    invoiceRecord = {
      id: invoiceId,
      invoice_id: invoiceId,
      invoiceId,
      payment_id: payment.paymentId || payment.id,
      paymentId: payment.paymentId || payment.id,
      enrollment_id: enrollmentId,
      candidate_id: effectiveCandidateId,
      candidateId: effectiveCandidateId,
      candidateUid: effectiveUid,
      candidate_name: effectiveName,
      candidateName: effectiveName,
      candidate_email: effectiveEmail,
      candidateEmail: effectiveEmail,
      country: payment.country || 'India',
      amount: payment.amount,
      currency: payment.currency || 'INR',
      certification_name: cert.name,
      certification_level: targetCertLevel,
      certificationLevel: targetCertLevel,
      items: [
        {
          description: `AIICQB Professional Certification: ${payment.certificationName} (${targetCertLevel})`,
          amount: payment.amount,
        },
      ],
      date: paidAt,
      created_at: paidAt,
      status: 'Paid',
    };
    db.addDoc('invoices', invoiceRecord);
  }

  const examDate = new Date();
  examDate.setDate(examDate.getDate() + 7);
  const day = String(examDate.getDate()).padStart(2, '0');
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthYear = `${monthNames[examDate.getMonth()]} ${examDate.getFullYear()}`;
  const levelDuration = Number(payment.examDuration || matchedLevelForEnroll?.examDuration || (cert.duration ? parseInt(cert.duration) : 90));
  const passingPct = Number(payment.passingPercentage || matchedLevelForEnroll?.passingPercentage || cert.passingCriteria || 50);

  let examRegistrationRecord = db.findOne(
    'examRegistrations',
    r =>
      r.paymentId === (payment.paymentId || payment.id) ||
      (payment.registrationId && r.id === payment.registrationId) ||
      (matchCandidateRecord(r, effectiveUid, effectiveCandidateId, effectiveEmail) &&
        r.certificationId === cert.id &&
        matchesRecordLevel(r, targetCertLevel) &&
        r.paymentStatus === 'PAID')
  );
  const registrationId = examRegistrationRecord?.registrationId || payment.registrationId || await generateNextRegistrationId();
  if (!examRegistrationRecord) {
    examRegistrationRecord = {
      id: registrationId,
      registrationId,
      candidateId: effectiveCandidateId,
      candidateName: effectiveName,
      candidateEmail: effectiveEmail,
      candidateUid: effectiveUid,
      certificationId: cert.id,
      certificationName: cert.name,
      certificationCode: cert.code,
      levelId: matchedLevelForEnroll?.levelId || payment.levelId || (targetExamLevelCode === 'FOUNDATION' ? 'lvl_fnd' : targetExamLevelCode === 'EXPERT' ? 'lvl_exp' : 'lvl_prf'),
      levelName: targetCertLevel,
      selectedExamLevel: targetCertLevel,
      examFee: payment.amount,
      paymentId: payment.paymentId || payment.id,
      razorpayOrderId: payment.razorpayOrderId || razorpayOrderId,
      paymentStatus: 'Paid',
      enrollmentDate: paidAt,
      examScheduleDate: examDate.toISOString().split('T')[0],
      examDate: examDate.toISOString().split('T')[0],
      examStartTime: '10:00 AM',
      examTime: '10:00 AM – 11:30 AM (IST)',
      examDuration: levelDuration,
      examinationStatus: isReEnrollmentPayment ? 'Re-Enrolled' : 'Enrolled',
      examStatus: isReEnrollmentPayment ? 'Re-Enrolled' : 'Enrolled',
      attemptNumber: nextCycleNumber,
      totalAllowedAttempts: maxAllowedAttemptsForCycle,
      allowedAttempts: maxAllowedAttemptsForCycle,
      createdAt: paidAt,
    };
    db.addDoc('examRegistrations', examRegistrationRecord);
  } else if (isReEnrollmentPayment) {
    examRegistrationRecord = db.updateDoc('examRegistrations', examRegistrationRecord.id, {
      paymentId: payment.paymentId || payment.id,
      razorpayOrderId: payment.razorpayOrderId || razorpayOrderId,
      paymentStatus: 'Paid',
      examinationStatus: 'Re-Enrolled',
      examStatus: 'Re-Enrolled',
      attemptNumber: nextCycleNumber,
      totalAllowedAttempts: maxAllowedAttemptsForCycle,
      allowedAttempts: maxAllowedAttemptsForCycle,
      reEnrollmentCount: nextReEnrollCount,
    });
  }

  const allMatchingSchedulesForLevel = db.find(
    'examSchedules',
    s =>
      matchCandidateRecord(s, effectiveUid, effectiveCandidateId, effectiveEmail) &&
      (s.certificationId === cert.id || (cert.code && normCodeVal(s.certificationCode) === normCodeVal(cert.code))) &&
      matchesRecordLevel(s, targetCertLevel) &&
      s.status !== 'completed'
  );
  // Prefer the schedule matching existingExamEnrollmentForLevel or the first one as primary activeScheduleId
  const primaryExistingSchedule =
    (existingExamEnrollmentForLevel?.scheduleId &&
      allMatchingSchedulesForLevel.find(s => s.id === existingExamEnrollmentForLevel.scheduleId || s.scheduleId === existingExamEnrollmentForLevel.scheduleId)) ||
    allMatchingSchedulesForLevel[0] ||
    null;
  const activeScheduleId = primaryExistingSchedule?.id || primaryExistingSchedule?.scheduleId || `SCH-AIICQB-${Date.now().toString().slice(-6)}`;
  const updatedScheduleRecords = [];
  let scheduleRecord;
  if (allMatchingSchedulesForLevel.length > 0) {
    for (const schedToUpdate of allMatchingSchedulesForLevel) {
      const updatedSched = db.updateDoc('examSchedules', schedToUpdate.id, {
        registrationId,
        candidateUid: effectiveUid,
        candidateId: effectiveCandidateId,
        candidateEmail: effectiveEmail,
        certificationLevel: targetCertLevel,
        level: targetCertLevel,
        examLevel: targetCertLevel,
        examId: scopedExamId,
        examCode: scopedExamCode,
        durationMinutes: levelDuration,
        passingPercentage: passingPct,
        status: 'scheduled',
        paymentStatus: 'Paid',
        enrollmentStatus: isReEnrollmentPayment ? 'Re-Enrolled' : 'Paid',
        examStatus: isReEnrollmentPayment ? 'Re-Enrolled' : 'Enrolled',
        examName: cert.name,
        isRetake: false,
        retakeGranted: false,
        retakeAttemptNumber: nextCycleNumber,
        reEnrollRequired: false,
        reEnrolled: isReEnrollmentPayment,
        reEnrolledAt: isReEnrollmentPayment ? paidAt : (schedToUpdate.reEnrolledAt || null),
        reEnrollmentCount: nextReEnrollCount,
        attemptCycle: nextCycleNumber,
        cycleStartedAt: isReEnrollmentPayment ? paidAt : (schedToUpdate.cycleStartedAt || paidAt),
        totalAttemptsAllowed: maxAllowedAttemptsForCycle,
        allowedAttempts: maxAllowedAttemptsForCycle,
        attemptsCompleted: 0,
        attemptsRemaining: maxAllowedAttemptsForCycle,
        nextAttemptEligibility: true,
        passed: false,
        lastAttemptId: null,
        feedbackPending: false,
        feedbackSubmitted: true,
        payment_id: payment.paymentId || payment.id,
        paymentId: payment.paymentId || payment.id,
        enrollment_id: enrollmentId,
        enrollmentId,
        purchasedAt: paidAt,
      });
      if (updatedSched) updatedScheduleRecords.push(updatedSched);
    }
    scheduleRecord = updatedScheduleRecords.find(s => s.id === activeScheduleId) || updatedScheduleRecords[0];
  } else {
    scheduleRecord = {
      id: activeScheduleId,
      schedule_id: activeScheduleId,
      scheduleId: activeScheduleId,
      registrationId,
      candidate_id: effectiveCandidateId,
      candidateId: effectiveCandidateId,
      candidateUid: effectiveUid,
      candidate_name: effectiveName,
      candidateName: effectiveName,
      candidate_email: effectiveEmail,
      candidateEmail: effectiveEmail,
      certification_id: cert.id,
      certificationId: cert.id,
      certification_name: cert.name,
      certificationName: cert.name,
      certification_level: targetCertLevel,
      certificationLevel: targetCertLevel,
      level: targetCertLevel,
      examLevel: targetCertLevel,
      certificationCode: cert.code,
      examId: scopedExamId,
      examName: cert.name,
      examCode: scopedExamCode,
      scheduledDate: examDate.toISOString().split('T')[0],
      scheduledDateDay: day,
      scheduledDateMonth: monthYear,
      scheduledDateFormatted: `${day} ${monthYear}`,
      scheduledTime: 'Available Now • Online Proctored',
      mode: 'Online Proctored',
      durationMinutes: levelDuration,
      passingPercentage: passingPct,
      status: 'scheduled',
      paymentStatus: 'Paid',
      enrollmentStatus: isReEnrollmentPayment ? 'Re-Enrolled' : 'Paid',
      examStatus: isReEnrollmentPayment ? 'Re-Enrolled' : 'Enrolled',
      payment_id: payment.paymentId || payment.id,
      paymentId: payment.paymentId || payment.id,
      enrollment_id: enrollmentId,
      enrollmentId,
      reEnrolled: isReEnrollmentPayment,
      reEnrollmentCount: nextReEnrollCount,
      attemptCycle: nextCycleNumber,
      cycleStartedAt: paidAt,
      totalAttemptsAllowed: maxAllowedAttemptsForCycle,
      allowedAttempts: maxAllowedAttemptsForCycle,
      attemptsCompleted: 0,
      attemptsRemaining: maxAllowedAttemptsForCycle,
      reEnrollRequired: false,
      purchasedAt: paidAt,
      instructions: [
        'Ensure a stable high-speed internet connection.',
        'Keep your camera and microphone enabled for AI proctoring.',
        'No external tabs or notes permitted during the examination.',
        'Exam timer starts only when you click Start Exam.',
      ],
      createdAt: paidAt,
      created_at: paidAt,
    };
    db.addDoc('examSchedules', scheduleRecord);
  }

  // Write canonical Firestore examEnrollments document atomically ONLY after verified payment
  const resolvedPaidAt = paidAt || new Date().toISOString();
  const examEnrollment = await upsertExamEnrollmentAtomic(
    {
      enrollmentId,
      candidateId: effectiveCandidateId,
      candidateUid: effectiveUid,
      candidateEmail: effectiveEmail,
      candidateName: effectiveName,
      examId: scopedExamId,
      certificationId: cert.id,
      levelId: examRegistrationRecord?.levelId || payment?.levelId || undefined,
      examCode: scopedExamCode,
      certificationCode: cert.code,
      examName: cert.name,
      examLevel: targetCertLevel,
      examDuration: levelDuration,
      passingPercentage: passingPct,
      scheduleId: activeScheduleId,
      razorpayOrderId: razorpayOrderId || payment.razorpayOrderId || payment.razorpay_order_id,
      razorpayPaymentId: razorpayPaymentId || payment.razorpayPaymentId || payment.razorpay_payment_id,
      paymentId: payment.paymentId || payment.id,
      paymentStatus: 'Paid',
      enrollmentStatus: isReEnrollmentPayment ? 'Re-Enrolled' : 'Paid',
      examStatus: isReEnrollmentPayment ? 'Re-Enrolled' : 'Enrolled',
      amount: payment.amount,
      currency: payment.currency || 'INR',
      purchasedAt: resolvedPaidAt,
      paymentTimestamp: resolvedPaidAt,
      isReEnrollment: isReEnrollmentPayment,
      reEnrolled: isReEnrollmentPayment,
      previousAttemptCount: resolvedPrevAttemptCount,
      previousExamResults: resolvedPrevExamResults,
      attemptCycle: nextCycleNumber,
      cycleStartedAt: isReEnrollmentPayment ? resolvedPaidAt : undefined,
      reEnrollmentCount: nextReEnrollCount,
      attemptsCompleted: 0,
      attemptsRemaining: maxAllowedAttemptsForCycle,
      totalAttemptsAllowed: maxAllowedAttemptsForCycle,
      reEnrollRequired: false,
      allowResetForRetake: true,
    },
    { strict: Boolean(req?.enforceStrictFirestore) }
  );

  const updatedPayment = db.updateDoc('payments', payment.id, {
    candidateUid: effectiveUid,
    candidate_id: effectiveCandidateId,
    candidateId: effectiveCandidateId,
    candidate_name: effectiveName,
    candidateName: effectiveName,
    candidate_email: effectiveEmail,
    candidateEmail: effectiveEmail,
    registrationId,
    levelId: examRegistrationRecord.levelId,
    levelName: targetCertLevel,
    razorpay_order_id: razorpayOrderId || payment.razorpayOrderId,
    razorpayOrderId: razorpayOrderId || payment.razorpayOrderId,
    razorpay_payment_id: razorpayPaymentId,
    razorpayPaymentId,
    payment_status: 'successful',
    paymentStatus: 'success',
    status: 'Paid',
    signatureVerificationStatus,
    paidAt: resolvedPaidAt,
    paymentTimestamp: resolvedPaidAt,
    verified_at: resolvedPaidAt,
    verifiedAt: resolvedPaidAt,
    enrollment_id: enrollmentId,
    enrollmentId,
    schedule_id: activeScheduleId,
    scheduleId: activeScheduleId,
    _writeSource: signatureVerificationStatus || 'fulfillVerifiedPayment',
  });

  await finalizePaymentEventIdempotency({
    razorpayPaymentId,
    paymentId: updatedPayment?.id || payment.id,
    status: 'completed',
  });

  // Ensure all fulfilled documents are persisted to Firestore before responding (critical for Vercel & multi-device)
  // Note: payments uses non-resurrecting updateDocInFirestore via db.updateDoc + flushFirestoreWrites.
  await Promise.allSettled([
    updatedPayment?.id ? updateDocInFirestore('payments', updatedPayment.id, updatedPayment) : Promise.resolve(),
    enrollment?.id ? syncDocToFirestore('enrollments', enrollment.id, enrollment) : Promise.resolve(),
    ...supersededPrevEnrollments.map(oldE => syncDocToFirestore('enrollments', oldE.id, oldE)),
    invoiceRecord?.id ? syncDocToFirestore('invoices', invoiceRecord.id, invoiceRecord) : Promise.resolve(),
    ...updatedScheduleRecords.map(sRec => syncDocToFirestore('examSchedules', sRec.id, sRec)),
    scheduleRecord?.id && !updatedScheduleRecords.some(sRec => sRec.id === scheduleRecord.id)
      ? syncDocToFirestore('examSchedules', scheduleRecord.id, scheduleRecord)
      : Promise.resolve(),
    examRegistrationRecord?.id ? syncDocToFirestore('examRegistrations', examRegistrationRecord.id, examRegistrationRecord) : Promise.resolve(),
  ]);

  const counts = syncCandidateCounters(effectiveUid, effectiveCandidateId, effectiveEmail);
  invalidateCandidateHydration(effectiveUid, effectiveCandidateId, effectiveEmail);

  if (req) {
    logAudit(
      req,
      'PAYMENT_VERIFIED',
      'Finance & Payments',
      `Payment of ${payment.currency || 'INR'} ${payment.amount} verified (${signatureVerificationStatus}) for ${cert.name} (${razorpayPaymentId})`
    );
  }

  sendPaymentConfirmationEmail({
    candidateName: effectiveName,
    candidateEmail: effectiveEmail,
    candidateId: effectiveCandidateId,
    certificationName: cert.name,
    examLevel: targetCertLevel,
    registrationId,
    enrollmentId,
    invoiceId: invoiceRecord?.invoiceId || invoiceId,
    amount: payment.amount,
    currency: payment.currency || 'INR',
    razorpayOrderId: razorpayOrderId || payment.razorpayOrderId,
    razorpayPaymentId,
    examDate: examRegistrationRecord?.examDate,
  }).catch(() => {});

  return {
    payment: updatedPayment,
    enrollment,
    examEnrollment,
    invoice: invoiceRecord,
    schedule: scheduleRecord,
    registration: examRegistrationRecord,
    counts,
  };
  });
}

export async function verifyPayment(req, res) {
  try {
    const {
      razorpayOrderId,
      razorpayPaymentId,
      razorpaySignature,
      paymentId,
      certificationId,
      certificationName,
      certificationCode,
      certificationLevel,
      level,
      candidateName,
      candidateEmail,
      candidatePhone,
      amount: reqAmount,
      currency: reqCurrency,
    } = req.body;
    const uid = req.user?.uid;
    const candidateId = req.user?.candidateId;

    const rzpCfg = validateRazorpayConfig();
    if (!rzpCfg.ok) {
      return res.status(500).json({ success: false, code: rzpCfg.code, message: rzpCfg.message });
    }

    if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
      return res.status(400).json({
        success: false,
        message: 'Incomplete payment verification parameters (orderId, paymentId, and signature are required).',
      });
    }

    const lockKey = razorpayOrderId || razorpayPaymentId || paymentId;
    return await withPaymentLifecycleLock(lockKey, async () => {
    if (await isPaymentDeletedTombstone({ paymentId, razorpayOrderId, razorpayPaymentId })) {
      console.warn('[PaymentWrite] Blocked verifyPayment for deleted/voided payment:', { paymentId, razorpayOrderId, razorpayPaymentId });
      return res.status(410).json({
        success: false,
        deletedPayment: true,
        message: 'This payment record has been voided or deleted by an administrator.',
      });
    }

    let payment = await findPaymentAcrossStores({ paymentId, razorpayOrderId, razorpayPaymentId });

    // Prevent duplicate payment processing if already processed (and ensure enrollment/schedule/examEnrollment/counts exist)
    if (payment && (payment.payment_status === 'successful' || payment.paymentStatus === 'success')) {
      const pUid = payment.candidateUid || uid;
      const pCid = payment.candidateId || payment.candidate_id || candidateId;
      const pEmail = payment.candidateEmail || payment.candidate_email || candidateEmail;
      const pLevel = canonicalLevelName(payment.certificationLevel || payment.certification_level || payment.levelName || 'Professional Level');
      const pExamId = getScopedExamId(payment.certificationId, pLevel);
      const existingEnrollment = db.findOne('enrollments', e =>
        e.paymentId === payment.paymentId ||
        e.id === payment.enrollment_id ||
        (matchCandidateRecord(e, pUid, pCid, pEmail) && (e.certificationId === payment.certificationId || e.certificationCode === payment.certificationCode) && matchesRecordLevel(e, pLevel))
      );
      const existingSchedule = db.findOne('examSchedules', s =>
        s.paymentId === payment.paymentId ||
        s.id === payment.schedule_id ||
        (matchCandidateRecord(s, pUid, pCid, pEmail) && (s.certificationId === payment.certificationId || s.certificationCode === payment.certificationCode) && matchesRecordLevel(s, pLevel) && s.status !== 'completed')
      );
      const existingExamEnrollment = db.findOne('examEnrollments', e =>
        matchCandidateRecord(e, pUid, pCid, pEmail) && (e.examId === pExamId || (e.certificationId === payment.certificationId && matchesRecordLevel(e, pLevel)))
      );
      const counts = syncCandidateCounters(pUid, pCid, pEmail);
      return res.json({
        success: true,
        message: 'Congratulations! Your enrollment payment has been completed successfully. You can now start your certification examination.',
        payment,
        enrollment: existingEnrollment,
        examEnrollment: existingExamEnrollment,
        schedule: existingSchedule,
        counts,
        alreadyProcessed: true,
      });
    }

    const effectiveEmail = (candidateEmail && candidateEmail.includes('@') && candidateEmail !== 'candidate@aicqb.org' && candidateEmail !== 'candidate@aiicqb.org' && candidateEmail !== 'guest@aiicqb.org')
      ? candidateEmail.trim().toLowerCase()
      : (req.user?.email && req.user.email.includes('@'))
        ? req.user.email.trim().toLowerCase()
        : (payment?.candidate_email || payment?.candidateEmail || '');

    const effectiveUid = (uid && !uid.startsWith('guest_'))
      ? uid
      : (payment?.candidateUid && !payment.candidateUid.startsWith('guest_'))
        ? payment.candidateUid
        : (uid || payment?.candidateUid || 'candidate_user');

    const effectiveCandidateId = (candidateId && !candidateId.startsWith('AICQB-CAND-') && !candidateId.startsWith('AIICQB-CAND-'))
      ? candidateId
      : (payment?.candidate_id || payment?.candidateId || await resolveOrCreateCanonicalCandidateId({ uid: effectiveUid, email: effectiveEmail }));

    const effectiveName = (candidateName && candidateName.trim() && candidateName !== 'Candidate')
      ? candidateName.trim()
      : (req.user?.fullName && req.user.fullName !== 'Candidate')
        ? req.user.fullName
        : (payment?.candidate_name || payment?.candidateName || 'Candidate');

    const effectivePhone = candidatePhone || payment?.candidate_phone || payment?.candidatePhone || req.user?.phoneNumber || '';

    if (!payment) {
      const recoveryPricing = await resolveServerLevelPricing({
        certificationId,
        certificationCode,
        levelName: certificationLevel || level,
        country: 'India',
        currency: 'INR',
        fresh: true,
      });
      const targetCert = recoveryPricing.found ? recoveryPricing.cert : null;
      if (!targetCert || !recoveryPricing.priceConfigured) {
        return res.status(404).json({ success: false, message: 'Certification program pricing and payment order not found in database.' });
      }

      const newPayId = paymentId || `pay_${Date.now()}`;
      payment = {
        id: newPayId,
        payment_id: newPayId,
        paymentId: newPayId,
        razorpay_order_id: razorpayOrderId || `order_${Date.now()}`,
        razorpayOrderId: razorpayOrderId || `order_${Date.now()}`,
        razorpay_payment_id: razorpayPaymentId,
        razorpayPaymentId,
        candidateUid: effectiveUid,
        candidate_id: effectiveCandidateId,
        candidateId: effectiveCandidateId,
        candidate_name: effectiveName,
        candidateName: effectiveName,
        candidate_email: effectiveEmail,
        candidateEmail: effectiveEmail,
        candidate_phone: effectivePhone,
        candidatePhone: effectivePhone,
        country: 'India',
        certification_id: targetCert.id,
        certificationId: targetCert.id,
        certification_name: targetCert.name,
        certificationName: targetCert.name,
        certification_level: recoveryPricing.requestedLevel,
        certificationLevel: recoveryPricing.requestedLevel,
        certificationCode: targetCert.code,
        enrollment_id: null,
        amount: recoveryPricing.amount,
        currency: recoveryPricing.finalCurrency,
        payment_gateway: 'Razorpay',
        payment_status: 'pending',
        paymentStatus: 'pending',
        paymentMethod: 'UPI / Cards / NetBanking',
        signatureVerificationStatus: 'verified',
        invoiceId: `INV-AIICQB-${new Date().getFullYear()}-${String(db.getCollection('payments').length + 1001)}`,
        created_at: new Date().toISOString(),
        createdAt: new Date().toISOString(),
        verified_at: null,
        paidAt: null,
        refundStatus: 'none',
        refundedAmount: 0,
        _writeSource: 'verifyPayment_create',
        _newPaymentFromWebhookOrVerify: true,
      };
      payment = db.addDoc('payments', payment);
      await db.flushFirestoreWrites({ timeoutMs: 5000 });
    }

    // Cryptographic HMAC SHA256 signature verification
    const isValid = verifyPaymentSignature({
      razorpayOrderId,
      razorpayPaymentId,
      razorpaySignature,
    });

    if (!isValid) {
      db.updateDoc('payments', payment.id, {
        payment_status: 'failed',
        paymentStatus: 'failed',
        status: 'Failed',
        signatureVerificationStatus: 'signature_mismatch',
        razorpay_payment_id: razorpayPaymentId,
        razorpayPaymentId,
        failedAt: new Date().toISOString(),
        _writeSource: 'verifyPayment_invalid_signature',
      });
      await db.flushFirestoreWrites({ timeoutMs: 4000 });
      console.warn('[Razorpay Verification Failed] Invalid signature', { razorpayOrderId, razorpayPaymentId });
      return res.status(400).json({ success: false, message: 'Payment verification failed: Invalid signature.' });
    }

    // Confirm actual payment capture status & amount with Razorpay Payments API
    try {
      const activeRzp = getRazorpayInstance() || razorpay;
      const isExternalRzpPayId =
        razorpayPaymentId &&
        razorpayPaymentId.startsWith('pay_') &&
        !razorpayPaymentId.startsWith('pay_fnd_') &&
        !razorpayPaymentId.startsWith('pay_prf_') &&
        !razorpayPaymentId.startsWith('pay_exp_') &&
        !razorpayPaymentId.startsWith('pay_b_');
      if (activeRzp?.payments && isExternalRzpPayId) {
        let remotePay = await activeRzp.payments.fetch(razorpayPaymentId).catch((err) => ({ _fetchError: err }));
        if (remotePay && !remotePay._fetchError) {
          if (remotePay.order_id && remotePay.order_id !== razorpayOrderId) {
            return res.status(400).json({ success: false, message: 'Payment verification failed: Order ID mismatch.' });
          }
          if (remotePay.status === 'failed' || remotePay.status === 'refunded') {
            db.updateDoc('payments', payment.id, {
              payment_status: 'failed',
              paymentStatus: 'failed',
              signatureVerificationStatus: `razorpay_${remotePay.status}`,
              razorpay_payment_id: razorpayPaymentId,
              razorpayPaymentId,
              failedAt: new Date().toISOString(),
              _writeSource: `verifyPayment_remote_${remotePay.status}`,
            });
            await db.flushFirestoreWrites({ timeoutMs: 4000 });
            return res.status(400).json({ success: false, message: `Razorpay payment status is ${remotePay.status}.` });
          }
          if (remotePay.status === 'authorized' && activeRzp.payments.capture) {
            remotePay = await activeRzp.payments.capture(razorpayPaymentId, remotePay.amount, remotePay.currency || payment.currency || 'INR');
          }
          if (remotePay.status !== 'captured' && remotePay.captured !== true) {
            return res.status(402).json({
              success: false,
              pending: true,
              message: `Payment is currently '${remotePay.status}' and has not been captured yet.`,
            });
          }
          if (
            payment.currency &&
            remotePay.currency &&
            payment.currency.toUpperCase() === remotePay.currency.toUpperCase() &&
            Number(remotePay.amount) < Math.round(Number(payment.amount || 0) * 100) - 100
          ) {
            return res.status(400).json({ success: false, message: 'Payment verification failed: Paid amount mismatch.' });
          }
        }
      }
    } catch (apiCheckErr) {
      console.warn('[Razorpay] Remote payment confirmation notice:', apiCheckErr.message);
    }

    // Claim idempotency key atomically before mutating payment record
    await claimPaymentEventIdempotency({
      razorpayPaymentId,
      razorpayOrderId,
      paymentId: payment.id,
      source: 'verifyPayment',
    });

    // Fulfill verified payment & preserve verified payment before Firestore transaction so recovery can always resume
    const paidAt = new Date().toISOString();
    const verifiedPaymentSnapshot = db.updateDoc('payments', payment.id, {
      candidateUid: effectiveUid,
      candidateId: effectiveCandidateId,
      candidateEmail: effectiveEmail,
      candidateName: effectiveName,
      razorpayOrderId,
      razorpay_order_id: razorpayOrderId,
      razorpayPaymentId,
      razorpay_payment_id: razorpayPaymentId,
      payment_status: 'successful',
      paymentStatus: 'success',
      signatureVerificationStatus: 'verified',
      paidAt,
      paymentTimestamp: paidAt,
      _writeSource: 'verifyPayment_verified',
    });
    await db.flushFirestoreWrites({ timeoutMs: 5000 });

    try {
      req.enforceStrictFirestore = Boolean(process.env.VERCEL);
      const fulfilled = await fulfillVerifiedPayment({
        payment: verifiedPaymentSnapshot || payment,
        effectiveUid,
        effectiveCandidateId,
        effectiveEmail,
        effectiveName,
        effectivePhone,
        razorpayOrderId,
        razorpayPaymentId,
        paidAt,
        signatureVerificationStatus: 'verified',
        req,
      });

      return res.json({
        success: true,
        firebaseConnected: Boolean(getFirebaseStatus().isConnected),
        message: 'Congratulations! Your enrollment payment has been completed successfully. You can now start your certification examination.',
        ...fulfilled,
      });
    } catch (fulfillErr) {
      console.error('[Razorpay Verify] Enrollment save deferred to recovery:', fulfillErr.message);
      return res.status(503).json({
        success: false,
        paymentConfirmed: true,
        enrollmentPendingRecovery: true,
        paymentId: payment.paymentId || payment.id,
        razorpayOrderId,
        razorpayPaymentId,
        message: 'Payment confirmed! Finalizing your exam enrollment — recovering automatically.',
      });
    }
    });
  } catch (err) {
    console.error('Payment verification error:', err);
    return res.status(500).json({ success: false, message: 'Server error during payment verification.' });
  }
}

export async function markPaymentFailed(req, res) {
  try {
    const { paymentId, razorpayOrderId, reason = 'cancelled_or_failed' } = req.body || {};
    const uid = req.user?.uid;
    const candidateId = req.user?.candidateId;
    const candidateEmail = req.user?.email;

    if (await isPaymentDeletedTombstone({ paymentId, razorpayOrderId })) {
      console.warn('[PaymentWrite] Blocked markPaymentFailed for deleted payment:', { paymentId, razorpayOrderId });
      return res.json({ success: true, ignoredDeletedPayment: true });
    }

    const payment = await findPaymentAcrossStores({ paymentId, razorpayOrderId });

    // Critical race-condition protection (especially on Mobile UPI):
    // Before marking failed, check Razorpay Orders API in case payment already captured!
    if (payment) {
      const reconciled = await reconcilePaymentWithRazorpay(payment, req);
      if (reconciled?.fulfilled) {
        return res.json({
          success: true,
          reconciledPaid: true,
          ...reconciled,
        });
      }
    }

    if (payment && payment.payment_status !== 'successful' && payment.paymentStatus !== 'success') {
      const isCancelledOnly = reason === 'checkout_cancelled';
      db.updateDoc('payments', payment.id, {
        payment_status: isCancelledOnly ? 'unpaid' : 'failed',
        paymentStatus: isCancelledOnly ? 'unpaid' : 'failed',
        status: isCancelledOnly ? 'Unpaid' : 'Failed',
        signatureVerificationStatus: reason,
        failedAt: new Date().toISOString(),
        _writeSource: `markPaymentFailed_${reason}`,
      });
      await db.flushFirestoreWrites({ timeoutMs: 4000 });

      const failLevel = canonicalLevelName(payment.certificationLevel || payment.certification_level || payment.levelName || 'Professional Level');
      const scopedFailExamId = getScopedExamId(payment.certificationId, failLevel);
      const existingEe = db.findOne(
        'examEnrollments',
        e =>
          matchCandidateRecord(e, payment.candidateUid || uid, payment.candidateId || candidateId, payment.candidateEmail || candidateEmail) &&
          e.examId === scopedFailExamId
      );
      const isReEnrollFail = Boolean(payment.isReEnrollment || isExamFailedStatus(existingEe));

      if (isReEnrollFail && existingEe && isVerifiedPaidEnrollmentRecord(existingEe)) {
        await upsertExamEnrollmentAtomic({
          ...existingEe,
          examStatus: 'Exam Failed',
          enrollmentStatus: 'Exam Failed',
          reEnrollRequired: true,
          attemptsRemaining: 0,
          lastReEnrollmentOrderId: payment.razorpayOrderId,
          lastReEnrollmentPaymentId: payment.paymentId || payment.id,
          lastReEnrollmentPaymentStatus: isCancelledOnly ? 'Unpaid' : 'Failed',
          allowResetForRetake: true,
        });
      }
    }

    return res.json({ success: true });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to update payment state.' });
  }
}

async function verifyWebhookPaymentAndOrder({ event, payEntity, orderEntity, paymentRecord }) {
  const orderId = payEntity?.order_id || orderEntity?.id || null;
  let rzpPayId = payEntity?.id || null;
  const activeRzp = getRazorpayInstance() || razorpay;

  if (!orderId) {
    return { verified: false, reason: 'Missing Razorpay order ID in webhook payload' };
  }

  if (payEntity && payEntity.status && payEntity.status !== 'captured' && payEntity.captured !== true) {
    return { verified: false, reason: `Payment status is ${payEntity.status}, not captured` };
  }

  if (event === 'order.paid' && orderEntity && orderEntity.status && orderEntity.status !== 'paid' && Number(orderEntity.amount_paid || 0) <= 0) {
    return { verified: false, reason: `Order status is ${orderEntity.status}, not paid` };
  }

  if (paymentRecord?.razorpayOrderId && paymentRecord.razorpayOrderId !== orderId) {
    return { verified: false, reason: 'Order ID does not match internal payment record' };
  }

  // If order.paid omitted payment entity, resolve captured payment via Razorpay Orders API
  if (!rzpPayId && activeRzp?.orders) {
    const ordPays = await activeRzp.orders.fetchPayments(orderId).catch(() => null);
    const cap = (ordPays?.items || []).find(i => i.status === 'captured');
    if (cap) rzpPayId = cap.id;
  }

  if (!rzpPayId) {
    return { verified: false, reason: 'Missing captured Razorpay payment ID' };
  }

  const webhookPayCurrency = (payEntity?.currency || orderEntity?.currency || paymentRecord?.currency || 'INR').toUpperCase();
  const webhookPayAmount = Number(payEntity?.amount ?? orderEntity?.amount_paid ?? orderEntity?.amount ?? 0);
  if (
    paymentRecord &&
    Number(paymentRecord.amount || 0) > 0 &&
    webhookPayAmount > 0 &&
    (!paymentRecord.currency || paymentRecord.currency.toUpperCase() === webhookPayCurrency) &&
    webhookPayAmount < Math.round(Number(paymentRecord.amount) * 100) - 100
  ) {
    return { verified: false, reason: 'Webhook payment amount is less than expected order amount' };
  }

  // Remote Razorpay API verification for live external payment IDs
  const isSyntheticTestPay =
    String(rzpPayId).startsWith('pay_wh_') ||
    String(rzpPayId).startsWith('pay_fnd_') ||
    String(rzpPayId).startsWith('pay_prf_') ||
    String(rzpPayId).startsWith('pay_exp_') ||
    String(rzpPayId).startsWith('pay_b_');

  if (activeRzp?.payments && !isSyntheticTestPay) {
    let remotePay = await activeRzp.payments.fetch(rzpPayId).catch(() => null);
    if (remotePay) {
      if (remotePay.order_id && remotePay.order_id !== orderId) {
        return { verified: false, reason: 'Remote Razorpay payment order_id mismatch' };
      }
      if (remotePay.status === 'authorized' && activeRzp.payments.capture) {
        remotePay = await activeRzp.payments.capture(rzpPayId, remotePay.amount, remotePay.currency || webhookPayCurrency).catch(() => remotePay);
      }
      if (remotePay.status !== 'captured' && remotePay.captured !== true) {
        return { verified: false, reason: `Remote Razorpay payment status is ${remotePay.status}` };
      }
    }

    if (activeRzp.orders?.fetch) {
      const remoteOrder = await activeRzp.orders.fetch(orderId).catch(() => null);
      if (remoteOrder && remoteOrder.status && remoteOrder.status !== 'paid' && Number(remoteOrder.amount_paid || 0) <= 0) {
        return { verified: false, reason: `Remote Razorpay order status is ${remoteOrder.status}` };
      }
    }
  }

  const paidAtIso =
    typeof payEntity?.created_at === 'number' && payEntity.created_at > 0
      ? new Date(payEntity.created_at * 1000).toISOString()
      : new Date().toISOString();

  return {
    verified: true,
    orderId,
    rzpPayId,
    paidAt: paidAtIso,
  };
}

export async function handleWebhook(req, res) {
  try {
    const cfg = validateRazorpayConfig({ requireWebhookSecret: true });
    if (!cfg.ok) {
      console.error('[Razorpay Webhook] Configuration error:', cfg.code);
      return res.status(500).json({ success: false, code: cfg.code, message: 'Webhook secret is not configured.' });
    }

    const signature = req.headers['x-razorpay-signature'];
    const eventIdHeader = String(req.headers['x-razorpay-event-id'] || '').trim();
    const rawBodyInput =
      req.rawBodyBuffer ||
      req.rawBody ||
      (Buffer.isBuffer(req.body) ? req.body : JSON.stringify(req.body || {}));
    const bodyStr = Buffer.isBuffer(rawBodyInput) ? rawBodyInput.toString('utf8') : String(rawBodyInput || '');
    let parsedBody = {};
    try {
      parsedBody = Buffer.isBuffer(req.body) ? JSON.parse(bodyStr || '{}') : (typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {}));
    } catch (_) {
      parsedBody = {};
    }

    const isValid = verifyWebhookSignature(rawBodyInput, signature);
    const event = parsedBody.event || 'unknown';
    const payload = parsedBody.payload;
    const payEntity = payload?.payment?.entity || null;
    const orderEntity = payload?.order?.entity || null;
    const orderIdForEvent = payEntity?.order_id || orderEntity?.id || null;
    const paymentIdForEvent = payEntity?.id || null;
    const webhookNotes = payEntity?.notes || orderEntity?.notes || {};

    const dedupDocId = eventIdHeader
      ? `wh_${eventIdHeader.replace(/[^a-zA-Z0-9_-]/g, '_')}`
      : (orderIdForEvent || paymentIdForEvent)
        ? `wh_${String(event || 'evt').replace(/[^a-zA-Z0-9_-]/g, '_')}_${String(orderIdForEvent || 'ord').replace(/[^a-zA-Z0-9_-]/g, '_')}_${String(paymentIdForEvent || 'pay').replace(/[^a-zA-Z0-9_-]/g, '_')}`
        : `wh_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;

    // Atomically prevent duplicate webhook processing across local storage and Firestore
    const checkOrClaimEvent = async () => {
      const localMatch = db.findOne(
        'paymentWebhookEvents',
        e =>
          e.processed === true &&
          ((eventIdHeader && e.webhookEventId === eventIdHeader) ||
            e.id === dedupDocId)
      );
      if (localMatch) return true;

      const fsDb = getFirestore();
      if (fsDb) {
        if (eventIdHeader) {
          const fsSnap = await fsDb
            .collection('paymentWebhookEvents')
            .where('webhookEventId', '==', eventIdHeader)
            .where('processed', '==', true)
            .limit(1)
            .get()
            .catch(() => null);
          if (fsSnap && !fsSnap.empty) return true;
        }
        const evRef = fsDb.collection('paymentWebhookEvents').doc(dedupDocId);
        const claimed = await fsDb.runTransaction(async (tx) => {
          const docSnap = await tx.get(evRef);
          if (docSnap.exists) {
            const d = docSnap.data() || {};
            if (d.processed === true || d.inFlight === true) {
              return false;
            }
          }
          tx.set(evRef, {
            id: dedupDocId,
            webhookEventId: eventIdHeader || null,
            eventType: event || 'unknown',
            inFlight: true,
            processed: false,
            receivedAt: new Date().toISOString(),
          }, { merge: true });
          return true;
        }).catch(() => true);
        if (!claimed) return true;
      }
      return false;
    };

    if (await checkOrClaimEvent()) {
      return res.status(200).json({ status: 'ok', duplicate: true });
    }

    const eventRecord = {
      id: dedupDocId,
      webhookEventId: eventIdHeader || null,
      eventType: event || 'unknown',
      signatureVerified: isValid,
      hasSignatureHeader: Boolean(signature),
      rawBodyBytes: Buffer.byteLength(bodyStr || '', 'utf8'),
      razorpayOrderId: orderIdForEvent,
      razorpayPaymentId: paymentIdForEvent,
      candidateId: webhookNotes.candidateId || null,
      processed: false,
      receivedAt: new Date().toISOString(),
    };
    db.setDoc('paymentWebhookEvents', eventRecord.id, eventRecord);

    if (!isValid) {
      const failureReason = !signature
        ? 'MISSING_SIGNATURE_HEADER'
        : !bodyStr || bodyStr === '{}'
          ? 'EMPTY_RAW_BODY_STREAM'
          : 'HMAC_SHA256_SIGNATURE_MISMATCH';
      const failedWh = db.updateDoc('paymentWebhookEvents', eventRecord.id, {
        failureReason,
        processed: false,
      }) || { ...eventRecord, failureReason };
      console.warn('[Razorpay Webhook] Signature verification failed', {
        event,
        eventId: eventIdHeader || null,
        orderId: orderIdForEvent,
        failureReason,
      });
      await syncDocToFirestore('paymentWebhookEvents', failedWh.id, failedWh).catch(() => {});
      return res.status(400).json({ success: false, status: 'invalid_signature', failureReason });
    }

    if (event === 'payment.captured' || event === 'order.paid') {
      const notes = payEntity?.notes || orderEntity?.notes || {};
      const whLockKey = orderIdForEvent || paymentIdForEvent || notes.paymentId || dedupDocId;
      return await withPaymentLifecycleLock(whLockKey, async () => {
      if (await isPaymentDeletedTombstone({
        paymentId: notes.paymentId,
        razorpayOrderId: orderIdForEvent,
        razorpayPaymentId: paymentIdForEvent,
      })) {
        console.warn('[PaymentWrite] Blocked webhook recreation of deleted payment:', { event, orderIdForEvent, paymentIdForEvent });
        const ignoredWh = db.updateDoc('paymentWebhookEvents', eventRecord.id, {
          processed: true,
          inFlight: false,
          ignoredDeletedPayment: true,
          processedAt: new Date().toISOString(),
        });
        if (ignoredWh?.id) await syncDocToFirestore('paymentWebhookEvents', ignoredWh.id, ignoredWh).catch(() => {});
        return res.status(200).json({ status: 'ok', ignoredDeletedPayment: true });
      }

      let paymentRecord = await findPaymentAcrossStores({
        paymentId: notes.paymentId,
        razorpayOrderId: orderIdForEvent,
        razorpayPaymentId: paymentIdForEvent,
      });

      const verification = await verifyWebhookPaymentAndOrder({
        event,
        payEntity,
        orderEntity,
        paymentRecord,
      });

      if (!verification.verified) {
        console.warn('[Razorpay Webhook] Payment/order verification rejected', {
          event,
          eventId: eventIdHeader || null,
          orderId: orderIdForEvent,
          paymentId: paymentIdForEvent,
          reason: verification.reason,
        });
        const rejectedWh = db.updateDoc('paymentWebhookEvents', eventRecord.id, {
          processed: true,
          inFlight: false,
          verificationRejected: true,
          rejectionReason: verification.reason,
        });
        if (rejectedWh?.id) await syncDocToFirestore('paymentWebhookEvents', rejectedWh.id, rejectedWh).catch(() => {});
        return res.status(200).json({ status: 'ok', verified: false });
      }

      const { orderId, rzpPayId, paidAt } = verification;

      if (await isPaymentDeletedTombstone({
        paymentId: paymentRecord?.id || notes.paymentId,
        razorpayOrderId: orderId,
        razorpayPaymentId: rzpPayId,
      })) {
        console.warn('[PaymentWrite] Blocked webhook recreation after verification for deleted payment:', { orderId, rzpPayId });
        const ignoredWh = db.updateDoc('paymentWebhookEvents', eventRecord.id, {
          processed: true,
          inFlight: false,
          ignoredDeletedPayment: true,
          processedAt: new Date().toISOString(),
        });
        if (ignoredWh?.id) await syncDocToFirestore('paymentWebhookEvents', ignoredWh.id, ignoredWh).catch(() => {});
        return res.status(200).json({ status: 'ok', ignoredDeletedPayment: true });
      }

      const idempClaim = await claimPaymentEventIdempotency({
        razorpayPaymentId: rzpPayId,
        razorpayOrderId: orderId,
        paymentId: paymentRecord?.id || notes.paymentId,
        source: `webhook_${event}`,
      });
      if (idempClaim.reason === 'deleted_payment') {
        console.warn('[PaymentWrite] Idempotency tombstone blocked webhook write:', { rzpPayId, orderId });
        const ignoredWh = db.updateDoc('paymentWebhookEvents', eventRecord.id, {
          processed: true,
          inFlight: false,
          ignoredDeletedPayment: true,
          processedAt: new Date().toISOString(),
        });
        if (ignoredWh?.id) await syncDocToFirestore('paymentWebhookEvents', ignoredWh.id, ignoredWh).catch(() => {});
        return res.status(200).json({ status: 'ok', ignoredDeletedPayment: true });
      }
      if (!paymentRecord && idempClaim.duplicate) {
        await db.hydrateCollection('payments', { force: true });
        paymentRecord = await findPaymentAcrossStores({
          paymentId: idempClaim.existingPaymentId || notes.paymentId,
          razorpayOrderId: orderId,
          razorpayPaymentId: rzpPayId,
        });
      }

      if (!paymentRecord && notes.certificationId && !idempClaim.duplicate) {
        const payId = notes.paymentId || `pay_wh_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
        const whLevel = canonicalLevelName(notes.certificationLevel || 'Professional Level');
        const whEmail = (notes.candidateEmail || payEntity?.email || '').toLowerCase();
        const whUid = notes.candidateUid || '';
        const whCandId = notes.candidateId || await resolveOrCreateCanonicalCandidateId({ uid: whUid, email: whEmail });
        paymentRecord = db.addDoc('payments', {
          id: payId,
          paymentId: payId,
          payment_id: payId,
          candidateUid: whUid,
          candidateId: whCandId,
          candidateName: notes.candidateName || 'Candidate',
          candidateEmail: whEmail,
          certificationId: notes.certificationId,
          certificationName: notes.certificationName || 'Certification Exam',
          certificationLevel: whLevel,
          examId: getScopedExamId(notes.certificationId, whLevel),
          examCode: notes.examCode || getLevelExamCode(notes.certificationId, whLevel),
          amount: Math.round((Number(payEntity?.amount || orderEntity?.amount_paid || orderEntity?.amount || 0)) / 100),
          currency: payEntity?.currency || orderEntity?.currency || 'INR',
          razorpayOrderId: orderId,
          razorpayPaymentId: rzpPayId,
          payment_status: 'pending',
          paymentStatus: 'pending',
          _writeSource: `webhook_${event}`,
          _newPaymentFromWebhookOrVerify: true,
        });
        await db.flushFirestoreWrites({ timeoutMs: 5000 });
      }

      let fulfilled = null;
      if (paymentRecord && paymentRecord.paymentStatus !== 'success' && paymentRecord.payment_status !== 'successful') {
        fulfilled = await fulfillVerifiedPayment({
          payment: paymentRecord,
          effectiveUid: paymentRecord.candidateUid || notes.candidateUid || '',
          effectiveCandidateId: paymentRecord.candidateId || notes.candidateId || '',
          effectiveEmail: (paymentRecord.candidateEmail || notes.candidateEmail || payEntity?.email || '').toLowerCase(),
          effectiveName: paymentRecord.candidateName || notes.candidateName || 'Candidate',
          effectivePhone: paymentRecord.candidatePhone || payEntity?.contact || '',
          razorpayOrderId: orderId,
          razorpayPaymentId: rzpPayId,
          paidAt,
          signatureVerificationStatus: `webhook_verified_${event}`,
          req,
        });
      }

      const processedWh = db.updateDoc('paymentWebhookEvents', eventRecord.id, {
        processed: true,
        inFlight: false,
        candidateId: fulfilled?.payment?.candidateId || paymentRecord?.candidateId || notes.candidateId || null,
        paymentId: fulfilled?.payment?.paymentId || paymentRecord?.paymentId || null,
        enrollmentId: fulfilled?.enrollment?.enrollmentId || paymentRecord?.enrollmentId || null,
        registrationId: fulfilled?.registration?.registrationId || paymentRecord?.registrationId || null,
        processedAt: new Date().toISOString(),
      });
      if (processedWh?.id) await syncDocToFirestore('paymentWebhookEvents', processedWh.id, processedWh).catch(() => {});
      return res.status(200).json({ status: 'ok' });
      });
    }

    if (event === 'payment.failed' && payEntity) {
      const orderId = payEntity.order_id;
      if (await isPaymentDeletedTombstone({ razorpayOrderId: orderId, razorpayPaymentId: payEntity.id })) {
        return res.status(200).json({ status: 'ok', ignoredDeletedPayment: true });
      }
      const paymentRecord = await findPaymentAcrossStores({ razorpayOrderId: orderId, razorpayPaymentId: payEntity.id });

      // Never overwrite an already captured/paid payment with an older failed event!
      const alreadyCapturedPayment =
        paymentRecord && (paymentRecord.paymentStatus === 'success' || paymentRecord.payment_status === 'successful');

      let alreadyPaidEnrollment = false;
      let existingEe = null;
      if (paymentRecord) {
        const failLevel = canonicalLevelName(paymentRecord.certificationLevel || paymentRecord.certification_level || paymentRecord.levelName || 'Professional Level');
        const scopedId = getScopedExamId(paymentRecord.certificationId, failLevel);
        existingEe = db.findOne(
          'examEnrollments',
          e => matchCandidateRecord(e, paymentRecord.candidateUid, paymentRecord.candidateId, paymentRecord.candidateEmail) && e.examId === scopedId
        );
        const isExistingExhausted = existingEe && isExamFailedStatus(existingEe);
        if (!paymentRecord.isReEnrollment && !isExistingExhausted && existingEe && (String(existingEe.paymentStatus || '').toUpperCase() === 'PAID' || ['PAID', 'ENROLLED', 'RE-ENROLLED', 'IN_PROGRESS', 'PASSED', 'COMPLETED'].includes(String(existingEe.examStatus || '').toUpperCase()))) {
          alreadyPaidEnrollment = true;
        }
      }

      if (paymentRecord && !alreadyCapturedPayment && !alreadyPaidEnrollment) {
        const failReason = payEntity.error_description || payEntity.error_reason || 'Payment failed';
        db.updateDoc('payments', paymentRecord.id, {
          payment_status: 'failed',
          paymentStatus: 'failed',
          status: 'Failed',
          razorpayPaymentId: payEntity.id,
          signatureVerificationStatus: 'webhook_failed',
          failureReason: failReason,
          failedAt: new Date().toISOString(),
          _writeSource: 'webhook_payment.failed',
        });
        await db.flushFirestoreWrites({ timeoutMs: 4000 });

        const isReEnrollFail = Boolean(paymentRecord.isReEnrollment) || (existingEe && isExamFailedStatus(existingEe));

        if (isReEnrollFail && existingEe && isVerifiedPaidEnrollmentRecord(existingEe)) {
          const updatedEe = db.updateDoc('examEnrollments', existingEe.id, {
            lastReEnrollmentOrderId: orderId || existingEe.lastReEnrollmentOrderId || null,
            lastReEnrollmentPaymentId: paymentRecord.paymentId || paymentRecord.id,
            lastReEnrollmentPaymentStatus: 'Failed',
            lastReEnrollmentFailureReason: failReason,
            reEnrollRequired: true,
            attemptsRemaining: 0,
            examStatus: 'Exam Failed',
            enrollmentStatus: 'Exam Failed',
            updatedAt: new Date().toISOString(),
          });
          if (updatedEe?.id) await syncDocToFirestore('examEnrollments', updatedEe.id, updatedEe).catch(() => {});
        }
      }
      const processedWh = db.updateDoc('paymentWebhookEvents', eventRecord.id, {
        processed: true,
        ignoredDueToCapturedPayment: Boolean(alreadyCapturedPayment || alreadyPaidEnrollment),
        processedAt: new Date().toISOString(),
      });
      if (processedWh?.id) await syncDocToFirestore('paymentWebhookEvents', processedWh.id, processedWh).catch(() => {});
      return res.status(200).json({
        status: 'ok',
        ignored: Boolean(alreadyCapturedPayment || alreadyPaidEnrollment),
      });
    }

    // Safely acknowledge unhandled webhook event types with HTTP 200
    const processedWh = db.updateDoc('paymentWebhookEvents', eventRecord.id, {
      processed: true,
      ignoredEvent: true,
      processedAt: new Date().toISOString(),
    });
    if (processedWh?.id) await syncDocToFirestore('paymentWebhookEvents', processedWh.id, processedWh).catch(() => {});
    return res.status(200).json({ status: 'ok', ignored: true });
  } catch (err) {
    console.error('[Razorpay Webhook] Processing error:', err?.message || 'Unknown webhook error');
    return res.status(200).json({ status: 'error_logged' });
  }
}

export async function handleRazorpayCallback(req, res) {
  const clientBase = process.env.CLIENT_URL || `${req.protocol}://${req.get('host')}`;
  try {
    const src = { ...(req.query || {}), ...(req.body || {}) };
    const razorpayPaymentId = src.razorpay_payment_id || '';
    const razorpayOrderId = src.razorpay_order_id || '';
    const razorpaySignature = src.razorpay_signature || '';
    const paymentId = src.paymentId || '';

    const payment = await findPaymentAcrossStores({ paymentId, razorpayOrderId, razorpayPaymentId });
    let verified = false;

    if (razorpayPaymentId && razorpayOrderId && razorpaySignature && verifyPaymentSignature({ razorpayOrderId, razorpayPaymentId, razorpaySignature })) {
      verified = true;
      if (payment && payment.paymentStatus !== 'success' && payment.payment_status !== 'successful') {
        await fulfillVerifiedPayment({
          payment,
          effectiveUid: payment.candidateUid || '',
          effectiveCandidateId: payment.candidateId || '',
          effectiveEmail: (payment.candidateEmail || '').toLowerCase(),
          effectiveName: payment.candidateName || 'Candidate',
          effectivePhone: payment.candidatePhone || '',
          razorpayOrderId,
          razorpayPaymentId,
          paidAt: new Date().toISOString(),
          signatureVerificationStatus: 'mobile_callback_verified',
          req,
        });
      }
    } else if (payment) {
      const reconciled = await reconcilePaymentWithRazorpay(payment, req);
      verified = Boolean(reconciled?.fulfilled);
    }

    if (verified) {
      return res.redirect(302, `${clientBase}/portal/exams?enrolled=true&paymentId=${encodeURIComponent(payment?.paymentId || paymentId || '')}`);
    }
    const errMsg = src['error[description]'] || src.error_description || 'Payment not completed or verification failed.';
    return res.redirect(302, `${clientBase}/portal/certifications?paymentStatus=failed&reason=${encodeURIComponent(errMsg)}`);
  } catch (err) {
    console.error('[Razorpay Callback] Error:', err);
    return res.redirect(302, `${clientBase}/portal/certifications?paymentStatus=failed`);
  }
}

export async function getCandidatePayments(req, res) {
  try {
    await db.hydrateCollections(['payments', 'enrollments', 'invoices']);
    const { candidateId } = req.params;
    // Security check: candidates can only see their own payments
    if (req.user.role === 'Candidate' && req.user.candidateId !== candidateId && req.user.uid !== candidateId) {
      return res.status(403).json({ success: false, message: 'Unauthorized access to payment records.' });
    }

    const candidateUid = req.user?.uid || candidateId;
    const candidateEmail = (req.user?.email || '').toLowerCase().trim();

    // Query payments matching candidate ID, UID, or Email
    const candidatePayments = db.find('payments', p => {
      const matchId = candidateId && (p.candidateId === candidateId || p.candidate_id === candidateId || p.candidateUid === candidateId);
      const matchUid = candidateUid && (p.candidateUid === candidateUid || p.uid === candidateUid || p.candidateId === candidateUid);
      const matchEmail = candidateEmail && p.candidateEmail && p.candidateEmail.toLowerCase() === candidateEmail;
      if (!matchId && !matchUid && !matchEmail) return false;

      const status = (p.payment_status || p.paymentStatus || p.status || '').toLowerCase();
      return status === 'success' || status === 'successful' || status === 'paid' || status === 'completed';
    });

    // Also verify candidate's paid enrollments to guarantee complete synchronization
    const enrollments = db.find('enrollments', e => {
      const matchId = candidateId && (e.candidateId === candidateId || e.candidate_id === candidateId);
      const matchUid = candidateUid && (e.candidateUid === candidateUid || e.uid === candidateUid);
      const matchEmail = candidateEmail && e.candidateEmail && e.candidateEmail.toLowerCase() === candidateEmail;
      return matchId || matchUid || matchEmail;
    });

    const seenTx = new Set();
    const uniquePayments = [];

    // Prioritize direct verified payments
    for (const p of candidatePayments) {
      const certKey = p.certificationId || p.certificationCode || p.certificationName;
      const txKey = p.paymentId || p.id || `${certKey}_${p.amount}`;
      if (!seenTx.has(txKey)) {
        seenTx.add(txKey);
        uniquePayments.push({
          ...p,
          id: p.id || p.paymentId,
          paymentId: p.paymentId || p.id,
          status: 'Successful',
          paymentStatus: 'success',
          date: p.date || (p.paidAt ? new Date(p.paidAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Today'),
          invoiceId: p.invoiceId || `INV-AIICQB-${new Date().getFullYear()}-${String(p.id || '1001').slice(-4).toUpperCase()}`,
        });
      }
    }

    // Ensure any enrollment that was paid is represented (if not already captured in uniquePayments)
    for (const enr of enrollments) {
      const alreadyHas = uniquePayments.some(
        p => (enr.certificationId && p.certificationId === enr.certificationId) ||
          (enr.certificationCode && p.certificationCode === enr.certificationCode) ||
          (enr.paymentId && (p.paymentId === enr.paymentId || p.id === enr.paymentId))
      );
      if (!alreadyHas) {
        const enrPayId = enr.paymentId || `pay_${enr.id}`;
        uniquePayments.push({
          id: enrPayId,
          paymentId: enrPayId,
          candidateId: enr.candidateId || candidateId,
          candidateUid: enr.candidateUid || candidateUid,
          candidateEmail: enr.candidateEmail || candidateEmail,
          candidateName: enr.candidateName || req.user?.fullName || 'Candidate',
          country: enr.country || 'India',
          certificationId: enr.certificationId,
          certificationName: enr.certificationName,
          certificationCode: enr.certificationCode,
          certificationLevel: enr.certificationLevel || 'Professional Level',
          amount: Number(enr.amount || 0),
          currency: enr.currency || 'INR',
          status: 'Successful',
          paymentStatus: 'success',
          paymentMethod: 'UPI / Cards / NetBanking',
          date: enr.enrollmentDate ? new Date(enr.enrollmentDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Today',
          invoiceId: `INV-AIICQB-${new Date().getFullYear()}-${String(enr.id || '1001').slice(-4).toUpperCase()}`,
        });
      }
    }

    // Sort newest first
    uniquePayments.sort((a, b) => new Date(b.paidAt || b.createdAt || 0) - new Date(a.paidAt || a.createdAt || 0));

    return res.json({ success: true, count: uniquePayments.length, payments: uniquePayments });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to fetch payments' });
  }
}

export async function getPaymentById(req, res) {
  try {
    await db.hydrateCollections(['payments', 'invoices']);
    const { paymentId } = req.params;
    const payment = db.findOne('payments', p => p.paymentId === paymentId || p.id === paymentId);
    if (!payment) {
      return res.status(404).json({ success: false, message: 'Payment not found' });
    }

    if (req.user.role === 'Candidate' && payment.candidateUid !== req.user.uid) {
      return res.status(403).json({ success: false, message: 'Unauthorized' });
    }

    const invoice = db.findOne('invoices', i => i.paymentId === payment.paymentId || i.invoiceId === payment.invoiceId);

    return res.json({ success: true, payment, invoice });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to fetch payment' });
  }
}

export async function processRefund(req, res) {
  try {
    await db.hydrateCollections(['payments', 'refunds'], { force: true });
    const { paymentId, amount, reason } = req.body;
    const payment = db.findOne('payments', p => p.paymentId === paymentId || p.id === paymentId);
    if (!payment) {
      return res.status(404).json({ success: false, message: 'Payment record not found.' });
    }

    if (payment.paymentStatus !== 'success') {
      return res.status(400).json({ success: false, message: 'Only successful payments can be refunded.' });
    }

    const refundAmount = amount ? Number(amount) : payment.amount;
    const refundRecord = {
      id: `ref_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      paymentId: payment.paymentId,
      amount: refundAmount,
      currency: payment.currency,
      reason: reason || 'Administrative refund approved.',
      status: 'Processed',
      processedAt: new Date().toISOString(),
      processedBy: req.user.email,
    };

    db.addDoc('refunds', refundRecord);

    db.updateDoc('payments', payment.id, {
      refundStatus: 'refunded',
      refundedAmount: refundAmount,
    });

    logAudit(req, 'REFUND_PROCESSED', 'Finance & Payments', `Refund of ${payment.currency} ${refundAmount} for ${payment.paymentId}`);
    await db.assertFirestoreSynced();

    return res.json({ success: true, message: 'Refund processed successfully.', refund: refundRecord });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to process refund.' });
  }
}

export async function getAllPaymentsAdmin(req, res) {
  try {
    await db.hydrateCollections(['payments', 'refunds']);
    const payments = db.getCollection('payments');
    const refunds = db.getCollection('refunds');

    const totalRevenue = payments
      .filter(p => p.paymentStatus === 'success')
      .reduce((sum, p) => sum + (p.amount || 0), 0);

    const now = new Date();
    const currentMonth = now.getMonth();
    const currentYear = now.getFullYear();

    const thisMonthRevenue = payments
      .filter(p => {
        if (p.paymentStatus !== 'success' || !p.paidAt) return false;
        const d = new Date(p.paidAt);
        return d.getMonth() === currentMonth && d.getFullYear() === currentYear;
      })
      .reduce((sum, p) => sum + (p.amount || 0), 0);

    return res.json({
      success: true,
      stats: {
        totalRevenue,
        thisMonthRevenue,
        totalTransactions: payments.length,
        successfulCount: payments.filter(p => p.paymentStatus === 'success').length,
        failedCount: payments.filter(p => p.paymentStatus === 'failed').length,
        pendingCount: payments.filter(p => p.paymentStatus === 'pending').length,
        refundsCount: refunds.length,
      },
      payments,
      refunds,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to load payments' });
  }
}

export async function updatePaymentAdmin(req, res) {
  try {
    await db.hydrateCollection('payments', { force: true });
    const { id } = req.params;
    const payment = db.findOne('payments', p => p.id === id || p.paymentId === id || p.razorpayOrderId === id || p.razorpayPaymentId === id);
    if (!payment) {
      return res.status(404).json({ success: false, message: 'Payment record not found' });
    }

    const safeUpdates = { ...req.body };
    delete safeUpdates.id;
    delete safeUpdates._id;
    delete safeUpdates.paymentId;
    delete safeUpdates.createdAt;
    if (safeUpdates.paymentStatus) {
      safeUpdates.paymentStatus = String(safeUpdates.paymentStatus).toLowerCase();
      safeUpdates.status =
        safeUpdates.paymentStatus === 'success'
          ? 'Successful'
          : safeUpdates.paymentStatus === 'failed'
            ? 'Failed'
            : safeUpdates.paymentStatus === 'refunded'
              ? 'Refunded'
              : 'Pending';
    }

    const updated = db.updateDoc('payments', payment.id, {
      ...safeUpdates,
      _writeSource: 'updatePaymentAdmin',
      updatedAt: new Date().toISOString(),
    });
    await db.assertFirestoreSynced();

    logAudit(req, 'UPDATE_PAYMENT', 'Finance & Payments', `Updated payment record: ${payment.paymentId || payment.id}`);
    return res.json({ success: true, message: 'Payment record updated successfully', payment: updated });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to update payment' });
  }
}

export async function createPaymentAdmin(req, res) {
  try {
    await db.hydrateCollection('payments', { force: true });
    const {
      candidateName,
      candidateEmail,
      country = 'India',
      certificationName,
      certificationLevel = 'Professional Level',
      amount,
      currency = 'INR',
      paymentStatus = 'success',
      razorpayOrderId,
      razorpayPaymentId,
      paidAt,
    } = req.body;

    if (!candidateName || !candidateEmail || !certificationName) {
      return res.status(400).json({ success: false, message: 'Candidate name, email, and certification name are required' });
    }

    if (razorpayPaymentId) {
      const dupPay = db.findOne('payments', p => p.razorpayPaymentId === razorpayPaymentId);
      if (dupPay) {
        return res.status(409).json({ success: false, message: `Payment with ID '${razorpayPaymentId}' already exists.` });
      }
    }

    const now = new Date().toISOString();
    const ts = Date.now();
    const rand = Math.random().toString(36).slice(2, 6);
    const newPayment = {
      id: `pay_${ts}_${rand}`,
      paymentId: `pay_manual_${ts}_${rand}`,
      candidateName: candidateName.trim(),
      candidateEmail: candidateEmail.toLowerCase().trim(),
      country,
      certificationName,
      certificationLevel,
      amount: Number(amount) || 0,
      currency: currency.toUpperCase(),
      paymentStatus: paymentStatus.toLowerCase(),
      status: paymentStatus === 'success' ? 'Successful' : paymentStatus === 'failed' ? 'Failed' : 'Pending',
      razorpayOrderId: razorpayOrderId || `order_man_${ts}_${rand}`,
      razorpayPaymentId: razorpayPaymentId || `pay_man_${ts}_${rand}`,
      paidAt: paidAt || (paymentStatus === 'success' ? now : null),
      createdAt: now,
      updatedAt: now,
    };

    try {
      db.addDoc('payments', newPayment);
      await db.assertFirestoreSynced();
    } catch (syncErr) {
      db.rollbackDoc('payments', newPayment.id);
      throw syncErr;
    }
    logAudit(req, 'RECORD_PAYMENT', 'Finance & Payments', `Manually recorded payment: ${newPayment.paymentId} (₹${newPayment.amount})`);

    return res.status(201).json({ success: true, message: 'Payment recorded successfully', payment: newPayment });
  } catch (err) {
    return res.status(err?.status || 500).json({ success: false, message: err?.message || 'Failed to create payment record' });
  }
}

export async function deletePaymentAdmin(req, res) {
  try {
    await db.hydrateCollections(
      ['payments', 'enrollments', 'examEnrollments', 'examRegistrations', 'examSchedules', 'invoices'],
      { force: true }
    );
    const rawId = decodeURIComponent(String(req.params.id || '')).trim();
    const matches = db.find(
      'payments',
      p => p._firestoreDocId === rawId || p.id === rawId || p.paymentId === rawId || p.razorpayOrderId === rawId || p.razorpayPaymentId === rawId
    );
    if (!matches || matches.length === 0) {
      return res.status(404).json({ success: false, message: 'Payment record not found' });
    }

    const primary = matches[0];
    const payRefs = new Set([rawId]);
    for (const m of matches) {
      [m._firestoreDocId, m.id, m.paymentId, m.payment_id, m.razorpayPaymentId, m.razorpay_payment_id, m.razorpayOrderId, m.razorpay_order_id]
        .filter(Boolean)
        .forEach(v => payRefs.add(String(v)));
      db.deleteDoc('payments', m._firestoreDocId || m.id || rawId);
    }

    // Write idempotency & deleted-payment tombstones so late webhook retries or stale requests cannot recreate deleted payments
    for (const refKey of payRefs) {
      const safeKey = String(refKey).replace(/[^a-zA-Z0-9_-]/g, '_');
      if (!safeKey) continue;
      db.setDoc('paymentIdempotency', `deleted_${safeKey}`, {
        id: `deleted_${safeKey}`,
        key: safeKey,
        paymentId: primary.paymentId || primary.id,
        deleted: true,
        deletedAt: new Date().toISOString(),
        deletedBy: req.user?.email || 'admin@aiicqb.org',
      });
      if (refKey.startsWith('pay_')) {
        db.setDoc('paymentIdempotency', `rzp_${safeKey}`, {
          id: `rzp_${safeKey}`,
          razorpayPaymentId: refKey,
          paymentId: primary.paymentId || primary.id,
          deleted: true,
          status: 'deleted',
          deletedAt: new Date().toISOString(),
        });
      }
    }

    const cascadeCols = ['enrollments', 'examEnrollments', 'examRegistrations', 'examSchedules', 'invoices'];
    for (const col of cascadeCols) {
      const linked = (db.getCollection(col) || []).filter(item =>
        item &&
        [item.paymentId, item.payment_id, item.razorpayPaymentId, item.razorpay_payment_id, item.razorpayOrderId, item.razorpay_order_id]
          .filter(Boolean)
          .some(v => payRefs.has(String(v)))
      );
      for (const item of linked) {
        const docId = item._firestoreDocId || item.id || item.scheduleId || item.registrationId;
        if (docId) db.deleteDoc(col, docId);
      }
      db.invalidateCache(col);
    }

    db.invalidateCache('payments');
    await db.assertFirestoreSynced();
    logAudit(req, 'DELETE_PAYMENT', 'Finance & Payments', `Deleted/Voided payment: ${primary.paymentId || primary.id}`);
    return res.json({ success: true, message: 'Payment record deleted/voided successfully' });
  } catch (err) {
    return res.status(err?.status || 500).json({ success: false, message: err?.message || 'Failed to delete payment' });
  }
}

export async function handleTestQrScan(req, res) {
  try {
    const activeKeyId = getRazorpayKeyId() || '';
    if (activeKeyId.startsWith('rzp_live_') && process.env.ALLOW_TEST_QR_SIMULATION !== 'true') {
      return res.status(403).json({
        success: false,
        message: 'Simulated test QR payment is disabled in Razorpay Live mode.',
      });
    }
    const paymentId = req.query.paymentId || req.body?.paymentId;
    const orderId = req.query.orderId || req.body?.orderId;
    const {
      certificationId,
      certificationName,
      certificationCode,
      certificationLevel,
      candidateName,
      candidateEmail,
      candidatePhone,
      amount: reqAmount,
      currency: reqCurrency,
    } = req.body || {};

    let payment = db.findOne('payments', p =>
      (paymentId && (p.id === paymentId || p.paymentId === paymentId)) ||
      (orderId && (p.razorpay_order_id === orderId || p.razorpayOrderId === orderId))
    );

    if (!payment) {
      const payments = db.getCollection('payments');
      payment = payments.slice().reverse().find(p => p.payment_status === 'pending');
    }

    const effectiveEmail = (candidateEmail && candidateEmail.includes('@') && candidateEmail !== 'candidate@aicqb.org' && candidateEmail !== 'candidate@aiicqb.org' && candidateEmail !== 'guest@aiicqb.org')
      ? candidateEmail.trim().toLowerCase()
      : (req.user?.email && req.user.email.includes('@'))
        ? req.user.email.trim().toLowerCase()
        : (payment?.candidate_email || payment?.candidateEmail || '');

    const effectiveUid = (req.user?.uid && !req.user.uid.startsWith('guest_'))
      ? req.user.uid
      : (payment?.candidateUid && !payment.candidateUid.startsWith('guest_'))
        ? payment.candidateUid
        : (req.user?.uid || payment?.candidateUid || 'candidate_user');

    const effectiveCandidateId = (req.user?.candidateId && !req.user.candidateId.startsWith('AICQB-CAND-') && !req.user.candidateId.startsWith('AIICQB-CAND-'))
      ? req.user.candidateId
      : (payment?.candidate_id || payment?.candidateId || await resolveOrCreateCanonicalCandidateId({ uid: effectiveUid, email: effectiveEmail }));

    const effectiveName = (candidateName && candidateName.trim() && candidateName !== 'Candidate')
      ? candidateName.trim()
      : (req.user?.fullName && req.user.fullName !== 'Candidate')
        ? req.user.fullName
        : (payment?.candidate_name || payment?.candidateName || 'Candidate');

    const effectivePhone = candidatePhone || payment?.candidate_phone || payment?.candidatePhone || req.user?.phoneNumber || '';

    if (!payment) {
      await db.hydrateCollection('certifications');
      const targetCert = (certificationId || certificationCode)
        ? db.findOne('certifications', c => c.id === certificationId || c.code === certificationId || c.code === certificationCode)
        : null;
      if (!targetCert) {
        return res.status(404).json({ success: false, message: 'Payment order or certification not found in database.' });
      }

      const newPayId = paymentId || `pay_qr_${Date.now()}`;
      payment = {
        id: newPayId,
        payment_id: newPayId,
        paymentId: newPayId,
        candidateUid: effectiveUid,
        candidate_id: effectiveCandidateId,
        candidateId: effectiveCandidateId,
        candidate_name: effectiveName,
        candidateName: effectiveName,
        candidate_email: effectiveEmail,
        candidateEmail: effectiveEmail,
        candidate_phone: effectivePhone,
        candidatePhone: effectivePhone,
        country: 'India',
        certification_id: targetCert.id,
        certificationId: targetCert.id,
        certification_name: targetCert.name,
        certificationName: targetCert.name,
        certification_level: certificationLevel || targetCert.level || 'Professional Level',
        certificationLevel: certificationLevel || targetCert.level || 'Professional Level',
        certificationCode: targetCert.code,
        amount: Number(reqAmount || targetCert.examFee || 0),
        currency: reqCurrency || 'INR',
        payment_gateway: 'Razorpay QR',
        payment_status: 'pending',
        paymentStatus: 'pending',
        created_at: new Date().toISOString(),
        createdAt: new Date().toISOString(),
      };
      db.addDoc('payments', payment);
    }

    let enrollmentId = payment.enrollment_id;
    let scheduleId = payment.schedule_id;
    let invoiceId = payment.invoiceId;

    if (payment.payment_status !== 'successful' && payment.paymentStatus !== 'success') {
      const paidAt = new Date().toISOString();
      const simulatedPaymentId = `pay_qr_test_${Date.now()}`;
      const result = await fulfillVerifiedPayment({
        payment,
        effectiveUid,
        effectiveCandidateId,
        effectiveEmail,
        effectiveName,
        effectivePhone,
        razorpayOrderId: payment.razorpayOrderId || payment.razorpay_order_id || `order_qr_${Date.now()}`,
        razorpayPaymentId: simulatedPaymentId,
        paidAt,
        signatureVerificationStatus: 'verified_via_qr_scan',
        req,
      });
      payment = result.payment;
      enrollmentId = result.enrollment?.id || result.enrollment?.enrollmentId;
      scheduleId = result.schedule?.id || result.schedule?.scheduleId;
      invoiceId = result.invoice?.id || result.invoice?.invoiceId;
    }

    const enrollment = db.findOne('enrollments', e => e.id === enrollmentId || e.enrollment_id === enrollmentId);
    const schedule = db.findOne('examSchedules', s => s.id === scheduleId || s.schedule_id === scheduleId);
    const invoice = db.findOne('invoices', i => i.id === invoiceId || i.invoice_id === invoiceId);

    if (req.headers.accept?.includes('application/json') || req.xhr || req.method === 'POST') {
      return res.json({
        success: true,
        message: 'Congratulations! Your enrollment payment has been completed successfully. You can now schedule your certification examination.',
        payment,
        enrollment,
        invoice,
        schedule,
      });
    }

    const paidAmountLabel = payment.currency === 'INR'
      ? `₹${Number(payment.amount || 0).toLocaleString('en-IN')} INR${payment.listedAmountUSD ? ` ($${payment.listedAmountUSD} USD)` : ''}`
      : `$${Number(payment.amount || 0).toLocaleString('en-US')} USD`;

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Payment Completed Successfully - AIICQB</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: linear-gradient(135deg, #07162E 0%, #10264B 55%, #163768 100%); color: white; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 20px; box-sizing: border-box; }
    .card { background: white; color: #10264B; border-radius: 26px; padding: 34px 24px; max-width: 420px; width: 100%; text-align: center; box-shadow: 0 25px 60px -12px rgba(0,0,0,0.55); }
    .pill { display: inline-block; padding: 4px 12px; border-radius: 999px; background: #ECFDF5; color: #047857; border: 1px solid #A7F3D0; font-size: 11px; font-weight: 800; letter-spacing: 0.06em; text-transform: uppercase; margin-bottom: 12px; }
    .badge { width: 72px; height: 72px; background: #DEF7EC; color: #046C4E; border-radius: 22px; display: flex; align-items: center; justify-content: center; margin: 0 auto 14px; font-size: 36px; font-weight: 900; box-shadow: 0 8px 20px rgba(4, 108, 78, 0.18); }
    h2 { font-size: 22px; font-weight: 900; margin: 0 0 8px; color: #0A1D37; }
    p { font-size: 13.5px; color: #475569; margin: 0 0 18px; line-height: 1.55; }
    .note { background: #FFF7ED; border: 1px solid #FED7AA; color: #9A3412; border-radius: 12px; padding: 10px 12px; font-size: 12px; font-weight: 600; margin-bottom: 18px; }
    .details { background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 16px; padding: 16px; text-align: left; font-size: 13px; margin-bottom: 22px; }
    .row { display: flex; justify-content: space-between; gap: 10px; padding: 7px 0; border-bottom: 1px dashed #E2E8F0; }
    .row:last-child { border-bottom: none; }
    .label { color: #64748B; font-weight: 500; }
    .value { font-weight: 700; color: #0A1D37; text-align: right; }
    .btn { display: block; width: 100%; padding: 14px; background: linear-gradient(90deg, #F47716, #E35D00); color: white; text-decoration: none; border-radius: 14px; font-weight: 800; font-size: 14px; box-sizing: border-box; box-shadow: 0 10px 25px rgba(244, 119, 22, 0.3); }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">✓</div>
    <div class="pill">Test QR Payment • Verified</div>
    <h2>Payment Completed Successfully!</h2>
    <p>Congratulations! Your enrollment payment has been completed successfully. You can now schedule your certification examination.</p>
    <div class="note">Your desktop checkout screen is updating automatically with your official receipt.</div>
    <div class="details">
      <div class="row"><span class="label">Candidate:</span><span class="value">${payment.candidate_name || payment.candidateName}</span></div>
      <div class="row"><span class="label">Program:</span><span class="value">${payment.certificationName}</span></div>
      <div class="row"><span class="label">Payment ID:</span><span class="value" style="font-family: monospace; color: #047857;">${payment.razorpayPaymentId || payment.paymentId}</span></div>
      <div class="row"><span class="label">Enrollment ID:</span><span class="value" style="font-family: monospace;">${enrollmentId}</span></div>
      <div class="row"><span class="label">Amount Paid:</span><span class="value" style="color: #F47716;">${paidAmountLabel}</span></div>
      <div class="row"><span class="label">Status:</span><span class="value" style="color: #046C4E;">PAID • ACTIVE</span></div>
    </div>
    <a href="/portal/exams" class="btn">Return &amp; Schedule Examination →</a>
  </div>
</body>
</html>`;
    return res.send(html);
  } catch (err) {
    console.error('Test QR scan error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
}

export async function getPaymentStatus(req, res) {
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    const { paymentId } = req.params;
    let payment = await findPaymentAcrossStores({ paymentId });

    if (!payment) {
      return res.status(404).json({ success: false, message: 'Payment record not found' });
    }

    const reconciled = await reconcilePaymentWithRazorpay(payment, req);
    if (reconciled?.payment) {
      payment = reconciled.payment;
    }

    const isPaid = Boolean(payment && (payment.payment_status === 'successful' || payment.paymentStatus === 'success'));
    const isFailed = Boolean(!isPaid && payment && (payment.payment_status === 'failed' || payment.paymentStatus === 'failed'));

    let enrollment = reconciled?.enrollment || null;
    let examEnrollment = reconciled?.examEnrollment || null;
    let schedule = reconciled?.schedule || null;
    let invoice = reconciled?.invoice || null;

    if (isPaid) {
      if (!enrollment && payment.enrollment_id) {
        enrollment = db.findOne('enrollments', e => e.id === payment.enrollment_id || e.enrollment_id === payment.enrollment_id);
      }
      if (!schedule && payment.schedule_id) {
        schedule = db.findOne('examSchedules', s => s.id === payment.schedule_id || s.schedule_id === payment.schedule_id);
      }
      if (!invoice && payment.invoiceId) {
        invoice = db.findOne('invoices', i => i.id === payment.invoiceId || i.invoice_id === payment.invoiceId);
      }
      if (!examEnrollment) {
        const lvl = canonicalLevelName(payment.certificationLevel || payment.levelName || 'Professional Level');
        const scopedId = getScopedExamId(payment.certificationId, lvl);
        examEnrollment = db.findOne(
          'examEnrollments',
          ee => matchCandidateRecord(ee, payment.candidateUid, payment.candidateId, payment.candidateEmail) && ee.examId === scopedId
        );
      }
    }

    return res.json({
      success: true,
      isPaid,
      isFailed,
      payment,
      enrollment,
      examEnrollment,
      schedule,
      invoice,
      message: isPaid
        ? 'Congratulations! Your enrollment payment has been completed successfully. You can now start your certification examination.'
        : isFailed
          ? 'Payment failed or was declined. Please retry payment.'
          : 'Payment pending',
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

