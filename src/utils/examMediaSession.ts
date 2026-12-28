import type { DisplayEnvironmentSnapshot } from '../services/displayMonitorService';

export interface ActiveExamVerificationPayload {
  scheduleId: string;
  certificationId?: string;
  examLevel?: string;
  verificationId: string;
  verificationToken: string;
  matchScore: number;
  faceDistance?: number | null;
  verifiedAt?: string;
  candidatePhoto?: string;
  baselineDescriptor?: number[] | null;
  displaySnapshot?: DisplayEnvironmentSnapshot | null;
}

const TOKEN_STORAGE_PREFIX = 'aiicqb_exam_verif_::';

let activeWebcamStream: MediaStream | null = null;
let activeScreenStream: MediaStream | null = null;
let activeVerificationPayload: ActiveExamVerificationPayload | null = null;

export function setExamMediaStreams(webcam: MediaStream | null, screen?: MediaStream | null): void {
  activeWebcamStream = webcam;
  if (screen !== undefined) {
    activeScreenStream = screen;
  }
}

export function getExamMediaStreams(): {
  webcam: MediaStream | null;
  screen: MediaStream | null;
} {
  const webcamAlive = activeWebcamStream?.getVideoTracks()?.some((t) => t.readyState === 'live')
    ? activeWebcamStream
    : null;
  const screenAlive = activeScreenStream?.getVideoTracks()?.some((t) => t.readyState === 'live')
    ? activeScreenStream
    : null;
  return { webcam: webcamAlive, screen: screenAlive };
}

export function setActiveExamVerification(payload: ActiveExamVerificationPayload | null): void {
  activeVerificationPayload = payload;
  if (typeof window !== 'undefined' && window.sessionStorage && payload?.scheduleId) {
    try {
      window.sessionStorage.setItem(
        `${TOKEN_STORAGE_PREFIX}${payload.scheduleId}`,
        JSON.stringify({
          scheduleId: payload.scheduleId,
          certificationId: payload.certificationId,
          examLevel: payload.examLevel,
          verificationId: payload.verificationId,
          verificationToken: payload.verificationToken,
          matchScore: payload.matchScore,
          faceDistance: payload.faceDistance,
          verifiedAt: payload.verifiedAt,
        })
      );
    } catch {}
  }
}

export function getActiveExamVerification(scheduleId: string): ActiveExamVerificationPayload | null {
  if (activeVerificationPayload && activeVerificationPayload.scheduleId === scheduleId) {
    return activeVerificationPayload;
  }
  if (typeof window !== 'undefined' && window.sessionStorage && scheduleId) {
    try {
      const raw = window.sessionStorage.getItem(`${TOKEN_STORAGE_PREFIX}${scheduleId}`);
      if (raw) {
        return JSON.parse(raw) as ActiveExamVerificationPayload;
      }
    } catch {}
  }
  return null;
}

export function clearExamVerificationForSchedule(scheduleId?: string): void {
  if (!scheduleId || activeVerificationPayload?.scheduleId === scheduleId) {
    activeVerificationPayload = null;
  }
  if (typeof window !== 'undefined' && window.sessionStorage && scheduleId) {
    try {
      window.sessionStorage.removeItem(`${TOKEN_STORAGE_PREFIX}${scheduleId}`);
    } catch {}
  }
}

export function stopAllExamMediaStreams(): void {
  try {
    activeWebcamStream?.getTracks().forEach((t) => {
      try { t.stop(); } catch {}
    });
  } catch {}
  try {
    activeScreenStream?.getTracks().forEach((t) => {
      try { t.stop(); } catch {}
    });
  } catch {}
  activeWebcamStream = null;
  activeScreenStream = null;
}
