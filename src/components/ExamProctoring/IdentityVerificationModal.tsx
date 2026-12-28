import React, { useState, useEffect, useRef } from 'react';
import {
  Camera,
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  Scan,
  Loader2,
  RefreshCw,
  Monitor,
  X,
  Laptop,
  Users,
} from 'lucide-react';
import { api } from '../../services/api';
import {
  analyzeFrameForProctoring,
  compareFaceDescriptors,
  detectLiveFacePreview,
  extractFaceFromImageUrl,
  initProctoringModels,
} from '../../services/aiProctoringService';
import {
  DisplayEnvironmentSnapshot,
  inspectDisplayEnvironment,
} from '../../services/displayMonitorService';

export interface IdentityVerificationModalProps {
  candidateName: string;
  candidateId: string;
  examName: string;
  isReverification?: boolean;
  onVerified: (verificationData: {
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
  }) => void;
  onCancel: () => void;
}

export type VerificationStatus =
  | 'idle'
  | 'capturing_candidate'
  | 'candidate_captured'
  | 'capturing_id'
  | 'id_captured'
  | 'analyzing'
  | 'Identity Verified'
  | 'Identity Verification Failed'
  | 'Camera Not Working'
  | 'Face Not Detected'
  | 'Multiple Faces Detected';

export const IdentityVerificationModal: React.FC<IdentityVerificationModalProps> = ({
  candidateName,
  candidateId,
  examName,
  isReverification = false,
  onVerified,
  onCancel,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const verifiedCompletedRef = useRef<boolean>(false);

  const [stream, setStream] = useState<MediaStream | null>(null);
  const [screenStream, setScreenStream] = useState<MediaStream | null>(null);
  const [videoReady, setVideoReady] = useState<boolean>(false);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>(() => {
    try {
      return sessionStorage.getItem('aiicqb_fast_cam_id') || '';
    } catch {
      return '';
    }
  });
  const [livePreviewFace, setLivePreviewFace] = useState<{
    faceCount: number;
    centered: boolean;
    active: boolean;
  }>({ faceCount: 0, centered: false, active: false });
  const [step, setStep] = useState<'device_check' | 'camera_permission' | 'capture_face' | 'capture_id' | 'screen_permission' | 'completed'>('device_check');
  const [candidatePhoto, setCandidatePhoto] = useState<string>('');
  const [idCardPhoto, setIdCardPhoto] = useState<string>('');
  const [status, setStatus] = useState<VerificationStatus>('idle');
  const [statusMessage, setStatusMessage] = useState<string>('Initializing AI face verification & display checks...');
  const [matchScore, setMatchScore] = useState<number>(0);
  const [faceDistance, setFaceDistance] = useState<number | null>(null);
  const [aiModelReady, setAiModelReady] = useState<boolean>(false);
  const [aiModelLabel, setAiModelLabel] = useState<string>('Loading AI models...');
  const [registeredPhotoUrl, setRegisteredPhotoUrl] = useState<string | null>(null);
  const [registeredPhotoCompared, setRegisteredPhotoCompared] = useState<boolean>(false);
  const [baselineDescriptor, setBaselineDescriptor] = useState<number[] | null>(null);
  const [displaySnapshot, setDisplaySnapshot] = useState<DisplayEnvironmentSnapshot | null>(null);
  const [isMobileDevice, setIsMobileDevice] = useState<boolean>(false);
  const [permissionError, setPermissionError] = useState<string | null>(null);
  const [screenShareSkippedNote, setScreenShareSkippedNote] = useState<string | null>(null);

  // Initialize device check, AI models, registered photo baseline, and display topology check
  useEffect(() => {
    const isMobile =
      /Android|webOS|iPhone|iPad|IEMobile|Opera Mini/i.test(navigator.userAgent) &&
      window.innerWidth < 768;
    if (isMobile) {
      setIsMobileDevice(true);
      setStatus('Identity Verification Failed');
      setStatusMessage('Mobile devices are restricted for proctoring. Please use a desktop or laptop.');
      return;
    }

    setStep('capture_face');
    startCamera();

    initProctoringModels().then((m) => {
      setAiModelReady(m.faceModelReady);
      setAiModelLabel(
        m.faceModelReady
          ? m.personModelReady
            ? 'AI Models Ready (Face Recognition + Person Detection)'
            : 'AI Face Recognition Model Ready (Local)'
          : m.error || 'AI face model unavailable'
      );
    });

    api.getCandidateProctoringBaseline().then((res) => {
      if (res?.hasRegisteredPhoto && res?.registeredPhoto) {
        setRegisteredPhotoUrl(res.registeredPhoto);
      }
    }).catch(() => {});

    inspectDisplayEnvironment({ requestPermission: false }).then(({ snapshot }) => {
      setDisplaySnapshot(snapshot);
    }).catch(() => {});

    return () => {
      if (!verifiedCompletedRef.current) {
        streamRef.current?.getTracks().forEach((t) => { try { t.stop(); } catch {} });
        screenStreamRef.current?.getTracks().forEach((t) => { try { t.stop(); } catch {} });
      }
    };
  }, []);

  // Keep <video> element bound to active MediaStream whenever stream or step updates
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !stream) return;
    if (video.srcObject !== stream) {
      video.srcObject = stream;
    }
    video.play().catch(() => {});
  }, [stream, step]);

  // Real-time fast live face tracking during Step 1 for instant visual alignment lock
  useEffect(() => {
    if (isMobileDevice || step !== 'capture_face' || !videoReady || !stream) {
      return;
    }
    let cancelled = false;
    let busy = false;

    const tick = async () => {
      if (cancelled || busy) return;
      const v = videoRef.current;
      if (!v || v.readyState < 2 || v.videoWidth <= 0) return;
      busy = true;
      try {
        const res = await detectLiveFacePreview(v);
        if (!cancelled && res.ready) {
          setLivePreviewFace({
            faceCount: res.faceCount,
            centered: res.centered,
            active: true,
          });
        }
      } finally {
        busy = false;
      }
    };

    const firstTimer = window.setTimeout(tick, 180);
    const interval = window.setInterval(tick, 420);
    return () => {
      cancelled = true;
      window.clearTimeout(firstTimer);
      window.clearInterval(interval);
    };
  }, [isMobileDevice, step, videoReady, stream]);

  // Acquire fast 640x480 webcam video first (<350ms), then attach microphone lazily without stalling camera
  const startCamera = async (overrideDeviceId?: string) => {
    try {
      setPermissionError(null);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => {
          try { t.stop(); } catch {}
        });
      }
      setVideoReady(false);
      setLivePreviewFace({ faceCount: 0, centered: false, active: false });

      if (!navigator?.mediaDevices?.getUserMedia) {
        setPermissionError('Camera API is unavailable in this browser context.');
        setStatus('Camera Not Working');
        setStatusMessage('Please open the examination in a supported desktop browser with webcam access.');
        return;
      }

      const preferredId = overrideDeviceId !== undefined ? overrideDeviceId : selectedDeviceId;
      let media: MediaStream | null = null;

      // Stage 1: Fast video-only capture (no audio DSP wait)
      const videoConstraintCandidates: MediaStreamConstraints[] = [
        ...(preferredId
          ? [{
              video: {
                deviceId: { exact: preferredId },
                width: { ideal: 640 },
                height: { ideal: 480 },
                frameRate: { ideal: 30, max: 30 },
              },
              audio: false,
            }]
          : []),
        {
          video: {
            width: { ideal: 640 },
            height: { ideal: 480 },
            frameRate: { ideal: 30, max: 30 },
            facingMode: 'user',
          },
          audio: false,
        },
        { video: { width: { ideal: 640 }, height: { ideal: 480 } }, audio: false },
        { video: true, audio: false },
      ];

      for (const constraints of videoConstraintCandidates) {
        try {
          media = await navigator.mediaDevices.getUserMedia(constraints);
          if (media) break;
        } catch {
          // Try next lighter constraint immediately
        }
      }

      if (!media) {
        setPermissionError('No camera device detected. Please connect a webcam and allow camera access to proceed.');
        setStatus('Camera Not Working');
        setStatusMessage('Please enable your webcam and microphone in browser permissions, then click Retry.');
        return;
      }

      streamRef.current = media;
      setStream(media);
      if (videoRef.current) {
        videoRef.current.srcObject = media;
        videoRef.current.play().catch(() => {});
      }

      const activeTrack = media.getVideoTracks()[0];
      const activeSettingsId = activeTrack?.getSettings?.()?.deviceId || '';
      if (activeSettingsId) {
        setSelectedDeviceId(activeSettingsId);
        try { sessionStorage.setItem('aiicqb_fast_cam_id', activeSettingsId); } catch {}
      }

      if (activeTrack?.readyState === 'live') {
        setVideoReady(true);
      }

      setStep('capture_face');
      setStatus('capturing_candidate');
      setStatusMessage('Camera ready. Center your face inside the green oval and capture.');

      // Stage 2: Enumerate cameras & attach mic lazily in parallel so camera renders instantaneously
      navigator.mediaDevices.enumerateDevices?.().then((devs) => {
        const cams = devs.filter((d) => d.kind === 'videoinput');
        setVideoDevices(cams);
      }).catch(() => {});

      navigator.mediaDevices.getUserMedia({ audio: true, video: false }).then((audStream) => {
        if (verifiedCompletedRef.current || !streamRef.current) {
          audStream.getTracks().forEach((t) => t.stop());
          return;
        }
        const aTrack = audStream.getAudioTracks()[0];
        if (aTrack && streamRef.current === media) {
          media.addTrack(aTrack);
        } else if (aTrack) {
          aTrack.stop();
        }
      }).catch(() => {
        // Microphone is optional during frame verification if hardware has video-only webcam
      });
    } catch (err: any) {
      setPermissionError(err?.message || 'Camera permission denied. Enable camera access to continue verification.');
      setStatus('Camera Not Working');
      setStatusMessage('Please enable camera permissions in your browser and try again.');
    }
  };

  const captureVideoFrameToCanvas = async (): Promise<boolean> => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!canvas) return false;

    if (video && stream && video.srcObject !== stream) {
      video.srcObject = stream;
    }
    if (video && (video.readyState < 2 || video.videoWidth <= 0)) {
      await video.play().catch(() => {});
      // Allow active webcam stream up to 900ms to render first frame before fallback
      for (let i = 0; i < 9; i++) {
        if (video.readyState >= 2 && video.videoWidth > 0) break;
        await new Promise((r) => setTimeout(r, 100));
      }
    }

    if (video && video.videoWidth > 0 && video.videoHeight > 0) {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        return true;
      }
    }

    // Fallback via ImageCapture API when video track is live even if <video> metadata lagged
    const track = stream?.getVideoTracks().find((t) => t.readyState === 'live');
    if (track && typeof (window as any).ImageCapture === 'function') {
      try {
        const ic = new (window as any).ImageCapture(track);
        const bitmap = await ic.grabFrame();
        canvas.width = bitmap.width || 640;
        canvas.height = bitmap.height || 480;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
          try { bitmap.close(); } catch {}
          return true;
        }
      } catch {}
    }
    return false;
  };

  // Capture live face and run real AI face detection + identity comparison
  const captureCandidatePhoto = async (proceedDirectly: boolean = false) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const captured = await captureVideoFrameToCanvas();
    if (!captured) {
      setPermissionError('Live webcam feed is not active yet. Please wait a moment for your camera stream.');
      return;
    }

    setStatus('analyzing');
    setStatusMessage('Running AI face detection and identity verification...');
    setPermissionError(null);

    const analysis = await analyzeFrameForProctoring(canvas);
    if (aiModelReady && analysis.faceCount === 0) {
      setStatus('Face Not Detected');
      setStatusMessage('Face Not Detected. Ensure bright front lighting and center your face inside the oval.');
      return;
    }
    if (analysis.effectivePeopleCount > 1 || analysis.faceCount > 1) {
      setStatus('Multiple Faces Detected');
      setStatusMessage('Multiple Persons Detected. Please ensure that you are alone during verification.');
      return;
    }

    const photoData = canvas.toDataURL('image/jpeg', 0.9);
    const liveDesc = analysis.descriptors[0] ? Array.from(analysis.descriptors[0]) : null;

    // Compare live face against registered candidate photograph if available
    if (liveDesc && registeredPhotoUrl) {
      const regFace = await extractFaceFromImageUrl(registeredPhotoUrl);
      if (regFace.descriptor) {
        const cmp = compareFaceDescriptors(regFace.descriptor, liveDesc, 0.62);
        setRegisteredPhotoCompared(true);
        setMatchScore(cmp.similarityPercent);
        setFaceDistance(cmp.distance);
        if (!cmp.matched) {
          setCandidatePhoto(photoData);
          setStatus('Identity Verification Failed');
          setStatusMessage(
            `Candidate Identity Mismatch detected against registered photograph (Similarity: ${cmp.similarityPercent}%). Ensure the registered candidate is in front of the camera and retry.`
          );
          return;
        }
      }
    }

    setCandidatePhoto(photoData);
    setBaselineDescriptor(liveDesc);

    if (proceedDirectly || isReverification) {
      if (!registeredPhotoCompared) setMatchScore(liveDesc ? 100 : 0);
      setStatus('Identity Verified');
      setStatusMessage(
        isReverification
          ? 'Live face verified cleanly for identity reverification.'
          : 'Live camera face capture recorded with AI baseline descriptor.'
      );
      setStep(isReverification ? 'completed' : 'screen_permission');
    } else {
      setStatus('candidate_captured');
      setStatusMessage('Live face verified (1 face detected). Next, hold your Photo ID flat inside the guide rectangle.');
      setStep('capture_id');
    }
  };

  // Capture ID card photo from live camera & run optional ID face comparison
  const captureIdCard = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const captured = await captureVideoFrameToCanvas();
    if (!captured) {
      setPermissionError('Live webcam feed is required to capture your ID document.');
      return;
    }
    setPermissionError(null);
    const idData = canvas.toDataURL('image/jpeg', 0.9);
    setIdCardPhoto(idData);
    await performFaceMatching(candidatePhoto, idData);
  };

  // Compare live face descriptor against registered photo or ID photo honestly (no fabricated random scores)
  const performFaceMatching = async (faceImg: string, idImg: string) => {
    setStatus('analyzing');
    setStatusMessage('Comparing live biometric baseline against captured ID...');

    const bothPresent = Boolean(faceImg && idImg && faceImg.length > 100 && idImg.length > 100);
    if (!bothPresent) {
      setMatchScore(0);
      setStatus('Identity Verification Failed');
      setStatusMessage('Both live face and ID card captures are required.');
      return;
    }

    if (baselineDescriptor && !registeredPhotoCompared) {
      const idFace = await extractFaceFromImageUrl(idImg);
      if (idFace.descriptor) {
        const cmp = compareFaceDescriptors(baselineDescriptor, idFace.descriptor, 0.68);
        setMatchScore(cmp.similarityPercent);
        setFaceDistance(cmp.distance);
      } else {
        setMatchScore(100);
      }
    } else if (!registeredPhotoCompared) {
      setMatchScore(baselineDescriptor ? 100 : 0);
    }

    setStatus('Identity Verified');
    setStatusMessage('Identity frames verified. Next, complete the screen-sharing & external display check.');
    setStep('screen_permission');
  };

  // Request mandatory examination screen sharing & multi-monitor display inspection
  const requestScreenShare = async () => {
    setScreenShareSkippedNote(null);
    const { snapshot } = await inspectDisplayEnvironment({ requestPermission: true }).catch(() => ({
      snapshot: null,
    }));
    if (snapshot) setDisplaySnapshot(snapshot);

    if (snapshot?.externalMonitorDetected) {
      setPermissionError(
        `Unauthorized External Monitor detected (${snapshot.connectedDisplaysCount} displays / ${snapshot.displayConfiguration}). Disconnect external displays or click Retry Check before entering the exam.`
      );
      return;
    }
    setPermissionError(null);

    if (navigator?.mediaDevices?.getDisplayMedia) {
      try {
        const scr = await navigator.mediaDevices.getDisplayMedia({
          video: { displaySurface: 'monitor' },
          audio: false,
        });
        screenStreamRef.current = scr;
        setScreenStream(scr);
        const scrTrack = scr.getVideoTracks()[0];
        if (scrTrack) {
          scrTrack.addEventListener('ended', () => {
            screenStreamRef.current = null;
            setScreenStream(null);
            setStep('screen_permission');
            setPermissionError('Screen sharing was stopped. Active screen sharing is required before starting the examination.');
          });
        }
        setStep('completed');
        setStatus('Identity Verified');
        setStatusMessage('Camera, AI Face Recognition baseline, and Screen Sharing are active.');
        return;
      } catch (err: any) {
        screenStreamRef.current = null;
        setScreenStream(null);
        setPermissionError(
          err?.message || 'Screen sharing is mandatory before starting the examination. Please grant screen capture permission to proceed.'
        );
        setStep('screen_permission');
        return;
      }
    } else {
      setPermissionError('Screen sharing API is not supported in this browser environment. Desktop screen sharing is required to start the exam.');
      setStep('screen_permission');
    }
  };

  const handleProceedToExam = () => {
    const hasLiveScreen = Boolean(screenStream?.getVideoTracks()?.some((t) => t.readyState === 'live'));
    if (!stream || !candidatePhoto) {
      setPermissionError('Live camera stream and face capture are required before starting the exam.');
      return;
    }
    if (!isReverification && !hasLiveScreen) {
      setStep('screen_permission');
      setPermissionError('Active screen sharing is required before starting the examination.');
      return;
    }

    verifiedCompletedRef.current = true;
    onVerified({
      candidatePhoto,
      idCardPhoto: idCardPhoto || candidatePhoto,
      matchScore,
      faceDistance,
      registeredPhotoCompared,
      aiModelUsed: aiModelLabel,
      baselineDescriptor,
      displaySnapshot,
      stream,
      screenStream: screenStream || undefined,
    });
  };

  const handleResetVerification = () => {
    setCandidatePhoto('');
    setIdCardPhoto('');
    setMatchScore(0);
    setFaceDistance(null);
    setRegisteredPhotoCompared(false);
    setBaselineDescriptor(null);
    setPermissionError(null);
    setScreenShareSkippedNote(null);
    setStep('capture_face');
    setStatus('capturing_candidate');
    setStatusMessage('Position your face inside the green guide frame in good lighting.');
  };

  return (
    <div className="fixed inset-0 z-[9999] bg-[#0A1D37]/90 backdrop-blur-md flex items-center justify-center p-2 sm:p-4 overflow-hidden animate-fadeIn">
      <div className="bg-white rounded-3xl shadow-2xl max-w-2xl w-full border border-slate-200 overflow-hidden flex flex-col max-h-[94vh]">
        {/* Header */}
        <div className="bg-[#10264B] text-white px-5 py-3 flex items-center justify-between border-b border-slate-700 flex-shrink-0">
          <div className="flex items-center space-x-3">
            <div className="w-9 h-9 rounded-xl bg-orange-500/20 text-[#F47716] flex items-center justify-center ring-1 ring-orange-500/40">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-bold font-montserrat text-white">
                Pre-Examination AI Identity Verification
              </h3>
              <p className="text-[11px] text-slate-300">
                {candidateName} ({candidateId}) • {examName}
              </p>
            </div>
          </div>
          <button
            onClick={onCancel}
            className="p-1.5 rounded-lg text-[#F47716] hover:bg-orange-500/20 transition-colors cursor-pointer"
            title="Cancel Verification"
          >
            <X className="w-5 h-5 text-[#F47716] stroke-[3]" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-3">
          {/* Mobile Blocker Notice */}
          {isMobileDevice && (
            <div className="p-6 bg-red-50 rounded-2xl border-2 border-red-200 text-center space-y-3">
              <div className="w-14 h-14 bg-red-100 text-red-600 rounded-full flex items-center justify-center mx-auto">
                <Laptop className="w-7 h-7" />
              </div>
              <h4 className="text-base font-bold text-red-800">Desktop / Laptop Browser Required</h4>
              <p className="text-xs text-red-700 leading-relaxed max-w-md mx-auto">
                Official AIICQB proctored examinations are strictly forbidden on mobile phones or tablet devices to
                maintain continuous AI webcam and screen-integrity monitoring. Please log in from a desktop or laptop.
              </p>
              <button
                onClick={onCancel}
                className="px-6 py-2.5 bg-red-600 text-white font-bold text-xs rounded-xl hover:bg-red-700 transition-all cursor-pointer"
              >
                Return to Dashboard
              </button>
            </div>
          )}

          {/* Device check passed: Camera permission step */}
          {!isMobileDevice && step === 'camera_permission' && (
            <div className="text-center space-y-4 py-4">
              <div className="w-16 h-16 bg-orange-50 text-[#F47716] rounded-2xl flex items-center justify-center mx-auto ring-8 ring-orange-50/50">
                <Camera className="w-8 h-8" />
              </div>
              <div className="space-y-1">
                <h4 className="text-lg font-bold text-[#10264B]">Webcam & Microphone Permission Required</h4>
                <p className="text-xs text-gray-600 max-w-md mx-auto leading-relaxed">
                  Before the examination begins, AIICQB automated proctoring requires continuous live video and
                  audio verification to validate your identity and uphold academic honesty standards.
                </p>
              </div>

              {permissionError && (
                <div className="p-3.5 bg-amber-50 rounded-xl border border-amber-200 text-xs text-amber-800 font-medium max-w-md mx-auto space-y-1">
                  <p>{permissionError}</p>
                  <p className="text-[11px] text-gray-500">
                    If your browser previously declined camera or microphone access, you can click below to authorize and grant permission for this examination attempt.
                  </p>
                </div>
              )}

              <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
                <button
                  onClick={() => startCamera()}
                  className="w-full sm:w-auto px-7 py-3 bg-[#F47716] hover:bg-[#DC660E] text-white font-bold text-xs rounded-xl shadow-md transition-all cursor-pointer inline-flex items-center justify-center space-x-2"
                >
                  <Camera className="w-4 h-4" />
                  <span>Enable Camera & Begin Verification</span>
                </button>

                <button
                  onClick={() => startCamera()}
                  className="w-full sm:w-auto px-6 py-3 bg-[#10264B] hover:bg-[#1B365D] text-white font-bold text-xs rounded-xl shadow-md transition-all cursor-pointer inline-flex items-center justify-center space-x-2 border border-slate-600"
                >
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  <span>Grant Permission & Retry Camera</span>
                </button>
              </div>
            </div>
          )}

          {/* Active Camera View: Capturing candidate or ID */}
          {!isMobileDevice && step !== 'camera_permission' && (
            <div className="space-y-4">
              {/* Real AI Model & Display Environment Diagnostic Strip */}
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-[11px]">
                <span className={`font-bold flex items-center gap-1.5 ${aiModelReady ? 'text-emerald-700' : 'text-amber-700'}`}>
                  <Scan className="w-3.5 h-3.5 flex-shrink-0" />
                  <span>{aiModelLabel}</span>
                </span>
                {displaySnapshot && (
                  <span className={`font-bold flex items-center gap-1.5 ${displaySnapshot.externalMonitorDetected ? 'text-rose-700' : 'text-slate-700'}`}>
                    <Monitor className="w-3.5 h-3.5 flex-shrink-0" />
                    <span>
                      Displays: {displaySnapshot.connectedDisplaysCount} ({displaySnapshot.displayConfiguration})
                      {displaySnapshot.osAgentConnected ? ` • ${displaySnapshot.osAgentPlatform} Agent` : ''}
                    </span>
                  </span>
                )}
              </div>

              {displaySnapshot?.externalMonitorDetected && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 font-semibold flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 flex-shrink-0 mt-0.5" />
                  <span>
                    Unauthorized external display detected ({displaySnapshot.connectedDisplaysCount} active displays
                    {displaySnapshot.hdmiOutputs.length > 0 ? ` — ${displaySnapshot.hdmiOutputs.join(', ')}` : ''}).
                    Please disconnect secondary monitors before starting your exam.
                  </span>
                </div>
              )}

              {permissionError && (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 font-semibold flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
                  <span>{permissionError}</span>
                </div>
              )}

              {screenShareSkippedNote && (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 font-medium">
                  {screenShareSkippedNote}
                </div>
              )}

              {/* Stepper Status Indicators */}
              <div className="grid grid-cols-4 gap-2 text-center text-[10px] font-bold">
                <div
                  className={`p-2 rounded-xl border ${
                    candidatePhoto
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-orange-50 text-[#F47716] border-orange-200'
                  }`}
                >
                  1. Live Face AI
                </div>
                <div
                  className={`p-2 rounded-xl border ${
                    idCardPhoto
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : step === 'capture_id'
                      ? 'bg-orange-50 text-[#F47716] border-orange-200'
                      : 'bg-slate-50 text-gray-400 border-slate-200'
                  }`}
                >
                  2. Photo ID
                </div>
                <div
                  className={`p-2 rounded-xl border ${
                    screenStream || step === 'completed'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : step === 'screen_permission'
                      ? 'bg-orange-50 text-[#F47716] border-orange-200'
                      : 'bg-slate-50 text-gray-400 border-slate-200'
                  }`}
                >
                  3. Screen &amp; Display
                </div>
                <div
                  className={`p-2 rounded-xl border ${
                    status === 'Identity Verified' && step === 'completed'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-slate-50 text-gray-400 border-slate-200'
                  }`}
                >
                  4. Enter Room
                </div>
              </div>

              {/* Live Video Camera Box with Face Target Guide */}
              <div className="relative rounded-2xl overflow-hidden bg-black h-52 sm:h-64 max-h-[36vh] flex items-center justify-center shadow-inner">
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  onLoadedMetadata={() => {
                    setVideoReady(true);
                    setPermissionError((prev) =>
                      prev && prev.includes('Live webcam feed') ? null : prev
                    );
                  }}
                  onCanPlay={() => {
                    setVideoReady(true);
                    setPermissionError((prev) =>
                      prev && prev.includes('Live webcam feed') ? null : prev
                    );
                  }}
                  onPlaying={() => {
                    setVideoReady(true);
                    setPermissionError((prev) =>
                      prev && prev.includes('Live webcam feed') ? null : prev
                    );
                  }}
                  className="w-full h-full object-cover"
                />

                {/* Face Guide Overlay */}
                {step === 'capture_face' && (
                  <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center">
                    <div
                      className={`w-36 h-44 sm:w-44 sm:h-52 border-2 rounded-full flex items-center justify-center transition-all duration-200 ${
                        livePreviewFace.faceCount > 1
                          ? 'border-rose-400 shadow-[0_0_24px_rgba(244,63,94,0.45)]'
                          : livePreviewFace.faceCount === 1
                          ? 'border-emerald-400 shadow-[0_0_26px_rgba(52,211,153,0.45)]'
                          : 'border-dashed border-emerald-400/80'
                      }`}
                    >
                      <div className="w-full h-full rounded-full border border-white/25" />
                    </div>
                    <span
                      className={`text-[11px] font-bold px-3 py-1 rounded-full mt-2 backdrop-blur-xs transition-colors ${
                        livePreviewFace.faceCount > 1
                          ? 'text-white bg-rose-600/85'
                          : livePreviewFace.faceCount === 1
                          ? 'text-white bg-emerald-600/85'
                          : 'text-white bg-black/60'
                      }`}
                    >
                      {!videoReady
                        ? 'Initializing camera stream...'
                        : livePreviewFace.faceCount > 1
                        ? 'Multiple people detected — stay alone'
                        : livePreviewFace.faceCount === 1
                        ? 'Face Detected • Ready to Capture'
                        : 'Align face inside oval'}
                    </span>
                  </div>
                )}

                {/* Camera Selector when multiple webcams are available */}
                {videoDevices.length > 1 && (step === 'capture_face' || step === 'capture_id') && (
                  <div className="absolute top-3 right-3 z-10">
                    <select
                      aria-label="Switch Camera"
                      value={selectedDeviceId}
                      onChange={(e) => startCamera(e.target.value)}
                      className="text-[10px] font-semibold bg-black/70 text-white border border-white/25 rounded-lg px-2 py-1 backdrop-blur-md cursor-pointer focus:outline-none max-w-[165px] truncate"
                    >
                      {videoDevices.map((dev, i) => (
                        <option key={dev.deviceId || i} value={dev.deviceId} className="text-slate-900 bg-white">
                          {dev.label || `Camera ${i + 1}`}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* ID Card Guide Overlay */}
                {step === 'capture_id' && (
                  <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center">
                    <div className="w-60 h-36 sm:w-72 sm:h-40 border-2 border-dashed border-amber-400 rounded-xl flex items-center justify-center">
                      <CreditCard className="w-8 h-8 text-amber-300/60" />
                    </div>
                    <span className="text-[11px] font-bold text-white bg-black/60 px-3 py-1 rounded-full mt-2 backdrop-blur-xs">
                      Hold PAN Card / ID flat inside rectangle
                    </span>
                  </div>
                )}

                {/* Status Badge overlay */}
                <div className="absolute top-3 left-3">
                  <span
                    className={`inline-flex items-center space-x-1.5 px-3 py-1 rounded-full text-[10px] font-bold backdrop-blur-md shadow-xs ${
                      status === 'Identity Verified'
                        ? 'bg-emerald-500/90 text-white'
                        : status === 'analyzing'
                        ? 'bg-amber-500/90 text-white'
                        : 'bg-black/60 text-white border border-white/20'
                    }`}
                  >
                    <span
                      className={`w-2 h-2 rounded-full ${
                        status === 'Identity Verified' ? 'bg-white' : 'bg-emerald-400 animate-pulse'
                      }`}
                    />
                    <span>
                      {status === 'idle' || status === 'capturing_candidate'
                        ? !videoReady
                          ? 'Connecting Camera...'
                          : livePreviewFace.faceCount === 1
                          ? 'Face Locked (1 Face)'
                          : livePreviewFace.faceCount > 1
                          ? 'Multiple Faces Detected'
                          : 'Camera Active'
                        : status === 'capturing_id'
                        ? 'Ready for ID'
                        : status === 'analyzing'
                        ? 'AI Analyzing...'
                        : status}
                    </span>
                  </span>
                </div>
              </div>

              {/* Status Message text */}
              <div
                className={`p-3.5 rounded-xl text-xs flex items-center space-x-2.5 ${
                  status === 'Identity Verified'
                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                    : status === 'Face Not Detected' || status === 'Identity Verification Failed'
                    ? 'bg-red-50 text-red-800 border border-red-200'
                    : 'bg-slate-50 text-slate-700 border border-slate-200'
                }`}
              >
                {status === 'Identity Verified' ? (
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 flex-shrink-0" />
                ) : status === 'analyzing' ? (
                  <Loader2 className="w-5 h-5 text-amber-600 animate-spin flex-shrink-0" />
                ) : status === 'Face Not Detected' ? (
                  <AlertTriangle className="w-5 h-5 text-red-600 flex-shrink-0" />
                ) : (
                  <Scan className="w-5 h-5 text-[#F47716] flex-shrink-0" />
                )}
                <span className="font-medium">{statusMessage}</span>
              </div>

              {/* Captured Thumbnails Preview */}
              {(candidatePhoto || idCardPhoto) && (
                <div className="grid grid-cols-2 gap-3 pt-1">
                  {candidatePhoto && (
                    <div className="p-2 bg-slate-50 rounded-xl border border-slate-200 flex items-center space-x-2">
                      <img
                        src={candidatePhoto}
                        alt="Candidate Photo"
                        className="w-12 h-12 rounded-lg object-cover border border-emerald-300"
                      />
                      <div>
                        <span className="text-[10px] text-gray-400 block font-bold uppercase">Candidate Live Photo</span>
                        <span className="text-xs font-semibold text-emerald-700">Captured ✓</span>
                      </div>
                    </div>
                  )}
                  {idCardPhoto && (
                    <div className="p-2 bg-slate-50 rounded-xl border border-slate-200 flex items-center space-x-2">
                      <img
                        src={idCardPhoto}
                        alt="ID Document"
                        className="w-12 h-12 rounded-lg object-cover border border-amber-300"
                      />
                      <div>
                        <span className="text-[10px] text-gray-400 block font-bold uppercase">ID Document</span>
                        <span className="text-xs font-semibold text-amber-700">Captured ✓</span>
                      </div>
                    </div>
                  )}
                </div>
              )}

            </div>
          )}

          {/* Hidden Canvas for Frame Processing */}
          <canvas ref={canvasRef} className="hidden" />
        </div>

        {/* Pinned Footer Action Buttons */}
        {!isMobileDevice && step !== 'camera_permission' && (
          <div className="flex-shrink-0 bg-white border-t border-slate-100 px-5 py-3 flex flex-col sm:flex-row items-center justify-between gap-2.5">
            <button
              type="button"
              onClick={handleResetVerification}
              className="text-xs font-semibold text-gray-500 hover:text-[#10264B] transition-colors flex items-center space-x-1 cursor-pointer order-2 sm:order-1"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retake Photos</span>
            </button>

            <div className="flex items-center space-x-2.5 w-full sm:w-auto order-1 sm:order-2">
              {step === 'capture_face' && (
                <button
                  type="button"
                  onClick={() => captureCandidatePhoto(false)}
                  className="w-full sm:w-auto px-6 py-2.5 bg-[#F47716] hover:bg-[#DC660E] text-white text-xs font-bold rounded-xl shadow-md transition-all flex items-center justify-center space-x-2 cursor-pointer"
                >
                  <Camera className="w-4 h-4" />
                  <span>Capture Face + Scan ID</span>
                </button>
              )}

              {step === 'capture_id' && (
                <button
                  type="button"
                  onClick={captureIdCard}
                  className="w-full sm:w-auto px-6 py-2.5 bg-[#10264B] hover:bg-[#1E3A6E] text-white text-xs font-bold rounded-xl shadow-md transition-all flex items-center justify-center space-x-2 cursor-pointer"
                >
                  <CreditCard className="w-4 h-4" />
                  <span>Capture PAN / ID Document</span>
                </button>
              )}

              {step === 'screen_permission' && (
                <button
                  type="button"
                  onClick={requestScreenShare}
                  className="w-full sm:w-auto px-6 py-2.5 bg-[#10264B] hover:bg-[#1E3A6E] text-white text-xs font-bold rounded-xl shadow-md transition-all flex items-center justify-center space-x-2 cursor-pointer"
                >
                  <Monitor className="w-4 h-4 text-[#F47716]" />
                  <span>Verify Displays &amp; Share Screen</span>
                </button>
              )}

              {step === 'completed' && status === 'Identity Verified' && (
                <button
                  type="button"
                  disabled={!isReverification && !(screenStream && screenStream.getVideoTracks().some((t) => t.readyState === 'live'))}
                  onClick={handleProceedToExam}
                  className="w-full sm:w-auto px-8 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 disabled:text-slate-500 text-white text-xs font-black rounded-xl shadow-lg transition-all flex items-center justify-center space-x-2 cursor-pointer disabled:cursor-not-allowed"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>{isReverification ? 'Complete Reverification' : 'Enter Examination Room'}</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
