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
    window.addEventListener('aicqb:certificate-earned', triggerSafe);
    document.addEventListener('visibilitychange', onVisibility);

    const unsubscribers: Array<() => void> = [];
    const effectiveUid = uid || auth.currentUser?.uid;

    if (effectiveUid && db) {
      for (const colName of ['examEnrollments', 'certificates']) {
        try {
          const q = query(
            collection(db, colName),
            where('candidateUid', '==', effectiveUid)
          );
          let isInitialEmit = true;
          const unsub = onSnapshot(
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
          unsubscribers.push(unsub);
        } catch (_) {}
      }
    }

    return () => {
      window.removeEventListener('focus', triggerSafe);
      window.removeEventListener('aicqb:certificate-earned', triggerSafe);
      document.removeEventListener('visibilitychange', onVisibility);
      for (const unsub of unsubscribers) {
        try { unsub(); } catch (_) {}
      }
    };
  }, [uid]);
}
