import db from '../config/db.js';
import { logAudit, invalidateAuthUserCache } from '../middleware/auth.js';
import {
  getFirebaseStatus,
  testFirebaseConnection,
  initFirebase,
  fetchCollectionFromFirestore,
  getAuth,
  getFirestore,
  syncDocToFirestore,
  deleteDocFromFirestore,
} from '../config/firebase.js';
import { resolveOrCreateCanonicalCandidateId } from '../services/candidateIdService.js';
import {
  matchesCandidateEnrollment,
  isVerifiedPaidEnrollmentRecord,
  isExamFailedStatus,
  isExamPassedStatus,
} from '../services/examEnrollmentService.js';

function isRecordTombstoned(rec) {
  if (!rec) return false;
  const st = String(rec.status || '').toLowerCase();
  const ast = String(rec.accountStatus || '').toLowerCase();
  return st === 'deleted' || ast === 'deleted';
}

function buildActiveCandidatesRoster(rawCandidates = [], rawUsers = []) {
  const activeUsers = (rawUsers || []).filter(u => u && !isRecordTombstoned(u));
  const byKey = new Map();

  for (const c of rawCandidates || []) {
    if (!c) continue;
    if (isRecordTombstoned(c)) continue;
    const emailL = String(c.email || '').trim().toLowerCase();
    const uidS = String(c.uid || c.id || '');
    const matchingUser = activeUsers.find(
      usr => (uidS && (usr.uid === uidS || usr.id === uidS)) || (emailL && usr.email && usr.email.toLowerCase().trim() === emailL)
    );
    const rawUserMatch = (rawUsers || []).find(
      usr => usr && ((uidS && (usr.uid === uidS || usr.id === uidS)) || (emailL && usr.email && usr.email.toLowerCase().trim() === emailL))
    );
    if (rawUserMatch && isRecordTombstoned(rawUserMatch)) continue;

    const dedupKey = emailL || uidS || String(c._firestoreDocId || c.candidateId || Math.random());
    if (!byKey.has(dedupKey)) {
      byKey.set(dedupKey, matchingUser ? { ...c, candidateId: c.candidateId || matchingUser.candidateId } : c);
    }
  }

  for (const u of activeUsers) {
    if (String(u.role || '').trim().toLowerCase() !== 'candidate') continue;
    const emailL = String(u.email || '').trim().toLowerCase();
    const uidS = String(u.uid || u.id || '');
    const dedupKey = emailL || uidS;
    if (!dedupKey || byKey.has(dedupKey)) continue;
    const alreadyPresent = Array.from(byKey.values()).some(
      existing =>
        (uidS && (existing.uid === uidS || existing.id === uidS)) ||
        (emailL && existing.email && String(existing.email).trim().toLowerCase() === emailL)
    );
    if (!alreadyPresent) {
      byKey.set(dedupKey, {
        id: uidS || dedupKey,
        uid: uidS || dedupKey,
        candidateId: u.candidateId || '',
        fullName: u.fullName || (emailL ? emailL.split('@')[0] : 'Candidate'),
        email: u.email || '',
        phoneNumber: u.phoneNumber || '',
        country: u.country || '',
        domain: u.domain || 'Technology & IT',
        status: u.status || 'Active',
        accountStatus: u.accountStatus || 'active',
        rewardPoints: 0,
        lastLoginAt: u.lastLoginAt || u.activeSessionAt || null,
        createdAt: u.createdAt || null,
        updatedAt: u.updatedAt || u.createdAt || null,
      });
    }
  }

  return Array.from(byKey.values());
}

