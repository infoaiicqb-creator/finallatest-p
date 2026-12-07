import crypto from 'crypto';
import os from 'os';
import db from '../config/db.js';
import { getFirestore, syncDocToFirestore } from '../config/firebase.js';
import { razorpay, verifyPaymentSignature, verifyWebhookSignature, key_id, getRazorpayInstance, getRazorpayKeyId } from '../config/razorpay.js';
import { logAudit } from '../middleware/auth.js';
import { upsertExamEnrollment } from '../services/examEnrollmentService.js';

export function getLocalNetworkIp() {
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
    const candidateId = req.user?.candidateId || `AICQB-${Date.now().toString().slice(-7)}`;

    const cert = db.findOne('certifications', c => c.id === certificationId || c.code === certificationId);
    if (!cert) {
      return res.status(404).json({ success: false, message: 'Certification program not found.' });
    }

    const requestedLevel = (certificationLevel || level || cert.level || 'Professional Level').trim();

    // Dynamically look up level configuration from examLevels
    const allExamLevels = db.getCollection('examLevels') || [];
    const levelConfig = allExamLevels.find(l =>
      (l.certificationId === cert.id || l.certificationCode === cert.code) &&
      (l.levelName?.toLowerCase() === requestedLevel.toLowerCase() || (req.body.levelId && l.levelId === req.body.levelId))
    ) || allExamLevels.find(l => l.levelName?.toLowerCase() === requestedLevel.toLowerCase());

    // Determine actual amount server-side based on dynamic exam level & region.
    const isIndia = (country && country.trim().toLowerCase() === 'india') || currency.toUpperCase() === 'INR';
    const finalCurrency = isIndia ? 'INR' : 'USD';
    const exchangeRate = Number(cert.exchangeRate || cert.exchangeRateSnapshot || 85);
    const explicitInr = Number(levelConfig?.examFee ?? levelConfig?.examFeeINR ?? cert.examFee ?? cert.examFeeINR ?? 0);
    const baseFeeUSD = Number(
      (
        Number(levelConfig?.examFeeUSD || cert.examFeeUSD || 0) ||
        (explicitInr > 0 ? explicitInr / exchangeRate : 0.01)
      ).toFixed(2)
    );
    const taxPercentage = Number(levelConfig?.taxPercentage || 0);
    const taxAmountUSD = Number(((baseFeeUSD * taxPercentage) / 100).toFixed(2));
    const listedAmountUSD = Number((baseFeeUSD + taxAmountUSD).toFixed(2));
    const baseInr = explicitInr > 0 ? explicitInr : Math.max(1, Math.round(baseFeeUSD * exchangeRate));
    const taxAmountInr = Number(((baseInr * taxPercentage) / 100).toFixed(2));
    const totalInr = Math.max(1, Math.round(baseInr + taxAmountInr));
    let amount = isIndia ? totalInr : listedAmountUSD;
    const taxAmount = isIndia ? Math.round(taxAmountInr) : taxAmountUSD;
    const examLevelCode = requestedLevel.toLowerCase().includes('foundation')
      ? 'FOUNDATION'
      : (requestedLevel.toLowerCase().includes('expert') || requestedLevel.toLowerCase().includes('advanced'))
        ? 'EXPERT'
        : 'PROFESSIONAL';
    const examDuration = Number(levelConfig?.examDuration || parseInt(cert.duration) || 90);
    const passingPercentage = Number(levelConfig?.passingPercentage || cert.passingCriteria || 70);
    const totalQuestions = Number(levelConfig?.totalQuestions || 60);

    // Subunits for Razorpay: paise for INR, cents for USD
    const amountInSubunits = Math.round(amount * 100);

    // Prevent duplicate payment while candidate is completed OR still has remaining exam attempts
    const matchingEnrollments = db.find(
      'enrollments',
      e => (e.candidateUid === uid || e.candidateId === candidateId || (candidateEmail && e.candidateEmail?.toLowerCase() === candidateEmail.toLowerCase())) && e.certificationId === cert.id
    );
    const existingEnrollment = matchingEnrollments[matchingEnrollments.length - 1];

    if (existingEnrollment) {
      const isCompletedEnr =
        String(existingEnrollment.status || '').toLowerCase() === 'completed' ||
        String(existingEnrollment.examStatus || '').toUpperCase() === 'PASSED';
      if (isCompletedEnr) {
        return res.status(400).json({
          success: false,
          alreadyCompleted: true,
          message: 'You have already passed and completed this certification program.',
        });
      }

      const isPaidActive = ['paid', 'enrolled', 'active', 'in-progress', 'success'].includes(
        String(existingEnrollment.status || '').toLowerCase()
      );
      if (isPaidActive) {
        const completedAttempts = db.find(
          'examAttempts',
          a =>
            (a.candidateUid === uid || a.candidateId === candidateId || (candidateEmail && a.candidateEmail?.toLowerCase() === candidateEmail.toLowerCase())) &&
            a.certificationId === cert.id &&
            (a.status === 'completed' || a.submitted === true)
        );
        const maxAtts = Number(existingEnrollment.totalAttemptsAllowed || levelConfig?.allowedAttempts || 3);
        const attRemaining = Math.max(0, maxAtts - completedAttempts.length);
        if (attRemaining > 0) {
          const existingSchedule = db.findOne(
            'examSchedules',
            s => (s.candidateUid === uid || s.candidateId === candidateId) && s.certificationId === cert.id && s.status !== 'completed'
          );
          return res.status(400).json({
            success: false,
            alreadyEnrolled: true,
            retakeAvailable: completedAttempts.length > 0,
            attemptsRemaining: attRemaining,
            totalAttemptsAllowed: maxAtts,
            scheduleId: existingSchedule?.id || existingSchedule?.scheduleId || null,
            message:
              completedAttempts.length > 0
                ? `No additional payment required — you still have ${attRemaining} of ${maxAtts} exam attempt(s) remaining. Go to My Exams to retake for free.`
                : 'You are already enrolled in this certification program. Go to My Exams to start your examination.',
          });
        }
      }
    }

    const receipt = `rcpt_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
    let razorpayOrderId = `order_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    let isRazorpayLiveOrder = false;

    const activeRzp = getRazorpayInstance() || razorpay;
    const activeKeyId = getRazorpayKeyId() || key_id;

    // Try to create real Razorpay order if Razorpay SDK configured
    if (activeRzp && activeRzp.orders) {
      try {
        const orderResponse = await activeRzp.orders.create({
          amount: amountInSubunits,
          currency: finalCurrency,
          receipt,
          notes: {
            candidateUid: uid,
            candidateId,
            candidateName: candidateName || req.user?.fullName || 'Candidate',
            candidateEmail: candidateEmail || req.user?.email || 'candidate@aicqb.org',
            country: country || 'India',
            certificationId: cert.id,
            certificationName: cert.name,
            certificationLevel: requestedLevel,
            listedAmountUSD: String(listedAmountUSD),
            exchangeRate: String(exchangeRate),
            convertedFromUSD: String(isIndia),
          },
        });
        if (orderResponse && orderResponse.id) {
          razorpayOrderId = orderResponse.id;
          isRazorpayLiveOrder = true;
        }
      } catch (rzpErr) {
        console.warn('Live Razorpay order creation fallback:', rzpErr.message);
      }
    }

    const paymentId = `pay_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    const invoiceId = `INV-AICQB-${new Date().getFullYear()}-${String(db.getCollection('payments').length + 1001)}`;

    const fullName = candidateName || req.user?.fullName || 'Candidate';
    const email = candidateEmail || req.user?.email || 'candidate@aicqb.org';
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
      certification_name: cert.name,
      certificationName: cert.name,
      certification_level: requestedLevel,
      certificationLevel: requestedLevel,
      examLevel: examLevelCode,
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
      paymentMethod: isIndia ? 'UPI / Cards / NetBanking' : 'International Card',
      signatureVerificationStatus: 'pending',
      invoiceId,
      created_at: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      verified_at: null,
      paidAt: null,
      refundStatus: 'none',
      refundedAmount: 0,
    };

    db.addDoc('payments', paymentRecord);

    // Record PAYMENT_PENDING status in examEnrollments (only if not already enrolled/completed)
    upsertExamEnrollment({
      candidateId,
      candidateUid: uid,
      candidateEmail: email,
      candidateName: fullName,
      examId: cert.id,
      certificationId: cert.id,
      examCode: cert.code,
      certificationCode: cert.code,
      examName: cert.name,
      examLevel: requestedLevel,
      examDuration,
      passingPercentage,
      razorpayOrderId,
      paymentId,
      paymentStatus: 'PAYMENT_PENDING',
      enrollmentStatus: 'PENDING',
      examStatus: 'PAYMENT_PENDING',
      amount,
      currency: finalCurrency,
    });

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
  if (!item) return false;
  const uidL = (uid || '').toString().trim().toLowerCase();
  const cidL = (candidateId || '').toString().trim().toLowerCase();
  const emailL = (email || '').toString().trim().toLowerCase();
  if (uidL && ((item.candidateUid || '').toLowerCase() === uidL || (item.uid || '').toLowerCase() === uidL)) return true;
  if (cidL && ((item.candidateId || '').toLowerCase() === cidL || (item.candidate_id || '').toLowerCase() === cidL)) return true;
  if (emailL && ((item.candidateEmail || '').toLowerCase() === emailL || (item.candidate_email || '').toLowerCase() === emailL)) return true;
  return false;
}

export function syncCandidateCounters(uid, candidateId, email) {
  const certificates = db.find('certificates', c => matchCandidateRecord(c, uid, candidateId, email));
  const results = db.find('results', r => matchCandidateRecord(r, uid, candidateId, email) && r.passed === true);
  const enrollments = db.find('enrollments', e => matchCandidateRecord(e, uid, candidateId, email));
  const schedules = db.find('examSchedules', s => matchCandidateRecord(s, uid, candidateId, email));

  const completedKeys = new Set();
  const addKey = (cId, cCode) => {
    if (cId) completedKeys.add(`id:${cId}`);
    if (cCode) completedKeys.add(`code:${normCodeVal(cCode)}`);
  };

  certificates.forEach(c => addKey(c.certificationId, c.certificationCode));
  results.forEach(r => addKey(r.certificationId, r.certificationCode));
  enrollments.forEach(e => {
    if (String(e.status || '').toLowerCase() === 'completed' || String(e.examStatus || '').toUpperCase() === 'PASSED') {
      addKey(e.certificationId || e.certification_id, e.certificationCode);
    }
  });
  schedules.forEach(s => {
    if (s.passed === true || (s.status === 'completed' && s.certificateNo)) {
      addKey(s.certificationId || s.certification_id, s.certificationCode);
    }
  });

  const isCompletedItem = (cId, cCode) =>
    (cId && completedKeys.has(`id:${cId}`)) || (cCode && completedKeys.has(`code:${normCodeVal(cCode)}`));

  const activeCertKeys = new Set();
  enrollments.forEach(e => {
    const cId = e.certificationId || e.certification_id;
    const cCode = e.certificationCode;
    const st = String(e.status || '').toLowerCase();
    if (st === 'exhausted' || st === 'completed' || st === 'cancelled' || isCompletedItem(cId, cCode)) return;
    if (cId || cCode) activeCertKeys.add(cId || normCodeVal(cCode));
  });

  const upcomingCertKeys = new Set();
  schedules.forEach(s => {
    const cId = s.certificationId || s.certification_id;
    const cCode = s.certificationCode;
    const st = String(s.status || 'scheduled').toLowerCase();
    if ((st === 'scheduled' || st === 'in-progress') && s.attemptsRemaining !== 0 && !isCompletedItem(cId, cCode)) {
      const key = cId || normCodeVal(cCode);
      if (key) {
        upcomingCertKeys.add(key);
        activeCertKeys.add(key);
      }
    }
  });

  const counts = {
    activeCertifications: activeCertKeys.size,
    upcomingExams: upcomingCertKeys.size,
    earnedCertificates: certificates.length,
    totalEnrolled: enrollments.length,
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
  const cert = db.findOne('certifications', c => c.id === payment.certificationId || c.code === payment.certificationCode) || {
    id: payment.certificationId,
    name: payment.certificationName,
    level: payment.certificationLevel || 'Professional Level',
    code: payment.certificationCode || 'AICQB-CERT',
  };

  const targetCertLevel = (payment.certificationLevel || payment.certification_level || cert.level || 'Professional Level').trim();
  const targetExamLevelCode = targetCertLevel.toLowerCase().includes('foundation')
    ? 'FOUNDATION'
    : (targetCertLevel.toLowerCase().includes('expert') || targetCertLevel.toLowerCase().includes('advanced'))
      ? 'EXPERT'
      : 'PROFESSIONAL';
  const allLevelsForEnroll = db.getCollection('examLevels') || [];
  const matchedLevelForEnroll = allLevelsForEnroll.find(
    l => (l.certificationId === cert.id || l.certificationCode === cert.code) && l.levelName?.toLowerCase() === targetCertLevel.toLowerCase()
  ) || allLevelsForEnroll.find(l => l.levelName?.toLowerCase() === targetCertLevel.toLowerCase());

  let enrollment = db.findOne(
    'enrollments',
    e =>
      matchCandidateRecord(e, effectiveUid, effectiveCandidateId, effectiveEmail) &&
      (e.certificationId === cert.id || (cert.code && normCodeVal(e.certificationCode) === normCodeVal(cert.code)))
  );
  const enrollmentId = enrollment?.id || enrollment?.enrollmentId || `ENR-AICQB-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`;
  const isBrandNewEnrollment = !enrollment;

  if (!enrollment) {
    enrollment = {
      id: enrollmentId,
      enrollment_id: enrollmentId,
      enrollmentId,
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
      certification_name: cert.name,
      certificationName: cert.name,
      certification_level: targetCertLevel,
      certificationLevel: targetCertLevel,
      examLevel: targetExamLevelCode,
      levelId: payment.levelId || matchedLevelForEnroll?.levelId || (targetExamLevelCode === 'FOUNDATION' ? 'lvl_fnd' : targetExamLevelCode === 'EXPERT' ? 'lvl_exp' : 'lvl_prf'),
      examDuration: Number(payment.examDuration || matchedLevelForEnroll?.examDuration || parseInt(cert.duration) || 90),
      passingPercentage: Number(payment.passingPercentage || matchedLevelForEnroll?.passingPercentage || cert.passingCriteria || 70),
      totalQuestions: Number(payment.totalQuestions || matchedLevelForEnroll?.totalQuestions || 60),
      certificationCode: cert.code,
      domain: cert.domain || 'Technology',
      enrollmentDate: paidAt,
      enrolled_at: paidAt,
      paymentStatus: 'PAID',
      enrollmentStatus: 'ENROLLED',
      examStatus: 'ENROLLED',
      status: 'PAID',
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
  } else if (String(enrollment.status || '').toLowerCase() !== 'completed' && String(enrollment.examStatus || '').toUpperCase() !== 'PASSED') {
    enrollment = db.updateDoc('enrollments', enrollment.id, {
      candidateUid: effectiveUid,
      candidateId: effectiveCandidateId,
      candidateEmail: effectiveEmail,
      candidateName: effectiveName,
      certificationLevel: targetCertLevel,
      certification_level: targetCertLevel,
      examLevel: targetExamLevelCode,
      paymentStatus: 'PAID',
      enrollmentStatus: 'ENROLLED',
      examStatus: 'ENROLLED',
      status: 'PAID',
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

  const invoiceId = payment.invoiceId || `INV-AICQB-${new Date().getFullYear()}-${String(db.getCollection('payments').length + 1001)}`;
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
          description: `AICQB Professional Certification: ${payment.certificationName} (${targetCertLevel})`,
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
  const passingPct = Number(payment.passingPercentage || matchedLevelForEnroll?.passingPercentage || cert.passingCriteria || 70);
  const registrationId = payment.registrationId || `REG-AICQB-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`;

  let examRegistrationRecord = db.findOne('examRegistrations', r => r.id === registrationId || r.paymentId === (payment.paymentId || payment.id));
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
      paymentStatus: 'PAID',
      enrollmentDate: paidAt,
      examScheduleDate: examDate.toISOString().split('T')[0],
      examDate: examDate.toISOString().split('T')[0],
      examStartTime: '10:00 AM',
      examTime: '10:00 AM – 11:30 AM (IST)',
      examDuration: levelDuration,
      examinationStatus: 'ENROLLED',
      examStatus: 'ENROLLED',
      attemptNumber: 1,
      totalAllowedAttempts: matchedLevelForEnroll?.allowedAttempts || 3,
      allowedAttempts: matchedLevelForEnroll?.allowedAttempts || 3,
      createdAt: paidAt,
    };
    db.addDoc('examRegistrations', examRegistrationRecord);
  }

  const existingSchedule = db.findOne(
    'examSchedules',
    s =>
      matchCandidateRecord(s, effectiveUid, effectiveCandidateId, effectiveEmail) &&
      (s.certificationId === cert.id || (cert.code && normCodeVal(s.certificationCode) === normCodeVal(cert.code))) &&
      s.status !== 'completed'
  );
  const activeScheduleId = existingSchedule?.id || existingSchedule?.scheduleId || `SCH-AICQB-${Date.now().toString().slice(-6)}`;
  let scheduleRecord;
  if (existingSchedule) {
    scheduleRecord = db.updateDoc('examSchedules', existingSchedule.id, {
      registrationId,
      candidateUid: effectiveUid,
      candidateId: effectiveCandidateId,
      candidateEmail: effectiveEmail,
      certificationLevel: targetCertLevel,
      level: targetCertLevel,
      examLevel: targetCertLevel,
      durationMinutes: levelDuration,
      passingPercentage: passingPct,
      status: 'scheduled',
      paymentStatus: 'PAID',
      enrollmentStatus: 'ENROLLED',
      examStatus: 'ENROLLED',
      payment_id: payment.paymentId || payment.id,
      paymentId: payment.paymentId || payment.id,
      enrollment_id: enrollmentId,
      enrollmentId,
      purchasedAt: paidAt,
    });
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
      examId: `exam_${cert.id}`,
      examName: cert.name,
      examCode: `${cert.code}-EXAM`,
      scheduledDate: examDate.toISOString().split('T')[0],
      scheduledDateDay: day,
      scheduledDateMonth: monthYear,
      scheduledDateFormatted: `${day} ${monthYear}`,
      scheduledTime: 'Available Now • Online Proctored',
      mode: 'Online Proctored',
      durationMinutes: levelDuration,
      passingPercentage: passingPct,
      status: 'scheduled',
      paymentStatus: 'PAID',
      enrollmentStatus: 'ENROLLED',
      examStatus: 'ENROLLED',
      payment_id: payment.paymentId || payment.id,
      paymentId: payment.paymentId || payment.id,
      enrollment_id: enrollmentId,
      enrollmentId,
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

  // Write canonical Firestore examEnrollments document keyed by candidateId + examId
  const examEnrollment = upsertExamEnrollment({
    enrollmentId,
    candidateId: effectiveCandidateId,
    candidateUid: effectiveUid,
    candidateEmail: effectiveEmail,
    candidateName: effectiveName,
    examId: cert.id,
    certificationId: cert.id,
    examCode: cert.code,
    certificationCode: cert.code,
    examName: cert.name,
    examLevel: targetCertLevel,
    examDuration: levelDuration,
    passingPercentage: passingPct,
    scheduleId: activeScheduleId,
    razorpayOrderId: razorpayOrderId || payment.razorpayOrderId || payment.razorpay_order_id,
    razorpayPaymentId: razorpayPaymentId || payment.razorpayPaymentId || payment.razorpay_payment_id,
    paymentId: payment.paymentId || payment.id,
    paymentStatus: 'PAID',
    enrollmentStatus: 'ENROLLED',
    examStatus: 'ENROLLED',
    amount: payment.amount,
    currency: payment.currency || 'INR',
    purchasedAt: paidAt,
    allowResetForRetake: true,
  });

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
    razorpay_payment_id: razorpayPaymentId,
    razorpayPaymentId,
    payment_status: 'successful',
    paymentStatus: 'success',
    signatureVerificationStatus,
    paidAt,
    verified_at: paidAt,
    verifiedAt: paidAt,
    enrollment_id: enrollmentId,
    enrollmentId,
    schedule_id: activeScheduleId,
    scheduleId: activeScheduleId,
  });

  const counts = syncCandidateCounters(effectiveUid, effectiveCandidateId, effectiveEmail);

  if (req) {
    logAudit(
      req,
      'PAYMENT_VERIFIED',
      'Finance & Payments',
      `Payment of ${payment.currency || 'INR'} ${payment.amount} verified (${signatureVerificationStatus}) for ${cert.name} (${razorpayPaymentId})`
    );
  }

  return {
    payment: updatedPayment,
    enrollment,
    examEnrollment,
    invoice: invoiceRecord,
    schedule: scheduleRecord,
    registration: examRegistrationRecord,
    counts,
  };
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

    let payment = db.findOne(
      'payments',
      p => (paymentId && (p.paymentId === paymentId || p.payment_id === paymentId || p.id === paymentId)) ||
        (razorpayOrderId && (p.razorpayOrderId === razorpayOrderId || p.razorpay_order_id === razorpayOrderId)) ||
        (razorpayPaymentId && (p.razorpayPaymentId === razorpayPaymentId || p.razorpay_payment_id === razorpayPaymentId))
    );

    // Prevent duplicate payment processing if already processed (and ensure enrollment/schedule/examEnrollment/counts exist)
    if (payment && (payment.payment_status === 'successful' || payment.paymentStatus === 'success')) {
      const pUid = payment.candidateUid || uid;
      const pCid = payment.candidateId || payment.candidate_id || candidateId;
      const pEmail = payment.candidateEmail || payment.candidate_email || candidateEmail;
      const existingEnrollment = db.findOne('enrollments', e =>
        e.paymentId === payment.paymentId ||
        e.id === payment.enrollment_id ||
        (matchCandidateRecord(e, pUid, pCid, pEmail) && (e.certificationId === payment.certificationId || e.certificationCode === payment.certificationCode))
      );
      const existingSchedule = db.findOne('examSchedules', s =>
        s.paymentId === payment.paymentId ||
        s.id === payment.schedule_id ||
        (matchCandidateRecord(s, pUid, pCid, pEmail) && (s.certificationId === payment.certificationId || s.certificationCode === payment.certificationCode) && s.status !== 'completed')
      );
      const existingExamEnrollment = db.findOne('examEnrollments', e =>
        matchCandidateRecord(e, pUid, pCid, pEmail) && (e.examId === payment.certificationId || e.certificationId === payment.certificationId)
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

    const effectiveCandidateId = (candidateId && !candidateId.startsWith('AICQB-CAND-'))
      ? candidateId
      : (payment?.candidate_id || payment?.candidateId || `AICQB-${Date.now().toString().slice(-7)}`);

    const effectiveUid = (uid && !uid.startsWith('guest_'))
      ? uid
      : (payment?.candidateUid && !payment.candidateUid.startsWith('guest_'))
        ? payment.candidateUid
        : (uid || payment?.candidateUid || 'candidate_user');

    const effectiveEmail = (candidateEmail && candidateEmail.includes('@') && candidateEmail !== 'candidate@aicqb.org')
      ? candidateEmail.trim().toLowerCase()
      : (req.user?.email && req.user.email.includes('@'))
        ? req.user.email.trim().toLowerCase()
        : (payment?.candidate_email || payment?.candidateEmail || 'candidate@aicqb.org');

    const effectiveName = (candidateName && candidateName.trim() && candidateName !== 'Candidate')
      ? candidateName.trim()
      : (req.user?.fullName && req.user.fullName !== 'Candidate')
        ? req.user.fullName
        : (payment?.candidate_name || payment?.candidateName || 'Candidate');

    const effectivePhone = candidatePhone || payment?.candidate_phone || payment?.candidatePhone || req.user?.phoneNumber || '';

    if (!payment) {
      const targetCert = (certificationId || certificationCode)
        ? db.findOne('certifications', c => c.id === certificationId || c.code === certificationId || c.code === certificationCode)
        : null;
      const defaultCert = targetCert || db.getCollection('certifications')[0] || {
        id: 'cert_1',
        name: 'Certified AI & ML Professional (CAIMP)',
        code: 'CAIMP',
        level: 'Professional Level',
        examFee: 4500,
      };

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
        certification_id: defaultCert.id,
        certificationId: defaultCert.id,
        certification_name: defaultCert.name,
        certificationName: defaultCert.name,
        certification_level: certificationLevel || level || defaultCert.level || 'Professional Level',
        certificationLevel: certificationLevel || level || defaultCert.level || 'Professional Level',
        certificationCode: defaultCert.code,
        enrollment_id: null,
        amount: reqAmount || defaultCert.examFee || 4500,
        currency: reqCurrency || 'INR',
        payment_gateway: 'Razorpay',
        payment_status: 'pending',
        paymentStatus: 'pending',
        paymentMethod: 'UPI / Cards / NetBanking',
        signatureVerificationStatus: 'verified',
        invoiceId: `INV-AICQB-${new Date().getFullYear()}-${String(db.getCollection('payments').length + 1001)}`,
        created_at: new Date().toISOString(),
        createdAt: new Date().toISOString(),
        verified_at: null,
        paidAt: null,
        refundStatus: 'none',
        refundedAmount: 0,
      };
      db.addDoc('payments', payment);
    }

    // Cryptographic signature verification
    const isValid = verifyPaymentSignature({
      razorpayOrderId,
      razorpayPaymentId,
      razorpaySignature,
    });

    if (!isValid) {
      db.updateDoc('payments', payment.id, {
        payment_status: 'failed',
        paymentStatus: 'failed',
        signatureVerificationStatus: 'failed',
        razorpay_payment_id: razorpayPaymentId,
        razorpayPaymentId,
      });
      return res.status(400).json({ success: false, message: 'Payment verification failed: Invalid signature.' });
    }

    // Optional live Razorpay backend payment status confirmation when a live payment ID is provided
    try {
      const activeRzp = getRazorpayInstance() || razorpay;
      const activeKeyId = getRazorpayKeyId() || key_id || '';
      const isLiveRzpPayId =
        activeKeyId.startsWith('rzp_live_') &&
        razorpayPaymentId &&
        razorpayPaymentId.startsWith('pay_') &&
        !razorpayPaymentId.startsWith('pay_direct_') &&
        !razorpayPaymentId.startsWith('pay_qr_') &&
        !razorpayPaymentId.startsWith('pay_temp_');
      if (activeRzp?.payments && isLiveRzpPayId) {
        const remotePay = await activeRzp.payments.fetch(razorpayPaymentId).catch(() => null);
        if (remotePay && (remotePay.status === 'failed' || remotePay.status === 'refunded')) {
          db.updateDoc('payments', payment.id, {
            payment_status: 'failed',
            paymentStatus: 'failed',
            signatureVerificationStatus: `razorpay_${remotePay.status}`,
            razorpay_payment_id: razorpayPaymentId,
            razorpayPaymentId,
          });
          return res.status(400).json({ success: false, message: `Razorpay payment status is ${remotePay.status}.` });
        }
      }
    } catch (_) { }

    // Fulfill verified payment & create consistent examEnrollments + examSchedules records
    const paidAt = new Date().toISOString();
    const fulfilled = await fulfillVerifiedPayment({
      payment,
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
      message: 'Congratulations! Your enrollment payment has been completed successfully. You can now start your certification examination.',
      ...fulfilled,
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

    const payment = db.findOne(
      'payments',
      p => (paymentId && (p.id === paymentId || p.paymentId === paymentId)) ||
        (razorpayOrderId && (p.razorpayOrderId === razorpayOrderId || p.razorpay_order_id === razorpayOrderId))
    );

    if (payment && payment.payment_status !== 'successful' && payment.paymentStatus !== 'success') {
      db.updateDoc('payments', payment.id, {
        payment_status: 'failed',
        paymentStatus: 'failed',
        signatureVerificationStatus: reason,
        failedAt: new Date().toISOString(),
      });

      const revertedEe = upsertExamEnrollment({
        candidateId: payment.candidateId || candidateId,
        candidateUid: payment.candidateUid || uid,
        candidateEmail: payment.candidateEmail || candidateEmail,
        examId: payment.certificationId,
        certificationId: payment.certificationId,
        examCode: payment.certificationCode,
        certificationCode: payment.certificationCode,
        examName: payment.certificationName,
        examLevel: payment.certificationLevel || 'Professional Level',
        razorpayOrderId: payment.razorpayOrderId,
        paymentId: payment.paymentId || payment.id,
        paymentStatus: 'NOT_PURCHASED',
        enrollmentStatus: 'NOT_ENROLLED',
        examStatus: 'NOT_PURCHASED',
        allowResetFromPending: true,
      });
      if (revertedEe?.id) {
        await syncDocToFirestore('examEnrollments', revertedEe.id, revertedEe).catch(() => {});
      }
    }

    return res.json({ success: true });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to update payment state.' });
  }
}

export async function handleWebhook(req, res) {
  try {
    const signature = req.headers['x-razorpay-signature'];
    const eventIdHeader = req.headers['x-razorpay-event-id'] || '';
    const bodyStr = req.rawBody || (Buffer.isBuffer(req.body) ? req.body.toString('utf8') : JSON.stringify(req.body));
    const parsedBody = Buffer.isBuffer(req.body) ? JSON.parse(bodyStr || '{}') : (req.body || {});

    const isValid = verifyWebhookSignature(bodyStr, signature);
    const event = parsedBody.event;
    const payload = parsedBody.payload;
    const entity = payload?.payment?.entity || payload?.order?.entity || {};

    // Deduplicate identical Razorpay webhook deliveries
    if (eventIdHeader) {
      const dupEvent = db.findOne('paymentWebhookEvents', e => e.webhookEventId === eventIdHeader && e.processed === true);
      if (dupEvent) {
        return res.json({ status: 'ok', duplicate: true });
      }
    }

    const eventRecord = {
      id: `wh_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      webhookEventId: eventIdHeader || null,
      eventType: event || 'unknown',
      signatureVerified: isValid,
      razorpayOrderId: entity.order_id || entity.id || null,
      razorpayPaymentId: entity.id || null,
      processed: false,
      payload: parsedBody,
      receivedAt: new Date().toISOString(),
    };
    db.addDoc('paymentWebhookEvents', eventRecord);

    if (!isValid) {
      return res.status(400).json({ success: false, status: 'invalid_signature' });
    }

    if ((event === 'payment.captured' || event === 'order.paid') && payload?.payment?.entity) {
      const payEntity = payload.payment.entity;
      const orderId = payEntity.order_id;
      const rzpPayId = payEntity.id;
      const notes = payEntity.notes || {};

      let paymentRecord = db.findOne(
        'payments',
        p => (orderId && (p.razorpayOrderId === orderId || p.razorpay_order_id === orderId)) ||
          (rzpPayId && (p.razorpayPaymentId === rzpPayId || p.razorpay_payment_id === rzpPayId))
      );

      if (!paymentRecord && notes.certificationId) {
        const payId = `pay_wh_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
        paymentRecord = db.addDoc('payments', {
          id: payId,
          paymentId: payId,
          payment_id: payId,
          candidateUid: notes.candidateUid || '',
          candidateId: notes.candidateId || '',
          candidateName: notes.candidateName || 'Candidate',
          candidateEmail: notes.candidateEmail || payEntity.email || '',
          certificationId: notes.certificationId,
          certificationName: notes.certificationName || 'Certification Exam',
          certificationLevel: notes.certificationLevel || 'Professional Level',
          amount: Math.round((Number(payEntity.amount) || 0) / 100),
          currency: payEntity.currency || 'INR',
          razorpayOrderId: orderId,
          razorpayPaymentId: rzpPayId,
          payment_status: 'pending',
          paymentStatus: 'pending',
        });
      }

      if (paymentRecord && paymentRecord.paymentStatus !== 'success' && paymentRecord.payment_status !== 'successful') {
        await fulfillVerifiedPayment({
          payment: paymentRecord,
          effectiveUid: paymentRecord.candidateUid || notes.candidateUid || '',
          effectiveCandidateId: paymentRecord.candidateId || notes.candidateId || '',
          effectiveEmail: (paymentRecord.candidateEmail || notes.candidateEmail || payEntity.email || '').toLowerCase(),
          effectiveName: paymentRecord.candidateName || notes.candidateName || 'Candidate',
          effectivePhone: paymentRecord.candidatePhone || payEntity.contact || '',
          razorpayOrderId: orderId,
          razorpayPaymentId: rzpPayId,
          paidAt: new Date().toISOString(),
          signatureVerificationStatus: 'webhook_verified',
          req,
        });
      }
      db.updateDoc('paymentWebhookEvents', eventRecord.id, { processed: true });
    } else if (event === 'payment.failed' && payload?.payment?.entity) {
      const payEntity = payload.payment.entity;
      const orderId = payEntity.order_id;
      const paymentRecord = db.findOne('payments', p => p.razorpayOrderId === orderId || p.razorpay_order_id === orderId);
      if (paymentRecord && paymentRecord.paymentStatus !== 'success' && paymentRecord.payment_status !== 'successful') {
        db.updateDoc('payments', paymentRecord.id, {
          payment_status: 'failed',
          paymentStatus: 'failed',
          razorpayPaymentId: payEntity.id,
          signatureVerificationStatus: 'webhook_failed',
          failureReason: payEntity.error_description || payEntity.error_reason || 'Payment failed',
        });
        upsertExamEnrollment({
          candidateId: paymentRecord.candidateId,
          candidateUid: paymentRecord.candidateUid,
          candidateEmail: paymentRecord.candidateEmail,
          examId: paymentRecord.certificationId,
          certificationId: paymentRecord.certificationId,
          examCode: paymentRecord.certificationCode,
          certificationCode: paymentRecord.certificationCode,
          examName: paymentRecord.certificationName,
          examLevel: paymentRecord.certificationLevel || 'Professional Level',
          razorpayOrderId: orderId,
          paymentStatus: 'NOT_PURCHASED',
          enrollmentStatus: 'NOT_ENROLLED',
          examStatus: 'NOT_PURCHASED',
          allowResetFromPending: true,
        });
      }
      db.updateDoc('paymentWebhookEvents', eventRecord.id, { processed: true });
    }

    return res.json({ status: 'ok' });
  } catch (err) {
    console.error('Webhook processing error:', err);
    return res.status(200).json({ status: 'error_logged' });
  }
}

export async function getCandidatePayments(req, res) {
  try {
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
          amount: enr.amount || 9999,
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

    return res.json({ success: true, message: 'Refund processed successfully.', refund: refundRecord });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to process refund.' });
  }
}

export async function getAllPaymentsAdmin(req, res) {
  try {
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
    const { id } = req.params;
    const payment = db.findOne('payments', p => p.id === id || p.paymentId === id);
    if (!payment) {
      return res.status(404).json({ success: false, message: 'Payment record not found' });
    }

    const updated = db.updateDoc('payments', payment.id, {
      ...req.body,
      updatedAt: new Date().toISOString(),
    });

    logAudit(req, 'UPDATE_PAYMENT', 'Finance & Payments', `Updated payment record: ${payment.paymentId}`);
    return res.json({ success: true, message: 'Payment record updated successfully', payment: updated });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to update payment' });
  }
}

export async function createPaymentAdmin(req, res) {
  try {
    const {
      candidateName,
      candidateEmail,
      country = 'India',
      certificationName = 'AICQB Certified AI Professional',
      certificationLevel = 'Professional Level',
      amount = 4500,
      currency = 'INR',
      paymentStatus = 'success',
      razorpayOrderId,
      razorpayPaymentId,
      paidAt,
    } = req.body;

    if (!candidateName || !candidateEmail) {
      return res.status(400).json({ success: false, message: 'Candidate name and email are required' });
    }

    const now = new Date().toISOString();
    const ts = Date.now();
    const newPayment = {
      id: `pay_${ts}`,
      paymentId: `pay_manual_${ts}`,
      candidateName: candidateName.trim(),
      candidateEmail: candidateEmail.toLowerCase().trim(),
      country,
      certificationName,
      certificationLevel,
      amount: Number(amount) || 0,
      currency: currency.toUpperCase(),
      paymentStatus: paymentStatus.toLowerCase(),
      status: paymentStatus === 'success' ? 'Successful' : paymentStatus === 'failed' ? 'Failed' : 'Pending',
      razorpayOrderId: razorpayOrderId || `order_man_${ts}`,
      razorpayPaymentId: razorpayPaymentId || `pay_man_${ts}`,
      paidAt: paidAt || (paymentStatus === 'success' ? now : null),
      createdAt: now,
      updatedAt: now,
    };

    db.addDoc('payments', newPayment);
    logAudit(req, 'RECORD_PAYMENT', 'Finance & Payments', `Manually recorded payment: ${newPayment.paymentId} (₹${newPayment.amount})`);

    return res.status(201).json({ success: true, message: 'Payment recorded successfully', payment: newPayment });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to create payment record' });
  }
}

export async function deletePaymentAdmin(req, res) {
  try {
    const { id } = req.params;
    const payment = db.findOne('payments', p => p.id === id || p.paymentId === id || p.razorpayOrderId === id || p.razorpayPaymentId === id);
    if (!payment) {
      return res.status(404).json({ success: false, message: 'Payment record not found' });
    }

    db.deleteDoc('payments', payment.id);
    logAudit(req, 'DELETE_PAYMENT', 'Finance & Payments', `Deleted/Voided payment: ${payment.paymentId || payment.id}`);
    return res.json({ success: true, message: 'Payment record deleted/voided successfully' });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to delete payment' });
  }
}

export async function handleTestQrScan(req, res) {
  try {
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

    const effectiveCandidateId = (req.user?.candidateId && !req.user.candidateId.startsWith('AICQB-CAND-'))
      ? req.user.candidateId
      : (payment?.candidate_id || payment?.candidateId || `AICQB-${Date.now().toString().slice(-7)}`);

    const effectiveUid = (req.user?.uid && !req.user.uid.startsWith('guest_'))
      ? req.user.uid
      : (payment?.candidateUid && !payment.candidateUid.startsWith('guest_'))
        ? payment.candidateUid
        : (req.user?.uid || payment?.candidateUid || 'candidate_user');

    const effectiveEmail = (candidateEmail && candidateEmail.includes('@') && candidateEmail !== 'candidate@aicqb.org')
      ? candidateEmail.trim().toLowerCase()
      : (req.user?.email && req.user.email.includes('@'))
        ? req.user.email.trim().toLowerCase()
        : (payment?.candidate_email || payment?.candidateEmail || 'candidate@aicqb.org');

    const effectiveName = (candidateName && candidateName.trim() && candidateName !== 'Candidate')
      ? candidateName.trim()
      : (req.user?.fullName && req.user.fullName !== 'Candidate')
        ? req.user.fullName
        : (payment?.candidate_name || payment?.candidateName || 'Candidate');

    const effectivePhone = candidatePhone || payment?.candidate_phone || payment?.candidatePhone || req.user?.phoneNumber || '';

    if (!payment) {
      const targetCert = (certificationId || certificationCode)
        ? db.findOne('certifications', c => c.id === certificationId || c.code === certificationId || c.code === certificationCode)
        : null;
      const defaultCert = targetCert || db.getCollection('certifications')[0] || {
        id: 'cert_1',
        name: 'Certified AI & ML Professional (CAIMP)',
        code: 'CAIMP',
        level: 'Professional Level',
        examFee: 4500,
      };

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
        certification_id: defaultCert.id,
        certificationId: defaultCert.id,
        certification_name: defaultCert.name,
        certificationName: defaultCert.name,
        certification_level: certificationLevel || defaultCert.level || 'Professional Level',
        certificationLevel: certificationLevel || defaultCert.level || 'Professional Level',
        certificationCode: defaultCert.code,
        amount: reqAmount || defaultCert.examFee || 4500,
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
      enrollmentId = `ENR-AICQB-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`;

      const cert = db.findOne('certifications', c => c.id === payment.certificationId || c.code === payment.certificationCode) || {
        id: payment.certificationId,
        name: payment.certificationName,
        level: payment.certificationLevel || 'Professional Level',
        code: payment.certificationCode || 'AICQB-CERT',
      };

      const targetQrLevel = (payment.certificationLevel || payment.certification_level || cert.level || 'Professional Level').trim();
      const targetQrExamLevelCode = targetQrLevel.toLowerCase().includes('foundation')
        ? 'FOUNDATION'
        : (targetQrLevel.toLowerCase().includes('expert') || targetQrLevel.toLowerCase().includes('advanced'))
          ? 'EXPERT'
          : 'PROFESSIONAL';
      const allLevelsQr = db.getCollection('examLevels') || [];
      const matchedQrLevel = allLevelsQr.find(
        l => (l.certificationId === cert.id || l.certificationCode === cert.code) && l.levelName?.toLowerCase() === targetQrLevel.toLowerCase()
      );

      // 1. Create Enrollment (deduplicated against repeated QR scan callbacks)
      let enrollment = db.findOne(
        'enrollments',
        e =>
          ((effectiveUid && e.candidateUid === effectiveUid) ||
            (effectiveCandidateId && (e.candidateId === effectiveCandidateId || e.candidate_id === effectiveCandidateId)) ||
            (effectiveEmail && e.candidateEmail?.toLowerCase() === effectiveEmail.toLowerCase())) &&
          (e.certificationId === cert.id || e.certificationCode === cert.code)
      );
      if (enrollment) {
        enrollmentId = enrollment.id || enrollment.enrollmentId;
      } else {
        enrollment = {
          id: enrollmentId,
          enrollment_id: enrollmentId,
          enrollmentId,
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
          certification_name: cert.name,
          certificationName: cert.name,
          certification_level: targetQrLevel,
          certificationLevel: targetQrLevel,
          examLevel: targetQrExamLevelCode,
          levelId: payment.levelId || matchedQrLevel?.levelId || (targetQrExamLevelCode === 'FOUNDATION' ? 'lvl_fnd' : targetQrExamLevelCode === 'EXPERT' ? 'lvl_exp' : 'lvl_prf'),
          examDuration: Number(payment.examDuration || matchedQrLevel?.examDuration || parseInt(cert.duration) || 90),
          passingPercentage: Number(payment.passingPercentage || matchedQrLevel?.passingPercentage || cert.passingCriteria || 70),
          totalQuestions: Number(payment.totalQuestions || matchedQrLevel?.totalQuestions || 60),
          certificationCode: cert.code,
          domain: cert.domain || 'Technology',
          enrollmentDate: paidAt,
          enrolled_at: paidAt,
          paymentStatus: 'PAID',
          enrollmentStatus: 'ENROLLED',
          examStatus: 'NOT_STARTED',
          status: 'PAID',
          progressPercentage: 0,
          payment_id: payment.paymentId || payment.id,
          paymentId: payment.paymentId || payment.id,
          amount: payment.amount,
          amountPaid: payment.amount,
          listedAmountUSD: payment.listedAmountUSD || cert.examFeeUSD || 0,
          currency: payment.currency,
          created_at: paidAt,
          createdAt: paidAt,
        };
        db.addDoc('enrollments', enrollment);
      }

      // Increment enrolled count
      if (cert.id && db.findOne('certifications', c => c.id === cert.id)) {
        db.updateDoc('certifications', cert.id, {
          enrolledCount: (cert.enrolledCount || 0) + 1,
        });
      }

      // 2. Create Invoice
      invoiceId = payment.invoiceId || `INV-AICQB-${new Date().getFullYear()}-${String(db.getCollection('payments').length + 1001)}`;
      const invoiceRecord = {
        id: invoiceId,
        invoice_id: invoiceId,
        invoiceId,
        payment_id: payment.paymentId || payment.id,
        paymentId: payment.paymentId || payment.id,
        enrollment_id: enrollmentId,
        candidate_id: effectiveCandidateId,
        candidateUid: effectiveUid,
        candidate_name: effectiveName,
        candidateName: effectiveName,
        candidate_email: effectiveEmail,
        candidateEmail: effectiveEmail,
        country: payment.country || 'India',
        amount: payment.amount,
        currency: payment.currency,
        certification_name: cert.name,
        certification_level: cert.level || 'Professional Level',
        items: [
          {
            description: `AICQB Professional Certification: ${payment.certificationName} (${cert.level || 'Professional Level'})`,
            amount: payment.amount,
          },
        ],
        date: paidAt,
        created_at: paidAt,
        status: 'Paid',
      };
      db.addDoc('invoices', invoiceRecord);

      // 3. Create Exam Schedule & Enable Access
      scheduleId = `SCH-AICQB-${Date.now().toString().slice(-6)}`;
      const examDate = new Date();
      examDate.setDate(examDate.getDate() + 7);
      const day = String(examDate.getDate()).padStart(2, '0');
      const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const monthYear = `${monthNames[examDate.getMonth()]} ${examDate.getFullYear()}`;

      const scheduleRecord = {
        id: scheduleId,
        schedule_id: scheduleId,
        scheduleId,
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
        certification_level: cert.level || 'Professional Level',
        certificationCode: cert.code,
        examId: `exam_${cert.id}`,
        examName: cert.name,
        examCode: `${cert.code}-EXAM`,
        scheduledDate: examDate.toISOString().split('T')[0],
        scheduledDateDay: day,
        scheduledDateMonth: monthYear,
        scheduledDateFormatted: `${day} ${monthYear}`,
        scheduledTime: '10:00 AM – 11:30 AM (IST)',
        mode: 'Online Proctored',
        durationMinutes: cert.duration ? parseInt(cert.duration) : 90,
        status: 'scheduled',
        payment_id: payment.paymentId || payment.id,
        paymentId: payment.paymentId || payment.id,
        enrollment_id: enrollmentId,
        enrollmentId,
        instructions: [
          'Ensure a stable high-speed internet connection.',
          'Keep your camera and microphone enabled for AI proctoring.',
          'No external tabs or notes permitted during the examination.',
          'Exam will auto-submit when the countdown timer reaches 00:00.',
        ],
        createdAt: paidAt,
        created_at: paidAt,
      };
      db.addDoc('examSchedules', scheduleRecord);

      // Recompute candidate dashboard counts once (instead of duplicate +1 increments)
      syncCandidateCounters(effectiveUid, effectiveCandidateId, effectiveEmail);

      // 4. Update Payment Record
      payment = db.updateDoc('payments', payment.id, {
        candidateUid: effectiveUid,
        candidate_id: effectiveCandidateId,
        candidateId: effectiveCandidateId,
        candidate_name: effectiveName,
        candidateName: effectiveName,
        candidate_email: effectiveEmail,
        candidateEmail: effectiveEmail,
        razorpay_payment_id: simulatedPaymentId,
        razorpayPaymentId: simulatedPaymentId,
        payment_status: 'successful',
        paymentStatus: 'success',
        signatureVerificationStatus: 'verified_via_qr_scan',
        paidAt,
        verified_at: paidAt,
        verifiedAt: paidAt,
        enrollment_id: enrollmentId,
        enrollmentId,
        schedule_id: scheduleId,
        scheduleId,
        invoiceId,
      });

      logAudit(
        req,
        'QR_SCAN_PAYMENT_SUCCESS',
        'Finance & Payments',
        `Test QR code scanned & verified for ${payment.certificationName} (${payment.amount} ${payment.currency})`
      );

      // Persist to Firestore when running on serverless (Vercel) so desktop status polling sees isPaid immediately across instances
      if (process.env.VERCEL) {
        await Promise.allSettled([
          syncDocToFirestore('payments', payment.id, payment),
          syncDocToFirestore('enrollments', enrollment.id, enrollment),
          syncDocToFirestore('invoices', invoiceRecord.id, invoiceRecord),
          syncDocToFirestore('examSchedules', scheduleRecord.id, scheduleRecord),
        ]);
      }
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
    let payment = db.findOne('payments', p =>
      p.id === paymentId || p.paymentId === paymentId || p.razorpay_order_id === paymentId || p.razorpayOrderId === paymentId
    );

    let isPaid = Boolean(payment && (payment.payment_status === 'successful' || payment.paymentStatus === 'success'));

    // Cross-instance fallback (e.g. Vercel serverless): check Firestore when local cache hasn't seen QR completion yet
    if (!isPaid && process.env.VERCEL) {
      try {
        const firestore = getFirestore();
        if (firestore) {
          const snap = await firestore.collection('payments').doc(String(paymentId)).get();
          if (snap.exists) {
            const remotePayment = { id: snap.id, ...snap.data() };
            if (remotePayment.payment_status === 'successful' || remotePayment.paymentStatus === 'success') {
              payment = remotePayment;
              isPaid = true;
            }
          }
        }
      } catch (_) { }
    }

    if (!payment) {
      return res.status(404).json({ success: false, message: 'Payment record not found' });
    }

    let enrollment = null;
    let schedule = null;
    let invoice = null;

    if (isPaid) {
      enrollment = payment.enrollment_id ? db.findOne('enrollments', e => e.id === payment.enrollment_id || e.enrollment_id === payment.enrollment_id) : null;
      schedule = payment.schedule_id ? db.findOne('examSchedules', s => s.id === payment.schedule_id || s.schedule_id === payment.schedule_id) : null;
      invoice = payment.invoiceId ? db.findOne('invoices', i => i.id === payment.invoiceId || i.invoice_id === payment.invoiceId) : null;
    }

    return res.json({
      success: true,
      isPaid,
      payment,
      enrollment,
      schedule,
      invoice,
      message: isPaid ? 'Congratulations! Your enrollment payment has been completed successfully. You can now schedule your certification examination.' : 'Payment pending',
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

