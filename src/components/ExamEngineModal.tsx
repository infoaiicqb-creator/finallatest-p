import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { CertificateModal } from './CertificateModal';
import { RazorpayModal } from './RazorpayModal';
import { IdentityVerificationModal } from './ExamProctoring/IdentityVerificationModal';
import {
  analyzeFrameForProctoring,
  compareFaceDescriptors,
  initProctoringModels,
  preloadProctoringAssets,
} from '../services/aiProctoringService';
import {
  DisplayEnvironmentSnapshot,
  inspectDisplayEnvironment,
} from '../services/displayMonitorService';
import { canonicalLevelName, getLevelExamCode, getScopedExamId, normalizeLevelKey } from '../utils/examLevels';
import { syncCertificateToClientFirestore } from '../utils/firestoreEnrollmentSync';
import {
  clearExamVerificationForSchedule,
  getActiveExamVerification,
  getExamMediaStreams,
  setExamMediaStreams,
  stopAllExamMediaStreams,
} from '../utils/examMediaSession';
import {
  Clock,
  CheckCircle,
  CheckCircle2,
  AlertCircle,
  Flag,
  AlertTriangle,
  Award,
  Loader2,
  Maximize2,
  Minimize2,
  Code2,
  Check,
  ArrowLeft,
  Sparkles,
  X,
  RotateCcw,
  CreditCard,
  HelpCircle,
  Target,
  ShieldCheck,
  FileX,
  FileCheck,
  ClipboardList,
  Percent,
  Home,
  Play,
  Send,
  Info,
  Bookmark,
  ClipboardCheck,
  User,
  ChevronRight,
  ChevronLeft,
  Camera,
  Eye,
  Shield,
  Monitor,
  Video,
  GraduationCap,
  Calendar,
} from 'lucide-react';
import confetti from 'canvas-confetti';

interface ExamEngineModalProps {
  scheduleId: string;
  examLevel?: string;
  level?: string;
  certificationId?: string;
  preVerified?: {
    verificationId: string;
    verificationToken: string;
    matchScore: number;
    displaySnapshot?: DisplayEnvironmentSnapshot | null;
  };
  onClose: () => void;
  onExamCompleted: () => void;
}

