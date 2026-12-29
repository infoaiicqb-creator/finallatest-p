/**
 * Centralized Stale-While-Revalidate (SWR) caching engine for the AIICQB Candidate Portal.
 *
 * - Primary L1 Store: Fast in-memory Map keyed by candidate scope + module key.
 * - Secondary L2 Store: Candidate-scoped, field-sanitized sessionStorage persistence
 *   so browser refreshes still render non-sensitive UI state immediately without network wait.
 * - Security: Strips sensitive personal/payment/biometric fields before touching browser storage
 *   and clears all caches immediately on logout or session invalidation.
 */

export interface PortalCacheEntry<T = any> {
  data: T;
  updatedAt: number;
  staleTimeMs: number;
}

const SESSION_PREFIX = 'aiicqb_swr_v1::';
const DEFAULT_STALE_TIME_MS = 15000;
const SESSION_TTL_MS = 30 * 60 * 1000; // 30 minutes max browser-session retention

const SENSITIVE_STORAGE_KEYS = new Set([
  'password',
  'panNumber',
  'signature',
  'razorpaySignature',
  'token',
  'idToken',
  'firebaseCustomToken',
  'registeredPhoto',
  'candidatePhoto',
  'idCardPhoto',
  'baselineDescriptor',
]);

const memoryStore = new Map<string, PortalCacheEntry<any>>();
const inFlightRequests = new Map<string, Promise<any>>();
const cacheSubscribers = new Map<string, Set<() => void>>();
const syncStatusSubscribers = new Set<(syncing: boolean, activeCount: number) => void>();
let activeBackgroundCount = 0;

function makeKey(scope: string | undefined | null, key: string): string {
  const cleanScope = (scope || 'public').trim() || 'public';
  return `${cleanScope}::${key}`;
}

function sanitizeForSessionStorage(value: any, depth = 0): any {
  if (depth > 6 || value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeForSessionStorage(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_STORAGE_KEYS.has(k)) continue;
      if (typeof v === 'string' && v.startsWith('data:image/') && v.length > 2048) {
        // Avoid storing large base64 images/signatures in sessionStorage
        continue;
      }
      out[k] = sanitizeForSessionStorage(v, depth + 1);
    }
    return out;
  }
  return value;
}

