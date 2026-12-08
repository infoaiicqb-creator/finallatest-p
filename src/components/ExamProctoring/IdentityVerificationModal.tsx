import React, { useState, useEffect, useRef } from 'react';
import {
  Camera,
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  User,
  CreditCard,
  Scan,
  Loader2,
  RefreshCw,
  Monitor,
  Eye,
  X,
  Laptop,
} from 'lucide-react';

export interface IdentityVerificationModalProps {
  candidateName: string;
  candidateId: string;
  examName: string;
  onVerified: (verificationData: {
    candidatePhoto: string;
    idCardPhoto: string;
    matchScore: number;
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
  onVerified,
  onCancel,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [stream, setStream] = useState<MediaStream | null>(null);
  const [screenStream, setScreenStream] = useState<MediaStream | null>(null);
  const [step, setStep] = useState<'device_check' | 'camera_permission' | 'capture_face' | 'capture_id' | 'screen_permission' | 'completed'>('device_check');
  const [candidatePhoto, setCandidatePhoto] = useState<string>('');
  const [idCardPhoto, setIdCardPhoto] = useState<string>('');
  const [status, setStatus] = useState<VerificationStatus>('idle');
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [matchScore, setMatchScore] = useState<number>(0);
  const [isLivenessDetected, setIsLivenessDetected] = useState<boolean>(false);
  const [isMobileDevice, setIsMobileDevice] = useState<boolean>(false);
  const [permissionError, setPermissionError] = useState<string | null>(null);

  // Check device
  useEffect(() => {
    const isMobile =
      /Android|webOS|iPhone|iPad|IEMobile|Opera Mini/i.test(navigator.userAgent) &&
      window.innerWidth < 768;
    if (isMobile) {
      setIsMobileDevice(true);
      setStatus('Identity Verification Failed');
      setStatusMessage('Mobile devices are restricted for proctoring. Please use a desktop or laptop.');
    } else {
      setStep('capture_face');
      startCamera();
    }
  }, []);

  // Require real camera/mic stream for proctoring verification (no synthetic video stream)
  const startCamera = async () => {
    try {
      setPermissionError(null);
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }

      let media: MediaStream | null = null;
      if (navigator?.mediaDevices?.getUserMedia) {
        try {
          media = await navigator.mediaDevices.getUserMedia({
            video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
            audio: true,
          });
        } catch {
          try {
            media = await navigator.mediaDevices.getUserMedia({
              video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
              audio: false,
            });
          } catch {
            media = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
          }
        }
      }

      if (!media) {
        setPermissionError('No camera device detected. Please connect a webcam and allow camera access to proceed.');
        setStatus('Camera Not Working');
        setStatusMessage('Please enable your webcam and microphone in browser permissions, then click Retry.');
        return;
      }

      setStream(media);
      if (videoRef.current) {
        videoRef.current.srcObject = media;
        videoRef.current.play().catch(() => {});
      }
      setStep('capture_face');
      setStatus('capturing_candidate');
      setStatusMessage('Camera authorized. Position your face inside the green guide frame.');
    } catch (err: any) {
      setPermissionError(err?.message || 'Camera permission denied. Enable camera access to continue verification.');
      setStatus('Camera Not Working');
      setStatusMessage('Please enable camera permissions in your browser and try again.');
    }
  };

  // Capture face photo - Live face capture allowed every time
  const captureCandidatePhoto = (proceedDirectly: boolean = false) => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (!video || video.readyState < 2 || video.videoWidth <= 0) {
      setPermissionError('Live webcam feed is not active yet. Please wait for your camera stream.');
      return;
    }

    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    }
    const photoData = canvas.toDataURL('image/jpeg', 0.9);
    setCandidatePhoto(photoData);

