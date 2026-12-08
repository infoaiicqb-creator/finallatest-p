import React, { useState, useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { api, getAuthToken } from '../../services/api';
import { CertificateModal } from '../../components/CertificateModal';
import { Certificate, ExamSchedule } from '../../types';
import { getLevelExamCode, getScopedExamId, normalizeLevelKey } from '../../utils/examLevels';
import { useExamEnrollmentSync } from '../../hooks/useExamEnrollmentSync';
import { fetchCandidateEnrollmentsFromClientFirestore } from '../../utils/firestoreEnrollmentSync';
import {
  Award,
  CalendarCheck,
  FileCheck2,
  Coins,
  ChevronRight,
  ArrowRight,
  Download,
  Share2,
  CheckCircle2,
  ExternalLink,
  ShieldCheck,
  Clock,
  Sparkles,
  RotateCcw,
  User,
  MonitorPlay,
  ClipboardCheck,
  BarChart2,
  Users,
  Copy,
  Check,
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

export const CandidateDashboard: React.FC = () => {
  const { user, candidate, loading: authLoading, refreshUser } = useAuth();
  const fetchSeqRef = useRef(0);
  const navigate = useNavigate();

  const [activeCertificates, setActiveCertificates] = useState<Certificate[]>(() => safeReadArray<Certificate>('aicqb_my_certs'));
  const [upcomingExams, setUpcomingExams] = useState<ExamSchedule[]>(() => {
    const u = safeReadArray<ExamSchedule>('aicqb_my_upcoming');
    return u.length > 0 ? u : safeReadArray<ExamSchedule>('aicqb_my_schedules');
  });
  const [completedExams, setCompletedExams] = useState<any[]>(() => safeReadArray<any>('aicqb_my_completed'));
  const [enrolledCertIds, setEnrolledCertIds] = useState<string[]>(() => safeReadArray<string>('aicqb_enrolled_cert_ids'));
  const [examEnrollments, setExamEnrollments] = useState<any[]>(() => safeReadArray<any>('aicqb_exam_enrollments'));
  const [selectedCert, setSelectedCert] = useState<Certificate | null>(null);
  const [loading, setLoading] = useState(false);
  const [showReferModal, setShowReferModal] = useState(false);
  const [copiedReferral, setCopiedReferral] = useState(false);

  useEffect(() => {
    if (authLoading || !(user || getAuthToken())) return;
    loadDashboardData();
  }, [authLoading, user?.uid, user?.id, user?.candidateId]);

  useEffect(() => {
    const onEnrolled = (evt: any) => {
      const addedSchedule = evt?.detail?.schedule;
      const certId = evt?.detail?.certificationId;
      const certCode = evt?.detail?.certificationCode;
      const certLevel = evt?.detail?.certificationLevel || addedSchedule?.level || addedSchedule?.examLevel;
      const scopedId = evt?.detail?.examId || (certId && certLevel ? getScopedExamId(certId, certLevel) : certId);
      const scopedCode = certCode && certLevel ? getLevelExamCode(certCode, certLevel) : certCode;
      if (addedSchedule) {
        setUpcomingExams((prev) => {
          const normC = (v?: string) => (v || '').replace(/®/g, '').trim().toLowerCase();
          const addLvl = normalizeLevelKey(addedSchedule.level || addedSchedule.examLevel || addedSchedule.certificationLevel);
          const filtered = prev.filter((u: any) => {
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
      if (scopedId || scopedCode) {
        setEnrolledCertIds((prev) => Array.from(new Set([...prev, scopedId, scopedCode].filter(Boolean) as string[])));
      }
      if (evt?.detail?.examEnrollment) {
        const addedEe = evt.detail.examEnrollment;
        setExamEnrollments((prev) => {
          const filtered = prev.filter((e: any) => e && e.id !== addedEe.id && e.examId !== addedEe.examId);
          const next = [addedEe, ...filtered];
          try { localStorage.setItem('aicqb_exam_enrollments', JSON.stringify(next)); } catch (_) { }
          return next;
        });
      }
      loadDashboardData(addedSchedule);
    };

    const onCompleted = (evt: any) => {
      const cert = evt?.detail?.certificate;
      const cId = evt?.detail?.certificationId;
      const cCode = evt?.detail?.certificationCode;
      const cLevel = evt?.detail?.examLevel || cert?.credentialLevel || cert?.certificationLevel;
      const cLvlKey = normalizeLevelKey(cLevel);
      const scopedId = evt?.detail?.examId || (cId ? getScopedExamId(cId, cLvlKey) : undefined);
      const scopedCode = cCode ? getLevelExamCode(cCode, cLvlKey) : undefined;
      if (cert) {
        setActiveCertificates((prev) => {
          const exists = prev.some((c) => c.certificateNo === cert.certificateNo);
          return exists ? prev : [cert, ...prev];
        });
      }
      if (cId || cCode) {
        const normC = (v?: string) => (v || '').replace(/®/g, '').trim().toLowerCase();
        setUpcomingExams((prev) =>
          prev.filter((u: any) => {
            const uLvl = normalizeLevelKey(u.level || u.examLevel || u.certificationLevel);
            const sameCert =
              u.certificationId === cId || (cCode && normC(u.certificationCode) === normC(cCode));
            return !(sameCert && uLvl === cLvlKey);
          })
        );
        setEnrolledCertIds((prev) =>
          prev.filter((id) => id !== scopedId && (!scopedCode || normC(id) !== normC(scopedCode)))
        );
      }
      loadDashboardData();
    };

    window.addEventListener('aicqb:exam-enrolled', onEnrolled);
    window.addEventListener('aicqb:exam-completed', onCompleted);
    return () => {
      window.removeEventListener('aicqb:exam-enrolled', onEnrolled);
      window.removeEventListener('aicqb:exam-completed', onCompleted);
    };
  }, []);

  useExamEnrollmentSync(() => {
    if (!authLoading && (user || getAuthToken())) {
      loadDashboardData();
    }
  }, authLoading ? undefined : (user?.uid || user?.id));

  const loadDashboardData = async (optimisticSchedule?: any) => {
    if (authLoading || !(user || getAuthToken())) return;
    const seq = ++fetchSeqRef.current;
    try {
      const [certRes, examRes, statusRes] = await Promise.all([
        api.getMyCertificates().catch(() => ({ success: false, certificates: [] })),
        api.getMySchedules().catch(() => ({ success: false, upcoming: [], completed: [] })),
        api.getCandidateCertificationStatus().catch(() => ({ success: false, enrolledCertIds: [], completedCertIds: [], enrollments: [] })),
      ]);

      if (seq !== fetchSeqRef.current) return;

      if (certRes?.success && Array.isArray(certRes.certificates)) {
        setActiveCertificates(certRes.certificates);
        try { localStorage.setItem('aicqb_my_certs', JSON.stringify(certRes.certificates)); } catch (_) { }
      }

      const serverEe = Array.isArray((statusRes as any)?.examEnrollments) ? (statusRes as any).examEnrollments : [];
      let mergedEe: any[] = [...serverEe];

      // Always merge direct Firestore examEnrollments by candidateUid/email so all paid exams reflect immediately
      if (user?.uid || user?.email) {
        const fsEe = await fetchCandidateEnrollmentsFromClientFirestore(
          user?.uid,
          user?.email,
          candidate?.candidateId || user?.candidateId
        );
        if (seq !== fetchSeqRef.current) return;
        const mapByExam = new Map<string, any>();
        for (const ee of [...mergedEe, ...fsEe]) {
          if (!ee) continue;
          const k = ee.examId || `${ee.certificationId || ee.certificationCode}__${normalizeLevelKey(ee.examLevel || ee.certificationLevel)}`;
          const prev = mapByExam.get(k);
          const isPrevPaid = String(prev?.paymentStatus || '').toUpperCase() === 'PAID';
          const isCurrPaid = String(ee?.paymentStatus || '').toUpperCase() === 'PAID';
          if (!prev || (!isPrevPaid && isCurrPaid) || String(ee?.examStatus || '').toUpperCase() === 'COMPLETED') {
            mapByExam.set(k, ee);
          }
        }
        mergedEe = Array.from(mapByExam.values());
      }

      const isExcludedStatus = (rec: any) => {
        const tokens = [rec?.status, rec?.paymentStatus, rec?.payment_status, rec?.enrollmentStatus, rec?.examStatus]
          .filter(Boolean)
          .map((v) => String(v).toUpperCase());
        return tokens.some((t) =>
          ['FAILED', 'PAYMENT_FAILED', 'PENDING', 'PAYMENT_PENDING', 'CANCELLED', 'CANCELED', 'REFUNDED', 'REVOKED', 'REJECTED', 'EXHAUSTED'].includes(t)
        );
      };

      const eligibleActiveEe = mergedEe.filter((ee) => {
        const paySt = String(ee?.paymentStatus || '').toUpperCase();
        const enrSt = String(ee?.enrollmentStatus || '').toUpperCase();
        const exSt = String(ee?.examStatus || '').toUpperCase();
        if (exSt === 'COMPLETED' || isExcludedStatus(ee)) return false;
        return paySt === 'PAID' || ['ACTIVE', 'ENROLLED'].includes(enrSt) || ['PAID', 'ENROLLED', 'IN_PROGRESS'].includes(exSt);
      });

      const completedEeList = mergedEe.filter((ee) => String(ee?.examStatus || '').toUpperCase() === 'COMPLETED');

      if (mergedEe.length > 0 || statusRes?.success) {
        setExamEnrollments(mergedEe);
        try { localStorage.setItem('aicqb_exam_enrollments', JSON.stringify(mergedEe)); } catch (_) { }
      }

      if (statusRes?.success || mergedEe.length > 0) {
        const freshCompleted = Array.from(
          new Set([
            ...(Array.isArray(statusRes?.completedCertIds) ? statusRes.completedCertIds : []),
            ...completedEeList.map((e) => e.examId).filter(Boolean),
          ])
        );
        const freshEnrolled = Array.from(
          new Set([
            ...(Array.isArray(statusRes?.enrolledCertIds) ? statusRes.enrolledCertIds : []),
            ...eligibleActiveEe.map((e) => e.examId).filter(Boolean),
          ])
        ).filter((id: string) => !freshCompleted.includes(id));
        setEnrolledCertIds(freshEnrolled);
        try {
          localStorage.setItem('aicqb_enrolled_cert_ids', JSON.stringify(freshEnrolled));
          localStorage.setItem('aicqb_completed_cert_ids', JSON.stringify(freshCompleted));
          if (Array.isArray(statusRes?.enrollments)) {
            localStorage.setItem('aicqb_my_enrollments', JSON.stringify(statusRes.enrollments));
          }
        } catch (_) { }
      }

      const localUpcoming = (() => {
        const u = safeReadArray<ExamSchedule>('aicqb_my_upcoming');
        return u.length > 0 ? u : safeReadArray<ExamSchedule>('aicqb_my_schedules');
      })();

      if (examRes?.success || eligibleActiveEe.length > 0 || completedEeList.length > 0) {
        const freshUpcoming = Array.isArray(examRes?.upcoming) ? [...examRes.upcoming] : [];
        const freshCompleted = Array.isArray((examRes as any)?.completed) ? [...(examRes as any).completed] : [];

        // Project every eligible paid Firestore examEnrollment missing from upcoming so count matches ALL paid exams
        const normC = (v?: string) => (v || '').replace(/®/g, '').trim().toLowerCase();
        for (const ee of eligibleActiveEe) {
          const eeLvl = normalizeLevelKey(ee.examLevel || ee.certificationLevel);
          const alreadyDone = freshCompleted.some(
            (c: any) =>
              c.examId === ee.examId ||
              (normalizeLevelKey(c.level || c.examLevel || c.certificationLevel || c.credentialLevel) === eeLvl &&
                ((ee.certificationId && c.certificationId === ee.certificationId) ||
                  (ee.certificationCode && normC(c.certificationCode) === normC(ee.certificationCode))))
          );
          const alreadyInUpcoming = freshUpcoming.some(
            (u: any) =>
              u.examId === ee.examId ||
              (normalizeLevelKey(u.level || u.examLevel || u.certificationLevel) === eeLvl &&
                ((ee.certificationId && u.certificationId === ee.certificationId) ||
                  (ee.certificationCode && normC(u.certificationCode) === normC(ee.certificationCode))))
          );
          if (!alreadyDone && !alreadyInUpcoming) {
            freshUpcoming.push({
              id: ee.scheduleId || `sch_${ee.id}`,
              scheduleId: ee.scheduleId || `sch_${ee.id}`,
              enrollmentId: ee.enrollmentId || ee.id,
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
            } as any);
          }
        }

        if (optimisticSchedule) {
          const optLvl = normalizeLevelKey(optimisticSchedule.level || optimisticSchedule.examLevel || optimisticSchedule.certificationLevel);
          const alreadyUp = freshUpcoming.some(
            (u: any) =>
              u.id === optimisticSchedule.id ||
              (normalizeLevelKey(u.level || u.examLevel || u.certificationLevel) === optLvl &&
                ((optimisticSchedule.certificationId && u.certificationId === optimisticSchedule.certificationId) ||
                  (optimisticSchedule.certificationCode && normC(u.certificationCode) === normC(optimisticSchedule.certificationCode))))
          );
          const alreadyDone = freshCompleted.some(
            (c: any) =>
              normalizeLevelKey(c.level || c.examLevel || c.certificationLevel || c.credentialLevel) === optLvl &&
              ((optimisticSchedule.certificationId && c.certificationId === optimisticSchedule.certificationId) ||
                (optimisticSchedule.certificationCode && normC(c.certificationCode) === normC(optimisticSchedule.certificationCode)))
          );
          if (!alreadyUp && !alreadyDone) {
            freshUpcoming.unshift(optimisticSchedule);
          }
        }
        setUpcomingExams(freshUpcoming);
        setCompletedExams(freshCompleted);
        try {
          localStorage.setItem('aicqb_my_upcoming', JSON.stringify(freshUpcoming));
          localStorage.setItem('aicqb_my_schedules', JSON.stringify(freshUpcoming));
          localStorage.setItem('aicqb_my_completed', JSON.stringify(freshCompleted));
        } catch (_) { }
      } else if (localUpcoming.length > 0) {
        setUpcomingExams(localUpcoming);
      }
      refreshUser().catch(() => { });
    } catch (err) {
      console.error('Failed to load candidate dashboard:', err);
    } finally {
      if (seq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  };

  const displayName = user?.fullName || candidate?.fullName || 'Candidate';
  const candidateId = user?.candidateId || candidate?.candidateId || '';
  const rewardPoints = candidate?.rewardPoints ?? 0;
  const activeEnrollmentsCount = (() => {
    const enrs = safeReadArray<any>('aicqb_my_enrollments');
    const keys = new Set<string>();
    const makeScopedKey = (cId?: string, cCode?: string, lvl?: string) => {
      const base = cId || (cCode || '').replace(/®/g, '').trim().toLowerCase();
      return base ? `${base}__${normalizeLevelKey(lvl)}` : '';
    };
    const isExcluded = (rec: any) => {
      const tokens = [rec?.status, rec?.paymentStatus, rec?.enrollmentStatus, rec?.examStatus]
        .filter(Boolean)
        .map((v) => String(v).toUpperCase());
      return tokens.some((t) =>
        ['FAILED', 'PAYMENT_FAILED', 'PENDING', 'PAYMENT_PENDING', 'CANCELLED', 'CANCELED', 'REFUNDED', 'REVOKED', 'EXHAUSTED', 'REJECTED'].includes(t)
      );
    };
    const compSet = new Set(
      activeCertificates
        .map((c: any) => makeScopedKey(c.certificationId, c.certificationCode, c.credentialLevel || c.certificationLevel))
        .filter(Boolean)
    );
    completedExams.forEach((c: any) => {
      const k = makeScopedKey(c.certificationId, c.certificationCode, c.level || c.examLevel || c.certificationLevel || c.credentialLevel);
      if (k) compSet.add(k);
    });
    examEnrollments.forEach((ee: any) => {
      if (String(ee?.examStatus || '').toUpperCase() === 'COMPLETED' || isExcluded(ee)) return;
      const paySt = String(ee?.paymentStatus || '').toUpperCase();
      const enrSt = String(ee?.enrollmentStatus || '').toUpperCase();
      if (paySt !== 'PAID' && !['ACTIVE', 'ENROLLED'].includes(enrSt)) return;
      const sKey = makeScopedKey(ee?.certificationId, ee?.certificationCode, ee?.examLevel || ee?.certificationLevel);
      if (sKey && !compSet.has(sKey)) keys.add(sKey);
    });
    enrs.forEach((e: any) => {
      if (isExcluded(e) || String(e?.status || '').toLowerCase() === 'completed') return;
      const sKey = makeScopedKey(e?.certificationId, e?.certificationCode, e?.certificationLevel || e?.examLevel || e?.levelName);
      if (sKey && !compSet.has(sKey)) keys.add(sKey);
    });
    upcomingExams.forEach((u: any) => {
      const sKey = makeScopedKey(u?.certificationId, u?.certificationCode, u?.level || u?.examLevel || u?.certificationLevel);
      if (sKey && !compSet.has(sKey)) keys.add(sKey);
    });
    return keys.size;
  })();
  const completedExamKeysCount = (() => {
    const keys = new Set<string>();
    const makeKey = (cId?: string, cCode?: string, lvl?: string) => {
      const base = cId || (cCode || '').replace(/®/g, '').trim().toLowerCase();
      return base ? `${base}__${normalizeLevelKey(lvl)}` : '';
    };
    completedExams.forEach((c: any) => {
      const k = makeKey(c.certificationId, c.certificationCode, c.level || c.examLevel || c.certificationLevel || c.credentialLevel);
      if (k) keys.add(k);
    });
    examEnrollments.forEach((ee: any) => {
      if (String(ee?.examStatus || '').toUpperCase() === 'COMPLETED') {
        const k = makeKey(ee.certificationId, ee.certificationCode, ee.examLevel || ee.certificationLevel);
        if (k) keys.add(k);
      }
    });
    return Math.max(completedExams.length, keys.size);
  })();
  const activeCertsCount = Math.max(upcomingExams.length, activeEnrollmentsCount);
  const upcomingCount = upcomingExams.length;
  const completedExamsCount = Math.max(completedExamKeysCount, activeCertificates.length);
  const earnedCertsCount = activeCertificates.length;

  const totalTracked = activeCertsCount + completedExamsCount;
  const progressPercent = totalTracked > 0 ? Math.min(100, Math.round((completedExamsCount / totalTracked) * 100)) : 0;

  return (
    <div>
      {/* ============================================================ */}
      {/* MOBILE SCREEN LAYOUT (< md) - EXACT MATCH FOR USER REFERENCE */}
      {/* ============================================================ */}
      <div className="md:hidden space-y-4 relative w-full overflow-y-auto">
        {/* Candidate Profile Welcome Card with Background Image */}
        <div
          className="rounded-2xl p-4 border border-orange-100/80 shadow-[0_4px_18px_rgba(0,0,0,0.04)] flex items-center space-x-3.5 bg-cover bg-right relative overflow-hidden"
          style={{ backgroundImage: `url('/candidate-welcome-bg.jpg')` }}
        >
          <div className="w-12 h-12 rounded-full bg-[#10264B] flex items-center justify-center text-white flex-shrink-0 shadow-md ring-2 ring-white/90 overflow-hidden z-10">
            {candidate?.photoUrl || user?.photoUrl ? (
              <img src={candidate?.photoUrl || user?.photoUrl} alt="Avatar" className="w-full h-full object-cover" />
            ) : (
              <User className="w-6 h-6 text-slate-200" />
            )}
          </div>
          <div className="z-10">
            <h2 className="text-[17px] font-bold text-[#10264B] leading-tight">
              Hello, {displayName}
            </h2>
            <p className="text-xs text-gray-600 font-medium mt-0.5">
              Candidate Portal
            </p>
          </div>
        </div>

        {/* Mobile Live Dynamic Counters (All Paid Enrollments Reflected) */}
        <div className="grid grid-cols-2 gap-2.5">
          <div className="bg-white rounded-xl p-3 border border-gray-100 shadow-2xs flex items-center justify-between">
            <div>
              <p className="text-lg font-black text-[#10264B] leading-none">{activeCertsCount}</p>
              <p className="text-[10px] font-semibold text-gray-500 mt-1">Active Certifications</p>
            </div>
            <Award className="w-4 h-4 text-[#F47716]" />
          </div>
          <div className="bg-white rounded-xl p-3 border border-gray-100 shadow-2xs flex items-center justify-between">
            <div>
              <p className="text-lg font-black text-[#10264B] leading-none">{upcomingCount}</p>
              <p className="text-[10px] font-semibold text-gray-500 mt-1">Upcoming Exams</p>
            </div>
            <CalendarCheck className="w-4 h-4 text-[#10264B]" />
          </div>
          <div className="bg-white rounded-xl p-3 border border-gray-100 shadow-2xs flex items-center justify-between">
            <div>
              <p className="text-lg font-black text-[#10264B] leading-none">{completedExamsCount}</p>
              <p className="text-[10px] font-semibold text-gray-500 mt-1">Completed Exams</p>
            </div>
            <ClipboardCheck className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="bg-white rounded-xl p-3 border border-gray-100 shadow-2xs flex items-center justify-between">
            <div>
              <p className="text-lg font-black text-[#10264B] leading-none">{earnedCertsCount}</p>
              <p className="text-[10px] font-semibold text-gray-500 mt-1">Certificates Earned</p>
            </div>
            <FileCheck2 className="w-4 h-4 text-green-600" />
          </div>
        </div>

        {/* 6 Quick Action Grid Cards (2 columns x 3 rows) matching Screenshot */}
        <div className="grid grid-cols-2 gap-3.5 sm:gap-4">
          {/* Card 1: My Certifications */}
          <Link
            to="/portal/certifications"
            className="bg-white rounded-2xl p-5 border border-gray-100/70 shadow-[0_4px_18px_rgba(0,0,0,0.04)] hover:shadow-md active:scale-[0.98] transition-all flex flex-col items-center justify-center text-center space-y-3 min-h-[125px]"
          >
            <div className="w-10 h-10 flex items-center justify-center">
              <svg viewBox="0 0 24 24" className="w-9 h-9 text-[#F47716]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="8" r="6" />
                <polygon points="12 5.5 13.2 7.8 15.5 8.2 13.8 9.8 14.2 12.1 12 11 9.8 12.1 10.2 9.8 8.5 8.2 10.8 7.8 12 5.5" fill="#F47716" stroke="none" />
                <path d="M8.21 13.89L7 22l5-3 5 3-1.21-8.11" />
              </svg>
            </div>
            <span className="text-[13px] font-bold text-[#10264B] leading-tight">
              My Certifications
            </span>
          </Link>

          {/* Card 2: Enroll Exam */}
          <Link
            to="/portal/certifications"
            className="bg-white rounded-2xl p-5 border border-gray-100/70 shadow-[0_4px_18px_rgba(0,0,0,0.04)] hover:shadow-md active:scale-[0.98] transition-all flex flex-col items-center justify-center text-center space-y-3 min-h-[125px]"
          >
            <div className="w-10 h-10 flex items-center justify-center">
              <svg viewBox="0 0 24 24" className="w-9 h-9 text-[#F47716]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="4" width="18" height="12" rx="2" />
                <polygon points="10 7 15 10 10 13 10 7" fill="#F47716" stroke="none" />
                <path d="M2 20h20" />
              </svg>
            </div>
            <span className="text-[13px] font-bold text-[#10264B] leading-tight">
              Enroll Exam
            </span>
          </Link>

          {/* Card 3: My Exams */}
          <Link
            to="/portal/exams"
            className="bg-white rounded-2xl p-5 border border-gray-100/70 shadow-[0_4px_18px_rgba(0,0,0,0.04)] hover:shadow-md active:scale-[0.98] transition-all flex flex-col items-center justify-center text-center space-y-3 min-h-[125px]"
          >
            <div className="w-10 h-10 flex items-center justify-center">
              <svg viewBox="0 0 24 24" className="w-9 h-9 text-[#F47716]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <rect x="5" y="4" width="14" height="17" rx="2" />
                <path d="M9 2h6a1 1 0 0 1 1 1v2H8V3a1 1 0 0 1 1-1z" />
                <path d="M9 10h6" />
                <path d="M9 14h6" />
                <path d="M9 18h4" />
              </svg>
            </div>
            <span className="text-[13px] font-bold text-[#10264B] leading-tight">
              My Exams
            </span>
          </Link>

          {/* Card 4: Certificates */}
          <Link
            to="/portal/certificates"
            className="bg-white rounded-2xl p-5 border border-gray-100/70 shadow-[0_4px_18px_rgba(0,0,0,0.04)] hover:shadow-md active:scale-[0.98] transition-all flex flex-col items-center justify-center text-center space-y-3 min-h-[125px]"
          >
            <div className="w-10 h-10 flex items-center justify-center">
              <svg viewBox="0 0 24 24" className="w-9 h-9 text-[#F47716]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
                <circle cx="16" cy="16" r="2.8" />
                <path d="M14.5 18.5L14 22l2.5-1.5L19 22l-.5-3.5" />
                <path d="M8 11h4" />
                <path d="M8 15h3" />
              </svg>
            </div>
            <span className="text-[13px] font-bold text-[#10264B] leading-tight">
              Certificates
            </span>
          </Link>

          {/* Card 5: Verification */}
          <Link
            to="/portal/verification"
            className="bg-white rounded-2xl p-5 border border-gray-100/70 shadow-[0_4px_18px_rgba(0,0,0,0.04)] hover:shadow-md active:scale-[0.98] transition-all flex flex-col items-center justify-center text-center space-y-3 min-h-[125px]"
          >
            <div className="w-10 h-10 flex items-center justify-center">
              <svg viewBox="0 0 24 24" className="w-9 h-9 text-[#F47716]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                <polyline points="9 12 11 14 15 10" />
              </svg>
            </div>
            <span className="text-[13px] font-bold text-[#10264B] leading-tight">
              Verification
            </span>
          </Link>

          {/* Card 6: Refer & Earn */}
          <button
            onClick={() => setShowReferModal(true)}
            className="bg-white rounded-2xl p-5 border border-gray-100/70 shadow-[0_4px_18px_rgba(0,0,0,0.04)] hover:shadow-md active:scale-[0.98] transition-all flex flex-col items-center justify-center text-center space-y-3 min-h-[125px] cursor-pointer"
          >
            <div className="w-10 h-10 flex items-center justify-center">
              <svg viewBox="0 0 24 24" className="w-9 h-9 text-[#F47716]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="9" cy="7" r="4" />
                <path d="M2 21v-2a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v2" />
                <circle cx="19" cy="8" r="2.5" />
                <path d="M19 14v4" />
                <path d="M17 16h4" />
              </svg>
            </div>
            <span className="text-[13px] font-bold text-[#10264B] leading-tight">
              Refer &amp; Earn
            </span>
          </button>
        </div>

        {/* Your Progress Card matching Screenshot */}
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-100/70 shadow-[0_4px_18px_rgba(0,0,0,0.04)] space-y-3.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-2">
              <BarChart2 className="w-5 h-5 text-[#F47716]" />
              <span className="text-[15px] font-bold text-[#10264B]">Your Progress</span>
            </div>
            <span className="text-xs font-medium text-gray-500">
              {earnedCertsCount} of {totalTracked} Certifications Completed
            </span>
          </div>

          <div className="flex items-center space-x-3.5">
            <div className="flex-1 bg-gray-200/80 rounded-full h-3 overflow-hidden">
              <div
                className="bg-[#F47716] h-full rounded-full transition-all duration-500"
                style={{ width: `${Math.max(progressPercent, 12)}%` }}
              />
            </div>
            <span className="text-xs font-bold text-gray-700 w-9 text-right">
              {progressPercent}%
            </span>
          </div>
        </div>
      </div>

      {/* ============================================================ */}
      {/* DESKTOP SCREEN LAYOUT (>= md) - FULL POWER USER DASHBOARD     */}
      {/* ============================================================ */}
      <div className="hidden md:block space-y-6">
        {/* Welcome Banner with Uploaded Background */}
        <div
          className="rounded-2xl p-6 sm:p-7 border border-orange-100/70 shadow-sm bg-cover bg-right bg-no-repeat relative overflow-hidden flex items-center justify-between"
          style={{ backgroundImage: `url('/candidate-welcome-bg.jpg')` }}
        >
          <div className="space-y-1 z-10 max-w-xl">
            <h1 className="text-xl sm:text-2xl font-black text-[#10264B] tracking-tight">
              Welcome Back, {displayName}
            </h1>
            <p className="text-xs text-gray-600 font-medium">
              Manage your certifications, exams, learning and certificates in one place.
            </p>
          </div>
        </div>

        {/* Top Stat Cards: All Dynamic Firestore Counters */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
          {/* Stat 1 */}
          <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm flex items-center justify-between">
            <div>
              <p className="text-2xl font-black text-[#10264B]" data-testid="dash-active-certs">{activeCertsCount}</p>
              <p className="text-[11px] font-medium text-gray-500 leading-tight mt-0.5">Active Certifications</p>
            </div>
            <div className="w-10 h-10 rounded-lg bg-orange-50 text-[#F47716] flex items-center justify-center flex-shrink-0">
              <Award className="w-5 h-5" />
            </div>
          </div>

          {/* Stat 2 */}
          <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm flex items-center justify-between">
            <div>
              <p className="text-2xl font-black text-[#10264B]" data-testid="dash-upcoming-exams">{upcomingCount}</p>
              <p className="text-[11px] font-medium text-gray-500 leading-tight mt-0.5">Upcoming Exams</p>
            </div>
            <div className="w-10 h-10 rounded-lg bg-blue-50 text-[#10264B] flex items-center justify-center flex-shrink-0">
              <CalendarCheck className="w-5 h-5" />
            </div>
          </div>

          {/* Stat 3 */}
          <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm flex items-center justify-between">
            <div>
              <p className="text-2xl font-black text-[#10264B]" data-testid="dash-completed-exams">{completedExamsCount}</p>
              <p className="text-[11px] font-medium text-gray-500 leading-tight mt-0.5">Completed Exams</p>
            </div>
            <div className="w-10 h-10 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center flex-shrink-0">
              <ClipboardCheck className="w-5 h-5" />
            </div>
          </div>

          {/* Stat 4 */}
          <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm flex items-center justify-between">
            <div>
              <p className="text-2xl font-black text-[#10264B]" data-testid="dash-earned-certs">{earnedCertsCount}</p>
              <p className="text-[11px] font-medium text-gray-500 leading-tight mt-0.5">Certificates Earned</p>
            </div>
            <div className="w-10 h-10 rounded-lg bg-green-50 text-green-600 flex items-center justify-center flex-shrink-0">
              <FileCheck2 className="w-5 h-5" />
            </div>
          </div>

          {/* Stat 5 */}
          <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm flex items-center justify-between">
            <div>
              <p className="text-2xl font-black text-[#10264B]">{rewardPoints}</p>
              <p className="text-[11px] font-medium text-gray-500 leading-tight mt-0.5">Reward Points</p>
            </div>
            <div className="w-10 h-10 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center flex-shrink-0">
              <Coins className="w-5 h-5" />
            </div>
          </div>
        </div>

        {/* Middle Row: Progress and Upcoming Exam (Dynamic for New & Existing Candidates) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Progress Card */}
          <div className="lg:col-span-7 bg-white rounded-2xl border border-gray-200 p-6 shadow-sm space-y-5">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm text-[#10264B] flex items-center space-x-2">
                <Award className="w-4 h-4 text-[#F47716]" />
                <span>My Certification Progress</span>
              </h3>
              {upcomingExams.length > 0 && (
                <span className="text-[11px] text-[#F47716] font-bold">
                  {upcomingExams.length} Active {upcomingExams.length === 1 ? 'Exam' : 'Exams'}
                </span>
              )}
            </div>

            {upcomingExams.length > 0 ? (
              <div className="flex flex-col sm:flex-row items-center gap-6">
                {/* Circular Progress Badge */}
                <div className="relative w-28 h-28 flex items-center justify-center flex-shrink-0">
                  {(() => {
                    const totalTracked = Math.max(1, upcomingExams.length + activeCertificates.length);
                    const readinessPct = Math.min(100, Math.round((activeCertificates.length / totalTracked) * 100));
                    return (
                      <>
                        <svg className="w-full h-full transform -rotate-90" viewBox="0 0 36 36">
                          <path
                            className="text-gray-100"
                            strokeWidth="3.5"
                            stroke="currentColor"
                            fill="none"
                            d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                          />
                          <path
                            className="text-[#F47716]"
                            strokeDasharray={`${readinessPct}, 100`}
                            strokeWidth="3.5"
                            strokeLinecap="round"
                            stroke="currentColor"
                            fill="none"
                            d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                          />
                        </svg>
                        <div className="absolute text-center">
                          <span className="text-xl font-black text-[#10264B] block leading-none">{readinessPct}%</span>
                          <span className="text-[9px] text-gray-400 font-semibold uppercase">Completed</span>
                        </div>
                      </>
                    );
                  })()}
                </div>

                {/* Details & Stage Steps */}
                <div className="space-y-4 flex-1">
                  <div>
                    <h4 className="text-sm font-bold text-[#10264B]">
                      {upcomingExams.length > 1
                        ? `${upcomingExams.length} Paid Exams Enrolled & Ready`
                        : upcomingExams[0]?.examName}
                    </h4>
                    <p className="text-xs text-gray-500 font-mono">
                      {upcomingExams.map((u) => u.examCode || u.certificationCode).filter(Boolean).join(' • ')}
                    </p>
                  </div>

                  {/* Progress Milestones */}
                  <div className="grid grid-cols-4 gap-1 text-center text-[10px] font-semibold text-gray-600">
                    <div className="space-y-1">
                      <div className="w-full h-1.5 bg-[#F47716] rounded-full"></div>
                      <span className="text-[#F47716]">Enrolled</span>
                    </div>
                    <div className="space-y-1">
                      <div className="w-full h-1.5 bg-[#F47716] rounded-full"></div>
                      <span className="text-[#F47716]">Preparation</span>
                    </div>
                    <div className="space-y-1">
                      <div className="w-full h-1.5 bg-orange-300 rounded-full"></div>
                      <span className="text-gray-700">Exam Ready</span>
                    </div>
                    <div className="space-y-1">
                      <div className="w-full h-1.5 bg-gray-200 rounded-full"></div>
                      <span className="text-gray-400">Certification</span>
                    </div>
                  </div>

                  <div className="pt-1">
                    <Link
                      to="/portal/exams"
                      className="inline-flex items-center space-x-1.5 px-4 py-2 bg-[#F47716] hover:bg-[#DC660E] text-white text-xs font-bold rounded-lg shadow-sm transition-all"
                    >
                      <span>View Exam Details</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>
                </div>
              </div>
            ) : completedExams.length > 0 ? (
              <div className="flex flex-col sm:flex-row items-center gap-6">
                <div className="relative w-28 h-28 flex items-center justify-center flex-shrink-0">
                  <svg className="w-full h-full transform -rotate-90" viewBox="0 0 36 36">
                    <path
                      className="text-emerald-100"
                      strokeWidth="3.5"
                      stroke="currentColor"
                      fill="none"
                      d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                    />
                    <path
                      className="text-emerald-500"
                      strokeDasharray="100, 100"
                      strokeWidth="3.5"
                      strokeLinecap="round"
                      stroke="currentColor"
                      fill="none"
                      d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                    />
                  </svg>
                  <div className="absolute text-center">
                    <span className="text-xl font-black text-emerald-700 block leading-none">100%</span>
                    <span className="text-[9px] text-emerald-600 font-bold uppercase">Completed</span>
                  </div>
                </div>
                <div className="space-y-3 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center space-x-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-600 text-white">
                      <CheckCircle2 className="w-3 h-3" />
                      <span>Done • Exam Completed</span>
                    </span>
                    <span className="text-xs font-bold text-emerald-700">
                      Score: {completedExams[0]?.percentage ?? completedExams[0]?.score ?? 100}%
                    </span>
                  </div>
                  <div>
                    <h4 className="text-sm font-bold text-[#10264B]">{completedExams[0]?.examName}</h4>
                    <p className="text-xs text-gray-500 font-mono">({completedExams[0]?.certificationCode})</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Link
                      to="/portal/exams"
                      className="inline-flex items-center space-x-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg shadow-sm transition-all"
                    >
                      <span>View Completed Exams</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </Link>
                    <Link
                      to="/portal/certificates"
                      className="inline-flex items-center space-x-1.5 px-4 py-2 bg-[#10264B] hover:bg-[#1E3A6E] text-white text-xs font-bold rounded-lg shadow-sm transition-all"
                    >
                      <span>My Certificates</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>
                </div>
              </div>
            ) : (
              <div className="py-8 text-center space-y-3">
                <Award className="w-10 h-10 text-gray-300 mx-auto" />
                <p className="text-xs font-bold text-[#10264B]">No Active Certification In Progress</p>
                <p className="text-xs text-gray-400 max-w-sm mx-auto">
                  Explore the AICQB certification catalog and enroll in high-demand international programs to start your certification journey.
                </p>
                <Link
                  to="/portal/certifications"
                  className="inline-flex items-center space-x-1 px-4 py-2 bg-[#F47716] hover:bg-[#DC660E] text-white text-xs font-bold rounded-lg shadow-sm"
                >
                  <span>Browse Certifications</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            )}
          </div>

          {/* Right Upcoming Exam & Retake Card */}
          <div className="lg:col-span-5 bg-white rounded-2xl border border-gray-200 p-6 shadow-sm flex flex-col justify-between space-y-4">
            <div className="space-y-4">
              <div className="flex items-center justify-between border-b border-gray-100 pb-3">
                <h3 className="font-bold text-sm text-[#10264B] flex items-center space-x-2">
                  <CalendarCheck className="w-4 h-4 text-[#F47716]" />
                  <span>Upcoming Examinations ({upcomingExams.length})</span>
                </h3>
                <span className={`px-2.5 py-0.5 text-xs font-bold rounded-full ${upcomingExams.length > 0 ? 'bg-green-50 text-green-700' : 'bg-slate-100 text-slate-500'}`}>
                  {upcomingExams.length > 0 ? `${upcomingExams.length} Paid & Active` : 'None'}
                </span>
              </div>

              {upcomingExams.length > 0 ? (
                <div className="space-y-2.5 max-h-[260px] overflow-y-auto pr-1">
                  {upcomingExams.map((exam) => (
                    <div key={exam.examId || exam.id} className="flex items-start space-x-3.5 p-2.5 rounded-xl bg-slate-50/80 border border-gray-100">
                      {/* Date Box */}
                      <div className="w-12 h-12 rounded-xl bg-orange-50 border border-orange-200 text-center flex flex-col items-center justify-center flex-shrink-0">
                        <span className="text-sm font-black text-[#F47716] leading-none">
                          {exam?.scheduledDateDay || (exam?.scheduledDate ? new Date(exam.scheduledDate).getDate() : '24/7')}
                        </span>
                        <span className="text-[9px] font-bold text-gray-600 uppercase mt-0.5">
                          {exam?.scheduledDateMonth || (exam?.scheduledDate ? new Date(exam.scheduledDate).toLocaleDateString('en-US', { month: 'short' }) : 'LIVE')}
                        </span>
                      </div>

                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h4 className="text-xs font-bold text-[#10264B] leading-snug truncate">
                            {exam?.examName || exam?.certificationName}
                          </h4>
                          <span className="px-2 py-0.5 bg-[#10264B] text-white font-extrabold text-[9px] rounded-full shadow-2xs">
                            {exam?.level || exam?.examLevel || exam?.certificationLevel || 'Professional Level'}
                          </span>
                        </div>
                        <div className="flex items-center space-x-1 text-[11px] text-gray-500">
                          <Clock className="w-3 h-3 text-gray-400 flex-shrink-0" />
                          <span className="truncate">
                            {exam?.scheduledTime && !exam.scheduledTime.includes('Retake Window Open')
                              ? exam.scheduledTime
                              : 'Available Now • Online Proctored'}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[10px] text-[#F47716] font-mono font-semibold">
                            {exam?.examCode || exam?.certificationCode}
                          </span>
                          <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-bold border border-emerald-200">
                            {exam?.paymentStatus || 'PAID'} • {exam?.enrollmentStatus || 'ACTIVE'}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="py-6 text-center space-y-2">
                  <CalendarCheck className="w-8 h-8 text-gray-300 mx-auto" />
                  <p className="text-xs font-bold text-[#10264B]">No Upcoming Exams Scheduled</p>
                  <p className="text-xs text-gray-400">Enroll in a certification to book your proctored session.</p>
                </div>
              )}
            </div>

            <div className="pt-2 border-t border-gray-100 flex items-center gap-2">
              {upcomingExams.length > 0 && upcomingExams[0]?.isRetake && upcomingExams[0]?.attemptsRemaining !== 0 ? (
                <Link
                  to="/portal/exams"
                  className="flex-1 py-2.5 bg-[#F47716] hover:bg-[#DC660E] text-white text-xs font-bold rounded-lg shadow-sm transition-all flex items-center justify-center space-x-1.5"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Retake Exam</span>
                </Link>
              ) : (
                <Link
                  to="/portal/exams"
                  className="w-full py-2.5 bg-slate-50 hover:bg-[#10264B] hover:text-white text-[#10264B] text-xs font-bold rounded-lg border border-gray-200 transition-colors flex items-center justify-center space-x-1"
                >
                  <span>{upcomingExams.length > 0 ? 'View Details & Guidelines' : 'Go to My Exams'}</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </Link>
              )}
            </div>
          </div>
        </div>

        {/* Bottom Row: My Certificates & Explore More banner matching Image 2 #1 */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left My Certificates Preview */}
          <div className="lg:col-span-7 bg-white rounded-2xl border border-gray-200 p-6 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm text-[#10264B] flex items-center space-x-2">
                <Award className="w-4 h-4 text-[#F47716]" />
                <span>My Certificates</span>
              </h3>
              <Link to="/portal/certificates" className="text-xs font-bold text-[#F47716] hover:underline flex items-center">
                <span>View All</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </Link>
            </div>

            {activeCertificates.length > 0 ? (
              <div className="space-y-3">
                {activeCertificates.slice(0, 3).map((cert) => (
                  <div
                    key={cert.id}
                    className="p-4 rounded-xl border border-gray-200 bg-slate-50 flex items-center justify-between gap-4"
                  >
                    <div className="space-y-1">
                      <h4 className="text-xs font-bold text-[#10264B]">{cert.certificationName}</h4>
                      <p className="text-[11px] text-gray-500 font-mono">Certificate ID: {cert.certificateNo}</p>
                      <p className="text-[10px] text-gray-500">
                        Issued On: {cert.issueDateFormatted || cert.issueDate} • Valid Till: {cert.validUntilFormatted || cert.validUntil}
                      </p>
                      <span className="inline-flex items-center text-[10px] text-green-600 font-semibold">
                        <CheckCircle2 className="w-3 h-3 mr-1" /> Verified Active
                      </span>
                    </div>
                    <div className="flex items-center space-x-2">
                      <button
                        onClick={() =>
                          setSelectedCert({
                            ...cert,
                            candidateName: cert.candidateName || displayName,
                            candidateId: cert.candidateId || candidateId,
                            grade: cert.grade || '',
                          })
                        }
                        className="px-3.5 py-1.5 bg-[#10264B] text-white rounded text-xs font-semibold hover:bg-[#1E3A6E] cursor-pointer"
                      >
                        View Certificate
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-8 rounded-xl border border-dashed border-gray-300 bg-slate-50/60 text-center space-y-2">
                <Award className="w-8 h-8 text-gray-400 mx-auto" />
                <p className="text-xs font-bold text-[#10264B]">No Certificates Earned Yet</p>
                <p className="text-[11px] text-gray-500 max-w-sm mx-auto leading-relaxed">
                  Official verified certificates with cryptographic QR authentication are issued immediately after completing and passing your proctored certification exam.
                </p>
                <div className="pt-2">
                  <Link
                    to="/portal/exams"
                    className="inline-flex items-center space-x-1.5 px-4 py-2 bg-[#F47716] hover:bg-[#DC660E] text-white text-xs font-bold rounded-lg shadow-sm transition-all"
                  >
                    <span>Go to My Exams</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              </div>
            )}
          </div>

          {/* Right Promo Banner matching Image 2 #1 */}
          <div className="lg:col-span-5 bg-gradient-to-br from-[#10264B] to-[#1E3A6E] text-white rounded-2xl p-6 shadow-sm flex flex-col justify-between space-y-4">
            <div className="space-y-2">
              <span className="px-2 py-0.5 bg-[#F47716] text-white font-bold text-[10px] uppercase rounded">
                Expand Your Credentials
              </span>
              <h3 className="text-base sm:text-lg font-black leading-snug">
                Explore More Certifications
              </h3>
              <p className="text-xs text-slate-300 leading-relaxed">
                Advance your career with AICQB's global professional certifications in Data Science, Cloud, DevOps, and Cybersecurity.
              </p>
            </div>

            <Link
              to="/portal/certifications"
              className="w-full py-2.5 bg-[#F47716] hover:bg-[#DC660E] text-white font-bold text-xs rounded-lg shadow transition-colors flex items-center justify-center space-x-1.5"
            >
              <span>Browse Certifications &gt;</span>
            </Link>
          </div>
        </div>
      </div>

      {/* Refer & Earn Modal */}
      {showReferModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-6 space-y-4 shadow-2xl relative">
            <button
              onClick={() => setShowReferModal(false)}
              className="absolute top-4 right-4 text-[#F47716] hover:bg-orange-50 p-1 rounded-lg cursor-pointer"
            >
              <X className="w-5 h-5 text-[#F47716] stroke-[3]" />
            </button>
            <div className="w-14 h-14 rounded-2xl bg-orange-50 text-[#F47716] flex items-center justify-center mx-auto">
              <Users className="w-8 h-8" />
            </div>
            <div className="text-center space-y-1">
              <h3 className="text-lg font-bold text-[#10264B]">Refer &amp; Earn</h3>
              <p className="text-xs text-gray-500 leading-relaxed">
                Invite fellow candidates or colleagues to take AIICQB certifications and earn reward points or exam discounts!
              </p>
            </div>
            <div className="bg-gray-50 rounded-xl p-3 border border-gray-200 space-y-1">
              <p className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">Your Referral Link</p>
              <div className="flex items-center space-x-2">
                <input
                  readOnly
                  value={`https://aicqb.org/register?ref=${candidateId || 'AIICQB'}`}
                  className="bg-transparent text-xs text-gray-700 flex-1 outline-none font-mono select-all truncate"
                />
                <button
                  onClick={() => {
                    navigator.clipboard.writeText(`https://aicqb.org/register?ref=${candidateId || 'AIICQB'}`);
                    setCopiedReferral(true);
                    setTimeout(() => setCopiedReferral(false), 2000);
                  }}
                  className="p-1.5 bg-[#F47716] text-white rounded-lg hover:bg-[#DC660E] transition-colors"
                  title="Copy"
                >
                  {copiedReferral ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                </button>
              </div>
            </div>
            <button
              onClick={() => setShowReferModal(false)}
              className="w-full py-2.5 bg-[#10264B] text-white text-xs font-bold rounded-xl hover:bg-[#0c1e3d] transition-colors"
            >
              Close
            </button>
          </div>
        </div>
      )}

      {/* Certificate Modal View */}
      {selectedCert && (
        <CertificateModal certificate={selectedCert} onClose={() => setSelectedCert(null)} />
      )}
    </div>
  );
};