function readFromSessionStorage<T>(compositeKey: string): PortalCacheEntry<T> | null {
  if (typeof window === 'undefined' || !window.sessionStorage) return null;
  try {
    const raw = window.sessionStorage.getItem(`${SESSION_PREFIX}${compositeKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PortalCacheEntry<T>;
    if (!parsed || typeof parsed !== 'object' || !('data' in parsed)) return null;
    if (Date.now() - Number(parsed.updatedAt || 0) > SESSION_TTL_MS) {
      window.sessionStorage.removeItem(`${SESSION_PREFIX}${compositeKey}`);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

const pendingStorageTimers = new Map<string, number>();

function writeToSessionStorage<T>(compositeKey: string, entry: PortalCacheEntry<T>): void {
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  const existingTimer = pendingStorageTimers.get(compositeKey);
  if (existingTimer) {
    window.clearTimeout(existingTimer);
  }
  const timerId = window.setTimeout(() => {
    pendingStorageTimers.delete(compositeKey);
    const persist = () => {
      try {
        const latest = memoryStore.get(compositeKey) || entry;
        const safeEntry: PortalCacheEntry<T> = {
          data: sanitizeForSessionStorage(latest.data),
          updatedAt: latest.updatedAt,
          staleTimeMs: latest.staleTimeMs,
        };
        window.sessionStorage.setItem(`${SESSION_PREFIX}${compositeKey}`, JSON.stringify(safeEntry));
      } catch {
        // Ignore quota exceeded errors cleanly; L1 memory cache remains active
      }
    };
    if ('requestIdleCallback' in window) {
      (window as any).requestIdleCallback(persist, { timeout: 600 });
    } else {
      persist();
    }
  }, 50);
  pendingStorageTimers.set(compositeKey, timerId);
}

function notifyKeySubscribers(compositeKey: string): void {
  const subs = cacheSubscribers.get(compositeKey);
  if (!subs) return;
  subs.forEach((cb) => {
    try {
      cb();
    } catch {}
  });
}

function notifySyncStatus(): void {
  const isSyncing = activeBackgroundCount > 0;
  syncStatusSubscribers.forEach((cb) => {
    try {
      cb(isSyncing, activeBackgroundCount);
    } catch {}
  });
}

export function trackBackgroundSync<T>(promise: Promise<T>): Promise<T> {
  activeBackgroundCount += 1;
  notifySyncStatus();
  return promise.finally(() => {
    activeBackgroundCount = Math.max(0, activeBackgroundCount - 1);
    notifySyncStatus();
  });
}

export function isPortalSyncActive(): boolean {
  return activeBackgroundCount > 0;
}

export function subscribePortalSyncStatus(
  listener: (syncing: boolean, activeCount: number) => void
): () => void {
  syncStatusSubscribers.add(listener);
  try {
    listener(activeBackgroundCount > 0, activeBackgroundCount);
  } catch {}
  return () => {
    syncStatusSubscribers.delete(listener);
  };
}

export function subscribePortalCache(
  scope: string | undefined | null,
  key: string,
  listener: () => void
): () => void {
  const compositeKey = makeKey(scope, key);
  let subs = cacheSubscribers.get(compositeKey);
  if (!subs) {
    subs = new Set();
    cacheSubscribers.set(compositeKey, subs);
  }
  subs.add(listener);
  return () => {
    subs?.delete(listener);
    if (subs && subs.size === 0) {
      cacheSubscribers.delete(compositeKey);
    }
  };
}

export function getPortalCacheEntry<T = any>(
  scope: string | undefined | null,
  key: string
): (PortalCacheEntry<T> & { isStale: boolean }) | null {
  const compositeKey = makeKey(scope, key);
  let entry = memoryStore.get(compositeKey) as PortalCacheEntry<T> | undefined;
  if (!entry) {
    const persisted = readFromSessionStorage<T>(compositeKey);
    if (persisted) {
      entry = persisted;
      memoryStore.set(compositeKey, persisted);
    }
  }
  if (!entry) return null;
  const age = Date.now() - entry.updatedAt;
  return {
    ...entry,
    isStale: age >= (entry.staleTimeMs || DEFAULT_STALE_TIME_MS),
  };
}

export function getPortalCache<T = any>(scope: string | undefined | null, key: string): T | null {
  const entry = getPortalCacheEntry<T>(scope, key);
  return entry ? entry.data : null;
}

export function setPortalCache<T = any>(
  scope: string | undefined | null,
  key: string,
  data: T,
  staleTimeMs: number = DEFAULT_STALE_TIME_MS
): void {
  const compositeKey = makeKey(scope, key);
  const entry: PortalCacheEntry<T> = {
    data,
    updatedAt: Date.now(),
    staleTimeMs,
  };
  memoryStore.set(compositeKey, entry);
  writeToSessionStorage(compositeKey, entry);
  notifyKeySubscribers(compositeKey);
}

/**
 * Stale-while-revalidate fetcher with deduplication:
 * - Deduplicates identical concurrent requests per scope::key
 * - Preserves existing cached snapshot if network fetch throws/fails
 */
export async function fetchPortalSWR<T = any>(
  scope: string | undefined | null,
  key: string,
  fetcher: () => Promise<T | null | undefined>,
  options?: { staleTimeMs?: number; force?: boolean; silent?: boolean }
): Promise<T | null> {
  const staleTimeMs = options?.staleTimeMs ?? DEFAULT_STALE_TIME_MS;
  const force = options?.force ?? false;
  const compositeKey = makeKey(scope, key);
  const existing = getPortalCacheEntry<T>(scope, key);

  if (existing && !force && !existing.isStale) {
    return existing.data;
  }

  const pending = inFlightRequests.get(compositeKey);
  if (pending) {
    return pending;
  }

  const run = (async () => {
    try {
      const fresh = await fetcher();
      if (fresh !== null && fresh !== undefined) {
        setPortalCache(scope, key, fresh, staleTimeMs);
        return fresh;
      }
      return existing ? existing.data : null;
    } catch {
      // Keep stale cached data intact during transient network failures
      return existing ? existing.data : null;
    } finally {
      inFlightRequests.delete(compositeKey);
    }
  })();

  inFlightRequests.set(compositeKey, run);
  return options?.silent === false ? run : trackBackgroundSync(run);
}

export function invalidatePortalCache(
  scope: string | undefined | null,
  keys?: string[],
  broadcast: boolean = true
): void {
  const cleanScope = (scope || 'public').trim() || 'public';
  if (Array.isArray(keys) && keys.length > 0) {
    for (const k of keys) {
      const ck = makeKey(cleanScope, k);
      const entry = memoryStore.get(ck);
      if (entry) {
        entry.updatedAt = 0; // Mark stale while keeping instant UI preview until revalidated
      }
      notifyKeySubscribers(ck);
    }
  } else {
    const prefix = `${cleanScope}::`;
    for (const [ck, entry] of memoryStore.entries()) {
      if (ck.startsWith(prefix)) {
        entry.updatedAt = 0;
        notifyKeySubscribers(ck);
      }
    }
  }

  if (broadcast && typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
    try {
      const bc = new BroadcastChannel('aicqb_portal_cache_sync');
      bc.postMessage({ scope: cleanScope, keys: keys || null, at: Date.now() });
      bc.close();
    } catch {}
  }
}

export function clearPortalDataCache(): void {
  memoryStore.clear();
  inFlightRequests.clear();
  if (typeof window !== 'undefined' && window.sessionStorage) {
    try {
      const toDelete: string[] = [];
      for (let i = 0; i < window.sessionStorage.length; i++) {
        const k = window.sessionStorage.key(i);
        if (k && k.startsWith(SESSION_PREFIX)) {
          toDelete.push(k);
        }
      }
      toDelete.forEach((k) => window.sessionStorage.removeItem(k));
    } catch {}
  }
}

let chunksPrefetched = false;

/**
 * Silently preloads lazy candidate tab bundles once the portal shell renders
 * so mobile bottom-nav & sidebar transitions never show Suspense delays.
 */
export function prefetchCandidatePortalChunks(): void {
  if (chunksPrefetched || typeof window === 'undefined') return;
  chunksPrefetched = true;
  const run = () => {
    Promise.allSettled([
      import('../pages/candidate/CandidateDashboard'),
      import('../pages/candidate/CandidateCertifications'),
      import('../pages/candidate/CandidateExams'),
      import('../pages/candidate/CandidateCertificates'),
      import('../pages/candidate/CandidateVerify'),
      import('../pages/candidate/CandidateProfile'),
      import('../pages/candidate/CandidatePayments'),
      import('../pages/candidate/CandidateSupport'),
      import('../pages/candidate/CandidateSettings'),
    ]).catch(() => {});
  };
  if ('requestIdleCallback' in window) {
    (window as any).requestIdleCallback(run, { timeout: 1200 });
  } else {
    setTimeout(run, 150);
  }
}
