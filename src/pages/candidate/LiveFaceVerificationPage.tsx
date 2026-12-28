import React, { useEffect, useRef, useState, useCallback } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Camera,
  User,
  Sun,
  Glasses,
  Contact,
  Info,
  RotateCcw,
  ArrowRight,
  Check,
  XCircle,
  Loader2,
  AlertTriangle,
  Upload,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../services/api';
import { ExamVerificationHeader } from '../../components/ExamVerificationHeader';
import { ExamWorkflowStepper } from '../../components/ExamWorkflowStepper';
import {
  analyzeFrameForProctoring,
  assessLiveFrameQuality,
  extractFaceFromImageUrl,
  initProctoringModels,
  preloadProctoringAssets,
  FrameQualityAssessment,
} from '../../services/aiProctoringService';
import {
  clearExamVerificationForSchedule,
  getActiveExamVerification,
  getExamMediaStreams,
  setActiveExamVerification,
  setExamMediaStreams,
} from '../../utils/examMediaSession';

type CameraState =
  | 'initializing'
  | 'connected'
  | 'permission_denied'
  | 'not_available'
  | 'in_use'
  | 'unsupported';

type FaceDetectionState = 'pending' | 'detected' | 'not_detected' | 'multiple_faces';
type IdentityMatchState = 'pending' | 'analyzing' | 'verified' | 'failed';

