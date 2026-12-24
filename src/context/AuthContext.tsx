import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import { User, CandidateProfile } from '../types';
import {
  api,
  setAuthToken,
  getAuthToken,
  getSessionId,
  setSessionId,
  getOrCreateDeviceId,
  getDeviceInfo,
  clearApiCache,
  registerTokenRefresher,
  setRememberMePreference,
  getRememberMe,
} from '../services/api';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  updateProfile,
  onAuthStateChanged,
  GoogleAuthProvider,
  signInWithPopup,
  setPersistence,
  browserLocalPersistence,
  browserSessionPersistence,
} from 'firebase/auth';
import { doc, setDoc, getDoc, updateDoc, onSnapshot, collection, query, where, limit, getDocs } from 'firebase/firestore';
import { auth, db } from '../config/firebase';

const resolveFirestoreIdentityByEmail = async (uid: string, cleanEmail: string) => {
  let foundUser: any = null;
  let foundCand: any = null;
  try {
    if (uid) {
      const [uDoc, cDoc] = await Promise.all([
        getDoc(doc(db, 'users', uid)).catch(() => null),
        getDoc(doc(db, 'candidates', uid)).catch(() => null),
      ]);
      if (uDoc?.exists()) foundUser = uDoc.data();
      if (cDoc?.exists()) foundCand = cDoc.data();
    }
    if (cleanEmail) {
      if (!foundUser) {
        const uSnap = await getDocs(query(collection(db, 'users'), where('email', '==', cleanEmail), limit(1))).catch(() => null);
        if (uSnap && !uSnap.empty) foundUser = uSnap.docs[0].data();
      }
      if (!foundCand) {
        const cSnap = await getDocs(query(collection(db, 'candidates'), where('email', '==', cleanEmail), limit(1))).catch(() => null);
        if (cSnap && !cSnap.empty) foundCand = cSnap.docs[0].data();
      }
    }
  } catch (_) {}
  return { userData: foundUser, candData: foundCand };
};

export interface SessionReplacedNotice {
  message: string;
  activeDevice?: string;
  reason?: 'session_replaced' | 'account_deactivated';
}

interface AuthContextType {
  user: User | null;
  candidate: CandidateProfile | null;
  loading: boolean;
  sessionReplacedNotice: SessionReplacedNotice | null;
  clearSessionReplacedNotice: () => void;
  login: (credentials: any) => Promise<any>;
  register: (data: any) => Promise<any>;
  googleLogin: (data?: any) => Promise<any>;
  logout: () => void;
  refreshUser: () => Promise<void>;
  updateCandidateState: (data: Partial<CandidateProfile>) => void;
}

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function decodeJwtPayload(token: string): any | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    return JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
  } catch (_) {
    return null;
  }
}

