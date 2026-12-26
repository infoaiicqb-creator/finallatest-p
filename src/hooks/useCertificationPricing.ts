import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../services/api';
import { Certification } from '../types';
import { useFirestoreRealtimeSync } from './useFirestoreRealtimeSync';
import { getPortalCache, setPortalCache } from '../utils/portalDataCache';

export interface CertificationPricingItem {
  id: string;
  examId: string;
  examCode: string;
  certificationId: string;
  certificationCode: string;
  name: string;
  domain: string;
  level: string;
  levelId: string;
  levelCode: string;
  price: number;
  priceINR: number;
  priceUSD: number;
  currency: string;
  taxPercentage: number;
  duration: number;
  durationMinutes: number;
  questionCount: number;
  passPercentage: number;
  status: string;
  levelStatus: string;
  updatedAt?: string | null;
}

interface UseCertificationPricingOptions {
  certificationId?: string;
  domain?: string;
  level?: string;
  search?: string;
  publicOnly?: boolean;
  adminView?: boolean;
  enabled?: boolean;
}

/**
 * Single centralized pricing hook shared by Web and Mobile UI views.
 * Seeds immediately from in-memory session cache for zero-spinner rendering and
 * silently synchronizes with GET /api/certifications/pricing on load, focus, SSE, and Firestore updates.
 */
export function useCertificationPricing(options: UseCertificationPricingOptions = {}) {
  const {
    certificationId,
    domain,
    level,
    search,
    publicOnly = true,
    adminView = false,
    enabled = true,
  } = options;

  const cacheKey = `pricing:${certificationId || ''}:${domain || 'All'}:${level || 'All'}:${search || ''}:${publicOnly ? 'pub' : 'all'}:${adminView ? 'adm' : 'usr'}`;
  const cachedInitial = getPortalCache<{ certifications: Certification[]; pricingItems: CertificationPricingItem[] }>('public', cacheKey)
    || (!certificationId && (!domain || domain === 'All') && !search
      ? getPortalCache<{ certifications: Certification[]; pricingItems: CertificationPricingItem[] }>('public', 'pricing_all')
      : null);

  const [certifications, setCertifications] = useState<Certification[]>(() => cachedInitial?.certifications || []);
  const [pricingItems, setPricingItems] = useState<CertificationPricingItem[]>(() => cachedInitial?.pricingItems || []);
  const [loading, setLoading] = useState<boolean>(() => Boolean(enabled && !cachedInitial));
  const [error, setError] = useState<string | null>(null);
  const seqRef = useRef(0);

  const reload = useCallback(async () => {
    if (!enabled) return;
    const seq = ++seqRef.current;
    try {
      setError(null);
      const res = await api.getCertificationPricing({
        ...(certificationId ? { certificationId } : {}),
        ...(domain && domain !== 'All' && domain !== 'All Categories' ? { domain } : {}),
        ...(level && level !== 'All' ? { level } : {}),
        ...(search ? { search } : {}),
        publicOnly: adminView ? 'false' : (publicOnly ? 'true' : 'false'),
        ...(adminView ? { adminView: 'true' } : {}),
      });
      if (seq !== seqRef.current) return;
      if (res?.success) {
        const nextCerts = Array.isArray(res.certifications) ? res.certifications : [];
        const nextItems = Array.isArray(res.items) ? res.items : [];
        setCertifications(nextCerts);
        setPricingItems(nextItems);
        setPortalCache('public', cacheKey, { certifications: nextCerts, pricingItems: nextItems });
        if (!certificationId && (!domain || domain === 'All') && !search && publicOnly && !adminView) {
          setPortalCache('public', 'pricing_all', { certifications: nextCerts, pricingItems: nextItems });
        }
      } else {
        setError(res?.message || 'Unable to load certification pricing from database.');
      }
    } catch (err: any) {
      if (seq !== seqRef.current) return;
      setError(err?.message || 'Unable to load certification pricing from database.');
    } finally {
      if (seq === seqRef.current) {
        setLoading(false);
      }
    }
  }, [enabled, cacheKey, certificationId, domain, level, search, publicOnly, adminView]);

  useEffect(() => {
    if (!enabled) return;
    reload();
  }, [enabled, reload]);

  useFirestoreRealtimeSync(
    ['certifications', 'examLevels', 'systemSettings'],
    () => {
      if (enabled) reload();
    },
    [enabled, reload],
    1000
  );

  return { certifications, pricingItems, loading, error, reload };
}
