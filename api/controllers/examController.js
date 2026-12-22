import db from '../config/db.js';
import { getFirestore, syncDocToFirestore } from '../config/firebase.js';
import { generateCertificate } from '../services/certificateService.js';
import { logAudit } from '../middleware/auth.js';
import {
  upsertExamEnrollment,
  upsertExamEnrollmentAtomic,
  hydrateCandidateStateFromFirestore,
  invalidateCandidateHydration,
  getCandidateExamEnrollments,
  fetchExamEnrollmentViaFirebaseUserToken,
  matchesCandidateEnrollment,
  normalizeLevelKey,
  canonicalLevelName,
  getScopedExamId,
  getLevelExamCode,
  matchesRecordLevel,
} from '../services/examEnrollmentService.js';
import { reconcilePendingPaymentsForCandidate } from './paymentController.js';

function isAttemptInActiveCycle(attempt, scheduleOrEnrollment) {
  if (!attempt) return false;
  const activeCycle = Number(scheduleOrEnrollment?.attemptCycle || 1);
  const cycleStartRaw = scheduleOrEnrollment?.cycleStartedAt;
  const cycleStart = cycleStartRaw ? new Date(cycleStartRaw).getTime() : 0;
  if (activeCycle > 1 || cycleStart > 0) {
    if (attempt.attemptCycle !== undefined && attempt.attemptCycle !== null) {
      return Number(attempt.attemptCycle) === activeCycle;
    }
    const attTs = new Date(attempt.submittedAt || attempt.startTime || attempt.createdAt || 0).getTime();
    return cycleStart > 0 ? attTs >= cycleStart : true;
  }
  return true;
}

export async function getExams(req, res) {
  try {
    await db.hydrateCollection('exams');
    const list = db.getCollection('exams');
    return res.json({ success: true, count: list.length, exams: list });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to fetch exams' });
  }
}

