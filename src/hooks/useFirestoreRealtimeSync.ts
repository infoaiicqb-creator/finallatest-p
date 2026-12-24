import { useEffect, useRef } from 'react';
import { collection, limit, onSnapshot, query } from 'firebase/firestore';
import { auth, db } from '../config/firebase';

const SYNC_CHANNEL_NAME = 'aicqb_realtime_sync';
const SYNC_EVENT_NAME = 'aicqb:data-synced';

export function broadcastDataSync(hint: string = 'all') {
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(SYNC_EVENT_NAME, { detail: { hint, at: Date.now() } }));
    }
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(SYNC_CHANNEL_NAME);
      ch.postMessage({ hint, at: Date.now() });
      ch.close();
    }
  } catch (_) {}
}

/**
 * Keeps Admin & Candidate screens synchronized with Firebase Firestore in real time.
 * Uses Firestore onSnapshot when a Firebase Auth session is active, plus BroadcastChannel,
 * custom DOM mutation events, and window focus/visibility refresh triggers.
 */
export function useFirestoreRealtimeSync(
  collections: string[],
  onSync: () => void,
  deps: any[] = [],
  minIntervalMs = 1500
) {
  const onSyncRef = useRef(onSync);
  onSyncRef.current = onSync;

  const collectionsKey = collections.join('|');

  useEffect(() => {
    let lastRunAt = 0;
    const triggerSafe = () => {
      const now = Date.now();
      if (now - lastRunAt < minIntervalMs) return;
      lastRunAt = now;
      onSyncRef.current();
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        triggerSafe();
      }
    };

    window.addEventListener('focus', triggerSafe);
    window.addEventListener(SYNC_EVENT_NAME, triggerSafe);
    document.addEventListener('visibilitychange', onVisibility);

    let bc: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        bc = new BroadcastChannel(SYNC_CHANNEL_NAME);
        bc.onmessage = () => triggerSafe();
      }
    } catch (_) {}

    const unsubscribers: Array<() => void> = [];
    if (auth.currentUser && db) {
      for (const colName of collections) {
        try {
          const q = query(collection(db, colName), limit(100));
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
            () => {
              // Ignore listener permission notices if admin uses backend JWT without Firebase client session
            }
          );
          unsubscribers.push(unsub);
        } catch (_) {}
      }
    }

    return () => {
      window.removeEventListener('focus', triggerSafe);
      window.removeEventListener(SYNC_EVENT_NAME, triggerSafe);
      document.removeEventListener('visibilitychange', onVisibility);
      if (bc) {
        try { bc.close(); } catch (_) {}
      }
      for (const unsub of unsubscribers) {
        try { unsub(); } catch (_) {}
      }
    };
  }, [collectionsKey, minIntervalMs, ...deps]);
}
