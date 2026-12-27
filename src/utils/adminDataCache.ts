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

export function setAdminCache<T = any>(key: string, data: T): void {
  const fullKey = `${ADMIN_CACHE_PREFIX}${key}`;
  const envelope: CacheEnvelope<T> = { data, savedAt: Date.now() };
  memAdminCache.set(fullKey, envelope);
  try {
    const serialized = JSON.stringify(envelope);
    if (serialized.length <= 262_144) {
      sessionStorage.setItem(fullKey, serialized);
    }
  } catch {
    // Ignore sessionStorage quota issues
  }
}

export function invalidateAdminCache(prefix?: string): void {
  const needle = prefix ? `${ADMIN_CACHE_PREFIX}${prefix}` : ADMIN_CACHE_PREFIX;
  for (const k of Array.from(memAdminCache.keys())) {
    if (k.startsWith(needle)) {
      memAdminCache.delete(k);
    }
  }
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
}

let adminChunksPrefetched = false;

/**
 * Quietly preloads Admin Portal route bundles on idle so tab switching is instant with zero Suspense loaders.
 */
export function prefetchAdminPortalChunks(): void {
  if (adminChunksPrefetched || typeof window === 'undefined') return;
  adminChunksPrefetched = true;
  const run = () => {
    Promise.allSettled([
      import('../pages/admin/AdminDashboard'),
      import('../pages/admin/AdminCertifications'),
      import('../pages/admin/AdminExaminations'),
      import('../pages/admin/AdminCandidates'),
      import('../pages/admin/AdminCertificates'),
      import('../pages/admin/AdminVerification'),
      import('../pages/admin/AdminReports'),
      import('../pages/admin/AdminFinance'),
      import('../pages/admin/AdminSettings'),
    ]).catch(() => {});
    // Quietly warm core Admin endpoints in background so tab switching is instant
    import('../services/api').then(({ api, getAuthToken }) => {
      if (!getAuthToken()) return;
      Promise.allSettled([
        getAdminCache('admin_dashboard:all::') ? Promise.resolve() : api.getAdminDashboard({ dateFilter: 'all' }).then((res) => {
          if (res?.success && res.stats) setAdminCache('admin_dashboard:all::', res.stats);
        }),
        getAdminCache('admin_certifications:All:All:All::createdAt:desc') ? Promise.resolve() : api.getCertifications({ adminView: 'true', status: 'All', sortBy: 'createdAt', sortOrder: 'desc', search: '' }).then((res) => {
          if (res?.success && res.certifications) setAdminCache('admin_certifications:All:All:All::createdAt:desc', { certifications: res.certifications, stats: res.stats });
        }),
        getAdminCache('admin_candidates::All:All Domains:all') ? Promise.resolve() : api.getAdminCandidates({}).then((res) => {
          if (res?.success && Array.isArray(res.candidates)) setAdminCache('admin_candidates::All:All Domains:all', res.candidates);
        }),
        getAdminCache('admin_finance_payments') ? Promise.resolve() : api.getAdminPayments().then((res) => {
          if (res?.success) setAdminCache('admin_finance_payments', res);
        }),
      ]).catch(() => {});
    }).catch(() => {});
  };
  if ('requestIdleCallback' in window) {
    (window as any).requestIdleCallback(run, { timeout: 1200 });
  } else {
    setTimeout(run, 150);
  }
}