export const ExamEngineModal: React.FC<ExamEngineModalProps> = ({ scheduleId, examLevel, level, certificationId, preVerified, onClose, onExamCompleted }) => {
  const navigate = useNavigate();
  const { user, candidate } = useAuth();
  const [loading, setLoading] = useState(true);
  const [accessError, setAccessError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submissionState, setSubmissionState] = useState<
    'idle' | 'submitting' | 'submitted' | 'awaiting_feedback' | 'error'
  >('idle');
  const [sessionData, setSessionData] = useState<any>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, any>>({});
  const [flagged, setFlagged] = useState<Record<string, boolean>>({});
  const [timeLeft, setTimeLeft] = useState(90 * 60); // Server-authoritative remaining seconds
  const [isAgreed, setIsAgreed] = useState(false);
  const [isExamStarted, setIsExamStarted] = useState(false);
  const [isTimeExpiredLocked, setIsTimeExpiredLocked] = useState(false);
  const [autoSubmittedNotice, setAutoSubmittedNotice] = useState(false);
  const [autoSubmittedSummary, setAutoSubmittedSummary] = useState<{
    submitTime?: string;
    answeredCount: number;
    unansweredCount: number;
    totalQuestions: number;
  } | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [result, setResult] = useState<any>(null);
  const [showCertificate, setShowCertificate] = useState(false);
  const [reEnrollPaymentData, setReEnrollPaymentData] = useState<any>(null);
  const [reEnrollLoading, setReEnrollLoading] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showSubmitConfirm, setShowSubmitConfirm] = useState(false);
  const [showFinalConfirmPopup, setShowFinalConfirmPopup] = useState(false);
  const [savingAndExiting, setSavingAndExiting] = useState(false);

  const [showIdentityVerification, setShowIdentityVerification] = useState(false);
  const [identityVerified, setIdentityVerified] = useState(false);
  const [mediaStream, setMediaStream] = useState<MediaStream | null>(null);
  const [screenStream, setScreenStream] = useState<MediaStream | null>(null);
  const [candidatePhoto, setCandidatePhoto] = useState<string>('');
  const [idCardPhoto, setIdCardPhoto] = useState<string>('');
  const [matchScore, setMatchScore] = useState<number>(0);
  const [proctorAlert, setProctorAlert] = useState<{
    message: string;
    type: string;
    details?: string;
    recoverableAction?: 'reverify_identity' | 'resume_screen_share' | 'enter_fullscreen' | 'recheck_displays' | null;
    timestamp: string;
  } | null>(null);
  const [proctorEvents, setProctorEvents] = useState<any[]>([]);
  const [showReverificationModal, setShowReverificationModal] = useState(false);
  const [proctorTelemetry, setProctorTelemetry] = useState<{
    aiModelStatus: 'loading' | 'active' | 'face_only' | 'unavailable';
    peopleDetectedCount: number;
    faceVisibilityStatus: 'visible' | 'not_visible' | 'left_camera_view' | 'multiple_faces' | 'unknown';
    identityMatchScore: number | null;
    connectedDisplaysCount: number;
    displayConfiguration: string;
    osAgentConnected: boolean;
    osAgentPlatform: string | null;
    hdmiOutputs: string[];
    screenShareActive: boolean;
    offlineQueueCount: number;
  }>({
    aiModelStatus: 'loading',
    peopleDetectedCount: 0,
    faceVisibilityStatus: 'unknown',
    identityMatchScore: null,
    connectedDisplaysCount: 1,
    displayConfiguration: 'single',
    osAgentConnected: false,
    osAgentPlatform: null,
    hdmiOutputs: [],
    screenShareActive: false,
    offlineQueueCount: 0,
  });

  const baselineDescriptorRef = useRef<number[] | null>(null);
  const proctorTelemetryRef = useRef(proctorTelemetry);
  const lastDisplaySnapshotRef = useRef<DisplayEnvironmentSnapshot | null>(null);

  const hasEnteredFullscreen = useRef(false);
  const sessionRequestIdRef = useRef(0);
  const isExamStartedRef = useRef(false);
  const resultRef = useRef<any>(null);
  const isTimeExpiredLockedRef = useRef(false);
  const submitInFlightRef = useRef(false);
  const hasSubmittedRef = useRef(false);
  const navigatedPostSubmitRef = useRef(false);
  const serverExpiresAtRef = useRef<number | null>(null);
  const clockOffsetMsRef = useRef<number>(0);
  const answersRef = useRef<Record<string, any>>({});
  const retryTimerRef = useRef<number | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const proctorVideoRef = useRef<HTMLVideoElement>(null);
  const proctorCanvasRef = useRef<HTMLCanvasElement>(null);

  const pendingExamStorageKey = `aicqb_pending_exam_${scheduleId}`;

  useEffect(() => {
    answersRef.current = answers;
  }, [answers]);

  useEffect(() => {
    isTimeExpiredLockedRef.current = isTimeExpiredLocked;
  }, [isTimeExpiredLocked]);

  useEffect(() => {
    isExamStartedRef.current = isExamStarted;
  }, [isExamStarted]);

  useEffect(() => {
    resultRef.current = result;
  }, [result]);

  useEffect(() => {
    mediaStreamRef.current = mediaStream;
  }, [mediaStream]);

  useEffect(() => {
    screenStreamRef.current = screenStream;
  }, [screenStream]);

  useEffect(() => {
    proctorTelemetryRef.current = proctorTelemetry;
  }, [proctorTelemetry]);

  useEffect(() => {
    loadSession();
  }, [scheduleId]);

  // Request fullscreen on mount if permitted by browser
  useEffect(() => {
    try {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen().then(() => {
          setIsFullscreen(true);
          hasEnteredFullscreen.current = true;
        }).catch(() => { });
      } else {
        setIsFullscreen(true);
        hasEnteredFullscreen.current = true;
      }
    } catch (e) { }

    return () => {
      try {
        if (document.fullscreenElement) {
          document.exitFullscreen().catch(() => { });
        }
      } catch (e) { }
    };
  }, []);

  const offlineProctorQueueKey = `aicqb_offline_proctor_queue_${scheduleId}`;

  const flushOfflineProctorQueue = async () => {
    try {
      const raw = localStorage.getItem(offlineProctorQueueKey);
      if (!raw) return;
      const queue = JSON.parse(raw);
      if (!Array.isArray(queue) || queue.length === 0) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

      const res = await api.logProctoringEvent({
        attemptId: sessionData?.attemptId,
        scheduleId,
        events: queue.map((evt: any) => ({ ...evt, syncedFromOfflineQueue: true })),
      });
      if (res?.success) {
        localStorage.removeItem(offlineProctorQueueKey);
        setProctorTelemetry((prev) => ({ ...prev, offlineQueueCount: 0 }));
      }
    } catch (_) {}
  };

  // Broadcast Proctoring Alert, Log Event to Firestore Backend, or Queue Offline
  const triggerProctorAlert = (
    eventType: string,
    details: string = '',
    extra?: {
      snapshot?: string | null;
      recoverableAction?: 'reverify_identity' | 'resume_screen_share' | 'enter_fullscreen' | 'recheck_displays' | null;
      displayMessage?: string;
      peopleCount?: number | null;
      faceVisible?: boolean | null;
      identityMatchScore?: number | null;
      displayCount?: number | null;
      displayConfiguration?: string | null;
      osAgentDetected?: boolean;
      hdmiOutputs?: string[];
      displays?: any[];
    }
  ) => {
    const timestamp = new Date().toLocaleTimeString();
    const alertObj = {
      message: extra?.displayMessage || eventType,
      type: eventType,
      details,
      recoverableAction: extra?.recoverableAction || null,
      timestamp,
    };
    setProctorAlert(alertObj);
    setProctorEvents(prev => [...prev.slice(-40), alertObj]);

    if (!extra?.recoverableAction) {
      setTimeout(() => {
        setProctorAlert(curr => (curr?.timestamp === timestamp ? null : curr));
      }, 5500);
    }

    const attemptId = sessionData?.attemptId || `att_${Date.now()}`;
    const clientEventId = `proc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const telemetrySnap = proctorTelemetryRef.current;
    const payload = {
      clientEventId,
      attemptId,
      scheduleId,
      examinationId: sessionData?.examId || sessionData?.schedule?.examId || certificationId || certCode,
      certificationId: certificationId || sessionData?.certificationId || sessionData?.schedule?.certificationId,
      certificationCode: certCode || sessionData?.certificationCode,
      certificationName: certName || sessionData?.certificationName,
      candidateId: user?.candidateId || candidate?.candidateId || '',
      candidateName: user?.fullName || 'Candidate',
      violationType: eventType,
      eventType,
      details,
      snapshot: extra?.snapshot || null,
      evidenceRef: extra?.snapshot || null,
      peopleCount: extra?.peopleCount !== undefined ? extra.peopleCount : telemetrySnap.peopleDetectedCount,
      faceVisible: extra?.faceVisible !== undefined ? extra.faceVisible : telemetrySnap.faceVisibilityStatus === 'visible',
      identityMatchScore: extra?.identityMatchScore !== undefined ? extra.identityMatchScore : telemetrySnap.identityMatchScore,
      displayCount: extra?.displayCount !== undefined ? extra.displayCount : telemetrySnap.connectedDisplaysCount,
      displayConfiguration: extra?.displayConfiguration || telemetrySnap.displayConfiguration,
      osAgentDetected: extra?.osAgentDetected !== undefined ? extra.osAgentDetected : telemetrySnap.osAgentConnected,
      hdmiOutputs: extra?.hdmiOutputs || telemetrySnap.hdmiOutputs,
      displays: extra?.displays || [],
      timestamp: new Date().toISOString(),
    };

    const enqueueOffline = () => {
      try {
        const existingRaw = localStorage.getItem(offlineProctorQueueKey);
        const queue = existingRaw ? JSON.parse(existingRaw) : [];
        const nextQueue = [...(Array.isArray(queue) ? queue : []).slice(-99), payload];
        localStorage.setItem(offlineProctorQueueKey, JSON.stringify(nextQueue));
        setProctorTelemetry((prev) => ({ ...prev, offlineQueueCount: nextQueue.length }));
      } catch (_) {}
    };

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      enqueueOffline();
      return;
    }

    api.logProctoringEvent(payload).catch(() => {
      enqueueOffline();
    });
  };

  // Monitor screen, fullscreen, tab switching, window focus, screen share interruption & offline flush
  useEffect(() => {
    if (!isExamStarted || result) return;

    const handleFsChange = () => {
      const inFs = !!document.fullscreenElement;
      setIsFullscreen(inFs);
      if (inFs) {
        hasEnteredFullscreen.current = true;
      } else {
        triggerProctorAlert('Fullscreen Exited', 'Candidate exited full-screen examination mode.', {
          recoverableAction: 'enter_fullscreen',
        });
      }
    };

    const handleVisibility = () => {
      if (document.hidden) {
        triggerProctorAlert('Browser Tab Switched', 'Candidate switched away from examination browser tab.');
      }
    };

    const handleWindowBlur = () => {
      triggerProctorAlert('Candidate Left Camera View', 'Examination window lost focus or background application came to foreground.');
    };

    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };

    const handleCopyPaste = (e: ClipboardEvent) => {
      e.preventDefault();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === 'F12' ||
        (e.ctrlKey && e.shiftKey && ['I', 'J', 'C', 'i', 'j', 'c'].includes(e.key)) ||
        (e.ctrlKey && ['u', 'U'].includes(e.key))
      ) {
        e.preventDefault();
      }
    };

    const handleOnline = () => {
      flushOfflineProctorQueue();
    };

    document.addEventListener('fullscreenchange', handleFsChange);
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('blur', handleWindowBlur);
    document.addEventListener('contextmenu', handleContextMenu);
    document.addEventListener('copy', handleCopyPaste);
    document.addEventListener('cut', handleCopyPaste);
    document.addEventListener('paste', handleCopyPaste);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('online', handleOnline);

    // Track screen sharing interruption cleanly if candidate clicks Stop Sharing
    const scrTrack = screenStream?.getVideoTracks()?.[0];
    const handleScreenEnded = () => {
      setProctorTelemetry((prev) => ({ ...prev, screenShareActive: false }));
      triggerProctorAlert('Screen Sharing Interrupted', 'Examination screen sharing permission was stopped by the candidate.', {
        recoverableAction: 'resume_screen_share',
      });
    };
    if (scrTrack) {
      setProctorTelemetry((prev) => ({ ...prev, screenShareActive: scrTrack.readyState === 'live' }));
      scrTrack.addEventListener('ended', handleScreenEnded);
    }

    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('blur', handleWindowBlur);
      document.removeEventListener('contextmenu', handleContextMenu);
      document.removeEventListener('copy', handleCopyPaste);
      document.removeEventListener('cut', handleCopyPaste);
      document.removeEventListener('paste', handleCopyPaste);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('online', handleOnline);
      if (scrTrack) {
        scrTrack.removeEventListener('ended', handleScreenEnded);
      }
    };
  }, [isExamStarted, result, screenStream]);

  // Real AI Room Monitoring (Face Count, Multi-Person, Identity Mismatch), External Display Polling & Session Heartbeat
  useEffect(() => {
    if (!isExamStarted || result || !mediaStream) return;

    if (proctorVideoRef.current && proctorVideoRef.current.srcObject !== mediaStream) {
      proctorVideoRef.current.srcObject = mediaStream;
    }

    let cancelled = false;
    initProctoringModels().then((m) => {
      if (cancelled) return;
      setProctorTelemetry((prev) => ({
        ...prev,
        aiModelStatus: m.faceModelReady ? (m.personModelReady ? 'active' : 'face_only') : 'unavailable',
      }));
    });

    let missingFaceStreak = 0;
    let mismatchStreak = 0;
    let lastIdentityCheckAt = 0;
    let lastMultiPersonAlertAt = 0;
    let scanBusy = false;

    const captureTinyEvidence = (video: HTMLVideoElement, canvas: HTMLCanvasElement) => {
      try {
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        canvas.width = 320;
        canvas.height = 240;
        ctx.drawImage(video, 0, 0, 320, 240);
        return canvas.toDataURL('image/jpeg', 0.6);
      } catch {
        return null;
      }
    };

    const runAiRoomAndIdentityScan = async () => {
      if (cancelled || scanBusy || hasSubmittedRef.current) return;
      const video = proctorVideoRef.current;
      const canvas = proctorCanvasRef.current;
      if (!video || !canvas || video.readyState < 2 || video.videoWidth <= 0) return;

      scanBusy = true;
      try {
        const analysis = await analyzeFrameForProctoring(video);
        if (cancelled) return;

        const now = Date.now();
        const nextFaceVis: 'visible' | 'not_visible' | 'left_camera_view' | 'multiple_faces' =
          analysis.multiplePersonsDetected
            ? 'multiple_faces'
            : analysis.faceCount === 0
              ? 'not_visible'
              : 'visible';

        setProctorTelemetry((prev) => ({
          ...prev,
          peopleDetectedCount: analysis.effectivePeopleCount,
          faceVisibilityStatus: nextFaceVis,
        }));

        // 1. Multiple Person Detection (Exact warning text per specification)
        if (analysis.multiplePersonsDetected && now - lastMultiPersonAlertAt > 12000) {
          lastMultiPersonAlertAt = now;
          const snap = captureTinyEvidence(video, canvas);
          triggerProctorAlert(
            'Multiple Person Detected',
            `AI camera analysis detected ${analysis.effectivePeopleCount} people / ${analysis.faceCount} faces in frame.`,
            {
              displayMessage: 'Multiple Persons Detected. Please ensure that you are alone during the examination.',
              snapshot: snap,
              peopleCount: analysis.effectivePeopleCount,
              faceVisible: analysis.faceCount > 0,
            }
          );
        }

        // 2. Candidate Face Not Visible / Left Camera View
        if (analysis.faceCount === 0 && analysis.aiModelLabel !== 'Unavailable') {
          missingFaceStreak++;
          if (missingFaceStreak === 2) {
            const snap = captureTinyEvidence(video, canvas);
            triggerProctorAlert(
              'Candidate Face Not Visible',
              'Candidate face is missing or obscured from camera view during active examination.',
              { snapshot: snap, faceVisible: false, peopleCount: analysis.effectivePeopleCount }
            );
          } else if (missingFaceStreak >= 5) {
            missingFaceStreak = 0;
            const snap = captureTinyEvidence(video, canvas);
            triggerProctorAlert(
              'Candidate Left Camera View',
              'Candidate remained outside webcam frame for extended duration.',
              { snapshot: snap, faceVisible: false, peopleCount: 0 }
            );
          }
        } else {
          missingFaceStreak = 0;
        }

        // 3. Periodic Continuous Identity Verification (every ~20 seconds when single face & baseline exist)
        if (
          analysis.faceCount === 1 &&
          analysis.descriptors[0] &&
          baselineDescriptorRef.current &&
          now - lastIdentityCheckAt >= 20000
        ) {
          lastIdentityCheckAt = now;
          const cmp = compareFaceDescriptors(baselineDescriptorRef.current, analysis.descriptors[0], 0.62);
          setMatchScore(cmp.similarityPercent);
          setProctorTelemetry((prev) => ({
            ...prev,
            identityMatchScore: cmp.similarityPercent,
          }));

          if (!cmp.matched) {
            mismatchStreak++;
            if (mismatchStreak >= 2) {
              mismatchStreak = 0;
              const snap = captureTinyEvidence(video, canvas);
              triggerProctorAlert(
                'Candidate Identity Mismatch',
                `Periodic face comparison differed from verified candidate baseline (Similarity: ${cmp.similarityPercent}%, Distance: ${cmp.distance}).`,
                {
                  snapshot: snap,
                  identityMatchScore: cmp.similarityPercent,
                  recoverableAction: 'reverify_identity',
                }
              );
            }
          } else {
            mismatchStreak = 0;
          }
        }
      } finally {
        scanBusy = false;
      }
    };

    // Room & identity loop every 3.5s
    const aiInterval = setInterval(runAiRoomAndIdentityScan, 3500);

    // Display topology + OS HDMI agent monitor every 10s
    let screenDetailsInstance: any = null;
    const runDisplayCheck = async () => {
      if (cancelled || hasSubmittedRef.current) return;
      try {
        const { snapshot, screenDetailsObj } = await inspectDisplayEnvironment({ requestPermission: false });
        if (cancelled) return;
        if (screenDetailsObj && !screenDetailsInstance) {
          screenDetailsInstance = screenDetailsObj;
          screenDetailsInstance.onscreenschange = () => {
            runDisplayCheck();
          };
        }

        const prevSnap = lastDisplaySnapshotRef.current;
        lastDisplaySnapshotRef.current = snapshot;

        setProctorTelemetry((prev) => ({
          ...prev,
          connectedDisplaysCount: snapshot.connectedDisplaysCount,
          displayConfiguration: snapshot.displayConfiguration,
          osAgentConnected: snapshot.osAgentConnected,
          osAgentPlatform: snapshot.osAgentPlatform,
          hdmiOutputs: snapshot.hdmiOutputs,
        }));

        if (snapshot.externalMonitorDetected && (!prevSnap || !prevSnap.externalMonitorDetected || prevSnap.connectedDisplaysCount < snapshot.connectedDisplaysCount)) {
          triggerProctorAlert(
            'Unauthorized External Monitor',
            `Active displays: ${snapshot.connectedDisplaysCount} (${snapshot.displayConfiguration})${snapshot.hdmiOutputs.length ? ` • Outputs: ${snapshot.hdmiOutputs.join(', ')}` : ''}`,
            {
              displayMessage: `External display detected (${snapshot.connectedDisplaysCount} screens / ${snapshot.displayConfiguration}). Please disconnect external monitors.`,
              recoverableAction: 'recheck_displays',
              displayCount: snapshot.connectedDisplaysCount,
              displayConfiguration: snapshot.displayConfiguration,
              osAgentDetected: snapshot.osAgentConnected,
              hdmiOutputs: snapshot.hdmiOutputs,
              displays: snapshot.displays,
            }
          );
        } else if (
          prevSnap &&
          (prevSnap.connectedDisplaysCount !== snapshot.connectedDisplaysCount ||
            prevSnap.displayConfiguration !== snapshot.displayConfiguration)
        ) {
          triggerProctorAlert(
            'Display Configuration Changed',
            `Display setup changed from ${prevSnap.connectedDisplaysCount} (${prevSnap.displayConfiguration}) to ${snapshot.connectedDisplaysCount} (${snapshot.displayConfiguration}).`,
            {
              displayCount: snapshot.connectedDisplaysCount,
              displayConfiguration: snapshot.displayConfiguration,
              osAgentDetected: snapshot.osAgentConnected,
              hdmiOutputs: snapshot.hdmiOutputs,
              displays: snapshot.displays,
            }
          );
        }
      } catch (_) {}
    };
    runDisplayCheck();
    const displayInterval = setInterval(runDisplayCheck, 10000);

    // Heartbeat + Offline Queue Sync every 15s
    const heartbeatInterval = setInterval(() => {
      if (cancelled || hasSubmittedRef.current) return;
      flushOfflineProctorQueue();
      const t = proctorTelemetryRef.current;
      api.sendProctoringHeartbeat({
        attemptId: sessionData?.attemptId,
        scheduleId,
        examinationId: sessionData?.examId || certificationId || certCode,
        certificationId: certificationId || sessionData?.certificationId,
        certificationName: certName || sessionData?.certificationName,
        certificationCode: certCode || sessionData?.certificationCode,
        peopleDetectedCount: t.peopleDetectedCount,
        faceVisibilityStatus: t.faceVisibilityStatus,
        identityVerificationStatus: identityVerified ? 'Identity Verified' : 'Pending Verification',
        lastIdentityMatchScore: t.identityMatchScore,
        connectedDisplaysCount: t.connectedDisplaysCount,
        displayConfiguration: t.displayConfiguration,
        osAgentConnected: t.osAgentConnected,
        osAgentPlatform: t.osAgentPlatform,
        hdmiOutputs: t.hdmiOutputs,
        screenShareActive: Boolean(screenStreamRef.current?.getVideoTracks()?.[0]?.readyState === 'live'),
        fullscreenActive: Boolean(document.fullscreenElement),
        aiModelStatus: t.aiModelStatus,
        liveStatus: 'active',
      }).catch(() => {});
    }, 15000);

    // Routine verification snapshot every 60s
    const snapshotInterval = setInterval(() => {
      const video = proctorVideoRef.current;
      const canvas = proctorCanvasRef.current;
      if (!video || !canvas || video.readyState < 2) return;
      const snapshot = captureTinyEvidence(video, canvas);
      if (!snapshot) return;
      const t = proctorTelemetryRef.current;
      api.sendProctoringHeartbeat({
        attemptId: sessionData?.attemptId,
        scheduleId,
        examinationId: sessionData?.examId || certificationId || certCode,
        peopleDetectedCount: t.peopleDetectedCount,
        faceVisibilityStatus: t.faceVisibilityStatus,
        identityVerificationStatus: identityVerified ? 'Identity Verified' : 'Pending Verification',
        lastIdentityMatchScore: t.identityMatchScore,
        connectedDisplaysCount: t.connectedDisplaysCount,
        displayConfiguration: t.displayConfiguration,
        osAgentConnected: t.osAgentConnected,
        hdmiOutputs: t.hdmiOutputs,
        screenShareActive: Boolean(screenStreamRef.current?.getVideoTracks()?.[0]?.readyState === 'live'),
        fullscreenActive: Boolean(document.fullscreenElement),
        aiModelStatus: t.aiModelStatus,
      }).catch(() => {});
    }, 60000);

    return () => {
      cancelled = true;
      clearInterval(aiInterval);
      clearInterval(displayInterval);
      clearInterval(heartbeatInterval);
      clearInterval(snapshotInterval);
      if (screenDetailsInstance) {
        screenDetailsInstance.onscreenschange = null;
      }
    };
  }, [isExamStarted, result, mediaStream]);

  // Persist active answers locally on every change so offline / refresh never loses candidate responses
  useEffect(() => {
    if (!sessionData || result || isTimeExpiredLocked) return;
    if (!isExamStarted && !sessionData?.alreadyStarted) return;
    try {
      localStorage.setItem(
        pendingExamStorageKey,
        JSON.stringify({
          attemptId: sessionData?.attemptId,
          scheduleId,
          certificationId: certificationId || sessionData?.certificationId || sessionData?.schedule?.certificationId,
          examLevel: sessionData?.level || sessionData?.examLevel || examLevel || level,
          answers,
          expiresAt: serverExpiresAtRef.current ? new Date(serverExpiresAtRef.current).toISOString() : sessionData?.expiresAt || null,
          status: 'active',
          updatedAt: new Date().toISOString(),
        })
      );
    } catch (_) {}
  }, [answers, isExamStarted, result, isTimeExpiredLocked, sessionData, scheduleId]);

  // Periodic server autosave every 10 seconds while active and unexpired
  useEffect(() => {
    if (!isExamStarted || result || isTimeExpiredLocked) return;
    const interval = setInterval(() => {
      if (isTimeExpiredLockedRef.current || hasSubmittedRef.current) return;
      const attemptId = sessionData?.attemptId || `att_${Date.now()}`;
      api.saveExamAnswers({
        attemptId,
        scheduleId,
        answers: answersRef.current,
        answerValues: buildAnswerValues(answersRef.current, sessionData?.questions || []),
        remainingSeconds: timeLeft,
      }).then((saveRes: any) => {
        if (saveRes?.timeExpired) {
          triggerTimeExpiredAutoSubmit(answersRef.current);
        } else if (typeof saveRes?.remainingSeconds === 'number' && saveRes.expiresAt) {
          const srvNow = saveRes.serverNow ? new Date(saveRes.serverNow).getTime() : Date.now();
          clockOffsetMsRef.current = srvNow - Date.now();
          serverExpiresAtRef.current = new Date(saveRes.expiresAt).getTime();
        }
      }).catch(() => { });
    }, 10000);
    return () => clearInterval(interval);
  }, [isExamStarted, result, isTimeExpiredLocked, sessionData, scheduleId, timeLeft]);

  // Prevent accidental page refresh, closing tab, or browser back navigation while exam is active
  useEffect(() => {
    const isSessionActive = (isExamStarted || Boolean(sessionData?.alreadyStarted)) && !result && !hasSubmittedRef.current;
    if (!isSessionActive) return;

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (hasSubmittedRef.current || resultRef.current) return;
      const attemptId = sessionData?.attemptId;
      if (attemptId && !isTimeExpiredLockedRef.current) {
        api.saveExamAnswers({
          attemptId,
          scheduleId,
          answers: answersRef.current,
          answerValues: buildAnswerValues(answersRef.current, sessionData?.questions || []),
        }).catch(() => {});
      }
      e.preventDefault();
      e.returnValue = 'Your examination is currently active. The timer will continue running on the server if you leave.';
      return e.returnValue;
    };

    try {
      window.history.pushState({ aicqbExamActive: true }, '', window.location.href);
    } catch (_) {}
    const handlePopState = () => {
      if (!hasSubmittedRef.current && !resultRef.current && (isExamStartedRef.current || sessionData?.alreadyStarted)) {
        try {
          window.history.pushState({ aicqbExamActive: true }, '', window.location.href);
        } catch (_) {}
        setProctorAlert({
          type: 'Navigation Blocked',
          message: 'Browser navigation is restricted during a proctored examination. Please submit the exam when ready.',
          timestamp: new Date().toLocaleTimeString(),
        });
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('popstate', handlePopState);
    };
  }, [isExamStarted, result, sessionData?.alreadyStarted, sessionData?.attemptId, scheduleId]);

  const stopProctoringMedia = () => {
    try {
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (screenStreamRef.current) {
        screenStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => { });
      }
    } catch (_) {}
  };

  const applyPostSubmissionSideEffects = (resData: any, resResults: any, sid: string) => {
    if (resResults?.passed) {
      confetti({
        particleCount: 150,
        spread: 90,
        origin: { y: 0.5 },
      });
    }
    try {
      const cName = resData?.certificationName || sessionData?.certificationName || sessionData?.schedule?.certificationName || '';
      const cCode = resData?.certificationCode || sessionData?.certificationCode || sessionData?.schedule?.certificationCode || '';
      const cId = certificationId || resData?.certificationId || sessionData?.certificationId || sessionData?.schedule?.certificationId;
      const lvlName = canonicalLevelName(
        resResults?.certificationLevel ||
          resData?.level ||
          sessionData?.level ||
          sessionData?.examLevel ||
          sessionData?.certificationLevel ||
          sessionData?.schedule?.level ||
          'Professional Level'
      );
      const lvlKey = normalizeLevelKey(lvlName);
      const scopedExamId = getScopedExamId(cId, lvlName);
      const scopedExamCode = getLevelExamCode(cCode, lvlName);

      if (resResults?.passed) {
        if (resResults.certificate) {
          window.dispatchEvent(new CustomEvent('aicqb:certificate-earned', { detail: resResults.certificate }));
        }

        window.dispatchEvent(
          new CustomEvent('aicqb:exam-completed', {
            detail: {
              certificationId: cId,
              examId: scopedExamId,
              examLevel: lvlName,
              certificationCode: cCode,
              certificationName: cName,
              certificate: resResults.certificate,
              results: resResults,
            },
          })
        );
      } else {
        window.dispatchEvent(new CustomEvent('aicqb:exam-completed', { detail: { certificationId: cId, examId: scopedExamId, examLevel: lvlName, results: resResults } }));
      }
    } catch (_) {}
  };

  const redirectPostSubmission = (
    targetAttemptId: string,
    feedbackRequired: boolean,
    isAutoMode: boolean,
    examMeta?: any
  ) => {
    if (navigatedPostSubmitRef.current) return;
    navigatedPostSubmitRef.current = true;
    hasSubmittedRef.current = true;
    setSubmissionState(feedbackRequired ? 'awaiting_feedback' : 'submitted');
    setIsExamStarted(false);
    setShowSubmitConfirm(false);
    setShowFinalConfirmPopup(false);
    setShowIdentityVerification(false);
    try { localStorage.removeItem(pendingExamStorageKey); } catch (_) {}
    if (retryTimerRef.current) window.clearTimeout(retryTimerRef.current);
    stopProctoringMedia();
    onExamCompleted();
    const safeAttemptId = encodeURIComponent(String(targetAttemptId));
    if (feedbackRequired) {
      navigate(`/portal/exams/${safeAttemptId}/feedback?submitted=1${isAutoMode ? '&auto=1' : ''}`, {
        replace: true,
        state: {
          justSubmitted: true,
          autoSubmitted: isAutoMode,
          examMeta: examMeta || null,
        },
      });
    } else {
      navigate(`/portal/exams/${safeAttemptId}/result`, { replace: true });
    }
  };

  const loadSession = async () => {
    const reqId = ++sessionRequestIdRef.current;
    let pendingLocal: any = null;
    try {
      const rawPending = localStorage.getItem(pendingExamStorageKey);
      if (rawPending) pendingLocal = JSON.parse(rawPending);
    } catch (_) {}

    if (pendingLocal?.status === 'submitting' || pendingLocal?.status === 'pending_submit') {
      setSubmissionState('submitting');
      setIsExamStarted(false);
      setShowSubmitConfirm(false);
      setShowFinalConfirmPopup(false);
    }

    try {
      setLoading(true);
      setAccessError(null);
      const targetExamLvl = examLevel || level;
      const res: any = await api.startExamSession(scheduleId, targetExamLvl, certificationId);
      // Ignore stale responses if StrictMode or retake triggered a newer request
      if (reqId !== sessionRequestIdRef.current) return;
      if (res && res.success) {
        setSessionData(res);
        if (res.serverNow) {
          clockOffsetMsRef.current = new Date(res.serverNow).getTime() - Date.now();
        }
        if (res.expiresAt) {
          serverExpiresAtRef.current = new Date(res.expiresAt).getTime();
        } else {
          serverExpiresAtRef.current = null;
        }

        const mergedSavedAnswers = {
          ...(res.savedAnswers && typeof res.savedAnswers === 'object' ? res.savedAnswers : {}),
          ...(pendingLocal?.attemptId === res.attemptId && pendingLocal?.answers && typeof pendingLocal.answers === 'object'
            ? pendingLocal.answers
            : {}),
        };
        setAnswers(mergedSavedAnswers);
        answersRef.current = mergedSavedAnswers;

        // Case A: Server already auto-submitted or attempt was already submitted — never reopen exam; redirect to Feedback or Result
        if (res.autoSubmitted || res.alreadySubmitted || res.submitted) {
          const targetAttemptId = res.attemptId || res.examMeta?.attemptId;
          const needsFeedback = res.feedbackRequired !== false && !res.feedbackSubmitted;
          setIsExamStarted(false);
          setSubmissionState(needsFeedback ? 'awaiting_feedback' : 'submitted');
          if (res.results) {
            applyPostSubmissionSideEffects(res, res.results, scheduleId);
          }
          if (targetAttemptId) {
            redirectPostSubmission(
              targetAttemptId,
              needsFeedback,
              Boolean(res.autoSubmitted),
              res.examMeta
            );
            return;
          }
          try { localStorage.removeItem(pendingExamStorageKey); } catch (_) {}
          hasSubmittedRef.current = true;
          setIsTimeExpiredLocked(true);
          isTimeExpiredLockedRef.current = true;
          setResult(res.results);
          onExamCompleted();
          return;
        }

        // Case A.2: Browser refreshed while manual final submission was in-flight — resume submission directly without reopening MCQ
        const isPendingManualSubmit =
          pendingLocal?.status === 'submitting' &&
          (!pendingLocal?.attemptId || pendingLocal.attemptId === res.attemptId);
        if (isPendingManualSubmit) {
          const recoveredAnswers = pendingLocal.answers || mergedSavedAnswers;
          answersRef.current = recoveredAnswers;
          handleSubmitExam(
            true,
            pendingLocal.submissionType === 'auto_timer_expired' ? 'auto_timer_expired' : 'manual',
            recoveredAnswers,
            pendingLocal.lockedAt,
            res
          );
          return;
        }

        // Case B: Timer was already running and remaining time hit <= 0 (or pending offline expired lock exists)
        const restoredSecs =
          typeof res.remainingSeconds === 'number'
            ? Math.max(0, res.remainingSeconds)
            : (res.durationMinutes || 90) * 60;
        setTimeLeft(restoredSecs);

        const isPendingOfflineExpired =
          pendingLocal?.status === 'pending_submit' &&
          (!pendingLocal?.attemptId || pendingLocal.attemptId === res.attemptId);

        if ((res.alreadyStarted && restoredSecs <= 0) || res.timeExpired || isPendingOfflineExpired) {
          const lockedAnswersSnapshot = isPendingOfflineExpired ? pendingLocal.answers : mergedSavedAnswers;
          const lockedAtTs = isPendingOfflineExpired && pendingLocal.lockedAt
            ? pendingLocal.lockedAt
            : (res.expiresAt || new Date(Date.now() + clockOffsetMsRef.current).toISOString());
          triggerTimeExpiredAutoSubmit(lockedAnswersSnapshot, lockedAtTs, res);
          return;
        }
      } else {
        setAccessError(res?.message || 'Unable to verify exam eligibility or payment status.');
      }
    } catch (err: any) {
      if (reqId !== sessionRequestIdRef.current) return;
      console.error('Failed to load exam session:', err);
      const errData = err?.data || err;
      if (errData?.alreadySubmitted && errData?.attemptId) {
        const needsFeedback = errData.feedbackRequired !== false && !errData.feedbackSubmitted;
        redirectPostSubmission(errData.attemptId, needsFeedback, false, errData.examMeta);
        return;
      }
      // If we have a locked pending submission from an in-flight submit or time expiry offline state, retry instead of showing Access Restricted
      if (pendingLocal?.status === 'submitting' && pendingLocal?.attemptId) {
        handleSubmitExam(
          true,
          pendingLocal.submissionType === 'auto_timer_expired' ? 'auto_timer_expired' : 'manual',
          pendingLocal.answers || {},
          pendingLocal.lockedAt,
          pendingLocal
        );
        return;
      }
      if (pendingLocal?.status === 'pending_submit' && pendingLocal?.attemptId) {
        triggerTimeExpiredAutoSubmit(pendingLocal.answers || {}, pendingLocal.lockedAt, pendingLocal);
        return;
      }
      setSubmissionState('idle');
      setAccessError(err?.message || 'Access Restricted: Verified payment and enrollment are required to start this examination.');
    } finally {
      if (reqId === sessionRequestIdRef.current) {
        setLoading(false);
      }
    }
  };

  // Toggle true browser full-screen
  const toggleBrowserFullscreen = () => {
    if (isTimeExpiredLocked) return;
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().then(() => {
        setIsFullscreen(true);
        hasEnteredFullscreen.current = true;
      }).catch(() => { });
    } else {
      document.exitFullscreen().then(() => setIsFullscreen(false)).catch(() => { });
    }
  };

  const preVerifiedLaunchHandledRef = useRef(false);

  // Handle clicking "Start Exam Now" -> Uses server-verified workflow token if present, else opens Identity Verification
  const handleStartExam = async () => {
    if (isTimeExpiredLocked || hasSubmittedRef.current) return;
    if (sessionData?.expiresAt && Date.now() + clockOffsetMsRef.current >= new Date(sessionData.expiresAt).getTime()) {
      triggerTimeExpiredAutoSubmit(answersRef.current);
      return;
    }

    if (preVerified?.verificationToken) {
      try {
        const verifCheck = await api.getVerificationStatus(scheduleId, preVerified.verificationToken);
        if (verifCheck?.verified) {
          let { webcam, screen } = getExamMediaStreams();
          if (!webcam && navigator?.mediaDevices?.getUserMedia) {
            webcam = await navigator.mediaDevices.getUserMedia({
              video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
              audio: false,
            }).catch(() => null);
            if (webcam) setExamMediaStreams(webcam, screen);
          }
          const hasLiveScreen = Boolean(screen?.getVideoTracks()?.some((t) => t.readyState === 'live'));
          if (webcam && hasLiveScreen) {
            const cachedVerif = getActiveExamVerification(scheduleId);
            handleVerificationSuccess({
              candidatePhoto: cachedVerif?.candidatePhoto || '',
              idCardPhoto: cachedVerif?.candidatePhoto || '',
              matchScore: Number(verifCheck.matchScore ?? preVerified.matchScore ?? 0),
              registeredPhotoCompared: true,
              aiModelUsed: 'TinyFaceDetector + 128D FaceRecognition',
              baselineDescriptor: cachedVerif?.baselineDescriptor || null,
              displaySnapshot: preVerified.displaySnapshot || null,
              stream: webcam,
              screenStream: screen || undefined,
            });
            return;
          }
        }
      } catch {}
    }

    preloadProctoringAssets();
    setShowIdentityVerification(true);
  };

  useEffect(() => {
    if (
      !preVerifiedLaunchHandledRef.current &&
      preVerified?.verificationToken &&
      sessionData &&
      !loading &&
      !isExamStarted &&
      !result &&
      !isTimeExpiredLocked
    ) {
      preVerifiedLaunchHandledRef.current = true;
      setIsAgreed(true);
      void handleStartExam();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preVerified?.verificationToken, sessionData, loading, isExamStarted, result, isTimeExpiredLocked]);

  useEffect(() => {
    const timer = window.setTimeout(() => preloadProctoringAssets(), 250);
    return () => window.clearTimeout(timer);
  }, []);

  // Called when IdentityVerificationModal successfully verifies candidate
  const handleVerificationSuccess = (data: {
    candidatePhoto: string;
    idCardPhoto: string;
    matchScore: number;
    faceDistance?: number | null;
    registeredPhotoCompared?: boolean;
    aiModelUsed?: string;
    baselineDescriptor?: number[] | null;
    displaySnapshot?: DisplayEnvironmentSnapshot | null;
    stream: MediaStream;
    screenStream?: MediaStream;
  }) => {
    setCandidatePhoto(data.candidatePhoto);
    setIdCardPhoto(data.idCardPhoto);
    setMatchScore(data.matchScore);
    if (Array.isArray(data.baselineDescriptor) && data.baselineDescriptor.length > 0) {
      baselineDescriptorRef.current = data.baselineDescriptor;
    }
    if (data.displaySnapshot) {
      lastDisplaySnapshotRef.current = data.displaySnapshot;
    }
    setProctorTelemetry((prev) => ({
      ...prev,
      aiModelStatus: data.aiModelUsed?.includes('COCO-SSD')
        ? 'active'
        : data.aiModelUsed?.includes('FaceRecognition')
          ? 'face_only'
          : prev.aiModelStatus,
      peopleDetectedCount: 1,
      faceVisibilityStatus: 'visible',
      identityMatchScore: data.matchScore,
      connectedDisplaysCount: data.displaySnapshot?.connectedDisplaysCount ?? prev.connectedDisplaysCount,
      displayConfiguration: data.displaySnapshot?.displayConfiguration ?? prev.displayConfiguration,
      osAgentConnected: Boolean(data.displaySnapshot?.osAgentConnected),
      osAgentPlatform: data.displaySnapshot?.osAgentPlatform || null,
      hdmiOutputs: data.displaySnapshot?.hdmiOutputs || [],
      screenShareActive: Boolean(data.screenStream?.getVideoTracks()?.[0]?.readyState === 'live'),
    }));

    setMediaStream(data.stream);
    if (data.screenStream) {
      setScreenStream(data.screenStream);
    }
    setIdentityVerified(true);
    setShowIdentityVerification(false);

    // Preserve existing server expiresAt on refresh/reopen; fallback to current duration only if first start
    if (!serverExpiresAtRef.current) {
      const durMins = Number(sessionData?.durationMinutes || 90);
      serverExpiresAtRef.current = sessionData?.expiresAt
        ? new Date(sessionData.expiresAt).getTime()
        : Date.now() + clockOffsetMsRef.current + durMins * 60 * 1000;
    }

    setIsExamStarted(true);

    // Anchor startedAt & expiresAt once on the backend and sync remaining time
    api.beginExamSession({
      attemptId: sessionData?.attemptId,
      scheduleId,
    }).then((beginRes: any) => {
      if (beginRes?.serverNow) {
        clockOffsetMsRef.current = new Date(beginRes.serverNow).getTime() - Date.now();
      }
      if (beginRes?.expiresAt) {
        serverExpiresAtRef.current = new Date(beginRes.expiresAt).getTime();
      }
      if (typeof beginRes?.remainingSeconds === 'number') {
        setTimeLeft(Math.max(0, beginRes.remainingSeconds));
      }
      if (beginRes?.timeExpired || beginRes?.remainingSeconds <= 0) {
        triggerTimeExpiredAutoSubmit(answersRef.current);
      }
    }).catch((err: any) => {
      if (err?.alreadySubmitted) {
        loadSession();
      }
    });

    // Send verification data to backend only when coming from legacy modal (dedicated LiveFaceVerificationPage persists directly)
    if (!preVerified?.verificationToken) {
      api.saveIdentityVerification({
        attemptId: sessionData?.attemptId,
        scheduleId,
        examinationId: sessionData?.examId || certificationId || certCode,
        candidatePhoto: data.candidatePhoto,
        idCardPhoto: data.idCardPhoto,
        registeredPhotoCompared: Boolean(data.registeredPhotoCompared),
        matchScore: data.matchScore,
        faceDistance: data.faceDistance ?? null,
        aiModelUsed: data.aiModelUsed || 'TinyFaceDetector + 128D FaceRecognition',
        peopleDetected: 1,
        isReverification: false,
        verificationStatus: 'Identity Verified',
      }).catch(() => {});
    }

    // Request fullscreen for proctored examination
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().then(() => {
        setIsFullscreen(true);
        hasEnteredFullscreen.current = true;
      }).catch(() => {
        hasEnteredFullscreen.current = true;
      });
    } else {
      hasEnteredFullscreen.current = true;
    }
  };

  // Immediate Exit Exam without resetting server timer
  const handleExitExamDirect = async () => {
    if (isTimeExpiredLocked || submitting) return;
    try {
      stopProctoringMedia();
      stopAllExamMediaStreams();
      const attemptId = sessionData?.attemptId;
      if (attemptId) {
        await api.exitExamSession({
          attemptId,
          scheduleId,
          answers: answersRef.current,
          answerValues: buildAnswerValues(answersRef.current, sessionData?.questions || []),
        }).catch(() => { });
      }
    } finally {
      onClose();
      navigate('/portal/dashboard');
    }
  };

  const handleExit = () => {
    stopProctoringMedia();
    stopAllExamMediaStreams();
    if (result) {
      clearExamVerificationForSchedule(scheduleId);
      onExamCompleted();
    }
    onClose();
  };

  const handleRetakeExam = async () => {
    stopProctoringMedia();
    setMediaStream(null);
    setScreenStream(null);
    mediaStreamRef.current = null;
    screenStreamRef.current = null;
    hasSubmittedRef.current = false;
    submitInFlightRef.current = false;
    isTimeExpiredLockedRef.current = false;
    serverExpiresAtRef.current = null;
    setIsTimeExpiredLocked(false);
    setAutoSubmittedNotice(false);
    setAutoSubmittedSummary(null);
    setResult(null);
    setIsExamStarted(false);
    setIdentityVerified(false);
    setShowIdentityVerification(false);
    setAnswers({});
    answersRef.current = {};
    setFlagged({});
    setCurrentIndex(0);
    setIsAgreed(false);
    setShowSubmitConfirm(false);
    await loadSession();
  };

  // Automatically transition from the "Time Expired – Exam Automatically Submitted" screen to the Result screen
  useEffect(() => {
    if (!autoSubmittedNotice || !result) return;
    const redirectTimer = window.setTimeout(() => {
      setAutoSubmittedNotice(false);
    }, 3000);
    return () => window.clearTimeout(redirectTimer);
  }, [autoSubmittedNotice, result]);

  // Server-authoritative timer loop (ticks cleanly using expiresAtMs - serverNowMs; prevents background tab drift or refresh reset)
  useEffect(() => {
    if (result || isTimeExpiredLocked || hasSubmittedRef.current) return;
    const isRunningTimer = isExamStarted || Boolean(sessionData?.alreadyStarted);
    if (!isRunningTimer) return;

    const tick = () => {
      if (hasSubmittedRef.current || isTimeExpiredLockedRef.current) return;
      if (serverExpiresAtRef.current) {
        const remaining = Math.max(0, Math.ceil((serverExpiresAtRef.current - (Date.now() + clockOffsetMsRef.current)) / 1000));
        setTimeLeft(remaining);
        if (remaining <= 0) {
          triggerTimeExpiredAutoSubmit(answersRef.current);
        }
      } else {
        setTimeLeft((prev) => {
          if (prev <= 1) {
            triggerTimeExpiredAutoSubmit(answersRef.current);
            return 0;
          }
          return prev - 1;
        });
      }
    };

    tick();
    const interval = window.setInterval(tick, 500);
    return () => window.clearInterval(interval);
  }, [isExamStarted, sessionData?.alreadyStarted, result, isTimeExpiredLocked]);

  // Auto-retry locked submission automatically when online or backoff timer fires
  useEffect(() => {
    if (!submitError || result || hasSubmittedRef.current) return;
    const delayMs = Math.min(12000, 3000 * Math.pow(1.5, Math.min(retryCount, 4)));
    retryTimerRef.current = window.setTimeout(() => {
      if (!hasSubmittedRef.current && !submitInFlightRef.current) {
        setRetryCount((c) => c + 1);
        handleSubmitExam(
          true,
          isTimeExpiredLockedRef.current ? 'auto_timer_expired' : 'manual',
          answersRef.current
        );
      }
    }, delayMs);

    const handleOnline = () => {
      if (!hasSubmittedRef.current && !submitInFlightRef.current) {
        handleSubmitExam(
          true,
          isTimeExpiredLockedRef.current ? 'auto_timer_expired' : 'manual',
          answersRef.current
        );
      }
    };
    window.addEventListener('online', handleOnline);
    return () => {
      if (retryTimerRef.current) window.clearTimeout(retryTimerRef.current);
      window.removeEventListener('online', handleOnline);
    };
  }, [submitError, retryCount, result]);

  const buildAnswerValues = (ansMap: Record<string, any>, qList: any[]): Record<string, string> => {
    const values: Record<string, string> = {};
    if (!ansMap || typeof ansMap !== 'object') return values;
    const list = Array.isArray(qList) ? qList : [];
    for (const [qId, val] of Object.entries(ansMap)) {
      if (val === undefined || val === null || String(val).trim() === '') continue;
      const matchedQ = list.find((q: any) => q.id === qId);
      if (matchedQ && Array.isArray(matchedQ.options) && typeof val === 'number' && matchedQ.options[val] !== undefined) {
        values[qId] = String(matchedQ.options[val]);
      } else if (typeof val === 'string') {
        values[qId] = val;
      }
    }
    return values;
  };

  const formatTime = (secs: number) => {
    const mins = Math.floor(secs / 60);
    const s = secs % 60;
    return `${String(mins).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const handleSelectAnswer = (qId: string, value: any) => {
    if (isTimeExpiredLockedRef.current || submitting || hasSubmittedRef.current) return;
    setAnswers((prev) => ({ ...prev, [qId]: value }));
  };

  const toggleFlag = (qId: string) => {
    if (isTimeExpiredLockedRef.current || submitting || hasSubmittedRef.current) return;
    setFlagged((prev) => ({ ...prev, [qId]: !prev[qId] }));
  };

  const triggerTimeExpiredAutoSubmit = (
    snapshotAnswers: Record<string, any>,
    customLockedAt?: string,
    overrideSession?: any
  ) => {
    if (hasSubmittedRef.current || submitInFlightRef.current) return;
    // Immediately lock all exam interactions
    isTimeExpiredLockedRef.current = true;
    setIsTimeExpiredLocked(true);
    setShowSubmitConfirm(false);
    setShowIdentityVerification(false);
    setTimeLeft(0);

    const lockedSnapshot = { ...(snapshotAnswers || {}) };
    answersRef.current = lockedSnapshot;
    const lockedAtIso = customLockedAt || new Date(Date.now() + clockOffsetMsRef.current).toISOString();
    const activeSess = overrideSession || sessionData;

    try {
      localStorage.setItem(
        pendingExamStorageKey,
        JSON.stringify({
          attemptId: activeSess?.attemptId,
          scheduleId,
          certificationId: certificationId || activeSess?.certificationId || activeSess?.schedule?.certificationId,
          examLevel: activeSess?.level || activeSess?.examLevel || examLevel || level,
          answers: lockedSnapshot,
          submissionType: 'auto_timer_expired',
          lockedAt: lockedAtIso,
          expiresAt: activeSess?.expiresAt || (serverExpiresAtRef.current ? new Date(serverExpiresAtRef.current).toISOString() : null),
          status: 'pending_submit',
        })
      );
    } catch (_) {}

    handleSubmitExam(true, 'auto_timer_expired', lockedSnapshot, lockedAtIso, activeSess);
  };

  const handleSubmitExam = async (
    _force: boolean = false,
    mode: 'manual' | 'auto_timer_expired' = 'manual',
    overrideAnswers?: Record<string, any>,
    lockedAtArg?: string,
    overrideSession?: any
  ) => {
    if (hasSubmittedRef.current || submitInFlightRef.current) return;

    try {
      submitInFlightRef.current = true;
      setSubmitting(true);
      setSubmitError(null);
      setSubmissionState('submitting');
      setIsExamStarted(false);
      setShowFinalConfirmPopup(false);
      setShowSubmitConfirm(false);
      setShowIdentityVerification(false);
      if (mode === 'auto_timer_expired') {
        isTimeExpiredLockedRef.current = true;
        setIsTimeExpiredLocked(true);
      }

      const activeSess = overrideSession || sessionData;
      let storedPending: any = null;
      try {
        const raw = localStorage.getItem(pendingExamStorageKey);
        if (raw) storedPending = JSON.parse(raw);
      } catch (_) {}

      const attemptId = activeSess?.attemptId || storedPending?.attemptId || `att_${Date.now()}`;
      const targetCertId =
        certificationId ||
        activeSess?.certificationId ||
        activeSess?.schedule?.certificationId ||
        storedPending?.certificationId;
      const targetLvl =
        activeSess?.level ||
        activeSess?.examLevel ||
        storedPending?.examLevel ||
        examLevel ||
        level;
      const finalAnswers = overrideAnswers ?? answersRef.current;
      const effectiveLockedAt = lockedAtArg || storedPending?.lockedAt;

      try {
        localStorage.setItem(
          pendingExamStorageKey,
          JSON.stringify({
            attemptId,
            scheduleId,
            certificationId: targetCertId,
            examLevel: targetLvl,
            answers: finalAnswers,
            submissionType: mode,
            lockedAt: effectiveLockedAt || new Date(Date.now() + clockOffsetMsRef.current).toISOString(),
            status: 'submitting',
          })
        );
      } catch (_) {}

      const res: any = await api.submitExam({
        attemptId,
        answers: finalAnswers,
        answerValues: buildAnswerValues(finalAnswers, activeSess?.questions || questions || []),
        scheduleId,
        certificationId: targetCertId,
        examLevel: targetLvl,
        submissionType: mode,
        lockedAt: effectiveLockedAt,
      });

      if (res && res.success && (res.results || res.feedbackRequired || res.submitted)) {
        const resolvedAttemptId = String(res.attemptId || attemptId);
        const isAutoMode = mode === 'auto_timer_expired' || Boolean(res.autoSubmitted || res.results?.autoSubmitted);
        const needsFeedback = res.feedbackRequired !== false && !res.feedbackSubmitted;
        setSubmissionState(needsFeedback ? 'awaiting_feedback' : 'submitted');
        if (res.results) {
          applyPostSubmissionSideEffects(res, res.results, scheduleId);
        }
        redirectPostSubmission(
          resolvedAttemptId,
          needsFeedback,
          isAutoMode,
          res.examMeta || {
            attemptId: resolvedAttemptId,
            candidateName: activeSess?.candidateName || user?.fullName,
            candidateId: activeSess?.candidateId || user?.candidateId,
            examName: activeSess?.examName || activeSess?.certificationName,
            certificationName: activeSess?.certificationName,
            certificationLevel: targetLvl,
            submitTime: new Date().toISOString(),
          }
        );
      } else {
        throw new Error(res?.message || 'Submission failed');
      }
    } catch (err: any) {
      console.error('Exam submission failed:', err);
      setSubmissionState('error');
      setSubmitError(
        err?.message ||
          'Unable to reach submission server right now. Your answers are safely preserved offline and will automatically retry.'
      );
    } finally {
      submitInFlightRef.current = false;
      setSubmitting(false);
    }
  };

  if (loading) {
    if (accessError) {
    return createPortal(
      <div className="fixed inset-0 z-[999999] bg-[#0A1D37]/90 backdrop-blur-sm flex items-center justify-center p-4 font-sans">
        <div className="bg-white rounded-3xl max-w-md w-full p-7 shadow-2xl border border-slate-200 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto border border-rose-200">
            <AlertTriangle className="w-7 h-7" />
          </div>
          <div className="space-y-1.5">
            <h3 className="text-lg font-black text-[#10264B]">Examination Access Restricted</h3>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">{accessError}</p>
          </div>
          <button
            type="button"
            onClick={handleExit}
            className="w-full py-3 px-4 bg-[#F47716] hover:bg-[#DC660E] text-white font-bold text-xs sm:text-sm rounded-xl shadow-md transition-all cursor-pointer"
          >
            Return to Portal
          </button>
        </div>
      </div>,
      document.body
    );
  }

  return createPortal(
      <div className="fixed inset-0 top-0 left-0 w-screen h-screen z-[999999] bg-[#10264B] flex items-center justify-center text-white m-0 p-0 border-0">
        <div className="text-center space-y-4 bg-white/5 p-8 rounded-2xl border border-white/10 backdrop-blur-md">
          <Loader2 className="w-12 h-12 animate-spin text-[#F47716] mx-auto" />
          <h3 className="font-extrabold text-lg text-white">
            {submissionState !== 'idle'
              ? 'Submitting Your Examination…'
              : 'Launching Proctored Examination Sandbox'}
          </h3>
          <p className="text-xs text-slate-300">
            {submissionState !== 'idle'
              ? 'Please wait while we securely process your answers.'
              : 'Synchronizing assessment questions and securing runtime environment...'}
          </p>
        </div>
      </div>,
      document.body
    );
  }

  const certName = sessionData?.certificationName || sessionData?.schedule?.certificationName || '';
  const certCode = sessionData?.certificationCode || sessionData?.schedule?.certificationCode || '';
  const examCode = sessionData?.examCode || (certCode ? `${certCode}-EXAM` : '');
  const durationMinutes = sessionData?.durationMinutes || sessionData?.schedule?.durationMinutes || 0;
  const questions = Array.isArray(sessionData?.questions) ? sessionData.questions : [];
  const currentQuestion = questions[currentIndex] || questions[0];
  const candidateId = user?.candidateId || candidate?.candidateId || sessionData?.candidateId || sessionData?.schedule?.candidateId || '';
  const candidateName = user?.fullName || candidate?.fullName || sessionData?.candidateName || sessionData?.schedule?.candidateName || '';
  const candidateGrade = result?.grade || '';

  const answeredCount = questions.filter(
    (q: any) => answers[q.id] !== undefined && answers[q.id] !== null && String(answers[q.id]).trim() !== ''
  ).length;
  const flaggedCount = Object.values(flagged).filter(Boolean).length;
  const unansweredCount = Math.max(0, questions.length - answeredCount);
  const isAllAnswered = questions.length > 0 && answeredCount === questions.length;

  if (accessError) {
    return createPortal(
      <div className="fixed inset-0 z-[999999] bg-[#0A1D37]/90 backdrop-blur-sm flex items-center justify-center p-4 font-sans">
        <div className="bg-white rounded-3xl max-w-md w-full p-7 shadow-2xl border border-slate-200 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto border border-rose-200">
            <AlertTriangle className="w-7 h-7" />
          </div>
          <div className="space-y-1.5">
            <h3 className="text-lg font-black text-[#10264B]">Examination Access Restricted</h3>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">{accessError}</p>
          </div>
          <button
            type="button"
            onClick={handleExit}
            className="w-full py-3 px-4 bg-[#F47716] hover:bg-[#DC660E] text-white font-bold text-xs sm:text-sm rounded-xl shadow-md transition-all cursor-pointer"
          >
            Return to Portal
          </button>
        </div>
      </div>,
      document.body
    );
  }

  return createPortal(
    <div className="fixed inset-0 top-0 left-0 w-screen h-screen z-[999999] bg-[#F7F9FC] flex flex-col select-none overflow-hidden font-sans m-0 p-0 border-0">
      {/* Top Proctored Header (Navy Blue & White Branding) */}
      <header className="bg-gradient-to-r from-[#071326] via-[#0D1E3A] to-[#122A54] text-white px-4 sm:px-8 py-3.5 flex items-center justify-between shadow-xl border-b border-slate-800 flex-shrink-0 z-30 relative overflow-hidden">
        {/* Subtle orange accent wave in header background */}
        <div className="absolute right-0 top-0 bottom-0 w-96 bg-gradient-to-l from-orange-500/10 to-transparent pointer-events-none"></div>

        <div className="flex items-center space-x-3 sm:space-x-4 relative z-10">
          <div className="bg-white px-3 sm:px-4 py-1.5 sm:py-2 rounded-xl shadow-md flex items-center flex-shrink-0">
            <img src="/aicqb-logo.png" alt="AIICQB Logo" className="h-9 sm:h-11 w-auto object-contain" />
          </div>

          <div className="hidden sm:block h-8 w-px bg-white/20"></div>

          <div>
            <div className="flex items-center space-x-2">
              <h2 className="font-extrabold text-sm sm:text-base tracking-wide leading-tight text-white">
                {certName}
              </h2>
              <span className="px-2.5 py-0.5 bg-gradient-to-r from-[#F47716] to-[#E35D00] text-white font-mono text-[10px] font-black rounded-md uppercase tracking-wider shadow-xs">
                PROCTORED
              </span>
              {(() => {
                const lvl = sessionData?.level || sessionData?.examLevel || examLevel || level || 'Professional Level';
                const isFnd = lvl.toLowerCase().includes('foundation');
                const isAdv = lvl.toLowerCase().includes('advanced') || lvl.toLowerCase().includes('expert');
                const badgeClass = isFnd
                  ? 'bg-blue-600 text-white border-blue-400'
                  : isAdv
                    ? 'bg-purple-600 text-white border-purple-400'
                    : 'bg-[#F47716] text-white border-orange-400';
                return (
                  <span className={`px-2.5 py-0.5 text-[10px] font-extrabold rounded-md border shadow-xs flex items-center space-x-1 ${badgeClass}`}>
                    <GraduationCap className="w-3 h-3 text-white" />
                    <span>{lvl}</span>
                  </span>
                );
              })()}
            </div>
            <div className="flex items-center space-x-2 sm:space-x-3 text-xs mt-0.5">
              <span className="text-orange-400 font-mono font-bold tracking-wider">
                Exam Code: {examCode}
              </span>
              <span className="text-slate-400">|</span>
              <span className="text-slate-200 font-mono text-[11px]">
                Candidate: {candidateName} ({candidateId})
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center space-x-2 sm:space-x-3 relative z-10">
          {/* Fullscreen Toggle */}
          <button
            onClick={toggleBrowserFullscreen}
            className="p-2 sm:px-3 sm:py-2 rounded-xl bg-slate-800/90 text-slate-300 hover:text-white hover:bg-slate-700 transition-colors flex items-center space-x-1.5 text-xs font-semibold cursor-pointer border border-slate-700"
            title={isFullscreen ? 'Exit Full Screen' : 'Enter Full Screen'}
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4 text-[#F47716]" /> : <Maximize2 className="w-4 h-4 text-slate-300" />}
            <span className="hidden sm:inline">{isFullscreen ? 'Exit Full Screen' : 'Full Screen'}</span>
          </button>

          {isExamStarted && !result && submissionState === 'idle' && (
            <>
              {/* Countdown Timer */}
              <div
                className={`flex items-center space-x-2 px-3 sm:px-4 py-2 rounded-xl font-mono text-sm font-bold shadow-inner ${timeLeft < 300
                  ? 'bg-red-600 text-white animate-pulse'
                  : 'bg-slate-900 border border-slate-700 text-[#F47716]'
                  }`}
              >
                <Clock className="w-4 h-4" />
                <span>{formatTime(timeLeft)}</span>
              </div>

              {/* Top Submit Final Action */}
              <button
                onClick={() => setShowSubmitConfirm(true)}
                disabled={submitting || isTimeExpiredLocked}
                className="px-3 sm:px-5 py-2 bg-gradient-to-r from-[#F47716] to-[#E35D00] hover:from-[#E35D00] hover:to-[#C94E00] disabled:opacity-50 disabled:cursor-not-allowed text-white font-extrabold text-xs sm:text-sm rounded-xl shadow-lg hover:shadow-orange-500/30 transition-all flex items-center space-x-1.5 sm:space-x-2 cursor-pointer border border-orange-400"
                title="Submit Final Exam"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Submitting...</span>
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    <span>Submit Exam</span>
                  </>
                )}
              </button>

              {/* Exit Exam Button (Disabled once time expires / submitting) */}
              <button
                onClick={handleExitExamDirect}
                disabled={submitting || isTimeExpiredLocked}
                className="text-xs font-bold bg-red-950/60 hover:bg-red-900 disabled:opacity-50 disabled:cursor-not-allowed text-red-200 border border-red-800/80 px-3 sm:px-4 py-2 rounded-xl transition-colors cursor-pointer"
                title="Exit Examination (Return to Home Screen)"
              >
                Exit Exam
              </button>
            </>
          )}

          {!isExamStarted && !result && submissionState === 'idle' && (
            <button
              onClick={handleExitExamDirect}
              className="text-xs font-semibold bg-slate-800/80 hover:bg-red-900/60 hover:text-red-200 text-slate-300 px-4 py-2 rounded-xl border border-slate-700 transition-colors cursor-pointer"
            >
              Exit Exam
            </button>
          )}
        </div>
      </header>

      {/* Sub-Header Metrics Ribbon for Active Proctored Session */}
      {isExamStarted && !result && submissionState === 'idle' && (
        <div className="bg-[#071326] text-slate-300 px-4 sm:px-8 py-2 border-b border-slate-800/90 text-xs flex flex-wrap items-center justify-between gap-2 z-20">
          <div className="flex flex-wrap items-center gap-3 sm:gap-6 font-mono text-[11px]">
            <span className="flex items-center space-x-1.5 text-slate-200">
              <Clock className="w-3.5 h-3.5 text-orange-400" />
              <span>Duration: <strong className="text-white">{durationMinutes} Mins</strong></span>
            </span>
            <span className="flex items-center space-x-1.5 text-slate-200">
              <ClipboardList className="w-3.5 h-3.5 text-blue-400" />
              <span>Total Questions: <strong className="text-white">{questions.length}</strong></span>
            </span>
            <span className="flex items-center space-x-1.5 text-emerald-300">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
              <span>Attempted: <strong className="text-white">{answeredCount}</strong></span>
            </span>
            <span className="flex items-center space-x-1.5 text-slate-400">
              <span>Unattempted: <strong className="text-white">{unansweredCount}</strong></span>
            </span>
            <span className="flex items-center space-x-1.5 text-amber-300">
              <Flag className="w-3.5 h-3.5 text-[#F47716]" />
              <span>Marked for Review: <strong className="text-white">{flaggedCount}</strong></span>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <span className={`w-2 h-2 rounded-full ${proctorTelemetry.aiModelStatus === 'unavailable' ? 'bg-amber-400' : 'bg-emerald-400 animate-pulse'}`}></span>
            <span className={`text-[11px] font-bold font-mono ${proctorTelemetry.aiModelStatus === 'unavailable' ? 'text-amber-300' : 'text-emerald-400'}`}>
              {proctorTelemetry.aiModelStatus === 'active'
                ? 'AI PROCTOR: FACE + PERSON ACTIVE'
                : proctorTelemetry.aiModelStatus === 'face_only'
                  ? 'AI PROCTOR: FACE AI ACTIVE'
                  : proctorTelemetry.aiModelStatus === 'loading'
                    ? 'AI PROCTOR: INITIALIZING MODELS...'
                    : 'AI PROCTOR: MODEL UNAVAILABLE'}
            </span>
            <span className="text-slate-500 hidden sm:inline">|</span>
            <span className={`text-[11px] font-mono font-semibold ${proctorTelemetry.connectedDisplaysCount > 1 ? 'text-rose-400' : 'text-slate-300'}`}>
              Displays: {proctorTelemetry.connectedDisplaysCount} ({proctorTelemetry.displayConfiguration})
              {proctorTelemetry.osAgentConnected ? ' • OS Agent' : ''}
            </span>
            {proctorTelemetry.offlineQueueCount > 0 && (
              <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-mono">
                Queued Offline Events: {proctorTelemetry.offlineQueueCount}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Real-Time Proctoring Alert & Recoverable Warning Overlay */}
      {proctorAlert && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-[1000000] w-full max-w-xl px-4 pointer-events-none animate-in slide-in-from-top-4 duration-200">
          <div className="bg-red-600/95 text-white border-2 border-red-400/80 rounded-2xl p-4 shadow-2xl backdrop-blur-md flex items-start space-x-3 pointer-events-auto">
            <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center flex-shrink-0">
              <AlertTriangle className="w-6 h-6 text-white" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-black uppercase tracking-wider text-red-100">AI Proctoring Warning</span>
                <span className="text-[10px] font-mono text-red-200">{proctorAlert.timestamp}</span>
              </div>
              <p className="text-sm font-extrabold text-white leading-tight mt-0.5">{proctorAlert.message}</p>
              {proctorAlert.details && (
                <p className="text-[11px] text-red-100 mt-0.5">{proctorAlert.details}</p>
              )}
              {proctorAlert.recoverableAction && (
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  {proctorAlert.recoverableAction === 'reverify_identity' && (
                    <button
                      type="button"
                      onClick={() => setShowReverificationModal(true)}
                      className="px-3 py-1.5 rounded-lg bg-white text-red-700 text-xs font-extrabold shadow-sm hover:bg-red-50 cursor-pointer"
                    >
                      Reverify Identity Now
                    </button>
                  )}
                  {proctorAlert.recoverableAction === 'resume_screen_share' && (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const scr = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: 'monitor' }, audio: false });
                          setScreenStream(scr);
                          setProctorTelemetry((prev) => ({ ...prev, screenShareActive: true }));
                          setProctorAlert(null);
                        } catch (_) {}
                      }}
                      className="px-3 py-1.5 rounded-lg bg-white text-red-700 text-xs font-extrabold shadow-sm hover:bg-red-50 cursor-pointer"
                    >
                      Resume Screen Sharing
                    </button>
                  )}
                  {proctorAlert.recoverableAction === 'enter_fullscreen' && (
                    <button
                      type="button"
                      onClick={() => {
                        document.documentElement.requestFullscreen().then(() => {
                          setIsFullscreen(true);
                          setProctorAlert(null);
                        }).catch(() => {});
                      }}
                      className="px-3 py-1.5 rounded-lg bg-white text-red-700 text-xs font-extrabold shadow-sm hover:bg-red-50 cursor-pointer"
                    >
                      Re-Enter Fullscreen
                    </button>
                  )}
                  {proctorAlert.recoverableAction === 'recheck_displays' && (
                    <button
                      type="button"
                      onClick={async () => {
                        const { snapshot } = await inspectDisplayEnvironment({ requestPermission: true }).catch(() => ({ snapshot: null }));
                        if (snapshot) {
                          lastDisplaySnapshotRef.current = snapshot;
                          setProctorTelemetry((prev) => ({
                            ...prev,
                            connectedDisplaysCount: snapshot.connectedDisplaysCount,
                            displayConfiguration: snapshot.displayConfiguration,
                            hdmiOutputs: snapshot.hdmiOutputs,
                          }));
                          if (!snapshot.externalMonitorDetected) {
                            setProctorAlert(null);
                          }
                        }
                      }}
                      className="px-3 py-1.5 rounded-lg bg-white text-red-700 text-xs font-extrabold shadow-sm hover:bg-red-50 cursor-pointer"
                    >
                      Re-Check Displays
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setProctorAlert(null)}
                    className="px-2.5 py-1.5 rounded-lg bg-red-800/70 text-red-100 text-[11px] font-bold hover:bg-red-800 cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Mid-Exam Recoverable Identity Reverification Modal */}
      {showReverificationModal && (
        <IdentityVerificationModal
          candidateName={candidateName}
          candidateId={candidateId}
          examName={certName}
          isReverification={true}
          onVerified={(reverifyData) => {
            if (Array.isArray(reverifyData.baselineDescriptor) && reverifyData.baselineDescriptor.length > 0) {
              baselineDescriptorRef.current = reverifyData.baselineDescriptor;
            }
            setMatchScore(reverifyData.matchScore);
            setProctorTelemetry((prev) => ({
              ...prev,
              identityMatchScore: reverifyData.matchScore,
              faceVisibilityStatus: 'visible',
              peopleDetectedCount: 1,
            }));
            setShowReverificationModal(false);
            setProctorAlert(null);
            api.saveIdentityVerification({
              attemptId: sessionData?.attemptId,
              scheduleId,
              examinationId: sessionData?.examId || certificationId || certCode,
              candidatePhoto: reverifyData.candidatePhoto,
              idCardPhoto: idCardPhoto || reverifyData.idCardPhoto,
              registeredPhotoCompared: Boolean(reverifyData.registeredPhotoCompared),
              matchScore: reverifyData.matchScore,
              faceDistance: reverifyData.faceDistance ?? null,
              aiModelUsed: reverifyData.aiModelUsed || 'TinyFaceDetector + 128D FaceRecognition',
              peopleDetected: 1,
              isReverification: true,
              verificationStatus: 'Identity Verified',
            }).catch(() => {});
          }}
          onCancel={() => setShowReverificationModal(false)}
        />
      )}

      {/* Pre-Exam Identity Verification Modal */}
      {showIdentityVerification && (
        <IdentityVerificationModal
          candidateName={candidateName}
          candidateId={candidateId}
          examName={certName}
          onVerified={handleVerificationSuccess}
          onCancel={() => setShowIdentityVerification(false)}
        />
      )}

      {/* Body: Instructions Screen (100% Fits on Screen – No Scrolling Required) */}
      {!isExamStarted && !result && submissionState === 'idle' && (
        <div className="flex-1 overflow-y-auto w-full p-2.5 sm:p-4 md:p-6 bg-gradient-to-br from-[#071326] via-[#0D1E3A] to-[#122A54] flex flex-col items-center justify-center relative">
          {/* Ambient luminous glow & curved background waves */}
          <div className="absolute inset-0 pointer-events-none overflow-hidden opacity-35">
            <div className="absolute -top-32 -right-32 w-96 h-96 bg-orange-500/30 rounded-full blur-[120px]"></div>
            <div className="absolute top-1/2 -left-32 w-96 h-96 bg-blue-600/30 rounded-full blur-[120px]"></div>
            <div className="absolute -bottom-32 right-1/4 w-[500px] h-[300px] bg-orange-600/20 rounded-full blur-[140px]"></div>
            <svg className="absolute w-full h-full inset-0 opacity-40" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="none" viewBox="0 0 1440 800">
              <path d="M-100,180 C320,80 620,440 1500,140" stroke="url(#orangeGradInstructions)" strokeWidth="3" fill="none" />
              <path d="M-100,240 C420,160 820,490 1500,210" stroke="url(#orangeGradInstructions)" strokeWidth="1.5" fill="none" opacity="0.6" />
              <defs>
                <linearGradient id="orangeGradInstructions" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#F47716" stopOpacity="0.8" />
                  <stop offset="100%" stopColor="#E35D00" stopOpacity="0.1" />
                </linearGradient>
              </defs>
            </svg>
          </div>

          <div className="relative z-10 bg-white rounded-2xl sm:rounded-3xl shadow-2xl w-full max-w-4xl p-3 sm:p-4 md:p-5 border border-slate-200/90 space-y-2 sm:space-y-2.5 my-auto animate-fadeIn max-h-[calc(100vh-80px)] overflow-y-auto">
            {/* Header Badge */}
            <div className="flex items-center space-x-2.5 sm:space-x-3">
              <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-orange-50 border border-orange-200 text-[#F47716] flex items-center justify-center flex-shrink-0 shadow-xs">
                <ClipboardCheck className="w-4 h-4 sm:w-5 sm:h-5 text-[#F47716]" />
              </div>
              <div className="space-y-0.5">
                <div className="text-[9px] sm:text-[10px] font-black uppercase tracking-widest text-[#F47716]">
                  OFFICIAL PROCTORED ASSESSMENT
                </div>
                <h3 className="text-lg sm:text-xl font-black text-[#10264B] tracking-tight leading-tight">
                  Candidate Examination Instructions
                </h3>
                <p className="text-[10px] sm:text-[11px] text-slate-500 font-medium">
                  Read carefully before starting the proctored session – AIICQB Secure Examination Engine
                </p>
              </div>
            </div>

            {/* Registered Examination Level Banner matching Requirement 5 */}
            {(() => {
              const activeLevelName = sessionData?.level || sessionData?.examLevel || examLevel || level || 'Professional Level';
              const isFnd = activeLevelName.toLowerCase().includes('foundation');
              const isAdv = activeLevelName.toLowerCase().includes('advanced') || activeLevelName.toLowerCase().includes('expert');
              const badgeStyle = isFnd
                ? 'bg-blue-50 text-blue-700 border-blue-200'
                : isAdv
                  ? 'bg-purple-50 text-purple-700 border-purple-200'
                  : 'bg-orange-50 text-orange-700 border-orange-200';
              return (
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
                    <div>
                      <span className="text-[10px] uppercase font-bold text-slate-400 block">Certification Program</span>
                      <strong className="text-[#10264B] text-sm">{sessionData?.certificationName || certName || 'Certification Assessment'}</strong>
                    </div>
                    <div className="flex items-center space-x-2">
                      <span className="text-[10px] uppercase font-bold text-slate-400">Registered Level:</span>
                      <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-extrabold border ${badgeStyle} flex items-center space-x-1`}>
                        <GraduationCap className="w-3.5 h-3.5" />
                        <span>{activeLevelName}</span>
                      </span>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                    <div>
                      <span className="text-slate-400 block text-[10px]">Exam Duration:</span>
                      <strong className="text-slate-800">{durationMinutes} Minutes</strong>
                    </div>
                    <div>
                      <span className="text-slate-400 block text-[10px]">Total Marks:</span>
                      <strong className="text-slate-800">{sessionData?.totalMarks || (questions.length * 2)} Marks</strong>
                    </div>
                    <div>
                      <span className="text-slate-400 block text-[10px]">Passing Criteria:</span>
                      <strong className="text-emerald-700 font-bold">{sessionData?.passingPercentage ?? 50}% Required</strong>
                    </div>
                    <div>
                      <span className="text-slate-400 block text-[10px]">Exam Attempt:</span>
                      <strong className="text-[#F47716] font-bold">Attempt {sessionData?.attemptNumber || 1} of {sessionData?.allowedAttempts || 3}</strong>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Quick Metrics Bar (4 Horizontal Summary Metrics - Compact) */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-1.5 sm:gap-2 border border-slate-200/90 rounded-xl p-2 sm:p-2.5 bg-slate-50/60">
              {/* 1. Total Questions */}
              <div className="flex items-center space-x-2 md:border-r border-slate-200 pr-1">
                <div className="w-7 h-7 rounded-full border border-blue-400/40 bg-blue-50 text-blue-600 flex items-center justify-center flex-shrink-0">
                  <HelpCircle className="w-3.5 h-3.5" />
                </div>
                <div>
                  <span className="text-[8px] sm:text-[9px] text-slate-500 font-extrabold uppercase tracking-wider block">Total Questions</span>
                  <span className="text-xs sm:text-sm font-black text-[#10264B]">{questions.length} Questions</span>
                </div>
              </div>

              {/* 2. Duration */}
              <div className="flex items-center space-x-2 md:border-r border-slate-200 pr-1">
                <div className="w-7 h-7 rounded-full border border-orange-400/40 bg-orange-50 text-orange-500 flex items-center justify-center flex-shrink-0">
                  <Clock className="w-3.5 h-3.5" />
                </div>
                <div>
                  <span className="text-[8px] sm:text-[9px] text-slate-500 font-extrabold uppercase tracking-wider block">Duration</span>
                  <span className="text-xs sm:text-sm font-black text-[#10264B]">{durationMinutes} Minutes</span>
                </div>
              </div>

              {/* 3. Passing Threshold */}
              <div className="flex items-center space-x-2 md:border-r border-slate-200 pr-1">
                <div className="w-7 h-7 rounded-full border border-blue-400/40 bg-blue-50 text-blue-600 flex items-center justify-center flex-shrink-0">
                  <Target className="w-3.5 h-3.5" />
                </div>
                <div>
                  <span className="text-[8px] sm:text-[9px] text-slate-500 font-extrabold uppercase tracking-wider block">Passing Threshold</span>
                  <span className="text-xs sm:text-sm font-black text-[#F47716]">{sessionData?.passingPercentage ?? 50}% Score</span>
                </div>
              </div>

              {/* 4. Proctoring Mode */}
              <div className="flex items-center space-x-2">
                <div className="w-7 h-7 rounded-full border border-emerald-400/40 bg-emerald-50 text-emerald-600 flex items-center justify-center flex-shrink-0">
                  <ShieldCheck className="w-3.5 h-3.5" />
                </div>
                <div>
                  <span className="text-[8px] sm:text-[9px] text-slate-500 font-extrabold uppercase tracking-wider block">Proctoring Mode</span>
                  <span className="text-[9px] sm:text-[10px] font-bold text-emerald-700 bg-emerald-100/90 px-1.5 py-0.5 rounded inline-block">
                    Secure Sandbox
                  </span>
                </div>
              </div>
            </div>

            {/* 5 Formatted Instructions matching screenshot - Compact Line Heights */}
            <div className="space-y-1 sm:space-y-1.5 pt-0.5 text-[11px] sm:text-xs text-slate-700">
              <div className="flex items-start space-x-2 sm:space-x-2.5">
                <div className="w-4 h-4 rounded-full bg-[#10264B] text-white flex items-center justify-center font-bold text-[10px] flex-shrink-0 mt-0.5 shadow-xs">
                  1
                </div>
                <p className="leading-tight">
                  The examination consists of <strong className="font-bold text-slate-900">{questions.length} questions</strong> covering both theoretical mastery and hands-on applied technical scenarios.
                </p>
              </div>

              <div className="flex items-start space-x-2 sm:space-x-2.5">
                <div className="w-4 h-4 rounded-full bg-[#10264B] text-white flex items-center justify-center font-bold text-[10px] flex-shrink-0 mt-0.5 shadow-xs">
                  2
                </div>
                <p className="leading-tight">
                  Total time duration: <strong className="font-bold text-slate-900">{durationMinutes} Minutes</strong>. An automated countdown timer will display continuously at the top. The exam automatically submits when the timer reaches 00:00.
                </p>
              </div>

              <div className="flex items-start space-x-2 sm:space-x-2.5">
                <div className="w-4 h-4 rounded-full bg-[#10264B] text-white flex items-center justify-center font-bold text-[10px] flex-shrink-0 mt-0.5 shadow-xs">
                  3
                </div>
                <p className="leading-tight">
                  Minimum passing score threshold: <strong className="font-bold text-slate-900">{sessionData?.passingPercentage ?? 50}%</strong>. Achieving ≥ {sessionData?.passingPercentage ?? 50}% immediately qualifies you for the official AIICQB International Certification with a unique cryptographic verification ID and QR code.
                </p>
              </div>

              <div className="flex items-start space-x-2 sm:space-x-2.5">
                <div className="w-4 h-4 rounded-full bg-[#10264B] text-white flex items-center justify-center font-bold text-[10px] flex-shrink-0 mt-0.5 shadow-xs">
                  4
                </div>
                <p className="leading-tight">
                  Practical assessment questions are evaluated via automated test <strong className="font-bold text-slate-900">rubrics</strong> in an isolated execution sandbox. Select and verify your answers before submission.
                </p>
              </div>

              <div className="flex items-start space-x-2 sm:space-x-2.5">
                <div className="w-4 h-4 rounded-full bg-[#10264B] text-white flex items-center justify-center font-bold text-[10px] flex-shrink-0 mt-0.5 shadow-xs">
                  5
                </div>
                <p className="leading-tight">
                  <strong className="font-bold text-slate-900">No negative marking.</strong> Answer all questions before final submission. You can mark questions for review and navigate freely using the Question Palette.
                </p>
              </div>
            </div>

            {/* Proctored Lock Notice - Compact */}
            <div className="p-1.5 sm:p-2 bg-amber-50 rounded-lg border border-amber-200/90 text-[10px] sm:text-[11px] text-amber-900 flex items-center space-x-2">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 flex-shrink-0 fill-amber-100" />
              <span>
                <strong className="font-bold text-amber-950">Full-Screen Proctored Session:</strong> Opening external browser tabs or switching windows is monitored. Please remain on this screen until your exam is submitted.
              </span>
            </div>

            {/* Candidate Confirmation Checkbox - Compact */}
            <div
              onClick={() => setIsAgreed(!isAgreed)}
              className="flex items-center space-x-2 p-1.5 sm:p-2 rounded-lg border border-blue-200/80 bg-blue-50/20 hover:bg-white hover:border-[#F47716] transition-all cursor-pointer select-none"
            >
              <input
                type="checkbox"
                id="agree"
                checked={isAgreed}
                onChange={(e) => {
                  e.stopPropagation();
                  setIsAgreed(e.target.checked);
                }}
                className="w-4 h-4 rounded border-gray-300 text-[#F47716] focus:ring-[#F47716] cursor-pointer"
              />
              <label
                htmlFor="agree"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsAgreed(!isAgreed);
                }}
                className="text-[10px] sm:text-[11px] font-medium text-slate-800 cursor-pointer select-none leading-snug flex-1"
              >
                I confirm that I am the registered candidate (<strong className="font-bold text-slate-900">{candidateName} – {candidateId}</strong>) and agree to adhere to the AIICQB Code of Examination Ethics.
              </label>
            </div>

            {/* Active Server Timer Banner if candidate refreshed/reopened mid-exam */}
            {sessionData?.alreadyStarted && !isTimeExpiredLocked && (
              <div className="p-2.5 sm:p-3 bg-orange-50 border border-orange-300 rounded-xl flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center space-x-2 text-orange-950 font-bold">
                  <Clock className="w-4 h-4 text-[#F47716] flex-shrink-0" />
                  <span>Active Attempt In Progress — Timer cannot be reset on refresh or reopen.</span>
                </div>
                <span className="font-mono font-black text-sm text-[#10264B] bg-white px-3 py-1 rounded-lg border border-orange-200">
                  {formatTime(timeLeft)}
                </span>
              </div>
            )}

            {/* Action CTA: Big Start Exam Button (Always Prominent & Visible Without Scrolling) */}
            <div className="flex justify-center pt-0.5">
              <button
                disabled={!isAgreed || isTimeExpiredLocked}
                onClick={() => handleStartExam()}
                className="w-full sm:w-auto px-8 sm:px-12 py-2.5 sm:py-3 bg-gradient-to-r from-[#F47716] to-[#E35D00] hover:from-[#E35D00] hover:to-[#C94E00] disabled:bg-gray-300 disabled:from-gray-300 disabled:to-gray-300 disabled:text-gray-500 disabled:cursor-not-allowed text-white font-black text-xs sm:text-sm rounded-xl shadow-xl hover:shadow-orange-500/30 transition-all flex items-center justify-center space-x-2 cursor-pointer border border-orange-400"
              >
                <Play className="w-3.5 h-3.5 fill-white" />
                <span>{sessionData?.alreadyStarted ? 'Resume Active Examination' : 'Start Examination Now'}</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Professional "Time Expired – Exam Automatically Submitted" Confirmation Screen */}
      {autoSubmittedNotice && result && (
        <div className="flex-1 overflow-y-auto w-full p-4 sm:p-6 bg-gradient-to-br from-[#071326] via-[#0D1E3A] to-[#122A54] flex items-center justify-center relative">
          <div className="relative z-10 bg-white rounded-3xl shadow-2xl max-w-xl w-full overflow-hidden border border-slate-200 animate-fadeIn">
            <div className="bg-gradient-to-r from-[#10264B] via-[#173564] to-[#0D1E3A] px-6 py-6 text-white text-center space-y-3 border-b-4 border-[#F47716]">
              <div className="w-16 h-16 rounded-2xl bg-orange-500/20 border border-orange-400/40 text-[#F47716] flex items-center justify-center mx-auto">
                <Clock className="w-8 h-8" />
              </div>
              <div className="space-y-1">
                <span className="inline-block px-3 py-0.5 rounded-full bg-orange-500/20 border border-orange-400/40 text-orange-200 text-[10px] font-black uppercase tracking-widest">
                  Timer Reached 00:00
                </span>
                <h3 className="text-xl sm:text-2xl font-black text-white leading-tight">
                  Time Expired – Exam Automatically Submitted
                </h3>
              </div>
            </div>

            <div className="p-6 sm:p-7 space-y-5 text-xs sm:text-sm">
              <p className="text-slate-600 text-center leading-relaxed">
                Your official examination time has ended. All attempted responses were locked at{' '}
                <strong className="text-[#10264B]">00:00</strong> and securely submitted and graded on AIICQB servers.
              </p>

              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-2.5 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 font-medium">Candidate</span>
                  <span className="font-bold text-[#10264B]">{candidateName} ({candidateId})</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 font-medium">Examination</span>
                  <span className="font-bold text-[#10264B] text-right">{certName}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 font-medium">Attempted / Unanswered</span>
                  <span className="font-mono font-bold text-slate-800">
                    {autoSubmittedSummary?.answeredCount ?? result.answeredCount ?? 0} Attempted •{' '}
                    {autoSubmittedSummary?.unansweredCount ?? result.unansweredCount ?? 0} Unanswered
                  </span>
                </div>
                <div className="flex justify-between gap-2 pt-2 border-t border-slate-200">
                  <span className="text-slate-500 font-medium">Submission Timestamp</span>
                  <span className="font-mono font-semibold text-emerald-700">
                    {new Date(autoSubmittedSummary?.submitTime || result.submitTime || Date.now()).toLocaleString()}
                  </span>
                </div>
              </div>

              <div className="text-center space-y-3">
                <button
                  type="button"
                  onClick={() => setAutoSubmittedNotice(false)}
                  className="w-full py-3.5 px-6 bg-gradient-to-r from-[#F47716] to-[#E35D00] hover:brightness-105 text-white font-extrabold text-sm rounded-xl shadow-lg transition-all cursor-pointer flex items-center justify-center space-x-2"
                >
                  <span>Proceed to Official Exam Result</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
                <p className="text-[11px] text-slate-400 font-medium">
                  Redirecting to your scorecard automatically...
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Body: Single-Page Compact Dynamic Exam Result Dashboard (Fits 100% on One Screen) */}
      {result && !autoSubmittedNotice && (() => {
        const passingThreshold = Number(result.passingThreshold ?? sessionData?.passingPercentage ?? 50);
        const totalQs = Number(result.totalQuestions ?? questions.length);
        const correctCnt = Number(result.correctCount ?? 0);
        const wrongCnt = Number(result.wrongCount ?? 0);
        const unansweredCnt = Number(
          result.unansweredCount ?? Math.max(0, totalQs - correctCnt - wrongCnt)
        );
        const answeredCnt = Number(result.answeredCount ?? (correctCnt + wrongCnt));
        const maxAttempts = Number(result.totalAttemptsAllowed ?? sessionData?.allowedAttempts ?? 3);
        const attemptsDone = Number(result.attemptsCompleted ?? sessionData?.attemptNumber ?? 1);
        const attemptsLeft = Number(result.attemptsRemaining ?? Math.max(0, maxAttempts - attemptsDone));
        const activeLvl = result.certificationLevel || sessionData?.level || sessionData?.examLevel || examLevel || level || 'Professional Level';
        const isFnd = activeLvl.toLowerCase().includes('foundation');
        const isExp = activeLvl.toLowerCase().includes('expert') || activeLvl.toLowerCase().includes('advanced');
        const lvlBadgeClass = isFnd
          ? 'bg-blue-50 text-blue-700 border-blue-200'
          : isExp
            ? 'bg-purple-50 text-purple-700 border-purple-200'
            : 'bg-orange-50 text-[#F47716] border-orange-200';
        const pctClamped = Math.max(0, Math.min(100, Number(result.percentage) || 0));

        return (
          <div className="flex-1 overflow-y-auto w-full p-3 sm:p-5 bg-gradient-to-br from-[#071326] via-[#0D1E3A] to-[#122A54] flex items-center justify-center relative">
            {/* Subtle Ambient Glow */}
            <div className="absolute inset-0 pointer-events-none overflow-hidden opacity-30">
              <div className="absolute -top-28 -right-28 w-80 h-80 bg-orange-500/30 rounded-full blur-[110px]" />
              <div className="absolute -bottom-28 -left-28 w-80 h-80 bg-blue-600/30 rounded-full blur-[110px]" />
            </div>

            <div className="relative z-10 bg-white rounded-3xl shadow-2xl max-w-5xl w-full overflow-hidden border border-slate-200/90 animate-fadeIn">
              {/* TOP COMPACT RESULT BANNER */}
              <div
                className={`px-5 sm:px-7 py-4 sm:py-5 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                  result.passed
                    ? 'bg-gradient-to-r from-[#082032] via-[#0E3654] to-[#0B4F4A]'
                    : 'bg-gradient-to-r from-[#1E1028] via-[#10264B] to-[#3B1224]'
                }`}
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div
                    className={`w-12 h-12 sm:w-14 sm:h-14 rounded-2xl flex items-center justify-center flex-shrink-0 ring-4 ${
                      result.passed
                        ? 'bg-emerald-500/20 text-emerald-300 ring-emerald-400/25'
                        : 'bg-rose-500/20 text-rose-300 ring-rose-400/25'
                    }`}
                  >
                    {result.passed ? (
                      <Award className="w-7 h-7 stroke-[2.2]" />
                    ) : (
                      <AlertTriangle className="w-7 h-7 stroke-[2.2]" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider border ${
                          result.passed
                            ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/35'
                            : 'bg-rose-500/20 text-rose-200 border-rose-400/35'
                        }`}
                      >
                        {result.passed
                          ? `RESULT: PASSED (≥ ${passingThreshold}% REQUIRED)`
                          : `RESULT: FAILED (< ${passingThreshold}% REQUIRED)`}
                      </span>
                      {result.autoSubmitted && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-orange-500/25 text-orange-200 border border-orange-400/40">
                          <Clock className="w-3 h-3" />
                          <span>Auto-Submitted on Time Expiry</span>
                        </span>
                      )}
                    </div>
                    <h3 className="text-base sm:text-xl font-black tracking-tight text-white mt-1 leading-snug">
                      {result.passed
                        ? 'Congratulations! You Passed Your AIICQB Examination!'
                        : 'Examination Completed — Passing Score Not Reached'}
                    </h3>
                  </div>
                </div>

                {/* Live Score Pill */}
                <div className="flex items-center gap-3 bg-white/10 backdrop-blur-md border border-white/15 rounded-2xl px-4 py-2.5 flex-shrink-0 self-start sm:self-center">
                  <div className="text-right">
                    <span className="block text-[9.5px] uppercase tracking-wider font-bold text-slate-300">
                      Final Score
                    </span>
                    <span className={`text-2xl sm:text-3xl font-black leading-none ${result.passed ? 'text-emerald-300' : 'text-rose-300'}`}>
                      {pctClamped}%
                    </span>
                  </div>
                  <div className="h-9 w-px bg-white/20" />
                  <div className="text-left text-[11px]">
                    <span className="block font-extrabold text-white">
                      {result.score} / {result.maxScore || 0} Marks
                    </span>
                    <span className="block text-slate-300 font-semibold">
                      {result.grade || (result.passed ? 'Passed' : 'Fail')}
                    </span>
                  </div>
                </div>
              </div>

              {/* MAIN 2-COLUMN BODY (FITS ON ONE SINGLE PAGE) */}
              <div className="p-5 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
                {/* LEFT COLUMN: Candidate & Examination Details */}
                <div className="lg:col-span-5 bg-slate-50/90 border border-slate-200 rounded-2xl p-4 flex flex-col justify-between space-y-3">
                  <div>
                    <h4 className="text-[11px] font-black uppercase tracking-wider text-[#10264B] pb-2 border-b border-slate-200 flex items-center justify-between">
                      <span>Candidate &amp; Exam Summary</span>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${lvlBadgeClass}`}>
                        {activeLvl}
                      </span>
                    </h4>
                    <div className="mt-2.5 space-y-2 text-xs">
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500 font-medium">Candidate Name</span>
                        <span className="font-bold text-[#10264B] text-right">{candidateName}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500 font-medium">Candidate ID</span>
                        <span className="font-mono font-bold text-slate-800">{candidateId}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500 font-medium">Examination</span>
                        <span className="font-bold text-[#10264B] text-right truncate max-w-[200px]">{certName}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500 font-medium">Completion Date</span>
                        <span className="font-semibold text-slate-800">
                          {new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500 font-medium">Attempt Used</span>
                        <span className="font-bold text-slate-800">
                          Attempt {attemptsDone} of {maxAttempts}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2 pt-2 border-t border-slate-200">
                        <span className="text-slate-500 font-medium">Official Status</span>
                        <span className={`font-black text-right ${result.passed ? 'text-emerald-600' : 'text-rose-600'}`}>
                          {result.passed
                            ? 'Passed • Certificate Available'
                            : `Exam Failed (Min ${passingThreshold}% Required)`}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Concise Regulatory Note */}
                  <div
                    className={`p-2.5 rounded-xl border text-[11px] leading-snug font-medium ${
                      result.passed
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : 'bg-rose-50 border-rose-200 text-rose-900'
                    }`}
                  >
                    {result.passed
                      ? 'Congratulations! Your certificate is available.'
                      : 'You have not passed the examination. Your certificate cannot be generated. Please complete re-enrollment payment to attempt again.'}
                  </div>
                </div>

                {/* RIGHT COLUMN: Live Dynamic Score & Question Breakdown */}
                <div className="lg:col-span-7 flex flex-col justify-between space-y-4">
                  {/* Dynamic Score Progress Bar with Passing Threshold Marker */}
                  <div className="bg-slate-50/90 border border-slate-200 rounded-2xl p-4 space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-extrabold text-[#10264B]">Score vs Passing Threshold</span>
                      <span className="font-mono font-bold text-slate-600">
                        {pctClamped}% / {passingThreshold}% required
                      </span>
                    </div>
                    <div className="relative h-3.5 bg-slate-200 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-700 ${
                          result.passed
                            ? 'bg-gradient-to-r from-emerald-500 to-teal-500'
                            : 'bg-gradient-to-r from-rose-500 to-orange-500'
                        }`}
                        style={{ width: `${pctClamped}%` }}
                      />
                      {/* Dynamic Passing Threshold Marker */}
                      <div
                        title={`Passing Threshold: ${passingThreshold}%`}
                        className="absolute top-0 bottom-0 w-0.5 bg-[#10264B]"
                        style={{ left: `${Math.min(99, passingThreshold)}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[10.5px] text-slate-500 font-medium">
                      <span>0%</span>
                      <span className="font-bold text-[#10264B]">Pass Mark: {passingThreshold}%</span>
                      <span>100%</span>
                    </div>
                  </div>

                  {/* 6-Tile Dynamic Performance Breakdown Grid */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    <div className="p-3 rounded-xl bg-white border border-slate-200 text-center">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                        Total Questions
                      </span>
                      <span className="text-lg font-black text-[#10264B]">{totalQs}</span>
                      <span className="text-[10px] text-slate-500 block">{answeredCnt} Answered</span>
                    </div>

                    <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 text-center">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 block">
                        Correct Answers
                      </span>
                      <span className="text-lg font-black text-emerald-700">{correctCnt}</span>
                      <span className="text-[10px] text-emerald-700/80 block">
                        {totalQs > 0 ? Math.round((correctCnt / totalQs) * 100) : 0}% Accuracy
                      </span>
                    </div>

                    <div className="p-3 rounded-xl bg-rose-50/70 border border-rose-200 text-center">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-rose-700 block">
                        Wrong Answers
                      </span>
                      <span className="text-lg font-black text-rose-600">{wrongCnt}</span>
                      <span className="text-[10px] text-rose-700/80 block">
                        {result.negativeMarkingEnabled && result.negativePenaltyDeducted > 0
                          ? `-${result.negativePenaltyDeducted} penalty`
                          : 'No penalty'}
                      </span>
                    </div>

                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-center">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                        Unanswered
                      </span>
                      <span className="text-lg font-black text-slate-700">{unansweredCnt}</span>
                      <span className="text-[10px] text-slate-400 block">Skipped</span>
                    </div>

                    <div className="p-3 rounded-xl bg-orange-50/70 border border-orange-200 text-center">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-orange-700 block">
                        Marks Obtained
                      </span>
                      <span className="text-lg font-black text-[#F47716]">{result.score}</span>
                      <span className="text-[10px] text-slate-500 block">out of {result.maxScore || 0}</span>
                    </div>

                    <div className="p-3 rounded-xl bg-blue-50/70 border border-blue-200 text-center">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-blue-700 block">
                        Passing Required
                      </span>
                      <span className="text-lg font-black text-[#10264B]">{passingThreshold}%</span>
                      <span className="text-[10px] text-slate-500 block">
                        {result.passed ? 'Qualified ✓' : `${Math.max(0, passingThreshold - pctClamped)}% short`}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* CENTERED RE-ENROLLMENT CALLOUT WHEN EXAM FAILED */}
              {!result.passed && (attemptsLeft <= 0 || result.retakeGranted === false || result.reEnrollRequired) && (
                <div className="mx-5 sm:mx-6 mb-4 p-4 sm:p-5 rounded-2xl bg-rose-50/90 border border-rose-200 text-center space-y-3">
                  <div className="space-y-1">
                    <span className="inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-black uppercase tracking-wider">
                      Exam Failed
                    </span>
                    <p className="text-xs sm:text-sm font-bold text-[#10264B]">
                      You did not pass the examination. Complete the re-enrollment payment to unlock your next exam attempt.
                    </p>
                  </div>

                  <div className="w-full flex items-center justify-center px-2">
                    <button
                      type="button"
                      disabled={reEnrollLoading}
                      onClick={async () => {
                        try {
                          setReEnrollLoading(true);
                          const cId = sessionData?.schedule?.certificationId || sessionData?.certificationId || certificationId || '';
                          let certInfo: any = null;
                          if (cId) {
                            const certRes = await api.getCertificationById(cId).catch(() => null);
                            certInfo = certRes?.certification || certRes;
                          }
                          if (!certInfo) {
                            const listRes = await api.getCertifications().catch(() => null);
                            const all = Array.isArray(listRes?.certifications) ? listRes.certifications : [];
                            certInfo = all.find((c: any) => c.id === cId || c.code === certCode) || all[0];
                          }
                          const normL = (v?: string) => String(v || '').toLowerCase();
                          const matchedLevelCfg = Array.isArray(certInfo?.examLevels)
                            ? certInfo.examLevels.find((l: any) => normL(l.levelName) === normL(activeLvl))
                            : null;
                          setReEnrollPaymentData({
                            certificationId: certInfo?.id || cId,
                            certificationName: certName || certInfo?.name || 'AIICQB Certification',
                            certificationCode: certCode || certInfo?.code || '',
                            certificationLevel: activeLvl,
                            amount: Number(matchedLevelCfg?.examFee ?? certInfo?.examFee ?? certInfo?.examFeeINR ?? 1),
                            amountUSD: Number(matchedLevelCfg?.examFeeUSD ?? certInfo?.examFeeUSD ?? 1),
                            examDuration: Number(matchedLevelCfg?.examDuration || sessionData?.durationMinutes || certInfo?.duration || 90),
                          });
                        } finally {
                          setReEnrollLoading(false);
                        }
                      }}
                      className="inline-flex items-center justify-center gap-2 min-h-[42px] px-7 py-2.5 rounded-xl bg-gradient-to-r from-[#FF9A1F] via-[#F47716] to-[#DE5400] hover:brightness-105 active:scale-[0.98] text-white font-extrabold text-xs sm:text-sm shadow-[0_6px_16px_rgba(244,119,22,0.3)] transition-all whitespace-nowrap flex-shrink-0 cursor-pointer disabled:opacity-65"
                    >
                      {reEnrollLoading ? (
                        <Loader2 className="w-4 h-4 animate-spin flex-shrink-0" />
                      ) : (
                        <CreditCard className="w-4 h-4 flex-shrink-0" />
                      )}
                      <span>Re-Enroll / Retake Exam</span>
                    </button>
                  </div>
                </div>
              )}

              {/* BOTTOM COMPACT RESPONSIVE ACTION BAR */}
              <div className="px-4 sm:px-6 py-3.5 sm:py-4 bg-slate-50 border-t border-slate-200 flex flex-col md:flex-row items-center justify-between gap-3">
                <p className="text-[11px] text-slate-500 text-center md:text-left">
                  {!result.passed && attemptsLeft > 0 && result.retakeGranted !== false ? (
                    <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
                      <CheckCircle2 className="w-3.5 h-3.5 flex-shrink-0" />
                      <span>No additional payment needed — {attemptsLeft} of {maxAttempts} retake attempt{attemptsLeft > 1 ? 's' : ''} remaining.</span>
                    </span>
                  ) : !result.passed ? (
                    <span className="font-semibold text-rose-700">
                      Previous exam history is preserved in your records.
                    </span>
                  ) : (
                    <>
                      Evaluation support:{' '}
                      <a href="mailto:support@aiicqb.org" className="font-bold text-[#F47716] hover:underline">
                        support@aiicqb.org
                      </a>
                    </>
                  )}
                </p>

                <div className="flex flex-col sm:flex-row items-center justify-center md:justify-end gap-2.5 w-full md:w-auto">
                  {result.passed ? (
                    <>
                      <button
                        onClick={() => setShowCertificate(true)}
                        className="w-full sm:w-auto min-h-[40px] px-4 sm:px-5 py-2 sm:py-2.5 bg-gradient-to-r from-[#F47716] to-[#E35D00] hover:brightness-105 text-white font-extrabold text-xs sm:text-sm rounded-xl shadow-md transition-all flex items-center justify-center gap-2 whitespace-nowrap flex-shrink-0 cursor-pointer"
                      >
                        <Award className="w-4 h-4 flex-shrink-0" />
                        <span>View Official Certificate</span>
                      </button>
                      <button
                        onClick={() => {
                          handleExit();
                          navigate('/portal/certificates');
                        }}
                        className="w-full sm:w-auto min-h-[40px] px-4 sm:px-5 py-2 sm:py-2.5 bg-[#10264B] hover:bg-[#1E3A6E] text-white font-bold text-xs sm:text-sm rounded-xl shadow-sm transition-all flex items-center justify-center gap-2 whitespace-nowrap flex-shrink-0 cursor-pointer"
                      >
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0" />
                        <span>My Certificates</span>
                      </button>
                    </>
                  ) : attemptsLeft > 0 && result.retakeGranted !== false ? (
                    <button
                      onClick={() => handleRetakeExam()}
                      className="w-full sm:w-auto min-h-[40px] px-4 sm:px-5 py-2 sm:py-2.5 bg-gradient-to-r from-[#F47716] to-[#E35D00] hover:brightness-105 text-white font-extrabold text-xs sm:text-sm rounded-xl shadow-md transition-all flex items-center justify-center gap-2 whitespace-nowrap flex-shrink-0 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5 sm:w-4 sm:h-4 flex-shrink-0" />
                      <span>
                        Retake Exam{' '}
                        <span className="font-bold opacity-95">
                          ({attemptsDone + 1}/{maxAttempts})
                        </span>
                      </span>
                    </button>
                  ) : null}

                  <button
                    onClick={handleExit}
                    className="w-full sm:w-auto min-h-[40px] px-5 py-2 bg-white hover:bg-slate-100 text-slate-700 font-bold text-xs sm:text-sm rounded-xl border border-slate-300 transition-all flex items-center justify-center gap-1.5 whitespace-nowrap flex-shrink-0 cursor-pointer"
                  >
                    <Home className="w-4 h-4 text-slate-500 flex-shrink-0" />
                    <span>Close &amp; Return</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Body: Active Examination Layout in WHITE & NAVY BLUE Theme */}
      {isExamStarted && !result && submissionState === 'idle' && currentQuestion && (
        <div className="flex-1 flex flex-col md:flex-row overflow-hidden bg-[#F7F9FC]">
          {/* Main Question & Answer Section (White & Navy Blue Theme) */}
          <main className="flex-1 p-4 sm:p-8 overflow-y-auto space-y-6">
            {/* Question Card Container */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 sm:p-8 space-y-6">
              {/* Question Header & Action Row */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                  <span className="text-xs font-black uppercase tracking-wider text-white bg-[#10264B] px-3.5 py-1.5 rounded-lg shadow-sm">
                    Question {currentIndex + 1} of {questions.length}
                  </span>
                  <span className="text-xs font-bold text-[#F47716] bg-orange-50 border border-orange-200 px-3 py-1 rounded-lg">
                    +{currentQuestion.points} Marks
                  </span>
                  {currentQuestion.type === 'coding' && (
                    <span className="text-xs font-bold text-blue-700 bg-blue-50 border border-blue-200 px-3 py-1 rounded-lg flex items-center space-x-1">
                      <Code2 className="w-3.5 h-3.5" />
                      <span>Practical Code Sandbox</span>
                    </span>
                  )}
                </div>

                <button
                  onClick={() => toggleFlag(currentQuestion.id)}
                  disabled={isTimeExpiredLocked || submitting}
                  className={`inline-flex items-center space-x-1.5 text-xs font-bold px-3.5 py-1.5 rounded-lg border transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${flagged[currentQuestion.id]
                    ? 'bg-orange-50 border-[#F47716] text-[#F47716] shadow-sm'
                    : 'bg-white border-slate-300 text-slate-600 hover:border-[#10264B] hover:text-[#10264B]'
                    }`}
                >
                  <Flag className="w-3.5 h-3.5" />
                  <span>{flagged[currentQuestion.id] ? 'Flagged for Review' : 'Flag Question'}</span>
                </button>
              </div>

              {/* All Answered Notice Banner */}
              {answeredCount === questions.length && (
                <div className="bg-emerald-50 border border-emerald-300 rounded-xl p-3 flex items-center justify-between animate-in fade-in duration-300">
                  <div className="flex items-center space-x-2.5 text-xs text-emerald-900 font-semibold">
                    <CheckCircle className="w-4 h-4 text-emerald-600 flex-shrink-0" />
                    <span>All {questions.length} questions answered! You can review your choices or click Submit Final Exam anytime.</span>
                  </div>
                  <button
                    onClick={() => setShowSubmitConfirm(true)}
                    className="ml-3 px-3.5 py-1.5 bg-[#F47716] hover:bg-[#DC660E] text-white font-extrabold text-xs rounded-lg shadow-sm transition-all cursor-pointer whitespace-nowrap"
                  >
                    Submit Exam
                  </button>
                </div>
              )}

              {/* Question Text (Dark Navy Blue) */}
              <div className="space-y-4">
                <h3 className="text-base sm:text-xl font-bold text-[#10264B] leading-relaxed">
                  {currentQuestion.question}
                </h3>

                {/* Multiple Choice Options (White & Navy Blue Card Theme) */}
                {(currentQuestion.type || 'mcq').toLowerCase() === 'mcq' && currentQuestion.options && (
                  <div className="space-y-3 pt-2">
                    {currentQuestion.options.map((option: string, optIdx: number) => {
                      const selected = answers[currentQuestion.id] === optIdx;
                      const optionLetter = String.fromCharCode(65 + optIdx); // A, B, C, D
                      return (
                        <button
                          key={optIdx}
                          type="button"
                          disabled={isTimeExpiredLocked || submitting}
                          onClick={() => handleSelectAnswer(currentQuestion.id, optIdx)}
                          className={`w-full text-left flex items-start space-x-4 p-4 rounded-xl border-2 transition-all disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer ${
                            selected
                              ? 'border-[#10264B] bg-[#10264B] text-white shadow-md transform scale-[1.008]'
                              : 'border-slate-200 bg-white hover:border-[#10264B] hover:bg-slate-50/80 text-slate-800'
                          }`}
                        >
                          {/* Option Badge (A, B, C, D) */}
                          <div
                            className={`w-7 h-7 rounded-lg flex items-center justify-center font-bold text-xs flex-shrink-0 transition-colors ${
                              selected
                                ? 'bg-[#F47716] text-white shadow-sm'
                                : 'bg-slate-100 text-[#10264B] border border-slate-300'
                            }`}
                          >
                            {selected ? <Check className="w-4 h-4" /> : optionLetter}
                          </div>

                          <div className="flex-1 pt-0.5">
                            <span
                              className={`text-sm sm:text-base leading-snug ${
                                selected ? 'font-semibold text-white' : 'font-medium text-slate-800'
                              }`}
                            >
                              {option}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Practical Coding Sandbox Workspace */}
                {currentQuestion.type === 'coding' && (
                  <div className="space-y-3 pt-2">
                    <div className="bg-[#10264B] text-white text-xs px-4 py-2.5 rounded-t-xl font-mono flex items-center justify-between border border-[#10264B]">
                      <div className="flex items-center space-x-2">
                        <Code2 className="w-4 h-4 text-[#F47716]" />
                        <span className="font-bold">sandbox_solution.js • Node.js v20 Runtime</span>
                      </div>
                      <span className="text-[10px] text-emerald-400 font-bold bg-emerald-950/80 px-2.5 py-0.5 rounded border border-emerald-500/40">
                        ● Isolated Execution Engine
                      </span>
                    </div>
                    <textarea
                      rows={12}
                      disabled={isTimeExpiredLocked || submitting}
                      readOnly={isTimeExpiredLocked || submitting}
                      value={answers[currentQuestion.id] !== undefined ? answers[currentQuestion.id] : currentQuestion.sampleCode || ''}
                      onChange={(e) => handleSelectAnswer(currentQuestion.id, e.target.value)}
                      placeholder="// Enter your JavaScript solution here..."
                      className="w-full p-4 font-mono text-sm bg-slate-950 text-emerald-400 rounded-b-xl border-2 border-slate-800 focus:border-[#F47716] focus:outline-none focus:ring-2 focus:ring-orange-200 disabled:opacity-60"
                    />
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-600 flex items-center justify-between">
                      <span>Automated evaluation rubric will execute boundary test assertions upon submission.</span>
                      <span className="font-mono text-slate-400 text-[11px]">UTF-8 • Sandbox Verified</span>
                    </div>
                  </div>
                )}
              </div>

              {/* Prev / Next Bottom Controls */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-6 border-t border-slate-100">
                <button
                  disabled={currentIndex === 0 || isTimeExpiredLocked || submitting}
                  onClick={() => setCurrentIndex((prev) => Math.max(0, prev - 1))}
                  className="inline-flex items-center space-x-2 px-5 py-2.5 border-2 border-[#10264B] rounded-xl text-xs font-bold text-[#10264B] hover:bg-[#10264B] hover:text-white transition-all disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-[#10264B] cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>Previous Question</span>
                </button>

                <div className="flex items-center space-x-3">
                  {currentIndex < questions.length - 1 ? (
                    <button
                      disabled={isTimeExpiredLocked || submitting}
                      onClick={() => setCurrentIndex((prev) => Math.min(questions.length - 1, prev + 1))}
                      className="inline-flex items-center space-x-2 px-6 py-2.5 bg-[#10264B] hover:bg-[#1E3A6E] disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl text-xs font-bold shadow-md transition-all cursor-pointer"
                    >
                      <span>Next Question</span>
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  ) : (
                    <button
                      disabled={submitting || isTimeExpiredLocked}
                      onClick={() => setShowSubmitConfirm(true)}
                      className="inline-flex items-center space-x-2 px-6 py-2.5 rounded-xl text-xs font-extrabold transition-all border bg-gradient-to-r from-[#F47716] to-[#E35D00] hover:from-[#E35D00] hover:to-[#C94E00] text-white shadow-lg hover:shadow-orange-500/25 cursor-pointer border-orange-400"
                      title="Submit Final Exam"
                    >
                      <span>Submit Final Exam</span>
                      <Send className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </main>

          {/* Right Question Palette (White & Navy Blue Sidebar) */}
          <aside className="w-full md:w-80 bg-white border-l border-slate-200 p-5 sm:p-6 flex flex-col justify-between flex-shrink-0 shadow-sm overflow-y-auto max-h-[calc(100vh-70px)]">
            <div className="space-y-4">
              {/* Live AI Proctoring Camera Stream Widget */}
              <div className="bg-[#071326] rounded-2xl border border-slate-700/80 overflow-hidden shadow-sm relative">
                <div className="relative aspect-video bg-black flex items-center justify-center overflow-hidden">
                  <video
                    ref={proctorVideoRef}
                    autoPlay
                    playsInline
                    muted
                    className="w-full h-full object-cover transform scale-x-[-1]"
                  />
                  {/* Proctoring HUD Reticle */}
                  <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
                    <div className="w-20 h-28 rounded-[50%] border-2 border-dashed border-emerald-400/60 opacity-70"></div>
                  </div>
                  {/* Live Status Overlay (Real AI Model State — Never Hardcoded) */}
                  <div className="absolute top-2 left-2 flex items-center space-x-1.5 px-2 py-0.5 rounded-md bg-black/75 backdrop-blur-xs text-[10px] font-mono font-bold text-white border border-white/10">
                    <span className={`w-1.5 h-1.5 rounded-full ${mediaStream ? 'bg-emerald-400 animate-pulse' : 'bg-rose-500'}`}></span>
                    <span>
                      {mediaStream
                        ? `PEOPLE: ${proctorTelemetry.peopleDetectedCount || 1}`
                        : 'CAMERA INACTIVE'}
                    </span>
                  </div>
                  {/* Face Visibility Status */}
                  <div className="absolute bottom-2 right-2 flex items-center space-x-1 px-1.5 py-0.5 rounded bg-black/75 text-[9px] font-mono text-emerald-300">
                    <Eye className="w-2.5 h-2.5" />
                    <span>
                      FACE: {proctorTelemetry.faceVisibilityStatus === 'visible'
                        ? 'VISIBLE'
                        : proctorTelemetry.faceVisibilityStatus.toUpperCase()}
                    </span>
                  </div>
                </div>
                <div className="px-3 py-1.5 bg-[#0D1E3A] flex items-center justify-between text-[10px] text-slate-300 border-t border-slate-800">
                  <span className="flex items-center space-x-1">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                    <span className="font-semibold">
                      {identityVerified ? 'Identity Verified' : 'Pending Verification'}
                    </span>
                  </span>
                  <span className="font-mono text-slate-400 text-[9px]">
                    {proctorTelemetry.identityMatchScore != null
                      ? `Match: ${proctorTelemetry.identityMatchScore}%`
                      : 'Baseline Active'}
                  </span>
                </div>
              </div>

              {/* Palette Card Header */}
              <div className="bg-[#10264B] text-white p-4 rounded-xl flex items-center justify-between shadow-sm">
                <div>
                  <h4 className="text-xs font-black uppercase tracking-wider text-white">
                    Question Palette
                  </h4>
                  <p className="text-[11px] text-slate-300 mt-0.5">
                    {questions.length} Total Assessment Items
                  </p>
                </div>
                <span className="w-8 h-8 rounded-lg bg-white/10 text-white font-mono font-bold text-xs flex items-center justify-center">
                  {currentIndex + 1}
                </span>
              </div>

              {/* Number Buttons Grid */}
              <div className="grid grid-cols-5 gap-2.5">
                {questions.map((q: any, idx: number) => {
                  const isCurrent = idx === currentIndex;
                  const isAnswered = answers[q.id] !== undefined && answers[q.id] !== '';
                  const isFlag = flagged[q.id];

                  let buttonStyle = 'bg-white text-[#10264B] border-2 border-slate-200 hover:border-[#10264B]';
                  if (isAnswered) buttonStyle = 'bg-emerald-600 text-white border-2 border-emerald-600 shadow-xs font-bold';
                  if (isFlag) buttonStyle = 'bg-[#F47716] text-white border-2 border-[#F47716] shadow-xs font-bold';
                  if (isCurrent) buttonStyle += ' ring-2 ring-offset-1 ring-[#10264B] font-black scale-105';

                  return (
                    <button
                      key={q.id}
                      disabled={isTimeExpiredLocked || submitting}
                      onClick={() => setCurrentIndex(idx)}
                      className={`h-10 rounded-xl text-xs font-bold transition-all disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer flex items-center justify-center ${buttonStyle}`}
                    >
                      {idx + 1}
                    </button>
                  );
                })}
              </div>

              {/* Color Legend (White & Navy Blue Context) */}
              <div className="space-y-2.5 bg-slate-50 p-4 rounded-xl border border-slate-200 text-xs">
                <div className="flex items-center justify-between">
                  <div className="flex items-center space-x-2 text-slate-700">
                    <div className="w-3.5 h-3.5 rounded-md bg-emerald-600"></div>
                    <span className="font-medium">Answered</span>
                  </div>
                  <span className="font-bold font-mono text-emerald-700">{answeredCount}</span>
                </div>
                <div className="flex items-center justify-between">
                  <div className="flex items-center space-x-2 text-slate-700">
                    <div className="w-3.5 h-3.5 rounded-md bg-[#F47716]"></div>
                    <span className="font-medium">Flagged</span>
                  </div>
                  <span className="font-bold font-mono text-[#F47716]">{flaggedCount}</span>
                </div>
                <div className="flex items-center justify-between">
                  <div className="flex items-center space-x-2 text-slate-700">
                    <div className="w-3.5 h-3.5 rounded-md bg-white border-2 border-slate-300"></div>
                    <span className="font-medium">Unanswered</span>
                  </div>
                  <span className="font-bold font-mono text-slate-500">{unansweredCount}</span>
                </div>
              </div>
            </div>

            {/* Bottom Final Submit Button */}
            <div className="pt-4 border-t border-slate-100">
              <button
                onClick={() => setShowSubmitConfirm(true)}
                disabled={submitting}
                className="w-full py-3.5 font-extrabold text-xs rounded-xl transition-all flex items-center justify-center space-x-2 border bg-gradient-to-r from-[#F47716] to-[#E35D00] hover:from-[#E35D00] hover:to-[#C94E00] text-white shadow-lg hover:shadow-orange-500/25 cursor-pointer border-orange-400"
                title="Submit Final Exam"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-white" />
                    <span>Grading Assessment...</span>
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    <span>Submit Final Exam</span>
                  </>
                )}
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* AICQB Proctored Examination Final Submission Dashboard */}
      {showSubmitConfirm && submissionState === 'idle' && (() => {
        const computedTotalMarks = Number(sessionData?.totalMarks) > 0
          ? Number(sessionData.totalMarks)
          : questions.reduce((sum: number, q: any) => sum + Number(q?.points ?? 2), 0);
        const computedPassingPct = Number(
          sessionData?.passingPercentage ?? sessionData?.schedule?.passingPercentage ?? 50
        );
        const computedPassingMarks = Math.round((computedTotalMarks * computedPassingPct) / 100);
        const completionPct = questions.length > 0 ? Math.round((answeredCount / questions.length) * 100) : 0;
        const displayExamHeadingCode = examCode || certCode || 'AIICQB-ST-CP®';
        const displayDurationMins = durationMinutes || 90;

        return (
          <div className="fixed inset-0 z-[1000000] bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-2.5 sm:p-5 overflow-y-auto animate-in fade-in duration-200">
            <div className="bg-white rounded-2xl sm:rounded-3xl max-w-3xl w-full shadow-[0_25px_60px_-15px_rgba(0,0,0,0.45)] border border-slate-200 overflow-hidden my-auto flex flex-col max-h-[94dvh]">
              {/* 1. Navy Blue Gradient Header with Orange Highlight */}
              <div className="bg-gradient-to-r from-[#071A38] via-[#0E2B5C] to-[#153E7E] px-4 sm:px-7 py-4 sm:py-5 text-white relative overflow-hidden flex-shrink-0">
                {/* Orange corner accent curve matching approved UI */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -left-8 -bottom-10 w-40 h-20 bg-[#F47716] rounded-tr-[60px] rotate-[-10deg] opacity-95"
                />

                <div className="relative z-10 flex items-start sm:items-center justify-between gap-3">
                  <div className="flex flex-wrap sm:flex-nowrap items-center gap-3 sm:gap-4 min-w-0">
                    <div className="bg-white px-2.5 sm:px-3.5 py-1.5 rounded-xl shadow-md flex items-center flex-shrink-0">
                      <img src="/aicqb-logo.png" alt="AIICQB Logo" className="h-8 sm:h-10 w-auto object-contain" />
                    </div>

                    <div className="hidden sm:block h-11 w-px bg-white/20 flex-shrink-0" />

                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider bg-[#F47716] text-white shadow-xs">
                          <Check className="w-3 h-3 stroke-[3]" />
                          <span>FINAL SUBMISSION</span>
                        </span>
                        <span className="hidden sm:inline text-white/30">|</span>
                        <div className="leading-tight min-w-0">
                          <span className="block text-xs sm:text-[13px] font-extrabold text-white truncate">
                            {displayExamHeadingCode}
                          </span>
                          <span className="block text-[10.5px] text-blue-100/85 truncate max-w-[240px]">
                            {certName || 'Certification Examination'}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 mt-1.5">
                        <ClipboardCheck className="w-5 h-5 text-[#F47716] flex-shrink-0" />
                        <h3 className="text-base sm:text-xl font-black italic tracking-tight text-white leading-tight">
                          Submit Proctored Examination
                        </h3>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setShowFinalConfirmPopup(false);
                      setShowSubmitConfirm(false);
                    }}
                    disabled={submitting || savingAndExiting}
                    className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl text-white/90 hover:text-white hover:bg-white/10 flex items-center justify-center transition-colors cursor-pointer flex-shrink-0"
                    title="Return to Exam"
                    aria-label="Close final submission dashboard"
                  >
                    <X className="w-5 h-5 stroke-[2.75]" />
                  </button>
                </div>
              </div>

              {/* Candidate Identity & Countdown Ribbon */}
              <div className="bg-white border-b border-slate-200 px-4 sm:px-7 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700 flex-shrink-0">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <div className="flex items-center gap-1.5">
                    <User className="w-4 h-4 text-slate-500 flex-shrink-0" />
                    <span className="font-semibold text-slate-500">Candidate:</span>
                    <span className="font-extrabold text-[#10264B]">{candidateName}</span>
                  </div>
                  <span className="hidden sm:inline text-slate-300">|</span>
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-slate-500">Candidate ID:</span>
                    <span className="font-mono font-extrabold text-[#10264B]">{candidateId || '—'}</span>
                  </div>
                </div>

                <div
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full font-mono text-xs font-extrabold border ${
                    timeLeft < 300
                      ? 'bg-rose-100 border-rose-300 text-rose-700 animate-pulse'
                      : 'bg-rose-50 border-rose-200 text-rose-700'
                  }`}
                >
                  <Clock className="w-3.5 h-3.5 text-rose-600 flex-shrink-0" />
                  <span>{formatTime(timeLeft)} Remaining</span>
                </div>
              </div>

              {/* Main Scrollable Dashboard Body */}
              <div className="p-4 sm:p-6 space-y-5 overflow-y-auto flex-1 min-h-0 bg-white">
                {/* 2. Examination Summary Strip */}
                <div className="rounded-2xl bg-[#F7FAFE] border border-slate-200/90 px-4 py-3 sm:px-5 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4 items-center">
                  <div className="col-span-2 sm:col-span-1 flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-full bg-orange-100 border border-orange-200 text-[#F47716] flex items-center justify-center flex-shrink-0">
                      <Award className="w-5 h-5" />
                    </div>
                    <div className="leading-tight font-extrabold text-sm text-[#10264B]">
                      <span className="block">Exam</span>
                      <span className="block">Summary</span>
                    </div>
                  </div>

                  <div className="text-left sm:text-center border-l-0 sm:border-l border-slate-200/80 sm:pl-3">
                    <span className="block text-[11px] font-semibold text-slate-500">Total Questions</span>
                    <span className="block text-base sm:text-lg font-black text-[#10264B] mt-0.5">
                      {questions.length}
                    </span>
                  </div>

                  <div className="text-left sm:text-center border-l-0 sm:border-l border-slate-200/80 sm:pl-3">
                    <span className="block text-[11px] font-semibold text-slate-500">Total Marks</span>
                    <span className="block text-base sm:text-lg font-black text-[#10264B] mt-0.5">
                      {computedTotalMarks}
                    </span>
                  </div>

                  <div className="text-left sm:text-center border-l-0 lg:border-l border-slate-200/80 lg:pl-3">
                    <span className="flex items-center sm:justify-center gap-1 text-[11px] font-semibold text-slate-500">
                      <Target className="w-3.5 h-3.5 text-emerald-600 flex-shrink-0" />
                      <span>Passing Marks</span>
                    </span>
                    <span className="block text-sm sm:text-base font-black text-[#15803D] mt-0.5">
                      {computedPassingMarks} ({computedPassingPct}%)
                    </span>
                  </div>

                  <div className="text-left sm:text-center border-l-0 sm:border-l border-slate-200/80 sm:pl-3">
                    <span className="flex items-center sm:justify-center gap-1 text-[11px] font-semibold text-slate-500">
                      <Calendar className="w-3.5 h-3.5 text-slate-500 flex-shrink-0" />
                      <span>Duration</span>
                    </span>
                    <span className="block text-sm sm:text-base font-black text-[#10264B] mt-0.5">
                      {displayDurationMins} Minutes
                    </span>
                  </div>
                </div>

                {/* 3. Overall Assessment Progress Bar */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-[13px]">
                    <span className="font-black text-[#10264B] uppercase tracking-wider">
                      OVERALL ASSESSMENT PROGRESS
                    </span>
                    <span className="font-extrabold text-[#10264B]">
                      {answeredCount} of {questions.length} Answered ({completionPct}%)
                    </span>
                  </div>
                  <div className="w-full h-4 bg-slate-200/80 rounded-full overflow-hidden p-0.5">
                    <div
                      className="h-full bg-gradient-to-r from-[#16A34A] via-[#0EA5E9] to-[#F47716] transition-all duration-300 rounded-full flex items-center justify-end pr-2"
                      style={{ width: `${Math.max(completionPct > 0 ? 7 : 0, Math.min(100, completionPct))}%` }}
                    >
                      {completionPct > 0 && (
                        <span className="text-[10px] font-black text-white leading-none">{completionPct}%</span>
                      )}
                    </div>
                  </div>
                </div>

                {/* 4. Three Clean Status Cards — NO Decorative Watermark Logos */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
                  {/* Answered Card */}
                  <div className="rounded-2xl bg-[#ECFDF3] border border-[#BBF7D0] p-4 sm:p-5 text-center transition-shadow hover:shadow-sm">
                    <div className="w-9 h-9 rounded-full bg-[#16A34A] text-white flex items-center justify-center mx-auto mb-2 shadow-xs">
                      <CheckCircle2 className="w-5 h-5 stroke-[2.5]" />
                    </div>
                    <div className="text-2xl sm:text-3xl font-black text-[#15803D] leading-none">
                      {answeredCount}
                    </div>
                    <div className="text-xs font-black text-[#15803D] uppercase tracking-wider mt-1.5">
                      ANSWERED
                    </div>
                    <div className="text-[11px] font-semibold text-emerald-800/85 mt-0.5">
                      {completionPct}% of Questions
                    </div>
                  </div>

                  {/* Unanswered Card */}
                  <div className="rounded-2xl bg-[#FEF9EB] border border-[#FDE68A] p-4 sm:p-5 text-center transition-shadow hover:shadow-sm">
                    <div className="w-9 h-9 rounded-full bg-[#F97316] text-white flex items-center justify-center mx-auto mb-2 shadow-xs">
                      <AlertCircle className="w-5 h-5 stroke-[2.5]" />
                    </div>
                    <div className="text-2xl sm:text-3xl font-black text-[#DC2626] leading-none">
                      {unansweredCount}
                    </div>
                    <div className="text-xs font-black text-[#DC2626] uppercase tracking-wider mt-1.5">
                      UNANSWERED
                    </div>
                    <div className="text-[11px] font-semibold text-slate-700 mt-0.5">
                      {unansweredCount === 0 ? 'All Completed' : 'Needs Attention'}
                    </div>
                  </div>

                  {/* Flagged Card */}
                  <div className="rounded-2xl bg-[#EFF6FF] border border-[#BFDBFE] p-4 sm:p-5 text-center transition-shadow hover:shadow-sm">
                    <div className="w-9 h-9 rounded-full bg-[#10264B] text-[#F47716] flex items-center justify-center mx-auto mb-2 shadow-xs">
                      <Flag className="w-4 h-4 fill-[#F47716]" />
                    </div>
                    <div className="text-2xl sm:text-3xl font-black text-[#10264B] leading-none">
                      {flaggedCount}
                    </div>
                    <div className="text-xs font-black text-[#10264B] uppercase tracking-wider mt-1.5">
                      FLAGGED
                    </div>
                    <div className="text-[11px] font-semibold text-slate-700 mt-0.5">
                      Bookmarked for Review
                    </div>
                  </div>
                </div>

                {/* 5. Question Quick Review Grid (Dynamic across all questions) */}
                <div className="rounded-2xl bg-[#F8FAFC] border border-slate-200 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-extrabold text-[#10264B] text-sm">Question Item Quick Review</span>
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#1D4ED8]">
                      <Info className="w-3.5 h-3.5 flex-shrink-0" />
                      <span>Click any question number to jump to that question</span>
                    </span>
                  </div>

                  <div className="grid grid-cols-5 sm:grid-cols-8 md:grid-cols-10 gap-2">
                    {questions.map((q: any, idx: number) => {
                      const isAns = answers[q.id] !== undefined && answers[q.id] !== null && String(answers[q.id]).trim() !== '';
                      const isFlg = Boolean(flagged[q.id]);
                      const isCurrent = idx === currentIndex;

                      const btnStyle = isAns
                        ? 'bg-[#15803D] text-white border-[#15803D]'
                        : isFlg
                          ? 'bg-[#F47716] text-white border-[#F47716]'
                          : 'bg-white text-slate-800 border-slate-300 hover:border-[#10264B]';

                      return (
                        <button
                          key={q.id}
                          type="button"
                          onClick={() => {
                            setCurrentIndex(idx);
                            setShowFinalConfirmPopup(false);
                            setShowSubmitConfirm(false);
                          }}
                          className={`relative h-9 rounded-full border text-xs font-extrabold transition-all cursor-pointer flex items-center justify-center gap-1 shadow-2xs hover:scale-105 ${btnStyle} ${
                            isCurrent ? 'ring-2 ring-[#10264B] ring-offset-1' : ''
                          }`}
                          title={`Question ${idx + 1}: ${isAns ? 'Answered' : 'Unanswered'}${isFlg ? ' • Flagged' : ''}`}
                        >
                          <span>{idx + 1}</span>
                          {isAns && (
                            <span className="w-3.5 h-3.5 rounded-full bg-white text-[#15803D] flex items-center justify-center flex-shrink-0">
                              <Check className="w-2.5 h-2.5 stroke-[3]" />
                            </span>
                          )}
                          {!isAns && isFlg && (
                            <Flag className="w-3 h-3 fill-white text-white flex-shrink-0" />
                          )}
                          {isAns && isFlg && (
                            <span
                              title="Answered & Flagged"
                              className="absolute -top-1 -right-1 w-3.5 h-3.5 rounded-full bg-[#F47716] border border-white flex items-center justify-center shadow-xs"
                            >
                              <Flag className="w-2 h-2 fill-white text-white" />
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* 6. Bottom Action Buttons */}
              <div className="bg-slate-50/90 px-4 sm:px-7 py-3.5 sm:py-4 border-t border-slate-200 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 flex-shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setShowFinalConfirmPopup(false);
                    setShowSubmitConfirm(false);
                  }}
                  disabled={submitting || savingAndExiting}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl border border-slate-300 hover:border-slate-400 text-[#10264B] bg-white font-bold text-xs sm:text-sm hover:bg-slate-50 transition-all cursor-pointer disabled:opacity-50"
                >
                  <ArrowLeft className="w-4 h-4 flex-shrink-0" />
                  <span>Return to Review</span>
                </button>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                  <button
                    type="button"
                    disabled={submitting || savingAndExiting || isTimeExpiredLocked}
                    onClick={async () => {
                      try {
                        setSavingAndExiting(true);
                        await handleExitExamDirect();
                      } finally {
                        setSavingAndExiting(false);
                      }
                    }}
                    className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl border border-slate-300 hover:border-[#10264B] text-[#10264B] bg-white font-bold text-xs sm:text-sm hover:bg-slate-50 transition-all cursor-pointer disabled:opacity-50"
                  >
                    {savingAndExiting ? (
                      <Loader2 className="w-4 h-4 animate-spin flex-shrink-0" />
                    ) : (
                      <Bookmark className="w-4 h-4 flex-shrink-0" />
                    )}
                    <span>Save &amp; Exit</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowFinalConfirmPopup(true)}
                    disabled={submitting || savingAndExiting || isTimeExpiredLocked}
                    className="inline-flex items-center justify-center gap-2 px-7 py-2.5 rounded-xl font-extrabold text-xs sm:text-sm transition-all bg-gradient-to-r from-[#FF8C1A] to-[#F47716] hover:from-[#F47716] hover:to-[#E0640A] text-white shadow-[0_6px_18px_rgba(244,119,22,0.35)] cursor-pointer disabled:opacity-50"
                    title="Confirm & Submit Final Exam"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin text-white" />
                        <span>Submitting...</span>
                      </>
                    ) : (
                      <>
                        <Send className="w-4 h-4 flex-shrink-0" />
                        <span>Confirm &amp; Submit Final Exam</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>

            {/* Confirmation Popup Before Final Submission */}
            {showFinalConfirmPopup && (
              <div className="fixed inset-0 z-[1000005] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4">
                <div className="bg-white rounded-2xl max-w-md w-full shadow-2xl border border-slate-200 overflow-hidden animate-in zoom-in-95 duration-150">
                  <div className="bg-gradient-to-r from-[#071A38] to-[#153E7E] px-5 py-4 text-white flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-[#F47716] flex items-center justify-center flex-shrink-0">
                      <AlertTriangle className="w-5 h-5 text-white" />
                    </div>
                    <div>
                      <h4 className="font-black text-sm sm:text-base">Confirm Final Examination Submission</h4>
                      <p className="text-[11px] text-blue-100">Once submitted, answers are locked permanently.</p>
                    </div>
                  </div>

                  <div className="p-5 space-y-4">
                    <div className="grid grid-cols-3 gap-2.5 text-center">
                      <div className="rounded-xl bg-[#ECFDF3] border border-[#BBF7D0] p-2.5">
                        <span className="block text-lg font-black text-[#15803D]">{answeredCount}</span>
                        <span className="block text-[10px] font-bold uppercase text-[#15803D]">Answered</span>
                      </div>
                      <div className="rounded-xl bg-[#FEF9EB] border border-[#FDE68A] p-2.5">
                        <span className="block text-lg font-black text-[#DC2626]">{unansweredCount}</span>
                        <span className="block text-[10px] font-bold uppercase text-[#DC2626]">Unanswered</span>
                      </div>
                      <div className="rounded-xl bg-[#EFF6FF] border border-[#BFDBFE] p-2.5">
                        <span className="block text-lg font-black text-[#10264B]">{flaggedCount}</span>
                        <span className="block text-[10px] font-bold uppercase text-[#10264B]">Flagged</span>
                      </div>
                    </div>

                    <p className="text-xs sm:text-sm text-slate-700 leading-relaxed">
                      Are you sure you want to finalize and submit your examination? You have{' '}
                      <strong>{answeredCount}</strong> answered and{' '}
                      <strong>{unansweredCount}</strong> unanswered question{unansweredCount === 1 ? '' : 's'}.
                      You will be redirected to the mandatory Exam Feedback page immediately after submission.
                    </p>

                    <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 pt-1">
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => setShowFinalConfirmPopup(false)}
                        className="px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs sm:text-sm font-bold cursor-pointer"
                      >
                        Cancel &amp; Review
                      </button>
                      <button
                        type="button"
                        disabled={submitting || submissionState !== 'idle' || isTimeExpiredLocked}
                        onClick={async () => {
                          if (submitInFlightRef.current || submissionState !== 'idle') return;
                          setSubmissionState('submitting');
                          setIsExamStarted(false);
                          setShowFinalConfirmPopup(false);
                          setShowSubmitConfirm(false);
                          await handleSubmitExam(true, 'manual');
                        }}
                        className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#FF8C1A] to-[#F47716] hover:from-[#F47716] hover:to-[#E0640A] text-white text-xs sm:text-sm font-extrabold shadow-md flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                      >
                        {submitting ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Submitting...</span>
                          </>
                        ) : (
                          <>
                            <Send className="w-4 h-4" />
                            <span>Yes, Submit Exam</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* Certificate Modal Viewer — Strictly Allowed ONLY When Passed */}
      {showCertificate && result?.passed && result?.certificate && (
        <CertificateModal
          certificate={{
            ...(result?.certificate || {}),
            candidateName,
            candidateId,
            certificationName: certName,
            certificationCode: certCode,
            grade: candidateGrade,
            score: result?.score,
            percentage: result?.percentage,
            ceoName: result?.certificate?.issuer?.ceo || '',
            directorName: result?.certificate?.issuer?.director || '',
          }}
          onClose={() => setShowCertificate(false)}
        />
      )}

      {/* Re-Enrollment Razorpay Payment Modal after 3 Failed Attempts */}
      {reEnrollPaymentData && (
        <RazorpayModal
          certificationId={reEnrollPaymentData.certificationId}
          certificationName={reEnrollPaymentData.certificationName}
          certificationCode={reEnrollPaymentData.certificationCode}
          certificationLevel={reEnrollPaymentData.certificationLevel}
          amount={reEnrollPaymentData.amount}
          amountUSD={reEnrollPaymentData.amountUSD}
          examDuration={reEnrollPaymentData.examDuration}
          onSuccess={() => {
            setReEnrollPaymentData(null);
            onExamCompleted();
            handleExit();
          }}
          onClose={() => setReEnrollPaymentData(null)}
        />
      )}

      {/* Dedicated Submission Processing Screen (Never flashes MCQ dashboard during finalization) */}
      {(submissionState === 'submitting' ||
        submissionState === 'submitted' ||
        submissionState === 'awaiting_feedback' ||
        isTimeExpiredLocked) &&
        !result &&
        !submitError &&
        submissionState !== 'error' && (
          <div className="fixed inset-0 z-[1000001] bg-[#0A1D37]/95 backdrop-blur-md flex items-center justify-center p-4 font-sans">
            <div className="bg-white rounded-3xl max-w-md w-full p-8 shadow-2xl border border-slate-200 text-center space-y-5">
              <div className="w-16 h-16 rounded-2xl bg-orange-50 text-[#F47716] flex items-center justify-center mx-auto border border-orange-200 shadow-inner">
                <Loader2 className="w-8 h-8 animate-spin" />
              </div>
              <div className="space-y-2">
                {isTimeExpiredLocked && (
                  <span className="inline-block px-3 py-0.5 rounded-full bg-orange-100 text-orange-800 text-[10px] font-black uppercase tracking-wider">
                    Countdown Reached 00:00
                  </span>
                )}
                <h3 className="text-xl font-black text-[#10264B]">
                  {isTimeExpiredLocked
                    ? 'Time Expired – Submitting Your Examination…'
                    : 'Submitting Your Examination…'}
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  Please wait while we securely process your answers.
                </p>
              </div>
            </div>
          </div>
        )}

      {/* Submission Retry Overlay (locked answers preserved locally; no return to MCQ allowed) */}
      {(submitError || submissionState === 'error') && !result && (
        <div className="fixed inset-0 z-[1000001] bg-[#0A1D37]/95 backdrop-blur-md flex items-center justify-center p-4 font-sans">
          <div className="bg-white rounded-3xl max-w-md w-full p-7 shadow-2xl border border-slate-200 text-center space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto border border-amber-200">
              <AlertTriangle className="w-7 h-7" />
            </div>
            <div className="space-y-1.5">
              <h3 className="text-lg font-black text-[#10264B]">
                {isTimeExpiredLocked ? 'Time Expired – Retrying Submission' : 'Submission Needs Retry'}
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                {submitError || 'Unable to confirm submission with server. Your answers are safely saved locally.'}
              </p>
              <p className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-1.5">
                Answers locked and preserved locally. Auto-retry is active.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-2.5">
              <button
                type="button"
                onClick={() =>
                  handleSubmitExam(true, isTimeExpiredLocked ? 'auto_timer_expired' : 'manual', answersRef.current)
                }
                disabled={submitting}
                className="flex-1 py-3 px-4 bg-[#F47716] hover:bg-[#DC660E] text-white font-bold text-xs sm:text-sm rounded-xl shadow-md transition-all cursor-pointer disabled:opacity-50"
              >
                {submitting ? 'Submitting Your Examination…' : 'Retry Submission Now'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Hidden Proctoring Canvas for Frame Analysis & Snapshots */}
      <canvas ref={proctorCanvasRef} className="hidden" />
    </div>,
    document.body
  );
};
