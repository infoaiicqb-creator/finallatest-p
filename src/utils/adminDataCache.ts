const ADMIN_CACHE_PREFIX = 'aicqb_adm_cache_v1_';
const DEFAULT_MAX_AGE_MS = 180_000;

interface CacheEnvelope<T> {
  data: T;
  savedAt: number;
}

const memAdminCache = new Map<string, CacheEnvelope<any>>();

export function getAdminCache<T = any>(key: string, maxAgeMs: number = DEFAULT_MAX_AGE_MS): T | null {
  const fullKey = `${ADMIN_CACHE_PREFIX}${key}`;
  const now = Date.now();

  const mem = memAdminCache.get(fullKey);
  if (mem && now - mem.savedAt <= maxAgeMs) {
    return mem.data as T;
  }

  try {
    const raw = sessionStorage.getItem(fullKey);
    if (!raw) return null;
    const parsed: CacheEnvelope<T> = JSON.parse(raw);
    if (!parsed || typeof parsed.savedAt !== 'number') return null;
    if (now - parsed.savedAt > maxAgeMs) {
      sessionStorage.removeItem(fullKey);
      return null;
    }
    memAdminCache.set(fullKey, parsed);
    return parsed.data;
  } catch {
    return null;
  }
}

const pendingAdminWriteTimers = new Map<string, number>();

export function setAdminCache<T = any>(key: string, data: T): void {
  const fullKey = `${ADMIN_CACHE_PREFIX}${key}`;
  const envelope: CacheEnvelope<T> = { data, savedAt: Date.now() };
  memAdminCache.set(fullKey, envelope);
  if (typeof window === 'undefined') return;
  const prevTimer = pendingAdminWriteTimers.get(fullKey);
  if (prevTimer) window.clearTimeout(prevTimer);
  const tid = window.setTimeout(() => {
    pendingAdminWriteTimers.delete(fullKey);
    const persist = () => {
      try {
        const latest = memAdminCache.get(fullKey) || envelope;
        const serialized = JSON.stringify(latest);
        if (serialized.length <= 262_144) {
          sessionStorage.setItem(fullKey, serialized);
        }
      } catch {
        // Ignore sessionStorage quota issues
      }
    };
    if ('requestIdleCallback' in window) {
      (window as any).requestIdleCallback(persist, { timeout: 600 });
    } else {
      persist();
    }
  }, 60);
  pendingAdminWriteTimers.set(fullKey, tid);
}

export function invalidateAdminCache(prefix?: string): void {
  const needle = prefix ? `${ADMIN_CACHE_PREFIX}${prefix}` : ADMIN_CACHE_PREFIX;
  if (memAdminCache.size === 0 && !prefix) return;
  for (const k of Array.from(memAdminCache.keys())) {
    if (k.startsWith(needle)) {
      memAdminCache.delete(k);
    }
  }
  if (typeof window === 'undefined') return;
  window.setTimeout(() => {
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < sessionStorage.length; i++) {
        const k = sessionStorage.key(i);
        if (k && k.startsWith(needle)) keysToRemove.push(k);
      }
      for (const k of keysToRemove) {
        sessionStorage.removeItem(k);
      }
    } catch {
      // Ignore
    }
  }, 0);
}

let adminChunksPrefetched = false;

/**
 * Lightly warms only core Dashboard data when idle; route chunks load on hover/navigation
 * to keep main-thread interaction INP low.
 */
export function prefetchAdminPortalChunks(): void {
  if (adminChunksPrefetched || typeof window === 'undefined') return;
  adminChunksPrefetched = true;
  const run = () => {
    import('../services/api').then(({ api, getAuthToken }) => {
      if (!getAuthToken()) return;
      if (!getAdminCache('admin_dashboard:all::')) {
        api.getAdminDashboard({ dateFilter: 'all' }).then((res) => {
          if (res?.success && res.stats) setAdminCache('admin_dashboard:all::', res.stats);
        }).catch(() => {});
      }
    }).catch(() => {});
  };
  if ('requestIdleCallback' in window) {
    (window as any).requestIdleCallback(run, { timeout: 1500 });
  } else {
    setTimeout(run, 400);
  }
}