export async function getCandidateSchedules(req, res) {
  try {
    const norm = (str) => (str || '').toString().trim().toLowerCase();
    const normCode = (val) => (val || '').toString().replace(/®/g, '').trim().toLowerCase();
    const cleanCandId = (id) => norm(id).replace(/[^a-z0-9]/g, '');

    const userUid = norm(req.user.uid);
    const rawCandId = cleanCandId(req.user.candidateId);
    const isGenericPlaceholderCid =
      !rawCandId || rawCandId === 'aicqbcand' || rawCandId === 'aiicqbcandidate' || rawCandId === 'guest';
    const userCandId = isGenericPlaceholderCid ? '' : rawCandId;
    const userEmail = norm(req.user.email);

    // Strictly scope schedules, payments, enrollments, results & certificates to this authenticated user (NEVER match another user's email/UID).
    const isMatch = (item) => matchesCandidateEnrollment(item, req.user.uid, req.user.candidateId, req.user.email);

    // Reconcile pending payments with Razorpay & hydrate latest Firestore records before assembling My Exams
    await reconcilePendingPaymentsForCandidate(req.user.uid, req.user.candidateId, req.user.email).catch(() => 0);

    // 1. Fetch existing exam schedules strictly for this candidate
    let schedules = db.find('examSchedules', s => isMatch(s));

    // 1b. Fetch exam registrations for this candidate and ensure schedules strictly reflect the registered level
    const registrations = db.find('examRegistrations', r => isMatch(r));
    for (const reg of registrations) {
      const regCertId = reg.certificationId;
      const regLevel = canonicalLevelName(reg.levelName || reg.selectedExamLevel || reg.certificationLevel || 'Professional Level');
      const scopedRegExamId = getScopedExamId(regCertId, regLevel);
      const matchedSchedule = schedules.find(s =>
        (s.registrationId && (s.registrationId === reg.registrationId || s.registrationId === reg.id)) ||
        (s.examId && s.examId === scopedRegExamId) ||
        (s.certificationId && s.certificationId === regCertId && matchesRecordLevel(s, regLevel))
      );
      if (matchedSchedule) {
        matchedSchedule.level = regLevel;
        matchedSchedule.examLevel = regLevel;
        matchedSchedule.certificationLevel = regLevel;
        matchedSchedule.examId = matchedSchedule.examId || scopedRegExamId;
        matchedSchedule.examCode = matchedSchedule.examCode || getLevelExamCode(reg.certificationCode, regLevel);
        matchedSchedule.registrationId = reg.registrationId;
        matchedSchedule.durationMinutes = reg.examDuration || matchedSchedule.durationMinutes || 90;
      } else {
        const autoSchedule = {
          id: `sch_${reg.registrationId}`,
          scheduleId: `sch_${reg.registrationId}`,
          registrationId: reg.registrationId,
          candidateUid: reg.candidateUid || req.user.uid,
          candidateEmail: reg.candidateEmail || req.user.email,
          candidateId: reg.candidateId || req.user.candidateId,
          candidateName: reg.candidateName || req.user.fullName,
          certificationId: reg.certificationId,
          certificationName: reg.certificationName,
          certificationCode: reg.certificationCode,
          certificationLevel: regLevel,
          level: regLevel,
          examLevel: regLevel,
          examId: scopedRegExamId,
          examName: reg.certificationName,
          examCode: getLevelExamCode(reg.certificationCode, regLevel),
          scheduledDate: reg.examDate || new Date().toISOString().split('T')[0],
          scheduledTime: reg.examTime || '10:00 AM – 11:30 AM (IST)',
          mode: 'Online Proctored',
          durationMinutes: reg.examDuration || 90,
          status: reg.examStatus || 'scheduled',
          allowedAttempts: reg.allowedAttempts || 3,
          attemptNumber: reg.attemptNumber || 1,
          createdAt: reg.createdAt || new Date().toISOString(),
        };
        db.addDoc('examSchedules', autoSchedule);
        schedules.push(autoSchedule);
      }
    }

    // 2b. Also check verified successful payments to auto-create schedules per (certId, level)
    const successfulPayments = db.find('payments', p =>
      isMatch(p) && (p.payment_status === 'successful' || p.paymentStatus === 'success')
    );
    for (const pay of successfulPayments) {
      const payCertId = pay.certificationId || pay.certification_id;
      const payCertCode = pay.certificationCode;
      const payLevel = canonicalLevelName(pay.certificationLevel || pay.certification_level || pay.levelName || 'Professional Level');
      const scopedPayExamId = getScopedExamId(payCertId, payLevel);

      const alreadyScheduled = schedules.some(
        s =>
          (scopedPayExamId && s.examId === scopedPayExamId) ||
          (((payCertId && (s.certificationId === payCertId || s.certification_id === payCertId)) ||
            (payCertCode && s.certificationCode && normCode(s.certificationCode) === normCode(payCertCode))) &&
            matchesRecordLevel(s, payLevel))
      );

      if (!alreadyScheduled) {
        const cert = db.findOne('certifications', c => c.id === payCertId || c.code === payCertCode);
        const examDate = new Date();
        examDate.setDate(examDate.getDate() + 7);
        const day = String(examDate.getDate()).padStart(2, '0');
        const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        const monthYear = `${monthNames[examDate.getMonth()]} ${examDate.getFullYear()}`;
        const resolvedCertId = payCertId || cert?.id;
        const resolvedCertCode = payCertCode || cert?.code || 'AICQB-CERT';
        const autoSchedule = {
          id: `sch_pay_${pay.id || Date.now()}`,
          scheduleId: `sch_pay_${pay.id || Date.now()}`,
          candidateUid: req.user.uid || pay.candidateUid,
          candidateEmail: req.user.email || pay.candidateEmail,
          candidateId: req.user.candidateId || pay.candidateId || '',
          candidateName: req.user.fullName || pay.candidateName || 'Candidate',
          certificationId: resolvedCertId,
          certificationName: pay.certificationName || cert?.name || 'Certification Exam',
          certificationCode: resolvedCertCode,
          certificationLevel: payLevel,
          level: payLevel,
          examLevel: payLevel,
          examId: getScopedExamId(resolvedCertId, payLevel),
          examName: pay.certificationName || cert?.name || 'Certification Exam',
          examCode: getLevelExamCode(resolvedCertCode, payLevel),
          scheduledDate: examDate.toISOString().split('T')[0],
          scheduledDateDay: day,
          scheduledDateMonth: monthYear,
          scheduledDateFormatted: `${day} ${monthYear}`,
          scheduledTime: '10:00 AM – 11:30 AM (IST)',
          mode: 'Online Proctored',
          durationMinutes: Number(pay.examDuration || (cert?.duration ? parseInt(cert.duration) : 90)),
          status: 'scheduled',
          paymentId: pay.paymentId || pay.id,
          instructions: [
            'Ensure a stable high-speed internet connection.',
            'Keep your camera and microphone enabled for AI proctoring.',
            'No external tabs or notes permitted during the examination.',
            'Exam will auto-submit when the countdown timer reaches 00:00.',
          ],
          createdAt: pay.paidAt || new Date().toISOString(),
        };
        db.addDoc('examSchedules', autoSchedule);
        schedules.push(autoSchedule);
      }
    }

    // 2. Fetch candidate's enrollments from payments/courses taken (preserve active, paid, in-progress, and exhausted records)
    const enrollments = db.find('enrollments', e => isMatch(e) && !e.supersededByEnrollmentId);
    const validEnrollmentStatuses = ['enrolled', 'in-progress', 'paid', 'active', 'success', 'confirmed', 'exhausted', 'failed_max_attempts'];
    const activeEnrollments = enrollments.filter(
      e => !e.status || validEnrollmentStatuses.includes(String(e.status).toLowerCase())
    );

    // 3. For any course enrollment without an exam schedule for that level, automatically add it to My Exams!
    for (const enr of activeEnrollments) {
      const enrCertId = enr.certificationId || enr.certification_id;
      const enrCertCode = enr.certificationCode;
      const enrLevel = canonicalLevelName(enr.certificationLevel || enr.certification_level || enr.levelName || enr.examLevel || 'Professional Level');
      const scopedEnrExamId = getScopedExamId(enrCertId, enrLevel);

      const alreadyScheduled = schedules.some(
        s =>
          (scopedEnrExamId && s.examId === scopedEnrExamId) ||
          (((enrCertId && (s.certificationId === enrCertId || s.certification_id === enrCertId)) ||
            (enrCertCode && s.certificationCode && normCode(s.certificationCode) === normCode(enrCertCode))) &&
            matchesRecordLevel(s, enrLevel))
      );

      if (!alreadyScheduled) {
        const cert = db.findOne(
          'certifications',
          c => c.id === enrCertId || c.code === enrCertCode
        );

        const examDate = new Date();
        examDate.setDate(examDate.getDate() + 7);
        const day = String(examDate.getDate()).padStart(2, '0');
        const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        const monthYear = `${monthNames[examDate.getMonth()]} ${examDate.getFullYear()}`;
        const resolvedCertId = enrCertId || cert?.id;
        const resolvedCertCode = enrCertCode || cert?.code || 'AICQB-CERT';

        const autoSchedule = {
          id: `sch_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
          scheduleId: `sch_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
          candidateUid: req.user.uid || enr.candidateUid,
          candidateEmail: req.user.email || enr.candidateEmail,
          candidateId: req.user.candidateId || enr.candidateId || '',
          candidateName: req.user.fullName || enr.candidateName || 'Candidate',
          certificationId: resolvedCertId,
          certificationName: enr.certificationName || cert?.name || 'Certification Exam',
          certificationCode: resolvedCertCode,
          certificationLevel: enrLevel,
          level: enrLevel,
          examLevel: enrLevel,
          examId: getScopedExamId(resolvedCertId, enrLevel),
          examName: enr.certificationName || cert?.name || 'Certification Exam',
          examCode: getLevelExamCode(resolvedCertCode, enrLevel),
          scheduledDate: examDate.toISOString().split('T')[0],
          scheduledDateDay: day,
          scheduledDateMonth: monthYear,
          scheduledDateFormatted: `${day} ${monthYear}`,
          scheduledTime: '10:00 AM – 11:30 AM (IST)',
          mode: 'Online Proctored',
          durationMinutes: Number(enr.examDuration || (cert?.duration ? parseInt(cert.duration) : 90)),
          status: 'scheduled',
          enrollmentId: enr.id || enr.enrollment_id,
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
      }
    }

    const attempts = db.find('examAttempts', a => isMatch(a));

    // Completed attempts taken strictly by this candidate
    const completedAttempts = attempts.filter(a => a.status === 'completed' || a.submitted === true || (a.percentage !== undefined && a.percentage !== null));
    const completedAttemptIds = new Set(completedAttempts.map(a => a.id || a.attemptId).filter(Boolean));
    const completedAttemptCertIds = new Set(completedAttempts.map(a => a.certificationId).filter(Boolean));
    const completedAttemptCertCodes = new Set(completedAttempts.map(a => normCode(a.certificationCode)).filter(Boolean));

    // 4. Fetch candidate's completed results & certificates strictly for this candidate
    const results = db.find('results', r => isMatch(r));
    const certificates = db.find('certificates', c => isMatch(c));

    // RULES IMPLEMENTATION:
    // Rule 1: Only exams actually taken (completed attempt / passed schedule / issued certificate) appear in Completed.
    // Rule 2: Respect each exam's dynamic passing threshold (`passed === true`).
    // Rule 3: Deduplicate completed exams by certification and NEVER show a completed/passed exam in Upcoming Exams.
    const verifiedPassedResults = results.filter(r => {
      const hasTakenExam =
        (r.attemptId && completedAttemptIds.has(r.attemptId)) ||
        (r.certificationId && completedAttemptCertIds.has(r.certificationId)) ||
        (r.certificationCode && completedAttemptCertCodes.has(normCode(r.certificationCode)));

      if (!hasTakenExam) return false;
      const threshold = Number(r.passingThreshold || 70);
      return (
        r.passed === true ||
        (r.percentage !== undefined && Number(r.percentage) >= threshold)
      );
    });

    const getItemLevelKey = (item) =>
      normalizeLevelKey(
        item?.examLevel || item?.certificationLevel || item?.levelName || item?.level || item?.credentialLevel || 'Professional Level'
      );

    // Deduplicate completed & upcoming strictly by (certificationId/code, levelKey) so Foundation, Professional, and Expert are independent!
    const completedList = [];
    const pushCompletedUnique = (item) => {
      const itemNormCode = normCode(item.certificationCode);
      const itemLvlKey = getItemLevelKey(item);
      const exists = completedList.some(
        c =>
          ((item.certificationId && c.certificationId === item.certificationId) ||
            (itemNormCode && normCode(c.certificationCode) === itemNormCode)) &&
          getItemLevelKey(c) === itemLvlKey
      );
      if (!exists) completedList.push(item);
    };

    verifiedPassedResults.forEach(r => {
      const rLvl = getItemLevelKey(r);
      const matchedCert = certificates.find(
        c =>
          (c.certificationId === r.certificationId || normCode(c.certificationCode) === normCode(r.certificationCode)) &&
          getItemLevelKey(c) === rLvl
      );
      const matchedSchedule = schedules.find(
        s =>
          (s.certificationId === r.certificationId || normCode(s.certificationCode) === normCode(r.certificationCode)) &&
          getItemLevelKey(s) === rLvl
      );
      const lvl = canonicalLevelName(r.certificationLevel || r.examLevel || matchedCert?.credentialLevel || matchedSchedule?.certificationLevel || matchedSchedule?.level || 'Professional Level');
      const threshold = Number(r.passingThreshold || 70);
      pushCompletedUnique({
        id: `comp_${r.id}`,
        examId: getScopedExamId(r.certificationId, lvl),
        examCode: getLevelExamCode(r.certificationCode, lvl),
        examName: r.certificationName,
        certificationCode: r.certificationCode,
        certificationId: r.certificationId,
        level: lvl,
        examLevel: lvl,
        certificationLevel: lvl,
        scheduledDate: r.publishedAt ? r.publishedAt.split('T')[0] : new Date().toISOString().split('T')[0],
        scheduledDateFormatted: r.publishedAt
          ? new Date(r.publishedAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
          : new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
        duration: `${matchedSchedule?.durationMinutes || 90} Mins`,
        score: r.score,
        maxScore: r.maxScore,
        percentage: r.percentage,
        passingCriteria: threshold,
        status: `Done • Completed (${r.percentage}%)`,
        examStatus: 'COMPLETED',
        completed: true,
        passed: true,
        certificateNo: matchedCert?.certificateNo || r.certificateNo,
      });
    });

    // Also include any schedules that are completed and passed into completedList
    schedules.forEach(s => {
      const threshold = Number(s.passingThreshold || 70);
      const isPassedSchedule = s.passed === true || (s.status === 'completed' && ((s.percentage !== undefined && Number(s.percentage) >= threshold) || (s.score !== undefined && Number(s.score) >= threshold)));
      if (isPassedSchedule) {
        const normSCode = normCode(s.certificationCode);
        const sLvlKey = getItemLevelKey(s);
        const matchedCert = certificates.find(
          c =>
            (c.certificationId === s.certificationId ||
              (c.certificationCode && normCode(c.certificationCode) === normSCode) ||
              (c.certificationName && normCode(c.certificationName) === normCode(s.certificationName))) &&
            getItemLevelKey(c) === sLvlKey
        );
        const lvl = canonicalLevelName(s.certificationLevel || s.level || s.examLevel || matchedCert?.credentialLevel || 'Professional Level');
        pushCompletedUnique({
          id: `comp_${s.id}`,
          examId: s.examId || getScopedExamId(s.certificationId, lvl),
          examCode: getLevelExamCode(s.certificationCode, lvl),
          examName: s.examName || s.certificationName,
          certificationCode: s.certificationCode,
          certificationId: s.certificationId,
          level: lvl,
          examLevel: lvl,
          certificationLevel: lvl,
          scheduledDate: s.scheduledDate || new Date().toISOString().split('T')[0],
          scheduledDateFormatted: s.scheduledDateFormatted || new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
          duration: `${s.durationMinutes || 90} Mins`,
          score: s.score ?? s.percentage ?? 100,
          percentage: s.percentage ?? s.score ?? 100,
          passingCriteria: threshold,
          status: `Done • Completed (${s.percentage ?? s.score ?? 100}%)`,
          examStatus: 'COMPLETED',
          completed: true,
          passed: true,
          certificateNo: s.certificateNo || matchedCert?.certificateNo,
        });
      }
    });

    // Also include any issued certificates and passed canonical examEnrollments into completedList
    const passedExamEnrollments = db.find('examEnrollments', ee =>
      isMatch(ee) &&
      String(ee.examStatus || '').toUpperCase() === 'COMPLETED' &&
      (ee.result?.passed === true || Boolean(ee.result?.certificateNo))
    );
    passedExamEnrollments.forEach(ee => {
      const lvl = canonicalLevelName(ee.examLevel || ee.certificationLevel || 'Professional Level');
      const eeLvlKey = normalizeLevelKey(lvl);
      const matchedCert = certificates.find(
        c =>
          (c.certificationId === ee.certificationId || normCode(c.certificationCode) === normCode(ee.certificationCode)) &&
          getItemLevelKey(c) === eeLvlKey
      );
      const pct = ee.result?.percentage ?? ee.result?.score ?? 100;
      pushCompletedUnique({
        id: `comp_${ee.id}`,
        examId: ee.examId || getScopedExamId(ee.certificationId, lvl),
        examCode: ee.examCode || getLevelExamCode(ee.certificationCode, lvl),
        examName: ee.examName,
        certificationCode: ee.certificationCode,
        certificationId: ee.certificationId,
        level: lvl,
        examLevel: lvl,
        certificationLevel: lvl,
        scheduledDate: (ee.completedAt || new Date().toISOString()).split('T')[0],
        scheduledDateFormatted: ee.completedAt
          ? new Date(ee.completedAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
          : new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
        duration: `${ee.examDuration || 90} Mins`,
        score: ee.result?.score ?? pct,
        maxScore: ee.result?.maxScore,
        percentage: pct,
        passingCriteria: ee.passingPercentage || 70,
        status: `Done • Completed (${pct}%)`,
        examStatus: 'COMPLETED',
        completed: true,
        passed: true,
        certificateNo: matchedCert?.certificateNo || ee.result?.certificateNo,
      });
    });

    certificates.forEach(cert => {
      const lvl = canonicalLevelName(cert.credentialLevel || cert.certificationLevel || 'Professional Level');
      pushCompletedUnique({
        id: `comp_${cert.id || cert.certificateNo}`,
        examId: getScopedExamId(cert.certificationId, lvl),
        examCode: getLevelExamCode(cert.certificationCode, lvl),
        examName: cert.certificationName,
        certificationCode: cert.certificationCode,
        certificationId: cert.certificationId,
        level: lvl,
        examLevel: lvl,
        certificationLevel: lvl,
        scheduledDate: cert.issueDate || new Date().toISOString().split('T')[0],
        scheduledDateFormatted: cert.issueDateFormatted || new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
        duration: '90 Mins',
        score: cert.score ?? 100,
        percentage: cert.score ?? 100,
        passingCriteria: 70,
        status: `Done • Completed (${cert.score ?? 100}%)`,
        examStatus: 'COMPLETED',
        completed: true,
        passed: true,
        certificateNo: cert.certificateNo,
      });
    });

    const passedScopedKeys = new Set(
      completedList.flatMap(c => {
        const lKey = getItemLevelKey(c);
        return [
          c.certificationId ? `id:${c.certificationId}__${lKey}` : null,
          c.certificationCode ? `code:${normCode(c.certificationCode)}__${lKey}` : null,
        ].filter(Boolean);
      })
    );
    const isLevelPassed = (s) => {
      const lKey = getItemLevelKey(s);
      return (
        (s.certificationId && passedScopedKeys.has(`id:${s.certificationId}__${lKey}`)) ||
        (s.certificationCode && passedScopedKeys.has(`code:${normCode(s.certificationCode)}__${lKey}`))
      );
    };

    // Deduplicate upcoming by (certification, level) & backfill from Firestore examEnrollments single source of truth
    const candidateExamEnrollments = await getCandidateExamEnrollments(req.user.uid, req.user.candidateId, req.user.email, {
      strictFirestore: Boolean(process.env.VERCEL),
    });

    // STRICT RULE: Completed / passed level exams NEVER stay in Upcoming Exams; keep other unpaid/active/exhausted levels independent.
    const seenUpcomingKeys = new Set();
    const pendingUpcoming = schedules.filter(s => {
      const normSCode = normCode(s.certificationCode);
      const isPassed = s.passed === true || s.status === 'completed' || isLevelPassed(s);
      if (isPassed) return false;

      const sLvlKey = getItemLevelKey(s);
      const dedupKey = `${s.certificationId || normSCode || s.id}__${sLvlKey}`;
      if (seenUpcomingKeys.has(dedupKey)) return false;
      seenUpcomingKeys.add(dedupKey);
      return true;
    }).map(s => {
      const normSCode = normCode(s.certificationCode);
      const sLevel = canonicalLevelName(s.certificationLevel || s.level || s.examLevel || 'Professional Level');
      const sLvlKey = normalizeLevelKey(sLevel);
      const matchedEeCycle = candidateExamEnrollments.find(
        ee =>
          ee.examId === getScopedExamId(s.certificationId, sLvlKey) ||
          (((s.certificationId && ee.certificationId === s.certificationId) ||
            (s.certificationCode && normCode(ee.certificationCode || ee.examCode) === normSCode)) &&
            matchesRecordLevel(ee, sLvlKey))
      );
      const activeCycleRef = {
        attemptCycle: Number(s.attemptCycle || matchedEeCycle?.attemptCycle || 1),
        cycleStartedAt: s.cycleStartedAt || matchedEeCycle?.cycleStartedAt || null,
      };
      const certAttempts = attempts.filter(a =>
        isAttemptInActiveCycle(a, activeCycleRef) &&
        ((a.scheduleId === s.id || a.scheduleId === s.scheduleId) ||
          (((s.certificationId && a.certificationId === s.certificationId) ||
            (s.certificationCode && a.certificationCode && normCode(a.certificationCode) === normSCode)) &&
            matchesRecordLevel(a, sLevel)))
      );
      // ONLY COMPLETED / SUBMITTED ATTEMPTS IN THE CURRENT CYCLE COUNT AGAINST THE ATTEMPT LIMIT FOR THIS LEVEL
      const completedCertAttempts = certAttempts.filter(a =>
        a.status === 'completed' || a.submitted === true || (a.percentage !== undefined && a.percentage !== null)
      );
      const totalAttemptsAllowed = Number(s.totalAttemptsAllowed || s.allowedAttempts || 3);
      const attemptsCompleted = Math.min(totalAttemptsAllowed, completedCertAttempts.length);
      const attemptsRemaining = Math.max(0, totalAttemptsAllowed - attemptsCompleted);
      const lastAttempt = completedCertAttempts[completedCertAttempts.length - 1];
      const previousAttemptScore = lastAttempt?.score ?? lastAttempt?.percentage ?? s.lastAttemptScore ?? s.percentage ?? null;
      const previousAttemptResult = lastAttempt ? (lastAttempt.passed || (lastAttempt.percentage >= Number(lastAttempt.passingPercentage || 70)) ? 'Passed' : 'Failed') : (s.percentage !== undefined ? (s.percentage >= 70 ? 'Passed' : 'Failed') : null);
      const nextAttemptEligibility = attemptsRemaining > 0;
      const isRetake = attemptsCompleted > 0 && attemptsRemaining > 0;
      const isMaxReached = attemptsRemaining === 0;
      let scheduledTime = s.scheduledTime;
      if (!scheduledTime || scheduledTime.includes('Retake Window Open')) {
        scheduledTime = '10:00 AM – 11:30 AM (IST)';
      }

      return {
        ...s,
        level: sLevel,
        examLevel: sLevel,
        certificationLevel: sLevel,
        examId: s.examId || getScopedExamId(s.certificationId, sLvlKey),
        examCode: getLevelExamCode(s.certificationCode, sLvlKey),
        status: attemptsRemaining > 0 ? 'scheduled' : 'exhausted',
        examStatus: isMaxReached ? 'Failed – Maximum Attempts Reached' : s.examStatus,
        reEnrollRequired: isMaxReached,
        attemptCycle: activeCycleRef.attemptCycle,
        cycleStartedAt: activeCycleRef.cycleStartedAt,
        reEnrollmentCount: Number(s.reEnrollmentCount || matchedEeCycle?.reEnrollmentCount || 0),
        scheduledTime,
        totalAttemptsAllowed,
        attemptsCompleted,
        attemptsRemaining,
        previousAttemptScore,
        previousAttemptResult,
        nextAttemptEligibility,
        isRetake,
        retakeAttemptNumber: Math.min(totalAttemptsAllowed, attemptsCompleted + 1),
      };
    });

    const uniqueUpcoming = [];
    const seenCertLevels = new Set();
    for (const u of pendingUpcoming) {
      const uLvlKey = getItemLevelKey(u);
      const key = `${u.certificationId || normCode(u.certificationCode)}__${uLvlKey}`;
      if (!seenCertLevels.has(key)) {
        seenCertLevels.add(key);
        const scopedUExamId = getScopedExamId(u.certificationId, uLvlKey);
        const matchedEe = candidateExamEnrollments.find(
          ee =>
            ee.examId === scopedUExamId ||
            (((u.certificationId && ee.certificationId === u.certificationId) ||
              (u.certificationCode && normCode(ee.certificationCode || ee.examCode) === normCode(u.certificationCode))) &&
              matchesRecordLevel(ee, uLvlKey))
        );
        const inProgAttempt = attempts.find(
          a => a.status === 'in-progress' &&
            !a.submitted &&
            isAttemptInActiveCycle(a, u) &&
            matchesRecordLevel(a, uLvlKey) &&
            ((u.id && (a.scheduleId === u.id || a.schedule_id === u.id)) ||
              (u.certificationId && a.certificationId === u.certificationId))
        );
        const hasSavedProgress = Boolean(
          matchedEe?.examStatus === 'IN_PROGRESS' ||
          (inProgAttempt && ((inProgAttempt.answers && Object.keys(inProgAttempt.answers).length > 0) || inProgAttempt.startedAt))
        );
        const derivedExamStatus = u.attemptsRemaining === 0
          ? 'Failed – Maximum Attempts Reached'
          : hasSavedProgress
            ? 'IN_PROGRESS'
            : 'ENROLLED';

        uniqueUpcoming.push({
          ...u,
          paymentStatus: matchedEe?.paymentStatus || 'PAID',
          enrollmentStatus: u.attemptsRemaining === 0 ? 'FAILED_MAX_ATTEMPTS' : (matchedEe?.enrollmentStatus || 'ACTIVE'),
          examStatus: derivedExamStatus,
          reEnrollRequired: u.attemptsRemaining === 0,
          purchasedAt: matchedEe?.purchasedAt || u.purchasedAt || u.createdAt,
          paymentTimestamp: matchedEe?.paymentTimestamp || matchedEe?.purchasedAt || u.purchasedAt || u.createdAt,
          startedAt: matchedEe?.startedAt || inProgAttempt?.startTime || null,
          savedAnswersCount: inProgAttempt?.answers ? Object.keys(inProgAttempt.answers).length : 0,
          remainingSeconds: inProgAttempt?.remainingSeconds ?? null,
        });
      }
    }

    // Also project any PAID/ACTIVE/ENROLLED/IN_PROGRESS/FAILED_MAX_ATTEMPTS Firestore examEnrollment directly into My Exams if schedule wasn't hydrated yet
    for (const ee of candidateExamEnrollments) {
      const paySt = String(ee.paymentStatus || '').toUpperCase();
      const enrSt = String(ee.enrollmentStatus || '').toUpperCase();
      const exSt = String(ee.examStatus || '').toUpperCase();
      const isExhaustedEe = exSt === 'FAILED_MAX_ATTEMPTS' || exSt === 'EXHAUSTED' || enrSt === 'FAILED_MAX_ATTEMPTS';
      if (['COMPLETED', 'FAILED', 'PAYMENT_FAILED', 'CANCELLED', 'CANCELED', 'REFUNDED', 'REVOKED'].includes(exSt)) continue;
      if (['FAILED', 'PAYMENT_FAILED', 'PENDING', 'PAYMENT_PENDING', 'CANCELLED', 'CANCELED', 'REFUNDED', 'REVOKED'].includes(paySt)) continue;
      if (['CANCELLED', 'CANCELED', 'REFUNDED', 'REVOKED', 'FAILED', 'PENDING'].includes(enrSt)) continue;
      if (paySt !== 'PAID' && !['PAID', 'ENROLLED', 'IN_PROGRESS', 'FAILED_MAX_ATTEMPTS', 'EXHAUSTED'].includes(exSt)) continue;

      const eeCertId = ee.certificationId;
      const eeLevel = canonicalLevelName(ee.examLevel || 'Professional Level');
      const eeLvlKey = normalizeLevelKey(eeLevel);
      const dedupKey = `${eeCertId || normCode(ee.certificationCode)}__${eeLvlKey}`;
      if (seenCertLevels.has(dedupKey)) continue;
      if (isLevelPassed({ certificationId: eeCertId, certificationCode: ee.certificationCode, level: eeLevel })) continue;

      seenCertLevels.add(dedupKey);
      const examDate = new Date();
      examDate.setDate(examDate.getDate() + 7);
      const day = String(examDate.getDate()).padStart(2, '0');
      const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const monthYear = `${monthNames[examDate.getMonth()]} ${examDate.getFullYear()}`;
      const eeMaxAtt = Number(ee.totalAttemptsAllowed || 3);
      const eeCompletedAtt = Number(ee.attemptsCompleted || (isExhaustedEe ? eeMaxAtt : 0));
      const eeRemainingAtt = isExhaustedEe ? 0 : Math.max(0, eeMaxAtt - eeCompletedAtt);
      const synthSched = {
        id: ee.scheduleId || `sch_${ee.id}`,
        scheduleId: ee.scheduleId || `sch_${ee.id}`,
        enrollmentId: ee.enrollmentId || ee.id,
        paymentId: ee.paymentId || null,
        levelId: ee.levelId || null,
        candidateUid: req.user.uid,
        candidateId: req.user.candidateId || ee.candidateId,
        candidateName: req.user.fullName || ee.candidateName || 'Candidate',
        candidateEmail: req.user.email || ee.candidateEmail,
        certificationId: eeCertId,
        certificationName: ee.examName,
        certificationCode: ee.certificationCode,
        certificationLevel: eeLevel,
        level: eeLevel,
        examLevel: eeLevel,
        examId: ee.examId || getScopedExamId(eeCertId, eeLvlKey),
        examName: ee.examName,
        examCode: ee.examCode || getLevelExamCode(ee.certificationCode, eeLvlKey),
        scheduledDate: examDate.toISOString().split('T')[0],
        scheduledDateDay: day,
        scheduledDateMonth: monthYear,
        scheduledDateFormatted: `${day} ${monthYear}`,
        scheduledTime: 'Available Now • Online Proctored',
        mode: 'Online Proctored',
        durationMinutes: Number(ee.examDuration || 90),
        passingPercentage: Number(ee.passingPercentage || 70),
        status: isExhaustedEe ? 'exhausted' : 'scheduled',
        paymentStatus: 'PAID',
        enrollmentStatus: isExhaustedEe ? 'FAILED_MAX_ATTEMPTS' : 'ACTIVE',
        examStatus: isExhaustedEe ? 'Failed – Maximum Attempts Reached' : (exSt === 'IN_PROGRESS' ? 'IN_PROGRESS' : 'ENROLLED'),
        reEnrollRequired: isExhaustedEe,
        attemptCycle: Number(ee.attemptCycle || 1),
        cycleStartedAt: ee.cycleStartedAt || ee.purchasedAt || null,
        reEnrollmentCount: Number(ee.reEnrollmentCount || 0),
        purchasedAt: ee.purchasedAt || ee.updatedAt,
        paymentTimestamp: ee.paymentTimestamp || ee.purchasedAt || ee.updatedAt,
        startedAt: ee.startedAt || null,
        totalAttemptsAllowed: eeMaxAtt,
        attemptsCompleted: eeCompletedAtt,
        attemptsRemaining: eeRemainingAtt,
        isRetake: eeCompletedAtt > 0 && eeRemainingAtt > 0,
      };
      db.addDoc('examSchedules', synthSched);
      uniqueUpcoming.push(synthSched);
    }

    return res.json({
      success: true,
      upcoming: uniqueUpcoming,
      completed: completedList,
      all: [...uniqueUpcoming, ...completedList],
      examEnrollments: candidateExamEnrollments,
      attempts,
    });
  } catch (err) {
    console.error('[Exams] getCandidateSchedules error:', err.message);
    if (String(err.message || '').includes('Firestore')) {
      return res.status(503).json({
        success: false,
        temporarySyncError: true,
        message: 'Temporarily syncing enrollment data from Firestore. Retrying automatically.',
      });
    }
    return res.status(500).json({ success: false, message: 'Failed to fetch exam schedules' });
  }
}

export async function scheduleExam(req, res) {
  try {
    const { certificationId, scheduledDate, scheduledTime } = req.body;
    const uid = req.user.uid;
    const candidateId = req.user.candidateId;

    const cert = db.findOne('certifications', c => c.id === certificationId || c.code === certificationId);
    if (!cert) {
      return res.status(404).json({ success: false, message: 'Certification not found' });
    }

    // Verify candidate is enrolled and has completed verified payment
    const enrollment = db.findOne(
      'enrollments',
      e =>
        ((uid && e.candidateUid === uid) ||
         (candidateId && (e.candidateId === candidateId || e.candidate_id === candidateId)) ||
         (req.user.email && e.candidateEmail?.toLowerCase() === req.user.email.toLowerCase())) &&
        (e.certificationId === cert.id || e.certificationCode === cert.code)
    );

    const verifiedPayment = db.findOne('payments', p =>
      ((uid && p.candidateUid === uid) ||
       (candidateId && (p.candidateId === candidateId || p.candidate_id === candidateId)) ||
       (req.user.email && p.candidateEmail?.toLowerCase() === req.user.email.toLowerCase())) &&
      (p.certificationId === cert.id || p.certificationCode === cert.code) &&
      (p.payment_status === 'successful' || p.paymentStatus === 'success')
    );

    if (!enrollment || (!verifiedPayment && (cert.examFee > 0 || cert.examFeeUSD > 0))) {
      return res.status(402).json({
        success: false,
        paymentRequired: true,
        message: 'Payment Required: You must complete the exam fee payment via Razorpay before scheduling or taking any certification exam.',
      });
    }

    const exam = db.findOne('exams', x => x.certificationId === cert.id) || {
      id: `exam_${cert.id}`,
      code: `${cert.code}-EXAM`,
      name: `${cert.name} Examination`,
      durationMinutes: 90,
      totalQuestions: 25,
      passingPercentage: cert.passingCriteria || 70,
    };

    const scheduleId = `sch_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    const scheduleDateObj = scheduledDate ? new Date(scheduledDate) : new Date(Date.now() + 86400000 * 3);

    const scheduleRecord = {
      id: scheduleId,
      scheduleId,
      candidateUid: uid,
      candidateId,
      candidateName: req.user.fullName,
      certificationId: cert.id,
      certificationName: cert.name,
      certificationCode: cert.code,
      examId: exam.id,
      examName: exam.name,
      examCode: exam.code,
      scheduledDate: scheduleDateObj.toISOString().split('T')[0],
      scheduledDateFormatted: scheduleDateObj.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
      scheduledTime: scheduledTime || '10:00 AM – 11:30 AM (IST)',
      mode: 'Online Proctored',
      durationMinutes: exam.durationMinutes || 90,
      status: 'scheduled',
      instructions: [
        'Ensure a stable high-speed internet connection.',
        'Keep a working webcam and microphone enabled throughout the exam.',
        'No external tabs, aids, or unauthorized materials are permitted.',
        'Exam will automatically submit when the countdown timer hits 00:00.',
      ],
      createdAt: new Date().toISOString(),
    };

    db.addDoc('examSchedules', scheduleRecord);

    // Update candidate stats
    const cand = db.findOne('candidates', c => c.uid === uid);
    if (cand) {
      db.updateDoc('candidates', cand.id, {
        upcomingExamsCount: (cand.upcomingExamsCount || 0) + 1,
      });
    }

    logAudit(req, 'EXAM_SCHEDULED', 'Examination Management', `Exam scheduled for ${cert.name} on ${scheduleRecord.scheduledDate}`);

    return res.status(201).json({
      success: true,
      message: 'Examination scheduled successfully! Check My Exams for instructions.',
      schedule: scheduleRecord,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to schedule exam' });
  }
}

export async function startExam(req, res) {
  try {
    await db.hydrateCollections([
      'examSchedules',
      'payments',
      'enrollments',
      'examEnrollments',
      'examRegistrations',
      'questions',
      'examLevels',
      'certifications',
      'examAttempts',
      'systemSettings',
    ]);
    const { scheduleId } = req.params;
    const unwrappedScheduleId = String(scheduleId || '').replace(/^sch_(?:pay_)?/, '');
    const requestedCertId = req.query?.certId ? String(req.query.certId).trim() : null;
    const requestedLevelParam = req.query?.level ? canonicalLevelName(String(req.query.level)) : null;
    const uid = req.user?.uid;
    if (!uid) {
      return res.status(401).json({ success: false, message: 'Authentication required to start an examination.' });
    }
    const currentUser = db.findOne('users', u => u.uid === uid || u.id === uid) || req.user || {};
    const cand = db.findOne('candidates', c => c.uid === uid || c.id === uid) || null;

    const candidateName = req.user?.fullName || currentUser.fullName || cand?.fullName || 'Candidate';
    const candidateId = req.user?.candidateId || currentUser.candidateId || cand?.candidateId || '';
    const candidateEmail = (req.user?.email || currentUser.email || cand?.email || '').toLowerCase().trim();

    // Always hydrate live Firestore candidate payments, enrollments, examEnrollments, schedules & registrations first
    await hydrateCandidateStateFromFirestore(uid, candidateId, candidateEmail).catch(() => false);

    // If Admin SDK is unavailable on serverless cold start, check authenticated Firestore REST for candidate's examEnrollments
    const fbIdToken =
      req.headers['x-firebase-id-token'] ||
      (req.headers.authorization?.startsWith('Bearer ') && req.user?.authProvider === 'firebase'
        ? req.headers.authorization.split(' ')[1]
        : null);
    if (!getFirestore() && fbIdToken) {
      const candidateRestDocIds = [unwrappedScheduleId, scheduleId];
      if (requestedCertId) {
        const lvlKey = normalizeLevelKey(requestedLevelParam || 'Professional Level');
        if (uid) candidateRestDocIds.push(`${uid}__${requestedCertId}__${lvlKey}`, `${uid}__${requestedCertId}`);
        if (candidateId) candidateRestDocIds.push(`${candidateId}__${requestedCertId}__${lvlKey}`, `${candidateId}__${requestedCertId}`);
      }
      await fetchExamEnrollmentViaFirebaseUserToken({
        firebaseIdToken: String(fbIdToken),
        docIds: [...new Set(candidateRestDocIds)],
        uid,
      }).catch(() => null);
    }

    const matchesCandidate = (rec) => matchesCandidateEnrollment(rec, uid, candidateId, candidateEmail);

    let schedule = db.findOne(
      'examSchedules',
      s =>
        s.id === scheduleId ||
        s.scheduleId === scheduleId ||
        s.id === unwrappedScheduleId ||
        s.scheduleId === unwrappedScheduleId ||
        s.enrollmentId === scheduleId ||
        s.enrollmentId === unwrappedScheduleId
    );

    // Prevent unauthorized access to another candidate's exam schedule
    if (schedule && !matchesCandidate(schedule) && req.user?.role !== 'Super Admin') {
      logAudit(req, 'UNAUTHORIZED_EXAM_ACCESS', 'Security', `Blocked unauthorized exam start for schedule ${scheduleId} by ${candidateEmail || uid}`);
      return res.status(403).json({
        success: false,
        message: 'Unauthorized: You do not have permission to access this examination session.',
      });
    }

    // Parse optional `<uid>__<certId>__<levelKey>` pattern if scheduleId was synthesized from examEnrollments
    const parsedFromSynthetic = (() => {
      const parts = String(unwrappedScheduleId).split('__');
      if (parts.length >= 2) {
        return { certHint: parts[1], levelHint: parts[2] || null };
      }
      return { certHint: null, levelHint: null };
    })();
    const lookupCertHint = requestedCertId || parsedFromSynthetic.certHint;
    const lookupLvlHint = requestedLevelParam || (parsedFromSynthetic.levelHint ? canonicalLevelName(parsedFromSynthetic.levelHint) : null);

    // If caller passed examEnrollment ID, sch_<eeId>, enrollment ID, examId, certificationId, or registrationId:
    if (!schedule) {
      const matchesLookupId = (rec) =>
        rec.id === scheduleId ||
        rec.id === unwrappedScheduleId ||
        rec.enrollmentId === scheduleId ||
        rec.enrollmentId === unwrappedScheduleId ||
        rec.scheduleId === scheduleId ||
        rec.scheduleId === unwrappedScheduleId ||
        rec.examId === scheduleId ||
        rec.examId === unwrappedScheduleId ||
        rec.registrationId === scheduleId ||
        rec.registrationId === unwrappedScheduleId ||
        rec.certificationId === scheduleId ||
        rec.certificationCode === scheduleId ||
        (lookupCertHint &&
          (rec.certificationId === lookupCertHint || rec.certificationCode === lookupCertHint) &&
          (!lookupLvlHint || matchesRecordLevel(rec, lookupLvlHint)));

      const candidateEe = db.findOne('examEnrollments', e =>
        matchesCandidate(e) &&
        String(e.paymentStatus || '').toUpperCase() === 'PAID' &&
        (!lookupLvlHint || matchesRecordLevel(e, lookupLvlHint)) &&
        matchesLookupId(e)
      );
      const candidateEnr = candidateEe || db.findOne('enrollments', e =>
        matchesCandidate(e) &&
        ['PAID', 'COMPLETED'].includes(String(e.paymentStatus || e.status || '').toUpperCase()) &&
        (!lookupLvlHint || matchesRecordLevel(e, lookupLvlHint)) &&
        matchesLookupId(e)
      );
      const candidateReg = candidateEnr || db.findOne('examRegistrations', r =>
        matchesCandidate(r) &&
        String(r.paymentStatus || '').toUpperCase() === 'PAID' &&
        (!lookupLvlHint || matchesRecordLevel(r, lookupLvlHint)) &&
        matchesLookupId(r)
      );
      const candidatePay = candidateReg || db.findOne('payments', p =>
        matchesCandidate(p) &&
        (p.payment_status === 'successful' || p.paymentStatus === 'success') &&
        (!lookupLvlHint || matchesRecordLevel(p, lookupLvlHint)) &&
        matchesLookupId(p)
      );

      // Final candidate lookup when a stale `sch_*` synthetic ID was cached on client:
      // match any verified PAID enrollment/payment for the requested certificationId + level
      const resolvedPaidRecord =
        candidatePay ||
        (lookupLvlHint &&
          (db.findOne('examEnrollments', e => matchesCandidate(e) && String(e.paymentStatus || '').toUpperCase() === 'PAID' && matchesRecordLevel(e, lookupLvlHint) && (!lookupCertHint || e.certificationId === lookupCertHint || e.certificationCode === lookupCertHint)) ||
           db.findOne('payments', p => matchesCandidate(p) && (p.payment_status === 'successful' || p.paymentStatus === 'success') && matchesRecordLevel(p, lookupLvlHint) && (!lookupCertHint || p.certificationId === lookupCertHint || p.certificationCode === lookupCertHint))));

      if (resolvedPaidRecord) {
        const resolvedCertId = resolvedPaidRecord.certificationId || resolvedPaidRecord.certification_id;
        const resolvedCertCode = resolvedPaidRecord.certificationCode;
        const resolvedLvl = canonicalLevelName(
          lookupLvlHint ||
          resolvedPaidRecord.examLevel ||
          resolvedPaidRecord.certificationLevel ||
          resolvedPaidRecord.certification_level ||
          resolvedPaidRecord.levelName ||
          'Professional Level'
        );
        schedule = db.findOne('examSchedules', s =>
          matchesCandidate(s) &&
          (s.certificationId === resolvedCertId || s.enrollmentId === resolvedPaidRecord.id || s.enrollmentId === resolvedPaidRecord.enrollmentId) &&
          matchesRecordLevel(s, resolvedLvl)
        ) || {
          id: resolvedPaidRecord.scheduleId || resolvedPaidRecord.schedule_id || `sch_${resolvedPaidRecord.id}`,
          scheduleId: resolvedPaidRecord.scheduleId || resolvedPaidRecord.schedule_id || `sch_${resolvedPaidRecord.id}`,
          enrollmentId: resolvedPaidRecord.enrollmentId || resolvedPaidRecord.enrollment_id || resolvedPaidRecord.id,
          candidateUid: uid,
          candidateId,
          candidateName,
          candidateEmail,
          certificationId: resolvedCertId,
          certificationName: resolvedPaidRecord.examName || resolvedPaidRecord.certificationName || resolvedPaidRecord.certification_name || 'Certification Examination',
          certificationCode: resolvedCertCode,
          certificationLevel: resolvedLvl,
          level: resolvedLvl,
          examLevel: resolvedLvl,
          examCode: resolvedPaidRecord.examCode || getLevelExamCode(resolvedCertCode || resolvedCertId, resolvedLvl),
          examName: `${resolvedPaidRecord.examName || resolvedPaidRecord.certificationName || 'Certification'} Online Proctored Examination`,
          durationMinutes: resolvedPaidRecord.examDuration || 90,
          paymentStatus: 'PAID',
          enrollmentStatus: 'ACTIVE',
          status: 'scheduled',
          createdAt: new Date().toISOString(),
        };
        if (!db.findOne('examSchedules', s => s.id === schedule.id)) {
          db.addDoc('examSchedules', schedule);
        }
      }
    }

    if (!schedule) {
      return res.status(402).json({
        success: false,
        paymentRequired: true,
        message: 'Payment & Enrollment Required: No active exam schedule found for your account. Please enroll and complete payment first.',
      });
    }

    // Bind active candidate details cleanly
    schedule = {
      ...schedule,
      candidateUid: uid,
      candidateId: candidateId || schedule.candidateId,
      candidateName,
      candidateEmail: candidateEmail || schedule.candidateEmail,
    };

    const certId = schedule.certificationId;
    const certCode = schedule.certificationCode;
    const cert = db.findOne('certifications', c => (certId && c.id === certId) || (certCode && c.code === certCode));
    const scheduleLevelHint = requestedLevelParam || schedule.level || schedule.examLevel || schedule.certificationLevel || cert?.level || 'Professional Level';

    const findPaymentAndEnrollment = () => {
      const verifiedPayment = db.findOne('payments', p =>
        matchesCandidate(p) &&
        (p.certificationId === certId || (cert && p.certificationId === cert.id) || (certCode && p.certificationCode === certCode)) &&
        matchesRecordLevel(p, scheduleLevelHint) &&
        (p.payment_status === 'successful' || p.paymentStatus === 'success')
      );

      const enrollment = db.findOne('enrollments', e =>
        matchesCandidate(e) &&
        (e.certificationId === certId || (cert && e.certificationId === cert.id) || (certCode && e.certificationCode === certCode)) &&
        matchesRecordLevel(e, scheduleLevelHint)
      );

      const examEnrollmentRecord = db.findOne('examEnrollments', e =>
        matchesCandidate(e) &&
        (e.certificationId === certId || (cert && e.certificationId === cert.id) || (certCode && e.certificationCode === certCode)) &&
        matchesRecordLevel(e, scheduleLevelHint)
      );

      const paidRegRecord = db.findOne('examRegistrations', r =>
        matchesCandidate(r) &&
        (r.certificationId === certId || (cert && r.certificationId === cert.id) || (certCode && r.certificationCode === certCode)) &&
        matchesRecordLevel(r, scheduleLevelHint) &&
        String(r.paymentStatus || '').toUpperCase() === 'PAID'
      );

      const hasVerifiedPayment =
        Boolean(verifiedPayment) ||
        Boolean(paidRegRecord) ||
        Boolean(
          examEnrollmentRecord &&
          String(examEnrollmentRecord.paymentStatus || '').toUpperCase() === 'PAID' &&
          ['ACTIVE', 'ENROLLED'].includes(String(examEnrollmentRecord.enrollmentStatus || '').toUpperCase())
        );

      const hasActiveEnrollment =
        Boolean(enrollment) ||
        Boolean(verifiedPayment) ||
        Boolean(paidRegRecord) ||
        Boolean(
          examEnrollmentRecord &&
          ['ACTIVE', 'ENROLLED'].includes(String(examEnrollmentRecord.enrollmentStatus || '').toUpperCase())
        );

      return { verifiedPayment, enrollment, examEnrollmentRecord, paidRegRecord, hasVerifiedPayment, hasActiveEnrollment };
    };

    let accessState = findPaymentAndEnrollment();
    if (!accessState.hasVerifiedPayment || !accessState.hasActiveEnrollment) {
      await reconcilePendingPaymentsForCandidate({ uid, candidateId, email: candidateEmail, req }).catch(() => false);
      accessState = findPaymentAndEnrollment();
    }

    const { verifiedPayment, enrollment, hasVerifiedPayment, hasActiveEnrollment } = accessState;

    const isPaidCert = !cert || Number(cert.examFee || 0) > 0 || Number(cert.examFeeUSD || 0) > 0;
    if (isPaidCert && (!hasVerifiedPayment || !hasActiveEnrollment)) {
      logAudit(req, 'UNPAID_EXAM_BLOCKED', 'Security', `Blocked unpaid exam start for ${cert?.name || certId} (${scheduleLevelHint}) by ${candidateEmail || uid}`);
      return res.status(402).json({
        success: false,
        paymentRequired: true,
        message: `Payment Required: You must complete verified payment and enrollment for ${canonicalLevelName(scheduleLevelHint)} before starting this examination.`,
      });
    }

    // Lock the purchased exam level strictly from server-side enrollment / registration / verified payment
    const reg = db.findOne('examRegistrations', r =>
      (schedule.registrationId && (r.registrationId === schedule.registrationId || r.id === schedule.registrationId)) ||
      (matchesCandidate(r) &&
        (r.certificationId === certId || r.certificationCode === certCode || (cert && r.certificationId === cert.id)) &&
        matchesRecordLevel(r, scheduleLevelHint))
    );

    const targetLevel = canonicalLevelName(
      schedule.level ||
      schedule.examLevel ||
      schedule.certificationLevel ||
      enrollment?.certificationLevel ||
      enrollment?.certification_level ||
      verifiedPayment?.certificationLevel ||
      verifiedPayment?.certification_level ||
      reg?.levelName ||
      reg?.selectedExamLevel ||
      cert?.level ||
      'Professional Level'
    );

    const targetExamLevelCode = targetLevel.toLowerCase().includes('foundation')
      ? 'FOUNDATION'
      : (targetLevel.toLowerCase().includes('expert') || targetLevel.toLowerCase().includes('advanced'))
        ? 'EXPERT'
        : 'PROFESSIONAL';

    // Persist locked level on schedule so future calls stay aligned
    if (schedule && schedule.id && schedule.level !== targetLevel) {
      schedule.level = targetLevel;
      schedule.examLevel = targetLevel;
      schedule.certificationLevel = targetLevel;
      try {
        db.updateDoc('examSchedules', schedule.id, schedule);
      } catch (_) {}
    }

    // Load authoritative Admin Exam Level Configuration
    const allExamLevels = db.getCollection('examLevels') || [];
    const levelConfig = allExamLevels.find(l =>
      (l.certificationId === certId || (cert && l.certificationId === cert.id) || (cert && l.certificationCode === cert.code)) &&
      l.levelName?.toLowerCase() === targetLevel.toLowerCase()
    ) || allExamLevels.find(l => l.levelName?.toLowerCase() === targetLevel.toLowerCase());

    const durationMinutes = Number(levelConfig?.examDuration || enrollment?.examDuration || schedule.durationMinutes || (cert?.duration ? parseInt(cert.duration) : 90));
    const passingPercentage = Number(levelConfig?.passingPercentage || enrollment?.passingPercentage || cert?.passingCriteria || 70);
    const allowedAttempts = Number(levelConfig?.allowedAttempts || schedule.allowedAttempts || 3);
    const configuredQuestionCount = Number(levelConfig?.totalQuestions || 0);
    const totalMarks = Number(levelConfig?.totalMarks || 0);
    const easyPct = Number(levelConfig?.easyPercentage ?? (targetExamLevelCode === 'FOUNDATION' ? 60 : targetExamLevelCode === 'EXPERT' ? 10 : 30));
    const intermediatePct = Number(levelConfig?.intermediatePercentage ?? (targetExamLevelCode === 'FOUNDATION' ? 30 : targetExamLevelCode === 'EXPERT' ? 40 : 50));
    const hardPct = Number(levelConfig?.hardPercentage ?? (targetExamLevelCode === 'FOUNDATION' ? 10 : targetExamLevelCode === 'EXPERT' ? 50 : 20));
    const negativeMarkingEnabled = Boolean(levelConfig?.negativeMarkingEnabled);
    const negativeMarkingValue = Number(levelConfig?.negativeMarkingValue || 0);

    // Check attempt eligibility against configured maximum attempts for this exam level within active enrollment cycle (atomic concurrency safe)
    const activeCycleNumber = Number(schedule?.attemptCycle || enrollment?.attemptCycle || 1);
    const activeCycleRef = {
      attemptCycle: activeCycleNumber,
      cycleStartedAt: schedule?.cycleStartedAt || enrollment?.cycleStartedAt || null,
    };
    const attemptLockKey = `${uid || candidateId || candidateEmail}__${cert?.id || certId || certCode || 'cert'}__${targetExamLevelCode}_c${activeCycleNumber}`.replace(/[^a-zA-Z0-9_-]/g, '_');
    const allAttemptsForCert = db.find('examAttempts', a =>
      isAttemptInActiveCycle(a, activeCycleRef) &&
      matchesCandidate(a) &&
      (a.certificationId === certId || (cert && a.certificationId === cert.id) || (certCode && a.certificationCode === certCode)) &&
      matchesRecordLevel(a, targetLevel)
    );
    const completedAttemptsForCert = allAttemptsForCert.filter(a => a.status === 'completed' || a.submitted === true);
    const inProgressAttemptsForCert = allAttemptsForCert.filter(a => a.status === 'in-progress');
    const forceNewAttempt = req.query?.forceNewAttempt === 'true' || req.query?.forceNewAttempt === '1' || Boolean(req.body?.forceNewAttempt);

    if (completedAttemptsForCert.length >= allowedAttempts) {
      return res.status(403).json({
        success: false,
        code: 'MAX_ATTEMPTS_REACHED',
        examStatus: 'Failed – Maximum Attempts Reached',
        reEnrollRequired: true,
        message: 'You have reached the maximum number of attempts. Please re-enroll to continue.',
      });
    }

    // Check total active + completed attempts if forcing a brand-new attempt (prevents concurrent over-allocation)
    if (forceNewAttempt && (completedAttemptsForCert.length + inProgressAttemptsForCert.length) >= allowedAttempts) {
      return res.status(403).json({
        success: false,
        code: 'MAX_ATTEMPTS_REACHED',
        message: `Maximum attempts reached (${allowedAttempts}/${allowedAttempts}) for ${targetLevel}. Please submit or finish your active attempt.`,
      });
    }

    // Transactional attempt-slot reservation in Firestore when creating a new attempt (prevents concurrent bypass)
    const fsDb = getFirestore();
    if (fsDb && (!inProgressAttemptsForCert.length || forceNewAttempt)) {
      const slotExceeded = await fsDb.runTransaction(async (tx) => {
        const lockRef = fsDb.collection('counters').doc(`attempt_lock_${attemptLockKey}`);
        const lockSnap = await tx.get(lockRef);
        const currentCount = lockSnap.exists ? Number(lockSnap.data()?.usedAttempts || 0) : completedAttemptsForCert.length;
        const effectiveUsed = Math.max(currentCount, completedAttemptsForCert.length);
        if (effectiveUsed >= allowedAttempts) {
          return true;
        }
        tx.set(
          lockRef,
          {
            id: `attempt_lock_${attemptLockKey}`,
            usedAttempts: effectiveUsed + 1,
            allowedAttempts,
            candidateUid: uid,
            candidateId: schedule.candidateId || candidateId || null,
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        );
        return false;
      }).catch(() => false);
      if (slotExceeded) {
        return res.status(403).json({
          success: false,
          code: 'MAX_ATTEMPTS_REACHED',
          message: `Maximum attempts reached (${allowedAttempts}/${allowedAttempts}) for ${targetLevel}.`,
        });
      }
    }

    const activeCertCode = (cert?.code || certCode || '').toUpperCase();
    const activeCertId = cert?.id || certId;

    // 1. Strict Certification Isolation: fetch ONLY questions belonging to this enrolled certification
    const certQuestions = db.find('questions', q => {
      if (activeCertId && (q.certificationId === activeCertId || q.certificationId === certId)) return true;
      if (activeCertCode && q.certificationCode) {
        const qCode = q.certificationCode.toUpperCase();
        if (qCode === activeCertCode || (certCode && qCode === certCode.toUpperCase())) return true;
        if (activeCertCode.includes('PW') && (qCode.includes('PW') || qCode.includes('ST-CP'))) return true;
        if (activeCertCode.includes('ST-CP') && (qCode.includes('ST-CP') || qCode.includes('PW'))) return true;
      }
      return false;
    });

    // 2. Strict Level Isolation: assign ONLY questions for the purchased exam level (never Foundation/Expert when Professional was purchased)
    const levelQuestions = certQuestions.filter(q => {
      const qLvl = (q.level || q.examLevel || '').toLowerCase().trim();
      const tLvl = targetLevel.toLowerCase().trim();
      if (!qLvl) return false;
      if (qLvl === tLvl) return true;
      if (tLvl.includes('foundation') && qLvl.includes('foundation')) return true;
      if (tLvl.includes('professional') && qLvl.includes('professional')) return true;
      if ((tLvl.includes('advanced') || tLvl.includes('expert')) && (qLvl.includes('advanced') || qLvl.includes('expert'))) return true;
      return false;
    });

    function shuffleArray(arr) {
      const copy = [...arr];
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      return copy;
    }

    const normalizeDiff = (q) => {
      const d = (q.difficulty || '').toLowerCase().trim();
      if (d === 'easy' || d === 'beginner' || d === 'foundation' || d === 'basic') return 'easy';
      if (d === 'hard' || d === 'expert' || d === 'advanced' || d === 'difficult') return 'hard';
      return 'intermediate';
    };

    // 3. Apply configured question count & Easy / Intermediate / Hard difficulty distribution
    const sourcePool = levelQuestions.length > 0 ? levelQuestions : certQuestions;
    let selectedQuestions = [];
    if (sourcePool.length > 0) {
      const targetCount = configuredQuestionCount > 0 ? Math.min(configuredQuestionCount, sourcePool.length) : sourcePool.length;
      const easyPool = shuffleArray(sourcePool.filter(q => normalizeDiff(q) === 'easy'));
      const interPool = shuffleArray(sourcePool.filter(q => normalizeDiff(q) === 'intermediate'));
      const hardPool = shuffleArray(sourcePool.filter(q => normalizeDiff(q) === 'hard'));

      const pctSum = (easyPct + intermediatePct + hardPct) || 100;
      const easyQuota = Math.round((targetCount * easyPct) / pctSum);
      const hardQuota = Math.round((targetCount * hardPct) / pctSum);
      const interQuota = Math.max(0, targetCount - easyQuota - hardQuota);

      const pickedIds = new Set();
      const pickFrom = (pool, count) => {
        const picked = [];
        for (const item of pool) {
          if (picked.length >= count) break;
          if (!pickedIds.has(item.id)) {
            pickedIds.add(item.id);
            picked.push(item);
          }
        }
        return picked;
      };

      selectedQuestions = [
        ...pickFrom(easyPool, easyQuota),
        ...pickFrom(interPool, interQuota),
        ...pickFrom(hardPool, hardQuota),
      ];

      // Fill any shortfall up to targetCount from remaining questions in the SAME certification & level pool
      if (selectedQuestions.length < targetCount) {
        const remaining = shuffleArray(sourcePool.filter(q => !pickedIds.has(q.id)));
        selectedQuestions.push(...remaining.slice(0, targetCount - selectedQuestions.length));
      }
    }

    let questions = selectedQuestions;

    if (!questions || questions.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'No examination questions found in the database for this certification level. Please contact support@aiicqb.org.',
      });
    }

    // Check if there is already an unsubmitted in-progress attempt for this candidate and schedule
    // Reuse its saved sanitizedQuestions + questionMap verbatim so concurrent/StrictMode calls
    // NEVER re-shuffle options and cause an answer-key mismatch on submit.
    let attempt = db.find('examAttempts', a =>
      (a.scheduleId === schedule.id || a.scheduleId === schedule.scheduleId) &&
      (a.candidateUid === uid || a.candidateId === schedule.candidateId) &&
      a.status === 'in-progress'
    ).slice(-1)[0];

    let sanitizedQuestions;
    let questionMap;
    let attemptId;

    const canReuseAttempt =
      attempt &&
      Array.isArray(attempt.sanitizedQuestions) &&
      attempt.sanitizedQuestions.length > 0 &&
      attempt.questionMap &&
      Object.keys(attempt.questionMap).length === attempt.sanitizedQuestions.length &&
      (!attempt.examLevel || attempt.examLevel === targetExamLevelCode);

    if (canReuseAttempt) {
      attemptId = attempt.id || attempt.attemptId;
      // Always strip any legacy answer keys before returning questions to the client
      sanitizedQuestions = attempt.sanitizedQuestions.map(({ correctOptionIndex, explanation, ...safeQ }) => safeQ);
      questionMap = attempt.questionMap;
    } else {
      // 1. RANDOMIZE QUESTION ORDER FOR THIS CANDIDATE (Fisher-Yates Shuffle)
      const randomizedQuestions = shuffleArray(questions);

      // 2. RANDOMIZE ANSWER OPTIONS (A, B, C, D) FOR EACH QUESTION
      questionMap = {};
      sanitizedQuestions = randomizedQuestions.map((q, idx) => {
        const rawOptions = Array.isArray(q.options) && q.options.length > 0 ? q.options : ['True', 'False'];
        const rawCorrectIndex =
          typeof q.correctAnswer === 'number'
            ? q.correctAnswer
            : typeof q.correctOptionIndex === 'number'
              ? q.correctOptionIndex
              : 0;

        // Pair each option with whether it's the correct answer
        const indexedOptions = rawOptions.map((opt, i) => ({
          text: opt,
          isCorrect: i === rawCorrectIndex,
        }));

        // Shuffle options randomly so option positions vary per exam
        const shuffledOptions = shuffleArray(indexedOptions);
        const newCorrectIndex = shuffledOptions.findIndex(o => o.isCorrect);

        questionMap[q.id] = {
          correctOptionIndex: newCorrectIndex >= 0 ? newCorrectIndex : 0,
          originalCorrectAnswer: rawCorrectIndex,
          points: q.points || 10,
          questionType: q.questionType || (q.sampleCode ? 'coding' : 'mcq'),
        };

        return {
          id: q.id,
          number: idx + 1,
          type: q.questionType || (q.sampleCode ? 'coding' : 'mcq'),
          question: q.question,
          options: shuffledOptions.map(o => o.text),
          sampleCode: q.sampleCode || '',
          language: q.language || 'javascript',
          points: q.points || 10,
          difficulty: q.difficulty || 'Intermediate',
        };
      });

      if (attempt && (!attempt.answers || Object.keys(attempt.answers).length === 0)) {
        attemptId = attempt.id || attempt.attemptId;
        attempt.questionMap = questionMap;
        attempt.sanitizedQuestions = sanitizedQuestions;
        attempt.questionOrder = sanitizedQuestions.map(q => q.id);
        attempt.passingPercentage = passingPercentage;
        attempt.allowedAttempts = allowedAttempts;
        attempt.negativeMarkingEnabled = negativeMarkingEnabled;
        attempt.negativeMarkingValue = negativeMarkingValue;
        attempt.levelName = targetLevel;
        attempt.examLevel = targetExamLevelCode;
        db.updateDoc('examAttempts', attempt.id, attempt);
      } else {
        attemptId = `att_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
          attempt = {
          id: attemptId,
          attemptId,
          registrationId: reg?.registrationId || schedule.registrationId || null,
          scheduleId: schedule.id,
          candidateUid: uid,
          candidateId: schedule.candidateId,
          candidateName: schedule.candidateName,
          certificationId: schedule.certificationId,
          certificationName: schedule.certificationName,
          certificationCode: schedule.certificationCode,
          levelId: reg?.levelId || levelConfig?.levelId || null,
          levelName: targetLevel,
          examLevel: targetExamLevelCode,
          attemptCycle: activeCycleNumber,
          attemptNumber: completedAttemptsForCert.length + 1,
          allowedAttempts,
          startTime: new Date().toISOString(),
          durationMinutes,
          passingPercentage,
          negativeMarkingEnabled,
          negativeMarkingValue,
          totalQuestions: sanitizedQuestions.length,
          totalMarks: totalMarks || (sanitizedQuestions.length * 2),
          status: 'in-progress',
          answers: {},
          questionMap,
          sanitizedQuestions,
          questionOrder: sanitizedQuestions.map(q => q.id),
        };
        db.addDoc('examAttempts', attempt);
      }
    }

    // Keep current examStatus until candidate explicitly clicks Start Exam (or keep IN_PROGRESS if resuming)
    const savedAnswers = (attempt?.answers && typeof attempt.answers === 'object') ? attempt.answers : {};
    const remainingSeconds = typeof attempt?.remainingSeconds === 'number' && attempt.remainingSeconds > 0
      ? attempt.remainingSeconds
      : durationMinutes * 60;

    logAudit(
      req,
      'EXAM_INSTRUCTIONS_OPENED',
      'Examination Engine',
      `Candidate ${candidateName} opened instructions for ${schedule.certificationName} (${targetLevel})`
    );

    return res.json({
      success: true,
      attemptId,
      schedule,
      registrationId: reg?.registrationId || schedule.registrationId,
      candidateName: schedule.candidateName,
      candidateId: schedule.candidateId,
      examCode: schedule.examCode || `${schedule.certificationCode}-EXAM`,
      examName: schedule.examName || `${schedule.certificationName} Examination`,
      certificationCode: schedule.certificationCode,
      certificationName: schedule.certificationName,
      level: targetLevel,
      examLevel: targetLevel,
      examLevelCode: targetExamLevelCode,
      certificationLevel: targetLevel,
      questions: sanitizedQuestions,
      savedAnswers,
      remainingSeconds,
      durationMinutes,
      totalQuestions: sanitizedQuestions.length,
      totalMarks: totalMarks || (sanitizedQuestions.length * 2),
      passingPercentage,
      negativeMarkingEnabled,
      negativeMarkingValue,
      difficultyDistribution: { easy: easyPct, intermediate: intermediatePct, hard: hardPct },
      attemptNumber: attempt.attemptNumber || 1,
      allowedAttempts,
      startTime: attempt.startTime,
    });
  } catch (err) {
    console.error('[Exam Start Error]:', err?.message || err);
    return res.status(500).json({ success: false, message: 'Failed to start exam session' });
  }
}

export async function beginExamSession(req, res) {
  try {
    const { attemptId, scheduleId } = req.body || {};
    const uid = req.user?.uid;
    const candidateId = req.user?.candidateId;
    const candidateEmail = req.user?.email;
    const nowIso = new Date().toISOString();

    let attempt = findAttemptByIdOrSchedule(attemptId, scheduleId);
    if (attempt) {
      db.updateDoc('examAttempts', attempt.id, {
        status: 'in-progress',
        startedAt: attempt.startedAt || nowIso,
      });
    }

    const schedule = db.findOne('examSchedules', s =>
      (scheduleId && (s.id === scheduleId || s.scheduleId === scheduleId)) ||
      (attempt?.scheduleId && (s.id === attempt.scheduleId || s.scheduleId === attempt.scheduleId))
    );
    if (schedule) {
      db.updateDoc('examSchedules', schedule.id, {
        examStatus: 'IN_PROGRESS',
        startedAt: schedule.startedAt || nowIso,
      });
    }

    const certId = attempt?.certificationId || schedule?.certificationId;
    const certCode = attempt?.certificationCode || schedule?.certificationCode;
    const beginLevel = canonicalLevelName(attempt?.levelName || schedule?.level || schedule?.examLevel || schedule?.certificationLevel || 'Professional Level');
    const normC = (v) => (v || '').toString().replace(/®/g, '').trim().toLowerCase();

    const matchingEnrs = db.find('enrollments', e =>
      ((uid && e.candidateUid === uid) || (candidateId && (e.candidateId === candidateId || e.candidate_id === candidateId))) &&
      ((certId && e.certificationId === certId) || (certCode && normC(e.certificationCode) === normC(certCode))) &&
      matchesRecordLevel(e, beginLevel)
    );
    matchingEnrs.forEach(enr => {
      if (String(enr.examStatus || '').toUpperCase() !== 'PASSED') {
        db.updateDoc('enrollments', enr.id, {
          examStatus: 'IN_PROGRESS',
          startedAt: enr.startedAt || nowIso,
        });
      }
    });

    if (certId || certCode) {
      await upsertExamEnrollmentAtomic({
        candidateId: candidateId || schedule?.candidateId,
        candidateUid: uid || schedule?.candidateUid,
        candidateEmail: candidateEmail || schedule?.candidateEmail,
        examId: getScopedExamId(certId || certCode, beginLevel),
        certificationId: certId,
        examCode: getLevelExamCode(certCode, beginLevel),
        certificationCode: certCode,
        examName: attempt?.certificationName || schedule?.certificationName,
        examLevel: beginLevel,
        scheduleId: schedule?.id || scheduleId,
        examStatus: 'IN_PROGRESS',
        startedAt: nowIso,
      });
    }

    return res.json({ success: true, examStatus: 'IN_PROGRESS', startedAt: nowIso });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to begin exam session' });
  }
}

function findAttemptByIdOrSchedule(attemptId, scheduleId) {
  // 1. Always prioritize exact attemptId match so older attempts for the same schedule are never mismatched
  if (attemptId) {
    const exact = db.findOne('examAttempts', a => a.id === attemptId || a.attemptId === attemptId);
    if (exact) return exact;
  }
  // 2. Fallback to the latest in-progress attempt for this schedule
  if (scheduleId) {
    const bySchedule = db.find('examAttempts', a => a.scheduleId === scheduleId || a.schedule_id === scheduleId);
    const activeInProgress = bySchedule.filter(a => a.status === 'in-progress');
    if (activeInProgress.length > 0) return activeInProgress[activeInProgress.length - 1];
    if (bySchedule.length > 0) return bySchedule[bySchedule.length - 1];
  }
  return null;
}

export async function submitExam(req, res) {
  try {
    await db.hydrateCollections([
      'examAttempts',
      'examSchedules',
      'examEnrollments',
      'enrollments',
      'payments',
      'questions',
      'certifications',
      'examLevels',
      'results',
      'certificates',
      'systemSettings',
    ]);
    const {
      attemptId,
      answers = {},
      scheduleId,
      certificationId: bodyCertId,
      examLevel: bodyExamLevel,
      passingPercentage: bodyPassingPct,
      durationMinutes: bodyDurationMins,
    } = req.body || {};
    const uid = req.user?.uid;
    if (!uid) {
      return res.status(401).json({ success: false, message: 'Authentication required to submit an examination.' });
    }
    const candidateId = req.user?.candidateId || '';
    const candidateEmail = (req.user?.email || '').toLowerCase().trim();

    await hydrateCandidateStateFromFirestore(uid, candidateId, candidateEmail).catch(() => false);

    // Hydrate specific attempt directly from Firestore if started on another serverless container
    const fsDb = getFirestore();
    if (fsDb && attemptId && !db.findOne('examAttempts', a => a.id === attemptId || a.attemptId === attemptId)) {
      const attSnap = await fsDb.collection('examAttempts').doc(String(attemptId)).get().catch(() => null);
      if (attSnap?.exists) {
        db.hydrateDoc('examAttempts', attSnap.id, { id: attSnap.id, ...attSnap.data() });
      }
    }

    let attempt = findAttemptByIdOrSchedule(attemptId, scheduleId);

    // Reconstruct attempt cleanly from verified paid enrollment / schedule if serverless container lacked local state
    if (!attempt) {
      const unwrappedSchedId = String(scheduleId || '').replace(/^sch_(?:pay_)?/, '');
      const isOwner = (rec) => matchesCandidateEnrollment(rec, uid, candidateId, candidateEmail);

      let schedule = db.findOne('examSchedules', s =>
        isOwner(s) &&
        ((scheduleId && (s.id === scheduleId || s.scheduleId === scheduleId || s.id === unwrappedSchedId)) ||
          (bodyCertId && s.certificationId === bodyCertId && (!bodyExamLevel || matchesRecordLevel(s, bodyExamLevel))))
      );

      if (!schedule) {
        const paidRec =
          db.findOne('examEnrollments', e =>
            isOwner(e) &&
            String(e.paymentStatus || '').toUpperCase() === 'PAID' &&
            (e.id === unwrappedSchedId ||
              e.enrollmentId === unwrappedSchedId ||
              e.scheduleId === scheduleId ||
              (bodyCertId && e.certificationId === bodyCertId && (!bodyExamLevel || matchesRecordLevel(e, bodyExamLevel))))
          ) ||
          db.findOne('enrollments', e =>
            isOwner(e) &&
            ['PAID', 'COMPLETED', 'ENROLLED'].includes(String(e.paymentStatus || e.status || '').toUpperCase()) &&
            (e.id === unwrappedSchedId || (bodyCertId && e.certificationId === bodyCertId && (!bodyExamLevel || matchesRecordLevel(e, bodyExamLevel))))
          ) ||
          db.findOne('payments', p =>
            isOwner(p) &&
            (p.payment_status === 'successful' || p.paymentStatus === 'success') &&
            (bodyCertId ? p.certificationId === bodyCertId : true)
          );

        if (paidRec) {
          schedule = {
            id: scheduleId || paidRec.scheduleId || `sch_${paidRec.id}`,
            scheduleId: scheduleId || paidRec.scheduleId || `sch_${paidRec.id}`,
            candidateUid: uid,
            candidateId: candidateId || paidRec.candidateId || '',
            candidateName: req.user?.fullName || paidRec.candidateName || 'Candidate',
            candidateEmail: candidateEmail || paidRec.candidateEmail || '',
            certificationId: bodyCertId || paidRec.certificationId,
            certificationName: paidRec.examName || paidRec.certificationName || 'Certification Examination',
            certificationCode: paidRec.certificationCode,
            certificationLevel: canonicalLevelName(bodyExamLevel || paidRec.examLevel || paidRec.certificationLevel || 'Professional Level'),
            durationMinutes: Number(bodyDurationMins || paidRec.examDuration || 90),
          };
        }
      }

      const resolvedCertId = bodyCertId || schedule?.certificationId;
      const cert = db.findOne('certifications', c =>
        (resolvedCertId && (c.id === resolvedCertId || c.code === resolvedCertId)) ||
        (schedule?.certificationCode && c.code === schedule.certificationCode)
      );
      if (!schedule && !cert) {
        return res.status(404).json({ success: false, message: 'Examination attempt or active enrollment not found in database.' });
      }

      const fallbackLevel = canonicalLevelName(
        bodyExamLevel || schedule?.certificationLevel || schedule?.level || cert?.level || 'Professional Level'
      );
      attempt = {
        id: attemptId || `att_${Date.now()}`,
        attemptId: attemptId || `att_${Date.now()}`,
        scheduleId: schedule?.id || scheduleId || `sch_${resolvedCertId}`,
        candidateUid: uid,
        candidateId: candidateId || schedule?.candidateId || '',
        candidateName: req.user?.fullName || schedule?.candidateName || '',
        candidateEmail: candidateEmail || schedule?.candidateEmail || '',
        certificationId: cert?.id || resolvedCertId,
        certificationName: cert?.name || schedule?.certificationName || 'Certification Examination',
        certificationCode: cert?.code || schedule?.certificationCode || 'AIICQB',
        levelName: fallbackLevel,
        passingPercentage: Number(bodyPassingPct || cert?.passingCriteria || 70),
        startTime: new Date().toISOString(),
        durationMinutes: Number(bodyDurationMins || schedule?.durationMinutes || cert?.duration || 90),
        status: 'in-progress',
        answers: answers || {},
      };
      db.addDoc('examAttempts', attempt);
    }

    const safeAnswers = answers && typeof answers === 'object' ? answers : {};

    // Evaluate against randomized question and answer mapping with optional negative marking
    let totalScore = 0;
    let maxScore = 0;
    let totalQuestionsCount = 0;
    let answeredCount = 0;
    let correctCount = 0;
    let wrongCount = 0;
    let unansweredCount = 0;
    let negativePenaltyDeducted = 0;
    const negEnabled = Boolean(attempt.negativeMarkingEnabled);
    const negPenalty = Number(attempt.negativeMarkingValue || 0);

    if (attempt.questionMap && Object.keys(attempt.questionMap).length > 0) {
      const entries = Object.entries(attempt.questionMap);
      totalQuestionsCount = entries.length;
      entries.forEach(([qId, meta]) => {
        const qPoints = Number(meta.points) || 2;
        maxScore += qPoints;
        const candidateAns = safeAnswers[qId];
        const hasAnswer = candidateAns !== undefined && candidateAns !== null && String(candidateAns).trim() !== '';

        if (!hasAnswer) {
          unansweredCount += 1;
          return;
        }
        answeredCount += 1;

        if ((meta.questionType || 'mcq').toLowerCase() === 'mcq') {
          if (Number(candidateAns) === Number(meta.correctOptionIndex)) {
            totalScore += qPoints;
            correctCount += 1;
          } else {
            wrongCount += 1;
            if (negEnabled && negPenalty > 0) {
              totalScore -= negPenalty;
              negativePenaltyDeducted += negPenalty;
            }
          }
        } else if ((meta.questionType || '').toLowerCase() === 'coding') {
          if (String(candidateAns).trim().length > 30) {
            totalScore += qPoints;
            correctCount += 1;
          } else {
            wrongCount += 1;
          }
        }
      });
    } else {
      // Fallback: evaluate against level-scoped DB questions when randomized map wasn't cached in container
      const targetFallbackLvl = canonicalLevelName(attempt.levelName || bodyExamLevel || 'Professional Level').toLowerCase();
      const certQuestions = db.find('questions', q => q.certificationId === attempt.certificationId || q.certificationCode === attempt.certificationCode);
      const levelScopedQs = certQuestions.filter(q => {
        const ql = (q.level || q.examLevel || '').toLowerCase();
        if (targetFallbackLvl.includes('foundation')) return ql.includes('foundation') || ql.includes('beginner');
        if (targetFallbackLvl.includes('expert') || targetFallbackLvl.includes('advanced')) return ql.includes('expert') || ql.includes('advanced');
        return ql.includes('professional') || ql.includes('intermediate') || !ql;
      });
      const pool = levelScopedQs.length > 0 ? levelScopedQs : certQuestions;
      const answeredIds = new Set(Object.keys(safeAnswers));
      const matchedAnsweredPool = answeredIds.size > 0 ? pool.filter(q => answeredIds.has(q.id)) : [];
      const questions = matchedAnsweredPool.length > 0 ? matchedAnsweredPool : pool;
      if (questions.length > 0) {
        totalQuestionsCount = questions.length;
        questions.forEach(q => {
          const qPoints = Number(q.points) || 2;
          maxScore += qPoints;
          const candidateAns = safeAnswers[q.id];
          const hasAnswer = candidateAns !== undefined && candidateAns !== null && String(candidateAns).trim() !== '';
          if (!hasAnswer) {
            unansweredCount += 1;
            return;
          }
          answeredCount += 1;
          if ((q.questionType || 'mcq').toLowerCase() === 'mcq') {
            if (Number(candidateAns) === Number(q.correctAnswer ?? q.correctOptionIndex)) {
              totalScore += qPoints;
              correctCount += 1;
            } else {
              wrongCount += 1;
              if (negEnabled && negPenalty > 0) {
                totalScore -= negPenalty;
                negativePenaltyDeducted += negPenalty;
              }
            }
          } else if ((q.questionType || '').toLowerCase() === 'coding') {
            if (String(candidateAns).trim().length > 30) {
              totalScore += qPoints;
              correctCount += 1;
            } else {
              wrongCount += 1;
            }
          }
        });
      }
    }

    totalScore = Math.max(0, Number(totalScore.toFixed(2)));
    negativePenaltyDeducted = Number(negativePenaltyDeducted.toFixed(2));
    // Resolve dynamic passing threshold & allowed attempts from saved attempt or level configuration
    const allLevelsForSubmit = db.getCollection('examLevels') || [];
    const submitLevelCfg = allLevelsForSubmit.find(
      l =>
        (l.certificationId === attempt.certificationId || l.certificationCode === attempt.certificationCode) &&
        attempt.levelName &&
        l.levelName?.toLowerCase() === attempt.levelName.toLowerCase()
    );
    const effectivePassingPct = Number(attempt.passingPercentage || submitLevelCfg?.passingPercentage || 70);
    const maxAttemptsAllowed = Number(attempt.allowedAttempts || submitLevelCfg?.allowedAttempts || 3);
    const percentage = maxScore > 0 ? Math.round((totalScore / maxScore) * 100) : 0;
    const passed = percentage >= effectivePassingPct;
    const submitTime = new Date().toISOString();

    // Update attempt
    db.updateDoc('examAttempts', attempt.id, {
      status: 'completed',
      submitted: true,
      answers: safeAnswers,
      score: totalScore,
      maxScore,
      totalQuestions: totalQuestionsCount,
      answeredCount,
      correctCount,
      wrongCount,
      unansweredCount,
      negativePenaltyDeducted,
      passingPercentage: effectivePassingPct,
      allowedAttempts: maxAttemptsAllowed,
      percentage,
      passed,
      submitTime,
    });

    // Update schedule only if passed; if failed, it stays in upcoming exams only
    const normC = (str) => (str || '').replace(/®/g, '').trim().toLowerCase();
    const attemptLevelHint = canonicalLevelName(attempt.levelName || attempt.certificationLevel || attempt.examLevel || 'Professional Level');
    let schedule = db.findOne('examSchedules', s =>
      (attempt.scheduleId && (s.id === attempt.scheduleId || s.scheduleId === attempt.scheduleId)) ||
      (scheduleId && (s.id === scheduleId || s.scheduleId === scheduleId)) ||
      ((s.candidateUid === uid || (req.user?.email && s.candidateEmail?.toLowerCase() === req.user.email.toLowerCase())) &&
        (s.certificationId === attempt.certificationId ||
          (s.certificationCode && attempt.certificationCode && normC(s.certificationCode) === normC(attempt.certificationCode))) &&
        matchesRecordLevel(s, attemptLevelHint))
    );
    if (schedule && passed) {
      db.updateDoc('examSchedules', schedule.id, {
        status: 'completed',
        passed: true,
        percentage,
      });
    }

    const resolvedCredentialLevel = canonicalLevelName(attempt.levelName || schedule?.certificationLevel || schedule?.level || 'Professional Level');
    const scopedSubmitExamId = getScopedExamId(attempt.certificationId || attempt.certificationCode, resolvedCredentialLevel);
    const scopedSubmitExamCode = getLevelExamCode(attempt.certificationCode, resolvedCredentialLevel);

    // Result record (scoped to exact level)
    const resultRecord = {
      id: `res_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      attemptId: attempt.id,
      scheduleId: attempt.scheduleId,
      candidateUid: uid,
      candidateId: attempt.candidateId,
      candidateEmail: req.user?.email || attempt.candidateEmail || '',
      candidateName: attempt.candidateName,
      certificationId: attempt.certificationId,
      examId: scopedSubmitExamId,
      examCode: scopedSubmitExamCode,
      certificationName: attempt.certificationName,
      certificationCode: attempt.certificationCode,
      certificationLevel: resolvedCredentialLevel,
      examLevel: resolvedCredentialLevel,
      levelName: resolvedCredentialLevel,
      score: totalScore,
      maxScore,
      percentage,
      passingThreshold: effectivePassingPct,
      passed,
      examStatus: passed ? 'Passed' : 'Failed',
      issueCertificateEligible: passed,
      publishedAt: submitTime,
    };
    db.addDoc('results', resultRecord);

    let certificate = null;
    let retakeGranted = false;
    let retakeScheduleRecord = null;
    const candidateName = req.user?.fullName || attempt.candidateName || 'Candidate';
    const effectiveCandidateId = candidateId || attempt.candidateId || '';

    if (passed) {
      // Auto-issue official AICQB certificate with the exact purchased exam level!
      certificate = await generateCertificate({
        candidateUid: uid,
        candidateName,
        candidateId: effectiveCandidateId,
        candidateEmail: req.user?.email || attempt.candidateEmail,
        certificationId: attempt.certificationId,
        certificationName: attempt.certificationName,
        certificationCode: attempt.certificationCode,
        credentialLevel: resolvedCredentialLevel,
        domainCode: (attempt.certificationCode || 'TECH').split('-')[1] || 'TECH',
        percentage,
        passingThreshold: effectivePassingPct,
      });

      // Update candidate profile counts
      const cand = db.findOne('candidates', c => c.uid === uid || (req.user?.email && c.email?.toLowerCase() === req.user.email.toLowerCase()));
      if (cand) {
        db.updateDoc('candidates', cand.id, {
          certificatesEarnedCount: (cand.certificatesEarnedCount || 0) + 1,
          upcomingExamsCount: Math.max(0, (cand.upcomingExamsCount || 1) - 1),
        });
      }

      // Update ONLY matching enrollments for this candidate + certification + purchased level to completed
      const normCodeMatch = (v) => (v || '').replace(/®/g, '').trim().toLowerCase();
      const matchingEnrollments = db.find(
        'enrollments',
        e =>
          (e.candidateUid === uid || e.candidateId === attempt.candidateId || e.candidateId === effectiveCandidateId) &&
          (e.certificationId === attempt.certificationId ||
            (attempt.certificationCode && normCodeMatch(e.certificationCode) === normCodeMatch(attempt.certificationCode))) &&
          matchesRecordLevel(e, resolvedCredentialLevel)
      );
      matchingEnrollments.forEach((enr) => {
        db.updateDoc('enrollments', enr.id, {
          status: 'completed',
          examStatus: 'PASSED',
          progressPercentage: 100,
          completedAt: submitTime,
        });
      });

      const passResultObj = {
        score: totalScore,
        maxScore,
        percentage,
        passed: true,
        grade: certificate?.grade || (percentage >= 90 ? 'Grade A+ (Distinction)' : percentage >= 80 ? 'Grade A (Merit)' : 'Grade B (Pass)'),
        attemptNumber: attempt.attemptNumber || 1,
        certificateNo: certificate?.certificateNo || null,
      };

      await upsertExamEnrollmentAtomic({
        candidateId: effectiveCandidateId,
        candidateUid: uid,
        candidateEmail: req.user?.email || attempt.candidateEmail,
        examId: scopedSubmitExamId,
        certificationId: attempt.certificationId,
        examCode: scopedSubmitExamCode,
        certificationCode: attempt.certificationCode,
        examName: attempt.certificationName,
        examLevel: resolvedCredentialLevel,
        examStatus: 'COMPLETED',
        paymentStatus: 'PAID',
        enrollmentStatus: 'ENROLLED',
        completedAt: submitTime,
        result: passResultObj,
      });

      // Mark ONLY schedules for this candidate + certification + level as completed
      const matchingSchedules = db.find(
        'examSchedules',
        s =>
          (schedule && s.id === schedule.id) ||
          ((s.candidateUid === uid || s.candidateId === attempt.candidateId || s.candidateId === effectiveCandidateId) &&
            (s.certificationId === attempt.certificationId ||
              (attempt.certificationCode && normCodeMatch(s.certificationCode) === normCodeMatch(attempt.certificationCode))) &&
            matchesRecordLevel(s, resolvedCredentialLevel))
      );
      matchingSchedules.forEach((sched) => {
        db.updateDoc('examSchedules', sched.id, {
          candidateUid: uid,
          candidateId: effectiveCandidateId,
          candidateName,
          status: 'completed',
          passed: true,
          percentage,
          score: totalScore,
          certificateNo: certificate?.certificateNo,
          completedAt: submitTime,
          updatedAt: submitTime,
        });
      });
    } else {
      // -------------------------------------------------------------------
      // FAILED ATTEMPT: STRICTLY DO NOT GENERATE CERTIFICATE
      // ALLOW CANDIDATE A MAXIMUM OF 2 RETAKES (TOTAL 3 ATTEMPTS) PER LEVEL
      // -------------------------------------------------------------------
      certificate = null;

      // Check completed attempts in current active cycle for this candidate, certification AND level
      const activeSubmitCycleRef = {
        attemptCycle: Number(attempt.attemptCycle || schedule?.attemptCycle || 1),
        cycleStartedAt: schedule?.cycleStartedAt || null,
      };
      const completedPriorAttempts = db.find(
        'examAttempts',
        a =>
          isAttemptInActiveCycle(a, activeSubmitCycleRef) &&
          (a.candidateUid === uid || (req.user?.email && a.candidateEmail === req.user.email)) &&
          (a.certificationId === attempt.certificationId || a.certificationCode === attempt.certificationCode) &&
          matchesRecordLevel(a, resolvedCredentialLevel) &&
          (a.status === 'completed' || a.submitted === true)
      );
      const attemptCount = Math.max(1, completedPriorAttempts.length);
      const failResultObj = {
        score: totalScore,
        maxScore,
        percentage,
        passed: false,
        grade: 'Fail',
        attemptNumber: attemptCount,
        attemptCycle: activeSubmitCycleRef.attemptCycle,
        examStatus: attemptCount < maxAttemptsAllowed ? 'Failed' : 'Failed – Maximum Attempts Reached',
      };

      if (attemptCount < maxAttemptsAllowed) {
        retakeGranted = true;
        const retakeNumber = attemptCount + 1;
        const now = new Date();
        const day = String(now.getDate()).padStart(2, '0');
        const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        const monthYear = `${monthNames[now.getMonth()]} ${now.getFullYear()}`;

        const retakeId = `sch_retake_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
        retakeScheduleRecord = {
          id: schedule ? schedule.id : retakeId,
          scheduleId: schedule ? schedule.id : retakeId,
          candidateUid: uid,
          candidateId,
          candidateName,
          candidateEmail: req.user?.email || attempt.candidateEmail,
          certificationId: attempt.certificationId,
          certificationName: attempt.certificationName,
          certificationCode: attempt.certificationCode,
          certificationLevel: resolvedCredentialLevel,
          level: resolvedCredentialLevel,
          examLevel: resolvedCredentialLevel,
          examId: scopedSubmitExamId,
          examName: `${attempt.certificationName} (Retake - Attempt ${retakeNumber} of ${maxAttemptsAllowed})`,
          examCode: scopedSubmitExamCode,
          scheduledDate: now.toISOString().split('T')[0],
          scheduledDateDay: day,
          scheduledDateMonth: monthYear,
          scheduledTime: '10:00 AM – 11:30 AM (IST)',
          mode: `Online Proctored (Retake Attempt ${retakeNumber} of ${maxAttemptsAllowed})`,
          durationMinutes: attempt.durationMinutes || 90,
          status: 'scheduled',
          isRetake: true,
          retakeAttemptNumber: retakeNumber,
          totalAttemptsAllowed: maxAttemptsAllowed,
          attemptsCompleted: Math.min(maxAttemptsAllowed, attemptCount),
          attemptsRemaining: Math.max(0, maxAttemptsAllowed - attemptCount),
          lastAttemptScore: totalScore,
          lastAttemptPercentage: percentage,
          passed: false,
          createdAt: new Date().toISOString(),
        };

        if (schedule) {
          db.updateDoc('examSchedules', schedule.id, {
            candidateUid: uid,
            candidateId: effectiveCandidateId,
            candidateName,
            status: 'scheduled', // STRICTLY REMAIN IN UPCOMING EXAMS ONLY
            passed: false,
            percentage,
            score: totalScore,
            certificateNo: null,
            retakeGranted: true,
            isRetake: true,
            retakeAttemptNumber: retakeNumber,
            totalAttemptsAllowed: maxAttemptsAllowed,
            allowedAttempts: maxAttemptsAllowed,
            attemptsCompleted: Math.min(maxAttemptsAllowed, attemptCount),
            attemptsRemaining: Math.max(0, maxAttemptsAllowed - attemptCount),
            examName: `${attempt.certificationName} (Retake - Attempt ${retakeNumber} of ${maxAttemptsAllowed})`,
            scheduledTime: '10:00 AM – 11:30 AM (IST)',
          });
        } else {
          db.addDoc('examSchedules', retakeScheduleRecord);
        }

        // Keep enrollment for this level PAID & active while attempts remain
        const normCodeFail = (v) => (v || '').replace(/®/g, '').trim().toLowerCase();
        const matchingEnrsFail = db.find(
          'enrollments',
          e =>
            (e.candidateUid === uid || e.candidateId === attempt.candidateId || e.candidateId === effectiveCandidateId) &&
            (e.certificationId === attempt.certificationId ||
              (attempt.certificationCode && normCodeFail(e.certificationCode) === normCodeFail(attempt.certificationCode))) &&
            matchesRecordLevel(e, resolvedCredentialLevel)
        );
        matchingEnrsFail.forEach((enr) => {
          db.updateDoc('enrollments', enr.id, {
            status: 'PAID',
            paymentStatus: 'PAID',
            enrollmentStatus: 'ENROLLED',
            examStatus: 'FAILED',
            retakeEligible: true,
            attemptsCompleted: Math.min(maxAttemptsAllowed, attemptCount),
            attemptsRemaining: Math.max(0, maxAttemptsAllowed - attemptCount),
            totalAttemptsAllowed: maxAttemptsAllowed,
            lastAttemptPercentage: percentage,
          });
        });

        await upsertExamEnrollmentAtomic({
          candidateId: effectiveCandidateId,
          candidateUid: uid,
          candidateEmail: req.user?.email || attempt.candidateEmail,
          examId: scopedSubmitExamId,
          certificationId: attempt.certificationId,
          examCode: scopedSubmitExamCode,
          certificationCode: attempt.certificationCode,
          examName: attempt.certificationName,
          examLevel: resolvedCredentialLevel,
          examStatus: 'ENROLLED',
          paymentStatus: 'PAID',
          enrollmentStatus: 'ENROLLED',
          allowResetForRetake: true,
          result: failResultObj,
        });

        const cand = db.findOne('candidates', c => c.uid === uid || (req.user?.email && c.email?.toLowerCase() === req.user.email.toLowerCase()));
        if (cand) {
          db.updateDoc('candidates', cand.id, {
            upcomingExamsCount: Math.max(1, cand.upcomingExamsCount || 1),
          });
        }
      } else {
        retakeGranted = false;
        if (schedule) {
          db.updateDoc('examSchedules', schedule.id, {
            status: 'exhausted',
            examStatus: 'Failed – Maximum Attempts Reached',
            reEnrollRequired: true,
            passed: false,
            retakeGranted: false,
            totalAttemptsAllowed: maxAttemptsAllowed,
            allowedAttempts: maxAttemptsAllowed,
            attemptsCompleted: attemptCount,
            attemptsRemaining: 0,
            nextAttemptEligibility: false,
          });
        }
        // Only once ALL attempts for this level are exhausted, mark level enrollment as Failed – Maximum Attempts Reached
        const normCodeExh = (v) => (v || '').replace(/®/g, '').trim().toLowerCase();
        const matchingEnrsExh = db.find(
          'enrollments',
          e =>
            (e.candidateUid === uid || e.candidateId === attempt.candidateId || e.candidateId === effectiveCandidateId) &&
            (e.certificationId === attempt.certificationId ||
              (attempt.certificationCode && normCodeExh(e.certificationCode) === normCodeExh(attempt.certificationCode))) &&
            matchesRecordLevel(e, resolvedCredentialLevel)
        );
        matchingEnrsExh.forEach((enr) => {
          db.updateDoc('enrollments', enr.id, {
            status: 'exhausted',
            enrollmentStatus: 'FAILED_MAX_ATTEMPTS',
            examStatus: 'Failed – Maximum Attempts Reached',
            reEnrollRequired: true,
            retakeEligible: false,
            attemptsCompleted: attemptCount,
            attemptsRemaining: 0,
            totalAttemptsAllowed: maxAttemptsAllowed,
          });
        });

        await upsertExamEnrollmentAtomic({
          candidateId: effectiveCandidateId,
          candidateUid: uid,
          candidateEmail: req.user?.email || attempt.candidateEmail,
          examId: scopedSubmitExamId,
          certificationId: attempt.certificationId,
          examCode: scopedSubmitExamCode,
          certificationCode: attempt.certificationCode,
          examName: attempt.certificationName,
          examLevel: resolvedCredentialLevel,
          examStatus: 'FAILED_MAX_ATTEMPTS',
          paymentStatus: 'PAID',
          enrollmentStatus: 'FAILED_MAX_ATTEMPTS',
          attemptCycle: activeSubmitCycleRef.attemptCycle,
          cycleStartedAt: activeSubmitCycleRef.cycleStartedAt,
          attemptsCompleted: attemptCount,
          attemptsRemaining: 0,
          totalAttemptsAllowed: maxAttemptsAllowed,
          allowResetForRetake: true,
          completedAt: submitTime,
          result: failResultObj,
        });
      }
    }

    const calculatedGrade =
      certificate?.grade ||
      (!passed
        ? 'Fail'
        : percentage >= 90
          ? 'Grade A+ (Distinction)'
          : percentage >= 80
            ? 'Grade A (Merit)'
            : 'Grade B (Pass)');

    const activeCountCycleRef = {
      attemptCycle: Number(attempt.attemptCycle || schedule?.attemptCycle || 1),
      cycleStartedAt: schedule?.cycleStartedAt || null,
    };
    const completedCountAll = Math.max(
      1,
      db.find(
        'examAttempts',
        a =>
          isAttemptInActiveCycle(a, activeCountCycleRef) &&
          (a.candidateUid === uid || (req.user?.email && a.candidateEmail === req.user.email)) &&
          (a.certificationId === attempt.certificationId || a.certificationCode === attempt.certificationCode) &&
          matchesRecordLevel(a, resolvedCredentialLevel) &&
          (a.status === 'completed' || a.submitted === true)
      ).length
    );

    const latestAttemptDoc = db.findOne('examAttempts', a => a.id === attempt.id);
    const latestCandDoc = db.findOne('candidates', c => c.uid === uid || (req.user?.email && c.email?.toLowerCase() === req.user.email.toLowerCase()));
    const syncTasks = [
      syncDocToFirestore('results', resultRecord.id, resultRecord),
      latestAttemptDoc ? syncDocToFirestore('examAttempts', latestAttemptDoc.id, latestAttemptDoc) : Promise.resolve(),
      latestCandDoc ? syncDocToFirestore('candidates', latestCandDoc.id || latestCandDoc.uid, latestCandDoc) : Promise.resolve(),
    ];
    for (const s of db.find('examSchedules', sch => sch.candidateUid === uid && sch.certificationId === attempt.certificationId)) {
      syncTasks.push(syncDocToFirestore('examSchedules', s.id, s));
    }
    for (const enr of db.find('enrollments', e => e.candidateUid === uid && e.certificationId === attempt.certificationId)) {
      syncTasks.push(syncDocToFirestore('enrollments', enr.id, enr));
    }
    await Promise.allSettled(syncTasks);
    invalidateCandidateHydration(uid, effectiveCandidateId, req.user?.email || attempt.candidateEmail);

    logAudit(
      req,
      'EXAM_SUBMISSION',
      'Examination Management',
      `Exam submitted for ${attempt.certificationName} (${resolvedCredentialLevel}) by ${req.user.email} - Score: ${percentage}% (${correctCount}/${totalQuestionsCount} correct, pass >= ${effectivePassingPct}%) - ${calculatedGrade}`
    );

    const remainingAfterSubmit = passed ? 0 : Math.max(0, maxAttemptsAllowed - completedCountAll);
    const reEnrollRequiredAfterSubmit = !passed && remainingAfterSubmit === 0;

    return res.json({
      success: true,
      message: passed
        ? 'Congratulations! Your certificate is available.'
        : reEnrollRequiredAfterSubmit
          ? 'You have reached the maximum number of attempts. Please re-enroll to continue.'
          : 'You have not passed the examination. Your certificate cannot be generated.',
      results: {
        score: totalScore,
        maxScore,
        percentage,
        totalQuestions: totalQuestionsCount,
        answeredCount,
        correctCount,
        wrongCount,
        unansweredCount,
        negativeMarkingEnabled: negEnabled,
        negativePenaltyDeducted,
        grade: calculatedGrade,
        passed,
        examStatus: passed
          ? 'Passed'
          : reEnrollRequiredAfterSubmit
            ? 'Failed – Maximum Attempts Reached'
            : 'Failed',
        certificateAllowed: passed,
        reEnrollRequired: reEnrollRequiredAfterSubmit,
        statusMessage: passed
          ? 'Congratulations! Your certificate is available.'
          : reEnrollRequiredAfterSubmit
            ? 'You have reached the maximum number of attempts. Please re-enroll to continue.'
            : 'You have not passed the examination. Your certificate cannot be generated.',
        passingThreshold: effectivePassingPct,
        certificationLevel: resolvedCredentialLevel,
        candidateName,
        candidateId: effectiveCandidateId,
        certificate: certificate || null,
        retakeGranted,
        totalAttemptsAllowed: maxAttemptsAllowed,
        attemptsCompleted: completedCountAll,
        attemptsRemaining: remainingAfterSubmit,
        retakeScheduleId: retakeScheduleRecord?.id || null,
      },
    });
  } catch (err) {
    console.error('Submit exam error:', err);
    return res.status(500).json({ success: false, message: 'Failed to process exam submission' });
  }
}

