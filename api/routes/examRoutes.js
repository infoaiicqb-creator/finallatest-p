import express from 'express';
import {
  getExams,
  getCandidateSchedules,
  scheduleExam,
  startExam,
  beginExamSession,
  submitExam,
  saveAnswers,
  getExamFeedbackContext,
  submitExamFeedback,
  getExamAttemptResult,
  logProctoringEvent,
  saveIdentityVerification,
  getCandidateProctoringBaseline,
  getCandidateRegisteredPhotoProxy,
  verifyLiveFaceWithBackend,
  getLiveFaceVerificationStatus,
  upsertProctoringSessionHeartbeat,
  reportNativeDisplayAgent,
  exitExamSession,
  reviewSessionAdmin,
  createExamAdmin,
  updateExamAdmin,
  deleteExamAdmin,
  getQuestionsAdmin,
  createQuestionAdmin,
  bulkImportQuestionsAdmin,
  updateQuestionAdmin,
  deleteQuestionAdmin,
  bulkDeleteQuestionsAdmin,
  getExamMonitoringAdmin,
  getExamMonitoringSessionDetailsAdmin,
  getResultsAdmin,
  getExamLevels,
  createExamLevel,
  updateExamLevel,
  deleteExamLevel,
  getExamRegistrations,
  getExamRegistrationsAdmin,
} from '../controllers/examController.js';
import { authenticate, requireAdmin } from '../middleware/auth.js';

const router = express.Router();

router.get('/', getExams);
router.get('/levels', getExamLevels);
router.get('/registrations', authenticate, getExamRegistrations);
router.get('/my-schedules', authenticate, getCandidateSchedules);
router.post('/schedule', authenticate, scheduleExam);
router.get('/session/:scheduleId', authenticate, startExam);
router.post('/begin', authenticate, beginExamSession);
router.post('/submit', authenticate, submitExam);
router.post('/save-answers', authenticate, saveAnswers);
router.get('/feedback-context/:attemptId', authenticate, getExamFeedbackContext);
router.post('/feedback', authenticate, submitExamFeedback);
router.get('/result/:attemptId', authenticate, getExamAttemptResult);
router.post('/proctoring/log-event', authenticate, logProctoringEvent);
router.post('/proctoring/identity-verification', authenticate, saveIdentityVerification);
router.get('/proctoring/baseline', authenticate, getCandidateProctoringBaseline);
router.get('/proctoring/registered-photo', authenticate, getCandidateRegisteredPhotoProxy);
router.post('/proctoring/verify-live-face', authenticate, verifyLiveFaceWithBackend);
router.get('/proctoring/verification-status/:scheduleId', authenticate, getLiveFaceVerificationStatus);
router.post('/proctoring/heartbeat', authenticate, upsertProctoringSessionHeartbeat);
router.post('/proctoring/display-agent/report', authenticate, reportNativeDisplayAgent);
router.post('/exit', authenticate, exitExamSession);

// Admin Exam CRUD
router.post('/admin/exams', authenticate, requireAdmin, createExamAdmin);
router.put('/admin/exams/:id', authenticate, requireAdmin, updateExamAdmin);
router.delete('/admin/exams/:id', authenticate, requireAdmin, deleteExamAdmin);

// Admin Question Bank CRUD
router.get('/admin/questions', authenticate, requireAdmin, getQuestionsAdmin);
router.post('/admin/questions', authenticate, requireAdmin, createQuestionAdmin);
router.post('/admin/questions/bulk-import', authenticate, requireAdmin, bulkImportQuestionsAdmin);
router.post('/admin/questions/bulk-delete', authenticate, requireAdmin, bulkDeleteQuestionsAdmin);
router.put('/admin/questions/:id', authenticate, requireAdmin, updateQuestionAdmin);
router.delete('/admin/questions/:id', authenticate, requireAdmin, deleteQuestionAdmin);

// Admin Monitoring & Results
router.get('/admin/monitoring', authenticate, requireAdmin, getExamMonitoringAdmin);
router.get('/admin/monitoring/:attemptId', authenticate, requireAdmin, getExamMonitoringSessionDetailsAdmin);
router.post('/admin/review-session', authenticate, requireAdmin, reviewSessionAdmin);
router.get('/admin/results', authenticate, requireAdmin, getResultsAdmin);

// Admin Exam Levels & Registrations
router.get('/admin/levels', authenticate, requireAdmin, getExamLevels);
router.post('/admin/levels', authenticate, requireAdmin, createExamLevel);
router.put('/admin/levels/:id', authenticate, requireAdmin, updateExamLevel);
router.delete('/admin/levels/:id', authenticate, requireAdmin, deleteExamLevel);
router.get('/admin/registrations', authenticate, requireAdmin, getExamRegistrationsAdmin);

export default router;

