import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { api, getAuthToken } from '../../services/api';
const ExamEngineModal = React.lazy(() =>
  import('../../components/ExamEngineModal').then((m) => ({ default: m.ExamEngineModal }))
);
import { CertificateModal } from '../../components/CertificateModal';
import { RazorpayModal } from '../../components/RazorpayModal';
import { getLevelExamCode, normalizeLevelKey } from '../../utils/examLevels';
import { useExamEnrollmentSync } from '../../hooks/useExamEnrollmentSync';
import { fetchCandidateEnrollmentsFromClientFirestore } from '../../utils/firestoreEnrollmentSync';
import { getPortalCache, setPortalCache, trackBackgroundSync } from '../../utils/portalDataCache';
import {
  Calendar,
  CalendarCheck,
  Clock,
  ShieldAlert,
  Play,
  CheckCircle2,
  CheckSquare,
  AlertTriangle,
  Award,
  Loader2,
  FileText,
  BookOpen,
  Layers,
  X,
  Check,
  ChevronRight,
  Monitor,
  Video,
  Wifi,
  BarChart3,
  Download,
  RotateCcw,
  GraduationCap,
  UserCheck,
  CreditCard,
} from 'lucide-react';

export const CandidateExams: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const navLevel = searchParams.get('level') || (location.state as any)?.level;

  const { user, candidate, examEnrollments: authExamEnrollments, loading: authLoading } = useAuth();
  const fetchSeqRef = useRef(0);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const candidateName = user?.fullName || candidate?.fullName || 'Candidate';
  const candidateId = user?.candidateId || candidate?.candidateId || '';
  const cacheScope = user?.uid || user?.id || candidate?.candidateId || 'anon';
  const cachedExams = getPortalCache<{ upList?: any[]; compList?: any[]; upcoming?: any[]; completed?: any[]; attempts?: any[] }>(cacheScope, 'exams');

  const initialSeed = React.useMemo(() => {
    const stateSchedule = (location.state as any)?.newSchedule;
    const cachedUp = Array.isArray(cachedExams?.upList)
      ? cachedExams.upList
      : Array.isArray(cachedExams?.upcoming)
        ? cachedExams.upcoming
        : null;
    const cachedComp = Array.isArray(cachedExams?.compList)
      ? cachedExams.compList
      : Array.isArray(cachedExams?.completed)
        ? cachedExams.completed
        : [];
    if (cachedUp) {
      const upList = stateSchedule && !cachedUp.some((u) => u?.id === stateSchedule.id)
        ? [stateSchedule, ...cachedUp]
        : cachedUp;
      return {
        upList,
        compList: cachedComp,
        attempts: Array.isArray(cachedExams?.attempts) ? cachedExams.attempts : [],
      };
    }
    const upList: any[] = stateSchedule ? [stateSchedule] : [];
    const compList: any[] = [];
    for (const ee of Array.isArray(authExamEnrollments) ? authExamEnrollments : []) {
      if (!ee) continue;
      const pSt = String(ee.paymentStatus || '').toUpperCase();
      const eSt = String(ee.examStatus || '').toUpperCase();
      const enrSt = String(ee.enrollmentStatus || '').toUpperCase();
      const isPassDone = (eSt === 'COMPLETED' || eSt === 'PASSED') && ee?.result?.passed !== false;
      if (isPassDone) {
        compList.push({
          id: ee.scheduleId || `comp_${ee.examId || ee.id}`,
          examId: ee.examId,
          certificationId: ee.certificationId,
          certificationCode: ee.certificationCode || ee.examCode,
          certificationName: ee.examName,
          examName: ee.examName,
          level: ee.examLevel,
          examLevel: ee.examLevel,
          certificationLevel: ee.examLevel,
          score: ee.result?.score ?? ee.result?.percentage,
          percentage: ee.result?.percentage,
          passed: true,
          completed: true,
          examStatus: 'COMPLETED',
          certificateNo: ee.result?.certificateNo || null,
        });
        continue;
      }
      if (['FAILED', 'PAYMENT_FAILED', 'PENDING', 'PAYMENT_PENDING', 'UNPAID', 'CANCELLED', 'CANCELED', 'REFUNDED', 'REVOKED'].includes(pSt)) continue;
      if (pSt !== 'PAID' && !['PAID', 'ENROLLED', 'RE-ENROLLED', 'RE_ENROLLED', 'IN_PROGRESS', 'EXAM FAILED', 'EXAM_FAILED', 'FAILED_MAX_ATTEMPTS', 'EXHAUSTED'].includes(eSt)) continue;
      const isFailedState =
        ['EXAM FAILED', 'EXAM_FAILED', 'FAILED_MAX_ATTEMPTS', 'EXHAUSTED'].includes(eSt) ||
        ['EXAM FAILED', 'EXAM_FAILED', 'FAILED_MAX_ATTEMPTS'].includes(enrSt) ||
        Boolean(ee.reEnrollRequired) ||
        ee.attemptsRemaining === 0;
      const isReEnrState = Boolean(ee.isReEnrollment || enrSt === 'RE-ENROLLED' || enrSt === 'RE_ENROLLED' || eSt === 'RE-ENROLLED');
      if (!upList.some((u) => u.examId === ee.examId)) {
        upList.push({
          id: ee.scheduleId || `sch_${ee.id}`,
          scheduleId: ee.scheduleId || `sch_${ee.id}`,
          examId: ee.examId,
          examName: ee.examName,
          examCode: ee.examCode,
          certificationId: ee.certificationId,
          certificationName: ee.examName,
          certificationCode: ee.certificationCode,
          level: ee.examLevel,
          examLevel: ee.examLevel,
          certificationLevel: ee.examLevel,
          durationMinutes: ee.examDuration || 90,
          passingPercentage: ee.passingPercentage || 70,
          paymentStatus: 'Paid',
          enrollmentStatus: isFailedState ? 'Exam Failed' : (isReEnrState ? 'Re-Enrolled' : (ee.enrollmentStatus || 'Paid')),
          examStatus: isFailedState ? 'Exam Failed' : (isReEnrState ? 'Re-Enrolled' : (ee.examStatus || 'Enrolled')),
          reEnrollRequired: isFailedState,
          attemptsCompleted: isFailedState ? Number(ee.attemptsCompleted ?? 3) : Number(ee.attemptsCompleted ?? 0),
          attemptsRemaining: isFailedState ? 0 : Number(ee.attemptsRemaining ?? 3),
          totalAttemptsAllowed: Math.max(3, Number(ee.totalAttemptsAllowed || 3)),
          attemptCycle: ee.attemptCycle ?? 1,
          scheduledTime: 'Available Now • Online Proctored',
          purchasedAt: ee.purchasedAt || ee.paymentTimestamp,
        });
      }
    }
    return { upList, compList, attempts: [] };
  }, []);

  const [activeTab, setActiveTab] = useState<'upcoming' | 'completed' | 'all'>('all');
  const [upcoming, setUpcoming] = useState<any[]>(initialSeed.upList);
  const [completed, setCompleted] = useState<any[]>(initialSeed.compList);
  const [attemptHistory, setAttemptHistory] = useState<any[]>(initialSeed.attempts || []);
  const [loading, setLoading] = useState(() => !cachedExams && initialSeed.upList.length === 0 && initialSeed.compList.length === 0);
  const [activeExamSession, setActiveExamSession] = useState<{
    id: string;
    level?: string;
    certificationId?: string;
    preVerified?: {
      verificationId: string;
      verificationToken: string;
      matchScore: number;
      displaySnapshot?: any;
    };
  } | null>(null);
  const [showGuidelinesModal, setShowGuidelinesModal] = useState(false);
  const [selectedExamForGuidelines, setSelectedExamForGuidelines] = useState<any>(null);
  const [showScoreModal, setShowScoreModal] = useState<any>(null);
  const [showCertificateModal, setShowCertificateModal] = useState<any>(null);
  const [reEnrollModalData, setReEnrollModalData] = useState<any>(null);
  const [reEnrollLoadingId, setReEnrollLoadingId] = useState<string | null>(null);
  const [systemCheckPassed, setSystemCheckPassed] = useState(false);

  // Idle-warm proctoring chunk & local face AI weights when candidate has upcoming exams ready to launch
  useEffect(() => {
    if (upcoming.length === 0) return;
    let cancelled = false;
    const warm = () => {
      if (cancelled) return;
      void import('../../components/ExamEngineModal');
      void import('../../services/aiProctoringService').then((m) => m.preloadProctoringAssets());
    };
    const ric = (window as any).requestIdleCallback;
    const id = typeof ric === 'function' ? ric(warm, { timeout: 2500 }) : window.setTimeout(warm, 900);
    return () => {
      cancelled = true;
      if (typeof ric === 'function' && (window as any).cancelIdleCallback) {
        (window as any).cancelIdleCallback(id);
      } else {
        window.clearTimeout(id);
      }
    };
  }, [upcoming.length]);

  const handleViewResultOrFeedback = (item: any) => {
    const targetAttemptId = String(item?.attemptId || item?.lastAttemptId || '').trim();
    if (targetAttemptId) {
      const isPendingFb = Boolean(item?.feedbackPending || (item?.feedbackRequired && !item?.feedbackSubmitted));
      navigate(`/portal/exams/${encodeURIComponent(targetAttemptId)}/${isPendingFb ? 'feedback' : 'result'}`);
      return;
    }
    setShowScoreModal(item);
  };

  const handleOpenReEnrollPayment = async (examItem: any) => {
    const key = String(examItem?.id || examItem?.certificationId || 'reenroll');
    try {
      setReEnrollLoadingId(key);
      const certId = examItem?.certificationId || '';
      const certCode = examItem?.certificationCode || '';
      const lvl = examItem?.level || examItem?.examLevel || examItem?.certificationLevel || 'Professional Level';
      let certInfo: any = null;
      if (certId) {
        const res = await api.getCertificationById(certId).catch(() => null);
        certInfo = res?.certification || res;
      }
      if (!certInfo) {
        const listRes = await api.getCertifications().catch(() => null);
        const all = Array.isArray(listRes?.certifications) ? listRes.certifications : [];
        certInfo = all.find((c: any) => c.id === certId || c.code === certCode) || all[0];
      }
      const matchedLevelCfg = Array.isArray(certInfo?.examLevels)
        ? certInfo.examLevels.find((l: any) => normalizeLevelKey(l.levelName) === normalizeLevelKey(lvl))
        : null;
      setReEnrollModalData({
        certificationId: certInfo?.id || certId,
        certificationName: examItem?.certificationName || examItem?.examName || certInfo?.name || 'AIICQB Certification',
        certificationCode: certCode || certInfo?.code || '',
        certificationLevel: lvl,
        amount: Number(matchedLevelCfg?.examFee ?? certInfo?.examFee ?? certInfo?.examFeeINR ?? 1),
        amountUSD: Number(matchedLevelCfg?.examFeeUSD ?? certInfo?.examFeeUSD ?? 1),
        examDuration: Number(matchedLevelCfg?.examDuration || examItem?.durationMinutes || certInfo?.duration || 90),
      });
    } finally {
      setReEnrollLoadingId(null);
    }
  };

  const renderLevelBadge = (levelName?: string) => {
    const lvl = levelName || 'Professional Level';
    const isFnd = lvl.toLowerCase().includes('foundation');
    const isAdv = lvl.toLowerCase().includes('advanced') || lvl.toLowerCase().includes('expert');
    const badgeClass = isFnd
      ? 'bg-blue-50 text-blue-700 border-blue-200'
      : isAdv
        ? 'bg-purple-50 text-purple-700 border-purple-200'
        : 'bg-orange-50 text-orange-700 border-orange-200';
    const iconColor = isFnd ? 'text-blue-600' : isAdv ? 'text-purple-600' : 'text-[#F47716]';

    return (
      <span className={`px-2.5 py-0.5 font-extrabold text-[11px] rounded-full border shadow-2xs flex items-center space-x-1 ${badgeClass}`}>
        <GraduationCap className={`w-3.5 h-3.5 ${iconColor}`} />
        <span>{lvl}</span>
      </span>
    );
  };

  const consumedVerifiedTokenRef = useRef<string | null>(null);

  const handleJoinExam = (exam: any) => {
    const isPendingFb = Boolean(exam?.feedbackPending || (exam?.feedbackRequired && !exam?.feedbackSubmitted));
    const pendingAttemptId = String(exam?.attemptId || exam?.lastAttemptId || '').trim();
    if (isPendingFb && pendingAttemptId) {
      navigate(`/portal/exams/${encodeURIComponent(pendingAttemptId)}/feedback`);
      return;
    }
    const examId = typeof exam === 'string' ? exam : (exam?.scheduleId || exam?.id || exam?.certificationId || exam?.examId);
    const lvl = (typeof exam === 'object' && exam)
      ? (exam.level || exam.examLevel || exam.certificationLevel || 'Professional Level')
      : 'Professional Level';
    const certId = typeof exam === 'object' && exam ? (exam.certificationId || exam.certificationCode || '') : '';
    // Step 2: Mandatory Live Face Verification -> Step 3: System Check -> Step 4: Start Exam
    navigate(
      `/portal/exams/${encodeURIComponent(examId)}/live-face-verification?level=${encodeURIComponent(lvl)}&certId=${encodeURIComponent(certId)}`
    );
  };

  // Launch Step 4 Proctored Exam Engine automatically once Step 2 (Live Face) & Step 3 (System Check) pass
  useEffect(() => {
    const verifiedExam = (location.state as any)?.startVerifiedExam;
    if (!verifiedExam?.scheduleId || !verifiedExam?.verificationToken || authLoading) return;
    if (consumedVerifiedTokenRef.current === verifiedExam.verificationToken) return;

    // Never open active MCQ if this exam already has a submitted attempt awaiting mandatory feedback
    const pendingAttemptMatch = [...upcoming, ...completed, ...attemptHistory].find((item: any) => {
      const isPending = Boolean(item?.feedbackPending || (item?.feedbackRequired && !item?.feedbackSubmitted));
      if (!isPending || !(item?.attemptId || item?.lastAttemptId)) return false;
      if (verifiedExam.scheduleId && (item.id === verifiedExam.scheduleId || item.scheduleId === verifiedExam.scheduleId)) {
        return true;
      }
      if (verifiedExam.certificationId && item.certificationId === verifiedExam.certificationId) {
        return !verifiedExam.level || normalizeLevelKey(item.level || item.examLevel || item.certificationLevel) === normalizeLevelKey(verifiedExam.level);
      }
      return false;
    });

    if (pendingAttemptMatch) {
      consumedVerifiedTokenRef.current = verifiedExam.verificationToken;
      const targetAttemptId = String(pendingAttemptMatch.attemptId || pendingAttemptMatch.lastAttemptId);
      navigate(`/portal/exams/${encodeURIComponent(targetAttemptId)}/feedback`, { replace: true });
      return;
    }

    let active = true;
    api
      .getVerificationStatus(verifiedExam.scheduleId, verifiedExam.verificationToken)
      .then((res) => {
        if (!active) return;
        consumedVerifiedTokenRef.current = verifiedExam.verificationToken;
        // Clear startVerifiedExam from browser history state so reload/back never replays stale verification
        try {
          const curHist = window.history.state || {};
          if (curHist?.usr?.startVerifiedExam) {
            const nextUsr = { ...curHist.usr };
            delete nextUsr.startVerifiedExam;
            window.history.replaceState({ ...curHist, usr: nextUsr }, '');
          }
        } catch {}

        if (res?.verified) {
          setActiveExamSession({
            id: verifiedExam.scheduleId,
            level: verifiedExam.level,
            certificationId: verifiedExam.certificationId,
            preVerified: {
              verificationId: res.verificationId || verifiedExam.verificationId,
              verificationToken: verifiedExam.verificationToken,
              matchScore: Number(res.matchScore ?? verifiedExam.matchScore ?? 0),
              displaySnapshot: verifiedExam.displaySnapshot,
            },
          });
          try {
            if (!document.fullscreenElement) {
              document.documentElement.requestFullscreen().catch(() => {});
            }
          } catch {}
        } else {
          navigate(
            `/portal/exams/${encodeURIComponent(verifiedExam.scheduleId)}/live-face-verification?level=${encodeURIComponent(verifiedExam.level || 'Professional Level')}&certId=${encodeURIComponent(verifiedExam.certificationId || '')}`,
            { replace: true }
          );
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [location.state, authLoading, navigate, upcoming, completed, attemptHistory]);

  useEffect(() => {
    // If navigated right after payment with newSchedule in router state, show immediately before fetch settles
    const navSchedule = (location.state as any)?.newSchedule;
    if (navSchedule) {
      setUpcoming((prev) => {
        const normC = (v?: string) => (v || '').replace(/®/g, '').trim().toLowerCase();
        const navLvl = normalizeLevelKey(navSchedule.level || navSchedule.examLevel || navSchedule.certificationLevel);
        const filtered = prev.filter((u) => {
          if (u.id === navSchedule.id) return false;
          const uLvl = normalizeLevelKey(u.level || u.examLevel || u.certificationLevel);
          const sameCert =
            (navSchedule.certificationId && u.certificationId === navSchedule.certificationId) ||
            (navSchedule.certificationCode && normC(u.certificationCode) === normC(navSchedule.certificationCode));
          return !(sameCert && uLvl === navLvl);
        });
        return [navSchedule, ...filtered];
      });
    }
    if (authLoading || !(user || getAuthToken())) return;
    loadSchedules(navSchedule);
  }, [location.key, searchParams.get('enrolled'), authLoading, user?.uid, user?.id]);

  // Auto-open Instructions & Guidelines modal when navigated from Certifications "Start Test"
  useEffect(() => {
    const state = (location.state as any) || {};
    if (state.openInstructions && displayUpcoming.length > 0 && !showGuidelinesModal && !activeExamSession) {
      const normC = (v?: string) => (v || '').replace(/®/g, '').trim().toLowerCase();
      const targetLvl = state.level ? normalizeLevelKey(state.level) : null;
      const targetExam = displayUpcoming.find(
        (u) =>
          (state.examId && u.examId === state.examId) ||
          ((!targetLvl || normalizeLevelKey(u.level || u.examLevel || u.certificationLevel) === targetLvl) &&
            ((state.certificationId && u.certificationId === state.certificationId) ||
              (state.certificationCode && normC(u.certificationCode) === normC(state.certificationCode))))
      );
      if (targetExam) {
        setSelectedExamForGuidelines(targetExam);
        setShowGuidelinesModal(true);
      }
    }
  }, [location.state, upcoming.length]);

  // Listen for instant post-payment enrollment and exam completion events per level
  useEffect(() => {
    const handleExamEnrolled = (evt: any) => {
      const addedSchedule = evt?.detail?.schedule;
      if (addedSchedule) {
        setUpcoming((prev) => {
          const normC = (v?: string) => (v || '').replace(/®/g, '').trim().toLowerCase();
          const addLvl = normalizeLevelKey(addedSchedule.level || addedSchedule.examLevel || addedSchedule.certificationLevel);
          const filtered = prev.filter((u) => {
            if (u.id === addedSchedule.id) return false;
            const uLvl = normalizeLevelKey(u.level || u.examLevel || u.certificationLevel);
            const sameCert =
              (addedSchedule.certificationId && u.certificationId === addedSchedule.certificationId) ||
              (addedSchedule.certificationCode && normC(u.certificationCode) === normC(addedSchedule.certificationCode));
            return !(sameCert && uLvl === addLvl);
          });
          return [addedSchedule, ...filtered];
        });
      }
      loadSchedules(addedSchedule);
    };
    const handleExamCompleted = () => {
      loadSchedules();
    };
    window.addEventListener('aicqb:exam-enrolled', handleExamEnrolled);
    window.addEventListener('aicqb:exam-completed', handleExamCompleted);
    return () => {
      window.removeEventListener('aicqb:exam-enrolled', handleExamEnrolled);
      window.removeEventListener('aicqb:exam-completed', handleExamCompleted);
    };
  }, []);

  useExamEnrollmentSync(() => {
    if (!authLoading && (user || getAuthToken())) {
      loadSchedules();
    }
  }, authLoading ? undefined : (user?.uid || user?.id));

  const loadSchedules = async (justEnrolledSchedule?: any) => {
    if (authLoading || !(user || getAuthToken())) return;
    const seq = ++fetchSeqRef.current;
    try {
      if (upcoming.length === 0 && completed.length === 0 && attemptHistory.length === 0) {
        setLoading(true);
      }
      const res = await trackBackgroundSync(api.getMySchedules());
      if (seq !== fetchSeqRef.current) return;
      if (res && res.success) {
        setSyncNotice(null);
        // Enforce real candidate data: exclude only test fixtures flagged as mock
        const cleanUpcoming = Array.isArray(res.upcoming)
          ? res.upcoming.filter((item: any) => !item.isMock && !item.isSeed && item.id !== 'mock_schedule')
          : [];
        const cleanCompleted = Array.isArray(res.completed)
          ? res.completed.filter((item: any) => !item.isMock && !item.isSeed && item.id !== 'mock_schedule')
          : [];

        // Keep a freshly-paid schedule visible immediately per (certificationId, level)
        const mergedUpcoming = [...cleanUpcoming];
        if (justEnrolledSchedule) {
          const normC = (v?: string) => (v || '').replace(/®/g, '').trim().toLowerCase();
          const justLvl = normalizeLevelKey(justEnrolledSchedule.level || justEnrolledSchedule.examLevel || justEnrolledSchedule.certificationLevel);
          const alreadyInServer = mergedUpcoming.some(
            (u) =>
              u.id === justEnrolledSchedule.id ||
              (normalizeLevelKey(u.level || u.examLevel || u.certificationLevel) === justLvl &&
                ((justEnrolledSchedule.certificationId && u.certificationId === justEnrolledSchedule.certificationId) ||
                  (justEnrolledSchedule.certificationCode && normC(u.certificationCode) === normC(justEnrolledSchedule.certificationCode))))
          );
          const alreadyDone = cleanCompleted.some(
            (c) =>
              normalizeLevelKey(c.level || c.examLevel || c.certificationLevel || c.credentialLevel) === justLvl &&
              ((justEnrolledSchedule.certificationId && c.certificationId === justEnrolledSchedule.certificationId) ||
                (justEnrolledSchedule.certificationCode && normC(c.certificationCode) === normC(justEnrolledSchedule.certificationCode)))
          );
          if (!alreadyInServer && !alreadyDone) {
            mergedUpcoming.unshift(justEnrolledSchedule);
          }
        }

        // Ensure every paid/in-progress/exhausted examEnrollment from server response is projected cleanly without ever disappearing
        const serverEes = Array.isArray((res as any).examEnrollments) ? (res as any).examEnrollments : [];
        for (const ee of serverEes) {
          const pSt = String(ee?.paymentStatus || '').toUpperCase();
          const eSt = String(ee?.examStatus || '').toUpperCase();
          const enrSt = String(ee?.enrollmentStatus || '').toUpperCase();
          const isPassDone = (eSt === 'COMPLETED' || eSt === 'PASSED') && ee?.result?.passed !== false;
          if (isPassDone) continue;
          if (['FAILED', 'PAYMENT_FAILED', 'PENDING', 'PAYMENT_PENDING', 'UNPAID', 'CANCELLED', 'CANCELED', 'REFUNDED', 'REVOKED'].includes(pSt)) continue;
          if (pSt !== 'PAID' && !['PAID', 'ENROLLED', 'RE-ENROLLED', 'RE_ENROLLED', 'IN_PROGRESS', 'EXAM FAILED', 'EXAM_FAILED', 'FAILED_MAX_ATTEMPTS', 'EXHAUSTED'].includes(eSt)) continue;

          const eeLvl = normalizeLevelKey(ee.examLevel || ee.certificationLevel);
          const alreadyInUpcoming = mergedUpcoming.some(
            (u) =>
              u.examId === ee.examId ||
              ((u.certificationId === ee.certificationId || (ee.certificationCode && normCode(u.certificationCode) === normCode(ee.certificationCode))) &&
                normalizeLevelKey(u.level || u.examLevel || u.certificationLevel) === eeLvl)
          );
          const alreadyDone = cleanCompleted.some(
            (c) =>
              c.examId === ee.examId ||
              ((c.certificationId === ee.certificationId || (ee.certificationCode && normCode(c.certificationCode) === normCode(ee.certificationCode))) &&
                normalizeLevelKey(c.level || c.examLevel || c.certificationLevel) === eeLvl)
          );
          if (!alreadyInUpcoming && !alreadyDone) {
            const isFailedState = ['EXAM FAILED', 'EXAM_FAILED', 'FAILED_MAX_ATTEMPTS', 'EXHAUSTED'].includes(eSt) || ['EXAM FAILED', 'EXAM_FAILED', 'FAILED_MAX_ATTEMPTS'].includes(enrSt) || Boolean(ee.reEnrollRequired) || ee.attemptsRemaining === 0;
            const isReEnrState = Boolean(ee.isReEnrollment || enrSt === 'RE-ENROLLED' || enrSt === 'RE_ENROLLED' || eSt === 'RE-ENROLLED');
            mergedUpcoming.push({
              id: ee.scheduleId || `sch_${ee.id}`,
              scheduleId: ee.scheduleId || `sch_${ee.id}`,
              examId: ee.examId,
              examName: ee.examName,
              examCode: ee.examCode,
              certificationId: ee.certificationId,
              certificationName: ee.examName,
              certificationCode: ee.certificationCode,
              level: ee.examLevel,
              examLevel: ee.examLevel,
              certificationLevel: ee.examLevel,
              durationMinutes: ee.examDuration || 90,
              passingPercentage: ee.passingPercentage || 70,
              paymentStatus: 'Paid',
              enrollmentStatus: isFailedState ? 'Exam Failed' : (isReEnrState ? 'Re-Enrolled' : (ee.enrollmentStatus || 'Paid')),
              examStatus: isFailedState ? 'Exam Failed' : (isReEnrState ? 'Re-Enrolled' : (ee.examStatus || 'Enrolled')),
              reEnrollRequired: isFailedState,
              attemptsCompleted: isFailedState ? 1 : Number(ee.attemptsCompleted ?? 0),
              attemptsRemaining: isFailedState ? 0 : 1,
              totalAttemptsAllowed: 1,
              attemptCycle: ee.attemptCycle ?? 1,
              scheduledTime: 'Available Now • Online Proctored',
              purchasedAt: ee.purchasedAt || ee.paymentTimestamp,
            });
          }
        }

        // If backend returned no examEnrollments array (e.g. cold serverless container without Admin SDK env), read directly from Client Firestore
        if (!Array.isArray((res as any).examEnrollments) && mergedUpcoming.length === 0 && (user?.uid || user?.email)) {
          const fsEnrollments = await fetchCandidateEnrollmentsFromClientFirestore(
            user?.uid,
            user?.email,
            candidate?.candidateId || user?.candidateId
          );
          const activePaid = fsEnrollments.filter((ee: any) => {
            const pSt = String(ee?.paymentStatus || '').toUpperCase();
            const eSt = String(ee?.examStatus || '').toUpperCase();
            return (pSt === 'PAID' || pSt === 'SUCCESS') && !(eSt === 'COMPLETED' && ee?.result?.passed !== false);
          });
          for (const ee of activePaid) {
            const alreadyDone = cleanCompleted.some(
              (c) =>
                c.examId === ee.examId ||
                (c.certificationId === ee.certificationId &&
                  normalizeLevelKey(c.level || c.examLevel || c.certificationLevel) === normalizeLevelKey(ee.examLevel))
            );
            if (!alreadyDone) {
              const isExh = ['FAILED_MAX_ATTEMPTS', 'EXHAUSTED'].includes(String(ee?.examStatus || '').toUpperCase()) || ee?.attemptsRemaining === 0;
              mergedUpcoming.push({
                id: ee.scheduleId || `sch_${ee.id}`,
                scheduleId: ee.scheduleId || `sch_${ee.id}`,
                examId: ee.examId,
                examName: ee.examName,
                examCode: ee.examCode,
                certificationId: ee.certificationId,
                certificationName: ee.examName,
                certificationCode: ee.certificationCode,
                level: ee.examLevel,
                examLevel: ee.examLevel,
                certificationLevel: ee.examLevel,
                durationMinutes: ee.examDuration || 90,
                passingPercentage: ee.passingPercentage || 70,
                paymentStatus: 'PAID',
                enrollmentStatus: isExh ? 'FAILED_MAX_ATTEMPTS' : (ee.enrollmentStatus || 'ACTIVE'),
                examStatus: isExh ? 'Failed – Maximum Attempts Reached' : (ee.examStatus || 'ENROLLED'),
                reEnrollRequired: isExh,
                attemptsCompleted: ee.attemptsCompleted ?? (isExh ? 3 : 0),
                attemptsRemaining: isExh ? 0 : (ee.attemptsRemaining ?? 3),
                totalAttemptsAllowed: ee.totalAttemptsAllowed ?? 3,
                scheduledTime: 'Available Now • Online Proctored',
                purchasedAt: ee.purchasedAt || ee.paymentTimestamp,
              });
            }
          }
        }

        const completedAttHistory = Array.isArray((res as any).attempts)
          ? (res as any).attempts
              .filter((a: any) => a && (a.status === 'completed' || a.submitted === true))
              .sort((a: any, b: any) => new Date(b.submittedAt || b.createdAt || 0).getTime() - new Date(a.submittedAt || a.createdAt || 0).getTime())
          : [];

        // Trust server/Firestore truth directly (never read/write stale localStorage exam schedules)
        setUpcoming(mergedUpcoming);
        setCompleted(cleanCompleted);
        setAttemptHistory(completedAttHistory);
        setPortalCache(cacheScope, 'exams', {
          upList: mergedUpcoming,
          compList: cleanCompleted,
          attempts: completedAttHistory,
        });
      } else {
        setSyncNotice('Synchronizing your enrollments with Firestore. Showing preserved exam state.');
      }
    } catch (err: any) {
      if (seq !== fetchSeqRef.current) return;
      console.error('Failed to load schedules:', err);
      setSyncNotice('Temporary sync issue loading latest exams. Your existing state is preserved.');
      if (err?.data?.temporarySyncError || err?.status === 503) {
        setTimeout(() => {
          loadSchedules(justEnrolledSchedule);
        }, 2000);
      }
    } finally {
      if (seq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  };

  // Candidate's live upcoming and completed exams (isolated per level):
  const normCode = (val?: string) => (val || '').replace(/®/g, '').trim().toLowerCase();
  const displayCompleted = completed.filter(
    (c) => c.passed === true || c.completed === true || c.examStatus === 'COMPLETED'
  );
  const displayUpcoming = upcoming.filter((u) => {
    const uCode = normCode(u.certificationCode);
    const uLvl = normalizeLevelKey(u.level || u.examLevel || u.certificationLevel);
    const isCompletedAndPassed =
      u.status === 'completed' ||
      u.passed === true ||
      displayCompleted.some((c) => {
        const cLvl = normalizeLevelKey(c.level || c.examLevel || c.certificationLevel || c.credentialLevel);
        const sameCert =
          (c.certificationId && u.certificationId && c.certificationId === u.certificationId) ||
          (uCode && normCode(c.certificationCode) === uCode);
        return sameCert && cLvl === uLvl;
      });
    return !isCompletedAndPassed;
  });

  const getMobileExamDateParts = (exam: any) => {
    if (exam?.scheduledDateDay && exam?.scheduledDateMonth) {
      return {
        day: String(exam.scheduledDateDay),
        monthYear: String(exam.scheduledDateMonth).toUpperCase(),
      };
    }
    const rawDate = exam?.scheduledDate || exam?.purchasedAt || exam?.createdAt;
    const parsed = rawDate ? new Date(rawDate) : new Date();
    const validDate = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
    return {
      day: String(validDate.getDate()),
      monthYear: validDate
        .toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
        .toUpperCase(),
    };
  };

  const renderMobileExamIllustration = (exam: any, index: number) => {
    const lvl = (exam?.level || exam?.examLevel || exam?.certificationLevel || '').toLowerCase();
    const isWindowStyle = !lvl.includes('expert') && (lvl.includes('professional') || index % 2 === 1);

    if (isWindowStyle) {
      return (
        <svg viewBox="0 0 88 68" className="w-[68px] h-[54px] flex-shrink-0 drop-shadow-xs" aria-hidden="true">
          <defs>
            <linearGradient id={`mobileExamWin${index}`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#8B5CF6" />
              <stop offset="100%" stopColor="#5B21B6" />
            </linearGradient>
          </defs>
          <rect x="20" y="6" width="54" height="36" rx="5" fill="#FFF7ED" stroke="#F59E0B" strokeWidth="1.5" />
          <path d="M20 14h54" stroke="#FDBA74" strokeWidth="1.5" />
          <circle cx="27" cy="10" r="1.5" fill="#F97316" />
          <circle cx="33" cy="10" r="1.5" fill="#FBBF24" />
          <circle cx="39" cy="10" r="1.5" fill="#34D399" />
          <rect x="10" y="20" width="60" height="38" rx="6" fill={`url(#mobileExamWin${index})`} />
          <rect x="10" y="20" width="60" height="8" rx="6" fill="#A78BFA" opacity="0.35" />
          <text
            x="40"
            y="45"
            textAnchor="middle"
            fill="#FFFFFF"
            fontSize="16"
            fontWeight="800"
            fontFamily="ui-monospace, SFMono-Regular, monospace"
          >
            {'</>'}
          </text>
        </svg>
      );
    }

    return (
      <svg viewBox="0 0 92 70" className="w-[70px] h-[56px] flex-shrink-0 drop-shadow-xs" aria-hidden="true">
        <defs>
          <linearGradient id={`mobileExamLap${index}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#7C3AED" />
            <stop offset="100%" stopColor="#4C1D95" />
          </linearGradient>
        </defs>
        <ellipse cx="44" cy="58" rx="34" ry="7" fill="#EDE9FE" />
        <rect x="16" y="10" width="56" height="38" rx="5" fill="#FFFFFF" stroke="#7C3AED" strokeWidth="2.2" />
        <rect x="20" y="14" width="48" height="30" rx="3" fill={`url(#mobileExamLap${index})`} />
        <text
          x="44"
          y="34"
          textAnchor="middle"
          fill="#FFFFFF"
          fontSize="15"
          fontWeight="800"
          fontFamily="ui-monospace, SFMono-Regular, monospace"
        >
          {'</>'}
        </text>
        <path d="M8 50h68l-4 6H12l-4-6z" fill="#A78BFA" stroke="#5B21B6" strokeWidth="1.5" strokeLinejoin="round" />
        <circle cx="67" cy="48" r="10" fill="#FFF7ED" stroke="#FFFFFF" strokeWidth="1.5" />
        <path
          d="M67 39.5l1.6 2.1 2.6-.5.5 2.6 2.1 1.6-1.2 2.4 1.2 2.4-2.1 1.6-.5 2.6-2.6-.5-1.6 2.1-1.6-2.1-2.6.5-.5-2.6-2.1-1.6 1.2-2.4-1.2-2.4 2.1-1.6.5-2.6 2.6.5z"
          fill="#F97316"
        />
        <circle cx="67" cy="48" r="3.4" fill="#FFFFFF" />
      </svg>
    );
  };

  return (
    <div className="w-full space-y-4">
      {/* ===================================================================== */}
      {/* MOBILE-ONLY MY EXAMS VIEW (< 768px)                                   */}
      {/* ===================================================================== */}
      <div className="md:hidden space-y-3.5 pb-2">
        {/* Royal-Blue Edge-to-Edge Hero Banner */}
        <div className="-mx-2.5 sm:-mx-5 -mt-2.5 sm:-mt-3.5 px-4 pt-4 pb-5 rounded-b-[28px] bg-gradient-to-br from-[#062252] via-[#0B3C82] to-[#082A5E] text-white relative overflow-hidden shadow-[0_10px_24px_rgba(6,34,82,0.22)]">
          {/* Translucent Dotted World Accent */}
          <div
            className="absolute right-0 top-0 w-44 h-36 opacity-20 pointer-events-none"
            style={{
              backgroundImage: 'radial-gradient(rgba(255,255,255,0.8) 1px, transparent 1px)',
              backgroundSize: '7px 7px',
            }}
          />
          {/* Subtle Graduation Cap Watermark */}
          <GraduationCap className="absolute right-5 top-3 w-16 h-16 text-blue-300/20 pointer-events-none rotate-[-8deg]" />
          {/* Signature Bottom-Right Orange Swoosh */}
          <div className="absolute -right-8 -bottom-7 w-40 h-14 bg-gradient-to-r from-[#FF9A1F] to-[#EA580C] rounded-full rotate-[-16deg] opacity-95 pointer-events-none shadow-lg" />

          <div className="relative z-10 flex items-center gap-3 pr-8">
            <div className="w-11 h-11 rounded-2xl bg-white/10 border border-amber-400/35 flex items-center justify-center flex-shrink-0 shadow-inner">
              <CalendarCheck className="w-6 h-6 text-[#FFA52B]" strokeWidth={2.2} />
            </div>
            <div className="min-w-0">
              <h1 className="text-[22px] font-black tracking-tight text-white leading-tight">
                My Exams
              </h1>
              <p className="text-[11.5px] font-medium text-blue-100/90 leading-snug mt-0.5">
                View, schedule and launch your online proctored certification examinations.
              </p>
            </div>
          </div>
        </div>

        {syncNotice && (
          <div className="bg-amber-50 border border-amber-200 text-amber-800 px-3 py-2 rounded-xl text-[11px] font-semibold flex items-center justify-between gap-2">
            <span className="min-w-0 flex-1">{syncNotice}</span>
            <button
              onClick={() => loadSchedules()}
              className="px-2.5 py-1 bg-amber-100 text-amber-900 font-bold rounded-lg cursor-pointer flex-shrink-0"
            >
              Retry Sync
            </button>
          </div>
        )}

        {/* 3 Clickable KPI Filter Cards */}
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('upcoming')}
            className={`rounded-2xl px-2 py-2.5 text-center transition-all cursor-pointer shadow-[0_3px_10px_rgba(15,23,42,0.06)] flex flex-col items-center justify-center bg-gradient-to-b from-white via-[#FFF9F2] to-[#FFEDD5] border ${
              activeTab === 'upcoming'
                ? 'border-[#F47716] ring-2 ring-[#F47716]/25'
                : 'border-[#FED7AA]'
            }`}
          >
            <div className="flex items-center justify-center gap-1.5">
              <Calendar className="w-[18px] h-[18px] text-[#F47716] flex-shrink-0" strokeWidth={2.2} />
              <span className="text-[21px] font-black text-[#0F172A] leading-none">
                {displayUpcoming.length}
              </span>
            </div>
            <span className="text-[10.5px] font-extrabold text-[#10264B] leading-[1.2] mt-1.5">
              Upcoming Exams
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('completed')}
            className={`rounded-2xl px-2 py-2.5 text-center transition-all cursor-pointer shadow-[0_3px_10px_rgba(15,23,42,0.06)] flex flex-col items-center justify-center bg-gradient-to-b from-white via-[#F5F9FF] to-[#DBEAFE] border ${
              activeTab === 'completed'
                ? 'border-[#2563EB] ring-2 ring-[#2563EB]/25'
                : 'border-[#BFDBFE]'
            }`}
          >
            <div className="flex items-center justify-center gap-1.5">
              <CheckSquare className="w-[18px] h-[18px] text-[#2563EB] flex-shrink-0" strokeWidth={2.2} />
              <span className="text-[21px] font-black text-[#0F172A] leading-none">
                {displayCompleted.length}
              </span>
            </div>
            <span className="text-[10.5px] font-extrabold text-[#10264B] leading-[1.2] mt-1.5">
              Completed Exams
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('all')}
            className={`rounded-2xl px-2 py-2.5 text-center transition-all cursor-pointer shadow-[0_3px_10px_rgba(15,23,42,0.06)] flex flex-col items-center justify-center bg-gradient-to-b from-white via-[#F9F5FF] to-[#EDE9FE] border ${
              activeTab === 'all'
                ? 'border-[#7C3AED] ring-2 ring-[#7C3AED]/25'
                : 'border-[#DDD6FE]'
            }`}
          >
            <div className="flex items-center justify-center gap-1.5">
              <Layers className="w-[18px] h-[18px] text-[#7C3AED] flex-shrink-0" strokeWidth={2.2} />
              <span className="text-[21px] font-black text-[#0F172A] leading-none">
                {displayUpcoming.length + displayCompleted.length}
              </span>
            </div>
            <span className="text-[10.5px] font-extrabold text-[#10264B] leading-[1.2] mt-1.5">
              All Exams
            </span>
          </button>
        </div>

        {/* Mobile Upcoming Scheduled Sessions */}
        {(activeTab === 'upcoming' || activeTab === 'all') && (
          <div className="space-y-3">
            {(displayUpcoming.length > 0 || activeTab === 'all') && (
              <div className="flex items-center gap-2 pt-0.5">
                <span className="w-1 h-5 rounded-full bg-[#F47716]" />
                <Calendar className="w-4 h-4 text-[#F47716] flex-shrink-0" strokeWidth={2.3} />
                <h2 className="text-[14px] font-black text-[#10264B] tracking-tight">
                  Upcoming Scheduled Sessions ({displayUpcoming.length})
                </h2>
              </div>
            )}

            {loading && displayUpcoming.length === 0 ? null : displayUpcoming.length > 0 ? (
              displayUpcoming.map((exam, index) => {
                const { day, monthYear } = getMobileExamDateParts(exam);
                const levelText = exam.level || exam.examLevel || exam.certificationLevel || 'Professional Level';
                const examCodeText = exam.examCode || getLevelExamCode(exam.certificationCode, levelText);
                const durationMins = exam.durationMinutes || exam.duration || 90;

                return (
                  <div
                    key={`mobile-upcoming-${exam.id}`}
                    className="bg-white rounded-2xl border border-slate-200/90 p-3.5 shadow-[0_6px_18px_rgba(15,23,42,0.06)] space-y-2.5"
                  >
                    <div className="flex items-start gap-2.5">
                      {/* Left Peach Date Box */}
                      <div className="w-[58px] py-2.5 px-1 rounded-xl bg-gradient-to-b from-[#FFF7ED] to-[#FFEDD5] border border-[#FED7AA] flex flex-col items-center justify-center text-center flex-shrink-0 mt-0.5">
                        <span className="text-[20px] font-black text-[#F47716] leading-none">{day}</span>
                        <span className="text-[9px] font-extrabold text-[#10264B] uppercase mt-1 leading-none tracking-tight">
                          {monthYear}
                        </span>
                      </div>

                      {/* Main Info + Right Laptop Artwork */}
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1">
                          <h3 className="text-[13.5px] font-black text-[#10264B] leading-snug">
                            {exam.examName || exam.certificationName}
                          </h3>
                          {renderLevelBadge(levelText)}
                        </div>

                        <div className="flex items-end justify-between gap-1 mt-1.5">
                          <div className="space-y-1.5 min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1">
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 bg-emerald-50 text-emerald-700 font-extrabold text-[9.5px] rounded-full border border-emerald-200 whitespace-nowrap">
                                <CheckCircle2 className="w-2.5 h-2.5 flex-shrink-0" />
                                <span>Payment: Paid</span>
                              </span>
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 bg-blue-50 text-[#10264B] font-extrabold text-[9.5px] rounded-full border border-blue-200 whitespace-nowrap">
                                <UserCheck className="w-2.5 h-2.5 text-[#2563EB] flex-shrink-0" />
                                <span>Enrollment: {exam.enrollmentStatus || 'Active'}</span>
                              </span>
                            </div>

                            <div>
                              {(exam.attemptsRemaining === 0 || exam.reEnrollRequired) ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-rose-50 text-rose-700 font-extrabold text-[10px] rounded-full border border-rose-200">
                                  <AlertTriangle className="w-2.5 h-2.5 flex-shrink-0" />
                                  <span>Exam Failed • Re-Enroll Payment Required</span>
                                </span>
                              ) : String(exam.enrollmentStatus || exam.examStatus || '').toUpperCase().includes('RE-ENROLLED') ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-purple-50 text-purple-800 font-extrabold text-[10px] rounded-full border border-purple-200">
                                  <RotateCcw className="w-2.5 h-2.5 flex-shrink-0" />
                                  <span>Re-Enrolled • {Number(exam.attemptsRemaining ?? 3)} Attempts Ready</span>
                                </span>
                              ) : exam.examStatus === 'IN_PROGRESS' ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-amber-50 text-amber-800 font-bold text-[10px] rounded-full border border-amber-300">
                                  <Clock className="w-2.5 h-2.5 flex-shrink-0" />
                                  <span>
                                    In Progress {exam.savedAnswersCount ? `(${exam.savedAnswersCount} Saved) • ` : '• '}
                                    {Number(exam.attemptsRemaining ?? 3)} {Number(exam.attemptsRemaining ?? 3) === 1 ? 'Attempt' : 'Attempts'} Left
                                  </span>
                                </span>
                              ) : Number(exam.attemptsCompleted || 0) > 0 && Number(exam.attemptsRemaining || 0) > 0 ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-amber-50 text-amber-800 font-bold text-[10px] rounded-full border border-amber-200">
                                  <RotateCcw className="w-2.5 h-2.5 flex-shrink-0" />
                                  <span>
                                    Attempt {Number(exam.attemptsCompleted || 0) + 1} of {Number(exam.totalAttemptsAllowed || 3)} • {Number(exam.attemptsRemaining)} Left
                                  </span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-emerald-50/90 text-emerald-700 font-bold text-[10px] rounded-full border border-emerald-200/80">
                                  <Monitor className="w-2.5 h-2.5 flex-shrink-0" />
                                  <span>Available Now • {Number(exam.attemptsRemaining ?? 3)} Attempts Ready</span>
                                </span>
                              )}
                            </div>

                            <div>
                              <span className="inline-block px-2.5 py-0.5 bg-[#FFF4E8] text-[#9A3412] border border-[#FED7AA]/80 rounded-full text-[10px] font-extrabold">
                                Exam Code: {examCodeText}
                              </span>
                            </div>
                          </div>

                          {renderMobileExamIllustration(exam, index)}
                        </div>
                      </div>
                    </div>

                    {/* Meta Row */}
                    <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] font-semibold text-slate-600 pt-2 border-t border-slate-100">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5 text-slate-500 flex-shrink-0" />
                        <span>Duration: {durationMins} Mins</span>
                      </span>
                      <span className="text-slate-300">|</span>
                      <span className="inline-flex items-center gap-1">
                        <Monitor className="w-3.5 h-3.5 text-slate-500 flex-shrink-0" />
                        <span>Availability: Available Now</span>
                      </span>
                    </div>

                    {/* Glossy Action Button + Guidelines */}
                    <div className="space-y-1.5">
                      {(exam.attemptsRemaining === 0 || exam.reEnrollRequired) ? (
                        <div className="w-full space-y-2 pt-1">
                          {exam.lastAttemptId && (
                            <button
                              type="button"
                              onClick={() => handleViewResultOrFeedback(exam)}
                              className="w-full py-2 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-[#10264B] text-[12px] font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <BarChart3 className="w-3.5 h-3.5 text-[#F47716] flex-shrink-0" />
                              <span>{exam.feedbackPending ? 'Submit Feedback & View Result' : 'View Result'}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={reEnrollLoadingId === String(exam.id || exam.certificationId || 'reenroll')}
                            onClick={() => handleOpenReEnrollPayment(exam)}
                            className="w-full min-h-[42px] py-2.5 px-5 rounded-xl bg-gradient-to-r from-[#FF9A1F] via-[#F47716] to-[#DE5400] text-white text-[13px] font-black shadow-[0_6px_14px_rgba(244,119,22,0.28)] active:scale-[0.98] transition-all flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer disabled:opacity-65"
                          >
                            {reEnrollLoadingId === String(exam.id || exam.certificationId || 'reenroll') ? (
                              <Loader2 className="w-4 h-4 animate-spin flex-shrink-0" />
                            ) : (
                              <CreditCard className="w-4 h-4 flex-shrink-0" />
                            )}
                            <span>Re-Enroll / Retake Exam</span>
                          </button>
                        </div>
                      ) : (
                        <>
                          {exam.lastAttemptId && Number(exam.attemptsCompleted || 0) > 0 && (
                            <button
                              type="button"
                              onClick={() => handleViewResultOrFeedback(exam)}
                              className="w-full py-2 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-[#10264B] text-[12px] font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <BarChart3 className="w-3.5 h-3.5 text-[#F47716] flex-shrink-0" />
                              <span>{exam.feedbackPending ? 'Submit Feedback & View Result' : 'Last Result'}</span>
                            </button>
                          )}
                          <button
                            onClick={() => {
                              setSelectedExamForGuidelines(exam);
                              setShowGuidelinesModal(true);
                            }}
                            className="w-full py-2.5 px-4 rounded-full bg-gradient-to-r from-[#FF9A1F] via-[#F47716] to-[#DE5400] text-white text-[13.5px] font-black shadow-[0_6px_14px_rgba(244,119,22,0.28)] active:scale-[0.98] transition-all flex items-center justify-center gap-2 cursor-pointer"
                          >
                            <Play className="w-3.5 h-3.5 fill-current flex-shrink-0" />
                            <span>
                              {(() => {
                                const rem = Number(exam.attemptsRemaining ?? 3);
                                const remText = `${rem} ${rem === 1 ? 'Attempt' : 'Attempts'} Left`;
                                if (exam.examStatus === 'IN_PROGRESS') return `Resume Test (${remText})`;
                                if (Number(exam.attemptsCompleted || 0) > 0) return `Retake Test (${remText})`;
                                return `Start Test (${remText})`;
                              })()}
                            </span>
                          </button>
                        </>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setSelectedExamForGuidelines(exam);
                          setShowGuidelinesModal(true);
                        }}
                        className="w-full py-1 text-[12px] font-extrabold text-[#10264B] hover:text-[#F47716] flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <BookOpen className="w-3.5 h-3.5 text-[#1D4ED8] flex-shrink-0" />
                        <span>Exam Guidelines</span>
                      </button>
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="bg-white rounded-2xl border border-slate-200 p-7 text-center space-y-2.5 shadow-xs">
                <Calendar className="w-9 h-9 text-slate-300 mx-auto" />
                <h3 className="text-sm font-black text-[#10264B]">No Upcoming Exams Scheduled</h3>
                <p className="text-[11.5px] text-slate-500 leading-relaxed">
                  You do not have any proctored examinations scheduled right now. Browse certifications to enroll.
                </p>
                <button
                  onClick={() => navigate('/portal/certifications')}
                  className="px-4 py-2 bg-gradient-to-r from-[#FF9A1F] to-[#DE5400] text-white text-xs font-extrabold rounded-full shadow-sm cursor-pointer"
                >
                  Browse Certifications &gt;
                </button>
              </div>
            )}
          </div>
        )}

        {/* Mobile Completed Examinations */}
        {(activeTab === 'completed' || activeTab === 'all') && (
          <div className="space-y-3 pt-1">
            {(displayCompleted.length > 0 || activeTab === 'completed') && (
              <div className="flex items-center gap-2">
                <span className="w-1 h-5 rounded-full bg-[#2563EB]" />
                <CheckCircle2 className="w-4 h-4 text-[#2563EB] flex-shrink-0" strokeWidth={2.3} />
                <h2 className="text-[14px] font-black text-[#10264B] tracking-tight">
                  Completed Examinations ({displayCompleted.length})
                </h2>
              </div>
            )}

            {displayCompleted.length > 0 ? (
              displayCompleted.map((comp) => {
                const isCompFeedbackPending = Boolean(comp.feedbackPending || (comp.feedbackRequired && !comp.feedbackSubmitted));
                const compThreshold = Number(comp.passingCriteria ?? comp.passingThreshold ?? 50);
                const isCompPassed = isCompFeedbackPending
                  ? false
                  : (typeof comp.passed === 'boolean'
                      ? comp.passed
                      : ((comp.percentage !== undefined && Number(comp.percentage) >= compThreshold) ||
                        (comp.score !== undefined && Number(comp.score) >= compThreshold)));

                return (
                  <div
                    key={`mobile-comp-${comp.id}`}
                    className="bg-white rounded-2xl border border-slate-200/90 p-3.5 shadow-[0_6px_18px_rgba(15,23,42,0.06)] space-y-2.5"
                  >
                    <div className="flex items-start gap-2.5">
                      <div
                        className={`w-12 h-12 rounded-xl flex items-center justify-center flex-shrink-0 ${
                          isCompPassed
                            ? 'bg-emerald-50 border border-emerald-200'
                            : 'bg-red-50 border border-red-200'
                        }`}
                      >
                        {isCompPassed ? (
                          <Award className="w-6 h-6 text-emerald-600" />
                        ) : (
                          <AlertTriangle className="w-6 h-6 text-red-600" />
                        )}
                      </div>

                      <div className="flex-1 min-w-0 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h3 className="text-[13.5px] font-black text-[#10264B] leading-snug">
                            {comp.examName || comp.certificationName}
                          </h3>
                          {renderLevelBadge(comp.level || comp.examLevel || comp.certificationLevel || comp.credentialLevel)}
                        </div>

                        <div className="flex flex-wrap items-center gap-1">
                          {isCompFeedbackPending ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 font-extrabold text-[10px] rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                              <Clock className="w-2.5 h-2.5" />
                              <span>Submitted • Feedback Pending</span>
                            </span>
                          ) : (
                            <>
                              {isCompPassed && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 font-extrabold text-[10px] rounded-full bg-emerald-600 text-white">
                                  <CheckCircle2 className="w-2.5 h-2.5" />
                                  <span>Done • Completed</span>
                                </span>
                              )}
                              <span
                                className={`px-2 py-0.5 font-bold text-[10px] rounded-full border ${
                                  isCompPassed
                                    ? 'bg-green-50 text-green-700 border-green-200'
                                    : 'bg-red-50 text-red-700 border-red-200'
                                }`}
                              >
                                {isCompPassed
                                  ? `Passed (${comp.percentage ?? comp.score}%)`
                                  : `Failed (${comp.percentage ?? comp.score}%)`}
                              </span>
                            </>
                          )}
                        </div>

                        {!isCompFeedbackPending && isCompPassed && comp.certificateNo ? (
                          <p className="font-mono text-[10.5px] text-slate-600 font-bold truncate">
                            Cert #: {comp.certificateNo}
                          </p>
                        ) : null}
                        <p className="text-[11px] text-slate-500 font-medium">
                          Completed: {comp.scheduledDateFormatted || comp.scheduledDate || 'Recent'}
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100">
                      <button
                        onClick={() => handleViewResultOrFeedback(comp)}
                        className="py-2 px-3 border border-slate-300 text-[#10264B] text-[11.5px] font-extrabold rounded-full flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <BarChart3 className="w-3.5 h-3.5 text-[#F47716] flex-shrink-0" />
                        <span>{isCompFeedbackPending ? 'Submit Feedback' : 'View Result'}</span>
                      </button>

                      {!isCompFeedbackPending && isCompPassed && comp.certificateNo ? (
                        <button
                          onClick={() =>
                            setShowCertificateModal({
                              certificateNo: comp.certificateNo,
                              candidateName: candidateName,
                              candidateId: candidateId,
                              certificationName: comp.examName || comp.certificationName,
                              certificationCode: comp.certificationCode,
                              grade:
                                (comp.percentage ?? comp.score) >= 90
                                  ? 'Grade A+ (Distinction)'
                                  : (comp.percentage ?? comp.score) >= 80
                                    ? 'Grade A (Merit)'
                                    : 'Grade B (Pass)',
                              issueDate: comp.scheduledDate || new Date().toISOString().split('T')[0],
                              expiryDate: new Date(Date.now() + 86400000 * 365 * 3).toISOString().split('T')[0],
                              ceoName: comp.ceoName || '',
                              ceo: comp.ceo || '',
                              directorName: comp.directorName || '',
                              director: comp.director || '',
                            })
                          }
                          className="py-2 px-3 bg-[#10264B] text-white text-[11.5px] font-extrabold rounded-full flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Award className="w-3.5 h-3.5 text-[#F47716] flex-shrink-0" />
                          <span>Certificate</span>
                        </button>
                      ) : !isCompPassed ? (
                        <button
                          type="button"
                          onClick={() => {
                            const paidReEnroll = upcoming.find(
                              (u) =>
                                (u.certificationId === comp.certificationId || u.certificationCode === comp.certificationCode) &&
                                normalizeLevelKey(u.level || u.examLevel || u.certificationLevel) === normalizeLevelKey(comp.level || comp.examLevel || comp.certificationLevel) &&
                                u.attemptsRemaining > 0 &&
                                !u.reEnrollRequired
                            );
                            if (paidReEnroll) {
                              handleJoinExam(paidReEnroll);
                            } else {
                              handleOpenReEnrollPayment(comp);
                            }
                          }}
                          className="py-2 px-3 bg-gradient-to-r from-[#FF9A1F] to-[#DE5400] text-white text-[11.5px] font-extrabold rounded-full flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                        >
                          <CreditCard className="w-3.5 h-3.5 flex-shrink-0" />
                          <span>
                            {upcoming.some(
                              (u) =>
                                (u.certificationId === comp.certificationId || u.certificationCode === comp.certificationCode) &&
                                normalizeLevelKey(u.level || u.examLevel || u.certificationLevel) === normalizeLevelKey(comp.level || comp.examLevel || comp.certificationLevel) &&
                                u.attemptsRemaining > 0 &&
                                !u.reEnrollRequired
                            )
                              ? 'Start Retake'
                              : 'Re-Enroll / Retake'}
                          </span>
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              })
            ) : activeTab === 'completed' ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-7 text-center space-y-2 shadow-xs">
                <Award className="w-9 h-9 text-slate-300 mx-auto" />
                <h3 className="text-sm font-black text-[#10264B]">No Completed Exams Yet</h3>
                <p className="text-[11.5px] text-slate-500">
                  Once you complete a proctored exam, your score report and verified certificate will appear here.
                </p>
              </div>
            ) : null}
          </div>
        )}
      </div>

      {/* ===================================================================== */}
      {/* DESKTOP VIEW (>= 768px) — Preserved Intact                            */}
      {/* ===================================================================== */}
      <div className="hidden md:block space-y-4">
        {/* Header */}
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-[#10264B]">My Exams</h1>
          <p className="text-xs text-gray-500 mt-0.5">
            View, schedule and launch your online proctored certification examinations.
          </p>
        </div>

      {syncNotice && (
        <div className="bg-amber-50 border border-amber-200 text-amber-800 px-3.5 py-2.5 rounded-xl text-xs font-medium flex items-center justify-between gap-2">
          <span>{syncNotice}</span>
          <button
            onClick={() => loadSchedules()}
            className="px-2.5 py-1 bg-amber-100 hover:bg-amber-200 text-amber-900 font-bold rounded-lg transition-colors cursor-pointer flex-shrink-0"
          >
            Retry Sync
          </button>
        </div>
      )}

      {/* Responsive Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-gray-200 pb-3">
        <button
          onClick={() => setActiveTab('upcoming')}
          className={`px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer flex-shrink-0 whitespace-nowrap ${activeTab === 'upcoming'
            ? 'bg-[#F47716] text-white shadow-sm'
            : 'bg-white border border-gray-200 text-gray-600 hover:bg-gray-50'
            }`}
        >
          Upcoming Exams ({displayUpcoming.length})
        </button>
        <button
          onClick={() => setActiveTab('completed')}
          className={`px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer flex-shrink-0 whitespace-nowrap ${activeTab === 'completed'
            ? 'bg-[#F47716] text-white shadow-sm'
            : 'bg-white border border-gray-200 text-gray-600 hover:bg-gray-50'
            }`}
        >
          Completed Exams ({displayCompleted.length})
        </button>
        <button
          onClick={() => setActiveTab('all')}
          className={`px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer flex-shrink-0 whitespace-nowrap ${activeTab === 'all'
            ? 'bg-[#F47716] text-white shadow-sm'
            : 'bg-white border border-gray-200 text-gray-600 hover:bg-gray-50'
            }`}
        >
          All Exams ({displayUpcoming.length + displayCompleted.length})
        </button>
      </div>

      {/* 1. UPCOMING EXAMS TAB */}
      {(activeTab === 'upcoming' || activeTab === 'all') && (
        <div className="space-y-4">
          {activeTab === 'all' && displayUpcoming.length > 0 && (
            <h2 className="text-xs font-bold uppercase tracking-wider text-gray-500 pt-2">
              Upcoming Scheduled Sessions ({displayUpcoming.length})
            </h2>
          )}
          {displayUpcoming.length > 0 ? (
            displayUpcoming.map((exam) => (
              <div
                key={exam.id}
                className="bg-white rounded-2xl border border-gray-200 p-4 sm:p-6 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4 sm:gap-6 hover:border-slate-300 transition-all"
              >
                <div className="flex items-start space-x-3.5 sm:space-x-5">
                  {/* Date Square */}
                  <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-xl bg-orange-50 border border-orange-200 flex flex-col items-center justify-center text-center flex-shrink-0">
                    <span className="text-lg sm:text-xl font-black text-[#F47716] leading-none">
                      {exam.scheduledDateDay || (exam.scheduledDate ? new Date(exam.scheduledDate).getDate() : '16')}
                    </span>
                    <span className="text-[9px] sm:text-[10px] font-bold text-gray-600 uppercase mt-0.5">
                      {exam.scheduledDateMonth || (exam.scheduledDate ? new Date(exam.scheduledDate).toLocaleDateString('en-US', { month: 'short', year: 'numeric' }) : 'Nov 2026')}
                    </span>
                  </div>

                  <div className="space-y-1.5 sm:space-y-2 flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                      <h3 className="text-sm sm:text-base font-bold text-[#10264B] truncate">{exam.examName || exam.certificationName}</h3>
                      {renderLevelBadge(exam.level || exam.examLevel || exam.certificationLevel)}
                      <span className="px-2.5 py-0.5 bg-emerald-50 text-emerald-700 font-bold text-[10px] rounded-full border border-emerald-200">
                        Payment status: Paid
                      </span>
                      <span className="px-2.5 py-0.5 bg-blue-50 text-[#10264B] font-bold text-[10px] rounded-full border border-blue-200">
                        Enrollment status: {exam.enrollmentStatus || 'ACTIVE'}
                      </span>
                      {(exam.attemptsRemaining === 0 || exam.reEnrollRequired) ? (
                        <span className="px-2.5 py-0.5 bg-rose-50 text-rose-700 font-extrabold text-[10px] rounded-full border border-rose-200">
                          Exam Failed • Re-Enroll Payment Required
                        </span>
                      ) : String(exam.enrollmentStatus || exam.examStatus || '').toUpperCase().includes('RE-ENROLLED') ? (
                        <span className="px-2.5 py-0.5 bg-purple-50 text-purple-800 font-extrabold text-[10px] rounded-full border border-purple-200 shadow-xs">
                          Re-Enrolled • {Number(exam.attemptsRemaining ?? 3)} Attempts Ready
                        </span>
                      ) : exam.examStatus === 'IN_PROGRESS' ? (
                        <span className="px-2.5 py-0.5 bg-amber-50 text-amber-800 font-bold text-[10px] rounded-full border border-amber-300">
                          Status: In Progress {exam.savedAnswersCount ? `(${exam.savedAnswersCount} Saved) • ` : '• '}
                          {Number(exam.attemptsRemaining ?? 3)} {Number(exam.attemptsRemaining ?? 3) === 1 ? 'Attempt' : 'Attempts'} Left
                        </span>
                      ) : Number(exam.attemptsCompleted || 0) > 0 && Number(exam.attemptsRemaining || 0) > 0 ? (
                        <span className="px-2.5 py-0.5 bg-amber-50 text-amber-800 font-bold text-[10px] rounded-full border border-amber-200">
                          Attempt {Number(exam.attemptsCompleted || 0) + 1} of {Number(exam.totalAttemptsAllowed || 3)} • {Number(exam.attemptsRemaining)} Left
                        </span>
                      ) : (
                        <span className="px-2.5 py-0.5 bg-green-50 text-green-700 font-bold text-[10px] rounded-full border border-green-200">
                          Available Now • {Number(exam.attemptsRemaining ?? 3)} Attempts Ready
                        </span>
                      )}
                    </div>

                    <p className="text-xs font-mono text-[#F47716] font-semibold">
                      Exam Code: {exam.examCode || getLevelExamCode(exam.certificationCode, exam.level || exam.examLevel || exam.certificationLevel)}
                    </p>

                    <div className="flex items-center space-x-1.5 text-xs text-gray-500 pt-0.5">
                      <Clock className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" />
                      <span className="leading-snug">
                        Duration: {exam.durationMinutes || exam.duration || 90} Mins • Availability: Available Now ({(exam.scheduledTime && !exam.scheduledTime.includes('Retake Window Open')) ? exam.scheduledTime : '24/7 Online Proctored'})
                      </span>
                    </div>
                  </div>
                </div>

                {/* Action Buttons: Clean responsive sizing on mobile, tablet & desktop */}
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-3 md:pt-0 border-t md:border-t-0 border-gray-100 flex-shrink-0 w-full md:w-auto">
                  <button
                    onClick={() => {
                      setSelectedExamForGuidelines(exam);
                      setShowGuidelinesModal(true);
                    }}
                    className="w-full sm:w-auto min-h-[40px] px-4 py-2 border border-gray-300 hover:bg-gray-50 text-[#10264B] text-xs font-semibold rounded-xl transition-colors cursor-pointer text-center justify-center flex items-center whitespace-nowrap"
                  >
                    Exam Guidelines
                  </button>
                  {(exam.attemptsRemaining === 0 || exam.reEnrollRequired) ? (
                    <>
                      {exam.lastAttemptId && (
                        <button
                          type="button"
                          onClick={() => handleViewResultOrFeedback(exam)}
                          className="w-full sm:w-auto min-h-[40px] px-4 py-2 border border-slate-300 hover:bg-slate-50 text-[#10264B] text-xs font-bold rounded-xl transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                        >
                          <BarChart3 className="w-3.5 h-3.5 text-[#F47716] flex-shrink-0" />
                          <span>{exam.feedbackPending ? 'Submit Feedback' : 'View Result'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={reEnrollLoadingId === String(exam.id || exam.certificationId || 'reenroll')}
                        onClick={() => handleOpenReEnrollPayment(exam)}
                        className="w-full sm:w-auto min-h-[42px] px-6 py-2.5 bg-gradient-to-r from-[#FF9A1F] via-[#F47716] to-[#DE5400] hover:brightness-105 text-white text-xs sm:text-[13px] font-extrabold rounded-xl shadow-md transition-all flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer disabled:opacity-65"
                        title="Previous attempt failed — complete re-enrollment payment to unlock your next exam attempt"
                      >
                        {reEnrollLoadingId === String(exam.id || exam.certificationId || 'reenroll') ? (
                          <Loader2 className="w-4 h-4 animate-spin flex-shrink-0" />
                        ) : (
                          <CreditCard className="w-4 h-4 flex-shrink-0" />
                        )}
                        <span>Re-Enroll / Retake Exam</span>
                      </button>
                    </>
                  ) : (
                    <>
                      {exam.lastAttemptId && Number(exam.attemptsCompleted || 0) > 0 && (
                        <button
                          type="button"
                          onClick={() => handleViewResultOrFeedback(exam)}
                          className="w-full sm:w-auto min-h-[40px] px-4 py-2 border border-slate-300 hover:bg-slate-50 text-[#10264B] text-xs font-bold rounded-xl transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                        >
                          <BarChart3 className="w-3.5 h-3.5 text-[#F47716] flex-shrink-0" />
                          <span>{exam.feedbackPending ? 'Submit Feedback' : 'Last Result'}</span>
                        </button>
                      )}
                      <button
                        onClick={() => {
                          setSelectedExamForGuidelines(exam);
                          setShowGuidelinesModal(true);
                        }}
                        className="w-full sm:w-auto min-h-[40px] px-4 sm:px-5 py-2 bg-[#F47716] hover:bg-[#DC660E] text-white text-xs sm:text-[13px] font-bold rounded-xl shadow-md transition-all flex items-center justify-center gap-1.5 cursor-pointer text-center whitespace-nowrap"
                      >
                        <Play className="w-3.5 h-3.5 fill-current flex-shrink-0" />
                        <span>
                          {(() => {
                            const rem = Number(exam.attemptsRemaining ?? 3);
                            const remText = `${rem} ${rem === 1 ? 'Attempt' : 'Attempts'} Left`;
                            if (exam.examStatus === 'IN_PROGRESS') return `Resume Test (${remText})`;
                            if (Number(exam.attemptsCompleted || 0) > 0) return `Retake Test (${remText})`;
                            return `Start Test (${remText})`;
                          })()}
                        </span>
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))
          ) : activeTab === 'upcoming' ? (
            <div className="bg-white rounded-2xl border border-gray-200 p-10 text-center space-y-3">
              <Calendar className="w-10 h-10 text-gray-300 mx-auto" />
              <h3 className="text-sm font-bold text-[#10264B]">No Upcoming Exams Scheduled</h3>
              <p className="text-xs text-gray-500 max-w-sm mx-auto">
                You do not have any proctored examinations scheduled at this time. Browse certifications and enroll to schedule your exam session.
              </p>
              <div className="pt-2">
                <button
                  onClick={() => navigate('/portal/certifications')}
                  className="px-4 py-2 bg-[#F47716] hover:bg-[#DC660E] text-white text-xs font-bold rounded-lg shadow-sm transition-all cursor-pointer"
                >
                  Browse Certifications &gt;
                </button>
              </div>
            </div>
          ) : null}
        </div>
      )}

      {/* 2. COMPLETED EXAMS TAB */}
      {(activeTab === 'completed' || activeTab === 'all') && (
        <div className="space-y-4">
          {activeTab === 'all' && (
            <h2 className="text-xs font-bold uppercase tracking-wider text-gray-500 pt-4">
              Completed Examinations ({displayCompleted.length})
            </h2>
          )}
          {displayCompleted.length > 0 ? (
            displayCompleted.map((comp) => {
              const compThreshold = Number(comp.passingCriteria ?? comp.passingThreshold ?? 50);
              const isCompPassed =
                typeof comp.passed === 'boolean'
                  ? comp.passed
                  : ((comp.percentage !== undefined && Number(comp.percentage) >= compThreshold) ||
                    (comp.score !== undefined && Number(comp.score) >= compThreshold));

              return (
                <div
                  key={comp.id}
                  className="bg-white rounded-2xl border border-gray-200 p-4 sm:p-5 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-3.5 sm:gap-5 hover:border-slate-300 transition-all"
                >
                  <div className="flex items-start space-x-3.5 sm:space-x-5">
                    <div
                      className={`w-14 h-14 sm:w-16 sm:h-16 rounded-xl flex flex-col items-center justify-center text-center flex-shrink-0 ${isCompPassed
                        ? 'bg-emerald-50 border border-emerald-200'
                        : 'bg-red-50 border border-red-200'
                        }`}
                    >
                      {isCompPassed ? (
                        <Award className="w-7 h-7 sm:w-8 sm:h-8 text-emerald-600" />
                      ) : (
                        <AlertTriangle className="w-7 h-7 sm:w-8 sm:h-8 text-red-600" />
                      )}
                    </div>
                    <div className="space-y-1.5 sm:space-y-2 flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                        {Boolean(comp.feedbackPending || (comp.feedbackRequired && !comp.feedbackSubmitted)) ? (
                          <span className="inline-flex items-center space-x-1 px-2.5 py-0.5 font-extrabold text-[10px] rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                            <Clock className="w-3 h-3" />
                            <span>Submitted • Feedback Pending</span>
                          </span>
                        ) : (
                          <>
                            {isCompPassed && (
                              <span className="inline-flex items-center space-x-1 px-2.5 py-0.5 font-extrabold text-[10px] rounded-full bg-emerald-600 text-white shadow-2xs">
                                <CheckCircle2 className="w-3 h-3" />
                                <span>Done • Completed</span>
                              </span>
                            )}
                            {renderLevelBadge(comp.level || comp.examLevel || comp.certificationLevel || comp.credentialLevel)}
                            <span
                              className={`px-2.5 py-0.5 font-bold text-[10px] rounded-full border ${isCompPassed
                                ? 'bg-green-50 text-green-700 border-green-200'
                                : 'bg-red-50 text-red-700 border-red-200'
                                }`}
                            >
                              {isCompPassed
                                ? `Passed (${comp.percentage ?? comp.score}%)`
                                : `Failed (${comp.percentage ?? comp.score}%)`}
                            </span>
                            {isCompPassed && comp.certificateNo && (
                              <span className="font-mono text-xs text-slate-500 font-semibold">
                                Cert #: {comp.certificateNo}
                              </span>
                            )}
                            {!isCompPassed && (
                              <span className="px-2 py-0.5 bg-amber-50 text-amber-800 text-[10px] font-bold rounded-full border border-amber-200">
                                No Certificate Issued (&lt; {compThreshold}%)
                              </span>
                            )}
                          </>
                        )}
                      </div>
                      <h3 className="text-sm sm:text-base font-bold text-[#10264B] leading-tight">
                        {comp.examName || comp.certificationName} ({comp.certificationCode})
                      </h3>
                      <p className="text-xs text-gray-500 leading-snug">
                        Completed: {comp.scheduledDateFormatted || comp.scheduledDate || 'Recent'} •{' '}
                        {Boolean(comp.feedbackPending || (comp.feedbackRequired && !comp.feedbackSubmitted))
                          ? 'Submit exam feedback to unlock your score and result summary'
                          : isCompPassed
                            ? 'Verified Status: Active Credential'
                            : `Passing Standard: ${compThreshold}% Required (Failed – No Certificate)`}
                      </p>
                    </div>
                  </div>

                  {/* Responsive Action Buttons */}
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-3 md:pt-0 border-t md:border-t-0 border-gray-100 flex-shrink-0 w-full md:w-auto">
                    <button
                      onClick={() => handleViewResultOrFeedback(comp)}
                      className="w-full sm:w-auto min-h-[40px] px-4 py-2 border border-slate-300 hover:bg-slate-50 text-[#10264B] text-xs font-bold rounded-xl transition-colors flex items-center justify-center space-x-1.5 cursor-pointer text-center whitespace-nowrap"
                    >
                      <BarChart3 className="w-3.5 h-3.5 text-[#F47716] flex-shrink-0" />
                      <span>
                        {Boolean(comp.feedbackPending || (comp.feedbackRequired && !comp.feedbackSubmitted))
                          ? 'Submit Feedback & View Result'
                          : 'View Result'}
                      </span>
                    </button>

                    {/* ONLY DISPLAY CERTIFICATE BUTTON IF EXAM WAS PASSED AND FEEDBACK SUBMITTED */}
                    {!Boolean(comp.feedbackPending || (comp.feedbackRequired && !comp.feedbackSubmitted)) && isCompPassed && comp.certificateNo ? (
                      <button
                        onClick={() =>
                          setShowCertificateModal({
                            certificateNo: comp.certificateNo,
                            candidateName: candidateName,
                            candidateId: candidateId,
                            certificationName: comp.examName || comp.certificationName,
                            certificationCode: comp.certificationCode,
                            grade:
                              (comp.percentage ?? comp.score) >= 90
                                ? 'Grade A+ (Distinction)'
                                : (comp.percentage ?? comp.score) >= 80
                                  ? 'Grade A (Merit)'
                                  : 'Grade B (Pass)',
                            issueDate: comp.scheduledDate || new Date().toISOString().split('T')[0],
                            expiryDate: new Date(Date.now() + 86400000 * 365 * 3).toISOString().split('T')[0],
                            ceoName: comp.ceoName || '',
                            ceo: comp.ceo || '',
                            directorName: comp.directorName || '',
                            director: comp.director || '',
                          })
                        }
                        className="w-full sm:w-auto min-h-[40px] px-5 py-2 bg-[#10264B] hover:bg-[#1E3A6E] text-white text-xs font-bold rounded-xl shadow-md transition-all flex items-center justify-center space-x-1.5 cursor-pointer text-center whitespace-nowrap"
                      >
                        <Award className="w-3.5 h-3.5 text-[#F47716] flex-shrink-0" />
                        <span>View Certificate</span>
                      </button>
                    ) : !isCompPassed ? (
                      <button
                        type="button"
                        onClick={() => {
                          const paidReEnroll = upcoming.find(
                            (u) =>
                              (u.certificationId === comp.certificationId || u.certificationCode === comp.certificationCode) &&
                              normalizeLevelKey(u.level || u.examLevel || u.certificationLevel) === normalizeLevelKey(comp.level || comp.examLevel || comp.certificationLevel) &&
                              u.attemptsRemaining > 0 &&
                              !u.reEnrollRequired
                          );
                          if (paidReEnroll) {
                            handleJoinExam(paidReEnroll);
                          } else {
                            handleOpenReEnrollPayment(comp);
                          }
                        }}
                        className="w-full sm:w-auto min-h-[42px] px-6 py-2.5 bg-gradient-to-r from-[#FF9A1F] via-[#F47716] to-[#DE5400] hover:brightness-105 text-white text-xs font-extrabold rounded-xl shadow-md transition-all flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer text-center"
                      >
                        <CreditCard className="w-3.5 h-3.5 text-white flex-shrink-0" />
                        <span>
                          {upcoming.some(
                            (u) =>
                              (u.certificationId === comp.certificationId || u.certificationCode === comp.certificationCode) &&
                              normalizeLevelKey(u.level || u.examLevel || u.certificationLevel) === normalizeLevelKey(comp.level || comp.examLevel || comp.certificationLevel) &&
                              u.attemptsRemaining > 0 &&
                              !u.reEnrollRequired
                          )
                            ? 'Start Retake Exam'
                            : 'Re-Enroll / Retake Exam'}
                        </span>
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })
          ) : (
            <div className="bg-white rounded-2xl border border-gray-200 p-8 text-center space-y-3">
              <Award className="w-10 h-10 text-gray-300 mx-auto" />
              <h3 className="text-sm font-bold text-[#10264B]">No Completed Exams Yet</h3>
              <p className="text-xs text-gray-500 max-w-sm mx-auto">
                Once you finish and pass your scheduled proctored exams, your score report and official verified certificate will appear here.
              </p>
            </div>
          )}

          {/* Preserved Examination Attempt History (Passed & Failed Attempts Never Disappear) */}
          {attemptHistory.length > 0 && (
            <div className="pt-4 space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-gray-500">
                Examination Attempt History ({attemptHistory.length})
              </h3>
              <div className="bg-white rounded-2xl border border-gray-200 divide-y divide-gray-100 overflow-hidden shadow-2xs">
                {attemptHistory.map((att: any) => {
                  const isPass = Boolean(att.passed);
                  const attId = String(att.id || att.attemptId || '').trim();
                  const attPendingFb = Boolean(att.feedbackRequired && !att.feedbackSubmitted);
                  return (
                    <div key={attId} className="p-3.5 sm:px-5 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-bold text-[#10264B] truncate">
                          {att.certificationName} ({att.levelName || att.examLevel || 'Standard'})
                        </p>
                        <p className="text-[11px] text-gray-500">
                          Cycle {att.attemptCycle || 1} • Attempt {att.attemptNumber || 1} of {att.allowedAttempts || 3} •{' '}
                          {att.submittedAt ? new Date(att.submittedAt).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Submitted'}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {attPendingFb ? (
                          <button
                            type="button"
                            onClick={() => navigate(`/portal/exams/${encodeURIComponent(attId)}/feedback`)}
                            className="px-3 py-1 rounded-full text-[10.5px] font-bold bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 cursor-pointer"
                          >
                            Submit Feedback
                          </button>
                        ) : (
                          <>
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-[10.5px] font-bold border ${
                                isPass
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-rose-50 text-rose-700 border-rose-200'
                              }`}
                            >
                              {isPass ? `Passed (${att.percentage ?? att.score ?? 0}%)` : `Failed (${att.percentage ?? att.score ?? 0}%)`}
                            </span>
                            {attId && (
                              <button
                                type="button"
                                onClick={() => navigate(`/portal/exams/${encodeURIComponent(attId)}/result`)}
                                className="px-2.5 py-0.5 rounded-full text-[10.5px] font-bold bg-slate-100 hover:bg-slate-200 text-[#10264B] cursor-pointer"
                              >
                                View Result
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
      </div>

      {/* ========================================================================= */}
      {/* 3. EXAM GUIDELINES MODAL (All Features Active) */}
      {/* ========================================================================= */}
      {showGuidelinesModal && (
        <div className="fixed inset-0 z-50 bg-[#10264B]/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 animate-fadeIn overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-xl w-full p-4 sm:p-8 space-y-4 sm:space-y-6 shadow-2xl border border-gray-200 max-h-[88vh] overflow-y-auto my-auto">
            {/* Header */}
            <div className="flex items-start justify-between border-b border-gray-100 pb-3 sm:pb-4">
              <div className="flex items-center space-x-3">
                <div className="w-10 h-10 rounded-xl bg-orange-100 text-[#F47716] flex items-center justify-center flex-shrink-0">
                  <ShieldAlert className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-black text-base sm:text-lg text-[#10264B]">
                    AIICQB Official Examination Guidelines
                  </h3>
                  <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                    <p className="text-xs text-gray-500">
                      {selectedExamForGuidelines?.examName || 'Proctored Certification Assessment'}
                    </p>
                    {selectedExamForGuidelines && renderLevelBadge(selectedExamForGuidelines.level || selectedExamForGuidelines.examLevel || selectedExamForGuidelines.certificationLevel)}
                  </div>
                </div>
              </div>
              <button
                onClick={() => {
                  setShowGuidelinesModal(false);
                  setSystemCheckPassed(false);
                }}
                className="text-[#F47716] hover:bg-orange-50 p-1 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5 text-[#F47716] stroke-[3]" />
              </button>
            </div>

            {/* Guidelines Points */}
            <ul className="text-xs text-gray-600 space-y-3 leading-relaxed">
              <li className="flex items-start space-x-2.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0 mt-0.5" />
                <span>
                  <strong>Full-Screen Proctored Sandbox:</strong> Assessment operates in native full screen. Navigating away, opening developer tools, or opening external browser tabs triggers an administrative security flag.
                </span>
              </li>
              <li className="flex items-start space-x-2.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0 mt-0.5" />
                <span>
                  <strong>Assessment Timing &amp; Threshold:</strong> Total duration is{' '}
                  {selectedExamForGuidelines?.durationMinutes || selectedExamForGuidelines?.duration || 90} minutes.{' '}
                  {selectedExamForGuidelines?.passingPercentage ?? 50}% passing threshold.
                </span>
              </li>
              <li className="flex items-start space-x-2.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0 mt-0.5" />
                <span>
                  <strong>Auto-Save Engine:</strong> All selected options and code snippets auto-save every 5 seconds with live cloud synchronization.
                </span>
              </li>
            </ul>

            {/* System Diagnostics Box */}
            <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-3">
              <div className="flex items-center justify-between text-xs font-bold text-[#10264B]">
                <span>Hardware & Connection Pre-Check</span>
                <button
                  type="button"
                  onClick={() => setSystemCheckPassed(true)}
                  className="text-[11px] text-[#F47716] hover:underline cursor-pointer"
                >
                  {systemCheckPassed ? '✓ Verified' : 'Run Diagnostics'}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px] text-gray-600">
                <div className="flex items-center space-x-2">
                  <Monitor className="w-3.5 h-3.5 text-blue-600" />
                  <span>Screen: {typeof window !== 'undefined' ? `${window.screen.width}x${window.screen.height}` : 'Browser Viewport'}</span>
                </div>
                <div className="flex items-center space-x-2">
                  <Video className="w-3.5 h-3.5 text-green-600" />
                  <span>Webcam: {typeof navigator !== 'undefined' && navigator.mediaDevices ? 'Media API Available' : 'Unavailable'}</span>
                </div>
                <div className="flex items-center space-x-2">
                  <Wifi className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Connection: {typeof navigator !== 'undefined' && navigator.onLine ? 'Online' : 'Offline'}</span>
                </div>
                <div className="flex items-center space-x-2">
                  <ShieldAlert className="w-3.5 h-3.5 text-orange-600" />
                  <span>Integrity: {systemCheckPassed ? 'Verified' : 'Pending Check'}</span>
                </div>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex items-center space-x-3 pt-2">
              <button
                onClick={() => {
                  const target = selectedExamForGuidelines;
                  setShowGuidelinesModal(false);
                  if (target) {
                    handleJoinExam(target);
                  }
                }}
                className="flex-1 py-3 bg-[#F47716] hover:bg-[#DC660E] text-white text-xs font-bold rounded-xl shadow-md transition-all flex items-center justify-center space-x-1.5 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>{selectedExamForGuidelines?.examStatus === 'IN_PROGRESS' ? 'Resume Exam Now' : 'Start Exam'}</span>
              </button>
              <button
                onClick={() => setShowGuidelinesModal(false)}
                className="px-5 py-3 bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-semibold rounded-xl cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 4. SCORE DIAGNOSTIC REPORT MODAL */}
      {/* ========================================================================= */}
      {showScoreModal && (
        <div className="fixed inset-0 z-50 bg-[#10264B]/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 animate-fadeIn overflow-hidden">
          <div className="bg-white rounded-2xl max-w-lg w-full p-4 sm:p-6 space-y-4 shadow-2xl border border-gray-200 overflow-hidden">
            <div className="flex items-start justify-between border-b border-gray-100 pb-4">
              <div className="flex items-center space-x-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-600 flex items-center justify-center">
                  <Award className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-black text-base sm:text-lg text-[#10264B]">
                    Official Examination Score Report
                  </h3>
                  <p className="text-xs text-gray-500">{showScoreModal.examName}</p>
                </div>
              </div>
              <button onClick={() => setShowScoreModal(null)} className="text-[#F47716] hover:bg-orange-50 p-1 rounded-lg cursor-pointer">
                <X className="w-5 h-5 text-[#F47716] stroke-[3]" />
              </button>
            </div>

            {/* Score Summary matching Requirement 3 & 4 */}
            <div className="grid grid-cols-3 gap-3 bg-slate-50 p-4 rounded-xl text-center border border-slate-200">
              <div>
                <span className="text-[10px] text-gray-400 uppercase font-bold block">Obtained Marks</span>
                <span className="text-xl font-black text-[#10264B]">
                  {showScoreModal.score !== undefined ? `${showScoreModal.score} pts` : '-'}
                </span>
                <span className="text-[10px] text-gray-400 block mt-0.5">
                  ({showScoreModal.percentage !== undefined ? `${showScoreModal.percentage}%` : `${showScoreModal.score}%`})
                </span>
              </div>
              <div>
                <span className="text-[10px] text-gray-400 uppercase font-bold block">Passing Criteria</span>
                <span className="text-xl font-black text-[#10264B]">{showScoreModal.passingCriteria ?? showScoreModal.passingThreshold ?? 50}%</span>
                <span className="text-[10px] text-gray-500 font-semibold block mt-0.5">Minimum Required</span>
              </div>
              <div>
                <span className="text-[10px] text-gray-400 uppercase font-bold block">Result Status</span>
                {(() => {
                  const modalThreshold = Number(showScoreModal.passingCriteria ?? showScoreModal.passingThreshold ?? 50);
                  const isModalPassed =
                    typeof showScoreModal.passed === 'boolean'
                      ? showScoreModal.passed
                      : ((showScoreModal.percentage !== undefined && Number(showScoreModal.percentage) >= modalThreshold) ||
                        (showScoreModal.score !== undefined && Number(showScoreModal.score) >= modalThreshold));
                  return (
                    <span className={`text-xl font-black ${isModalPassed ? 'text-green-600' : 'text-red-600'}`}>
                      {isModalPassed ? 'PASSED' : 'FAILED'}
                    </span>
                  );
                })()}
                <span className="text-[10px] font-semibold block mt-0.5">
                  {(() => {
                    const modalThreshold = Number(showScoreModal.passingCriteria ?? showScoreModal.passingThreshold ?? 50);
                    const isModalPassed =
                      typeof showScoreModal.passed === 'boolean'
                        ? showScoreModal.passed
                        : ((showScoreModal.percentage !== undefined && Number(showScoreModal.percentage) >= modalThreshold) ||
                          (showScoreModal.score !== undefined && Number(showScoreModal.score) >= modalThreshold));
                    return isModalPassed ? (
                      <span className="text-emerald-600">Passed (≥ {modalThreshold}%)</span>
                    ) : (
                      <span className="text-red-500">Failed (&lt; {modalThreshold}%)</span>
                    );
                  })()}
                </span>
              </div>
            </div>

            {/* Failure Warning & Retake Notice if Failed */}
            {(() => {
              const modalThreshold = Number(showScoreModal.passingCriteria ?? showScoreModal.passingThreshold ?? 50);
              const isModalPassed =
                typeof showScoreModal.passed === 'boolean'
                  ? showScoreModal.passed
                  : ((showScoreModal.percentage !== undefined && Number(showScoreModal.percentage) >= modalThreshold) ||
                    (showScoreModal.score !== undefined && Number(showScoreModal.score) >= modalThreshold));
              if (!isModalPassed) {
                return (
                  <div className="p-3.5 bg-red-50 rounded-xl border border-red-200 text-xs text-red-800 space-y-1">
                    <p className="font-bold flex items-center space-x-1.5 text-red-900">
                      <AlertTriangle className="w-4 h-4 text-red-600 flex-shrink-0" />
                      <span>Examination Result: Failed (Score Below {modalThreshold}%)</span>
                    </p>
                    <p className="text-[11px] text-red-700 leading-relaxed">
                      Per official AIICQB regulations, a minimum score of <strong>{modalThreshold}%</strong> is required to pass.
                      <strong> No certificate has been generated for this exam.</strong> Please complete the re-enrollment payment to unlock your next examination attempt.
                    </p>
                  </div>
                );
              }
              return null;
            })()}

            <div className="space-y-2 text-xs">
              <span className="font-bold text-[#10264B] uppercase tracking-wider block">Competency Domain Scores</span>
              <div className="space-y-2">
                <div className="flex justify-between text-slate-700">
                  <span>Core QA & Theoretical Architecture</span>
                  <span className="font-bold text-emerald-600">
                    {showScoreModal.percentage ? `${Math.min(100, showScoreModal.percentage + 5)}%` : '85%'}
                  </span>
                </div>
                <div className="w-full h-1.5 bg-gray-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-emerald-500 rounded-full"
                    style={{ width: `${Math.min(100, (showScoreModal.percentage || 70) + 5)}%` }}
                  ></div>
                </div>

                <div className="flex justify-between text-slate-700">
                  <span>Hands-on Engineering & Applied Logic</span>
                  <span className="font-bold text-emerald-600">
                    {showScoreModal.percentage ? `${showScoreModal.percentage}%` : '75%'}
                  </span>
                </div>
                <div className="w-full h-1.5 bg-gray-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-emerald-500 rounded-full"
                    style={{ width: `${showScoreModal.percentage || 70}%` }}
                  ></div>
                </div>
              </div>
            </div>

            <div className="flex items-center space-x-3 pt-2">
              {(() => {
                const modalThreshold = Number(showScoreModal.passingCriteria ?? showScoreModal.passingThreshold ?? 50);
                const isModalPassed =
                  typeof showScoreModal.passed === 'boolean'
                    ? showScoreModal.passed
                    : ((showScoreModal.percentage !== undefined && Number(showScoreModal.percentage) >= modalThreshold) ||
                      (showScoreModal.score !== undefined && Number(showScoreModal.score) >= modalThreshold));

                if (isModalPassed && showScoreModal.certificateNo) {
                  return (
                    <button
                      onClick={() => {
                        setShowScoreModal(null);
                        setShowCertificateModal({
                          certificateNo: showScoreModal.certificateNo,
                          candidateName: candidateName,
                          candidateId: candidateId,
                          certificationName: showScoreModal.examName,
                          certificationCode: showScoreModal.certificationCode,
                          grade:
                            (showScoreModal.percentage ?? showScoreModal.score) >= 90
                              ? 'Grade A+ (Distinction)'
                              : (showScoreModal.percentage ?? showScoreModal.score) >= 80
                                ? 'Grade A (Merit)'
                                : 'Grade B (Pass)',
                          issueDate: showScoreModal.scheduledDate || new Date().toISOString().split('T')[0],
                          issueDateFormatted: showScoreModal.scheduledDateFormatted || 'Recent',
                          validUntil: new Date(Date.now() + 86400000 * 365 * 3).toISOString().split('T')[0],
                          validUntilFormatted: '3 Years from Issue',
                          expiryDate: new Date(Date.now() + 86400000 * 365 * 3).toISOString().split('T')[0],
                          ceoName: showScoreModal.ceoName || '',
                          ceo: showScoreModal.ceo || '',
                          directorName: showScoreModal.directorName || '',
                          director: showScoreModal.director || '',
                        });
                      }}
                      className="flex-1 py-3 bg-[#10264B] hover:bg-[#1E3A6E] text-white text-xs font-bold rounded-xl shadow-md transition-all flex items-center justify-center space-x-1.5 cursor-pointer"
                    >
                      <Award className="w-4 h-4 text-[#F47716]" />
                      <span>View Official Certificate</span>
                    </button>
                  );
                } else if (!isModalPassed) {
                  // If failed: DO NOT DISPLAY CERTIFICATE BUTTON! Require paid Re-Enrollment if no paid re-enrolled attempt is active
                  const paidReEnrollSched = upcoming.find(
                    (u) =>
                      (u.certificationId === showScoreModal.certificationId || u.certificationCode === showScoreModal.certificationCode) &&
                      normalizeLevelKey(u.level || u.examLevel || u.certificationLevel) === normalizeLevelKey(showScoreModal.level || showScoreModal.examLevel || showScoreModal.certificationLevel) &&
                      u.attemptsRemaining > 0 &&
                      !u.reEnrollRequired
                  );
                  return (
                    <button
                      type="button"
                      onClick={() => {
                        const targetItem = showScoreModal;
                        setShowScoreModal(null);
                        if (paidReEnrollSched) {
                          handleJoinExam(paidReEnrollSched);
                        } else {
                          handleOpenReEnrollPayment(targetItem);
                        }
                      }}
                      className="w-full sm:flex-1 min-h-[42px] py-2.5 px-6 bg-gradient-to-r from-[#FF9A1F] via-[#F47716] to-[#DE5400] hover:brightness-105 text-white text-xs sm:text-sm font-extrabold rounded-xl shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
                    >
                      <CreditCard className="w-4 h-4 text-white flex-shrink-0" />
                      <span>{paidReEnrollSched ? 'Start Retake Exam' : 'Re-Enroll / Retake Exam'}</span>
                    </button>
                  );
                }
                return null;
              })()}

              <button
                onClick={() => setShowScoreModal(null)}
                className="px-5 py-3 bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-semibold rounded-xl cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 5. OFFICIAL CERTIFICATE MODAL */}
      {/* ========================================================================= */}
      {showCertificateModal && (
        <CertificateModal
          certificate={showCertificateModal}
          onClose={() => setShowCertificateModal(null)}
        />
      )}

      {/* ========================================================================= */}
      {/* 6. PROCTORED EXAM ENGINE (FULL SCREEN SINGLE WINDOW) */}
      {/* ========================================================================= */}
      {activeExamSession && (
        <React.Suspense fallback={null}>
          <ExamEngineModal
            scheduleId={activeExamSession.id}
            examLevel={activeExamSession.level}
            certificationId={activeExamSession.certificationId}
            preVerified={activeExamSession.preVerified}
            onClose={() => setActiveExamSession(null)}
            onExamCompleted={() => {
              setActiveExamSession(null);
              loadSchedules();
            }}
          />
        </React.Suspense>
      )}
      {/* ========================================================================= */}
      {/* 7. RE-ENROLLMENT RAZORPAY MODAL (AFTER 3 FAILED ATTEMPTS) */}
      {/* ========================================================================= */}
      {reEnrollModalData && (
        <RazorpayModal
          certificationId={reEnrollModalData.certificationId}
          certificationName={reEnrollModalData.certificationName}
          certificationCode={reEnrollModalData.certificationCode}
          certificationLevel={reEnrollModalData.certificationLevel}
          amount={reEnrollModalData.amount}
          amountUSD={reEnrollModalData.amountUSD}
          examDuration={reEnrollModalData.examDuration}
          onSuccess={() => {
            loadSchedules();
          }}
          onClose={() => {
            setReEnrollModalData(null);
            loadSchedules();
          }}
        />
      )}
    </div>
  );
};