export const LiveFaceVerificationPage: React.FC = () => {
  const { scheduleId: rawScheduleId } = useParams<{ scheduleId: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, candidate, updateCandidateState } = useAuth();

  const scheduleId = decodeURIComponent(rawScheduleId || '');
  const examLevel = searchParams.get('level') || 'Professional Level';
  const certificationId = searchParams.get('certId') || '';

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const proceedingRef = useRef<boolean>(false);
  const verifyInFlightRef = useRef<boolean>(false);
  const stableQualityCountRef = useRef<number>(0);
  const autoAttemptTriggeredRef = useRef<boolean>(false);
  const photoUploadInputRef = useRef<HTMLInputElement | null>(null);

  const [cameraState, setCameraState] = useState<CameraState>('initializing');
  const [cameraErrorMsg, setCameraErrorMsg] = useState<string | null>(null);
  const [videoReady, setVideoReady] = useState<boolean>(false);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>(() => {
    try {
      return sessionStorage.getItem('aiicqb_fast_cam_id') || '';
    } catch {
      return '';
    }
  });

  const [guidanceMessage, setGuidanceMessage] = useState<string>('Initializing camera…');
  const [frameQuality, setFrameQuality] = useState<FrameQualityAssessment | null>(null);
  const [faceState, setFaceState] = useState<FaceDetectionState>('pending');
  const [identityState, setIdentityState] = useState<IdentityMatchState>('pending');
  const [matchScore, setMatchScore] = useState<number | null>(null);
  const [verificationError, setVerificationError] = useState<string | null>(null);
  const [verificationId, setVerificationId] = useState<string | null>(null);
  const [verificationToken, setVerificationToken] = useState<string | null>(null);
  const [proceedValidating, setProceedValidating] = useState<boolean>(false);

  const [registeredPhotoUrl, setRegisteredPhotoUrl] = useState<string | null>(null);
  const [registeredPhotoLoading, setRegisteredPhotoLoading] = useState<boolean>(true);
  const [registeredPhotoMissing, setRegisteredPhotoMissing] = useState<boolean>(false);
  const [registeredDescriptor, setRegisteredDescriptor] = useState<number[] | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState<boolean>(false);
  const [viewportTick, setViewportTick] = useState<number>(0);

  // Guard invalid route params
  useEffect(() => {
    if (!scheduleId) {
      navigate('/portal/exams', { replace: true });
    }
  }, [scheduleId, navigate]);

  // Recalculate face detection box framing cleanly on viewport resize / mobile orientation change
  useEffect(() => {
    const onResizeOrRotate = () => setViewportTick((v) => v + 1);
    window.addEventListener('resize', onResizeOrRotate);
    window.addEventListener('orientationchange', onResizeOrRotate);
    return () => {
      window.removeEventListener('resize', onResizeOrRotate);
      window.removeEventListener('orientationchange', onResizeOrRotate);
    };
  }, []);

  // Load registered candidate photo & pre-compute registered face descriptor in background
  const loadRegisteredPhotoBaseline = useCallback(async () => {
    setRegisteredPhotoLoading(true);
    try {
      const [baseline, proxyBlobUrl] = await Promise.all([
        api.getCandidateProctoringBaseline().catch(() => null),
        api.fetchRegisteredPhotoBlobUrl().catch(() => null),
      ]);

      const storedUrl =
        proxyBlobUrl ||
        baseline?.registeredPhoto ||
        (candidate as any)?.profilePhoto ||
        (candidate as any)?.photoUrl ||
        (user as any)?.photoUrl ||
        null;

      if (!storedUrl) {
        setRegisteredPhotoUrl(null);
        setRegisteredPhotoMissing(true);
        setRegisteredDescriptor(null);
        setRegisteredPhotoLoading(false);
        return;
      }

      setRegisteredPhotoUrl((prev) => {
        if (prev && prev.startsWith('blob:') && prev !== storedUrl) {
          try { URL.revokeObjectURL(prev); } catch {}
        }
        return storedUrl;
      });
      setRegisteredPhotoMissing(false);
      setRegisteredPhotoLoading(false);

      // Extract 128D biometric descriptor from registered photo cleanly
      const extracted = await extractFaceFromImageUrl(storedUrl);
      if (extracted?.descriptor) {
        setRegisteredDescriptor(Array.from(extracted.descriptor));
      } else {
        setRegisteredDescriptor(null);
      }
    } catch {
      setRegisteredPhotoLoading(false);
    }
  }, [candidate, user]);

  // Initialize camera (front-facing default, low latency)
  const startCamera = useCallback(
    async (overrideDeviceId?: string) => {
      setCameraState('initializing');
      setCameraErrorMsg(null);
      setGuidanceMessage('Initializing camera…');
      setVideoReady(false);
      stableQualityCountRef.current = 0;

      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => {
          try { t.stop(); } catch {}
        });
        streamRef.current = null;
      }

      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setCameraState('unsupported');
        setGuidanceMessage('Camera unavailable.');
        setCameraErrorMsg('Your browser does not support camera access. Please use an updated Chrome, Edge, or Safari browser.');
        return;
      }

      const preferredId = overrideDeviceId !== undefined ? overrideDeviceId : selectedDeviceId;
      const candidates: MediaStreamConstraints[] = [
        ...(preferredId
          ? [
              {
                video: {
                  deviceId: { exact: preferredId },
                  width: { ideal: 640 },
                  height: { ideal: 480 },
                  frameRate: { ideal: 30, max: 30 },
                },
                audio: false,
              },
            ]
          : []),
        {
          video: {
            facingMode: 'user',
            width: { ideal: 640 },
            height: { ideal: 480 },
            frameRate: { ideal: 30, max: 30 },
          },
          audio: false,
        },
        { video: { facingMode: 'user' }, audio: false },
        { video: true, audio: false },
      ];

      let acquired: MediaStream | null = null;
      let lastErr: any = null;

      for (const constraints of candidates) {
        try {
          acquired = await navigator.mediaDevices.getUserMedia(constraints);
          if (acquired) break;
        } catch (err: any) {
          lastErr = err;
        }
      }

      if (!acquired) {
        const errName = String(lastErr?.name || '');
        if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
          setCameraState('permission_denied');
          setGuidanceMessage('Allow camera access.');
          setCameraErrorMsg('Camera access was denied. Enable webcam permission in your browser settings and click Retry.');
        } else if (errName === 'NotReadableError' || errName === 'TrackStartError') {
          setCameraState('in_use');
          setGuidanceMessage('Camera unavailable.');
          setCameraErrorMsg('Your webcam is currently in use by another application. Close other video apps and retry.');
        } else {
          setCameraState('not_available');
          setGuidanceMessage('Camera unavailable.');
          setCameraErrorMsg('No camera device found or camera unavailable. Connect a webcam and click Retry.');
        }
        return;
      }

      streamRef.current = acquired;
      setExamMediaStreams(acquired);

      if (videoRef.current) {
        videoRef.current.srcObject = acquired;
        videoRef.current.play().catch(() => {});
      }

      const track = acquired.getVideoTracks()[0];
      const devId = track?.getSettings?.()?.deviceId || '';
      if (devId) {
        setSelectedDeviceId(devId);
        try { sessionStorage.setItem('aiicqb_fast_cam_id', devId); } catch {}
      }

      setCameraState('connected');
      setGuidanceMessage('Camera connected.');
      if (track?.readyState === 'live') {
        setVideoReady(true);
      }

      navigator.mediaDevices
        .enumerateDevices?.()
        .then((devs) => setVideoDevices(devs.filter((d) => d.kind === 'videoinput')))
        .catch(() => {});
    },
    [selectedDeviceId]
  );

  // Initial setup: AI models, baseline registered photo, active session check, and live webcam
  useEffect(() => {
    preloadProctoringAssets();
    void initProctoringModels();
    void loadRegisteredPhotoBaseline();

    const existingVerif = scheduleId ? getActiveExamVerification(scheduleId) : null;
    if (existingVerif?.verificationToken) {
      api
        .getVerificationStatus(scheduleId, existingVerif.verificationToken)
        .then((statusRes) => {
          if (statusRes?.verified) {
            setVerificationId(statusRes.verificationId || existingVerif.verificationId);
            setVerificationToken(existingVerif.verificationToken);
            setMatchScore(
              statusRes.matchScore !== undefined && statusRes.matchScore !== null
                ? Number(statusRes.matchScore)
                : existingVerif.matchScore
            );
            setIdentityState('verified');
            setFaceState('detected');
            autoAttemptTriggeredRef.current = true;
          }
        })
        .catch(() => {});
    }

    const { webcam } = getExamMediaStreams();
    if (webcam) {
      streamRef.current = webcam;
      setCameraState('connected');
      setGuidanceMessage('Camera connected.');
      setVideoReady(true);
      if (videoRef.current) {
        videoRef.current.srcObject = webcam;
        videoRef.current.play().catch(() => {});
      }
      navigator.mediaDevices
        ?.enumerateDevices?.()
        .then((devs) => setVideoDevices(devs.filter((d) => d.kind === 'videoinput')))
        .catch(() => {});
    } else {
      void startCamera();
    }

    return () => {
      if (!proceedingRef.current) {
        if (streamRef.current) {
          streamRef.current.getTracks().forEach((t) => {
            try { t.stop(); } catch {}
          });
          streamRef.current = null;
        }
        setExamMediaStreams(null);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scheduleId]);

  // Keep <video> bound reliably to active stream
  useEffect(() => {
    if (videoRef.current && streamRef.current && videoRef.current.srcObject !== streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      videoRef.current.play().catch(() => {});
    }
  }, [cameraState, videoReady, viewportTick]);

  // Perform single capture & backend identity verification
  const captureAndVerifyFace = useCallback(async () => {
    if (verifyInFlightRef.current || identityState === 'verified') return;
    const video = videoRef.current;
    const canvas = captureCanvasRef.current;
    if (!video || !canvas || cameraState !== 'connected' || video.videoWidth <= 0) {
      setVerificationError('Live webcam stream is required to verify your face.');
      return;
    }

    verifyInFlightRef.current = true;
    autoAttemptTriggeredRef.current = true;
    setIdentityState('analyzing');
    setVerificationError(null);
    setGuidanceMessage('Verifying identity…');

    try {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Unable to read frame buffer from camera.');
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

      const [qualityNow, analysis] = await Promise.all([
        assessLiveFrameQuality(canvas),
        analyzeFrameForProctoring(canvas),
      ]);

      if (analysis.faceCount === 0) {
        setFaceState('not_detected');
        setIdentityState('failed');
        setVerificationError('No clear face detected. Ensure good front lighting and position your face in the frame.');
        setGuidanceMessage('No face detected.');
        return;
      }

      if (analysis.effectivePeopleCount > 1 || analysis.faceCount > 1) {
        setFaceState('multiple_faces');
        setIdentityState('failed');
        setVerificationError('Multiple faces detected. Ensure you are alone in front of the camera.');
        setGuidanceMessage('Multiple faces detected.');
        return;
      }

      if (!qualityNow.lightingOk || !qualityNow.blurOk || !qualityNow.centeredOk) {
        setFaceState('detected');
        setIdentityState('failed');
        setVerificationError(qualityNow.guidanceMessage);
        setGuidanceMessage(qualityNow.guidanceMessage);
        return;
      }

      if (registeredPhotoMissing || !registeredPhotoUrl) {
        setFaceState('detected');
        setIdentityState('failed');
        setVerificationError('Registered candidate photograph is missing from your profile. Upload a clear profile photo above and retry.');
        return;
      }

      const liveDesc = analysis.descriptors[0] ? Array.from(analysis.descriptors[0]) : [];
      if (liveDesc.length !== 128) {
        setFaceState('not_detected');
        setIdentityState('failed');
        setVerificationError('Unable to capture 128D biometric features. Improve lighting and click Retake.');
        return;
      }

      let regDesc = registeredDescriptor;
      if (!regDesc || regDesc.length !== 128) {
        const extracted = await extractFaceFromImageUrl(registeredPhotoUrl);
        if (extracted?.descriptor) {
          regDesc = Array.from(extracted.descriptor);
          setRegisteredDescriptor(regDesc);
        }
      }

      if (!regDesc || regDesc.length !== 128) {
        setFaceState('detected');
        setIdentityState('failed');
        setVerificationError('Could not detect a clear face in your registered profile photograph. Please update your registered photo and retry.');
        return;
      }

      // Send captured biometric descriptors to authoritative backend service for verification
      const resp = await api.verifyLiveFace({
        scheduleId,
        certificationId,
        examLevel,
        cameraPermissionGranted: cameraState === 'connected',
        faceDetected: true,
        peopleDetected: analysis.effectivePeopleCount,
        lightingOk: qualityNow.lightingOk,
        blurOk: qualityNow.blurOk,
        centeredOk: qualityNow.centeredOk,
        liveDescriptor: liveDesc,
        registeredDescriptor: regDesc,
        aiModelUsed: analysis.aiModelLabel,
      });

      if (resp?.success && resp?.verified) {
        const verifiedScore = Number(resp.matchScore);
        setFaceState('detected');
        setIdentityState('verified');
        setMatchScore(Number.isFinite(verifiedScore) ? verifiedScore : null);
        setVerificationId(resp.verificationId);
        setVerificationToken(resp.verificationToken);
        setVerificationError(null);
        setGuidanceMessage('Face detected.');

        const previewThumb = canvas.toDataURL('image/jpeg', 0.8);
        setActiveExamVerification({
          scheduleId,
          certificationId,
          examLevel,
          verificationId: resp.verificationId,
          verificationToken: resp.verificationToken,
          matchScore: verifiedScore,
          faceDistance: resp.faceDistance ?? null,
          verifiedAt: resp.verification?.verifiedAt,
          candidatePhoto: previewThumb,
          baselineDescriptor: liveDesc,
        });
      } else {
        setIdentityState('failed');
        setMatchScore(resp?.matchScore !== undefined && resp?.matchScore !== null ? Number(resp.matchScore) : null);
        setVerificationError(resp?.message || 'Identity match failed against your registered photograph.');
      }
    } catch (err: any) {
      setIdentityState('failed');
      if (err?.data?.matchScore !== undefined && err?.data?.matchScore !== null) {
        setMatchScore(Number(err.data.matchScore));
      }
      setVerificationError(err?.message || 'Verification service unavailable. Please check your connection and retry.');
    } finally {
      verifyInFlightRef.current = false;
    }
  }, [
    cameraState,
    certificationId,
    examLevel,
    identityState,
    registeredDescriptor,
    registeredPhotoMissing,
    registeredPhotoUrl,
    scheduleId,
  ]);

  // Continuous real-time quality & face detection loop while waiting/positioning
  useEffect(() => {
    if (cameraState !== 'connected' || !videoReady) return;
    if (identityState === 'verified' || identityState === 'analyzing') return;

    let cancelled = false;
    let busy = false;

    const runCheck = async () => {
      if (cancelled || busy || verifyInFlightRef.current) return;
      const video = videoRef.current;
      if (!video || video.readyState < 2 || video.videoWidth <= 0) return;

      busy = true;
      try {
        const qa = await assessLiveFrameQuality(video);
        if (cancelled) return;
        setFrameQuality(qa);
        setGuidanceMessage(qa.guidanceMessage);

        if (qa.faceCount === 0) {
          setFaceState('not_detected');
          stableQualityCountRef.current = 0;
        } else if (qa.faceCount > 1) {
          setFaceState('multiple_faces');
          stableQualityCountRef.current = 0;
        } else {
          setFaceState('detected');
          if (qa.qualityOk) {
            stableQualityCountRef.current += 1;
            // Automatically capture & verify once quality holds steady cleanly (only once per attempt)
            if (
              stableQualityCountRef.current >= 2 &&
              !autoAttemptTriggeredRef.current &&
              !registeredPhotoLoading &&
              !registeredPhotoMissing &&
              registeredDescriptor?.length === 128
            ) {
              void captureAndVerifyFace();
            }
          } else {
            stableQualityCountRef.current = 0;
          }
        }
      } finally {
        busy = false;
      }
    };

    const initialTimer = window.setTimeout(runCheck, 220);
    const interval = window.setInterval(runCheck, 520);
    return () => {
      cancelled = true;
      window.clearTimeout(initialTimer);
      window.clearInterval(interval);
    };
  }, [
    cameraState,
    videoReady,
    identityState,
    registeredPhotoLoading,
    registeredPhotoMissing,
    registeredDescriptor,
    captureAndVerifyFace,
  ]);

  // Reset verification & restart capture cleanly (keeps exam session alive)
  const handleRetake = async () => {
    clearExamVerificationForSchedule(scheduleId);
    autoAttemptTriggeredRef.current = false;
    stableQualityCountRef.current = 0;
    verifyInFlightRef.current = false;
    setIdentityState('pending');
    setFaceState('pending');
    setMatchScore(null);
    setVerificationError(null);
    setVerificationId(null);
    setVerificationToken(null);
    await startCamera(selectedDeviceId || undefined);
  };

  // Handle missing registered photo upload cleanly to backend profile
  const handleUploadProfilePhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setVerificationError('Please select a valid JPEG, PNG, or WebP photograph.');
      return;
    }

    setUploadingPhoto(true);
    setVerificationError(null);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const img = new Image();
          img.onload = () => {
            const maxDim = 480;
            const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
            const c = document.createElement('canvas');
            c.width = Math.max(1, Math.round(img.width * scale));
            c.height = Math.max(1, Math.round(img.height * scale));
            const ctx = c.getContext('2d');
            if (!ctx) return reject(new Error('Canvas context unavailable'));
            ctx.drawImage(img, 0, 0, c.width, c.height);
            resolve(c.toDataURL('image/jpeg', 0.88));
          };
          img.onerror = () => reject(new Error('Invalid image file'));
          img.src = String(reader.result || '');
        };
        reader.onerror = () => reject(new Error('Failed to read image file'));
        reader.readAsDataURL(file);
      });

      const res = await api.updateProfile({ profilePhoto: dataUrl, photoUrl: dataUrl });
      if (res?.success) {
        if (res.candidate) updateCandidateState(res.candidate);
        setRegisteredPhotoUrl(dataUrl);
        setRegisteredPhotoMissing(false);
        const extracted = await extractFaceFromImageUrl(dataUrl);
        if (extracted?.descriptor) {
          setRegisteredDescriptor(Array.from(extracted.descriptor));
          autoAttemptTriggeredRef.current = false;
          setIdentityState('pending');
        } else {
          setRegisteredDescriptor(null);
          setVerificationError('No clear face detected in the uploaded photograph. Please choose a clear front-facing photo.');
        }
      }
    } catch (err: any) {
      setVerificationError(err?.message || 'Unable to upload registered photograph.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  // Validate server-side approval before navigating to System Check
  const handleProceedToSystemCheck = async () => {
    if (identityState !== 'verified' || !verificationToken || proceedValidating) return;
    setProceedValidating(true);
    setVerificationError(null);
    try {
      const check = await api.getVerificationStatus(scheduleId, verificationToken);
      if (!check?.verified) {
        setIdentityState('failed');
        setVerificationError(check?.message || 'Server verification check failed. Please retake verification.');
        return;
      }
      proceedingRef.current = true;
      setExamMediaStreams(streamRef.current);
      navigate(
        `/portal/exams/${encodeURIComponent(scheduleId)}/system-check?level=${encodeURIComponent(examLevel)}&certId=${encodeURIComponent(certificationId)}`,
        {
          state: {
            verificationId: check.verificationId || verificationId,
            verificationToken,
            matchScore: check.matchScore ?? matchScore,
          },
        }
      );
    } catch (err: any) {
      setVerificationError(err?.message || 'Could not confirm verification status with server. Please retry.');
    } finally {
      setProceedValidating(false);
    }
  };

  const canProceed = identityState === 'verified' && Boolean(verificationId) && Boolean(verificationToken);

  // Corner bracket placement dynamically follows detected face cleanly or centers nicely
  const bracketStyle = React.useMemo<React.CSSProperties>(() => {
    const box = frameQuality?.normalizedBox;
    if (box && faceState === 'detected') {
      // Mirror horizontally since preview <video> is mirrored (`scale-x-[-1]`)
      const mirroredLeft = Math.max(0.1, Math.min(0.68, 1 - (box.x + box.width) - 0.04));
      const top = Math.max(0.06, Math.min(0.62, box.y - 0.06));
      const width = Math.max(0.26, Math.min(0.56, box.width + 0.08));
      const height = Math.max(0.36, Math.min(0.74, box.height + 0.14));
      return {
        left: `${(mirroredLeft * 100).toFixed(1)}%`,
        top: `${(top * 100).toFixed(1)}%`,
        width: `${(width * 100).toFixed(1)}%`,
        height: `${(height * 100).toFixed(1)}%`,
      };
    }
    return {
      left: '27%',
      top: '17%',
      width: '46%',
      height: '62%',
    };
  }, [frameQuality?.normalizedBox, faceState]);

  const bracketColorClass =
    faceState === 'multiple_faces' || identityState === 'failed'
      ? 'border-[#DC2626]'
      : faceState === 'detected'
      ? 'border-[#22C55E]'
      : 'border-[#22C55E]/85';

  return (
    <div className="min-h-screen flex flex-col bg-[#FFFFFF] text-[#101D40] overflow-x-hidden">
      {/* Header */}
      <ExamVerificationHeader candidatePhotoUrl={registeredPhotoUrl} />

      {/* 4-Step Examination Progress Indicator */}
      <ExamWorkflowStepper activeStep="live_face" />

      {/* Main Content */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-5 sm:py-7 flex flex-col justify-between gap-5 sm:gap-6">
        <div className="space-y-5 sm:space-y-6">
          {/* Main Heading with Shield + User Verification Icon */}
          <div className="flex items-start sm:items-center gap-3 sm:gap-3.5">
            <div className="w-10 h-10 sm:w-12 sm:h-12 flex items-center justify-center flex-shrink-0 text-[#101D40]">
              <svg viewBox="0 0 40 44" className="w-9 h-10 sm:w-10 sm:h-11" fill="none" aria-hidden="true">
                <path
                  d="M20 3L5 9.2V20.5C5 30.2 11.4 38.6 20 41C28.6 38.6 35 30.2 35 20.5V9.2L20 3Z"
                  stroke="#101D40"
                  strokeWidth="2.4"
                  strokeLinejoin="round"
                  fill="#F8FAFC"
                />
                <circle cx="20" cy="17.5" r="4.5" stroke="#101D40" strokeWidth="2.2" />
                <path
                  d="M12.5 28.5C13.8 24.8 16.6 23 20 23C23.4 23 26.2 24.8 27.5 28.5"
                  stroke="#101D40"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
              </svg>
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl lg:text-[28px] font-black text-[#101D40] tracking-tight leading-tight">
                Live Face Verification
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 font-normal mt-0.5 leading-snug">
                Verify your identity with a quick live face check to ensure a secure and fair examination.
              </p>
            </div>
          </div>

          {/* Responsive 3-Column Layout (1440px+: 45% / 28% / 27%; 768px-1023px: Full Camera + 2 cols; <768px: Single col) */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-[45fr_28fr_27fr] gap-4 lg:gap-5 items-stretch">
            {/* COLUMN 1: Live Camera Preview */}
            <section
              aria-label="Live Camera Preview"
              className="md:col-span-2 lg:col-span-1 bg-[#F8FAFC] border border-[#E5E7EB] rounded-2xl p-2 sm:p-2.5 shadow-xs flex flex-col"
            >
              <div className="relative w-full rounded-xl overflow-hidden bg-slate-900 aspect-[4/3] md:aspect-[16/11] flex items-center justify-center">
                {cameraState === 'connected' || cameraState === 'initializing' ? (
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    onLoadedMetadata={() => setVideoReady(true)}
                    onCanPlay={() => setVideoReady(true)}
                    onPlaying={() => setVideoReady(true)}
                    className="w-full h-full object-cover scale-x-[-1]"
                  />
                ) : (
                  <div className="p-6 text-center space-y-3 max-w-sm">
                    <div className="w-12 h-12 rounded-2xl bg-red-500/20 text-red-400 flex items-center justify-center mx-auto border border-red-400/30">
                      <AlertTriangle className="w-6 h-6" />
                    </div>
                    <p className="text-sm font-bold text-white">{guidanceMessage}</p>
                    {cameraErrorMsg && (
                      <p className="text-xs text-slate-300 leading-relaxed">{cameraErrorMsg}</p>
                    )}
                    <button
                      type="button"
                      onClick={() => void startCamera()}
                      className="min-h-[44px] px-5 py-2 rounded-xl bg-[#F47700] hover:bg-[#DC6A00] text-white text-xs font-bold shadow-sm transition-colors cursor-pointer"
                    >
                      Retry Camera Access
                    </button>
                  </div>
                )}

                {/* Top-left Green Live Indicator */}
                <div className="absolute top-3 left-3 z-10 flex items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#101D40]/85 text-white text-xs font-bold backdrop-blur-xs shadow-xs">
                    <span
                      className={`w-2.5 h-2.5 rounded-full ${
                        cameraState === 'connected' && videoReady
                          ? 'bg-[#16A34A] animate-pulse'
                          : cameraState === 'initializing'
                          ? 'bg-amber-400 animate-pulse'
                          : 'bg-[#DC2626]'
                      }`}
                    />
                    <span>
                      {cameraState === 'connected' && videoReady
                        ? 'Live'
                        : cameraState === 'initializing'
                        ? 'Connecting'
                        : 'Offline'}
                    </span>
                  </span>
                </div>

                {/* Camera Device Selector when multiple cameras present */}
                {videoDevices.length > 1 && cameraState === 'connected' && (
                  <div className="absolute top-3 right-3 z-10">
                    <select
                      aria-label="Select Camera Device"
                      value={selectedDeviceId}
                      onChange={(e) => void startCamera(e.target.value)}
                      className="text-[11px] font-semibold bg-[#101D40]/80 text-white border border-white/25 rounded-lg px-2 py-1 backdrop-blur-xs cursor-pointer max-w-[155px] truncate focus:outline-none"
                    >
                      {videoDevices.map((dev, i) => (
                        <option key={dev.deviceId || i} value={dev.deviceId} className="text-slate-900 bg-white">
                          {dev.label || `Camera ${i + 1}`}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Four Green Face-Positioning Corner Brackets */}
                {cameraState === 'connected' && videoReady && (
                  <div
                    aria-hidden="true"
                    style={bracketStyle}
                    className="absolute pointer-events-none transition-all duration-200 ease-out"
                  >
                    <span className={`absolute top-0 left-0 w-7 h-7 sm:w-9 sm:h-9 border-t-[4px] border-l-[4px] rounded-tl-xl ${bracketColorClass}`} />
                    <span className={`absolute top-0 right-0 w-7 h-7 sm:w-9 sm:h-9 border-t-[4px] border-r-[4px] rounded-tr-xl ${bracketColorClass}`} />
                    <span className={`absolute bottom-0 left-0 w-7 h-7 sm:w-9 sm:h-9 border-b-[4px] border-l-[4px] rounded-bl-xl ${bracketColorClass}`} />
                    <span className={`absolute bottom-0 right-0 w-7 h-7 sm:w-9 sm:h-9 border-b-[4px] border-r-[4px] rounded-br-xl ${bracketColorClass}`} />
                  </div>
                )}

                {/* Bottom Dark Overlay Guidance Pill */}
                <div className="absolute bottom-3 inset-x-3 flex justify-center z-10 pointer-events-none">
                  <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-[#101D40]/80 text-white text-xs sm:text-[13px] font-semibold backdrop-blur-xs shadow-sm max-w-full">
                    <Camera className="w-4 h-4 text-white flex-shrink-0" />
                    <span className="truncate">
                      {cameraState === 'connected' && !frameQuality?.ready
                        ? 'Position your face in the frame'
                        : frameQuality?.faceCount === 1 && frameQuality?.qualityOk && identityState === 'pending'
                        ? 'Position your face in the frame'
                        : guidanceMessage}
                    </span>
                  </div>
                </div>
              </div>
            </section>

            {/* COLUMN 2: Registered Photo & Verification Status */}
            <section
              aria-label="Registered Photo and Verification Status"
              className="bg-[#F8FAFC] border border-[#E5E7EB] rounded-2xl p-4 sm:p-5 shadow-xs flex flex-col justify-between gap-4"
            >
              <div className="space-y-4">
                {/* Registered Candidate Photo Row */}
                <div className="flex items-center gap-3.5">
                  <div className="w-16 h-16 sm:w-[74px] sm:h-[74px] rounded-xl overflow-hidden bg-white border border-[#E5E7EB] flex items-center justify-center flex-shrink-0 shadow-2xs">
                    {registeredPhotoLoading ? (
                      <Loader2 className="w-5 h-5 text-slate-400 animate-spin" />
                    ) : registeredPhotoUrl ? (
                      <img
                        src={registeredPhotoUrl}
                        alt="Candidate Registered Photograph"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <User className="w-7 h-7 text-slate-400" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm sm:text-base font-bold text-[#101D40]">
                        Registered Photo
                      </span>
                      {registeredPhotoUrl && !registeredPhotoMissing ? (
                        <span
                          className="w-5 h-5 rounded-full bg-[#16A34A] text-white flex items-center justify-center flex-shrink-0"
                          title="Registered Photo Available"
                        >
                          <Check className="w-3 h-3 stroke-[3]" />
                        </span>
                      ) : !registeredPhotoLoading ? (
                        <span className="text-[11px] font-bold text-[#DC2626] bg-red-50 border border-red-200 px-2 py-0.5 rounded-full">
                          Missing
                        </span>
                      ) : null}
                    </div>

                    {registeredPhotoMissing && !registeredPhotoLoading && (
                      <div>
                        <input
                          ref={photoUploadInputRef}
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          className="hidden"
                          onChange={handleUploadProfilePhoto}
                        />
                        <button
                          type="button"
                          disabled={uploadingPhoto}
                          onClick={() => photoUploadInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#F47700] hover:underline cursor-pointer disabled:opacity-60"
                        >
                          {uploadingPhoto ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Upload className="w-3.5 h-3.5" />
                          )}
                          <span>{uploadingPhoto ? 'Uploading Photo...' : 'Upload Registered Photo'}</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* Face Verification Result Card */}
                {identityState === 'verified' ? (
                  <div className="rounded-xl bg-[#F0FDF4] border border-[#86EFAC] p-3.5 flex items-center gap-3">
                    <span className="w-10 h-10 rounded-full bg-[#16A34A] text-white flex items-center justify-center flex-shrink-0">
                      <Check className="w-5 h-5 stroke-[3]" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-base font-extrabold text-[#16A34A] leading-tight">
                        Face Verified
                      </p>
                      <p className="text-xs sm:text-[13px] font-medium text-[#101D40] mt-0.5">
                        Match Score:{' '}
                        <strong className="font-extrabold text-[#16A34A]">
                          {matchScore !== null ? `${matchScore.toFixed(1)}%` : 'Verified'}
                        </strong>
                      </p>
                    </div>
                  </div>
                ) : identityState === 'failed' ? (
                  <div className="rounded-xl bg-[#FEF2F2] border border-[#FCA5A5] p-3.5 flex items-start gap-3">
                    <XCircle className="w-8 h-8 text-[#DC2626] flex-shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <p className="text-sm sm:text-base font-extrabold text-[#DC2626] leading-tight">
                        Verification Failed
                      </p>
                      {matchScore !== null && (
                        <p className="text-xs font-semibold text-[#DC2626] mt-0.5">
                          Match Score: {matchScore.toFixed(1)}%
                        </p>
                      )}
                      {verificationError && (
                        <p className="text-xs text-red-800 mt-1 leading-snug">{verificationError}</p>
                      )}
                    </div>
                  </div>
                ) : identityState === 'analyzing' ? (
                  <div className="rounded-xl bg-amber-50 border border-amber-200 p-3.5 flex items-center gap-3">
                    <Loader2 className="w-7 h-7 text-[#F47700] animate-spin flex-shrink-0" />
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-[#101D40]">Verifying Identity...</p>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Comparing live capture with registered photograph.
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl bg-white border border-[#E5E7EB] p-3.5 flex items-center justify-between gap-2.5">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-[#101D40]">Awaiting Verification</p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {frameQuality?.qualityOk
                          ? 'Ready for biometric match.'
                          : guidanceMessage}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={
                        cameraState !== 'connected' ||
                        !videoReady ||
                        registeredPhotoMissing ||
                        !frameQuality?.qualityOk
                      }
                      onClick={() => void captureAndVerifyFace()}
                      className="min-h-[40px] px-3.5 py-1.5 rounded-lg bg-[#101D40] hover:bg-[#192D63] disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs font-bold whitespace-nowrap cursor-pointer disabled:cursor-not-allowed transition-colors"
                    >
                      Verify Now
                    </button>
                  </div>
                )}

                {/* Verification Steps Table */}
                <div className="space-y-2.5 pt-1">
                  <h2 className="text-sm font-bold text-[#101D40]">Verification Steps</h2>

                  <div className="space-y-2 text-xs sm:text-[13px]">
                    {/* Camera Access */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-[#101D40] font-medium">
                        {cameraState === 'connected' ? (
                          <span className="w-4.5 h-4.5 rounded-full bg-[#16A34A] text-white flex items-center justify-center flex-shrink-0">
                            <Check className="w-2.5 h-2.5 stroke-[3]" />
                          </span>
                        ) : cameraState === 'initializing' ? (
                          <Loader2 className="w-4 h-4 text-[#F47700] animate-spin flex-shrink-0" />
                        ) : (
                          <XCircle className="w-4 h-4 text-[#DC2626] flex-shrink-0" />
                        )}
                        <span>Camera Access</span>
                      </div>
                      <span
                        className={`font-semibold ${
                          cameraState === 'connected'
                            ? 'text-[#16A34A]'
                            : cameraState === 'initializing'
                            ? 'text-slate-500'
                            : 'text-[#DC2626]'
                        }`}
                      >
                        {cameraState === 'connected'
                          ? '✓ Enabled'
                          : cameraState === 'initializing'
                          ? 'Checking...'
                          : '✕ Failed'}
                      </span>
                    </div>

                    {/* Face Detection */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-[#101D40] font-medium">
                        {faceState === 'detected' ? (
                          <span className="w-4.5 h-4.5 rounded-full bg-[#16A34A] text-white flex items-center justify-center flex-shrink-0">
                            <Check className="w-2.5 h-2.5 stroke-[3]" />
                          </span>
                        ) : faceState === 'multiple_faces' ? (
                          <XCircle className="w-4 h-4 text-[#DC2626] flex-shrink-0" />
                        ) : (
                          <span className="w-4.5 h-4.5 rounded-full bg-slate-200 text-slate-500 flex items-center justify-center text-[10px] font-bold flex-shrink-0">
                            •
                          </span>
                        )}
                        <span>Face Detection</span>
                      </div>
                      <span
                        className={`font-semibold ${
                          faceState === 'detected'
                            ? 'text-[#16A34A]'
                            : faceState === 'multiple_faces'
                            ? 'text-[#DC2626]'
                            : 'text-slate-500'
                        }`}
                      >
                        {faceState === 'detected'
                          ? '✓ Detected'
                          : faceState === 'multiple_faces'
                          ? '✕ Multiple Faces'
                          : 'Not Detected'}
                      </span>
                    </div>

                    {/* Identity Match */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-[#101D40] font-medium">
                        {identityState === 'verified' ? (
                          <span className="w-4.5 h-4.5 rounded-full bg-[#16A34A] text-white flex items-center justify-center flex-shrink-0">
                            <Check className="w-2.5 h-2.5 stroke-[3]" />
                          </span>
                        ) : identityState === 'failed' ? (
                          <XCircle className="w-4 h-4 text-[#DC2626] flex-shrink-0" />
                        ) : identityState === 'analyzing' ? (
                          <Loader2 className="w-4 h-4 text-[#F47700] animate-spin flex-shrink-0" />
                        ) : (
                          <span className="w-4.5 h-4.5 rounded-full bg-slate-200 text-slate-500 flex items-center justify-center text-[10px] font-bold flex-shrink-0">
                            •
                          </span>
                        )}
                        <span>Identity Match</span>
                      </div>
                      <span
                        className={`font-semibold ${
                          identityState === 'verified'
                            ? 'text-[#16A34A]'
                            : identityState === 'failed'
                            ? 'text-[#DC2626]'
                            : identityState === 'analyzing'
                            ? 'text-[#F47700]'
                            : 'text-slate-500'
                        }`}
                      >
                        {identityState === 'verified'
                          ? '✓ Verified'
                          : identityState === 'failed'
                          ? '✕ Failed'
                          : identityState === 'analyzing'
                          ? 'Checking...'
                          : 'Pending'}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* COLUMN 3: Instructions */}
            <section
              aria-label="Verification Instructions"
              className="bg-[#F8FAFC] border border-[#E5E7EB] rounded-2xl p-4 sm:p-5 shadow-xs flex flex-col gap-4"
            >
              <div className="flex items-center gap-2.5">
                <Info className="w-5 h-5 text-[#101D40] flex-shrink-0" />
                <h2 className="text-base sm:text-lg font-extrabold text-[#101D40]">Instructions</h2>
              </div>

              <ul className="space-y-4 text-xs sm:text-[13.5px] text-slate-700 leading-snug">
                <li className="flex items-start gap-3">
                  <Camera className="w-5 h-5 text-[#101D40] flex-shrink-0 mt-0.5 stroke-[1.8]" />
                  <span>Allow camera access in your browser.</span>
                </li>
                <li className="flex items-start gap-3">
                  <User className="w-5 h-5 text-[#101D40] flex-shrink-0 mt-0.5 stroke-[1.8]" />
                  <span>Keep your face clearly visible.</span>
                </li>
                <li className="flex items-start gap-3">
                  <Sun className="w-5 h-5 text-[#101D40] flex-shrink-0 mt-0.5 stroke-[1.8]" />
                  <span>
                    <strong className="font-bold text-[#101D40]">Ensure good lighting</strong> (face should be well lit).
                  </span>
                </li>
                <li className="flex items-start gap-3">
                  <Glasses className="w-5 h-5 text-[#101D40] flex-shrink-0 mt-0.5 stroke-[1.8]" />
                  <span>Remove sunglasses, masks or caps.</span>
                </li>
                <li className="flex items-start gap-3">
                  <Contact className="w-5 h-5 text-[#101D40] flex-shrink-0 mt-0.5 stroke-[1.8]" />
                  <span>Make sure you are in a quiet and uninterrupted space.</span>
                </li>
              </ul>
            </section>
          </div>
        </div>

        {/* Bottom Action Bar */}
        <div className="pt-2 border-t border-[#E5E7EB]/80 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => void handleRetake()}
            className="w-full sm:w-auto min-h-[44px] px-6 py-2.5 bg-white hover:bg-[#F8FAFC] text-[#101D40] border border-[#CBD5E1] rounded-xl text-sm font-bold shadow-2xs transition-colors flex items-center justify-center gap-2 cursor-pointer"
          >
            <RotateCcw className="w-4 h-4 stroke-[2.2]" />
            <span>Retake</span>
          </button>

          <button
            type="button"
            disabled={!canProceed || proceedValidating}
            onClick={() => void handleProceedToSystemCheck()}
            className="w-full sm:w-auto min-h-[44px] px-7 py-2.5 bg-[#F47700] hover:bg-[#E06D00] active:bg-[#CC6200] disabled:bg-slate-200 disabled:text-slate-400 text-white rounded-xl text-sm font-bold shadow-sm transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
          >
            {proceedValidating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Validating Verification...</span>
              </>
            ) : (
              <>
                <span>Proceed to System Check</span>
                <ArrowRight className="w-4 h-4 stroke-[2.5]" />
              </>
            )}
          </button>
        </div>
      </main>

      <canvas ref={captureCanvasRef} className="hidden" />
    </div>
  );
};
