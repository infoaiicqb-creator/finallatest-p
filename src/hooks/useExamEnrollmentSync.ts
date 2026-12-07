import { useEffect, useRef } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { auth, db } from '../config/firebase';

/**
 * Keeps Candidate Portal UI synchronized in real-time across mobile/desktop devices
 * via Firebase Firestore onSnapshot listener plus window focus/visibilitychange re-validation.
 */
export function useExamEnrollmentSync(onSync: () => void, uid?: string | null) {
  const onSyncRef = useRef(onSync);
  onSyncRef.current = onSync;

  useEffect(() => {
    let lastTriggerAt = 0;
    const triggerSafe = () => {
      const now = Date.now();
      if (now - lastTriggerAt < 1800) return;
      lastTriggerAt = now;
      onSyncRef.current();
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        triggerSafe();
      }
    };

    window.addEventListener('focus', triggerSafe);
    document.addEventListener('visibilitychange', onVisibility);

    let unsubscribeSnapshot: (() => void) | null = null;
    const effectiveUid = uid || auth.currentUser?.uid;

    if (effectiveUid && db) {
      try {
        const q = query(
          collection(db, 'examEnrollments'),
          where('candidateUid', '==', effectiveUid)
        );
        let isInitialEmit = true;
        unsubscribeSnapshot = onSnapshot(
          q,
          () => {
            if (isInitialEmit) {
              isInitialEmit = false;
              return;
            }
            triggerSafe();
          },
          () => {
            // Silently ignore Firestore rule permission notice when local backend JWT auth is used without Firebase Auth session
          }
        );
      } catch (_) {}
    }

    return () => {
      window.removeEventListener('focus', triggerSafe);
      document.removeEventListener('visibilitychange', onVisibility);
      if (unsubscribeSnapshot) {
        try { unsubscribeSnapshot(); } catch (_) {}
      }
    };
  }, [uid]);
}
