import React, { useState, useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { api, getAuthToken } from '../../services/api';
import { CertificateModal } from '../../components/CertificateModal';
import { Certificate, ExamSchedule } from '../../types';
import { canonicalLevelName, getLevelExamCode, getScopedExamId, normalizeLevelKey } from '../../utils/examLevels';
import { useExamEnrollmentSync } from '../../hooks/useExamEnrollmentSync';
import { getPortalCache, setPortalCache } from '../../utils/portalDataCache';
import {
  fetchCandidateCertificatesFromClientFirestore,
  fetchCandidateEnrollmentsFromClientFirestore,
} from '../../utils/firestoreEnrollmentSync';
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

export const CandidateDashboard: React.FC = () => {
  const { user, candidate, examEnrollments: authExamEnrollments, loading: authLoading } = useAuth();
  const fetchSeqRef = useRef(0);
  const navigate = useNavigate();
  const cacheScope = user?.uid || user?.id || candidate?.candidateId || 'anon';
  const cachedDash = getPortalCache<{
    certs: Certificate[];
    upcoming: ExamSchedule[];
    completed: any[];
    enrolledIds: string[];
    seedEes: any[];
  }>(cacheScope, 'dashboard');

  const initialSeed = React.useMemo(() => {
    if (cachedDash) return cachedDash;
    const seedEes = Array.isArray(authExamEnrollments) ? authExamEnrollments : [];
    const certs: Certificate[] = [];
    const upcoming: ExamSchedule[] = [];
    const completed: any[] = [];
    const enrolledIds: string[] = [];

    for (const ee of seedEes) {
      if (!ee) continue;
      const pSt = String(ee.paymentStatus || '').toUpperCase();
      const eSt = String(ee.examStatus || '').toUpperCase();
      const enrSt = String(ee.enrollmentStatus || '').toUpperCase();
      const isFailedMax =
        ['EXAM FAILED', 'EXAM_FAILED', 'FAILED_MAX_ATTEMPTS', 'EXHAUSTED'].includes(eSt) ||
        ['EXAM FAILED', 'EXAM_FAILED', 'FAILED_MAX_ATTEMPTS'].includes(enrSt) ||
        Boolean(ee.reEnrollRequired) ||
        ee.attemptsRemaining === 0;
      const isCompletedPassed =
        (eSt === 'COMPLETED' || eSt === 'PASSED') &&
        ee.result?.passed !== false &&
        !isFailedMax;

      if (isCompletedPassed) {
        const lvlName = canonicalLevelName(ee.examLevel || ee.certificationLevel);
        const certNo = ee.result?.certificateNo || `AIICQB-${getLevelExamCode(ee.certificationCode || 'ST', lvlName)}-${new Date().getFullYear()}`;
        completed.push({
          id: ee.scheduleId || `comp_${ee.examId || ee.id}`,
          examId: ee.examId,
          certificationId: ee.certificationId,
          certificationCode: ee.certificationCode || ee.examCode,
          certificationName: ee.examName,
          examName: ee.examName,
          level: lvlName,
          examLevel: lvlName,
          certificationLevel: lvlName,
          score: ee.result?.score ?? ee.result?.percentage,
          percentage: ee.result?.percentage,
          passed: true,
          completed: true,
          examStatus: 'COMPLETED',
          certificateNo: ee.result?.certificateNo || certNo,
        });
        certs.push({
          id: ee.result?.certificateId || certNo,
          certificateNo: certNo,
          candidateUid: ee.candidateUid,
          candidateId: ee.candidateId,
          candidateName: ee.candidateName || user?.fullName || 'Candidate',
          certificationId: ee.certificationId,
          certificationName: ee.examName || 'AIICQB Certification',
          certificationCode: ee.certificationCode || ee.examCode,
          credentialLevel: lvlName,
          certificationLevel: lvlName,
          grade: ee.result?.grade || 'Verified Pass',
          status: 'Issued',
        } as any);
      } else if (
        (pSt === 'PAID' || pSt === 'SUCCESS' || ['PAID', 'ENROLLED', 'RE-ENROLLED', 'RE_ENROLLED', 'IN_PROGRESS'].includes(eSt)) &&
        !['FAILED', 'PAYMENT_FAILED', 'PENDING', 'PAYMENT_PENDING', 'UNPAID', 'CANCELLED', 'CANCELED', 'REFUNDED', 'REVOKED'].includes(pSt) &&
        !isFailedMax
      ) {
        if (ee.examId) enrolledIds.push(ee.examId);
        if (ee.examCode) enrolledIds.push(ee.examCode);
        upcoming.push({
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
          passingPercentage: ee.passingPercentage ?? 50,
          paymentStatus: 'PAID',
          enrollmentStatus: ee.enrollmentStatus || 'ACTIVE',
          examStatus: ee.examStatus || 'ENROLLED',
          scheduledTime: 'Available Now • Online Proctored',
          purchasedAt: ee.purchasedAt || ee.paymentTimestamp,
        } as any);
      }
    }
    return { seedEes, certs, upcoming, completed, enrolledIds };
  }, []);

  const [activeCertificates, setActiveCertificates] = useState<Certificate[]>(initialSeed.certs);
  const [upcomingExams, setUpcomingExams] = useState<ExamSchedule[]>(initialSeed.upcoming);
  const [completedExams, setCompletedExams] = useState<any[]>(initialSeed.completed);
  const [enrolledCertIds, setEnrolledCertIds] = useState<string[]>(initialSeed.enrolledIds);
  const [examEnrollments, setExamEnrollments] = useState<any[]>(initialSeed.seedEes);
  const [selectedCert, setSelectedCert] = useState<Certificate | null>(null);
  const [loading, setLoading] = useState(() => initialSeed.seedEes.length === 0);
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
          return [addedEe, ...filtered];
        });
      }
      loadDashboardData(addedSchedule);
    };

    const onCompleted = (evt: any) => {
      const cert = evt?.detail?.certificate;
      const resObj = evt?.detail?.results;
      const cId = evt?.detail?.certificationId;
      const cCode = evt?.detail?.certificationCode;
      const cName = evt?.detail?.certificationName || cert?.certificationName;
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
      if (resObj?.passed && (cId || cCode || scopedId)) {
        setCompletedExams((prev) => {
          const exists = prev.some(
            (c: any) =>
              c &&
              ((scopedId && c.examId === scopedId) ||
                (c.certificationId === cId && normalizeLevelKey(c.level || c.examLevel || c.certificationLevel) === cLvlKey))
          );
          if (exists) return prev;
          return [
            {
              id: `comp_${scopedId || cId || Date.now()}`,
              examId: scopedId,
              certificationId: cId,
              certificationCode: cCode,
              certificationName: cName || 'Certification Exam',
              examName: cName || 'Certification Exam',
              level: canonicalLevelName(cLevel),
              examLevel: canonicalLevelName(cLevel),
              certificationLevel: canonicalLevelName(cLevel),
              score: resObj.score,
              percentage: resObj.percentage,
              passed: true,
              completed: true,
              examStatus: 'COMPLETED',
              certificateNo: cert?.certificateNo || null,
            },
            ...prev,
          ];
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

      const serverCerts = certRes?.success && Array.isArray(certRes.certificates) ? certRes.certificates : [];
      const needClientFallback = !certRes?.success || !statusRes?.success;
      const [fsEe, fsCerts] = needClientFallback && (user?.uid || user?.email || candidate?.candidateId || user?.candidateId)
        ? await Promise.all([
            fetchCandidateEnrollmentsFromClientFirestore(user?.uid, user?.email, candidate?.candidateId || user?.candidateId),
            fetchCandidateCertificatesFromClientFirestore(user?.uid, user?.email, candidate?.candidateId || user?.candidateId),
          ])
        : [[], []];

      if (seq !== fetchSeqRef.current) return;

      const serverEe = Array.isArray((statusRes as any)?.examEnrollments) ? (statusRes as any).examEnrollments : [];
      let mergedEe: any[] = [...serverEe];

      // Always merge direct Firestore examEnrollments by candidateUid/email so all paid exams reflect immediately
      if (fsEe.length > 0 || mergedEe.length > 0) {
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

      const certMap = new Map<string, any>();
      const certLevelKeys = new Set<string>();
      for (const c of [...serverCerts, ...fsCerts]) {
        if (!c) continue;
        const cKey = String(c.certificateNo || c.certificateNumber || c.id || '');
        if (cKey) certMap.set(cKey, c);
        if (c.certificationId || c.certificationCode) {
          certLevelKeys.add(`${c.certificationId || c.certificationCode}__${normalizeLevelKey(c.credentialLevel || c.certificationLevel)}`);
        }
      }
      for (const ee of mergedEe) {
        if (String(ee?.examStatus || '').toUpperCase() === 'COMPLETED' && (ee?.result?.passed === true || Boolean(ee?.result?.certificateNo))) {
          const lvlName = canonicalLevelName(ee.examLevel || ee.certificationLevel);
          const lvlKey = `${ee.certificationId || ee.certificationCode}__${normalizeLevelKey(lvlName)}`;
          const cKey = String(ee.result?.certificateNo || `AIICQB-${getLevelExamCode(ee.certificationCode || 'ST', lvlName)}-${new Date().getFullYear()}`);
          if (!certMap.has(cKey) && !certLevelKeys.has(lvlKey)) {
            certLevelKeys.add(lvlKey);
            certMap.set(cKey, {
              id: cKey,
              certificateNo: cKey,
              candidateUid: ee.candidateUid,
              candidateId: ee.candidateId,
              candidateName: ee.candidateName,
              certificationId: ee.certificationId,
              certificationName: ee.examName,
              certificationCode: ee.certificationCode || ee.examCode,
              credentialLevel: lvlName,
              certificationLevel: lvlName,
              grade: ee.result?.grade || 'Verified Pass',
              status: 'Issued',
            });
          }
        }
      }
      const schedCompList = Array.isArray((examRes as any)?.completed) ? (examRes as any).completed : [];
      for (const comp of schedCompList) {
        if (comp?.passed === true || Boolean(comp?.certificateNo)) {
          const lvlName = canonicalLevelName(comp.level || comp.examLevel || comp.certificationLevel || comp.credentialLevel);
          const lvlKey = `${comp.certificationId || comp.certificationCode}__${normalizeLevelKey(lvlName)}`;
          const cKey = String(comp.certificateNo || `AIICQB-${getLevelExamCode(comp.certificationCode || 'ST', lvlName)}-${new Date().getFullYear()}`);
          if (!certMap.has(cKey) && !certLevelKeys.has(lvlKey)) {
            certLevelKeys.add(lvlKey);
            certMap.set(cKey, {
              id: cKey,
              certificateNo: cKey,
              certificationId: comp.certificationId,
              certificationName: comp.certificationName || comp.examName,
              certificationCode: comp.certificationCode || comp.examCode,
              credentialLevel: lvlName,
              certificationLevel: lvlName,
              status: 'Issued',
            });
          }
        }
      }
      const mergedCertificates = Array.from(certMap.values());
      if (certRes?.success || examRes?.success || mergedCertificates.length > 0) {
        setActiveCertificates(mergedCertificates);
      }

      const isExcludedStatus = (rec: any) => {
        if (rec?.reEnrollRequired === true || rec?.attemptsRemaining === 0) return true;
        const tokens = [rec?.status, rec?.paymentStatus, rec?.payment_status, rec?.enrollmentStatus, rec?.examStatus]
          .filter(Boolean)
          .map((v) => String(v).toUpperCase());
        return tokens.some((t) =>
          ['FAILED', 'EXAM FAILED', 'EXAM_FAILED', 'FAILED_MAX_ATTEMPTS', 'FAILED – MAXIMUM ATTEMPTS REACHED', 'PAYMENT_FAILED', 'UNPAID', 'PENDING', 'PAYMENT_PENDING', 'CANCELLED', 'CANCELED', 'REFUNDED', 'REVOKED', 'REJECTED', 'EXHAUSTED'].includes(t)
        );
      };

      const eligibleActiveEe = mergedEe.filter((ee) => {
        const paySt = String(ee?.paymentStatus || '').toUpperCase();
        const enrSt = String(ee?.enrollmentStatus || '').toUpperCase();
        const exSt = String(ee?.examStatus || '').toUpperCase();
        if (exSt === 'COMPLETED' || exSt === 'PASSED' || isExcludedStatus(ee)) return false;
        return paySt === 'PAID' || ['ACTIVE', 'ENROLLED', 'RE-ENROLLED', 'RE_ENROLLED'].includes(enrSt) || ['PAID', 'ENROLLED', 'RE-ENROLLED', 'RE_ENROLLED', 'IN_PROGRESS'].includes(exSt);
      });

      const completedEeList = mergedEe.filter((ee) => ['COMPLETED', 'PASSED'].includes(String(ee?.examStatus || '').toUpperCase()) && ee?.result?.passed !== false);

      if (mergedEe.length > 0 || statusRes?.success) {
        setExamEnrollments(mergedEe);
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
      }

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
              passingPercentage: ee.passingPercentage ?? 50,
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
        setPortalCache(cacheScope, 'dashboard', {
          certs: mergedCertificates,
          upcoming: freshUpcoming,
          completed: freshCompleted,
          enrolledIds: Array.from(
            new Set([
              ...(Array.isArray(statusRes?.enrolledCertIds) ? statusRes.enrolledCertIds : []),
              ...eligibleActiveEe.map((e) => e.examId).filter(Boolean),
            ])
          ),
          seedEes: mergedEe,
        });
      } else if (mergedCertificates.length > 0 || mergedEe.length > 0) {
        setPortalCache(cacheScope, 'dashboard', {
          certs: mergedCertificates,
          upcoming: upcomingExams,
          completed: completedExams,
          enrolledIds: enrolledCertIds,
          seedEes: mergedEe,
        });
      }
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
    const enrs = examEnrollments;
    const keys = new Set<string>();
    const makeScopedKey = (cId?: string, cCode?: string, lvl?: string) => {
      const base = cId || (cCode || '').replace(/®/g, '').trim().toLowerCase();
      return base ? `${base}__${normalizeLevelKey(lvl)}` : '';
    };
    const isExcluded = (rec: any) => {
      if (rec?.reEnrollRequired === true || rec?.attemptsRemaining === 0) return true;
      const tokens = [rec?.status, rec?.paymentStatus, rec?.enrollmentStatus, rec?.examStatus]
        .filter(Boolean)
        .map((v) => String(v).toUpperCase());
      return tokens.some((t) =>
        ['FAILED', 'EXAM FAILED', 'EXAM_FAILED', 'FAILED_MAX_ATTEMPTS', 'FAILED – MAXIMUM ATTEMPTS REACHED', 'PAYMENT_FAILED', 'UNPAID', 'PENDING', 'PAYMENT_PENDING', 'CANCELLED', 'CANCELED', 'REFUNDED', 'REVOKED', 'EXHAUSTED', 'REJECTED'].includes(t)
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
      const exUp = String(ee?.examStatus || '').toUpperCase();
      if (exUp === 'COMPLETED' || exUp === 'PASSED' || isExcluded(ee)) return;
      const paySt = String(ee?.paymentStatus || '').toUpperCase();
      const enrSt = String(ee?.enrollmentStatus || '').toUpperCase();
      if (paySt !== 'PAID' && !['ACTIVE', 'ENROLLED', 'RE-ENROLLED', 'RE_ENROLLED'].includes(enrSt)) return;
      const sKey = makeScopedKey(ee?.certificationId, ee?.certificationCode, ee?.examLevel || ee?.certificationLevel);
      if (sKey && !compSet.has(sKey)) keys.add(sKey);
    });
    enrs.forEach((e: any) => {
      if (isExcluded(e) || String(e?.status || '').toLowerCase() === 'completed' || String(e?.examStatus || '').toUpperCase() === 'PASSED') return;
      const sKey = makeScopedKey(e?.certificationId, e?.certificationCode, e?.certificationLevel || e?.examLevel || e?.levelName);
      if (sKey && !compSet.has(sKey)) keys.add(sKey);
    });
    upcomingExams.forEach((u: any) => {
      if (isExcluded(u)) return;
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
      if (['COMPLETED', 'PASSED'].includes(String(ee?.examStatus || '').toUpperCase()) && ee?.result?.passed !== false) {
        const k = makeKey(ee.certificationId, ee.certificationCode, ee.examLevel || ee.certificationLevel);
        if (k) keys.add(k);
      }
    });
    return Math.max(completedExams.length, keys.size);
  })();
  const validCertificates = activeCertificates.filter(
    (c: any) => !['revoked', 'rejected'].includes(String(c?.status || 'Issued').toLowerCase())
  );
  const eligibleUpcomingExams = upcomingExams.filter((u: any) => !u?.reEnrollRequired && u?.attemptsRemaining !== 0 && !['EXAM FAILED', 'EXAM_FAILED', 'FAILED_MAX_ATTEMPTS', 'EXHAUSTED'].includes(String(u?.examStatus || '').toUpperCase()));
  const activeCertsCount = Math.max(eligibleUpcomingExams.length, activeEnrollmentsCount);
  const upcomingCount = eligibleUpcomingExams.length;
  const completedExamsCount = Math.max(completedExamKeysCount, validCertificates.length);
  const earnedCertsCount = validCertificates.length;
  const reEnrollRequiredItems = examEnrollments.filter((ee: any) => {
    const eSt = String(ee?.examStatus || '').toUpperCase();
    const enrSt = String(ee?.enrollmentStatus || '').toUpperCase();
    const eeKey = `${ee?.certificationId || (ee?.certificationCode || '').replace(/®/g, '').trim().toLowerCase()}__${normalizeLevelKey(ee?.examLevel || ee?.certificationLevel)}`;
    const isCompletedAlready = activeCertificates.some(
      (c: any) => `${c?.certificationId || (c?.certificationCode || '').replace(/®/g, '').trim().toLowerCase()}__${normalizeLevelKey(c?.credentialLevel || c?.certificationLevel)}` === eeKey
    );
    return !isCompletedAlready && (ee?.reEnrollRequired === true || ee?.attemptsRemaining === 0 || ['EXAM FAILED', 'EXAM_FAILED', 'FAILED_MAX_ATTEMPTS', 'EXHAUSTED'].includes(eSt) || ['EXAM FAILED', 'EXAM_FAILED', 'FAILED_MAX_ATTEMPTS'].includes(enrSt));
  });

  const totalTracked = activeCertsCount + completedExamsCount;
  const progressPercent = totalTracked > 0 ? Math.min(100, Math.round((completedExamsCount / totalTracked) * 100)) : 0;

  return (
    <div className="w-full flex-1 flex flex-col">
      {/* ============================================================ */}
      {/* MOBILE SCREEN LAYOUT (< md) - FULL RESPONSIVE PORTAL DESIGN  */}
      {/* ============================================================ */}
      <div className="md:hidden flex-1 flex flex-col gap-2.5 sm:gap-3 relative w-full max-w-xl mx-auto">
        {/* 1. Deep Royal Blue Welcome Banner Card */}
        <div className="rounded-2xl px-3.5 sm:px-5 py-3.5 sm:py-4 bg-gradient-to-r from-[#062354] via-[#0B3C82] to-[#082E69] border border-[#1E539D]/55 ring-1 ring-inset ring-white/15 shadow-[0_6px_20px_rgba(11,59,130,0.22)] flex items-center relative overflow-hidden">
          {/* Dotted Globe Visual Accent (Right) */}
          <svg
            viewBox="0 0 140 90"
            preserveAspectRatio="xMaxYMid slice"
            className="absolute right-0 top-0 h-full w-28 sm:w-40 pointer-events-none opacity-85"
            aria-hidden="true"
          >
            <defs>
              <radialGradient id="mobileGlobeGlow" cx="65%" cy="45%" r="55%">
                <stop offset="0%" stopColor="#60B5FF" stopOpacity="0.45" />
                <stop offset="100%" stopColor="#082E69" stopOpacity="0" />
              </radialGradient>
            </defs>
            <circle cx="98" cy="48" r="46" fill="url(#mobileGlobeGlow)" />
            <g fill="#7CC4FF" opacity="0.65">
              {[
                [76, 18], [84, 15], [93, 14], [102, 14], [111, 17],
                [69, 25], [78, 24], [87, 23], [97, 23], [107, 24], [116, 26],
                [64, 33], [73, 32], [82, 32], [92, 31], [102, 32], [112, 33], [121, 35],
                [62, 42], [71, 41], [80, 41], [90, 41], [100, 41], [110, 42], [120, 43],
                [63, 51], [72, 50], [82, 50], [92, 50], [102, 50], [112, 51], [121, 52],
                [67, 60], [77, 59], [87, 59], [97, 59], [107, 60], [116, 61],
                [75, 68], [85, 68], [95, 68], [105, 68], [113, 69],
              ].map(([cx, cy], idx) => (
                <circle key={idx} cx={cx} cy={cy} r="1.4" />
              ))}
            </g>
            {/* Bottom-right Orange-Gold Ribbon Accent */}
            <path d="M52,90 Q105,82 140,42 L140,90 Z" fill="#F47716" opacity="0.92" />
            <path d="M72,90 Q114,84 140,56 L140,90 Z" fill="#FFA834" opacity="0.6" />
          </svg>

          {/* Left Avatar + Divider + Candidate Greeting */}
          <div className="flex items-center space-x-2.5 sm:space-x-3.5 relative z-10 min-w-0 flex-1 pr-14 sm:pr-24">
            <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-full border-2 border-white/85 bg-[#0A306B]/70 flex items-center justify-center text-white flex-shrink-0 shadow-sm overflow-hidden">
              {candidate?.photoUrl || user?.photoUrl ? (
                <img src={candidate?.photoUrl || user?.photoUrl} alt="Avatar" className="w-full h-full object-cover" />
              ) : (
                <User className="w-5 h-5 sm:w-6 sm:h-6 text-white/95" />
              )}
            </div>
            <div className="border-l border-white/25 pl-2.5 sm:pl-3.5 min-w-0">
              <h2 className="text-[clamp(15px,4.4vw,19px)] font-bold text-white leading-tight truncate">
                Hello, {displayName}
              </h2>
              <p className="text-[11px] sm:text-xs text-slate-200/95 font-medium mt-0.5 truncate">
                Candidate Portal
              </p>
            </div>
          </div>
        </div>

        {/* 2. Three Side-by-Side KPI Cards Row (Responsive 320px -> 767px) */}
        <div className="grid grid-cols-3 gap-1.5 sm:gap-3">
          {[
            {
              to: '/portal/certifications',
              testId: 'mobile-active-certs',
              count: activeCertsCount,
              label: 'Active Certifications',
              badgeText: 'In Progress',
              cardBg: 'from-white via-[#FFF7EE] to-[#FFE8D1]',
              borderCol: 'border-[#F7C59A]',
              badgeBg: 'from-[#F67C1B] to-[#E05800]',
              laurelColor: '#F47716',
              icon: (
                <svg viewBox="0 0 24 24" className="w-6 h-6 text-[#F47716]" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="8.5" r="5.5" />
                  <polygon points="12 5.8 12.9 7.6 14.9 7.9 13.4 9.3 13.8 11.2 12 10.2 10.2 11.2 10.6 9.3 9.1 7.9 11.1 7.6 12 5.8" fill="#F47716" stroke="none" />
                  <path d="M8.5 13.5L7.2 21l4.8-2.4 4.8 2.4-1.3-7.5" />
                </svg>
              ),
              badgeIcon: (
                <svg viewBox="0 0 16 16" className="w-3 h-3 text-white flex-shrink-0" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeDasharray="1.8 2.1">
                  <circle cx="8" cy="8" r="5" />
                </svg>
              ),
            },
            {
              to: '/portal/exams',
              testId: 'mobile-upcoming-exams',
              count: upcomingCount,
              label: 'Upcoming Exams',
              badgeText: 'Scheduled',
              cardBg: 'from-white via-[#F0F7FF] to-[#DCEEFF]',
              borderCol: 'border-[#A6CEF8]',
              badgeBg: 'from-[#164A93] to-[#0B2E66]',
              laurelColor: '#2E78D2',
              icon: (
                <svg viewBox="0 0 24 24" className="w-6 h-6 text-[#1A62C4]" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="4" width="18" height="17" rx="2.5" />
                  <line x1="16" y1="2" x2="16" y2="6" />
                  <line x1="8" y1="2" x2="8" y2="6" />
                  <line x1="3" y1="9.5" x2="21" y2="9.5" />
                  <circle cx="8.5" cy="14" r="1.2" fill="#1A62C4" stroke="none" />
                  <circle cx="12" cy="14" r="1.2" fill="#1A62C4" stroke="none" />
                </svg>
              ),
              badgeIcon: (
                <svg viewBox="0 0 16 16" className="w-2.5 h-2.5 text-white flex-shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="2" y="3" width="12" height="11" rx="2" />
                  <line x1="2" y1="6.5" x2="14" y2="6.5" />
                </svg>
              ),
            },
            {
              to: '/portal/exams',
              testId: 'mobile-completed-exams',
              count: completedExamsCount,
              label: 'Completed Exams',
              badgeText: 'Done',
              cardBg: 'from-white via-[#EFFDF4] to-[#D6F8E1]',
              borderCol: 'border-[#9CE4B4]',
              badgeBg: 'from-[#1BAA4D] to-[#0E8336]',
              laurelColor: '#16A34A',
              icon: (
                <svg viewBox="0 0 24 24" className="w-6 h-6 text-[#16A34A]" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3.5" y="3.5" width="17" height="17" rx="3.5" />
                  <polyline points="8 12.2 11 15 16.5 9" />
                </svg>
              ),
              badgeIcon: (
                <svg viewBox="0 0 16 16" className="w-2.5 h-2.5 text-white flex-shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="8" cy="8" r="6" />
                  <polyline points="5.5 8.2 7.2 9.8 10.6 6.2" />
                </svg>
              ),
            },
          ].map((kpi) => (
            <Link
              key={kpi.label}
              to={kpi.to}
              className={`relative overflow-hidden h-full rounded-2xl bg-gradient-to-b ${kpi.cardBg} border ${kpi.borderCol} ring-1 ring-inset ring-white/80 px-1.5 sm:px-3 pt-3 sm:pt-3.5 pb-2.5 sm:pb-3 shadow-[0_3px_10px_rgba(16,38,75,0.06)] flex flex-col items-center justify-between active:scale-[0.98] transition-transform`}
            >
              {/* Top Row: Icon + Large Count */}
              <div className="relative z-10 flex items-center justify-center gap-1.5 sm:gap-2.5 w-full">
                <div className="flex-shrink-0 scale-90 sm:scale-105">{kpi.icon}</div>
                <span className="text-[clamp(18px,5.2vw,24px)] font-black text-[#0B1B36] leading-none" data-testid={kpi.testId}>
                  {kpi.count}
                </span>
              </div>

              {/* Label */}
              <p className="relative z-10 text-[clamp(9.5px,2.7vw,12px)] font-extrabold text-[#081B3A] leading-[1.18] text-center mt-1.5 mb-2 min-h-[24px] sm:min-h-[28px] flex items-center justify-center px-0.5">
                {kpi.label}
              </p>

              {/* Bottom Pill Status */}
              <span className={`relative z-10 w-full py-0.5 sm:py-1 px-1 sm:px-2 rounded-full bg-gradient-to-r ${kpi.badgeBg} text-white text-[clamp(8.5px,2.4vw,10.5px)] font-bold flex items-center justify-center gap-1 shadow-2xs`}>
                {kpi.badgeIcon}
                <span className="truncate">{kpi.badgeText}</span>
              </span>
            </Link>
          ))}
        </div>

        {/* 3. Wide Featured Royal Blue & Gold Certificates Earned Banner */}
        <Link
          to="/portal/certificates"
          className="relative overflow-hidden rounded-2xl px-3 sm:px-5 py-3.5 sm:py-4 bg-gradient-to-r from-[#062252] via-[#0B3979] to-[#062355] border border-[#1E539D]/55 ring-1 ring-inset ring-white/15 shadow-[0_6px_18px_rgba(11,57,122,0.24)] flex items-center active:scale-[0.99] transition-transform"
        >
          {/* Subtle Gold Light Flare Accent on Right & Sparkles */}
          <svg
            viewBox="0 0 360 90"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full pointer-events-none"
            aria-hidden="true"
          >
            <defs>
              <radialGradient id="goldCornerBurst" cx="92%" cy="85%" r="42%">
                <stop offset="0%" stopColor="#FFE68C" stopOpacity="0.45" />
                <stop offset="100%" stopColor="#062355" stopOpacity="0" />
              </radialGradient>
            </defs>
            <rect x="180" y="0" width="180" height="90" fill="url(#goldCornerBurst)" />
            <path d="M235,90 Q312,78 360,28 L360,90 Z" fill="#F2B737" opacity="0.9" />
            <path d="M268,90 Q324,82 360,46 L360,90 Z" fill="#FFE68C" opacity="0.55" />
            <circle cx="28" cy="64" r="1.4" fill="#FFE68C" opacity="0.8" />
            <circle cx="310" cy="48" r="1.6" fill="#FFF3B8" opacity="0.9" />
            <circle cx="322" cy="30" r="1.1" fill="#FFE68C" opacity="0.7" />
          </svg>

          {/* Left Seal Medal + Tapered Golden Wreath */}
          <div className="relative z-10 pr-3 sm:pr-5 border-r border-white/25 flex items-center justify-center flex-shrink-0">
            <div className="relative flex items-center justify-center px-2.5 sm:px-3.5">
              <svg viewBox="0 0 80 58" className="w-[68px] h-[48px] sm:w-[78px] sm:h-[54px]" aria-hidden="true">
                <g fill="#F4C146" stroke="#FCE181" strokeWidth="0.35">
                  <path d="M24,49 Q11,39 14,12" fill="none" stroke="#E5AA2B" strokeWidth="1.2" strokeLinecap="round" />
                  <path d="M18,45 Q9,42 10,36 Q16,39 18,45 Z" />
                  <path d="M14,36 Q6,32 8,26 Q14,30 14,36 Z" />
                  <path d="M13,27 Q6,22 9,16 Q15,21 13,27 Z" />
                  <path d="M16,18 Q12,11 17,7 Q20,13 16,18 Z" />
                  <path d="M56,49 Q69,39 66,12" fill="none" stroke="#E5AA2B" strokeWidth="1.2" strokeLinecap="round" />
                  <path d="M62,45 Q71,42 70,36 Q64,39 62,45 Z" />
                  <path d="M66,36 Q74,32 72,26 Q66,30 66,36 Z" />
                  <path d="M67,27 Q74,22 71,16 Q65,21 67,27 Z" />
                  <path d="M64,18 Q68,11 63,7 Q60,13 64,18 Z" />
                </g>
              </svg>
              <div className="absolute w-9 h-9 sm:w-11 sm:h-11 rounded-full bg-white ring-2 ring-[#F8D46A]/90 shadow-md flex items-center justify-center">
                <svg viewBox="0 0 24 24" className="w-5 h-5 text-[#F47716]" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M14 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7z" />
                  <polyline points="14 2 14 7 19 7" />
                  <line x1="8" y1="10" x2="12" y2="10" />
                  <line x1="8" y1="14" x2="11" y2="14" />
                  <circle cx="15.5" cy="14.5" r="2.6" fill="#DC2626" stroke="#DC2626" />
                </svg>
              </div>
            </div>
          </div>

          {/* Right Label + Golden Laurel Count Ribbon */}
          <div className="relative z-10 flex-1 min-w-0 flex flex-col items-center justify-center pl-2.5 sm:pl-4">
            <span className="text-[clamp(12px,3.5vw,15px)] font-bold text-white tracking-tight leading-none mb-1.5">
              Certificates Earned
            </span>
            <div className="flex items-center justify-center gap-1 sm:gap-2">
              <svg viewBox="0 0 22 36" className="w-4 h-7 text-[#F5C144] flex-shrink-0" fill="currentColor" aria-hidden="true">
                <path d="M15,32 Q7,22 12,5" fill="none" stroke="#E5AA2B" strokeWidth="1.2" strokeLinecap="round" />
                <path d="M12,28 Q4,24 6,19 Q11,22 12,28 Z" />
                <path d="M10,20 Q3,16 6,11 Q11,14 10,20 Z" />
                <path d="M11,12 Q6,7 10,3 Q14,7 11,12 Z" />
              </svg>
              <span
                className="px-6 sm:px-8 py-0.5 rounded-full bg-gradient-to-b from-[#FFE896] via-[#F3B93B] to-[#CE8510] border border-[#FFF5C8] shadow-[0_3px_10px_rgba(243,185,59,0.45)] text-[#0B1B36] font-black text-[clamp(18px,5vw,22px)] leading-tight min-w-[68px] sm:min-w-[84px] text-center"
                data-testid="mobile-earned-certs"
              >
                {earnedCertsCount}
              </span>
              <svg viewBox="0 0 22 36" className="w-4 h-7 text-[#F5C144] flex-shrink-0" fill="currentColor" aria-hidden="true">
                <path d="M7,32 Q15,22 10,5" fill="none" stroke="#E5AA2B" strokeWidth="1.2" strokeLinecap="round" />
                <path d="M10,28 Q18,24 16,19 Q11,22 10,28 Z" />
                <path d="M12,20 Q19,16 16,11 Q11,14 12,20 Z" />
                <path d="M11,12 Q16,7 12,3 Q8,7 11,12 Z" />
              </svg>
            </div>
          </div>
        </Link>

        {/* Mobile Re-Enrollment Required Banner for Failed Exams */}
        {reEnrollRequiredItems.length > 0 && (
          <div className="bg-rose-50 border border-rose-200 rounded-2xl p-3.5 shadow-sm space-y-2.5">
            {reEnrollRequiredItems.map((ee: any) => (
              <div key={ee.examId || ee.id} className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] font-black text-rose-900 truncate">
                      {ee.examName || ee.certificationName} ({ee.examLevel || ee.certificationLevel || 'Standard'})
                    </p>
                    <p className="text-[10px] font-bold text-rose-700 mt-0.5">
                      Result: Exam Failed • Re-Enrollment Payment Required for Next Attempt
                    </p>
                  </div>
                </div>
                <Link
                  to={`/portal/certifications?reenroll=1&focusExam=${encodeURIComponent(ee.examId || '')}`}
                  className="w-full py-2 px-3 rounded-xl bg-gradient-to-r from-[#F47716] to-[#DC5800] text-white text-xs font-extrabold shadow-sm flex items-center justify-center gap-1.5"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Re-Enroll / Retake Exam</span>
                </Link>
              </div>
            ))}
          </div>
        )}

        {/* 4. Quick Action Tiles (3 columns x 2 rows) Fills Remaining Vertical Space Cleanly */}
        <div className="grid grid-cols-3 grid-rows-2 gap-2.5 sm:gap-3 flex-1">
          {[
            {
              key: 'certifications',
              to: '/portal/certifications',
              label: 'My Certifications',
              highlighted: false,
              cardBg: '',
              cardBorder: 'border-slate-200/80',
              waveTop: '#FFE9E4',
              waveBottom: '#FCC3BA',
              icon: (
                <svg viewBox="0 0 24 24" className="w-8 h-8 text-[#F47716]" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="8.5" r="5.5" />
                  <polygon points="12 5.5 13 7.6 15.2 7.9 13.6 9.4 14 11.6 12 10.5 10 11.6 10.4 9.4 8.8 7.9 11 7.6 12 5.5" fill="#F47716" stroke="none" />
                  <path d="M8.5 13.5L7.2 21l4.8-2.4 4.8 2.4-1.3-7.5" />
                </svg>
              ),
            },
            {
              key: 'enroll-exam',
              to: '/portal/certifications',
              label: 'Enroll Exam',
              highlighted: true,
              cardBg: 'from-[#FFA52B] via-[#F47716] to-[#D94E00]',
              cardBorder: 'border-[#FFB866]/65',
              waveTop: '',
              waveBottom: '',
              icon: (
                <svg viewBox="0 0 24 24" className="w-8 h-8 text-white" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="4.5" width="18" height="12" rx="2" />
                  <path d="M1.5 19h21" />
                  <polygon points="12 7.2 16.5 9.2 12 11.2 7.5 9.2 12 7.2" fill="white" stroke="none" />
                  <path d="M9.5 10.4v2.1c0 .7 1.1 1.3 2.5 1.3s2.5-.6 2.5-1.3v-2.1" strokeWidth="1.7" />
                  <path d="M16.2 9.4v3" strokeWidth="1.5" />
                </svg>
              ),
            },
            {
              key: 'my-exams',
              to: '/portal/exams',
              label: 'My Exams',
              highlighted: false,
              cardBg: '',
              cardBorder: 'border-slate-200/80',
              waveTop: '#EFE8FF',
              waveBottom: '#D3BEFE',
              icon: (
                <svg viewBox="0 0 24 24" className="w-8 h-8 text-[#F47716]" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="5" y="3.5" width="14" height="17.5" rx="2.4" />
                  <path d="M9 8.5h6" />
                  <polyline points="8.5 13 9.7 14.2 11.8 12" />
                  <path d="M13.5 13.3h2.2" />
                  <polyline points="8.5 16.8 9.7 18 11.8 15.8" />
                  <path d="M13.5 17.1h2.2" />
                </svg>
              ),
            },
            {
              key: 'certificates',
              to: '/portal/certificates',
              label: 'Certificates',
              highlighted: false,
              cardBg: '',
              cardBorder: 'border-slate-200/80',
              waveTop: '#E5F2FF',
              waveBottom: '#B5D7FF',
              icon: (
                <svg viewBox="0 0 24 24" className="w-8 h-8 text-[#1D63D8]" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M14 2.5H6.5A2 2 0 0 0 4.5 4.5v15a2 2 0 0 0 2 2H11" />
                  <path d="M14 2.5L19.5 8v4" />
                  <polyline points="14 2.5 14 8 19.5 8" />
                  <path d="M8.5 10.5h3.5" />
                  <path d="M8.5 14.5h2.5" />
                  <circle cx="16.5" cy="16.5" r="2.7" />
                  <path d="M15 19l-.5 3 2-1.2 2 1.2-.5-3" />
                </svg>
              ),
            },
            {
              key: 'verification',
              to: '/portal/verification',
              label: 'Verification',
              highlighted: false,
              cardBg: '',
              cardBorder: 'border-slate-200/80',
              waveTop: '#FFF1DF',
              waveBottom: '#FAD2A3',
              icon: (
                <svg viewBox="0 0 24 24" className="w-8 h-8 text-[#F47716]" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 21.5s7.5-3.8 7.5-9.5V5.2L12 2.5 4.5 5.2V12c0 5.7 7.5 9.5 7.5 9.5z" />
                  <polyline points="9 12 11.2 14.2 15.5 9.8" />
                </svg>
              ),
            },
            {
              key: 'refer',
              onClick: () => setShowReferModal(true),
              label: 'Refer & Earn',
              highlighted: false,
              cardBg: '',
              cardBorder: 'border-slate-200/80',
              waveTop: '#FCE4F2',
              waveBottom: '#F5B5DA',
              icon: (
                <svg viewBox="0 0 24 24" className="w-8 h-8 text-[#E11D48]" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="9.5" cy="7.5" r="3.8" />
                  <path d="M3 20.5v-1.8a4.2 4.2 0 0 1 4.2-4.2h4.6a4.2 4.2 0 0 1 4.2 4.2v1.8" />
                  <path d="M19 8v5" />
                  <path d="M16.5 10.5h5" />
                </svg>
              ),
            },
          ].map((tile) => {
            const tileClasses = tile.highlighted
              ? `relative overflow-hidden bg-gradient-to-b ${tile.cardBg} text-white border ${tile.cardBorder} ring-1 ring-inset ring-white/25 shadow-[0_6px_16px_rgba(244,119,22,0.35)]`
              : `relative overflow-hidden bg-white text-[#10264B] border ${tile.cardBorder} ring-1 ring-inset ring-white shadow-[0_4px_12px_rgba(16,38,75,0.06)]`;
            const innerContent = (
              <>
                {!tile.highlighted && tile.waveBottom && (
                  <svg
                    viewBox="0 0 140 60"
                    preserveAspectRatio="none"
                    className="absolute bottom-0 inset-x-0 w-full h-[28%] pointer-events-none"
                    aria-hidden="true"
                  >
                    <defs>
                      <linearGradient id={`tileWave-${tile.key}`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={tile.waveTop} />
                        <stop offset="100%" stopColor={tile.waveBottom} />
                      </linearGradient>
                    </defs>
                    <path
                      d="M0,18 Q36,4 72,18 T140,12 L140,60 L0,60 Z"
                      fill={`url(#tileWave-${tile.key})`}
                      opacity="0.95"
                    />
                  </svg>
                )}
                <div className="relative z-10 flex items-center justify-center scale-95 sm:scale-105">{tile.icon}</div>
                <span className={`relative z-10 text-[clamp(11px,3.1vw,13px)] font-black tracking-[-0.01em] leading-tight ${tile.highlighted ? 'text-white' : 'text-[#081B3A]'}`}>
                  {tile.label}
                </span>
              </>
            );
            const tilePosClasses = tile.highlighted ? 'py-3 sm:py-4' : 'pt-2.5 pb-6 sm:pt-3 sm:pb-7';
            return tile.to ? (
              <Link
                key={tile.key}
                to={tile.to}
                className={`${tileClasses} ${tilePosClasses} rounded-2xl px-1.5 sm:px-3 min-h-[86px] sm:min-h-[104px] h-full flex flex-col items-center justify-center text-center gap-1.5 active:scale-[0.97] transition-all`}
              >
                {innerContent}
              </Link>
            ) : (
              <button
                key={tile.key}
                type="button"
                onClick={tile.onClick}
                className={`${tileClasses} ${tilePosClasses} rounded-2xl px-1.5 sm:px-3 min-h-[86px] sm:min-h-[104px] h-full flex flex-col items-center justify-center text-center gap-1.5 active:scale-[0.97] transition-all cursor-pointer`}
              >
                {innerContent}
              </button>
            );
          })}
        </div>

        {/* 5. Your Progress Card */}
        <div className="bg-white rounded-2xl px-3.5 sm:px-4 py-3 sm:py-3.5 border border-slate-200/80 ring-1 ring-inset ring-white shadow-[0_4px_14px_rgba(16,38,75,0.06)] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            <div className="flex items-center space-x-1.5 sm:space-x-2">
              <BarChart2 className="w-4 h-4 text-[#F47716] flex-shrink-0" strokeWidth={2.75} />
              <span className="text-[13px] sm:text-sm font-black text-[#081B3A]">Your Progress</span>
            </div>
            <span className="text-[10.5px] sm:text-xs font-bold text-[#081B3A] text-right">
              {completedExamsCount} of {totalTracked} Certifications Completed
            </span>
          </div>

          <div className="flex items-center space-x-2 sm:space-x-3">
            <div className="flex-1 bg-slate-200/90 rounded-full h-3 sm:h-3.5 overflow-hidden shadow-inner p-0.5">
              <div
                className="bg-gradient-to-r from-[#FF9F2E] via-[#F47716] to-[#DF5800] h-full rounded-full transition-all duration-500"
                style={{ width: `${totalTracked > 0 ? Math.max(progressPercent, completedExamsCount > 0 ? 10 : 0) : 0}%` }}
              />
            </div>
            <span className="text-xs sm:text-sm font-extrabold text-[#DF5800] min-w-[36px] text-right">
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

        {/* Desktop Re-Enrollment Required Banner for Failed Exams */}
        {reEnrollRequiredItems.length > 0 && (
          <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 sm:p-5 shadow-sm space-y-3">
            {reEnrollRequiredItems.map((ee: any) => (
              <div key={ee.examId || ee.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-rose-600 text-white">
                      Result: Exam Failed
                    </span>
                    <h4 className="text-sm font-black text-rose-950">
                      {ee.examName || ee.certificationName} • {ee.examLevel || ee.certificationLevel || 'Standard'}
                    </h4>
                  </div>
                  <p className="text-xs font-semibold text-rose-800">
                    Complete the re-enrollment payment to unlock your next examination attempt.
                  </p>
                </div>
                <Link
                  to={`/portal/certifications?reenroll=1&focusExam=${encodeURIComponent(ee.examId || '')}`}
                  className="px-5 py-2.5 rounded-xl bg-[#F47716] hover:bg-[#DC660E] text-white text-xs font-extrabold shadow-sm flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Re-Enroll / Retake Exam</span>
                </Link>
              </div>
            ))}
          </div>
        )}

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
                    <span className={`inline-flex items-center space-x-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold ${
                      completedExams[0]?.feedbackPending ? 'bg-amber-600 text-white' : 'bg-emerald-600 text-white'
                    }`}>
                      <CheckCircle2 className="w-3 h-3" />
                      <span>{completedExams[0]?.feedbackPending ? 'Submitted • Feedback Pending' : 'Done • Exam Completed'}</span>
                    </span>
                    {!completedExams[0]?.feedbackPending && (
                      <span className="text-xs font-bold text-emerald-700">
                        Score: {completedExams[0]?.percentage ?? completedExams[0]?.score ?? 100}%
                      </span>
                    )}
                  </div>
                  <div>
                    <h4 className="text-sm font-bold text-[#10264B]">{completedExams[0]?.examName}</h4>
                    <p className="text-xs text-gray-500 font-mono">({completedExams[0]?.certificationCode})</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {completedExams[0]?.feedbackPending && completedExams[0]?.attemptId ? (
                      <Link
                        to={`/portal/exams/${encodeURIComponent(completedExams[0].attemptId)}/feedback`}
                        className="inline-flex items-center space-x-1.5 px-4 py-2 bg-[#F47716] hover:bg-[#DC660E] text-white text-xs font-bold rounded-lg shadow-sm transition-all"
                      >
                        <span>Submit Feedback to View Result</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </Link>
                    ) : (
                      <Link
                        to="/portal/exams"
                        className="inline-flex items-center space-x-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg shadow-sm transition-all"
                      >
                        <span>View Completed Exams</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </Link>
                    )}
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
                  Explore the AIICQB certification catalog and enroll in high-demand international programs to start your certification journey.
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
                          {(exam?.isReEnrollment || Number(exam?.reEnrollmentCount || 0) > 0) && (
                            <span className="text-[9px] px-1.5 py-0.5 rounded bg-purple-50 text-purple-700 font-bold border border-purple-200">
                              Re-Enrolled • Attempt Ready
                            </span>
                          )}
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
              <Link
                to="/portal/exams"
                className="w-full py-2.5 bg-slate-50 hover:bg-[#10264B] hover:text-white text-[#10264B] text-xs font-bold rounded-lg border border-gray-200 transition-colors flex items-center justify-center space-x-1"
              >
                <span>{upcomingExams.length > 0 ? 'View Details & Guidelines' : 'Go to My Exams'}</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </Link>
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
                Advance your career with AIICQB's global professional certifications in Data Science, Cloud, DevOps, and Cybersecurity.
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
                  value={`https://aiicqb.org/register?ref=${candidateId || 'AIICQB'}`}
                  className="bg-transparent text-xs text-gray-700 flex-1 outline-none font-mono select-all truncate"
                />
                <button
                  onClick={() => {
                    navigator.clipboard.writeText(`https://aiicqb.org/register?ref=${candidateId || 'AIICQB'}`);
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

