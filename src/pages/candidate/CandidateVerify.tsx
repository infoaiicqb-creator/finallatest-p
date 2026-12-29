import React, { useState, useEffect, useRef, Suspense, lazy } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../services/api';
const CertificateModal = lazy(() =>
  import('../../components/CertificateModal').then((m) => ({ default: m.CertificateModal }))
);
import { getPortalCache, setPortalCache, trackBackgroundSync } from '../../utils/portalDataCache';
import {
  ShieldCheck,
  Search,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Award,
  Loader2,
  User,
  QrCode,
  CalendarCheck,
  CreditCard,
  Copy,
  Check,
  Download,
  History,
  X,
  Upload,
  Fingerprint,
  Sparkles,
  ExternalLink,
  Zap,
  Globe,
  Layers,
} from 'lucide-react';

interface RecentVerification {
  id: string;
  label: string;
  status: string;
  isValid: boolean;
  timestamp: string;
}

const RECENT_STORAGE_KEY = 'aiicqb_recent_verifications';

function extractVerificationId(raw: string): string {
  let clean = (raw || '').trim();
  if (!clean) return '';
  if (clean.includes('id=')) {
    const match = clean.match(/[?&]id=([^&]+)/) || clean.match(/id=([^&]+)/);
    if (match) {
      try {
        clean = decodeURIComponent(match[1]).trim();
      } catch {
        clean = match[1].trim();
      }
    }
  }
  if (clean.startsWith('http://') || clean.startsWith('https://')) {
    try {
      const url = new URL(clean);
      const qId = url.searchParams.get('id');
      if (qId) {
        clean = qId.trim();
      } else {
        const parts = url.pathname.split('/').filter(Boolean);
        if (parts.length > 0) clean = decodeURIComponent(parts[parts.length - 1]).trim();
      }
    } catch {
      // keep raw string
    }
  }
  return clean;
}

function isCandidateIdPattern(val: string): boolean {
  const upper = (val || '').trim().toUpperCase();
  if (!upper) return false;
  if (/^AI?CQB-\d{4,}$/.test(upper)) return true;
  if (upper.includes('@')) return true;
  return false;
}

