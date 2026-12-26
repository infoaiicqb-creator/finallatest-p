import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { api, getAuthToken } from '../../services/api';
import { Certification, Certificate } from '../../types';
import { RazorpayModal } from '../../components/RazorpayModal';
import { CertificateModal } from '../../components/CertificateModal';
import { SelectExamLevelModal } from '../../components/SelectExamLevelModal';
import { formatUsd, getInrPrice, getUsdPrice } from '../../utils/currency';
import { useExamEnrollmentSync } from '../../hooks/useExamEnrollmentSync';
import { useFirestoreRealtimeSync } from '../../hooks/useFirestoreRealtimeSync';
import { getPortalCache, setPortalCache } from '../../utils/portalDataCache';
import {
  fetchCandidateCertificatesFromClientFirestore,
  fetchCandidateEnrollmentsFromClientFirestore,
} from '../../utils/firestoreEnrollmentSync';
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
  GraduationCap,
  Loader2,
  CalendarCheck,
  FileCheck2,
  X,
  SlidersHorizontal,
  Layers,
  Clock,
  FileText,
  ArrowRight,
  Gem,
  AlertTriangle,
  RotateCcw,
} from 'lucide-react';

export const CandidateCertifications: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, candidate, examEnrollments: authExamEnrollments, loading: authLoading } = useAuth();
  const fetchSeqRef = useRef(0);
  const cacheScope = user?.uid || (user as any)?.id || candidate?.candidateId || 'anon';
  const cachedMyCerts = getPortalCache<{
    certifications?: Certification[];
    examLevelsCatalog?: any[];
    enrolledCertIds?: string[];
    pendingCertIds?: string[];
    failedCertIds?: string[];
    completedCertIds?: string[];
    candidateCertificates?: Certificate[];
    candidateEnrollments?: any[];
    examEnrollments?: any[];
  }>(cacheScope, 'my_certifications');
  const cachedPublicPricing = getPortalCache<{ certifications?: Certification[] }>('public', 'pricing_all');

  const initialEnrollmentSeed = React.useMemo(() => {
    const ees = cachedMyCerts?.examEnrollments || (Array.isArray(authExamEnrollments) ? authExamEnrollments : []);
    const enrIds: string[] = [];
    const compIds: string[] = [];
    for (const ee of ees) {
      if (!ee) continue;
      const pSt = String(ee.paymentStatus || '').toUpperCase();
      const eSt = String(ee.examStatus || '').toUpperCase();
      if (eSt === 'COMPLETED' && ee.result?.passed !== false) {
        if (ee.examId) compIds.push(ee.examId);
      } else if (pSt === 'PAID' || pSt === 'SUCCESS') {
        if (ee.examId) enrIds.push(ee.examId);
        if (ee.examCode) enrIds.push(ee.examCode);
      }
    }
    return {
      ees,
      enrIds: cachedMyCerts?.enrolledCertIds || Array.from(new Set(enrIds)).filter((id) => !compIds.includes(id)),
      compIds: cachedMyCerts?.completedCertIds || Array.from(new Set(compIds)),
    };
  }, []);

  const seededCertsList = cachedMyCerts?.certifications || cachedPublicPricing?.certifications || [];
  const seededLevelsList =
    cachedMyCerts?.examLevelsCatalog ||
    seededCertsList.flatMap((c: any) =>
      (Array.isArray(c.levels) ? c.levels : []).map((l: any) => ({
        ...l,
        certificationId: c.id,
        certificationCode: c.code,
      }))
    );

  const [certifications, setCertifications] = useState<Certification[]>(seededCertsList);
  const [loading, setLoading] = useState(() => seededCertsList.length === 0);
  const [pricingError, setPricingError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedDomain, setSelectedDomain] = useState('All');
  const [activeTab, setActiveTab] = useState<'all' | 'enrolled' | 'completed'>('all');
  const [selectedLevelFilter, setSelectedLevelFilter] = useState<'All' | 'foundation' | 'professional' | 'expert'>('All');
  const [showAllAvailableWithReEnroll, setShowAllAvailableWithReEnroll] = useState(false);

  useEffect(() => {
    if (searchParams.get('reenroll') === '1') {
      setActiveTab('all');
      setShowAllAvailableWithReEnroll(false);
    }
  }, [searchParams]);
  const [examLevelsCatalog, setExamLevelsCatalog] = useState<any[]>(seededLevelsList);
  const [initialLevelModalId, setInitialLevelModalId] = useState<'foundation' | 'professional' | 'expert'>('professional');
  const [showMobileFilterMenu, setShowMobileFilterMenu] = useState(false);

  // Candidate status (Level-Scoped Enrolled, Pending, Failed & Completed)
  const [enrolledCertIds, setEnrolledCertIds] = useState<string[]>(initialEnrollmentSeed.enrIds);
  const [pendingCertIds, setPendingCertIds] = useState<string[]>(cachedMyCerts?.pendingCertIds || []);
  const [failedCertIds, setFailedCertIds] = useState<string[]>(cachedMyCerts?.failedCertIds || []);
  const [completedCertIds, setCompletedCertIds] = useState<string[]>(initialEnrollmentSeed.compIds);
  const [candidateCertificates, setCandidateCertificates] = useState<Certificate[]>(cachedMyCerts?.candidateCertificates || []);
  const [candidateEnrollments, setCandidateEnrollments] = useState<any[]>(cachedMyCerts?.candidateEnrollments || []);
  const [examEnrollments, setExamEnrollments] = useState<any[]>(initialEnrollmentSeed.ees);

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

  useFirestoreRealtimeSync(
    ['certifications', 'examLevels', 'systemSettings'],
    () => {
      loadData();
    },
    [searchTerm, selectedDomain, authLoading, user?.uid],
    1000
  );

  const loadData = async () => {
    const seq = ++fetchSeqRef.current;
    const isAuthed = !authLoading && Boolean(user || getAuthToken());
    try {
      if (certifications.length === 0) setLoading(true);
      setPricingError(null);
      const [certRes, statusRes] = await Promise.all([
        api.getCertificationPricing({
          search: searchTerm,
          domain: selectedDomain === 'All Categories' ? 'All' : selectedDomain,
          publicOnly: 'true',
        }).catch(() => ({ success: false, certifications: [], message: 'Unable to reach pricing API.' })),
        isAuthed
          ? api.getCandidateCertificationStatus().catch(() => ({ success: false, enrolledCertIds: [], completedCertIds: [] }))
          : Promise.resolve({ success: false, skippedAuth: true, enrolledCertIds: [], completedCertIds: [] }),
      ]);

      if (seq !== fetchSeqRef.current) return;

      if (certRes.success && Array.isArray(certRes.certifications)) {
        setCertifications(certRes.certifications);
        const derivedLevels = certRes.certifications.flatMap((c: any) =>
          (Array.isArray(c.levels) ? c.levels : []).map((l: any) => ({
            ...l,
            certificationId: c.id,
            certificationCode: c.code,
          }))
        );
        setExamLevelsCatalog(derivedLevels);
        if (!searchTerm && selectedDomain === 'All') {
          setPortalCache('public', 'pricing_all', { certifications: certRes.certifications, pricingItems: (certRes as any).items || [] });
          setPortalCache(cacheScope, 'my_certifications', {
            ...(getPortalCache(cacheScope, 'my_certifications') || {}),
            certifications: certRes.certifications,
            examLevelsCatalog: derivedLevels,
          });
        }
      } else {
        setPricingError((certRes as any)?.message || 'Unable to load approved certification pricing from database.');
      }

      if (statusRes.success) {
        const freshCompleted = Array.isArray((statusRes as any).completedExamIds)
          ? (statusRes as any).completedExamIds
          : (Array.isArray(statusRes.completedCertIds) ? statusRes.completedCertIds : []);
        const freshEnrolledRaw = Array.isArray((statusRes as any).enrolledExamIds)
          ? (statusRes as any).enrolledExamIds
          : (Array.isArray(statusRes.enrolledCertIds) ? statusRes.enrolledCertIds : []);
        const combinedExamEnrollments = Array.isArray((statusRes as any).examEnrollments) ? [...(statusRes as any).examEnrollments] : [];
        const combinedCerts = Array.isArray(statusRes.certificates) ? [...statusRes.certificates] : [];

        const freshEnrolled: string[] = Array.from(
          new Set<string>(freshEnrolledRaw.map((id: any) => String(id)))
        ).filter((id: string) => !freshCompleted.includes(id));
        const nextPending = Array.isArray((statusRes as any).pendingExamIds)
          ? (statusRes as any).pendingExamIds
          : (Array.isArray(statusRes.pendingCertIds) ? statusRes.pendingCertIds : []);
        const nextFailed = Array.isArray((statusRes as any).failedExamIds)
          ? (statusRes as any).failedExamIds
          : (Array.isArray((statusRes as any).failedCertIds) ? (statusRes as any).failedCertIds : []);

        setEnrolledCertIds(freshEnrolled);
        setCompletedCertIds(freshCompleted);
        if (Array.isArray(statusRes.enrollments)) {
          setCandidateEnrollments(statusRes.enrollments);
        }
        if (combinedExamEnrollments.length > 0 || Array.isArray((statusRes as any).examEnrollments)) {
          setExamEnrollments(combinedExamEnrollments);
        }
        setPendingCertIds(nextPending);
        setFailedCertIds(nextFailed);
        if (combinedCerts.length > 0 || Array.isArray(statusRes.certificates)) {
          setCandidateCertificates(combinedCerts);
        }
        setPortalCache(cacheScope, 'my_certifications', {
          ...(getPortalCache(cacheScope, 'my_certifications') || {}),
          enrolledCertIds: freshEnrolled,
          completedCertIds: freshCompleted,
          pendingCertIds: nextPending,
          failedCertIds: nextFailed,
          candidateEnrollments: Array.isArray(statusRes.enrollments) ? statusRes.enrollments : candidateEnrollments,
          examEnrollments: combinedExamEnrollments,
          candidateCertificates: combinedCerts,
        });
      } else if (isAuthed && (user?.uid || user?.email)) {
        const [fsEnrollments, fsCerts] = await Promise.all([
          fetchCandidateEnrollmentsFromClientFirestore(user?.uid, user?.email, candidate?.candidateId || (user as any)?.candidateId),
          fetchCandidateCertificatesFromClientFirestore(user?.uid, user?.email, candidate?.candidateId || (user as any)?.candidateId),
        ]);
        if (seq !== fetchSeqRef.current) return;
        const freshCompleted: string[] = [];
        const extraEnrolledIds: string[] = [];
        fsEnrollments.forEach((ee: any) => {
          const pSt = String(ee?.paymentStatus || '').toUpperCase();
          const eSt = String(ee?.examStatus || '').toUpperCase();
          if (eSt === 'COMPLETED' && ee?.result?.passed !== false) {
            if (ee.examId) freshCompleted.push(ee.examId);
          } else if (pSt === 'PAID' || pSt === 'SUCCESS') {
            if (ee.examId) extraEnrolledIds.push(ee.examId);
            if (ee.examCode) extraEnrolledIds.push(ee.examCode);
          }
        });
        setEnrolledCertIds(Array.from(new Set(extraEnrolledIds)).filter((id) => !freshCompleted.includes(id)));
        setCompletedCertIds(Array.from(new Set(freshCompleted)));
        if (fsEnrollments.length > 0) setExamEnrollments(fsEnrollments);
        if (fsCerts.length > 0) setCandidateCertificates(fsCerts);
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
        examFee: Number(matched.examFeeINR ?? matched.examFee ?? cert.examFeeINR ?? cert.examFee ?? 0),
        examFeeUSD: Number(matched.examFeeUSD ?? getUsdPrice(matched, getUsdPrice(cert))),
        examDuration: Number(matched.examDuration || parseInt(cert.duration) || 90),
        passingPercentage: Number(matched.passingPercentage ?? matched.passingThreshold ?? cert.passingCriteria ?? 50),
        totalQuestions: Number(matched.totalQuestions || (desiredKey === 'foundation' ? 50 : desiredKey === 'expert' ? 100 : 75)),
        taxPercentage: Number(matched.taxPercentage || 0),
      };
    }
    const defaultDur = desiredKey === 'foundation' ? 60 : desiredKey === 'expert' ? 120 : 90;
    const defaultQs = desiredKey === 'foundation' ? 50 : desiredKey === 'expert' ? 100 : 75;
    const defaultPass = 50;
    return {
      levelId: desiredKey === 'foundation' ? 'lvl_fnd' : desiredKey === 'expert' ? 'lvl_exp' : 'lvl_prf',
      levelName: canonicalLevelName(desiredKey),
      levelKey: desiredKey,
      examFee: getInrPrice(cert, 0),
      examFeeUSD: getUsdPrice(cert, 0),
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
    isExhaustedMax: boolean;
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
          !e?.supersededByEnrollmentId &&
          (e?.examId === examId ||
            (((e?.certificationId === cert.id || normalize(e?.certificationCode) === certCodeClean) &&
              normalizeLevelKey(e?.certificationLevel || e?.examLevel || e?.levelName) === lvlKey)))
      );

      const matchedEe = examEnrollments.find(
        (ee) =>
          ee?.examId === examId ||
          (ee?.certificationId === cert.id && normalizeLevelKey(ee?.examLevel || ee?.certificationLevel) === lvlKey)
      );

      const isExhaustedMax =
        !Boolean(matchedCertificate) &&
        (['EXAM FAILED', 'EXAM_FAILED', 'FAILED_MAX_ATTEMPTS', 'EXHAUSTED'].includes(String(matchedEe?.examStatus || '').toUpperCase()) ||
          ['EXAM FAILED', 'EXAM_FAILED', 'FAILED_MAX_ATTEMPTS'].includes(String(matchedEe?.enrollmentStatus || '').toUpperCase()) ||
          ['exhausted', 'exam_failed'].includes(String(matchedEnrollment?.status || '').toLowerCase()) ||
          ['EXAM FAILED', 'EXAM_FAILED', 'FAILED_MAX_ATTEMPTS'].includes(String(matchedEnrollment?.examStatus || '').toUpperCase()) ||
          Boolean(matchedEnrollment?.isExhausted) ||
          Boolean(matchedEnrollment?.reEnrollRequired) ||
          Boolean(matchedEe?.reEnrollRequired) ||
          (matchedEe?.attemptsRemaining === 0 && Number(matchedEe?.attemptsCompleted || 0) > 0) ||
          (matchedEnrollment?.attemptsRemaining === 0 && Number(matchedEnrollment?.attemptsCompleted || 0) > 0));

      const completed =
        Boolean(matchedCertificate) ||
        (String(matchedEe?.examStatus || '').toUpperCase() === 'PASSED' ||
          (String(matchedEe?.examStatus || '').toUpperCase() === 'COMPLETED' && matchedEe?.result?.passed !== false)) ||
        String(matchedEnrollment?.status || '').toLowerCase() === 'completed' ||
        String(matchedEnrollment?.examStatus || '').toUpperCase() === 'PASSED' ||
        completedCertIds.some((id) => id === examId || normalize(id) === normalize(examCode));

      const enrolled =
        !completed &&
        !isExhaustedMax &&
        (['PAID', 'ENROLLED', 'RE-ENROLLED', 'RE_ENROLLED', 'IN_PROGRESS'].includes(String(matchedEe?.examStatus || '').toUpperCase()) ||
          ['ACTIVE', 'ENROLLED', 'PAID', 'RE-ENROLLED', 'RE_ENROLLED'].includes(String(matchedEe?.enrollmentStatus || '').toUpperCase()) ||
          ['PAID', 'ENROLLED', 'RE-ENROLLED', 'RE_ENROLLED'].includes(String(matchedEe?.paymentStatus || '').toUpperCase()) ||
          (['paid', 'enrolled', 'active', 're-enrolled', 'in-progress', 'success'].includes(String(matchedEnrollment?.status || '').toLowerCase()) &&
            !matchedEnrollment?.isExhausted) ||
          enrolledCertIds.some((id) => id === examId || normalize(id) === normalize(examCode)));

      const pendingPayment =
        !completed &&
        !enrolled &&
        (['PAYMENT_PENDING', 'PENDING'].includes(String(matchedEe?.examStatus || '').toUpperCase()) ||
          pendingCertIds.some((id) => id === examId || normalize(id) === normalize(examCode)));

      const failedPayment =
        !completed &&
        !enrolled &&
        !pendingPayment &&
        (['PAYMENT_FAILED', 'FAILED', 'UNPAID'].includes(String(matchedEe?.examStatus || '').toUpperCase()) ||
          failedCertIds.some((id) => id === examId || normalize(id) === normalize(examCode)));

      const feeINR = enrolled
        ? (Number((matchedEnrollment as any)?.amount || matchedEe?.amount) || levelCfg.examFee || getInrPrice(cert, 0))
        : (levelCfg.examFee ?? getInrPrice(cert, 0));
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
        passingPercentage: Number(matchedEe?.passingPercentage ?? levelCfg.passingPercentage ?? cert.passingCriteria ?? 50),
        totalQuestions: levelCfg.totalQuestions,
        completed,
        enrolled,
        isExhaustedMax,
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
  const availableCerts = allExamLevelItems
    .filter((item) => !item.enrolled && !item.completed)
    .sort((a, b) => Number(b.isExhaustedMax) - Number(a.isExhaustedMax));
  const exhaustedReEnrollItems = availableCerts.filter((item) => item.isExhaustedMax);
  const focusExamParam = searchParams.get('focusExam') || '';
  const isReEnrollFocusActive =
    activeTab === 'all' &&
    exhaustedReEnrollItems.length > 0 &&
    (searchParams.get('reenroll') === '1' || !showAllAvailableWithReEnroll);
  const focusedReEnrollItems = (() => {
    if (!isReEnrollFocusActive) return availableCerts;
    const exactMatch = focusExamParam ? exhaustedReEnrollItems.filter((i) => i.examId === focusExamParam) : [];
    return exactMatch.length > 0 ? exactMatch : exhaustedReEnrollItems;
  })();

  const baseTabItems =
    activeTab === 'enrolled'
      ? enrolledCerts
      : activeTab === 'completed'
        ? completedCerts
        : focusedReEnrollItems;

  const displayCertifications = baseTabItems.filter(
    (item) => selectedLevelFilter === 'All' || item.levelKey === selectedLevelFilter
  );

  const handleCardAction = (item: ExamLevelCardItem, rawExamStatus: string, isRetakeReady: boolean) => {
    const { cert, levelKey: displayLevelKey, levelName: displayLevelName, examId, examCode: displayExamCode, levelCfg: activeLevelCfg, feeINR: displayInrFee, feeUSD: displayUsdFee, durationMinutes, passingPercentage: displayPassingPct, totalQuestions: displayTotalQuestions, completed, enrolled, matchedCertificate } = item;
    if (completed) {
      if (matchedCertificate) {
        const loggedName = user?.fullName || candidate?.fullName || '';
        const loggedId = user?.candidateId || candidate?.candidateId || '';
        setSelectedCertificateModal({
          ...matchedCertificate,
          candidateName: loggedName || matchedCertificate.candidateName,
          candidateId: loggedId || matchedCertificate.candidateId,
        } as any);
      } else {
        navigate('/portal/certificates');
      }
      return;
    }
    if (enrolled) {
      navigate(`/portal/exams?level=${encodeURIComponent(displayLevelName)}&cert=${encodeURIComponent(cert.id)}`, {
        state: {
          level: displayLevelName,
          examId,
          certificationId: cert.id,
          certificationCode: displayExamCode,
          openInstructions: true,
        },
      });
      return;
    }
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
      levelKey: displayLevelKey,
      isRetakeReady,
      rawExamStatus,
    });
  };

  return (
    <div className="space-y-6">
      {/* ============================================================ */}
      {/* MOBILE SCREEN LAYOUT (< md) - DYNAMIC CERTIFICATIONS PORTAL  */}
      {/* ============================================================ */}
      <div className="md:hidden space-y-3 max-w-xl mx-auto">
        {/* 1. Deep Royal Blue Hero Banner */}
        <div className="-mx-2.5 sm:-mx-5 -mt-2.5 sm:-mt-3.5 px-4 pt-4 pb-5 rounded-b-3xl bg-gradient-to-br from-[#062252] via-[#0B3C82] to-[#082A5E] text-white relative overflow-hidden shadow-[0_6px_20px_rgba(8,38,94,0.28)]">
          {/* Dotted World Globe + Bottom-Right Orange Swoosh */}
          <svg
            viewBox="0 0 180 110"
            preserveAspectRatio="xMaxYMax slice"
            className="absolute right-0 bottom-0 h-full w-44 pointer-events-none opacity-85"
            aria-hidden="true"
          >
            <defs>
              <radialGradient id="certHeroGlobeGlow" cx="72%" cy="55%" r="55%">
                <stop offset="0%" stopColor="#60B5FF" stopOpacity="0.45" />
                <stop offset="100%" stopColor="#082A5E" stopOpacity="0" />
              </radialGradient>
            </defs>
            <circle cx="132" cy="64" r="54" fill="url(#certHeroGlobeGlow)" />
            <g fill="#7CC4FF" opacity="0.65">
              {[
                [108, 28], [118, 25], [128, 24], [138, 25], [148, 28],
                [100, 36], [110, 35], [120, 34], [130, 34], [141, 35], [152, 37],
                [95, 46], [105, 45], [115, 44], [125, 44], [136, 45], [146, 46], [157, 49],
                [94, 56], [104, 55], [114, 55], [124, 55], [134, 55], [145, 56], [155, 58],
                [97, 66], [107, 65], [117, 65], [128, 65], [138, 66], [148, 67],
                [105, 76], [116, 75], [127, 75], [138, 76],
              ].map(([cx, cy], idx) => (
                <circle key={idx} cx={cx} cy={cy} r="1.5" />
              ))}
            </g>
            <path d="M72,110 Q130,96 180,46 L180,110 Z" fill="#F47716" opacity="0.95" />
            <path d="M100,110 Q145,100 180,64 L180,110 Z" fill="#FFA633" opacity="0.65" />
          </svg>

          <div className="relative z-10 flex items-center justify-between gap-2">
            <div className="min-w-0 flex-1 pr-2">
              <h1 className="text-[24px] font-black tracking-tight text-white leading-tight">
                Certifications
              </h1>
              <p className="text-[11.5px] text-slate-200/95 font-medium leading-snug mt-1">
                Explore, learn and get globally recognized AIICQB professional certifications.
              </p>
            </div>

            {/* Golden International Certification Seal */}
            <div className="relative w-20 h-20 flex-shrink-0 flex items-center justify-center mr-6">
              <svg viewBox="0 0 88 88" className="w-20 h-20 drop-shadow-md" aria-hidden="true">
                <circle cx="44" cy="44" r="30" fill="#072252" stroke="#F4C146" strokeWidth="2.4" />
                <circle cx="44" cy="44" r="27" fill="none" stroke="#FFE68C" strokeWidth="0.7" opacity="0.65" />
                <g fill="#F4C146">
                  <path d="M18,62 Q6,42 18,18" fill="none" stroke="#E5AA2B" strokeWidth="1.6" />
                  <path d="M12,52 Q5,46 8,40 Q14,44 12,52 Z" />
                  <path d="M10,41 Q3,35 7,28 Q13,33 10,41 Z" />
                  <path d="M12,29 Q7,22 12,16 Q16,22 12,29 Z" />
                  <path d="M70,62 Q82,42 70,18" fill="none" stroke="#E5AA2B" strokeWidth="1.6" />
                  <path d="M76,52 Q83,46 80,40 Q74,44 76,52 Z" />
                  <path d="M78,41 Q85,35 81,28 Q75,33 78,41 Z" />
                  <path d="M76,29 Q81,22 76,16 Q72,22 76,29 Z" />
                </g>
                <polygon points="38,31 40.5,26 44,29 47.5,26 50,31 38,31" fill="#FCE181" />
                <text x="44" y="42" textAnchor="middle" fill="#FFFFFF" fontSize="6" fontWeight="800" fontFamily="sans-serif">
                  International
                </text>
                <text x="44" y="50" textAnchor="middle" fill="#FFFFFF" fontSize="6" fontWeight="800" fontFamily="sans-serif">
                  Certification
                </text>
              </svg>
            </div>
          </div>
        </div>

        {/* Enrolled Success Alert on Mobile */}
        {enrolledSuccessBanner && (
          <div className="bg-emerald-50 border border-emerald-300 rounded-2xl p-3.5 shadow-sm space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start space-x-2.5">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 flex-shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-black text-emerald-950">Payment Confirmed & Exam Scheduled!</p>
                  <p className="text-[11px] text-emerald-800 leading-snug mt-0.5">
                    Enrolled in <strong>{enrolledSuccessBanner.name} ({enrolledSuccessBanner.code})</strong>. Added to <strong>My Exams</strong>.
                  </p>
                </div>
              </div>
              <button onClick={() => setEnrolledSuccessBanner(null)} className="p-1 text-[#F47716] cursor-pointer" aria-label="Dismiss">
                <X className="w-4 h-4 stroke-[3]" />
              </button>
            </div>
            <button
              onClick={() => navigate('/portal/exams')}
              className="w-full py-2 bg-[#10264B] text-white text-xs font-bold rounded-xl flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <span>View in My Exams</span>
              <ChevronRight className="w-4 h-4 text-[#F47716]" />
            </button>
          </div>
        )}

        {/* 2. Search Input + Funnel Filter Button */}
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[#081B3A] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={2.4} />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search certifications (e.g. Playwright, Java...)"
                className="w-full pl-9 pr-3.5 py-2.5 text-xs font-medium bg-white border border-slate-200/90 rounded-full shadow-xs text-[#081B3A] placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#F47716]/40"
              />
            </div>
            <button
              type="button"
              onClick={() => setShowMobileFilterMenu((v) => !v)}
              aria-label="Filter by Category"
              className={`w-10 h-10 rounded-2xl border shadow-xs flex items-center justify-center flex-shrink-0 transition-colors cursor-pointer ${
                showMobileFilterMenu || (selectedDomain !== 'All' && selectedDomain !== 'All Categories')
                  ? 'bg-[#F47716] border-[#F47716] text-white'
                  : 'bg-white border-slate-200/90 text-[#081B3A]'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" strokeWidth={2.4} />
            </button>
          </div>

          {showMobileFilterMenu && (
            <div className="bg-white rounded-2xl border border-slate-200 p-2.5 shadow-sm">
              <label className="block text-[10px] font-extrabold uppercase tracking-wider text-slate-500 mb-1">
                Filter Domain
              </label>
              <select
                value={selectedDomain}
                onChange={(e) => setSelectedDomain(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl font-bold text-[#081B3A] focus:outline-none"
              >
                {domainOptions.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* 3. Three Dynamic Pastel Tab Cards: Available | Enrolled | Completed */}
        <div className="grid grid-cols-3 gap-2">
          {[
            {
              key: 'all' as const,
              count: availableCerts.length,
              label: 'Available Certifications',
              bg: 'from-[#FFFDFB] via-[#FFF3E6] to-[#FFE5CC]',
              border: activeTab === 'all' ? 'border-[#F47716] ring-2 ring-[#F47716]/25' : 'border-[#F7C59A]',
              icon: <Layers className="w-5 h-5 text-[#F47716]" strokeWidth={2.3} />,
            },
            {
              key: 'enrolled' as const,
              count: enrolledCerts.length,
              label: 'Enrolled Certifications',
              bg: 'from-[#FAFCFF] via-[#ECF4FF] to-[#DBE9FF]',
              border: activeTab === 'enrolled' ? 'border-[#1D63D8] ring-2 ring-[#1D63D8]/25' : 'border-[#A9CEF9]',
              icon: <GraduationCap className="w-5 h-5 text-[#1D63D8]" strokeWidth={2.3} />,
            },
            {
              key: 'completed' as const,
              count: completedCerts.length,
              label: 'Completed Certifications',
              bg: 'from-[#FAFFFC] via-[#EBFCF1] to-[#D6F7E2]',
              border: activeTab === 'completed' ? 'border-[#16A34A] ring-2 ring-[#16A34A]/25' : 'border-[#9BE4B4]',
              icon: <CheckCircle2 className="w-5 h-5 text-[#16A34A]" strokeWidth={2.4} />,
            },
          ].map((tabCard) => (
            <button
              key={tabCard.key}
              type="button"
              onClick={() => setActiveTab(tabCard.key)}
              className={`rounded-2xl bg-gradient-to-b ${tabCard.bg} border ${tabCard.border} px-2 py-2.5 shadow-xs flex flex-col items-center justify-center text-center active:scale-[0.98] transition-all cursor-pointer`}
            >
              <div className="flex items-center justify-center gap-2 w-full">
                {tabCard.icon}
                <span className="text-[22px] font-black text-[#081B3A] leading-none">{tabCard.count}</span>
              </div>
              <span className="text-[10px] font-extrabold text-[#081B3A] leading-[1.2] mt-1.5">
                {tabCard.label}
              </span>
            </button>
          ))}
        </div>

        {/* 4. Exam Level Pill Filter Row (All 4 fit cleanly) */}
        <div className="flex flex-wrap items-center gap-1.5 pb-0.5">
          <span className="text-[10.5px] font-black text-[#081B3A] flex items-center gap-1 flex-shrink-0 mr-0.5">
            <Layers className="w-3.5 h-3.5 text-[#F47716]" strokeWidth={2.5} />
            <span>Exam Level</span>
          </span>
          {[
            { id: 'All' as const, label: 'All Levels', dot: null },
            { id: 'foundation' as const, label: 'Foundation', dot: 'bg-blue-600' },
            { id: 'professional' as const, label: 'Professional', dot: 'bg-[#F47716]' },
            { id: 'expert' as const, label: 'Expert', dot: 'gem' },
          ].map((lvl) => {
            const active = selectedLevelFilter === lvl.id;
            const pillStyle =
              lvl.id === 'All'
                ? active
                  ? 'bg-[#082454] text-white border-[#082454]'
                  : 'bg-white text-[#081B3A] border-slate-200'
                : lvl.id === 'foundation'
                  ? active
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-blue-50/90 text-blue-700 border-blue-200'
                  : lvl.id === 'professional'
                    ? active
                      ? 'bg-[#F47716] text-white border-[#F47716]'
                      : 'bg-orange-50/90 text-[#DF5D00] border-orange-200'
                    : active
                      ? 'bg-purple-700 text-white border-purple-700'
                      : 'bg-purple-50/90 text-purple-700 border-purple-200';
            return (
              <button
                key={lvl.id}
                type="button"
                onClick={() => setSelectedLevelFilter(lvl.id)}
                className={`flex-shrink-0 px-2 sm:px-2.5 py-1 rounded-full border text-[10px] sm:text-[10.5px] font-extrabold flex items-center gap-1 shadow-2xs transition-all cursor-pointer ${pillStyle}`}
              >
                {lvl.dot === 'gem' ? (
                  <Gem className={`w-3 h-3 ${active ? 'text-white' : 'text-purple-600'}`} />
                ) : lvl.dot ? (
                  <span className={`w-2 h-2 rounded-full ${active ? 'bg-white' : lvl.dot}`} />
                ) : null}
                <span>{lvl.label}</span>
              </button>
            );
          })}
        </div>

        {/* Re-Enrollment Focus Notice when 3/3 Failed Exam exists */}
        {activeTab === 'all' && exhaustedReEnrollItems.length > 0 && (
          <div className="bg-rose-50 border border-rose-200 rounded-2xl p-3 shadow-2xs space-y-2">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 flex-shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0">
                <p className="text-[11.5px] font-black text-rose-900">
                  {isReEnrollFocusActive
                    ? 'Exam Failed – Re-Enrollment Payment Required'
                    : `${exhaustedReEnrollItems.length} Failed Examination Eligible for Re-Enrollment`}
                </p>
                <p className="text-[10.5px] text-rose-700 leading-snug mt-0.5">
                  {isReEnrollFocusActive
                    ? 'Showing only the specific failed examination requiring re-enrollment. Complete payment to unlock your next exam attempt.'
                    : 'Browsing all available certifications.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                if (isReEnrollFocusActive) {
                  setShowAllAvailableWithReEnroll(true);
                  if (searchParams.has('reenroll') || searchParams.has('focusExam')) setSearchParams({});
                } else {
                  setShowAllAvailableWithReEnroll(false);
                }
              }}
              className="w-full py-1.5 px-3 rounded-xl bg-white border border-rose-200 text-[10.5px] font-extrabold text-rose-800 shadow-2xs cursor-pointer"
            >
              {isReEnrollFocusActive
                ? `View All Available Certifications (${availableCerts.length})`
                : `Show Failed Re-Enrollment Only (${exhaustedReEnrollItems.length})`}
            </button>
          </div>
        )}

        {/* 5. Mobile Dynamic Certification Level Cards */}
        {pricingError && displayCertifications.length === 0 ? (
          <div className="bg-white rounded-2xl border border-rose-200 p-6 text-center space-y-2.5 shadow-xs">
            <h3 className="text-sm font-black text-rose-800">Unable to Load Approved Pricing</h3>
            <p className="text-xs text-rose-600">{pricingError}</p>
            <button
              type="button"
              onClick={loadData}
              className="px-4 py-2 rounded-xl bg-[#F47716] text-white text-xs font-bold cursor-pointer"
            >
              Retry
            </button>
          </div>
        ) : loading && displayCertifications.length === 0 ? null : displayCertifications.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-3 shadow-xs">
            <div className="w-12 h-12 rounded-2xl bg-orange-50 text-[#F47716] flex items-center justify-center mx-auto">
              <Award className="w-6 h-6" />
            </div>
            <h3 className="text-sm font-black text-[#081B3A]">
              {activeTab === 'enrolled'
                ? 'No enrolled certifications yet'
                : activeTab === 'completed'
                  ? 'No completed certifications yet'
                  : 'No matching certifications found'}
            </h3>
            <p className="text-xs text-slate-500">
              {activeTab === 'enrolled'
                ? 'Browse Available Certifications and tap Enroll Now to schedule your exam.'
                : activeTab === 'completed'
                  ? 'Complete your scheduled exam to unlock your verified certificate.'
                  : 'Try clearing your search or changing the Exam Level filter.'}
            </p>
            {activeTab !== 'all' && (
              <button
                onClick={() => setActiveTab('all')}
                className="px-4 py-2 bg-[#F47716] text-white text-xs font-extrabold rounded-full shadow-sm cursor-pointer"
              >
                Browse Available Certifications
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {displayCertifications.map((item) => {
              const {
                cert,
                levelKey: displayLevelKey,
                levelName: displayLevelName,
                examCode: displayExamCode,
                feeINR: displayInrFee,
                feeUSD: displayUsdFee,
                durationMinutes,
                passingPercentage: displayPassingPct,
                totalQuestions: displayTotalQuestions,
                completed,
                enrolled,
                isExhaustedMax,
                pendingPayment,
                failedPayment,
                enrollment,
                examEnrollment,
              } = item;
              const rawExamStatus = (examEnrollment?.examStatus || enrollment?.examStatus || 'NOT_STARTED').toUpperCase();
              const isReEnrolledFlag = Boolean(enrollment?.isReEnrollment || examEnrollment?.isReEnrollment || rawExamStatus === 'RE-ENROLLED');
              const isRetakeReady = false;
              const examStatusLabel =
                rawExamStatus === 'COMPLETED' || rawExamStatus === 'PASSED'
                  ? 'Passed'
                  : rawExamStatus === 'IN_PROGRESS'
                    ? 'IN_PROGRESS'
                    : isReEnrolledFlag
                      ? 'Re-Enrolled'
                      : 'Enrolled';
              const isExpert = displayLevelKey === 'expert';
              const isFoundation = displayLevelKey === 'foundation';
              const waveFill = isExpert ? '#EDE5FF' : isFoundation ? '#E3EFFF' : '#FFEDD9';
              const levelPillClasses = completed
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : isExpert
                  ? 'bg-purple-50 text-purple-700 border-purple-200'
                  : isFoundation
                    ? 'bg-blue-50 text-blue-700 border-blue-200'
                    : 'bg-orange-50 text-[#DF5D00] border-orange-200';
              const ctaGradient = completed
                ? 'from-[#1CA950] to-[#0D8237]'
                : enrolled
                  ? isRetakeReady || rawExamStatus === 'IN_PROGRESS'
                    ? 'from-[#FFA12D] to-[#DF5800]'
                    : 'from-[#0E3675] to-[#071F48]'
                  : isExpert
                    ? 'from-[#9243EC] via-[#7B2AD8] to-[#5916B0]'
                    : 'from-[#FFA52B] via-[#F47716] to-[#DE5400]';
              const ctaLabel = completed
                ? 'View Certificate'
                : enrolled
                  ? rawExamStatus === 'IN_PROGRESS'
                    ? 'Resume Test'
                    : 'Start Test'
                  : isExhaustedMax
                    ? 'Re-Enroll / Retake'
                    : failedPayment
                      ? 'Retry Payment'
                      : pendingPayment
                        ? 'Complete Payment'
                        : 'Enroll Now';

              return (
                <div
                  key={item.key}
                  className={`relative overflow-hidden bg-white rounded-2xl border p-3.5 shadow-[0_4px_16px_rgba(16,38,75,0.06)] ${
                    completed ? 'border-emerald-200' : enrolled ? 'border-blue-200' : 'border-slate-200/90'
                  }`}
                >
                  {/* Subtle Corner Pastel Wave */}
                  <svg viewBox="0 0 180 60" preserveAspectRatio="none" className="absolute right-0 bottom-0 w-44 h-16 pointer-events-none opacity-75" aria-hidden="true">
                    <path d="M20,60 Q95,45 180,0 L180,60 Z" fill={waveFill} />
                  </svg>

                  {/* Top Row: Hex Badge + Cert Info + Laptop Graphic */}
                  <div className="relative z-10 flex items-start justify-between gap-2.5">
                    {/* Left Hexagon Medal + Level Pill */}
                    <div className="flex flex-col items-center flex-shrink-0 w-[96px]">
                      <svg viewBox="0 0 64 68" className="w-12 h-13 drop-shadow-xs" aria-hidden="true">
                        <path d="M22,42 L18,63 L27,57 L32,63 L32,42 Z" fill="#F47716" />
                        <path d="M42,42 L46,63 L37,57 L32,63 L32,42 Z" fill="#EA580C" />
                        <polygon points="32,4 54,16 54,40 32,52 10,40 10,16" fill="#0B2D64" stroke="#FFA52B" strokeWidth="3.5" />
                        <text x="32" y="33" textAnchor="middle" fill="#FFA52B" fontSize="14" fontWeight="900" fontFamily="monospace">
                          &lt;/&gt;
                        </text>
                      </svg>
                      <button
                        type="button"
                        onClick={() => {
                          if (!enrolled && !completed) {
                            setInitialLevelModalId(displayLevelKey);
                            setSelectedForLevelModal(cert);
                          }
                        }}
                        className={`mt-1 px-1.5 py-0.5 rounded-full border text-[8.5px] sm:text-[9.5px] font-extrabold flex items-center gap-0.5 whitespace-nowrap ${levelPillClasses}`}
                      >
                        <GraduationCap className="w-2.5 h-2.5 flex-shrink-0" />
                        <span>{displayLevelName}</span>
                      </button>
                    </div>

                    {/* Middle Title, Domain & Metrics */}
                    <div className="min-w-0 flex-1 space-y-1">
                      <h3 className="text-[13.5px] font-black text-[#081B3A] leading-tight">
                        {cert.name}
                      </h3>
                      <p className="text-[11px] font-mono font-bold text-slate-600 leading-none">
                        ({displayExamCode}®)
                      </p>
                      <p className="text-[11px] font-semibold text-slate-600 leading-snug">
                        {cert.domain}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-0.5 text-[10.5px] font-bold text-[#081B3A]">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3 text-slate-500" />
                          <span>{durationMinutes} Min</span>
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <FileText className="w-3 h-3 text-slate-500" />
                          <span>{displayTotalQuestions || 50} Qs</span>
                        </span>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#1BA84F] text-white text-[9.5px] font-extrabold">
                          <CheckCircle2 className="w-2.5 h-2.5" />
                          <span>Pass: {displayPassingPct}%</span>
                        </span>
                      </div>
                    </div>

                    {/* Right Domain Laptop Graphic */}
                    <div className="flex-shrink-0 self-center">
                      <svg viewBox="0 0 64 52" className="w-14 h-12" aria-hidden="true">
                        <rect x="10" y="6" width="44" height="30" rx="3.5" fill="#EFF6FF" stroke="#1D63D8" strokeWidth="2.2" />
                        <path d="M4,38 H60 L56,43 H8 Z" fill="#2563EB" />
                        {isExpert ? (
                          <text x="32" y="25" textAnchor="middle" fill="#6D28D9" fontSize="12" fontWeight="900" fontFamily="monospace">
                            &lt;/&gt;
                          </text>
                        ) : (
                          <>
                            <path d="M19,14 H31 V23 Q25,29 19,23 Z" fill="#E11D48" />
                            <path d="M33,15 H45 V24 Q39,30 33,24 Z" fill="#16A34A" />
                          </>
                        )}
                      </svg>
                    </div>
                  </div>

                  {/* Enrolled / Pending / Failed Status Badges when relevant */}
                  {(enrolled || completed || pendingPayment || failedPayment || isExhaustedMax) && (
                    <div className="relative z-10 flex flex-wrap items-center gap-1.5 mt-2 text-[10px]">
                      {enrolled && (
                        <>
                          <span className="px-2 py-0.5 rounded-full font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            {isReEnrolledFlag ? 'Re-Enrollment Payment: Paid' : 'Payment: Paid'}
                          </span>
                          <span className="px-2 py-0.5 rounded-full font-bold bg-blue-50 text-blue-700 border border-blue-200">
                            Enrollment Status: {isReEnrolledFlag ? 'Re-Enrolled' : 'Paid'}
                          </span>
                          <span className="px-2 py-0.5 rounded-full font-bold bg-amber-50 text-amber-800 border border-amber-200">
                            {isReEnrolledFlag ? 'Next Attempt: Ready' : `Exam: ${examStatusLabel}`}
                          </span>
                          {isReEnrolledFlag && (
                            <span className="px-2 py-0.5 rounded-full font-bold bg-slate-100 text-slate-700 border border-slate-200">
                              Prev Attempt: Exam Failed
                            </span>
                          )}
                        </>
                      )}
                      {isExhaustedMax && (
                        <div className="w-full p-2 rounded-xl bg-rose-50/90 border border-rose-200 space-y-1">
                          <div className="flex flex-wrap items-center justify-between gap-1">
                            <span className="font-extrabold text-rose-800">
                              Previous Attempt: Failed (Payment Required to Retake)
                            </span>
                            <span className="px-2 py-0.5 rounded-full font-extrabold bg-rose-600 text-white text-[9.5px]">
                              Result: Exam Failed
                            </span>
                          </div>
                          {examEnrollment?.lastReEnrollmentPaymentStatus && ['failed', 'unpaid', 'cancelled', 'pending'].includes(String(examEnrollment.lastReEnrollmentPaymentStatus).toLowerCase()) && (
                            <p className="text-[9.5px] font-bold text-amber-800">
                              Last re-enrollment payment: {String(examEnrollment.lastReEnrollmentPaymentStatus)}. Complete payment verification to unlock.
                            </p>
                          )}
                        </div>
                      )}
                      {completed && (
                        <span className="px-2 py-0.5 rounded-full font-extrabold bg-emerald-600 text-white">
                          Done • Exam Completed
                        </span>
                      )}
                      {pendingPayment && (
                        <span className="px-2 py-0.5 rounded-full font-bold bg-amber-100 text-amber-800 border border-amber-300">
                          Payment Pending
                        </span>
                      )}
                      {failedPayment && (
                        <span className="px-2 py-0.5 rounded-full font-bold bg-rose-100 text-rose-800 border border-rose-300">
                          Payment Failed
                        </span>
                      )}
                    </div>
                  )}

                  {/* Trust Feature Row */}
                  <div className="relative z-10 mt-2.5 pt-2 border-t border-slate-100 flex items-center justify-between gap-1 text-[9.5px] font-bold text-[#081B3A]">
                    <span className="inline-flex items-center gap-1 truncate">
                      <CheckCircle2 className="w-3 h-3 text-[#1D63D8] flex-shrink-0" />
                      <span>Globally Recognized</span>
                    </span>
                    <span className="text-slate-300">|</span>
                    <span className="inline-flex items-center gap-1 truncate">
                      <CheckCircle2 className="w-3 h-3 text-[#1D63D8] flex-shrink-0" />
                      <span>Verifiable Certificate</span>
                    </span>
                    <span className="text-slate-300">|</span>
                    <span className="inline-flex items-center gap-1 truncate">
                      <CheckCircle2 className="w-3 h-3 text-[#1D63D8] flex-shrink-0" />
                      <span>Career Growth</span>
                    </span>
                  </div>

                  {/* Bottom Price + Action Pill */}
                  <div className="relative z-10 mt-2.5 flex items-center justify-between gap-3">
                    <div className="flex items-baseline gap-1.5 flex-shrink-0">
                      <span className="text-[10.5px] font-bold text-[#081B3A]">Exam Fee (USD)</span>
                      <span className="text-xl font-black text-[#081B3A] leading-none">
                        {(displayUsdFee > 0 || displayInrFee > 0)
                          ? formatUsd(displayUsdFee > 0 ? displayUsdFee : getUsdPrice({ examFeeINR: displayInrFee }, 0))
                          : 'Unavailable'}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleCardAction(item, rawExamStatus, isRetakeReady)}
                      className={`flex-1 py-2.5 px-3 rounded-full bg-gradient-to-r ${ctaGradient} text-white font-extrabold text-xs shadow-md flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform cursor-pointer`}
                    >
                      <GraduationCap className="w-4 h-4 flex-shrink-0" />
                      <span>{ctaLabel}</span>
                      <ArrowRight className="w-3.5 h-3.5 flex-shrink-0" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ============================================================ */}
      {/* DESKTOP SCREEN LAYOUT (>= md) - UNCHANGED FULL CATALOG VIEW  */}
      {/* ============================================================ */}
      <div className="hidden md:block space-y-6">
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

      {/* Re-Enrollment Focus Banner on Desktop */}
      {activeTab === 'all' && exhaustedReEnrollItems.length > 0 && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center flex-shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <p className="text-sm font-black text-rose-950">
                {isReEnrollFocusActive
                  ? 'Exam Failed – Re-Enrollment Payment Required'
                  : `${exhaustedReEnrollItems.length} Failed Examination Eligible for Re-Enrollment`}
              </p>
              <p className="text-xs text-rose-700 mt-0.5">
                {isReEnrollFocusActive
                  ? 'Showing only the specific failed examination below. Complete Razorpay payment to move it back to Enrolled Certifications and unlock your next attempt.'
                  : 'Currently browsing the full Available Certifications catalog.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              if (isReEnrollFocusActive) {
                setShowAllAvailableWithReEnroll(true);
                if (searchParams.has('reenroll') || searchParams.has('focusExam')) setSearchParams({});
              } else {
                setShowAllAvailableWithReEnroll(false);
              }
            }}
            className="px-4 py-2 rounded-xl bg-white hover:bg-rose-100/70 border border-rose-300 text-rose-900 font-bold text-xs shadow-2xs transition-colors whitespace-nowrap cursor-pointer"
          >
            {isReEnrollFocusActive
              ? `View All Available Certifications (${availableCerts.length})`
              : `Show Re-Enroll Only (${exhaustedReEnrollItems.length})`}
          </button>
        </div>
      )}

      {/* Certification Rows matching Image 2 #3 */}
      {pricingError && displayCertifications.length === 0 ? (
        <div className="bg-white rounded-2xl border border-rose-200 p-10 text-center space-y-3 shadow-xs">
          <h3 className="text-sm font-bold text-rose-800">Unable to Load Approved Pricing</h3>
          <p className="text-xs text-rose-600 max-w-md mx-auto">{pricingError}</p>
          <button
            type="button"
            onClick={loadData}
            className="px-4 py-2 bg-[#F47716] hover:bg-[#DC660E] text-white text-xs font-bold rounded-lg shadow-sm cursor-pointer"
          >
            Retry
          </button>
        </div>
      ) : loading && displayCertifications.length === 0 ? null : displayCertifications.length === 0 ? (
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
              isExhaustedMax,
              pendingPayment,
              failedPayment,
              matchedCertificate,
              enrollment,
              examEnrollment,
            } = item;
            const displayDurationText = `${durationMinutes} Minutes`;
            const rawExamStatus = (examEnrollment?.examStatus || enrollment?.examStatus || 'NOT_STARTED').toUpperCase();
            const isReEnrolledFlag = Boolean(enrollment?.isReEnrollment || examEnrollment?.isReEnrollment || rawExamStatus === 'RE-ENROLLED');
            const isRetakeReady = false;
            const examStatusLabel =
              rawExamStatus === 'COMPLETED' || rawExamStatus === 'PASSED'
                ? 'Passed'
                : rawExamStatus === 'IN_PROGRESS'
                  ? 'IN_PROGRESS'
                  : isReEnrolledFlag
                    ? 'Re-Enrolled'
                    : 'Enrolled';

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

                    {/* Enrolled Status Pills: Payment Paid | Enrollment Status | Re-Enrollment Summary */}
                    {enrolled && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>
                            {isReEnrolledFlag ? 'Re-Enrollment Payment: Paid' : 'Payment: Paid'}
                          </span>
                        </span>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-bold bg-blue-50 text-blue-700 border border-blue-200">
                          <span>Enrollment Status: {isReEnrolledFlag ? 'Re-Enrolled' : 'Paid'}</span>
                        </span>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-bold bg-amber-50 text-amber-800 border border-amber-200">
                          <span>
                            {isReEnrolledFlag ? 'Next Attempt: Ready' : `Exam: ${examStatusLabel}`}
                          </span>
                        </span>
                        {isReEnrolledFlag && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-bold bg-slate-100 text-slate-700 border border-slate-200">
                            <RotateCcw className="w-3 h-3 text-slate-500" />
                            <span>Prev Attempt: Exam Failed</span>
                          </span>
                        )}
                      </div>
                    )}

                    {/* Failed Exam Re-Enrollment Status Block */}
                    {isExhaustedMax && (
                      <div className="p-2.5 rounded-xl bg-rose-50/90 border border-rose-200 flex flex-wrap items-center gap-2 text-[11px]">
                        <span className="font-extrabold text-rose-900">
                          Re-Enrollment Payment Required for Next Attempt
                        </span>
                        <span className="px-2.5 py-0.5 rounded-full font-extrabold bg-rose-600 text-white text-[10px]">
                          Result: Exam Failed
                        </span>
                        {examEnrollment?.lastReEnrollmentPaymentStatus && ['failed', 'unpaid', 'cancelled', 'pending'].includes(String(examEnrollment.lastReEnrollmentPaymentStatus).toLowerCase()) && (
                          <span className="text-[10.5px] font-bold text-amber-800">
                            Last Re-Enrollment Payment: {String(examEnrollment.lastReEnrollmentPaymentStatus)}
                          </span>
                        )}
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
                      <span className="text-[10px] text-gray-400 sm:hidden block font-medium">Exam Fee (USD)</span>
                      <span className="text-base sm:text-lg font-black text-[#10264B]">
                        {(displayUsdFee > 0 || displayInrFee > 0)
                          ? formatUsd(displayUsdFee > 0 ? displayUsdFee : getUsdPrice({ examFeeINR: displayInrFee }, 0))
                          : 'Unavailable'}
                      </span>
                      <span className="text-[10px] text-gray-400 block font-semibold">USD</span>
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
                          {rawExamStatus === 'IN_PROGRESS' ? 'Resume Test >' : 'Start Test >'}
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
                        className="w-full sm:w-auto px-5 py-2.5 sm:py-2 bg-[#F47716] hover:bg-[#DC660E] text-white font-bold text-xs rounded-xl sm:rounded-lg shadow-sm transition-all flex items-center justify-center whitespace-nowrap cursor-pointer"
                      >
                        {isExhaustedMax
                          ? 'Re-Enroll / Retake Exam'
                          : failedPayment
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
      </div>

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
              setEnrolledCertIds((prev) => Array.from(new Set([...prev, enrolledScopedId, enrolledScopedCode])));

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

              api.getMySchedules().catch(() => { });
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
