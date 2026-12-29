import React, { useState, useEffect, useRef, Suspense, lazy } from 'react';
import { useSearchParams, useParams } from 'react-router-dom';
import { api } from '../../services/api';
const CertificateModal = lazy(() =>
  import('../../components/CertificateModal').then((m) => ({ default: m.CertificateModal }))
);
import {
  ShieldCheck,
  Search,
  CheckCircle2,
  AlertCircle,
  Award,
  Download,
  Loader2,
  ArrowRight,
  Zap,
  CreditCard,
} from 'lucide-react';

export const VerifyCertificate: React.FC = () => {
  const { certificateId: routeId } = useParams<{ certificateId?: string }>();
  const [searchParams] = useSearchParams();
  const initialId = routeId || searchParams.get('id') || '';
  const [certificateId, setCertificateId] = useState(initialId);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<{
    isValid: boolean;
    certificate?: any;
    certificates?: any[];
    candidateFound?: boolean;
    hasIssuedCertificates?: boolean;
    candidateProfile?: any;
    verificationMeta?: any;
    status?: string;
    isRevoked?: boolean;
    isExpired?: boolean;
    message?: string;
  } | null>(null);
  const [selectedCertIndex, setSelectedCertIndex] = useState(0);
  const [showModal, setShowModal] = useState(false);
  const activeLookupKeyRef = useRef<string | null>(null);
  const verifyCacheRef = useRef<Map<string, any>>(new Map());

  useEffect(() => {
    const idToVerify = routeId || searchParams.get('id');
    if (idToVerify) {
      setCertificateId(idToVerify);
      performVerify(idToVerify);
    }
  }, [routeId, searchParams]);

  const performVerify = async (idToVerify: string) => {
    const cleanId = idToVerify.trim();
    if (!cleanId) return;
    const cacheKey = cleanId.toLowerCase();
    if (activeLookupKeyRef.current === cacheKey) return;

    const cachedRes = verifyCacheRef.current.get(cacheKey);
    if (cachedRes) {
      setResult(cachedRes);
      setSelectedCertIndex(0);
      if (searchParams.get('download') === 'true' && cachedRes?.isValid) {
        setShowModal(true);
      }
      return;
    }

    try {
      activeLookupKeyRef.current = cacheKey;
      setLoading(true);
      setSelectedCertIndex(0);
      const res = await api.verifyCertificate(cleanId);
      verifyCacheRef.current.set(cacheKey, res);
      setResult(res);
      if (searchParams.get('download') === 'true' && res?.isValid) {
        setShowModal(true);
      }
    } catch (err: any) {
      setResult({
        isValid: false,
        message:
          err.message ||
          'No record matching this certificate ID was found in the official registry.',
      });
    } finally {
      activeLookupKeyRef.current = null;
      setLoading(false);
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    performVerify(certificateId);
  };

  return (
    <div className="bg-white pb-4 sm:pb-8">
      {/* ================================================================= */}
      {/* HERO BANNER: VERIFY AIICQB CERTIFICATE                            */}
      {/* ================================================================= */}
      {/* Mobile Hero (< md): Stacked text cleanly above full uncropped artwork */}
      <section className="md:hidden bg-[#041E54] overflow-hidden">
        <div className="px-5 pt-7 pb-5 text-center space-y-3 relative z-10">
          <div className="animate-hero-1 inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#09326A]/90 border border-emerald-400/55 shadow-[0_0_18px_rgba(34,197,94,0.22)] text-xs font-bold text-white">
            <span className="w-4 h-4 rounded-full bg-[#22C55E] text-white flex items-center justify-center flex-shrink-0">
              <ShieldCheck className="w-3 h-3 stroke-[2.8]" />
            </span>
            <span>Central Certificate Verification Registry</span>
          </div>

          <h1 className="animate-hero-2 text-[28px] sm:text-3xl font-black tracking-tight leading-tight text-white">
            Verify AIICQB{' '}
            <span className="bg-gradient-to-r from-[#FFD074] via-[#FF8C24] to-[#F46A0A] bg-clip-text text-transparent animate-gradient-text">
              Certificate
            </span>
          </h1>

          <p className="animate-hero-3 text-[13.5px] text-slate-100/95 max-w-md mx-auto leading-relaxed">
            Validate the authenticity and active standing of any AIICQB professional credential.
          </p>
        </div>

        <div className="w-full -mt-1">
          <img
            src="/verify-hero-bg.jpg"
            alt="AIICQB Professional Certificate Verification"
            className="w-full h-auto block object-cover border-0 outline-none"
          />
        </div>
      </section>

      {/* Desktop Hero (>= md): Full uncropped artwork with right-side typography */}
      <section className="hidden md:block relative w-full bg-[#041E54] overflow-hidden">
        <img
          src="/verify-hero-bg.jpg"
          alt="AIICQB Professional Certificate Verification"
          className="w-full h-auto block select-none pointer-events-none border-0 outline-none"
        />

        <div className="absolute inset-0 flex items-center">
          <div className="max-w-7xl mx-auto w-full px-6 lg:px-8 pb-6 lg:pb-10">
            <div className="w-[57%] ml-auto text-center space-y-3.5 lg:space-y-4">
              {/* Green-accented Registry Pill */}
              <div className="animate-hero-1 inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-[#09326A]/85 backdrop-blur-md border border-emerald-400/55 shadow-[0_0_24px_rgba(34,197,94,0.22)] text-xs lg:text-[13px] font-bold text-white">
                <span className="w-5 h-5 rounded-full bg-[#22C55E] text-white flex items-center justify-center flex-shrink-0">
                  <ShieldCheck className="w-3.5 h-3.5 stroke-[2.8]" />
                </span>
                <span>Central Certificate Verification Registry</span>
              </div>

              {/* Bold Headline */}
              <h1 className="animate-hero-2 text-3xl lg:text-[42px] xl:text-[48px] font-black tracking-tight leading-none text-white drop-shadow-sm">
                Verify AIICQB{' '}
                <span className="bg-gradient-to-r from-[#FFD074] via-[#FF8C24] to-[#F46A0A] bg-clip-text text-transparent animate-gradient-text">
                  Certificate
                </span>
              </h1>

              {/* Subtitle */}
              <p className="animate-hero-3 text-xs lg:text-[16px] xl:text-[17px] text-slate-100/95 max-w-lg mx-auto leading-relaxed font-normal drop-shadow-xs">
                Validate the authenticity and active standing of any AIICQB professional credential.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* ================================================================= */}
      {/* FLOATING WHITE VERIFICATION CARD + LIVE RESULTS                   */}
      {/* ================================================================= */}
      <div className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 -mt-5 sm:-mt-8 md:-mt-12 relative z-20 space-y-8">
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-[0_18px_48px_rgba(11,27,54,0.12)] p-5 sm:p-7 md:p-8 space-y-4">
          <form onSubmit={handleFormSubmit} className="space-y-4">
            <label
              htmlFor="verify-cert-input"
              className="flex items-center gap-2.5 text-xs sm:text-sm font-black text-[#0B1B36] uppercase tracking-wider"
            >
              <span className="w-8 h-8 rounded-lg bg-orange-50 border border-orange-200/80 text-[#F47716] flex items-center justify-center flex-shrink-0">
                <CreditCard className="w-4 h-4 stroke-[2.3]" />
              </span>
              <span>Enter Certificate ID or Candidate ID</span>
            </label>

            <div className="flex flex-col sm:flex-row gap-3.5">
              <div className="relative flex-1">
                <Search className="w-5 h-5 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
                <input
                  id="verify-cert-input"
                  type="text"
                  value={certificateId}
                  onChange={(e) => setCertificateId(e.target.value)}
                  placeholder="e.g., AIICQB-AT-FND-2026-000001 or AIICQB-1004704"
                  className="w-full pl-12 pr-4 py-3.5 bg-white border-[1.5px] border-slate-300/90 hover:border-slate-400 rounded-xl text-xs sm:text-sm font-mono text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#F47716] focus:border-[#F47716] transition-all"
                  required
                />
              </div>

              <button
                type="submit"
                disabled={loading || !certificateId.trim()}
                className="group relative overflow-hidden px-7 py-3.5 rounded-xl bg-gradient-to-r from-[#FF8424] via-[#F47716] to-[#E05804] hover:from-[#FF9038] hover:to-[#C84B02] text-white font-extrabold text-sm shadow-[0_10px_26px_rgba(244,119,22,0.40)] hover:-translate-y-0.5 transition-all flex items-center justify-center gap-2 disabled:opacity-55 disabled:hover:translate-y-0 cursor-pointer flex-shrink-0"
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/35 to-transparent animate-btn-shine"
                />
                {loading ? (
                  <Loader2 className="w-4 h-4 animate-spin relative z-10" />
                ) : (
                  <ShieldCheck className="w-4 h-4 stroke-[2.3] relative z-10" />
                )}
                <span className="relative z-10">Verify Certificate</span>
                <ArrowRight className="w-4 h-4 stroke-[2.5] relative z-10 transition-transform group-hover:translate-x-0.5" />
              </button>
            </div>
          </form>
        </div>

        {/* Live Verification Result Display */}
        {result && (() => {
          const matchedCerts =
            Array.isArray(result.certificates) && result.certificates.length > 0
              ? result.certificates
              : result.certificate
              ? [result.certificate]
              : [];
          const activeCert = matchedCerts[selectedCertIndex] || result.certificate;
          const activeRevoked = Boolean(activeCert?.isRevoked || activeCert?.status === 'Revoked' || result.isRevoked);
          const activeExpired = Boolean(!activeRevoked && (activeCert?.isExpired || activeCert?.status === 'Expired' || result.isExpired));
          const activeValid = Boolean(activeCert && !activeRevoked && !activeExpired && (activeCert.isValid ?? result.isValid));

          const renderCertTabs = () =>
            matchedCerts.length > 1 ? (
              <div className="flex flex-wrap items-center gap-2 pb-4 border-b border-slate-100">
                <span className="text-[11px] font-bold text-[#10264B] mr-1">
                  Candidate Credentials ({matchedCerts.length}):
                </span>
                {matchedCerts.map((c: any, idx: number) => (
                  <button
                    key={c.certificateNo || idx}
                    type="button"
                    onClick={() => setSelectedCertIndex(idx)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                      idx === selectedCertIndex
                        ? 'bg-[#10264B] text-white border-[#10264B]'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-[#F47716]'
                    }`}
                  >
                    {c.certificationLevel || c.credentialLevel || c.certificationCode} • {c.certificateNo}
                  </button>
                ))}
              </div>
            ) : null;

          return (
          <div className="transition-all animate-fadeIn">
            {activeValid && activeCert ? (
              <div className="bg-white rounded-2xl border-2 border-green-500/50 p-6 sm:p-8 shadow-xl space-y-6">
                {renderCertTabs()}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-4 border-b border-gray-100 gap-4">
                  <div className="flex items-center space-x-3">
                    <div className="w-12 h-12 rounded-full bg-green-100 text-green-600 flex items-center justify-center flex-shrink-0">
                      <CheckCircle2 className="w-7 h-7" />
                    </div>
                    <div>
                      <span className="text-xs font-bold text-green-600 uppercase tracking-wider">
                        Authentic Record
                      </span>
                      <h3 className="text-xl font-black text-[#10264B]">Certificate Verified ✓</h3>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => setShowModal(true)}
                      className="px-4 py-2 bg-[#10264B] hover:bg-[#1E3A6E] text-white text-xs font-bold rounded-lg shadow-sm transition-colors flex items-center space-x-2 cursor-pointer"
                    >
                      <Award className="w-4 h-4 text-[#F47716]" />
                      <span>View Full Certificate</span>
                    </button>
                    <button
                      onClick={() => setShowModal(true)}
                      className="px-4 py-2 bg-[#F47716] hover:bg-[#DC660E] text-white text-xs font-bold rounded-lg shadow-sm transition-colors flex items-center space-x-2 cursor-pointer"
                    >
                      <Download className="w-4 h-4" />
                      <span>Download PDF</span>
                    </button>
                  </div>
                </div>

                {/* Data Table */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div className="p-3.5 bg-slate-50 rounded-lg border border-slate-200">
                    <span className="text-gray-400 block font-medium">Candidate Name</span>
                    <span className="text-sm font-bold text-[#10264B]">
                      {activeCert.candidateName}
                    </span>
                  </div>

                  <div className="p-3.5 bg-slate-50 rounded-lg border border-slate-200">
                    <span className="text-gray-400 block font-medium">Certification Title</span>
                    <span className="text-sm font-bold text-[#10264B]">
                      {activeCert.certificationName}
                    </span>
                  </div>

                  <div className="p-3.5 bg-slate-50 rounded-lg border border-slate-200">
                    <span className="text-gray-400 block font-medium">Certificate ID</span>
                    <span className="text-sm font-mono font-bold text-[#F47716]">
                      {activeCert.certificateNo}
                    </span>
                  </div>

                  <div className="p-3.5 bg-slate-50 rounded-lg border border-slate-200">
                    <span className="text-gray-400 block font-medium">Candidate ID</span>
                    <span className="text-sm font-mono font-bold text-[#10264B]">
                      {activeCert.candidateId || 'N/A'}
                    </span>
                  </div>

                  <div className="p-3.5 bg-slate-50 rounded-lg border border-slate-200">
                    <span className="text-gray-400 block font-medium">Credential Level</span>
                    <span className="text-sm font-bold text-[#10264B]">
                      {activeCert.credentialLevel || activeCert.certificationLevel}
                    </span>
                  </div>

                  <div className="p-3.5 bg-slate-50 rounded-lg border border-slate-200">
                    <span className="text-gray-400 block font-medium">Date of Issue</span>
                    <span className="text-sm font-bold text-gray-700">
                      {activeCert.issueDateFormatted || activeCert.issueDate}
                    </span>
                  </div>

                  <div className="p-3.5 bg-slate-50 rounded-lg border border-slate-200 sm:col-span-2">
                    <span className="text-gray-400 block font-medium">Validity Standing</span>
                    <span className="text-sm font-bold text-green-600">
                      Active • Valid until{' '}
                      {activeCert.validUntilFormatted || activeCert.validUntil || activeCert.expiryDate}
                    </span>
                    {activeCert.verificationHash && (
                      <p className="text-[11px] font-mono text-slate-500 mt-1 truncate">
                        SHA-256 Registry Seal: {activeCert.verificationHash}
                      </p>
                    )}
                  </div>
                </div>

                <p className="text-[11px] text-gray-400 italic text-center pt-2">
                  This verification check confirms that the credential was awarded by AIICQB under
                  its independent professional assessment framework.
                </p>
              </div>
            ) : activeRevoked ? (
              <div className="bg-white rounded-2xl border-2 border-red-500/50 p-6 sm:p-8 shadow-xl space-y-6">
                {renderCertTabs()}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-4 border-b border-red-100 gap-4">
                  <div className="flex items-center space-x-3">
                    <div className="w-12 h-12 rounded-full bg-red-100 text-red-600 flex items-center justify-center flex-shrink-0">
                      <AlertCircle className="w-7 h-7" />
                    </div>
                    <div>
                      <span className="text-xs font-bold text-red-600 uppercase tracking-wider">
                        Credential Status: Revoked
                      </span>
                      <h3 className="text-xl font-black text-[#10264B]">
                        Certificate Invalid / Revoked
                      </h3>
                    </div>
                  </div>
                  <span className="px-3 py-1 bg-red-600 text-white text-xs font-bold rounded-full">
                    Revoked by Board
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div className="p-3.5 bg-red-50/50 rounded-lg border border-red-200">
                    <span className="text-gray-400 block font-medium">Certificate ID</span>
                    <span className="text-sm font-mono font-bold text-red-800">{activeCert?.certificateNo || certificateId}</span>
                  </div>
                  <div className="p-3.5 bg-red-50/50 rounded-lg border border-red-200">
                    <span className="text-gray-400 block font-medium">Candidate Name</span>
                    <span className="text-sm font-bold text-gray-800">
                      {activeCert?.candidateName || 'Unknown'}
                    </span>
                  </div>
                  <div className="p-3.5 bg-red-50/50 rounded-lg border border-red-200 sm:col-span-2">
                    <span className="text-gray-400 block font-medium">Reason for Revocation</span>
                    <span className="text-sm text-red-700 font-medium">
                      {activeCert?.revocationReason ||
                        (result as any).revocationReason ||
                        'This credential has been formally revoked by the AIICQB Ethics & Certification Standards Committee and is invalid.'}
                    </span>
                  </div>
                </div>
              </div>
            ) : activeExpired && activeCert ? (
              <div className="bg-white rounded-2xl border-2 border-amber-500/60 p-6 sm:p-8 shadow-xl space-y-4">
                {renderCertTabs()}
                <div className="flex items-center justify-between pb-3 border-b border-amber-100">
                  <div>
                    <span className="text-xs font-bold text-amber-700 uppercase tracking-wider">Validity Expired</span>
                    <h3 className="text-xl font-black text-[#10264B]">Credential Term Expired</h3>
                  </div>
                  <span className="px-3 py-1 bg-amber-500 text-white text-xs font-bold rounded-full">Expired</span>
                </div>
                <p className="text-xs text-slate-600">
                  Certificate <span className="font-mono font-bold">{activeCert.certificateNo}</span> for{' '}
                  <span className="font-bold">{activeCert.candidateName}</span> expired on{' '}
                  <span className="font-bold">{activeCert.expiryDate || activeCert.validUntil}</span>.
                </p>
              </div>
            ) : result.candidateFound && !result.hasIssuedCertificates ? (
              <div className="bg-white rounded-2xl border border-blue-200 p-8 text-center space-y-3 shadow-sm">
                <span className="inline-block px-3 py-1 rounded-full bg-blue-50 text-[#10264B] text-xs font-bold">
                  Registered Candidate Standing: {result.candidateProfile?.candidateId}
                </span>
                <h3 className="text-lg font-bold text-[#10264B]">{result.candidateProfile?.fullName}</h3>
                <p className="text-xs text-gray-600 max-w-md mx-auto">{result.message}</p>
              </div>
            ) : (
              <div className="bg-white rounded-2xl border border-red-200 p-8 text-center space-y-4 shadow-sm">
                <div className="w-12 h-12 rounded-full bg-red-100 text-red-600 flex items-center justify-center mx-auto">
                  <AlertCircle className="w-6 h-6" />
                </div>
                <h3 className="text-lg font-bold text-[#10264B]">No Verified Credential Found</h3>
                <p className="text-xs text-gray-600 max-w-md mx-auto">
                  {result.message ||
                    'The specified Certificate ID or Candidate ID does not match any active record in the AIICQB central database.'}
                </p>
              </div>
            )}
          </div>
          );
        })()}

        {/* --------------------------------------------------------------- */}
        {/* 3-COLUMN TRUST STRIP                                            */}
        {/* --------------------------------------------------------------- */}
        <section className="max-w-4xl mx-auto pt-3 pb-6 sm:pt-4 sm:pb-8">
          <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200/90">
            <div className="flex items-center justify-center gap-3.5 py-4 sm:py-2 px-4">
              <ShieldCheck className="w-9 h-9 text-[#F47716] stroke-[1.9] flex-shrink-0" />
              <div className="text-left leading-tight">
                <p className="text-sm sm:text-[15px] font-extrabold text-[#0B1B36]">
                  Authentic &amp; Secure
                </p>
                <p className="text-sm sm:text-[15px] font-extrabold text-[#0B1B36]">Verification</p>
              </div>
            </div>

            <div className="flex items-center justify-center gap-3.5 py-4 sm:py-2 px-4">
              <Zap className="w-9 h-9 text-[#F47716] stroke-[1.9] flex-shrink-0" />
              <div className="text-left leading-tight">
                <p className="text-sm sm:text-[15px] font-extrabold text-[#0B1B36]">Real-Time</p>
                <p className="text-sm sm:text-[15px] font-extrabold text-[#0B1B36]">Status Check</p>
              </div>
            </div>

            <div className="flex items-center justify-center gap-3.5 py-4 sm:py-2 px-4">
              <Award className="w-9 h-9 text-[#F47716] stroke-[1.9] flex-shrink-0" />
              <div className="text-left leading-tight">
                <p className="text-sm sm:text-[15px] font-extrabold text-[#0B1B36]">
                  Official AIICQB
                </p>
                <p className="text-sm sm:text-[15px] font-extrabold text-[#0B1B36]">Credentials</p>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Modal View */}
      {showModal && (result?.certificates?.[selectedCertIndex] || result?.certificate) && (
        <Suspense fallback={null}>
          <CertificateModal
            certificate={result?.certificates?.[selectedCertIndex] || result.certificate}
            onClose={() => setShowModal(false)}
          />
        </Suspense>
      )}
    </div>
  );
};
