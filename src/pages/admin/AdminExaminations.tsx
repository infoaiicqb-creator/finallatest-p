import React, { useState, useEffect, useMemo, useDeferredValue, useRef } from 'react';
import { api } from '../../services/api';
import { AdminPagination } from '../../components/AdminPagination';
import { downloadQuestionsPdf } from '../../utils/generateQuestionsPdf';
import { useFirestoreRealtimeSync } from '../../hooks/useFirestoreRealtimeSync';
import { getAdminCache, setAdminCache } from '../../utils/adminDataCache';
import {
  CalendarCheck,
  Plus,
  Search,
  Edit2,
  Trash2,
  Users,
  Clock,
  CheckCircle2,
  AlertCircle,
  HelpCircle,
  Shield,
  ShieldCheck,
  Eye,
  FileCheck2,
  X,
  Loader2,
  RefreshCw,
  Award,
  Filter,
  ShieldAlert,
  Download,
  Code2,
  Copy,
  Check,
  AlertTriangle,
  FileText,
  Video,
  GraduationCap,
  DollarSign,
  Layers,
  Settings,
  BookOpen,
  Sparkles,
  Monitor,
} from 'lucide-react';

interface CertificationOption {
  code: string;
  id: string;
  name: string;
  level?: string;
  status?: string;
}

const EXAM_LEVELS = [
  'Foundation Level',
  'Professional Level',
  'Expert Level',
];

const getLevelBadgeClass = (lvl?: string) => {
  const l = (lvl || '').toLowerCase();
  if (l.includes('expert')) return 'bg-purple-50 text-purple-700 border-purple-200';
  if (l.includes('advanced')) return 'bg-indigo-50 text-indigo-700 border-indigo-200';
  if (l.includes('professional')) return 'bg-blue-50 text-blue-700 border-blue-200';
  if (l.includes('associate')) return 'bg-amber-50 text-amber-700 border-amber-200';
  return 'bg-emerald-50 text-emerald-700 border-emerald-200';
};

const generateSampleJson = (certCode: string, level: string) => {
  const isJavaDev = (certCode || '').toUpperCase().includes('JD');
  const points = isJavaDev ? 2 : level.includes('Expert') ? 15 : level.includes('Professional') ? 10 : 5;
  const difficulty = level.includes('Expert') ? 'Hard' : level.includes('Professional') ? 'Intermediate' : 'Easy';
  return JSON.stringify(
    [
      {
        question: `Which assessment metric is most rigorous for evaluating ${certCode} production workloads under skewed real-world distribution?`,
        options: [
          'Area Under ROC Curve (ROC-AUC) & Precision-Recall F1-Optimization',
          'Standard Unweighted Accuracy Rate',
          'Mean Squared Error without Outlier Clipping',
          'Arbitrary Threshold Sampling'
        ],
        correctAnswer: 0,
        points,
        difficulty,
        certificationCode: certCode,
        level: level,
        rubric: `Demonstrates mastery of evaluation techniques required for ${level} candidates.`
      },
      {
        question: `In architectural reliability for ${certCode}, which principle guarantees deterministic state during sudden node termination?`,
        options: [
          'Idempotent transactional event handlers with dead-letter queue routing',
          'Unchecked synchronous retry chains without backoff',
          'Global table lock on primary database instance',
          'Silently dropping rejected socket payloads'
        ],
        correctAnswer: 0,
        points,
        difficulty,
        certificationCode: certCode,
        level: level,
        rubric: `High-assurance enterprise systems reliability standard for ${level}.`
      }
    ],
    null,
    2
  );
};

