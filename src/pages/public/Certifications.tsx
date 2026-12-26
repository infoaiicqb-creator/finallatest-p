import React, { useState, useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../services/api';
import { Certification } from '../../types';
import { useAuth } from '../../context/AuthContext';
import { useCertificationPricing } from '../../hooks/useCertificationPricing';
import { RazorpayModal } from '../../components/RazorpayModal';
import { SelectExamLevelModal } from '../../components/SelectExamLevelModal';
import {
  Search,
  ArrowRight,
  Loader2,
  Award,
  X,
  LayoutGrid,
  Settings,
  Database,
  Cloud,
  BarChart3,
  Code2,
  ShieldCheck,
  Layers,
  Clock,
  Monitor,
  GraduationCap,
} from 'lucide-react';

export const Certifications: React.FC = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [searchTerm, setSearchTerm] = useState(searchParams.get('q') || '');
  const [selectedDomain, setSelectedDomain] = useState(searchParams.get('domain') || 'All');
  const {
    certifications,
    loading,
    error: pricingError,
    reload: reloadPricing,
  } = useCertificationPricing({
    domain: selectedDomain,
    search: searchTerm,
    publicOnly: true,
  });
  const [selectedForLevelModal, setSelectedForLevelModal] = useState<Certification | null>(null);
  const [selectedForEnroll, setSelectedForEnroll] = useState<any>(null);
  const [enrolledCertIds, setEnrolledCertIds] = useState<string[]>([]);
  const [completedCertIds, setCompletedCertIds] = useState<string[]>([]);

  useEffect(() => {
    if (!user) {
      setEnrolledCertIds([]);
      setCompletedCertIds([]);
      return;
    }
    api.getCandidateCertificationStatus().then((res) => {
      if (res?.success) {
        setEnrolledCertIds(res.enrolledCertIds || []);
        setCompletedCertIds(res.completedCertIds || []);
      }
    }).catch(() => { });
  }, [user]);

  const normCodeStr = (v?: string) => (v || '').replace(/®/g, '').trim().toLowerCase();
  const isAlreadyCompleted = (cert: Certification) =>
    completedCertIds.some((cid) => cid === cert.id || normCodeStr(cid) === normCodeStr(cert.code));
  const isAlreadyEnrolledActive = (cert: Certification) =>
    !isAlreadyCompleted(cert) &&
    enrolledCertIds.some((cid) => cid === cert.id || normCodeStr(cid) === normCodeStr(cert.code));

  const [domainTabs, setDomainTabs] = useState<Array<{ label: string; value: string; icon: any }>>([
    { label: 'All', value: 'All', icon: LayoutGrid },
  ]);

  useEffect(() => {
    api
      .getCertificationDomains({ status: 'Active' })
      .then((res) => {
        if (res?.success && Array.isArray(res.domains)) {
          const iconForDomain = (name = '') => {
            const lower = name.toLowerCase();
            if (lower.includes('test') || lower.includes('qa')) return Settings;
            if (lower.includes('ai') || lower.includes('data')) return Database;
            if (lower.includes('cloud')) return Cloud;
            if (lower.includes('business') || lower.includes('manage')) return BarChart3;
            if (lower.includes('security') || lower.includes('cyber')) return ShieldCheck;
            return Code2;
          };
          setDomainTabs([
            { label: 'All', value: 'All', icon: LayoutGrid },
            ...res.domains.map((d: any) => ({
              label: d.name,
              value: d.name,
              icon: iconForDomain(d.name),
            })),
          ]);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const domainFromUrl = searchParams.get('domain');
    if (domainFromUrl !== null) {
      setSelectedDomain(domainFromUrl || 'All');
    }
    const qFromUrl = searchParams.get('q');
    if (qFromUrl !== null) {
      setSearchTerm(qFromUrl);
    }
  }, [searchParams]);

  const openDirectCheckout = (cert: Certification) => {
    if (isAlreadyCompleted(cert)) {
      navigate('/portal/certificates');
      return;
    }
    if (isAlreadyEnrolledActive(cert)) {
      navigate('/portal/exams');
      return;
    }
    const levels = Array.isArray((cert as any).levels) ? (cert as any).levels : [];
    const defaultLvl =
      levels.find((l: any) => (l.levelName || '').toLowerCase() === (cert.level || '').toLowerCase()) ||
      levels[0];
    setSelectedForEnroll({
      ...cert,
      level: defaultLvl?.levelName || cert.level || 'Professional Level',
      examFee: Number(defaultLvl?.examFeeINR ?? defaultLvl?.examFee ?? cert.examFeeINR ?? cert.examFee ?? 0),
      examFeeUSD: Number(defaultLvl?.examFeeUSD ?? cert.examFeeUSD ?? 0),
      examDuration: Number(defaultLvl?.examDuration || parseInt(cert.duration) || 90),
      taxPercentage: Number(defaultLvl?.taxPercentage || 0),
    });
  };

  // Handle post-login redirection with preserved certification
  useEffect(() => {
    const enrollId = searchParams.get('enroll');
    if (enrollId && certifications.length > 0) {
      const matched = certifications.find((c) => c.id === enrollId || c.code === enrollId);
      if (matched) {
        if (!user) {
          const returnUrl = `/certifications?enroll=${matched.id}`;
          navigate(
            `/login?redirect=${encodeURIComponent(returnUrl)}&enroll=${matched.id}&certName=${encodeURIComponent(matched.name)}&message=${encodeURIComponent('Please log in or create your account to continue with certification enrollment.')}`,
            { replace: true }
          );
        } else {
          openDirectCheckout(matched);
        }
      }
    }
  }, [searchParams, certifications, user, navigate]);

  const handleEnrollClick = (cert: Certification) => {
    if (!user) {
      const returnUrl = `/certifications?enroll=${cert.id}`;
      navigate(
        `/login?redirect=${encodeURIComponent(returnUrl)}&enroll=${cert.id}&certName=${encodeURIComponent(cert.name)}&message=${encodeURIComponent('Please log in or create your account to continue with certification enrollment.')}`
      );
      return;
    }
    openDirectCheckout(cert);
  };

  return (
    <div className="bg-[#F4F8FD] min-h-screen pb-16 md:pb-20">
      {/* ================================================================= */}
      {/* HERO BANNER: EXPLORE OUR CERTIFICATIONS                           */}
      {/* ================================================================= */}
      {/* Mobile Hero (< md): Stacked typography above full uncropped banner */}
      <section className="md:hidden bg-[#04235E] overflow-hidden">
        <div className="px-5 pt-7 pb-4 space-y-3 relative z-10">
          <div className="animate-hero-1 inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#09307A]/90 border border-sky-300/35 text-xs font-semibold text-white">
            <Award className="w-3.5 h-3.5 text-[#FFB347]" />
            <span>Professional Certifications</span>
          </div>

          <h1 className="animate-hero-2 text-3xl font-black tracking-tight leading-[1.08]">
            <span className="block text-white">Explore Our</span>
            <span className="block bg-gradient-to-r from-[#FFD074] via-[#FF8C24] to-[#F46A0A] bg-clip-text text-transparent animate-gradient-text">
              Certifications
            </span>
          </h1>

          <p className="animate-hero-3 text-[13.5px] text-slate-100/95 leading-relaxed">
            Industry-aligned professional certifications for IT, AI, Testing, Data and more.
          </p>
        </div>

        <div className="w-full -mt-1">
          <img
            src="/certifications-hero-bg.jpg"
            alt="AIICQB Certified Professional Programs"
            className="w-full h-auto block object-cover border-0 outline-none"
          />
        </div>
      </section>

      {/* Desktop Hero (>= md): Full uncropped banner artwork with left typography in spotless navy zone */}
      <section className="hidden md:block relative w-full bg-[#F4F8FD] overflow-hidden">
        <img
          src="/certifications-hero-bg.jpg"
          alt="AIICQB Certified Professional Programs"
          className="w-full h-auto block select-none pointer-events-none border-0 outline-none"
        />

        <div className="absolute inset-0 flex items-center">
          <div className="max-w-7xl mx-auto w-full px-6 lg:px-8 pb-8 lg:pb-14">
            <div className="max-w-[46%] lg:max-w-[44%] space-y-3 lg:space-y-4">
              {/* Professional Certifications Pill */}
              <div className="animate-hero-1 inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#09307A]/85 backdrop-blur-md border border-sky-300/35 shadow-sm text-xs lg:text-[13px] font-semibold text-white">
                <Award className="w-4 h-4 text-[#FFB347]" />
                <span>Professional Certifications</span>
              </div>

              {/* Bold 2-Line Headline */}
              <h1 className="animate-hero-2 text-4xl lg:text-[48px] xl:text-[54px] font-black tracking-tight leading-[1.05] drop-shadow-sm">
                <span className="block text-white">Explore Our</span>
                <span className="block bg-gradient-to-r from-[#FFD074] via-[#FF8C24] to-[#F46A0A] bg-clip-text text-transparent pb-0.5 animate-gradient-text">
                  Certifications
                </span>
              </h1>

              {/* Subtitle */}
              <p className="animate-hero-3 text-sm lg:text-[16px] text-slate-100/95 max-w-md leading-relaxed font-normal drop-shadow-xs">
                Industry-aligned professional certifications for IT, AI, Testing, Data and more.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* ================================================================= */}
      {/* SEARCH BAR + CATEGORY PILLS + 2-COLUMN CERTIFICATION CARDS        */}
      {/* ================================================================= */}
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-4 sm:pt-5 space-y-6 sm:space-y-7 relative z-10">
        {/* Full-Width Rounded Search Bar with Orange Search -> Button */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            reloadPricing();
          }}
          className="max-w-5xl mx-auto"
        >
          <div className="flex items-center bg-white rounded-2xl border border-slate-200/90 shadow-[0_10px_28px_rgba(11,27,54,0.08)] p-1.5 pl-4 sm:pl-5 transition-all focus-within:ring-2 focus-within:ring-[#F47716]/40 focus-within:border-[#F47716]">
            <Search className="w-5 h-5 text-[#0B1B36]/75 flex-shrink-0" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search certifications (e.g., Playwright, AI, Selenium...)"
              className="flex-1 min-w-0 px-3 py-2 sm:py-2.5 bg-transparent text-xs sm:text-sm text-[#0B1B36] placeholder:text-slate-400 focus:outline-none"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                aria-label="Clear search"
                className="p-1.5 mr-1.5 rounded-full text-[#F47716] hover:bg-orange-50 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4 text-[#F47716] stroke-[3]" />
              </button>
            )}
            <button
              type="submit"
              aria-label="Search certifications"
              className="group relative overflow-hidden px-5 sm:px-7 py-2.5 sm:py-3 rounded-xl bg-gradient-to-r from-[#FF8424] via-[#F47716] to-[#E05804] hover:from-[#FF9038] hover:to-[#C84B02] text-white font-extrabold text-xs sm:text-sm shadow-[0_6px_18px_rgba(244,119,22,0.35)] transition-all inline-flex items-center gap-2 cursor-pointer active:scale-95 flex-shrink-0"
            >
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/35 to-transparent animate-btn-shine"
              />
              <span className="relative z-10">Search</span>
              <ArrowRight className="w-4 h-4 stroke-[2.5] relative z-10 transition-transform group-hover:translate-x-0.5" />
            </button>
          </div>
        </form>

        {/* Category Filter Pills — Clean Wrapped Row (Zero Scrollbar) */}
        <div className="flex flex-wrap items-center justify-center gap-2.5 sm:gap-3">
          {domainTabs.map((tab) => {
            const Icon = tab.icon;
            const active = selectedDomain === tab.value;
            return (
              <button
                key={tab.value}
                type="button"
                onClick={() => setSelectedDomain(tab.value)}
                className={`inline-flex items-center gap-2 px-4 sm:px-5 py-2 sm:py-2.5 rounded-full text-xs sm:text-sm font-bold transition-all cursor-pointer active:scale-95 ${active
                  ? 'bg-gradient-to-r from-[#FF8424] via-[#F47716] to-[#E85D04] text-white shadow-[0_6px_18px_rgba(244,119,22,0.35)] border border-transparent'
                  : 'bg-white text-[#0B1B36] border border-slate-200/90 shadow-[0_4px_14px_rgba(11,27,54,0.05)] hover:border-[#F47716]/60 hover:text-[#F47716]'
                  }`}
              >
                <Icon
                  className={`w-4 h-4 flex-shrink-0 ${active ? 'text-white' : 'text-[#0B2D6B]'}`}
                />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Certification Catalog 2-Column Grid */}
        {pricingError && certifications.length === 0 ? (
          <div className="bg-white rounded-3xl border border-rose-200 p-8 sm:p-12 text-center max-w-md mx-auto space-y-3 shadow-md">
            <Award className="w-12 h-12 text-rose-400 mx-auto" />
            <h3 className="font-bold text-[#0B1B36]">Unable to load approved certification pricing</h3>
            <p className="text-xs text-rose-600">{pricingError}</p>
            <button
              type="button"
              onClick={reloadPricing}
              className="px-4 py-2 rounded-full bg-[#F47716] text-xs font-bold text-white hover:bg-[#DC660E] transition-colors cursor-pointer"
            >
              Retry
            </button>
          </div>
        ) : loading && certifications.length === 0 ? null : certifications.length === 0 ? (
          <div className="bg-white rounded-3xl border border-orange-200/80 p-8 sm:p-12 text-center max-w-md mx-auto space-y-3 shadow-md">
            <Award className="w-12 h-12 text-[#F47716]/50 mx-auto" />
            <h3 className="font-bold text-[#0B1B36]">No certifications found</h3>
            <p className="text-xs text-slate-500">
              Try adjusting your search terms or selecting a different category filter.
            </p>
            <button
              type="button"
              onClick={() => {
                setSelectedDomain('All');
                setSearchTerm('');
              }}
              className="px-4 py-2 rounded-full bg-orange-50 text-xs font-bold text-[#F47716] hover:bg-orange-100 transition-colors cursor-pointer"
            >
              Clear all filters
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 lg:gap-7">
            {certifications.map((cert, idx) => {
              const swapWave = idx % 2 === 1;
              return (
                <div
                  key={cert.id}
                  className="bg-white rounded-2xl border border-slate-200/85 shadow-[0_12px_34px_rgba(11,27,54,0.08)] hover:shadow-[0_18px_44px_rgba(11,27,54,0.13)] hover:-translate-y-1 transition-all duration-300 overflow-hidden flex flex-col justify-between relative"
                >
                  <div className="p-5 sm:p-6 pb-5 flex-1 flex flex-col justify-between">
                    {/* Top Row: Gold AIICQB Certified Badge + Code/Level/Title/Desc */}
                    <div className="flex items-start gap-4 sm:gap-5">
                      <div className="flex-shrink-0 pt-0.5">
                        <img
                          src="/aiicqb-certified-badge.png"
                          alt="AIICQB Certified"
                          className="w-20 sm:w-24 h-auto object-contain drop-shadow-sm"
                        />
                      </div>

                      <div className="flex-1 min-w-0 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center px-3 py-1 rounded-full bg-[#FFF3E6] border border-orange-200/80 text-[#D95B00] font-mono font-extrabold text-[11px] sm:text-xs tracking-tight">
                            {cert.code}
                          </span>
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#EDF5FF] border border-blue-200/70 text-[#1557B0] font-bold text-[11px] sm:text-xs">
                            <BarChart3 className="w-3.5 h-3.5 text-[#1D63D5]" />
                            <span>{cert.level || 'Professional Level'}</span>
                          </span>
                        </div>

                        <h3 className="text-lg sm:text-[22px] font-black text-[#0B1B36] leading-[1.2] tracking-tight pt-0.5">
                          {cert.name}
                        </h3>
                        <p className="text-xs sm:text-[13.5px] text-slate-600 leading-relaxed line-clamp-2">
                          {cert.description}
                        </p>
                      </div>
                    </div>

                    {/* 2x2 Clean Hairline Metadata Grid */}
                    <div className="mt-5 pt-4 border-t border-slate-100 grid grid-cols-2 divide-x divide-slate-100">
                      {/* Left Column (Domain + Format) */}
                      <div className="pr-3 sm:pr-4 divide-y divide-slate-100">
                        <div className="flex items-start gap-2.5 pb-3.5">
                          <Layers className="w-5 h-5 text-[#22A06B] stroke-[2] flex-shrink-0 mt-0.5" />
                          <div className="min-w-0">
                            <p className="text-xs font-extrabold text-[#0B1B36] leading-tight">
                              Domain
                            </p>
                            <p className="text-xs text-slate-600 leading-snug mt-0.5 line-clamp-2">
                              {cert.domain}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-start gap-2.5 pt-3.5">
                          <Monitor className="w-5 h-5 text-[#F47716] stroke-[2] flex-shrink-0 mt-0.5" />
                          <div className="min-w-0">
                            <p className="text-xs font-extrabold text-[#0B1B36] leading-tight">
                              Format
                            </p>
                            <p className="text-xs text-slate-600 leading-snug mt-0.5">
                              Online Exam
                            </p>
                          </div>
                        </div>
                      </div>

                      {/* Right Column (Duration + Certification) */}
                      <div className="pl-3 sm:pl-4 divide-y divide-slate-100">
                        <div className="flex items-start gap-2.5 pb-3.5">
                          <Clock className="w-5 h-5 text-[#F47716] stroke-[2] flex-shrink-0 mt-0.5" />
                          <div className="min-w-0">
                            <p className="text-xs font-extrabold text-[#0B1B36] leading-tight">
                              Duration
                            </p>
                            <p className="text-xs text-slate-600 leading-snug mt-0.5">
                              {cert.duration}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-start gap-2.5 pt-3.5">
                          <Award className="w-5 h-5 text-[#F47716] stroke-[2] flex-shrink-0 mt-0.5" />
                          <div className="min-w-0">
                            <p className="text-xs font-extrabold text-[#0B1B36] leading-tight">
                              Certification
                            </p>
                            <p className="text-xs text-slate-600 leading-snug mt-0.5">
                              Globally Valid
                            </p>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Action Buttons Row */}
                    <div className="mt-5 pt-2 grid grid-cols-2 gap-3.5">
                      <Link
                        to={`/certifications/${cert.code || cert.id}`}
                        className="py-2.5 sm:py-3 px-4 rounded-xl bg-gradient-to-r from-[#FF8424] via-[#F47716] to-[#E05804] hover:from-[#FF9038] hover:to-[#C84B02] text-white font-extrabold text-xs sm:text-sm shadow-[0_6px_18px_rgba(244,119,22,0.32)] transition-all flex items-center justify-center gap-2 active:scale-[0.98]"
                      >
                        <span>View Details</span>
                        <ArrowRight className="w-4 h-4 stroke-[2.5]" />
                      </Link>
                      <button
                        type="button"
                        onClick={() => handleEnrollClick(cert)}
                        className={`py-2.5 sm:py-3 px-4 rounded-xl font-extrabold text-xs sm:text-sm transition-all flex items-center justify-center gap-2 cursor-pointer active:scale-[0.98] ${isAlreadyCompleted(cert)
                          ? 'bg-emerald-600 text-white hover:bg-emerald-700 border-[1.5px] border-emerald-600'
                          : isAlreadyEnrolledActive(cert)
                            ? 'bg-[#F47716] text-white hover:bg-[#DC660E] border-[1.5px] border-[#F47716]'
                            : 'bg-white border-[1.5px] border-[#0B2D6B] text-[#0B1B36] hover:bg-[#0B2D6B] hover:text-white'
                          }`}
                      >
                        <GraduationCap className="w-4 h-4 stroke-[2.2]" />
                        <span>
                          {isAlreadyCompleted(cert)
                            ? 'Completed • Certificate'
                            : isAlreadyEnrolledActive(cert)
                              ? 'Go to My Exams'
                              : 'Enroll Now'}
                        </span>
                      </button>
                    </div>
                  </div>

                  {/* Signature Curved Orange & Blue Bottom Accent Wave */}
                  <div className="w-full h-5 overflow-hidden leading-none pointer-events-none">
                    <svg
                      viewBox="0 0 600 26"
                      preserveAspectRatio="none"
                      className="w-full h-full block"
                      aria-hidden="true"
                    >
                      {swapWave ? (
                        <>
                          <path
                            d="M0,4 Q110,24 250,24 L600,24 L600,26 L0,26 Z"
                            fill="#0D84F3"
                          />
                          <path
                            d="M350,24 Q490,24 600,2 L600,26 L350,26 Z"
                            fill="#F47716"
                          />
                        </>
                      ) : (
                        <>
                          <path
                            d="M0,2 Q110,24 250,24 L0,26 Z"
                            fill="#F47716"
                          />
                          <path
                            d="M350,24 Q490,24 600,4 L600,26 L0,26 L0,24 Z"
                            fill="#0D84F3"
                          />
                        </>
                      )}
                    </svg>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Select Exam Level Modal */}
        {selectedForLevelModal && (
          <SelectExamLevelModal
            certification={selectedForLevelModal}
            onClose={() => setSelectedForLevelModal(null)}
            onContinue={(selectedLevel) => {
              const targetCert = selectedForLevelModal;
              setSelectedForLevelModal(null);
              setSelectedForEnroll({
                ...targetCert,
                level: selectedLevel.levelName,
                code: selectedLevel.code,
                examFee: selectedLevel.amount,
                examFeeUSD: selectedLevel.amountUSD,
                duration: `${selectedLevel.durationMinutes} Minutes`,
                mcqs: selectedLevel.mcqs,
              });
            }}
          />
        )}

        {/* Direct Razorpay Checkout Modal (Active when Logged In) */}
        {selectedForEnroll && (
          <RazorpayModal
            certificationId={selectedForEnroll.id}
            certificationName={selectedForEnroll.name}
            certificationCode={selectedForEnroll.code}
            certificationLevel={selectedForEnroll.level}
            amount={selectedForEnroll.examFee}
            amountUSD={selectedForEnroll.examFeeUSD}
            currency={selectedForEnroll.currency}
            onSuccess={() => {
              // Keep RazorpayModal open so the candidate sees the Payment Completed Successfully message & receipt
            }}
            onClose={() => {
              setSelectedForEnroll(null);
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
    </div>
  );
};