export const CandidateVerify: React.FC = () => {
  const { user, candidate } = useAuth();
  const [searchParams] = useSearchParams();
  const [verifyMode, setVerifyMode] = useState<'certificate' | 'candidate'>('certificate');
  const [certId, setCertId] = useState(searchParams.get('id') || '');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<any>(null);
  const [selectedCertIndex, setSelectedCertIndex] = useState(0);
  const [showModal, setShowModal] = useState(false);
  const cacheScope = user?.uid || (user as any)?.id || candidate?.candidateId || 'anon';
  const [myCertificates, setMyCertificates] = useState<any[]>(() => {
    const verifyHit = getPortalCache<any[]>(cacheScope, 'verify_my_certs');
    if (Array.isArray(verifyHit)) return verifyHit;
    const certsHit = getPortalCache<{ earned?: any[] }>(cacheScope, 'certificates');
    return Array.isArray(certsHit?.earned) ? certsHit.earned : [];
  });
  const [recentLookups, setRecentLookups] = useState<RecentVerification[]>(() => {
    try {
      const raw = localStorage.getItem(RECENT_STORAGE_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const [copiedKey, setCopiedKey] = useState<'link' | 'hash' | 'id' | null>(null);
  const [qrStatusMsg, setQrStatusMsg] = useState<string | null>(null);
  const qrInputRef = useRef<HTMLInputElement>(null);
  const activeVerifyKeyRef = useRef<string | null>(null);
  const verifyCacheRef = useRef<Map<string, any>>(new Map());

  const myCandidateId = user?.candidateId || candidate?.candidateId || '';

  useEffect(() => {
    let isMounted = true;

    const queryId = searchParams.get('id');
    if (queryId) {
      const extracted = extractVerificationId(queryId);
      setCertId(extracted);
      if (isCandidateIdPattern(extracted)) setVerifyMode('candidate');
      performVerify(extracted);
    }

    const fetchInitialData = async () => {
      try {
        const certRes = await trackBackgroundSync(
          api.getMyCertificates().catch(() => ({ success: false, certificates: [] }))
        );
        if (!isMounted) return;

        if (certRes && certRes.success && Array.isArray(certRes.certificates)) {
          setMyCertificates(certRes.certificates);
          setPortalCache(cacheScope, 'verify_my_certs', certRes.certificates);
          if (!queryId && certRes.certificates.length > 0 && !certId) {
            const firstCertNo =
              certRes.certificates[0].certificateNo || certRes.certificates[0].certificateNumber;
            if (firstCertNo) {
              setCertId(firstCertNo);
              performVerify(firstCertNo);
            }
          }
        }
      } catch (err) {
        console.error('Error loading verification data:', err);
      }
    };

    fetchInitialData();
    return () => {
      isMounted = false;
    };
  }, [user?.uid, (user as any)?.id, candidate?.candidateId, searchParams]);

  const recordRecentLookup = (lookupId: string, resPayload: any) => {
    try {
      const primary = resPayload?.certificate;
      const entry: RecentVerification = {
        id: lookupId,
        label: primary?.certificationCode || primary?.candidateName || resPayload?.candidateProfile?.fullName || lookupId,
        status: resPayload?.status || (resPayload?.isValid ? 'Issued' : 'Not Found'),
        isValid: Boolean(resPayload?.isValid),
        timestamp: new Date().toISOString(),
      };
      setRecentLookups((prev) => {
        const filtered = prev.filter((item) => item.id.toUpperCase() !== lookupId.toUpperCase());
        const updated = [entry, ...filtered].slice(0, 5);
        try {
          localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(updated));
        } catch {}
        return updated;
      });
    } catch {}
  };

  const performVerify = async (rawInput: string) => {
    const cleaned = extractVerificationId(rawInput);
    if (!cleaned) return;
    const cacheKey = cleaned.toLowerCase();
    if (activeVerifyKeyRef.current === cacheKey) return;

    setCertId(cleaned);
    setQrStatusMsg(null);
    if (isCandidateIdPattern(cleaned)) {
      setVerifyMode('candidate');
    } else if (/^AI?CQB-[A-Z]{2,}-/i.test(cleaned)) {
      setVerifyMode('certificate');
    }

    const cached = verifyCacheRef.current.get(cacheKey);
    if (cached) {
      setResult(cached);
      setSelectedCertIndex(0);
      return;
    }

    try {
      activeVerifyKeyRef.current = cacheKey;
      setLoading(true);
      setSelectedCertIndex(0);
      const res = await api.verifyCertificate(cleaned);
      verifyCacheRef.current.set(cacheKey, res);
      setResult(res);
      const schedule = (fn: () => void) => {
        if ('requestIdleCallback' in window) (window as any).requestIdleCallback(fn);
        else setTimeout(fn, 0);
      };
      schedule(() => recordRecentLookup(cleaned, res));
    } catch (err: any) {
      const failPayload = {
        isValid: false,
        status: err?.data?.status || 'Invalid / Not Found',
        verificationMeta: err?.data?.verificationMeta || null,
        message:
          err.message ||
          'No record matching this Certificate ID or Candidate ID was found in the official AIICQB registry.',
      };
      setResult(failPayload);
    } finally {
      activeVerifyKeyRef.current = null;
      setLoading(false);
    }
  };

  const handleVerify = (e: React.FormEvent) => {
    e.preventDefault();
    performVerify(certId);
  };

  const handleQrImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setQrStatusMsg(null);
    const BarcodeDetectorCtor = (window as any).BarcodeDetector;
    if (!BarcodeDetectorCtor) {
      setQrStatusMsg(
        'Automatic QR image decoding is not supported in this browser. Please paste the Certificate ID, Candidate ID, or Verification URL directly.'
      );
      return;
    }

    try {
      const bitmap = await createImageBitmap(file);
      const detector = new BarcodeDetectorCtor({ formats: ['qr_code'] });
      const codes = await detector.detect(bitmap);
      if (codes && codes.length > 0 && codes[0].rawValue) {
        const extracted = extractVerificationId(codes[0].rawValue);
        if (extracted) {
          setCertId(extracted);
          await performVerify(extracted);
          return;
        }
      }
      setQrStatusMsg('No readable AIICQB QR code was detected in that image. Try a clearer crop or enter the ID manually.');
    } catch {
      setQrStatusMsg('Could not decode QR image. Please enter the Certificate ID or Candidate ID manually.');
    }
  };

  const handleCopy = (value: string, key: 'link' | 'hash' | 'id') => {
    if (!value) return;
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const matchedList: any[] =
    result && Array.isArray(result.certificates) && result.certificates.length > 0
      ? result.certificates
      : result?.certificate
      ? [result.certificate]
      : [];

  const activeCert = matchedList[selectedCertIndex] || result?.certificate || null;
  const activeIsRevoked = Boolean(activeCert?.isRevoked || activeCert?.status === 'Revoked' || result?.isRevoked);
  const activeIsExpired = Boolean(!activeIsRevoked && (activeCert?.isExpired || activeCert?.status === 'Expired' || result?.isExpired));
  const activeIsValid = Boolean(activeCert && !activeIsRevoked && !activeIsExpired && (activeCert.isValid ?? result?.isValid));

  const publicVerificationLink = activeCert
    ? `${window.location.origin}/verify?id=${encodeURIComponent(activeCert.certificateNo || activeCert.certificateNumber)}`
    : '';

  const renderMultiCredentialSwitcher = (compact = false) => {
    if (matchedList.length <= 1) return null;
    return (
      <div className={`${compact ? 'space-y-1.5' : 'space-y-2'} pb-3 border-b border-slate-100`}>
        <div className="flex items-center justify-between text-[11px] font-bold text-[#081B3A]">
          <span className="flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-[#F47716]" />
            Candidate Holds {matchedList.length} Registry Credentials
          </span>
          <span className="text-[10px] text-slate-400 font-semibold">Select to inspect</span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {matchedList.map((item, idx) => {
            const selected = idx === selectedCertIndex;
            const revoked = item.isRevoked || item.status === 'Revoked';
            const expired = !revoked && (item.isExpired || item.status === 'Expired');
            return (
              <button
                key={item.certificateNo || idx}
                type="button"
                onClick={() => setSelectedCertIndex(idx)}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-all flex items-center gap-1.5 cursor-pointer ${
                  selected
                    ? 'bg-[#081B3A] text-white border-[#081B3A] shadow-sm'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-[#F47716]'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    revoked ? 'bg-red-500' : expired ? 'bg-amber-500' : 'bg-emerald-500'
                  }`}
                />
                <span>{item.certificationLevel || item.credentialLevel || item.certificationCode || `Credential #${idx + 1}`}</span>
                <span className={`font-mono text-[9.5px] ${selected ? 'text-amber-300' : 'text-slate-400'}`}>
                  {item.certificationCode}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div className="w-full max-w-none">
      <input
        ref={qrInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleQrImageUpload}
      />

      {/* ===================================================================== */}
      {/* MOBILE-ONLY CERTIFICATE VERIFICATION VIEW (< 768px)                   */}
      {/* ===================================================================== */}
      <div className="md:hidden space-y-3.5 pb-1 relative">
        {/* Header Row + Certificate Magnifier Illustration */}
        <div className="flex items-start justify-between gap-2 pt-0.5">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-[#FF9A1F] to-[#DE5400] text-white flex items-center justify-center flex-shrink-0 shadow-xs">
                <ShieldCheck className="w-4.5 h-4.5" strokeWidth={2.4} />
              </div>
              <h1 className="text-[20px] font-black text-[#081B3A] leading-tight tracking-tight">
                Certificate Verification
              </h1>
            </div>
            <p className="text-[11px] font-medium text-slate-600 leading-snug mt-1">
              Verify the authenticity and active standing of any AIICQB certificate or candidate credential.
            </p>
          </div>

          <svg viewBox="0 0 118 90" className="w-[96px] h-[74px] flex-shrink-0" aria-hidden="true">
            <ellipse cx="60" cy="48" rx="50" ry="34" fill="#FFF4E6" opacity="0.8" />
            <path d="M18 58 Q10 42 18 26 M18 48 L12 44 M16 38 L11 33 M20 56 L13 54" stroke="#EAB308" strokeWidth="2.2" fill="none" strokeLinecap="round" />
            <path d="M96 58 Q104 42 96 26 M96 48 L102 44 M98 38 L103 33 M94 56 L101 54" stroke="#EAB308" strokeWidth="2.2" fill="none" strokeLinecap="round" />
            <rect x="24" y="14" width="66" height="50" rx="5" fill="#FFFFFF" stroke="#F59E0B" strokeWidth="2" />
            <text x="57" y="27" textAnchor="middle" fill="#081B3A" fontSize="9.5" fontWeight="900" fontFamily="system-ui, sans-serif">
              AIICQB
            </text>
            <line x1="34" y1="35" x2="72" y2="35" stroke="#CBD5E1" strokeWidth="2.2" strokeLinecap="round" />
            <line x1="34" y1="42" x2="66" y2="42" stroke="#CBD5E1" strokeWidth="2.2" strokeLinecap="round" />
            <line x1="34" y1="49" x2="56" y2="49" stroke="#CBD5E1" strokeWidth="2.2" strokeLinecap="round" />
            <path d="M51 62 L47 78 L54 73 L57 78 L57 62 Z" fill="#F97316" />
            <path d="M63 62 L67 78 L60 73 L57 78 L57 62 Z" fill="#EA580C" />
            <circle cx="57" cy="59" r="9" fill="#F97316" stroke="#FFFFFF" strokeWidth="1.5" />
            <circle cx="57" cy="59" r="4" fill="#FDE047" />
            <line x1="88" y1="58" x2="103" y2="73" stroke="#1D4ED8" strokeWidth="5" strokeLinecap="round" />
            <circle cx="80" cy="48" r="15" fill="#FFFFFF" stroke="#2563EB" strokeWidth="3.5" />
            <circle cx="80" cy="48" r="10.5" fill="#16A34A" />
            <path d="M75 48.5 L78.5 52 L85.5 44.5" fill="none" stroke="#FFFFFF" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>

        {/* Mode Switcher Pills */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setVerifyMode('certificate')}
            className={`py-2.5 px-3 rounded-full text-[12px] font-extrabold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              verifyMode === 'certificate'
                ? 'bg-gradient-to-r from-[#FF9A1F] via-[#F47716] to-[#DE5400] text-white shadow-[0_6px_14px_rgba(244,119,22,0.28)]'
                : 'bg-white border border-slate-200/90 text-[#081B3A] shadow-xs'
            }`}
          >
            <Award className="w-4 h-4 flex-shrink-0" strokeWidth={2.2} />
            <span>Verify Certificate</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setVerifyMode('candidate');
              if (myCandidateId && (!certId || !isCandidateIdPattern(certId))) {
                setCertId(myCandidateId);
              }
            }}
            className={`py-2.5 px-3 rounded-full text-[12px] font-extrabold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              verifyMode === 'candidate'
                ? 'bg-gradient-to-r from-[#FF9A1F] via-[#F47716] to-[#DE5400] text-white shadow-[0_6px_14px_rgba(244,119,22,0.28)]'
                : 'bg-white border border-slate-200/90 text-[#081B3A] shadow-xs'
            }`}
          >
            <User className="w-4 h-4 flex-shrink-0" strokeWidth={2.2} />
            <span>Verify Candidate</span>
          </button>
        </div>

        {/* Credential Verification Input Card */}
        <div className="bg-white rounded-2xl border border-slate-200/90 p-3.5 shadow-[0_6px_20px_rgba(15,23,42,0.06)] space-y-2.5">
          <form onSubmit={handleVerify} className="space-y-3">
            <div>
              <label className="block text-[11px] font-black text-[#081B3A] uppercase tracking-wider mb-1.5">
                {verifyMode === 'candidate'
                  ? 'ENTER CANDIDATE ID OR CERTIFICATE ID'
                  : 'ENTER CERTIFICATE ID OR CANDIDATE ID'}
              </label>
              <div className="relative flex items-center">
                <Search className="w-4 h-4 text-[#081B3A] absolute left-3.5 pointer-events-none" strokeWidth={2.3} />
                <input
                  type="text"
                  value={certId}
                  onChange={(e) => setCertId(e.target.value)}
                  placeholder={
                    verifyMode === 'candidate'
                      ? `e.g. ${myCandidateId || 'AIICQB-1012944'} or AIICQB-AT-FND-2026-000001`
                      : 'e.g. AIICQB-AT-FND-2026-000001 or AIICQB-1012944'
                  }
                  className="w-full pl-9 pr-16 py-2.5 text-[11.5px] font-mono bg-slate-50/70 border border-slate-200 rounded-full text-[#081B3A] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#F47716]"
                />
                <div className="absolute right-2 flex items-center gap-1">
                  {certId && (
                    <button
                      type="button"
                      onClick={() => setCertId('')}
                      className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                      aria-label="Clear input"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    title="Scan QR Code Image"
                    onClick={() => qrInputRef.current?.click()}
                    className="p-1.5 text-[#081B3A] border-l border-slate-200 pl-2 hover:text-[#F47716] cursor-pointer"
                    aria-label="Scan QR Image"
                  >
                    <QrCode className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>

            {qrStatusMsg && (
              <p className="text-[10.5px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                {qrStatusMsg}
              </p>
            )}

            <button
              type="submit"
              disabled={!certId.trim()}
              className="w-full py-2.5 px-4 rounded-full bg-gradient-to-r from-[#FF9A1F] via-[#F47716] to-[#DE5400] text-white font-black text-[13.5px] shadow-[0_6px_14px_rgba(244,119,22,0.3)] active:scale-[0.98] transition-all flex items-center justify-center gap-2 disabled:opacity-65 cursor-pointer"
            >
              <ShieldCheck className="w-4.5 h-4.5" />
              <span>Verify Credential</span>
            </button>
          </form>

          {/* Quick-fill Pills on Mobile */}
          {(myCandidateId || myCertificates.length > 0) && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-100">
              <span className="text-[9.5px] font-bold text-slate-400 uppercase tracking-wider">Quick Fill:</span>
              {myCandidateId && (
                <button
                  type="button"
                  onClick={() => performVerify(myCandidateId)}
                  className="px-2 py-0.5 rounded-full bg-blue-50 text-[#081B3A] border border-blue-200 text-[10px] font-mono font-bold cursor-pointer"
                >
                  {myCandidateId}
                </button>
              )}
              {myCertificates.slice(0, 2).map((c) => {
                const cNo = c.certificateNo || c.certificateNumber;
                return (
                  <button
                    key={cNo}
                    type="button"
                    onClick={() => performVerify(cNo)}
                    className="px-2 py-0.5 rounded-full bg-orange-50 text-[#DE5400] border border-orange-200 text-[10px] font-mono font-bold cursor-pointer"
                  >
                    {cNo}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Dynamic Result Section on Mobile */}
        {result && activeCert && activeIsValid && (
          <div className="bg-white rounded-2xl border-2 border-emerald-500 p-3.5 shadow-md space-y-3">
            {renderMultiCredentialSwitcher(true)}

            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center flex-shrink-0">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-black text-[#081B3A] leading-tight">Certificate Verified ✓</h3>
                  <p className="text-[10.5px] text-emerald-600 font-bold">Active Official Credential</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowModal(true)}
                className="px-3 py-1.5 bg-[#10264B] text-white text-[11px] font-extrabold rounded-full flex items-center gap-1 flex-shrink-0 cursor-pointer"
              >
                <Award className="w-3.5 h-3.5 text-[#F47716]" />
                <span>View</span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-[11px]">
              <div>
                <span className="text-slate-400 block text-[9.5px] font-bold uppercase">Candidate Name</span>
                <span className="font-bold text-[#081B3A]">{activeCert.candidateName}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[9.5px] font-bold uppercase">Certification</span>
                <span className="font-bold text-[#081B3A]">{activeCert.certificationName}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[9.5px] font-bold uppercase">Certificate ID</span>
                <span className="font-mono font-bold text-[#F47716] break-all">{activeCert.certificateNo}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[9.5px] font-bold uppercase">Candidate ID</span>
                <span className="font-mono font-semibold text-slate-700">{activeCert.candidateId || 'N/A'}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[9.5px] font-bold uppercase">Issued On</span>
                <span className="font-semibold text-slate-700">
                  {activeCert.issueDateFormatted || activeCert.issueDate}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block text-[9.5px] font-bold uppercase">Valid Till</span>
                <span className="font-bold text-emerald-700">
                  {activeCert.validUntilFormatted || activeCert.validUntil || activeCert.expiryDate}
                </span>
              </div>
            </div>

            {/* Integrity Fingerprint & Action Bar on Mobile */}
            <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="text-[9px] font-bold text-slate-400 uppercase block">SHA-256 Registry Seal</span>
                <span className="text-[10px] font-mono text-slate-600 truncate block">
                  {activeCert.verificationHash?.slice(0, 18)}...
                </span>
              </div>
              <div className="flex items-center gap-1.5 flex-shrink-0">
                <button
                  type="button"
                  onClick={() => handleCopy(publicVerificationLink, 'link')}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-[10.5px] font-bold text-[#081B3A] flex items-center gap-1 cursor-pointer"
                >
                  {copiedKey === 'link' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedKey === 'link' ? 'Copied' : 'Share'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowModal(true)}
                  className="px-2.5 py-1.5 rounded-lg bg-[#F47716] text-white text-[10.5px] font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  <span>PDF</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {result && activeCert && activeIsRevoked && (
          <div className="bg-white rounded-2xl border-2 border-red-500 p-4 space-y-2.5 shadow-sm">
            {renderMultiCredentialSwitcher(true)}
            <div className="flex items-center gap-2.5">
              <AlertCircle className="w-6 h-6 text-red-600 flex-shrink-0" />
              <div>
                <h4 className="text-xs font-black text-red-700">Credential Revoked by Board</h4>
                <p className="text-[10.5px] text-slate-600">{activeCert.certificateNo} • {activeCert.candidateName}</p>
              </div>
            </div>
            <p className="text-[11px] bg-red-50 border border-red-100 rounded-lg p-2 text-red-800">
              {activeCert.revocationReason || result.revocationReason || 'This credential is no longer valid.'}
            </p>
          </div>
        )}

        {result && activeCert && activeIsExpired && (
          <div className="bg-white rounded-2xl border-2 border-amber-500 p-4 space-y-2.5 shadow-sm">
            {renderMultiCredentialSwitcher(true)}
            <div className="flex items-center gap-2.5">
              <AlertTriangle className="w-6 h-6 text-amber-600 flex-shrink-0" />
              <div>
                <h4 className="text-xs font-black text-amber-800">Credential Expired</h4>
                <p className="text-[10.5px] text-slate-600">
                  {activeCert.certificateNo} expired on {activeCert.expiryDate || activeCert.validUntil}
                </p>
              </div>
            </div>
          </div>
        )}

        {result && result.candidateFound && !result.hasIssuedCertificates && (
          <div className="bg-white rounded-2xl border border-blue-200 p-4 space-y-2 shadow-xs">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-full bg-blue-50 text-[#10264B] flex items-center justify-center flex-shrink-0">
                <User className="w-4 h-4" />
              </div>
              <div>
                <h4 className="text-xs font-black text-[#081B3A]">Registered Candidate Profile Verified</h4>
                <p className="text-[10.5px] font-mono text-[#F47716] font-bold">
                  {result.candidateProfile?.candidateId}
                </p>
              </div>
            </div>
            <p className="text-[11px] text-slate-600 leading-snug">{result.message}</p>
          </div>
        )}

        {result && !activeCert && !result.candidateFound && (
          <div className="bg-white rounded-2xl border border-red-200 p-4 text-center space-y-1.5 shadow-xs">
            <AlertCircle className="w-7 h-7 text-red-500 mx-auto" />
            <h4 className="text-xs font-black text-slate-800">Verification Not Found</h4>
            <p className="text-[11px] text-slate-500 leading-snug">
              {result.message || 'No matching record was found in the official AIICQB registry.'}
            </p>
          </div>
        )}

        {/* Why Verify? Soft Blue Info Banner */}
        <div className="rounded-2xl bg-gradient-to-r from-[#F0F7FF] via-[#E8F2FF] to-[#F4F8FF] border border-[#CFE0FA] p-3.5 flex items-center gap-3 shadow-2xs">
          <svg viewBox="0 0 60 54" className="w-12 h-11 flex-shrink-0" aria-hidden="true">
            <rect x="6" y="6" width="38" height="38" rx="6" fill="#FFFFFF" stroke="#60A5FA" strokeWidth="2.5" />
            <line x1="14" y1="16" x2="36" y2="16" stroke="#93C5FD" strokeWidth="2.8" strokeLinecap="round" />
            <line x1="14" y1="24" x2="32" y2="24" stroke="#93C5FD" strokeWidth="2.8" strokeLinecap="round" />
            <line x1="14" y1="32" x2="26" y2="32" stroke="#93C5FD" strokeWidth="2.8" strokeLinecap="round" />
            <circle cx="43" cy="39" r="10.5" fill="#16A34A" stroke="#FFFFFF" strokeWidth="2" />
            <path d="M38.5 39 L41.5 42 L47.5 35.5" fill="none" stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>

          <div className="border-l border-slate-300/80 pl-3 min-w-0 flex-1">
            <h3 className="text-[13.5px] font-black text-[#081B3A] leading-tight">Why Verify?</h3>
            <p className="text-[10.5px] font-medium text-slate-600 leading-snug mt-0.5">
              Ensure the certificate is genuine, valid and issued by AIICQB (AI International Certification &amp; Qualification Board).
            </p>
          </div>
        </div>

        {/* 3 Trust Features Row + Soft Orange Bottom Wave */}
        <div className="relative overflow-hidden rounded-2xl pt-2 pb-4 -mx-1 px-1">
          <svg
            viewBox="0 0 400 70"
            preserveAspectRatio="none"
            className="absolute inset-x-0 bottom-0 w-full h-14 pointer-events-none opacity-75"
            aria-hidden="true"
          >
            <path d="M0,45 Q110,68 230,36 T400,24 L400,70 L0,70 Z" fill="#FFE6CC" />
            <path d="M0,55 Q150,70 290,42 T400,38 L400,70 L0,70 Z" fill="#FDBA74" opacity="0.45" />
          </svg>

          <div className="relative z-10 grid grid-cols-3 divide-x divide-slate-200/80 items-center text-center">
            <div className="flex items-center justify-center gap-1.5 px-1.5">
              <div className="w-7 h-7 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center flex-shrink-0">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <span className="text-[9.5px] font-extrabold text-[#081B3A] leading-tight text-left">
                Authentic Certificate
              </span>
            </div>

            <div className="flex items-center justify-center gap-1.5 px-1.5">
              <div className="w-7 h-7 rounded-lg bg-blue-50 border border-blue-200 text-[#2563EB] flex items-center justify-center flex-shrink-0">
                <CalendarCheck className="w-4 h-4" />
              </div>
              <span className="text-[9.5px] font-extrabold text-[#081B3A] leading-tight text-left">
                Validity Status
              </span>
            </div>

            <div className="flex items-center justify-center gap-1.5 px-1.5">
              <div className="w-7 h-7 rounded-lg bg-purple-50 border border-purple-200 text-[#7C3AED] flex items-center justify-center flex-shrink-0">
                <CreditCard className="w-4 h-4" />
              </div>
              <span className="text-[9.5px] font-extrabold text-[#081B3A] leading-tight text-left">
                Candidate Details
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* DESKTOP VIEW (>= 768px) — Flush Full-Width Verification Center        */}
      {/* ===================================================================== */}
      <div className="hidden md:block md:-mt-6 lg:-mt-8 md:-mx-6 lg:-mx-8 md:-mb-8 relative overflow-hidden bg-gradient-to-b from-white via-[#FFFDFB] to-[#FFF6EE]/60 px-6 lg:px-12 xl:px-16 pt-4 lg:pt-5 pb-20 space-y-6">
        {/* Centered Top Seal Icon + Title + Subtitle */}
        <div className="text-center space-y-2.5 w-full mx-auto">
          <div className="w-14 h-14 mx-auto rounded-full bg-orange-50 border border-orange-100 flex items-center justify-center shadow-xs">
            <div className="w-10 h-10 rounded-full bg-gradient-to-br from-[#FF9A1F] to-[#EA580C] text-white flex items-center justify-center shadow-sm">
              <Award className="w-5 h-5 stroke-[2.3]" />
            </div>
          </div>

          <h1 className="text-3xl lg:text-[34px] font-black tracking-tight text-[#081B3A] leading-tight">
            Certificate <span className="text-[#F47716]">Verification</span>
          </h1>
          <p className="text-sm font-medium text-slate-600">
            Verify the authenticity and active status of any AIICQB certificate or candidate credential.
          </p>
        </div>

        {/* Main Card + Floating Certificate Illustration (Full Width) */}
        <div className="w-full flex flex-col lg:flex-row items-center justify-between gap-8 lg:gap-12 relative z-10">
          {/* Left: Clean Tabbed Verification Card */}
          <div className="flex-1 w-full bg-white rounded-2xl border border-slate-200/90 shadow-[0_14px_40px_rgba(15,23,42,0.07)] overflow-hidden">
            {/* Tab Switcher Header */}
            <div className="flex items-center justify-between border-b border-slate-100 px-6">
              <div className="flex items-center gap-6">
                <button
                  type="button"
                  onClick={() => setVerifyMode('certificate')}
                  className={`relative py-4 text-sm font-extrabold flex items-center gap-2 transition-colors cursor-pointer ${
                    verifyMode === 'certificate'
                      ? 'text-[#F47716]'
                      : 'text-[#081B3A] hover:text-[#F47716]'
                  }`}
                >
                  <Award className="w-4 h-4 flex-shrink-0" strokeWidth={2.2} />
                  <span>Verify Certificate</span>
                  {verifyMode === 'certificate' && (
                    <span className="absolute inset-x-0 bottom-0 h-[3px] rounded-t-full bg-[#F47716]" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setVerifyMode('candidate');
                    if (myCandidateId && (!certId || !isCandidateIdPattern(certId))) {
                      setCertId(myCandidateId);
                    }
                  }}
                  className={`relative py-4 text-sm font-extrabold flex items-center gap-2 transition-colors cursor-pointer ${
                    verifyMode === 'candidate'
                      ? 'text-[#F47716]'
                      : 'text-[#081B3A] hover:text-[#F47716]'
                  }`}
                >
                  <User className="w-4 h-4 flex-shrink-0" strokeWidth={2.2} />
                  <span>Verify Candidate ID</span>
                  {verifyMode === 'candidate' && (
                    <span className="absolute inset-x-0 bottom-0 h-[3px] rounded-t-full bg-[#F47716]" />
                  )}
                </button>
              </div>

              <button
                type="button"
                onClick={() => qrInputRef.current?.click()}
                className="text-xs font-bold text-slate-500 hover:text-[#F47716] flex items-center gap-1.5 py-1.5 px-2.5 rounded-lg hover:bg-orange-50/70 transition-colors cursor-pointer"
                title="Upload or Scan QR Code Image"
              >
                <QrCode className="w-4 h-4 text-[#F47716]" />
                <span>Scan QR</span>
              </button>
            </div>

            {/* Search Input Body */}
            <div className="p-6 space-y-4">
              <form onSubmit={handleVerify} className="space-y-2.5">
                <label className="block text-xs font-black text-[#081B3A] uppercase tracking-wider">
                  {verifyMode === 'candidate'
                    ? 'ENTER CANDIDATE ID OR CERTIFICATE ID'
                    : 'ENTER CERTIFICATE ID OR CANDIDATE ID'}
                </label>

                <div className="flex items-stretch gap-3">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={certId}
                      onChange={(e) => setCertId(e.target.value)}
                      placeholder={
                        verifyMode === 'candidate'
                          ? `e.g. ${myCandidateId || 'AIICQB-1012944'} or AIICQB-AT-FND-2026-000001`
                          : 'e.g. AIICQB-AT-FND-2026-000001 or AIICQB-1012944'
                      }
                      className="w-full pl-10 pr-10 py-3 text-sm font-mono bg-slate-50/60 border border-slate-300 rounded-xl text-[#081B3A] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#F47716] focus:border-[#F47716] focus:bg-white transition-all"
                    />
                    {certId && (
                      <button
                        type="button"
                        onClick={() => setCertId('')}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                        aria-label="Clear ID"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={!certId.trim()}
                    className="px-6 py-3 bg-gradient-to-r from-[#FF8F24] via-[#F47716] to-[#E35D00] hover:brightness-105 text-white font-extrabold text-sm rounded-xl shadow-[0_6px_18px_rgba(244,119,22,0.35)] transition-all flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer whitespace-nowrap flex-shrink-0"
                  >
                    <CheckCircle2 className="w-4 h-4 stroke-[2.3]" />
                    <span>Verify Credential</span>
                  </button>
                </div>
              </form>

              {qrStatusMsg && (
                <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0" />
                  <span>{qrStatusMsg}</span>
                </div>
              )}

              {/* Subtle Quick-Fill & Recent Chips */}
              {(myCandidateId || myCertificates.length > 0 || recentLookups.length > 0) && (
                <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10.5px] font-bold text-slate-400 uppercase tracking-wider mr-0.5">
                      Quick Fill:
                    </span>
                    {myCandidateId && (
                      <button
                        type="button"
                        onClick={() => performVerify(myCandidateId)}
                        className="px-2.5 py-0.5 rounded-lg bg-slate-100 hover:bg-orange-50 border border-slate-200 hover:border-orange-200 text-[11px] font-mono font-bold text-[#081B3A] cursor-pointer transition-colors"
                      >
                        {myCandidateId}
                      </button>
                    )}
                    {myCertificates.slice(0, 2).map((c) => {
                      const cNo = c.certificateNo || c.certificateNumber;
                      return (
                        <button
                          key={cNo}
                          type="button"
                          onClick={() => performVerify(cNo)}
                          className="px-2.5 py-0.5 rounded-lg bg-orange-50 hover:bg-orange-100 border border-orange-200 text-[11px] font-mono font-bold text-[#DE5400] cursor-pointer transition-colors"
                        >
                          {cNo}
                        </button>
                      );
                    })}
                  </div>

                  {recentLookups.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] font-bold text-slate-400 uppercase flex items-center gap-1">
                        <History className="w-3 h-3" />
                        Recent:
                      </span>
                      {recentLookups.slice(0, 2).map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => performVerify(item.id)}
                          className="px-2 py-0.5 rounded-md bg-slate-100 hover:bg-slate-200 text-[10.5px] font-mono text-slate-600 flex items-center gap-1 cursor-pointer transition-colors"
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${item.isValid ? 'bg-emerald-500' : 'bg-red-400'}`} />
                          <span>{item.id}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Right: Certificate Frame + Navy/Orange Magnifying Glass SVG */}
          <div className="w-60 lg:w-72 xl:w-80 flex-shrink-0 flex items-center justify-center">
            <svg viewBox="0 0 260 220" className="w-full h-auto drop-shadow-[0_12px_24px_rgba(8,27,58,0.12)]" aria-hidden="true">
              {/* Tilted Certificate Card */}
              <g transform="translate(18, 12) rotate(-3, 115, 95)">
                <rect x="26" y="6" width="188" height="148" rx="14" fill="#FFFFFF" stroke="#0B224B" strokeWidth="5" />
                {/* Decorative Orange Corner Triangles */}
                <path d="M174 8 L210 8 Q212 8 212 10 L212 42 Z" fill="#F47716" />
                <path d="M172 152 L212 152 L212 118 Z" fill="#F47716" />
                <path d="M28 118 L28 152 L64 152 Z" fill="#F47716" opacity="0.2" />

                {/* AIICQB Brand Header */}
                <circle cx="80" cy="36" r="10" fill="#2563EB" opacity="0.16" />
                <circle cx="80" cy="36" r="7" fill="#1D4ED8" />
                <path d="M74 36 Q80 28 86 36" fill="none" stroke="#F47716" strokeWidth="2.2" strokeLinecap="round" />
                <text x="95" y="40" fill="#081B3A" fontSize="15" fontWeight="900" fontFamily="system-ui, sans-serif">
                  AIICQB<tspan fill="#F47716" fontSize="9" dy="-5">®</tspan>
                </text>

                {/* CERTIFICATE Title */}
                <text x="120" y="68" textAnchor="middle" fill="#081B3A" fontSize="16" fontWeight="900" letterSpacing="1" fontFamily="system-ui, sans-serif">
                  CERTIFICATE
                </text>

                {/* Content Lines */}
                <line x1="66" y1="86" x2="176" y2="86" stroke="#CBD5E1" strokeWidth="4.5" strokeLinecap="round" />
                <line x1="76" y1="100" x2="166" y2="100" stroke="#E2E8F0" strokeWidth="4.5" strokeLinecap="round" />
                <line x1="90" y1="114" x2="152" y2="114" stroke="#E2E8F0" strokeWidth="4.5" strokeLinecap="round" />

                {/* Handwritten Signature Squiggle */}
                <path d="M84 134 Q90 124 96 134 T110 132 T124 134" fill="none" stroke="#64748B" strokeWidth="2" strokeLinecap="round" />

                {/* Gold Ribbon Medal */}
                <path d="M150 132 L143 160 L154 152 L159 160 L159 132 Z" fill="#F47716" />
                <path d="M167 132 L174 160 L163 152 L158 160 L158 132 Z" fill="#EA580C" />
                <circle cx="158" cy="127" r="15" fill="#F59E0B" stroke="#FFFFFF" strokeWidth="2.5" />
                <circle cx="158" cy="127" r="9.5" fill="#FFFBEB" />
                <path d="M153.5 127.5 L156.8 130.5 L163 123.5" fill="none" stroke="#F47716" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
              </g>

              {/* Overlapping Navy & Orange Magnifying Glass Bottom-Left */}
              <g>
                <line x1="39" y1="146" x2="14" y2="180" stroke="#081B3A" strokeWidth="11" strokeLinecap="round" />
                <circle cx="54" cy="125" r="28" fill="#FFFFFF" stroke="#081B3A" strokeWidth="6" />
                <circle cx="54" cy="125" r="19" fill="#FFF7ED" />
                <path d="M44 126 L51 133 L65 117" fill="none" stroke="#F47716" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
              </g>
            </svg>
          </div>
        </div>

        {/* Hidden quick-submit button placeholder compatibility handled cleanly above */}
        {false && (
          <button type="button" onClick={() => qrInputRef.current?.click()}>
            <Upload className="w-4 h-4" />
          </button>
        )}

        {/* VERIFICATION RESULT: ACTIVE / ISSUED */}
        {result && activeCert && activeIsValid && (
          <div className="bg-white rounded-2xl border-2 border-emerald-500 p-6 sm:p-7 shadow-lg space-y-5">
            {renderMultiCredentialSwitcher()}

            <div className="flex flex-wrap items-center justify-between pb-4 border-b border-gray-100 gap-4">
              <div className="flex items-center space-x-3.5">
                <div className="w-12 h-12 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center flex-shrink-0">
                  <CheckCircle2 className="w-7 h-7" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-lg font-black text-[#10264B]">Certificate Verified ✓</h3>
                    <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-700 text-[10px] font-extrabold uppercase tracking-wide">
                      Active Official Credential
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 font-medium mt-0.5">
                    Verified via AIICQB Official Registry
                    {result.verificationMeta?.verificationRefId ? ` • Ref: ${result.verificationMeta.verificationRefId}` : ''}
                    {result.verificationMeta?.matchedBy ? ` • Matched by: ${result.verificationMeta.matchedBy}` : ''}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleCopy(publicVerificationLink, 'link')}
                  className="px-3.5 py-2 border border-slate-200 hover:border-[#10264B] bg-slate-50 hover:bg-slate-100 text-[#10264B] text-xs font-bold rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedKey === 'link' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedKey === 'link' ? 'Link Copied' : 'Copy Verification Link'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowModal(true)}
                  className="px-3.5 py-2 bg-[#10264B] hover:bg-[#1E3A6E] text-white text-xs font-bold rounded-lg shadow-sm transition-colors flex items-center space-x-1.5 cursor-pointer"
                >
                  <Award className="w-4 h-4 text-[#F47716]" />
                  <span>View Full Certificate</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowModal(true)}
                  className="px-3.5 py-2 bg-[#F47716] hover:bg-[#DC660E] text-white text-xs font-bold rounded-lg shadow-sm transition-colors flex items-center space-x-1.5 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>Download PDF</span>
                </button>
              </div>
            </div>

            <div className="flex flex-col lg:flex-row items-start gap-6">
              {/* Mini Certificate Preview + Scannable QR Box */}
              <div className="flex lg:flex-col items-center gap-4 flex-shrink-0">
                <div
                  onClick={() => setShowModal(true)}
                  className="w-44 h-28 bg-gradient-to-br from-slate-50 to-amber-50/40 border-2 border-[#D4AF37] rounded-xl p-3 flex flex-col justify-between cursor-pointer shadow-sm hover:shadow-md transition-shadow"
                >
                  <div className="flex justify-between items-center text-[8px] text-[#10264B] font-black uppercase tracking-wider">
                    <span>AIICQB</span>
                    <span className="text-emerald-600">VERIFIED</span>
                  </div>
                  <div className="text-center">
                    <p className="text-[10px] font-black text-[#10264B] leading-tight line-clamp-2">
                      {activeCert.certificationName}
                    </p>
                    <p className="text-[8.5px] text-[#F47716] font-mono font-bold mt-0.5">
                      {activeCert.certificationCode}
                    </p>
                  </div>
                  <div className="text-center text-[8px] text-slate-500 font-bold border-t border-amber-200/70 pt-1">
                    Click to Preview Credential
                  </div>
                </div>

                {activeCert.qrCodeDataUrl && (
                  <div className="p-2.5 bg-white border border-slate-200 rounded-xl text-center shadow-2xs">
                    <img
                      src={activeCert.qrCodeDataUrl}
                      alt={`Verification QR for ${activeCert.certificateNo}`}
                      className="w-24 h-24 mx-auto"
                    />
                    <span className="text-[9px] font-bold text-slate-500 uppercase tracking-wider block mt-1">
                      Scan to Verify
                    </span>
                  </div>
                )}
              </div>

              {/* Metadata Details Table */}
              <div className="flex-1 w-full space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200/80">
                    <span className="text-gray-400 block text-[10px] font-bold uppercase">Candidate Name</span>
                    <span className="font-extrabold text-sm text-[#10264B]">{activeCert.candidateName}</span>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200/80">
                    <span className="text-gray-400 block text-[10px] font-bold uppercase">Certification Program</span>
                    <span className="font-extrabold text-sm text-[#10264B]">{activeCert.certificationName}</span>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200/80">
                    <span className="text-gray-400 block text-[10px] font-bold uppercase">Certificate ID</span>
                    <span className="font-mono font-bold text-sm text-[#F47716]">{activeCert.certificateNo}</span>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200/80">
                    <span className="text-gray-400 block text-[10px] font-bold uppercase">Candidate ID</span>
                    <span className="font-mono font-bold text-sm text-[#10264B]">{activeCert.candidateId || 'N/A'}</span>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200/80">
                    <span className="text-gray-400 block text-[10px] font-bold uppercase">Credential Level</span>
                    <span className="font-bold text-[#10264B]">
                      {activeCert.certificationLevel || activeCert.credentialLevel || 'Certified Level'}
                    </span>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200/80">
                    <span className="text-gray-400 block text-[10px] font-bold uppercase">Issued / Valid Till</span>
                    <span className="font-bold text-emerald-700">
                      {activeCert.issueDateFormatted || activeCert.issueDate} →{' '}
                      {activeCert.validUntilFormatted || activeCert.validUntil || activeCert.expiryDate}
                    </span>
                  </div>
                </div>

                {/* Cryptographic SHA-256 Fingerprint Strip */}
                {activeCert.verificationHash && (
                  <div className="p-3 rounded-xl bg-[#041E54]/[0.03] border border-[#041E54]/15 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Fingerprint className="w-5 h-5 text-[#041E54] flex-shrink-0" />
                      <div className="min-w-0">
                        <span className="text-[10px] font-bold text-slate-500 uppercase block">
                          Cryptographic SHA-256 Registry Fingerprint
                        </span>
                        <span className="font-mono text-[11px] text-[#081B3A] truncate block">
                          {activeCert.verificationHash}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                      <button
                        type="button"
                        onClick={() => handleCopy(activeCert.verificationHash, 'hash')}
                        className="px-2.5 py-1 rounded-md border border-slate-200 bg-white text-[10.5px] font-bold text-[#081B3A] flex items-center gap-1 cursor-pointer"
                      >
                        {copiedKey === 'hash' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                        <span>{copiedKey === 'hash' ? 'Copied' : 'Copy Hash'}</span>
                      </button>
                      <a
                        href={`/verify?id=${encodeURIComponent(activeCert.certificateNo)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2.5 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-[10.5px] font-bold text-[#10264B] flex items-center gap-1"
                      >
                        <span>Public View</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* VERIFICATION RESULT: REVOKED */}
        {result && activeCert && activeIsRevoked && (
          <div className="bg-white rounded-2xl border-2 border-red-500/70 p-6 shadow-md space-y-4">
            {renderMultiCredentialSwitcher()}
            <div className="flex items-center justify-between border-b border-red-100 pb-4">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-full bg-red-100 text-red-600 flex items-center justify-center">
                  <AlertCircle className="w-6 h-6" />
                </div>
                <div>
                  <span className="text-[10px] font-black text-red-600 uppercase tracking-wider">Credential Revoked</span>
                  <h3 className="text-lg font-black text-[#10264B]">Certificate Invalid / Revoked by AIICQB</h3>
                </div>
              </div>
              <span className="px-3 py-1 rounded-full bg-red-600 text-white text-xs font-bold">Revoked</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 bg-red-50/50 rounded-lg border border-red-100">
                <span className="text-gray-500 text-[10px] block">Candidate Name</span>
                <span className="font-bold text-[#10264B]">{activeCert.candidateName}</span>
              </div>
              <div className="p-3 bg-red-50/50 rounded-lg border border-red-100">
                <span className="text-gray-500 text-[10px] block">Certificate ID</span>
                <span className="font-mono font-bold text-red-700">{activeCert.certificateNo}</span>
              </div>
              <div className="p-3 bg-red-50/50 rounded-lg border border-red-100 col-span-2">
                <span className="text-gray-500 text-[10px] block">Revocation Reason</span>
                <span className="font-semibold text-red-800">
                  {activeCert.revocationReason || result.revocationReason || 'Revoked by AIICQB Certification Council.'}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* VERIFICATION RESULT: EXPIRED */}
        {result && activeCert && activeIsExpired && (
          <div className="bg-white rounded-2xl border-2 border-amber-500/80 p-6 shadow-md space-y-4">
            {renderMultiCredentialSwitcher()}
            <div className="flex items-center justify-between border-b border-amber-100 pb-4">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-full bg-amber-100 text-amber-600 flex items-center justify-center">
                  <AlertTriangle className="w-6 h-6" />
                </div>
                <div>
                  <span className="text-[10px] font-black text-amber-700 uppercase tracking-wider">Validity Expired</span>
                  <h3 className="text-lg font-black text-[#10264B]">Credential Term Expired</h3>
                </div>
              </div>
              <span className="px-3 py-1 rounded-full bg-amber-500 text-white text-xs font-bold">Expired</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
              <div className="p-3 bg-amber-50/50 rounded-lg border border-amber-100">
                <span className="text-gray-500 text-[10px] block">Candidate Name</span>
                <span className="font-bold text-[#10264B]">{activeCert.candidateName}</span>
              </div>
              <div className="p-3 bg-amber-50/50 rounded-lg border border-amber-100">
                <span className="text-gray-500 text-[10px] block">Certificate ID</span>
                <span className="font-mono font-bold text-[#10264B]">{activeCert.certificateNo}</span>
              </div>
              <div className="p-3 bg-amber-50/50 rounded-lg border border-amber-100">
                <span className="text-gray-500 text-[10px] block">Expired On</span>
                <span className="font-bold text-amber-800">{activeCert.expiryDate || activeCert.validUntil}</span>
              </div>
            </div>
          </div>
        )}

        {/* VERIFICATION RESULT: REGISTERED CANDIDATE WITH NO ISSUED CREDENTIALS YET */}
        {result && result.candidateFound && !result.hasIssuedCertificates && (
          <div className="bg-white rounded-2xl border-2 border-blue-300 p-6 shadow-sm space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-full bg-blue-50 text-[#10264B] flex items-center justify-center">
                  <User className="w-6 h-6" />
                </div>
                <div>
                  <span className="text-[10px] font-black text-blue-700 uppercase tracking-wider">
                    Verified AIICQB Candidate Profile
                  </span>
                  <h3 className="text-lg font-black text-[#10264B]">
                    {result.candidateProfile?.fullName} ({result.candidateProfile?.candidateId})
                  </h3>
                </div>
              </div>
              <span className="px-3 py-1 rounded-full bg-blue-100 text-blue-800 text-xs font-bold">
                No Issued Certificates Yet
              </span>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">{result.message}</p>
            <div className="grid grid-cols-3 gap-3 text-xs">
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                <span className="text-slate-400 text-[10px] uppercase font-bold block">Candidate ID</span>
                <span className="font-mono font-bold text-[#10264B]">{result.candidateProfile?.candidateId}</span>
              </div>
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                <span className="text-slate-400 text-[10px] uppercase font-bold block">Active Exam Enrollments</span>
                <span className="font-bold text-[#10264B]">{result.candidateProfile?.activeEnrollmentsCount ?? 0}</span>
              </div>
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                <span className="text-slate-400 text-[10px] uppercase font-bold block">Issued Certificates</span>
                <span className="font-bold text-slate-700">0</span>
              </div>
            </div>
          </div>
        )}

        {/* VERIFICATION RESULT: NOT FOUND */}
        {result && !activeCert && !result.candidateFound && (
          <div className="bg-white rounded-2xl border border-red-200 p-7 text-center space-y-2 shadow-sm">
            <AlertCircle className="w-9 h-9 text-red-500 mx-auto" />
            <h4 className="text-base font-black text-gray-800">Verification Not Found</h4>
            <p className="text-xs text-gray-500 max-w-md mx-auto">
              {result.message || 'No matching record was found in the official AIICQB registry.'}
            </p>
            <p className="text-[11px] font-mono text-slate-400 pt-1">
              Check format: AIICQB-AT-FND-2026-000001 or AIICQB-1012944
            </p>
          </div>
        )}

        {/* 4-Column Verification Trust Features matching Mockup */}
        <div className="relative z-10 grid grid-cols-2 lg:grid-cols-4 gap-5 pt-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-orange-50 border border-orange-100 text-[#F47716] flex items-center justify-center flex-shrink-0 shadow-2xs">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h4 className="text-xs font-extrabold text-[#081B3A]">Authentic &amp; Secure</h4>
              <p className="text-[11px] text-slate-500 leading-snug mt-0.5">
                Real-time verification with encrypted data
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-orange-50 border border-orange-100 text-[#F47716] flex items-center justify-center flex-shrink-0 shadow-2xs">
              <Zap className="w-5 h-5" />
            </div>
            <div>
              <h4 className="text-xs font-extrabold text-[#081B3A]">Instant Results</h4>
              <p className="text-[11px] text-slate-500 leading-snug mt-0.5">
                Get certificate status in seconds
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-orange-50 border border-orange-100 text-[#F47716] flex items-center justify-center flex-shrink-0 shadow-2xs">
              <Globe className="w-5 h-5" />
            </div>
            <div>
              <h4 className="text-xs font-extrabold text-[#081B3A]">Globally Recognized</h4>
              <p className="text-[11px] text-slate-500 leading-snug mt-0.5">
                Valid across India, USA, UK, UAE and other countries
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-orange-50 border border-orange-100 text-[#F47716] flex items-center justify-center flex-shrink-0 shadow-2xs">
              <Layers className="w-5 h-5" />
            </div>
            <div>
              <h4 className="text-xs font-extrabold text-[#081B3A]">Multiple Inputs</h4>
              <p className="text-[11px] text-slate-500 leading-snug mt-0.5">
                Verify by Certificate ID or Candidate ID
              </p>
            </div>
          </div>
        </div>

        {/* Bottom Curved Orange Decorative Wave matching Mockup */}
        <svg
          viewBox="0 0 1200 110"
          preserveAspectRatio="none"
          className="absolute inset-x-0 bottom-0 w-full h-16 lg:h-20 pointer-events-none select-none"
          aria-hidden="true"
        >
          <path d="M0,45 Q320,95 660,42 T1200,28 L1200,110 L0,110 Z" fill="#FED7AA" opacity="0.65" />
          <path d="M0,68 Q280,25 680,75 T1200,45 L1200,110 L0,110 Z" fill="#FB923C" opacity="0.85" />
        </svg>
      </div>

      {showModal && activeCert && (
        <Suspense fallback={null}>
          <CertificateModal certificate={activeCert} onClose={() => setShowModal(false)} />
        </Suspense>
      )}
    </div>
  );
};
