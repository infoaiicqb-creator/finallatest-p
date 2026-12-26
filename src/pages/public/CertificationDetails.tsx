import React, { useState, useEffect } from 'react';
import { useParams, Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../services/api';
import { Certification } from '../../types';
import { formatUsd, getUsdPrice } from '../../utils/currency';
import { useAuth } from '../../context/AuthContext';
import { useFirestoreRealtimeSync } from '../../hooks/useFirestoreRealtimeSync';
import { getPortalCache, setPortalCache } from '../../utils/portalDataCache';
import { RazorpayModal } from '../../components/RazorpayModal';
import { SelectExamLevelModal } from '../../components/SelectExamLevelModal';
import {
  Award,
  CheckCircle2,
  Clock,
  BookOpen,
  Calendar,
  FileText,
  ShieldCheck,
  ChevronRight,
  Loader2,
  Layers,
  ArrowRight,
} from 'lucide-react';

export const CertificationDetails: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialCachedCert = React.useMemo(() => {
    if (!id) return null;
    const detailHit = getPortalCache<Certification>('public', `cert_detail:${id}`);
    if (detailHit) return detailHit;
    const listHit = getPortalCache<{ certifications?: Certification[] }>('public', 'pricing_all');
    const target = id.toLowerCase();
    return (
      listHit?.certifications?.find(
        (c) => String(c.id || '').toLowerCase() === target || String(c.code || '').toLowerCase() === target
      ) || null
    );
  }, [id]);
  const [cert, setCert] = useState<Certification | null>(initialCachedCert);
  const [loading, setLoading] = useState(!initialCachedCert);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showLevelModal, setShowLevelModal] = useState(false);
  const [enrollLevelData, setEnrollLevelData] = useState<any>(null);
  const [showCheckout, setShowCheckout] = useState(false);
  const [enrolledStatus, setEnrolledStatus] = useState<'none' | 'enrolled' | 'completed'>('none');

  useEffect(() => {
    if (!user || !cert) {
      setEnrolledStatus('none');
      return;
    }
    api.getCandidateCertificationStatus().then((res) => {
      if (res?.success) {
        const normC = (v?: string) => (v || '').replace(/®/g, '').trim().toLowerCase();
        const isComp = (res.completedCertIds || []).some(
          (cid: string) => cid === cert.id || normC(cid) === normC(cert.code)
        );
        const isEnr = !isComp && (res.enrolledCertIds || []).some(
          (cid: string) => cid === cert.id || normC(cid) === normC(cert.code)
        );
        setEnrolledStatus(isComp ? 'completed' : isEnr ? 'enrolled' : 'none');
      }
    }).catch(() => { });
  }, [user, cert]);

  useEffect(() => {
    if (id) {
      loadCertification();
    }
  }, [id]);

  useFirestoreRealtimeSync(
    ['certifications', 'examLevels', 'systemSettings'],
    () => {
      if (id) loadCertification(true);
    },
    [id]
  );

  // Handle post-login redirection with preserved certification
  useEffect(() => {
    if (searchParams.get('enroll') && cert) {
      if (!user) {
        navigate(
          `/login?redirect=${encodeURIComponent(`/certifications/${id}?enroll=true`)}&enroll=${cert.id}&certName=${encodeURIComponent(cert.name)}&message=${encodeURIComponent('Please log in or create your account to continue with certification enrollment.')}`,
          { replace: true }
        );
      } else {
        setShowCheckout(true);
      }
    }
  }, [searchParams, cert, user, id, navigate]);

  const loadCertification = async (silent = false) => {
    try {
      if (!silent && !cert) setLoading(true);
      setLoadError(null);
      const [detailRes, pricingRes] = await Promise.all([
        api.getCertificationById(id!).catch(() => null),
        api.getCertificationPricing({ certificationId: id!, publicOnly: 'true' }).catch(() => null),
      ]);
      const baseCert = detailRes?.success && detailRes.certification ? detailRes.certification : null;
      const pricedCert =
        pricingRes?.success && Array.isArray(pricingRes.certifications) && pricingRes.certifications.length > 0
          ? pricingRes.certifications[0]
          : null;
      if (baseCert || pricedCert) {
        const mergedCert = {
          ...(baseCert || {}),
          ...(pricedCert || {}),
          levels: pricedCert?.levels || baseCert?.levels || [],
          syllabus: baseCert?.syllabus || pricedCert?.syllabus || [],
          questionsCount: baseCert?.questionsCount ?? pricedCert?.questionCount,
        } as Certification;
        setCert(mergedCert);
        if (id) setPortalCache('public', `cert_detail:${id}`, mergedCert);
      } else {
        setLoadError('Unable to load certification pricing from database.');
      }
    } catch (err: any) {
      console.error('Failed to load certification details:', err);
      setLoadError(err?.message || 'Unable to load certification details.');
    } finally {
      setLoading(false);
    }
  };

  const handleEnrollClick = () => {
    if (!user) {
      navigate(
        `/login?redirect=${encodeURIComponent(`/certifications/${id}?enroll=true`)}&enroll=${cert?.id || id}&certName=${encodeURIComponent(cert?.name || '')}&message=${encodeURIComponent('Please log in or create your account to continue with certification enrollment.')}`
      );
      return;
    }
    if (enrolledStatus === 'completed') {
      navigate('/portal/certificates');
      return;
    }
    if (enrolledStatus === 'enrolled') {
      navigate('/portal/exams');
      return;
    }
    setShowCheckout(true);
  };

  if (loading && !cert) {
    return null;
  }

  if (!cert) {
    return (
      <div className="max-w-md mx-auto py-20 text-center space-y-4">
        <h2 className="text-xl font-bold text-[#10264B]">
          {loadError ? 'Unable to Load Certification Pricing' : 'Certification Not Found'}
        </h2>
        <p className="text-xs text-gray-500">
          {loadError || 'The requested certification program could not be located.'}
        </p>
        <div className="flex items-center justify-center gap-3">
          {loadError && (
            <button
              type="button"
              onClick={() => loadCertification(false)}
              className="px-4 py-2 rounded-lg bg-[#F47716] text-white text-xs font-bold cursor-pointer"
            >
              Retry
            </button>
          )}
          <Link to="/certifications" className="text-xs font-semibold text-[#F47716] hover:underline">
            &larr; Back to Certifications
          </Link>
        </div>
      </div>
    );
  }

  const approvedPriceUsd = getUsdPrice(cert, 0);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      {/* Breadcrumbs */}
      <nav className="flex items-center space-x-2 text-xs text-gray-500">
        <Link to="/" className="hover:text-[#F47716]">Home</Link>
        <ChevronRight className="w-3.5 h-3.5" />
        <Link to="/certifications" className="hover:text-[#F47716]">Certifications</Link>
        <ChevronRight className="w-3.5 h-3.5" />
        <span className="text-[#10264B] font-semibold">{cert.name}</span>
      </nav>

      {/* Program Header */}
      <div className="bg-white rounded-2xl border border-gray-200 p-6 sm:p-8 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div className="flex items-start space-x-4">
          <div className="w-16 h-16 rounded-2xl bg-orange-50 border border-orange-200 flex items-center justify-center text-[#F47716] flex-shrink-0">
            <Award className="w-8 h-8" />
          </div>
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-bold px-2.5 py-0.5 bg-orange-100 text-[#F47716] rounded">
                {cert.code}
              </span>
              <span className="text-xs font-semibold px-2.5 py-0.5 bg-slate-100 text-slate-700 rounded">
                {cert.level}
              </span>
              <span className="text-xs font-medium text-gray-400">• Domain: {cert.domain}</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-[#10264B]">{cert.name}</h1>
            <p className="text-xs sm:text-sm text-gray-600 max-w-2xl">{cert.description}</p>
          </div>
        </div>

        {/* Enroll Callout */}
        <div className="md:text-right flex-shrink-0 space-y-2 border-t md:border-t-0 md:border-l border-gray-100 pt-4 md:pt-0 md:pl-6">
          <p className="text-xs text-gray-400 font-medium">Standard Examination Fee</p>
          <p className="text-3xl font-black text-[#10264B]">
            {approvedPriceUsd > 0 ? (
              <>
                {formatUsd(approvedPriceUsd)}{' '}
                <span className="text-xs font-bold text-slate-400 uppercase align-middle">USD</span>
              </>
            ) : (
              <span className="text-base text-rose-600">Price unavailable</span>
            )}
          </p>
          <p className="text-[10px] text-slate-500">All-inclusive certification examination fee</p>
          <button
            onClick={handleEnrollClick}
            className={`w-full md:w-auto px-8 py-3 text-white font-bold text-xs rounded-lg shadow-md hover:shadow-lg transition-all cursor-pointer ${
              enrolledStatus === 'completed'
                ? 'bg-emerald-600 hover:bg-emerald-700'
                : enrolledStatus === 'enrolled'
                  ? 'bg-[#10264B] hover:bg-[#1E3A6E]'
                  : 'bg-[#F47716] hover:bg-[#DC660E]'
            }`}
          >
            {enrolledStatus === 'completed'
              ? 'View Certificate >'
              : enrolledStatus === 'enrolled'
                ? 'Go to My Exams (Start / Retake) >'
                : 'Enroll Now >'}
          </button>
        </div>
      </div>

      {/* Simplified Content Layout (No Syllabus Section) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        <div className="lg:col-span-8 space-y-6">
          {/* Exam Overview & Specifications */}
          <div className="bg-white rounded-2xl border border-gray-200 p-6 sm:p-8 space-y-6 shadow-xs">
            <div>
              <h2 className="text-base sm:text-lg font-extrabold text-[#10264B] mb-3">Examination Specifications</h2>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200">
                  <span className="text-gray-400 block font-medium">Duration</span>
                  <span className="text-sm font-bold text-[#10264B] mt-0.5 block">{cert.duration}</span>
                </div>
                <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200">
                  <span className="text-gray-400 block font-medium">Passing Score</span>
                  <span className="text-sm font-bold text-emerald-700 mt-0.5 block">{cert.passingCriteria}%</span>
                </div>
                <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200">
                  <span className="text-gray-400 block font-medium">Validity</span>
                  <span className="text-sm font-bold text-[#10264B] mt-0.5 block">{cert.validityYears} Years</span>
                </div>
                <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200">
                  <span className="text-gray-400 block font-medium">Format</span>
                  <span className="text-sm font-bold text-[#10264B] mt-0.5 block">Online Proctored</span>
                </div>
              </div>
              {cert.examPattern && (
                <p className="text-xs sm:text-sm text-gray-600 mt-3 leading-relaxed">
                  {cert.examPattern}
                </p>
              )}
            </div>

            {cert.learningObjectives && cert.learningObjectives.length > 0 && (
              <div className="pt-5 border-t border-gray-100">
                <h3 className="text-base font-bold text-[#10264B] mb-3">Key Competencies Validated</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {cert.learningObjectives.map((obj, i) => (
                    <div key={i} className="flex items-start space-x-2.5 text-xs sm:text-sm text-gray-700">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0 mt-0.5" />
                      <span>{obj}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {cert.eligibility && (
              <div className="pt-5 border-t border-gray-100">
                <h3 className="text-base font-bold text-[#10264B] mb-2">Eligibility</h3>
                <p className="text-xs sm:text-sm text-gray-600 leading-relaxed">{cert.eligibility}</p>
              </div>
            )}

            <div className="pt-5 border-t border-gray-100">
              <h3 className="text-base font-bold text-[#10264B] mb-2">Credential Recognition</h3>
              <p className="text-xs sm:text-sm text-gray-600 leading-relaxed">
                Passing this examination awards the official {cert.code} credential registered in the AIICQB Global
                Registry with instant QR verification for employers, LinkedIn, and portfolios.
              </p>
            </div>
          </div>
        </div>

        {/* Right Sticky Enrollment Card */}
        <div className="lg:col-span-4 space-y-6">
          <div className="bg-white rounded-2xl border border-gray-200 p-6 shadow-sm space-y-4 sticky top-28">
            <h3 className="font-bold text-sm text-[#10264B] uppercase tracking-wider">Candidate Enrollment</h3>
            <div className="border-b border-gray-100 pb-4">
              {approvedPriceUsd > 0 ? (
                <>
                  <span className="text-3xl font-black text-[#10264B]">{formatUsd(approvedPriceUsd)}</span>
                  <span className="text-xs font-bold text-slate-500 ml-1">USD</span>
                  <span className="text-xs text-gray-400 ml-1.5">all inclusive</span>
                </>
              ) : (
                <span className="text-sm font-bold text-rose-600">Price unavailable from database</span>
              )}
            </div>

            <ul className="space-y-2 text-xs text-gray-600">
              <li className="flex items-center space-x-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-green-600 flex-shrink-0" />
                <span>Online Proctored Exam Seat</span>
              </li>
              <li className="flex items-center space-x-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-green-600 flex-shrink-0" />
                <span>Verifiable Digital Certificate &amp; QR Badge</span>
              </li>
              <li className="flex items-center space-x-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-green-600 flex-shrink-0" />
                <span>Razorpay Secured Instant Checkout</span>
              </li>
            </ul>

            <button
              onClick={handleEnrollClick}
              className="w-full py-3.5 bg-[#F47716] hover:bg-[#DC660E] text-white font-bold text-xs rounded-lg shadow-md transition-all flex items-center justify-center space-x-2 cursor-pointer"
            >
              <span>Enroll in Program</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Select Exam Level Modal */}
      {showLevelModal && cert && (
        <SelectExamLevelModal
          certification={cert}
          onClose={() => {
            setShowLevelModal(false);
            if (searchParams.get('enroll')) {
              const newParams = new URLSearchParams(searchParams);
              newParams.delete('enroll');
              newParams.delete('certName');
              newParams.delete('message');
              setSearchParams(newParams, { replace: true });
            }
          }}
          onContinue={(selectedLevel) => {
            setEnrollLevelData(selectedLevel);
            setShowLevelModal(false);
            setShowCheckout(true);
          }}
        />
      )}

      {/* Razorpay Modal Trigger */}
      {showCheckout && cert && (
        <RazorpayModal
          certificationId={cert.id}
          certificationName={cert.name}
          certificationCode={enrollLevelData?.code || cert.code}
          certificationLevel={enrollLevelData?.levelName || cert.level}
          amount={enrollLevelData?.amount ?? cert.examFee}
          amountUSD={enrollLevelData?.amountUSD ?? cert.examFeeUSD}
          currency={cert.currency}
          onSuccess={() => {
            // Keep RazorpayModal open so the candidate sees the Payment Completed Successfully message & receipt
          }}
          onClose={() => {
            setShowCheckout(false);
            setEnrollLevelData(null);
            if (searchParams.get('enroll')) {
              const newParams = new URLSearchParams(searchParams);
              newParams.delete('enroll');
              newParams.delete('certName');
              newParams.delete('message');
              setSearchParams(newParams, { replace: true });
            }
          }}
        />
      )}
    </div>
  );
};

