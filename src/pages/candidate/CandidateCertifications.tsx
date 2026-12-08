import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { api, getAuthToken } from '../../services/api';
import { Certification, Certificate } from '../../types';
import { RazorpayModal } from '../../components/RazorpayModal';
import { CertificateModal } from '../../components/CertificateModal';
import { SelectExamLevelModal } from '../../components/SelectExamLevelModal';
import { formatInr, getInrPrice, getUsdPrice } from '../../utils/currency';
import { useExamEnrollmentSync } from '../../hooks/useExamEnrollmentSync';
import { fetchCandidateEnrollmentsFromClientFirestore } from '../../utils/firestoreEnrollmentSync';
import {
  ExamLevelKey,
  canonicalLevelName,
  getLevelExamCode,
  getScopedExamId,
  normalizeLevelKey,
} from '../../utils/examLevels';
import {
  Search,
  Award,
  CheckCircle2,
  ChevronRight,
  ChevronDown,
  GraduationCap,
  Loader2,
  Sparkles,
  CalendarCheck,
  FileCheck2,
  ExternalLink,
  BookOpen,
  X,
} from 'lucide-react';

const safeReadArray = <T = any>(key: string): T[] => {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
};

export const CandidateCertifications: React.FC = () => {
  const navigate = useNavigate();
  const { user, candidate, loading: authLoading } = useAuth();
  const fetchSeqRef = useRef(0);

  const [certifications, setCertifications] = useState<Certification[]>(() => safeReadArray<Certification>('aicqb_all_certifications'));
  const [loading, setLoading] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedDomain, setSelectedDomain] = useState('All');
  const [activeTab, setActiveTab] = useState<'all' | 'enrolled' | 'completed'>('all');
  const [selectedLevelFilter, setSelectedLevelFilter] = useState<'All' | 'foundation' | 'professional' | 'expert'>('All');
  const [examLevelsCatalog, setExamLevelsCatalog] = useState<any[]>([]);
  const [initialLevelModalId, setInitialLevelModalId] = useState<'foundation' | 'professional' | 'expert'>('professional');

  // Candidate status (Level-Scoped Enrolled, Pending, Failed & Completed)
  const [enrolledCertIds, setEnrolledCertIds] = useState<string[]>(() => safeReadArray<string>('aicqb_enrolled_cert_ids'));
  const [pendingCertIds, setPendingCertIds] = useState<string[]>([]);
  const [failedCertIds, setFailedCertIds] = useState<string[]>([]);
  const [completedCertIds, setCompletedCertIds] = useState<string[]>(() => safeReadArray<string>('aicqb_completed_cert_ids'));
  const [candidateCertificates, setCandidateCertificates] = useState<Certificate[]>([]);
  const [candidateEnrollments, setCandidateEnrollments] = useState<any[]>(() => safeReadArray<any>('aicqb_my_enrollments'));
  const [examEnrollments, setExamEnrollments] = useState<any[]>(() => safeReadArray<any>('aicqb_exam_enrollments'));

  // Modals
  const [selectedForLevelModal, setSelectedForLevelModal] = useState<Certification | null>(null);
  const [selectedForEnroll, setSelectedForEnroll] = useState<any>(null);
  const [selectedCertificateModal, setSelectedCertificateModal] = useState<Certificate | null>(null);
  const [enrolledSuccessBanner, setEnrolledSuccessBanner] = useState<{ name: string; code: string } | null>(null);

  useEffect(() => {
    loadData();
  }, [searchTerm, selectedDomain, authLoading, user?.uid, (user as any)?.id]);

  useEffect(() => {
    const syncPortal = (evt: any) => {
      const cId = evt?.detail?.certificationId;
      const evtExamId = evt?.detail?.examId || (cId && evt?.detail?.certificationLevel ? getScopedExamId(cId, evt.detail.certificationLevel) : undefined);
      const evtLvlKey = evt?.detail?.certificationLevel ? normalizeLevelKey(evt.detail.certificationLevel) : undefined;
      const scopedCode = (cId && evt?.detail?.certificationCode && evtLvlKey)
        ? getLevelExamCode(evt.detail.certificationCode, evtLvlKey)
        : evt?.detail?.certificationCode;
      if (evt?.type === 'aicqb:exam-enrolled' && (evtExamId || cId)) {
        setEnrolledCertIds((prev) => Array.from(new Set([...prev, evtExamId, scopedCode].filter(Boolean) as string[])));
        if (evt?.detail?.enrollment) {
          setCandidateEnrollments((prev) => [
            evt.detail.enrollment,
            ...prev.filter((e) => {
              const eLvl = normalizeLevelKey(e?.certificationLevel || e?.examLevel || e?.levelName);
              return !(e?.examId === evtExamId || (e?.certificationId === cId && evtLvlKey && eLvl === evtLvlKey));
            }),
          ]);
        }
        if (evt?.detail?.examEnrollment) {
          setExamEnrollments((prev) => [
            evt.detail.examEnrollment,
            ...prev.filter((e) => e?.examId !== (evt.detail.examEnrollment.examId || evtExamId)),
          ]);
        }
      }
      loadData();
    };
    window.addEventListener('aicqb:exam-enrolled', syncPortal);
    window.addEventListener('aicqb:exam-completed', syncPortal);
    return () => {
      window.removeEventListener('aicqb:exam-enrolled', syncPortal);
      window.removeEventListener('aicqb:exam-completed', syncPortal);
    };
  }, []);

  // Live Firestore & mobile-return focus synchronization
  useExamEnrollmentSync(() => {
    if (!authLoading && (user || getAuthToken())) {
      loadData();
    }
  }, authLoading ? undefined : (user?.uid || (user as any)?.id));

  const loadData = async () => {
    const seq = ++fetchSeqRef.current;
    const isAuthed = !authLoading && Boolean(user || getAuthToken());
    try {
      if (certifications.length === 0) setLoading(true);
      const [certRes, statusRes, levelsRes] = await Promise.all([
        api.getCertifications({
          search: searchTerm,
          domain: selectedDomain === 'All Categories' ? 'All' : selectedDomain,
          publicOnly: 'true',
        }).catch(() => ({ success: false, certifications: [] })),
        isAuthed
          ? api.getCandidateCertificationStatus().catch(() => ({ success: false, enrolledCertIds: [], completedCertIds: [] }))
          : Promise.resolve({ success: false, skippedAuth: true, enrolledCertIds: [], completedCertIds: [] }),
        api.getExamLevels().catch(() => ({ success: false, levels: [] })),
      ]);

      if (seq !== fetchSeqRef.current) return;

      if (levelsRes && levelsRes.success && Array.isArray(levelsRes.levels)) {
        setExamLevelsCatalog(levelsRes.levels);
      }

      if (certRes.success && Array.isArray(certRes.certifications)) {
        setCertifications(certRes.certifications);
        try { localStorage.setItem('aicqb_all_certifications', JSON.stringify(certRes.certifications)); } catch (_) { }
      }

      if (statusRes.success) {
        const freshCompleted = Array.isArray((statusRes as any).completedExamIds)
          ? (statusRes as any).completedExamIds
          : (Array.isArray(statusRes.completedCertIds) ? statusRes.completedCertIds : []);
        const freshEnrolledRaw = Array.isArray((statusRes as any).enrolledExamIds)
          ? (statusRes as any).enrolledExamIds
          : (Array.isArray(statusRes.enrolledCertIds) ? statusRes.enrolledCertIds : []);
        let combinedExamEnrollments = Array.isArray((statusRes as any).examEnrollments) ? [...(statusRes as any).examEnrollments] : [];
        const extraEnrolledIds = [...freshEnrolledRaw];

        if (combinedExamEnrollments.length === 0 && (user?.uid || user?.email)) {
          const fsEnrollments = await fetchCandidateEnrollmentsFromClientFirestore(
            user?.uid,
            user?.email,
            candidate?.candidateId || (user as any)?.candidateId
          );
          if (fsEnrollments.length > 0) {
            combinedExamEnrollments = fsEnrollments;
            fsEnrollments.forEach((ee: any) => {
              const pSt = String(ee?.paymentStatus || '').toUpperCase();
              const eSt = String(ee?.examStatus || '').toUpperCase();
              if ((pSt === 'PAID' || pSt === 'SUCCESS') && eSt !== 'COMPLETED') {
                if (ee.examId) extraEnrolledIds.push(ee.examId);
                if (ee.examCode) extraEnrolledIds.push(ee.examCode);
              }
            });
          }
        }

        const freshEnrolled = Array.from(new Set(extraEnrolledIds)).filter((id: string) => !freshCompleted.includes(id));
        setEnrolledCertIds(freshEnrolled);
        setCompletedCertIds(freshCompleted);
        if (Array.isArray(statusRes.enrollments)) {
          setCandidateEnrollments(statusRes.enrollments);
          try {
            localStorage.setItem('aicqb_my_enrollments', JSON.stringify(statusRes.enrollments));
          } catch (_) { }
        }
        if (combinedExamEnrollments.length > 0 || Array.isArray((statusRes as any).examEnrollments)) {
          setExamEnrollments(combinedExamEnrollments);
        }
        if (Array.isArray((statusRes as any).pendingExamIds)) {
          setPendingCertIds((statusRes as any).pendingExamIds);
        } else if (Array.isArray(statusRes.pendingCertIds)) {
          setPendingCertIds(statusRes.pendingCertIds);
        }
        if (Array.isArray((statusRes as any).failedExamIds)) {
          setFailedCertIds((statusRes as any).failedExamIds);
        } else if (Array.isArray((statusRes as any).failedCertIds)) {
          setFailedCertIds((statusRes as any).failedCertIds);
        }
        try {
          localStorage.setItem('aicqb_enrolled_cert_ids', JSON.stringify(freshEnrolled));
          localStorage.setItem('aicqb_completed_cert_ids', JSON.stringify(freshCompleted));
          if (Array.isArray((statusRes as any).examEnrollments)) {
            localStorage.setItem('aicqb_exam_enrollments', JSON.stringify((statusRes as any).examEnrollments));
          }
        } catch (_) { }
        if (Array.isArray(statusRes.certificates)) {
          setCandidateCertificates(statusRes.certificates);
        }
      }
    } catch (err) {
      console.error('Failed to load certifications data:', err);
    } finally {
      if (seq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  };

  // Dynamically derive category domains from active catalog
  const domainOptions = [
    'All Categories',
    ...Array.from(new Set(certifications.map((c) => c.domain).filter(Boolean))),
  ];

  // Helper matchers (strictly level-scoped so Foundation, Professional & Expert remain independent)
  const normalize = (val?: string) => (val || '').replace(/®/g, '').trim().toLowerCase();

  const levelKeyFromName = (name?: string): ExamLevelKey => normalizeLevelKey(name);

  const getActiveLevelsForCert = (cert: Certification): any[] => {
    const fromCatalog = examLevelsCatalog.filter(
      (el) =>
        (el.certificationId === cert.id || el.certificationCode === cert.code) &&
        (el.levelStatus || 'Active').toLowerCase() === 'active'
    );
    if (fromCatalog.length > 0) return fromCatalog;
    const embedded = Array.isArray((cert as any).levels) ? (cert as any).levels : [];
    return embedded.filter((el: any) => (el.levelStatus || 'Active').toLowerCase() === 'active');
  };

  const getLevelConfigForCert = (cert: Certification, targetLevelKey: 'All' | ExamLevelKey) => {
    const activeLevels = getActiveLevelsForCert(cert);
    const desiredKey = targetLevelKey === 'All' ? levelKeyFromName(cert.level) : targetLevelKey;
    const matched = activeLevels.find((el: any) => levelKeyFromName(el.levelName) === desiredKey);
    if (matched) {
      return {
        levelId: matched.levelId || matched.id,
        levelName: canonicalLevelName(matched.levelName),
        levelKey: levelKeyFromName(matched.levelName),
        examFee: Number(matched.examFee ?? matched.examFeeINR ?? cert.examFee ?? 0),
        examFeeUSD: Number(matched.examFeeUSD ?? getUsdPrice(matched, getUsdPrice(cert))),
        examDuration: Number(matched.examDuration || parseInt(cert.duration) || 90),
        passingPercentage: Number(matched.passingPercentage ?? matched.passingThreshold ?? cert.passingCriteria ?? 70),
        totalQuestions: Number(matched.totalQuestions || (desiredKey === 'foundation' ? 50 : desiredKey === 'expert' ? 100 : 75)),
        taxPercentage: Number(matched.taxPercentage || 0),
      };
    }
    const defaultDur = desiredKey === 'foundation' ? 60 : desiredKey === 'expert' ? 120 : 90;
    const defaultQs = desiredKey === 'foundation' ? 50 : desiredKey === 'expert' ? 100 : 75;
    const defaultPass = desiredKey === 'expert' ? 75 : 70;
    return {
      levelId: desiredKey === 'foundation' ? 'lvl_fnd' : desiredKey === 'expert' ? 'lvl_exp' : 'lvl_prf',
      levelName: canonicalLevelName(desiredKey),
      levelKey: desiredKey,
      examFee: getInrPrice(cert, 1),
      examFeeUSD: getUsdPrice(cert, 0.01),
      examDuration: defaultDur,
      passingPercentage: defaultPass,
      totalQuestions: defaultQs,
      taxPercentage: 0,
    };
  };

  interface ExamLevelCardItem {
    key: string;
    cert: Certification;
    levelKey: ExamLevelKey;
    levelName: string;
    examId: string;
    examCode: string;
    levelCfg: NonNullable<ReturnType<typeof getLevelConfigForCert>>;
    feeINR: number;
    feeUSD: number;
    durationMinutes: number;
    passingPercentage: number;
    totalQuestions?: number;
    completed: boolean;
    enrolled: boolean;
    pendingPayment: boolean;
    failedPayment: boolean;
    matchedCertificate?: Certificate;
    enrollment?: any;
    examEnrollment?: any;
  }

  const allExamLevelItems: ExamLevelCardItem[] = certifications.flatMap((cert) => {
    const activeLevels = getActiveLevelsForCert(cert);
    const orderedKeys: ExamLevelKey[] = ['foundation', 'professional', 'expert'];
    const presentKeys = activeLevels.length > 0
      ? orderedKeys.filter((k) => activeLevels.some((al: any) => levelKeyFromName(al.levelName) === k))
      : orderedKeys;
    const keysToRender: ExamLevelKey[] = presentKeys.length > 0 ? presentKeys : orderedKeys;

    return keysToRender.map((lvlKey) => {
      const levelName = canonicalLevelName(lvlKey);
      const examId = getScopedExamId(cert.id, lvlKey);
      const examCode = getLevelExamCode(cert.code, lvlKey);
      const levelCfg = getLevelConfigForCert(cert, lvlKey);
      const certCodeClean = normalize(cert.code);

      const matchedCertificate = candidateCertificates.find(
        (c) =>
          (c.certificationId === cert.id || normalize(c.certificationCode) === certCodeClean || normalize(c.certificationName) === normalize(cert.name)) &&
          normalizeLevelKey(c.credentialLevel || (c as any).certificationLevel || c.certificateNo) === lvlKey
      );

      const matchedEnrollment = candidateEnrollments.find(
        (e) =>
          e?.examId === examId ||
          (((e?.certificationId === cert.id || normalize(e?.certificationCode) === certCodeClean) &&
            normalizeLevelKey(e?.certificationLevel || e?.examLevel || e?.levelName) === lvlKey))
      );

      const matchedEe = examEnrollments.find(
        (ee) =>
          ee?.examId === examId ||
          (ee?.certificationId === cert.id && normalizeLevelKey(ee?.examLevel || ee?.certificationLevel) === lvlKey)
      );

      const completed =
        Boolean(matchedCertificate) ||
        String(matchedEe?.examStatus || '').toUpperCase() === 'COMPLETED' ||
        String(matchedEnrollment?.status || '').toLowerCase() === 'completed' ||
        String(matchedEnrollment?.examStatus || '').toUpperCase() === 'PASSED' ||
        completedCertIds.some((id) => id === examId || normalize(id) === normalize(examCode));

      const enrolled =
        !completed &&
        (['PAID', 'ENROLLED', 'IN_PROGRESS'].includes(String(matchedEe?.examStatus || '').toUpperCase()) ||
          ['ACTIVE', 'ENROLLED'].includes(String(matchedEe?.enrollmentStatus || '').toUpperCase()) ||
          ['PAID', 'ENROLLED'].includes(String(matchedEe?.paymentStatus || '').toUpperCase()) ||
          (['paid', 'enrolled', 'active', 'in-progress', 'success'].includes(String(matchedEnrollment?.status || '').toLowerCase()) &&
            !matchedEnrollment?.isExhausted) ||
          enrolledCertIds.some((id) => id === examId || normalize(id) === normalize(examCode)));

      const pendingPayment =
        !completed &&
        !enrolled &&
        (String(matchedEe?.examStatus || '').toUpperCase() === 'PAYMENT_PENDING' ||
          pendingCertIds.some((id) => id === examId || normalize(id) === normalize(examCode)));

      const failedPayment =
        !completed &&
        !enrolled &&
        !pendingPayment &&
        (String(matchedEe?.examStatus || '').toUpperCase() === 'PAYMENT_FAILED' ||
          failedCertIds.some((id) => id === examId || normalize(id) === normalize(examCode)));

      const feeINR = enrolled
        ? (Number((matchedEnrollment as any)?.amount || matchedEe?.amount) || levelCfg.examFee || getInrPrice(cert, 1))
        : (levelCfg.examFee ?? getInrPrice(cert, 1));
      const feeUSD = enrolled
        ? (Number((matchedEnrollment as any)?.listedAmountUSD) ||
          ((matchedEnrollment as any)?.currency === 'USD' ? Number(matchedEnrollment?.amount) : 0) ||
          levelCfg.examFeeUSD ||
          getUsdPrice(cert))
        : (levelCfg.examFeeUSD ?? getUsdPrice(cert));

      return {
        key: examId,
        cert,
        levelKey: lvlKey,
        levelName,
        examId,
        examCode,
        levelCfg,
        feeINR,
        feeUSD,
        durationMinutes: Number(matchedEnrollment?.examDuration || matchedEe?.examDuration || levelCfg.examDuration || parseInt(cert.duration) || 90),
        passingPercentage: Number(matchedEe?.passingPercentage || levelCfg.passingPercentage || cert.passingCriteria || 70),
        totalQuestions: levelCfg.totalQuestions,
        completed,
        enrolled,
        pendingPayment,
        failedPayment,
        matchedCertificate,
        enrollment: matchedEnrollment,
        examEnrollment: matchedEe,
      };
    });
  });

  const getPurchasedLevelsForCert = (cert: Certification): string[] =>
    allExamLevelItems
      .filter((item) => item.cert.id === cert.id && (item.enrolled || item.completed))
      .map((item) => item.levelKey);

  // Dynamic level-wise filter collections:
  // Paying for Foundation removes ONLY Foundation from Available Certifications, leaving Professional & Expert visible!
  const enrolledCerts = allExamLevelItems.filter((item) => item.enrolled);
  const completedCerts = allExamLevelItems.filter((item) => item.completed);
  const availableCerts = allExamLevelItems.filter((item) => !item.enrolled && !item.completed);

  const baseTabItems =
    activeTab === 'enrolled'
      ? enrolledCerts
      : activeTab === 'completed'
        ? completedCerts
        : availableCerts;

  const displayCertifications = baseTabItems.filter(
    (item) => selectedLevelFilter === 'All' || item.levelKey === selectedLevelFilter
  );

  return (
    <div className="space-y-6">
      {/* Title matching Image 2 #3 */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-[#10264B]">Certifications</h1>
          <p className="text-xs text-gray-500 mt-0.5">
            Explore and enroll in AIICQB professional certifications.
          </p>
        </div>
      </div>

      {/* Real-time Enrolled & Exam Added Alert Banner */}
      {enrolledSuccessBanner && (
        <div className="bg-emerald-50 border border-emerald-300 rounded-2xl sm:rounded-xl p-3.5 sm:p-4 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center space-x-3">
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center flex-shrink-0 mt-0.5 sm:mt-0">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <div>
              <p className="text-sm font-bold text-emerald-950">
                Payment Confirmed & Exam Scheduled!
              </p>
              <p className="text-xs text-emerald-800 leading-relaxed mt-0.5">
                You are enrolled in <span className="font-bold">{enrolledSuccessBanner.name} ({enrolledSuccessBanner.code})</span>. The examination has been automatically added to your <strong>My Exams</strong> section!
              </p>
            </div>
          </div>
          <div className="flex items-center space-x-2 flex-shrink-0 w-full sm:w-auto pt-2 sm:pt-0 border-t sm:border-t-0 border-emerald-200">
            <button
              onClick={() => navigate('/portal/exams')}
              className="flex-1 sm:flex-initial px-4 py-2.5 sm:py-2 bg-[#10264B] hover:bg-[#1E3A6E] text-white text-xs font-bold rounded-xl sm:rounded-lg shadow-sm transition-all flex items-center justify-center space-x-1.5 cursor-pointer"
            >
              <span>View in My Exams</span>
              <ChevronRight className="w-4 h-4 text-[#F47716]" />
            </button>
            <button
              onClick={() => setEnrolledSuccessBanner(null)}
              className="p-2 sm:p-1.5 text-[#F47716] hover:bg-orange-50 rounded-lg cursor-pointer"
              aria-label="Dismiss banner"
            >
              <X className="w-4 h-4 text-[#F47716] stroke-[3]" />
            </button>
          </div>
        </div>
      )}

      {/* Search and Filters matching Image 2 #3 */}
      <div className="bg-white rounded-2xl sm:rounded-xl border border-gray-200 p-3.5 sm:p-4 shadow-sm space-y-3 sm:space-y-4">
        <div className="flex flex-col sm:flex-row gap-2.5 sm:gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-3.5 sm:top-3" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search certifications by name, code, domain..."
              className="w-full pl-10 pr-3.5 py-2.5 sm:py-2 text-xs sm:text-sm bg-slate-50 border border-gray-300 rounded-xl sm:rounded-lg focus:outline-none focus:ring-1 focus:ring-[#F47716]"
            />
          </div>
          <select
            value={selectedDomain}
            onChange={(e) => setSelectedDomain(e.target.value)}
            className="px-3.5 py-2.5 sm:py-2 text-xs sm:text-sm bg-slate-50 border border-gray-300 rounded-xl sm:rounded-lg focus:outline-none font-medium text-gray-700 sm:w-64 cursor-pointer"
          >
            {domainOptions.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </div>

        {/* Tab Pills + Direct Dynamic Exam Level Selector */}
        <div className="space-y-3 pt-2 border-t border-gray-100">
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setActiveTab('all')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${activeTab === 'all'
                ? 'bg-[#F47716] text-white shadow-sm'
                : 'bg-slate-100 text-gray-600 hover:bg-slate-200'
                }`}
            >
              Available Certifications ({availableCerts.length})
            </button>
            <button
              onClick={() => setActiveTab('enrolled')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center space-x-1.5 ${activeTab === 'enrolled'
                ? 'bg-[#10264B] text-white shadow-sm'
                : 'bg-slate-100 text-gray-600 hover:bg-slate-200'
                }`}
            >
              <span>Enrolled</span>
              <span
                className={`px-1.5 py-0.2 rounded-full text-[10px] ${activeTab === 'enrolled' ? 'bg-white/20 text-white' : 'bg-blue-100 text-blue-800'
                  }`}
              >
                {enrolledCerts.length}
              </span>
            </button>
            <button
              onClick={() => setActiveTab('completed')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center space-x-1.5 ${activeTab === 'completed'
                ? 'bg-emerald-700 text-white shadow-sm'
                : 'bg-slate-100 text-gray-600 hover:bg-slate-200'
                }`}
            >
              <span>Completed</span>
              <span
                className={`px-1.5 py-0.2 rounded-full text-[10px] ${activeTab === 'completed' ? 'bg-white/20 text-white' : 'bg-emerald-100 text-emerald-800'
                  }`}
              >
                {completedCerts.length}
              </span>
            </button>
          </div>

          {/* Dynamic Exam Level Filter Pills: Foundation / Professional / Expert */}
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-gray-100">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1 mr-1">
              <GraduationCap className="w-3.5 h-3.5 text-[#F47716]" />
              <span>Exam Level:</span>
            </span>
            <button
              type="button"
              onClick={() => setSelectedLevelFilter('All')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all cursor-pointer ${selectedLevelFilter === 'All'
                ? 'bg-[#10264B] text-white border-[#10264B] shadow-xs'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
            >
              All Levels
            </button>
            <button
              type="button"
              onClick={() => setSelectedLevelFilter('foundation')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all cursor-pointer flex items-center gap-1.5 ${selectedLevelFilter === 'foundation'
                ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                : 'bg-blue-50/70 text-blue-700 border-blue-200 hover:bg-blue-100/80'
                }`}
            >
              <span className={`w-2 h-2 rounded-full ${selectedLevelFilter === 'foundation' ? 'bg-white' : 'bg-blue-500'}`} />
              <span>Foundation Level</span>
            </button>
            <button
              type="button"
              onClick={() => setSelectedLevelFilter('professional')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all cursor-pointer flex items-center gap-1.5 ${selectedLevelFilter === 'professional'
                ? 'bg-[#F47716] text-white border-[#F47716] shadow-xs'
                : 'bg-orange-50/70 text-[#F47716] border-orange-200 hover:bg-orange-100/80'
                }`}
            >
              <span className={`w-2 h-2 rounded-full ${selectedLevelFilter === 'professional' ? 'bg-white' : 'bg-[#F47716]'}`} />
              <span>Professional Level</span>
            </button>
            <button
              type="button"
              onClick={() => setSelectedLevelFilter('expert')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all cursor-pointer flex items-center gap-1.5 ${selectedLevelFilter === 'expert'
                ? 'bg-purple-700 text-white border-purple-700 shadow-xs'
                : 'bg-purple-50/70 text-purple-700 border-purple-200 hover:bg-purple-100/80'
                }`}
            >
              <span className={`w-2 h-2 rounded-full ${selectedLevelFilter === 'expert' ? 'bg-white' : 'bg-purple-600'}`} />
              <span>Expert Level</span>
            </button>
          </div>
        </div>
      </div>

      {/* Certification Rows matching Image 2 #3 */}
      {loading ? (
        <div className="py-16 text-center">
          <Loader2 className="w-8 h-8 animate-spin text-[#F47716] mx-auto" />
          <p className="text-xs text-gray-500 mt-2">Loading catalog...</p>
        </div>
      ) : displayCertifications.length === 0 ? (
        <div className="bg-white rounded-2xl border border-gray-200 p-12 text-center space-y-3 shadow-xs">
          <div className="w-12 h-12 rounded-2xl bg-orange-50 text-[#F47716] flex items-center justify-center mx-auto">
            <Award className="w-6 h-6" />
          </div>
          <h3 className="text-sm font-bold text-[#10264B]">
            {activeTab === 'enrolled'
              ? 'No enrolled certifications yet'
              : activeTab === 'completed'
                ? 'No completed certifications yet'
                : 'No matching certifications found'}
          </h3>
          <p className="text-xs text-gray-500 max-w-md mx-auto">
            {activeTab === 'enrolled'
              ? 'Browse the All Certifications catalog and click "Enroll Now" to register for international exams.'
              : activeTab === 'completed'
                ? 'Take your scheduled examinations to pass and unlock verifiable international digital credentials.'
                : 'Try clearing your search query or selecting "All Categories" from the domain filter.'}
          </p>
          {activeTab !== 'all' && (
            <button
              onClick={() => setActiveTab('all')}
              className="px-4 py-2 bg-[#F47716] hover:bg-[#DC660E] text-white text-xs font-bold rounded-lg shadow-sm transition-colors cursor-pointer"
            >
              Browse All Certifications
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3.5">
          {displayCertifications.map((item) => {
            const {
              cert,
              levelKey: displayLevelKey,
              levelName: displayLevelName,
              examId,
              examCode: displayExamCode,
              levelCfg: activeLevelCfg,
              feeINR: displayInrFee,
              feeUSD: displayUsdFee,
              durationMinutes,
              passingPercentage: displayPassingPct,
              totalQuestions: displayTotalQuestions,
              completed,
              enrolled,
              pendingPayment,
              failedPayment,
              matchedCertificate,
              enrollment,
              examEnrollment,
            } = item;
            const displayDurationText = `${durationMinutes} Minutes`;
            const rawExamStatus = (examEnrollment?.examStatus || enrollment?.examStatus || 'NOT_STARTED').toUpperCase();
            const enrAttemptsRemaining = Number(enrollment?.attemptsRemaining ?? 3);
            const enrTotalAttempts = Number(enrollment?.totalAttemptsAllowed ?? 3);
            const isRetakeReady = enrolled && (rawExamStatus === 'FAILED' || Boolean(enrollment?.isRetake)) && enrAttemptsRemaining > 0;
            const examStatusLabel =
              rawExamStatus === 'COMPLETED' || rawExamStatus === 'PASSED'
                ? 'COMPLETED'
                : rawExamStatus === 'IN_PROGRESS'
                  ? 'IN_PROGRESS'
                  : isRetakeReady
                    ? `Retake Free (${enrAttemptsRemaining}/${enrTotalAttempts} Left)`
                    : 'ENROLLED';

            return (
              <div
                key={item.key}
                className={`bg-white rounded-2xl sm:rounded-xl border p-4 sm:p-5 shadow-xs hover:shadow-md transition-all flex flex-col md:flex-row md:items-center justify-between gap-3.5 sm:gap-4 ${completed
                  ? 'border-emerald-200 bg-emerald-50/10'
                  : enrolled
                    ? 'border-blue-200 bg-blue-50/10'
                    : 'border-gray-200'
                  }`}
              >
                <div className="flex items-start space-x-3 sm:space-x-4">
                  <div
                    className={`w-10 h-10 sm:w-12 sm:h-12 rounded-xl flex items-center justify-center flex-shrink-0 mt-0.5 sm:mt-0 ${completed
                      ? 'bg-emerald-100 text-emerald-700'
                      : enrolled
                        ? 'bg-blue-100 text-[#10264B]'
                        : 'bg-slate-100 text-[#10264B]'
                      }`}
                  >
                    <Award className="w-5 h-5 sm:w-6 sm:h-6 text-[#F47716]" />
                  </div>
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                      <h3 className="text-sm sm:text-base font-bold text-[#10264B] leading-snug">{cert.name}</h3>
                      <span className="text-[10px] sm:text-[11px] font-mono text-gray-500 font-semibold">
                        ({displayExamCode})
                      </span>
                      {completed && (
                        <span className="inline-flex items-center space-x-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-600 text-white shadow-2xs">
                          <CheckCircle2 className="w-3 h-3 text-white" />
                          <span>Done • Exam Completed</span>
                        </span>
                      )}
                      {pendingPayment && (
                        <span className="inline-flex items-center space-x-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-800 border border-amber-300">
                          <span>Payment Pending</span>
                        </span>
                      )}
                      {failedPayment && (
                        <span className="inline-flex items-center space-x-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-rose-100 text-rose-800 border border-rose-300">
                          <span>Payment Failed</span>
                        </span>
                      )}
                    </div>

                    {/* Enrolled Status Pills: Payment Paid | Enrollment Enrolled | Exam Status */}
                    {enrolled && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>Payment: Paid</span>
                        </span>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-bold bg-blue-50 text-blue-700 border border-blue-200">
                          <span>Status: Enrolled</span>
                        </span>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-bold bg-amber-50 text-amber-800 border border-amber-200">
                          <span>Exam: {examStatusLabel}</span>
                        </span>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-gray-500">
                      <span className="font-medium text-gray-700">{cert.domain}</span>
                      <span>•</span>
                      <span className="font-medium text-slate-700">{displayDurationText}</span>
                      {displayTotalQuestions && (
                        <>
                          <span>•</span>
                          <span>{displayTotalQuestions} Qs</span>
                        </>
                      )}
                      <span>•</span>
                      <span className="text-emerald-700 font-semibold">
                        Pass: {displayPassingPct}%
                      </span>
                    </div>
                  </div>
                </div>

                {/* Right Side: Level, Dynamic Backend Price & Action */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between sm:justify-end gap-3 pt-3 md:pt-0 border-t md:border-t-0 border-gray-100">
                  <div className="flex items-center justify-between sm:justify-end gap-3 w-full sm:w-auto">
                    {enrolled ? (
                      <div
                        title="Enrolled & Paid Exam Level (Independent Purchase)"
                        className={`px-2.5 py-1 text-[11px] font-bold rounded-md border flex items-center space-x-1.5 shadow-2xs cursor-default ${displayLevelKey === 'foundation'
                          ? 'bg-blue-50 text-blue-700 border-blue-200'
                          : displayLevelKey === 'expert'
                            ? 'bg-purple-50 text-purple-700 border-purple-200'
                            : 'bg-orange-50 text-orange-700 border-orange-200'
                          }`}
                      >
                        <GraduationCap className={`w-3.5 h-3.5 ${displayLevelKey === 'foundation'
                          ? 'text-blue-600'
                          : displayLevelKey === 'expert'
                            ? 'text-purple-600'
                            : 'text-[#F47716]'
                          }`} />
                        <span>{displayLevelName}</span>
                      </div>
                    ) : completed ? (
                      <div
                        title="Completed Credential Level"
                        className="px-2.5 py-1 bg-emerald-50 text-emerald-800 text-[11px] font-bold rounded-md border border-emerald-300 flex items-center space-x-1.5 shadow-2xs cursor-default"
                      >
                        <GraduationCap className="w-3.5 h-3.5 text-emerald-600" />
                        <span>{displayLevelName}</span>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setInitialLevelModalId(displayLevelKey);
                          setSelectedForLevelModal(cert);
                        }}
                        title="Click to compare exam levels"
                        className={`px-2.5 py-1 text-[11px] font-bold rounded-md border flex items-center space-x-1 transition-colors cursor-pointer ${displayLevelKey === 'foundation'
                          ? 'bg-blue-50 hover:bg-blue-100 text-blue-700 border-blue-200'
                          : displayLevelKey === 'expert'
                            ? 'bg-purple-50 hover:bg-purple-100 text-purple-700 border-purple-200'
                            : 'bg-orange-50 hover:bg-orange-100 text-orange-700 border-orange-200'
                          }`}
                      >
                        <GraduationCap className={`w-3.5 h-3.5 ${displayLevelKey === 'foundation'
                          ? 'text-blue-600'
                          : displayLevelKey === 'expert'
                            ? 'text-purple-600'
                            : 'text-[#F47716]'
                          }`} />
                        <span>{displayLevelName}</span>
                      </button>
                    )}

                    <div className="text-right">
                      <span className="text-[10px] text-gray-400 sm:hidden block font-medium">Exam Fee (INR)</span>
                      <span className="text-base sm:text-lg font-black text-[#10264B]">
                        {formatInr(displayInrFee)}
                      </span>
                      <span className="text-[10px] text-gray-400 block font-semibold">INR</span>
                    </div>
                  </div>

                  {/* Dynamic Action Button depending on Candidate Status for THIS Level */}
                  <div className="w-full sm:w-auto">
                    {completed ? (
                      matchedCertificate ? (
                        <button
                          onClick={() => {
                            const loggedName = user?.fullName || candidate?.fullName || '';
                            const loggedId = user?.candidateId || candidate?.candidateId || '';
                            setSelectedCertificateModal({
                              ...matchedCertificate,
                              candidateName: loggedName || matchedCertificate.candidateName,
                              candidateId: loggedId || matchedCertificate.candidateId,
                            } as any);
                          }}
                          className="w-full sm:w-auto px-4 py-2.5 sm:py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl sm:rounded-lg shadow-sm transition-all flex items-center justify-center space-x-1 cursor-pointer"
                        >
                          <FileCheck2 className="w-3.5 h-3.5" />
                          <span>View Certificate &gt;</span>
                        </button>
                      ) : (
                        <button
                          onClick={() => navigate('/portal/certificates')}
                          className="w-full sm:w-auto px-4 py-2.5 sm:py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl sm:rounded-lg shadow-sm transition-all flex items-center justify-center space-x-1 cursor-pointer"
                        >
                          <FileCheck2 className="w-3.5 h-3.5" />
                          <span>View Result &gt;</span>
                        </button>
                      )
                    ) : enrolled ? (
                      <button
                        onClick={() => {
                          navigate(`/portal/exams?level=${encodeURIComponent(displayLevelName)}&cert=${encodeURIComponent(cert.id)}`, {
                            state: {
                              level: displayLevelName,
                              examId,
                              certificationId: cert.id,
                              certificationCode: displayExamCode,
                              openInstructions: true,
                            }
                          });
                        }}
                        className={`w-full sm:w-auto px-4 py-2.5 sm:py-2 text-white font-bold text-xs rounded-xl sm:rounded-lg shadow-sm transition-all flex items-center justify-center space-x-1.5 whitespace-nowrap cursor-pointer ${isRetakeReady || rawExamStatus === 'IN_PROGRESS'
                          ? 'bg-[#F47716] hover:bg-[#DC660E]'
                          : 'bg-[#10264B] hover:bg-[#1E3A6E]'
                          }`}
                      >
                        <CalendarCheck className={`w-3.5 h-3.5 ${isRetakeReady || rawExamStatus === 'IN_PROGRESS' ? 'text-white' : 'text-[#F47716]'}`} />
                        <span>
                          {rawExamStatus === 'IN_PROGRESS'
                            ? 'Resume Test >'
                            : isRetakeReady
                              ? `Retake Exam (${enrAttemptsRemaining} Left) >`
                              : 'Start Test >'}
                        </span>
                      </button>
                    ) : (
                      <button
                        onClick={() => {
                          if (!user) {
                            navigate(`/login?redirect=${encodeURIComponent('/portal/certifications')}`);
                            return;
                          }
                          setSelectedForEnroll({
                            ...cert,
                            level: displayLevelName,
                            code: `${displayExamCode}®`,
                            examFee: activeLevelCfg.examFee ?? displayInrFee,
                            examFeeUSD: activeLevelCfg.examFeeUSD ?? displayUsdFee,
                            examDuration: durationMinutes,
                            passingPercentage: displayPassingPct,
                            totalQuestions: displayTotalQuestions,
                            taxPercentage: activeLevelCfg.taxPercentage ?? 0,
                            duration: `${durationMinutes} Minutes`,
                          });
                        }}
                        className="w-full sm:w-auto px-4 py-2.5 sm:py-2 bg-[#F47716] hover:bg-[#DC660E] text-white font-bold text-xs rounded-xl sm:rounded-lg shadow-sm transition-all flex items-center justify-center cursor-pointer"
                      >
                        {failedPayment
                          ? 'Retry Payment >'
                          : pendingPayment
                            ? 'Payment Pending • Complete Payment >'
                            : 'Enroll Now >'}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Select Exam Level Modal (Matching Screenshot) */}
      {selectedForLevelModal && (
        <SelectExamLevelModal
          certification={selectedForLevelModal}
          initialLevelId={initialLevelModalId}
          purchasedLevels={getPurchasedLevelsForCert(selectedForLevelModal)}
          onClose={() => setSelectedForLevelModal(null)}
          onContinue={(selectedLevel) => {
            const targetCert = selectedForLevelModal;
            setSelectedForLevelModal(null);
            const chosenExamId = getScopedExamId(targetCert.id, selectedLevel.levelName);
            const chosenItem = allExamLevelItems.find((i) => i.examId === chosenExamId);
            if (chosenItem?.enrolled || chosenItem?.completed) {
              navigate(`/portal/exams?level=${encodeURIComponent(selectedLevel.levelName)}&cert=${encodeURIComponent(targetCert.id)}`, {
                state: { level: selectedLevel.levelName, examId: chosenExamId, certificationId: targetCert.id, certificationCode: targetCert.code },
              });
              return;
            }
            setSelectedForEnroll({
              ...targetCert,
              level: selectedLevel.levelName,
              code: selectedLevel.code,
              examFee: selectedLevel.amount,
              examFeeUSD: selectedLevel.amountUSD,
              duration: `${selectedLevel.durationMinutes} Minutes`,
              mcqs: selectedLevel.mcqs,
            });
          }}
        />
      )}

      {/* Razorpay Checkout Trigger */}
      {selectedForEnroll && (
        <RazorpayModal
          certificationId={selectedForEnroll.id}
          certificationName={selectedForEnroll.name}
          certificationCode={selectedForEnroll.code}
          certificationLevel={selectedForEnroll.level}
          amount={selectedForEnroll.examFee}
          amountUSD={selectedForEnroll.examFeeUSD}
          examDuration={selectedForEnroll.examDuration || parseInt(selectedForEnroll.duration) || 90}
          taxPercentage={selectedForEnroll.taxPercentage || 0}
          currency={selectedForEnroll.currency}
          onSuccess={(verifyPayload: any) => {
            const enrolledItem = selectedForEnroll;
            // Keep RazorpayModal open so the candidate sees the Payment Completed Successfully message & receipt
            if (enrolledItem) {
              const enrolledScopedId = getScopedExamId(enrolledItem.id, enrolledItem.level);
              const enrolledScopedCode = getLevelExamCode(enrolledItem.code, enrolledItem.level);
              const enrolledLvlKey = normalizeLevelKey(enrolledItem.level);
              setEnrolledSuccessBanner({
                name: enrolledItem.name,
                code: `${enrolledScopedCode} (${canonicalLevelName(enrolledItem.level)})`,
              });

              // Instantly switch to the 'Enrolled' tab so the purchased level is visible immediately
              setActiveTab('enrolled');

              // Instantly update local enrolled states strictly scoped by examId
              setEnrolledCertIds((prev) => {
                const next = Array.from(new Set([...prev, enrolledScopedId, enrolledScopedCode]));
                try {
                  localStorage.setItem('aicqb_enrolled_cert_ids', JSON.stringify(next));
                } catch (_) { }
                return next;
              });

              if (verifyPayload?.enrollment) {
                setCandidateEnrollments((prev) => [
                  verifyPayload.enrollment,
                  ...prev.filter((e) => {
                    const eLvl = normalizeLevelKey(e?.certificationLevel || e?.examLevel || e?.levelName);
                    return !(e?.examId === enrolledScopedId || (e?.certificationId === enrolledItem.id && eLvl === enrolledLvlKey));
                  }),
                ]);
              }
              if (verifyPayload?.examEnrollment) {
                setExamEnrollments((prev) => [
                  verifyPayload.examEnrollment,
                  ...prev.filter((e) => e?.examId !== (verifyPayload.examEnrollment.examId || enrolledScopedId)),
                ]);
              }

              // Refresh schedules from server immediately (no-store) so My Exams has authoritative record ready
              api.getMySchedules().then((res) => {
                if (res?.success && Array.isArray(res.upcoming)) {
                  try {
                    localStorage.setItem('aicqb_my_upcoming', JSON.stringify(res.upcoming));
                    localStorage.setItem('aicqb_my_schedules', JSON.stringify(res.upcoming));
                  } catch (_) { }
                }
              }).catch(() => { });
            }
            loadData();
          }}
          onClose={() => setSelectedForEnroll(null)}
        />
      )}

      {/* Full Certificate Modal */}
      {selectedCertificateModal && (
        <CertificateModal
          certificate={selectedCertificateModal}
          onClose={() => setSelectedCertificateModal(null)}
        />
      )}
    </div>
  );
};
