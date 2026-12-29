import { useEffect, useRef } from 'react';
import { invalidateAdminCache } from '../utils/adminDataCache';

const SYNC_CHANNEL_NAME = 'aicqb_realtime_sync';
const SYNC_EVENT_NAME = 'aicqb:data-synced';

interface SubscriberEntry {
  collections: Set<string>;
  notify: (changedCollections: string[]) => void;
}

const subscribers = new Set<SubscriberEntry>();
const knownVersions: Record<string, number> = {};
let sharedEventSource: EventSource | null = null;
let sharedPollTimer: number | null = null;
let sharedReconnectTimer: number | null = null;
let versionsInitialized = false;

function dispatchToSubscribers(changedCols: string[]) {
  if (changedCols.length === 0) return;
  for (const sub of Array.from(subscribers)) {
    if (sub.collections.size === 0 || changedCols.some((c) => sub.collections.has(c))) {
      try {
        sub.notify(changedCols);
      } catch (_) {}
    }
  }
}

async function pollRemoteVersions() {
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
  if (subscribers.size === 0) return;
  // Skip redundant polling whenever SSE stream is actively open and connected
  if (sharedEventSource && typeof EventSource !== 'undefined' && sharedEventSource.readyState === EventSource.OPEN) {
    return;
  }
  try {
    const res = await fetch(`/api/realtime/versions?_t=${Date.now()}`, {
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return;
    const data = await res.json().catch(() => null);
    const remote = data?.versions;
    if (!remote || typeof remote !== 'object') return;

    const changedCols: string[] = [];
    for (const [col, verRaw] of Object.entries(remote)) {
      const ver = Number(verRaw || 0);
      const prev = Number(knownVersions[col] || 0);
      if (versionsInitialized && ver > prev) {
        changedCols.push(col);
      }
      if (ver > prev) {
        knownVersions[col] = ver;
      }
    }
    versionsInitialized = true;
    dispatchToSubscribers(changedCols);
  } catch (_) {}
}

function ensureSharedTransport() {
  if (typeof window === 'undefined' || subscribers.size === 0) return;

  if (!sharedEventSource && typeof EventSource !== 'undefined') {
    try {
      const es = new EventSource('/api/realtime/stream');
      sharedEventSource = es;

      es.addEventListener('connected', (evt: MessageEvent) => {
        try {
          const parsed = JSON.parse(evt.data || '{}');
          const vers = parsed?.versions;
          if (vers && typeof vers === 'object') {
            for (const [col, verRaw] of Object.entries(vers)) {
              const ver = Number(verRaw || 0);
              const prev = Number(knownVersions[col] || 0);
              if (versionsInitialized && ver > prev) {
                dispatchToSubscribers([col]);
              }
              if (ver > prev) knownVersions[col] = ver;
            }
            versionsInitialized = true;
          }
        } catch (_) {}
      });

      es.addEventListener('change', (evt: MessageEvent) => {
        try {
          const parsed = JSON.parse(evt.data || '{}');
          const col = String(parsed?.collection || '');
          const ver = Number(parsed?.version || 0);
          if (!col) return;
          const prev = Number(knownVersions[col] || 0);
          if (ver > prev) {
            knownVersions[col] = ver;
          }
          dispatchToSubscribers([col]);
        } catch (_) {}
      });

      es.onerror = () => {
        if (sharedEventSource) {
          try { sharedEventSource.close(); } catch (_) {}
          sharedEventSource = null;
        }
        if (!sharedReconnectTimer && subscribers.size > 0) {
          sharedReconnectTimer = window.setTimeout(() => {
            sharedReconnectTimer = null;
            ensureSharedTransport();
          }, 5000);
        }
      };
    } catch (_) {}
  }

  if (!sharedPollTimer) {
    sharedPollTimer = window.setInterval(pollRemoteVersions, 12000);
  }
}

function teardownSharedTransportIfUnused() {
  if (subscribers.size > 0) return;
  if (sharedEventSource) {
    try { sharedEventSource.close(); } catch (_) {}
    sharedEventSource = null;
  }
  if (sharedPollTimer) {
    clearInterval(sharedPollTimer);
    sharedPollTimer = null;
  }
  if (sharedReconnectTimer) {
    clearTimeout(sharedReconnectTimer);
    sharedReconnectTimer = null;
  }
}

export function subscribeRealtimeCollections(
  collections: string[],
  onChange: () => void
): () => void {
  const entry: SubscriberEntry = {
    collections: new Set(collections),
    notify: () => onChange(),
  };
  subscribers.add(entry);
  ensureSharedTransport();
  return () => {
    subscribers.delete(entry);
    teardownSharedTransportIfUnused();
  };
}

export function broadcastDataSync(hint: string = 'all') {
  try {
    invalidateAdminCache();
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
 * Keeps Admin & Candidate screens synchronized with Backend Database & Firestore in real time.
 * Uses ONE shared Server-Sent Events (SSE) stream (with fallback version check when SSE disconnects),
 * BroadcastChannel, and DOM sync events — avoiding per-page Firestore collection snapshot storms.
 */
export function useFirestoreRealtimeSync(
  collections: string[],
  onSync: () => void,
  deps: any[] = [],
  minIntervalMs = 2000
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
      if (typeof window !== 'undefined' && window.location.pathname.startsWith('/admin')) {
        invalidateAdminCache();
      }
      onSyncRef.current();
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        pollRemoteVersions();
      }
    };

    window.addEventListener(SYNC_EVENT_NAME, triggerSafe);
    document.addEventListener('visibilitychange', onVisibility);

    const unsubscribeStream = subscribeRealtimeCollections(collections, triggerSafe);

    let bc: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        bc = new BroadcastChannel(SYNC_CHANNEL_NAME);
        bc.onmessage = () => triggerSafe();
      }
    } catch (_) {}

    return () => {
      unsubscribeStream();
      window.removeEventListener(SYNC_EVENT_NAME, triggerSafe);
      document.removeEventListener('visibilitychange', onVisibility);
      if (bc) {
        try { bc.close(); } catch (_) {}
      }
    };
  }, [collectionsKey, minIntervalMs, ...deps]);
}
