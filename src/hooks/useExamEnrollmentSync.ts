import { useEffect, useRef } from 'react';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import { auth, db } from '../config/firebase';
import { subscribeRealtimeCollections } from './useFirestoreRealtimeSync';

/**
 * Keeps Candidate Portal UI synchronized in real-time across mobile/desktop devices
 * via Firebase Firestore onSnapshot listeners, BroadcastChannel cross-tab sync,
 * and window focus/visibilitychange re-validation.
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
    window.addEventListener('aicqb:data-synced', triggerSafe);
    document.addEventListener('visibilitychange', onVisibility);

    const unsubscribeStream = subscribeRealtimeCollections(
      ['examEnrollments', 'enrollments', 'certificates', 'payments', 'examSchedules', 'examAttempts', 'results', 'certifications', 'examLevels', 'candidates', 'users'],
      triggerSafe
    );

    let bc: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        bc = new BroadcastChannel('aicqb_realtime_sync');
        bc.onmessage = () => triggerSafe();
      }
    } catch (_) {}

    const unsubscribers: Array<() => void> = [];
    const effectiveUid = uid || auth.currentUser?.uid;

    if (effectiveUid && db) {
      for (const colName of ['examEnrollments', 'certificates', 'payments', 'examSchedules']) {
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

      for (const catalogCol of ['certifications', 'examLevels']) {
        try {
          const q = query(collection(db, catalogCol), limit(50));
          let isInitial = true;
          const unsub = onSnapshot(
            q,
            () => {
              if (isInitial) {
                isInitial = false;
                return;
              }
              triggerSafe();
            },
            () => {}
          );
          unsubscribers.push(unsub);
        } catch (_) {}
      }
    }

    return () => {
      unsubscribeStream();
      window.removeEventListener('focus', triggerSafe);
      window.removeEventListener('aicqb:certificate-earned', triggerSafe);
      window.removeEventListener('aicqb:data-synced', triggerSafe);
      document.removeEventListener('visibilitychange', onVisibility);
      if (bc) {
        try { bc.close(); } catch (_) {}
      }
      for (const unsub of unsubscribers) {
        try { unsub(); } catch (_) {}
      }
    };
  }, [uid]);
}
