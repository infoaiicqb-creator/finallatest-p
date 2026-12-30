import crypto from 'crypto';
import jwt from 'jsonwebtoken';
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

const inFlightSubmitLocks = new Map();
const DEFAULT_PASSING_PERCENTAGE = 50;

function normalizeAnswerText(val) {
  if (val === undefined || val === null) return '';
  return String(val).trim().replace(/\s+/g, ' ').toLowerCase();
}

function calculateExamPercentage(obtainedMarks, totalMarks) {
  if (!totalMarks || totalMarks <= 0) return 0;
  return Math.round(((obtainedMarks / totalMarks) * 100) * 100) / 100;
}

function resolveQuestionCorrectMeta(q) {
  const rawOptions = Array.isArray(q?.options) && q.options.length > 0 ? q.options : ['True', 'False'];
  let rawCorrectIndex = -1;

  // 1. Check explicit numeric index first when valid
  if (typeof q?.correctOptionIndex === 'number' && q.correctOptionIndex >= 0 && q.correctOptionIndex < rawOptions.length) {
    rawCorrectIndex = q.correctOptionIndex;
  } else if (typeof q?.correctAnswer === 'number' && q.correctAnswer >= 0 && q.correctAnswer < rawOptions.length) {
    rawCorrectIndex = q.correctAnswer;
  }

  // 2. Check numeric string or option letter or exact option value text
  const rawCand = q?.correctOptionValue ?? q?.correctAnswerText ?? q?.correctAnswer ?? q?.correctOptionIndex;
  if (rawCorrectIndex < 0 && typeof rawCand === 'string') {
    const trimmed = rawCand.trim();
    if (/^\d+$/.test(trimmed)) {
      const idx = parseInt(trimmed, 10);
      if (idx >= 0 && idx < rawOptions.length) rawCorrectIndex = idx;
    } else {
      const letterMatch = trimmed.match(/^(?:option\s*)?([A-D])$/i);
      if (letterMatch) {
        const idx = letterMatch[1].toUpperCase().charCodeAt(0) - 65;
        if (idx >= 0 && idx < rawOptions.length) rawCorrectIndex = idx;
      } else {
        const normTarget = normalizeAnswerText(trimmed);
        const textIdx = rawOptions.findIndex(opt => normalizeAnswerText(opt) === normTarget);
        if (textIdx >= 0) rawCorrectIndex = textIdx;
      }
    }
  }

  if (rawCorrectIndex < 0 || rawCorrectIndex >= rawOptions.length) {
    rawCorrectIndex = 0;
  }

  const explicitValue = q?.correctOptionValue || q?.correctAnswerText;
  const resolvedValue = explicitValue && rawOptions.some(o => normalizeAnswerText(o) === normalizeAnswerText(explicitValue))
    ? explicitValue
    : rawOptions[rawCorrectIndex] ?? '';

  return {
    rawOptions,
    correctIndex: rawCorrectIndex,
    correctValue: String(resolvedValue),
  };
}

function formatCertificationLevelShort(levelStr = '') {
  const clean = canonicalLevelName(levelStr || 'Professional Level');
  return clean.replace(/\s+Level$/i, '').trim() || 'Professional';
}

function getFeedbackDocForAttempt(attemptId) {
  if (!attemptId) return null;
  return db.findOne('examFeedback', f => f.attemptId === attemptId || f.id === `fb_${attemptId}`);
}

function hasFeedbackForAttempt(attempt, existingResult = null) {
  if (!attempt && !existingResult) return false;
  const attId = attempt?.id || attempt?.attemptId || existingResult?.attemptId;
  if (attempt?.feedbackSubmitted === true || existingResult?.feedbackSubmitted === true) return true;
  if (attId && getFeedbackDocForAttempt(attId)) return true;
  return false;
}

function isFeedbackPendingForAttempt(attempt, existingResult = null) {
  if (!attempt) return false;
  const attSubmitted = attempt.submitted === true || attempt.status === 'completed';
  if (!attSubmitted) return false;
  // Require feedback for all exams where feedbackRequired is active (all new submissions & gated attempts)
  const gateEnabled = attempt.feedbackRequired === true || existingResult?.feedbackRequired === true;
  if (!gateEnabled) return false;
  return !hasFeedbackForAttempt(attempt, existingResult);
}

async function hydrateAttemptContextFromFirestore(attemptId, uid = '', candidateId = '', email = '') {
  await db.hydrateCollections([
    'examAttempts',
    'results',
    'examFeedback',
    'certificates',
    'examSchedules',
    'examEnrollments',
    'certifications',
    'examLevels',
  ]);
  if (uid || email || candidateId) {
    await hydrateCandidateStateFromFirestore(uid, candidateId, email).catch(() => false);
  }
  const fsDb = getFirestore();
  if (fsDb && attemptId) {
    const [attSnap, fbSnap, fbQuerySnap, resQuerySnap] = await Promise.all([
      fsDb.collection('examAttempts').doc(String(attemptId)).get().catch(() => null),
      fsDb.collection('examFeedback').doc(`fb_${String(attemptId)}`).get().catch(() => null),
      fsDb.collection('examFeedback').where('attemptId', '==', String(attemptId)).limit(1).get().catch(() => null),
      fsDb.collection('results').where('attemptId', '==', String(attemptId)).limit(1).get().catch(() => null),
    ]);
    if (attSnap?.exists) {
      db.hydrateDoc('examAttempts', attSnap.id, { id: attSnap.id, ...attSnap.data() });
    }
    if (fbSnap?.exists) {
      db.hydrateDoc('examFeedback', fbSnap.id, { id: fbSnap.id, ...fbSnap.data() });
    } else if (fbQuerySnap && !fbQuerySnap.empty) {
      const d = fbQuerySnap.docs[0];
      db.hydrateDoc('examFeedback', d.id, { id: d.id, ...d.data() });
    }
    if (resQuerySnap && !resQuerySnap.empty) {
      const d = resQuerySnap.docs[0];
      db.hydrateDoc('results', d.id, { id: d.id, ...d.data() });
    }
  }
}

function buildFormattedResultPayload(attempt, existingResult = null, feedbackDoc = null, reqUser = null, existingCert = null) {
  const resolvedLevel = canonicalLevelName(
    attempt?.levelName || attempt?.certificationLevel || existingResult?.certificationLevel || 'Professional Level'
  );
  const resolvedCert = existingCert || (
    (attempt?.passed ?? existingResult?.passed)
      ? db.findOne('certificates', c =>
          (c.candidateUid === attempt?.candidateUid || (reqUser?.uid && c.candidateUid === reqUser.uid)) &&
          (c.certificationId === attempt?.certificationId || c.certificationCode === attempt?.certificationCode) &&
          matchesRecordLevel(c, resolvedLevel)
        )
      : null
  );
  const passed = Boolean(attempt?.passed ?? existingResult?.passed);
  const maxAttemptsAllowed = Math.max(3, Number(attempt?.allowedAttempts || 3));
  const activeAttemptCycle = Number(attempt?.attemptCycle || 1);
  const completedAttempts = Math.max(
    1,
    db.find('examAttempts', a =>
      (a.candidateUid === (attempt?.candidateUid || reqUser?.uid)) &&
      (a.certificationId === attempt?.certificationId || a.certificationCode === attempt?.certificationCode) &&
      matchesRecordLevel(a, resolvedLevel) &&
      Number(a.attemptCycle || 1) === activeAttemptCycle &&
      (a.status === 'completed' || a.submitted === true)
    ).length
  );
  const remainingAfterSubmit = passed ? 0 : Math.max(0, maxAttemptsAllowed - completedAttempts);
  const percentage = Number(attempt?.percentage ?? existingResult?.percentage ?? 0);
  const passingThreshold = Number(attempt?.passingPercentage ?? existingResult?.passingThreshold ?? DEFAULT_PASSING_PERCENTAGE);
  const calculatedGrade =
    resolvedCert?.grade ||
    attempt?.grade ||
    (!passed
      ? 'Fail'
      : percentage >= 90
        ? 'Grade A+ (Distinction)'
        : percentage >= 80
          ? 'Grade A (Merit)'
          : 'Grade B (Pass)');
  const isAuto = Boolean(attempt?.autoSubmitted || attempt?.submissionType === 'auto_timer_expired');
  const submitTime = attempt?.submitTime || existingResult?.publishedAt || attempt?.updatedAt || new Date().toISOString();

  return {
    attemptId: attempt?.id || existingResult?.attemptId,
    scheduleId: attempt?.scheduleId || existingResult?.scheduleId || null,
    resultId: existingResult?.id || null,
    candidateName: reqUser?.fullName || attempt?.candidateName || existingResult?.candidateName || 'Candidate',
    candidateId: reqUser?.candidateId || attempt?.candidateId || existingResult?.candidateId || '',
    examName: attempt?.examName || attempt?.certificationName || existingResult?.certificationName || 'AIICQB Certification Examination',
    certificationId: attempt?.certificationId || existingResult?.certificationId || null,
    certificationName: attempt?.certificationName || existingResult?.certificationName || attempt?.examName || 'Certification Examination',
    certificationCode: attempt?.certificationCode || existingResult?.certificationCode || '',
    certificationLevel: resolvedLevel,
    certificationLevelLabel: formatCertificationLevelShort(resolvedLevel),
    examDate: submitTime,
    submitTime,
    totalQuestions: Number(attempt?.totalQuestions ?? existingResult?.totalQuestions ?? 0),
    answeredCount: Number(attempt?.answeredCount ?? existingResult?.answeredCount ?? 0),
    correctAnswers: Number(attempt?.correctCount ?? existingResult?.correctCount ?? 0),
    correctCount: Number(attempt?.correctCount ?? existingResult?.correctCount ?? 0),
    incorrectAnswers: Number(attempt?.wrongCount ?? existingResult?.wrongCount ?? 0),
    wrongCount: Number(attempt?.wrongCount ?? existingResult?.wrongCount ?? 0),
    unansweredQuestions: Number(attempt?.unansweredCount ?? existingResult?.unansweredCount ?? 0),
    unansweredCount: Number(attempt?.unansweredCount ?? existingResult?.unansweredCount ?? 0),
    unansweredQuestionIds: Array.isArray(attempt?.unansweredQuestionIds) ? attempt.unansweredQuestionIds : [],
    totalMarks: Number(attempt?.maxScore ?? existingResult?.maxScore ?? 0),
    maxScore: Number(attempt?.maxScore ?? existingResult?.maxScore ?? 0),
    marksObtained: Number(attempt?.score ?? existingResult?.score ?? 0),
    score: Number(attempt?.score ?? existingResult?.score ?? 0),
    percentage,
    passingPercentage: passingThreshold,
    passingThreshold,
    negativeMarkingEnabled: Boolean(attempt?.negativeMarkingEnabled),
    negativePenaltyDeducted: Number(attempt?.negativePenaltyDeducted ?? 0),
    grade: calculatedGrade,
    passed,
    finalStatus: passed ? 'PASS' : 'FAIL',
    examStatus: passed ? 'Passed' : 'Exam Failed',
    certificateAllowed: passed,
    reEnrollRequired: !passed && remainingAfterSubmit === 0,
    autoSubmitted: isAuto,
    submissionType: attempt?.submissionType || (isAuto ? 'auto_timer_expired' : 'manual'),
    expiresAt: attempt?.expiresAt || null,
    startedAt: attempt?.startedAt || attempt?.startTime || null,
    statusMessage: passed
      ? 'You have successfully passed the exam.'
      : remainingAfterSubmit > 0
        ? `You have not reached the passing percentage for this attempt. No additional payment is needed — you have ${remainingAfterSubmit} retake attempt${remainingAfterSubmit > 1 ? 's' : ''} remaining.`
        : 'You have not reached the passing percentage after all allowed attempts. Please complete the re-enrollment process to retake the examination.',
    certificate: passed ? (resolvedCert || null) : null,
    certificateNo: passed ? (resolvedCert?.certificateNo || existingResult?.certificateNo || null) : null,
    retakeGranted: !passed && remainingAfterSubmit > 0,
    totalAttemptsAllowed: maxAttemptsAllowed,
    attemptsCompleted: completedAttempts,
    attemptsRemaining: remainingAfterSubmit,
    retakeScheduleId: null,
    feedbackSubmitted: true,
    feedbackSubmittedAt: feedbackDoc?.submittedAt || attempt?.feedbackSubmittedAt || null,
  };
}