export async function getDashboardStats(req, res) {
  try {
    const [
      _,
      examAttempts,
      examSchedules,
      auditLogs,
    ] = await Promise.all([
      db.hydrateCollections([
        'candidates',
        'users',
        'certifications',
        'exams',
        'results',
        'certificates',
        'payments',
        'enrollments',
        'examEnrollments',
        'examRegistrations',
        'certificateVerification',
      ], { strict: true }),
      db.readLightCollection('examAttempts', [
        'id', 'attemptId', 'scheduleId', 'candidateUid', 'candidateId', 'candidateEmail',
        'certificationId', 'certificationCode', 'certificationLevel', 'levelName', 'examLevel',
        'status', 'submitted', 'passed', 'percentage', 'passingPercentage', 'attemptCycle', 'startTime', 'submitTime', 'createdAt',
      ]),
      db.readLightCollection('examSchedules', [
        'id', 'scheduleId', 'candidateUid', 'candidateId', 'candidateEmail',
        'certificationId', 'certificationCode', 'certificationName', 'certificationLevel', 'level', 'examLevel',
        'status', 'examStatus', 'enrollmentStatus', 'paymentStatus', 'passed', 'reEnrollRequired',
        'attemptCycle', 'attemptsRemaining', 'createdAt', 'scheduledDate',
      ]),
      db.readLightCollection('auditLogs', ['id', 'action', 'module', 'details', 'actorName', 'actorEmail', 'createdAt', 'timestamp'], { limitCount: 30 }),
    ]);
    const { dateFilter = 'all', startDate, endDate } = req.query;

    const rawCandidates = db.getCollection('candidates') || [];
    const rawUsers = db.getCollection('users') || [];
    const candidates = buildActiveCandidatesRoster(rawCandidates, rawUsers);
    const users = rawUsers.filter(u => !isRecordTombstoned(u));
    const certifications = db.getCollection('certifications') || [];
    const exams = db.getCollection('exams') || [];
    const examEnrollments = db.getCollection('examEnrollments') || [];
    const examRegistrations = db.getCollection('examRegistrations') || [];
    const results = db.getCollection('results') || [];
    const certificates = db.getCollection('certificates') || [];
    const payments = db.getCollection('payments') || [];
    const trainingPartners = db.getCollection('trainingPartners') || [];
    const memberships = db.getCollection('memberships') || [];
    const enrollments = db.getCollection('enrollments') || [];
    const verifications = db.getCollection('certificateVerification') || [];

    // Date filtering bounds
    const now = new Date();
    let filterStart = null;
    let filterEnd = null;

    if (dateFilter === 'today') {
      filterStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
      filterEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    } else if (dateFilter === 'last7days') {
      filterStart = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      filterEnd = now;
    } else if (dateFilter === 'last30days') {
      filterStart = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
      filterEnd = now;
    } else if (dateFilter === 'thismonth') {
      filterStart = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0);
      filterEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
    } else if (dateFilter === 'lastmonth') {
      filterStart = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0);
      filterEnd = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
    } else if (dateFilter === 'thisyear') {
      filterStart = new Date(now.getFullYear(), 0, 1, 0, 0, 0);
      filterEnd = new Date(now.getFullYear(), 11, 31, 23, 59, 59, 999);
    } else if (dateFilter === 'custom' && startDate) {
      filterStart = new Date(startDate);
      filterEnd = endDate ? new Date(endDate + 'T23:59:59.999Z') : now;
    }

    const matchesDate = (val) => {
      if (!filterStart) return true;
      if (!val) return false;
      const dt = new Date(val);
      if (isNaN(dt.getTime())) return false;
      if (filterStart && dt < filterStart) return false;
      if (filterEnd && dt > filterEnd) return false;
      return true;
    };

    // Filter collections by date if dateFilter is active
    const filteredPayments = dateFilter === 'all'
      ? payments
      : payments.filter(p => matchesDate(p.paidAt || p.createdAt || p.date));

    const filteredCandidates = dateFilter === 'all'
      ? candidates
      : candidates.filter(c => matchesDate(c.createdAt || c.registeredAt || c.date));

    const filteredAttempts = dateFilter === 'all'
      ? examAttempts
      : examAttempts.filter(a => matchesDate(a.startedAt || a.completedAt || a.createdAt));

    const filteredResults = dateFilter === 'all'
      ? results
      : results.filter(r => matchesDate(r.completedAt || r.date || r.createdAt));

    const filteredCertificates = dateFilter === 'all'
      ? certificates
      : certificates.filter(c => matchesDate(c.issueDate || c.createdAt));

    // Candidate reference set strictly derived from active non-deleted candidates
    const candidateKeys = new Set();
    filteredCandidates.forEach(c => {
      if (c.uid) candidateKeys.add(c.uid);
      if (c.id) candidateKeys.add(c.id);
      if (c.candidateId) candidateKeys.add(c.candidateId);
      if (c.email) candidateKeys.add(c.email.toLowerCase());
    });

    const isCandidateRecord = (item) => {
      if (candidateKeys.size === 0) return false;
      const email = (item.candidateEmail || item.candidate_email || item.email || '').toLowerCase();
      return candidateKeys.has(item.candidateUid) ||
        candidateKeys.has(item.candidateId) ||
        candidateKeys.has(item.candidate_id) ||
        (email && candidateKeys.has(email));
    };

    const validAttempts = filteredAttempts.filter(isCandidateRecord);
    const validResults = filteredResults.filter(isCandidateRecord);
    const validCertificates = filteredCertificates.filter(isCandidateRecord);

    // Track active (non-deleted) payment IDs so deleted payments' orphaned registrations/enrollments never inflate dashboard metrics
    const activePaymentRefs = new Set();
    payments.forEach(p => {
      if (!p || !isCandidateRecord(p)) return;
      [p.id, p._firestoreDocId, p.paymentId, p.payment_id, p.razorpayPaymentId, p.razorpay_payment_id, p.razorpayOrderId, p.razorpay_order_id]
        .filter(Boolean)
        .forEach(v => activePaymentRefs.add(String(v)));
    });
    const hasActivePaymentRef = (rec) => {
      if (!rec) return false;
      const refs = [
        rec.paymentId,
        rec.payment_id,
        rec.razorpayPaymentId,
        rec.razorpay_payment_id,
        rec.razorpayOrderId,
        rec.razorpay_order_id,
      ].filter(Boolean).map(String);
      if (refs.length === 0) return true;
      return refs.some(ref => activePaymentRefs.has(ref));
    };

    const validEnrollments = enrollments.filter(
      e => isCandidateRecord(e) && isVerifiedPaidEnrollmentRecord(e) && !e.supersededByEnrollmentId && hasActivePaymentRef(e)
    );

    const activeCandidatePayments = filteredPayments.filter(isCandidateRecord);
    const allActiveCandidatePayments = payments.filter(isCandidateRecord);

    // 1. Candidate & Payment conversion (100% strictly synchronized with Candidate Management)
    const successfulPayments = activeCandidatePayments.filter(
      p => p.paymentStatus === 'success' || p.payment_status === 'successful' || ['paid', 'successful'].includes(String(p.paymentStatus || p.status || '').toLowerCase())
    );
    const paidCandidateIds = new Set(
      successfulPayments
        .map(p => (p.candidateEmail || p.candidate_email || p.candidateUid || p.candidateId || '').toLowerCase())
        .filter(Boolean)
    );
    const totalPaidCandidates = paidCandidateIds.size;

    const totalCandidates = filteredCandidates.length;

    const pendingPaymentsCount = activeCandidatePayments.filter(
      p => p.paymentStatus === 'pending' || p.payment_status === 'pending' || p.status === 'Pending'
    ).length;
    const failedPaymentsCount = activeCandidatePayments.filter(
      p => ['failed', 'unpaid'].includes(String(p.paymentStatus || p.payment_status || p.status || '').toLowerCase())
    ).length;
    const successfulPaymentsCount = successfulPayments.length;
    const totalRegistrationsCount = examRegistrations.filter(
      r => isCandidateRecord(r) && isVerifiedPaidEnrollmentRecord(r) && hasActivePaymentRef(r)
    ).length;
    const activeEnrollmentsList = examEnrollments.filter(
      e => isCandidateRecord(e) && isVerifiedPaidEnrollmentRecord(e) && hasActivePaymentRef(e) && !isExamFailedStatus(e) && !isExamPassedStatus(e)
    );
    const activeEnrollmentsCount = activeEnrollmentsList.length > 0
      ? activeEnrollmentsList.length
      : validEnrollments.filter(e => !isExamFailedStatus(e) && !isExamPassedStatus(e)).length;
    const upcomingExamsCount = examSchedules.filter(
      s => isCandidateRecord(s) && s.status !== 'completed' && !isExamFailedStatus(s) && isVerifiedPaidEnrollmentRecord(s) && hasActivePaymentRef(s)
    ).length || activeEnrollmentsList.length;

    const paymentConversion = totalCandidates > 0 ? Math.min(100, Math.round((totalPaidCandidates / totalCandidates) * 100)) : 0;

    // 2. Real Revenue (100% REAL from verified payment records)
    const totalRevenue = successfulPayments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);

    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth();

    const allSuccessfulPayments = allActiveCandidatePayments.filter(
      p => p.paymentStatus === 'success' || p.payment_status === 'successful' || ['paid', 'successful'].includes(String(p.status || '').toLowerCase())
    );

    const monthlyRevenue = allSuccessfulPayments
      .filter(p => {
        const d = p.paidAt || p.createdAt || p.date;
        if (!d) return false;
        const dt = new Date(d);
        return dt.getFullYear() === currentYear && dt.getMonth() === currentMonth;
      })
      .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);

    // 3. Real Examinations (100% REAL candidate sessions & proctored attempts)
    const activeExamsConfig = exams.filter(x => !x.isDeleted);
    const totalExams = validAttempts.length > 0 ? validAttempts.length : activeExamsConfig.length;
    const completedExams = validAttempts.filter(a => a.status === 'completed' || a.submitTime).length;
    // Active sessions are only attempts currently in-progress started within the 90-min duration window
    const ninetyMinutesAgo = new Date(Date.now() - 90 * 60 * 1000);
    const activeExams = validAttempts.filter(a => {
      if (a.status !== 'in-progress' && a.status !== 'in_progress') return false;
      const start = a.startTime || a.startedAt || a.createdAt;
      if (!start) return false;
      return new Date(start) >= ninetyMinutesAgo;
    }).length;

    // 4. Results & Quality Standard (100% REAL from evaluations)
    const passedResults = validResults.filter(r => r.passed === true);
    const failedResults = validResults.filter(r => r.passed === false);
    const passedCandidates = passedResults.length;
    const failedCandidates = failedResults.length;
    const totalExamined = passedCandidates + failedCandidates;
    const passRate = totalExamined > 0 ? Math.round((passedCandidates / totalExamined) * 100) : 0;
    const retakeRate = Math.max(0, 100 - passRate);

    // 5. Certificates (100% REAL)
    const certificatesIssued = validCertificates.filter(c => c.status === 'Issued' || c.status === 'Active').length;
    const certificatesRevoked = validCertificates.filter(c => c.status === 'Revoked').length;
    const certificatesPending = Math.max(0, passedCandidates - certificatesIssued);

    // 6. Dynamic Certifications & Verifications (Core Platform Assets)
    const totalCertifications = certifications.filter(c => !c.isDeleted).length;
    const activeCertifications = certifications.filter(c => !c.isDeleted && (c.status === 'Active' || !c.status)).length;
    const activeCertKeys = new Set();
    validCertificates.forEach(c => {
      if (c.id) activeCertKeys.add(String(c.id));
      if (c.certificateNo) activeCertKeys.add(String(c.certificateNo));
      if (c.certificateNumber) activeCertKeys.add(String(c.certificateNumber));
    });
    const scopedVerifications = verifications.filter(v => {
      if (!v) return false;
      const vid = v.certificateId || v.certificateNo || v.certificateNumber || '';
      if (vid && activeCertKeys.size > 0 && activeCertKeys.has(String(vid))) return true;
      return isCandidateRecord(v);
    });
    const totalVerifications = scopedVerifications.length;

    // 7. Country Registrations (100% REAL calculated dynamically)
    const countryFlags = {
      'India': '🇮🇳',
      'United States': '🇺🇸',
      'USA': '🇺🇸',
      'United Kingdom': '🇬🇧',
      'UK': '🇬🇧',
      'Singapore': '🇸🇬',
      'UAE': '🇦🇪',
      'United Arab Emirates': '🇦🇪',
      'Germany': '🇩🇪',
      'Australia': '🇦🇺',
      'Canada': '🇨🇦',
      'France': '🇫🇷',
      'Japan': '🇯🇵',
      'Saudi Arabia': '🇸🇦',
    };

    const countryMap = {};
    filteredCandidates.forEach(c => {
      const country = c.country?.trim() || 'India';
      countryMap[country] = (countryMap[country] || 0) + 1;
    });

    const totalCountryCandidates = Object.values(countryMap).reduce((a, b) => a + b, 0) || totalCandidates;
    const countryRegistrations = Object.entries(countryMap)
      .map(([country, count]) => ({
        country,
        flag: countryFlags[country] || '🌐',
        count,
        percent: totalCountryCandidates > 0 ? Math.round((count / totalCountryCandidates) * 100) : 0,
      }))
      .sort((a, b) => b.count - a.count);

    // 8. Domain & Certification breakdown (100% REAL & DYNAMIC calculated from active certifications in database)
    const activeCerts = certifications.filter(c => !c.isDeleted && c.status !== 'Archived');
    const domainCounts = {};

    activeCerts.forEach(cert => {
      const certName = cert.name || cert.certificationName || cert.code || 'Certification';
      const certId = cert.id || cert.certificationId;
      const certCode = cert.code || cert.certificationCode;

      const certEnrollments = validEnrollments.filter(e => {
        return (certId && e.certificationId === certId) ||
          (certCode && e.certificationCode === certCode) ||
          (certName && (e.certificationName === certName || e.certificationName?.toLowerCase() === certName.toLowerCase()));
      }).length;

      const certPayments = successfulPayments.filter(p => {
        return (certId && (p.certification_id === certId || p.certificationId === certId)) ||
          (certCode && p.certificationCode === certCode) ||
          (certName && (p.certification_name === certName || p.certificationName === certName));
      }).length;

      domainCounts[certName] = Math.max(certEnrollments, certPayments);
    });

    // Fallback if no active certifications are configured
    if (activeCerts.length === 0) {
      const enrollmentSource = validEnrollments.length > 0 ? validEnrollments : successfulPayments;
      enrollmentSource.forEach(item => {
        const name = item.certificationName || item.domain || 'Uncategorized';
        domainCounts[name] = (domainCounts[name] || 0) + 1;
      });
    }

    const totalEnrollmentsCount = Object.values(domainCounts).reduce((a, b) => a + b, 0);
    const colors = ['bg-[#F47716]', 'bg-blue-600', 'bg-emerald-500', 'bg-purple-600', 'bg-sky-500', 'bg-amber-500', 'bg-rose-500', 'bg-teal-500'];
    const domainBreakdown = Object.entries(domainCounts)
      .sort((a, b) => b[1] - a[1])
      .map(([name, count], idx) => ({
        name,
        count,
        percentage: totalEnrollmentsCount > 0 ? Math.round((count / totalEnrollmentsCount) * 100) : 0,
        color: colors[idx % colors.length],
      }));

    // 9. Real Registration & Revenue Trajectory for past 6 months (100% REAL)
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const trajectory = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(currentYear, currentMonth - i, 1);
      const mIdx = d.getMonth();
      const yr = d.getFullYear();
      const mName = monthNames[mIdx];

      const mCandidates = candidates.filter(c => {
        const cd = c.createdAt ? new Date(c.createdAt) : null;
        if (!cd) return false;
        return cd.getFullYear() === yr && cd.getMonth() === mIdx;
      }).length;

      const mRev = allSuccessfulPayments
        .filter(p => {
          const pd = p.paidAt || p.createdAt || p.date;
          if (!pd) return false;
          const pdt = new Date(pd);
          return pdt.getFullYear() === yr && pdt.getMonth() === mIdx;
        })
        .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);

      trajectory.push({
        month: mName,
        candidateCount: mCandidates,
        revenue: mRev,
      });
    }

    // 10. Verification health uptime (100% REAL)
    const validVerifications = scopedVerifications.filter(v => v.isValid !== false).length;
    const verificationUptime = totalVerifications > 0
      ? (Math.min(99.99, (validVerifications / totalVerifications) * 100)).toFixed(2) + '%'
      : '—';

    return res.json({
      success: true,
      stats: {
        dateFilter,
        totalCandidates,
        totalRegistrations: totalRegistrationsCount,
        totalPaidCandidates,
        successfulPaymentsCount,
        failedPaymentsCount,
        pendingPayments: pendingPaymentsCount,
        activeEnrollments: activeEnrollmentsCount,
        upcomingExams: upcomingExamsCount,
        paymentConversion,
        totalRevenue,
        monthlyRevenue,
        totalExams,
        activeExams,
        completedExams,
        passedCandidates,
        failedCandidates,
        passRate,
        retakeRate,
        certificatesIssued,
        certificatesPending,
        certificatesRevoked,
        totalCertifications,
        activeCertifications,
        totalVerifications,
        countryRegistrations,
        domainBreakdown,
        totalEnrollmentsCount,
        trajectory,
        verificationUptime,
        recentActivity: auditLogs.slice(-15).reverse(),
      },
    });
  } catch (err) {
    console.error('Admin dashboard stats error:', err);
    return res.status(err?.status || 500).json({
      success: false,
      code: err?.code || undefined,
      message: err?.code === 'FIREBASE_NOT_CONFIGURED' ? err.message : 'Failed to compute dashboard metrics',
    });
  }
}

