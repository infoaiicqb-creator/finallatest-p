import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../services/api';
import { Certification, Certificate } from '../../types';
import { RazorpayModal } from '../../components/RazorpayModal';
import { CertificateModal } from '../../components/CertificateModal';
import { SelectExamLevelModal } from '../../components/SelectExamLevelModal';
import { formatInr, getInrPrice, getUsdPrice } from '../../utils/currency';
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
  const { user, candidate } = useAuth();

  const [certifications, setCertifications] = useState<Certification[]>(() => safeReadArray<Certification>('aicqb_all_certifications'));
  const [loading, setLoading] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedDomain, setSelectedDomain] = useState('All');
  const [activeTab, setActiveTab] = useState<'all' | 'enrolled' | 'completed'>('all');
  const [selectedLevelFilter, setSelectedLevelFilter] = useState<'All' | 'foundation' | 'professional' | 'expert'>('All');
  const [examLevelsCatalog, setExamLevelsCatalog] = useState<any[]>([]);
  const [initialLevelModalId, setInitialLevelModalId] = useState<'foundation' | 'professional' | 'expert'>('professional');

  // Candidate status (Enrolled, Pending & Completed)
  const [enrolledCertIds, setEnrolledCertIds] = useState<string[]>(() => safeReadArray<string>('aicqb_enrolled_cert_ids'));
  const [pendingCertIds, setPendingCertIds] = useState<string[]>([]);
  const [completedCertIds, setCompletedCertIds] = useState<string[]>(() => safeReadArray<string>('aicqb_completed_cert_ids'));
  const [candidateCertificates, setCandidateCertificates] = useState<Certificate[]>([]);
  const [candidateEnrollments, setCandidateEnrollments] = useState<any[]>(() => safeReadArray<any>('aicqb_my_enrollments'));

  // Modals
  const [selectedForLevelModal, setSelectedForLevelModal] = useState<Certification | null>(null);
  const [selectedForEnroll, setSelectedForEnroll] = useState<any>(null);
  const [selectedCertificateModal, setSelectedCertificateModal] = useState<Certificate | null>(null);
  const [enrolledSuccessBanner, setEnrolledSuccessBanner] = useState<{ name: string; code: string } | null>(null);

  useEffect(() => {
    loadData();
  }, [searchTerm, selectedDomain]);

  useEffect(() => {
    const syncPortal = (evt: any) => {
      const cId = evt?.detail?.certificationId;
      const cCode = evt?.detail?.certificationCode;
      if (evt?.type === 'aicqb:exam-enrolled' && (cId || cCode)) {
        setEnrolledCertIds((prev) => Array.from(new Set([...prev, cId, cCode].filter(Boolean) as string[])));
        if (evt?.detail?.enrollment) {
          setCandidateEnrollments((prev) => [
            evt.detail.enrollment,
            ...prev.filter((e) => e.certificationId !== cId),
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

  const loadData = async () => {
    try {
      if (certifications.length === 0) setLoading(true);
      const [certRes, statusRes, levelsRes] = await Promise.all([
        api.getCertifications({
          search: searchTerm,
          domain: selectedDomain === 'All Categories' ? 'All' : selectedDomain,
          publicOnly: 'true',
        }).catch(() => ({ success: false, certifications: [] })),
        api.getCandidateCertificationStatus().catch(() => ({ success: false, enrolledCertIds: [], completedCertIds: [] })),
        api.getExamLevels().catch(() => ({ success: false, levels: [] })),
      ]);

      if (levelsRes && levelsRes.success && Array.isArray(levelsRes.levels)) {
        setExamLevelsCatalog(levelsRes.levels);
      }

      if (certRes.success && Array.isArray(certRes.certifications)) {
        setCertifications(certRes.certifications);
        try { localStorage.setItem('aicqb_all_certifications', JSON.stringify(certRes.certifications)); } catch (_) { }
      }

      if (statusRes.success) {
        const freshCompleted = Array.isArray(statusRes.completedCertIds) ? statusRes.completedCertIds : [];
        const freshEnrolledRaw = Array.isArray(statusRes.enrolledCertIds) ? statusRes.enrolledCertIds : [];
        const freshEnrolled = freshEnrolledRaw.filter((id: string) => !freshCompleted.includes(id));
        setEnrolledCertIds(freshEnrolled);
        setCompletedCertIds(freshCompleted);
        if (Array.isArray(statusRes.enrollments)) {
          setCandidateEnrollments(statusRes.enrollments);
          try {
            localStorage.setItem('aicqb_my_enrollments', JSON.stringify(statusRes.enrollments));
          } catch (_) { }
        }
        if (Array.isArray(statusRes.pendingCertIds)) {
          setPendingCertIds(statusRes.pendingCertIds);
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
      setLoading(false);
    }
  };

  // Dynamically derive category domains from active catalog
  const domainOptions = [
    'All Categories',
    ...Array.from(new Set(certifications.map((c) => c.domain).filter(Boolean))),
  ];

  // Helper matchers
  const normalize = (val?: string) => (val || '').replace(/®/g, '').trim().toLowerCase();

  const isCertPending = (cert: Certification) => {
    if (isCertCompleted(cert) || isCertEnrolled(cert)) return false;
    const certCodeClean = normalize(cert.code);
    return pendingCertIds.some(
      (id) => id === cert.id || normalize(id) === certCodeClean || (certCodeClean && normalize(id).includes(certCodeClean))
    );
  };

  const isCertCompleted = (cert: Certification) => {
    const certCodeClean = normalize(cert.code);
    const certNameClean = normalize(cert.name);
    return (
      completedCertIds.some(
        (id) =>
          id === cert.id ||
          normalize(id) === certCodeClean ||
          (certCodeClean && normalize(id).includes(certCodeClean)) ||
          (certCodeClean && certCodeClean.includes(normalize(id)))
      ) ||
      candidateCertificates.some(
        (c) =>
          c.certificationId === cert.id ||
          normalize(c.certificationCode) === certCodeClean ||
          normalize(c.certificationName) === certNameClean ||
          (certCodeClean && normalize(c.certificationCode).includes(certCodeClean))
      )
    );
  };

  const isCertEnrolled = (cert: Certification) => {
    const certCodeClean = normalize(cert.code);
    return (
      !isCertCompleted(cert) &&
      enrolledCertIds.some(
        (id) =>
          id === cert.id ||
          normalize(id) === certCodeClean ||
          (certCodeClean && normalize(id).includes(certCodeClean)) ||
          (certCodeClean && certCodeClean.includes(normalize(id)))
      )
    );
  };

  const getCertificateForCert = (cert: Certification) => {
    const certCodeClean = normalize(cert.code);
    const certNameClean = normalize(cert.name);
    return candidateCertificates.find(
      (c) =>
        c.certificationId === cert.id ||
        normalize(c.certificationCode) === certCodeClean ||
        normalize(c.certificationName) === certNameClean ||
        (c.certificationCode && certCodeClean.includes(normalize(c.certificationCode))) ||
        (certCodeClean && normalize(c.certificationCode).includes(certCodeClean))
    );
  };

  const getEnrollmentForCert = (cert: Certification) => {
    const certCodeClean = normalize(cert.code);
    const certNameClean = normalize(cert.name);
    return candidateEnrollments.find(
      (e) =>
        e.certificationId === cert.id ||
        normalize(e.certificationCode) === certCodeClean ||
        normalize(e.certificationName) === certNameClean ||
        (certCodeClean && normalize(e.certificationCode).includes(certCodeClean)) ||
        (certCodeClean && certCodeClean.includes(normalize(e.certificationCode)))
    );
  };

  // Resolve active backend level configuration for any certification & target level (zero hardcoded prices)
  const levelKeyFromName = (name?: string): 'foundation' | 'professional' | 'expert' => {
    const l = (name || '').toLowerCase();
    if (l.includes('foundation')) return 'foundation';
    if (l.includes('expert') || l.includes('advanced')) return 'expert';
    return 'professional';
  };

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

  const getLevelConfigForCert = (cert: Certification, targetLevelKey: 'All' | 'foundation' | 'professional' | 'expert') => {
    const activeLevels = getActiveLevelsForCert(cert);
    const desiredKey = targetLevelKey === 'All' ? levelKeyFromName(cert.level) : targetLevelKey;
    const matched = activeLevels.find((el: any) => levelKeyFromName(el.levelName) === desiredKey);
    if (matched) {
      return {
        levelId: matched.levelId || matched.id,
        levelName: matched.levelName,
        levelKey: levelKeyFromName(matched.levelName),
        examFee: Number(matched.examFee ?? matched.examFeeINR ?? cert.examFee ?? 0),
        examFeeUSD: Number(matched.examFeeUSD ?? getUsdPrice(matched, getUsdPrice(cert))),
        examDuration: Number(matched.examDuration || parseInt(cert.duration) || 90),
        passingPercentage: Number(matched.passingPercentage ?? matched.passingThreshold ?? cert.passingCriteria ?? 70),
        totalQuestions: Number(matched.totalQuestions || 60),
        taxPercentage: Number(matched.taxPercentage || 0),
      };
    }
    return null;
  };

  // Strict dynamic filter by selected exam level (Foundation / Professional / Expert)
  const matchesSelectedLevel = (cert: Certification): boolean => {
    if (selectedLevelFilter === 'All') return true;
    const enrollment = getEnrollmentForCert(cert);
    if (activeTab === 'enrolled' && enrollment) {
      return levelKeyFromName(enrollment.certificationLevel || enrollment.examLevel || cert.level) === selectedLevelFilter;
    }
    if (activeTab === 'completed') {
      const matchedCert = getCertificateForCert(cert);
      return levelKeyFromName(matchedCert?.credentialLevel || matchedCert?.certificationLevel || cert.level) === selectedLevelFilter;
    }
    // For All Certifications: show ONLY certifications that have an active backend config for the selected level
    return Boolean(getLevelConfigForCert(cert, selectedLevelFilter));
  };

  // Dynamic filter collections: Available Certifications EXCLUDE purchased/enrolled & completed exams
  const enrolledCerts = certifications.filter((c) => isCertEnrolled(c));
  const completedCerts = certifications.filter((c) => isCertCompleted(c));
  const availableCerts = certifications.filter((c) => !isCertEnrolled(c) && !isCertCompleted(c));

  const baseTabCertifications =
    activeTab === 'enrolled'
      ? enrolledCerts
      : activeTab === 'completed'
        ? completedCerts
        : availableCerts;

  const displayCertifications = baseTabCertifications.filter(matchesSelectedLevel);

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
          {displayCertifications.map((cert) => {
            const completed = isCertCompleted(cert);
            const enrolled = isCertEnrolled(cert);
            const pendingPayment = isCertPending(cert);
            const matchedCertificate = getCertificateForCert(cert);
            const enrollment = getEnrollmentForCert(cert);
            const lockedPaidLevel = enrollment?.certificationLevel || enrollment?.certification_level || cert.level || 'Professional Level';
            const activeLevelCfg = enrolled
              ? getLevelConfigForCert(cert, levelKeyFromName(lockedPaidLevel))
              : getLevelConfigForCert(cert, selectedLevelFilter);
            const displayLevelName = enrolled
              ? lockedPaidLevel
              : activeLevelCfg?.levelName || cert.level || 'Professional Level';
            const displayLevelKey = levelKeyFromName(displayLevelName);
            const displayDurationText = enrolled
              ? `${enrollment?.examDuration || activeLevelCfg?.examDuration || parseInt(cert.duration) || 90} Minutes`
              : `${activeLevelCfg?.examDuration || parseInt(cert.duration) || 90} Minutes`;
            const displayPassingPct = activeLevelCfg?.passingPercentage ?? cert.passingCriteria ?? 70;
            const displayTotalQuestions = activeLevelCfg?.totalQuestions;
            const displayInrFee = enrolled
              ? (Number((enrollment as any)?.amount) ||
                activeLevelCfg?.examFee ||
                getInrPrice(cert, 1))
              : (activeLevelCfg?.examFee ?? getInrPrice(cert, 1));
            const displayUsdFee = enrolled
              ? (Number((enrollment as any)?.listedAmountUSD) ||
                ((enrollment as any)?.currency === 'USD' ? Number(enrollment?.amount) : 0) ||
                activeLevelCfg?.examFeeUSD ||
                getUsdPrice(cert))
              : (activeLevelCfg?.examFeeUSD ?? getUsdPrice(cert));
            const rawExamStatus = (enrollment?.examStatus || 'NOT_STARTED').toUpperCase();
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
                key={cert.id}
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
                        ({cert.code})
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
                        title="Enrolled & Paid Exam Level (Locked)"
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
                        <span>{matchedCertificate?.credentialLevel || matchedCertificate?.certificationLevel || cert.level}</span>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setInitialLevelModalId(
                            selectedLevelFilter !== 'All' ? selectedLevelFilter : displayLevelKey
                          );
                          setSelectedForLevelModal(cert);
                        }}
                        title="Click to compare or switch exam level"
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

                  {/* Dynamic Action Button depending on Candidate Status */}
                  <div className="w-full sm:w-auto">
                    {completed ? (
                      <button
                        onClick={() => {
                          const loggedName = user?.fullName || candidate?.fullName || 'Candidate';
                          const loggedId = user?.candidateId || candidate?.candidateId || 'AICQB-CAND';
                          const targetCert = matchedCertificate || {
                            id: `cert_view_${cert.id}`,
                            certificateNo: `AICQB-${cert.code.replace(/[^A-Z]/g, '')}-2026-001248`,
                            candidateName: loggedName,
                            candidateId: loggedId,
                            certificationId: cert.id,
                            certificationName: cert.name,
                            certificationCode: cert.code,
                            credentialLevel: cert.level,
                            grade: 'Grade A+ (Distinction)',
                            score: 90,
                            status: 'Issued',
                            issueDateFormatted: new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
                            validUntilFormatted: new Date(Date.now() + 86400000 * 365 * 3).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
                            verificationUrl: `${window.location.origin}/verify?id=${encodeURIComponent(`AICQB-${cert.code.replace(/[^A-Z]/g, '')}-2026-001248`)}`,
                          };
                          setSelectedCertificateModal({
                            ...targetCert,
                            candidateName: loggedName || targetCert.candidateName,
                            candidateId: loggedId || targetCert.candidateId,
                          } as any);
                        }}
                        className="w-full sm:w-auto px-4 py-2.5 sm:py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl sm:rounded-lg shadow-sm transition-all flex items-center justify-center space-x-1 cursor-pointer"
                      >
                        <FileCheck2 className="w-3.5 h-3.5" />
                        <span>View Certificate &gt;</span>
                      </button>
                    ) : enrolled ? (
                      <button
                        onClick={() => {
                          navigate(`/portal/exams?level=${encodeURIComponent(lockedPaidLevel)}&cert=${encodeURIComponent(cert.id)}`, {
                            state: {
                              level: lockedPaidLevel,
                              certificationId: cert.id,
                              certificationCode: cert.code,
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
                          // Directly open Razorpay payment checkout page (no intermediate level popup)
                          const targetKey = selectedLevelFilter !== 'All' ? selectedLevelFilter : displayLevelKey;
                          const cfg = activeLevelCfg || getLevelConfigForCert(cert, targetKey);
                          const cleanPrefix = cert.code.replace(/®/g, '').replace(/-\d+$/, '').replace(/-(CF|CP|CE)$/i, '');
                          const suffix = targetKey === 'foundation' ? 'CF' : targetKey === 'expert' ? 'CE' : 'CP';
                          setSelectedForEnroll({
                            ...cert,
                            level: cfg?.levelName || displayLevelName,
                            code: `${cleanPrefix}-${suffix}®`,
                            examFee: cfg?.examFee ?? cert.examFee,
                            examFeeUSD: cfg?.examFeeUSD ?? displayUsdFee,
                            examDuration: cfg?.examDuration ?? (parseInt(cert.duration) || 90),
                            passingPercentage: cfg?.passingPercentage ?? displayPassingPct,
                            totalQuestions: cfg?.totalQuestions,
                            taxPercentage: cfg?.taxPercentage ?? 0,
                            duration: `${cfg?.examDuration ?? (parseInt(cert.duration) || 90)} Minutes`,
                          });
                        }}
                        className="w-full sm:w-auto px-4 py-2.5 sm:py-2 bg-[#F47716] hover:bg-[#DC660E] text-white font-bold text-xs rounded-xl sm:rounded-lg shadow-sm transition-all flex items-center justify-center cursor-pointer"
                      >
                        {pendingPayment ? 'Payment Pending • Complete Payment >' : 'Enroll Now >'}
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
          onClose={() => setSelectedForLevelModal(null)}
          onContinue={(selectedLevel) => {
            const targetCert = selectedForLevelModal;
            setSelectedForLevelModal(null);
            if (isCertEnrolled(targetCert)) {
              navigate(`/portal/exams?level=${encodeURIComponent(selectedLevel.levelName)}`, {
                state: { level: selectedLevel.levelName, certificationCode: targetCert.code },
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
              setEnrolledSuccessBanner({
                name: enrolledItem.name,
                code: enrolledItem.code,
              });

              // Instantly switch to the 'Enrolled' tab so the test is visible immediately
              setActiveTab('enrolled');

              // Instantly update local enrolled states
              setEnrolledCertIds((prev) => {
                const next = Array.from(new Set([...prev, enrolledItem.id, enrolledItem.code]));
                try {
                  localStorage.setItem('aicqb_enrolled_cert_ids', JSON.stringify(next));
                } catch (_) { }
                return next;
              });

              if (verifyPayload?.enrollment) {
                setCandidateEnrollments((prev) => [
                  verifyPayload.enrollment,
                  ...prev.filter((e) => e.certificationId !== enrolledItem.id),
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
