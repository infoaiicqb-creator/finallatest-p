import React, { useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Monitor,
  Wifi,
  Mic,
  Camera,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import { api } from '../../services/api';
import { lockActiveInteraction } from '../../utils/globalClickGuard';
import { ExamVerificationHeader } from '../../components/ExamVerificationHeader';
import { ExamWorkflowStepper } from '../../components/ExamWorkflowStepper';
import { DisplayEnvironmentSnapshot, inspectDisplayEnvironment } from '../../services/displayMonitorService';
import {
  getActiveExamVerification,
  getExamMediaStreams,
  setExamMediaStreams,
} from '../../utils/examMediaSession';

export const SystemCheckPage: React.FC = () => {
  const { scheduleId: rawScheduleId } = useParams<{ scheduleId: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();

  const scheduleId = decodeURIComponent(rawScheduleId || '');
  const examLevel = searchParams.get('level') || 'Professional Level';
  const certificationId = searchParams.get('certId') || '';

  const navState = (location.state as { verificationId?: string; verificationToken?: string; matchScore?: number } | null) || {};
  const storedVerif = scheduleId ? getActiveExamVerification(scheduleId) : null;
  const verificationToken = navState.verificationToken || storedVerif?.verificationToken || '';

  const [checkingAuth, setCheckingAuth] = useState(true);
  const [verifiedMeta, setVerifiedMeta] = useState<{ verificationId: string; matchScore: number | null } | null>(null);

  const [cameraOk, setCameraOk] = useState<boolean>(false);
  const [micOk, setMicOk] = useState<boolean>(false);
  const [networkOk, setNetworkOk] = useState<boolean>(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [displaySnapshot, setDisplaySnapshot] = useState<DisplayEnvironmentSnapshot | null>(null);
  const [screenShareStream, setScreenShareStream] = useState<MediaStream | null>(() => getExamMediaStreams().screen);
  const [runningChecks, setRunningChecks] = useState<boolean>(false);
  const [checkError, setCheckError] = useState<string | null>(null);

  const isScreenShareLive = Boolean(
    screenShareStream && screenShareStream.getVideoTracks().some((t) => t.readyState === 'live')
  );

  // Clear state cleanly if the candidate stops screen sharing from browser controls on the System Check page
  useEffect(() => {
    const track = screenShareStream?.getVideoTracks?.()?.[0];
    if (!track) return;
    const handleTrackEnded = () => {
      setScreenShareStream(null);
      setExamMediaStreams(getExamMediaStreams().webcam, null);
      setCheckError('Screen sharing was stopped. Active screen sharing is required to start the examination.');
    };
    track.addEventListener('ended', handleTrackEnded);
    return () => {
      track.removeEventListener('ended', handleTrackEnded);
    };
  }, [screenShareStream]);

  // Enforce mandatory Step 2 server-side verification gate (no skipping via URL)
  useEffect(() => {
    let active = true;
    if (!scheduleId) {
      navigate('/portal/exams', { replace: true });
      return;
    }

    (async () => {
      try {
        const res = await api.getVerificationStatus(scheduleId, verificationToken || undefined);
        if (!active) return;
        if (!res?.verified) {
          navigate(
            `/portal/exams/${encodeURIComponent(scheduleId)}/live-face-verification?level=${encodeURIComponent(examLevel)}&certId=${encodeURIComponent(certificationId)}`,
            { replace: true }
          );
          return;
        }
        setVerifiedMeta({
          verificationId: res.verificationId || navState.verificationId || '',
          matchScore: res.matchScore !== undefined && res.matchScore !== null ? Number(res.matchScore) : null,
        });
        setCheckingAuth(false);
        void runSystemDiagnostics();
      } catch {
        if (!active) return;
        navigate(
          `/portal/exams/${encodeURIComponent(scheduleId)}/live-face-verification?level=${encodeURIComponent(examLevel)}&certId=${encodeURIComponent(certificationId)}`,
          { replace: true }
        );
      }
    })();

    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scheduleId]);

  const runSystemDiagnostics = async () => {
    setRunningChecks(true);
    setCheckError(null);
    setNetworkOk(typeof navigator !== 'undefined' ? navigator.onLine : true);

    try {
      const existing = getExamMediaStreams();
      if (existing.webcam) {
        setCameraOk(true);
      } else if (navigator?.mediaDevices?.getUserMedia) {
        const cam = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false }).catch(() => null);
        if (cam) {
          setExamMediaStreams(cam);
          setCameraOk(true);
        } else {
          setCameraOk(false);
        }
      }

      if (navigator?.mediaDevices?.getUserMedia) {
        const mic = await navigator.mediaDevices.getUserMedia({ audio: true, video: false }).catch(() => null);
        if (mic) {
          setMicOk(true);
          mic.getTracks().forEach((t) => { try { t.stop(); } catch {} });
        } else {
          setMicOk(false);
        }
      }

      const { snapshot } = await inspectDisplayEnvironment({ requestPermission: false }).catch(() => ({ snapshot: null }));
      if (snapshot) {
        setDisplaySnapshot(snapshot);
      }
    } finally {
      setRunningChecks(false);
    }
  };

  const handleRequestScreenShare = async () => {
    setCheckError(null);
    const { snapshot } = await inspectDisplayEnvironment({ requestPermission: true }).catch(() => ({ snapshot: null }));
    if (snapshot) setDisplaySnapshot(snapshot);
    if (snapshot?.externalMonitorDetected) {
      setCheckError(
        `Unauthorized external monitor detected (${snapshot.connectedDisplaysCount} displays). Disconnect secondary displays and run System Check again.`
      );
      return;
    }

    if (navigator?.mediaDevices?.getDisplayMedia) {
      try {
        const scr = await navigator.mediaDevices.getDisplayMedia({
          video: { displaySurface: 'monitor' },
          audio: false,
        });
        if (!scr.getVideoTracks().some((t) => t.readyState === 'live')) {
          setCheckError('Screen sharing stream is inactive. Please select a screen and grant permission.');
          return;
        }
        setScreenShareStream(scr);
        const existingCam = getExamMediaStreams().webcam;
        setExamMediaStreams(existingCam, scr);
      } catch (err: any) {
        setScreenShareStream(null);
        setExamMediaStreams(getExamMediaStreams().webcam, null);
        setCheckError(
          err?.message ||
            'Screen sharing is mandatory to start the examination. Please click "Share Screen" and grant permission.'
        );
      }
    } else {
      setCheckError('Screen sharing is not supported in this browser. Please use a desktop Chromium/Edge/Firefox browser.');
    }
  };

  const handleStartExam = async () => {
    if (displaySnapshot?.externalMonitorDetected) {
      setCheckError('Disconnect external displays before starting your examination.');
      return;
    }
    if (!cameraOk) {
      setCheckError('Active webcam access is required before entering the examination.');
      return;
    }
    if (!isScreenShareLive) {
      setCheckError('Screen sharing is mandatory. Please click "Share Screen" and allow screen sharing before starting the examination.');
      return;
    }

    const releaseLock = lockActiveInteraction();
    // Final server-side check before launching Step 4 Exam Engine
    try {
      const check = await api.getVerificationStatus(scheduleId, verificationToken || undefined);
      if (!check?.verified) {
        navigate(
          `/portal/exams/${encodeURIComponent(scheduleId)}/live-face-verification?level=${encodeURIComponent(examLevel)}&certId=${encodeURIComponent(certificationId)}`,
          { replace: true }
        );
        return;
      }

      navigate('/portal/exams', {
        replace: true,
        state: {
          startVerifiedExam: {
            scheduleId,
            level: examLevel,
            certificationId,
            verificationId: check.verificationId || verifiedMeta?.verificationId,
            verificationToken,
            matchScore: check.matchScore ?? verifiedMeta?.matchScore ?? 0,
            displaySnapshot,
          },
        },
      });
    } catch {
      navigate(
        `/portal/exams/${encodeURIComponent(scheduleId)}/live-face-verification?level=${encodeURIComponent(examLevel)}&certId=${encodeURIComponent(certificationId)}`,
        { replace: true }
      );
    } finally {
      releaseLock();
    }
  };

  if (checkingAuth) {
    return (
      <div className="min-h-screen bg-[#FFFFFF] flex flex-col">
        <ExamVerificationHeader />
        <ExamWorkflowStepper activeStep="system_check" />
        <div className="flex-1 flex items-center justify-center p-6">
          <div className="flex items-center gap-2.5 text-sm font-bold text-[#101D40]">
            <Loader2 className="w-5 h-5 text-[#F47700] animate-spin" />
            <span>Validating live face verification…</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#FFFFFF] text-[#101D40] overflow-x-hidden">
      <ExamVerificationHeader />
      <ExamWorkflowStepper activeStep="system_check" />

      <main className="flex-1 w-full max-w-5xl mx-auto px-3 sm:px-6 lg:px-8 py-6 sm:py-8 flex flex-col justify-between gap-6">
        <div className="space-y-5">
          <div className="flex items-start sm:items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-orange-50 border border-orange-200 text-[#F47700] flex items-center justify-center flex-shrink-0">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-black text-[#101D40] tracking-tight">
                Pre-Examination System Check
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                Identity verified
                {verifiedMeta?.matchScore !== null && verifiedMeta?.matchScore !== undefined
                  ? ` (Match Score: ${verifiedMeta.matchScore.toFixed(1)}%)`
                  : ''}{' '}
                — complete hardware, display, and connection checks to unlock your exam.
              </p>
            </div>
          </div>

          {checkError && (
            <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs sm:text-sm text-[#DC2626] font-semibold flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
              <span>{checkError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Webcam Check */}
            <div className="bg-[#F8FAFC] border border-[#E5E7EB] rounded-2xl p-4 sm:p-5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-white border border-[#E5E7EB] flex items-center justify-center text-[#101D40]">
                  <Camera className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-sm font-bold text-[#101D40]">Live Webcam Feed</p>
                  <p className="text-xs text-slate-500">Continuous proctoring video stream</p>
                </div>
              </div>
              {cameraOk ? (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-[#16A34A]">
                  <CheckCircle2 className="w-4 h-4" /> Ready
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-[#DC2626]">
                  <XCircle className="w-4 h-4" /> Required
                </span>
              )}
            </div>

            {/* Network Check */}
            <div className="bg-[#F8FAFC] border border-[#E5E7EB] rounded-2xl p-4 sm:p-5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-white border border-[#E5E7EB] flex items-center justify-center text-[#101D40]">
                  <Wifi className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-sm font-bold text-[#101D40]">Network Connectivity</p>
                  <p className="text-xs text-slate-500">Server-authoritative timer &amp; auto-save</p>
                </div>
              </div>
              {networkOk ? (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-[#16A34A]">
                  <CheckCircle2 className="w-4 h-4" /> Online
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-[#DC2626]">
                  <XCircle className="w-4 h-4" /> Offline
                </span>
              )}
            </div>

            {/* Microphone Check */}
            <div className="bg-[#F8FAFC] border border-[#E5E7EB] rounded-2xl p-4 sm:p-5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-white border border-[#E5E7EB] flex items-center justify-center text-[#101D40]">
                  <Mic className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-sm font-bold text-[#101D40]">Microphone Audio</p>
                  <p className="text-xs text-slate-500">Audio integrity environment check</p>
                </div>
              </div>
              <span className={`inline-flex items-center gap-1 text-xs font-bold ${micOk ? 'text-[#16A34A]' : 'text-amber-600'}`}>
                {micOk ? <><CheckCircle2 className="w-4 h-4" /> Available</> : 'Optional / Not Detected'}
              </span>
            </div>

            {/* Display & Screen Sharing Check */}
            <div className="bg-[#F8FAFC] border border-[#E5E7EB] rounded-2xl p-4 sm:p-5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-white border border-[#E5E7EB] flex items-center justify-center text-[#101D40] flex-shrink-0">
                  <Monitor className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[#101D40]">Display &amp; Screen Check</p>
                  <p className="text-xs text-slate-500 truncate">
                    {displaySnapshot
                      ? `Displays: ${displaySnapshot.connectedDisplaysCount} (${displaySnapshot.displayConfiguration})`
                      : 'Single-screen policy check'}
                    {' • Screen share required'}
                  </p>
                </div>
              </div>
              {isScreenShareLive ? (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-[#16A34A] flex-shrink-0">
                  <CheckCircle2 className="w-4 h-4" /> Shared
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleRequestScreenShare()}
                  className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#101D40] hover:bg-[#1A2D61] text-white text-xs font-bold cursor-pointer flex-shrink-0"
                >
                  Share Screen
                </button>
              )}
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={runningChecks}
              onClick={() => void runSystemDiagnostics()}
              className="text-xs font-bold text-[#F47700] hover:underline cursor-pointer disabled:opacity-50"
            >
              {runningChecks ? 'Running System Diagnostics...' : 'Re-run Hardware Checks'}
            </button>
          </div>
        </div>

        <div className="pt-2 border-t border-[#E5E7EB] flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-3">
          <button
            type="button"
            onClick={() =>
              navigate(
                `/portal/exams/${encodeURIComponent(scheduleId)}/live-face-verification?level=${encodeURIComponent(examLevel)}&certId=${encodeURIComponent(certificationId)}`
              )
            }
            className="w-full sm:w-auto min-h-[44px] px-6 py-2.5 bg-white hover:bg-[#F8FAFC] text-[#101D40] border border-[#CBD5E1] rounded-xl text-sm font-bold transition-colors flex items-center justify-center gap-2 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Face Verification</span>
          </button>

          <button
            type="button"
            disabled={!cameraOk || !networkOk || !isScreenShareLive || Boolean(displaySnapshot?.externalMonitorDetected)}
            onClick={() => void handleStartExam()}
            className="w-full sm:w-auto min-h-[44px] px-7 py-2.5 bg-[#F47700] hover:bg-[#E06D00] disabled:bg-slate-200 disabled:text-slate-400 text-white rounded-xl text-sm font-bold shadow-sm transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
          >
            <span>Start Exam</span>
            <ArrowRight className="w-4 h-4 stroke-[2.5]" />
          </button>
        </div>
      </main>
    </div>
  );
};