export async function getCandidates(req, res) {
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    const [_, examAttempts, examSchedules] = await Promise.all([
      db.hydrateCollections([
        'candidates',
        'users',
        'enrollments',
        'examEnrollments',
        'results',
        'payments',
        'certificates',
      ], { strict: true }),
      db.readLightCollection('examAttempts', [
        'id', 'attemptId', 'candidateUid', 'candidateId', 'candidateEmail',
        'certificationId', 'certificationCode', 'status', 'submitted', 'passed', 'percentage', 'passingPercentage', 'attemptCycle',
      ]),
      db.readLightCollection('examSchedules', [
        'id', 'scheduleId', 'candidateUid', 'candidateId', 'candidateEmail',
        'certificationId', 'certificationCode', 'status', 'examStatus', 'enrollmentStatus', 'reEnrollRequired', 'attemptsRemaining', 'reEnrollmentCount',
      ]),
    ]);
    const { search, status, domain, reEnrollFilter } = req.query;
    const rawUsers = db.getCollection('users') || [];
    const users = rawUsers.filter(u => !isRecordTombstoned(u));
    const enrollments = db.getCollection('enrollments') || [];
    const examEnrollments = db.getCollection('examEnrollments') || [];
    const results = db.getCollection('results') || [];
    const payments = db.getCollection('payments') || [];
    const certificates = db.getCollection('certificates') || [];

    const findMatchingUser = (c) =>
      users.find(
        usr =>
          usr &&
          ((c.uid && (usr.uid === c.uid || usr.id === c.uid)) ||
            (c.email && usr.email && usr.email.toLowerCase() === c.email.toLowerCase()))
      );

    // Build complete active candidate roster from Firestore candidates + reconciled Candidate users
    const list = buildActiveCandidatesRoster(db.getCollection('candidates') || [], rawUsers);

    const enrichedList = list.map(c => {
      const u = findMatchingUser(c);
      const uid = c.uid || u?.uid || c.id;
      const cid = c.candidateId || u?.candidateId;
      const email = (c.email || u?.email || '').toLowerCase();
      const belongs = (rec) => matchesCandidateEnrollment(rec, uid, cid, email);

      const candAttempts = examAttempts.filter(a => belongs(a) && (a.status === 'completed' || a.submitted === true));
      const candResults = results.filter(belongs);
      const candEnrollments = enrollments.filter(belongs);
      const candEe = examEnrollments.filter(belongs);
      const candSchedules = examSchedules.filter(belongs);
      const candPayments = payments.filter(belongs);
      const candCerts = certificates.filter(cert => belongs(cert) && String(cert.status || 'Issued').toLowerCase() === 'issued');

      const totalAttempts = candAttempts.length;
      const passedAttempts = candAttempts.filter(a => a.passed === true || Number(a.percentage ?? 0) >= Number(a.passingPercentage || 70)).length;
      const failedAttempts = Math.max(0, totalAttempts - passedAttempts);

      const maxAttemptsReached =
        candSchedules.some(s => isExamFailedStatus(s) || Number(s.attemptsRemaining) === 0 || s.reEnrollRequired === true) ||
        candEnrollments.some(e => !e.supersededByEnrollmentId && isExamFailedStatus(e)) ||
        candEe.some(ee => isExamFailedStatus(ee));

      const reEnrollmentCount = Math.max(
        0,
        ...candEnrollments.map(e => Number(e.reEnrollmentCount || 0)),
        ...candEe.map(ee => Number(ee.reEnrollmentCount || 0)),
        ...candSchedules.map(s => Number(s.reEnrollmentCount || 0))
      );

      const reEnrollEnrollments = candEnrollments.filter(
        e => isVerifiedPaidEnrollmentRecord(e) && (e.isReEnrollment || Number(e.reEnrollmentCount || 0) > 0 || Number(e.attemptCycle || 1) > 1)
      );
      const activeReEnrollmentsCount = reEnrollEnrollments.filter(
        e => !isExamPassedStatus(e) && !isExamFailedStatus(e) && !e.supersededByEnrollmentId
      ).length;
      const completedReEnrollmentsCount = reEnrollEnrollments.filter(
        e => isExamPassedStatus(e)
      ).length;
      const reEnrollmentPayments = candPayments.filter(p => p.isReEnrollment);
      const latestReEnrollPayment = reEnrollmentPayments[reEnrollmentPayments.length - 1] || null;
      const postReEnrollmentResults = candAttempts.filter(a => Number(a.attemptCycle || 1) > 1);

      let reEnrollmentStatus = 'Not Required';
      if (maxAttemptsReached) {
        reEnrollmentStatus = 'Exam Failed • Re-Enroll Required';
      } else if (reEnrollmentCount > 0) {
        reEnrollmentStatus = completedReEnrollmentsCount > 0 ? `Re-Enrolled • Passed (Cycle ${reEnrollmentCount + 1})` : `Re-Enrolled (Cycle ${reEnrollmentCount + 1})`;
      }

      const paidPayments = candPayments.filter(p => {
        const ps = String(p.paymentStatus || p.payment_status || p.status || '').toLowerCase();
        return ps === 'success' || ps === 'successful' || ps === 'paid' || ps === 'captured';
      });
      const pendingPayments = candPayments.filter(p => String(p.paymentStatus || p.payment_status || p.status || '').toLowerCase() === 'pending');
      const failedPayments = candPayments.filter(p => String(p.paymentStatus || p.payment_status || p.status || '').toLowerCase() === 'failed');
      const unpaidPayments = candPayments.filter(p => String(p.paymentStatus || p.payment_status || p.status || '').toLowerCase() === 'unpaid');

      let paymentStatusSummary = 'Unpaid';
      if (paidPayments.length > 0) paymentStatusSummary = `Paid (${paidPayments.length})`;
      else if (pendingPayments.length > 0) paymentStatusSummary = `Pending (${pendingPayments.length})`;
      else if (failedPayments.length > 0) paymentStatusSummary = `Failed (${failedPayments.length})`;
      else if (unpaidPayments.length > 0) paymentStatusSummary = `Unpaid (${unpaidPayments.length})`;

      const verifiedPaidEe = candEe.filter(ee => isVerifiedPaidEnrollmentRecord(ee));
      const verifiedPaidEnr = candEnrollments.filter(e => !e.supersededByEnrollmentId && isVerifiedPaidEnrollmentRecord(e));
      const activeEnrollments = verifiedPaidEe.length > 0
        ? verifiedPaidEe
        : verifiedPaidEnr;

      const hasPassedAny = passedAttempts > 0 || candResults.some(r => r.passed === true);
      let certificateEligibility = 'Unpaid';
      if (candCerts.length > 0) {
        certificateEligibility = `Issued (${candCerts.length})`;
      } else if (hasPassedAny) {
        certificateEligibility = 'Eligible';
      } else if (maxAttemptsReached || failedAttempts > 0) {
        certificateEligibility = 'Blocked (Exam Failed)';
      } else if (activeEnrollments.length > 0) {
        certificateEligibility = 'In Progress';
      }

      const accountStatus = u?.status || c.status || 'Active';
      const activeSession = {
        isActive: Boolean(u?.activeSessionId),
        sessionId: u?.activeSessionId || null,
        deviceInfo: u?.activeDeviceInfo || c.activeDeviceInfo || null,
        sessionAt: u?.activeSessionAt || c.activeSessionAt || null,
      };
      const lastLoginAt = u?.lastLoginAt || c.lastLoginAt || u?.activeSessionAt || null;

      return {
        ...c,
        status: accountStatus,
        accountStatus,
        totalAttempts,
        failedAttempts,
        passedAttempts,
        maxAttemptsReached,
        reEnrollmentStatus,
        reEnrollmentCount,
        activeReEnrollmentsCount,
        completedReEnrollmentsCount,
        reEnrollmentPaymentsCount: reEnrollmentPayments.length,
        latestReEnrollPaymentStatus: latestReEnrollPayment ? (latestReEnrollPayment.paymentStatus || latestReEnrollPayment.status) : null,
        postReEnrollmentAttemptsCount: postReEnrollmentResults.length,
        postReEnrollmentPassedCount: postReEnrollmentResults.filter(a => a.passed).length,
        paymentStatusSummary,
        paidPaymentsCount: paidPayments.length,
        activeEnrollmentsCount: activeEnrollments.length,
        certificatesIssuedCount: candCerts.length,
        certificateEligibility,
        activeSession,
        lastLoginAt,
      };
    });

    let filtered = enrichedList;
    if (status && status !== 'All') {
      filtered = filtered.filter(c => String(c.accountStatus || c.status || 'Active').toLowerCase() === status.toLowerCase());
    }

    if (domain && domain !== 'All' && domain !== 'All Domains' && domain !== 'undefined') {
      filtered = filtered.filter(c => c.domain && c.domain.toLowerCase().includes(domain.toLowerCase()));
    }

    if (reEnrollFilter === 'failed_max') {
      filtered = filtered.filter(c => c.maxAttemptsReached);
    } else if (reEnrollFilter === 're_enrolled') {
      filtered = filtered.filter(c => c.reEnrollmentCount > 0 || c.reEnrollmentPaymentsCount > 0);
    }

    if (search) {
      const q = search.toLowerCase();
      filtered = filtered.filter(
        c =>
          (c.fullName && c.fullName.toLowerCase().includes(q)) ||
          (c.email && c.email.toLowerCase().includes(q)) ||
          (c.candidateId && c.candidateId.toLowerCase().includes(q))
      );
    }

    return res.json({ success: true, count: filtered.length, candidates: filtered });
  } catch (err) {
    console.error('[Admin] getCandidates error:', err);
    return res.status(err?.status || 500).json({
      success: false,
      code: err?.code || undefined,
      message: err?.code === 'FIREBASE_NOT_CONFIGURED' ? err.message : 'Failed to fetch candidates from Firestore',
    });
  }
}

