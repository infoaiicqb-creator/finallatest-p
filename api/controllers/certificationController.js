import db from '../config/db.js';
import { logAudit } from '../middleware/auth.js';
import { ensureCandidateCertificates } from '../services/certificateService.js';
import {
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
import { reconcilePendingPaymentsForCandidate } from './paymentController.js';
import { resolveOrCreateCanonicalCandidateId, generateNextEnrollmentId } from '../services/candidateIdService.js';

// Dedicated Audit Logger for Certification Management
export function recordCertificationAudit(req, { certificationId, certificationCode, action, previousData = null, updatedData = null }) {
  try {
    const logEntry = {
      logId: `log_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      certificationId: certificationId || '',
      certificationCode: certificationCode || '',
      action,
      previousData,
      updatedData,
      adminId: req.user?.uid || req.user?.id || 'admin',
      adminEmail: req.user?.email || 'admin@aiicqb.org',
      adminName: req.user?.fullName || 'Super Admin',
      timestamp: new Date().toISOString()
    };
    db.addDoc('certification_audit_logs', logEntry);
    logAudit(req, action, 'Certification Management', `${action}: ${certificationCode || certificationId || 'Record'}`);
    return logEntry;
  } catch (e) {
    console.error('Failed to write certification audit log:', e);
  }
}

// Exchange rate helper sourced from Firestore/DB systemSettings
function getExchangeRate() {
  const rateDoc = db.findOne('systemSettings', s => s.key === 'exchangeRate' || s.id === 'exchangeRate') || {};
  const generalDoc = db.findOne('systemSettings', s => s.id === 'general' || s.key === 'general') || {};
  return Number(rateDoc.usdInrRate || generalDoc.exchangeRate) || 85;
}

export async function getCertifications(req, res) {
  try {
    const isAdminView =
      req.query.adminView === 'true' ||
      Boolean(req.user && ['super admin', 'admin'].includes(String(req.user.role || '').toLowerCase()));
    await db.hydrateCollections(
      [
        'certifications',
        'certification_domains',
        'certification_levels',
        'examLevels',
        'systemSettings',
      ]
    );
    const { domain, level, search, status, includeArchived, sortBy, sortOrder } = req.query;
    let allList = db.getCollection('certifications');

    // Calculate dynamic dashboard statistics from real Firestore/JSON records
    const nonDeleted = allList.filter(c => !c.isDeleted && c.status !== 'Archived');
    const archived = allList.filter(c => c.isDeleted === true || c.status === 'Archived');
    const activeCount = nonDeleted.filter(c => (c.status || 'Active').toLowerCase() === 'active').length;
    const inactiveCount = nonDeleted.filter(c => (c.status || '').toLowerCase() === 'inactive').length;
    const domains = db.getCollection('certification_domains');
    const levels = db.getCollection('certification_levels');

    const stats = {
      total: nonDeleted.length,
      active: activeCount,
      inactive: inactiveCount,
      archived: archived.length,
      totalDomains: domains.length,
      totalLevels: levels.length,
      usdExchangeRate: getExchangeRate()
    };

    // Filter by status / archive
    let list = [...allList];
    const isPublicCandidate = req.query.publicOnly === 'true';

    if (isPublicCandidate) {
      list = list.filter(c => !c.isDeleted && (c.status === 'Active' || c.status === 'Published'));
    } else if (status === 'Archived') {
      list = list.filter(c => c.isDeleted === true || c.status === 'Archived');
    } else if (status && status !== 'All') {
      list = list.filter(c => !c.isDeleted && (c.status || 'Active').toLowerCase() === status.toLowerCase());
    } else {
      // Show ALL certifications (both Active and Inactive)
      list = list.filter(c => !c.isDeleted && c.status !== 'Archived');
    }

    if (domain && domain !== 'All') {
      const d = domain.toLowerCase().trim();
      list = list.filter(c => {
        const cd = (c.domain || '').toLowerCase();
        const cs = (c.domainSlug || '').toLowerCase();
        const ci = (c.domainId || '').toLowerCase();
        return cd === d || cs === d || ci === d || cd.includes(d) || d.includes(cd);
      });
    }

    if (level && level !== 'All') {
      const targetLvl = level.toLowerCase().trim();
      const allExamLevelsFilter = db.getCollection('examLevels') || [];
      list = list.filter(c => {
        const certLevelsMatch = allExamLevelsFilter.some(
          el =>
            (el.certificationId === c.id || el.certificationCode === c.code) &&
            (el.levelStatus || 'Active').toLowerCase() === 'active' &&
            (el.levelName || '').toLowerCase().includes(targetLvl)
        );
        if (certLevelsMatch) return true;
        return (c.level || '').toLowerCase().includes(targetLvl) || targetLvl.includes((c.level || '').toLowerCase());
      });
    }

    if (search) {
      const q = search.toLowerCase();
      list = list.filter(
        c =>
          (c.name && c.name.toLowerCase().includes(q)) ||
          (c.code && c.code.toLowerCase().includes(q)) ||
          (c.description && c.description.toLowerCase().includes(q)) ||
          (c.domain && c.domain.toLowerCase().includes(q)) ||
          (c.level && c.level.toLowerCase().includes(q))
      );
    }

    // Sorting
    if (sortBy) {
      const order = sortOrder === 'desc' ? -1 : 1;
      list.sort((a, b) => {
        if (sortBy === 'name') return (a.name || '').localeCompare(b.name || '') * order;
        if (sortBy === 'code') return (a.code || '').localeCompare(b.code || '') * order;
        if (sortBy === 'fee') return ((Number(a.examFee) || 0) - (Number(b.examFee) || 0)) * order;
        if (sortBy === 'createdAt') return (new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime()) * order;
        if (sortBy === 'updatedAt') return (new Date(a.updatedAt || 0).getTime() - new Date(b.updatedAt || 0).getTime()) * order;
        return 0;
      });
    }

    const levelSortRank = (name = '') => {
      const k = normalizeLevelKey(name);
      if (k === 'foundation') return 1;
      if (k === 'professional') return 2;
      if (k === 'expert') return 3;
      return 4;
    };

    const allExamLevels = db.getCollection('examLevels') || [];
    const enrichedList = list.map(cert => {
      const matchingLevels = allExamLevels.filter(
        el =>
          (el.certificationId === cert.id || el.certificationCode === cert.code) &&
          (!isPublicCandidate || (el.levelStatus || 'Active').toLowerCase() === 'active')
      );

      let certLevels = [];
      if (matchingLevels.length > 0) {
        certLevels = matchingLevels
          .map(ml => {
            const feeInr = Number(ml.examFee ?? ml.examFeeINR ?? 0);
            const feeUsd = Number(ml.examFeeUSD ?? 0);
            return {
              id: ml.id,
              levelId: ml.levelId || (ml.levelName?.toLowerCase().includes('foundation') ? 'lvl_fnd' : ml.levelName?.toLowerCase().includes('expert') ? 'lvl_exp' : 'lvl_prf'),
              levelName: ml.levelName,
              levelCode: ml.levelCode || (ml.levelName?.toLowerCase().includes('foundation') ? 'FL' : ml.levelName?.toLowerCase().includes('expert') ? 'EL' : 'PL'),
              examFee: feeInr,
              examFeeINR: feeInr,
              examFeeUSD: feeUsd,
              examDuration: Number(ml.examDuration) || 90,
              totalQuestions: Number(ml.totalQuestions) || 60,
              totalMarks: Number(ml.totalMarks) || 100,
              passingPercentage: Number(ml.passingPercentage) || 50,
              passingThreshold: Number(ml.passingThreshold ?? ml.passingPercentage) || 50,
              allowedAttempts: Number(ml.allowedAttempts) || 1,
              easyPercentage: ml.easyPercentage ?? 30,
              intermediatePercentage: ml.intermediatePercentage ?? 50,
              hardPercentage: ml.hardPercentage ?? 20,
              negativeMarkingEnabled: Boolean(ml.negativeMarkingEnabled),
              negativeMarkingValue: Number(ml.negativeMarkingValue) || 0,
              taxPercentage: Number(ml.taxPercentage) || 0,
              levelStatus: ml.levelStatus || 'Active',
            };
          })
          .sort((a, b) => levelSortRank(a.levelName) - levelSortRank(b.levelName));
      } else if (Array.isArray(cert.levels) && cert.levels.length > 0) {
        certLevels = [...cert.levels].sort((a, b) => levelSortRank(a.levelName) - levelSortRank(b.levelName));
      }

      return {
        ...cert,
        levels: certLevels,
      };
    });

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    return res.json({
      success: true,
      count: enrichedList.length,
      certifications: enrichedList,
      stats
    });
  } catch (err) {
    console.error('getCertifications error:', err);
    return res.status(500).json({ success: false, message: 'Failed to fetch certifications' });
  }
}

export async function getCertificationById(req, res) {
  try {
    await db.hydrateCollections(['certifications', 'syllabi', 'questions', 'examLevels']);
    const { id } = req.params;
    const cert = db.findOne('certifications', c => c.id === id || c.code.toLowerCase() === id.toLowerCase());
    if (!cert) {
      return res.status(404).json({ success: false, message: 'Certification program not found.' });
    }

    const syllabus = db.findOne('syllabi', s => s.certificationId === cert.id);
    const questionsCount = db.find('questions', q => q.certificationId === cert.id).length;
    const matchingLevels = (db.getCollection('examLevels') || []).filter(
      el => el.certificationId === cert.id || el.certificationCode === cert.code
    );
    const enrichedLevels = matchingLevels.length > 0
      ? matchingLevels.map(ml => ({
          id: ml.id,
          levelId: ml.levelId,
          levelName: ml.levelName,
          levelCode: ml.levelCode,
          examFee: Number(ml.examFee ?? ml.examFeeINR ?? 0),
          examFeeINR: Number(ml.examFeeINR ?? ml.examFee ?? 0),
          examFeeUSD: Number(ml.examFeeUSD ?? 0),
          examDuration: Number(ml.examDuration) || 90,
          passingPercentage: Number(ml.passingPercentage) || 50,
          passingThreshold: Number(ml.passingThreshold ?? ml.passingPercentage) || 70,
          levelStatus: ml.levelStatus || 'Active',
        }))
      : (cert.levels || []);

    return res.json({
      success: true,
      certification: {
        ...cert,
        levels: enrichedLevels,
        syllabus: syllabus ? syllabus.modules : cert.syllabus || [],
        questionsCount,
      },
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to fetch certification details' });
  }
}

export async function getCandidateCertificationStatus(req, res) {
  try {
    const uid = req.user?.uid;
    const email = req.user?.email?.toLowerCase();
    const candidateId = req.user?.candidateId;

    // Hydrate from Firestore and reconcile any pending mobile/UPI payments with Razorpay
    await reconcilePendingPaymentsForCandidate(uid, candidateId, email).catch(() => 0);

    // Filter exclusively to verified PAID enrollments (exclude unpaid/pending/failed payment docs)
    let enrollments = db.find('enrollments', e => matchesCandidateEnrollment(e, uid, candidateId, email) && isVerifiedPaidEnrollmentRecord(e));

    // Also check verified successful payments to guarantee candidate access per level
    const successfulPayments = db.find('payments', p =>
      matchesCandidateEnrollment(p, uid, candidateId, email) &&
      (p.payment_status === 'successful' || p.paymentStatus === 'success')
    );

    for (const pay of successfulPayments) {
      const payCertId = pay.certificationId || pay.certification_id;
      const payCertCode = pay.certificationCode;
      const payLevel = canonicalLevelName(pay.certificationLevel || pay.certification_level || pay.levelName || 'Professional Level');
      const alreadyEnrolled = enrollments.some(e =>
        ((payCertId && (e.certificationId === payCertId || e.certification_id === payCertId)) ||
         (payCertCode && e.certificationCode && e.certificationCode.toLowerCase() === payCertCode.toLowerCase())) &&
        matchesRecordLevel(e, payLevel)
      );
      if (!alreadyEnrolled) {
        const cert = db.findOne('certifications', c => c.id === payCertId || c.code === payCertCode);
        const autoEnrId = pay.enrollment_id || await generateNextEnrollmentId();
        const autoEnr = {
          id: autoEnrId,
          enrollmentId: autoEnrId,
          candidateId: candidateId || pay.candidateId,
          candidateUid: uid || pay.candidateUid,
          candidateName: req.user?.fullName || pay.candidateName || 'Candidate',
          candidateEmail: email || pay.candidateEmail,
          certificationId: payCertId || cert?.id,
          examId: getScopedExamId(payCertId || cert?.id, payLevel),
          examCode: getLevelExamCode(payCertCode || cert?.code, payLevel),
          certificationName: pay.certificationName || cert?.name || 'Certification Program',
          certificationLevel: payLevel,
          examLevel: payLevel,
          certificationCode: payCertCode || cert?.code || 'AIICQB-CERT',
          domain: cert?.domain || 'Technology',
          enrollmentDate: pay.paidAt || new Date().toISOString(),
          status: 'PAID',
          paymentId: pay.paymentId || pay.id,
          amount: pay.amount,
          currency: pay.currency,
          createdAt: pay.paidAt || new Date().toISOString(),
        };
        db.addDoc('enrollments', autoEnr);
        enrollments.push(autoEnr);
      }
    }

    const certificates = await ensureCandidateCertificates({
      uid,
      email,
      candidateId,
      fullName: req.user?.fullName,
    });

    const allCandidateSchedules = db.find('examSchedules', s => matchesCandidateEnrollment(s, uid, candidateId, email));

    const passedResults = db.find('results', r =>
      matchesCandidateEnrollment(r, uid, candidateId, email) && r.passed === true
    );
    const passedSchedules = allCandidateSchedules.filter(s =>
      s.passed === true || (s.status === 'completed' && s.certificateNo)
    );

    const normVal = (v) => (v || '').replace(/®/g, '').trim().toLowerCase();
    const recLevelKey = (rec) =>
      normalizeLevelKey(
        rec?.examLevel ||
          rec?.certificationLevel ||
          rec?.certification_level ||
          rec?.levelName ||
          rec?.level ||
          rec?.credentialLevel ||
          rec?.selectedExamLevel ||
          'Professional Level'
      );

    const isAlreadyCompletedLevel = (cId, cCode, lvlName = 'Professional Level') => {
      const nCode = normVal(cCode);
      const lKey = normalizeLevelKey(lvlName);
      return (
        certificates.some(
          c => ((cId && c.certificationId === cId) || (nCode && normVal(c.certificationCode) === nCode)) && recLevelKey(c) === lKey
        ) ||
        passedResults.some(
          r => ((cId && r.certificationId === cId) || (nCode && normVal(r.certificationCode) === nCode)) && recLevelKey(r) === lKey
        ) ||
        passedSchedules.some(
          s => ((cId && s.certificationId === cId) || (nCode && normVal(s.certificationCode) === nCode)) && recLevelKey(s) === lKey
        )
      );
    };

    const schedules = allCandidateSchedules.filter(s =>
      (s.status === 'scheduled' || s.status === 'in-progress') &&
      !isAlreadyCompletedLevel(s.certificationId, s.certificationCode, recLevelKey(s))
    );

    for (const enr of enrollments) {
      const enrLevel = canonicalLevelName(
        enr.certificationLevel || enr.certification_level || enr.examLevel || enr.levelName || 'Professional Level'
      );
      // NEVER auto-schedule an enrollment whose exam level is already completed / passed
      const isEnrCompleted =
        String(enr.status || '').toLowerCase() === 'completed' ||
        String(enr.examStatus || '').toUpperCase() === 'PASSED' ||
        String(enr.examStatus || '').toUpperCase() === 'COMPLETED' ||
        isAlreadyCompletedLevel(enr.certificationId, enr.certificationCode, enrLevel);
      if (isEnrCompleted) continue;

      const scopedEnrExamId = getScopedExamId(enr.certificationId, enrLevel);
      const alreadyScheduled = allCandidateSchedules.some(
        s =>
          (((enr.certificationId && s.certificationId === enr.certificationId) ||
            (enr.certificationCode && normVal(s.certificationCode) === normVal(enr.certificationCode))) &&
            matchesRecordLevel(s, enrLevel)) ||
          (scopedEnrExamId && s.examId === scopedEnrExamId)
      );

      if (!alreadyScheduled) {
        const cert = db.findOne('certifications', c => c.id === enr.certificationId || c.code === enr.certificationCode);
        const examDate = new Date();
        examDate.setDate(examDate.getDate() + 7);
        const day = String(examDate.getDate()).padStart(2, '0');
        const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        const monthYear = `${monthNames[examDate.getMonth()]} ${examDate.getFullYear()}`;
        const cId = enr.certificationId || cert?.id;
        const cCode = enr.certificationCode || cert?.code || 'AIICQB-CERT';

        const autoSchedule = {
          id: `sch_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
          scheduleId: `sch_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
          candidateUid: uid || enr.candidateUid,
          candidateEmail: email || enr.candidateEmail,
          candidateId: candidateId || enr.candidateId || null,
          candidateName: req.user?.fullName || enr.candidateName || 'Candidate',
          certificationId: cId,
          certificationName: enr.certificationName || cert?.name || 'Certification Exam',
          certificationCode: cCode,
          certificationLevel: enrLevel,
          level: enrLevel,
          examLevel: enrLevel,
          examId: getScopedExamId(cId, enrLevel),
          examName: enr.certificationName || cert?.name || 'Certification Exam',
          examCode: getLevelExamCode(cCode, enrLevel),
          scheduledDate: examDate.toISOString().split('T')[0],
          scheduledDateDay: day,
          scheduledDateMonth: monthYear,
          scheduledTime: '10:00 AM – 11:30 AM (IST)',
          mode: 'Online Proctored',
          durationMinutes: Number(enr.examDuration || (cert?.duration ? parseInt(cert.duration) : 90)),
          status: 'scheduled',
          enrollmentId: enr.id,
          instructions: [
            'Ensure a stable high-speed internet connection.',
            'Keep your camera and microphone enabled for AI proctoring.',
            'No external tabs or notes permitted during the examination.',
            'Exam will auto-submit when the countdown timer reaches 00:00.',
          ],
          createdAt: new Date().toISOString(),
        };

        db.addDoc('examSchedules', autoSchedule);
        schedules.push(autoSchedule);
        allCandidateSchedules.push(autoSchedule);
      }
    }

    const examEnrollments = await getCandidateExamEnrollments(uid, candidateId, email, {
      strictFirestore: Boolean(process.env.VERCEL),
    });

    const completedExamIds = Array.from(new Set([
      ...certificates.map(c => getScopedExamId(c.certificationId, recLevelKey(c))),
      ...enrollments
        .filter(e => String(e.status || '').toLowerCase() === 'completed' || String(e.examStatus || '').toUpperCase() === 'PASSED' || String(e.examStatus || '').toUpperCase() === 'COMPLETED')
        .map(e => getScopedExamId(e.certificationId, recLevelKey(e))),
      ...passedResults.map(r => getScopedExamId(r.certificationId, recLevelKey(r))),
      ...passedSchedules.map(s => getScopedExamId(s.certificationId, recLevelKey(s))),
      ...examEnrollments
        .filter(e => String(e.examStatus || '').toUpperCase() === 'COMPLETED')
        .map(e => e.examId || getScopedExamId(e.certificationId, e.examLevel)),
    ])).filter(Boolean);

    const candidateAttempts = db.find('examAttempts', a => matchesCandidateEnrollment(a, uid, candidateId, email));

    // Filter out superseded old enrollment cycles so active re-enrollment cycles take precedence cleanly
    enrollments = enrollments
      .filter(e => !e.supersededByEnrollmentId)
      .sort((a, b) => new Date(b.purchasedAt || b.createdAt || 0).getTime() - new Date(a.purchasedAt || a.createdAt || 0).getTime());

    const enrichedEnrollments = enrollments.map(enr => {
      const enrCode = normVal(enr.certificationCode);
      const enrLvl = canonicalLevelName(enr.certificationLevel || enr.certification_level || enr.examLevel || enr.levelName || 'Professional Level');
      const scopedId = getScopedExamId(enr.certificationId, enrLvl);
      const matchedSched = allCandidateSchedules.find(s =>
        (((enr.certificationId && s.certificationId === enr.certificationId) ||
          (enrCode && normVal(s.certificationCode) === enrCode)) &&
          matchesRecordLevel(s, enrLvl))
      );
      const matchedEe = examEnrollments.find(ee =>
        ee.examId === scopedId || (ee.certificationId === enr.certificationId && matchesRecordLevel(ee, enrLvl))
      );
      const activeCycleNum = Number(enr.attemptCycle || matchedSched?.attemptCycle || matchedEe?.attemptCycle || 1);
      const cycleStartRaw = enr.cycleStartedAt || matchedSched?.cycleStartedAt || matchedEe?.cycleStartedAt || null;
      const cycleStartMs = cycleStartRaw ? new Date(cycleStartRaw).getTime() : 0;

      const allLevelCompletedAtts = candidateAttempts.filter(a =>
        (((enr.certificationId && a.certificationId === enr.certificationId) ||
          (enrCode && normVal(a.certificationCode) === enrCode)) &&
          matchesRecordLevel(a, enrLvl)) &&
        (a.status === 'completed' || a.submitted === true)
      );

      const completedAtts = allLevelCompletedAtts.filter(a => {
        if (activeCycleNum > 1 || cycleStartMs > 0) {
          if (a.attemptCycle !== undefined && a.attemptCycle !== null) {
            return Number(a.attemptCycle) === activeCycleNum;
          }
          const attTs = new Date(a.submittedAt || a.startTime || a.createdAt || 0).getTime();
          return cycleStartMs > 0 ? attTs >= cycleStartMs : true;
        }
        return true;
      });

      const totalAttemptsAllowed = 1;
      const attemptsCompleted = Math.min(totalAttemptsAllowed, completedAtts.length);
      const attemptsRemaining = Math.max(0, totalAttemptsAllowed - attemptsCompleted);
      const isCompleted =
        String(enr.status || '').toLowerCase() === 'completed' ||
        isExamPassedStatus(enr) ||
        isExamPassedStatus(matchedEe) ||
        isAlreadyCompletedLevel(enr.certificationId, enr.certificationCode, enrLvl);
      const isExhausted =
        !isCompleted &&
        (isExamFailedStatus(enr) ||
          isExamFailedStatus(matchedEe) ||
          String(matchedSched?.status || '').toLowerCase() === 'exhausted' ||
          String(matchedSched?.status || '').toLowerCase() === 'failed' ||
          attemptsRemaining === 0);

      const previousAttemptCount = Number(
        enr.previousAttemptCount ??
          (isExhausted ? Math.max(1, allLevelCompletedAtts.length) : Math.max(0, allLevelCompletedAtts.length - completedAtts.length))
      );

      return {
        ...enr,
        examId: enr.examId || scopedId,
        certificationLevel: enrLvl,
        examLevel: enrLvl,
        examCode: enr.examCode || getLevelExamCode(enr.certificationCode, enrLvl),
        scheduleId: matchedSched?.id || matchedSched?.scheduleId || enr.scheduleId,
        attemptCycle: activeCycleNum,
        reEnrollmentCount: Number(enr.reEnrollmentCount || matchedEe?.reEnrollmentCount || 0),
        isReEnrollment: Boolean(enr.isReEnrollment || matchedEe?.isReEnrollment || Number(enr.reEnrollmentCount || 0) > 0),
        previousAttemptCount,
        previousExamResults: enr.previousExamResults || (previousAttemptCount > 0 ? 'Exam Failed' : null),
        totalAttemptsAllowed,
        attemptsCompleted,
        attemptsRemaining,
        isRetake: false,
        retakeEligible: false,
        isExhausted,
        reEnrollRequired: isExhausted,
      };
    });

    // Active paid enrollments with unused attempt stay enrolled (failed exams require Re-Enrollment payment)
    const activeEnrollments = enrichedEnrollments.filter(
      e => !e.isExhausted && isVerifiedPaidEnrollmentRecord(e)
    );

    const activeSchedules = schedules.filter(
      s => !isExamFailedStatus(s) && s.attemptsRemaining !== 0
    );

    const reEnrollNeededExamIds = Array.from(
      new Set([
        ...enrichedEnrollments
          .filter(e => e.isExhausted)
          .map(e => e.examId || getScopedExamId(e.certificationId, recLevelKey(e))),
        ...examEnrollments
          .filter(e => isExamFailedStatus(e))
          .map(e => e.examId || getScopedExamId(e.certificationId, e.examLevel)),
      ].filter(id => Boolean(id) && !completedExamIds.includes(id)))
    );

    const enrolledExamIds = Array.from(new Set([
      ...activeEnrollments.map(e => getScopedExamId(e.certificationId, recLevelKey(e))),
      ...activeSchedules.map(s => getScopedExamId(s.certificationId, recLevelKey(s))),
      ...examEnrollments
        .filter(e => {
          if (!isVerifiedPaidEnrollmentRecord(e)) return false;
          if (isExamPassedStatus(e) || isExamFailedStatus(e) || e.attemptsRemaining === 0) return false;
          return true;
        })
        .map(e => e.examId || getScopedExamId(e.certificationId, e.examLevel)),
    ])).filter(id => Boolean(id) && !completedExamIds.includes(id) && !reEnrollNeededExamIds.includes(id));

    // Pending & failed payments come strictly from the payments collection (never from enrollments)
    const candidatePayments = db.find('payments', p => matchesCandidateEnrollment(p, uid, candidateId, email));
    const pendingExamIds = Array.from(new Set(
      candidatePayments
        .filter(p => String(p.paymentStatus || p.payment_status || '').toLowerCase() === 'pending')
        .map(p => p.examId || getScopedExamId(p.certificationId, p.certificationLevel || p.levelName || 'Professional Level'))
        .filter(id => Boolean(id) && !enrolledExamIds.includes(id) && !completedExamIds.includes(id))
    ));

    const failedExamIds = Array.from(new Set(
      candidatePayments
        .filter(p => ['failed', 'unpaid'].includes(String(p.paymentStatus || p.payment_status || '').toLowerCase()))
        .map(p => p.examId || getScopedExamId(p.certificationId, p.certificationLevel || p.levelName || 'Professional Level'))
        .filter(id => Boolean(id) && !enrolledExamIds.includes(id) && !completedExamIds.includes(id) && !pendingExamIds.includes(id))
    ));

    return res.json({
      success: true,
      enrolledExamIds,
      pendingExamIds,
      failedExamIds,
      completedExamIds,
      enrolledCertIds: enrolledExamIds,
      pendingCertIds: pendingExamIds,
      failedCertIds: failedExamIds,
      completedCertIds: completedExamIds,
      reEnrollNeededExamIds,
      enrollmentsCount: enrolledExamIds.length,
      completedCount: completedExamIds.length,
      enrollments: enrichedEnrollments,
      examEnrollments,
      certificates,
    });
  } catch (err) {
    console.error('[Certifications] Status fetch error:', err.message);
    if (String(err.message || '').includes('Firestore')) {
      return res.status(503).json({ success: false, temporarySyncError: true, message: 'Temporarily syncing enrollment records from database.' });
    }
    return res.status(500).json({ success: false, message: 'Failed to fetch candidate certification status' });
  }
}

export async function enrollCertification(req, res) {
  try {
    const {
      certificationId,
      paymentId,
      certificationLevel,
      level,
      candidateName: reqName,
      candidateEmail: reqEmail,
      amount: reqAmount,
      currency: reqCurrency,
    } = req.body;

    const email = (req.user?.email || reqEmail || '').trim().toLowerCase();
    const candidateName = (req.user?.fullName && req.user.fullName !== 'Candidate')
      ? req.user.fullName
      : (reqName && reqName.trim()) || 'Candidate';
    const uid = (req.user?.uid && !req.user.uid.startsWith('guest_'))
      ? req.user.uid
      : (req.user?.uid || `user_${Date.now()}`);
    const candidateId = (req.user?.candidateId && !req.user.candidateId.startsWith('AICQB-CAND-'))
      ? req.user.candidateId
      : await resolveOrCreateCanonicalCandidateId({ uid, email });

    if (!uid && !email && !candidateId) {
      return res.status(401).json({ success: false, message: 'Authentication required to enroll in certifications.' });
    }

    const cert = db.findOne('certifications', c => c.id === certificationId || c.code === certificationId);
    if (!cert) {
      return res.status(404).json({ success: false, message: 'Certification not found' });
    }

    // Security: ONLY allow enrollment backed by an already-verified successful payment record in DB.
    // Never fabricate a paid payment record from an unverified client paymentId!
    let verifiedPayment = db.findOne('payments', p =>
      (p.payment_status === 'successful' || p.paymentStatus === 'success') &&
      (
        (paymentId && (p.paymentId === paymentId || p.id === paymentId || p.razorpayPaymentId === paymentId || p.razorpay_payment_id === paymentId)) ||
        (((uid && (p.candidateUid === uid || p.uid === uid)) ||
          (email && p.candidateEmail && p.candidateEmail.toLowerCase() === email) ||
          (candidateId && (p.candidateId === candidateId || p.candidate_id === candidateId))) &&
         (p.certificationId === cert.id || p.certificationCode === cert.code))
      )
    );

    // If verified payment was initially tied to a guest checkout, bind it to this candidate account
    if (verifiedPayment && uid && (!verifiedPayment.candidateUid || verifiedPayment.candidateUid.startsWith('guest_'))) {
      verifiedPayment = db.updateDoc('payments', verifiedPayment.id, {
        candidateUid: uid,
        candidateEmail: email,
        candidateName,
        candidateId,
        _writeSource: 'enrollCertification_bindCandidate',
      });
    }

    if (!verifiedPayment && (cert.examFee > 0 || cert.examFeeUSD > 0)) {
      logAudit(req, 'UNAUTHORIZED_ENROLL_BLOCKED', 'Security', `Blocked unpaid enrollment attempt for ${cert.name} by ${email || uid}`);
      return res.status(402).json({
        success: false,
        paymentRequired: true,
        message: 'Payment Required: You must complete verified payment before enrolling or scheduling any examination.',
        certificationId: cert.id,
        certificationName: cert.name,
        examFee: cert.examFee,
      });
    }

    let enrollment = db.findOne(
      'enrollments',
      e =>
        ((uid && (e.candidateUid === uid || e.uid === uid)) || (email && e.candidateEmail?.toLowerCase() === email) || (candidateId && (e.candidateId === candidateId || e.candidate_id === candidateId))) &&
        (e.certificationId === cert.id || e.certificationCode === cert.code)
    );

    const paidAt = verifiedPayment?.paidAt || new Date().toISOString();
    // Security: Lock exam level strictly to the verified payment record (ignore client-tampered level overrides)
    const targetCertLevel = (
      verifiedPayment?.certificationLevel ||
      verifiedPayment?.certification_level ||
      verifiedPayment?.levelName ||
      certificationLevel ||
      level ||
      cert.level ||
      'Professional Level'
    ).trim();
    const targetExamLevelCode = targetCertLevel.toLowerCase().includes('foundation')
      ? 'FOUNDATION'
      : (targetCertLevel.toLowerCase().includes('expert') || targetCertLevel.toLowerCase().includes('advanced'))
        ? 'EXPERT'
        : 'PROFESSIONAL';
    const allLevels = db.getCollection('examLevels') || [];
    const matchedLvl = allLevels.find(
      l => (l.certificationId === cert.id || l.certificationCode === cert.code) && l.levelName?.toLowerCase() === targetCertLevel.toLowerCase()
    );

    if (!enrollment) {
      const enrollmentId = verifiedPayment?.enrollment_id || await generateNextEnrollmentId();
      enrollment = {
        id: enrollmentId,
        enrollment_id: enrollmentId,
        enrollmentId,
        candidate_id: candidateId,
        candidateId,
        candidateUid: uid,
        candidate_name: candidateName,
        candidateName,
        candidate_email: email,
        candidateEmail: email,
        candidate_phone: req.user?.phoneNumber || req.user?.mobileNumber || '',
        country: verifiedPayment?.country || 'India',
        certification_id: cert.id,
        certificationId: cert.id,
        certification_name: cert.name,
        certificationName: cert.name,
        certification_level: targetCertLevel,
        certificationLevel: targetCertLevel,
        examLevel: targetExamLevelCode,
        levelId: verifiedPayment?.levelId || matchedLvl?.levelId || (targetExamLevelCode === 'FOUNDATION' ? 'lvl_fnd' : targetExamLevelCode === 'EXPERT' ? 'lvl_exp' : 'lvl_prf'),
        examDuration: Number(verifiedPayment?.examDuration || matchedLvl?.examDuration || parseInt(cert.duration) || 90),
        passingPercentage: Number(verifiedPayment?.passingPercentage || matchedLvl?.passingPercentage || cert.passingCriteria || 70),
        totalQuestions: Number(verifiedPayment?.totalQuestions || matchedLvl?.totalQuestions || 60),
        certificationCode: cert.code,
        domain: cert.domain || 'Technology',
        enrollmentDate: paidAt,
        enrolled_at: paidAt,
        paymentStatus: 'PAID',
        enrollmentStatus: 'ENROLLED',
        examStatus: 'NOT_STARTED',
        status: 'PAID',
        progressPercentage: 0,
        payment_id: verifiedPayment?.paymentId || verifiedPayment?.id || `enroll_${Date.now()}`,
        paymentId: verifiedPayment?.paymentId || verifiedPayment?.id || `enroll_${Date.now()}`,
        amount: verifiedPayment?.amount || cert.examFee || 0,
        amountPaid: verifiedPayment?.amount || cert.examFee || 0,
        listedAmountUSD: verifiedPayment?.listedAmountUSD || cert.examFeeUSD || 0,
        currency: verifiedPayment?.currency || cert.currency || 'INR',
        created_at: paidAt,
        createdAt: paidAt,
      };
      db.addDoc('enrollments', enrollment);

      db.updateDoc('certifications', cert.id, {
        enrolledCount: (cert.enrolledCount || 0) + 1,
      });

      const cand = db.findOne('candidates', c => (uid && (c.uid === uid || c.id === uid)) || (candidateId && (c.candidateId === candidateId || c.candidate_id === candidateId)));
      if (cand) {
        db.updateDoc('candidates', cand.id, {
          activeCertificationsCount: (cand.activeCertificationsCount || 0) + 1,
          upcomingExamsCount: (cand.upcomingExamsCount || 0) + 1,
        });
      }
    }

    let schedule = db.findOne(
      'examSchedules',
      s =>
        ((uid && (s.candidateUid === uid || s.uid === uid)) || (email && s.candidateEmail?.toLowerCase() === email) || (candidateId && (s.candidateId === candidateId || s.candidate_id === candidateId))) &&
        (s.certificationId === cert.id || s.certificationCode === cert.code) &&
        (s.status === 'scheduled' || s.status === 'in-progress')
    );

    if (!schedule) {
      const scheduleId = `SCH-AIICQB-${Date.now().toString().slice(-6)}`;
      const examDate = new Date();
      examDate.setDate(examDate.getDate() + 7);
      const day = String(examDate.getDate()).padStart(2, '0');
      const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const monthYear = `${monthNames[examDate.getMonth()]} ${examDate.getFullYear()}`;

      schedule = {
        id: scheduleId,
        schedule_id: scheduleId,
        scheduleId,
        candidate_id: candidateId,
        candidateId,
        candidateUid: uid,
        candidate_name: candidateName,
        candidateName,
        candidate_email: email,
        candidateEmail: email,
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
        scheduledTime: '10:00 AM – 11:30 AM (IST)',
        mode: 'Online Proctored',
        durationMinutes: cert.duration ? parseInt(cert.duration) : 90,
        status: 'scheduled',
        enrollmentId: enrollment.id,
        instructions: [
          'Ensure a stable high-speed internet connection.',
          'Keep your camera and microphone enabled for AI proctoring.',
          'No external tabs or notes permitted during the examination.',
          'Exam will auto-submit when the countdown timer reaches 00:00.',
        ],
        createdAt: paidAt,
        created_at: paidAt,
      };

      db.addDoc('examSchedules', schedule);
    }

    recordCertificationAudit(req, {
      certificationId: cert.id,
      certificationCode: cert.code,
      action: 'Candidate Enrolled',
      updatedData: { enrollmentId: enrollment.id, candidateName, examFee: cert.examFee }
    });
    await db.assertFirestoreSynced();

    return res.status(200).json({
      success: true,
      message: 'Enrolled successfully! Examination has been added to My Exams.',
      enrollment,
      schedule,
    });
  } catch (err) {
    console.error('Enroll certification error:', err);
    return res.status(500).json({ success: false, message: 'Failed to enroll in certification' });
  }
}

// 6. AUTOMATIC UNIQUE CERTIFICATION CODE GENERATION
export async function generateCertificationCode(req, res) {
  try {
    await db.hydrateCollections(['certifications', 'certification_domains']);
    const { domain, domainPrefix } = req.query;
    let prefix = (domainPrefix || '').toUpperCase().trim();

    if (!prefix && domain) {
      const domains = db.getCollection('certification_domains');
      const foundDomain = domains.find(d =>
        (d.name && d.name.toLowerCase() === domain.toLowerCase()) ||
        (d.slug && d.slug.toLowerCase() === domain.toLowerCase()) ||
        (d.domainId && d.domainId.toLowerCase() === domain.toLowerCase())
      );
      if (foundDomain && foundDomain.codePrefix) {
        prefix = foundDomain.codePrefix.toUpperCase();
      } else {
        // Fallback mapping
        const dLower = domain.toLowerCase();
        if (dLower.includes('ai') || dLower.includes('machine')) prefix = 'AI';
        else if (dLower.includes('test') || dLower.includes('quality') || dLower.includes('playwright')) prefix = 'ST';
        else if (dLower.includes('data')) prefix = 'DS';
        else if (dLower.includes('cyber') || dLower.includes('security')) prefix = 'CY';
        else if (dLower.includes('cloud')) prefix = 'CL';
        else if (dLower.includes('devops')) prefix = 'DO';
        else if (dLower.includes('web')) prefix = 'WD';
        else prefix = 'CP';
      }
    }

    if (!prefix) prefix = 'AI';

    const allCerts = db.getCollection('certifications');
    // Search existing codes to find highest sequence (supports legacy AICQB- and canonical AIICQB-)
    const pattern = new RegExp(`^(?:AIICQB|AICQB)-${prefix}-(?:CP-)?(\\d+)`, 'i');
    let maxSeq = 0;
    allCerts.forEach(c => {
      if (c.code) {
        const match = c.code.match(pattern);
        if (match && match[1]) {
          const num = parseInt(match[1], 10);
          if (!isNaN(num) && num > maxSeq) {
            maxSeq = num;
          }
        }
      }
    });

    // Also check total certs in this domain to prevent collisions
    const sameDomainCount = allCerts.filter(c => (c.domain || '').toLowerCase().includes(domain?.toLowerCase() || '')).length;
    const nextSeq = Math.max(maxSeq + 1, sameDomainCount + 1);
    const paddedSeq = String(nextSeq).padStart(3, '0');
    const generatedCode = `AIICQB-${prefix}-CP-${paddedSeq}`;

    return res.json({
      success: true,
      code: generatedCode,
      prefix,
      sequence: nextSeq
    });
  } catch (err) {
    console.error('generateCertificationCode error:', err);
    return res.status(500).json({ success: false, message: 'Failed to generate certification code' });
  }
}

// 2. CREATE CERTIFICATION PROGRAM
export async function createCertification(req, res) {
  try {
    await db.hydrateCollections(['certifications', 'examLevels', 'systemSettings'], { force: true });
    const {
      name,
      code,
      domain,
      domainId,
      domainCode,
      level,
      levelId,
      levels = [],
      examPatternConfig = null,
      description,
      learningObjectives,
      syllabus,
      eligibility,
      examPattern,
      examFee,
      examFeeUSD,
      exchangeRate: customRate,
      currency = 'INR',
      duration,
      durationUnit = 'Minutes',
      passingCriteria = 50,
      validityYears = 3,
      status = 'Active',
      tags = [],
    } = req.body;

    if (!name || !domain) {
      return res.status(400).json({ success: false, message: 'Certification Name and Domain are required.' });
    }

    const exchangeRate = Number(customRate) || getExchangeRate();
    const inrFee = examFee !== undefined && examFee !== '' && Number(examFee) >= 0 ? Number(examFee) : 4500;
    const calculatedUSD = examFeeUSD !== undefined && examFeeUSD !== ''
      ? Number(examFeeUSD)
      : Math.round((inrFee / exchangeRate) * 100) / 100;

    let cleanCode = (code || '').toUpperCase().trim();
    const allCerts = db.getCollection('certifications');

    if (!cleanCode) {
      const prefix = domainCode || 'AI';
      const count = allCerts.filter(c => c.domain === domain).length + 1;
      cleanCode = `AIICQB-${prefix}-CP-${String(count).padStart(3, '0')}`;
    }

    const existing = allCerts.find(c => !c.isDeleted && c.code && c.code.toUpperCase() === cleanCode);
    if (existing) {
      return res.status(400).json({ success: false, message: `Certification code '${cleanCode}' already exists.` });
    }

    const certDocId = `cert_${cleanCode.toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
    const resolvedExamLevels = [];
    if (Array.isArray(levels) && levels.length > 0) {
      levels.forEach((lvl, idx) => {
        const cleanLvlName = (lvl.levelName || 'Professional Level').trim();
        const lvlKey = normalizeLevelKey(cleanLvlName);
        const lvlId = lvlKey === 'foundation' ? 'lvl_fnd' : lvlKey === 'expert' ? 'lvl_exp' : 'lvl_prf';
        const shortLvl = lvlKey === 'foundation' ? 'fnd' : lvlKey === 'expert' ? 'exp' : 'prf';
        const exLevelId = `ex_lvl_${shortLvl}_${cleanCode.toLowerCase().replace(/[^a-z0-9]/g, '_')}_${idx + 1}`;
        const rawInr = lvl.examFeeINR !== undefined && lvl.examFeeINR !== '' ? lvl.examFeeINR : lvl.examFee;
        const lvlFeeInr = rawInr !== undefined && rawInr !== '' ? Number(rawInr) : inrFee;
        const lvlFeeUsd = lvl.examFeeUSD !== undefined && lvl.examFeeUSD !== '' ? Number(lvl.examFeeUSD) : calculatedUSD;

        const examLevelDoc = {
          id: exLevelId,
          levelId: lvlId,
          certificationId: certDocId,
          certificationCode: cleanCode,
          levelName: cleanLvlName,
          levelCode: lvl.levelCode || (lvlKey === 'foundation' ? 'FL' : lvlKey === 'expert' ? 'EL' : 'PL'),
          examFee: lvlFeeInr,
          examFeeINR: lvlFeeInr,
          examFeeUSD: lvlFeeUsd,
          examDuration: Number(lvl.examDuration) || 90,
          totalQuestions: Number(examPatternConfig?.totalQuestions) || 50,
          totalMarks: (Number(examPatternConfig?.totalQuestions) || 50) * (Number(examPatternConfig?.questionMarks) || 2),
          passingPercentage: Number(lvl.passingThreshold) || 50,
          passingThreshold: Number(lvl.passingThreshold) || 50,
          allowedAttempts: 1,
          questionBankId: `qb_${lvlId.replace('lvl_', '')}_${certDocId}`,
          levelStatus: 'Active',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };

        db.addDoc('examLevels', examLevelDoc);
        resolvedExamLevels.push({
          ...lvl,
          id: exLevelId,
          levelId: lvlId,
          levelName: cleanLvlName,
          levelCode: examLevelDoc.levelCode,
          examFee: lvlFeeInr,
          examFeeINR: lvlFeeInr,
          examFeeUSD: lvlFeeUsd,
          examDuration: examLevelDoc.examDuration,
          passingThreshold: examLevelDoc.passingThreshold,
        });
      });
    }

    const newCert = {
      id: certDocId,
      certificationId: certDocId,
      certificationCode: cleanCode,
      name: name.trim(),
      certificationName: name.trim(),
      code: cleanCode,
      domain: domain.trim(),
      domainId: domainId || '',
      domainCode: domainCode || cleanCode.split('-')[1] || 'TECH',
      level: level || (resolvedExamLevels[0]?.levelName) || 'Professional Level',
      levelId: levelId || '',
      levels: resolvedExamLevels,
      examPatternConfig: examPatternConfig || null,
      availableLevels: resolvedExamLevels.length > 0 ? resolvedExamLevels.map(l => l.levelName) : ['Foundation Level', 'Professional Level', 'Expert Level'],
      description: description ? description.trim() : '',
      learningObjectives: learningObjectives || [],
      syllabus: syllabus || [],
      eligibility: eligibility ? eligibility.trim() : 'Open to professionals, students, and practitioners worldwide.',
      eligibilityCriteria: eligibility ? eligibility.trim() : 'Open to professionals, students, and practitioners worldwide.',
      examPattern: examPattern ? examPattern.trim() : (examPatternConfig?.pattern || 'Online proctored exam, 60 MCQ questions, 90 minutes.'),
      examFee: inrFee,
      examFeeINR: inrFee,
      examFeeUSD: calculatedUSD,
      exchangeRate,
      exchangeRateSnapshot: exchangeRate,
      currency,
      duration: duration || '90 Minutes',
      examDuration: duration ? parseInt(duration, 10) || 90 : 90,
      durationUnit: durationUnit || 'Minutes',
      passingCriteria: Number(passingCriteria) || 50,
      passingThreshold: Number(passingCriteria) || 50,
      validityYears: Number(validityYears) || 3,
      version: '2026.1',
      status: status || 'Active',
      isDeleted: false,
      tags,
      enrolledCount: 0,
      createdBy: req.user?.email || 'admin@aiicqb.org',
      updatedBy: req.user?.email || 'admin@aiicqb.org',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    db.addDoc('certifications', newCert);

    if (syllabus && Array.isArray(syllabus)) {
      db.addDoc('syllabi', {
        certificationId: newCert.id,
        certificationCode: newCert.code,
        modules: syllabus,
      });
    }

    db.invalidateCache('certifications');
    db.invalidateCache('examLevels');

    recordCertificationAudit(req, {
      certificationId: newCert.id,
      certificationCode: newCert.code,
      action: 'Certification Created',
      updatedData: newCert
    });
    await db.assertFirestoreSynced();

    return res.status(201).json({
      success: true,
      message: `Certification program "${newCert.name}" (${newCert.code}) created successfully.`,
      certification: newCert
    });
  } catch (err) {
    console.error('createCertification error:', err);
    return res.status(err?.status || 500).json({ success: false, message: err?.message || 'Failed to create certification' });
  }
}

// 5. UPDATE CERTIFICATION PROGRAM
export async function updateCertification(req, res) {
  try {
    await db.hydrateCollections(['certifications', 'examLevels', 'systemSettings'], { force: true });
    const { id } = req.params;
    const cert = db.findOne('certifications', c => c.id === id || c.code === id || (c.code && id && c.code.toLowerCase() === id.toLowerCase()));
    if (!cert) {
      return res.status(404).json({ success: false, message: 'Certification not found' });
    }

    const previousData = { ...cert };
    const updates = { ...req.body };
    delete updates.id;
    delete updates._id;
    delete updates.certificationId;
    delete updates.createdAt;

    const exchangeRate = Number(updates.exchangeRate) || cert.exchangeRate || getExchangeRate();
    updates.exchangeRate = exchangeRate;

    if (updates.examFee !== undefined && updates.examFee !== '') {
      updates.examFee = Number(updates.examFee);
      updates.examFeeINR = updates.examFee;
    }
    if (updates.examFeeUSD !== undefined && updates.examFeeUSD !== '') {
      updates.examFeeUSD = Number(updates.examFeeUSD);
    } else if (updates.examFee !== undefined) {
      updates.examFeeUSD = Math.round((Number(updates.examFee) / exchangeRate) * 100) / 100;
    }

    if (updates.passingCriteria !== undefined && updates.passingCriteria !== '') {
      updates.passingCriteria = Number(updates.passingCriteria);
      updates.passingThreshold = updates.passingCriteria;
    }
    if (updates.duration) {
      updates.examDuration = parseInt(updates.duration, 10) || 90;
    }
    if (updates.name) {
      updates.certificationName = updates.name.trim();
    }
    if (updates.eligibility) {
      updates.eligibilityCriteria = updates.eligibility;
    }

    updates.updatedBy = req.user?.email || 'admin@aiicqb.org';
    updates.updatedAt = new Date().toISOString();

    if (Array.isArray(updates.levels) && updates.levels.length > 0) {
      updates.availableLevels = updates.levels.map(l => l.levelName);
      const certExamLevels = db.find(
        'examLevels',
        el => el.certificationId === cert.id || (cert.code && el.certificationCode === cert.code)
      );
      const keptExamLevelIds = new Set();
      const normalizedLevels = [];

      updates.levels.forEach((lvl, idx) => {
        const cleanLvlName = (lvl.levelName || 'Professional Level').trim();
        const lvlKey = normalizeLevelKey(cleanLvlName);
        const lvlId = lvlKey === 'foundation' ? 'lvl_fnd' : lvlKey === 'expert' ? 'lvl_exp' : 'lvl_prf';
        const shortLvl = lvlKey === 'foundation' ? 'fnd' : lvlKey === 'expert' ? 'exp' : 'prf';

        const existingExamLevel =
          (lvl.id && certExamLevels.find(el => el.id === lvl.id)) ||
          certExamLevels.find(el => !keptExamLevelIds.has(el.id) && normalizeLevelKey(el.levelName) === lvlKey) ||
          null;

        const exLevelId = existingExamLevel
          ? existingExamLevel.id
          : `ex_lvl_${shortLvl}_${cert.code.toLowerCase().replace(/[^a-z0-9]/g, '_')}_${Date.now().toString().slice(-4)}_${idx + 1}`;
        keptExamLevelIds.add(exLevelId);

        const rawInr = lvl.examFeeINR !== undefined && lvl.examFeeINR !== '' ? lvl.examFeeINR : lvl.examFee;
        const lvlFeeInr = rawInr !== undefined && rawInr !== '' ? Number(rawInr) : Number(cert.examFee ?? 0);
        const lvlFeeUsd = lvl.examFeeUSD !== undefined && lvl.examFeeUSD !== ''
          ? Number(lvl.examFeeUSD)
          : Math.round((lvlFeeInr / exchangeRate) * 100) / 100;
        const lvlDuration = Number(lvl.examDuration || existingExamLevel?.examDuration || cert.examDuration || 90);
        const lvlPassing = Number(lvl.passingThreshold || existingExamLevel?.passingPercentage || cert.passingThreshold || 50);

        const examLevelDoc = {
          ...(existingExamLevel || {}),
          id: exLevelId,
          levelId: lvlId,
          certificationId: cert.id,
          certificationCode: updates.code || cert.code,
          levelName: cleanLvlName,
          levelCode: lvl.levelCode || existingExamLevel?.levelCode || (lvlKey === 'foundation' ? 'FL' : lvlKey === 'expert' ? 'EL' : 'PL'),
          examFee: lvlFeeInr,
          examFeeINR: lvlFeeInr,
          examFeeUSD: lvlFeeUsd,
          examDuration: lvlDuration,
          totalQuestions: Number(updates.examPatternConfig?.totalQuestions || existingExamLevel?.totalQuestions) || 50,
          totalMarks: (Number(updates.examPatternConfig?.totalQuestions || existingExamLevel?.totalQuestions) || 50) * (Number(updates.examPatternConfig?.questionMarks) || 2),
          passingPercentage: lvlPassing,
          passingThreshold: lvlPassing,
          allowedAttempts: Number(existingExamLevel?.allowedAttempts || 1),
          questionBankId: existingExamLevel?.questionBankId || `qb_${lvlId.replace('lvl_', '')}_${cert.id}`,
          levelStatus: lvl.levelStatus || existingExamLevel?.levelStatus || 'Active',
          createdAt: existingExamLevel?.createdAt || new Date().toISOString(),
          updatedAt: updates.updatedAt,
        };

        if (existingExamLevel) {
          db.updateDoc('examLevels', existingExamLevel.id, examLevelDoc);
        } else {
          db.addDoc('examLevels', examLevelDoc);
        }

        normalizedLevels.push({
          ...lvl,
          id: exLevelId,
          levelId: lvlId,
          levelName: cleanLvlName,
          levelCode: examLevelDoc.levelCode,
          examFee: lvlFeeInr,
          examFeeINR: lvlFeeInr,
          examFeeUSD: lvlFeeUsd,
          examDuration: lvlDuration,
          passingThreshold: lvlPassing,
        });
      });

      // Remove any examLevel rows deleted in the edit modal
      certExamLevels.forEach(oldEl => {
        if (!keptExamLevelIds.has(oldEl.id)) {
          db.deleteDoc('examLevels', oldEl.id);
        }
      });

      updates.levels = normalizedLevels;
    }

    const updated = db.updateDoc('certifications', cert.id, updates);
    db.invalidateCache('certifications');
    db.invalidateCache('examLevels');

    recordCertificationAudit(req, {
      certificationId: cert.id,
      certificationCode: cert.code,
      action: 'Certification Updated',
      previousData,
      updatedData: updated
    });
    await db.assertFirestoreSynced();

    return res.json({
      success: true,
      message: `Certification "${cert.code}" updated successfully.`,
      certification: updated
    });
  } catch (err) {
    console.error('updateCertification error:', err);
    return res.status(500).json({ success: false, message: 'Failed to update certification' });
  }
}

// TOGGLE STATUS
export async function toggleStatus(req, res) {
  try {
    await db.hydrateCollections(['certifications', 'examLevels'], { force: true });
    const { id } = req.params;
    const cert = db.findOne('certifications', c => c.id === id || c.code === id || (c.code && id && c.code.toLowerCase() === id.toLowerCase()));
    if (!cert) {
      return res.status(404).json({ success: false, message: 'Certification not found' });
    }

    const currentStatus = cert.status || 'Active';
    const newStatus = (currentStatus.toLowerCase() === 'active' || currentStatus.toLowerCase() === 'published') ? 'Inactive' : 'Active';
    const updated = db.updateDoc('certifications', cert.id, {
      status: newStatus,
      updatedBy: req.user?.email || 'admin@aiicqb.org',
      updatedAt: new Date().toISOString()
    });
    db.invalidateCache('certifications');

    recordCertificationAudit(req, {
      certificationId: cert.id,
      certificationCode: cert.code,
      action: newStatus === 'Active' ? 'Certification Activated' : 'Certification Deactivated',
      previousData: { status: currentStatus },
      updatedData: { status: newStatus }
    });
    await db.assertFirestoreSynced();

    return res.json({
      success: true,
      message: `Certification ${cert.code} status changed to ${newStatus}`,
      certification: updated
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to toggle status' });
  }
}

// 5. ARCHIVE CERTIFICATION (SOFT DELETE)
export async function archiveCertification(req, res) {
  try {
    await db.hydrateCollections(['certifications'], { force: true });
    const { id } = req.params;
    const cert = db.findOne('certifications', c => c.id === id || c.code === id);
    if (!cert) {
      return res.status(404).json({ success: false, message: 'Certification not found' });
    }

    const updated = db.updateDoc('certifications', cert.id, {
      isDeleted: true,
      status: 'Archived',
      deletedAt: new Date().toISOString(),
      deletedBy: req.user?.email || 'admin@aiicqb.org',
      updatedAt: new Date().toISOString()
    });

    recordCertificationAudit(req, {
      certificationId: cert.id,
      certificationCode: cert.code,
      action: 'Certification Archived',
      previousData: { isDeleted: false, status: cert.status },
      updatedData: { isDeleted: true, status: 'Archived' }
    });
    await db.assertFirestoreSynced();

    return res.json({
      success: true,
      message: `Certification "${cert.code}" has been archived successfully.`,
      certification: updated
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to archive certification' });
  }
}

// 5. RESTORE ARCHIVED CERTIFICATION
export async function restoreCertification(req, res) {
  try {
    await db.hydrateCollections(['certifications'], { force: true });
    const { id } = req.params;
    const cert = db.findOne('certifications', c => c.id === id || c.code === id);
    if (!cert) {
      return res.status(404).json({ success: false, message: 'Certification not found' });
    }

    const updated = db.updateDoc('certifications', cert.id, {
      isDeleted: false,
      status: 'Active',
      restoredAt: new Date().toISOString(),
      restoredBy: req.user?.email || 'admin@aiicqb.org',
      updatedAt: new Date().toISOString()
    });

    recordCertificationAudit(req, {
      certificationId: cert.id,
      certificationCode: cert.code,
      action: 'Certification Restored',
      previousData: { isDeleted: true, status: 'Archived' },
      updatedData: { isDeleted: false, status: 'Active' }
    });
    await db.assertFirestoreSynced();

    return res.json({
      success: true,
      message: `Certification "${cert.code}" has been restored to Active status.`,
      certification: updated
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to restore certification' });
  }
}

// DIRECT DELETE CERTIFICATION
export async function deleteCertification(req, res) {
  try {
    await db.hydrateCollections(['certifications', 'examLevels', 'syllabi'], { force: true });
    const { id } = req.params;
    const cert = db.findOne('certifications', c => c._firestoreDocId === id || c.id === id || c.code === id || (c.code && id && c.code.toLowerCase() === id.toLowerCase()));
    if (!cert) {
      return res.status(404).json({ success: false, message: 'Certification not found' });
    }

    db.deleteDoc('certifications', cert._firestoreDocId || cert.id);
    const linkedExamLevels = db.find('examLevels', el => el.certificationId === cert.id || el.certificationCode === cert.code);
    linkedExamLevels.forEach(el => db.deleteDoc('examLevels', el.id));
    const syllabi = db.find('syllabi', s => s.certificationId === cert.id || s.certificationCode === cert.code);
    syllabi.forEach(s => db.deleteDoc('syllabi', s.id));
    db.invalidateCache('certifications');
    db.invalidateCache('examLevels');

    recordCertificationAudit(req, {
      certificationId: cert.id,
      certificationCode: cert.code,
      action: 'Certification Deleted',
      previousData: cert
    });
    await db.assertFirestoreSynced();

    return res.json({ success: true, message: `Certification "${cert.code}" deleted successfully.` });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to delete certification' });
  }
}

// ==========================================
// 3. DYNAMIC CERTIFICATION DOMAIN MANAGEMENT
// ==========================================

export async function getDomains(req, res) {
  try {
    await db.hydrateCollection('certification_domains');
    const { search, status } = req.query;
    let domains = db.getCollection('certification_domains');

    if (status && status !== 'All') {
      domains = domains.filter(d => (d.status || 'Active').toLowerCase() === status.toLowerCase());
    }
    if (search) {
      const q = search.toLowerCase();
      domains = domains.filter(d =>
        (d.name && d.name.toLowerCase().includes(q)) ||
        (d.codePrefix && d.codePrefix.toLowerCase().includes(q)) ||
        (d.description && d.description.toLowerCase().includes(q))
      );
    }

    return res.json({ success: true, count: domains.length, domains });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to fetch domains' });
  }
}

export async function createDomain(req, res) {
  try {
    await db.hydrateCollection('certification_domains', { force: true });
    const { name, codePrefix, description, status = 'Active' } = req.body;
    if (!name || !codePrefix) {
      return res.status(400).json({ success: false, message: 'Domain name and Code Prefix are required.' });
    }

    const cleanPrefix = codePrefix.toUpperCase().trim();
    const cleanName = name.trim();
    const domains = db.getCollection('certification_domains');

    const existing = domains.find(d =>
      d.name.toLowerCase() === cleanName.toLowerCase() ||
      (d.codePrefix && d.codePrefix.toUpperCase() === cleanPrefix)
    );
    if (existing) {
      return res.status(400).json({ success: false, message: `Domain "${cleanName}" or prefix "${cleanPrefix}" already exists.` });
    }

    const domainId = `dom_${cleanPrefix.toLowerCase()}_${Date.now().toString().slice(-4)}`;
    const newDomain = {
      id: domainId,
      domainId,
      name: cleanName,
      codePrefix: cleanPrefix,
      slug: cleanName.toLowerCase().replace(/[^a-z0-9]/g, '-'),
      description: description ? description.trim() : '',
      status: status || 'Active',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    db.addDoc('certification_domains', newDomain);

    recordCertificationAudit(req, {
      certificationId: domainId,
      certificationCode: cleanPrefix,
      action: 'Domain Created',
      updatedData: newDomain
    });
    await db.assertFirestoreSynced();

    return res.status(201).json({ success: true, message: `Domain "${cleanName}" created successfully.`, domain: newDomain });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to create domain' });
  }
}

export async function updateDomain(req, res) {
  try {
    await db.hydrateCollection('certification_domains', { force: true });
    const { id } = req.params;
    const domain = db.findOne('certification_domains', d => d.id === id || d.domainId === id);
    if (!domain) {
      return res.status(404).json({ success: false, message: 'Domain not found' });
    }

    const updates = { ...req.body };
    if (updates.codePrefix) updates.codePrefix = updates.codePrefix.toUpperCase().trim();
    if (updates.name) updates.name = updates.name.trim();
    updates.updatedAt = new Date().toISOString();

    const updated = db.updateDoc('certification_domains', domain.id, updates);

    recordCertificationAudit(req, {
      certificationId: domain.id,
      certificationCode: domain.codePrefix,
      action: 'Domain Updated',
      previousData: domain,
      updatedData: updated
    });
    await db.assertFirestoreSynced();

    return res.json({ success: true, message: 'Domain updated successfully', domain: updated });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to update domain' });
  }
}

export async function toggleDomainStatus(req, res) {
  try {
    await db.hydrateCollection('certification_domains', { force: true });
    const { id } = req.params;
    const domain = db.findOne('certification_domains', d => d.id === id || d.domainId === id);
    if (!domain) {
      return res.status(404).json({ success: false, message: 'Domain not found' });
    }

    const currentStatus = domain.status || 'Active';
    const newStatus = currentStatus === 'Active' ? 'Inactive' : 'Active';
    const updated = db.updateDoc('certification_domains', domain.id, {
      status: newStatus,
      updatedAt: new Date().toISOString()
    });

    recordCertificationAudit(req, {
      certificationId: domain.id,
      certificationCode: domain.codePrefix,
      action: newStatus === 'Active' ? 'Domain Activated' : 'Domain Deactivated',
      previousData: { status: currentStatus },
      updatedData: { status: newStatus }
    });
    await db.assertFirestoreSynced();

    return res.json({ success: true, message: `Domain status changed to ${newStatus}`, domain: updated });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to toggle domain status' });
  }
}

export async function deleteDomain(req, res) {
  try {
    await db.hydrateCollections(['certification_domains', 'certifications'], { force: true });
    const { id } = req.params;
    const domain = db.findOne('certification_domains', d => d.id === id || d.domainId === id);
    if (!domain) {
      return res.status(404).json({ success: false, message: 'Domain not found' });
    }

    // Check if any certification is using this domain
    const allCerts = db.getCollection('certifications');
    const linkedCerts = allCerts.filter(c =>
      (c.domain && c.domain.toLowerCase() === domain.name.toLowerCase()) ||
      (c.domainId && c.domainId === domain.id)
    );

    if (linkedCerts.length > 0) {
      return res.status(400).json({
        success: false,
        message: `Cannot delete domain "${domain.name}" because ${linkedCerts.length} active certification(s) are assigned to it.`
      });
    }

    db.deleteDoc('certification_domains', domain.id);

    recordCertificationAudit(req, {
      certificationId: domain.id,
      certificationCode: domain.codePrefix,
      action: 'Domain Deleted',
      previousData: domain
    });
    await db.assertFirestoreSynced();

    return res.json({ success: true, message: `Domain "${domain.name}" deleted successfully.` });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to delete domain' });
  }
}

// ==========================================
// 4. DYNAMIC CERTIFICATION LEVEL MANAGEMENT
// ==========================================

export async function getLevels(req, res) {
  try {
    await db.hydrateCollection('certification_levels');
    const { status } = req.query;
    let levels = db.getCollection('certification_levels');
    if (status && status !== 'All') {
      levels = levels.filter(l => (l.status || 'Active').toLowerCase() === status.toLowerCase());
    }
    return res.json({ success: true, count: levels.length, levels });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to fetch certification levels' });
  }
}

export async function createLevel(req, res) {
  try {
    await db.hydrateCollection('certification_levels', { force: true });
    const { name, levelCode, description, defaultExamFeeINR = 4500, status = 'Active' } = req.body;
    if (!name) {
      return res.status(400).json({ success: false, message: 'Level name is required.' });
    }

    const levels = db.getCollection('certification_levels');
    const cleanName = name.trim();
    const existing = levels.find(l => l.name.toLowerCase() === cleanName.toLowerCase());
    if (existing) {
      return res.status(400).json({ success: false, message: `Level "${cleanName}" already exists.` });
    }

    const levelId = `lvl_${Date.now().toString().slice(-6)}`;
    const newLevel = {
      id: levelId,
      levelId,
      name: cleanName,
      levelCode: (levelCode || cleanName.slice(0, 3)).toUpperCase().trim(),
      description: description ? description.trim() : '',
      defaultExamFeeINR: Number(defaultExamFeeINR) || 4500,
      status: status || 'Active',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    db.addDoc('certification_levels', newLevel);

    recordCertificationAudit(req, {
      certificationId: levelId,
      certificationCode: newLevel.levelCode,
      action: 'Level Created',
      updatedData: newLevel
    });
    await db.assertFirestoreSynced();

    return res.status(201).json({ success: true, message: `Level "${cleanName}" created successfully.`, level: newLevel });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to create level' });
  }
}

export async function updateLevel(req, res) {
  try {
    await db.hydrateCollection('certification_levels', { force: true });
    const { id } = req.params;
    const level = db.findOne('certification_levels', l => l.id === id || l.levelId === id);
    if (!level) {
      return res.status(404).json({ success: false, message: 'Level not found' });
    }

    const updates = { ...req.body };
    if (updates.name) updates.name = updates.name.trim();
    if (updates.defaultExamFeeINR !== undefined) updates.defaultExamFeeINR = Number(updates.defaultExamFeeINR);
    updates.updatedAt = new Date().toISOString();

    const updated = db.updateDoc('certification_levels', level.id, updates);

    recordCertificationAudit(req, {
      certificationId: level.id,
      certificationCode: level.levelCode || level.name,
      action: 'Level Updated',
      previousData: level,
      updatedData: updated
    });
    await db.assertFirestoreSynced();

    return res.json({ success: true, message: 'Level updated successfully', level: updated });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to update level' });
  }
}

export async function toggleLevelStatus(req, res) {
  try {
    await db.hydrateCollection('certification_levels', { force: true });
    const { id } = req.params;
    const level = db.findOne('certification_levels', l => l.id === id || l.levelId === id);
    if (!level) {
      return res.status(404).json({ success: false, message: 'Level not found' });
    }

    const currentStatus = level.status || 'Active';
    const newStatus = currentStatus === 'Active' ? 'Inactive' : 'Active';
    const updated = db.updateDoc('certification_levels', level.id, {
      status: newStatus,
      updatedAt: new Date().toISOString()
    });

    recordCertificationAudit(req, {
      certificationId: level.id,
      certificationCode: level.name,
      action: newStatus === 'Active' ? 'Level Activated' : 'Level Deactivated',
      previousData: { status: currentStatus },
      updatedData: { status: newStatus }
    });
    await db.assertFirestoreSynced();

    return res.json({ success: true, message: `Level status changed to ${newStatus}`, level: updated });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to toggle level status' });
  }
}

export async function deleteLevel(req, res) {
  try {
    await db.hydrateCollections(['certification_levels', 'certifications'], { force: true });
    const { id } = req.params;
    const level = db.findOne('certification_levels', l => l.id === id || l.levelId === id);
    if (!level) {
      return res.status(404).json({ success: false, message: 'Level not found' });
    }

    const allCerts = db.getCollection('certifications');
    const linkedCerts = allCerts.filter(c =>
      (c.level && c.level.toLowerCase().includes(level.name.toLowerCase())) ||
      (c.levelId && c.levelId === level.id)
    );

    if (linkedCerts.length > 0) {
      return res.status(400).json({
        success: false,
        message: `Cannot delete level "${level.name}" because ${linkedCerts.length} certification(s) are configured with it.`
      });
    }

    db.deleteDoc('certification_levels', level.id);

    recordCertificationAudit(req, {
      certificationId: level.id,
      certificationCode: level.name,
      action: 'Level Deleted',
      previousData: level
    });
    await db.assertFirestoreSynced();

    return res.json({ success: true, message: `Level "${level.name}" deleted successfully.` });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to delete level' });
  }
}

// ==========================================
// 10. ADMIN AUDIT LOGS
// ==========================================

export async function getAuditLogs(req, res) {
  try {
    await db.hydrateCollection('certification_audit_logs');
    const logs = db.getCollection('certification_audit_logs');
    // Return latest 100 logs
    const sorted = [...logs].sort((a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime()).slice(0, 100);
    return res.json({ success: true, count: sorted.length, logs: sorted });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to fetch certification audit logs' });
  }
}

// ==========================================
// PRICING CONFIGURATION (USD-INR EXCHANGE RATE)
// ==========================================

export async function getPricingConfig(req, res) {
  try {
    await db.hydrateCollection('systemSettings');
    const rate = getExchangeRate();
    return res.json({
      success: true,
      exchangeRate: rate,
      currencyBase: 'INR',
      targetCurrency: 'USD',
      formula: 'USD = INR / ExchangeRate'
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to fetch pricing config' });
  }
}

export async function updatePricingConfig(req, res) {
  try {
    await db.hydrateCollection('systemSettings', { force: true });
    const { exchangeRate } = req.body;
    const rate = Number(exchangeRate);
    if (!rate || rate <= 0) {
      return res.status(400).json({ success: false, message: 'Valid positive exchange rate required.' });
    }

    db.setDoc('systemSettings', 'exchangeRate', {
      key: 'exchangeRate',
      usdInrRate: rate,
      updatedBy: req.user?.email || 'admin@aiicqb.org',
      updatedAt: new Date().toISOString()
    });

    recordCertificationAudit(req, {
      certificationId: 'CONFIG',
      certificationCode: 'USD-INR-RATE',
      action: 'Examination Fee Exchange Rate Updated',
      updatedData: { usdInrRate: rate }
    });
    await db.assertFirestoreSynced();

    return res.json({ success: true, message: `Exchange rate updated to 1 USD = ₹${rate} INR`, exchangeRate: rate });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to update pricing config' });
  }
}
