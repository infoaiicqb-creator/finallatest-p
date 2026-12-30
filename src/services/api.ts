import { invalidateAdminCache } from '../utils/adminDataCache';
import { getActiveInteractionIdempotencyKey, lockActiveInteraction } from '../utils/globalClickGuard';

const API_BASE = '/api';
const REMEMBER_ME_KEY = 'aicqb_remember_me';

export function getRememberMe(): boolean {
  try {
    return localStorage.getItem(REMEMBER_ME_KEY) !== 'false';
  } catch (_) {
    return true;
  }
}

export function setRememberMePreference(remember: boolean) {
  try {
    localStorage.setItem(REMEMBER_ME_KEY, remember ? 'true' : 'false');
  } catch (_) { }
}

export function getAuthToken(): string | null {
  try {
    return localStorage.getItem('aicqb_token') || sessionStorage.getItem('aicqb_token');
  } catch (_) {
    return null;
  }
}

export function setAuthToken(token: string | null, remember?: boolean) {
  const persist = typeof remember === 'boolean' ? remember : getRememberMe();
  try {
    if (token) {
      if (persist) {
        localStorage.setItem('aicqb_token', token);
        sessionStorage.removeItem('aicqb_token');
      } else {
        sessionStorage.setItem('aicqb_token', token);
        localStorage.removeItem('aicqb_token');
      }
    } else {
      localStorage.removeItem('aicqb_token');
      sessionStorage.removeItem('aicqb_token');
    }
  } catch (_) { }
}

// Silent token refresher registered by AuthContext to prevent unnecessary login prompts
let tokenRefresherFn: (() => Promise<string | null>) | null = null;
let refreshInFlight: Promise<string | null> | null = null;

export function registerTokenRefresher(fn: (() => Promise<string | null>) | null) {
  tokenRefresherFn = fn;
}

async function trySilentTokenRefresh(): Promise<string | null> {
  if (!tokenRefresherFn) return null;
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = tokenRefresherFn()
    .catch(() => null)
    .finally(() => {
      refreshInFlight = null;
    });
  return refreshInFlight;
}

export function getSessionId(): string | null {
  try {
    return localStorage.getItem('aicqb_session_id');
  } catch (_) {
    return null;
  }
}

export function setSessionId(sessionId: string | null) {
  try {
    if (sessionId) {
      localStorage.setItem('aicqb_session_id', sessionId);
    } else {
      localStorage.removeItem('aicqb_session_id');
    }
  } catch (_) { }
}