// ----------------------------------------------------
// Admin CRUD Operations for Exams & Questions
// ----------------------------------------------------

export async function createExamAdmin(req, res) {
  try {
    const {
      examCode,
      examName,
      certificationCode,
      scheduledDate,
      scheduledTime,
      durationMinutes = 90,
      mode = 'Online',
      status = 'Scheduled',
      candidatesCount = 0,
    } = req.body;

    if (!examCode || !examName) {
      return res.status(400).json({ success: false, message: 'Exam code and name are required' });
    }

    const newExam = {
      id: `exam_${Date.now()}`,
      examCode: examCode.trim().toUpperCase(),
      examName: examName.trim(),
      certificationCode: certificationCode || examCode.trim().toUpperCase(),
      dateFormatted: scheduledDate || 'Nov 16, 2026',
      timeFormatted: scheduledTime || '10:00 AM - 11:30 AM',
      durationMinutes: Number(durationMinutes),
      mode,
      status,
      candidatesCount: Number(candidatesCount) || 1,
      createdAt: new Date().toISOString(),
    };

    db.addDoc('exams', newExam);
    logAudit(req, 'CREATE_EXAM', 'Examination Management', `Created exam: ${newExam.examCode} (${newExam.examName})`);

    return res.status(201).json({ success: true, message: 'Exam created successfully', exam: newExam });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to create exam' });
  }
}