export async function createCandidate(req, res) {
  let uid = null;
  try {
    await db.hydrateCollections(['users', 'candidates'], { force: true, strict: true });
    const { fullName, email, phoneNumber, country, domain = 'Technology & IT', status = 'Active' } = req.body;
    if (!fullName || !email) {
      return res.status(400).json({ success: false, message: 'Full name and email are required.' });
    }

    const cleanEmail = email.toLowerCase().trim();
    const existing =
      db.findOne('users', u => u.email && u.email.toLowerCase() === cleanEmail && !isRecordTombstoned(u)) ||
      db.findOne('candidates', c => c.email && c.email.toLowerCase() === cleanEmail && !isRecordTombstoned(c));
    if (existing) {
      return res.status(400).json({ success: false, message: 'An account with this email already exists.' });
    }

    // If Admin explicitly creates a new candidate for a previously deleted email, clear its deleted tombstone
    const deletedMatches = db.find('deletedAccounts', d => d && d.email?.toLowerCase() === cleanEmail);
    for (const dm of deletedMatches) {
      db.deleteDoc('deletedAccounts', dm._firestoreDocId || dm.id);
    }

    uid = `usr_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
    const candidateId = await resolveOrCreateCanonicalCandidateId({ uid, email: cleanEmail });
    const acctStatusLower = String(status || 'Active').toLowerCase() === 'active' ? 'active' : 'suspended';

    const newCandidate = {
      id: uid,
      uid,
      candidateId,
      fullName: fullName.trim(),
      email: cleanEmail,
      phoneNumber: phoneNumber || '',
      country: country || '',
      domain,
      status,
      accountStatus: acctStatusLower,
      rewardPoints: 0,
      activeCertificationsCount: 0,
      coursesInProgressCount: 0,
      createdAt: new Date().toISOString(),
    };

    const newUser = {
      id: uid,
      uid,
      candidateId,
      email: cleanEmail,
      fullName: fullName.trim(),
      role: 'Candidate',
      emailVerified: true,
      status,
      accountStatus: acctStatusLower,
      createdAt: new Date().toISOString(),
    };

    db.addDoc('candidates', newCandidate);
    db.addDoc('users', newUser);
    await db.assertFirestoreSynced({ timeoutMs: 8000 });
    db.invalidateCache('candidates');
    db.invalidateCache('users');
    logAudit(req, 'CREATE_CANDIDATE', 'Candidate Management', `Created candidate ${candidateId} (${newCandidate.fullName})`);

    return res.status(201).json({ success: true, message: 'Candidate created successfully', candidate: newCandidate });
  } catch (err) {
    if (uid) {
      db.rollbackDoc('candidates', uid);
      db.rollbackDoc('users', uid);
    }
    return res.status(err?.status || 500).json({
      success: false,
      code: err?.code || undefined,
      message: err?.message || 'Failed to create candidate',
    });
  }
}

export async function updateCandidate(req, res) {
  try {
    await db.hydrateCollections(['candidates', 'users'], { force: true, strict: true });
    const rawParam = decodeURIComponent(String(req.params.candidateId || '')).trim();
    const candidate = db.findOne(
      'candidates',
      c => c._firestoreDocId === rawParam || c.candidateId === rawParam || c.id === rawParam || c.uid === rawParam
    );
    if (!candidate) {
      return res.status(404).json({ success: false, message: 'Candidate not found' });
    }

    const safeUpdates = { ...req.body };
    delete safeUpdates.id;
    delete safeUpdates._id;
    delete safeUpdates._firestoreDocId;
    delete safeUpdates.uid;
    delete safeUpdates.candidateId;
    delete safeUpdates.createdAt;
    if (safeUpdates.status) {
      safeUpdates.accountStatus = String(safeUpdates.status).toLowerCase() === 'active' ? 'active' : 'suspended';
    }

    const updated = db.updateDoc('candidates', candidate._firestoreDocId || candidate.id || candidate.uid, {
      ...safeUpdates,
      updatedAt: new Date().toISOString(),
    });

    // Also sync user profile if name or email or status changed
    const user = db.findOne('users', u => u.uid === candidate.uid || (candidate.email && u.email && u.email.toLowerCase() === candidate.email.toLowerCase()));
    if (user) {
      db.updateDoc('users', user._firestoreDocId || user.id || user.uid, {
        ...(safeUpdates.fullName && { fullName: safeUpdates.fullName }),
        ...(safeUpdates.email && { email: String(safeUpdates.email).toLowerCase().trim() }),
        ...(safeUpdates.status && { status: safeUpdates.status, accountStatus: safeUpdates.accountStatus }),
      });
    }

    await db.assertFirestoreSynced({ timeoutMs: 8000 });
    db.invalidateCache('candidates');
    db.invalidateCache('users');
    logAudit(req, 'UPDATE_CANDIDATE', 'Candidate Management', `Updated candidate ${candidate.candidateId}`);
    return res.json({ success: true, message: 'Candidate updated successfully', candidate: updated });
  } catch (err) {
    return res.status(err?.status || 500).json({
      success: false,
      code: err?.code || undefined,
      message: err?.message || 'Failed to update candidate',
    });
  }
}

export async function deleteCandidate(req, res) {
  try {
    await db.hydrateCollections([
      'candidates',
      'users',
      'enrollments',
      'examEnrollments',
      'examSchedules',
      'examRegistrations',
      'examAttempts',
      'results',
      'certificates',
      'certificateVerification',
      'payments',
      'invoices',
    ], { force: true });

    const { candidateId } = req.params;
    const rawParam = decodeURIComponent(String(candidateId || '')).trim();
    const candidate = db.findOne(
      'candidates',
      c => c._firestoreDocId === rawParam || c.uid === rawParam || c.id === rawParam || c.candidateId === rawParam
    );
    const fallbackUser = !candidate
      ? db.findOne('users', u => u._firestoreDocId === rawParam || u.uid === rawParam || u.id === rawParam || u.candidateId === rawParam)
      : null;
    if (!candidate && !fallbackUser) {
      return res.status(404).json({ success: false, message: 'Candidate not found' });
    }

    const baseRec = candidate || fallbackUser;
    const candidateUid = baseRec.uid || baseRec.id || baseRec._firestoreDocId;
    const candId = baseRec.candidateId;
    const candEmail = (baseRec.email || '').toLowerCase().trim();

    const matchingUsers = db.find('users', u =>
      (candidateUid && (u.uid === candidateUid || u.id === candidateUid || u._firestoreDocId === candidateUid)) ||
      (u.email && candEmail && u.email.toLowerCase().trim() === candEmail) ||
      (candId && u.candidateId === candId)
    );
    const user = matchingUsers[0] || fallbackUser || null;
    const targetUid = user?.uid || user?.id || candidateUid;

    // 1. Revoke Firebase Auth refresh tokens and delete Firebase Auth user via Admin SDK
    const fbAuth = getAuth();
    if (fbAuth && targetUid) {
      await fbAuth.revokeRefreshTokens(String(targetUid)).catch((e) => console.warn('[DeleteCandidate] revokeRefreshTokens notice:', e.message));
      await fbAuth.deleteUser(String(targetUid)).catch((e) => console.warn('[DeleteCandidate] deleteUser notice:', e.message));
    }
    if (fbAuth && candEmail) {
      await fbAuth.getUserByEmail(candEmail)
        .then(uRec => fbAuth.deleteUser(uRec.uid))
        .catch(() => {});
    }

    if (targetUid) invalidateAuthUserCache(targetUid);
    if (candidateUid) invalidateAuthUserCache(candidateUid);

    // 2. Permanently delete all matching user documents directly from Firestore (single source of truth)
    const userFirestoreDeletes = new Set();
    for (const usr of matchingUsers) {
      if (usr._firestoreDocId) userFirestoreDeletes.add(String(usr._firestoreDocId));
      if (usr.id) userFirestoreDeletes.add(String(usr.id));
      if (usr.uid) userFirestoreDeletes.add(String(usr.uid));
      db.deleteDoc('users', usr._firestoreDocId || usr.id || usr.uid);
    }
    if (targetUid) userFirestoreDeletes.add(String(targetUid));
    await Promise.allSettled(
      Array.from(userFirestoreDeletes).map(docId => deleteDocFromFirestore('users', docId))
    );

    // 3. Delete ALL duplicate/matching candidate profile records directly from Firestore
    const matchingCandidates = db.find('candidates', c =>
      c._firestoreDocId === rawParam ||
      c.id === rawParam ||
      (candidate && (c.id === candidate.id || (candidate._firestoreDocId && c._firestoreDocId === candidate._firestoreDocId))) ||
      (targetUid && (c.uid === targetUid || c.id === targetUid || c._firestoreDocId === targetUid)) ||
      (candEmail && c.email && c.email.toLowerCase().trim() === candEmail)
    );
    const candFirestoreDeletes = new Set();
    for (const mc of matchingCandidates) {
      if (mc._firestoreDocId) candFirestoreDeletes.add(String(mc._firestoreDocId));
      if (mc.id) candFirestoreDeletes.add(String(mc.id));
      if (mc.uid) candFirestoreDeletes.add(String(mc.uid));
      db.deleteDoc('candidates', mc._firestoreDocId || mc.id || mc.uid);
    }
    if (targetUid) candFirestoreDeletes.add(String(targetUid));
    if (candId && !db.find('candidates', c => c.candidateId === candId).length) {
      candFirestoreDeletes.add(String(candId));
    }
    await Promise.allSettled(
      Array.from(candFirestoreDeletes).map(docId => deleteDocFromFirestore('candidates', docId))
    );

    // Direct Firestore sweep across candidates & users to ensure no shadow doc with mismatched IDs/casing survives
    const fsDb = getFirestore();
    if (fsDb) {
      const sweepQueries = [];
      for (const colName of ['candidates', 'users']) {
        if (targetUid) sweepQueries.push(fsDb.collection(colName).where('uid', '==', String(targetUid)).get());
        if (candEmail) sweepQueries.push(fsDb.collection(colName).where('email', '==', candEmail).get());
        if (baseRec.email && baseRec.email.trim() !== candEmail) {
          sweepQueries.push(fsDb.collection(colName).where('email', '==', baseRec.email.trim()).get());
        }
        if (candId) {
          sweepQueries.push(fsDb.collection(colName).where('candidateId', '==', candId).get());
        }
      }
      const sweepSnaps = await Promise.allSettled(sweepQueries);
      const extraDeletes = [];
      for (const s of sweepSnaps) {
        if (s.status === 'fulfilled' && s.value && !s.value.empty) {
          for (const d of s.value.docs) {
            const dData = d.data() || {};
            const dEmail = String(dData.email || '').trim().toLowerCase();
            const dUid = String(dData.uid || '');
            const matchesSamePerson =
              (targetUid && dUid === String(targetUid)) ||
              (candEmail && dEmail === candEmail) ||
              (!dUid && !dEmail);
            if (matchesSamePerson) {
              extraDeletes.push(deleteDocFromFirestore(d.ref.parent.id, d.id));
            }
          }
        }
      }
      if (extraDeletes.length > 0) {
        const resDeletes = await Promise.allSettled(extraDeletes);
        const failedDel = resDeletes.find(
          r => r.status === 'rejected' || (r.status === 'fulfilled' && (r.value === false || r.value?.ok === false))
        );
        if (failedDel && process.env.NODE_ENV !== 'test') {
          throw new Error('Failed to permanently remove candidate/user document from Firestore.');
        }
      }
    }

    // Write deletedAccounts tombstone so stale client auth tokens or webhook retries can never resurrect this deleted account
    const tombstoneId = String(targetUid || candidateUid || candEmail.replace(/[^a-z0-9]/g, '_'));
    const deletedRecord = {
      id: tombstoneId,
      uid: targetUid || candidateUid || tombstoneId,
      email: candEmail || '',
      candidateId: candId || '',
      fullName: baseRec.fullName || '',
      deletedAt: new Date().toISOString(),
      deletedBy: req.user?.email || 'admin@aiicqb.org',
      reason: 'Deleted by administrator',
    };
    db.setDoc('deletedAccounts', tombstoneId, deletedRecord);

    const isThisCandidate = (item) => matchesCandidateEnrollment(item, targetUid, candId, candEmail);

    const cascadeCollections = ['enrollments', 'examEnrollments', 'examSchedules', 'examRegistrations', 'examAttempts', 'results', 'certificates', 'certificateVerification', 'payments', 'invoices'];
    const fsDeletes = [];
    for (const col of cascadeCollections) {
      const items = (db.getCollection(col) || []).filter(isThisCandidate);
      for (const item of items) {
        if (col === 'payments') {
          const idempKeys = [item.razorpayPaymentId, item.razorpay_payment_id, item.razorpayOrderId, item.razorpay_order_id, item.paymentId, item.id]
            .filter(Boolean)
            .map(v => String(v).replace(/[^a-zA-Z0-9_-]/g, '_'));
          for (const ik of new Set(idempKeys)) {
            db.setDoc('paymentIdempotency', `deleted_${ik}`, {
              id: `deleted_${ik}`,
              key: ik,
              paymentId: item.paymentId || item.id,
              deletedAt: new Date().toISOString(),
              deletedBy: req.user?.email || 'admin@aiicqb.org',
            });
          }
        }
        const docId = item._firestoreDocId || item.id || item.attemptId || item.certificateId || item.paymentId || item.scheduleId;
        if (docId) {
          db.deleteDoc(col, docId);
          fsDeletes.push(deleteDocFromFirestore(col, String(docId)));
          if (item.id && String(item.id) !== String(docId)) {
            fsDeletes.push(deleteDocFromFirestore(col, String(item.id)));
          }
        }
      }
    }
    await Promise.allSettled(fsDeletes);
    db.invalidateCache('candidates');
    db.invalidateCache('users');
    for (const col of cascadeCollections) {
      db.invalidateCache(col);
    }
    await db.assertFirestoreSynced({ timeoutMs: 8000 });

    logAudit(req, 'DELETE_CANDIDATE', 'Candidate Management', `Deleted candidate ${baseRec.candidateId || candId || targetUid} (${baseRec.fullName || candEmail}) from Firestore and revoked all active sessions`);
    return res.json({ success: true, message: 'Candidate account deleted permanently from Firestore and all active sessions revoked.' });
  } catch (err) {
    console.error('[Admin] deleteCandidate error:', err);
    return res.status(err?.status || 500).json({ success: false, message: err?.message || 'Failed to delete candidate' });
  }
}

export async function deactivateCandidate(req, res) {
  try {
    await db.hydrateCollections(['candidates', 'users'], { force: true });
    const { candidateId } = req.params;
    const candidate = db.findOne('candidates', c => c.candidateId === candidateId || c.id === candidateId || c.uid === candidateId);
    if (!candidate) {
      return res.status(404).json({ success: false, message: 'Candidate not found' });
    }

    const nowIso = new Date().toISOString();
    const user = db.findOne('users', u => u.uid === candidate.uid || (u.email && candidate.email && u.email.toLowerCase() === candidate.email.toLowerCase()));
    const targetUid = user?.uid || candidate.uid;

    const fbAuth = getAuth();
    if (fbAuth && targetUid) {
      await fbAuth.revokeRefreshTokens(String(targetUid)).catch(() => {});
      await fbAuth.updateUser(String(targetUid), { disabled: true }).catch(() => {});
    }

    const updatedCand = db.updateDoc('candidates', candidate.id || candidate.uid, {
      status: 'Suspended',
      accountStatus: 'suspended',
      updatedAt: nowIso,
    });
    if (updatedCand) await syncDocToFirestore('candidates', String(updatedCand.id || updatedCand.uid), updatedCand).catch(() => {});

    if (user) {
      const updatedUser = db.updateDoc('users', user.id || user.uid, {
        status: 'Suspended',
        accountStatus: 'suspended',
        activeSessionId: null,
        activeDeviceId: null,
        activeDeviceInfo: null,
        sessionRevokedAt: nowIso,
        deactivatedAt: nowIso,
        updatedAt: nowIso,
      });
      invalidateAuthUserCache(targetUid);
      if (updatedUser) await syncDocToFirestore('users', String(updatedUser.uid || updatedUser.id), updatedUser).catch(() => {});
    }

    await db.assertFirestoreSynced();
    logAudit(req, 'DEACTIVATE_CANDIDATE', 'Candidate Management', `Deactivated candidate ${candidate.candidateId} and revoked sessions`);
    return res.json({ success: true, message: 'Candidate deactivated and logged out from all devices.', candidate: updatedCand });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to deactivate candidate' });
  }
}

export async function activateCandidate(req, res) {
  try {
    await db.hydrateCollections(['candidates', 'users'], { force: true });
    const { candidateId } = req.params;
    const candidate = db.findOne('candidates', c => c.candidateId === candidateId || c.id === candidateId || c.uid === candidateId);
    if (!candidate) {
      return res.status(404).json({ success: false, message: 'Candidate not found' });
    }

    const nowIso = new Date().toISOString();
    const user = db.findOne('users', u => u.uid === candidate.uid || (u.email && candidate.email && u.email.toLowerCase() === candidate.email.toLowerCase()));
    const targetUid = user?.uid || candidate.uid;

    const fbAuth = getAuth();
    if (fbAuth && targetUid) {
      await fbAuth.updateUser(String(targetUid), { disabled: false }).catch(() => {});
    }

    const updatedCand = db.updateDoc('candidates', candidate.id || candidate.uid, {
      status: 'Active',
      accountStatus: 'active',
      updatedAt: nowIso,
    });
    if (updatedCand) await syncDocToFirestore('candidates', String(updatedCand.id || updatedCand.uid), updatedCand).catch(() => {});

    if (user) {
      const updatedUser = db.updateDoc('users', user.id || user.uid, {
        status: 'Active',
        accountStatus: 'active',
        deactivatedAt: null,
        updatedAt: nowIso,
      });
      invalidateAuthUserCache(targetUid);
      if (updatedUser) await syncDocToFirestore('users', String(updatedUser.uid || updatedUser.id), updatedUser).catch(() => {});
    }

    await db.assertFirestoreSynced();
    logAudit(req, 'ACTIVATE_CANDIDATE', 'Candidate Management', `Reactivated candidate ${candidate.candidateId}`);
    return res.json({ success: true, message: 'Candidate account reactivated.', candidate: updatedCand });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to reactivate candidate' });
  }
}

export async function revokeCandidateSessions(req, res) {
  try {
    await db.hydrateCollections(['candidates', 'users'], { force: true });
    const { candidateId } = req.params;
    const candidate = db.findOne('candidates', c => c.candidateId === candidateId || c.id === candidateId || c.uid === candidateId);
    if (!candidate) {
      return res.status(404).json({ success: false, message: 'Candidate not found' });
    }

    const nowIso = new Date().toISOString();
    const user = db.findOne('users', u => u.uid === candidate.uid || (u.email && candidate.email && u.email.toLowerCase() === candidate.email.toLowerCase()));
    const targetUid = user?.uid || candidate.uid;

    const fbAuth = getAuth();
    if (fbAuth && targetUid) {
      await fbAuth.revokeRefreshTokens(String(targetUid)).catch(() => {});
    }

    if (user) {
      const updatedUser = db.updateDoc('users', user.id || user.uid, {
        activeSessionId: null,
        activeDeviceId: null,
        activeDeviceInfo: null,
        sessionRevokedAt: nowIso,
        updatedAt: nowIso,
      });
      invalidateAuthUserCache(targetUid);
      if (updatedUser) await syncDocToFirestore('users', String(updatedUser.uid || updatedUser.id), updatedUser).catch(() => {});
    }

    await db.assertFirestoreSynced();
    logAudit(req, 'REVOKE_CANDIDATE_SESSIONS', 'Candidate Management', `Revoked active sessions for ${candidate.candidateId}`);
    return res.json({ success: true, message: 'All active sessions revoked for candidate.' });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to revoke candidate sessions' });
  }
}

export async function getCandidateDetails(req, res) {
  try {
    await db.hydrateCollections([
      'candidates',
      'users',
      'enrollments',
      'examEnrollments',
      'examSchedules',
      'payments',
      'invoices',
      'examAttempts',
      'results',
      'certificates',
    ]);
    const { candidateId } = req.params;
    const candidate = db.findOne('candidates', c => c.candidateId === candidateId || c.uid === candidateId || c.id === candidateId);
    if (!candidate) {
      return res.status(404).json({ success: false, message: 'Candidate not found' });
    }

    const user = db.findOne('users', u => u.uid === candidate.uid || (u.email && candidate.email && u.email.toLowerCase() === candidate.email.toLowerCase()));
    const belongs = (rec) => matchesCandidateEnrollment(rec, candidate.uid || user?.uid, candidate.candidateId, candidate.email);

    // Never expose unpaid/pending/failed payment docs inside Enrollment History or Enrollments
    const enrollments = (db.getCollection('enrollments') || []).filter(r => belongs(r) && isVerifiedPaidEnrollmentRecord(r));
    const examEnrollments = (db.getCollection('examEnrollments') || []).filter(r => belongs(r) && isVerifiedPaidEnrollmentRecord(r));
    const examSchedules = (db.getCollection('examSchedules') || []).filter(r => belongs(r) && isVerifiedPaidEnrollmentRecord(r));
    const payments = (db.getCollection('payments') || []).filter(belongs);
    const invoices = (db.getCollection('invoices') || []).filter(belongs);
    const examAttempts = (db.getCollection('examAttempts') || []).filter(belongs);
    const results = (db.getCollection('results') || []).filter(belongs);
    const certificates = (db.getCollection('certificates') || []).filter(belongs);

    return res.json({
      success: true,
      candidate: {
        ...candidate,
        accountStatus: user?.status || candidate.status || 'Active',
        lastLoginAt: user?.lastLoginAt || candidate.lastLoginAt || null,
      },
      userSession: {
        isActive: Boolean(user?.activeSessionId),
        activeSessionId: user?.activeSessionId || null,
        activeDeviceInfo: user?.activeDeviceInfo || null,
        activeSessionAt: user?.activeSessionAt || null,
        lastLoginAt: user?.lastLoginAt || null,
        accountStatus: user?.status || candidate.status || 'Active',
      },
      enrollments,
      examEnrollments,
      examSchedules,
      payments,
      invoices,
      examAttempts,
      results,
      certificates,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to fetch candidate details' });
  }
}

export async function getPartners(req, res) {
  try {
    await db.hydrateCollection('trainingPartners');
    const partners = db.getCollection('trainingPartners');
    return res.json({ success: true, count: partners.length, partners });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to fetch partners' });
  }
}

export async function addPartner(req, res) {
  try {
    await db.hydrateCollection('trainingPartners', { force: true });
    const {
      name,
      location,
      country,
      programsCount,
      status = 'Active',
      contactEmail = '',
      contactPerson = '',
      contactPhone = '',
      website = '',
    } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({ success: false, message: 'Partner name is required' });
    }

    const existingList = db.getCollection('trainingPartners');
    const cleanName = name.trim();
    const dup = existingList.find(p => p.name && p.name.trim().toLowerCase() === cleanName.toLowerCase());
    if (dup) {
      return res.status(409).json({ success: false, message: `Training partner "${cleanName}" already exists.` });
    }

    const maxNum = existingList.reduce((max, p) => {
      const m = String(p.partnerId || '').match(/(\d+)$/);
      const num = m ? parseInt(m[1], 10) : 0;
      return num > max ? num : max;
    }, 1000);
    const partnerId = req.body.partnerId || `TP${maxNum + 1}`;
    const ts = Date.now();
    const rand = Math.random().toString(36).slice(2, 6);

    const newPartner = {
      id: `part_${ts}_${rand}`,
      partnerId,
      name: cleanName,
      location: location || '',
      country: country || '',
      programsCount: Number(programsCount) || 0,
      status,
      contactEmail,
      contactPerson,
      contactPhone,
      website,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    try {
      db.addDoc('trainingPartners', newPartner);
      await db.assertFirestoreSynced();
    } catch (syncErr) {
      db.rollbackDoc('trainingPartners', newPartner.id);
      throw syncErr;
    }
    logAudit(req, 'ADD_PARTNER', 'Training Partner Management', `Added partner: ${newPartner.name} (${partnerId})`);

    return res.status(201).json({ success: true, message: 'Partner registered successfully', partner: newPartner });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to add partner' });
  }
}

export async function updatePartner(req, res) {
  try {
    await db.hydrateCollection('trainingPartners', { force: true });
    const { id } = req.params;
    const partner = db.findOne('trainingPartners', p => p._firestoreDocId === id || p.id === id || p.partnerId === id);
    if (!partner) {
      return res.status(404).json({ success: false, message: 'Training partner not found' });
    }

    const safeUpdates = { ...req.body };
    delete safeUpdates.id;
    delete safeUpdates._id;
    delete safeUpdates.createdAt;

    const updated = db.updateDoc('trainingPartners', partner._firestoreDocId || partner.id, {
      ...safeUpdates,
      programsCount: safeUpdates.programsCount !== undefined ? Number(safeUpdates.programsCount) : partner.programsCount,
      updatedAt: new Date().toISOString(),
    });
    await db.assertFirestoreSynced();
    logAudit(req, 'UPDATE_PARTNER', 'Training Partner Management', `Updated partner: ${partner.partnerId}`);
    return res.json({ success: true, message: 'Partner updated successfully', partner: updated });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to update partner' });
  }
}

export async function deletePartner(req, res) {
  try {
    await db.hydrateCollection('trainingPartners', { force: true });
    const { id } = req.params;
    const partner = db.findOne('trainingPartners', p => p._firestoreDocId === id || p.id === id || p.partnerId === id);
    if (!partner) {
      return res.status(404).json({ success: false, message: 'Training partner not found' });
    }

    db.deleteDoc('trainingPartners', partner._firestoreDocId || partner.id);
    db.invalidateCache('trainingPartners');
    await db.assertFirestoreSynced();
    logAudit(req, 'DELETE_PARTNER', 'Training Partner Management', `Deleted partner: ${partner.partnerId}`);
    return res.json({ success: true, message: 'Partner deleted successfully' });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to delete partner' });
  }
}

export async function getMemberships(req, res) {
  try {
    await db.hydrateCollection('memberships');
    const memberships = db.getCollection('memberships');
    return res.json({ success: true, count: memberships.length, memberships });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to fetch memberships' });
  }
}

export async function addMembership(req, res) {
  try {
    await db.hydrateCollection('memberships', { force: true });
    const {
      name,
      organization,
      type = 'Organization',
      plan = 'Professional',
      validTill,
      status = 'Active',
      email = '',
      phone = '',
      country = 'India',
    } = req.body;

    if (!name && !organization) {
      return res.status(400).json({ success: false, message: 'Member name or organization is required' });
    }

    const existingList = db.getCollection('memberships');
    const cleanName = (name || organization).trim();
    const dup = existingList.find(m => m.name && m.name.trim().toLowerCase() === cleanName.toLowerCase() && (!email || (m.email || '').toLowerCase() === email.toLowerCase().trim()));
    if (dup) {
      return res.status(409).json({ success: false, message: `Membership for "${cleanName}" already exists.` });
    }

    const maxNum = existingList.reduce((max, m) => {
      const match = String(m.memberId || '').match(/(\d+)$/);
      const num = match ? parseInt(match[1], 10) : 0;
      return num > max ? num : max;
    }, 1000);
    const memberId = req.body.memberId || `MEM${maxNum + 1}`;
    const ts = Date.now();
    const rand = Math.random().toString(36).slice(2, 6);

    const newMember = {
      id: `mem_${ts}_${rand}`,
      memberId,
      name: cleanName,
      organization: (organization || name).trim(),
      type,
      plan,
      validTill: validTill || '',
      status,
      email,
      phone,
      country,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    try {
      db.addDoc('memberships', newMember);
      await db.assertFirestoreSynced();
    } catch (syncErr) {
      db.rollbackDoc('memberships', newMember.id);
      throw syncErr;
    }
    logAudit(req, 'ADD_MEMBERSHIP', 'Membership Management', `Created membership: ${memberId} - ${newMember.name}`);

    return res.status(201).json({ success: true, message: 'Membership registered successfully', member: newMember });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to create membership' });
  }
}

export async function updateMembership(req, res) {
  try {
    await db.hydrateCollection('memberships', { force: true });
    const { id } = req.params;
    const member = db.findOne('memberships', m => m._firestoreDocId === id || m.id === id || m.memberId === id);
    if (!member) {
      return res.status(404).json({ success: false, message: 'Membership not found' });
    }

    const safeUpdates = { ...req.body };
    delete safeUpdates.id;
    delete safeUpdates._id;
    delete safeUpdates.createdAt;

    const updated = db.updateDoc('memberships', member._firestoreDocId || member.id, {
      ...safeUpdates,
      updatedAt: new Date().toISOString(),
    });
    await db.assertFirestoreSynced();
    logAudit(req, 'UPDATE_MEMBERSHIP', 'Membership Management', `Updated membership: ${member.memberId}`);
    return res.json({ success: true, message: 'Membership updated successfully', member: updated });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to update membership' });
  }
}

export async function deleteMembership(req, res) {
  try {
    await db.hydrateCollection('memberships', { force: true });
    const { id } = req.params;
    const member = db.findOne('memberships', m => m._firestoreDocId === id || m.id === id || m.memberId === id);
    if (!member) {
      return res.status(404).json({ success: false, message: 'Membership not found' });
    }

    db.deleteDoc('memberships', member._firestoreDocId || member.id);
    db.invalidateCache('memberships');
    await db.assertFirestoreSynced();
    logAudit(req, 'DELETE_MEMBERSHIP', 'Membership Management', `Deleted membership: ${member.memberId}`);
    return res.json({ success: true, message: 'Membership deleted successfully' });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to delete membership' });
  }
}

export async function getLMSCourses(req, res) {
  try {
    await db.hydrateCollection('learningMaterials');
    const courses = db.getCollection('learningMaterials');
    return res.json({ success: true, count: courses.length, courses });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to fetch LMS courses' });
  }
}

export async function addLMSCourse(req, res) {
  try {
    await db.hydrateCollection('learningMaterials', { force: true });
    const { courseCode, title, domain, type = 'Course', status = 'Active', description, modulesCount = 6 } = req.body;
    if (!title || !title.trim()) {
      return res.status(400).json({ success: false, message: 'Course title is required' });
    }
    const cleanTitle = title.trim();
    const existingList = db.getCollection('learningMaterials');
    const dup = existingList.find(c => c.title && c.title.trim().toLowerCase() === cleanTitle.toLowerCase());
    if (dup) {
      return res.status(409).json({ success: false, message: `Course "${cleanTitle}" already exists.` });
    }

    const ts = Date.now();
    const rand = Math.random().toString(36).slice(2, 6);
    const newCourse = {
      id: `lms_${ts}_${rand}`,
      courseCode: (courseCode || `LMS-${ts.toString().slice(-4)}`).trim(),
      title: cleanTitle,
      domain: domain || 'AI & Machine Learning',
      type,
      status,
      description: description || '',
      modulesCount: Number(modulesCount) || 0,
      createdAt: new Date().toISOString(),
    };

    try {
      db.addDoc('learningMaterials', newCourse);
      await db.assertFirestoreSynced();
    } catch (syncErr) {
      db.rollbackDoc('learningMaterials', newCourse.id);
      throw syncErr;
    }
    logAudit(req, 'ADD_COURSE', 'Content & Learning Management (LMS)', `Created content: ${newCourse.title}`);

    return res.status(201).json({ success: true, message: 'Learning content added', course: newCourse });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to add content' });
  }
}

export async function updateLMSCourse(req, res) {
  try {
    await db.hydrateCollection('learningMaterials', { force: true });
    const { id } = req.params;
    const course = db.findOne('learningMaterials', c => c._firestoreDocId === id || c.id === id || c.courseCode === id);
    if (!course) {
      return res.status(404).json({ success: false, message: 'Course content not found' });
    }

    const safeUpdates = { ...req.body };
    delete safeUpdates.id;
    delete safeUpdates._id;
    delete safeUpdates.createdAt;

    const updated = db.updateDoc('learningMaterials', course._firestoreDocId || course.id, {
      ...safeUpdates,
      updatedAt: new Date().toISOString(),
    });
    await db.assertFirestoreSynced();
    logAudit(req, 'UPDATE_COURSE', 'Content & Learning Management (LMS)', `Updated course: ${course.courseCode}`);
    return res.json({ success: true, message: 'Course updated successfully', course: updated });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to update course' });
  }
}

export async function deleteLMSCourse(req, res) {
  try {
    await db.hydrateCollection('learningMaterials', { force: true });
    const { id } = req.params;
    const course = db.findOne('learningMaterials', c => c._firestoreDocId === id || c.id === id || c.courseCode === id);
    if (!course) {
      return res.status(404).json({ success: false, message: 'Course content not found' });
    }

    db.deleteDoc('learningMaterials', course._firestoreDocId || course.id);
    db.invalidateCache('learningMaterials');
    await db.assertFirestoreSynced();
    logAudit(req, 'DELETE_COURSE', 'Content & Learning Management (LMS)', `Deleted course: ${course.courseCode}`);
    return res.json({ success: true, message: 'Course deleted successfully' });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to delete course' });
  }
}

export async function getAnnouncements(req, res) {
  try {
    await db.hydrateCollection('announcements');
    const announcements = db.getCollection('announcements');
    return res.json({ success: true, count: announcements.length, announcements });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to fetch announcements' });
  }
}

export async function createAnnouncement(req, res) {
  try {
    await db.hydrateCollection('announcements', { force: true });
    const { title, audience = 'All', content, status = 'Published' } = req.body;
    if (!title || !title.trim()) {
      return res.status(400).json({ success: false, message: 'Announcement title is required' });
    }

    const ts = Date.now();
    const rand = Math.random().toString(36).slice(2, 6);
    const newAnnouncement = {
      id: `ann_${ts}_${rand}`,
      title: title.trim(),
      audience,
      content: content || '',
      status,
      scheduledDate: new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
      createdAt: new Date().toISOString(),
    };

    try {
      db.addDoc('announcements', newAnnouncement);
      await db.assertFirestoreSynced();
    } catch (syncErr) {
      db.rollbackDoc('announcements', newAnnouncement.id);
      throw syncErr;
    }
    logAudit(req, 'CREATE_ANNOUNCEMENT', 'Communication & Announcements', `Announcement created: ${newAnnouncement.title}`);

    return res.status(201).json({ success: true, message: 'Announcement created', announcement: newAnnouncement });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to create announcement' });
  }
}

export async function updateAnnouncement(req, res) {
  try {
    await db.hydrateCollection('announcements', { force: true });
    const { id } = req.params;
    const ann = db.findOne('announcements', a => a._firestoreDocId === id || a.id === id);
    if (!ann) {
      return res.status(404).json({ success: false, message: 'Announcement not found' });
    }

    const safeUpdates = { ...req.body };
    delete safeUpdates.id;
    delete safeUpdates._id;
    delete safeUpdates.createdAt;

    const updated = db.updateDoc('announcements', ann._firestoreDocId || ann.id, {
      ...safeUpdates,
      updatedAt: new Date().toISOString(),
    });
    await db.assertFirestoreSynced();
    logAudit(req, 'UPDATE_ANNOUNCEMENT', 'Communication & Announcements', `Updated announcement: ${ann.title}`);
    return res.json({ success: true, message: 'Announcement updated successfully', announcement: updated });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to update announcement' });
  }
}

export async function deleteAnnouncement(req, res) {
  try {
    await db.hydrateCollection('announcements', { force: true });
    const { id } = req.params;
    const ann = db.findOne('announcements', a => a._firestoreDocId === id || a.id === id);
    if (!ann) {
      return res.status(404).json({ success: false, message: 'Announcement not found' });
    }

    db.deleteDoc('announcements', ann._firestoreDocId || ann.id);
    db.invalidateCache('announcements');
    await db.assertFirestoreSynced();
    logAudit(req, 'DELETE_ANNOUNCEMENT', 'Communication & Announcements', `Deleted announcement: ${ann.title}`);
    return res.json({ success: true, message: 'Announcement deleted successfully' });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to delete announcement' });
  }
}

export async function getAuditLogs(req, res) {
  try {
    await db.hydrateCollection('auditLogs');
    const logs = db.getCollection('auditLogs');
    return res.json({ success: true, count: logs.length, logs: logs.slice(-100).reverse() });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to fetch audit logs' });
  }
}

export async function getSystemSettings(req, res) {
  try {
    await db.hydrateCollection('systemSettings');
    const settings =
      db.findOne('systemSettings', s => s.id === 'general' || s.key === 'general') ||
      db.findOne('systemSettings', s => Boolean(s.boardName || s.supportEmail)) ||
      {};
    return res.json({ success: true, settings });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to fetch settings' });
  }
}

export async function updateSystemSettings(req, res) {
  try {
    await db.hydrateCollections(['systemSettings', 'certificates'], { force: true });
    const {
      ceoName,
      ceoTitle,
      ceoSignature,
      directorName,
      directorTitle,
      directorSignature,
      boardName,
      supportEmail,
      razorpayKeyId,
      razorpayKeySecret,
    } = req.body;
    let settings = db.findOne('systemSettings', s => s.id === 'general');
    const updates = {
      ...(ceoName && { ceoName }),
      ...(ceoTitle && { ceoTitle }),
      ...(ceoSignature && { ceoSignature }),
      ...(directorName && { directorName }),
      ...(directorTitle && { directorTitle }),
      ...(directorSignature && { directorSignature }),
      ...(boardName && { boardName }),
      ...(supportEmail && { supportEmail }),
      ...(razorpayKeyId && { razorpayKeyId }),
      ...(razorpayKeySecret && { razorpayKeySecret }),
      updatedAt: new Date().toISOString(),
    };

    if (settings) {
      settings = db.updateDoc('systemSettings', settings.id, updates);
    } else {
      settings = db.addDoc('systemSettings', { id: 'general', ...updates });
    }
    await db.flushFirestoreWrites();

    // Also update existing certificates if requested
    if (ceoName || directorName) {
      const allCerts = db.getCollection('certificates');
      allCerts.forEach(cert => {
        db.updateDoc('certificates', cert.id, {
          issuer: {
            ...cert.issuer,
            ...(ceoName && { ceo: ceoName }),
            ...(directorName && { director: directorName }),
          }
        });
      });
    }

    db.addDoc('auditLogs', {
      id: `log_${Date.now()}`,
      adminEmail: req.user?.email || 'admin@aiicqb.org',
      action: 'UPDATE_SYSTEM_SETTINGS',
      details: `Updated system settings: CEO Name -> ${ceoName || 'unchanged'}`,
      timestamp: new Date().toISOString(),
    });
    await db.assertFirestoreSynced();

    return res.json({ success: true, message: 'Settings updated successfully', settings });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to update settings' });
  }
}

export async function getFirebaseStatusEndpoint(req, res) {
  try {
    const status = getFirebaseStatus();
    return res.json({ success: true, status });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

export async function testFirebaseEndpoint(req, res) {
  try {
    const result = await testFirebaseConnection();
    return res.json({ success: true, result });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

export async function syncFirebaseEndpoint(req, res) {
  try {
    const syncResults = await db.syncAllToFirestore();
    logAudit(req.user?.email || 'admin@aiicqb.org', 'FIREBASE_FULL_SYNC', 'Initiated manual full dynamic synchronization to Firebase Cloud Firestore');
    return res.json({ success: true, message: 'All collections synchronized to Firebase Firestore', syncResults });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

export async function updateFirebaseConfigEndpoint(req, res) {
  try {
    const { projectId, clientEmail, privateKey, serviceAccountJson } = req.body;
    const { status } = initFirebase({ projectId, clientEmail, privateKey, serviceAccountJson });

    const settingsList = db.getCollection('systemSettings');
    let settings = settingsList[0] || {};
    db.setDoc('systemSettings', settings.id || 'general', {
      ...settings,
      firebaseProjectId: status.projectId || projectId,
      firebaseClientEmail: status.clientEmail || clientEmail,
      firebaseStatus: status.isConnected ? 'Connected & Synchronized' : 'Standby / Local Fallback',
    });

    logAudit(req.user?.email || 'admin@aiicqb.org', 'FIREBASE_CONFIG_UPDATE', `Updated Firebase project configuration: ${status.projectId || projectId}`);
    return res.json({ success: true, message: 'Firebase configuration updated and reloaded', status });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

export async function getFirebaseCollectionsEndpoint(req, res) {
  try {
    const collections = [
      { name: 'candidates', label: 'Candidates', icon: 'Users' },
      { name: 'certifications', label: 'Certifications', icon: 'Award' },
      { name: 'certificates', label: 'Certificates', icon: 'FileCheck' },
      { name: 'exams', label: 'Examinations', icon: 'BookOpen' },
      { name: 'examEnrollments', label: 'Exam Enrollments', icon: 'ClipboardCheck' },
      { name: 'payments', label: 'Finance & Payments', icon: 'CreditCard' },
      { name: 'users', label: 'User Accounts', icon: 'ShieldCheck' },
      { name: 'trainingPartners', label: 'Training Partners', icon: 'Building' },
      { name: 'auditLogs', label: 'Audit Logs', icon: 'FileText' },
    ];

    await db.hydrateCollections(collections.map(c => c.name), { maxAgeMs: 5000 });
    const status = getFirebaseStatus();
    const stats = collections.map(c => {
      const docs = db.getCollection(c.name) || [];
      return {
        name: c.name,
        label: c.label,
        icon: c.icon,
        totalCount: docs.length,
        syncedToFirestore: status.isConnected,
        lastUpdated: docs.length > 0 ? docs[docs.length - 1].updatedAt || docs[docs.length - 1].createdAt || null : null,
      };
    });

    return res.json({
      success: true,
      collections: stats,
      status,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

export async function syncFirebaseSingleCollectionEndpoint(req, res) {
  try {
    const { name } = req.params;
    const docs = await db.hydrateCollection(name, { force: true });
    db.notifyCollectionChange?.(name, 'reconcile');
    logAudit(req.user?.email || 'admin@aiicqb.org', 'FIREBASE_COLLECTION_SYNC', `Reconciled live collection ${name} (${docs.length} records) directly from Firestore`);
    return res.json({ success: true, collection: name, count: docs.length, result: { success: true, count: docs.length, reconciledFromFirestore: true } });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

export async function getFirebaseCollectionDataEndpoint(req, res) {
  try {
    const { name } = req.params;
    const status = getFirebaseStatus();
    if (status.isConnected) {
      const liveDocs = await fetchCollectionFromFirestore(name, null, { strict: false, timeoutMs: 9000 });
      const cleaned = liveDocs.map(({ syncedToFirestoreAt, ...rest }) => rest);
      return res.json({ success: true, collection: name, source: 'firestore', count: cleaned.length, data: cleaned.slice(-50).reverse() });
    }
    const docs = db.getCollection(name) || [];
    return res.json({ success: true, collection: name, source: 'local', count: docs.length, data: docs.slice(-50).reverse() });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

export async function getReportsAnalyticsEndpoint(req, res) {
  try {
    await db.hydrateCollections([
      'candidates',
      'users',
      'exams',
      'examAttempts',
      'results',
      'certificates',
      'trainingPartners',
      'enrollments',
      'payments',
    ], { strict: true });
    const rawCandidates = db.getCollection('candidates') || [];
    const rawUsers = db.getCollection('users') || [];
    const candidates = buildActiveCandidatesRoster(rawCandidates, rawUsers);
    const users = rawUsers.filter(u => !isRecordTombstoned(u));
    const exams = db.getCollection('exams') || [];
    const examAttempts = db.getCollection('examAttempts') || [];
    const results = db.getCollection('results') || [];
    const certificates = db.getCollection('certificates') || [];
    const trainingPartners = db.getCollection('trainingPartners') || [];
    const enrollments = db.getCollection('enrollments') || [];
    const payments = db.getCollection('payments') || [];

    // Distinct active candidates count strictly from candidates collection
    const totalCandidates = candidates.length;

    // Total examinations
    const totalExams = (exams.length || 0) + (examAttempts.length || 0);

    // Total certificates
    const totalCertificates = certificates.filter(c => c.status === 'Issued' || !c.status).length;

    // Total training partners
    const totalTrainingPartners = trainingPartners.length;

    // Pass / Fail and average pass rate (100% REAL)
    const passedResults = results.filter(r => r.passed === true);
    const failedResults = results.filter(r => r.passed === false);
    const totalResults = passedResults.length + failedResults.length;
    const averagePassRate = totalResults > 0 ? Math.round((passedResults.length / totalResults) * 100) : 0;
    const remediationRate = Math.max(0, 100 - averagePassRate);

    // Dynamic Monthly Performance for the Last 6 Months
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth();

    const monthlyPerformance = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(currentYear, currentMonth - i, 1);
      const mIdx = d.getMonth();
      const yr = d.getFullYear();
      const mName = monthNames[mIdx];

      const monthAttempts = examAttempts.filter(a => {
        const dateStr = a.startedAt || a.completedAt || a.createdAt;
        if (!dateStr) return false;
        const dt = new Date(dateStr);
        return dt.getFullYear() === yr && dt.getMonth() === mIdx;
      });

      const monthResults = results.filter(r => {
        const dateStr = r.completedAt || r.submittedAt || r.createdAt;
        if (!dateStr) return false;
        const dt = new Date(dateStr);
        return dt.getFullYear() === yr && dt.getMonth() === mIdx;
      });

      const mPassed = monthResults.filter(r => r.passed === true).length;
      const mExamined = monthResults.length;
      const mPassRate = mExamined > 0 ? Math.round((mPassed / mExamined) * 100) : 0;

      monthlyPerformance.push({
        month: mName,
        year: yr,
        label: `${mName} ${yr}`,
        attempts: monthAttempts.length,
        resultsCount: mExamined,
        passed: mPassed,
        passRate: mPassRate,
        barHeight: mPassRate,
      });
    }

    // Top Domains Enrollment (100% Dynamic calculated from real data)
    const domainCounts = {};
    const enrollmentSource = enrollments.length > 0 ? enrollments : candidates;
    enrollmentSource.forEach(item => {
      const name = item.certificationName || item.domain;
      if (name) {
        domainCounts[name] = (domainCounts[name] || 0) + 1;
      }
    });

    const totalEnrollmentsCount = Object.values(domainCounts).reduce((a, b) => a + b, 0);
    const domainColors = [
      { bg: 'bg-[#F47716]', text: 'text-[#F47716]' },
      { bg: 'bg-blue-600', text: 'text-blue-600' },
      { bg: 'bg-emerald-600', text: 'text-emerald-600' },
      { bg: 'bg-purple-600', text: 'text-purple-600' },
      { bg: 'bg-indigo-600', text: 'text-indigo-600' },
      { bg: 'bg-amber-600', text: 'text-amber-600' },
    ];

    const topDomains = Object.entries(domainCounts)
      .sort((a, b) => b[1] - a[1])
      .map(([name, count], idx) => {
        const percentage = totalEnrollmentsCount > 0 ? Math.round((count / totalEnrollmentsCount) * 100) : 0;
        const palette = domainColors[idx % domainColors.length];
        return {
          name,
          count,
          percentage,
          color: palette.bg,
          textColor: palette.text,
        };
      });

    return res.json({
      success: true,
      data: {
        totalCandidates,
        totalExams,
        totalCertificates,
        totalTrainingPartners,
        averagePassRate,
        remediationRate,
        totalExamined: totalResults,
        passedCandidates: passedResults.length,
        failedCandidates: failedResults.length,
        monthlyPerformance,
        topDomains,
        totalEnrollmentsCount,
        lastUpdated: new Date().toISOString(),
      },
    });
  } catch (err) {
    console.error('Reports & analytics error:', err);
    return res.status(500).json({ success: false, message: 'Failed to compute reports & analytics' });
  }
}