const createClientSessionId = () => `sess_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

const isRemoteSessionOtherDevice = (remoteData: any, myDeviceId: string): boolean => {
  if (!remoteData?.activeSessionId || !remoteData?.activeDeviceId) return false;
  if (remoteData.activeDeviceId === myDeviceId) return false;
  if (remoteData.activeSessionAt) {
    const age = Date.now() - new Date(remoteData.activeSessionAt).getTime();
    if (!Number.isNaN(age) && age > SESSION_TTL_MS) return false;
  }
  return true;
};

const withTimeout = <T,>(p: Promise<T>, ms: number, fallback: T): Promise<T> => {
  return Promise.race([
    p,
    new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms)),
  ]);
};

export const clearCandidateStorage = () => {
  try {
    const keysToRemove = [
      'aicqb_enrolled_cert_ids',
      'aicqb_completed_cert_ids',
      'aicqb_my_certs',
      'aicqb_my_schedules',
      'aicqb_my_enrollments',
      'aicqb_my_upcoming',
      'aicqb_my_completed',
      'aicqb_my_exams',
      'aicqb_my_all_exams',
      'aicqb_my_payments',
      'aicqb_exam_enrollments',
      'aicqb_all_certifications',
    ];
    keysToRemove.forEach((k) => localStorage.removeItem(k));
  } catch (_) { }
};

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const readStoredObject = <T extends Record<string, any>>(key: string): T | null => {
  try {
    const token = getAuthToken();
    if (!token) return null;
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as T;
    }
    localStorage.removeItem(key);
    return null;
  } catch (_) {
    try { localStorage.removeItem(key); } catch (_) { }
    return null;
  }
};

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(() => {
    const parsed = readStoredObject<User>('aicqb_user');
    return parsed && (parsed.email || parsed.id || (parsed as any).uid) ? parsed : null;
  });
  const [candidate, setCandidate] = useState<CandidateProfile | null>(() => {
    return readStoredObject<CandidateProfile>('aicqb_candidate');
  });
  const [loading, setLoading] = useState<boolean>(() => {
    // Wait until stored session or Firebase Auth initialization completes before allowing route guards to redirect
    if (getAuthToken() && !readStoredObject<User>('aicqb_user')) return true;
    return typeof (auth as any)?.authStateReady === 'function' && !readStoredObject<User>('aicqb_user');
  });
  const [sessionReplacedNotice, setSessionReplacedNotice] = useState<SessionReplacedNotice | null>(null);

  const isRefreshingRef = useRef(false);
  const isAuthenticatingRef = useRef(false);
  const sessionStartedAtRef = useRef<number>((() => {
    try {
      const saved = localStorage.getItem('aicqb_session_started_at');
      return saved ? Number(saved) || 0 : 0;
    } catch (_) {
      return 0;
    }
  })());

  const markSessionStarted = useCallback(() => {
    const now = Date.now();
    sessionStartedAtRef.current = now;
    try {
      localStorage.setItem('aicqb_session_started_at', String(now));
    } catch (_) { }
  }, []);

  const clearSessionReplacedNotice = useCallback(() => {
    setSessionReplacedNotice(null);
  }, []);

  const handleSessionReplacedLocally = useCallback(
    (
      activeDevice?: string,
      message?: string,
      reason: 'session_replaced' | 'account_deactivated' = 'session_replaced'
    ) => {
      sessionStartedAtRef.current = 0;
      setAuthToken(null);
      setSessionId(null);
      localStorage.removeItem('aicqb_user');
      localStorage.removeItem('aicqb_candidate');
      localStorage.removeItem('aicqb_session_started_at');
      clearCandidateStorage();
      clearApiCache();
      setUser(null);
      setCandidate(null);
      setLoading(false);
      auth.signOut().catch(() => { });
      const defaultMsg =
        reason === 'account_deactivated'
          ? 'Your AIICQB account has been deactivated or removed by the administrator. You have been logged out. Please contact the AIICQB support team for assistance.'
          : 'Your account has been logged in on another device. For security reasons, this session has been logged out.';
      setSessionReplacedNotice({
        message: message || defaultMsg,
        activeDevice: reason === 'session_replaced' ? (activeDevice || undefined) : undefined,
        reason,
      });
    },
    []
  );

  const performSilentTokenRefresh = useCallback(async (): Promise<string | null> => {
    const currentToken = getAuthToken();
    const remember = getRememberMe();

    // 1. Try silent backend JWT rotation first (works for both Express JWT and Firebase tokens)
    if (currentToken) {
      try {
        const refreshed = await api.refreshSession({ token: currentToken, rememberMe: remember });
        if (refreshed?.success && refreshed?.token) {
          setAuthToken(refreshed.token, remember);
          if (refreshed.sessionId) setSessionId(refreshed.sessionId);
          if (refreshed.user) {
            setUser(refreshed.user);
            localStorage.setItem('aicqb_user', JSON.stringify(refreshed.user));
          }
          if (refreshed.candidate) {
            setCandidate(refreshed.candidate);
            localStorage.setItem('aicqb_candidate', JSON.stringify(refreshed.candidate));
          }
          return refreshed.token;
        }
      } catch (_) { }
    }

    // 2. Fallback: force-refresh active Firebase user ID token and exchange for a 30-day backend JWT
    try {
      const fbUser = auth.currentUser;
      if (fbUser) {
        const freshFbToken = await fbUser.getIdToken(true);
        if (freshFbToken) {
          try {
            const synced = await api.syncFirebaseSession({
              idToken: freshFbToken,
              email: fbUser.email || '',
              fullName: fbUser.displayName || '',
              deviceId: getOrCreateDeviceId(),
              deviceInfo: getDeviceInfo(),
              rememberMe: remember,
              sessionId: getSessionId() || createClientSessionId(),
            });
            if (synced?.success && synced?.token) {
              setAuthToken(synced.token, remember);
              if (synced.sessionId) setSessionId(synced.sessionId);
              if (synced.user) {
                setUser(synced.user);
                localStorage.setItem('aicqb_user', JSON.stringify(synced.user));
              }
              if (synced.candidate) {
                setCandidate(synced.candidate);
                localStorage.setItem('aicqb_candidate', JSON.stringify(synced.candidate));
              }
              return synced.token;
            }
          } catch (_) { }
          setAuthToken(freshFbToken, remember);
          return freshFbToken;
        }
      }
    } catch (_) { }

    return null;
  }, []);

  const refreshUser = async (silent = true) => {
    if (isRefreshingRef.current || isAuthenticatingRef.current) return;
    isRefreshingRef.current = true;

    const token = getAuthToken();
    const tokenAtStart = token;
    const sessionAtStart = sessionStartedAtRef.current;
    if (!token) {
      setUser(null);
      setCandidate(null);
      setLoading(false);
      isRefreshingRef.current = false;
      return;
    }

    if (!silent && !user) {
      setLoading(true);
    }

    try {
      const data = await withTimeout(api.getMe(), 2500, null as any);
      if (isAuthenticatingRef.current || getAuthToken() !== tokenAtStart || sessionStartedAtRef.current !== sessionAtStart) {
        return;
      }
      if (data && data.success && data.user) {
        setUser(data.user);
        setCandidate(data.candidate || null);
        localStorage.setItem('aicqb_user', JSON.stringify(data.user));
        if (data.candidate) localStorage.setItem('aicqb_candidate', JSON.stringify(data.candidate));
        if (Array.isArray(data.examEnrollments)) {
          localStorage.setItem('aicqb_exam_enrollments', JSON.stringify(data.examEnrollments));
        }
        setLoading(false);
        return;
      }
    } catch (err: any) {
      if (isAuthenticatingRef.current || getAuthToken() !== tokenAtStart || sessionStartedAtRef.current !== sessionAtStart) {
        return;
      }
      if (err?.code === 'ACCOUNT_DEACTIVATED' || (err?.status === 403 && String(err?.message || '').toLowerCase().includes('deactivated'))) {
        handleSessionReplacedLocally(undefined, err.message, 'account_deactivated');
        return;
      }
      if (err?.code === 'SESSION_REPLACED') {
        handleSessionReplacedLocally(err?.activeDevice, err.message, 'session_replaced');
        return;
      }
      // If server explicitly returned 401 Unauthorized, clear credentials
      if (err?.status === 401 || err?.message?.includes('401') || err?.message?.includes('Unauthorized') || err?.message?.includes('Session expired')) {
        setAuthToken(null);
        setSessionId(null);
        localStorage.removeItem('aicqb_user');
        localStorage.removeItem('aicqb_candidate');
        setUser(null);
        setCandidate(null);
      } else {
        // Network timeout / offline: retain cached user to guarantee zero-flicker experience
        const cachedUser = localStorage.getItem('aicqb_user');
        const cachedCand = localStorage.getItem('aicqb_candidate');
        if (cachedUser) {
          try {
            setUser(JSON.parse(cachedUser));
            if (cachedCand) setCandidate(JSON.parse(cachedCand));
          } catch (_) { }
        }
      }
    } finally {
      setLoading(false);
      isRefreshingRef.current = false;
    }
  };

  useEffect(() => {
    let isMounted = true;

    registerTokenRefresher(performSilentTokenRefresh);

    // Proactively renew Firebase 1-hour tokens or JWTs nearing expiry so users never face repeated login prompts
    const maybeProactiveRefresh = () => {
      const currentToken = getAuthToken();
      if (!currentToken) return;
      const payload = decodeJwtPayload(currentToken);
      if (!payload) return;
      const isFbToken = Boolean(payload?.iss?.includes('securetoken.google.com') || payload?.firebase);
      const expMs = payload?.exp ? payload.exp * 1000 : 0;
      const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
      if (isFbToken || (expMs > 0 && expMs - Date.now() < sevenDaysMs)) {
        performSilentTokenRefresh().catch(() => { });
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible' && getAuthToken()) {
        maybeProactiveRefresh();
        refreshUser(true);
      }
    };

    const onPortalSync = () => {
      clearApiCache();
      if (getAuthToken()) {
        refreshUser(true);
      }
    };

    const onSessionInvalidated = (evt: any) => {
      const detail = evt?.detail || {};
      const reason: 'session_replaced' | 'account_deactivated' =
        detail.code === 'ACCOUNT_DEACTIVATED' ? 'account_deactivated' : 'session_replaced';
      handleSessionReplacedLocally(detail.activeDevice, detail.message, reason);
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('aicqb:exam-enrolled', onPortalSync);
    window.addEventListener('aicqb:exam-completed', onPortalSync);
    window.addEventListener('aicqb:session-invalidated', onSessionInvalidated);
    maybeProactiveRefresh();

    // Wait for Firebase Auth persistence restoration on mount before confirming unauthenticated state
    let initialRefreshFired = false;
    const initReadyPromise =
      typeof (auth as any).authStateReady === 'function'
        ? (auth as any).authStateReady().catch(() => {})
        : Promise.resolve();

    initReadyPromise.then(async () => {
      if (!isMounted || isAuthenticatingRef.current) return;
      const currentFbUser = auth.currentUser;
      const existingToken = getAuthToken();

      if (currentFbUser && existingToken) {
        try {
          const cachedUserRaw = localStorage.getItem('aicqb_user');
          const cachedUser = cachedUserRaw ? JSON.parse(cachedUserRaw) : null;
          const sameEmail =
            cachedUser?.email &&
            currentFbUser.email &&
            cachedUser.email.toLowerCase() === currentFbUser.email.toLowerCase();
          const parts = existingToken.split('.');
          let isFbToken = false;
          if (parts.length === 3) {
            const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
            isFbToken = Boolean(payload?.iss?.includes('securetoken.google.com') || payload?.firebase);
          }
          if (sameEmail && isFbToken) {
            const tok = await currentFbUser.getIdToken().catch(() => '');
            if (tok && isMounted && getAuthToken()) setAuthToken(tok);
          }
        } catch (_) { }
      } else if (currentFbUser && !existingToken && currentFbUser.email) {
        // Restore backend session automatically if Firebase Auth remained signed in across browser restart
        await performSilentTokenRefresh().catch(() => {});
      }

      if (isMounted && !getAuthToken() && !currentFbUser) {
        setLoading(false);
      }
    });

    // Subscribe to Firebase auth persistence across browser refreshes as primary Firebase listener
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (!isMounted || isAuthenticatingRef.current) return;
      if (fbUser) {
        const existingLocalToken = getAuthToken();
        if (existingLocalToken && initialRefreshFired) {
          refreshUser(true);
        } else if (!existingLocalToken && fbUser.email) {
          await performSilentTokenRefresh().catch(() => {});
          if (isMounted) setLoading(false);
        }
      } else {
        const localToken = getAuthToken();
        if (!localToken) {
          setUser(null);
          setCandidate(null);
          setLoading(false);
        }
      }
    });

    // Run a single silent validation in background if a token exists
    if (getAuthToken()) {
      refreshUser(true);
    }
    initialRefreshFired = true;

    // Periodic lightweight session validity check every 20 seconds when authenticated
    const sessionHeartbeatTimer = window.setInterval(() => {
      if (getAuthToken() && document.visibilityState === 'visible') {
        refreshUser(true);
      }
    }, 20000);

    return () => {
      isMounted = false;
      window.clearInterval(sessionHeartbeatTimer);
      registerTokenRefresher(null);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('aicqb:exam-enrolled', onPortalSync);
      window.removeEventListener('aicqb:exam-completed', onPortalSync);
      window.removeEventListener('aicqb:session-invalidated', onSessionInvalidated);
      unsubscribe();
    };
  }, [performSilentTokenRefresh, handleSessionReplacedLocally]);

  // Real-time Firestore listener for single-active-session enforcement & immediate admin deletion/deactivation logout
  useEffect(() => {
    const activeUid = user?.uid || user?.id;
    if (!activeUid || !getAuthToken()) return;

    const userDocRef = doc(db, 'users', String(activeUid));
    const deletedDocRef = doc(db, 'deletedAccounts', String(activeUid));

    let userDocSeenExisting = false;
    const unsubUser = onSnapshot(
      userDocRef,
      (snap) => {
        if (!getAuthToken() || isAuthenticatingRef.current) return;
        const sinceStartMs = Date.now() - (sessionStartedAtRef.current || 0);
        if (!snap.exists()) {
          // Only trigger immediate deletion logout when a previously observed user doc actually disappears
          if (userDocSeenExisting && sinceStartMs > 5000 && sessionStartedAtRef.current > 0) {
            handleSessionReplacedLocally(undefined, undefined, 'account_deactivated');
          }
          return;
        }
        userDocSeenExisting = true;
        const data = snap.data() as any;
        const stLower = String(data?.status || data?.accountStatus || '').toLowerCase();
        if (['deleted', 'suspended', 'deactivated', 'inactive', 'disabled'].includes(stLower)) {
          handleSessionReplacedLocally(undefined, undefined, 'account_deactivated');
          return;
        }

        // Single-device session check (allow 5s grace for own login Firestore write to propagate; ignore older or undated snapshots)
        const currentLocalSess = getSessionId();
        if (sinceStartMs > 5000 && currentLocalSess) {
          const remoteSessAtMs = data?.activeSessionAt ? new Date(data.activeSessionAt).getTime() : 0;
          const isNewerThanOwnLogin = remoteSessAtMs > 0 && remoteSessAtMs >= (sessionStartedAtRef.current || 0) - 2000;
          if (isNewerThanOwnLogin && data?.activeSessionId && data.activeSessionId !== currentLocalSess) {
            handleSessionReplacedLocally(
              data.activeDeviceInfo || 'Another Device',
              'Your account has been logged in on another device. For security reasons, this session has been logged out.',
              'session_replaced'
            );
          } else if (isNewerThanOwnLogin && data?.activeSessionId === null && data?.sessionRevokedAt) {
            handleSessionReplacedLocally(
              undefined,
              'Your session was revoked or logged out. For security reasons, please log in again.',
              'session_replaced'
            );
          }
        }
      },
      () => {}
    );

    const unsubDeleted = onSnapshot(
      deletedDocRef,
      (snap) => {
        if (!getAuthToken() || !snap.exists()) return;
        const dData = snap.data() as any;
        const delTs = dData?.deletedAt ? new Date(dData.deletedAt).getTime() : Date.now();
        if (!sessionStartedAtRef.current || delTs >= sessionStartedAtRef.current - 2000) {
          handleSessionReplacedLocally(undefined, undefined, 'account_deactivated');
        }
      },
      () => {}
    );

    return () => {
      unsubUser();
      unsubDeleted();
    };
  }, [user?.uid, user?.id, handleSessionReplacedLocally]);

  const loginWithFirebase = async (credentials: any, originalErr?: any) => {
    try {
      const email = credentials.email?.trim().toLowerCase();
      const deviceId = getOrCreateDeviceId();
      const deviceInfo = getDeviceInfo();
      const rememberMe = credentials.rememberMe !== false;
      setRememberMePreference(rememberMe);
      await setPersistence(auth, rememberMe ? browserLocalPersistence : browserSessionPersistence).catch(() => { });

      const userCredential = await signInWithEmailAndPassword(auth, email, credentials.password);
      const fbIdToken = await userCredential.user.getIdToken();
      const clientSessionId = createClientSessionId();
      const nowIso = new Date().toISOString();

      // Primary: sync Firebase login directly with backend DB for a long-lived 30-day session
      let lastSyncErr: any = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const synced = await api.syncFirebaseSession({
            idToken: fbIdToken,
            email,
            fullName: userCredential.user.displayName || '',
            deviceId,
            deviceInfo,
            rememberMe,
            forceLogoutOtherDevice: true,
            sessionId: clientSessionId,
          });
          if (synced && synced.success && synced.token) {
            const finalSessionId = synced.sessionId || clientSessionId;
            clearCandidateStorage();
            clearApiCache();
            markSessionStarted();
            setSessionReplacedNotice(null);
            setSessionId(finalSessionId);
            setAuthToken(synced.token);
            setUser(synced.user);
            setCandidate(synced.candidate || null);
            localStorage.setItem('aicqb_user', JSON.stringify(synced.user));
            if (synced.candidate) localStorage.setItem('aicqb_candidate', JSON.stringify(synced.candidate));
            return synced;
          }
        } catch (syncErr: any) {
          if (syncErr?.code === 'ACCOUNT_DEACTIVATED') {
            throw syncErr;
          }
          lastSyncErr = syncErr;
          console.warn(`[syncFirebaseSession attempt ${attempt + 1}]`, syncErr?.message);
        }
      }
      if (lastSyncErr && !navigator.onLine) {
        console.warn('[syncFirebaseSession] offline fallback to client Firestore session');
      }

      const cleanEmailLower = email.trim().toLowerCase();
      const { userData: resolvedUser, candData: resolvedCand } = await withTimeout(
        resolveFirestoreIdentityByEmail(userCredential.user.uid, cleanEmailLower),
        2500,
        { userData: null, candData: null }
      ).catch(() => ({ userData: null, candData: null }));
      let userData = resolvedUser;
      const candData = resolvedCand;

      if (!userData) {
        const cached = localStorage.getItem('aicqb_user');
        if (cached) {
          const parsed = JSON.parse(cached);
          if (parsed.email === email) userData = parsed;
        }
      }

      const sessionId = clientSessionId;

      const existingCandId = userData?.candidateId || candData?.candidateId || '';
      const finalUser: User = userData || {
        id: userCredential.user.uid,
        uid: userCredential.user.uid,
        email,
        fullName: userCredential.user.displayName || email.split('@')[0],
        role: 'Candidate',
        candidateId: existingCandId,
        status: 'Active',
        emailVerified: userCredential.user.emailVerified,
      };

      const finalCand: CandidateProfile = candData || {
        id: userCredential.user.uid,
        uid: userCredential.user.uid,
        candidateId: finalUser.candidateId || existingCandId,
        fullName: finalUser.fullName,
        email,
        phoneNumber: '',
        country: '',
        address: '',
        gender: '',
        dateOfBirth: '',
        aboutMe: '',
        profileCompletion: 0,
        emailVerified: userCredential.user.emailVerified,
        rewardPoints: 0,
        activeCertificationsCount: 0,
        upcomingExamsCount: 0,
        certificatesEarnedCount: 0,
        coursesInProgressCount: 0,
      };

      // Persist active single-device session in Firestore asynchronously (do not block login UI)
      setDoc(
        doc(db, 'users', userCredential.user.uid),
        {
          ...finalUser,
          activeSessionId: sessionId,
          activeDeviceId: deviceId,
          activeDeviceInfo: deviceInfo,
          activeSessionAt: nowIso,
          lastLoginAt: nowIso,
        },
        { merge: true }
      ).catch(() => { });

      clearCandidateStorage();
      clearApiCache();
      const token = await userCredential.user.getIdToken();
      markSessionStarted();
      setSessionReplacedNotice(null);
      setSessionId(sessionId);
      setAuthToken(token);
      setUser(finalUser);
      setCandidate(finalCand);
      localStorage.setItem('aicqb_user', JSON.stringify(finalUser));
      localStorage.setItem('aicqb_candidate', JSON.stringify(finalCand));

      return { success: true, token, sessionId, user: finalUser, candidate: finalCand };
    } catch (fbErr: any) {
      if (fbErr.code === 'auth/user-not-found' || fbErr.code === 'auth/wrong-password' || fbErr.code === 'auth/invalid-credential') {
        throw new Error('Invalid email or password. Please check your credentials.');
      }
      throw originalErr || fbErr;
    }
  };

  const login = async (credentials: any) => {
    const deviceId = getOrCreateDeviceId();
    const deviceInfo = getDeviceInfo();
    const rememberMe = credentials.rememberMe !== false;
    setRememberMePreference(rememberMe);
    const payload = {
      ...credentials,
      rememberMe,
      deviceId,
      deviceInfo,
      forceLogoutOtherDevice: true,
    };

    isAuthenticatingRef.current = true;
    try {
      const data = await api.login(payload);
      if (data.success && data.token) {
        const assignedSessionId = data.sessionId || createClientSessionId();
        // If Firebase Auth holds a different user's stale session, sign it out cleanly so tokens never collide
        if (
          auth.currentUser?.email &&
          data.user?.email &&
          auth.currentUser.email.toLowerCase() !== data.user.email.toLowerCase()
        ) {
          await auth.signOut().catch(() => { });
        }
        clearCandidateStorage();
        clearApiCache();
        markSessionStarted();
        setSessionReplacedNotice(null);
        setSessionId(assignedSessionId);
        setAuthToken(data.token);
        setUser(data.user);
        setCandidate(data.candidate);
        localStorage.setItem('aicqb_user', JSON.stringify(data.user));
        if (data.candidate) localStorage.setItem('aicqb_candidate', JSON.stringify(data.candidate));
        return data;
      }
      return data;
    } catch (apiErr: any) {
      if (apiErr?.code === 'ACCOUNT_DEACTIVATED') {
        throw apiErr;
      }
      console.warn('API login returned error, attempting Firebase Auth fallback:', apiErr);
      return await loginWithFirebase(payload, apiErr);
    } finally {
      isAuthenticatingRef.current = false;
    }
  };

  const registerWithFirebase = async (formData: any) => {
    const email = formData.email?.trim().toLowerCase();
    const password = formData.password;
    if (!email || !password) {
      throw new Error('Please provide email and password.');
    }

    // Step 1: Execute createUserWithEmailAndPassword in Firebase Authentication (Project: aiicqb)
    let userCredential;
    try {
      userCredential = await createUserWithEmailAndPassword(auth, email, password);
    } catch (fbErr: any) {
      console.error('[Firebase Auth] createUserWithEmailAndPassword error:', fbErr.code, fbErr.message);
      let humanMsg = fbErr.message || 'Registration failed.';
      if (fbErr.code === 'auth/email-already-in-use') {
        humanMsg = 'An account with this email address already exists. Please log in.';
      } else if (fbErr.code === 'auth/weak-password') {
        humanMsg = 'Password should be at least 6 characters.';
      } else if (fbErr.code === 'auth/invalid-email') {
        humanMsg = 'Please enter a valid email address.';
      } else if (fbErr.code === 'auth/operation-not-allowed') {
        humanMsg = 'Email/Password registration is not enabled in Firebase Authentication.';
      } else if (fbErr.code === 'auth/network-request-failed') {
        humanMsg = 'Network error connecting to Firebase servers. Please verify your connection.';
      }
      const customErr = new Error(humanMsg);
      (customErr as any).code = fbErr.code;
      throw customErr;
    }

    const firebaseUser = userCredential.user;
    const firebaseUid = firebaseUser.uid;

    // Step 2: Set user display name in Firebase Auth
    if (formData.fullName) {
      await updateProfile(firebaseUser, { displayName: formData.fullName.trim() }).catch((upErr) => {
        console.warn('[Firebase Auth] updateProfile warning:', upErr?.message);
      });
    }

    // Step 3: Resolve or obtain canonical unique Candidate ID from backend / Firestore
    const cleanRegEmail = email.trim().toLowerCase();
    const { userData: preUser, candData: preCand } = await withTimeout(
      resolveFirestoreIdentityByEmail(firebaseUid, cleanRegEmail),
      2000,
      { userData: null, candData: null }
    ).catch(() => ({ userData: null, candData: null }));
    const existingCanonicalCandId = preUser?.candidateId || preCand?.candidateId;

    const deviceId = getOrCreateDeviceId();
    const deviceInfo = getDeviceInfo();
    const initialSessionId = createClientSessionId();
    const nowIso = new Date().toISOString();
    const token = await firebaseUser.getIdToken();
    const formattedPhone = formData.phoneNumber ? `${formData.countryCode || '+91'} ${formData.phoneNumber.trim()}` : '';

    // Register with backend first so Firestore atomic counter and Firestore document writes succeed cleanly
    let regRes: any = null;
    try {
      regRes = await api.register({
        ...formData,
        uid: firebaseUid,
        id: firebaseUid,
        ...(existingCanonicalCandId ? { candidateId: existingCanonicalCandId } : {}),
        firebaseUid,
        deviceId,
        deviceInfo,
      });
    } catch (apiErr: any) {
      // Prevent orphaned Firebase Auth user if Firestore persistence failed cleanly
      await firebaseUser.delete().catch(() => { });
      throw new Error(apiErr?.message || 'Unable to complete registration in database. Please try again.');
    }

    if (!regRes || !regRes.success) {
      await firebaseUser.delete().catch(() => { });
      throw new Error(regRes?.message || 'Unable to save registration in Firestore. Please try again.');
    }

    const candidateId =
      regRes?.user?.candidateId ||
      existingCanonicalCandId ||
      '';

    const newUser: User = regRes?.user || {
      id: firebaseUid,
      uid: firebaseUid,
      email: cleanRegEmail,
      fullName: formData.fullName?.trim() || cleanRegEmail.split('@')[0],
      role: 'Candidate',
      candidateId,
      organization: formData.organization || formData.companyName || '',
      employeeId: formData.employeeId || '',
      phoneNumber: formattedPhone,
      status: 'Active',
      emailVerified: firebaseUser.emailVerified,
    };

    const newCand: CandidateProfile = regRes?.candidate || {
      id: firebaseUid,
      uid: firebaseUid,
      candidateId,
      fullName: newUser.fullName,
      email: cleanRegEmail,
      country: formData.country || '',
      phoneNumber: formattedPhone,
      address: '',
      gender: 'Not specified',
      dateOfBirth: '',
      aboutMe: '',
      profileCompletion: 0,
      emailVerified: firebaseUser.emailVerified,
      rewardPoints: 0,
      activeCertificationsCount: 0,
      upcomingExamsCount: 0,
      certificatesEarnedCount: 0,
      coursesInProgressCount: 0,
      organization: newUser.organization,
      employeeId: newUser.employeeId,
    };

    let finalSessionId = regRes?.sessionId || initialSessionId;
    await withTimeout(
      Promise.all([
        setDoc(doc(db, 'users', firebaseUid), {
          ...newUser,
          activeSessionId: finalSessionId,
          activeDeviceId: deviceId,
          activeDeviceInfo: deviceInfo,
          activeSessionAt: nowIso,
          createdAt: nowIso,
        }, { merge: true }),
        setDoc(doc(db, 'candidates', firebaseUid), {
          ...newCand,
          createdAt: nowIso,
        }, { merge: true }),
      ]),
      2500,
      null
    ).catch(() => null);
    const persistentToken = regRes?.token || token;

    // Step 6: Clear any previous candidate's cached portal data BEFORE establishing the new user session
    clearCandidateStorage();
    clearApiCache();
    setRememberMePreference(true);
    markSessionStarted();
    setSessionReplacedNotice(null);
    setSessionId(finalSessionId);
    setAuthToken(persistentToken, true);
    setUser(newUser);
    setCandidate(newCand);
    localStorage.setItem('aicqb_user', JSON.stringify(newUser));
    localStorage.setItem('aicqb_candidate', JSON.stringify(newCand));

    return { success: true, token: persistentToken, sessionId: finalSessionId, user: newUser, candidate: newCand, firebaseUid };
  };

  const register = async (formData: any) => {
    // Primary flow: execute directly via Firebase Authentication
    isAuthenticatingRef.current = true;
    try {
      return await registerWithFirebase(formData);
    } finally {
      isAuthenticatingRef.current = false;
    }
  };

  const googleLogin = async (googleData?: any) => {
    isAuthenticatingRef.current = true;
    try {
      const deviceId = getOrCreateDeviceId();
      const deviceInfo = getDeviceInfo();
      const rememberMe = googleData?.rememberMe !== false;
      const forceLogoutOtherDevice = true;
      setRememberMePreference(rememberMe);
      await setPersistence(auth, rememberMe ? browserLocalPersistence : browserSessionPersistence).catch(() => { });

      let dataPayload = googleData;
      let fbUser: any = null;
      let idToken: string = '';

      if (!dataPayload || !dataPayload.email) {
        // Step 1: Open Google's official account selection and authentication popup
        const provider = new GoogleAuthProvider();
        provider.setCustomParameters({ prompt: 'select_account' });
        const result = await signInWithPopup(auth, provider);
        fbUser = result.user;
        idToken = await fbUser.getIdToken();
        dataPayload = {
          email: fbUser.email?.toLowerCase().trim() || '',
          fullName: fbUser.displayName || fbUser.email?.split('@')[0] || '',
          photoUrl: fbUser.photoURL || '',
          idToken,
          firebaseUid: fbUser.uid,
          emailVerified: fbUser.emailVerified ?? true,
        };
      }

      const firebaseUid = dataPayload.firebaseUid || (auth.currentUser ? auth.currentUser.uid : '');
      const cleanEmail = (dataPayload.email || '').toLowerCase().trim();
      const fullName = dataPayload.fullName || cleanEmail.split('@')[0];
      const photoUrl = dataPayload.photoUrl || '';
      const emailVerified = dataPayload.emailVerified ?? true;

      if (!cleanEmail) {
        throw new Error('Google sign-in did not return a valid email address.');
      }

      // Step 2: Check backend single-device session first (authoritative)
      const clientSessionId = createClientSessionId();
      let backendData: any = null;
      try {
        backendData = await withTimeout(
          api.googleLogin({
            ...dataPayload,
            deviceId,
            deviceInfo,
            sessionId: clientSessionId,
            forceLogoutOtherDevice,
          }),
          15000,
          null as any
        );
      } catch (beErr: any) {
        if (beErr?.code === 'ACCOUNT_DEACTIVATED') {
          throw beErr;
        }
        console.warn('[API Sync] Backend google login notice:', beErr?.message);
      }

      const assignedSessionId = backendData?.sessionId || clientSessionId;
      const nowIso = new Date().toISOString();

      // Step 3: Fast path when backend already verified & returned the session (avoid blocking 10s on Firestore)
      let userProfile: User | null = null;
      let candidateProfile: CandidateProfile | null = null;

      if (backendData?.success && backendData?.token) {
        if (firebaseUid) {
          setDoc(
            doc(db, 'users', firebaseUid),
            {
              ...(backendData.user || {}),
              activeSessionId: assignedSessionId,
              activeDeviceId: deviceId,
              activeDeviceInfo: deviceInfo,
              activeSessionAt: nowIso,
              lastLoginAt: nowIso,
            },
            { merge: true }
          ).catch(() => { });
        }
      } else if (firebaseUid) {
        try {
          const { userData: matchedByEmailUser, candData: matchedByEmailCand } = await resolveFirestoreIdentityByEmail(firebaseUid, cleanEmail);
          const userDocRef = doc(db, 'users', firebaseUid);
          const existingData = matchedByEmailUser;

          if (existingData) {
            // Existing user by UID or Email: update last login & session while preserving canonical candidateId
            const preservedCandId = existingData.candidateId || matchedByEmailCand?.candidateId;
            const updatedFields = {
              ...(preservedCandId ? { candidateId: preservedCandId } : {}),
              lastLoginAt: nowIso,
              loginMethod: 'google',
              photoUrl: photoUrl || existingData.photoUrl || '',
              activeSessionId: assignedSessionId,
              activeDeviceId: deviceId,
              activeDeviceInfo: deviceInfo,
              activeSessionAt: nowIso,
            };
            await withTimeout(setDoc(userDocRef, { ...existingData, ...updatedFields, id: firebaseUid, uid: firebaseUid }, { merge: true }), 3000, null).catch(() => { });
            userProfile = {
              ...(existingData as any),
              ...updatedFields,
              id: firebaseUid,
              uid: firebaseUid,
            };
            candidateProfile = matchedByEmailCand || null;
          } else {
            // New user: prefer backend-assigned canonical AIICQB- candidateId (no random client fallback)
            const candidateId =
              backendData?.user?.candidateId ||
              matchedByEmailCand?.candidateId ||
              '';
            const newUser: any = {
              id: firebaseUid,
              uid: firebaseUid,
              email: cleanEmail,
              fullName,
              photoUrl,
              role: 'Candidate', // Default Candidate role strictly enforced
              candidateId,
              status: 'Active',
              emailVerified,
              loginMethod: 'google',
              activeSessionId: assignedSessionId,
              activeDeviceId: deviceId,
              activeDeviceInfo: deviceInfo,
              activeSessionAt: nowIso,
              createdAt: nowIso,
              lastLoginAt: nowIso,
            };

            const newCand: CandidateProfile = {
              id: firebaseUid,
              uid: firebaseUid,
              candidateId,
              fullName,
              email: cleanEmail,
              phoneNumber: '',
              country: '',
              address: '',
              gender: 'Not specified',
              dateOfBirth: '',
              aboutMe: '',
              photoUrl,
              profileCompletion: 0,
              emailVerified,
              rewardPoints: 0,
              activeCertificationsCount: 0,
              upcomingExamsCount: 0,
              certificatesEarnedCount: 0,
              coursesInProgressCount: 0,
              createdAt: nowIso,
              updatedAt: nowIso,
              lastLoginAt: nowIso,
            };

            await withTimeout(
              Promise.all([
                setDoc(userDocRef, newUser),
                setDoc(doc(db, 'candidates', firebaseUid), newCand),
              ]),
              5000,
              null
            ).catch((err) => console.warn('[Firestore] Google user creation warning:', err?.message));

            userProfile = newUser;
            candidateProfile = newCand;
          }

          if (!candidateProfile) {
            const candSnap = await withTimeout(getDoc(doc(db, 'candidates', firebaseUid)), 3000, null as any).catch(() => null);
            if (candSnap && candSnap.exists()) {
              candidateProfile = candSnap.data() as CandidateProfile;
            }
          }
        } catch (fsErr: any) {
          console.warn('[Firestore] Google auth synchronization note:', fsErr?.message);
        }
      }

      const finalToken = backendData?.token || idToken || (auth.currentUser ? await auth.currentUser.getIdToken().catch(() => '') : '');
      const finalUser: User = backendData?.user || userProfile || {
        id: firebaseUid,
        uid: firebaseUid,
        email: cleanEmail,
        fullName,
        photoUrl,
        role: 'Candidate',
        candidateId: candidateProfile?.candidateId || '',
        status: 'Active',
        emailVerified,
        loginMethod: 'google',
      };
      const finalCand: CandidateProfile = backendData?.candidate || candidateProfile || {
        id: firebaseUid,
        uid: firebaseUid,
        candidateId: finalUser.candidateId || '',
        fullName: finalUser.fullName,
        email: cleanEmail,
        photoUrl,
        phoneNumber: '',
        country: '',
        address: '',
        gender: 'Not specified',
        dateOfBirth: '',
        aboutMe: '',
        profileCompletion: 0,
        emailVerified,
        rewardPoints: 0,
        activeCertificationsCount: 0,
        upcomingExamsCount: 0,
        certificatesEarnedCount: 0,
        coursesInProgressCount: 0,
      };

      clearCandidateStorage();
      clearApiCache();
      markSessionStarted();
      setSessionReplacedNotice(null);
      setSessionId(assignedSessionId);
      if (finalToken) {
        setAuthToken(finalToken);
      }
      setUser(finalUser);
      setCandidate(finalCand);
      localStorage.setItem('aicqb_user', JSON.stringify(finalUser));
      localStorage.setItem('aicqb_candidate', JSON.stringify(finalCand));

      return {
        success: true,
        token: finalToken,
        sessionId: assignedSessionId,
        user: finalUser,
        candidate: finalCand,
      };
    } catch (apiErr: any) {
      console.warn('Google sign-in error:', apiErr);
      if (apiErr?.code === 'auth/popup-closed-by-user' || apiErr?.code === 'auth/cancelled-popup-request') {
        return { success: false, message: 'Google sign-in was cancelled.' };
      }
      if (apiErr?.code === 'auth/popup-blocked') {
        return { success: false, message: 'Google sign-in popup was blocked by browser. Please allow popups.' };
      }
      if (apiErr?.code === 'auth/network-request-failed') {
        return { success: false, message: 'Network connection error. Please check your internet connection.' };
      }
      if (apiErr?.code === 'auth/unauthorized-domain') {
        return { success: false, message: 'This domain is not authorized in Firebase Console for Google authentication.' };
      }
      return {
        success: false,
        message: apiErr?.message || 'Google authentication failed. Please try again.',
      };
    } finally {
      isAuthenticatingRef.current = false;
    }
  };

  const logout = () => {
    const currentUid = user?.uid || user?.id;
    const currentSessionId = getSessionId();
    const currentDeviceId = getOrCreateDeviceId();

    // Release active session on server & Firestore so user can seamlessly log in on another device
    if (getAuthToken()) {
      api.logout({ sessionId: currentSessionId, deviceId: currentDeviceId }).catch(() => { });
    }
    if (currentUid) {
      const userDocRef = doc(db, 'users', String(currentUid));
      getDoc(userDocRef)
        .then((snap) => {
          if (snap.exists()) {
            const data = snap.data() as any;
            if (!data.activeSessionId || data.activeSessionId === currentSessionId || data.activeDeviceId === currentDeviceId) {
              updateDoc(userDocRef, {
                activeSessionId: null,
                activeDeviceId: null,
                activeDeviceInfo: null,
                activeSessionAt: null,
                lastLogoutAt: new Date().toISOString(),
              }).catch(() => { });
            }
          }
        })
        .catch(() => { });
    }

    sessionStartedAtRef.current = 0;
    setSessionReplacedNotice(null);
    setAuthToken(null);
    setSessionId(null);
    setUser(null);
    setCandidate(null);
    localStorage.removeItem('aicqb_user');
    localStorage.removeItem('aicqb_candidate');
    localStorage.removeItem('aicqb_session_started_at');
    clearCandidateStorage();
    clearApiCache();
    auth.signOut().catch(() => { });
  };

  const updateCandidateState = (data: Partial<CandidateProfile>) => {
    const updated = { ...(candidate || ({} as CandidateProfile)), ...data } as CandidateProfile;
    setCandidate(updated);
    try { localStorage.setItem('aicqb_candidate', JSON.stringify(updated)); } catch (_) { }
    if (user && (data.fullName || data.phoneNumber)) {
      const updatedUser = {
        ...user,
        ...(data.fullName ? { fullName: data.fullName } : {}),
        ...(data.phoneNumber ? { phoneNumber: data.phoneNumber } : {}),
      };
      setUser(updatedUser);
      try { localStorage.setItem('aicqb_user', JSON.stringify(updatedUser)); } catch (_) { }
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        candidate,
        loading,
        sessionReplacedNotice,
        clearSessionReplacedNotice,
        login,
        register,
        googleLogin,
        logout,
        refreshUser,
        updateCandidateState,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