export const AdminExaminations: React.FC = () => {
  const cachedExams = getAdminCache<any[]>('admin_exams_list') || [];
  const cachedQuestions = getAdminCache<any[]>('admin_questions_list') || [];
  const cachedMonitoring = getAdminCache<any[]>('admin_monitoring_list') || [];
  const cachedResults = getAdminCache<any[]>('admin_results_list') || [];
  const cachedCerts = getAdminCache<CertificationOption[]>('admin_exams_certs') || [];
  const cachedLevels = getAdminCache<any[]>('admin_exams_levels') || [];
  const cachedRegs = getAdminCache<any[]>('admin_exams_regs') || [];
  const cachedCandCount = getAdminCache<number>('admin_exams_cand_count') ?? 0;

  const [activeTab, setActiveTab] = useState<'schedules' | 'questions' | 'monitoring' | 'results' | 'levels'>('schedules');
  const [loading, setLoading] = useState(() => cachedExams.length === 0);

  // Real Database Collections
  const [exams, setExams] = useState<any[]>(() => cachedExams);
  const [questions, setQuestions] = useState<any[]>(() => cachedQuestions);
  const [monitoringSessions, setMonitoringSessions] = useState<any[]>(() => cachedMonitoring);
  const [resultsList, setResultsList] = useState<any[]>(() => cachedResults);

  // Search & Filter States
  const [examSearch, setExamSearch] = useState('');
  const deferredExamSearch = useDeferredValue(examSearch);
  const [examStatusFilter, setExamStatusFilter] = useState('All');
  const [examCertFilter, setExamCertFilter] = useState('All');
  const [examLevelFilter, setExamLevelFilter] = useState('All');
  const [examPage, setExamPage] = useState(1);
  const [examPageSize, setExamPageSize] = useState(10);
  const [totalCandidatesCount, setTotalCandidatesCount] = useState<number>(() => cachedCandCount);

  const [questionSearch, setQuestionSearch] = useState('');
  const deferredQuestionSearch = useDeferredValue(questionSearch);
  const [questionCertStatusFilter, setQuestionCertStatusFilter] = useState<'All' | 'Active' | 'Inactive'>('All');
  const [questionCertFilter, setQuestionCertFilter] = useState('All');
  const [questionLevelFilter, setQuestionLevelFilter] = useState('All');
  const [questionPage, setQuestionPage] = useState(1);
  const [questionPageSize, setQuestionPageSize] = useState(10);
  const [selectedQuestionIds, setSelectedQuestionIds] = useState<string[]>([]);
  const bulkDeleteInFlightIdsRef = useRef<Set<string>>(new Set());

  const [monitoringSearch, setMonitoringSearch] = useState('');
  const [monitoringExamFilter, setMonitoringExamFilter] = useState('All');
  const [monitoringViolationFilter, setMonitoringViolationFilter] = useState('All');
  const [monitoringDateFilter, setMonitoringDateFilter] = useState('');
  const [resultFilter, setResultFilter] = useState<'ALL' | 'PASSED' | 'FAILED'>('ALL');
  const [resultSearch, setResultSearch] = useState('');

  // Dynamic Certifications
  const [certificationsList, setCertificationsList] = useState<CertificationOption[]>(() => cachedCerts);

  // Modals
  const [showExamModal, setShowExamModal] = useState(false);
  const [editingExam, setEditingExam] = useState<any>(null);

  const [showQuestionModal, setShowQuestionModal] = useState(false);
  const [editingQuestion, setEditingQuestion] = useState<any>(null);
  const [previewQuestion, setPreviewQuestion] = useState<any>(null);

  // Bulk JSON Import Modal (Level-Wise)
  const [showJsonModal, setShowJsonModal] = useState(false);
  const [jsonTargetCert, setJsonTargetCert] = useState(() => cachedCerts[0]?.code || 'AIICQB-ST-CP-001');
  const [jsonTargetLevel, setJsonTargetLevel] = useState(() => cachedCerts[0]?.level || 'Foundation Level');
  const [jsonCode, setJsonCode] = useState(() => generateSampleJson(cachedCerts[0]?.code || 'AIICQB-ST-CP-001', cachedCerts[0]?.level || 'Foundation Level'));
  const [copiedSample, setCopiedSample] = useState(false);
  const [importingJson, setImportingJson] = useState(false);

  // Result Preview Modal
  const [selectedResult, setSelectedResult] = useState<any>(null);

  // Dynamic Exam Levels & Registrations States (Requirement 8)
  const [examLevelsList, setExamLevelsList] = useState<any[]>(() => cachedLevels);
  const [registrationsList, setRegistrationsList] = useState<any[]>(() => cachedRegs);
  const [levelSearch, setLevelSearch] = useState('');
  const [levelTierFilter, setLevelTierFilter] = useState('All');
  const [levelCertFilter, setLevelCertFilter] = useState('All');
  const [levelStatusFilter, setLevelStatusFilter] = useState('All');
  const [showLevelModal, setShowLevelModal] = useState(false);
  const [editingLevel, setEditingLevel] = useState<any>(null);
  const [savingLevel, setSavingLevel] = useState(false);
  const [showRegistrationsModal, setShowRegistrationsModal] = useState(false);
  const [regSearch, setRegSearch] = useState('');
  const [regLevelFilter, setRegLevelFilter] = useState('All');

  const [levelForm, setLevelForm] = useState({
    certificationId: 'cert_aiicqb_st_cp_001',
    levelName: 'Foundation Level',
    examFee: 4500,
    examFeeUSD: 59,
    examDuration: 60,
    totalQuestions: 50,
    totalMarks: 100,
    passingPercentage: 50,
    allowedAttempts: 3,
    easyPercentage: 60,
    intermediatePercentage: 30,
    hardPercentage: 10,
    negativeMarkingEnabled: false,
    negativeMarkingValue: 0,
    taxPercentage: 0,
    questionBankId: 'qb_fnd_001',
    levelStatus: 'Active',
    examSyllabus: '',
    examEligibility: 'Open to all candidates and QA practitioners.',
    certificationDetails: 'Foundational certification validating core technical competencies.',
  });

  // Proctoring Audit Modal (Requirement 10)
  const [selectedAuditSession, setSelectedAuditSession] = useState<any>(null);
  const [showAuditModal, setShowAuditModal] = useState(false);
  const [loadingAuditDetail, setLoadingAuditDetail] = useState(false);
  const [auditNotes, setAuditNotes] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);

  // Action status
  const [actionLoading, setActionLoading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Toast Notification
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  // Exam Form
  const [examForm, setExamForm] = useState({
    examCode: '',
    examName: '',
    certificationCode: '',
    scheduledDate: '',
    scheduledTime: '',
    durationMinutes: 90,
    passingCriteria: 50,
    mode: 'Online (AI Proctored)',
    status: 'Scheduled',
    candidatesCount: 0,
  });

  // Question Form
  const [questionForm, setQuestionForm] = useState({
    certificationCode: 'AIICQB-ST-CP-001',
    level: 'Foundation Level',
    type: 'mcq',
    question: '',
    optionA: '',
    optionB: '',
    optionC: '',
    optionD: '',
    correctAnswer: 0,
    points: 10,
    difficulty: 'Intermediate',
  });

  const showToast = (message: string, type: 'success' | 'error' = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3500);
  };

  const applyCertsResponse = (certsRes: any) => {
    if (certsRes?.success && Array.isArray(certsRes.certifications) && certsRes.certifications.length > 0) {
      const mappedCerts: CertificationOption[] = certsRes.certifications.map((c: any) => ({
        code: c.code || c.certificationCode || c.id,
        id: c.id || c.certificationId,
        name: c.name || c.certificationName || c.code,
        level: c.level || 'Foundation Level',
        status: String(c.status || 'Active'),
      }));
      setCertificationsList(mappedCerts);
      setAdminCache('admin_exams_certs', mappedCerts);
      if (mappedCerts.length > 0 && jsonTargetCert === 'AIICQB-ST-CP-001') {
        const firstCode = mappedCerts[0].code;
        const firstLevel = mappedCerts[0].level || 'Foundation Level';
        setJsonTargetCert(firstCode);
        setJsonTargetLevel(firstLevel);
        setJsonCode(generateSampleJson(firstCode, firstLevel));
      }
    }
  };

  const loadTabData = async (tab: 'schedules' | 'questions' | 'monitoring' | 'results' | 'levels') => {
    if (tab === 'schedules') {
      const res = await api.getExams().catch(() => ({ success: false, exams: [] }));
      if (res.success && Array.isArray(res.exams)) {
        setExams(res.exams);
        setAdminCache('admin_exams_list', res.exams);
      }
    } else if (tab === 'questions') {
      const res = await api.getAdminQuestions().catch(() => ({ success: false, questions: [] }));
      if (res.success && Array.isArray(res.questions)) {
        setQuestions(res.questions);
        setAdminCache('admin_questions_list', res.questions);
      }
    } else if (tab === 'monitoring') {
      const res = await api.getAdminMonitoring().catch(() => ({ success: false, attempts: [], schedules: [] }));
      if (res.success) {
        const sessionList = res.sessions || res.attempts || [];
        setMonitoringSessions(sessionList);
        setAdminCache('admin_monitoring_list', sessionList);
      }
    } else if (tab === 'results') {
      const res = await api.getAdminResults().catch(() => ({ success: false, results: [] }));
      if (res.success && Array.isArray(res.results)) {
        setResultsList(res.results);
        setAdminCache('admin_results_list', res.results);
      }
    } else if (tab === 'levels') {
      const [levelsRes, regsRes] = await Promise.all([
        api.getExamLevels().catch(() => ({ success: false, levels: [] })),
        api.getExamRegistrationsAdmin().catch(() => ({ success: false, registrations: [] })),
      ]);
      if (levelsRes.success && Array.isArray(levelsRes.levels)) {
        setExamLevelsList(levelsRes.levels);
        setAdminCache('admin_exams_levels', levelsRes.levels);
      }
      if (regsRes.success && Array.isArray(regsRes.registrations)) {
        setRegistrationsList(regsRes.registrations);
        setAdminCache('admin_exams_regs', regsRes.registrations);
      }
    }
  };

  const loadAllData = async (
    targetTab: any = activeTab,
    includeWarmup = true
  ) => {
    const resolvedTab: 'schedules' | 'questions' | 'monitoring' | 'results' | 'levels' =
      typeof targetTab === 'string' ? (targetTab as any) : activeTab;
    try {
      if (exams.length === 0 && questions.length === 0 && !getAdminCache('admin_exams_list')) {
        setLoading(true);
      }
      // Critical-first: only block initial UI render on active tab + lightweight certification/level lists
      const [certsRes, levelsRes] = await Promise.all([
        api.getCertifications({ adminView: 'true' }).catch(() => ({ success: false, certifications: [] })),
        resolvedTab === 'levels'
          ? Promise.resolve(null)
          : api.getExamLevels().catch(() => ({ success: false, levels: [] })),
        loadTabData(resolvedTab),
      ]);

      applyCertsResponse(certsRes);
      if (levelsRes && levelsRes.success && Array.isArray(levelsRes.levels)) {
        setExamLevelsList(levelsRes.levels);
        setAdminCache('admin_exams_levels', levelsRes.levels);
      }
    } catch (err: any) {
      console.error('Failed to load examinations data:', err);
      showToast(err.message || 'Failed to load examination records', 'error');
    } finally {
      setLoading(false);
    }

    // Background warmup for KPI badge counts without blocking first paint (skips heavy monitoring unless clicked)
    if (includeWarmup) {
      setTimeout(() => {
        Promise.all([
          resolvedTab !== 'schedules' ? loadTabData('schedules') : Promise.resolve(),
          resolvedTab !== 'questions' ? loadTabData('questions') : Promise.resolve(),
          resolvedTab !== 'results' ? loadTabData('results') : Promise.resolve(),
          resolvedTab !== 'levels'
            ? api.getExamRegistrationsAdmin().then((regsRes) => {
                if (regsRes?.success && Array.isArray(regsRes.registrations)) {
                  setRegistrationsList(regsRes.registrations);
                  setAdminCache('admin_exams_regs', regsRes.registrations);
                }
              }).catch(() => {})
            : Promise.resolve(),
          api.getAdminCandidates().then((candsRes) => {
            if (candsRes?.success && Array.isArray(candsRes.candidates)) {
              setTotalCandidatesCount(candsRes.candidates.length);
              setAdminCache('admin_exams_cand_count', candsRes.candidates.length);
            }
          }).catch(() => {}),
        ]).catch(() => {});
      }, 60);
    }
  };

  useEffect(() => {
    loadAllData('schedules', true);
  }, []);

  useEffect(() => {
    // Lazy load tab data whenever user switches tabs
    loadTabData(activeTab);
  }, [activeTab]);

  useFirestoreRealtimeSync(['exams', 'questions', 'examLevels', 'examAttempts', 'results', 'examRegistrations'], () => {
    loadTabData(activeTab);
  }, [activeTab]);

  // Admin Proctoring Audit Handlers (Requirement 10)
  const handleOpenAuditModal = async (session: any) => {
    setSelectedAuditSession(session);
    setAuditNotes(session.proctorReviewNotes || '');
    setShowAuditModal(true);

    const attemptId = session.attemptId || session.id;
    if (attemptId && !session.candidatePhoto && !session.idCardPhoto) {
      try {
        setLoadingAuditDetail(true);
        const detailRes = await api.getAdminMonitoringSessionDetails(attemptId);
        if (detailRes?.success && detailRes.session) {
          setSelectedAuditSession((prev: any) =>
            prev && (prev.attemptId === attemptId || prev.id === attemptId)
              ? { ...prev, ...detailRes.session }
              : prev
          );
        }
      } catch (err) {
        console.error('Failed to fetch detailed monitoring evidence:', err);
      } finally {
        setLoadingAuditDetail(false);
      }
    }
  };

  const handleReviewSession = async (status: 'approved' | 'rejected' | 'flagged') => {
    if (!selectedAuditSession) return;
    try {
      setSubmittingReview(true);
      const res = await api.reviewSessionAdmin({
        scheduleId: selectedAuditSession.scheduleId,
        attemptId: selectedAuditSession.attemptId || selectedAuditSession.id,
        status,
        notes: auditNotes,
      });
      if (res.success) {
        showToast(`Proctoring session marked as ${status.toUpperCase()}`);
        setMonitoringSessions(prev =>
          prev.map(s =>
            (s.id === selectedAuditSession.id || s.scheduleId === selectedAuditSession.scheduleId)
              ? { ...s, proctorReviewStatus: status, proctorReviewNotes: auditNotes }
              : s
          )
        );
        setShowAuditModal(false);
      }
    } catch (e) {
      showToast('Failed to update session review status', 'error');
    } finally {
      setSubmittingReview(false);
    }
  };

  const handleExportProctoringReport = () => {
    try {
      const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(monitoringSessions, null, 2));
      const downloadAnchor = document.createElement('a');
      downloadAnchor.setAttribute('href', dataStr);
      downloadAnchor.setAttribute('download', `AIICQB_Proctoring_Report_${Date.now()}.json`);
      document.body.appendChild(downloadAnchor);
      downloadAnchor.click();
      downloadAnchor.remove();
      showToast('Proctoring audit report exported successfully!');
    } catch (err) {
      showToast('Failed to export proctoring report', 'error');
    }
  };

  // Live JSON validation for Bulk Import
  const jsonValidation = useMemo(() => {
    if (!jsonCode.trim()) {
      return { isValid: false, count: 0, error: 'JSON code cannot be empty.' };
    }
    try {
      const parsed = JSON.parse(jsonCode);
      const items = Array.isArray(parsed) ? parsed : [parsed];
      if (items.length === 0) {
        return { isValid: false, count: 0, error: 'JSON array is empty.' };
      }
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (!item.question && !item.title) {
          return { isValid: false, count: 0, error: `Item #${i + 1} is missing a "question" field.` };
        }
      }
      return { isValid: true, count: items.length, error: null };
    } catch (e: any) {
      return { isValid: false, count: 0, error: e.message };
    }
  }, [jsonCode]);

  // Bulk JSON Import Handler (Level-Wise)
  const handleBulkImportJson = async () => {
    if (!jsonValidation.isValid) {
      showToast(jsonValidation.error || 'Please provide valid JSON code.', 'error');
      return;
    }

    try {
      setImportingJson(true);
      const res = await api.bulkImportQuestionsAdmin({
        questions: jsonCode,
        defaultCertificationCode: jsonTargetCert,
        defaultLevel: jsonTargetLevel,
      });

      if (res.success) {
        showToast(`✓ Successfully imported ${res.importedCount || jsonValidation.count} questions for [${jsonTargetLevel}] into Question Bank!`);
        setShowJsonModal(false);
        await loadAllData();
      } else {
        showToast(res.message || 'Bulk import failed.', 'error');
      }
    } catch (err: any) {
      showToast(err.message || 'Failed to import JSON questions.', 'error');
    } finally {
      setImportingJson(false);
    }
  };

  const handleCopySample = () => {
    const sample = generateSampleJson(jsonTargetCert, jsonTargetLevel);
    setJsonCode(sample);
    navigator.clipboard?.writeText(sample);
    setCopiedSample(true);
    setTimeout(() => setCopiedSample(false), 2000);
    showToast(`Sample JSON for ${jsonTargetCert} [${jsonTargetLevel}] copied & loaded!`);
  };

  // Exam Form Handlers
  const handleOpenAddExam = () => {
    setEditingExam(null);
    const defaultCertCode = certificationsList[0]?.code || '';
    setExamForm({
      examCode: '',
      examName: '',
      certificationCode: defaultCertCode,
      scheduledDate: '',
      scheduledTime: '',
      durationMinutes: 90,
      passingCriteria: 50,
      mode: 'Online (AI Proctored)',
      status: 'Scheduled',
      candidatesCount: 0,
    });
    setShowExamModal(true);
  };

  const handleOpenEditExam = (exam: any) => {
    setEditingExam(exam);
    setExamForm({
      examCode: exam.examCode || exam.code || '',
      examName: exam.examName || exam.name || '',
      certificationCode: exam.certificationCode || '',
      scheduledDate: exam.dateFormatted || exam.scheduledDate || '',
      scheduledTime: exam.timeFormatted || exam.scheduledTime || '',
      durationMinutes: exam.durationMinutes || 90,
      passingCriteria: exam.passingCriteria ?? 50,
      mode: exam.mode || 'Online (AI Proctored)',
      status: exam.status || 'Scheduled',
      candidatesCount: exam.candidatesCount ?? 0,
    });
    setShowExamModal(true);
  };

  const handleSaveExam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (actionLoading) return;
    if (!examForm.examCode.trim() || !examForm.examName.trim()) {
      showToast('Exam code and name are required', 'error');
      return;
    }

    try {
      setActionLoading(true);
      if (editingExam) {
        const res = await api.updateAdminExam(editingExam.id || editingExam._id || editingExam.examCode, examForm);
        if (res.success) {
          showToast(`Exam ${examForm.examCode} updated!`);
          setShowExamModal(false);
          await loadAllData();
        } else {
          showToast(res.message || 'Failed to update exam window', 'error');
        }
      } else {
        const res = await api.createAdminExam(examForm);
        if (res.success) {
          showToast(`Exam ${examForm.examCode} scheduled!`);
          setShowExamModal(false);
          setExamPage(1);
          await loadAllData();
        } else {
          showToast(res.message || 'Failed to schedule exam window', 'error');
        }
      }
    } catch (err: any) {
      showToast(err.message || 'Failed to save exam window', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  // Direct Permanent Delete for Exams & Questions (No Confirmation Popup)
  const handleDeleteItemDirect = async (target: { type: 'exam' | 'question'; id: string; label: string }) => {
    if (!target?.id || deletingId) return;
    const { type, id, label } = target;
    try {
      setDeletingId(id);
      if (type === 'exam') {
        const res = await api.deleteAdminExam(id);
        if (!res.success) {
          showToast(res.message || 'Failed to delete exam', 'error');
          return;
        }
        setExams((prev) => prev.filter((e) => e.id !== id && e.examCode !== id));
        showToast(`Permanently deleted exam ${label}`);
      } else {
        const res = await api.deleteAdminQuestion(id);
        if (!res.success) {
          showToast(res.message || 'Failed to delete question', 'error');
          return;
        }
        setQuestions((prev) => prev.filter((q) => q.id !== id));
        showToast(`Permanently deleted question ${label}`);
      }
      await loadAllData();
    } catch (err: any) {
      await loadAllData();
      showToast(err.message || `Failed to delete ${type}`, 'error');
    } finally {
      setDeletingId(null);
    }
  };

  // Question Form Handlers
  const getDefaultPointsForCert = (certCode: string) =>
    (certCode || '').toUpperCase().includes('JD') ? 2 : 10;

  const handleOpenAddQuestion = () => {
    setEditingQuestion(null);
    const defaultCert =
      questionCertFilter !== 'All'
        ? questionCertFilter
        : certificationsList[0]?.code || 'AIICQB-ST-CP-001';
    const defaultLevel =
      questionLevelFilter !== 'All'
        ? questionLevelFilter
        : certificationsList[0]?.level || 'Foundation Level';
    setQuestionForm({
      certificationCode: defaultCert,
      level: defaultLevel,
      type: 'mcq',
      question: '',
      optionA: '',
      optionB: '',
      optionC: '',
      optionD: '',
      correctAnswer: 0,
      points: getDefaultPointsForCert(defaultCert),
      difficulty: 'Intermediate',
    });
    setShowQuestionModal(true);
  };

  const handleDownloadQuestionsPdf = async () => {
    if (filteredQuestions.length === 0) {
      showToast('No filtered questions to export as PDF.', 'error');
      return;
    }
    try {
      const matchedCert = certificationsList.find((c) => c.code === questionCertFilter);
      const res = await downloadQuestionsPdf(filteredQuestions, {
        certificationFilter: questionCertFilter,
        certificationLabel: matchedCert ? `${matchedCert.name} (${matchedCert.code})` : undefined,
        levelFilter: questionLevelFilter,
        searchQuery: questionSearch,
      });
      showToast(`Downloaded Q&A PDF (${res.count} questions, ${res.totalMarks} marks)`);
    } catch (err: any) {
      showToast(err?.message || 'Failed to generate Questions & Answers PDF', 'error');
    }
  };

  const handleOpenEditQuestion = (q: any) => {
    setEditingQuestion(q);
    setQuestionForm({
      certificationCode: q.certificationCode || q.certificationId || 'AIICQB-ST-CP-001',
      level: q.level || q.examLevel || 'Foundation Level',
      type: q.questionType || q.type || 'mcq',
      question: q.question || '',
      optionA: q.options?.[0] || '',
      optionB: q.options?.[1] || '',
      optionC: q.options?.[2] || '',
      optionD: q.options?.[3] || '',
      correctAnswer: q.correctAnswer ?? q.correctOptionIndex ?? 0,
      points: q.points || 10,
      difficulty: q.difficulty || 'Intermediate',
    });
    setShowQuestionModal(true);
  };

  const handleSaveQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (actionLoading) return;
    if (!questionForm.question.trim()) {
      showToast('Please enter question prompt', 'error');
      return;
    }

    const cleanOpts = [
      questionForm.optionA.trim(),
      questionForm.optionB.trim(),
      questionForm.optionC.trim(),
      questionForm.optionD.trim(),
    ].filter(Boolean);

    if (cleanOpts.length < 2) {
      showToast('Please provide at least 2 answer options', 'error');
      return;
    }

    const payload = {
      certificationCode: questionForm.certificationCode,
      level: questionForm.level || 'Foundation Level',
      examLevel: questionForm.level || 'Foundation Level',
      type: questionForm.type,
      question: questionForm.question.trim(),
      options: cleanOpts,
      correctOptionIndex: Number(questionForm.correctAnswer),
      correctAnswer: Number(questionForm.correctAnswer),
      points: Number(questionForm.points) || getDefaultPointsForCert(questionForm.certificationCode),
      difficulty: questionForm.difficulty,
    };

    try {
      setActionLoading(true);
      if (editingQuestion) {
        const res = await api.updateAdminQuestion(editingQuestion.id, payload);
        if (res.success) {
          showToast('Question updated!');
          setShowQuestionModal(false);
          await loadAllData();
        } else {
          showToast(res.message || 'Failed to update question', 'error');
        }
      } else {
        const res = await api.createAdminQuestion(payload);
        if (res.success) {
          showToast('Question added to Question Bank!');
          setShowQuestionModal(false);
          setQuestionPage(1);
          await loadAllData();
        } else {
          showToast(res.message || 'Failed to create question', 'error');
        }
      }
    } catch (err: any) {
      showToast(err.message || 'Failed to save question', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  const getCertActiveStatus = (certCode?: string, certId?: string): 'Active' | 'Inactive' => {
    const cCode = (certCode || '').toLowerCase().trim();
    const cId = (certId || '').toLowerCase().trim();
    const matched = certificationsList.find(
      (c) =>
        (cId && c.id?.toLowerCase().trim() === cId) ||
        (cCode && c.code?.toLowerCase().trim() === cCode)
    );
    if (!matched) return 'Active';
    const st = (matched.status || 'Active').toLowerCase().trim();
    return st === 'active' || st === 'published' ? 'Active' : 'Inactive';
  };

  const filteredCertOptionsByStatus = useMemo(() => {
    return certificationsList.filter((c) => {
      if (questionCertStatusFilter === 'All') return true;
      const st = (c.status || 'Active').toLowerCase().trim();
      const isAct = st === 'active' || st === 'published';
      return questionCertStatusFilter === 'Active' ? isAct : !isAct;
    });
  }, [certificationsList, questionCertStatusFilter]);

  // Filtered Lists
  const filteredExams = useMemo(() => {
    const qExam = deferredExamSearch.toLowerCase();
    return exams.filter((e) => {
      const matchesSearch =
        qExam === '' ||
        (e.examName || e.name || '').toLowerCase().includes(qExam) ||
        (e.examCode || e.code || '').toLowerCase().includes(qExam) ||
        (e.certificationCode || '').toLowerCase().includes(qExam);

      const matchesStatus =
        examStatusFilter === 'All' ||
        e.status?.toLowerCase() === examStatusFilter.toLowerCase();

      const matchesCert =
        examCertFilter === 'All' ||
        (e.certificationCode || '').toLowerCase() === examCertFilter.toLowerCase();

      const certAct = getCertActiveStatus(e.certificationCode, e.certificationId);
      const matchesCertStatus =
        questionCertStatusFilter === 'All' || certAct === questionCertStatusFilter;

      const eLvl = (e.level || e.examLevel || 'Foundation Level').toLowerCase();
      const matchesLevel =
        examLevelFilter === 'All' ||
        eLvl.includes(examLevelFilter.replace(' Level', '').toLowerCase());

      return matchesSearch && matchesStatus && matchesCert && matchesCertStatus && matchesLevel;
    });
  }, [exams, deferredExamSearch, examStatusFilter, examCertFilter, examLevelFilter, questionCertStatusFilter, certificationsList]);

  // Questions filtered by Certificate Status + selected Certification dropdown + Search (drives dynamic level pill counts)
  const questionsByCertAndSearch = useMemo(() => {
    const selectedCertObj =
      questionCertFilter === 'All'
        ? null
        : certificationsList.find(
            (c) =>
              (c.code || '').toLowerCase().trim() === questionCertFilter.toLowerCase().trim() ||
              (c.id || '').toLowerCase().trim() === questionCertFilter.toLowerCase().trim()
          );

    const searchVal = deferredQuestionSearch.toLowerCase().trim();
    return questions.filter((q) => {
      const certCode = (q.certificationCode || '').toLowerCase().trim();
      const certId = (q.certificationId || '').toLowerCase().trim();
      const filterVal = questionCertFilter.toLowerCase().trim();

      const certStatus = getCertActiveStatus(q.certificationCode, q.certificationId);
      const matchesCertStatus =
        questionCertStatusFilter === 'All' || certStatus === questionCertStatusFilter;

      const matchesCert =
        questionCertFilter === 'All' ||
        certCode === filterVal ||
        certId === filterVal ||
        (certCode && certCode.includes(filterVal)) ||
        (selectedCertObj &&
          ((selectedCertObj.id && certId === selectedCertObj.id.toLowerCase().trim()) ||
            (selectedCertObj.code && certCode === selectedCertObj.code.toLowerCase().trim())));

      const matchesSearch =
        searchVal === '' ||
        (q.question || '').toLowerCase().includes(searchVal) ||
        certCode.includes(searchVal) ||
        certId.includes(searchVal) ||
        (q.id || '').toLowerCase().includes(searchVal);

      return matchesCertStatus && matchesCert && matchesSearch;
    });
  }, [questions, certificationsList, questionCertStatusFilter, questionCertFilter, deferredQuestionSearch]);

  const filteredQuestions = useMemo(() => {
    return questionsByCertAndSearch.filter((q) => {
      const qLevel = (q.level || q.examLevel || 'Foundation Level').toLowerCase().trim();
      // Strict level filter: if a specific level is selected, match ONLY that level and strictly exclude others
      return (
        questionLevelFilter === 'All' ||
        qLevel === questionLevelFilter.toLowerCase().trim()
      );
    });
  }, [questionsByCertAndSearch, questionLevelFilter]);

  const paginatedQuestions = useMemo(() => {
    const start = (questionPage - 1) * questionPageSize;
    return filteredQuestions.slice(start, start + questionPageSize);
  }, [filteredQuestions, questionPage, questionPageSize]);

  useEffect(() => {
    const maxPage = Math.max(1, Math.ceil(filteredQuestions.length / questionPageSize));
    if (questionPage > maxPage) {
      setQuestionPage(maxPage);
    }
  }, [filteredQuestions.length, questionPageSize, questionPage]);

  useEffect(() => {
    setSelectedQuestionIds((prev) => {
      if (prev.length === 0) return prev;
      const existingIds = new Set(questions.map((q) => String(q.id || q._firestoreDocId)));
      const next = prev.filter((id) => existingIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [questions]);

  const allPageSelected =
    paginatedQuestions.length > 0 &&
    paginatedQuestions.every((q) => selectedQuestionIds.includes(String(q.id || q._firestoreDocId)));

  const toggleSelectAllOnPage = () => {
    const pageIds = paginatedQuestions
      .map((q) => String(q.id || q._firestoreDocId || ''))
      .filter(Boolean);
    if (pageIds.length === 0) return;
    setSelectedQuestionIds((prev) => {
      if (allPageSelected) {
        const pageSet = new Set(pageIds);
        return prev.filter((id) => !pageSet.has(id));
      }
      const next = new Set(prev);
      pageIds.forEach((id) => next.add(id));
      return Array.from(next);
    });
  };

  const toggleSelectQuestion = (id: string) => {
    const cleanId = String(id || '').trim();
    if (!cleanId) return;
    setSelectedQuestionIds((prev) =>
      prev.includes(cleanId) ? prev.filter((item) => item !== cleanId) : [...prev, cleanId]
    );
  };

  // Direct Non-Blocking Bulk Delete (No popup, no warning, no spinner, no UI blocking)
  const handleBulkDeleteQuestions = () => {
    if (selectedQuestionIds.length === 0) return;
    const idsToDelete = selectedQuestionIds.filter(
      (id) => id && !bulkDeleteInFlightIdsRef.current.has(id)
    );
    if (idsToDelete.length === 0) {
      setSelectedQuestionIds([]);
      return;
    }

    idsToDelete.forEach((id) => bulkDeleteInFlightIdsRef.current.add(id));
    setSelectedQuestionIds([]);

    void api
      .bulkDeleteAdminQuestions(idsToDelete)
      .then((res) => {
        if (!res || !res.success) {
          console.error('[QuestionBank BulkDelete] Server rejected batch deletion:', res?.message || res);
          return;
        }
        const confirmedDeleted = new Set<string>(
          (Array.isArray(res.deletedIds) && res.deletedIds.length > 0 ? res.deletedIds : idsToDelete).map((id: any) =>
            String(id)
          )
        );
        setQuestions((prev) => {
          const next = prev.filter(
            (q) =>
              !confirmedDeleted.has(String(q.id || '')) &&
              !confirmedDeleted.has(String(q._firestoreDocId || ''))
          );
          setAdminCache('admin_questions_list', next);
          return next;
        });
      })
      .catch((err) => {
        console.error('[QuestionBank BulkDelete] Background Firestore deletion failed:', err);
      })
      .finally(() => {
        idsToDelete.forEach((id) => bulkDeleteInFlightIdsRef.current.delete(id));
      });
  };

  const VIOLATION_FILTER_OPTIONS = [
    'All',
    'Candidate Identity Mismatch',
    'Multiple Person Detected',
    'Candidate Face Not Visible',
    'Candidate Left Camera View',
    'Unauthorized External Monitor',
    'Display Configuration Changed',
    'Browser Tab Switched',
    'Fullscreen Exited',
    'Screen Sharing Interrupted',
  ];

  const monitoringExamOptions = useMemo(() => {
    const names = new Set<string>();
    monitoringSessions.forEach((s) => {
      if (s.certificationName) names.add(s.certificationName);
    });
    return ['All', ...Array.from(names)];
  }, [monitoringSessions]);

  const filteredMonitoring = useMemo(() => {
    return monitoringSessions.filter((s) => {
      if (monitoringExamFilter !== 'All' && s.certificationName !== monitoringExamFilter) {
        return false;
      }
      if (monitoringViolationFilter !== 'All') {
        const hasType = Array.isArray(s.events) && s.events.some(
          (e: any) => String(e.violationType || e.eventType) === monitoringViolationFilter
        );
        if (!hasType) return false;
      }
      if (monitoringDateFilter) {
        const dStr = monitoringDateFilter.slice(0, 10);
        const startMatches = String(s.startTime || '').slice(0, 10) === dStr;
        const evtMatches = Array.isArray(s.events) && s.events.some(
          (e: any) => String(e.timestamp || '').slice(0, 10) === dStr
        );
        if (!startMatches && !evtMatches) return false;
      }
      if (!monitoringSearch.trim()) return true;
      const q = monitoringSearch.toLowerCase();
      return (
        (s.candidateName || '').toLowerCase().includes(q) ||
        (s.candidateId || '').toLowerCase().includes(q) ||
        (s.candidateEmail || '').toLowerCase().includes(q) ||
        (s.certificationName || '').toLowerCase().includes(q) ||
        (s.certificationCode || '').toLowerCase().includes(q)
      );
    });
  }, [monitoringSessions, monitoringSearch, monitoringExamFilter, monitoringViolationFilter, monitoringDateFilter]);

  const isResultPassed = (r: any) => {
    const threshold = Number(r?.passingThreshold ?? r?.passingPercentage ?? 50);
    return typeof r?.passed === 'boolean' ? r.passed : Number(r?.percentage ?? 0) >= threshold;
  };

  const filteredResults = useMemo(() => {
    return resultsList.filter((r) => {
      const isPass = isResultPassed(r);
      if (resultFilter === 'PASSED' && !isPass) return false;
      if (resultFilter === 'FAILED' && isPass) return false;

      if (resultSearch.trim()) {
        const q = resultSearch.toLowerCase();
        const candName = (r.candidateName || '').toLowerCase();
        const candId = (r.candidateId || '').toLowerCase();
        const certName = (r.certificationName || '').toLowerCase();
        const certCode = (r.certificationCode || '').toLowerCase();
        const email = (r.candidateEmail || '').toLowerCase();
        return (
          candName.includes(q) ||
          candId.includes(q) ||
          certName.includes(q) ||
          certCode.includes(q) ||
          email.includes(q)
        );
      }
      return true;
    });
  }, [resultsList, resultFilter, resultSearch]);

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed top-4 right-4 sm:top-5 sm:right-5 z-50 px-4 py-3 rounded-xl shadow-xl flex items-center space-x-2 text-xs font-bold border transition-all max-w-[90vw] sm:max-w-md ${toast.type === 'success'
            ? 'bg-green-50 border-green-200 text-green-800'
            : 'bg-red-50 border-red-200 text-red-800'
            }`}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-green-600 flex-shrink-0" />
          ) : (
            <ShieldAlert className="w-4 h-4 text-red-600 flex-shrink-0" />
          )}
          <span className="truncate">{toast.message}</span>
        </div>
      )}

      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div>
          <div className="flex items-center flex-wrap gap-2">
            <h1 className="text-xl sm:text-2xl font-black text-[#10264B]">
              Examination & Assessment Management
            </h1>
            <span className="text-[11px] sm:text-xs bg-[#10264B]/10 text-[#10264B] px-2.5 py-0.5 rounded-full font-bold">
              Super Admin
            </span>
          </div>
          <p className="text-xs text-gray-500 mt-0.5">
            Schedule proctored exam windows, manage the Question Bank, import questions via JSON, monitor live candidate sessions, and approve assessment results.
          </p>
        </div>

        <div className="flex items-center space-x-2 self-stretch sm:self-auto">
          <button
            onClick={loadAllData}
            disabled={loading}
            className="p-2 sm:p-2.5 bg-white border border-gray-200 hover:bg-gray-50 text-gray-600 rounded-lg text-xs font-semibold shadow-sm transition-colors flex items-center justify-center cursor-pointer"
            title="Refresh All"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-[#F47716]' : ''}`} />
          </button>

          {activeTab === 'schedules' && (
            <button
              onClick={handleOpenAddExam}
              className="flex-1 sm:flex-none px-4 py-2.5 bg-[#F47716] hover:bg-[#DC660E] text-white font-bold text-xs rounded-lg shadow-sm transition-all flex items-center justify-center space-x-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Schedule New Exam</span>
            </button>
          )}

          {activeTab === 'questions' && (
            <div className="flex items-center space-x-2">
              <button
                onClick={() => setShowJsonModal(true)}
                className="px-3.5 py-2.5 bg-[#10264B] hover:bg-[#1E3A6E] text-white font-bold text-xs rounded-lg shadow-sm transition-all flex items-center space-x-1.5 cursor-pointer"
                title="Add multiple questions using JSON code"
              >
                <Code2 className="w-4 h-4 text-[#F47716]" />
                <span>Bulk Import JSON Code</span>
              </button>
              <button
                onClick={handleOpenAddQuestion}
                className="px-3.5 py-2.5 bg-[#F47716] hover:bg-[#DC660E] text-white font-bold text-xs rounded-lg shadow-sm transition-all flex items-center space-x-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Add Question</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* 4 Pastel Statistics Cards matching Super Admin Portal Design */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div
          onClick={() => setActiveTab('schedules')}
          className={`rounded-2xl p-4 sm:p-5 border transition-all flex items-center space-x-3.5 cursor-pointer bg-gradient-to-br from-[#FFF3E6] to-[#FFECD9] ${
            activeTab === 'schedules'
              ? 'border-[#F47716]/50 shadow-sm ring-1 ring-[#F47716]/30'
              : 'border-[#FDE2C8] hover:border-[#F47716]/40'
          }`}
        >
          <div className="w-11 h-11 rounded-xl bg-white/90 text-[#F47716] border border-[#FDE2C8] flex items-center justify-center flex-shrink-0 shadow-sm">
            <CalendarCheck className="w-6 h-6" />
          </div>
          <div>
            <div className="text-[11px] font-bold text-[#0A1F3D]">Scheduled Exams</div>
            <div className="text-2xl font-black text-[#0A1F3D] leading-tight mt-0.5">{exams.length}</div>
          </div>
        </div>

        <div
          onClick={() => setActiveTab('questions')}
          className={`rounded-2xl p-4 sm:p-5 border transition-all flex items-center space-x-3.5 cursor-pointer bg-gradient-to-br from-[#EAF4FF] to-[#E0EEFF] ${
            activeTab === 'questions'
              ? 'border-[#2563EB]/50 shadow-sm ring-1 ring-[#2563EB]/30'
              : 'border-[#D4E7FC] hover:border-[#2563EB]/40'
          }`}
        >
          <div className="w-11 h-11 rounded-xl bg-white/90 text-[#2563EB] border border-[#D4E7FC] flex items-center justify-center flex-shrink-0 shadow-sm">
            <Layers className="w-6 h-6" />
          </div>
          <div>
            <div className="text-[11px] font-bold text-[#0A1F3D]">Question Bank Items</div>
            <div className="text-2xl font-black text-[#0A1F3D] leading-tight mt-0.5">{questions.length}</div>
          </div>
        </div>

        <div
          onClick={() => setActiveTab('monitoring')}
          className={`rounded-2xl p-4 sm:p-5 border transition-all flex items-center space-x-3.5 cursor-pointer bg-gradient-to-br from-[#EAFBF0] to-[#DFF7E8] ${
            activeTab === 'monitoring'
              ? 'border-[#16A34A]/50 shadow-sm ring-1 ring-[#16A34A]/30'
              : 'border-[#CEF2DB] hover:border-[#16A34A]/40'
          }`}
        >
          <div className="w-11 h-11 rounded-xl bg-white/90 text-[#16A34A] border border-[#CEF2DB] flex items-center justify-center flex-shrink-0 shadow-sm">
            <Users className="w-6 h-6" />
          </div>
          <div>
            <div className="text-[11px] font-bold text-[#0A1F3D]">Total Candidates</div>
            <div className="text-2xl font-black text-[#0A1F3D] leading-tight mt-0.5">
              {totalCandidatesCount || registrationsList.length}
            </div>
          </div>
        </div>

        <div
          onClick={() => setActiveTab('results')}
          className={`rounded-2xl p-4 sm:p-5 border transition-all flex items-center space-x-3.5 cursor-pointer bg-gradient-to-br from-[#F3EEFF] to-[#ECE4FF] ${
            activeTab === 'results'
              ? 'border-[#7C3AED]/50 shadow-sm ring-1 ring-[#7C3AED]/30'
              : 'border-[#E4DAFC] hover:border-[#7C3AED]/40'
          }`}
        >
          <div className="w-11 h-11 rounded-xl bg-white/90 text-[#7C3AED] border border-[#E4DAFC] flex items-center justify-center flex-shrink-0 shadow-sm">
            <FileCheck2 className="w-6 h-6" />
          </div>
          <div>
            <div className="text-[11px] font-bold text-[#0A1F3D]">Results Approved</div>
            <div className="text-2xl font-black text-[#0A1F3D] leading-tight mt-0.5">{resultsList.length}</div>
          </div>
        </div>
      </div>

      {/* Pill Module Tabs Navigation */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <button
          onClick={() => setActiveTab('schedules')}
          className={`flex items-center space-x-2 py-2.5 px-4 font-bold rounded-xl whitespace-nowrap cursor-pointer transition-all ${
            activeTab === 'schedules'
              ? 'bg-[#F47716] text-white shadow-sm'
              : 'bg-white border border-slate-200 text-[#0A1D37] hover:bg-slate-50'
          }`}
        >
          <CalendarCheck className="w-4 h-4" />
          <span>Scheduled Examinations ({exams.length})</span>
        </button>

        <button
          onClick={() => setActiveTab('questions')}
          className={`flex items-center space-x-2 py-2.5 px-4 font-bold rounded-xl whitespace-nowrap cursor-pointer transition-all ${
            activeTab === 'questions'
              ? 'bg-[#F47716] text-white shadow-sm'
              : 'bg-white border border-slate-200 text-[#0A1D37] hover:bg-slate-50'
          }`}
        >
          <Layers className="w-4 h-4" />
          <span>Question Bank ({questions.length})</span>
        </button>

        <button
          onClick={() => setActiveTab('monitoring')}
          className={`flex items-center space-x-2 py-2.5 px-4 font-bold rounded-xl whitespace-nowrap cursor-pointer transition-all ${
            activeTab === 'monitoring'
              ? 'bg-[#F47716] text-white shadow-sm'
              : 'bg-white border border-slate-200 text-[#0A1D37] hover:bg-slate-50'
          }`}
        >
          <Shield className="w-4 h-4" />
          <span>Live Exam Monitoring</span>
        </button>

        <button
          onClick={() => setActiveTab('results')}
          className={`flex items-center space-x-2 py-2.5 px-4 font-bold rounded-xl whitespace-nowrap cursor-pointer transition-all ${
            activeTab === 'results'
              ? 'bg-[#F47716] text-white shadow-sm'
              : 'bg-white border border-slate-200 text-[#0A1D37] hover:bg-slate-50'
          }`}
        >
          <Award className="w-4 h-4" />
          <span>Result Management &amp; Scorecards ({resultsList.length})</span>
        </button>

        <button
          onClick={() => setActiveTab('levels')}
          className={`flex items-center space-x-2 py-2.5 px-4 font-bold rounded-xl whitespace-nowrap cursor-pointer transition-all ${
            activeTab === 'levels'
              ? 'bg-[#F47716] text-white shadow-sm'
              : 'bg-white border border-slate-200 text-[#0A1D37] hover:bg-slate-50'
          }`}
        >
          <Settings className="w-4 h-4" />
          <span>Exam Level Configuration ({examLevelsList.length})</span>
        </button>
      </div>

      {/* ======================================================== */}
      {/* TAB 1: SCHEDULED EXAMINATIONS                            */}
      {/* ======================================================== */}
      {activeTab === 'schedules' && (
        <div className="space-y-4">
      {/* Search & Filter Bar */}
          <div className="bg-white rounded-xl border border-slate-200 p-3 shadow-sm flex flex-wrap items-center gap-2.5 text-xs">
            <select
              value={examStatusFilter}
              onChange={(e) => {
                setExamStatusFilter(e.target.value);
                setExamPage(1);
              }}
              className="h-9 px-3 bg-slate-50 border border-slate-200 rounded-lg font-bold text-[#0A1D37] focus:outline-none cursor-pointer"
            >
              <option value="All">All Status ({exams.length})</option>
              <option value="Scheduled">Scheduled</option>
              <option value="Active">Active</option>
              <option value="Completed">Completed</option>
            </select>

            <select
              value={questionCertStatusFilter}
              onChange={(e) => {
                setQuestionCertStatusFilter(e.target.value as 'All' | 'Active' | 'Inactive');
                setExamCertFilter('All');
                setExamPage(1);
              }}
              className="h-9 px-3 bg-slate-50 border border-slate-200 rounded-lg font-bold text-[#0A1D37] focus:outline-none cursor-pointer"
            >
              <option value="All">All Certificates</option>
              <option value="Active">Active Certificates Only</option>
              <option value="Inactive">Inactive Certificates Only</option>
            </select>

            <select
              value={examCertFilter}
              onChange={(e) => {
                setExamCertFilter(e.target.value);
                setExamPage(1);
              }}
              className="h-9 px-3 bg-slate-50 border border-slate-200 rounded-lg font-bold text-[#0A1D37] focus:outline-none cursor-pointer max-w-[240px]"
            >
              <option value="All">All Certifications</option>
              {filteredCertOptionsByStatus.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name} ({c.code}){c.status && c.status.toLowerCase() !== 'active' && c.status.toLowerCase() !== 'published' ? ` [${c.status}]` : ''}
                </option>
              ))}
            </select>

            <select
              value={examLevelFilter}
              onChange={(e) => {
                setExamLevelFilter(e.target.value);
                setExamPage(1);
              }}
              className="h-9 px-3 bg-slate-50 border border-slate-200 rounded-lg font-bold text-[#0A1D37] focus:outline-none cursor-pointer"
            >
              <option value="All">All Exam Levels</option>
              {EXAM_LEVELS.map((lvl) => (
                <option key={lvl} value={lvl}>
                  {lvl}
                </option>
              ))}
            </select>

            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={examSearch}
                onChange={(e) => {
                  setExamSearch(e.target.value);
                  setExamPage(1);
                }}
                placeholder="Search exam title, code or certification..."
                className="w-full h-9 pl-9 pr-3.5 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#F47716]/25 focus:border-[#F47716] font-medium"
              />
            </div>
            {examSearch && (
              <button
                onClick={() => setExamSearch('')}
                className="text-xs font-bold text-slate-400 hover:text-red-600 px-2 cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>

          {/* Mobile Card View (< md) */}
          <div className="block md:hidden space-y-3">
            {!loading && filteredExams.length === 0 ? (
              <div className="bg-white p-8 rounded-xl border border-gray-200 text-center text-gray-500">
                <p className="font-bold text-sm text-[#10264B]">No scheduled exams found</p>
                <p className="text-xs text-gray-400 mt-1">Click "Schedule New Exam" to schedule an assessment window.</p>
              </div>
            ) : (
              filteredExams
                .slice((examPage - 1) * examPageSize, examPage * examPageSize)
                .map((exam) => (
                <div key={exam.id || exam.examCode} className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm space-y-3">
                  <div className="flex items-start justify-between gap-2 border-b pb-2">
                    <div>
                      <span className="font-mono font-bold text-sm text-[#F47716] block">{exam.examCode}</span>
                      <p className="font-bold text-[#10264B] text-xs mt-0.5">{exam.examName}</p>
                    </div>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-[#10264B] border border-blue-200">
                      {exam.status || 'Scheduled'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs text-gray-600">
                    <div>
                      <p className="text-[10px] text-gray-400 font-medium">Date & Time</p>
                      <p className="font-semibold">{exam.dateFormatted || exam.scheduledDate}</p>
                      <p className="text-[11px] text-gray-400 font-mono">{exam.timeFormatted || exam.scheduledTime}</p>
                    </div>
                    <div>
                      <p className="text-[10px] text-gray-400 font-medium">Duration & Enrolled</p>
                      <p className="font-semibold">{exam.durationMinutes || 90} Mins</p>
                      <p className="text-[11px] text-[#F47716] font-bold">{exam.candidatesCount || 0} Candidates</p>
                    </div>
                  </div>

                  <div className="flex items-center justify-end space-x-2 pt-2 border-t">
                    <button
                      onClick={() => handleOpenEditExam(exam)}
                      className="px-3 py-1.5 rounded-lg bg-blue-50 text-blue-600 hover:bg-blue-100 text-xs font-semibold flex items-center space-x-1 cursor-pointer"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                      <span>Edit</span>
                    </button>
                    <button
                      onClick={() => handleDeleteItemDirect({ type: 'exam', id: exam.id || exam._id || exam.examCode, label: exam.examCode })}
                      disabled={deletingId === (exam.id || exam._id || exam.examCode)}
                      className="px-3 py-1.5 rounded-lg bg-red-50 text-red-600 hover:bg-red-100 text-xs font-semibold flex items-center space-x-1 cursor-pointer"
                    >
                      {deletingId === (exam.id || exam._id || exam.examCode) ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                      <span>Delete</span>
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Desktop Table View (>= md) */}
          <div className="hidden md:block bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="w-full">
              <table className="w-full table-fixed text-left text-[11px]">
                <thead className="bg-[#0A1D37] text-white font-bold text-[10.5px]">
                  <tr>
                    <th className="py-3 px-2 text-center w-[4%]">#</th>
                    <th className="py-3 px-2 w-[12%]">Exam Code</th>
                    <th className="py-3 px-2 w-[16%]">Examination Title</th>
                    <th className="py-3 px-2 w-[12%]">Certification</th>
                    <th className="py-3 px-2 w-[9%]">Level</th>
                    <th className="py-3 px-2 w-[15%]">Scheduled Date &amp; Time</th>
                    <th className="py-3 px-2 w-[7%]">Duration</th>
                    <th className="py-3 px-2 w-[8%]">Candidates</th>
                    <th className="py-3 px-2 w-[9%]">Status</th>
                    <th className="py-3 px-2 text-right w-[8%]">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {!loading && filteredExams.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-12 text-center text-gray-500">
                        <p className="font-bold text-sm text-[#10264B]">No scheduled exams found</p>
                        <p className="text-xs text-gray-400 mt-1">Click "Schedule New Exam" to create an assessment window.</p>
                      </td>
                    </tr>
                  ) : (
                    filteredExams
                      .slice((examPage - 1) * examPageSize, examPage * examPageSize)
                      .map((exam, idx) => {
                        const rowLvl = exam.level || exam.examLevel || 'Foundation';
                        const isLvlProf = rowLvl.toLowerCase().includes('professional');
                        const isLvlExp = rowLvl.toLowerCase().includes('expert');
                        const lvlDot = isLvlExp
                          ? 'bg-[#7C3AED]'
                          : isLvlProf
                            ? 'bg-[#2563EB]'
                            : 'bg-[#16A34A]';
                        const lvlClass = isLvlExp
                          ? 'bg-[#F3E8FF] text-[#6B21A8] border-[#E9D5FF]'
                          : isLvlProf
                            ? 'bg-[#DBEAFE] text-[#1D4ED8] border-[#BFDBFE]'
                            : 'bg-[#DCFCE7] text-[#15803D] border-[#BBF7D0]';
                        const stLower = String(exam.status || 'Scheduled').toLowerCase();
                        const stPill =
                          stLower === 'completed'
                            ? 'bg-[#F3E8FF] text-[#6B21A8] border-[#E9D5FF]'
                            : stLower === 'active' || stLower.includes('progress')
                              ? 'bg-[#DBEAFE] text-[#1D4ED8] border-[#BFDBFE]'
                              : stLower === 'draft'
                                ? 'bg-[#FFEDD5] text-[#C2410C] border-[#FED7AA]'
                                : 'bg-[#DCFCE7] text-[#15803D] border-[#BBF7D0]';
                        return (
                          <tr key={exam.id || exam.examCode} className="hover:bg-slate-50/80 transition-colors">
                            <td className="py-3 px-2 text-center font-bold text-slate-600">
                              {(examPage - 1) * examPageSize + idx + 1}
                            </td>
                            <td className="py-3 px-2">
                              <span className="inline-block max-w-full truncate px-2 py-0.5 rounded-full bg-[#EEF2F7] border border-slate-200 font-mono font-bold text-[#0A1F3D] text-[10px]" title={exam.examCode}>
                                {exam.examCode}
                              </span>
                            </td>
                            <td className="py-3 px-2">
                              <div className="font-bold text-[#0A1F3D] text-[11.5px] leading-snug">{exam.examName}</div>
                            </td>
                            <td className="py-3 px-2">
                              <span className="inline-block max-w-full truncate px-2 py-0.5 rounded-full bg-[#EEF2F7] border border-slate-200 font-mono font-semibold text-[#0A1F3D] text-[10px]" title={exam.certificationCode || 'AIICQB-CERT'}>
                                {exam.certificationCode || 'AIICQB-CERT'}
                              </span>
                            </td>
                            <td className="py-3 px-2">
                              <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${lvlClass}`}>
                                <span className={`w-1.5 h-1.5 rounded-full ${lvlDot}`} />
                                <span>{rowLvl.replace(' Level', '')}</span>
                              </span>
                            </td>
                            <td className="py-3 px-2 text-slate-700 font-medium">
                              <div className="flex items-center gap-1">
                                <CalendarCheck className="w-3 h-3 text-slate-400 flex-shrink-0" />
                                <span className="truncate">{exam.dateFormatted || exam.scheduledDate}</span>
                              </div>
                              <div className="text-[10px] text-slate-400 pl-4 font-mono truncate">
                                {exam.timeFormatted || exam.scheduledTime}
                              </div>
                            </td>
                            <td className="py-3 px-2 font-bold text-slate-700 whitespace-nowrap">
                              {exam.durationMinutes || 90} min
                            </td>
                            <td className="py-3 px-2 font-bold text-[#0A1D37] whitespace-nowrap">
                              <span className="inline-flex items-center gap-1">
                                <Users className="w-3 h-3 text-slate-400" />
                                <span>{exam.candidatesCount || 0}</span>
                              </span>
                            </td>
                            <td className="py-3 px-2">
                              <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${stPill}`}>
                                <CheckCircle2 className="w-3 h-3 flex-shrink-0" />
                                <span>{exam.status || 'Scheduled'}</span>
                              </span>
                            </td>
                            <td className="py-3 px-2 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  onClick={() => handleOpenEditExam(exam)}
                                  className="w-7 h-7 rounded-lg border border-slate-200 bg-white hover:bg-blue-50 text-blue-600 inline-flex items-center justify-center transition-colors cursor-pointer"
                                  title="Edit Exam Window"
                                >
                                  <Edit2 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  onClick={() => handleDeleteItemDirect({ type: 'exam', id: exam.id || exam._id || exam.examCode, label: exam.examCode })}
                                  disabled={deletingId === (exam.id || exam._id || exam.examCode)}
                                  className="w-7 h-7 rounded-lg border border-rose-200 bg-rose-50/50 hover:bg-rose-100 text-rose-600 inline-flex items-center justify-center transition-colors cursor-pointer"
                                  title="Delete Exam"
                                >
                                  {deletingId === (exam.id || exam._id || exam.examCode) ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                  )}
                </tbody>
              </table>
            </div>

            <AdminPagination
              currentPage={examPage}
              totalRecords={filteredExams.length}
              pageSize={examPageSize}
              onPageChange={(page) => setExamPage(page)}
              onPageSizeChange={(size) => {
                setExamPageSize(size);
                setExamPage(1);
              }}
              pageSizeOptions={[10, 25, 50, 100]}
            />
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* TAB 2: QUESTION BANK MANAGEMENT                          */}
      {/* ======================================================== */}
      {activeTab === 'questions' && (
        <div className="space-y-4">
          {/* Quick Exam Level & Certificate Status Filter Pills */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              {[
                { id: 'All', label: 'All Levels', count: questionsByCertAndSearch.length },
                {
                  id: 'Foundation Level',
                  label: 'Foundation Level Only',
                  count: questionsByCertAndSearch.filter(
                    (q) => (q.level || q.examLevel || '').toLowerCase().trim() === 'foundation level'
                  ).length,
                },
                {
                  id: 'Professional Level',
                  label: 'Professional Level Only',
                  count: questionsByCertAndSearch.filter(
                    (q) => (q.level || q.examLevel || '').toLowerCase().trim() === 'professional level'
                  ).length,
                },
                {
                  id: 'Expert Level',
                  label: 'Expert Level Only',
                  count: questionsByCertAndSearch.filter(
                    (q) => (q.level || q.examLevel || '').toLowerCase().trim() === 'expert level'
                  ).length,
                },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setQuestionLevelFilter(tab.id);
                    setQuestionPage(1);
                  }}
                  className={`h-9 px-3.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center space-x-2 whitespace-nowrap ${
                    questionLevelFilter === tab.id
                      ? 'bg-[#F47716] text-white shadow-sm ring-2 ring-[#F47716]/30'
                      : 'bg-white border border-gray-200 text-gray-700 hover:bg-slate-50'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono ${
                    questionLevelFilter === tab.id ? 'bg-white/25 text-white' : 'bg-slate-100 text-gray-700'
                  }`}>
                    {tab.count}
                  </span>
                </button>
              ))}
            </div>

            {/* Active / Inactive Certificate Visibility Filter */}
            <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-xl p-1 shadow-2xs">
              {(['Active', 'All', 'Inactive'] as const).map((statusOpt) => (
                <button
                  key={statusOpt}
                  type="button"
                  onClick={() => {
                    setQuestionCertStatusFilter(statusOpt);
                    setQuestionCertFilter('All');
                    setQuestionPage(1);
                  }}
                  className={`h-7 px-3 rounded-lg text-[11px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                    questionCertStatusFilter === statusOpt
                      ? statusOpt === 'Active'
                        ? 'bg-emerald-600 text-white shadow-sm'
                        : statusOpt === 'Inactive'
                        ? 'bg-slate-700 text-white shadow-sm'
                        : 'bg-[#10264B] text-white shadow-sm'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {statusOpt === 'Active'
                    ? 'Active Certificates'
                    : statusOpt === 'Inactive'
                    ? 'Inactive Certificates'
                    : 'All Certificates'}
                </button>
              ))}
            </div>
          </div>

          {/* Question Filter & Search Bar (Structured & Properly Aligned) */}
          <div className="bg-white rounded-xl border border-gray-200 p-3.5 shadow-sm flex flex-wrap items-center gap-2.5 text-xs">
            {/* Certification Filter */}
            <div className="flex items-center space-x-2 min-w-[210px] max-w-full sm:max-w-[280px]">
              <Filter className="w-4 h-4 text-gray-400 flex-shrink-0" />
              <select
                value={questionCertFilter}
                onChange={(e) => {
                  setQuestionCertFilter(e.target.value);
                  setQuestionPage(1);
                }}
                className="w-full h-9 px-3 bg-slate-50 border border-gray-300 rounded-lg font-bold text-gray-700 focus:outline-none cursor-pointer truncate"
              >
                <option value="All">
                  {questionCertStatusFilter === 'Active'
                    ? `All Active Certifications (${questionsByCertAndSearch.length})`
                    : questionCertStatusFilter === 'Inactive'
                    ? `All Inactive Certifications (${questionsByCertAndSearch.length})`
                    : `All Certifications (${questions.length})`}
                </option>
                {filteredCertOptionsByStatus.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name} ({c.code}){c.status && c.status.toLowerCase() !== 'active' && c.status.toLowerCase() !== 'published' ? ` [${c.status}]` : ''}
                  </option>
                ))}
              </select>
            </div>

            {/* Exam Level Filter */}
            <div className="flex items-center space-x-2 min-w-[165px]">
              <Award className="w-4 h-4 text-[#F47716] flex-shrink-0" />
              <select
                value={questionLevelFilter}
                onChange={(e) => {
                  setQuestionLevelFilter(e.target.value);
                  setQuestionPage(1);
                }}
                className="w-full h-9 px-3 bg-slate-50 border border-gray-300 rounded-lg font-bold text-gray-700 focus:outline-none cursor-pointer"
              >
                <option value="All">All Exam Levels</option>
                {EXAM_LEVELS.map((lvl) => (
                  <option key={lvl} value={lvl}>
                    {lvl}
                  </option>
                ))}
              </select>
            </div>

            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={questionSearch}
                onChange={(e) => {
                  setQuestionSearch(e.target.value);
                  setQuestionPage(1);
                }}
                placeholder="Search question prompt, level, certification, ID..."
                className="w-full h-9 pl-9 pr-3.5 bg-slate-50 border border-gray-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-[#F47716] font-medium"
              />
            </div>

            <div className="flex items-center gap-2 ml-auto flex-shrink-0">
              {selectedQuestionIds.length > 0 && (
                <button
                  type="button"
                  data-no-spinner="true"
                  onClick={handleBulkDeleteQuestions}
                  className="h-9 px-3.5 bg-red-600 hover:bg-red-700 text-white font-bold rounded-lg transition-colors flex items-center space-x-1.5 cursor-pointer shadow-sm whitespace-nowrap"
                  title="Delete selected questions directly from Firestore"
                >
                  <Trash2 className="w-3.5 h-3.5 flex-shrink-0" />
                  <span>Delete ({selectedQuestionIds.length})</span>
                </button>
              )}
              <button
                onClick={handleDownloadQuestionsPdf}
                disabled={filteredQuestions.length === 0}
                className="h-9 px-3.5 bg-[#F47716] hover:bg-[#d9620a] disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold rounded-lg transition-colors flex items-center space-x-1.5 cursor-pointer shadow-sm whitespace-nowrap"
                title="Download filtered Questions & Answers as PDF"
              >
                <Download className="w-3.5 h-3.5 flex-shrink-0" />
                <span>Download Q&amp;A PDF ({filteredQuestions.length})</span>
              </button>
              <button
                onClick={() => setShowJsonModal(true)}
                className="h-9 px-3.5 bg-[#10264B] hover:bg-[#1E3A6E] text-white font-bold rounded-lg transition-colors flex items-center space-x-1.5 cursor-pointer whitespace-nowrap"
              >
                <Code2 className="w-3.5 h-3.5 text-[#F47716] flex-shrink-0" />
                <span>Bulk Import via JSON</span>
              </button>
            </div>
          </div>

          {/* Mobile Question Cards (< md) */}
          <div className="block md:hidden space-y-3">
            {paginatedQuestions.length > 0 && (
              <div className="bg-white rounded-xl border border-gray-200 px-3.5 py-2.5 flex items-center justify-between text-xs shadow-2xs">
                <label className="flex items-center gap-2 font-bold text-[#10264B] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allPageSelected}
                    onChange={toggleSelectAllOnPage}
                    className="w-4 h-4 rounded border-gray-300 accent-[#F47716] cursor-pointer"
                  />
                  <span>Select All ({paginatedQuestions.length})</span>
                </label>
                {selectedQuestionIds.length > 0 && (
                  <button
                    type="button"
                    data-no-spinner="true"
                    onClick={handleBulkDeleteQuestions}
                    className="px-3 py-1 bg-red-600 hover:bg-red-700 text-white font-bold rounded-lg text-[11px] flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Delete ({selectedQuestionIds.length})</span>
                  </button>
                )}
              </div>
            )}
            {!loading && filteredQuestions.length === 0 ? (
              <div className="bg-white p-8 rounded-xl border border-gray-200 text-center text-gray-500">
                <p className="font-bold text-sm text-[#10264B]">No questions matched your search</p>
                <p className="text-xs text-gray-400 mt-1">Use "Bulk Import via JSON" to add assessment questions.</p>
              </div>
            ) : (
              paginatedQuestions.map((q) => {
                const rowQId = String(q.id || q._firestoreDocId || '');
                const isSelected = selectedQuestionIds.includes(rowQId);
                return (
                <div key={rowQId} className={`bg-white rounded-xl border p-4 shadow-sm space-y-2.5 transition-colors ${isSelected ? 'border-red-300 bg-red-50/20' : 'border-gray-200'}`}>
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-2 cursor-pointer min-w-0">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSelectQuestion(rowQId)}
                        className="w-4 h-4 rounded border-gray-300 accent-[#F47716] cursor-pointer flex-shrink-0"
                        aria-label={`Select question ${rowQId}`}
                      />
                      <span className="font-mono font-bold text-xs text-[#F47716] truncate">{q.id}</span>
                    </label>
                    <div className="flex items-center space-x-1.5">
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[#10264B]/10 text-[#10264B] font-mono">
                        {q.certificationCode || 'AIICQB'}
                      </span>
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${getLevelBadgeClass(q.level || q.examLevel)}`}>
                        {q.level || q.examLevel || 'Foundation Level'}
                      </span>
                    </div>
                  </div>

                  <p className="font-bold text-[#10264B] text-xs leading-relaxed">{q.question}</p>

                  <div className="bg-slate-50 p-2 rounded-lg text-xs space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-bold text-emerald-700">
                        Correct: Option {String.fromCharCode(65 + (q.correctAnswer ?? q.correctOptionIndex ?? 0))}
                      </span>
                      <span className="font-mono text-[#F47716] font-bold">+{q.points || 10} Marks</span>
                    </div>
                    <p className="text-[11px] text-gray-600 truncate">{q.options?.[q.correctAnswer ?? q.correctOptionIndex ?? 0]}</p>
                  </div>

                  <div className="flex items-center justify-end space-x-2 pt-1 border-t">
                    <button
                      onClick={() => setPreviewQuestion(q)}
                      className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
                      title="Preview"
                    >
                      <Eye className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => handleOpenEditQuestion(q)}
                      className="p-1.5 rounded-lg text-blue-600 hover:bg-blue-50 cursor-pointer"
                      title="Edit"
                    >
                      <Edit2 className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => handleDeleteItemDirect({ type: 'question', id: q.id, label: q.id })}
                      disabled={deletingId === q.id}
                      className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 cursor-pointer"
                      title="Delete Question"
                    >
                      {deletingId === q.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              );})
            )}
          </div>

          {/* Desktop Table View (>= md) */}
          <div className="hidden md:block bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="w-full overflow-x-auto">
              <table className="w-full table-fixed text-left text-[11px] border-collapse">
                <thead className="bg-[#0A1D37] text-white font-bold text-[10.5px]">
                  <tr>
                    <th className="py-3 px-3 w-[4%]">
                      <input
                        type="checkbox"
                        checked={allPageSelected}
                        onChange={toggleSelectAllOnPage}
                        className="w-4 h-4 rounded border-slate-400 accent-[#F47716] cursor-pointer align-middle"
                        aria-label="Select all questions on current page"
                      />
                    </th>
                    <th className="py-3 px-4 w-[20%]">ID &amp; Program</th>
                    <th className="py-3 px-4 w-[31%]">Assessment Question Prompt</th>
                    <th className="py-3 px-4 w-[12%]">Type &amp; Points</th>
                    <th className="py-3 px-4 w-[20%]">Correct Answer Key</th>
                    <th className="py-3 px-4 text-right w-[13%]">Actions (Direct CRUD)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {!loading && filteredQuestions.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-12 px-4 text-center text-gray-500">
                        <p className="font-bold text-sm text-[#10264B]">No questions found</p>
                        <p className="text-xs text-gray-400 mt-1">Adjust filters or click "Bulk Import via JSON" to add questions.</p>
                      </td>
                    </tr>
                  ) : (
                    paginatedQuestions.map((q) => {
                        const rowQId = String(q.id || q._firestoreDocId || '');
                        const isSelected = selectedQuestionIds.includes(rowQId);
                        const certActStatus = getCertActiveStatus(q.certificationCode, q.certificationId);
                        return (
                        <tr key={rowQId} className={`transition-colors ${isSelected ? 'bg-red-50/40 hover:bg-red-50/60' : 'hover:bg-slate-50/80'}`}>
                          <td className="py-3.5 px-3 align-top">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => toggleSelectQuestion(rowQId)}
                              className="w-4 h-4 rounded border-gray-300 accent-[#F47716] cursor-pointer mt-0.5"
                              aria-label={`Select question ${rowQId}`}
                            />
                          </td>
                          <td className="py-3.5 px-4 align-top">
                            <span className="font-mono font-bold text-[#F47716] block break-all leading-snug">{q.id}</span>
                            <div className="flex flex-wrap items-center gap-1 mt-1.5">
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[#10264B]/10 text-[#10264B] font-mono">
                                {q.certificationCode || 'AIICQB'}
                              </span>
                              <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${getLevelBadgeClass(q.level || q.examLevel)}`}>
                                {q.level || q.examLevel || 'Foundation Level'}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                                  certActStatus === 'Active'
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-slate-100 text-slate-600 border-slate-300'
                                }`}
                              >
                                {certActStatus}
                              </span>
                            </div>
                          </td>

                          <td className="py-3.5 px-4 align-top">
                            <p className="font-bold text-[#10264B] leading-relaxed text-[13px] line-clamp-2 break-words">{q.question}</p>
                            <span className="text-[11px] text-gray-400 mt-1 block">
                              {q.options?.length || 4} Randomized Answer Choices
                            </span>
                          </td>

                          <td className="py-3.5 px-4 align-top">
                            <span className="font-bold uppercase text-[10px] px-2.5 py-1 bg-slate-100 rounded-md text-slate-700 inline-block">
                              {q.questionType || q.type || 'MCQ'}
                            </span>
                            <span className="font-mono text-xs text-[#F47716] font-bold mt-1.5 block">
                              +{q.points || 10} Marks
                            </span>
                          </td>

                          <td className="py-3.5 px-4 align-top">
                            <span className="font-mono font-bold px-2.5 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-lg inline-block">
                              Option {String.fromCharCode(65 + (q.correctAnswer ?? q.correctOptionIndex ?? 0))}
                            </span>
                            <p
                              className="text-[11px] text-gray-600 truncate mt-1.5"
                              title={q.options?.[q.correctAnswer ?? q.correctOptionIndex ?? 0] || ''}
                            >
                              {q.options?.[q.correctAnswer ?? q.correctOptionIndex ?? 0]}
                            </p>
                          </td>

                          <td className="py-3.5 px-4 align-top text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1">
                            <button
                              onClick={() => setPreviewQuestion(q)}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-[#10264B] hover:bg-slate-100 transition-colors cursor-pointer"
                              title="Preview Question"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => handleOpenEditQuestion(q)}
                              className="p-1.5 rounded-lg text-blue-600 hover:text-blue-800 hover:bg-blue-50 transition-colors cursor-pointer"
                              title="Edit Question"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => handleDeleteItemDirect({ type: 'question', id: q.id, label: q.id })}
                              disabled={deletingId === q.id}
                              className="p-1.5 rounded-lg text-red-500 hover:text-red-700 hover:bg-red-50 transition-colors cursor-pointer"
                              title="Delete Question"
                            >
                              {deletingId === q.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                            </button>
                            </div>
                          </td>
                        </tr>
                      );})
                  )}
                </tbody>
              </table>
            </div>

            <AdminPagination
              currentPage={questionPage}
              totalRecords={filteredQuestions.length}
              pageSize={questionPageSize}
              onPageChange={(page) => setQuestionPage(page)}
              onPageSizeChange={(size) => {
                setQuestionPageSize(size);
                setQuestionPage(1);
              }}
              pageSizeOptions={[10, 25, 50, 100]}
            />
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* TAB 3: LIVE EXAM MONITORING & PROCTORING (Requirement 10) */}
      {/* ======================================================== */}
      {activeTab === 'monitoring' && (
        <div className="space-y-4">
          <div className="bg-[#10264B] text-white p-4 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div className="flex items-center space-x-3">
              <span className="w-3 h-3 rounded-full bg-emerald-400 animate-ping flex-shrink-0"></span>
              <div>
                <h4 className="font-black text-sm text-white">AIICQB Real-Time AI-Proctoring & Identity Audit Engine</h4>
                <p className="text-slate-300">Biometric face matching, gaze tracking, continuous screen lock, and proctor review evidence vault.</p>
              </div>
            </div>
            <div className="flex items-center space-x-2 self-start sm:self-auto">
              <button
                onClick={handleExportProctoringReport}
                className="px-3 py-1.5 bg-[#F47716] hover:bg-[#E35D00] text-white rounded-lg font-bold text-xs flex items-center space-x-1.5 transition-all shadow-sm cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export Proctoring Report</span>
              </button>
              <span className="px-3 py-1.5 bg-[#1E3A6E] rounded-lg font-mono font-bold text-white text-xs border border-slate-700">
                {monitoringSessions.length} Monitored Sessions
              </span>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-gray-200 p-3 sm:p-4 shadow-sm grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3 text-xs">
            <div className="relative">
              <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-2.5" />
              <input
                type="text"
                value={monitoringSearch}
                onChange={(e) => setMonitoringSearch(e.target.value)}
                placeholder="Filter by candidate name, ID, email..."
                className="w-full pl-9 pr-3.5 py-2 bg-slate-50 border border-gray-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-[#F47716] font-medium"
              />
            </div>

            <select
              value={monitoringExamFilter}
              onChange={(e) => setMonitoringExamFilter(e.target.value)}
              className="px-3 py-2 bg-slate-50 border border-gray-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-[#F47716] font-medium text-slate-700"
            >
              {monitoringExamOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt === 'All' ? 'All Examinations' : opt}
                </option>
              ))}
            </select>

            <select
              value={monitoringViolationFilter}
              onChange={(e) => setMonitoringViolationFilter(e.target.value)}
              className="px-3 py-2 bg-slate-50 border border-gray-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-[#F47716] font-medium text-slate-700"
            >
              {VIOLATION_FILTER_OPTIONS.map((v) => (
                <option key={v} value={v}>
                  {v === 'All' ? 'All Violation Types' : v}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-2">
              <input
                type="date"
                value={monitoringDateFilter}
                onChange={(e) => setMonitoringDateFilter(e.target.value)}
                className="flex-1 px-3 py-2 bg-slate-50 border border-gray-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-[#F47716] font-medium text-slate-700"
              />
              {(monitoringSearch || monitoringExamFilter !== 'All' || monitoringViolationFilter !== 'All' || monitoringDateFilter) && (
                <button
                  type="button"
                  onClick={() => {
                    setMonitoringSearch('');
                    setMonitoringExamFilter('All');
                    setMonitoringViolationFilter('All');
                    setMonitoringDateFilter('');
                  }}
                  className="px-2.5 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold rounded-lg cursor-pointer"
                >
                  Reset
                </button>
              )}
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-x-auto">
            <div className="w-full min-w-[920px]">
              <table className="w-full table-fixed text-left text-[11px]">
                <thead className="bg-slate-50 text-gray-600 font-bold uppercase tracking-wider text-[10px] border-b border-gray-200">
                  <tr>
                    <th className="py-3 px-4 w-[19%]">Candidate &amp; Live Status</th>
                    <th className="py-3 px-3 w-[17%]">Examination</th>
                    <th className="py-3 px-3 w-[18%]">Identity, People &amp; Face</th>
                    <th className="py-3 px-3 w-[18%]">Displays &amp; Config</th>
                    <th className="py-3 px-3 w-[13%]">Violations &amp; Review</th>
                    <th className="py-3 px-4 text-right w-[15%]">Proctor Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filteredMonitoring.slice(0, 40).map((s, idx) => (
                    <tr key={s.id || idx} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3.5 px-4">
                        <div className="flex items-center space-x-2.5">
                          {s.candidatePhoto ? (
                            <img
                              src={s.candidatePhoto}
                              alt="Live Photo"
                              className="w-10 h-10 rounded-xl object-cover border-2 border-emerald-400 shadow-sm flex-shrink-0"
                            />
                          ) : (
                            <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-500 flex items-center justify-center font-bold text-xs flex-shrink-0">
                              {s.candidateName?.slice(0, 2).toUpperCase() || 'CA'}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="font-bold text-[#10264B] text-[12.5px] truncate">{s.candidateName}</div>
                            <span className="font-mono text-gray-500 text-[10.5px] block">{s.candidateId}</span>
                            <span className={`inline-block mt-0.5 px-1.5 py-0.5 rounded text-[9px] font-extrabold uppercase ${
                              s.liveStatus === 'warning' || s.liveStatus === 'reverification_required'
                                ? 'bg-amber-100 text-amber-800'
                                : s.liveStatus === 'ended'
                                  ? 'bg-slate-100 text-slate-600'
                                  : 'bg-emerald-100 text-emerald-700'
                            }`}>
                              Status: {s.liveStatus || 'active'}
                            </span>
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-3 font-bold text-[#10264B]">
                        <span className="block truncate">{s.certificationName}</span>
                        <span className="text-[10px] font-semibold text-[#F47716] block">{s.examLevel || 'Professional Level'}</span>
                        <span className="text-gray-400 font-normal block text-[10px]">
                          {new Date(s.startTime).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })} • {new Date(s.startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </td>

                      <td className="py-3.5 px-3">
                        <div className="space-y-1">
                          <span className={`inline-flex items-center space-x-1 px-2 py-0.5 rounded-full text-[9.5px] font-bold border ${
                            s.verificationStatus === 'Identity Verified'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-amber-50 text-amber-700 border-amber-200'
                          }`}>
                            <CheckCircle2 className="w-2.5 h-2.5" />
                            <span>{s.verificationStatus || 'Pending'}</span>
                          </span>
                          <div className="text-[10px] text-slate-600 font-mono">
                            People: <strong>{s.peopleDetectedCount ?? 0}</strong> • Face: <strong>{s.faceVisibilityStatus || 'unknown'}</strong>
                          </div>
                          <div className="text-[10px] text-slate-400 font-mono">
                            Match: {s.verificationMatchScore != null ? `${s.verificationMatchScore}%` : 'N/A'}
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-3">
                        <div className="space-y-1">
                          <span className={`inline-flex items-center space-x-1 px-2 py-0.5 rounded-full text-[9.5px] font-bold border ${
                            Number(s.connectedDisplaysCount || 1) > 1
                              ? 'bg-rose-50 text-rose-700 border-rose-200'
                              : 'bg-blue-50 text-blue-700 border-blue-200'
                          }`}>
                            <Monitor className="w-2.5 h-2.5" />
                            <span>{s.connectedDisplaysCount ?? 1} Display ({s.displayConfiguration || 'single'})</span>
                          </span>
                          <div className="text-[10px] text-slate-600 font-mono">
                            Screen Share: {s.screenShareActive ? 'Active' : 'Inactive'}
                          </div>
                          <div className="text-[10px] text-slate-500 font-mono truncate">
                            {s.osAgentConnected
                              ? `Agent: ${s.osAgentPlatform}${s.hdmiOutputs?.length ? ` (${s.hdmiOutputs.join(', ')})` : ''}`
                              : 'Browser Display Check'}
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-3 space-y-1">
                        <div>
                          {(s.totalAlerts || s.events?.length) > 0 ? (
                            <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-full text-[9.5px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                              <AlertTriangle className="w-2.5 h-2.5 text-amber-600" />
                              <span>{s.totalAlerts || s.events?.length} Violations</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-full text-[9.5px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              <CheckCircle2 className="w-2.5 h-2.5 text-emerald-500" />
                              <span>0 Violations</span>
                            </span>
                          )}
                        </div>
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[9.5px] font-bold border ${s.proctorReviewStatus === 'approved'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : s.proctorReviewStatus === 'rejected'
                            ? 'bg-red-50 text-red-700 border-red-200'
                            : s.proctorReviewStatus === 'flagged'
                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                              : 'bg-slate-100 text-slate-700 border-slate-200'
                          }`}>
                          {s.proctorReviewStatus ? s.proctorReviewStatus.toUpperCase() : 'PENDING'}
                        </span>
                      </td>

                      <td className="py-3.5 px-4 text-right space-x-1.5">
                        <button
                          onClick={() => handleOpenAuditModal(s)}
                          className="px-3 py-1.5 text-[11px] font-bold rounded-lg bg-[#10264B] text-white hover:bg-[#1E3A6E] transition-colors cursor-pointer inline-flex items-center space-x-1"
                        >
                          <Eye className="w-3.5 h-3.5 text-[#F47716]" />
                          <span>Audit & Review</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <AdminPagination
              currentPage={examPage}
              totalRecords={filteredExams.length}
              pageSize={examPageSize}
              onPageChange={(page) => setExamPage(page)}
              onPageSizeChange={(size) => {
                setExamPageSize(size);
                setExamPage(1);
              }}
              pageSizeOptions={[10, 25, 50, 100]}
            />
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* TAB 4: RESULT MANAGEMENT & SCORECARDS                    */}
      {/* ======================================================== */}
      {activeTab === 'results' && (
        <div className="space-y-4">
          {/* Summary Stat Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
            <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm flex items-center justify-between">
              <div>
                <p className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider">Total Evaluated Results</p>
                <h3 className="text-2xl font-black text-[#10264B] mt-1">{resultsList.length}</h3>
              </div>
              <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center font-bold">
                <Users className="w-5 h-5" />
              </div>
            </div>
            <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm flex items-center justify-between">
              <div>
                <p className="text-[11px] font-semibold text-emerald-600 uppercase tracking-wider">Passed (Score ≥ 50%)</p>
                <h3 className="text-2xl font-black text-emerald-600 mt-1">
                  {resultsList.filter(isResultPassed).length}
                </h3>
              </div>
              <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center font-bold">
                <CheckCircle2 className="w-5 h-5" />
              </div>
            </div>
            <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm flex items-center justify-between">
              <div>
                <p className="text-[11px] font-semibold text-red-600 uppercase tracking-wider">Failed (Score &lt; 50%)</p>
                <h3 className="text-2xl font-black text-red-600 mt-1">
                  {resultsList.filter((r) => !isResultPassed(r)).length}
                </h3>
              </div>
              <div className="w-10 h-10 rounded-xl bg-red-50 text-red-600 flex items-center justify-center font-bold">
                <AlertCircle className="w-5 h-5" />
              </div>
            </div>
          </div>

          {/* Filter Bar */}
          <div className="bg-white rounded-xl border border-gray-200 p-3 sm:p-4 shadow-sm flex flex-col sm:flex-row gap-2.5 sm:gap-3 text-xs">
            <div className="flex items-center space-x-2">
              <button
                onClick={() => setResultFilter('ALL')}
                className={`px-3 py-1.5 rounded-lg font-bold cursor-pointer transition-colors ${resultFilter === 'ALL' ? 'bg-[#10264B] text-white' : 'bg-slate-100 text-gray-700 hover:bg-slate-200'
                  }`}
              >
                All ({resultsList.length})
              </button>
              <button
                onClick={() => setResultFilter('PASSED')}
                className={`px-3 py-1.5 rounded-lg font-bold cursor-pointer transition-colors ${resultFilter === 'PASSED' ? 'bg-emerald-600 text-white' : 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                  }`}
              >
                Passed ({resultsList.filter(isResultPassed).length})
              </button>
              <button
                onClick={() => setResultFilter('FAILED')}
                className={`px-3 py-1.5 rounded-lg font-bold cursor-pointer transition-colors ${resultFilter === 'FAILED' ? 'bg-red-600 text-white' : 'bg-red-50 text-red-800 hover:bg-red-100'
                  }`}
              >
                Failed ({resultsList.filter((r) => !isResultPassed(r)).length})
              </button>
            </div>

            <div className="relative flex-1">
              <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-2.5" />
              <input
                type="text"
                value={resultSearch}
                onChange={(e) => setResultSearch(e.target.value)}
                placeholder="Search candidate name, candidate ID, certification, email..."
                className="w-full pl-9 pr-3.5 py-2 bg-slate-50 border border-gray-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-[#F47716] font-medium"
              />
            </div>
          </div>

          {/* Results Table */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="w-full">
              <table className="w-full table-fixed text-left text-[11px]">
                <thead className="bg-[#0A1D37] text-white font-bold text-[10.5px]">
                  <tr>
                    <th className="py-3 px-4 w-[15%]">Candidate</th>
                    <th className="py-3 px-4 w-[18%]">Certification Exam</th>
                    <th className="py-3 px-4 w-[14%]">Score &amp; Percentage</th>
                    <th className="py-3 px-4 w-[13%]">Passing Standard</th>
                    <th className="py-3 px-4 w-[13%]">Status</th>
                    <th className="py-3 px-4 w-[16%]">Certificate No.</th>
                    <th className="py-3 px-4 text-right w-[11%]">Scorecard Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filteredResults.slice(0, 50).map((r, idx) => {
                    const threshold = Number(r.passingThreshold ?? r.passingPercentage ?? 50);
                    const isPass = isResultPassed(r);
                    return (
                      <tr key={r.id || idx} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3.5 px-4 align-top">
                          <div className="font-bold text-[#10264B] text-[13px]">{r.candidateName}</div>
                          <span className="font-mono text-gray-500 text-[11px]">{r.candidateId}</span>
                        </td>

                        <td className="py-3.5 px-4 align-top font-bold text-[#10264B]">
                          {r.certificationName}
                          <span className="text-gray-400 font-mono block text-[11px]">{r.certificationCode}</span>
                        </td>

                        <td className="py-3.5 px-4 align-top">
                          <span className="font-mono font-bold text-sm text-[#10264B]">
                            {r.score !== undefined ? `${r.score} pts (${r.percentage}%)` : `${r.percentage}%`}
                          </span>
                          <span className="text-gray-400 font-semibold block text-[11px]">
                            {r.grade || (!isPass ? 'Fail' : r.percentage >= 90 ? 'Grade A+' : r.percentage >= 80 ? 'Grade A' : 'Grade B')}
                          </span>
                        </td>

                        <td className="py-3.5 px-4 align-top">
                          <span className="font-bold text-gray-700">{threshold}% Required</span>
                          <span className={`block text-[11px] font-semibold ${isPass ? 'text-emerald-600' : 'text-red-500'}`}>
                            {isPass ? `Met (+${Math.round((r.percentage - threshold) * 100) / 100}%)` : `Short (${Math.round((r.percentage - threshold) * 100) / 100}%)`}
                          </span>
                        </td>

                        <td className="py-3.5 px-4 align-top">
                          {isPass ? (
                            <span className="inline-flex items-center space-x-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              <CheckCircle2 className="w-3 h-3 text-emerald-500" />
                              <span>PASSED (≥ {threshold}%)</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center space-x-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-red-50 text-red-700 border border-red-200">
                              <AlertCircle className="w-3 h-3 text-red-500" />
                              <span>FAILED (&lt; {threshold}%)</span>
                            </span>
                          )}
                        </td>

                        <td className="py-3.5 px-4 align-top">
                          {isPass ? (
                            <span className="font-mono font-bold text-[#F47716]">{r.certificateNo || 'Pending Issuance'}</span>
                          ) : (
                            <span className="text-red-700 font-semibold text-[11px]">Exam Failed • Re-Enroll Payment Required</span>
                          )}
                        </td>

                        <td className="py-3.5 px-4 align-top text-right">
                          <button
                            onClick={() => setSelectedResult(r)}
                            className="px-3 py-1.5 rounded-lg bg-blue-50 text-blue-700 hover:bg-blue-100 font-semibold text-xs inline-flex items-center space-x-1 cursor-pointer"
                          >
                            <FileText className="w-3.5 h-3.5" />
                            <span>View Card</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="p-3 bg-slate-50 border-t border-gray-200 text-[11px] text-gray-500 flex items-center justify-between">
              <span>Showing {filteredResults.length} of {resultsList.length} Evaluated Examination Records</span>
              <span className="text-gray-400">Minimum 50% Assessment Verification</span>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* TAB 5: EXAM LEVEL CONFIGURATION (REQUIREMENT 8)          */}
      {/* ======================================================== */}
      {activeTab === 'levels' && (
        <div className="space-y-4">
          {/* Top KPI Metrics for Exam Levels */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
            <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm flex items-center justify-between">
              <div>
                <p className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider">Configured Levels</p>
                <h3 className="text-2xl font-black text-[#10264B] mt-1">{examLevelsList.length}</h3>
              </div>
              <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center font-bold">
                <GraduationCap className="w-5 h-5" />
              </div>
            </div>

            <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm flex items-center justify-between">
              <div>
                <p className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider">Active Tiers</p>
                <h3 className="text-2xl font-black text-emerald-600 mt-1">
                  {examLevelsList.filter((l) => (l.levelStatus || 'Active') === 'Active').length}
                </h3>
              </div>
              <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center font-bold">
                <CheckCircle2 className="w-5 h-5" />
              </div>
            </div>

            <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm flex items-center justify-between">
              <div>
                <p className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider">Total Registrations</p>
                <h3 className="text-2xl font-black text-[#F47716] mt-1">{registrationsList.length}</h3>
              </div>
              <div className="w-10 h-10 rounded-xl bg-orange-50 text-[#F47716] flex items-center justify-center font-bold">
                <Users className="w-5 h-5" />
              </div>
            </div>

            <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm flex items-center justify-between">
              <div>
                <p className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider">Registration Volume</p>
                <h3 className="text-xl sm:text-2xl font-black text-purple-700 mt-1 font-mono">
                  ₹{registrationsList.reduce((acc, r) => acc + (Number(r.examFee) || 0), 0).toLocaleString('en-IN')}
                </h3>
              </div>
              <div className="w-10 h-10 rounded-xl bg-purple-50 text-purple-700 flex items-center justify-center font-bold">
                <DollarSign className="w-5 h-5" />
              </div>
            </div>
          </div>

          {/* Action Bar & Filters */}
          <div className="bg-white rounded-xl border border-gray-200 p-3 sm:p-4 shadow-sm flex flex-col md:flex-row gap-3 text-xs justify-between items-stretch md:items-center">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-4 h-4 text-gray-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={levelSearch}
                  onChange={(e) => setLevelSearch(e.target.value)}
                  placeholder="Search level name, code, certification..."
                  className="w-full pl-9 pr-3.5 py-2 bg-slate-50 border border-gray-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-[#F47716]"
                />
              </div>

              {/* Tier Filter */}
              <select
                value={levelTierFilter}
                onChange={(e) => setLevelTierFilter(e.target.value)}
                className="h-9 px-3 bg-slate-50 border border-gray-300 rounded-lg font-semibold text-gray-700 cursor-pointer"
              >
                <option value="All">All Exam Levels</option>
                <option value="Foundation Level">Foundation Level Only</option>
                <option value="Professional Level">Professional Level Only</option>
                <option value="Expert Level">Expert Level Only</option>
              </select>

              {/* Parent Certificate Active/Inactive Filter */}
              <select
                value={questionCertStatusFilter}
                onChange={(e) => setQuestionCertStatusFilter(e.target.value as 'All' | 'Active' | 'Inactive')}
                className="h-9 px-3 bg-slate-50 border border-gray-300 rounded-lg font-semibold text-gray-700 cursor-pointer"
              >
                <option value="All">All Certificates</option>
                <option value="Active">Active Certificates Only</option>
                <option value="Inactive">Inactive Certificates Only</option>
              </select>

              {/* Status Filter */}
              <select
                value={levelStatusFilter}
                onChange={(e) => setLevelStatusFilter(e.target.value)}
                className="h-9 px-3 bg-slate-50 border border-gray-300 rounded-lg font-semibold text-gray-700 cursor-pointer"
              >
                <option value="All">All Tier Statuses</option>
                <option value="Active">Active Only</option>
                <option value="Inactive">Inactive Only</option>
              </select>
            </div>

            <div className="flex items-center space-x-2">
              <button
                onClick={() => setShowRegistrationsModal(true)}
                className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-[#10264B] font-bold rounded-lg border border-slate-300 transition-colors flex items-center space-x-1.5 cursor-pointer shadow-sm"
              >
                <Users className="w-3.5 h-3.5 text-[#F47716]" />
                <span>Level Registrations ({registrationsList.length})</span>
              </button>

              <button
                onClick={() => {
                  setEditingLevel(null);
                  setLevelForm({
                    certificationId: certificationsList[0]?.id || 'cert_aiicqb_st_cp_001',
                    levelName: 'Foundation Level',
                    examFee: 4500,
                    examFeeUSD: 59,
                    examDuration: 60,
                    totalQuestions: 50,
                    totalMarks: 100,
                    passingPercentage: 50,
                    allowedAttempts: 3,
                    easyPercentage: 60,
                    intermediatePercentage: 30,
                    hardPercentage: 10,
                    negativeMarkingEnabled: false,
                    negativeMarkingValue: 0,
                    taxPercentage: 0,
                    questionBankId: 'qb_fnd_001',
                    levelStatus: 'Active',
                    examSyllabus: '',
                    examEligibility: 'Open to all candidates and QA practitioners.',
                    certificationDetails: 'Foundational certification validating core technical competencies.',
                  });
                  setShowLevelModal(true);
                }}
                className="px-4 py-2 bg-[#F47716] hover:bg-[#DC660E] text-white font-bold rounded-lg shadow-sm transition-all flex items-center space-x-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4 stroke-[2.5]" />
                <span>Configure Exam Level</span>
              </button>
            </div>
          </div>

          {/* Exam Levels Table */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="w-full">
              <table className="w-full table-fixed text-left border-collapse text-[11px]">
                <thead>
                  <tr className="bg-[#0A1D37] text-white font-bold text-[10.5px]">
                    <th className="py-3 px-3 w-[13%]">Program &amp; Code</th>
                    <th className="py-3 px-3 w-[14%]">Exam Level Tier</th>
                    <th className="py-3 px-3 w-[10%]">Examination Fee</th>
                    <th className="py-3 px-3 w-[9%]">Duration</th>
                    <th className="py-3 px-3 w-[12%]">Questions &amp; Marks</th>
                    <th className="py-3 px-3 w-[12%]">Pass % / Attempts</th>
                    <th className="py-3 px-3 w-[11%]">Question Bank ID</th>
                    <th className="py-3 px-3 w-[10%]">Tier Status</th>
                    <th className="py-3 px-3 text-right w-[9%]">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {examLevelsList
                    .filter((lvl) => {
                      if (questionCertStatusFilter !== 'All') {
                        const certAct = getCertActiveStatus(lvl.certificationCode, lvl.certificationId);
                        if (certAct !== questionCertStatusFilter) return false;
                      }
                      if (levelTierFilter !== 'All' && (lvl.levelName || '').toLowerCase() !== levelTierFilter.toLowerCase()) {
                        return false;
                      }
                      if (levelStatusFilter !== 'All' && (lvl.levelStatus || 'Active').toLowerCase() !== levelStatusFilter.toLowerCase()) {
                        return false;
                      }
                      if (levelSearch.trim()) {
                        const q = levelSearch.toLowerCase().trim();
                        const matchName = (lvl.levelName || '').toLowerCase().includes(q);
                        const matchCert = (lvl.certificationCode || lvl.certificationId || '').toLowerCase().includes(q);
                        if (!matchName && !matchCert) return false;
                      }
                      return true;
                    })
                    .map((lvl) => {
                      const lvlName = lvl.levelName || 'Professional Level';
                      const isFnd = lvlName.toLowerCase().includes('foundation');
                      const isAdv = lvlName.toLowerCase().includes('advanced') || lvlName.toLowerCase().includes('expert');
                      const badgeClass = isFnd
                        ? 'bg-blue-50 text-blue-700 border-blue-200'
                        : isAdv
                        ? 'bg-purple-50 text-purple-700 border-purple-200'
                        : 'bg-orange-50 text-orange-700 border-orange-200';
                      const capColor = isFnd ? 'text-blue-600' : isAdv ? 'text-purple-600' : 'text-[#F47716]';

                      return (
                        <tr key={lvl.id} className="hover:bg-slate-50/70 transition-colors">
                          <td className="py-3 px-3 align-middle">
                            <strong className="text-[#10264B] block font-bold">{lvl.certificationCode || 'AIICQB-CERT'}</strong>
                            <span className="text-gray-400 font-mono text-[10px]">{lvl.certificationId}</span>
                          </td>
                          <td className="py-3 px-3 align-middle">
                            <span className={`px-2.5 py-1 rounded-full font-extrabold text-[11px] border shadow-sm inline-flex items-center space-x-1 ${badgeClass}`}>
                              <GraduationCap className={`w-3.5 h-3.5 ${capColor}`} />
                              <span>{lvlName}</span>
                            </span>
                          </td>
                          <td className="py-3 px-3 align-middle font-mono font-bold text-[#10264B]">
                            <span>
                              ${Number(lvl.examFeeUSD ?? (Number(lvl.examFee || 0) / 85)).toLocaleString('en-US', { minimumFractionDigits: Number(lvl.examFeeUSD || 0) % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 })} USD
                            </span>
                          </td>
                          <td className="py-3 px-3 align-middle text-gray-700 font-semibold">
                            <div className="flex items-center space-x-1">
                              <Clock className="w-3.5 h-3.5 text-gray-400" />
                              <span>{lvl.examDuration || 90} Mins</span>
                            </div>
                          </td>
                          <td className="py-3 px-3 align-middle">
                            <strong className="text-slate-800">{lvl.totalQuestions || 50} MCQs</strong>
                            <span className="text-gray-400 text-[10px] block">{lvl.totalMarks || (Number(lvl.totalQuestions) * 2)} Marks</span>
                          </td>
                          <td className="py-3 px-3 align-middle">
                            <span className="text-emerald-700 font-bold">{lvl.passingPercentage ?? 50}% Pass</span>
                            <span className="text-gray-500 text-[10px] block font-medium">{lvl.allowedAttempts || 3} Attempts</span>
                          </td>
                          <td className="py-3 px-3 align-middle font-mono text-[11px] text-slate-600">
                            {lvl.questionBankId || 'qb_default'}
                          </td>
                          <td className="py-3 px-3 align-middle">
                            <button
                              type="button"
                              onClick={async () => {
                                const newStatus = (lvl.levelStatus || 'Active') === 'Active' ? 'Inactive' : 'Active';
                                try {
                                  await api.updateExamLevelAdmin(lvl.id, { levelStatus: newStatus });
                                  setExamLevelsList((prev) =>
                                    prev.map((item) => (item.id === lvl.id ? { ...item, levelStatus: newStatus } : item))
                                  );
                                  showToast(`Level "${lvlName}" set to ${newStatus}`);
                                } catch (err: any) {
                                  showToast(err.message || 'Failed to update level status', 'error');
                                }
                              }}
                              className={`px-2.5 py-1 rounded-full text-[10px] font-bold border transition-all cursor-pointer ${
                                (lvl.levelStatus || 'Active') === 'Active'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-300 hover:bg-emerald-100'
                                  : 'bg-gray-100 text-gray-500 border-gray-300 hover:bg-gray-200'
                              }`}
                            >
                              {(lvl.levelStatus || 'Active') === 'Active' ? '● Active' : '○ Inactive'}
                            </button>
                          </td>
                          <td className="py-3 px-3 align-middle text-right">
                            <div className="inline-flex items-center space-x-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingLevel(lvl);
                                  setLevelForm({
                                    certificationId: lvl.certificationId || certificationsList[0]?.id || 'cert_aiicqb_st_cp_001',
                                    levelName: lvl.levelName || 'Foundation Level',
                                    examFee: lvl.examFee || 4500,
                                    examFeeUSD: lvl.examFeeUSD || 59,
                                    examDuration: lvl.examDuration || 60,
                                    totalQuestions: lvl.totalQuestions || 50,
                                    totalMarks: lvl.totalMarks || 100,
                                    passingPercentage: lvl.passingPercentage ?? 50,
                                    allowedAttempts: lvl.allowedAttempts || 3,
                                    easyPercentage: lvl.easyPercentage ?? 30,
                                    intermediatePercentage: lvl.intermediatePercentage ?? 50,
                                    hardPercentage: lvl.hardPercentage ?? 20,
                                    negativeMarkingEnabled: Boolean(lvl.negativeMarkingEnabled),
                                    negativeMarkingValue: Number(lvl.negativeMarkingValue || 0),
                                    taxPercentage: Number(lvl.taxPercentage || 0),
                                    questionBankId: lvl.questionBankId || 'qb_fnd_001',
                                    levelStatus: lvl.levelStatus || 'Active',
                                    examSyllabus: Array.isArray(lvl.examSyllabus) ? lvl.examSyllabus.join('\n') : (lvl.examSyllabus || ''),
                                    examEligibility: lvl.examEligibility || '',
                                    certificationDetails: lvl.certificationDetails || '',
                                  });
                                  setShowLevelModal(true);
                                }}
                                className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-lg cursor-pointer"
                                title="Edit Exam Level Parameters"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await api.deleteExamLevelAdmin(lvl.id);
                                    setExamLevelsList((prev) => prev.filter((item) => item.id !== lvl.id));
                                    showToast(`Exam level "${lvlName}" deleted successfully`);
                                  } catch (err: any) {
                                    showToast(err.message || 'Failed to delete level', 'error');
                                  }
                                }}
                                className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg cursor-pointer"
                                title="Delete Level"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>

            <div className="p-3 bg-slate-50 border-t border-gray-200 text-[11px] text-gray-500 flex items-center justify-between">
              <span>Showing dynamic exam tiers synced to Firebase Firestore</span>
              <span className="text-[#F47716] font-semibold">Changes reflect instantly on Candidate Portal</span>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* MODAL: BULK JSON QUESTION IMPORT                         */}
      {/* ======================================================== */}
      {showJsonModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-4 sm:p-6 space-y-4 shadow-2xl border border-gray-200 my-auto max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b pb-3">
              <div className="flex items-center space-x-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#10264B] text-[#F47716] flex items-center justify-center">
                  <Code2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-[#10264B]">Bulk Import Questions via JSON Code</h3>
                  <p className="text-[11px] text-gray-500">Paste JSON code of questions & answers to add to exam automatically</p>
                </div>
              </div>
              <button
                onClick={() => setShowJsonModal(false)}
                className="text-gray-400 hover:text-gray-600 p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              {/* Target Certification and Exam Level Selectors */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 p-3 rounded-xl border border-gray-200">
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Target Exam / Certification *</label>
                  <select
                    value={jsonTargetCert}
                    onChange={(e) => {
                      const newCert = e.target.value;
                      setJsonTargetCert(newCert);
                      // Auto-update sample template if user has not heavily changed it
                      if (jsonValidation.isValid && jsonValidation.count <= 2) {
                        setJsonCode(generateSampleJson(newCert, jsonTargetLevel));
                      }
                    }}
                    className="w-full p-2 bg-white border border-gray-300 rounded-lg font-bold text-gray-700 focus:outline-none focus:ring-1 focus:ring-[#F47716]"
                  >
                    {certificationsList.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.name} ({c.code})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block font-semibold text-gray-700">Target Exam Level *</label>
                    <button
                      type="button"
                      onClick={handleCopySample}
                      className="text-[11px] text-[#F47716] hover:text-[#DC660E] font-bold flex items-center space-x-1 cursor-pointer"
                      title="Load sample questions tailored to this level"
                    >
                      {copiedSample ? <Check className="w-3 h-3 text-green-600" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedSample ? 'Loaded!' : 'Load Level Template'}</span>
                    </button>
                  </div>
                  <select
                    value={jsonTargetLevel}
                    onChange={(e) => {
                      const newLevel = e.target.value;
                      setJsonTargetLevel(newLevel);
                      // Auto-update sample template if user has not heavily changed it
                      if (jsonValidation.isValid && jsonValidation.count <= 2) {
                        setJsonCode(generateSampleJson(jsonTargetCert, newLevel));
                      }
                    }}
                    className="w-full p-2 bg-white border border-gray-300 rounded-lg font-bold text-gray-700 focus:outline-none focus:ring-1 focus:ring-[#F47716]"
                  >
                    {EXAM_LEVELS.map((lvl) => (
                      <option key={lvl} value={lvl}>
                        {lvl}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* JSON Code Editor Textarea */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-semibold text-gray-700">Question Bank JSON Array *</label>
                  <span className="text-[11px] text-gray-400 font-mono">Format: Array of objects with question, options, correctAnswer, level</span>
                </div>
                <textarea
                  rows={12}
                  value={jsonCode}
                  onChange={(e) => setJsonCode(e.target.value)}
                  placeholder="Paste JSON array here..."
                  className="w-full p-3 font-mono text-[11px] bg-slate-900 text-emerald-400 border border-slate-700 rounded-xl focus:outline-none focus:ring-1 focus:ring-[#F47716] leading-relaxed resize-y"
                  spellCheck={false}
                />
              </div>

              {/* Live JSON Validation Status */}
              <div
                className={`p-2.5 rounded-xl border flex items-center space-x-2 text-xs font-semibold ${jsonValidation.isValid
                  ? 'bg-green-50 border-green-200 text-green-800'
                  : 'bg-red-50 border-red-200 text-red-800'
                  }`}
              >
                {jsonValidation.isValid ? (
                  <>
                    <CheckCircle2 className="w-4 h-4 text-green-600 flex-shrink-0" />
                    <span>✓ Valid JSON Syntax: Found <strong>{jsonValidation.count}</strong> questions ready to import into {jsonTargetCert} [<strong>{jsonTargetLevel}</strong>]</span>
                  </>
                ) : (
                  <>
                    <AlertTriangle className="w-4 h-4 text-red-600 flex-shrink-0" />
                    <span className="truncate">Syntax Error: {jsonValidation.error}</span>
                  </>
                )}
              </div>

              {/* Actions */}
              <div className="flex flex-col-reverse sm:flex-row items-center justify-end gap-2 pt-3 border-t">
                <button
                  type="button"
                  onClick={() => setShowJsonModal(false)}
                  className="w-full sm:w-auto px-4 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 font-semibold rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleBulkImportJson}
                  disabled={!jsonValidation.isValid || importingJson}
                  className="w-full sm:w-auto px-6 py-2.5 bg-[#F47716] hover:bg-[#DC660E] disabled:bg-gray-300 text-white font-bold rounded-lg shadow-sm transition-colors flex items-center justify-center space-x-1.5 cursor-pointer"
                >
                  {importingJson ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Code2 className="w-3.5 h-3.5" />}
                  <span>Import {jsonValidation.count} Questions ({jsonTargetLevel})</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* MODAL: ADD / EDIT SCHEDULED EXAMINATION                  */}
      {/* ======================================================== */}
      {showExamModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-lg w-full p-4 sm:p-6 space-y-4 shadow-2xl border border-gray-200 my-auto max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b pb-3">
              <h3 className="font-bold text-sm text-[#10264B] flex items-center space-x-2">
                <CalendarCheck className="w-4 h-4 text-[#F47716]" />
                <span>{editingExam ? 'Edit Examination Window' : 'Schedule New Examination Window'}</span>
              </h3>
              <button onClick={() => setShowExamModal(false)} className="text-gray-400 hover:text-gray-600 p-1 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveExam} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Exam Code *</label>
                  <input
                    type="text"
                    required
                    value={examForm.examCode}
                    onChange={(e) => setExamForm({ ...examForm, examCode: e.target.value })}
                    className="w-full p-2.5 bg-slate-50 border border-gray-300 rounded-lg font-mono font-bold focus:ring-1 focus:ring-[#F47716] focus:outline-none"
                    placeholder="AIICQB-AI-CP-EXAM"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Certification Program</label>
                  <select
                    value={examForm.certificationCode}
                    onChange={(e) => setExamForm({ ...examForm, certificationCode: e.target.value })}
                    className="w-full p-2.5 bg-slate-50 border border-gray-300 rounded-lg font-bold focus:outline-none"
                  >
                    {certificationsList.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.name} ({c.code})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-gray-700 mb-1">Examination Title *</label>
                <input
                  type="text"
                  required
                  value={examForm.examName}
                  onChange={(e) => setExamForm({ ...examForm, examName: e.target.value })}
                  className="w-full p-2.5 bg-slate-50 border border-gray-300 rounded-lg font-bold focus:ring-1 focus:ring-[#F47716] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Scheduled Date</label>
                  <input
                    type="text"
                    value={examForm.scheduledDate}
                    onChange={(e) => setExamForm({ ...examForm, scheduledDate: e.target.value })}
                    className="w-full p-2.5 bg-slate-50 border border-gray-300 rounded-lg focus:outline-none"
                    placeholder="24 Nov 2026"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Time Slot Window</label>
                  <input
                    type="text"
                    value={examForm.scheduledTime}
                    onChange={(e) => setExamForm({ ...examForm, scheduledTime: e.target.value })}
                    className="w-full p-2.5 bg-slate-50 border border-gray-300 rounded-lg focus:outline-none"
                    placeholder="10:00 AM – 11:30 AM (IST)"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Duration (Mins)</label>
                  <input
                    type="number"
                    min={30}
                    max={240}
                    value={examForm.durationMinutes}
                    onChange={(e) => setExamForm({ ...examForm, durationMinutes: Number(e.target.value) })}
                    className="w-full p-2 bg-slate-50 border border-gray-300 rounded-lg font-bold"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Pass Criteria (%)</label>
                  <input
                    type="number"
                    min={50}
                    max={95}
                    value={examForm.passingCriteria}
                    onChange={(e) => setExamForm({ ...examForm, passingCriteria: Number(e.target.value) })}
                    className="w-full p-2 bg-slate-50 border border-gray-300 rounded-lg font-bold"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Status</label>
                  <select
                    value={examForm.status}
                    onChange={(e) => setExamForm({ ...examForm, status: e.target.value })}
                    className="w-full p-2 bg-slate-50 border border-gray-300 rounded-lg font-bold"
                  >
                    <option value="Scheduled">Scheduled</option>
                    <option value="Active">Active</option>
                    <option value="Completed">Completed</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-col-reverse sm:flex-row items-center justify-end gap-2 pt-3 border-t">
                <button
                  type="button"
                  onClick={() => setShowExamModal(false)}
                  className="w-full sm:w-auto px-4 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 font-semibold rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionLoading}
                  className="w-full sm:w-auto px-6 py-2.5 bg-[#F47716] hover:bg-[#DC660E] text-white font-bold rounded-lg shadow-sm transition-colors flex items-center justify-center space-x-1.5 cursor-pointer"
                >
                  {actionLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CalendarCheck className="w-3.5 h-3.5" />}
                  <span>{editingExam ? 'Update Exam Window' : 'Schedule Exam Window'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* MODAL: ADD / EDIT SINGLE QUESTION                        */}
      {/* ======================================================== */}
      {showQuestionModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-lg w-full p-4 sm:p-6 space-y-4 shadow-2xl border border-gray-200 my-auto max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b pb-3">
              <h3 className="font-bold text-sm text-[#10264B] flex items-center space-x-2">
                <HelpCircle className="w-4 h-4 text-[#F47716]" />
                <span>{editingQuestion ? 'Edit Question Item' : 'Add Question Item'}</span>
              </h3>
              <button onClick={() => setShowQuestionModal(false)} className="text-gray-400 hover:text-gray-600 p-1 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveQuestion} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Target Certification *</label>
                  <select
                    value={questionForm.certificationCode}
                    onChange={(e) => {
                      const nextCode = e.target.value;
                      setQuestionForm({
                        ...questionForm,
                        certificationCode: nextCode,
                        points: !editingQuestion ? getDefaultPointsForCert(nextCode) : questionForm.points,
                      });
                    }}
                    className="w-full p-2 bg-slate-50 border border-gray-300 rounded-lg font-bold text-gray-700"
                  >
                    {certificationsList.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.name} ({c.code})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Exam Level *</label>
                  <select
                    value={questionForm.level}
                    onChange={(e) => setQuestionForm({ ...questionForm, level: e.target.value })}
                    className="w-full p-2 bg-slate-50 border border-gray-300 rounded-lg font-bold text-gray-700"
                  >
                    {EXAM_LEVELS.map((lvl) => (
                      <option key={lvl} value={lvl}>
                        {lvl}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Points / Marks</label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={questionForm.points}
                    onChange={(e) => setQuestionForm({ ...questionForm, points: Number(e.target.value) })}
                    className="w-full p-2 bg-slate-50 border border-gray-300 rounded-lg font-bold text-gray-700"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-gray-700 mb-1">Question Prompt Text *</label>
                <textarea
                  rows={3}
                  required
                  value={questionForm.question}
                  onChange={(e) => setQuestionForm({ ...questionForm, question: e.target.value })}
                  placeholder="Enter assessment question statement..."
                  className="w-full p-2.5 bg-slate-50 border border-gray-300 rounded-lg font-medium focus:ring-1 focus:ring-[#F47716] focus:outline-none"
                />
              </div>

              <div className="space-y-2">
                <label className="block font-semibold text-gray-700">Answer Options & Correct Key</label>
                {[
                  { label: 'Option A', field: 'optionA', idx: 0 },
                  { label: 'Option B', field: 'optionB', idx: 1 },
                  { label: 'Option C', field: 'optionC', idx: 2 },
                  { label: 'Option D', field: 'optionD', idx: 3 },
                ].map((opt) => (
                  <div key={opt.label} className="flex items-center space-x-2">
                    <span
                      onClick={() => setQuestionForm({ ...questionForm, correctAnswer: opt.idx })}
                      className={`w-7 h-7 rounded-lg flex items-center justify-center font-bold font-mono cursor-pointer transition-all ${questionForm.correctAnswer === opt.idx
                        ? 'bg-emerald-600 text-white ring-2 ring-emerald-400'
                        : 'bg-slate-100 text-gray-600 hover:bg-slate-200'
                        }`}
                      title="Click to set as correct answer"
                    >
                      {String.fromCharCode(65 + opt.idx)}
                    </span>
                    <input
                      type="text"
                      required
                      value={(questionForm as any)[opt.field]}
                      onChange={(e) => setQuestionForm({ ...questionForm, [opt.field]: e.target.value })}
                      placeholder={`Enter ${opt.label}...`}
                      className="flex-1 p-2 bg-slate-50 border border-gray-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-[#F47716]"
                    />
                    {questionForm.correctAnswer === opt.idx && (
                      <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-1 rounded border border-emerald-200 whitespace-nowrap">
                        ✓ Correct
                      </span>
                    )}
                  </div>
                ))}
              </div>

              <div className="flex flex-col-reverse sm:flex-row items-center justify-end gap-2 pt-3 border-t">
                <button
                  type="button"
                  onClick={() => setShowQuestionModal(false)}
                  className="w-full sm:w-auto px-4 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 font-semibold rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionLoading}
                  className="w-full sm:w-auto px-6 py-2.5 bg-[#F47716] hover:bg-[#DC660E] text-white font-bold rounded-lg shadow-sm transition-colors flex items-center justify-center space-x-1.5 cursor-pointer"
                >
                  {actionLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <HelpCircle className="w-3.5 h-3.5" />}
                  <span>{editingQuestion ? 'Update Question' : 'Save Question'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* MODAL: PREVIEW QUESTION                                  */}
      {/* ======================================================== */}
      {previewQuestion && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-lg w-full p-5 space-y-4 shadow-2xl border border-gray-200 my-auto">
            <div className="flex items-center justify-between border-b pb-3">
              <div className="flex items-center space-x-2">
                <span className="font-mono text-xs font-bold text-[#F47716] bg-orange-50 px-2 py-0.5 rounded border border-orange-200">
                  {previewQuestion.id}
                </span>
                <span className="text-xs font-bold text-gray-600">{previewQuestion.certificationCode}</span>
                <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${getLevelBadgeClass(previewQuestion.level || previewQuestion.examLevel)}`}>
                  {previewQuestion.level || previewQuestion.examLevel || 'Foundation Level'}
                </span>
              </div>
              <button onClick={() => setPreviewQuestion(null)} className="text-gray-400 hover:text-gray-600 p-1 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              <h4 className="text-sm font-bold text-[#10264B] leading-relaxed">{previewQuestion.question}</h4>
              <div className="space-y-2 pt-1 text-xs">
                {previewQuestion.options?.map((opt: string, optIdx: number) => {
                  const isCorrect = previewQuestion.correctAnswer === optIdx;
                  return (
                    <div
                      key={optIdx}
                      className={`p-2.5 rounded-lg border flex items-center space-x-2.5 ${isCorrect ? 'bg-emerald-50 border-emerald-300 text-emerald-950 font-semibold' : 'bg-slate-50 border-gray-200 text-gray-700'
                        }`}
                    >
                      <span
                        className={`w-6 h-6 rounded flex items-center justify-center font-bold font-mono text-[11px] ${isCorrect ? 'bg-emerald-600 text-white' : 'bg-gray-200 text-gray-600'
                          }`}
                      >
                        {String.fromCharCode(65 + optIdx)}
                      </span>
                      <span className="flex-1">{opt}</span>
                      {isCorrect && (
                        <span className="text-[10px] font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded">
                          Answer Key
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="pt-2 flex justify-end">
              <button
                onClick={() => setPreviewQuestion(null)}
                className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold rounded-lg text-xs cursor-pointer"
              >
                Close Preview
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* MODAL: CANDIDATE SCORECARD DETAILS                       */}
      {/* ======================================================== */}
      {selectedResult && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl border border-gray-200 my-auto text-xs">
            <div className="flex items-center justify-between border-b pb-3">
              <h3 className="font-bold text-sm text-[#10264B] flex items-center space-x-2">
                <Award className="w-4 h-4 text-[#F47716]" />
                <span>Candidate Assessment Scorecard</span>
              </h3>
              <button onClick={() => setSelectedResult(null)} className="text-gray-400 hover:text-gray-600 p-1 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div className="bg-slate-50 p-3 rounded-xl border border-gray-200 space-y-1">
                <p className="font-bold text-sm text-[#10264B]">{selectedResult.candidateName}</p>
                <p className="text-gray-500 font-mono text-[11px]">{selectedResult.candidateId} • {selectedResult.candidateEmail || 'Candidate'}</p>
                <p className="text-gray-700 font-medium text-xs mt-1">{selectedResult.certificationName}</p>
              </div>

              <div className="grid grid-cols-2 gap-3 text-center">
                <div className="p-3 bg-blue-50 rounded-xl border border-blue-200">
                  <p className="text-gray-500 text-[10px] font-bold uppercase">Assessment Score</p>
                  <p className="text-2xl font-black text-[#10264B] font-mono mt-0.5">{selectedResult.percentage}%</p>
                  <p className="text-[10px] text-gray-500 font-semibold">{selectedResult.score || 0} pts earned</p>
                </div>

                <div className={`p-3 rounded-xl border ${isResultPassed(selectedResult) ? 'bg-emerald-50 border-emerald-200' : 'bg-red-50 border-red-200'}`}>
                  <p className="text-gray-500 text-[10px] font-bold uppercase">Passing Status</p>
                  <p className={`text-xl font-black mt-1 ${isResultPassed(selectedResult) ? 'text-emerald-700' : 'text-red-700'}`}>
                    {isResultPassed(selectedResult) ? 'PASSED' : 'FAILED'}
                  </p>
                  <p className="text-[10px] text-gray-500 font-semibold">Min {Number(selectedResult.passingThreshold ?? 50)}% Standard</p>
                </div>
              </div>

              {selectedResult.certificateNo && (
                <div className="p-3 bg-green-50 border border-green-200 rounded-xl flex items-center justify-between">
                  <div>
                    <p className="text-[10px] text-green-700 font-bold uppercase">Digital Credential</p>
                    <p className="font-mono font-bold text-green-900 text-xs">{selectedResult.certificateNo}</p>
                  </div>
                  <a
                    href={`/verify?id=${encodeURIComponent(selectedResult.certificateNo)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2.5 py-1 bg-green-600 text-white font-bold rounded text-[11px] hover:bg-green-700"
                  >
                    Verify
                  </a>
                </div>
              )}
            </div>

            <div className="pt-2 flex justify-end border-t">
              <button
                onClick={() => setSelectedResult(null)}
                className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold rounded-lg cursor-pointer"
              >
                Close Scorecard
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Proctoring Audit & Verification Evidence Modal (Requirement 10) */}
      {showAuditModal && selectedAuditSession && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl max-w-3xl w-full p-6 sm:p-7 space-y-5 shadow-2xl border border-gray-100 my-auto animate-in zoom-in-95 duration-200 max-h-[90vh] overflow-y-auto">
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-3 border-b border-gray-100">
              <div className="flex items-center space-x-3">
                <div className="w-10 h-10 rounded-2xl bg-orange-50 text-[#F47716] flex items-center justify-center shadow-sm">
                  <ShieldCheck className="w-5 h-5 stroke-[2.2]" />
                </div>
                <div>
                  <h3 className="text-base font-black text-[#10264B]">AIICQB Proctoring Audit & Biometric Evidence Vault</h3>
                  <p className="text-xs text-gray-500">
                    Candidate: <strong className="text-slate-800">{selectedAuditSession.candidateName}</strong> ({selectedAuditSession.candidateId}) • {selectedAuditSession.certificationName}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowAuditModal(false)}
                className="w-8 h-8 rounded-full text-gray-400 hover:text-gray-700 hover:bg-gray-100 flex items-center justify-center transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Photos & Document Biometric Comparison */}
            {loadingAuditDetail && (
              <div className="flex items-center space-x-2 px-3 py-2 rounded-xl bg-blue-50 border border-blue-100 text-xs font-semibold text-blue-700">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Loading high-resolution biometric captures & event snapshots...</span>
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Candidate Verification Live Photo */}
              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-black uppercase tracking-wider text-slate-500">Pre-Exam Live Photograph</span>
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${selectedAuditSession.candidatePhoto ? 'text-emerald-700 bg-emerald-100' : 'text-slate-600 bg-slate-200'}`}>
                    {selectedAuditSession.candidatePhoto ? (selectedAuditSession.verificationStatus || 'Captured') : 'Not Captured'}
                  </span>
                </div>
                {selectedAuditSession.candidatePhoto ? (
                  <img
                    src={selectedAuditSession.candidatePhoto}
                    alt="Live Candidate Photo"
                    className="w-full h-44 object-cover rounded-xl border border-emerald-300 shadow-sm"
                  />
                ) : (
                  <div className="w-full h-44 bg-slate-200 rounded-xl flex items-center justify-center text-xs text-slate-500 font-semibold">
                    No Live Photo Captured
                  </div>
                )}
                <p className="text-[10px] text-slate-500 text-center font-mono">
                  {selectedAuditSession.candidatePhoto
                    ? `Verification Status: ${selectedAuditSession.verificationStatus || 'Captured'}`
                    : 'No biometric capture recorded for this session'}
                </p>
              </div>

              {/* Submitted PAN / ID Document */}
              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-black uppercase tracking-wider text-slate-500">Submitted PAN / Govt Photo ID</span>
                  <span className="text-[10px] font-bold text-blue-700 bg-blue-100 px-2 py-0.5 rounded-full">
                    Match: {selectedAuditSession.verificationMatchScore != null ? `${selectedAuditSession.verificationMatchScore}%` : 'N/A'}
                  </span>
                </div>
                {selectedAuditSession.idCardPhoto ? (
                  <img
                    src={selectedAuditSession.idCardPhoto}
                    alt="Submitted Photo ID"
                    className="w-full h-44 object-cover rounded-xl border border-blue-300 shadow-sm"
                  />
                ) : (
                  <div className="w-full h-44 bg-slate-200 rounded-xl flex items-center justify-center text-xs text-slate-500 font-semibold">
                    No ID Document Uploaded
                  </div>
                )}
                <p className="text-[10px] text-slate-500 text-center font-mono">Restricted Access • Encrypted Gov ID Vault</p>
              </div>
            </div>

            {/* Live Telemetry & Display Environment Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <span className="text-[10px] font-bold uppercase text-slate-500 block">People / Face</span>
                <span className="font-black text-[#10264B] block mt-0.5">
                  {selectedAuditSession.peopleDetectedCount ?? 0} • {selectedAuditSession.faceVisibilityStatus || 'unknown'}
                </span>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <span className="text-[10px] font-bold uppercase text-slate-500 block">Connected Displays</span>
                <span className={`font-black block mt-0.5 ${Number(selectedAuditSession.connectedDisplaysCount || 1) > 1 ? 'text-rose-600' : 'text-[#10264B]'}`}>
                  {selectedAuditSession.connectedDisplaysCount ?? 1} ({selectedAuditSession.displayConfiguration || 'single'})
                </span>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <span className="text-[10px] font-bold uppercase text-slate-500 block">Screen Share</span>
                <span className="font-black text-[#10264B] block mt-0.5">
                  {selectedAuditSession.screenShareActive ? 'Active' : 'Inactive / Stopped'}
                </span>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <span className="text-[10px] font-bold uppercase text-slate-500 block">OS HDMI Agent</span>
                <span className="font-black text-[#10264B] block mt-0.5 truncate">
                  {selectedAuditSession.osAgentConnected
                    ? `${selectedAuditSession.osAgentPlatform}${selectedAuditSession.hdmiOutputs?.length ? ` (${selectedAuditSession.hdmiOutputs.length} HDMI)` : ''}`
                    : 'Not Connected'}
                </span>
              </div>
            </div>

            {/* Timestamped Examination Activity Logs & Violation Resolution */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-black uppercase tracking-wider text-[#10264B] flex items-center space-x-1.5">
                  <Clock className="w-3.5 h-3.5 text-[#F47716]" />
                  <span>Violation Timeline &amp; Evidence Log</span>
                </h4>
                <span className="text-[11px] font-mono text-slate-500">
                  {selectedAuditSession.events?.length || selectedAuditSession.totalAlerts || 0} Total Events Logged
                </span>
              </div>

              <div className="bg-slate-900 text-white rounded-2xl p-3.5 font-mono text-xs max-h-56 overflow-y-auto space-y-2.5 border border-slate-800">
                {selectedAuditSession.events && selectedAuditSession.events.length > 0 ? (
                  selectedAuditSession.events.map((evt: any, i: number) => (
                    <div key={evt.id || i} className="flex items-start justify-between gap-2 border-b border-slate-800 pb-2 last:border-0 last:pb-0">
                      <div className="min-w-0">
                        <div>
                          <span className="text-orange-400 font-bold">[{new Date(evt.timestamp).toLocaleString()}]</span>{' '}
                          <span className="text-amber-300 font-bold">{evt.violationType || evt.eventType}</span>{' '}
                          <span className={`ml-1 px-1.5 py-0.5 rounded text-[9px] uppercase ${
                            evt.adminReviewStatus === 'resolved' ? 'bg-emerald-700 text-white' : 'bg-slate-700 text-slate-200'
                          }`}>
                            {evt.adminReviewStatus || evt.violationStatus || 'open'}
                          </span>
                        </div>
                        {evt.details && <p className="text-slate-400 text-[11px] mt-0.5">{evt.details}</p>}
                      </div>
                      <div className="flex items-center gap-2 flex-shrink-0">
                        {evt.snapshot && (
                          <a
                            href={evt.snapshot}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[10px] text-blue-400 underline"
                          >
                            Evidence
                          </a>
                        )}
                        {evt.id && evt.adminReviewStatus !== 'resolved' && (
                          <button
                            type="button"
                            onClick={async () => {
                              await api.reviewSessionAdmin({ eventId: evt.id, status: 'resolved', violationStatus: 'resolved' }).catch(() => null);
                              setSelectedAuditSession((prev: any) =>
                                prev ? {
                                  ...prev,
                                  events: prev.events.map((ev: any) =>
                                    ev.id === evt.id ? { ...ev, adminReviewStatus: 'resolved', violationStatus: 'resolved' } : ev
                                  ),
                                } : prev
                              );
                            }}
                            className="px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-bold cursor-pointer"
                          >
                            Resolve
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="py-4 text-center text-slate-400 text-xs">
                    <CheckCircle2 className="w-5 h-5 text-emerald-400 mx-auto mb-1" />
                    <span>Clean session. No violations recorded.</span>
                  </div>
                )}
              </div>
            </div>

            {/* Human Proctor Verdict & Review Notes */}
            <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
              <label className="text-xs font-bold text-[#10264B] block">Proctor Review Notes & Auditor Comments</label>
              <textarea
                rows={2}
                value={auditNotes}
                onChange={(e) => setAuditNotes(e.target.value)}
                placeholder="Enter proctor review findings, compliance confirmation, or observation notes..."
                className="w-full p-3 bg-white border border-slate-300 rounded-xl text-xs focus:outline-none focus:ring-1 focus:ring-[#F47716]"
              />

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200">
                <span className="text-[11px] text-slate-500 font-medium">
                  Current Status: <strong className="uppercase font-bold text-[#10264B]">{selectedAuditSession.proctorReviewStatus || 'Pending'}</strong>
                </span>

                <div className="flex items-center space-x-2">
                  <button
                    disabled={submittingReview}
                    onClick={() => handleReviewSession('rejected')}
                    className="px-3.5 py-2 bg-red-100 hover:bg-red-200 text-red-800 rounded-xl text-xs font-bold transition-all cursor-pointer"
                  >
                    Reject Session
                  </button>
                  <button
                    disabled={submittingReview}
                    onClick={() => handleReviewSession('flagged')}
                    className="px-3.5 py-2 bg-amber-100 hover:bg-amber-200 text-amber-900 rounded-xl text-xs font-bold transition-all cursor-pointer"
                  >
                    Flag for Investigation
                  </button>
                  <button
                    disabled={submittingReview}
                    onClick={() => handleReviewSession('approved')}
                    className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-md transition-all cursor-pointer flex items-center space-x-1"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Approve Session</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* MODAL: CONFIGURE / EDIT EXAM LEVEL                       */}
      {/* ======================================================== */}
      {showLevelModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl max-w-xl w-full p-5 sm:p-6 space-y-4 shadow-2xl border border-gray-100 my-auto max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100">
              <div className="flex items-center space-x-2.5">
                <div className="w-9 h-9 rounded-xl bg-orange-50 text-[#F47716] flex items-center justify-center">
                  <GraduationCap className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-[#10264B]">
                    {editingLevel ? 'Edit Examination Level Configuration' : 'Configure New Examination Level'}
                  </h3>
                  <p className="text-[11px] text-gray-500">
                    Configure level pricing, duration, question distribution, passing %, attempts, and negative marking.
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowLevelModal(false)}
                className="text-gray-400 hover:text-gray-600 p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const diffSum =
                  Number(levelForm.easyPercentage || 0) +
                  Number(levelForm.intermediatePercentage || 0) +
                  Number(levelForm.hardPercentage || 0);
                if (diffSum !== 100) {
                  showToast(`Easy + Intermediate + Hard % must equal 100% (currently ${diffSum}%).`, 'error');
                  return;
                }
                setSavingLevel(true);
                try {
                  const payload = {
                    ...levelForm,
                    examSyllabus: levelForm.examSyllabus
                      ? levelForm.examSyllabus.split('\n').map((s) => s.trim()).filter(Boolean)
                      : [],
                  };

                  if (editingLevel) {
                    const res = await api.updateExamLevelAdmin(editingLevel.id, payload);
                    if (res.success) {
                      setExamLevelsList((prev) =>
                        prev.map((l) => (l.id === editingLevel.id ? { ...l, ...res.examLevel } : l))
                      );
                      showToast(`Exam Level "${levelForm.levelName}" updated successfully.`);
                    }
                  } else {
                    const res = await api.createExamLevelAdmin(payload);
                    if (res.success) {
                      setExamLevelsList((prev) => [res.examLevel, ...prev]);
                      showToast(`Exam Level "${levelForm.levelName}" configured successfully.`);
                    }
                  }
                  setShowLevelModal(false);
                } catch (err: any) {
                  showToast(err.message || 'Failed to save exam level configuration', 'error');
                } finally {
                  setSavingLevel(false);
                }
              }}
              className="space-y-3.5 text-xs"
            >
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Target Certification Program *</label>
                <select
                  value={levelForm.certificationId}
                  onChange={(e) => setLevelForm({ ...levelForm, certificationId: e.target.value })}
                  disabled={!!editingLevel}
                  className="w-full p-2.5 bg-slate-50 border border-gray-300 rounded-lg focus:ring-1 focus:ring-[#F47716] font-medium"
                >
                  {certificationsList.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.code})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Exam Level Tier *</label>
                  <select
                    value={levelForm.levelName}
                    onChange={(e) => setLevelForm({ ...levelForm, levelName: e.target.value })}
                    className="w-full p-2.5 bg-slate-50 border border-gray-300 rounded-lg focus:ring-1 focus:ring-[#F47716] font-medium"
                  >
                    <option value="Foundation Level">Foundation Level</option>
                    <option value="Professional Level">Professional Level</option>
                    <option value="Expert Level">Expert Level</option>
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Status *</label>
                  <select
                    value={levelForm.levelStatus}
                    onChange={(e) => setLevelForm({ ...levelForm, levelStatus: e.target.value })}
                    className="w-full p-2.5 bg-slate-50 border border-gray-300 rounded-lg focus:ring-1 focus:ring-[#F47716] font-medium"
                  >
                    <option value="Active">Active (Available for Candidates)</option>
                    <option value="Inactive">Inactive (Disabled)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Exam Fee (INR ₹) *</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={levelForm.examFee}
                    onChange={(e) => setLevelForm({ ...levelForm, examFee: Number(e.target.value) })}
                    className="w-full p-2.5 bg-slate-50 border border-gray-300 rounded-lg focus:ring-1 focus:ring-[#F47716] font-mono font-bold"
                    required
                  />
                </div>

                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Exam Fee (USD $) *</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={levelForm.examFeeUSD}
                    onChange={(e) => setLevelForm({ ...levelForm, examFeeUSD: Number(e.target.value) })}
                    className="w-full p-2.5 bg-slate-50 border border-gray-300 rounded-lg focus:ring-1 focus:ring-[#F47716] font-mono"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Duration (Mins)</label>
                  <input
                    type="number"
                    min="5"
                    value={levelForm.examDuration}
                    onChange={(e) => setLevelForm({ ...levelForm, examDuration: Number(e.target.value) })}
                    className="w-full p-2 bg-slate-50 border border-gray-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Questions</label>
                  <input
                    type="number"
                    min="1"
                    value={levelForm.totalQuestions}
                    onChange={(e) => setLevelForm({ ...levelForm, totalQuestions: Number(e.target.value) })}
                    className="w-full p-2 bg-slate-50 border border-gray-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Total Marks</label>
                  <input
                    type="number"
                    min="1"
                    value={levelForm.totalMarks}
                    onChange={(e) => setLevelForm({ ...levelForm, totalMarks: Number(e.target.value) })}
                    className="w-full p-2 bg-slate-50 border border-gray-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Passing %</label>
                  <input
                    type="number"
                    min="1"
                    max="100"
                    value={levelForm.passingPercentage}
                    onChange={(e) => setLevelForm({ ...levelForm, passingPercentage: Number(e.target.value) })}
                    className="w-full p-2 bg-slate-50 border border-gray-300 rounded-lg font-mono text-emerald-700 font-bold"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Max Attempts</label>
                  <input
                    type="number"
                    min="1"
                    value={levelForm.allowedAttempts}
                    onChange={(e) => setLevelForm({ ...levelForm, allowedAttempts: Number(e.target.value) })}
                    className="w-full p-2 bg-slate-50 border border-gray-300 rounded-lg font-mono"
                  />
                </div>
              </div>

              {/* Difficulty Distribution (%) */}
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[#10264B] text-[11px] uppercase tracking-wider">
                    Question Difficulty Distribution (%)
                  </span>
                  <span
                    className={`text-[10.5px] font-extrabold px-2 py-0.5 rounded-full ${
                      levelForm.easyPercentage + levelForm.intermediatePercentage + levelForm.hardPercentage === 100
                        ? 'bg-emerald-100 text-emerald-700'
                        : 'bg-rose-100 text-rose-700'
                    }`}
                  >
                    Total: {levelForm.easyPercentage + levelForm.intermediatePercentage + levelForm.hardPercentage}%
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-emerald-700 mb-1">Easy %</label>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      value={levelForm.easyPercentage}
                      onChange={(e) => setLevelForm({ ...levelForm, easyPercentage: Number(e.target.value) })}
                      className="w-full p-2 bg-white border border-gray-300 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-amber-700 mb-1">Intermediate %</label>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      value={levelForm.intermediatePercentage}
                      onChange={(e) => setLevelForm({ ...levelForm, intermediatePercentage: Number(e.target.value) })}
                      className="w-full p-2 bg-white border border-gray-300 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-rose-700 mb-1">Hard %</label>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      value={levelForm.hardPercentage}
                      onChange={(e) => setLevelForm({ ...levelForm, hardPercentage: Number(e.target.value) })}
                      className="w-full p-2 bg-white border border-gray-300 rounded-lg font-mono"
                    />
                  </div>
                </div>
              </div>

              {/* Negative Marking & Tax % */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
                <label className="flex items-center space-x-2 p-2.5 bg-slate-50 border border-gray-200 rounded-lg cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={levelForm.negativeMarkingEnabled}
                    onChange={(e) => setLevelForm({ ...levelForm, negativeMarkingEnabled: e.target.checked })}
                    className="w-4 h-4 rounded text-[#F47716] border-gray-300"
                  />
                  <span className="font-semibold text-gray-700 text-[11px]">Negative Marking</span>
                </label>

                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Penalty per Wrong Q</label>
                  <input
                    type="number"
                    min="0"
                    step="0.25"
                    disabled={!levelForm.negativeMarkingEnabled}
                    value={levelForm.negativeMarkingValue}
                    onChange={(e) => setLevelForm({ ...levelForm, negativeMarkingValue: Number(e.target.value) })}
                    className="w-full p-2 bg-slate-50 border border-gray-300 rounded-lg font-mono disabled:opacity-50"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Applicable Tax %</label>
                  <input
                    type="number"
                    min="0"
                    max="50"
                    step="0.5"
                    value={levelForm.taxPercentage}
                    onChange={(e) => setLevelForm({ ...levelForm, taxPercentage: Number(e.target.value) })}
                    className="w-full p-2 bg-slate-50 border border-gray-300 rounded-lg font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-gray-700 mb-1">Assigned Question Bank ID</label>
                <input
                  type="text"
                  value={levelForm.questionBankId}
                  onChange={(e) => setLevelForm({ ...levelForm, questionBankId: e.target.value })}
                  placeholder="e.g. qb_st_fnd_001"
                  className="w-full p-2 bg-slate-50 border border-gray-300 rounded-lg font-mono text-[11px]"
                />
              </div>

              <div>
                <label className="block font-semibold text-gray-700 mb-1">Eligibility Criteria</label>
                <input
                  type="text"
                  value={levelForm.examEligibility}
                  onChange={(e) => setLevelForm({ ...levelForm, examEligibility: e.target.value })}
                  className="w-full p-2 bg-slate-50 border border-gray-300 rounded-lg text-[11px]"
                />
              </div>

              <div className="flex items-center justify-end space-x-2 pt-2 border-t">
                <button
                  type="button"
                  onClick={() => setShowLevelModal(false)}
                  className="px-4 py-2 border border-gray-300 hover:bg-gray-50 text-gray-700 rounded-xl font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingLevel}
                  className="px-5 py-2 bg-[#F47716] hover:bg-[#DC660E] text-white rounded-xl font-bold shadow-md transition-all flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
                >
                  {savingLevel ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Saving Tier...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{editingLevel ? 'Update Exam Level' : 'Save Exam Level'}</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* MODAL: CANDIDATE LEVEL REGISTRATIONS & PAYMENTS          */}
      {/* ======================================================== */}
      {showRegistrationsModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl max-w-4xl w-full p-5 sm:p-6 space-y-4 shadow-2xl border border-gray-100 my-auto max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100">
              <div className="flex items-center space-x-2.5">
                <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
                  <Users className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-[#10264B]">Candidate Examination Registrations</h3>
                  <p className="text-[11px] text-gray-500">
                    Live candidate registrations permanently linked to their chosen examination level.
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowRegistrationsModal(false)}
                className="text-gray-400 hover:text-gray-600 p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Filter controls */}
            <div className="flex flex-col sm:flex-row gap-2.5 text-xs">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-gray-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={regSearch}
                  onChange={(e) => setRegSearch(e.target.value)}
                  placeholder="Search candidate name, email, registration ID..."
                  className="w-full pl-9 pr-3.5 py-2 bg-slate-50 border border-gray-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-[#F47716]"
                />
              </div>

              <select
                value={regLevelFilter}
                onChange={(e) => setRegLevelFilter(e.target.value)}
                className="px-3 py-2 bg-slate-50 border border-gray-300 rounded-lg font-semibold text-gray-700"
              >
                <option value="All">All Registered Levels</option>
                <option value="Foundation Level">Foundation Level</option>
                <option value="Professional Level">Professional Level</option>
                <option value="Expert Level">Expert Level</option>
              </select>
            </div>

            {/* Registrations List Table */}
            <div className="border border-gray-200 rounded-xl overflow-hidden shadow-sm">
              <div className="w-full">
                <table className="w-full table-fixed text-left border-collapse text-[11px]">
                  <thead>
                    <tr className="bg-slate-50 border-b border-gray-200 text-gray-500 font-bold uppercase text-[10px]">
                      <th className="py-2.5 px-3 w-[16%]">Candidate</th>
                      <th className="py-2.5 px-3 w-[17%]">Registration ID</th>
                      <th className="py-2.5 px-3 w-[13%]">Certification</th>
                      <th className="py-2.5 px-3 w-[14%]">Registered Level</th>
                      <th className="py-2.5 px-3 w-[9%]">Fee Paid</th>
                      <th className="py-2.5 px-3 w-[9%]">Payment</th>
                      <th className="py-2.5 px-3 w-[12%]">Scheduled Exam</th>
                      <th className="py-2.5 px-3 w-[10%]">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {registrationsList
                      .filter((r) => {
                        if (regLevelFilter !== 'All' && (r.levelName || r.selectedExamLevel || '').toLowerCase() !== regLevelFilter.toLowerCase()) {
                          return false;
                        }
                        if (regSearch.trim()) {
                          const q = regSearch.toLowerCase().trim();
                          const matchName = (r.candidateName || '').toLowerCase().includes(q);
                          const matchEmail = (r.candidateEmail || '').toLowerCase().includes(q);
                          const matchId = (r.registrationId || r.id || '').toLowerCase().includes(q);
                          if (!matchName && !matchEmail && !matchId) return false;
                        }
                        return true;
                      })
                      .map((r) => {
                        const lvl = r.levelName || r.selectedExamLevel || 'Professional Level';
                        const isFnd = lvl.toLowerCase().includes('foundation');
                        const isAdv = lvl.toLowerCase().includes('advanced') || lvl.toLowerCase().includes('expert');
                        const badgeStyle = isFnd
                          ? 'bg-blue-50 text-blue-700 border-blue-200'
                          : isAdv
                          ? 'bg-purple-50 text-purple-700 border-purple-200'
                          : 'bg-orange-50 text-orange-700 border-orange-200';
                        return (
                          <tr key={r.id || r.registrationId} className="hover:bg-slate-50/70">
                            <td className="py-2.5 px-3">
                              <strong className="text-[#10264B] block">{r.candidateName}</strong>
                              <span className="text-gray-400 text-[10px]">{r.candidateEmail}</span>
                            </td>
                            <td className="py-2.5 px-3 font-mono text-[10px] text-slate-600 font-semibold">
                              {r.registrationId || r.id}
                            </td>
                            <td className="py-2.5 px-3">
                              <span className="font-semibold text-slate-800">{r.certificationCode || 'AIICQB'}</span>
                            </td>
                            <td className="py-2.5 px-3">
                              <span className={`px-2 py-0.5 rounded-full font-bold text-[10px] border ${badgeStyle}`}>
                                {lvl}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 font-mono font-bold text-[#10264B]">
                              ₹{Number(r.examFee || 0).toLocaleString('en-IN')}
                            </td>
                            <td className="py-2.5 px-3">
                              <span className="px-1.5 py-0.5 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded text-[10px] font-bold">
                                {r.paymentStatus || 'Paid'}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-slate-600 text-[11px]">
                              {r.examDate || r.examScheduleDate || 'Scheduled'}
                            </td>
                            <td className="py-2.5 px-3">
                              <span className="px-1.5 py-0.5 bg-blue-50 text-blue-800 border border-blue-200 rounded text-[10px] font-semibold">
                                {r.examStatus || r.examinationStatus || 'Paid'}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>

              {registrationsList.length === 0 && (
                <div className="py-8 text-center text-gray-400 text-xs">
                  No candidate exam registrations found in database.
                </div>
              )}
            </div>

            <div className="flex justify-end pt-2 border-t">
              <button
                onClick={() => setShowRegistrationsModal(false)}
                className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl text-xs font-semibold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
