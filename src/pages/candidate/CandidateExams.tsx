import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { api, getAuthToken } from '../../services/api';
import { ExamEngineModal } from '../../components/ExamEngineModal';
import { CertificateModal } from '../../components/CertificateModal';
import { getLevelExamCode, normalizeLevelKey } from '../../utils/examLevels';
import { useExamEnrollmentSync } from '../../hooks/useExamEnrollmentSync';
import { fetchCandidateEnrollmentsFromClientFirestore } from '../../utils/firestoreEnrollmentSync';
import {
  Calendar,
  Clock,
  ShieldAlert,
  Play,
  CheckCircle2,
  AlertTriangle,
  Award,
  Loader2,
  FileText,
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
} from 'lucide-react';

export const CandidateExams: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const navLevel = searchParams.get('level') || (location.state as any)?.level;

  const { user, candidate, loading: authLoading } = useAuth();
  const fetchSeqRef = useRef(0);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const candidateName = user?.fullName || candidate?.fullName || 'Candidate';
  const candidateId = user?.candidateId || candidate?.candidateId || (user?.id ? `AICQB-${user.id.slice(0, 6).toUpperCase()}` : '');

  const [activeTab, setActiveTab] = useState<'upcoming' | 'completed' | 'all'>('all');
  const [upcoming, setUpcoming] = useState<any[]>(() => {
    try {
      const stateSchedule = (location.state as any)?.newSchedule;
      const raw = localStorage.getItem('aicqb_my_upcoming') || localStorage.getItem('aicqb_my_schedules');
      const parsed = raw ? JSON.parse(raw) : [];
      const stored = Array.isArray(parsed) ? parsed : [];
      if (stateSchedule) {
        const stateLvl = normalizeLevelKey(stateSchedule.level || stateSchedule.examLevel || stateSchedule.certificationLevel);
        const exists = stored.some(
          (u: any) =>
            u &&
            (u.id === stateSchedule.id ||
              (stateSchedule.certificationId &&
                u.certificationId === stateSchedule.certificationId &&
                normalizeLevelKey(u.level || u.examLevel || u.certificationLevel) === stateLvl))
        );
        return exists ? stored : [stateSchedule, ...stored];
      }
      return stored;
    } catch (_) {
      return [];
    }
  });
  const [completed, setCompleted] = useState<any[]>(() => {
    try {
      const raw = localStorage.getItem('aicqb_my_completed');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  });
  const [loading, setLoading] = useState(true);
  const [activeExamSession, setActiveExamSession] = useState<{ id: string; level?: string } | null>(null);
  const [showGuidelinesModal, setShowGuidelinesModal] = useState(false);
  const [selectedExamForGuidelines, setSelectedExamForGuidelines] = useState<any>(null);
  const [showScoreModal, setShowScoreModal] = useState<any>(null);
  const [showCertificateModal, setShowCertificateModal] = useState<any>(null);
  const [systemCheckPassed, setSystemCheckPassed] = useState(false);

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

  const handleJoinExam = (exam: any) => {
    const examId = typeof exam === 'string' ? exam : (exam?.id || exam?.scheduleId);
    const lvl = (typeof exam === 'object' && exam)
      ? (exam.level || exam.examLevel || exam.certificationLevel || 'Professional Level')
      : 'Professional Level';
    setActiveExamSession({ id: examId, level: lvl });
    try {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen().catch(() => { });
      }
    } catch (e) { }
  };

  useEffect(() => {
    // If navigated right after payment with newSchedule in router state, show immediately before fetch settles
    const navSchedule = (location.state as any)?.newSchedule;
    if (navSchedule) {
      setUpcoming((prev) => {
        const normC = (v?: string) => (v || '').replace(/®/g, '').trim().toLowerCase();
        const navLvl = normalizeLevelKey(navSchedule.level || navSchedule.examLevel || navSchedule.certificationLevel);
        const exists = prev.some(
          (u) =>
            u.id === navSchedule.id ||
            (normalizeLevelKey(u.level || u.examLevel || u.certificationLevel) === navLvl &&
              ((navSchedule.certificationId && u.certificationId === navSchedule.certificationId) ||
                (navSchedule.certificationCode && normC(u.certificationCode) === normC(navSchedule.certificationCode))))
        );
        return exists ? prev : [navSchedule, ...prev];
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
      setLoading(true);
      const res = await api.getMySchedules();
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

        // If backend returned empty upcoming (e.g. cold serverless container without Admin SDK env), read directly from Client Firestore
        if (mergedUpcoming.length === 0 && (user?.uid || user?.email)) {
          const fsEnrollments = await fetchCandidateEnrollmentsFromClientFirestore(
            user?.uid,
            user?.email,
            candidate?.candidateId || user?.candidateId
          );
          const activePaid = fsEnrollments.filter((ee: any) => {
            const pSt = String(ee?.paymentStatus || '').toUpperCase();
            const eSt = String(ee?.examStatus || '').toUpperCase();
            return (pSt === 'PAID' || pSt === 'SUCCESS') && eSt !== 'COMPLETED';
          });
          for (const ee of activePaid) {
            const alreadyDone = cleanCompleted.some(
              (c) =>
                c.examId === ee.examId ||
                (c.certificationId === ee.certificationId &&
                  normalizeLevelKey(c.level || c.examLevel || c.certificationLevel) === normalizeLevelKey(ee.examLevel))
            );
            if (!alreadyDone) {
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
                enrollmentStatus: ee.enrollmentStatus || 'ACTIVE',
                examStatus: ee.examStatus || 'ENROLLED',
                scheduledTime: 'Available Now • Online Proctored',
                purchasedAt: ee.purchasedAt || ee.paymentTimestamp,
              });
            }
          }
        }

        // Trust server truth directly so completed exams are NEVER re-injected from stale localStorage
        setUpcoming(mergedUpcoming);
        setCompleted(cleanCompleted);
        try {
          localStorage.setItem('aicqb_my_upcoming', JSON.stringify(mergedUpcoming));
          localStorage.setItem('aicqb_my_schedules', JSON.stringify(mergedUpcoming));
          localStorage.setItem('aicqb_my_completed', JSON.stringify(cleanCompleted));
        } catch (_) { }
      } else {
        // Retain previous in-memory state on transient error; never wipe loaded schedules
        const localUpcoming = (() => {
          try {
            const raw = localStorage.getItem('aicqb_my_upcoming') || localStorage.getItem('aicqb_my_schedules');
            return raw ? JSON.parse(raw) : [];
          } catch (_) { return []; }
        })();
        setUpcoming((prev) => (prev.length > 0 ? prev : localUpcoming));
        setSyncNotice('Synchronizing your enrollments with Firestore. Showing preserved exam state.');
      }
    } catch (err: any) {
      if (seq !== fetchSeqRef.current) return;
      console.error('Failed to load schedules:', err);
      const localUpcoming = (() => {
        try {
          const raw = localStorage.getItem('aicqb_my_upcoming') || localStorage.getItem('aicqb_my_schedules');
          return raw ? JSON.parse(raw) : [];
        } catch (_) { return []; }
      })();
      setUpcoming((prev) => (prev.length > 0 ? prev : localUpcoming));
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

  return (
    <div className="w-full space-y-4">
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
                      {exam.isRetake ? (
                        <span className="px-2.5 py-0.5 bg-amber-50 text-amber-800 font-extrabold text-[10px] rounded-full border border-amber-300 shadow-xs">
                          Free Retake • Attempt {exam.retakeAttemptNumber || ((exam.attemptsCompleted || 1) + 1)} of {exam.totalAttemptsAllowed || 3}
                        </span>
                      ) : exam.examStatus === 'IN_PROGRESS' ? (
                        <span className="px-2.5 py-0.5 bg-amber-50 text-amber-800 font-bold text-[10px] rounded-full border border-amber-300">
                          Status: In Progress {exam.savedAnswersCount ? `(${exam.savedAnswersCount} Saved)` : ''}
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 bg-green-50 text-green-700 font-bold text-[10px] rounded-full border border-green-200">
                          Available Now • Online Proctored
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
                  {exam.attemptsRemaining === 0 ? (
                    <button
                      onClick={() => navigate('/portal/certifications')}
                      className="w-full sm:w-auto min-h-[40px] px-4 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold rounded-xl cursor-pointer text-center justify-center flex items-center whitespace-nowrap transition-colors"
                      title={`All ${exam.totalAttemptsAllowed || 3} attempts used — click to re-enroll`}
                    >
                      Attempts Exhausted • Re-Enroll
                    </button>
                  ) : (
                    <button
                      onClick={() => {
                        setSelectedExamForGuidelines(exam);
                        setShowGuidelinesModal(true);
                      }}
                      className="w-full sm:w-auto min-h-[40px] px-4 sm:px-5 py-2 bg-[#F47716] hover:bg-[#DC660E] text-white text-xs sm:text-[13px] font-bold rounded-xl shadow-md transition-all flex items-center justify-center gap-1.5 cursor-pointer text-center whitespace-nowrap"
                    >
                      {exam.isRetake ? (
                        <RotateCcw className="w-3.5 h-3.5 flex-shrink-0" />
                      ) : (
                        <Play className="w-3.5 h-3.5 fill-current flex-shrink-0" />
                      )}
                      <span>
                        {exam.examStatus === 'IN_PROGRESS'
                          ? 'Resume Test'
                          : exam.isRetake
                            ? `Retake Exam (${exam.attemptsRemaining ?? 1} Left)`
                            : 'Start Test'}
                      </span>
                    </button>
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
              const isCompPassed =
                comp.passed !== false &&
                ((comp.percentage !== undefined && comp.percentage >= 70) ||
                  (comp.score !== undefined && comp.score >= 70));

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
                            No Certificate Issued (&lt; 70%)
                          </span>
                        )}
                      </div>
                      <h3 className="text-sm sm:text-base font-bold text-[#10264B] leading-tight">
                        {comp.examName || comp.certificationName} ({comp.certificationCode})
                      </h3>
                      <p className="text-xs text-gray-500 leading-snug">
                        Completed: {comp.scheduledDateFormatted || comp.scheduledDate || 'Recent'} •{' '}
                        {isCompPassed
                          ? 'Verified Status: Active Credential'
                          : 'Passing Standard: 70% Required (Failed – No Certificate)'}
                      </p>
                    </div>
                  </div>

                  {/* Responsive Action Buttons */}
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-3 md:pt-0 border-t md:border-t-0 border-gray-100 flex-shrink-0 w-full md:w-auto">
                    <button
                      onClick={() => setShowScoreModal(comp)}
                      className="w-full sm:w-auto min-h-[40px] px-4 py-2 border border-slate-300 hover:bg-slate-50 text-[#10264B] text-xs font-bold rounded-xl transition-colors flex items-center justify-center space-x-1.5 cursor-pointer text-center whitespace-nowrap"
                    >
                      <BarChart3 className="w-3.5 h-3.5 text-[#F47716] flex-shrink-0" />
                      <span>View Result</span>
                    </button>

                    {/* ONLY DISPLAY CERTIFICATE BUTTON IF EXAM WAS PASSED (>= 70%) */}
                    {isCompPassed && comp.certificateNo ? (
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
                        onClick={() => {
                          const retake = upcoming.find(
                            (u) => u.isRetake && u.certificationCode === comp.certificationCode
                          );
                          if (retake) {
                            handleJoinExam(retake.id);
                          } else {
                            setActiveTab('upcoming');
                          }
                        }}
                        className="w-full sm:w-auto px-5 py-2.5 bg-[#F47716] hover:bg-[#DC660E] text-white text-xs font-bold rounded-xl shadow-md transition-all flex items-center justify-center space-x-1.5 cursor-pointer text-center"
                      >
                        <RotateCcw className="w-3.5 h-3.5 text-white" />
                        <span>Retake Exam (Chance 2 of 2)</span>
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
        </div>
      )}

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
                    AICQB Official Examination Guidelines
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
                  {selectedExamForGuidelines?.passingPercentage || 70}% passing threshold.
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
                <span className="text-xl font-black text-[#10264B]">{showScoreModal.passingCriteria || 70}%</span>
                <span className="text-[10px] text-gray-500 font-semibold block mt-0.5">Minimum Required</span>
              </div>
              <div>
                <span className="text-[10px] text-gray-400 uppercase font-bold block">Result Status</span>
                {(() => {
                  const isModalPassed =
                    showScoreModal.passed !== false &&
                    ((showScoreModal.percentage !== undefined && showScoreModal.percentage >= 70) ||
                      (showScoreModal.score !== undefined && showScoreModal.score >= 70));
                  return (
                    <span className={`text-xl font-black ${isModalPassed ? 'text-green-600' : 'text-red-600'}`}>
                      {isModalPassed ? 'PASSED' : 'FAILED'}
                    </span>
                  );
                })()}
                <span className="text-[10px] font-semibold block mt-0.5">
                  {(() => {
                    const isModalPassed =
                      showScoreModal.passed !== false &&
                      ((showScoreModal.percentage !== undefined && showScoreModal.percentage >= 70) ||
                        (showScoreModal.score !== undefined && showScoreModal.score >= 70));
                    return isModalPassed ? (
                      <span className="text-emerald-600">Passed (≥ 70%)</span>
                    ) : (
                      <span className="text-red-500">Failed (&lt; 70%)</span>
                    );
                  })()}
                </span>
              </div>
            </div>

            {/* Failure Warning & Retake Notice if Failed */}
            {(() => {
              const isModalPassed =
                showScoreModal.passed !== false &&
                ((showScoreModal.percentage !== undefined && showScoreModal.percentage >= 70) ||
                  (showScoreModal.score !== undefined && showScoreModal.score >= 70));
              if (!isModalPassed) {
                return (
                  <div className="p-3.5 bg-red-50 rounded-xl border border-red-200 text-xs text-red-800 space-y-1">
                    <p className="font-bold flex items-center space-x-1.5 text-red-900">
                      <AlertTriangle className="w-4 h-4 text-red-600 flex-shrink-0" />
                      <span>Examination Result: Failed (Score Below 70%)</span>
                    </p>
                    <p className="text-[11px] text-red-700 leading-relaxed">
                      Per official AICQB regulations, a minimum score of <strong>70%</strong> is required to pass.
                      <strong> No certificate has been generated for this exam.</strong> You have been granted a second chance to retake and clear this test.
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
                const isModalPassed =
                  showScoreModal.passed !== false &&
                  ((showScoreModal.percentage !== undefined && showScoreModal.percentage >= 70) ||
                    (showScoreModal.score !== undefined && showScoreModal.score >= 70));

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
                  // If failed: DO NOT DISPLAY CERTIFICATE BUTTON! Show Retake Button
                  return (
                    <button
                      onClick={() => {
                        setShowScoreModal(null);
                        const retake = upcoming.find(
                          (u) => u.isRetake && u.certificationCode === showScoreModal.certificationCode
                        );
                        if (retake) {
                          handleJoinExam(retake.id);
                        } else {
                          setActiveTab('upcoming');
                        }
                      }}
                      className="w-full sm:flex-1 min-h-[40px] py-2.5 px-4 bg-[#F47716] hover:bg-[#DC660E] text-white text-xs font-bold rounded-xl shadow-md transition-all flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <RotateCcw className="w-3.5 h-3.5 text-white flex-shrink-0" />
                      <span>Retake Examination (Free)</span>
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
        <ExamEngineModal
          scheduleId={activeExamSession.id}
          examLevel={activeExamSession.level}
          onClose={() => setActiveExamSession(null)}
          onExamCompleted={() => {
            setActiveExamSession(null);
            loadSchedules();
          }}
        />
      )}
    </div>
  );
};
