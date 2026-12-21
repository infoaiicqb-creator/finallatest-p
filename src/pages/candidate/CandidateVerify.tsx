import React, { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../services/api';
import { CertificateModal } from '../../components/CertificateModal';
import {
  ShieldCheck,
  Search,
  CheckCircle2,
  AlertCircle,
  Award,
  Loader2,
  User,
  QrCode,
  CalendarCheck,
  CreditCard,
} from 'lucide-react';

export const CandidateVerify: React.FC = () => {
  const { user, candidate } = useAuth();
  const [searchParams] = useSearchParams();
  const [verifyMode, setVerifyMode] = useState<'certificate' | 'candidate'>('certificate');
  const [certId, setCertId] = useState(searchParams.get('id') || '');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<any>(null);
  const [showModal, setShowModal] = useState(false);

  useEffect(() => {
    let isMounted = true;

    const queryId = searchParams.get('id');
    if (queryId) {
      setCertId(queryId);
      performVerify(queryId);
      return;
    }

    const fetchInitialData = async () => {
      try {
        const certRes = await api.getMyCertificates().catch(() => ({ success: false, certificates: [] }));

        if (!isMounted) return;

        if (certRes && certRes.success && certRes.certificates && certRes.certificates.length > 0) {
          const firstCertNo = certRes.certificates[0].certificateNo || certRes.certificates[0].certificateNumber;
          if (firstCertNo && !certId) {
            setCertId(firstCertNo);
            performVerify(firstCertNo);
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
  }, [user, candidate, searchParams]);

  const performVerify = async (idToVerify: string) => {
    if (!idToVerify || !idToVerify.trim()) return;

    try {
      setLoading(true);
      setResult(null);
      const res = await api.verifyCertificate(idToVerify.trim());
      setResult(res);
    } catch (err: any) {
      setResult({
        isValid: false,
        message: err.message || 'No record matching this Certificate ID or Candidate ID was found in the official registry.',
      });
    } finally {
      setLoading(false);
    }
  };

  const handleVerify = (e: React.FormEvent) => {
    e.preventDefault();
    performVerify(certId);
  };

  const myCandidateId = user?.candidateId || candidate?.candidateId || '';

  return (
    <div className="max-w-3xl mx-auto space-y-6">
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

          {/* Framed AIICQB Certificate + Magnifying Glass SVG */}
          <svg viewBox="0 0 118 90" className="w-[96px] h-[74px] flex-shrink-0" aria-hidden="true">
            <ellipse cx="60" cy="48" rx="50" ry="34" fill="#FFF4E6" opacity="0.8" />
            {/* Laurel Leaves */}
            <path d="M18 58 Q10 42 18 26 M18 48 L12 44 M16 38 L11 33 M20 56 L13 54" stroke="#EAB308" strokeWidth="2.2" fill="none" strokeLinecap="round" />
            <path d="M96 58 Q104 42 96 26 M96 48 L102 44 M98 38 L103 33 M94 56 L101 54" stroke="#EAB308" strokeWidth="2.2" fill="none" strokeLinecap="round" />
            {/* Certificate Frame */}
            <rect x="24" y="14" width="66" height="50" rx="5" fill="#FFFFFF" stroke="#F59E0B" strokeWidth="2" />
            <text x="57" y="27" textAnchor="middle" fill="#081B3A" fontSize="9.5" fontWeight="900" fontFamily="system-ui, sans-serif">
              AIICQB
            </text>
            <line x1="34" y1="35" x2="72" y2="35" stroke="#CBD5E1" strokeWidth="2.2" strokeLinecap="round" />
            <line x1="34" y1="42" x2="66" y2="42" stroke="#CBD5E1" strokeWidth="2.2" strokeLinecap="round" />
            <line x1="34" y1="49" x2="56" y2="49" stroke="#CBD5E1" strokeWidth="2.2" strokeLinecap="round" />
            {/* Ribbon Medal */}
            <path d="M51 62 L47 78 L54 73 L57 78 L57 62 Z" fill="#F97316" />
            <path d="M63 62 L67 78 L60 73 L57 78 L57 62 Z" fill="#EA580C" />
            <circle cx="57" cy="59" r="9" fill="#F97316" stroke="#FFFFFF" strokeWidth="1.5" />
            <circle cx="57" cy="59" r="4" fill="#FDE047" />
            {/* Blue Magnifier + Green Check */}
            <line x1="88" y1="58" x2="103" y2="73" stroke="#1D4ED8" strokeWidth="5" strokeLinecap="round" />
            <circle cx="80" cy="48" r="15" fill="#FFFFFF" stroke="#2563EB" strokeWidth="3.5" />
            <circle cx="80" cy="48" r="10.5" fill="#16A34A" />
            <path d="M75 48.5 L78.5 52 L85.5 44.5" fill="none" stroke="#FFFFFF" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>

        {/* 2 Mode Switcher Pills: Verify Certificate | Verify Candidate */}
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
              if (myCandidateId && (!certId || !certId.toUpperCase().startsWith('AICQB'))) {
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
        <div className="bg-white rounded-2xl border border-slate-200/90 p-3.5 shadow-[0_6px_20px_rgba(15,23,42,0.06)]">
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
                      ? `e.g. ${myCandidateId || 'AIICQB-1012944'} or AIICQB-AT-CP-2026-000123`
                      : 'e.g. AIICQB-AT-CP-2026-000123 or AIICQB-1012944'
                  }
                  className="w-full pl-9 pr-11 py-2.5 text-[11.5px] font-mono bg-slate-50/70 border border-slate-200 rounded-full text-[#081B3A] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#F47716]"
                />
                <button
                  type="button"
                  title="Fill your Candidate ID"
                  onClick={() => {
                    if (myCandidateId) {
                      setCertId(myCandidateId);
                      performVerify(myCandidateId);
                    }
                  }}
                  className="absolute right-2.5 p-1.5 text-[#081B3A] border-l border-slate-200 pl-2 hover:text-[#F47716] cursor-pointer"
                  aria-label="Quick fill ID"
                >
                  <QrCode className="w-4 h-4" />
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 rounded-full bg-gradient-to-r from-[#FF9A1F] via-[#F47716] to-[#DE5400] text-white font-black text-[13.5px] shadow-[0_6px_14px_rgba(244,119,22,0.3)] active:scale-[0.98] transition-all flex items-center justify-center gap-2 disabled:opacity-75 cursor-pointer"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4.5 h-4.5" />}
              <span>Verify Credential</span>
            </button>
          </form>
        </div>

        {/* Dynamic Result Section on Mobile */}
        {result && result.isValid && result.certificate && (
          <div className="bg-white rounded-2xl border-2 border-emerald-500 p-3.5 shadow-md space-y-3">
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
                <span className="font-bold text-[#081B3A]">{result.certificate.candidateName}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[9.5px] font-bold uppercase">Certification</span>
                <span className="font-bold text-[#081B3A]">{result.certificate.certificationName}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[9.5px] font-bold uppercase">Certificate ID</span>
                <span className="font-mono font-bold text-[#F47716] break-all">{result.certificate.certificateNo}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[9.5px] font-bold uppercase">Candidate ID</span>
                <span className="font-mono font-semibold text-slate-700">{result.certificate.candidateId || 'N/A'}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[9.5px] font-bold uppercase">Issued On</span>
                <span className="font-semibold text-slate-700">
                  {result.certificate.issueDateFormatted || result.certificate.issueDate}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block text-[9.5px] font-bold uppercase">Valid Till</span>
                <span className="font-bold text-emerald-700">
                  {result.certificate.validUntilFormatted || result.certificate.validUntil}
                </span>
              </div>
            </div>
          </div>
        )}

        {result && !result.isValid && (
          <div className="bg-white rounded-2xl border border-red-200 p-4 text-center space-y-1.5 shadow-xs">
            <AlertCircle className="w-7 h-7 text-red-500 mx-auto" />
            <h4 className="text-xs font-black text-slate-800">Verification Not Found</h4>
            <p className="text-[11px] text-slate-500 leading-snug">
              {result.message || 'No matching record was found in the official registry.'}
            </p>
          </div>
        )}

        {/* Why Verify? Soft Blue Info Banner */}
        <div className="rounded-2xl bg-gradient-to-r from-[#F0F7FF] via-[#E8F2FF] to-[#F4F8FF] border border-[#CFE0FA] p-3.5 flex items-center gap-3 shadow-2xs">
          {/* Document Checkmark Graphic */}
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
      {/* DESKTOP VIEW (>= 768px) — Preserved Intact                            */}
      {/* ===================================================================== */}
      <div className="hidden md:block space-y-6">
        {/* Header */}
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-[#10264B]">Certificate Verification</h1>
          <p className="text-xs text-gray-500 mt-0.5">
            Verify the authenticity and active standing of any AICQB certificate or candidate credential.
          </p>
        </div>

      {/* Input Box */}
      <div className="bg-white rounded-2xl border border-gray-200 p-6 sm:p-8 shadow-sm space-y-4">
        <form onSubmit={handleVerify} className="space-y-4">
          <div>
            <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1.5">
              Enter Certificate ID or Candidate ID
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-3" />
              <input
                type="text"
                value={certId}
                onChange={(e) => setCertId(e.target.value)}
                placeholder="e.g. AIICQB-AT-FND-2026-000001 or AIICQB-1012944"
                className="w-full pl-10 pr-3.5 py-2.5 text-xs sm:text-sm font-mono bg-slate-50 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#F47716]"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading || !certId.trim()}
            className="w-full py-3 bg-[#F47716] hover:bg-[#DC660E] text-white font-bold text-xs rounded-lg shadow-md transition-all flex items-center justify-center space-x-2 disabled:opacity-50 cursor-pointer"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
            <span>Verify Credential</span>
          </button>
        </form>
      </div>

      {/* Result Card */}
      {result && result.isValid && result.certificate && (
        <div className="bg-white rounded-2xl border-2 border-green-500 p-6 sm:p-8 shadow-lg space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-4 border-b border-gray-100 gap-3">
            <div className="flex items-center space-x-3">
              <div className="w-10 h-10 rounded-full bg-green-100 text-green-600 flex items-center justify-center flex-shrink-0">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-bold text-[#10264B]">Certificate Verified ✓</h3>
                <p className="text-[11px] text-green-600 font-semibold">Active Official Credential</p>
              </div>
            </div>

            <button
              onClick={() => setShowModal(true)}
              className="px-3.5 py-2 bg-[#10264B] hover:bg-[#1E3A6E] text-white text-xs font-bold rounded-lg shadow-sm transition-colors flex items-center space-x-1.5 cursor-pointer self-start sm:self-auto"
            >
              <Award className="w-4 h-4 text-[#F47716]" />
              <span>View Full Certificate</span>
            </button>
          </div>

          <div className="flex flex-col sm:flex-row items-start sm:items-center space-y-4 sm:space-y-0 sm:space-x-6">
            {/* Thumbnail */}
            <div
              onClick={() => setShowModal(true)}
              className="w-32 h-24 bg-slate-50 border-2 border-[#D4AF37] rounded-lg p-2 flex flex-col justify-between cursor-pointer shadow-sm hover:shadow-md transition-shadow flex-shrink-0"
            >
              <div className="flex justify-between items-center text-[7px] text-gray-400 font-bold uppercase">
                <span>AICQB</span>
                <span>CERTIFIED</span>
              </div>
              <div className="text-center">
                <p className="text-[8px] font-bold text-[#10264B] leading-tight truncate">
                  {result.certificate.certificationName}
                </p>
                <p className="text-[7px] text-[#F47716] font-mono">{result.certificate.certificationCode}</p>
              </div>
              <div className="text-center text-[6px] text-gray-400 border-t border-gray-200 pt-0.5">
                View Full
              </div>
            </div>

            {/* Details Table */}
            <div className="space-y-1.5 text-xs flex-1">
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <span className="text-gray-400 block text-[10px]">Candidate Name:</span>
                  <span className="font-bold text-[#10264B]">{result.certificate.candidateName}</span>
                </div>
                <div>
                  <span className="text-gray-400 block text-[10px]">Certification:</span>
                  <span className="font-bold text-[#10264B]">{result.certificate.certificationName}</span>
                </div>
                <div>
                  <span className="text-gray-400 block text-[10px]">Certificate ID:</span>
                  <span className="font-mono font-bold text-[#F47716]">{result.certificate.certificateNo}</span>
                </div>
                <div>
                  <span className="text-gray-400 block text-[10px]">Candidate ID:</span>
                  <span className="font-mono font-medium text-gray-700">{result.certificate.candidateId || 'N/A'}</span>
                </div>
                <div>
                  <span className="text-gray-400 block text-[10px]">Issued On:</span>
                  <span className="font-medium text-gray-700">
                    {result.certificate.issueDateFormatted || result.certificate.issueDate}
                  </span>
                </div>
                <div>
                  <span className="text-gray-400 block text-[10px]">Valid Till:</span>
                  <span className="font-medium text-green-700 font-semibold">
                    {result.certificate.validUntilFormatted || result.certificate.validUntil}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {result && !result.isValid && (
        <div className="bg-white rounded-xl border border-red-200 p-6 text-center space-y-2">
          <AlertCircle className="w-8 h-8 text-red-500 mx-auto" />
          <h4 className="text-sm font-bold text-gray-800">Verification Not Found</h4>
          <p className="text-xs text-gray-500">{result.message || 'No matching record was found in the official registry.'}</p>
        </div>
      )}
      </div>

      {showModal && result?.certificate && (
        <CertificateModal certificate={result.certificate} onClose={() => setShowModal(false)} />
      )}
    </div>
  );
};
