import { useEffect, useRef } from 'react';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import { auth, db } from '../config/firebase';
import { subscribeRealtimeCollections } from './useFirestoreRealtimeSync';

interface SharedUidListeners {
  callbacks: Set<() => void>;
  unsubs: Array<() => void>;
}

const sharedUidListeners = new Map<string, SharedUidListeners>();

function acquireSharedFirestoreListeners(effectiveUid: string, onEvent: () => void): () => void {
  let pool = sharedUidListeners.get(effectiveUid);
  if (!pool) {
    const callbacks = new Set<() => void>();
    const unsubs: Array<() => void> = [];
    const dispatchAll = () => {
      callbacks.forEach((cb) => {
        try { cb(); } catch {}
      });
    };

    if (db) {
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
              dispatchAll();
            },
            () => {
              // Silently ignore Firestore rule permission notice when local backend JWT auth is used without Firebase Auth session
            }
          );
          unsubs.push(unsub);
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
              dispatchAll();
            },
            () => {}
          );
          unsubs.push(unsub);
        } catch (_) {}
      }
    }

    pool = { callbacks, unsubs };
    sharedUidListeners.set(effectiveUid, pool);
  }

  pool.callbacks.add(onEvent);

  return () => {
    const entry = sharedUidListeners.get(effectiveUid);
    if (!entry) return;
    entry.callbacks.delete(onEvent);
    if (entry.callbacks.size === 0) {
      sharedUidListeners.delete(effectiveUid);
      for (const unsub of entry.unsubs) {
        try { unsub(); } catch (_) {}
      }
    }
  };
}

/**
 * Keeps Candidate Portal UI synchronized in real-time across mobile/desktop devices
 * via shared ref-counted Firebase Firestore onSnapshot listeners, BroadcastChannel cross-tab sync,
 * and visibilitychange re-validation.
 */
export function useExamEnrollmentSync(onSync: () => void, uid?: string | null) {
  const onSyncRef = useRef(onSync);
  onSyncRef.current = onSync;

  useEffect(() => {
    let lastTriggerAt = 0;
    const triggerSafe = () => {
      const now = Date.now();
      if (now - lastTriggerAt < 4000) return;
      lastTriggerAt = now;
      onSyncRef.current();
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        triggerSafe();
      }
    };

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

    const effectiveUid = uid || auth.currentUser?.uid;
    const releaseShared = effectiveUid ? acquireSharedFirestoreListeners(effectiveUid, triggerSafe) : null;

    return () => {
      unsubscribeStream();
      window.removeEventListener('aicqb:certificate-earned', triggerSafe);
      window.removeEventListener('aicqb:data-synced', triggerSafe);
      document.removeEventListener('visibilitychange', onVisibility);
      if (bc) {
        try { bc.close(); } catch (_) {}
      }
      if (releaseShared) releaseShared();
    };
  }, [uid]);
}