function buildExistingSubmissionPayload(attempt, reqUser = null) {
  const existingResult = db.findOne('results', r => r.attemptId === attempt.id || r.attemptId === attempt.attemptId);
  const existingFeedback = getFeedbackDocForAttempt(attempt.id || attempt.attemptId);
  const feedbackPending = isFeedbackPendingForAttempt(attempt, existingResult);
  const resolvedLevel = canonicalLevelName(
    attempt.levelName || attempt.certificationLevel || existingResult?.certificationLevel || 'Professional Level'
  );
  const isAuto = Boolean(attempt.autoSubmitted || attempt.submissionType === 'auto_timer_expired');
  const submitTime = attempt.submitTime || existingResult?.publishedAt || attempt.updatedAt || new Date().toISOString();

  return {
    success: true,
    submitted: true,
    alreadySubmitted: true,
    autoSubmitted: isAuto,
    submissionType: attempt.submissionType || (isAuto ? 'auto_timer_expired' : 'manual'),
    attemptId: attempt.id || attempt.attemptId,
    scheduleId: attempt.scheduleId || null,
    feedbackRequired: feedbackPending,
    feedbackSubmitted: !feedbackPending,
    message: isAuto
      ? 'Time Expired – Exam Automatically Submitted. Your examination has been submitted successfully.'
      : 'Your examination has been submitted successfully.',
    examMeta: {
      attemptId: attempt.id || attempt.attemptId,
      candidateName: reqUser?.fullName || attempt.candidateName || 'Candidate',
      candidateId: reqUser?.candidateId || attempt.candidateId || '',
      examName: attempt.examName || attempt.certificationName || 'Certification Examination',
      certificationName: attempt.certificationName || attempt.examName || 'Certification Examination',
      certificationCode: attempt.certificationCode || '',
      certificationLevel: resolvedLevel,
      submitTime,
    },
    results: feedbackPending
      ? null
      : buildFormattedResultPayload(attempt, existingResult, existingFeedback, reqUser),
  };
}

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

    // Hydrate small catalog collections in parallel with candidate-scoped Firestore state & pending payment check
    await Promise.all([
      db.hydrateCollections(['certifications', 'examLevels', 'examFeedback']),
      reconcilePendingPaymentsForCandidate(req.user.uid, req.user.candidateId, req.user.email).catch(() => 0),
    ]);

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
        const resolvedCertCode = payCertCode || cert?.code || 'AIICQB-CERT';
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
          totalAttemptsAllowed: 3,
          allowedAttempts: 3,
          attemptsCompleted: 0,
          attemptsRemaining: 3,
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

    // 2. Fetch candidate's enrollments from verified paid payments ONLY (never include unpaid/pending/failed)
    const enrollments = db.find('enrollments', e => isMatch(e) && !e.supersededByEnrollmentId);
    const activeEnrollments = enrollments.filter(e => isVerifiedPaidEnrollmentRecord(e));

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
        const resolvedCertCode = enrCertCode || cert?.code || 'AIICQB-CERT';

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
          totalAttemptsAllowed: 3,
          allowedAttempts: 3,
          attemptsCompleted: 0,
          attemptsRemaining: 3,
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
      const threshold = Number(r.passingThreshold || DEFAULT_PASSING_PERCENTAGE);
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
      const matchedAttempt = attempts.find(a => a.id === r.attemptId || a.attemptId === r.attemptId) || null;
      const attFeedbackPending = isFeedbackPendingForAttempt(matchedAttempt, r);
      const attFeedbackDone = !attFeedbackPending;
      const lvl = canonicalLevelName(r.certificationLevel || r.examLevel || matchedCert?.credentialLevel || matchedSchedule?.certificationLevel || matchedSchedule?.level || 'Professional Level');
      const threshold = Number(r.passingThreshold || DEFAULT_PASSING_PERCENTAGE);
      pushCompletedUnique({
        id: `comp_${r.id}`,
        attemptId: matchedAttempt?.id || r.attemptId || null,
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
        score: attFeedbackDone ? r.score : null,
        maxScore: attFeedbackDone ? r.maxScore : null,
        percentage: attFeedbackDone ? r.percentage : null,
        passingCriteria: threshold,
        status: attFeedbackDone ? `Done • Completed (${r.percentage}%)` : 'Submitted • Feedback Pending',
        examStatus: 'COMPLETED',
        completed: true,
        passed: attFeedbackDone ? true : undefined,
        feedbackPending: attFeedbackPending,
        feedbackRequired: Boolean(matchedAttempt?.feedbackRequired || r.feedbackRequired),
        feedbackSubmitted: attFeedbackDone,
        certificateNo: attFeedbackDone ? (matchedCert?.certificateNo || r.certificateNo) : null,
      });
    });

    // Also include any schedules that are completed and passed into completedList
    schedules.forEach(s => {
      const threshold = Number(s.passingThreshold || DEFAULT_PASSING_PERCENTAGE);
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
        passingCriteria: ee.passingPercentage || DEFAULT_PASSING_PERCENTAGE,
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
        passingCriteria: DEFAULT_PASSING_PERCENTAGE,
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
    // Prefer highest-cycle / non-failed schedule first when deduplicating schedules for a cert+level
    const sortedSchedulesForUpcoming = [...schedules].sort((a, b) => {
      const cycDiff = Number(b.attemptCycle || 1) - Number(a.attemptCycle || 1);
      if (cycDiff !== 0) return cycDiff;
      const aFailed = isExamFailedStatus(a) ? 1 : 0;
      const bFailed = isExamFailedStatus(b) ? 1 : 0;
      return aFailed - bFailed;
    });
    const seenUpcomingKeys = new Set();
    const pendingUpcoming = sortedSchedulesForUpcoming.filter(s => {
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
      const sCycle = Number(s.attemptCycle || 1);
      const eeCycle = Number(matchedEeCycle?.attemptCycle || 1);
      const eeIsFreshPaidCycle = Boolean(
        matchedEeCycle &&
        isVerifiedPaidEnrollmentRecord(matchedEeCycle) &&
        !isExamFailedStatus(matchedEeCycle) &&
        !matchedEeCycle.reEnrollRequired &&
        (eeCycle > sCycle || String(matchedEeCycle.enrollmentStatus || '').toUpperCase() === 'RE-ENROLLED' || String(matchedEeCycle.examStatus || '').toUpperCase() === 'RE-ENROLLED')
      );
      const effectiveCycle = Math.max(sCycle, eeCycle);
      const activeCycleRef = {
        attemptCycle: effectiveCycle,
        cycleStartedAt: eeIsFreshPaidCycle
          ? (matchedEeCycle.cycleStartedAt || matchedEeCycle.purchasedAt || s.cycleStartedAt || null)
          : (s.cycleStartedAt || matchedEeCycle?.cycleStartedAt || null),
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
      const totalAttemptsAllowed = Math.max(
        3,
        Number(s.totalAttemptsAllowed || s.allowedAttempts || matchedEeCycle?.totalAttemptsAllowed || 3)
      );
      const attemptsCompleted = Math.min(totalAttemptsAllowed, completedCertAttempts.length);
      const hasLegacyLowQuota =
        Number(s.totalAttemptsAllowed || matchedEeCycle?.totalAttemptsAllowed || 1) < 3 ||
        (attemptsCompleted > 0 && attemptsCompleted < totalAttemptsAllowed);
      const eeExplicitFailed = Boolean(
        !hasLegacyLowQuota &&
        matchedEeCycle &&
        (isExamFailedStatus(matchedEeCycle) || matchedEeCycle.reEnrollRequired)
      );
      const sExplicitFailed = !eeIsFreshPaidCycle && !hasLegacyLowQuota && isExamFailedStatus(s);
      const attemptsRemaining = (sExplicitFailed || eeExplicitFailed)
        ? 0
        : Math.max(0, totalAttemptsAllowed - attemptsCompleted);
      const lastAttempt = completedCertAttempts[completedCertAttempts.length - 1];
      const lastAttemptPendingFeedback = lastAttempt ? isFeedbackPendingForAttempt(lastAttempt, null) : false;
      const previousAttemptScore = lastAttemptPendingFeedback
        ? null
        : (lastAttempt?.score ?? lastAttempt?.percentage ?? (eeIsFreshPaidCycle ? null : (s.lastAttemptScore ?? s.percentage ?? null)));
      const previousAttemptResult = lastAttemptPendingFeedback
        ? null
        : (lastAttempt ? (lastAttempt.passed || (lastAttempt.percentage >= Number(lastAttempt.passingPercentage || DEFAULT_PASSING_PERCENTAGE)) ? 'Passed' : 'Exam Failed') : (eeIsFreshPaidCycle ? null : (s.percentage !== undefined ? (s.percentage >= Number(s.passingThreshold || DEFAULT_PASSING_PERCENTAGE) ? 'Passed' : 'Exam Failed') : null)));
      const isFailedCycle = sExplicitFailed || eeExplicitFailed || attemptsRemaining === 0;
      const nextAttemptEligibility = !isFailedCycle && attemptsRemaining > 0;
      const isRetake = !isFailedCycle && completedCertAttempts.length > 0 && attemptsRemaining > 0;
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
        status: !isFailedCycle && attemptsRemaining > 0 ? 'scheduled' : 'failed',
        examStatus: isFailedCycle ? 'Exam Failed' : (s.reEnrolled || matchedEeCycle?.isReEnrollment ? 'Re-Enrolled' : s.examStatus),
        reEnrollRequired: isFailedCycle,
        attemptCycle: activeCycleRef.attemptCycle,
        cycleStartedAt: activeCycleRef.cycleStartedAt,
        reEnrollmentCount: Number(s.reEnrollmentCount || matchedEeCycle?.reEnrollmentCount || 0),
        scheduledTime,
        totalAttemptsAllowed,
        attemptsCompleted,
        attemptsRemaining,
        lastAttemptId: lastAttempt?.id || lastAttempt?.attemptId || null,
        feedbackSubmitted: !lastAttemptPendingFeedback,
        feedbackPending: lastAttemptPendingFeedback,
        previousAttemptScore,
        previousAttemptResult,
        nextAttemptEligibility,
        isRetake,
        retakeAttemptNumber: activeCycleRef.attemptCycle,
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
        const isReEnrolledActive = Boolean(u.reEnrolled || matchedEe?.isReEnrollment || String(matchedEe?.enrollmentStatus || '').toUpperCase() === 'RE-ENROLLED');
        const derivedExamStatus = u.reEnrollRequired || u.attemptsRemaining === 0
          ? 'Exam Failed'
          : hasSavedProgress
            ? 'IN_PROGRESS'
            : isReEnrolledActive
              ? 'Re-Enrolled'
              : 'Enrolled';

        uniqueUpcoming.push({
          ...u,
          paymentStatus: 'Paid',
          enrollmentStatus: (u.reEnrollRequired || u.attemptsRemaining === 0)
            ? 'Exam Failed'
            : (isReEnrolledActive ? 'Re-Enrolled' : 'Paid'),
          examStatus: derivedExamStatus,
          reEnrollRequired: Boolean(u.reEnrollRequired || u.attemptsRemaining === 0),
          purchasedAt: matchedEe?.purchasedAt || u.purchasedAt || u.createdAt,
          paymentTimestamp: matchedEe?.paymentTimestamp || matchedEe?.purchasedAt || u.purchasedAt || u.createdAt,
          startedAt: matchedEe?.startedAt || inProgAttempt?.startTime || null,
          savedAnswersCount: inProgAttempt?.answers ? Object.keys(inProgAttempt.answers).length : 0,
          remainingSeconds: inProgAttempt?.remainingSeconds ?? null,
        });
      }
    }

    // Also project any PAID/ACTIVE/ENROLLED/RE-ENROLLED/IN_PROGRESS/EXAM FAILED Firestore examEnrollment directly into My Exams if schedule wasn't hydrated yet
    for (const ee of candidateExamEnrollments) {
      if (!isVerifiedPaidEnrollmentRecord(ee)) continue;
      if (isExamPassedStatus(ee)) continue;
      const exSt = String(ee.examStatus || '').toUpperCase();
      const isFailedEe = isExamFailedStatus(ee);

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
      const eeMaxAtt = Math.max(3, Number(ee.totalAttemptsAllowed || 3));
      const eeCompletedAtt = isFailedEe ? eeMaxAtt : Number(ee.attemptsCompleted || 0);
      const eeRemainingAtt = isFailedEe ? 0 : Math.max(0, eeMaxAtt - eeCompletedAtt);
      const isReEnrEe = Boolean(ee.isReEnrollment || String(ee.enrollmentStatus || '').toUpperCase() === 'RE-ENROLLED');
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
        passingPercentage: Number(ee.passingPercentage || DEFAULT_PASSING_PERCENTAGE),
        status: isFailedEe ? 'failed' : 'scheduled',
        paymentStatus: 'Paid',
        enrollmentStatus: isFailedEe ? 'Exam Failed' : (isReEnrEe ? 'Re-Enrolled' : 'Paid'),
        examStatus: isFailedEe ? 'Exam Failed' : (exSt === 'IN_PROGRESS' ? 'IN_PROGRESS' : (isReEnrEe ? 'Re-Enrolled' : 'Enrolled')),
        reEnrollRequired: isFailedEe,
        attemptCycle: Number(ee.attemptCycle || 1),
        cycleStartedAt: ee.cycleStartedAt || ee.purchasedAt || null,
        reEnrollmentCount: Number(ee.reEnrollmentCount || 0),
        purchasedAt: ee.purchasedAt || ee.updatedAt,
        paymentTimestamp: ee.paymentTimestamp || ee.purchasedAt || ee.updatedAt,
        startedAt: ee.startedAt || null,
        totalAttemptsAllowed: eeMaxAtt,
        attemptsCompleted: eeCompletedAtt,
        attemptsRemaining: eeRemainingAtt,
        isRetake: false,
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
      passingPercentage: cert.passingCriteria || DEFAULT_PASSING_PERCENTAGE,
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
        !e.supersededByEnrollmentId &&
        matchesCandidate(e) &&
        isVerifiedPaidEnrollmentRecord(e) &&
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

      const candidateEnrollments = db.find('enrollments', e =>
        !e.supersededByEnrollmentId &&
        isVerifiedPaidEnrollmentRecord(e) &&
        matchesCandidate(e) &&
        (e.certificationId === certId || (cert && e.certificationId === cert.id) || (certCode && e.certificationCode === certCode)) &&
        matchesRecordLevel(e, scheduleLevelHint)
      ).sort((a, b) => Number(b.attemptCycle || 1) - Number(a.attemptCycle || 1));
      const enrollment = candidateEnrollments[0] || null;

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
          isVerifiedPaidEnrollmentRecord(examEnrollmentRecord)
        );

      const hasActiveEnrollment =
        Boolean(enrollment && isVerifiedPaidEnrollmentRecord(enrollment)) ||
        Boolean(verifiedPayment) ||
        Boolean(paidRegRecord) ||
        Boolean(
          examEnrollmentRecord &&
          isVerifiedPaidEnrollmentRecord(examEnrollmentRecord)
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
    const passingPercentage = Number(levelConfig?.passingPercentage || enrollment?.passingPercentage || cert?.passingCriteria || DEFAULT_PASSING_PERCENTAGE);
    // Every exam grants 3 attempts per verified payment / re-enrollment cycle
    const allowedAttempts = Math.max(3, Number(levelConfig?.allowedAttempts || 3));
    const configuredQuestionCount = Number(levelConfig?.totalQuestions || 0);
    const totalMarks = Number(levelConfig?.totalMarks || 0);
    const easyPct = Number(levelConfig?.easyPercentage ?? (targetExamLevelCode === 'FOUNDATION' ? 60 : targetExamLevelCode === 'EXPERT' ? 10 : 30));
    const intermediatePct = Number(levelConfig?.intermediatePercentage ?? (targetExamLevelCode === 'FOUNDATION' ? 30 : targetExamLevelCode === 'EXPERT' ? 40 : 50));
    const hardPct = Number(levelConfig?.hardPercentage ?? (targetExamLevelCode === 'FOUNDATION' ? 10 : targetExamLevelCode === 'EXPERT' ? 50 : 20));
    const negativeMarkingEnabled = Boolean(levelConfig?.negativeMarkingEnabled);
    const negativeMarkingValue = Number(levelConfig?.negativeMarkingValue || 0);

    // Check attempt eligibility against configured maximum attempts for this exam level within active enrollment cycle (atomic concurrency safe)
    const eeCycleNum = Number(accessState.examEnrollmentRecord?.attemptCycle || 1);
    const enrCycleNum = Number(enrollment?.attemptCycle || 1);
    const schedCycleNum = Number(schedule?.attemptCycle || 1);
    const activeCycleNumber = Math.max(eeCycleNum, enrCycleNum, schedCycleNum);
    const eeHasFreshRetakeCycle = Boolean(
      accessState.examEnrollmentRecord &&
      isVerifiedPaidEnrollmentRecord(accessState.examEnrollmentRecord) &&
      !isExamFailedStatus(accessState.examEnrollmentRecord) &&
      !accessState.examEnrollmentRecord.reEnrollRequired &&
      (eeCycleNum > schedCycleNum || String(accessState.examEnrollmentRecord.enrollmentStatus || '').toUpperCase() === 'RE-ENROLLED')
    );
    const activeCycleRef = {
      attemptCycle: activeCycleNumber,
      cycleStartedAt: eeHasFreshRetakeCycle
        ? (accessState.examEnrollmentRecord.cycleStartedAt || accessState.examEnrollmentRecord.purchasedAt || schedule?.cycleStartedAt || enrollment?.cycleStartedAt || null)
        : (enrollment?.cycleStartedAt || schedule?.cycleStartedAt || accessState.examEnrollmentRecord?.cycleStartedAt || null),
    };
    const attemptLockKey = `${uid || candidateId || candidateEmail}__${cert?.id || certId || certCode || 'cert'}__${targetExamLevelCode}_c${activeCycleNumber}`.replace(/[^a-zA-Z0-9_-]/g, '_');
    const allAttemptsForCert = db.find('examAttempts', a =>
      isAttemptInActiveCycle(a, activeCycleRef) &&
      matchesCandidate(a) &&
      (a.certificationId === certId || (cert && a.certificationId === cert.id) || (certCode && a.certificationCode === certCode)) &&
      matchesRecordLevel(a, targetLevel)
    );
    const completedAttemptsForCert = allAttemptsForCert.filter(a => a.status === 'completed' || a.submitted === true);
    const inProgressAttemptsForCert = allAttemptsForCert.filter(a => a.status !== 'completed' && a.submitted !== true);
    const forceNewAttempt = req.query?.forceNewAttempt === 'true' || req.query?.forceNewAttempt === '1' || Boolean(req.body?.forceNewAttempt);

    // If the latest completed attempt still has pending mandatory feedback and no active attempt is open,
    // never start a new MCQ attempt or flash the exam dashboard — redirect straight to Exam Feedback.
    if (
      inProgressAttemptsForCert.length === 0 &&
      !forceNewAttempt &&
      completedAttemptsForCert.length > 0
    ) {
      const latestCompletedAttempt = completedAttemptsForCert[completedAttemptsForCert.length - 1];
      if (isFeedbackPendingForAttempt(latestCompletedAttempt, null)) {
        const latestAttemptId = latestCompletedAttempt.id || latestCompletedAttempt.attemptId;
        return res.status(403).json({
          success: false,
          code: 'FEEDBACK_PENDING',
          alreadySubmitted: true,
          submitted: true,
          attemptId: latestAttemptId,
          feedbackRequired: true,
          feedbackSubmitted: false,
          examMeta: {
            attemptId: latestAttemptId,
            candidateName,
            candidateId,
            examName: cert?.name || schedule?.certificationName || 'AIICQB Certification Examination',
            certificationName: cert?.name || schedule?.certificationName || '',
            certificationLevel: targetLevel,
            submitTime: latestCompletedAttempt.endTime || latestCompletedAttempt.submittedAt || null,
          },
          message: 'This examination has already been submitted. Please submit your feedback to view your result.',
        });
      }
    }

    const scheduleFailedInCurrentCycle = !eeHasFreshRetakeCycle && isExamFailedStatus(schedule) && completedAttemptsForCert.length >= allowedAttempts;
    const eeFailedExhausted = isExamFailedStatus(accessState.examEnrollmentRecord) && completedAttemptsForCert.length >= allowedAttempts;
    const enrFailedExhausted = !eeHasFreshRetakeCycle && isExamFailedStatus(accessState.enrollment) && completedAttemptsForCert.length >= allowedAttempts;
    if (
      completedAttemptsForCert.length >= allowedAttempts ||
      eeFailedExhausted ||
      enrFailedExhausted ||
      scheduleFailedInCurrentCycle
    ) {
      const latestCompleted = completedAttemptsForCert[completedAttemptsForCert.length - 1] || null;
      const latestFeedbackPending = latestCompleted ? isFeedbackPendingForAttempt(latestCompleted, null) : false;
      return res.status(403).json({
        success: false,
        code: 'RE_ENROLLMENT_REQUIRED',
        examStatus: 'Exam Failed',
        reEnrollRequired: true,
        alreadySubmitted: Boolean(latestCompleted),
        attemptId: latestCompleted?.id || latestCompleted?.attemptId || null,
        feedbackRequired: latestFeedbackPending,
        feedbackSubmitted: latestCompleted ? !latestFeedbackPending : false,
        message: latestFeedbackPending
          ? 'This examination has already been submitted. Please submit your feedback to view your result.'
          : 'Your previous examination attempt failed. Please complete the re-enrollment payment to unlock your next exam attempt.',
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

    // Check if there is already an unsubmitted active/exited attempt for this candidate, schedule, and cycle.
    // Reuse its saved sanitizedQuestions, questionMap, startedAt, and expiresAt verbatim so page refresh,
    // exit/reopen, or StrictMode calls NEVER reset the timer or re-shuffle options.
    let attempt = db.find('examAttempts', a =>
      isAttemptInActiveCycle(a, activeCycleRef) &&
      (a.scheduleId === schedule.id || a.scheduleId === schedule.scheduleId) &&
      (a.candidateUid === uid || a.candidateId === schedule.candidateId) &&
      a.status !== 'completed' &&
      a.submitted !== true
    ).slice(-1)[0];

    let sanitizedQuestions;
    let questionMap;
    let attemptId;

    const canReuseAttempt =
      attempt &&
      attempt.status !== 'completed' &&
      attempt.submitted !== true &&
      Array.isArray(attempt.sanitizedQuestions) &&
      attempt.sanitizedQuestions.length > 0 &&
      attempt.questionMap &&
      Object.keys(attempt.questionMap).length === attempt.sanitizedQuestions.length &&
      (!attempt.examLevel || attempt.examLevel === targetExamLevelCode);

    if (canReuseAttempt) {
      attemptId = attempt.id || attempt.attemptId;
      // If candidate previously exited mid-exam, restore active status without resetting startedAt/expiresAt
      const updates = {};
      if (attempt.status === 'exited') {
        attempt.status = 'in-progress';
        updates.status = 'in-progress';
      }
      if (Number(attempt.passingPercentage) !== Number(passingPercentage)) {
        attempt.passingPercentage = passingPercentage;
        updates.passingPercentage = passingPercentage;
      }
      if (Number(attempt.allowedAttempts || 0) < allowedAttempts) {
        attempt.allowedAttempts = allowedAttempts;
        updates.allowedAttempts = allowedAttempts;
      }
      if (Object.keys(updates).length > 0) {
        db.updateDoc('examAttempts', attempt.id, updates);
      }
      // Always strip any legacy answer keys before returning questions to the client
      sanitizedQuestions = attempt.sanitizedQuestions.map(({ correctOptionIndex, explanation, ...safeQ }) => safeQ);
      questionMap = attempt.questionMap;
    } else {
      // 1. RANDOMIZE QUESTION ORDER FOR THIS CANDIDATE (Fisher-Yates Shuffle)
      const randomizedQuestions = shuffleArray(questions);

      // 2. RANDOMIZE ANSWER OPTIONS (A, B, C, D) FOR EACH QUESTION
      questionMap = {};
      sanitizedQuestions = randomizedQuestions.map((q, idx) => {
        const { rawOptions, correctIndex: rawCorrectIndex, correctValue } = resolveQuestionCorrectMeta(q);

        // Pair each option with whether it matches the authoritative correct answer
        const indexedOptions = rawOptions.map((opt, i) => ({
          text: opt,
          isCorrect: i === rawCorrectIndex,
        }));

        // Shuffle options randomly so option positions vary per exam
        const shuffledOptions = shuffleArray(indexedOptions);
        const shuffledTexts = shuffledOptions.map(o => o.text);
        const newCorrectIndex = shuffledOptions.findIndex(o => o.isCorrect);

        const resolvedPoints =
          Number(q.points) ||
          Number(cert?.examPatternConfig?.questionMarks) ||
          (activeCertCode === 'AIICQB-JD-CP-001' ? 2 : 10);

        questionMap[q.id] = {
          correctOptionIndex: newCorrectIndex >= 0 ? newCorrectIndex : 0,
          correctOptionValue: correctValue,
          originalCorrectAnswer: rawCorrectIndex,
          options: shuffledTexts,
          originalOptions: rawOptions,
          points: resolvedPoints,
          questionType: q.questionType || (q.sampleCode ? 'coding' : 'mcq'),
        };

        return {
          id: q.id,
          number: idx + 1,
          type: q.questionType || (q.sampleCode ? 'coding' : 'mcq'),
          question: q.question,
          options: shuffledTexts,
          sampleCode: q.sampleCode || '',
          language: q.language || 'javascript',
          points: resolvedPoints,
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
          startedAt: null,
          expiresAt: null,
          identityVerified: false,
          answers: {},
          questionMap,
          sanitizedQuestions,
          questionOrder: sanitizedQuestions.map(q => q.id),
        };
        db.addDoc('examAttempts', attempt);
      }
      await db.flushFirestoreWrites();
    }

    // Server-authoritative timer calculation:
    // Once startedAt is anchored in beginExamSession, elapsed wall-clock time ALWAYS counts down,
    // even across page refresh, browser close, or navigation.
    const savedAnswers = (attempt?.answers && typeof attempt.answers === 'object') ? attempt.answers : {};
    const nowMs = Date.now();
    const nowIsoStr = new Date(nowMs).toISOString();
    const hasStartedOnServer = Boolean(attempt?.startedAt || attempt?.expiresAt);
    let expiresAtIso = attempt?.expiresAt || null;
    let remainingSeconds = durationMinutes * 60;

    if (hasStartedOnServer) {
      const startedMs = attempt.startedAt ? new Date(attempt.startedAt).getTime() : nowMs;
      const expiresMs = attempt.expiresAt
        ? new Date(attempt.expiresAt).getTime()
        : startedMs + Number(attempt.durationMinutes || durationMinutes) * 60 * 1000;
      expiresAtIso = new Date(expiresMs).toISOString();
      remainingSeconds = Math.max(0, Math.floor((expiresMs - nowMs) / 1000));

      // If official exam timer already expired while candidate was away / refreshing, auto-submit on the server immediately
      if (remainingSeconds <= 0 && attempt.status !== 'completed' && attempt.submitted !== true) {
        const finalizedPayload = await executeFinalizeAttemptSubmission({
          req,
          attempt,
          answers: savedAnswers,
          scheduleId: schedule.id,
          submissionType: 'auto_timer_expired',
        });
        return res.json({
          ...finalizedPayload,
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
          remainingSeconds: 0,
          durationMinutes,
          totalQuestions: sanitizedQuestions.length,
          totalMarks: totalMarks || (sanitizedQuestions.length * 2),
          passingPercentage,
          negativeMarkingEnabled,
          negativeMarkingValue,
          alreadyStarted: true,
          identityVerified: Boolean(attempt.identityVerified),
          startedAt: attempt.startedAt,
          expiresAt: expiresAtIso,
          serverNow: nowIsoStr,
          autoSubmitted: true,
          timeExpired: true,
        });
      }
    }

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
      alreadyStarted: hasStartedOnServer,
      identityVerified: Boolean(attempt.identityVerified),
      startedAt: attempt.startedAt || null,
      expiresAt: expiresAtIso,
      serverNow: nowIsoStr,
    });
  } catch (err) {
    console.error('[Exam Start Error]:', err?.message || err);
    return res.status(500).json({ success: false, message: 'Failed to start exam session' });
  }
}

export async function beginExamSession(req, res) {
  try {
    await db.hydrateCollections(['examAttempts', 'examSchedules', 'enrollments', 'examEnrollments']);
    const { attemptId, scheduleId } = req.body || {};
    const uid = req.user?.uid;
    const candidateId = req.user?.candidateId;
    const candidateEmail = req.user?.email;
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    const fsDb = getFirestore();
    if (fsDb && attemptId && !db.findOne('examAttempts', a => a.id === attemptId || a.attemptId === attemptId)) {
      const attSnap = await fsDb.collection('examAttempts').doc(String(attemptId)).get().catch(() => null);
      if (attSnap?.exists) {
        db.hydrateDoc('examAttempts', attSnap.id, { id: attSnap.id, ...attSnap.data() });
      }
    }

    let attempt = findAttemptByIdOrSchedule(attemptId, scheduleId);
    const schedule = db.findOne('examSchedules', s =>
      (scheduleId && (s.id === scheduleId || s.scheduleId === scheduleId)) ||
      (attempt?.scheduleId && (s.id === attempt.scheduleId || s.scheduleId === attempt.scheduleId))
    );

    const durMins = Number(attempt?.durationMinutes || schedule?.durationMinutes || 90);
    // Anchor startedAt & expiresAt ONCE on the server; never reset on refresh/reopen
    const anchoredStartIso = attempt?.startedAt || nowIso;
    const anchoredStartMs = new Date(anchoredStartIso).getTime();
    const anchoredExpiresMs = attempt?.expiresAt
      ? new Date(attempt.expiresAt).getTime()
      : anchoredStartMs + durMins * 60 * 1000;
    const anchoredExpiresIso = new Date(anchoredExpiresMs).toISOString();
    const remainingSeconds = Math.max(0, Math.floor((anchoredExpiresMs - nowMs) / 1000));

    if (attempt) {
      if (attempt.status === 'completed' || attempt.submitted === true) {
        return res.status(409).json({
          success: false,
          alreadySubmitted: true,
          message: 'This examination attempt has already been submitted.',
        });
      }
      attempt = db.updateDoc('examAttempts', attempt.id, {
        status: 'in-progress',
        startedAt: anchoredStartIso,
        expiresAt: anchoredExpiresIso,
        durationMinutes: durMins,
        identityVerified: true,
        remainingSeconds,
      });
    }

    if (schedule) {
      db.updateDoc('examSchedules', schedule.id, {
        examStatus: 'IN_PROGRESS',
        startedAt: schedule.startedAt || anchoredStartIso,
        expiresAt: schedule.expiresAt || anchoredExpiresIso,
      });
    }

    const certId = attempt?.certificationId || schedule?.certificationId;
    const certCode = attempt?.certificationCode || schedule?.certificationCode;
    const beginLevel = canonicalLevelName(attempt?.levelName || schedule?.level || schedule?.examLevel || schedule?.certificationLevel || 'Professional Level');
    const normC = (v) => (v || '').toString().replace(/®/g, '').trim().toLowerCase();

    const matchingEnrs = db.find('enrollments', e =>
      !e.supersededByEnrollmentId &&
      ((uid && e.candidateUid === uid) || (candidateId && (e.candidateId === candidateId || e.candidate_id === candidateId))) &&
      ((certId && e.certificationId === certId) || (certCode && normC(e.certificationCode) === normC(certCode))) &&
      matchesRecordLevel(e, beginLevel)
    );
    matchingEnrs.forEach(enr => {
      if (String(enr.examStatus || '').toUpperCase() !== 'PASSED') {
        db.updateDoc('enrollments', enr.id, {
          examStatus: 'IN_PROGRESS',
          startedAt: enr.startedAt || anchoredStartIso,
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
        startedAt: anchoredStartIso,
      });
    }

    await db.flushFirestoreWrites();

    return res.json({
      success: true,
      examStatus: 'IN_PROGRESS',
      startedAt: anchoredStartIso,
      expiresAt: anchoredExpiresIso,
      serverNow: nowIso,
      remainingSeconds,
      durationMinutes: durMins,
      timeExpired: remainingSeconds <= 0,
    });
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
  // 2. Fallback to the latest active/exited unsubmitted attempt for this schedule
  if (scheduleId) {
    const bySchedule = db.find('examAttempts', a => a.scheduleId === scheduleId || a.schedule_id === scheduleId);
    const activeUnsubmitted = bySchedule.filter(a => a.status !== 'completed' && a.submitted !== true);
    if (activeUnsubmitted.length > 0) return activeUnsubmitted[activeUnsubmitted.length - 1];
    if (bySchedule.length > 0) return bySchedule[bySchedule.length - 1];
  }
  return null;
}

async function executeFinalizeAttemptSubmission({
  req,
  attempt,
  answers = {},
  answerValues = {},
  scheduleId,
  submissionType = 'manual',
  lockedAt = null,
  bodyExamLevel = null,
}) {
  const uid = req.user?.uid || attempt.candidateUid;
  const candidateId = req.user?.candidateId || attempt.candidateId || '';

  // Hydrate latest attempt doc directly from Firestore to guard against cross-container double-submit
  const fsDb = getFirestore();
  if (fsDb && attempt?.id) {
    const freshSnap = await fsDb.collection('examAttempts').doc(String(attempt.id)).get().catch(() => null);
    if (freshSnap?.exists) {
      const freshData = { id: freshSnap.id, ...freshSnap.data() };
      db.hydrateDoc('examAttempts', freshSnap.id, freshData);
      attempt = freshData;
    }
  }

  // Strictly prevent duplicate submission / double grading / duplicate certificate issuance
  if (attempt.status === 'completed' || attempt.submitted === true) {
    return buildExistingSubmissionPayload(attempt, req.user);
  }

  const nowMs = Date.now();
  const expiresAtMs = attempt.expiresAt ? new Date(attempt.expiresAt).getTime() : null;
  const startedAtMs = attempt.startedAt ? new Date(attempt.startedAt).getTime() : null;
  const isExpiredByServer = Boolean(expiresAtMs && nowMs >= expiresAtMs);
  const resolvedSubmissionType =
    submissionType === 'auto_timer_expired' || isExpiredByServer ? 'auto_timer_expired' : 'manual';
  const isAutoSubmitted = resolvedSubmissionType === 'auto_timer_expired';

  // Strictly block post-expiry answer modifications:
  // If request arrives well after official expiry (> 20s), ONLY accept client answers if they were
  // locked at/before expiry during a network outage retry; otherwise use server-saved answers.
  const lockedMs = lockedAt ? new Date(lockedAt).getTime() : NaN;
  const hasValidPreExpiryLock =
    Boolean(expiresAtMs) &&
    Number.isFinite(lockedMs) &&
    lockedMs <= expiresAtMs + 15000 &&
    (!startedAtMs || lockedMs >= startedAtMs);

  let effectiveAnswers;
  if (expiresAtMs && nowMs > expiresAtMs + 20000 && !hasValidPreExpiryLock) {
    effectiveAnswers = (attempt.answers && typeof attempt.answers === 'object') ? attempt.answers : {};
  } else {
    const incoming = answers && typeof answers === 'object' ? answers : {};
    const saved = (attempt.answers && typeof attempt.answers === 'object') ? attempt.answers : {};
    effectiveAnswers = Object.keys(incoming).length > 0 ? { ...saved, ...incoming } : saved;
  }

  const safeAnswers = effectiveAnswers && typeof effectiveAnswers === 'object' ? effectiveAnswers : {};
  const incomingValues = answerValues && typeof answerValues === 'object' ? answerValues : {};
  const savedValues = (attempt.answerValues && typeof attempt.answerValues === 'object') ? attempt.answerValues : {};
  const safeAnswerValues = { ...savedValues, ...incomingValues };
  const sanitizedList = Array.isArray(attempt.sanitizedQuestions) ? attempt.sanitizedQuestions : [];
  const allDbQuestions = db.getCollection('questions') || [];

  // Resolve selected option value for MCQ answers regardless of randomized option position
  const resolveCandidateSelectedValue = (qId, candidateAns, fallbackOptions) => {
    if (candidateAns === undefined || candidateAns === null) return '';
    if (typeof candidateAns === 'object') {
      return String(candidateAns.value ?? candidateAns.text ?? candidateAns.label ?? '');
    }
    if (safeAnswerValues[qId] !== undefined && safeAnswerValues[qId] !== null && String(safeAnswerValues[qId]).trim() !== '') {
      return String(safeAnswerValues[qId]);
    }
    const rawStr = String(candidateAns).trim();
    if (!/^\d+$/.test(rawStr)) {
      return rawStr;
    }
    const idx = Number(rawStr);
    const sanitizedQ = sanitizedList.find(sq => sq.id === qId);
    if (sanitizedQ && Array.isArray(sanitizedQ.options) && sanitizedQ.options[idx] !== undefined) {
      return String(sanitizedQ.options[idx]);
    }
    if (Array.isArray(fallbackOptions) && fallbackOptions[idx] !== undefined) {
      return String(fallbackOptions[idx]);
    }
    return '';
  };

  // Evaluate against authoritative DB answer values AND randomized option mapping with optional negative marking
  let totalScore = 0;
  let maxScore = 0;
  let totalQuestionsCount = 0;
  let answeredCount = 0;
  let correctCount = 0;
  let wrongCount = 0;
  let unansweredCount = 0;
  const answeredQuestionIds = [];
  const unansweredQuestionIds = [];
  let negativePenaltyDeducted = 0;
  const negEnabled = Boolean(attempt.negativeMarkingEnabled);
  const negPenalty = Number(attempt.negativeMarkingValue || 0);

  if (attempt.questionMap && Object.keys(attempt.questionMap).length > 0) {
    const entries = Object.entries(attempt.questionMap);
    totalQuestionsCount = entries.length;
    entries.forEach(([qId, meta]) => {
      const dbQ = allDbQuestions.find(item => item.id === qId);
      const qPoints = Number(meta.points ?? dbQ?.points) || 2;
      maxScore += qPoints;
      const candidateAns = safeAnswers[qId];
      const hasAnswer = candidateAns !== undefined && candidateAns !== null && String(candidateAns).trim() !== '';

      if (!hasAnswer) {
        unansweredCount += 1;
        unansweredQuestionIds.push(qId);
        return;
      }
      answeredCount += 1;
      answeredQuestionIds.push(qId);

      const qType = (meta.questionType || dbQ?.questionType || 'mcq').toLowerCase();
      if (qType === 'mcq') {
        const dbMeta = dbQ ? resolveQuestionCorrectMeta(dbQ) : null;
        const correctValue = meta.correctOptionValue || dbMeta?.correctValue || '';
        const selectedValue = resolveCandidateSelectedValue(qId, candidateAns, meta.options || dbMeta?.rawOptions);

        let isCorrect = false;
        if (selectedValue && correctValue) {
          // Validate using actual option value regardless of randomized option position
          isCorrect = normalizeAnswerText(selectedValue) === normalizeAnswerText(correctValue);
        } else if (typeof candidateAns === 'number' || /^\d+$/.test(String(candidateAns).trim())) {
          isCorrect = Number(candidateAns) === Number(meta.correctOptionIndex);
        }

        if (isCorrect) {
          totalScore += qPoints;
          correctCount += 1;
        } else {
          wrongCount += 1;
          if (negEnabled && negPenalty > 0) {
            totalScore -= negPenalty;
            negativePenaltyDeducted += negPenalty;
          }
        }
      } else if (qType === 'coding') {
        if (String(candidateAns).trim().length > 30) {
          totalScore += qPoints;
          correctCount += 1;
        } else {
          wrongCount += 1;
          if (negEnabled && negPenalty > 0) {
            totalScore -= negPenalty;
            negativePenaltyDeducted += negPenalty;
          }
        }
      }
    });
  } else {
    // Fallback: evaluate against level-scoped DB questions when randomized map wasn't cached in container
    const targetFallbackLvl = canonicalLevelName(attempt.levelName || bodyExamLevel || 'Professional Level').toLowerCase();
    const certQuestions = allDbQuestions.filter(q => q.certificationId === attempt.certificationId || q.certificationCode === attempt.certificationCode);
    const levelScopedQs = certQuestions.filter(q => {
      const ql = (q.level || q.examLevel || '').toLowerCase();
      if (targetFallbackLvl.includes('foundation')) return ql.includes('foundation') || ql.includes('beginner');
      if (targetFallbackLvl.includes('expert') || targetFallbackLvl.includes('advanced')) return ql.includes('expert') || ql.includes('advanced');
      return ql.includes('professional') || ql.includes('intermediate') || !ql;
    });
    const questions = levelScopedQs.length > 0 ? levelScopedQs : certQuestions;
    if (questions.length > 0) {
      totalQuestionsCount = questions.length;
      questions.forEach(q => {
        const qPoints = Number(q.points) || 2;
        maxScore += qPoints;
        const candidateAns = safeAnswers[q.id];
        const hasAnswer = candidateAns !== undefined && candidateAns !== null && String(candidateAns).trim() !== '';
        if (!hasAnswer) {
          unansweredCount += 1;
          unansweredQuestionIds.push(q.id);
          return;
        }
        answeredCount += 1;
        answeredQuestionIds.push(q.id);
        if ((q.questionType || 'mcq').toLowerCase() === 'mcq') {
          const dbMeta = resolveQuestionCorrectMeta(q);
          const selectedValue = resolveCandidateSelectedValue(q.id, candidateAns, dbMeta.rawOptions);
          let isCorrect = false;
          if (selectedValue && dbMeta.correctValue) {
            isCorrect = normalizeAnswerText(selectedValue) === normalizeAnswerText(dbMeta.correctValue);
          } else if (typeof candidateAns === 'number' || /^\d+$/.test(String(candidateAns).trim())) {
            isCorrect = Number(candidateAns) === Number(dbMeta.correctIndex);
          }
          if (isCorrect) {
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
  const allLevelsForSubmit = db.getCollection('examLevels') || [];
  const submitLevelCfg = allLevelsForSubmit.find(
    l =>
      (l.certificationId === attempt.certificationId || l.certificationCode === attempt.certificationCode) &&
      attempt.levelName &&
      l.levelName?.toLowerCase() === attempt.levelName.toLowerCase()
  );
  const effectivePassingPct = Number(submitLevelCfg?.passingPercentage ?? attempt.passingPercentage ?? DEFAULT_PASSING_PERCENTAGE);
  const maxAttemptsAllowed = Math.max(3, Number(attempt?.allowedAttempts || submitLevelCfg?.allowedAttempts || 3));
  const percentage = calculateExamPercentage(totalScore, maxScore);
  const passed = maxScore > 0 && percentage >= effectivePassingPct;
  const submitTime = new Date(nowMs).toISOString();
  const existingFeedbackForAttempt = getFeedbackDocForAttempt(attempt.id);
  const isFeedbackAlreadyDone = Boolean(existingFeedbackForAttempt || attempt.feedbackSubmitted === true);

  // Update attempt with full answer & unanswered tracking, score breakdown, feedback gate, and submission metadata
  db.updateDoc('examAttempts', attempt.id, {
    status: 'completed',
    submitted: true,
    submissionType: resolvedSubmissionType,
    autoSubmitted: isAutoSubmitted,
    answers: safeAnswers,
    answeredQuestionIds,
    unansweredQuestionIds,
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
    remainingSeconds: isAutoSubmitted ? 0 : Math.max(0, expiresAtMs ? Math.floor((expiresAtMs - nowMs) / 1000) : 0),
    submitTime,
    feedbackRequired: true,
    feedbackSubmitted: isFeedbackAlreadyDone,
    feedbackId: existingFeedbackForAttempt?.id || attempt.feedbackId || null,
  });

  // Update schedule only if passed; if failed, mark failed / re-enroll required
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
      autoSubmitted: isAutoSubmitted,
      submissionType: resolvedSubmissionType,
      completedAt: submitTime,
    });
  }

  const resolvedCredentialLevel = canonicalLevelName(attempt.levelName || schedule?.certificationLevel || schedule?.level || 'Professional Level');
  const scopedSubmitExamId = getScopedExamId(attempt.certificationId || attempt.certificationCode, resolvedCredentialLevel);
  const scopedSubmitExamCode = getLevelExamCode(attempt.certificationCode, resolvedCredentialLevel);

  // Result record (scoped to exact level — prevent multiple result records for the same attemptId)
  const existingResultDoc = db.findOne('results', r => r.attemptId === attempt.id || (attempt.attemptId && r.attemptId === attempt.attemptId));
  const resultPayload = {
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
    totalQuestions: totalQuestionsCount,
    answeredCount,
    correctCount,
    wrongCount,
    unansweredCount,
    unansweredQuestionIds,
    percentage,
    passingThreshold: effectivePassingPct,
    passed,
    examStatus: passed ? 'Passed' : 'Exam Failed',
    issueCertificateEligible: passed,
    submissionType: resolvedSubmissionType,
    autoSubmitted: isAutoSubmitted,
    feedbackRequired: true,
    feedbackSubmitted: isFeedbackAlreadyDone,
    feedbackId: existingFeedbackForAttempt?.id || attempt.feedbackId || null,
    publishedAt: existingResultDoc?.publishedAt || submitTime,
  };
  let resultRecord;
  if (existingResultDoc) {
    db.updateDoc('results', existingResultDoc.id, resultPayload);
    resultRecord = db.findOne('results', r => r.id === existingResultDoc.id) || { ...existingResultDoc, ...resultPayload };
  } else {
    resultRecord = {
      id: `res_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      ...resultPayload,
    };
    db.addDoc('results', resultRecord);
  }

  let certificate = null;
  const candidateName = req.user?.fullName || attempt.candidateName || 'Candidate';
  const effectiveCandidateId = candidateId || attempt.candidateId || '';

  if (passed) {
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

    const cand = db.findOne('candidates', c => c.uid === uid || (req.user?.email && c.email?.toLowerCase() === req.user.email.toLowerCase()));
    if (cand) {
      db.updateDoc('candidates', cand.id, {
        certificatesEarnedCount: (cand.certificatesEarnedCount || 0) + 1,
        upcomingExamsCount: Math.max(0, (cand.upcomingExamsCount || 1) - 1),
      });
    }

    const normCodeMatch = (v) => (v || '').replace(/®/g, '').trim().toLowerCase();
    const matchingEnrollments = db.find(
      'enrollments',
      e =>
        !e.supersededByEnrollmentId &&
        (e.candidateUid === uid || e.candidateId === attempt.candidateId || e.candidateId === effectiveCandidateId) &&
        (e.certificationId === attempt.certificationId ||
          (attempt.certificationCode && normCodeMatch(e.certificationCode) === normCodeMatch(attempt.certificationCode))) &&
        matchesRecordLevel(e, resolvedCredentialLevel)
    );
    matchingEnrollments.forEach((enr) => {
      db.updateDoc('enrollments', enr.id, {
        status: 'completed',
        paymentStatus: 'Paid',
        enrollmentStatus: 'Passed',
        examStatus: 'Passed',
        reEnrollRequired: false,
        attemptsRemaining: 0,
        progressPercentage: 100,
        completedAt: submitTime,
        autoSubmitted: isAutoSubmitted,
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
      autoSubmitted: isAutoSubmitted,
      submitTime,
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
      examStatus: 'Passed',
      paymentStatus: 'Paid',
      enrollmentStatus: 'Passed',
      reEnrollRequired: false,
      attemptsRemaining: 0,
      completedAt: submitTime,
      result: passResultObj,
    });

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
        autoSubmitted: isAutoSubmitted,
        submissionType: resolvedSubmissionType,
        updatedAt: submitTime,
      });
    });
  } else {
    // FAILED ATTEMPT: STRICTLY DO NOT GENERATE CERTIFICATE.
    certificate = null;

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
    const remainingAttemptsAfterFail = Math.max(0, maxAttemptsAllowed - attemptCount);
    const allAttemptsExhausted = remainingAttemptsAfterFail === 0;
    const failResultObj = {
      score: totalScore,
      maxScore,
      percentage,
      passed: false,
      grade: 'Fail',
      attemptNumber: attemptCount,
      attemptCycle: activeSubmitCycleRef.attemptCycle,
      examStatus: allAttemptsExhausted ? 'Exam Failed' : 'Retake Available',
      autoSubmitted: isAutoSubmitted,
      submitTime,
    };

    const normCodeExh = (v) => (v || '').replace(/®/g, '').trim().toLowerCase();
    const matchingFailedSchedules = db.find(
      'examSchedules',
      s =>
        (schedule && s.id === schedule.id) ||
        ((s.candidateUid === uid || s.candidateId === attempt.candidateId || s.candidateId === effectiveCandidateId) &&
          (s.certificationId === attempt.certificationId ||
            (attempt.certificationCode && normCodeExh(s.certificationCode) === normCodeExh(attempt.certificationCode))) &&
          matchesRecordLevel(s, resolvedCredentialLevel) &&
          s.status !== 'completed')
    );
    matchingFailedSchedules.forEach((sched) => {
      db.updateDoc('examSchedules', sched.id, {
        candidateUid: uid,
        candidateId: effectiveCandidateId,
        candidateName,
        status: allAttemptsExhausted ? 'failed' : 'scheduled',
        paymentStatus: 'Paid',
        enrollmentStatus: allAttemptsExhausted ? 'Exam Failed' : 'Paid',
        examStatus: allAttemptsExhausted ? 'Exam Failed' : 'In Progress',
        reEnrollRequired: allAttemptsExhausted,
        passed: false,
        percentage,
        score: totalScore,
        certificateNo: null,
        retakeGranted: !allAttemptsExhausted,
        isRetake: !allAttemptsExhausted,
        totalAttemptsAllowed: maxAttemptsAllowed,
        allowedAttempts: maxAttemptsAllowed,
        attemptsCompleted: attemptCount,
        attemptsRemaining: remainingAttemptsAfterFail,
        nextAttemptEligibility: !allAttemptsExhausted,
        lastAttemptId: attempt.id,
        feedbackRequired: true,
        feedbackSubmitted: isFeedbackAlreadyDone,
        autoSubmitted: isAutoSubmitted,
        submissionType: resolvedSubmissionType,
        completedAt: allAttemptsExhausted ? submitTime : null,
        updatedAt: submitTime,
      });
    });

    const matchingEnrsExh = db.find(
      'enrollments',
      e =>
        !e.supersededByEnrollmentId &&
        (e.candidateUid === uid || e.candidateId === attempt.candidateId || e.candidateId === effectiveCandidateId) &&
        (e.certificationId === attempt.certificationId ||
          (attempt.certificationCode && normCodeExh(e.certificationCode) === normCodeExh(attempt.certificationCode))) &&
          matchesRecordLevel(e, resolvedCredentialLevel)
    );
    matchingEnrsExh.forEach((enr) => {
      db.updateDoc('enrollments', enr.id, {
        status: allAttemptsExhausted ? 'exam_failed' : 'active',
        paymentStatus: 'Paid',
        enrollmentStatus: allAttemptsExhausted ? 'Exam Failed' : 'Paid',
        examStatus: allAttemptsExhausted ? 'Exam Failed' : 'Active',
        reEnrollRequired: allAttemptsExhausted,
        retakeEligible: !allAttemptsExhausted,
        attemptsCompleted: attemptCount,
        attemptsRemaining: remainingAttemptsAfterFail,
        totalAttemptsAllowed: maxAttemptsAllowed,
        lastAttemptPercentage: percentage,
        autoSubmitted: isAutoSubmitted,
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
      examStatus: allAttemptsExhausted ? 'Exam Failed' : 'IN_PROGRESS',
      paymentStatus: 'Paid',
      enrollmentStatus: allAttemptsExhausted ? 'Exam Failed' : 'Paid',
      attemptCycle: activeSubmitCycleRef.attemptCycle,
      cycleStartedAt: activeSubmitCycleRef.cycleStartedAt,
      attemptsCompleted: attemptCount,
      attemptsRemaining: remainingAttemptsAfterFail,
      totalAttemptsAllowed: maxAttemptsAllowed,
      reEnrollRequired: allAttemptsExhausted,
      allowResetForRetake: true,
      completedAt: allAttemptsExhausted ? submitTime : null,
      result: failResultObj,
    });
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
  await db.flushFirestoreWrites();
  invalidateCandidateHydration(uid, effectiveCandidateId, req.user?.email || attempt.candidateEmail);

  logAudit(
    req,
    isAutoSubmitted ? 'EXAM_AUTO_SUBMITTED' : 'EXAM_SUBMISSION',
    'Examination Management',
    `Exam ${isAutoSubmitted ? 'auto-submitted (timer expired)' : 'submitted'} for ${attempt.certificationName} (${resolvedCredentialLevel}) by ${req.user?.email || attempt.candidateEmail} - Score: ${percentage}% (${correctCount}/${totalQuestionsCount} correct, pass >= ${effectivePassingPct}%) - ${calculatedGrade}`
  );

  const remainingAfterSubmit = passed ? 0 : Math.max(0, maxAttemptsAllowed - completedCountAll);
  const formattedUnlockedResult = buildFormattedResultPayload(
    latestAttemptDoc || { ...attempt, passed, score: totalScore, maxScore, percentage, totalQuestions: totalQuestionsCount, answeredCount, correctCount, wrongCount, unansweredCount, unansweredQuestionIds, passingPercentage: effectivePassingPct, allowedAttempts: maxAttemptsAllowed, levelName: resolvedCredentialLevel, submitTime, autoSubmitted: isAutoSubmitted, submissionType: resolvedSubmissionType },
    resultRecord,
    existingFeedbackForAttempt,
    req.user,
    certificate
  );

  return {
    success: true,
    submitted: true,
    alreadySubmitted: false,
    autoSubmitted: isAutoSubmitted,
    submissionType: resolvedSubmissionType,
    attemptId: attempt.id,
    scheduleId: attempt.scheduleId || null,
    feedbackRequired: !isFeedbackAlreadyDone,
    feedbackSubmitted: isFeedbackAlreadyDone,
    message: isAutoSubmitted
      ? 'Time Expired – Exam Automatically Submitted. Your examination has been submitted successfully.'
      : 'Your examination has been submitted successfully.',
    examMeta: {
      attemptId: attempt.id,
      candidateName,
      candidateId: effectiveCandidateId,
      examName: attempt.examName || attempt.certificationName,
      certificationName: attempt.certificationName,
      certificationCode: attempt.certificationCode,
      certificationLevel: resolvedCredentialLevel,
      submitTime,
    },
    // Strictly do not expose scores/results before feedback submission
    results: isFeedbackAlreadyDone ? formattedUnlockedResult : null,
  };
}

export async function submitExam(req, res) {
  const {
    attemptId,
    answers = {},
    answerValues = {},
    scheduleId,
    certificationId: bodyCertId,
    examLevel: bodyExamLevel,
    passingPercentage: bodyPassingPct,
    durationMinutes: bodyDurationMins,
    submissionType = 'manual',
    lockedAt = null,
  } = req.body || {};
  const uid = req.user?.uid;
  if (!uid) {
    return res.status(401).json({ success: false, message: 'Authentication required to submit an examination.' });
  }

  const lockKey = String(attemptId || scheduleId || `${uid}_${bodyCertId || 'cert'}`);
  if (inFlightSubmitLocks.has(lockKey)) {
    try {
      const concurrentResult = await inFlightSubmitLocks.get(lockKey);
      return res.json({ ...concurrentResult, alreadySubmitted: true });
    } catch (err) {
      return res.status(500).json({ success: false, message: err?.message || 'Failed to process exam submission' });
    }
  }

  const executionPromise = (async () => {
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
            !e.supersededByEnrollmentId &&
            isOwner(e) &&
            isVerifiedPaidEnrollmentRecord(e) &&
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
        const notFoundErr = new Error('Examination attempt or active enrollment not found in database.');
        notFoundErr.statusCode = 404;
        throw notFoundErr;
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
        passingPercentage: Number(bodyPassingPct || cert?.passingCriteria || DEFAULT_PASSING_PERCENTAGE),
        startTime: new Date().toISOString(),
        durationMinutes: Number(bodyDurationMins || schedule?.durationMinutes || cert?.duration || 90),
        status: 'in-progress',
        answers: answers || {},
        answerValues: answerValues || {},
      };
      db.addDoc('examAttempts', attempt);
    }

    return await executeFinalizeAttemptSubmission({
      req,
      attempt,
      answers,
      answerValues,
      scheduleId,
      submissionType,
      lockedAt,
      bodyExamLevel,
    });
  })();

  inFlightSubmitLocks.set(lockKey, executionPromise);
  try {
    const payload = await executionPromise;
    return res.json(payload);
  } catch (err) {
    console.error('Submit exam error:', err);
    return res.status(err?.statusCode || 500).json({
      success: false,
      message: err?.message || 'Failed to process exam submission',
    });
  } finally {
    inFlightSubmitLocks.delete(lockKey);
  }
}

// ----------------------------------------------------
// Admin CRUD Operations for Exams & Questions
// ----------------------------------------------------

export async function createExamAdmin(req, res) {
  try {
    await db.hydrateCollections(['exams', 'certifications'], { force: true });
    const {
      examCode,
      examName,
      certificationCode,
      scheduledDate,
      dateFormatted,
      scheduledTime,
      timeFormatted,
      durationMinutes = 90,
      passingCriteria = DEFAULT_PASSING_PERCENTAGE,
      mode = 'Online (AI Proctored)',
      status = 'Scheduled',
      candidatesCount = 0,
    } = req.body;

    if (!examCode?.trim() || !examName?.trim()) {
      return res.status(400).json({ success: false, message: 'Exam code and name are required' });
    }

    const cleanCode = examCode.trim().toUpperCase();
    const existingExam = db.findOne('exams', e => e.examCode && e.examCode.toUpperCase() === cleanCode);
    if (existingExam) {
      return res.status(409).json({ success: false, message: `Exam with code '${cleanCode}' already exists.` });
    }
    const resolvedDate = (scheduledDate || dateFormatted || '').trim() || 'Nov 16, 2026';
    const resolvedTime = (scheduledTime || timeFormatted || '').trim() || '10:00 AM - 11:30 AM';

    const newId = `exam_${Date.now()}`;
    const newExam = {
      id: newId,
      examCode: cleanCode,
      examName: examName.trim(),
      certificationCode: (certificationCode || cleanCode).trim().toUpperCase(),
      scheduledDate: resolvedDate,
      dateFormatted: resolvedDate,
      scheduledTime: resolvedTime,
      timeFormatted: resolvedTime,
      durationMinutes: Number(durationMinutes) || 90,
      passingCriteria: Number(passingCriteria) || DEFAULT_PASSING_PERCENTAGE,
      mode: mode || 'Online (AI Proctored)',
      status: status || 'Scheduled',
      candidatesCount: candidatesCount !== undefined && candidatesCount !== '' ? Number(candidatesCount) : 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    try {
      db.addDoc('exams', newExam);
      await db.assertFirestoreSynced();
    } catch (syncErr) {
      db.rollbackDoc('exams', newId);
      throw syncErr;
    }
    logAudit(req, 'CREATE_EXAM', 'Examination Management', `Created exam: ${newExam.examCode} (${newExam.examName})`);

    return res.status(201).json({ success: true, message: 'Exam created successfully', exam: newExam });
  } catch (err) {
    return res.status(500).json({ success: false, message: err?.message || 'Failed to create exam' });
  }
}

export async function updateExamAdmin(req, res) {
  try {
    await db.hydrateCollection('exams', { force: true });
    const { id } = req.params;
    const exam = db.findOne('exams', e => e.id === id || e._id === id || e.examCode === id);
    if (!exam) {
      return res.status(404).json({ success: false, message: 'Exam not found' });
    }

    const updates = { ...req.body, updatedAt: new Date().toISOString() };
    delete updates.id;
    if (updates.examCode !== undefined) updates.examCode = String(updates.examCode).trim().toUpperCase();
    if (updates.examName !== undefined) updates.examName = String(updates.examName).trim();
    if (updates.certificationCode !== undefined) updates.certificationCode = String(updates.certificationCode).trim().toUpperCase();
    if (updates.scheduledDate !== undefined || updates.dateFormatted !== undefined) {
      const dVal = String(updates.scheduledDate ?? updates.dateFormatted ?? '').trim();
      updates.scheduledDate = dVal;
      updates.dateFormatted = dVal;
    }
    if (updates.scheduledTime !== undefined || updates.timeFormatted !== undefined) {
      const tVal = String(updates.scheduledTime ?? updates.timeFormatted ?? '').trim();
      updates.scheduledTime = tVal;
      updates.timeFormatted = tVal;
    }
    if (updates.durationMinutes !== undefined) updates.durationMinutes = Number(updates.durationMinutes) || 90;
    if (updates.passingCriteria !== undefined) updates.passingCriteria = Number(updates.passingCriteria) || DEFAULT_PASSING_PERCENTAGE;
    if (updates.candidatesCount !== undefined && updates.candidatesCount !== '') updates.candidatesCount = Number(updates.candidatesCount) || 0;

    const updated = db.updateDoc('exams', exam._firestoreDocId || exam.id || exam._id || exam.examCode, updates);
    await db.assertFirestoreSynced();
    logAudit(req, 'UPDATE_EXAM', 'Examination Management', `Updated exam: ${updated?.examCode || exam.examCode}`);

    return res.json({ success: true, message: 'Exam updated successfully', exam: updated });
  } catch (err) {
    return res.status(500).json({ success: false, message: err?.message || 'Failed to update exam' });
  }
}

export async function deleteExamAdmin(req, res) {
  try {
    await db.hydrateCollection('exams', { force: true });
    const { id } = req.params;
    const exam = db.findOne('exams', e => e._firestoreDocId === id || e.id === id || e._id === id || e.examCode === id);
    if (!exam) {
      return res.status(404).json({ success: false, message: 'Exam not found' });
    }

    db.deleteDoc('exams', exam._firestoreDocId || exam.id || exam._id || exam.examCode);
    db.invalidateCache('exams');
    await db.assertFirestoreSynced();
    logAudit(req, 'DELETE_EXAM', 'Examination Management', `Deleted exam: ${exam.examCode}`);

    return res.json({ success: true, message: 'Exam deleted successfully' });
  } catch (err) {
    return res.status(500).json({ success: false, message: err?.message || 'Failed to delete exam' });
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
    await db.hydrateCollections(['questions', 'certifications'], { force: true });
    const {
      certificationCode,
      certificationId,
      level = 'Foundation Level',
      examLevel,
      type = 'mcq',
      questionType,
      question,
      options = [],
      correctOptionIndex,
      correctAnswer,
      codeTemplate = '',
      points,
      difficulty = 'Intermediate',
      rubric = '',
    } = req.body;

    if (!question || !String(question).trim()) {
      return res.status(400).json({ success: false, message: 'Question prompt is required.' });
    }

    const allCerts = db.getCollection('certifications');
    const certCode = (certificationCode || '').trim().toUpperCase();
    const matchedCert = allCerts.find(
      c => (c.code && c.code.toUpperCase() === certCode) || c.id === certificationId
    );

    const resolvedLevel = level || examLevel || matchedCert?.level || 'Foundation Level';
    const resolvedType = questionType || type || 'mcq';
    const resolvedCorrectIdx = Number(correctOptionIndex ?? correctAnswer ?? 0);
    const resolvedPoints =
      points !== undefined && points !== null && points !== '' && Number(points) > 0
        ? Number(points)
        : Number(matchedCert?.examPatternConfig?.questionMarks) || (certCode === 'AIICQB-JD-CP-001' ? 2 : 10);

    const qId = `q_${Date.now()}`;
    const newQuestion = {
      id: qId,
      certificationCode: matchedCert ? matchedCert.code : (certCode || 'AIICQB-ST-CP-001'),
      certificationId: matchedCert ? matchedCert.id : (certificationId || `cert_${certCode.toLowerCase().replace(/[^a-z0-9]/g, '_')}`),
      certificationName: matchedCert?.name || matchedCert?.certificationName || certCode,
      level: resolvedLevel,
      examLevel: resolvedLevel,
      type: resolvedType,
      questionType: resolvedType,
      question: String(question).replace(/^\[.*?Level\]\s*/i, '').trim(),
      options: (Array.isArray(options) ? options : []).map(o => (typeof o === 'string' ? o : o?.text || '')),
      correctOptionIndex: resolvedCorrectIdx,
      correctAnswer: resolvedCorrectIdx,
      codeTemplate,
      points: resolvedPoints,
      difficulty,
      rubric,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    try {
      db.addDoc('questions', newQuestion);
      await db.assertFirestoreSynced();
    } catch (syncErr) {
      db.rollbackDoc('questions', qId);
      throw syncErr;
    }
    logAudit(req, 'CREATE_QUESTION', 'Examination Management', `Created question in ${newQuestion.certificationCode} [${resolvedLevel}]`);

    return res.status(201).json({ success: true, message: 'Question created successfully', question: newQuestion });
  } catch (err) {
    return res.status(500).json({ success: false, message: err?.message || 'Failed to create question' });
  }
}

export async function bulkImportQuestionsAdmin(req, res) {
  try {
    await db.hydrateCollections(['questions', 'certifications'], { force: true });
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
        points:
          Number(q.points) ||
          Number(matchedCert?.examPatternConfig?.questionMarks) ||
          (certCode === 'AIICQB-JD-CP-001'
            ? 2
            : resolvedLevel.includes('Expert')
              ? 15
              : resolvedLevel.includes('Professional')
                ? 10
                : 5),
        difficulty: q.difficulty || (resolvedLevel.includes('Expert') ? 'Hard' : resolvedLevel.includes('Professional') ? 'Intermediate' : 'Easy'),
        rubric: q.rubric || q.explanation || '',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      db.addDoc('questions', newQ);
      addedQuestions.push(newQ);
    }

    await db.assertFirestoreSynced();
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
    await db.hydrateCollections(['questions', 'certifications'], { force: true });
    const { id } = req.params;
    const q = db.findOne('questions', item => item.id === id);
    if (!q) {
      return res.status(404).json({ success: false, message: 'Question not found' });
    }

    const updates = { ...req.body, updatedAt: new Date().toISOString() };
    delete updates.id;

    if (updates.question !== undefined) {
      updates.question = String(updates.question).replace(/^\[.*?Level\]\s*/i, '').trim();
    }
    const resolvedLevel = updates.level || updates.examLevel || q.level || q.examLevel || 'Foundation Level';
    updates.level = resolvedLevel;
    updates.examLevel = resolvedLevel;

    if (updates.type !== undefined || updates.questionType !== undefined) {
      const resolvedType = updates.questionType || updates.type;
      updates.type = resolvedType;
      updates.questionType = resolvedType;
    }

    const rawCorrect = updates.correctOptionIndex !== undefined ? updates.correctOptionIndex : updates.correctAnswer;
    if (rawCorrect !== undefined) {
      updates.correctOptionIndex = Number(rawCorrect);
      updates.correctAnswer = Number(rawCorrect);
    }

    if (updates.points !== undefined && updates.points !== '') {
      updates.points = Number(updates.points);
    }

    if (updates.certificationCode !== undefined || updates.certificationId !== undefined) {
      const allCerts = db.getCollection('certifications') || [];
      const certCode = String(updates.certificationCode || q.certificationCode || '').trim().toUpperCase();
      const matchedCert = allCerts.find(
        c => (c.code && c.code.toUpperCase() === certCode) || (updates.certificationId && c.id === updates.certificationId)
      );
      if (matchedCert) {
        updates.certificationCode = matchedCert.code;
        updates.certificationId = matchedCert.id;
        updates.certificationName = matchedCert.name || matchedCert.certificationName || matchedCert.code;
      } else if (certCode) {
        updates.certificationCode = certCode;
      }
    }

    const updated = db.updateDoc('questions', q.id, updates);
    await db.assertFirestoreSynced();
    logAudit(req, 'UPDATE_QUESTION', 'Examination Management', `Updated question ${q.id}`);

    return res.json({ success: true, message: 'Question updated successfully', question: updated });
  } catch (err) {
    return res.status(500).json({ success: false, message: err?.message || 'Failed to update question' });
  }
}

export async function deleteQuestionAdmin(req, res) {
  try {
    await db.hydrateCollection('questions', { force: true });
    const { id } = req.params;
    const q = db.findOne('questions', item => item._firestoreDocId === id || item.id === id);
    if (!q) {
      return res.status(404).json({ success: false, message: 'Question not found' });
    }

    db.deleteDoc('questions', q._firestoreDocId || q.id);
    db.invalidateCache('questions');
    await db.assertFirestoreSynced();
    logAudit(req, 'DELETE_QUESTION', 'Examination Management', `Deleted question ${q.id}`);

    return res.json({ success: true, message: 'Question deleted successfully' });
  } catch (err) {
    return res.status(500).json({ success: false, message: err?.message || 'Failed to delete question' });
  }
}

export async function bulkDeleteQuestionsAdmin(req, res) {
  try {
    const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const requestedIds = Array.from(
      new Set(rawIds.map((id) => String(id || '').trim()).filter(Boolean))
    );

    if (requestedIds.length === 0) {
      return res.status(400).json({ success: false, message: 'No question IDs provided for bulk deletion' });
    }

    const fsDb = getFirestore();
    if (!fsDb) {
      return res.status(503).json({
        success: false,
        code: 'FIREBASE_UNAVAILABLE',
        message: 'Firebase Firestore is unavailable on this server deployment.',
      });
    }

    await db.hydrateCollection('questions').catch(() => {});
    const existingQuestions = db.getCollection('questions') || [];
    const requestedSet = new Set(requestedIds);

    // Resolve authoritative Firestore doc IDs strictly for the requested question IDs
    const docIdsToDelete = new Set();
    for (const q of existingQuestions) {
      if (!q) continue;
      const qId = q.id ? String(q.id) : '';
      const qDocId = q._firestoreDocId ? String(q._firestoreDocId) : '';
      if ((qId && requestedSet.has(qId)) || (qDocId && requestedSet.has(qDocId))) {
        if (qDocId) docIdsToDelete.add(qDocId);
        if (qId) docIdsToDelete.add(qId);
      }
    }
    for (const reqId of requestedIds) {
      docIdsToDelete.add(reqId);
    }

    // Firestore WriteBatch supports up to 500 ops/batch; use 400-doc chunks for safety
    const BATCH_CHUNK_SIZE = 400;
    const allDocIds = Array.from(docIdsToDelete);
    for (let i = 0; i < allDocIds.length; i += BATCH_CHUNK_SIZE) {
      const chunk = allDocIds.slice(i, i + BATCH_CHUNK_SIZE);
      const batch = fsDb.batch();
      for (const docId of chunk) {
        batch.delete(fsDb.collection('questions').doc(docId));
      }
      await batch.commit();
    }

    db.evictDocsLocally('questions', allDocIds);
    logAudit(
      req,
      'BULK_DELETE_QUESTIONS',
      'Examination Management',
      `Bulk deleted ${requestedIds.length} question(s) via Firestore batch write (${allDocIds.length} doc refs)`
    );

    return res.json({
      success: true,
      deletedCount: requestedIds.length,
      deletedIds: requestedIds,
      batchChunks: Math.ceil(allDocIds.length / BATCH_CHUNK_SIZE),
    });
  } catch (err) {
    console.error('[BulkDeleteQuestions] Firestore batch deletion failed:', err);
    return res.status(500).json({
      success: false,
      message: err?.message || 'Failed to execute Firestore bulk question deletion',
    });
  }
}

// ----------------------------------------------------
// AI Proctoring & Continuous Session Endpoints
// ----------------------------------------------------

export async function saveAnswers(req, res) {
  try {
    const { attemptId, scheduleId, answers, answerValues } = req.body || {};
    const fsDb = getFirestore();
    if (fsDb && attemptId && !db.findOne('examAttempts', a => a.id === attemptId || a.attemptId === attemptId)) {
      const attSnap = await fsDb.collection('examAttempts').doc(String(attemptId)).get().catch(() => null);
      if (attSnap?.exists) {
        db.hydrateDoc('examAttempts', attSnap.id, { id: attSnap.id, ...attSnap.data() });
      }
    }

    let attempt = findAttemptByIdOrSchedule(attemptId, scheduleId);
    if (!attempt) {
      return res.json({ success: true, message: 'Answers autosaved successfully' });
    }

    if (attempt.status === 'completed' || attempt.submitted === true) {
      return res.status(409).json({
        success: false,
        alreadySubmitted: true,
        remainingSeconds: 0,
        message: 'Examination has already been submitted. Answers are locked.',
      });
    }

    const nowMs = Date.now();
    const expiresAtMs = attempt.expiresAt ? new Date(attempt.expiresAt).getTime() : null;
    if (expiresAtMs && nowMs > expiresAtMs + 2000) {
      return res.status(403).json({
        success: false,
        timeExpired: true,
        remainingSeconds: 0,
        expiresAt: attempt.expiresAt,
        message: 'Official examination time has expired. Answer modifications are blocked.',
      });
    }

    const serverRemaining = expiresAtMs
      ? Math.max(0, Math.floor((expiresAtMs - nowMs) / 1000))
      : Number(attempt.remainingSeconds || (attempt.durationMinutes || 90) * 60);

    db.updateDoc('examAttempts', attempt.id, {
      answers: (answers && typeof answers === 'object') ? answers : (attempt.answers || {}),
      answerValues: (answerValues && typeof answerValues === 'object') ? answerValues : (attempt.answerValues || {}),
      remainingSeconds: serverRemaining,
      status: 'in-progress',
      lastSavedAt: new Date(nowMs).toISOString(),
    });

    return res.json({
      success: true,
      message: 'Answers autosaved successfully',
      remainingSeconds: serverRemaining,
      expiresAt: attempt.expiresAt || null,
      serverNow: new Date(nowMs).toISOString(),
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to autosave answers' });
  }
}

const CANONICAL_VIOLATION_TYPES = new Set([
  'Candidate Identity Mismatch',
  'Multiple Person Detected',
  'Candidate Face Not Visible',
  'Candidate Left Camera View',
  'Unauthorized External Monitor',
  'Display Configuration Changed',
  'Browser Tab Switched',
  'Fullscreen Exited',
  'Screen Sharing Interrupted',
]);

function normalizeViolationType(rawType = '') {
  const s = String(rawType || '').trim();
  if (CANONICAL_VIOLATION_TYPES.has(s)) return s;
  const low = s.toLowerCase();
  if (low.includes('mismatch') || low.includes('different person') || low.includes('imperson')) return 'Candidate Identity Mismatch';
  if (low.includes('multiple') || low.includes('more than one')) return 'Multiple Person Detected';
  if (low.includes('not visible') || low.includes('face not detected') || low.includes('camera disconnected')) return 'Candidate Face Not Visible';
  if (low.includes('left camera') || low.includes('window focus') || low.includes('lost focus') || low.includes('away')) return 'Candidate Left Camera View';
  if (low.includes('external monitor') || low.includes('second monitor') || low.includes('multi-monitor') || low.includes('additional display') || low.includes('hdmi')) return 'Unauthorized External Monitor';
  if (low.includes('display configuration') || low.includes('extended') || low.includes('duplicated') || low.includes('display connected') || low.includes('display disconnected')) return 'Display Configuration Changed';
  if (low.includes('tab switch')) return 'Browser Tab Switched';
  if (low.includes('fullscreen')) return 'Fullscreen Exited';
  if (low.includes('screen shar')) return 'Screen Sharing Interrupted';
  return s || 'Candidate Left Camera View';
}

function getDefaultProctoringPolicy() {
  return {
    autoFailOnSingleAiDetection: false,
    maxWarningsBeforeAdminFlag: 5,
    periodicIdentityIntervalSec: 20,
    roomScanIntervalSec: 3,
    requireScreenShare: true,
    allowRecoverableReverification: true,
  };
}

function resolveCandidatePhotoFromStores(uid, candidateId, email) {
  const emailLow = String(email || '').trim().toLowerCase();
  const cand = db.findOne('candidates', c =>
    (uid && (c.uid === uid || c.id === uid)) ||
    (candidateId && c.candidateId === candidateId) ||
    (emailLow && c.email?.toLowerCase() === emailLow)
  );
  const usr = db.findOne('users', u =>
    (uid && (u.uid === uid || u.id === uid)) ||
    (candidateId && u.candidateId === candidateId) ||
    (emailLow && u.email?.toLowerCase() === emailLow)
  );
  const idv = db.findOne('identity_verifications', v =>
    (uid && v.candidateUid === uid) || (candidateId && v.candidateId === candidateId)
  ) || db.findOne('identityVerifications', v =>
    (uid && v.candidateUid === uid) || (candidateId && v.candidateId === candidateId)
  );
  return (
    cand?.profilePhoto ||
    cand?.photoUrl ||
    cand?.photoURL ||
    cand?.candidatePhoto ||
    usr?.profilePhoto ||
    usr?.photoUrl ||
    usr?.photoURL ||
    idv?.candidatePhoto ||
    null
  );
}

async function upsertProctoringSessionState(sessionKey, patch = {}) {
  const psId = String(sessionKey || '').startsWith('ps_') ? String(sessionKey) : `ps_${sessionKey}`;
  const existing = db.findOne('proctoring_sessions', s => s.id === psId || (patch.attemptId && s.attemptId === patch.attemptId) || (patch.scheduleId && s.scheduleId === patch.scheduleId));
  const nowIso = new Date().toISOString();
  const merged = {
    ...(existing || {}),
    id: existing?.id || psId,
    attemptId: patch.attemptId || existing?.attemptId || null,
    scheduleId: patch.scheduleId || existing?.scheduleId || null,
    examinationId: patch.examinationId || existing?.examinationId || null,
    certificationId: patch.certificationId || existing?.certificationId || null,
    certificationName: patch.certificationName || existing?.certificationName || 'Certification Exam',
    certificationCode: patch.certificationCode || existing?.certificationCode || 'AIICQB',
    candidateUid: patch.candidateUid || existing?.candidateUid || '',
    candidateId: patch.candidateId || existing?.candidateId || '',
    candidateName: patch.candidateName || existing?.candidateName || 'Candidate',
    candidateEmail: patch.candidateEmail || existing?.candidateEmail || '',
    liveStatus: patch.liveStatus || existing?.liveStatus || 'active',
    identityVerificationStatus: patch.identityVerificationStatus || existing?.identityVerificationStatus || 'Pending Verification',
    lastIdentityMatchScore: patch.lastIdentityMatchScore !== undefined ? patch.lastIdentityMatchScore : (existing?.lastIdentityMatchScore ?? null),
    reverificationCount: patch.reverificationCount !== undefined ? patch.reverificationCount : Number(existing?.reverificationCount || 0),
    peopleDetectedCount: patch.peopleDetectedCount !== undefined ? patch.peopleDetectedCount : Number(existing?.peopleDetectedCount ?? 0),
    faceVisibilityStatus: patch.faceVisibilityStatus || existing?.faceVisibilityStatus || 'unknown',
    connectedDisplaysCount: patch.connectedDisplaysCount !== undefined ? patch.connectedDisplaysCount : Number(existing?.connectedDisplaysCount ?? 1),
    displayConfiguration: patch.displayConfiguration || existing?.displayConfiguration || 'single',
    osAgentConnected: patch.osAgentConnected !== undefined ? Boolean(patch.osAgentConnected) : Boolean(existing?.osAgentConnected),
    osAgentPlatform: patch.osAgentPlatform || existing?.osAgentPlatform || null,
    hdmiOutputs: Array.isArray(patch.hdmiOutputs) ? patch.hdmiOutputs : (existing?.hdmiOutputs || []),
    screenShareActive: patch.screenShareActive !== undefined ? Boolean(patch.screenShareActive) : Boolean(existing?.screenShareActive),
    fullscreenActive: patch.fullscreenActive !== undefined ? Boolean(patch.fullscreenActive) : Boolean(existing?.fullscreenActive),
    aiModelStatus: patch.aiModelStatus || existing?.aiModelStatus || 'initializing',
    violationCount: patch.violationCount !== undefined ? patch.violationCount : Number(existing?.violationCount || 0),
    lastViolationType: patch.lastViolationType !== undefined ? patch.lastViolationType : (existing?.lastViolationType || null),
    lastViolationAt: patch.lastViolationAt !== undefined ? patch.lastViolationAt : (existing?.lastViolationAt || null),
    violationPolicyStatus: patch.violationPolicyStatus || existing?.violationPolicyStatus || 'clean',
    adminReviewStatus: patch.adminReviewStatus || existing?.adminReviewStatus || 'pending',
    adminReviewNotes: patch.adminReviewNotes !== undefined ? patch.adminReviewNotes : (existing?.adminReviewNotes || ''),
    reviewedBy: patch.reviewedBy !== undefined ? patch.reviewedBy : (existing?.reviewedBy || null),
    reviewedAt: patch.reviewedAt !== undefined ? patch.reviewedAt : (existing?.reviewedAt || null),
    lastHeartbeatAt: patch.lastHeartbeatAt || nowIso,
    createdAt: existing?.createdAt || nowIso,
    updatedAt: nowIso,
  };
  if (existing) {
    db.updateDoc('proctoring_sessions', existing.id, merged);
  } else {
    db.addDoc('proctoring_sessions', merged);
  }
  await syncDocToFirestore('proctoring_sessions', merged.id, merged).catch(() => {});
  return merged;
}

async function hydrateCandidateProctoringContext(uid, candidateId, email) {
  const fsDb = getFirestore();
  if (!fsDb || !uid) return;
  try {
    const cleanEmail = String(email || '').trim().toLowerCase();
    const ops = [
      fsDb.collection('candidates').doc(String(uid)).get().then((snap) => {
        if (snap.exists) db.hydrateDoc('candidates', snap.id, { id: snap.id, ...snap.data() });
      }).catch(() => {}),
      fsDb.collection('users').doc(String(uid)).get().then((snap) => {
        if (snap.exists) db.hydrateDoc('users', snap.id, { id: snap.id, ...snap.data() });
      }).catch(() => {}),
      fsDb.collection('identity_verifications').where('candidateUid', '==', String(uid)).limit(20).get().then((snap) => {
        snap.docs.forEach((d) => db.hydrateDoc('identity_verifications', d.id, { id: d.id, ...d.data() }));
      }).catch(() => {}),
    ];
    if (!db.findOne('candidates', c => (uid && c.uid === uid) || (cleanEmail && c.email?.toLowerCase() === cleanEmail)) && cleanEmail) {
      ops.push(
        fsDb.collection('candidates').where('email', '==', cleanEmail).limit(1).get().then((snap) => {
          snap.docs.forEach((d) => db.hydrateDoc('candidates', d.id, { id: d.id, ...d.data() }));
        }).catch(() => {})
      );
    }
    await Promise.race([
      Promise.allSettled(ops),
      new Promise((resolve) => setTimeout(resolve, 1800)),
    ]);
  } catch (_) {}
}

export async function getCandidateProctoringBaseline(req, res) {
  try {
    const uid = req.user?.uid;
    const candidateId = req.user?.candidateId || '';
    const email = req.user?.email || '';
    await Promise.allSettled([
      db.hydrateCollections(['systemSettings']),
      hydrateCandidateProctoringContext(uid, candidateId, email),
    ]);
    const registeredPhoto = resolveCandidatePhotoFromStores(uid, candidateId, email);
    const settings = db.findOne('systemSettings', s => s.id === 'proctoring_policy') || {};
    return res.json({
      success: true,
      hasRegisteredPhoto: Boolean(registeredPhoto),
      registeredPhoto,
      policy: {
        ...getDefaultProctoringPolicy(),
        ...(settings.policy || {}),
        autoFailOnSingleAiDetection: false,
      },
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to load proctoring baseline' });
  }
}

export async function upsertProctoringSessionHeartbeat(req, res) {
  try {
    const uid = req.user?.uid;
    if (!uid) return res.status(401).json({ success: false, message: 'Authentication required' });
    await db.hydrateCollections(['proctoring_sessions', 'examAttempts', 'examSchedules']);
    const {
      attemptId,
      scheduleId,
      examinationId,
      certificationId,
      certificationName,
      certificationCode,
      peopleDetectedCount,
      faceVisibilityStatus,
      identityVerificationStatus,
      lastIdentityMatchScore,
      connectedDisplaysCount,
      displayConfiguration,
      osAgentConnected,
      osAgentPlatform,
      hdmiOutputs,
      screenShareActive,
      fullscreenActive,
      aiModelStatus,
      liveStatus,
    } = req.body || {};

    const sessionKey = attemptId || scheduleId || `${uid}_${examinationId || certificationId || 'exam'}`;
    const session = await upsertProctoringSessionState(sessionKey, {
      attemptId,
      scheduleId,
      examinationId,
      certificationId,
      certificationName,
      certificationCode,
      candidateUid: uid,
      candidateId: req.user?.candidateId || '',
      candidateName: req.user?.fullName || 'Candidate',
      candidateEmail: req.user?.email || '',
      peopleDetectedCount,
      faceVisibilityStatus,
      identityVerificationStatus,
      lastIdentityMatchScore,
      connectedDisplaysCount,
      displayConfiguration,
      osAgentConnected,
      osAgentPlatform,
      hdmiOutputs,
      screenShareActive,
      fullscreenActive,
      aiModelStatus,
      liveStatus: liveStatus || 'active',
    });

    return res.json({ success: true, session });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to sync proctoring heartbeat' });
  }
}

export async function reportNativeDisplayAgent(req, res) {
  try {
    const uid = req.user?.uid;
    if (!uid) return res.status(401).json({ success: false, message: 'Authentication required' });
    await db.hydrateCollections(['display_monitoring_events', 'proctoring_sessions', 'proctoring_events', 'examProctoringLogs']);

    const {
      attemptId,
      scheduleId,
      examinationId,
      platform = 'Windows',
      agentVersion = '1.0.0',
      connectedDisplaysCount = 1,
      displayConfiguration = 'single',
      hdmiOutputs = [],
      displays = [],
      eventType = 'Agent Heartbeat',
      timestamp = new Date().toISOString(),
    } = req.body || {};

    const evtId = `disp_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    const dispRecord = {
      id: evtId,
      attemptId: attemptId || null,
      scheduleId: scheduleId || null,
      examinationId: examinationId || null,
      candidateUid: uid,
      candidateId: req.user?.candidateId || '',
      candidateName: req.user?.fullName || 'Candidate',
      source: 'native_os_agent',
      platform,
      agentVersion,
      connectedDisplaysCount: Number(connectedDisplaysCount),
      displayConfiguration,
      hdmiOutputs: Array.isArray(hdmiOutputs) ? hdmiOutputs : [],
      displays: Array.isArray(displays) ? displays : [],
      eventType,
      timestamp,
      createdAt: new Date().toISOString(),
    };
    db.addDoc('display_monitoring_events', dispRecord);
    await syncDocToFirestore('display_monitoring_events', evtId, dispRecord).catch(() => {});

    const sessionKey = attemptId || scheduleId || `${uid}_${examinationId || 'exam'}`;
    await upsertProctoringSessionState(sessionKey, {
      attemptId,
      scheduleId,
      examinationId,
      candidateUid: uid,
      candidateId: req.user?.candidateId || '',
      candidateName: req.user?.fullName || 'Candidate',
      candidateEmail: req.user?.email || '',
      connectedDisplaysCount: Number(connectedDisplaysCount),
      displayConfiguration,
      osAgentConnected: true,
      osAgentPlatform: platform,
      hdmiOutputs: Array.isArray(hdmiOutputs) ? hdmiOutputs : [],
    });

    return res.json({ success: true, eventId: evtId });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to record display agent telemetry' });
  }
}

export async function logProctoringEvent(req, res) {
  try {
    await db.hydrateCollections(['examAttempts', 'proctoring_sessions', 'proctoring_events', 'examProctoringLogs', 'display_monitoring_events']);
    const incomingBatch = Array.isArray(req.body?.events) ? req.body.events : [req.body];
    const uid = req.user?.uid || 'anonymous';
    const loggedIds = [];
    const policy = getDefaultProctoringPolicy();

    let latestAttemptId = req.body?.attemptId || null;
    let latestScheduleId = req.body?.scheduleId || null;

    for (const item of incomingBatch) {
      if (!item || (!item.violationType && !item.eventType)) continue;
      const canonicalType = normalizeViolationType(item.violationType || item.eventType);
      const evtTs = item.timestamp || new Date().toISOString();
      const attemptId = item.attemptId || req.body?.attemptId || 'unknown_attempt';
      const scheduleId = item.scheduleId || req.body?.scheduleId || 'unknown_schedule';
      latestAttemptId = attemptId;
      latestScheduleId = scheduleId;

      const att = db.findOne('examAttempts', a => a.id === attemptId || a.attemptId === attemptId);
      const examinationId = item.examinationId || att?.examId || att?.certificationCode || att?.certificationId || scheduleId;
      const candId = item.candidateId || req.user?.candidateId || att?.candidateId || '';
      const candName = item.candidateName || req.user?.fullName || att?.candidateName || 'Candidate';
      const severity = [
        'Candidate Identity Mismatch',
        'Multiple Person Detected',
        'Unauthorized External Monitor',
        'Screen Sharing Interrupted',
      ].includes(canonicalType)
        ? 'high'
        : 'medium';

      const evtId = item.clientEventId && String(item.clientEventId).startsWith('proc_')
        ? String(item.clientEventId)
        : `proc_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;

      const existingDup = db.findOne('proctoring_events', e => e.id === evtId);
      if (existingDup) {
        loggedIds.push(existingDup.id);
        continue;
      }

      const violationRecord = {
        id: evtId,
        attemptId,
        scheduleId,
        examinationId,
        certificationId: item.certificationId || att?.certificationId || null,
        certificationCode: item.certificationCode || att?.certificationCode || '',
        certificationName: item.certificationName || att?.certificationName || 'Certification Exam',
        candidateUid: uid,
        candidateId: candId,
        candidateName: candName,
        candidateEmail: req.user?.email || att?.candidateEmail || '',
        violationType: canonicalType,
        eventType: canonicalType,
        details: item.details || '',
        severity,
        violationStatus: item.violationStatus || 'open',
        adminReviewStatus: 'pending',
        evidenceRef: item.snapshot || item.evidenceRef || null,
        snapshot: item.snapshot || item.evidenceRef || null,
        peopleCount: item.peopleCount ?? null,
        faceVisible: item.faceVisible ?? null,
        identityMatchScore: item.identityMatchScore ?? null,
        displayCount: item.displayCount ?? null,
        displayConfiguration: item.displayConfiguration || null,
        osAgentDetected: Boolean(item.osAgentDetected),
        hdmiOutputs: Array.isArray(item.hdmiOutputs) ? item.hdmiOutputs : [],
        syncedFromOfflineQueue: Boolean(item.syncedFromOfflineQueue),
        date: String(evtTs).slice(0, 10),
        timestamp: evtTs,
        createdAt: new Date().toISOString(),
      };

      db.addDoc('proctoring_events', violationRecord);
      db.addDoc('examProctoringLogs', violationRecord);

      if (canonicalType === 'Unauthorized External Monitor' || canonicalType === 'Display Configuration Changed') {
        const dispEvtId = `disp_${evtId}`;
        const dispEvt = {
          id: dispEvtId,
          attemptId,
          scheduleId,
          examinationId,
          candidateUid: uid,
          candidateId: candId,
          candidateName: candName,
          source: item.osAgentDetected ? 'native_os_agent' : 'browser_display_api',
          connectedDisplaysCount: Number(item.displayCount || 2),
          displayConfiguration: item.displayConfiguration || 'extended',
          hdmiOutputs: Array.isArray(item.hdmiOutputs) ? item.hdmiOutputs : [],
          displays: Array.isArray(item.displays) ? item.displays : [],
          eventType: canonicalType,
          details: item.details || '',
          timestamp: evtTs,
          createdAt: new Date().toISOString(),
        };
        db.addDoc('display_monitoring_events', dispEvt);
        syncDocToFirestore('display_monitoring_events', dispEvtId, dispEvt).catch(() => {});
      }

      if (att) {
        const currentEvents = Array.isArray(att.proctoringEvents) ? att.proctoringEvents : [];
        db.updateDoc('examAttempts', att.id, {
          proctoringEvents: [...currentEvents.slice(-99), {
            id: violationRecord.id,
            violationType: violationRecord.violationType,
            eventType: violationRecord.eventType,
            details: violationRecord.details,
            timestamp: violationRecord.timestamp,
          }],
          lastAlertAt: violationRecord.timestamp,
          totalAlertsCount: (att.totalAlertsCount || 0) + 1,
        });
      }

      const sessionEventsCount = db.find('proctoring_events', e => e.attemptId === attemptId).length;
      const policyStatus = sessionEventsCount >= policy.maxWarningsBeforeAdminFlag ? 'policy_review_required' : 'warned';
      await upsertProctoringSessionState(attemptId || scheduleId, {
        attemptId,
        scheduleId,
        examinationId,
        certificationId: violationRecord.certificationId,
        certificationName: violationRecord.certificationName,
        certificationCode: violationRecord.certificationCode,
        candidateUid: uid,
        candidateId: candId,
        candidateName: candName,
        candidateEmail: req.user?.email || att?.candidateEmail || '',
        peopleDetectedCount: item.peopleCount ?? undefined,
        faceVisibilityStatus: canonicalType === 'Candidate Face Not Visible'
          ? 'not_visible'
          : canonicalType === 'Candidate Left Camera View'
            ? 'left_camera_view'
            : canonicalType === 'Multiple Person Detected'
              ? 'multiple_faces'
              : undefined,
        connectedDisplaysCount: item.displayCount ?? undefined,
        displayConfiguration: item.displayConfiguration || undefined,
        hdmiOutputs: Array.isArray(item.hdmiOutputs) ? item.hdmiOutputs : undefined,
        violationCount: sessionEventsCount,
        lastViolationType: canonicalType,
        lastViolationAt: evtTs,
        violationPolicyStatus: policyStatus,
        liveStatus: 'warning',
      });

      await Promise.allSettled([
        syncDocToFirestore('proctoring_events', violationRecord.id, violationRecord),
        syncDocToFirestore('examProctoringLogs', violationRecord.id, violationRecord),
      ]);
      loggedIds.push(violationRecord.id);
    }

    if (latestAttemptId) {
      const attUpdated = db.findOne('examAttempts', a => a.id === latestAttemptId);
      if (attUpdated) syncDocToFirestore('examAttempts', attUpdated.id, attUpdated).catch(() => {});
    }

    return res.json({
      success: true,
      eventId: loggedIds[0] || null,
      eventIds: loggedIds,
      policy: { autoFailOnSingleAiDetection: false, maxWarningsBeforeAdminFlag: policy.maxWarningsBeforeAdminFlag },
    });
  } catch (err) {
    console.error('[Proctoring Log Event Error]:', err?.message || err);
    return res.status(500).json({ success: false, message: 'Failed to log proctoring event' });
  }
}

export async function saveIdentityVerification(req, res) {
  try {
    const {
      attemptId,
      scheduleId,
      examinationId,
      candidatePhoto,
      idCardPhoto,
      registeredPhotoCompared = false,
      matchScore = null,
      faceDistance = null,
      aiModelUsed = 'face-api-ssd-128d',
      peopleDetected = 1,
      isReverification = false,
      verificationStatus = 'Identity Verified',
    } = req.body || {};

    const uid = req.user?.uid;
    const candidateId = req.user?.candidateId || '';
    const candidateName = req.user?.fullName || 'Candidate';
    const candidateEmail = req.user?.email || '';
    const nowIso = new Date().toISOString();

    const verificationRecord = {
      id: `idv_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      attemptId: attemptId || null,
      scheduleId: scheduleId || '',
      examinationId: examinationId || null,
      candidateUid: uid,
      candidateId,
      candidateName,
      candidateEmail,
      candidatePhoto: candidatePhoto || '',
      idCardPhoto: idCardPhoto || '',
      registeredPhotoCompared: Boolean(registeredPhotoCompared),
      matchScore,
      faceDistance,
      aiModelUsed,
      peopleDetected: Number(peopleDetected || 0),
      isReverification: Boolean(isReverification),
      verificationStatus,
      verifiedAt: nowIso,
      createdAt: nowIso,
    };

    db.addDoc('identity_verifications', verificationRecord);
    db.addDoc('identityVerifications', verificationRecord);

    // Update schedule with verified photos
    let schedule = db.findOne('examSchedules', s => s.id === scheduleId || s.scheduleId === scheduleId);
    if (!schedule && scheduleId) {
      await hydrateCandidateStateFromFirestore(uid, candidateId, candidateEmail).catch(() => false);
      schedule = db.findOne('examSchedules', s => s.id === scheduleId || s.scheduleId === scheduleId);
    }
    if (schedule) {
      db.updateDoc('examSchedules', schedule.id, {
        identityVerified: verificationStatus === 'Identity Verified',
        identityVerificationStatus: verificationStatus,
        verificationId: verificationRecord.id,
        verificationMatchScore: matchScore,
        verificationTimestamp: verificationRecord.verifiedAt,
      });
      syncDocToFirestore('examSchedules', schedule.id, db.findOne('examSchedules', s => s.id === schedule.id)).catch(() => {});
    }

    const sessionKey = attemptId || scheduleId || `${uid}_verify`;
    await upsertProctoringSessionState(sessionKey, {
      attemptId,
      scheduleId,
      examinationId,
      certificationId: schedule?.certificationId || null,
      certificationName: schedule?.certificationName || 'Certification Exam',
      certificationCode: schedule?.certificationCode || 'AIICQB',
      candidateUid: uid,
      candidateId,
      candidateName,
      candidateEmail,
      identityVerificationStatus: verificationStatus,
      lastIdentityMatchScore: matchScore,
      peopleDetectedCount: Number(peopleDetected || 1),
      faceVisibilityStatus: verificationStatus === 'Identity Verified' ? 'visible' : 'unknown',
      liveStatus: verificationStatus === 'Identity Verified' ? 'active' : 'reverification_required',
      reverificationCount: isReverification ? undefined : 0,
    });
    if (isReverification) {
      const ps = db.findOne('proctoring_sessions', s => s.attemptId === attemptId || s.scheduleId === scheduleId);
      if (ps) {
        db.updateDoc('proctoring_sessions', ps.id, {
          reverificationCount: Number(ps.reverificationCount || 0) + 1,
          liveStatus: verificationStatus === 'Identity Verified' ? 'active' : 'reverification_required',
        });
        syncDocToFirestore('proctoring_sessions', ps.id, db.findOne('proctoring_sessions', x => x.id === ps.id)).catch(() => {});
      }
    }

    await Promise.allSettled([
      syncDocToFirestore('identity_verifications', verificationRecord.id, verificationRecord),
      syncDocToFirestore('identityVerifications', verificationRecord.id, verificationRecord),
    ]);

    return res.json({
      success: true,
      message: isReverification ? 'Candidate reverification recorded successfully' : 'Identity verification recorded successfully',
      verification: verificationRecord,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to save identity verification' });
  }
}

export async function exitExamSession(req, res) {
  try {
    await db.hydrateCollections(['examAttempts', 'examSchedules', 'proctoring_sessions']);
    const { attemptId, scheduleId, answers = {}, answerValues = {} } = req.body || {};
    const exitTime = new Date().toISOString();
    const nowMs = Date.now();

    let attempt = findAttemptByIdOrSchedule(attemptId, scheduleId);

    if (attempt && attempt.status !== 'completed' && attempt.submitted !== true) {
      const expiresAtMs = attempt.expiresAt ? new Date(attempt.expiresAt).getTime() : null;
      const canAcceptAnswers = !expiresAtMs || nowMs <= expiresAtMs + 2000;
      db.updateDoc('examAttempts', attempt.id, {
        status: 'exited',
        answers: canAcceptAnswers ? (answers || attempt.answers || {}) : (attempt.answers || {}),
        answerValues: canAcceptAnswers ? (answerValues || attempt.answerValues || {}) : (attempt.answerValues || {}),
        exitTime,
        lastSavedAt: exitTime,
      });
    }

    let schedule = db.findOne('examSchedules', s =>
      (scheduleId && (s.id === scheduleId || s.scheduleId === scheduleId)) ||
      (attempt?.scheduleId && (s.id === attempt.scheduleId || s.scheduleId === attempt.scheduleId))
    );

    if (schedule && schedule.status !== 'completed') {
      db.updateDoc('examSchedules', schedule.id, {
        lastAttemptStatus: 'Exited',
        lastExitAt: exitTime,
      });
    }

    const ps = db.findOne('proctoring_sessions', s => (attemptId && s.attemptId === attemptId) || (scheduleId && s.scheduleId === scheduleId));
    if (ps) {
      db.updateDoc('proctoring_sessions', ps.id, { liveStatus: 'paused', updatedAt: exitTime });
      syncDocToFirestore('proctoring_sessions', ps.id, db.findOne('proctoring_sessions', x => x.id === ps.id)).catch(() => {});
    }

    await db.flushFirestoreWrites();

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
    await db.hydrateCollections(['examAttempts', 'examSchedules', 'proctoring_sessions', 'proctoring_events', 'examProctoringLogs']);
    const { scheduleId, attemptId, eventId, status, violationStatus, notes = '' } = req.body;
    const reviewerName = req.user?.fullName || req.user?.email || 'Admin Proctor';
    const reviewedAt = new Date().toISOString();

    if (eventId) {
      const evt = db.findOne('proctoring_events', e => e.id === eventId);
      if (evt) {
        db.updateDoc('proctoring_events', evt.id, {
          adminReviewStatus: status || 'resolved',
          violationStatus: violationStatus || status || 'resolved',
          adminReviewNotes: notes,
          reviewedBy: reviewerName,
          reviewedAt,
        });
        syncDocToFirestore('proctoring_events', evt.id, db.findOne('proctoring_events', e => e.id === evt.id)).catch(() => {});
      }
      const legEvt = db.findOne('examProctoringLogs', e => e.id === eventId);
      if (legEvt) {
        db.updateDoc('examProctoringLogs', legEvt.id, {
          adminReviewStatus: status || 'resolved',
          violationStatus: violationStatus || status || 'resolved',
          reviewedBy: reviewerName,
          reviewedAt,
        });
        syncDocToFirestore('examProctoringLogs', legEvt.id, db.findOne('examProctoringLogs', e => e.id === legEvt.id)).catch(() => {});
      }
      return res.json({ success: true, message: `Violation marked as ${status || 'resolved'}` });
    }

    let attempt = db.findOne('examAttempts', a => (attemptId && (a.id === attemptId || a.attemptId === attemptId)));
    if (attempt) {
      db.updateDoc('examAttempts', attempt.id, {
        proctorReviewStatus: status || 'approved',
        proctorReviewNotes: notes,
        reviewedBy: reviewerName,
        reviewedAt,
      });
      syncDocToFirestore('examAttempts', attempt.id, db.findOne('examAttempts', a => a.id === attempt.id)).catch(() => {});
    }

    let schedule = db.findOne('examSchedules', s => (scheduleId && (s.id === scheduleId || s.scheduleId === scheduleId)));
    if (schedule) {
      db.updateDoc('examSchedules', schedule.id, {
        proctorReviewStatus: status || 'approved',
        proctorReviewNotes: notes,
        reviewedBy: reviewerName,
        reviewedAt,
      });
      syncDocToFirestore('examSchedules', schedule.id, db.findOne('examSchedules', s => s.id === schedule.id)).catch(() => {});
    }

    const ps = db.findOne('proctoring_sessions', s =>
      (attemptId && s.attemptId === attemptId) || (scheduleId && s.scheduleId === scheduleId)
    );
    if (ps) {
      db.updateDoc('proctoring_sessions', ps.id, {
        adminReviewStatus: status || 'approved',
        adminReviewNotes: notes,
        reviewedBy: reviewerName,
        reviewedAt,
        violationPolicyStatus: status === 'approved' || status === 'resolved' ? 'clean' : ps.violationPolicyStatus,
      });
      syncDocToFirestore('proctoring_sessions', ps.id, db.findOne('proctoring_sessions', x => x.id === ps.id)).catch(() => {});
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
    const [
      attempts,
      schedules,
      idvNew,
      idvLegacy,
      allProctorSessions,
      eventsNew,
      eventsLegacy,
      allDisplayEvents,
    ] = await Promise.all([
      db.readLightCollection('examAttempts', [
        'id', 'attemptId', 'scheduleId', 'examId', 'candidateUid', 'candidateId', 'candidateName', 'candidateEmail',
        'certificationId', 'certificationName', 'certificationCode', 'levelName', 'startTime', 'createdAt', 'status',
        'submitted', 'passed', 'percentage', 'score', 'proctorReviewStatus', 'proctorReviewNotes', 'reviewedBy', 'reviewedAt',
      ]),
      db.readLightCollection('examSchedules', [
        'id', 'scheduleId', 'examId', 'candidateUid', 'candidateId', 'candidateName', 'candidateEmail',
        'certificationName', 'certificationCode', 'certificationLevel', 'identityVerificationStatus',
        'verificationMatchScore', 'proctorReviewStatus', 'proctorReviewNotes', 'reviewedBy', 'reviewedAt',
      ]),
      db.readLightCollection('identity_verifications', [
        'id', 'attemptId', 'scheduleId', 'candidateUid', 'candidateId', 'verificationStatus', 'matchScore', 'verifiedAt',
      ]),
      db.readLightCollection('identityVerifications', [
        'id', 'attemptId', 'scheduleId', 'candidateUid', 'candidateId', 'verificationStatus', 'matchScore', 'verifiedAt',
      ]),
      db.readLightCollection('proctoring_sessions'),
      db.readLightCollection('proctoring_events', [
        'id', 'attemptId', 'scheduleId', 'candidateId', 'violationType', 'eventType', 'details', 'severity',
        'violationStatus', 'adminReviewStatus', 'peopleCount', 'displayCount', 'displayConfiguration', 'timestamp',
      ]),
      db.readLightCollection('examProctoringLogs', [
        'id', 'attemptId', 'scheduleId', 'candidateId', 'violationType', 'eventType', 'details', 'severity',
        'violationStatus', 'adminReviewStatus', 'peopleCount', 'displayCount', 'displayConfiguration', 'timestamp',
      ]),
      db.readLightCollection('display_monitoring_events', [
        'id', 'attemptId', 'scheduleId', 'source', 'connectedDisplaysCount', 'displayConfiguration', 'hdmiOutputs', 'eventType', 'timestamp',
      ]),
    ]);
    const allVerifications = [...(idvNew || []), ...(idvLegacy || [])];
    const allProctorEvents = [...(eventsNew || []), ...(eventsLegacy || [])];

    const { candidate: filterCandidate, examination: filterExam, violationType: filterViolation, date: filterDate } = req.query || {};

    const dedupEventList = (list) => {
      const seen = new Map();
      for (const e of list) {
        if (!e?.id) continue;
        if (!seen.has(e.id)) seen.set(e.id, e);
      }
      return Array.from(seen.values()).sort((a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime());
    };

    const enrichedSessions = (attempts || []).map(att => {
      const matchedSchedule = (schedules || []).find(s => s.id === att.scheduleId || s.scheduleId === att.scheduleId);
      const matchedSession = (allProctorSessions || []).find(
        ps => (ps.attemptId && ps.attemptId === att.id) || (att.scheduleId && ps.scheduleId === att.scheduleId)
      );
      const matchedVerification = allVerifications.find(
        v => (v.attemptId && v.attemptId === att.id) ||
             (v.scheduleId && (v.scheduleId === att.scheduleId || v.scheduleId === att.id)) ||
             (v.candidateUid && v.candidateUid === att.candidateUid) ||
             (v.candidateId && v.candidateId === att.candidateId)
      );
      const rawEvents = allProctorEvents.filter(
        l => l.attemptId === att.id || l.scheduleId === att.scheduleId || (att.candidateId && l.candidateId === att.candidateId && l.attemptId === att.id)
      );
      const events = dedupEventList(rawEvents);
      const dispEvents = (allDisplayEvents || []).filter(
        d => d.attemptId === att.id || (att.scheduleId && d.scheduleId === att.scheduleId)
      ).sort((a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime());

      return {
        id: att.id,
        attemptId: att.attemptId || att.id,
        scheduleId: att.scheduleId,
        examinationId: matchedSession?.examinationId || att.examId || matchedSchedule?.examId || att.certificationCode || att.certificationId,
        candidateName: att.candidateName || matchedSchedule?.candidateName || 'Candidate',
        candidateId: att.candidateId || matchedSchedule?.candidateId || '',
        candidateEmail: att.candidateEmail || matchedSchedule?.candidateEmail || '',
        certificationName: att.certificationName || matchedSchedule?.certificationName || 'Certification Exam',
        certificationCode: att.certificationCode || matchedSchedule?.certificationCode || 'AIICQB',
        examLevel: att.levelName || matchedSchedule?.certificationLevel || 'Professional Level',
        startTime: att.startTime || att.createdAt || new Date().toISOString(),
        status: att.status || 'in-progress',
        liveStatus: att.status === 'completed' || att.submitted ? 'ended' : (matchedSession?.liveStatus || 'active'),
        passed: att.passed,
        percentage: att.percentage,
        score: att.score,
        hasCandidatePhoto: Boolean(matchedVerification || matchedSchedule?.identityVerified),
        verificationStatus: matchedSession?.identityVerificationStatus || matchedVerification?.verificationStatus || matchedSchedule?.identityVerificationStatus || 'Pending Verification',
        verificationMatchScore: matchedSession?.lastIdentityMatchScore ?? matchedVerification?.matchScore ?? matchedSchedule?.verificationMatchScore ?? null,
        peopleDetectedCount: matchedSession?.peopleDetectedCount ?? 0,
        faceVisibilityStatus: matchedSession?.faceVisibilityStatus || 'unknown',
        connectedDisplaysCount: matchedSession?.connectedDisplaysCount ?? 1,
        displayConfiguration: matchedSession?.displayConfiguration || 'single',
        osAgentConnected: Boolean(matchedSession?.osAgentConnected),
        osAgentPlatform: matchedSession?.osAgentPlatform || null,
        hdmiOutputs: matchedSession?.hdmiOutputs || [],
        screenShareActive: Boolean(matchedSession?.screenShareActive),
        fullscreenActive: Boolean(matchedSession?.fullscreenActive),
        aiModelStatus: matchedSession?.aiModelStatus || 'not_reported',
        violationPolicyStatus: matchedSession?.violationPolicyStatus || (events.length > 0 ? 'warned' : 'clean'),
        events: events.slice(0, 30).map(e => ({
          id: e.id,
          violationType: normalizeViolationType(e.violationType || e.eventType),
          eventType: normalizeViolationType(e.violationType || e.eventType),
          details: e.details,
          severity: e.severity || 'medium',
          violationStatus: e.violationStatus || 'open',
          adminReviewStatus: e.adminReviewStatus || 'pending',
          peopleCount: e.peopleCount ?? null,
          displayCount: e.displayCount ?? null,
          displayConfiguration: e.displayConfiguration || null,
          timestamp: e.timestamp,
        })),
        displayEvents: dispEvents.slice(0, 15),
        totalAlerts: events.length,
        proctorReviewStatus: matchedSession?.adminReviewStatus || att.proctorReviewStatus || matchedSchedule?.proctorReviewStatus || 'pending',
        proctorReviewNotes: matchedSession?.adminReviewNotes || att.proctorReviewNotes || matchedSchedule?.proctorReviewNotes || '',
        reviewedBy: matchedSession?.reviewedBy || att.reviewedBy || matchedSchedule?.reviewedBy || null,
        reviewedAt: matchedSession?.reviewedAt || att.reviewedAt || matchedSchedule?.reviewedAt || null,
      };
    });

    const filtered = enrichedSessions.filter(s => {
      if (filterCandidate) {
        const q = String(filterCandidate).toLowerCase();
        if (!`${s.candidateName} ${s.candidateId} ${s.candidateEmail}`.toLowerCase().includes(q)) return false;
      }
      if (filterExam) {
        const eq = String(filterExam).toLowerCase();
        if (!`${s.certificationName} ${s.certificationCode} ${s.examinationId}`.toLowerCase().includes(eq)) return false;
      }
      if (filterViolation) {
        const vq = String(filterViolation).toLowerCase();
        if (!s.events.some(e => String(e.violationType).toLowerCase() === vq)) return false;
      }
      if (filterDate) {
        const dStr = String(filterDate).slice(0, 10);
        const startMatches = String(s.startTime || '').slice(0, 10) === dStr;
        const evtMatches = s.events.some(e => String(e.timestamp || '').slice(0, 10) === dStr);
        if (!startMatches && !evtMatches) return false;
      }
      return true;
    });

    return res.json({
      success: true,
      count: filtered.length,
      sessions: filtered,
      violationCategories: Array.from(CANONICAL_VIOLATION_TYPES),
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to fetch monitoring sessions' });
  }
}

export async function getExamMonitoringSessionDetailsAdmin(req, res) {
  try {
    const attemptId = String(req.params?.attemptId || '').trim();
    if (!attemptId) {
      return res.status(400).json({ success: false, message: 'Attempt ID required' });
    }
    const fsDb = getFirestore();
    await db.hydrateCollections(['examAttempts', 'examSchedules']);
    const att = db.findOne('examAttempts', a => a.id === attemptId || a.attemptId === attemptId);
    const sched = att?.scheduleId ? db.findOne('examSchedules', s => s.id === att.scheduleId || s.scheduleId === att.scheduleId) : null;

    let verifications = [];
    let events = [];
    if (fsDb) {
      const [idv1, idv2, ev1, ev2] = await Promise.all([
        fsDb.collection('identity_verifications').where('attemptId', '==', attemptId).get().catch(() => null),
        sched?.id ? fsDb.collection('identityVerifications').where('scheduleId', '==', sched.id).get().catch(() => null) : Promise.resolve(null),
        fsDb.collection('proctoring_events').where('attemptId', '==', attemptId).get().catch(() => null),
        fsDb.collection('examProctoringLogs').where('attemptId', '==', attemptId).get().catch(() => null),
      ]);
      if (idv1 && !idv1.empty) verifications.push(...idv1.docs.map(d => ({ id: d.id, ...d.data() })));
      if (idv2 && !idv2.empty) verifications.push(...idv2.docs.map(d => ({ id: d.id, ...d.data() })));
      const seenEvt = new Map();
      [ev1, ev2].forEach(snap => {
        if (snap && !snap.empty) {
          snap.docs.forEach(d => {
            if (!seenEvt.has(d.id)) seenEvt.set(d.id, { id: d.id, ...d.data() });
          });
        }
      });
      events = Array.from(seenEvt.values()).sort((a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime());
    } else {
      await db.hydrateCollections(['identity_verifications', 'identityVerifications', 'proctoring_events', 'examProctoringLogs']);
      verifications = [
        ...db.find('identity_verifications', v => v.attemptId === attemptId || (sched && v.scheduleId === sched.id)),
        ...db.find('identityVerifications', v => v.attemptId === attemptId || (sched && v.scheduleId === sched.id)),
      ];
      events = [
        ...db.find('proctoring_events', e => e.attemptId === attemptId),
        ...db.find('examProctoringLogs', e => e.attemptId === attemptId),
      ];
    }

    const bestVerif = verifications[0] || {};
    return res.json({
      success: true,
      attemptId,
      candidatePhoto: bestVerif.candidatePhoto || sched?.candidatePhoto || null,
      idCardPhoto: bestVerif.idCardPhoto || sched?.idCardPhoto || null,
      verificationStatus: bestVerif.verificationStatus || sched?.identityVerificationStatus || 'Pending Verification',
      verificationMatchScore: bestVerif.matchScore ?? sched?.verificationMatchScore ?? null,
      events: events.map(e => ({
        id: e.id,
        violationType: normalizeViolationType(e.violationType || e.eventType),
        eventType: normalizeViolationType(e.violationType || e.eventType),
        details: e.details,
        severity: e.severity || 'medium',
        violationStatus: e.violationStatus || 'open',
        adminReviewStatus: e.adminReviewStatus || 'pending',
        snapshot: e.evidenceRef || e.snapshot || null,
        timestamp: e.timestamp,
      })),
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to load monitoring session evidence' });
  }
}

export async function getResultsAdmin(req, res) {
  try {
    const [_, lightAttempts] = await Promise.all([
      db.hydrateCollections(['results', 'certificates']),
      db.readLightCollection('examAttempts', [
        'id', 'attemptId', 'candidateUid', 'candidateId', 'certificationId', 'certificationCode', 'status', 'passed', 'percentage',
      ]),
    ]);
    const rawResults = db.getCollection('results') || [];
    const certificates = db.getCollection('certificates') || [];

    const enrichedResults = rawResults.map(r => {
      const candidateCert = certificates.find(
        c =>
          ((c.candidateUid && c.candidateUid === r.candidateUid) ||
            (c.candidateId && c.candidateId === r.candidateId)) &&
          (c.certificationId === r.certificationId || c.certificationCode === r.certificationCode)
      );

      const candidateAttempts = (lightAttempts || []).filter(
        a =>
          ((a.candidateUid && a.candidateUid === r.candidateUid) ||
            (a.candidateId && a.candidateId === r.candidateId)) &&
          (a.certificationId === r.certificationId || a.certificationCode === r.certificationCode)
      );

      const resThreshold = Number(r.passingThreshold || DEFAULT_PASSING_PERCENTAGE);
      const isPassedResult = typeof r.passed === 'boolean' ? r.passed : Number(r.percentage ?? 0) >= resThreshold;
      const { unansweredQuestionIds, ...restResult } = r;
      return {
        ...restResult,
        passingThreshold: resThreshold,
        passed: isPassedResult,
        certificateNo: candidateCert ? candidateCert.certificateNo : null,
        certificateId: candidateCert ? candidateCert.id : null,
        certificateStatus: candidateCert ? 'Generated & Active' : 'No Certificate (Failed / Ineligible)',
        attemptsCount: candidateAttempts.length || 1,
        retakeGranted: !isPassedResult,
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
    await db.hydrateCollections(['examLevels', 'certifications'], { force: true });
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

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    return res.json({ success: true, count: list.length, levels: list });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to fetch exam levels' });
  }
}

export async function createExamLevel(req, res) {
  try {
    await db.hydrateCollections(['examLevels', 'certifications'], { force: true });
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
    const resolvedFee = examFee !== undefined && examFee !== '' ? Number(examFee) : 4500;
    const resolvedFeeUsd = examFeeUSD !== undefined && examFeeUSD !== '' ? Number(examFeeUSD) : 59;
    const newExamLevel = {
      id: newId,
      levelId,
      certificationId: cert ? cert.id : certificationId,
      certificationCode: cert ? cert.code : 'AIICQB-CERT',
      levelName: cleanLevelName,
      examFee: resolvedFee,
      examFeeINR: resolvedFee,
      examFeeUSD: resolvedFeeUsd,
      examDuration: Number(examDuration) || 90,
      totalQuestions: Number(totalQuestions) || 60,
      totalMarks: Number(totalMarks) || 120,
      passingPercentage: Number(passingPercentage) || DEFAULT_PASSING_PERCENTAGE,
      allowedAttempts: Math.max(3, Number(allowedAttempts) || 3),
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
    if (cert) {
      const existingCertLevels = Array.isArray(cert.levels) ? cert.levels : [];
      db.updateDoc('certifications', cert.id, {
        levels: [
          ...existingCertLevels.filter(l => normalizeLevelKey(l.levelName) !== normalizeLevelKey(cleanLevelName)),
          {
            id: newId,
            levelId,
            levelName: cleanLevelName,
            levelCode: levelId === 'lvl_fnd' ? 'FL' : levelId === 'lvl_exp' ? 'EL' : 'PL',
            examFee: resolvedFee,
            examFeeINR: resolvedFee,
            examFeeUSD: resolvedFeeUsd,
            examDuration: newExamLevel.examDuration,
            passingThreshold: newExamLevel.passingPercentage,
          },
        ],
      });
    }
    await db.assertFirestoreSynced();
    db.invalidateCache('examLevels');
    db.invalidateCache('certifications');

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
    await db.hydrateCollections(['examLevels', 'certifications'], { force: true });
    const { id } = req.params;
    const existing = db.findOne('examLevels', l => l.id === id) || db.findOne('examLevels', l => l.levelId === id);
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Exam level configuration not found' });
    }

    const updates = { ...req.body, updatedAt: new Date().toISOString() };
    delete updates.id;

    if (updates.examFee !== undefined && updates.examFee !== '') {
      updates.examFee = Number(updates.examFee);
      updates.examFeeINR = updates.examFee;
    }
    if (updates.examFeeUSD !== undefined && updates.examFeeUSD !== '') updates.examFeeUSD = Number(updates.examFeeUSD);
    if (updates.examDuration !== undefined) updates.examDuration = Number(updates.examDuration);
    if (updates.totalQuestions !== undefined) updates.totalQuestions = Number(updates.totalQuestions);
    if (updates.totalMarks !== undefined) updates.totalMarks = Number(updates.totalMarks);
    if (updates.passingPercentage !== undefined) updates.passingPercentage = Number(updates.passingPercentage);
    if (updates.allowedAttempts !== undefined) updates.allowedAttempts = Math.max(3, Number(updates.allowedAttempts) || 3);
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
    const parentCert = db.findOne(
      'certifications',
      c => c.id === updated.certificationId || (updated.certificationCode && c.code === updated.certificationCode)
    );
    if (parentCert && Array.isArray(parentCert.levels)) {
      const updatedLevels = parentCert.levels.map(l =>
        l.id === updated.id || normalizeLevelKey(l.levelName) === normalizeLevelKey(updated.levelName)
          ? {
              ...l,
              id: updated.id,
              levelName: updated.levelName,
              examFee: Number(updated.examFee ?? l.examFee ?? 0),
              examFeeINR: Number(updated.examFeeINR ?? updated.examFee ?? l.examFeeINR ?? 0),
              examFeeUSD: Number(updated.examFeeUSD ?? l.examFeeUSD ?? 0),
              examDuration: Number(updated.examDuration ?? l.examDuration ?? 90),
              passingThreshold: Number(updated.passingPercentage ?? l.passingThreshold ?? DEFAULT_PASSING_PERCENTAGE),
            }
          : l
      );
      const certPatch = { levels: updatedLevels, updatedAt: updates.updatedAt };
      if (normalizeLevelKey(parentCert.level || 'Professional Level') === normalizeLevelKey(updated.levelName)) {
        const syncedInr = Number(updated.examFeeINR ?? updated.examFee ?? parentCert.examFeeINR ?? parentCert.examFee ?? 0);
        const syncedUsd = Number(updated.examFeeUSD ?? parentCert.examFeeUSD ?? 0);
        if (syncedInr > 0) {
          certPatch.examFee = syncedInr;
          certPatch.examFeeINR = syncedInr;
        }
        if (syncedUsd > 0) {
          certPatch.examFeeUSD = syncedUsd;
        }
      }
      db.updateDoc('certifications', parentCert.id, certPatch);
    } else if (parentCert) {
      db.updateDoc('certifications', parentCert.id, { updatedAt: updates.updatedAt });
    }
    await db.assertFirestoreSynced();
    db.invalidateCache('examLevels');
    db.invalidateCache('certifications');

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
    await db.hydrateCollections(['examLevels', 'certifications'], { force: true });
    const { id } = req.params;
    const existing = db.findOne('examLevels', l => l._firestoreDocId === id || l.id === id || l.levelId === id);
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Exam level configuration not found' });
    }

    db.deleteDoc('examLevels', existing._firestoreDocId || existing.id);
    const parentCert = db.findOne('certifications', c => c.id === existing.certificationId || c.code === existing.certificationCode);
    if (parentCert && Array.isArray(parentCert.levels)) {
      db.updateDoc('certifications', parentCert.id, {
        levels: parentCert.levels.filter(l => l.id !== existing.id && normalizeLevelKey(l.levelName) !== normalizeLevelKey(existing.levelName)),
      });
    }
    await db.assertFirestoreSynced();
    db.invalidateCache('examLevels');
    db.invalidateCache('certifications');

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
    await db.hydrateCollections(['examRegistrations', 'payments'], { force: true });
    const { levelName, certificationId, paymentStatus } = req.query;
    const allPayments = db.getCollection('payments') || [];
    let list = (db.getCollection('examRegistrations') || []).filter((r) => {
      if (!isVerifiedPaidEnrollmentRecord(r)) return false;
      if (r.paymentId) {
        const matchedPay = allPayments.find(p => p.paymentId === r.paymentId || p.id === r.paymentId);
        if (matchedPay && !['success', 'successful', 'paid'].includes(String(matchedPay.paymentStatus || matchedPay.payment_status || matchedPay.status || '').toLowerCase())) {
          return false;
        }
      }
      return true;
    });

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

export async function getExamFeedbackContext(req, res) {
  try {
    const attemptId = String(req.params?.attemptId || '').trim();
    if (!attemptId) {
      return res.status(400).json({ success: false, message: 'Attempt ID is required.' });
    }
    const uid = req.user?.uid;
    const candidateId = req.user?.candidateId || '';
    const email = (req.user?.email || '').toLowerCase().trim();
    if (!uid) {
      return res.status(401).json({ success: false, message: 'Authentication required.' });
    }

    await hydrateAttemptContextFromFirestore(attemptId, uid, candidateId, email);

    const attempt = db.findOne('examAttempts', a => a.id === attemptId || a.attemptId === attemptId);
    if (!attempt) {
      return res.status(404).json({ success: false, message: 'Examination attempt not found.' });
    }

    const isAdmin = req.user?.role === 'admin' || req.user?.role === 'superadmin';
    if (!isAdmin && !matchesCandidateEnrollment(attempt, uid, candidateId, email)) {
      return res.status(403).json({ success: false, message: 'Access denied for this examination attempt.' });
    }

    if (attempt.submitted !== true && attempt.status !== 'completed') {
      return res.status(400).json({
        success: false,
        notSubmitted: true,
        message: 'Examination has not been submitted yet.',
      });
    }

    const existingResult = db.findOne('results', r => r.attemptId === attempt.id || r.attemptId === attemptId);
    const existingFeedback = getFeedbackDocForAttempt(attempt.id);
    const feedbackDone = hasFeedbackForAttempt(attempt, existingResult);
    const resolvedLevel = canonicalLevelName(
      attempt.levelName || attempt.certificationLevel || existingResult?.certificationLevel || 'Professional Level'
    );

    return res.json({
      success: true,
      attemptId: attempt.id,
      scheduleId: attempt.scheduleId || null,
      candidateName: req.user?.fullName || attempt.candidateName || 'Candidate',
      candidateId: req.user?.candidateId || attempt.candidateId || '',
      examName: attempt.examName || attempt.certificationName || 'AIICQB Certification Examination',
      certificationName: attempt.certificationName || attempt.examName || 'Certification Examination',
      certificationCode: attempt.certificationCode || '',
      certificationLevel: resolvedLevel,
      certificationLevelLabel: formatCertificationLevelShort(resolvedLevel),
      submitTime: attempt.submitTime || existingResult?.publishedAt || attempt.updatedAt || new Date().toISOString(),
      autoSubmitted: Boolean(attempt.autoSubmitted || attempt.submissionType === 'auto_timer_expired'),
      feedbackRequired: !feedbackDone,
      feedbackSubmitted: feedbackDone,
      feedback: existingFeedback || null,
    });
  } catch (err) {
    console.error('[Exam Feedback Context Error]:', err?.message || err);
    return res.status(500).json({ success: false, message: 'Failed to load exam feedback details.' });
  }
}

export async function submitExamFeedback(req, res) {
  try {
    const uid = req.user?.uid;
    const candidateId = req.user?.candidateId || '';
    const email = (req.user?.email || '').toLowerCase().trim();
    if (!uid) {
      return res.status(401).json({ success: false, message: 'Authentication required.' });
    }

    const {
      attemptId: rawAttemptId,
      overallExperience,
      questionDifficulty,
      interfaceExperience,
      syllabusRelevant,
      suggestions = '',
    } = req.body || {};

    const attemptId = String(rawAttemptId || '').trim();
    if (!attemptId) {
      return res.status(400).json({ success: false, message: 'Attempt ID is required.' });
    }

    const rating = Number(overallExperience);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return res.status(400).json({ success: false, message: 'Overall exam experience rating (1 to 5 stars) is required.' });
    }

    const diffMap = { easy: 'Easy', moderate: 'Moderate', difficult: 'Difficult' };
    const normalizedDifficulty = diffMap[String(questionDifficulty || '').trim().toLowerCase()];
    if (!normalizedDifficulty) {
      return res.status(400).json({ success: false, message: 'Question difficulty must be Easy, Moderate, or Difficult.' });
    }

    const ifaceMap = { excellent: 'Excellent', good: 'Good', average: 'Average', poor: 'Poor' };
    const normalizedInterface = ifaceMap[String(interfaceExperience || '').trim().toLowerCase()];
    if (!normalizedInterface) {
      return res.status(400).json({ success: false, message: 'Exam interface experience must be Excellent, Good, Average, or Poor.' });
    }

    let normalizedSyllabus = null;
    if (syllabusRelevant === true || String(syllabusRelevant || '').trim().toLowerCase() === 'yes') {
      normalizedSyllabus = 'Yes';
    } else if (syllabusRelevant === false || String(syllabusRelevant || '').trim().toLowerCase() === 'no') {
      normalizedSyllabus = 'No';
    }
    if (!normalizedSyllabus) {
      return res.status(400).json({ success: false, message: 'Please indicate whether the exam syllabus was relevant (Yes or No).' });
    }

    const cleanSuggestions = String(suggestions || '').trim().slice(0, 2000);

    await hydrateAttemptContextFromFirestore(attemptId, uid, candidateId, email);

    const attempt = db.findOne('examAttempts', a => a.id === attemptId || a.attemptId === attemptId);
    if (!attempt) {
      return res.status(404).json({ success: false, message: 'Examination attempt not found.' });
    }

    const isAdmin = req.user?.role === 'admin' || req.user?.role === 'superadmin';
    if (!isAdmin && !matchesCandidateEnrollment(attempt, uid, candidateId, email)) {
      return res.status(403).json({ success: false, message: 'Access denied for this examination attempt.' });
    }

    if (attempt.submitted !== true && attempt.status !== 'completed') {
      return res.status(400).json({
        success: false,
        notSubmitted: true,
        message: 'Cannot submit feedback before submitting the examination.',
      });
    }

    const existingResult = db.findOne('results', r => r.attemptId === attempt.id || r.attemptId === attemptId);
    if (hasFeedbackForAttempt(attempt, existingResult)) {
      return res.status(409).json({
        success: false,
        duplicate: true,
        feedbackSubmitted: true,
        attemptId: attempt.id,
        message: 'Feedback has already been submitted for this examination attempt.',
      });
    }

    const resolvedLevel = canonicalLevelName(
      attempt.levelName || attempt.certificationLevel || existingResult?.certificationLevel || 'Professional Level'
    );
    const feedbackDocId = `fb_${attempt.id}`;
    const submittedAt = new Date().toISOString();
    const feedbackDoc = {
      id: feedbackDocId,
      feedbackId: feedbackDocId,
      attemptId: attempt.id,
      scheduleId: attempt.scheduleId || null,
      examId: getScopedExamId(attempt.certificationId || attempt.certificationCode, resolvedLevel),
      examCode: getLevelExamCode(attempt.certificationCode, resolvedLevel),
      examName: attempt.examName || attempt.certificationName || 'AIICQB Certification Examination',
      examLevel: resolvedLevel,
      certificationId: attempt.certificationId || null,
      certificationCode: attempt.certificationCode || '',
      certificationName: attempt.certificationName || attempt.examName || '',
      candidateUid: attempt.candidateUid || uid,
      candidateId: req.user?.candidateId || attempt.candidateId || candidateId,
      candidateName: req.user?.fullName || attempt.candidateName || 'Candidate',
      candidateEmail: req.user?.email || attempt.candidateEmail || email,
      overallExperience: rating,
      questionDifficulty: normalizedDifficulty,
      interfaceExperience: normalizedInterface,
      syllabusRelevant: normalizedSyllabus,
      suggestions: cleanSuggestions,
      submittedAt,
      createdAt: submittedAt,
    };

    const fsDb = getFirestore();
    if (fsDb) {
      try {
        await fsDb.collection('examFeedback').doc(feedbackDocId).create(feedbackDoc);
      } catch (createErr) {
        const msg = String(createErr?.message || '');
        if (createErr?.code === 6 || msg.includes('ALREADY_EXISTS')) {
          const snap = await fsDb.collection('examFeedback').doc(feedbackDocId).get().catch(() => null);
          if (snap?.exists) {
            db.hydrateDoc('examFeedback', snap.id, { id: snap.id, ...snap.data() });
          }
          db.updateDoc('examAttempts', attempt.id, { feedbackSubmitted: true, feedbackId: feedbackDocId });
          if (existingResult) {
            db.updateDoc('results', existingResult.id, { feedbackSubmitted: true, feedbackId: feedbackDocId });
          }
          return res.status(409).json({
            success: false,
            duplicate: true,
            feedbackSubmitted: true,
            attemptId: attempt.id,
            message: 'Feedback has already been submitted for this examination attempt.',
          });
        }
        throw createErr;
      }
    }

    db.hydrateDoc('examFeedback', feedbackDocId, feedbackDoc);

    db.updateDoc('examAttempts', attempt.id, {
      feedbackRequired: true,
      feedbackSubmitted: true,
      feedbackId: feedbackDocId,
      feedbackSubmittedAt: submittedAt,
    });

    if (existingResult) {
      db.updateDoc('results', existingResult.id, {
        feedbackRequired: true,
        feedbackSubmitted: true,
        feedbackId: feedbackDocId,
        feedbackSubmittedAt: submittedAt,
      });
    }

    const updatedAttempt = db.findOne('examAttempts', a => a.id === attempt.id) || { ...attempt, feedbackSubmitted: true };
    const updatedResult = db.findOne('results', r => r.attemptId === attempt.id) || existingResult;

    let certificate = null;
    if (updatedAttempt.passed === true) {
      certificate = db.findOne('certificates', c =>
        (c.candidateUid === updatedAttempt.candidateUid || c.candidateUid === uid) &&
        (c.certificationId === updatedAttempt.certificationId || c.certificationCode === updatedAttempt.certificationCode) &&
        matchesRecordLevel(c, resolvedLevel)
      );
      if (!certificate) {
        certificate = await generateCertificate({
          candidateUid: updatedAttempt.candidateUid || uid,
          candidateName: req.user?.fullName || updatedAttempt.candidateName || 'Candidate',
          candidateId: req.user?.candidateId || updatedAttempt.candidateId || candidateId,
          candidateEmail: req.user?.email || updatedAttempt.candidateEmail || email,
          certificationId: updatedAttempt.certificationId,
          certificationName: updatedAttempt.certificationName,
          certificationCode: updatedAttempt.certificationCode,
          credentialLevel: resolvedLevel,
          domainCode: (updatedAttempt.certificationCode || 'TECH').split('-')[1] || 'TECH',
          percentage: Number(updatedAttempt.percentage || 0),
          passingThreshold: Number(updatedAttempt.passingPercentage || DEFAULT_PASSING_PERCENTAGE),
        });
      }
    }

    await Promise.allSettled([
      syncDocToFirestore('examFeedback', feedbackDocId, feedbackDoc),
      syncDocToFirestore('examAttempts', attempt.id, updatedAttempt),
      updatedResult ? syncDocToFirestore('results', updatedResult.id, updatedResult) : Promise.resolve(),
    ]);
    await db.flushFirestoreWrites();
    invalidateCandidateHydration(uid, candidateId || attempt.candidateId, email || attempt.candidateEmail);

    logAudit(
      req,
      'EXAM_FEEDBACK_SUBMITTED',
      'Examination Management',
      `Candidate submitted feedback for ${updatedAttempt.certificationName} (${resolvedLevel}) — Rating: ${rating}/5, Difficulty: ${normalizedDifficulty}`
    );

    return res.json({
      success: true,
      message: 'Thank you! Your feedback has been submitted successfully.',
      attemptId: attempt.id,
      feedback: feedbackDoc,
      result: buildFormattedResultPayload(updatedAttempt, updatedResult, feedbackDoc, req.user, certificate),
    });
  } catch (err) {
    console.error('[Submit Exam Feedback Error]:', err?.message || err);
    return res.status(500).json({ success: false, message: 'Failed to submit examination feedback. Please try again.' });
  }
}

export async function getExamAttemptResult(req, res) {
  try {
    const attemptId = String(req.params?.attemptId || '').trim();
    if (!attemptId) {
      return res.status(400).json({ success: false, message: 'Attempt ID is required.' });
    }
    const uid = req.user?.uid;
    const candidateId = req.user?.candidateId || '';
    const email = (req.user?.email || '').toLowerCase().trim();
    if (!uid) {
      return res.status(401).json({ success: false, message: 'Authentication required.' });
    }

    await hydrateAttemptContextFromFirestore(attemptId, uid, candidateId, email);

    const attempt = db.findOne('examAttempts', a => a.id === attemptId || a.attemptId === attemptId);
    if (!attempt) {
      return res.status(404).json({ success: false, message: 'Examination result not found.' });
    }

    const isAdmin = req.user?.role === 'admin' || req.user?.role === 'superadmin';
    if (!isAdmin && !matchesCandidateEnrollment(attempt, uid, candidateId, email)) {
      return res.status(403).json({ success: false, message: 'Access denied for this examination result.' });
    }

    if (attempt.submitted !== true && attempt.status !== 'completed') {
      return res.status(400).json({
        success: false,
        notSubmitted: true,
        message: 'Examination has not been submitted yet.',
      });
    }

    const existingResult = db.findOne('results', r => r.attemptId === attempt.id || r.attemptId === attemptId);
    if (isFeedbackPendingForAttempt(attempt, existingResult)) {
      return res.status(403).json({
        success: false,
        feedbackRequired: true,
        attemptId: attempt.id,
        message: 'Please submit your feedback before you can view your result.',
      });
    }

    const feedbackDoc = getFeedbackDocForAttempt(attempt.id);
    const resolvedLevel = canonicalLevelName(
      attempt.levelName || attempt.certificationLevel || existingResult?.certificationLevel || 'Professional Level'
    );

    let certificate = null;
    if (attempt.passed === true) {
      certificate = db.findOne('certificates', c =>
        (c.candidateUid === attempt.candidateUid || c.candidateUid === uid) &&
        (c.certificationId === attempt.certificationId || c.certificationCode === attempt.certificationCode) &&
        matchesRecordLevel(c, resolvedLevel)
      );
      if (!certificate) {
        certificate = await generateCertificate({
          candidateUid: attempt.candidateUid || uid,
          candidateName: req.user?.fullName || attempt.candidateName || 'Candidate',
          candidateId: req.user?.candidateId || attempt.candidateId || candidateId,
          candidateEmail: req.user?.email || attempt.candidateEmail || email,
          certificationId: attempt.certificationId,
          certificationName: attempt.certificationName,
          certificationCode: attempt.certificationCode,
          credentialLevel: resolvedLevel,
          domainCode: (attempt.certificationCode || 'TECH').split('-')[1] || 'TECH',
          percentage: Number(attempt.percentage || 0),
          passingThreshold: Number(attempt.passingPercentage || DEFAULT_PASSING_PERCENTAGE),
        });
      }
    }

    return res.json({
      success: true,
      attemptId: attempt.id,
      result: buildFormattedResultPayload(attempt, existingResult, feedbackDoc, req.user, certificate),
    });
  } catch (err) {
    console.error('[Get Exam Result Error]:', err?.message || err);
    return res.status(500).json({ success: false, message: 'Failed to load examination result.' });
  }
}

function getVerificationTokenSecret() {
  return process.env.JWT_SECRET || 'aicqb_production_jwt_secret_key_2026_international_auth';
}

function computeServerEuclideanDistance(vecA, vecB) {
  if (!Array.isArray(vecA) || !Array.isArray(vecB) || vecA.length !== 128 || vecB.length !== 128) {
    return null;
  }
  let sumSq = 0;
  for (let i = 0; i < 128; i += 1) {
    const a = Number(vecA[i]);
    const b = Number(vecB[i]);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    const diff = a - b;
    sumSq += diff * diff;
  }
  return Math.sqrt(sumSq);
}

/**
 * Authenticated same-origin proxy for the candidate's own registered profile photograph
 * so browser face extraction works cleanly even if the source photo URL lacks CORS headers.
 */
export async function getCandidateRegisteredPhotoProxy(req, res) {
  try {
    const uid = req.user?.uid;
    const candidateId = req.user?.candidateId || '';
    const email = req.user?.email || '';
    let photo = resolveCandidatePhotoFromStores(uid, candidateId, email);
    if (!photo) {
      await hydrateCandidateProctoringContext(uid, candidateId, email);
      photo = resolveCandidatePhotoFromStores(uid, candidateId, email);
    }
    if (!photo) {
      return res.status(404).json({ success: false, code: 'REGISTERED_PHOTO_MISSING', message: 'Registered candidate photograph not found.' });
    }

    if (String(photo).startsWith('data:image/')) {
      const m = String(photo).match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
      if (!m) {
        return res.status(400).json({ success: false, message: 'Stored photograph data is malformed.' });
      }
      const buf = Buffer.from(m[2], 'base64');
      res.setHeader('Content-Type', m[1]);
      res.setHeader('Cache-Control', 'private, max-age=300');
      return res.send(buf);
    }

    if (/^https?:\/\//i.test(String(photo))) {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 8000);
      try {
        const upstream = await fetch(String(photo), { signal: controller.signal });
        clearTimeout(t);
        if (!upstream.ok) {
          return res.status(502).json({ success: false, message: 'Unable to retrieve stored registered photograph.' });
        }
        const ct = upstream.headers.get('content-type') || 'image/jpeg';
        if (!ct.startsWith('image/')) {
          return res.status(400).json({ success: false, message: 'Stored registered photograph is not an image.' });
        }
        const ab = await upstream.arrayBuffer();
        res.setHeader('Content-Type', ct);
        res.setHeader('Cache-Control', 'private, max-age=300');
        return res.send(Buffer.from(ab));
      } catch (fetchErr) {
        clearTimeout(t);
        return res.status(502).json({ success: false, message: 'Timeout retrieving registered candidate photograph.' });
      }
    }

    return res.status(404).json({ success: false, message: 'Unsupported registered photograph format.' });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to retrieve registered photograph.' });
  }
}

/**
 * Authoritative backend Live Face Verification handler.
 * Validates session ownership, camera & quality checks, presence of registered photo,
 * and computes biometric 128D similarity server-side (never trusting client match scores).
 */
export async function verifyLiveFaceWithBackend(req, res) {
  try {
    const uid = req.user?.uid;
    const candidateId = req.user?.candidateId || '';
    const candidateName = req.user?.fullName || 'Candidate';
    const candidateEmail = (req.user?.email || '').toLowerCase().trim();
    if (!uid) {
      return res.status(401).json({ success: false, message: 'Authentication required.' });
    }

    const {
      scheduleId,
      certificationId,
      examLevel,
      cameraPermissionGranted = false,
      faceDetected = false,
      peopleDetected = 0,
      lightingOk = false,
      blurOk = false,
      centeredOk = false,
      liveDescriptor,
      registeredDescriptor,
      aiModelUsed = 'TinyFaceDetector + 128D FaceRecognition',
    } = req.body || {};

    if (!scheduleId) {
      return res.status(400).json({ success: false, message: 'Examination schedule ID is required.' });
    }

    await Promise.allSettled([
      hydrateCandidateProctoringContext(uid, candidateId, candidateEmail),
      hydrateCandidateStateFromFirestore(uid, candidateId, candidateEmail),
    ]);

    let schedule = db.findOne(
      'examSchedules',
      s =>
        (s.id === scheduleId || s.scheduleId === scheduleId || s.examId === scheduleId) &&
        matchesCandidateEnrollment(s, uid, candidateId, candidateEmail)
    );
    let enrollment = db.findOne(
      'examEnrollments',
      e =>
        (e.scheduleId === scheduleId || e.examId === scheduleId || e.id === scheduleId || (certificationId && e.certificationId === certificationId && (!examLevel || matchesRecordLevel(e, examLevel)))) &&
        matchesCandidateEnrollment(e, uid, candidateId, candidateEmail) &&
        isVerifiedPaidEnrollmentRecord(e)
    );

    if (!schedule && !enrollment) {
      const fsDb = getFirestore();
      if (fsDb) {
        try {
          const [schedSnap, enrSnap] = await Promise.all([
            fsDb.collection('examSchedules').doc(String(scheduleId)).get().catch(() => null),
            fsDb.collection('examEnrollments').doc(String(scheduleId)).get().catch(() => null),
          ]);
          if (schedSnap?.exists) {
            const sDoc = { id: schedSnap.id, ...schedSnap.data() };
            db.hydrateDoc('examSchedules', sDoc.id, sDoc);
            if (matchesCandidateEnrollment(sDoc, uid, candidateId, candidateEmail)) schedule = sDoc;
          }
          if (enrSnap?.exists) {
            const eDoc = { id: enrSnap.id, ...enrSnap.data() };
            db.hydrateDoc('examEnrollments', eDoc.id, eDoc);
            if (matchesCandidateEnrollment(eDoc, uid, candidateId, candidateEmail) && isVerifiedPaidEnrollmentRecord(eDoc)) {
              enrollment = eDoc;
            }
          }
        } catch (_) {}
      }
    }

    if (!schedule && !enrollment) {
      return res.status(403).json({
        success: false,
        code: 'ENROLLMENT_NOT_VERIFIED',
        message: 'Active verified exam enrollment not found for this candidate.',
      });
    }

    const activeSchedId = schedule?.id || enrollment?.scheduleId || scheduleId;
    const prevAttempts = db.find(
      'identity_verifications',
      v =>
        (v.scheduleId === activeSchedId || v.scheduleId === scheduleId) &&
        (v.candidateUid === uid || (candidateId && v.candidateId === candidateId))
    );
    const attemptCount = prevAttempts.length + 1;
    const nowIso = new Date().toISOString();
    const verificationId = `idv_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const examSessionId = schedule?.attemptId || schedule?.id || activeSchedId;

    const persistAuditRecord = async (status, scoreVal, distVal, reasonMsg = null) => {
      const rec = {
        id: verificationId,
        verificationId,
        attemptId: schedule?.attemptId || null,
        scheduleId: activeSchedId,
        examSessionId,
        examinationId: schedule?.examId || enrollment?.examId || certificationId || activeSchedId,
        candidateUid: uid,
        candidateId,
        candidateName,
        candidateEmail,
        verificationStatus: status,
        matchScore: scoreVal,
        faceDistance: distVal,
        cameraPermissionStatus: cameraPermissionGranted ? 'Enabled' : 'Failed',
        faceDetectionStatus: Number(peopleDetected) > 1 ? 'Multiple Faces' : faceDetected ? 'Detected' : 'Not Detected',
        peopleDetected: Number(peopleDetected || 0),
        aiModelUsed,
        registeredPhotoCompared: Boolean(scoreVal !== null),
        attemptCount,
        failureReason: reasonMsg,
        verifiedAt: nowIso,
        createdAt: nowIso,
      };
      db.addDoc('identity_verifications', rec);
      db.addDoc('identityVerifications', rec);
      await Promise.allSettled([
        syncDocToFirestore('identity_verifications', rec.id, rec),
        syncDocToFirestore('identityVerifications', rec.id, rec),
      ]);
      return rec;
    };

    if (!cameraPermissionGranted) {
      const rec = await persistAuditRecord('Verification Failed', null, null, 'Camera permission denied or unavailable.');
      return res.status(400).json({
        success: false,
        code: 'CAMERA_DENIED',
        message: 'Camera access must be enabled for live face verification.',
        verification: rec,
      });
    }

    if (!faceDetected || Number(peopleDetected) !== 1) {
      const reason = Number(peopleDetected) > 1 ? 'Multiple faces detected in camera frame.' : 'No clear single face detected in frame.';
      const rec = await persistAuditRecord('Verification Failed', null, null, reason);
      return res.status(400).json({
        success: false,
        code: Number(peopleDetected) > 1 ? 'MULTIPLE_FACES' : 'FACE_NOT_DETECTED',
        message: reason,
        verification: rec,
      });
    }

    if (!lightingOk || !blurOk || !centeredOk) {
      const reason = !lightingOk
        ? 'Insufficient lighting detected. Improve lighting and retry.'
        : !blurOk
          ? 'Camera image appears blurred. Hold steady and retry.'
          : 'Face not centered properly inside frame.';
      const rec = await persistAuditRecord('Verification Failed', null, null, reason);
      return res.status(400).json({
        success: false,
        code: 'QUALITY_CHECK_FAILED',
        message: reason,
        verification: rec,
      });
    }

    const registeredPhoto = resolveCandidatePhotoFromStores(uid, candidateId, candidateEmail);
    if (!registeredPhoto) {
      const rec = await persistAuditRecord('Verification Failed', null, null, 'Candidate registered profile photograph is missing.');
      return res.status(400).json({
        success: false,
        code: 'REGISTERED_PHOTO_MISSING',
        message: 'Registered candidate photograph is missing from your profile. Upload a clear profile photograph to complete identity verification.',
        verification: rec,
      });
    }

    const candRecord = db.findOne('candidates', c => c.uid === uid || c.id === uid || (candidateId && c.candidateId === candidateId));
    const authoritativeRegisteredDesc =
      Array.isArray(candRecord?.registeredFaceDescriptor) && candRecord.registeredFaceDescriptor.length === 128
        ? candRecord.registeredFaceDescriptor
        : registeredDescriptor;

    const distance = computeServerEuclideanDistance(authoritativeRegisteredDesc, liveDescriptor);
    if (distance === null) {
      const rec = await persistAuditRecord('Verification Failed', null, null, 'Valid 128D biometric descriptors could not be extracted from both live and registered images.');
      return res.status(400).json({
        success: false,
        code: 'BIOMETRIC_EXTRACTION_FAILED',
        message: 'Unable to extract biometric face features from registered photograph and live frame. Ensure good lighting and retry.',
        verification: rec,
      });
    }

    const roundedDist = Number(distance.toFixed(4));
    // Honest similarity mapped cleanly from Euclidean distance (<= 0.62 indicates match on 128D FaceNet/Dlib)
    const matchScore = Number(Math.max(0, Math.min(100, (1 - Math.min(roundedDist, 1.0) / 1.0) * 100)).toFixed(1));
    const passedMatch = roundedDist <= 0.62;

    if (!passedMatch) {
      const reason = `Face mismatch against registered candidate photograph (Match Score: ${matchScore}%).`;
      const rec = await persistAuditRecord('Verification Failed', matchScore, roundedDist, reason);
      return res.status(403).json({
        success: false,
        code: 'FACE_MISMATCH',
        verified: false,
        matchScore,
        faceDistance: roundedDist,
        message: reason,
        verification: rec,
      });
    }

    // Store candidate's baseline descriptor cleanly if not saved yet
    if (candRecord && !candRecord.registeredFaceDescriptor && Array.isArray(authoritativeRegisteredDesc)) {
      db.updateDoc('candidates', candRecord.id || uid, {
        registeredFaceDescriptor: authoritativeRegisteredDesc.map((n) => Number(Number(n).toFixed(6))),
      });
    }

    const rec = await persistAuditRecord('Identity Verified', matchScore, roundedDist, null);

    if (schedule) {
      db.updateDoc('examSchedules', schedule.id, {
        identityVerified: true,
        identityVerificationStatus: 'Identity Verified',
        verificationId: rec.verificationId,
        verificationMatchScore: matchScore,
        verificationTimestamp: nowIso,
      });
      syncDocToFirestore('examSchedules', schedule.id, db.findOne('examSchedules', s => s.id === schedule.id)).catch(() => {});
    }

    await upsertProctoringSessionState(activeSchedId, {
      attemptId: schedule?.attemptId || null,
      scheduleId: activeSchedId,
      examinationId: rec.examinationId,
      certificationId: schedule?.certificationId || enrollment?.certificationId || null,
      certificationName: schedule?.certificationName || enrollment?.examName || 'Certification Exam',
      certificationCode: schedule?.certificationCode || enrollment?.certificationCode || 'AIICQB',
      candidateUid: uid,
      candidateId,
      candidateName,
      candidateEmail,
      identityVerificationStatus: 'Identity Verified',
      lastIdentityMatchScore: matchScore,
      peopleDetectedCount: 1,
      faceVisibilityStatus: 'visible',
      liveStatus: 'verified_ready',
    });

    const verificationToken = jwt.sign(
      {
        uid,
        candidateId,
        scheduleId: activeSchedId,
        verificationId: rec.verificationId,
        matchScore,
        verifiedAt: nowIso,
      },
      getVerificationTokenSecret(),
      { expiresIn: '3h' }
    );

    logAudit(
      req,
      'LIVE_FACE_VERIFIED',
      'Exam Proctoring',
      `Live face verified for ${candidateName} (${candidateId}) — Score: ${matchScore}%`
    );

    return res.json({
      success: true,
      verified: true,
      matchScore,
      faceDistance: roundedDist,
      verificationId: rec.verificationId,
      verificationToken,
      verification: rec,
    });
  } catch (err) {
    console.error('[Verify Live Face Error]:', err?.message || err);
    return res.status(500).json({ success: false, message: 'Verification service encountered an error. Please retry.' });
  }
}

/**
 * Validates whether the authenticated candidate has an active server-verified
 * Live Face Verification for a given examination schedule (prevents URL/state bypass).
 */
export async function getLiveFaceVerificationStatus(req, res) {
  try {
    const uid = req.user?.uid;
    const candidateId = req.user?.candidateId || '';
    const candidateEmail = (req.user?.email || '').toLowerCase().trim();
    const { scheduleId } = req.params;
    const tokenParam = String(req.query?.token || req.headers['x-verification-token'] || '').trim();

    if (!uid || !scheduleId) {
      return res.status(400).json({ success: false, verified: false, message: 'Invalid verification check request.' });
    }

    const activeSchedHint = db.findOne(
      'examSchedules',
      s =>
        (s.id === scheduleId || s.scheduleId === scheduleId || s.examId === scheduleId) &&
        matchesCandidateEnrollment(s, uid, candidateId, candidateEmail)
    );
    const hintedSchedId = activeSchedHint?.id || scheduleId;

    // Fast path: verify server-signed verification JWT first before any remote lookup
    if (tokenParam) {
      try {
        const decoded = jwt.verify(tokenParam, getVerificationTokenSecret());
        if (
          decoded &&
          decoded.uid === uid &&
          (decoded.scheduleId === hintedSchedId || decoded.scheduleId === scheduleId)
        ) {
          return res.json({
            success: true,
            verified: true,
            verificationId: decoded.verificationId,
            matchScore: decoded.matchScore,
            verifiedAt: decoded.verifiedAt,
            scheduleId: decoded.scheduleId || hintedSchedId,
          });
        }
      } catch (_) {}
    }

    await Promise.allSettled([
      hydrateCandidateProctoringContext(uid, candidateId, candidateEmail),
      hydrateCandidateStateFromFirestore(uid, candidateId, candidateEmail),
    ]);

    const schedule = db.findOne(
      'examSchedules',
      s =>
        (s.id === scheduleId || s.scheduleId === scheduleId || s.examId === scheduleId) &&
        matchesCandidateEnrollment(s, uid, candidateId, candidateEmail)
    );
    const activeSchedId = schedule?.id || scheduleId;

    const recentVerified = db
      .find(
        'identity_verifications',
        v =>
          v &&
          v.verificationStatus === 'Identity Verified' &&
          (v.scheduleId === activeSchedId || v.scheduleId === scheduleId) &&
          (v.candidateUid === uid || (candidateId && v.candidateId === candidateId))
      )
      .sort((a, b) => new Date(b.verifiedAt || b.createdAt || 0).getTime() - new Date(a.verifiedAt || a.createdAt || 0).getTime())[0];

    if (!recentVerified) {
      return res.status(403).json({
        success: false,
        verified: false,
        message: 'Live face verification is required before proceeding to System Check.',
      });
    }

    // Ensure verification happened within the last 3 hours
    const ageMs = Date.now() - new Date(recentVerified.verifiedAt || recentVerified.createdAt || 0).getTime();
    if (Number.isNaN(ageMs) || ageMs > 3 * 60 * 60 * 1000) {
      return res.status(403).json({
        success: false,
        verified: false,
        expired: true,
        message: 'Your live face verification expired. Please complete a fresh check.',
      });
    }

    return res.json({
      success: true,
      verified: true,
      verificationId: recentVerified.verificationId || recentVerified.id,
      matchScore: recentVerified.matchScore,
      verifiedAt: recentVerified.verifiedAt,
      scheduleId: activeSchedId,
    });
  } catch (err) {
    return res.status(500).json({ success: false, verified: false, message: 'Unable to validate verification status.' });
  }
}