export function getOrCreateDeviceId(): string {
  try {
    let deviceId = localStorage.getItem('aicqb_device_id');
    if (!deviceId) {
      deviceId = `dev_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem('aicqb_device_id', deviceId);
    }
    return deviceId;
  } catch (_) {
    return `dev_${Date.now()}`;
  }
}

export function getDeviceInfo(): string {
  try {
    const ua = navigator.userAgent || '';
    let browser = 'Browser';
    if (ua.includes('Edg/')) browser = 'Edge';
    else if (ua.includes('Chrome/') && !ua.includes('Edg/')) browser = 'Chrome';
    else if (ua.includes('Firefox/')) browser = 'Firefox';
    else if (ua.includes('Safari/') && !ua.includes('Chrome/')) browser = 'Safari';

    let os = 'Device';
    if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
    else if (/Android/i.test(ua)) os = 'Android';
    else if (/Windows/i.test(ua)) os = 'Windows';
    else if (/Mac OS X/i.test(ua)) os = 'macOS';
    else if (/Linux/i.test(ua)) os = 'Linux';

    return `${browser} on ${os}`;
  } catch (_) {
    return 'Web Browser';
  }
}

// In-flight GET & mutation request deduplication + short micro-TTL cache (immediately cleared on any mutation or SSE sync)
const inFlightGets = new Map<string, Promise<any>>();
const inFlightMutations = new Map<string, Promise<any>>();
const getResponseCache = new Map<string, { data: any; expiresAt: number }>();
const GET_CACHE_TTL_MS = 10000;

const TELEMETRY_MUTATION_RE =
  /^\/(?:exams\/proctoring\/heartbeat|exams\/proctoring\/log-event|exams\/proctoring\/display-agent\/report|exams\/save-answers|auth\/refresh)(?:[/?]|$)/i;

function isCacheableGet(endpoint: string): boolean {
  if (endpoint.startsWith('/exams/session') || endpoint.startsWith('/exams/attempt')) {
    return false;
  }
  return endpoint.startsWith('/admin/') ||
    endpoint.startsWith('/certifications') ||
    endpoint.startsWith('/exams') ||
    endpoint.startsWith('/payments/') ||
    endpoint.startsWith('/certificates/') ||
    endpoint.startsWith('/content/');
}

function normalizeCacheEndpoint(endpoint: string): string {
  return endpoint.replace(/([?&])_t=\d+&?/g, '$1').replace(/[?&]$/, '');
}

export function clearApiCache() {
  getResponseCache.clear();
  invalidateAdminCache();
}

type ApiRequestInit = RequestInit & { timeoutMs?: number };

async function request(endpoint: string, options: ApiRequestInit = {}, isRetry = false): Promise<any> {
  const { timeoutMs = 15000, ...fetchOptions } = options;
  const method = (fetchOptions.method || 'GET').toUpperCase();
  const token = getAuthToken();
  const sessionId = getSessionId();
  const deviceId = getOrCreateDeviceId();

  // Invalidate cached read data on any mutation
  if (method !== 'GET') {
    clearApiCache();
  }

  const cacheKey = `${token || 'anon'}::${normalizeCacheEndpoint(endpoint)}`;

  if (method === 'GET') {
    if (isCacheableGet(endpoint)) {
      const cached = getResponseCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        return cached.data;
      }
    }
    const existingPromise = inFlightGets.get(cacheKey);
    if (existingPromise) {
      return existingPromise;
    }
  }

  const isMutation = method !== 'GET' && method !== 'HEAD';
  const isTelemetryMutation = isMutation && TELEMETRY_MUTATION_RE.test(endpoint);
  const bodyKey = isMutation && typeof fetchOptions.body === 'string' ? fetchOptions.body : '';
  const mutationDedupKey = isMutation && !isTelemetryMutation ? `${token || 'anon'}::${method}::${endpoint}::${bodyKey}` : '';

  if (mutationDedupKey && inFlightMutations.has(mutationDedupKey)) {
    return inFlightMutations.get(mutationDedupKey)!;
  }

  const releaseClickLock = isMutation && !isTelemetryMutation ? lockActiveInteraction() : () => {};

  const cacheable = method === 'GET' && isCacheableGet(endpoint);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
    'x-device-id': deviceId,
    ...(cacheable ? {} : { 'Cache-Control': 'no-cache, no-store, must-revalidate', 'Pragma': 'no-cache' }),
    ...(isMutation && !isTelemetryMutation ? { 'X-Idempotency-Key': getActiveInteractionIdempotencyKey() } : {}),
    ...(fetchOptions.headers as Record<string, string>),
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  if (sessionId) {
    headers['x-session-id'] = sessionId;
  }
  headers['x-device-id'] = getOrCreateDeviceId();

  const fetchPromise = (async () => {
    const controller = new AbortController();
    const externalSignal = fetchOptions.signal;
    const onExternalAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort();
      } else {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    let res: Response;
    try {
      res = await fetch(`${API_BASE}${endpoint}`, {
        ...fetchOptions,
        signal: controller.signal,
        cache: fetchOptions.cache || (cacheable ? 'default' : 'no-store'),
        headers,
      });
    } catch (fetchErr: any) {
      if (fetchErr?.name === 'AbortError') {
        const timeoutErr: any = new Error(
          externalSignal?.aborted
            ? 'Request cancelled'
            : 'Server request timed out. Please check your connection and try again.'
        );
        timeoutErr.name = 'AbortError';
        timeoutErr.isTimeout = !externalSignal?.aborted;
        throw timeoutErr;
      }
      throw fetchErr;
    } finally {
      clearTimeout(timeoutId);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      if (!res.ok) {
        const err: any = new Error(`Server request failed with status ${res.status}`);
        err.status = res.status;
        throw err;
      }
      throw new Error('API server returned an invalid response format. Please try again.');
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (
        (res.status === 401 && data.code === 'SESSION_REPLACED') ||
        (res.status === 403 && data.code === 'ACCOUNT_DEACTIVATED')
      ) {
        const isSameActiveAuth = (!token || token === getAuthToken()) && (!sessionId || sessionId === getSessionId());
        if (isSameActiveAuth && typeof window !== 'undefined' && !endpoint.startsWith('/auth/login') && !endpoint.startsWith('/auth/register')) {
          window.dispatchEvent(
            new CustomEvent('aicqb:session-invalidated', {
              detail: {
                code: data.code,
                message: data.message,
                activeDevice: data.activeDevice,
              },
            })
          );
        }
        const err: any = new Error(data.message || `Request failed with status ${res.status}`);
        err.status = res.status;
        err.code = data.code;
        err.activeDevice = data.activeDevice;
        err.data = data;
        throw err;
      }

      // Automatically refresh expired tokens once in the background without prompting the user to log in again
      const canSilentRefresh =
        !isRetry &&
        res.status === 401 &&
        Boolean(token) &&
        !endpoint.startsWith('/auth/login') &&
        !endpoint.startsWith('/auth/register') &&
        !endpoint.startsWith('/auth/refresh') &&
        !endpoint.startsWith('/auth/sync-session');

      if (canSilentRefresh) {
        const refreshedToken = await trySilentTokenRefresh();
        if (refreshedToken) {
          return request(endpoint, options, true);
        }
      }

      const err: any = new Error(data.message || `Request failed with status ${res.status}`);
      err.status = res.status;
      err.code = data.code;
      err.activeDevice = data.activeDevice;
      err.data = data;
      throw err;
    }

    if (method !== 'GET' && !endpoint.startsWith('/exams/save-answers') && !endpoint.startsWith('/exams/proctoring')) {
      try {
        window.dispatchEvent(new CustomEvent('aicqb:data-synced', { detail: { endpoint, at: Date.now() } }));
        if (typeof BroadcastChannel !== 'undefined') {
          const bc = new BroadcastChannel('aicqb_realtime_sync');
          bc.postMessage({ endpoint, at: Date.now() });
          bc.close();
        }
      } catch (_) {}
    }

    if (method === 'GET' && isCacheableGet(endpoint)) {
      getResponseCache.set(cacheKey, { data, expiresAt: Date.now() + GET_CACHE_TTL_MS });
    }
    return data;
  })();

  if (method === 'GET') {
    inFlightGets.set(cacheKey, fetchPromise);
    fetchPromise.finally(() => inFlightGets.delete(cacheKey));
  } else if (mutationDedupKey) {
    inFlightMutations.set(mutationDedupKey, fetchPromise);
    fetchPromise.finally(() => {
      inFlightMutations.delete(mutationDedupKey);
      releaseClickLock();
    });
  } else {
    fetchPromise.finally(() => releaseClickLock());
  }

  return fetchPromise;
}

export const api = {
  // Auth
  register: (body: any) => request('/auth/register', { method: 'POST', body: JSON.stringify(body) }),
  login: (body: any) => request('/auth/login', { method: 'POST', body: JSON.stringify(body) }),
  syncFirebaseSession: (body: any) => request('/auth/sync-session', { method: 'POST', body: JSON.stringify(body) }),
  refreshSession: (body?: { token?: string; rememberMe?: boolean }) =>
    request('/auth/refresh', { method: 'POST', body: JSON.stringify(body || {}) }),
  googleLogin: (body: any) => request('/auth/google', { method: 'POST', body: JSON.stringify(body) }),
  logout: (body?: { sessionId?: string | null; deviceId?: string }) =>
    request('/auth/logout', { method: 'POST', body: JSON.stringify(body || {}) }),
  getMe: () => request(`/auth/me?_t=${Date.now()}`, { cache: 'no-store' }),
  updateProfile: (body: any) => request('/auth/profile', { method: 'PUT', body: JSON.stringify(body) }),
  changePassword: (body: { currentPassword: string; newPassword: string; confirmPassword?: string }) =>
    request('/auth/change-password', { method: 'PUT', body: JSON.stringify(body) }),
  verifyEmail: () => request('/auth/verify-email', { method: 'POST' }),
  revokeOtherSessions: () => request('/auth/revoke-sessions', { method: 'POST' }),
  sendOtp: (body: { email: string; fullName?: string }) => request('/auth/send-otp', { method: 'POST', body: JSON.stringify(body) }),
  verifyOtp: (body: { email: string; otp: string }) => request('/auth/verify-otp', { method: 'POST', body: JSON.stringify(body) }),
  forgotPassword: (email: string) => request('/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email }) }),
  resetPassword: (body: { email: string; newPassword: string; confirmPassword?: string }) =>
    request('/auth/reset-password', { method: 'POST', body: JSON.stringify(body) }),

  // Certifications
  getCertifications: (params?: {
    domain?: string;
    level?: string;
    search?: string;
    status?: string;
    publicOnly?: string;
    adminView?: string;
    sortBy?: string;
    sortOrder?: string;
    [key: string]: any;
  }) => {
    const cleanParams: Record<string, string> = {};
    if (params) {
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '') cleanParams[k] = String(v);
      });
    }
    cleanParams._t = String(Date.now());
    const query = new URLSearchParams(cleanParams).toString();
    return request(`/certifications${query ? `?${query}` : ''}`, { cache: 'no-store' });
  },
  getCertificationPricing: (params?: {
    certificationId?: string;
    domain?: string;
    level?: string;
    search?: string;
    status?: string;
    publicOnly?: string;
    adminView?: string;
    sortBy?: string;
    sortOrder?: string;
  }) => {
    const cleanParams: Record<string, string> = {};
    if (params) {
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '') cleanParams[k] = String(v);
      });
    }
    cleanParams._t = String(Date.now());
    const query = new URLSearchParams(cleanParams).toString();
    return request(`/certifications/pricing${query ? `?${query}` : ''}`, { cache: 'no-store' });
  },
  getCertificationById: (id: string) => request(`/certifications/${id}?_t=${Date.now()}`, { cache: 'no-store' }),
  getCandidateCertificationStatus: () =>
    request(`/certifications/candidate-status?_t=${Date.now()}`, { cache: 'no-store' }),
  enrollCertification: (certificationId: string, extraData?: any) =>
    request('/certifications/enroll', { method: 'POST', body: JSON.stringify({ certificationId, ...extraData }) }),

  // Payments (Razorpay)
  createPaymentOrder: (payload: {
    certificationId: string;
    certificationLevel?: string;
    level?: string;
    planType?: string;
    candidateName?: string;
    candidateEmail?: string;
    candidatePhone?: string;
    country?: string;
    currency?: string;
  } | string, planType?: string) => {
    const body = typeof payload === 'string' ? { certificationId: payload, planType } : payload;
    return request('/payment/create-order', { method: 'POST', body: JSON.stringify(body) });
  },
  verifyPayment: (payload: {
    razorpayOrderId: string;
    razorpayPaymentId: string;
    razorpaySignature: string;
    paymentId: string;
    certificationId?: string;
    certificationName?: string;
    certificationCode?: string;
    certificationLevel?: string;
    candidateName?: string;
    candidateEmail?: string;
    candidatePhone?: string;
    amount?: number;
    currency?: string;
  }) => request('/payment/verify', { method: 'POST', body: JSON.stringify(payload) }),
  checkPaymentStatus: (paymentId: string) =>
    request(`/payment/status/${encodeURIComponent(paymentId)}?_t=${Date.now()}`, { cache: 'no-store' }),
  reconcilePayments: () =>
    request('/payment/reconcile', { method: 'POST', body: JSON.stringify({}) }),
  recoverEnrollment: (body: { paymentId?: string; razorpayOrderId?: string; razorpayPaymentId?: string }) =>
    request('/payment/recover', { method: 'POST', body: JSON.stringify(body || {}) }),
  markPaymentFailed: (body: { paymentId?: string; razorpayOrderId?: string; reason?: string }) =>
    request('/payment/mark-failed', { method: 'POST', body: JSON.stringify(body) }),
  triggerTestQrScan: (payload: {
    paymentId?: string;
    orderId?: string;
    certificationId?: string;
    certificationName?: string;
    certificationCode?: string;
    certificationLevel?: string;
    candidateName?: string;
    candidateEmail?: string;
    candidatePhone?: string;
    amount?: number;
    currency?: string;
  }) => request('/payment/test-qr-scan', { method: 'POST', body: JSON.stringify(payload) }),
  getCandidatePayments: (candidateId: string) =>
    request(`/payments/candidate/${encodeURIComponent(candidateId)}?_t=${Date.now()}`, { cache: 'no-store' }),
  getPaymentById: (paymentId: string) =>
    request(`/payments/${encodeURIComponent(paymentId)}?_t=${Date.now()}`, { cache: 'no-store' }),

  // Exams
  getExams: () => request('/exams'),
  getMySchedules: () => request(`/exams/my-schedules?_t=${Date.now()}`, { cache: 'no-store' }),
  getExamLevels: (certificationId?: string) =>
    request(`/exams/levels${certificationId ? `?certificationId=${encodeURIComponent(certificationId)}` : ''}`),
  createExamLevelAdmin: (body: any) =>
    request('/exams/admin/levels', { method: 'POST', body: JSON.stringify(body) }),
  updateExamLevelAdmin: (id: string, body: any) =>
    request(`/exams/admin/levels/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteExamLevelAdmin: (id: string) =>
    request(`/exams/admin/levels/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  getExamRegistrations: () => request('/exams/registrations'),
  getExamRegistrationsAdmin: (params?: { levelName?: string; certificationId?: string; paymentStatus?: string }) => {
    const qs = new URLSearchParams();
    if (params?.levelName) qs.append('levelName', params.levelName);
    if (params?.certificationId) qs.append('certificationId', params.certificationId);
    if (params?.paymentStatus) qs.append('paymentStatus', params.paymentStatus);
    const qStr = qs.toString();
    return request(`/exams/admin/registrations${qStr ? `?${qStr}` : ''}`);
  },
  scheduleExam: (body: { certificationId: string; scheduledDate?: string; scheduledTime?: string }) =>
    request('/exams/schedule', { method: 'POST', body: JSON.stringify(body) }),
  startExamSession: async (scheduleId: string, level?: string, certificationId?: string) => {
    const release = lockActiveInteraction();
    try {
      const params = new URLSearchParams();
      if (level) params.set('level', level);
      if (certificationId) params.set('certId', certificationId);
      const qs = params.toString();
      let fbHeader: Record<string, string> = {};
      try {
        const { auth } = await import('../config/firebase');
        if (auth?.currentUser) {
          const idTok = await auth.currentUser.getIdToken();
          if (idTok) fbHeader = { 'X-Firebase-Id-Token': idTok };
        }
      } catch (_) {}
      return await request(`/exams/session/${encodeURIComponent(scheduleId)}${qs ? `?${qs}` : ''}`, {
        headers: fbHeader,
      });
    } finally {
      release();
    }
  },
  beginExamSession: (body: { attemptId?: string; scheduleId: string }) =>
    request('/exams/begin', { method: 'POST', body: JSON.stringify(body) }),
  submitExam: async (body: {
    attemptId: string;
    answers: Record<string, any>;
    answerValues?: Record<string, string>;
    scheduleId?: string;
    certificationId?: string;
    examLevel?: string;
    submissionType?: 'manual' | 'auto_timer_expired';
    lockedAt?: string;
  }) => {
    const release = lockActiveInteraction();
    try {
      let fbHeader: Record<string, string> = {};
      try {
        const { auth } = await import('../config/firebase');
        if (auth?.currentUser) {
          const idTok = await auth.currentUser.getIdToken();
          if (idTok) fbHeader = { 'X-Firebase-Id-Token': idTok };
        }
      } catch (_) {}
      return await request('/exams/submit', { method: 'POST', headers: fbHeader, body: JSON.stringify(body) });
    } finally {
      release();
    }
  },
  saveExamAnswers: (body: { attemptId: string; scheduleId?: string; answers: Record<string, any>; answerValues?: Record<string, string>; remainingSeconds?: number }) =>
    request('/exams/save-answers', { method: 'POST', body: JSON.stringify(body) }),
  getExamFeedbackContext: async (attemptId: string) => {
    const release = lockActiveInteraction();
    try {
      let fbHeader: Record<string, string> = {};
      try {
        const { auth } = await import('../config/firebase');
        if (auth?.currentUser) {
          const idTok = await auth.currentUser.getIdToken();
          if (idTok) fbHeader = { 'X-Firebase-Id-Token': idTok };
        }
      } catch (_) {}
      return await request(`/exams/feedback-context/${encodeURIComponent(attemptId)}`, {
        headers: fbHeader,
      });
    } finally {
      release();
    }
  },
  submitExamFeedback: async (body: {
    attemptId: string;
    overallExperience: number;
    questionDifficulty: 'Easy' | 'Moderate' | 'Difficult';
    interfaceExperience: 'Excellent' | 'Good' | 'Average' | 'Poor';
    syllabusRelevant: 'Yes' | 'No';
    suggestions?: string;
  }) => {
    const release = lockActiveInteraction();
    try {
      let fbHeader: Record<string, string> = {};
      try {
        const { auth } = await import('../config/firebase');
        if (auth?.currentUser) {
          const idTok = await auth.currentUser.getIdToken();
          if (idTok) fbHeader = { 'X-Firebase-Id-Token': idTok };
        }
      } catch (_) {}
      return await request(`/exams/feedback`, { method: 'POST', headers: fbHeader, body: JSON.stringify(body) });
    } finally {
      release();
    }
  },
  getExamAttemptResult: async (attemptId: string) => {
    const release = lockActiveInteraction();
    try {
      let fbHeader: Record<string, string> = {};
      try {
        const { auth } = await import('../config/firebase');
        if (auth?.currentUser) {
          const idTok = await auth.currentUser.getIdToken();
          if (idTok) fbHeader = { 'X-Firebase-Id-Token': idTok };
        }
      } catch (_) {}
      return await request(`/exams/result/${encodeURIComponent(attemptId)}`, {
        headers: fbHeader,
      });
    } finally {
      release();
    }
  },
  logProctoringEvent: (body: {
    attemptId?: string;
    scheduleId?: string;
    examinationId?: string;
    certificationId?: string;
    certificationCode?: string;
    certificationName?: string;
    candidateId?: string;
    candidateName?: string;
    eventType?: string;
    violationType?: string;
    details?: string;
    snapshot?: string | null;
    evidenceRef?: string | null;
    peopleCount?: number | null;
    faceVisible?: boolean | null;
    identityMatchScore?: number | null;
    displayCount?: number | null;
    displayConfiguration?: string | null;
    osAgentDetected?: boolean;
    hdmiOutputs?: any[];
    displays?: any[];
    clientEventId?: string;
    syncedFromOfflineQueue?: boolean;
    timestamp?: string;
    events?: any[];
  }) => request('/exams/proctoring/log-event', { method: 'POST', body: JSON.stringify(body) }),
  getCandidateProctoringBaseline: () => request('/exams/proctoring/baseline'),
  verifyLiveFace: (body: {
    scheduleId: string;
    certificationId?: string;
    examLevel?: string;
    cameraPermissionGranted: boolean;
    faceDetected: boolean;
    peopleDetected: number;
    lightingOk: boolean;
    blurOk: boolean;
    centeredOk: boolean;
    liveDescriptor: number[];
    registeredDescriptor: number[];
    aiModelUsed?: string;
  }) => request('/exams/proctoring/verify-live-face', { method: 'POST', body: JSON.stringify(body) }),
  getVerificationStatus: (scheduleId: string, token?: string | null) => {
    const qs = token ? `?token=${encodeURIComponent(token)}` : '';
    return request(`/exams/proctoring/verification-status/${encodeURIComponent(scheduleId)}${qs}`, {
      cache: 'no-store',
    });
  },
  fetchRegisteredPhotoBlobUrl: async (): Promise<string | null> => {
    const tok = getAuthToken();
    const sid = getSessionId();
    const res = await fetch(`${API_BASE}/exams/proctoring/registered-photo?_t=${Date.now()}`, {
      headers: {
        ...(tok ? { Authorization: `Bearer ${tok}` } : {}),
        ...(sid ? { 'x-session-id': sid } : {}),
        'x-device-id': getOrCreateDeviceId(),
      },
    });
    if (!res.ok) return null;
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  },
  sendProctoringHeartbeat: (body: any) =>
    request('/exams/proctoring/heartbeat', { method: 'POST', body: JSON.stringify(body) }),
  reportDisplayAgentTelemetry: (body: any) =>
    request('/exams/proctoring/display-agent/report', { method: 'POST', body: JSON.stringify(body) }),
  saveIdentityVerification: (body: {
    attemptId?: string;
    scheduleId: string;
    examinationId?: string;
    candidatePhoto: string;
    idCardPhoto: string;
    registeredPhotoCompared?: boolean;
    matchScore?: number;
    faceDistance?: number | null;
    aiModelUsed?: string;
    peopleDetected?: number;
    isReverification?: boolean;
    verificationStatus?: string;
  }) => request('/exams/proctoring/identity-verification', { method: 'POST', body: JSON.stringify(body) }),
  exitExamSession: (body: { attemptId?: string; scheduleId?: string; answers?: Record<string, any>; answerValues?: Record<string, string> }) =>
    request('/exams/exit', { method: 'POST', body: JSON.stringify(body) }),
  reviewSessionAdmin: (body: { scheduleId?: string; attemptId?: string; eventId?: string; status: string; violationStatus?: string; notes?: string }) =>
    request('/exams/admin/review-session', { method: 'POST', body: JSON.stringify(body) }),

  // Certificates
  getMyCertificates: () => request(`/certificates/my?_t=${Date.now()}`, { cache: 'no-store' }),
  getPublicRegistry: () => request('/certificates/public-registry'),
  verifyCertificate: (certificateNo: string) =>
    request(`/certificates/verify/${encodeURIComponent(certificateNo)}?_t=${Date.now()}`, { cache: 'no-store' }),

  // Support
  createTicket: (body: { subject: string; category?: string; message: string; priority?: string }) =>
    request('/support/tickets', { method: 'POST', body: JSON.stringify(body) }),
  getMyTickets: () => request('/support/my-tickets'),
  contactSubmit: (body: { name: string; email: string; subject: string; message: string }) =>
    request('/support/contact', { method: 'POST', body: JSON.stringify(body) }),

  // Super Admin
  getAdminDashboard: (params?: Record<string, string>) => {
    const cleanParams: Record<string, string> = { _t: String(Date.now()) };
    if (params) {
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '' && v !== 'undefined') {
          cleanParams[k] = String(v);
        }
      });
    }
    const q = new URLSearchParams(cleanParams).toString();
    return request(`/admin/dashboard?${q}`, { cache: 'no-store' });
  },
  getAdminCandidates: (params?: any) => {
    const cleanParams: Record<string, string> = { _t: String(Date.now()) };
    if (params) {
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '' && v !== 'undefined') {
          cleanParams[k] = String(v);
        }
      });
    }
    const query = new URLSearchParams(cleanParams).toString();
    return request(`/admin/candidates?${query}`, { cache: 'no-store' });
  },
  getAdminCandidateDetails: (id: string) =>
    request(`/admin/candidates/${encodeURIComponent(id)}?_t=${Date.now()}`, { cache: 'no-store' }),
  // Admin Certification CRUD
  createCertification: (body: any) => request('/certifications', { method: 'POST', body: JSON.stringify(body) }),
  updateCertification: (id: string, body: any) => request(`/certifications/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteCertification: (id: string) => request(`/certifications/${id}`, { method: 'DELETE' }),
  toggleCertificationStatus: (id: string) => request(`/certifications/${id}/toggle-status`, { method: 'PATCH' }),
  archiveCertification: (id: string) => request(`/certifications/${id}/archive`, { method: 'PATCH' }),
  restoreCertification: (id: string) => request(`/certifications/${id}/restore`, { method: 'PATCH' }),
  generateCertificationCode: (params?: any) => {
    const q = params ? new URLSearchParams(params).toString() : '';
    return request(`/certifications/generate-code${q ? `?${q}` : ''}`);
  },

  // Domains Management CRUD
  getCertificationDomains: (params?: any) => {
    const q = params ? new URLSearchParams(params).toString() : '';
    return request(`/certifications/domains${q ? `?${q}` : ''}`);
  },
  createCertificationDomain: (body: any) => request('/certifications/domains', { method: 'POST', body: JSON.stringify(body) }),
  updateCertificationDomain: (id: string, body: any) => request(`/certifications/domains/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  toggleCertificationDomainStatus: (id: string) => request(`/certifications/domains/${id}/toggle-status`, { method: 'PATCH' }),
  deleteCertificationDomain: (id: string) => request(`/certifications/domains/${id}`, { method: 'DELETE' }),

  // Levels Management CRUD
  getCertificationLevels: (params?: any) => {
    const q = params ? new URLSearchParams(params).toString() : '';
    return request(`/certifications/levels${q ? `?${q}` : ''}`);
  },
  createCertificationLevel: (body: any) => request('/certifications/levels', { method: 'POST', body: JSON.stringify(body) }),
  updateCertificationLevel: (id: string, body: any) => request(`/certifications/levels/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  toggleCertificationLevelStatus: (id: string) => request(`/certifications/levels/${id}/toggle-status`, { method: 'PATCH' }),
  deleteCertificationLevel: (id: string) => request(`/certifications/levels/${id}`, { method: 'DELETE' }),

  // Pricing & Audit Logs
  getCertificationPricingConfig: () => request('/certifications/config'),
  updateCertificationPricingConfig: (body: any) => request('/certifications/config', { method: 'POST', body: JSON.stringify(body) }),
  getCertificationAuditLogs: () => request('/certifications/audit-logs'),

  // Admin Candidate CRUD
  createAdminCandidate: (body: any) => request('/admin/candidates', { method: 'POST', body: JSON.stringify(body) }),
  updateAdminCandidate: (id: string, body: any) => request(`/admin/candidates/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteAdminCandidate: (id: string) => request(`/admin/candidates/${id}`, { method: 'DELETE' }),
  deactivateAdminCandidate: (id: string) => request(`/admin/candidates/${id}/deactivate`, { method: 'POST' }),
  activateAdminCandidate: (id: string) => request(`/admin/candidates/${id}/activate`, { method: 'POST' }),
  revokeCandidateSessions: (id: string) => request(`/admin/candidates/${id}/revoke-sessions`, { method: 'POST' }),

  // Admin Exam & Questions CRUD
  createAdminExam: (body: any) => request('/exams/admin/exams', { method: 'POST', body: JSON.stringify(body) }),
  updateAdminExam: (id: string, body: any) => request(`/exams/admin/exams/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteAdminExam: (id: string) => request(`/exams/admin/exams/${id}`, { method: 'DELETE' }),
  getAdminQuestions: () => request('/exams/admin/questions'),
  createAdminQuestion: (body: any) => request('/exams/admin/questions', { method: 'POST', body: JSON.stringify(body) }),
  bulkImportQuestionsAdmin: (body: any) =>
    request('/exams/admin/questions/bulk-import', { method: 'POST', body: JSON.stringify(body) }),
  updateAdminQuestion: (id: string, body: any) => request(`/exams/admin/questions/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteAdminQuestion: (id: string) => request(`/exams/admin/questions/${id}`, { method: 'DELETE' }),
  bulkDeleteAdminQuestions: (ids: string[]) =>
    request('/exams/admin/questions/bulk-delete', { method: 'POST', body: JSON.stringify({ ids }) }),
  getAdminMonitoring: (filters?: { candidate?: string; examination?: string; violationType?: string; date?: string }) => {
    const params = new URLSearchParams();
    if (filters?.candidate) params.set('candidate', filters.candidate);
    if (filters?.examination) params.set('examination', filters.examination);
    if (filters?.violationType && filters.violationType !== 'All') params.set('violationType', filters.violationType);
    if (filters?.date) params.set('date', filters.date);
    const qs = params.toString();
    return request(`/exams/admin/monitoring${qs ? `?${qs}` : ''}`);
  },
  getAdminMonitoringSessionDetails: (attemptId: string) =>
    request(`/exams/admin/monitoring/${encodeURIComponent(attemptId)}`),
  getAdminResults: () => request('/exams/admin/results'),

  // Admin Finance & Payment CRUD
  getAdminPayments: () => request('/payments/admin/all'),
  createAdminPayment: (body: any) => request('/payments/admin/create', { method: 'POST', body: JSON.stringify(body) }),
  updateAdminPayment: (id: string, body: any) => request(`/payments/admin/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteAdminPayment: (id: string) => request(`/payments/admin/${id}`, { method: 'DELETE' }),
  processRefund: (body: { paymentId: string; amount?: number; reason?: string }) =>
    request('/payments/refund', { method: 'POST', body: JSON.stringify(body) }),

  // Admin Certificate CRUD
  getAdminCertificates: () => request('/certificates/admin/all'),
  getAdminVerificationStats: () => request('/certificates/admin/verification-stats'),
  issueCertificateAdmin: (body: any) => request('/certificates/admin/issue', { method: 'POST', body: JSON.stringify(body) }),
  updateAdminCertificate: (id: string, body: any) => request(`/certificates/admin/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteAdminCertificate: (id: string) => request(`/certificates/admin/${id}`, { method: 'DELETE' }),
  revokeCertificate: (id: string, reason?: string) =>
    request(`/certificates/admin/revoke/${id}`, { method: 'POST', body: JSON.stringify({ reason }) }),
  reinstateCertificate: (id: string) =>
    request(`/certificates/admin/reinstate/${id}`, { method: 'POST' }),
  suspendCertificate: (id: string, reason?: string) =>
    request(`/certificates/admin/suspend/${id}`, { method: 'POST', body: JSON.stringify({ reason }) }),
  approveCertificate: (id: string) =>
    request(`/certificates/admin/approve/${id}`, { method: 'POST' }),
  rejectCertificate: (id: string, reason?: string) =>
    request(`/certificates/admin/reject/${id}`, { method: 'POST', body: JSON.stringify({ reason }) }),
  reissueCertificate: (id: string, reason?: string) =>
    request(`/certificates/admin/reissue/${id}`, { method: 'POST', body: JSON.stringify({ reason }) }),
  regenerateQrCode: (id: string) =>
    request(`/certificates/admin/regenerate-qr/${id}`, { method: 'POST' }),

  // Admin Partner CRUD
  getAdminPartners: () => request('/admin/partners'),
  addAdminPartner: (body: any) => request('/admin/partners', { method: 'POST', body: JSON.stringify(body) }),
  updateAdminPartner: (id: string, body: any) => request(`/admin/partners/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteAdminPartner: (id: string) => request(`/admin/partners/${id}`, { method: 'DELETE' }),

  // Admin Membership CRUD
  getAdminMemberships: () => request('/admin/memberships'),
  addAdminMembership: (body: any) => request('/admin/memberships', { method: 'POST', body: JSON.stringify(body) }),
  updateAdminMembership: (id: string, body: any) => request(`/admin/memberships/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteAdminMembership: (id: string) => request(`/admin/memberships/${id}`, { method: 'DELETE' }),

  // Admin LMS Course CRUD
  getAdminLMS: () => request('/admin/lms-courses'),
  addAdminLMS: (body: any) => request('/admin/lms-courses', { method: 'POST', body: JSON.stringify(body) }),
  updateAdminLMS: (id: string, body: any) => request(`/admin/lms-courses/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteAdminLMS: (id: string) => request(`/admin/lms-courses/${id}`, { method: 'DELETE' }),

  // Admin Announcements CRUD
  getAdminAnnouncements: () => request('/admin/announcements'),
  createAdminAnnouncement: (body: any) => request('/admin/announcements', { method: 'POST', body: JSON.stringify(body) }),
  updateAdminAnnouncement: (id: string, body: any) => request(`/admin/announcements/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteAdminAnnouncement: (id: string) => request(`/admin/announcements/${id}`, { method: 'DELETE' }),

  getAdminAuditLogs: () => request('/admin/audit-logs'),
  getAdminSettings: () => request('/admin/settings'),
  updateAdminSettings: (data: any) =>
    request('/admin/settings', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  getAdminTickets: () => request('/support/admin/tickets'),
  replyAdminTicket: (id: string, body: { message: string; status?: string }) =>
    request(`/support/admin/tickets/${id}/reply`, { method: 'POST', body: JSON.stringify(body) }),

  // Reports & Analytics
  getReportsAnalytics: () => request('/admin/reports/analytics'),

  // Firebase Dynamic Cloud Integration
  getFirebaseStatus: () => request('/admin/firebase/status'),
  getFirebaseCollections: () => request('/admin/firebase/collections'),
  testFirebase: () => request('/admin/firebase/test', { method: 'POST' }),
  syncFirebase: () => request('/admin/firebase/sync', { method: 'POST' }),
  syncFirebaseCollection: (name: string) => request(`/admin/firebase/sync/${name}`, { method: 'POST' }),
  getFirebaseCollectionData: (name: string) => request(`/admin/firebase/collection-data/${name}`),
  updateFirebaseConfig: (config: any) => request('/admin/firebase/config', { method: 'POST', body: JSON.stringify(config) }),

  // Database-Backed Public CMS & Site Configuration
  getSiteConfig: () => request('/content/site-config'),
  getPricingPlans: () => request('/content/plans'),
  getCareers: () => request('/content/careers'),
  applyCareer: (body: {
    jobId?: string;
    jobTitle: string;
    fullName: string;
    email: string;
    phone?: string;
    portfolioUrl?: string;
    coverNote?: string;
  }) => request('/content/careers/apply', { method: 'POST', body: JSON.stringify(body) }),
  getEvents: () => request('/content/events'),
  registerEvent: (body: { eventId?: string; eventTitle: string; fullName: string; email: string; organization?: string }) =>
    request('/content/events/register', { method: 'POST', body: JSON.stringify(body) }),
  getBlogs: () => request('/content/blogs'),
  getResources: () => request('/content/resources'),
  getFaqs: () => request('/content/faqs'),
  getPublicPartners: () => request('/content/partners'),
  applyPartner: (body: {
    organizationName: string;
    contactName: string;
    email: string;
    country?: string;
    phone?: string;
    message?: string;
  }) => request('/content/partners/apply', { method: 'POST', body: JSON.stringify(body) }),
  getPublicLearning: () => request('/content/learning'),
};