export async function updateExamAdmin(req, res) {
  try {
    const { id } = req.params;
    const exam = db.findOne('exams', e => e.id === id || e.examCode === id);
    if (!exam) {
      return res.status(404).json({ success: false, message: 'Exam not found' });
    }

    const updated = db.updateDoc('exams', exam.id, {
      ...req.body,
      updatedAt: new Date().toISOString(),
    });
    logAudit(req, 'UPDATE_EXAM', 'Examination Management', `Updated exam: ${exam.examCode}`);

    return res.json({ success: true, message: 'Exam updated successfully', exam: updated });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to update exam' });
  }
}

export async function deleteExamAdmin(req, res) {
  try {
    const { id } = req.params;
    const exam = db.findOne('exams', e => e.id === id || e.examCode === id);
    if (!exam) {
      return res.status(404).json({ success: false, message: 'Exam not found' });
    }

    db.deleteDoc('exams', exam.id);
    logAudit(req, 'DELETE_EXAM', 'Examination Management', `Deleted exam: ${exam.examCode}`);

    return res.json({ success: true, message: 'Exam deleted successfully' });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to delete exam' });
  }
}

export async function getQuestionsAdmin(req, res) {
  try {
    await db.hydrateCollection('questions');
    const { certificationCode, level } = req.query;
    let questions = db.getCollection('questions');

    if (certificationCode && certificationCode !== 'All') {
      questions = questions.filter(q =>
        (q.certificationCode || '').toUpperCase().includes(certificationCode.toUpperCase()) ||
        q.certificationId === certificationCode
      );
    }

    if (level && level !== 'All') {
      questions = questions.filter(q =>
        (q.level || q.examLevel || '').toLowerCase() === level.toLowerCase()
      );
    }

    return res.json({ success: true, count: questions.length, questions });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to fetch questions' });
  }
}

