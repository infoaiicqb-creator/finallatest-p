/**
 * Active-session in-memory snapshot store for instant zero-flicker mobile & tab navigation.
 * Strictly lives in RAM (never persisted to localStorage) and is cleared immediately on logout or session invalidation.
 */
const memoryStore = new Map<string, { data: any; updatedAt: number }>();

function makeKey(scope: string | undefined | null, key: string): string {
  const cleanScope = (scope || 'public').trim() || 'public';
  return `${cleanScope}::${key}`;
}

export function getPortalCache<T = any>(scope: string | undefined | null, key: string): T | null {
  const entry = memoryStore.get(makeKey(scope, key));
  return entry ? (entry.data as T) : null;
}

export function setPortalCache<T = any>(scope: string | undefined | null, key: string, data: T): void {
  memoryStore.set(makeKey(scope, key), { data, updatedAt: Date.now() });
}

export function clearPortalDataCache(): void {
  memoryStore.clear();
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
    ]).catch(() => {});
  };
  if ('requestIdleCallback' in window) {
    (window as any).requestIdleCallback(run, { timeout: 1200 });
  } else {
    setTimeout(run, 150);
  }
}