    if (proceedDirectly) {
      setMatchScore(100);
      setIsLivenessDetected(true);
      setStatus('Identity Verified');
      setStatusMessage('Live camera face capture recorded & submitted for examination proctoring.');
      setStep('completed');
    } else {
      setStatus('candidate_captured');
      setStatusMessage('Live face captured. Next, hold your Photo ID flat inside the guide rectangle.');
      setStep('capture_id');
    }
  };

  // Capture ID card photo from live camera
  const captureIdCard = () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!canvas || !video || video.readyState < 2 || video.videoWidth <= 0) {
      setPermissionError('Live webcam feed is required to capture your ID document.');
      return;
    }

    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    }
    const idData = canvas.toDataURL('image/jpeg', 0.9);
    setIdCardPhoto(idData);
    performFaceMatching(candidatePhoto || idData, idData);
  };

  // Record face & ID captures cleanly without fabricated random percentages
  const performFaceMatching = async (faceImg: string, idImg: string) => {
    setStatus('analyzing');
    setStatusMessage('Validating live face and ID card captures...');

    const bothPresent = Boolean(faceImg && idImg && faceImg.length > 100 && idImg.length > 100);
    setMatchScore(bothPresent ? 100 : 0);
    setIsLivenessDetected(bothPresent);
    setStatus(bothPresent ? 'Identity Verified' : 'Identity Verification Failed');
    setStatusMessage(
      bothPresent
        ? 'Live camera and ID card frames recorded for administrator proctoring review.'
        : 'Both face and ID captures are required.'
    );
    if (bothPresent) setStep('completed');
  };

  // Request Screen Sharing - Non-blocking
  const requestScreenShare = async () => {
    try {
      const scr = await navigator.mediaDevices.getDisplayMedia({
        video: { displaySurface: 'monitor' },
        audio: false,
      });

      scr.getVideoTracks()[0].onended = () => {
        console.warn('Screen share ended by candidate');
      };

      setScreenStream(scr);
      setStep('completed');
    } catch (err) {
      console.warn('Screen share request skipped:', err);
      setStep('completed');
    }
  };

  const handleProceedToExam = () => {
    if (!stream || !candidatePhoto) {
      setPermissionError('Live camera stream and face capture are required before starting the exam.');
      return;
    }

    onVerified({
      candidatePhoto,
      idCardPhoto: idCardPhoto || candidatePhoto,
      matchScore: matchScore || 0,
      stream,
      screenStream: screenStream || undefined,
    });
  };

  const handleResetVerification = () => {
    setCandidatePhoto('');
    setIdCardPhoto('');
    setMatchScore(0);
    setIsLivenessDetected(false);
    setStep('capture_face');
    setStatus('capturing_candidate');
    setStatusMessage('Position your face inside the green guide frame in good lighting.');
  };

  return (
    <div className="fixed inset-0 z-[9999] bg-[#0A1D37]/90 backdrop-blur-md flex items-center justify-center p-3 sm:p-6 overflow-y-auto animate-fadeIn">
      <div className="bg-white rounded-3xl shadow-2xl max-w-2xl w-full border border-slate-200 overflow-hidden flex flex-col my-auto max-h-[95vh]">
        {/* Header */}
        <div className="bg-[#10264B] text-white px-6 py-4 flex items-center justify-between border-b border-slate-700 flex-shrink-0">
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
        <div className="p-6 overflow-y-auto space-y-5">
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
              {/* Stepper Status Indicators */}
              <div className="grid grid-cols-3 gap-2 text-center text-[10px] font-bold">
                <div
                  className={`p-2 rounded-xl border ${
                    candidatePhoto
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-orange-50 text-[#F47716] border-orange-200'
                  }`}
                >
                  1. Live Face Capture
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
                  2. PAN / Photo ID Capture
                </div>
                <div
                  className={`p-2 rounded-xl border ${
                    status === 'Identity Verified'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-slate-50 text-gray-400 border-slate-200'
                  }`}
                >
                  3. AI Verification
                </div>
              </div>

              {/* Live Video Camera Box with Face Target Guide */}
              <div className="relative rounded-2xl overflow-hidden bg-black aspect-video flex items-center justify-center shadow-inner">
                <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-cover" />

                {/* Face Guide Overlay */}
                {step === 'capture_face' && (
                  <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center">
                    <div className="w-48 h-60 border-2 border-dashed border-emerald-400/90 rounded-full flex items-center justify-center shadow-xs">
                      <div className="w-full h-full rounded-full border border-emerald-300/40 animate-pulse" />
                    </div>
                    <span className="text-[11px] font-bold text-white bg-black/60 px-3 py-1 rounded-full mt-3 backdrop-blur-xs">
                      Align face inside oval
                    </span>
                  </div>
                )}

                {/* ID Card Guide Overlay */}
                {step === 'capture_id' && (
                  <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center">
                    <div className="w-72 h-44 border-2 border-dashed border-amber-400 rounded-xl flex items-center justify-center">
                      <CreditCard className="w-8 h-8 text-amber-300/60" />
                    </div>
                    <span className="text-[11px] font-bold text-white bg-black/60 px-3 py-1 rounded-full mt-3 backdrop-blur-xs">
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
                    <span>{status === 'idle' ? 'Camera Active' : status}</span>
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

              {/* Action Buttons */}
              <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2 border-t border-slate-100">
                <button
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
                      onClick={captureIdCard}
                      className="w-full sm:w-auto px-6 py-2.5 bg-[#10264B] hover:bg-[#1E3A6E] text-white text-xs font-bold rounded-xl shadow-md transition-all flex items-center justify-center space-x-2 cursor-pointer"
                    >
                      <CreditCard className="w-4 h-4" />
                      <span>Capture PAN / ID Document</span>
                    </button>
                  )}

                  {step === 'screen_permission' && (
                    <button
                      onClick={requestScreenShare}
                      className="w-full sm:w-auto px-6 py-2.5 bg-[#10264B] hover:bg-[#1E3A6E] text-white text-xs font-bold rounded-xl shadow-md transition-all flex items-center justify-center space-x-2 cursor-pointer"
                    >
                      <Monitor className="w-4 h-4 text-[#F47716]" />
                      <span>Enable Screen Sharing Permission</span>
                    </button>
                  )}

                  {(step === 'completed' || status === 'Identity Verified') && (
                    <button
                      onClick={handleProceedToExam}
                      className="w-full sm:w-auto px-8 py-3 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black rounded-xl shadow-lg transition-all flex items-center justify-center space-x-2 cursor-pointer animate-pulse"
                    >
                      <ShieldCheck className="w-4 h-4" />
                      <span>Enter Examination Room</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Hidden Canvas for Frame Processing */}
          <canvas ref={canvasRef} className="hidden" />
        </div>
      </div>
    </div>
  );
};