export async function createQuestionAdmin(req, res) {
  try {
    const {
      certificationCode,
      certificationId,
      level = 'Foundation Level',
      examLevel,
      type = 'mcq',
      question,
      options = [],
      correctOptionIndex = 0,
      codeTemplate = '',
      points = 10,
      difficulty = 'Intermediate',
      rubric = '',
    } = req.body;

    const allCerts = db.getCollection('certifications');
    const certCode = (certificationCode || '').trim().toUpperCase();
    const matchedCert = allCerts.find(
      c => (c.code && c.code.toUpperCase() === certCode) || c.id === certificationId
    );

    const resolvedLevel = level || examLevel || matchedCert?.level || 'Foundation Level';

    const newQuestion = {
      id: `q_${Date.now()}`,
      certificationCode: matchedCert ? matchedCert.code : (certCode || 'AIICQB-ST-CP-001'),
      certificationId: matchedCert ? matchedCert.id : (certificationId || `cert_${certCode.toLowerCase().replace(/[^a-z0-9]/g, '_')}`),
      certificationName: matchedCert?.name || matchedCert?.certificationName || certCode,
      level: resolvedLevel,
      examLevel: resolvedLevel,
      type,
      questionType: type,
      question: question.replace(/^\[.*?Level\]\s*/i, '').trim(),
      options: options.map(o => (typeof o === 'string' ? o : o.text || '')),
      correctOptionIndex: Number(correctOptionIndex),
      correctAnswer: Number(correctOptionIndex),
      codeTemplate,
      points: Number(points),
      difficulty,
      rubric,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    db.addDoc('questions', newQuestion);
    logAudit(req, 'CREATE_QUESTION', 'Examination Management', `Created question in ${newQuestion.certificationCode} [${resolvedLevel}]`);

    return res.status(201).json({ success: true, message: 'Question created successfully', question: newQuestion });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to create question' });
  }
}

export async function bulkImportQuestionsAdmin(req, res) {
  try {
    let {
      questions,
      defaultCertificationCode = 'AIICQB-ST-CP-001',
      defaultCertificationId,
      defaultLevel = 'Foundation Level',
      level,
      examLevel
    } = req.body;

    const targetDefaultLevel = level || examLevel || defaultLevel || 'Foundation Level';

    if (!questions) {
      return res.status(400).json({ success: false, message: 'No questions provided for import.' });
    }

    if (typeof questions === 'string') {
      try {
        questions = JSON.parse(questions);
      } catch (e) {
        return res.status(400).json({ success: false, message: 'Invalid JSON format: ' + e.message });
      }
    }

    if (!Array.isArray(questions)) {
      if (typeof questions === 'object' && questions !== null) {
        questions = [questions];
      } else {
        return res.status(400).json({ success: false, message: 'Questions must be an array of objects.' });
      }
    }

    if (questions.length === 0) {
      return res.status(400).json({ success: false, message: 'Questions array is empty.' });
    }

    const allCerts = db.getCollection('certifications');
    const addedQuestions = [];
    const timestamp = Date.now();

    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      if (!q || (!q.question && !q.title)) continue;

      const certCode = (q.certificationCode || defaultCertificationCode || 'AIICQB-ST-CP-001').trim().toUpperCase();
      const matchedCert = allCerts.find(
        c => (c.code && c.code.toUpperCase() === certCode) || c.id === q.certificationId || c.id === defaultCertificationId
      );
      const certId = matchedCert
        ? matchedCert.id
        : q.certificationId || defaultCertificationId || `cert_${certCode.toLowerCase().replace(/[^a-z0-9]/g, '_')}`;

      const resolvedLevel = q.level || q.examLevel || targetDefaultLevel || matchedCert?.level || 'Foundation Level';

      // Parse options
      let rawOptions = q.options;
      if (!Array.isArray(rawOptions) && typeof rawOptions === 'object' && rawOptions !== null) {
        rawOptions = Object.values(rawOptions);
      }
      if (!Array.isArray(rawOptions)) {
        rawOptions = [q.optionA, q.optionB, q.optionC, q.optionD].filter(Boolean);
      }
      const cleanOptions = rawOptions.map(o => String(o || '').trim()).filter(Boolean);

      // Resolve correctAnswer index
      let correctIdx = 0;
      if (typeof q.correctAnswer === 'number') {
        correctIdx = q.correctAnswer;
      } else if (typeof q.correctOptionIndex === 'number') {
        correctIdx = q.correctOptionIndex;
      } else if (typeof q.correctAnswer === 'string') {
        const matchIndex = cleanOptions.findIndex(o => o.toLowerCase() === q.correctAnswer.toLowerCase());
        if (matchIndex !== -1) {
          correctIdx = matchIndex;
        } else {
          const letter = q.correctAnswer.trim().toUpperCase();
          if (letter === 'A') correctIdx = 0;
          else if (letter === 'B') correctIdx = 1;
          else if (letter === 'C') correctIdx = 2;
          else if (letter === 'D') correctIdx = 3;
        }
      }

      const newQ = {
        id: q.id || `q_imp_${timestamp}_${i + 1}`,
        certificationId: certId,
        certificationCode: certCode,
        certificationName: matchedCert?.name || matchedCert?.certificationName || certCode,
        level: resolvedLevel,
        examLevel: resolvedLevel,
        questionType: q.questionType || q.type || 'mcq',
        question: String(q.question || q.title).replace(/^\[.*?Level\]\s*/i, '').trim(),
        options: cleanOptions.length >= 2 ? cleanOptions : ['Option A', 'Option B', 'Option C', 'Option D'],
        correctAnswer: correctIdx,
        correctOptionIndex: correctIdx,
        points: Number(q.points) || (resolvedLevel.includes('Expert') ? 15 : resolvedLevel.includes('Professional') ? 10 : 5),
        difficulty: q.difficulty || (resolvedLevel.includes('Expert') ? 'Hard' : resolvedLevel.includes('Professional') ? 'Intermediate' : 'Easy'),
        rubric: q.rubric || q.explanation || '',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      db.addDoc('questions', newQ);
      addedQuestions.push(newQ);
    }

    logAudit(
      req,
      'BULK_IMPORT_QUESTIONS',
      'Examination Management',
      `Imported ${addedQuestions.length} questions into Question Bank for level ${targetDefaultLevel} via JSON`
    );

    const totalQuestions = db.getCollection('questions').length;

    return res.status(201).json({
      success: true,
      message: `Successfully imported ${addedQuestions.length} questions for [${targetDefaultLevel}] into Question Bank!`,
      importedCount: addedQuestions.length,
      level: targetDefaultLevel,
      totalQuestions,
      questions: addedQuestions,
    });
  } catch (err) {
    console.error('Bulk import error:', err);
    return res.status(500).json({ success: false, message: err.message || 'Failed to bulk import questions' });
  }
}

export async function updateQuestionAdmin(req, res) {
  try {
    const { id } = req.params;
    const q = db.findOne('questions', item => item.id === id);
    if (!q) {
      return res.status(404).json({ success: false, message: 'Question not found' });
    }

    const updated = db.updateDoc('questions', q.id, {
      ...req.body,
      level: req.body.level || req.body.examLevel || q.level || 'Foundation Level',
      examLevel: req.body.level || req.body.examLevel || q.examLevel || 'Foundation Level',
      updatedAt: new Date().toISOString(),
    });
    logAudit(req, 'UPDATE_QUESTION', 'Examination Management', `Updated question ${q.id}`);

    return res.json({ success: true, message: 'Question updated successfully', question: updated });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to update question' });
  }
}

export async function deleteQuestionAdmin(req, res) {
  try {
    const { id } = req.params;
    const q = db.findOne('questions', item => item.id === id);
    if (!q) {
      return res.status(404).json({ success: false, message: 'Question not found' });
    }

    db.deleteDoc('questions', q.id);
    logAudit(req, 'DELETE_QUESTION', 'Examination Management', `Deleted question ${q.id}`);

    return res.json({ success: true, message: 'Question deleted successfully' });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to delete question' });
  }
}

// ----------------------------------------------------
// AI Proctoring & Continuous Session Endpoints
// ----------------------------------------------------

export async function saveAnswers(req, res) {
  try {
    const { attemptId, scheduleId, answers, remainingSeconds } = req.body;
    let attempt = findAttemptByIdOrSchedule(attemptId, scheduleId);

    if (attempt) {
      db.updateDoc('examAttempts', attempt.id, {
        answers: answers || {},
        ...(typeof remainingSeconds === 'number' ? { remainingSeconds } : {}),
        status: attempt.status === 'completed' ? 'completed' : 'in-progress',
        startedAt: attempt.startedAt || new Date().toISOString(),
        lastSavedAt: new Date().toISOString(),
      });
    }

    return res.json({ success: true, message: 'Answers autosaved successfully' });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to autosave answers' });
  }
}

export async function logProctoringEvent(req, res) {
  try {
    const {
      attemptId,
      scheduleId,
      candidateId,
      candidateName,
      eventType,
      details,
      snapshot,
      timestamp,
    } = req.body;

    const eventRecord = {
      id: `proc_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      attemptId: attemptId || 'unknown_attempt',
      scheduleId: scheduleId || 'unknown_schedule',
      candidateUid: req.user?.uid || 'anonymous',
      candidateId: candidateId || req.user?.candidateId || '',
      candidateName: candidateName || req.user?.fullName || 'Candidate',
      eventType: eventType || 'General Alert',
      details: details || '',
      snapshot: snapshot || null,
      timestamp: timestamp || new Date().toISOString(),
      createdAt: new Date().toISOString(),
    };

    db.addDoc('examProctoringLogs', eventRecord);

    // Also append to active attempt if present
    const attempt = db.findOne('examAttempts', a => (attemptId && (a.id === attemptId || a.attemptId === attemptId)));
    if (attempt) {
      const currentEvents = Array.isArray(attempt.proctoringEvents) ? attempt.proctoringEvents : [];
      db.updateDoc('examAttempts', attempt.id, {
        proctoringEvents: [...currentEvents.slice(-49), {
          id: eventRecord.id,
          eventType: eventRecord.eventType,
          details: eventRecord.details,
          timestamp: eventRecord.timestamp,
        }],
        lastAlertAt: eventRecord.timestamp,
        totalAlertsCount: (attempt.totalAlertsCount || 0) + 1,
      });
    }

    return res.json({ success: true, eventId: eventRecord.id });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to log proctoring event' });
  }
}

export async function saveIdentityVerification(req, res) {
  try {
    const {
      scheduleId,
      candidatePhoto,
      idCardPhoto,
      matchScore = null,
      verificationStatus = 'Identity Verified',
    } = req.body;

    const uid = req.user?.uid;
    const candidateId = req.user?.candidateId;
    const candidateName = req.user?.fullName || 'Candidate';
    const candidateEmail = req.user?.email || '';

    const verificationRecord = {
      id: `idv_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      scheduleId: scheduleId || '',
      candidateUid: uid,
      candidateId,
      candidateName,
      candidatePhoto: candidatePhoto || '',
      idCardPhoto: idCardPhoto || '',
      matchScore,
      verificationStatus,
      verifiedAt: new Date().toISOString(),
    };

    db.addDoc('identityVerifications', verificationRecord);

    // Update schedule with verified photos
    let schedule = db.findOne('examSchedules', s => s.id === scheduleId || s.scheduleId === scheduleId);

    if (!schedule) {
      await hydrateCandidateStateFromFirestore(uid, candidateId, candidateEmail).catch(() => false);
      schedule = db.findOne('examSchedules', s => s.id === scheduleId || s.scheduleId === scheduleId);
    }
    if (schedule) {
      db.updateDoc('examSchedules', schedule.id, {
        identityVerified: verificationStatus === 'Identity Verified',
        identityVerificationStatus: verificationStatus,
        candidatePhoto: candidatePhoto || schedule.candidatePhoto,
        idCardPhoto: idCardPhoto || schedule.idCardPhoto,
        verificationMatchScore: matchScore,
        verificationTimestamp: verificationRecord.verifiedAt,
      });
    }

    return res.json({
      success: true,
      message: 'Identity verification recorded successfully',
      verification: verificationRecord,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to save identity verification' });
  }
}

export async function exitExamSession(req, res) {
  try {
    const { attemptId, scheduleId, answers = {} } = req.body;
    const exitTime = new Date().toISOString();

    let attempt = findAttemptByIdOrSchedule(attemptId, scheduleId);

    if (attempt) {
      db.updateDoc('examAttempts', attempt.id, {
        status: 'exited',
        answers: answers || attempt.answers || {},
        exitTime,
        lastSavedAt: exitTime,
      });
    }

    let schedule = db.findOne('examSchedules', s =>
      (scheduleId && (s.id === scheduleId || s.scheduleId === scheduleId)) ||
      (attempt?.scheduleId && (s.id === attempt.scheduleId || s.scheduleId === attempt.scheduleId))
    );

    if (schedule) {
      db.updateDoc('examSchedules', schedule.id, {
        lastAttemptStatus: 'Exited',
        lastExitAt: exitTime,
      });
    }

    return res.json({
      success: true,
      message: 'Exam session exited and answers saved.',
      exitTime,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to record exam exit' });
  }
}

export async function reviewSessionAdmin(req, res) {
  try {
    const { scheduleId, attemptId, status, notes = '' } = req.body;
    const reviewerName = req.user?.fullName || req.user?.email || 'Admin Proctor';
    const reviewedAt = new Date().toISOString();

    let attempt = db.findOne('examAttempts', a => (attemptId && (a.id === attemptId || a.attemptId === attemptId)));
    if (attempt) {
      db.updateDoc('examAttempts', attempt.id, {
        proctorReviewStatus: status || 'approved',
        proctorReviewNotes: notes,
        reviewedBy: reviewerName,
        reviewedAt,
      });
    }

    let schedule = db.findOne('examSchedules', s => (scheduleId && (s.id === scheduleId || s.scheduleId === scheduleId)));
    if (schedule) {
      db.updateDoc('examSchedules', schedule.id, {
        proctorReviewStatus: status || 'approved',
        proctorReviewNotes: notes,
        reviewedBy: reviewerName,
        reviewedAt,
      });
    }

    logAudit(req, 'PROCTOR_REVIEW', 'Exam Monitoring', `Proctor review set to ${status} for schedule ${scheduleId || attemptId}`);

    return res.json({
      success: true,
      message: `Proctoring review updated to: ${status}`,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to update proctoring review' });
  }
}

export async function getExamMonitoringAdmin(req, res) {
  try {
    await db.hydrateCollections(['examAttempts', 'examSchedules', 'identityVerifications', 'examProctoringLogs']);
    const attempts = db.getCollection('examAttempts');
    const schedules = db.getCollection('examSchedules');
    const allVerifications = db.getCollection('identityVerifications') || [];
    const allProctorLogs = db.getCollection('examProctoringLogs') || [];

    // Map each attempt/schedule with photos, alert timeline, and review state
    const enrichedSessions = attempts.map(att => {
      const matchedSchedule = schedules.find(s => s.id === att.scheduleId || s.scheduleId === att.scheduleId);
      const matchedVerification = allVerifications.find(
        v => (v.scheduleId && (v.scheduleId === att.scheduleId || v.scheduleId === att.id)) ||
             (v.candidateUid && v.candidateUid === att.candidateUid) ||
             (v.candidateId && v.candidateId === att.candidateId)
      );
      const events = allProctorLogs.filter(
        l => l.attemptId === att.id || l.scheduleId === att.scheduleId || (att.candidateId && l.candidateId === att.candidateId)
      );

      return {
        id: att.id,
        attemptId: att.attemptId || att.id,
        scheduleId: att.scheduleId,
        candidateName: att.candidateName || matchedSchedule?.candidateName || 'Candidate',
        candidateId: att.candidateId || matchedSchedule?.candidateId || '',
        candidateEmail: att.candidateEmail || matchedSchedule?.candidateEmail || '',
        certificationName: att.certificationName || matchedSchedule?.certificationName || 'Certification Exam',
        certificationCode: att.certificationCode || matchedSchedule?.certificationCode || 'AICQB',
        startTime: att.startTime || att.createdAt || new Date().toISOString(),
        status: att.status || 'in-progress',
        passed: att.passed,
        percentage: att.percentage,
        score: att.score,
        // Candidate Live Photo & ID Card from Verification
        candidatePhoto: matchedVerification?.candidatePhoto || matchedSchedule?.candidatePhoto || null,
        idCardPhoto: matchedVerification?.idCardPhoto || matchedSchedule?.idCardPhoto || null,
        verificationStatus: matchedVerification?.verificationStatus || matchedSchedule?.identityVerificationStatus || 'Pending Verification',
        verificationMatchScore: matchedVerification?.matchScore ?? matchedSchedule?.verificationMatchScore ?? null,
        // Events
        events: events.map(e => ({
          id: e.id,
          eventType: e.eventType,
          details: e.details,
          snapshot: e.snapshot,
          timestamp: e.timestamp,
        })),
        totalAlerts: events.length,
        proctorReviewStatus: att.proctorReviewStatus || matchedSchedule?.proctorReviewStatus || 'pending',
        proctorReviewNotes: att.proctorReviewNotes || matchedSchedule?.proctorReviewNotes || '',
        reviewedBy: att.reviewedBy || matchedSchedule?.reviewedBy || null,
        reviewedAt: att.reviewedAt || matchedSchedule?.reviewedAt || null,
      };
    });

    return res.json({
      success: true,
      count: enrichedSessions.length,
      sessions: enrichedSessions,
      attempts,
      schedules,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to fetch monitoring sessions' });
  }
}

export async function getResultsAdmin(req, res) {
  try {
    await db.hydrateCollections(['results', 'certificates', 'examAttempts']);
    const rawResults = db.getCollection('results');
    const certificates = db.getCollection('certificates');
    const allAttempts = db.getCollection('examAttempts');

    const enrichedResults = rawResults.map(r => {
      const candidateCert = certificates.find(
        c =>
          ((c.candidateUid && c.candidateUid === r.candidateUid) ||
            (c.candidateId && c.candidateId === r.candidateId)) &&
          (c.certificationId === r.certificationId || c.certificationCode === r.certificationCode)
      );

      const candidateAttempts = allAttempts.filter(
        a =>
          ((a.candidateUid && a.candidateUid === r.candidateUid) ||
            (a.candidateId && a.candidateId === r.candidateId)) &&
          (a.certificationId === r.certificationId || a.certificationCode === r.certificationCode)
      );

      return {
        ...r,
        passingThreshold: r.passingThreshold || 70,
        passed: r.percentage >= 70,
        certificateNo: candidateCert ? candidateCert.certificateNo : null,
        certificateId: candidateCert ? candidateCert.id : null,
        certificateStatus: candidateCert ? 'Generated & Active' : 'No Certificate (Failed / Ineligible)',
        attemptsCount: candidateAttempts.length || 1,
        retakeGranted: !r.passed,
      };
    });

    const passedCount = enrichedResults.filter(r => r.passed).length;
    const failedCount = enrichedResults.filter(r => !r.passed).length;

    return res.json({
      success: true,
      count: enrichedResults.length,
      passedCount,
      failedCount,
      results: enrichedResults,
      attempts: allAttempts,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to fetch results' });
  }
}

// =========================================================================
// DYNAMIC EXAM LEVEL MANAGEMENT & REGISTRATIONS (FIRESTORE SYNCED)
// =========================================================================

export async function getExamLevels(req, res) {
  try {
    await db.hydrateCollections(['examLevels', 'certifications']);
    const { certificationId, status } = req.query;
    let list = db.getCollection('examLevels') || [];

    if (certificationId) {
      const cert = db.findOne('certifications', c => c.id === certificationId || c.code === certificationId);
      list = list.filter(l =>
        l.certificationId === certificationId ||
        (cert && l.certificationId === cert.id) ||
        (cert && l.certificationCode === cert.code)
      );
    }

    if (status && status !== 'All') {
      list = list.filter(l => (l.levelStatus || 'Active').toLowerCase() === status.toLowerCase());
    }

    const levelRank = (lvlName = '') => {
      const n = String(lvlName).toLowerCase();
      if (n.includes('foundation') || n.includes('fnd')) return 1;
      if (n.includes('professional') || n.includes('prf')) return 2;
      if (n.includes('expert') || n.includes('exp')) return 3;
      return 9;
    };
    list.sort((a, b) => levelRank(a.levelName) - levelRank(b.levelName));

    return res.json({ success: true, count: list.length, levels: list });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to fetch exam levels' });
  }
}

export async function createExamLevel(req, res) {
  try {
    const {
      certificationId,
      levelName,
      examFee,
      examFeeUSD,
      examDuration,
      totalQuestions,
      totalMarks,
      passingPercentage,
      allowedAttempts,
      easyPercentage,
      intermediatePercentage,
      hardPercentage,
      negativeMarkingEnabled,
      negativeMarkingValue,
      taxPercentage,
      questionBankId,
      levelStatus,
      examSyllabus,
      examEligibility,
      certificationDetails,
    } = req.body;

    if (!levelName || !certificationId) {
      return res.status(400).json({ success: false, message: 'Certification ID and Level Name are required.' });
    }

    const cert = db.findOne('certifications', c => c.id === certificationId || c.code === certificationId);
    const cleanLevelName = levelName.trim();
    const levelId = cleanLevelName.toLowerCase().includes('foundation')
      ? 'lvl_fnd'
      : (cleanLevelName.toLowerCase().includes('expert') || cleanLevelName.toLowerCase().includes('advanced'))
      ? 'lvl_exp'
      : 'lvl_prf';

    const easyPct = Number(easyPercentage ?? (levelId === 'lvl_fnd' ? 60 : levelId === 'lvl_exp' ? 10 : 30));
    const interPct = Number(intermediatePercentage ?? (levelId === 'lvl_fnd' ? 30 : levelId === 'lvl_exp' ? 40 : 50));
    const hardPct = Number(hardPercentage ?? (levelId === 'lvl_fnd' ? 10 : levelId === 'lvl_exp' ? 50 : 20));
    if (easyPct + interPct + hardPct !== 100) {
      return res.status(400).json({
        success: false,
        message: `Difficulty percentages must add up to 100% (currently ${easyPct + interPct + hardPct}%).`,
      });
    }

    const newId = `ex_lvl_${Date.now().toString().slice(-6)}`;
    const newExamLevel = {
      id: newId,
      levelId,
      certificationId: cert ? cert.id : certificationId,
      certificationCode: cert ? cert.code : 'AICQB-CERT',
      levelName: cleanLevelName,
      examFee: Number(examFee) || 4500,
      examFeeUSD: Number(examFeeUSD) || 59,
      examDuration: Number(examDuration) || 90,
      totalQuestions: Number(totalQuestions) || 60,
      totalMarks: Number(totalMarks) || 120,
      passingPercentage: Number(passingPercentage) || 70,
      allowedAttempts: Number(allowedAttempts) || 3,
      easyPercentage: easyPct,
      intermediatePercentage: interPct,
      hardPercentage: hardPct,
      negativeMarkingEnabled: Boolean(negativeMarkingEnabled),
      negativeMarkingValue: negativeMarkingEnabled ? Number(negativeMarkingValue || 0) : 0,
      taxPercentage: Number(taxPercentage || 0),
      questionBankId: questionBankId || `qb_${levelId}`,
      levelStatus: levelStatus || 'Active',
      examSyllabus: Array.isArray(examSyllabus) ? examSyllabus : (examSyllabus ? [examSyllabus] : []),
      examEligibility: examEligibility || 'Open to all eligible candidates.',
      certificationDetails: certificationDetails || `${cleanLevelName} Certification`,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    db.addDoc('examLevels', newExamLevel);

    logAudit(
      req,
      'EXAM_LEVEL_CREATED',
      'Certifications & Exams',
      `Admin created exam level "${cleanLevelName}" for certification ${cert ? cert.name : certificationId}`
    );

    return res.status(201).json({ success: true, message: `Exam level "${cleanLevelName}" created successfully.`, examLevel: newExamLevel });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to create exam level' });
  }
}

export async function updateExamLevel(req, res) {
  try {
    const { id } = req.params;
    const existing = db.findOne('examLevels', l => l.id === id || l.levelId === id);
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Exam level configuration not found' });
    }

    const updates = { ...req.body, updatedAt: new Date().toISOString() };
    delete updates.id;

    if (updates.examFee !== undefined) updates.examFee = Number(updates.examFee);
    if (updates.examFeeUSD !== undefined) updates.examFeeUSD = Number(updates.examFeeUSD);
    if (updates.examDuration !== undefined) updates.examDuration = Number(updates.examDuration);
    if (updates.totalQuestions !== undefined) updates.totalQuestions = Number(updates.totalQuestions);
    if (updates.totalMarks !== undefined) updates.totalMarks = Number(updates.totalMarks);
    if (updates.passingPercentage !== undefined) updates.passingPercentage = Number(updates.passingPercentage);
    if (updates.allowedAttempts !== undefined) updates.allowedAttempts = Number(updates.allowedAttempts);
    if (updates.easyPercentage !== undefined) updates.easyPercentage = Number(updates.easyPercentage);
    if (updates.intermediatePercentage !== undefined) updates.intermediatePercentage = Number(updates.intermediatePercentage);
    if (updates.hardPercentage !== undefined) updates.hardPercentage = Number(updates.hardPercentage);
    if (updates.negativeMarkingEnabled !== undefined) updates.negativeMarkingEnabled = Boolean(updates.negativeMarkingEnabled);
    if (updates.negativeMarkingValue !== undefined) updates.negativeMarkingValue = Number(updates.negativeMarkingValue);
    if (updates.taxPercentage !== undefined) updates.taxPercentage = Number(updates.taxPercentage);

    if (
      updates.easyPercentage !== undefined ||
      updates.intermediatePercentage !== undefined ||
      updates.hardPercentage !== undefined
    ) {
      const sum =
        (updates.easyPercentage ?? existing.easyPercentage ?? 30) +
        (updates.intermediatePercentage ?? existing.intermediatePercentage ?? 50) +
        (updates.hardPercentage ?? existing.hardPercentage ?? 20);
      if (sum !== 100) {
        return res.status(400).json({
          success: false,
          message: `Difficulty percentages must total 100% (currently ${sum}%).`,
        });
      }
    }

    const updated = db.updateDoc('examLevels', existing.id, updates);

    logAudit(
      req,
      'EXAM_LEVEL_UPDATED',
      'Certifications & Exams',
      `Admin updated exam level configuration "${existing.levelName}" (${existing.id})`
    );

    return res.json({ success: true, message: `Exam level "${existing.levelName}" updated successfully.`, examLevel: updated });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to update exam level' });
  }
}

export async function deleteExamLevel(req, res) {
  try {
    const { id } = req.params;
    const existing = db.findOne('examLevels', l => l.id === id);
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Exam level configuration not found' });
    }

    db.deleteDoc('examLevels', existing.id);

    logAudit(
      req,
      'EXAM_LEVEL_DELETED',
      'Certifications & Exams',
      `Admin deleted exam level "${existing.levelName}" (${existing.id})`
    );

    return res.json({ success: true, message: `Exam level "${existing.levelName}" deleted successfully.` });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to delete exam level' });
  }
}

export async function getExamRegistrations(req, res) {
  try {
    await db.hydrateCollection('examRegistrations');
    const norm = (str) => (str || '').toString().trim().toLowerCase();
    const userUid = norm(req.user.uid);
    const userEmail = norm(req.user.email);
    const userCandId = norm(req.user.candidateId);

    const isMatch = (item) => {
      if (!item) return false;
      if (userUid && (norm(item.candidateUid) === userUid || norm(item.uid) === userUid)) return true;
      if (userEmail && (norm(item.candidateEmail) === userEmail || norm(item.email) === userEmail)) return true;
      if (userCandId && (norm(item.candidateId) === userCandId || norm(item.candidate_id) === userCandId)) return true;
      return false;
    };

    const registrations = db.find('examRegistrations', r => isMatch(r));
    return res.json({ success: true, count: registrations.length, registrations });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to fetch candidate registrations' });
  }
}

export async function getExamRegistrationsAdmin(req, res) {
  try {
    await db.hydrateCollection('examRegistrations');
    const { levelName, certificationId, paymentStatus } = req.query;
    let list = db.getCollection('examRegistrations') || [];

    if (levelName && levelName !== 'All') {
      list = list.filter(r => (r.levelName || r.selectedExamLevel || '').toLowerCase() === levelName.toLowerCase());
    }
    if (certificationId && certificationId !== 'All') {
      list = list.filter(r => r.certificationId === certificationId || r.certificationCode === certificationId);
    }
    if (paymentStatus && paymentStatus !== 'All') {
      list = list.filter(r => (r.paymentStatus || '').toLowerCase() === paymentStatus.toLowerCase());
    }

    return res.json({ success: true, count: list.length, registrations: list });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to fetch admin registrations' });
  }
}

