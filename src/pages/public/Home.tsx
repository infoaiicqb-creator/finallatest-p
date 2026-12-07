import React, { useState, useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../../services/api';
import { Certification } from '../../types';
import { formatInr, getInrPrice } from '../../utils/currency';
import {
  Award,
  Globe2,
  CheckCircle2,
  ArrowRight,
  ShieldCheck,
  BookOpen,
  Search,
  Sparkles,
  ChevronRight,
  ExternalLink,
  Users,
  Clock,
  Target,
  Layers,
  Cpu,
  Zap,
  Database,
  Building2,
  Calendar,
  Briefcase,
  Laptop,
  BarChart3,
} from 'lucide-react';
import {
  WiproLogo,
  CapgeminiLogo,
  InfosysLogo,
  TelusLogo,
  DnbLogo,
  AwsLogo,
  IrisSoftwareLogo,
  TcsLogo,
  CognizantLogo,
  AccentureLogo,
  HclTechLogo,
  MicrosoftLogo,
} from '../../components/PartnerLogos';

export const Home: React.FC = () => {
  const navigate = useNavigate();
  const [certifications, setCertifications] = useState<Certification[]>([]);
  const [loading, setLoading] = useState(true);
  const [currentSlide, setCurrentSlide] = useState(0);
  const [verifyCertId, setVerifyCertId] = useState('');
  const [statCounts, setStatCounts] = useState({
    professionals: 0,
    countries: 0,
    certifications: 0,
    exams: 0,
    satisfaction: 0,
  });
  const touchStartXRef = useRef<number | null>(null);

  useEffect(() => {
    const targets = {
      professionals: 150000,
      countries: 40,
      certifications: 75,
      exams: 100000,
      satisfaction: 99,
    };
    const duration = 1400;
    const start = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const elapsed = now - start;
      const progress = Math.min(1, elapsed / duration);
      // Cubic ease-out for silky smooth deceleration
      const eased = 1 - Math.pow(1 - progress, 3);
      setStatCounts({
        professionals: Math.round(targets.professionals * eased),
        countries: Math.round(targets.countries * eased),
        certifications: Math.round(targets.certifications * eased),
        exams: Math.round(targets.exams * eased),
        satisfaction: Math.round(targets.satisfaction * eased),
      });
      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const handleMobileQuickVerify = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = verifyCertId.trim();
    if (trimmed) {
      navigate(`/verify?id=${encodeURIComponent(trimmed)}`);
    } else {
      navigate('/verify');
    }
  };

  const mobileSliderImages = [
    {
      src: '/mobile-slider-1.jpg',
      alt: 'Build a Global Career with Professional Certifications',
    },
    {
      src: '/mobile-slider-2.jpg',
      alt: 'Professional Certifications - Upgrade Your Skills, Get Certified, Grow Your Career Globally',
    },
    {
      src: '/mobile-slider-3.jpg',
      alt: 'Globally Recognized AI & Technology Certifications',
    },
  ];

  useEffect(() => {
    loadCertifications();
  }, []);

  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentSlide((prev) => (prev + 1) % mobileSliderImages.length);
    }, 4000);
    return () => clearInterval(timer);
  }, [mobileSliderImages.length]);

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartXRef.current = e.touches[0].clientX;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartXRef.current === null) return;
    const diff = touchStartXRef.current - e.changedTouches[0].clientX;
    if (Math.abs(diff) > 40) {
      if (diff > 0) {
        setCurrentSlide((prev) => (prev + 1) % mobileSliderImages.length);
      } else {
        setCurrentSlide((prev) => (prev - 1 + mobileSliderImages.length) % mobileSliderImages.length);
      }
    }
    touchStartXRef.current = null;
  };

  const loadCertifications = async () => {
    try {
      setLoading(true);
      const res = await api.getCertifications();
      if (res?.success && Array.isArray(res.certifications)) {
        setCertifications(res.certifications);
      }
    } catch (err) {
      console.error('Failed to load certifications:', err);
    } finally {
      setLoading(false);
    }
  };

  const partnerLogos = [
    { name: 'Wipro', label: 'wipro' },
    { name: 'Capgemini', label: 'Capgemini' },
    { name: 'Infosys', label: 'Infosys' },
    { name: 'TELUS', label: 'TELUS' },
    { name: 'DNB', label: 'DNB' },
    { name: 'AWS', label: 'aws' },
  ];

  return (
    <div className="space-y-6 md:space-y-16">
      <div>
        {/* Mobile-Only Top Banner Slider + Floating Stats + Hero matching Mobile Mockup */}
        <div className="md:hidden bg-[#091D42] text-white border-b-4 border-[#F47716]">
          {/* Top Mobile Image Slider directly below Header */}
          <section
            className="relative w-full overflow-hidden bg-[#091D42]"
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
            aria-label="Featured AIICQB Banners"
          >
            <div
              className="flex transition-transform duration-500 ease-out"
              style={{ transform: `translateX(-${currentSlide * 100}%)` }}
            >
              {mobileSliderImages.map((slide, idx) => (
                <Link
                  key={slide.src}
                  to="/certifications"
                  className="w-full flex-shrink-0 block"
                >
                  <img
                    src={slide.src}
                    alt={slide.alt}
                    className="w-full h-auto block object-cover"
                    loading={idx === 0 ? 'eager' : 'lazy'}
                  />
                </Link>
              ))}
            </div>

            {/* Subtle Indicator Dots positioned cleanly above the overlapping stats card */}
            <div className="absolute bottom-6 inset-x-0 flex items-center justify-center gap-1.5 z-10">
              {mobileSliderImages.map((slide, idx) => (
                <button
                  key={slide.src}
                  type="button"
                  onClick={() => setCurrentSlide(idx)}
                  aria-label={`Go to slide ${idx + 1}`}
                  className={`h-1.5 rounded-full transition-all cursor-pointer ${currentSlide === idx
                      ? 'w-5 bg-[#F47716] shadow-xs'
                      : 'w-1.5 bg-white/70 hover:bg-white'
                    }`}
                />
              ))}
            </div>
          </section>

          {/* Overlapping 3-Column White Stats Card */}
          <div className="px-4 -mt-4 relative z-20">
            <div className="bg-white rounded-2xl shadow-[0_12px_32px_rgba(6,19,43,0.32)] border border-slate-100 py-3.5 px-1.5 grid grid-cols-3 divide-x divide-slate-200 text-center">
              {/* Stat 1: 50K+ */}
              <div className="px-1.5 flex flex-col items-center justify-start">
                <Users className="w-6 h-6 text-[#F47716] mb-1" strokeWidth={2.2} />
                <p className="text-[17px] font-extrabold text-[#0B1B36] leading-tight">50K+</p>
                <p className="text-[10.5px] font-medium text-slate-600 leading-tight mt-0.5">
                  Certified
                  <br />
                  Professionals
                </p>
              </div>

              {/* Stat 2: 40+ */}
              <div className="px-1.5 flex flex-col items-center justify-start">
                <Globe2 className="w-6 h-6 text-[#F47716] mb-1" strokeWidth={2.1} />
                <p className="text-[17px] font-extrabold text-[#0B1B36] leading-tight">40+</p>
                <p className="text-[10.5px] font-medium text-slate-600 leading-tight mt-0.5">
                  Countries
                </p>
              </div>

              {/* Stat 3: Industry Aligned */}
              <div className="px-1.5 flex flex-col items-center justify-start">
                <svg
                  viewBox="0 0 24 24"
                  className="w-6 h-6 text-[#F47716] mb-1"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path d="M12 2L4 5v6.09c0 5.05 3.41 9.76 8 10.91 4.59-1.15 8-5.86 8-10.91V5l-8-3zm0 4.6l1.35 2.74 3.02.44-2.18 2.13.52 3.01L12 13.5l-2.71 1.42.52-3.01-2.18-2.13 3.02-.44L12 6.6z" />
                </svg>
                <p className="text-[15px] font-extrabold text-[#0B1B36] leading-tight mt-0.5">
                  Industry
                </p>
                <p className="text-[10.5px] font-medium text-slate-600 leading-tight mt-0.5">
                  Aligned
                </p>
              </div>
            </div>
          </div>

          {/* Mobile Navy Hero Headline, Copy & Full-Width Action Buttons */}
          <div className="px-5 pt-6 pb-8">
            <h1 className="font-extrabold tracking-tight leading-[1.18]">
              <span className="block text-[28px] text-white">AIICQB</span>
              <span className="block text-[23px] text-[#F7A41D]">
                International Certifications
              </span>
              <span className="block text-[25px] text-white">
                for a Global Career
              </span>
            </h1>

            <p className="mt-3 text-[13.5px] text-slate-200/95 leading-relaxed font-normal">
              Validate your skills, demonstrate your knowledge, and advance your career with AIICQB
              certification programs across emerging technology domains.
            </p>

            <div className="mt-6 space-y-3">
              <Link
                to="/certifications"
                className="w-full py-3.5 px-5 rounded-xl bg-gradient-to-r from-[#FF7A18] to-[#F46A0A] hover:from-[#F46A0A] hover:to-[#DC5B05] text-white font-extrabold text-[15px] shadow-[0_8px_22px_rgba(244,119,22,0.35)] flex items-center justify-center gap-2.5 active:scale-[0.99] transition-all"
              >
                <span>Explore Certifications</span>
                <ArrowRight className="w-5 h-5" />
              </Link>

              <Link
                to="/verify"
                className="w-full py-3.5 px-5 rounded-xl bg-white/5 hover:bg-white/10 border-[1.5px] border-white/85 text-white font-bold text-[15px] flex items-center justify-center gap-2.5 active:scale-[0.99] transition-all"
              >
                <ShieldCheck className="w-5 h-5 text-[#F47716]" />
                <span>Verify Certificate</span>
              </Link>
            </div>
          </div>
        </div>

        {/* ============================================================ */}
        {/* DESKTOP HERO + 5-STAT STRIP + REGISTRY & BENEFITS (>= md)    */}
        {/* ============================================================ */}
        <div className="hidden md:block bg-[#F7F9FC]">
          {/* Hero Section: Clean Layered Dotted Map Wave Background + Animated Foreground Certificate Podium */}
          <section className="relative bg-[#031438] text-white overflow-hidden min-h-[580px] lg:min-h-[640px] flex items-center">
            <img
              src="/home-hero-map-bg.jpg"
              alt=""
              aria-hidden="true"
              className="absolute inset-0 w-full h-full object-cover object-bottom select-none pointer-events-none animate-map-breath"
            />
            {/* Light left radial tint for crisp typography legibility */}
            <div className="absolute inset-y-0 left-0 w-[55%] bg-gradient-to-r from-[#021233]/70 via-[#03163D]/35 to-transparent pointer-events-none" />

            <div className="max-w-7xl mx-auto w-full px-6 lg:px-8 pt-10 pb-20 lg:pt-12 lg:pb-24 relative z-10">
              <div className="grid grid-cols-12 gap-4 lg:gap-6 items-center">
                {/* Left Column: Staggered Animated Typography, CTAs & 4-Feature Bar */}
                <div className="col-span-6 space-y-5">
                  {/* Glowing Board Pill Badge */}
                  <div className="animate-hero-1 inline-flex items-center space-x-2.5 px-4 py-1.5 bg-[#082054]/80 backdrop-blur-md rounded-full border border-orange-400/40 shadow-[0_0_24px_rgba(244,119,22,0.22)] text-xs font-bold tracking-wide text-white">
                    <Sparkles className="w-3.5 h-3.5 text-[#FFB347] flex-shrink-0 animate-pulse" />
                    <span>AI International Certification &amp; Qualification Board</span>
                  </div>

                  {/* High-Contrast 3-Line Hero Headline */}
                  <h1 className="animate-hero-2 text-4xl lg:text-[52px] xl:text-[56px] font-black tracking-tight leading-[1.08] drop-shadow-[0_4px_20px_rgba(0,0,0,0.45)]">
                    <span className="block text-white">Globally Recognized </span>
                    <span className="block bg-gradient-to-r from-[#FFD074] via-[#FF8C24] to-[#F46A0A] bg-clip-text text-transparent pb-0.5 animate-gradient-text">
                      Professional{' '}
                    </span>
                    <span className="block text-white">Certifications</span>
                  </h1>

                  {/* Clear Readable Description */}
                  <p className="animate-hero-3 text-sm lg:text-[15.5px] text-slate-100/95 max-w-xl leading-relaxed font-normal drop-shadow-xs">
                    Validate your skills, advance your career, and become industry ready with AIICQB
                    credentials across Artificial Intelligence, Quality Engineering, Cloud, Data
                    Science, and modern technology disciplines.
                  </p>

                  {/* Primary Action Buttons with Shimmer Sweep */}
                  <div className="animate-hero-4 flex flex-wrap items-center gap-4 pt-1">
                    <Link
                      to="/certifications"
                      className="group relative overflow-hidden px-7 py-3.5 rounded-xl text-sm font-extrabold text-white bg-gradient-to-r from-[#FF8424] via-[#F47716] to-[#E05804] hover:from-[#FF9038] hover:to-[#C84B02] shadow-[0_10px_28px_rgba(244,119,22,0.42)] hover:shadow-[0_14px_34px_rgba(244,119,22,0.55)] hover:-translate-y-0.5 transition-all inline-flex items-center space-x-2.5"
                    >
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/35 to-transparent animate-btn-shine"
                      />
                      <span className="relative z-10">Explore Certifications</span>
                      <ArrowRight className="w-4 h-4 stroke-[2.5] relative z-10 transition-transform group-hover:translate-x-1" />
                    </Link>
                    <Link
                      to="/verify"
                      className="group px-7 py-3.5 rounded-xl text-sm font-bold text-white bg-[#061C4D]/80 hover:bg-white/15 border-[1.5px] border-white/80 hover:border-white backdrop-blur-md hover:-translate-y-0.5 transition-all inline-flex items-center space-x-2.5 shadow-lg"
                    >
                      <ShieldCheck className="w-4 h-4 text-[#FFB347] transition-transform group-hover:scale-110" />
                      <span>Verify Certificate</span>
                    </Link>
                  </div>

                  {/* Elevated Frosted 4-Feature Bar */}
                  <div className="animate-hero-5 pt-2">
                    <div className="inline-flex flex-wrap items-center bg-[#061A46]/75 backdrop-blur-md border border-white/15 rounded-2xl px-2 py-2.5 shadow-xl divide-x divide-white/20 text-xs font-bold text-white">
                      <div className="flex items-center space-x-2 px-3 hover:text-[#FFB347] transition-colors">
                        <Globe2 className="w-4 h-4 text-[#FFB347] flex-shrink-0" />
                        <span>Global Standards</span>
                      </div>
                      <div className="flex items-center space-x-2 px-3 hover:text-[#FFB347] transition-colors">
                        <BarChart3 className="w-4 h-4 text-[#FFB347] flex-shrink-0" />
                        <span>Industry Relevant</span>
                      </div>
                      <div className="flex items-center space-x-2 px-3 hover:text-[#FFB347] transition-colors">
                        <Laptop className="w-4 h-4 text-[#FFB347] flex-shrink-0" />
                        <span>Online Exams</span>
                      </div>
                      <div className="flex items-center space-x-2 px-3 hover:text-[#FFB347] transition-colors">
                        <Award className="w-4 h-4 text-[#FFB347] flex-shrink-0" />
                        <span>Digital Certificate</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Right Column: Gently Levitating Glowing Globe & Certificate Podium */}
                <div className="col-span-6 flex items-center justify-center lg:justify-end relative animate-hero-3">
                  {/* Breathing Ambient Radial Halo behind Globe */}
                  <div
                    aria-hidden="true"
                    className="absolute w-[340px] h-[340px] lg:w-[420px] lg:h-[420px] rounded-full bg-gradient-to-tr from-[#0EA5E9]/30 via-[#38BDF8]/20 to-[#F47716]/25 blur-3xl animate-pulse-glow pointer-events-none"
                  />
                  <img
                    src="/home-hero-cert-podium.png"
                    alt="AIICQB International Professional Certification"
                    className="relative z-10 h-[380px] md:h-[420px] lg:h-[490px] xl:h-[530px] w-auto max-w-full object-contain select-none animate-hero-float"
                    style={{ imageRendering: '-webkit-optimize-contrast' }}
                  />
                </div>
              </div>
            </div>

            {/* Curved Orange & Light-Surface Bottom Wave Transition */}
            <svg
              viewBox="0 0 1440 60"
              preserveAspectRatio="none"
              className="absolute bottom-0 left-0 w-full h-10 lg:h-12 block z-10 pointer-events-none"
              aria-hidden="true"
            >
              <path
                d="M0,18 Q360,56 780,32 T1440,10 L1440,60 L0,60 Z"
                fill="#F47716"
              />
              <path
                d="M0,30 Q380,62 820,40 T1440,22 L1440,60 L0,60 Z"
                fill="#F7F9FC"
              />
            </svg>
          </section>

          {/* Elevated Floating 5-Column Global Stats Card with Count-Up Animation */}
          <section className="max-w-7xl mx-auto px-6 lg:px-8 -mt-8 relative z-20 animate-hero-5">
            <div className="bg-white rounded-2xl shadow-[0_14px_40px_rgba(11,27,54,0.09)] border border-slate-200/80 py-5 px-3 lg:px-5">
              <div className="grid grid-cols-5 divide-x divide-slate-200/80">
                <div className="group flex items-center justify-center gap-3 px-2 lg:px-3 py-1 rounded-xl hover:bg-orange-50/40 transition-all duration-300">
                  <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-orange-50 to-orange-100/80 border border-orange-200/70 text-[#F47716] flex items-center justify-center flex-shrink-0 shadow-2xs group-hover:scale-110 transition-transform duration-300">
                    <Users className="w-5 h-5" strokeWidth={2.1} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xl lg:text-[24px] font-black text-[#0B1B36] tracking-tight leading-none tabular-nums">
                      {statCounts.professionals.toLocaleString('en-US')}+
                    </p>
                    <p className="text-[11px] lg:text-xs font-semibold text-slate-600 mt-1 leading-tight">
                      Certified Professionals
                    </p>
                  </div>
                </div>

                <div className="group flex items-center justify-center gap-3 px-2 lg:px-3 py-1 rounded-xl hover:bg-orange-50/40 transition-all duration-300">
                  <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-orange-50 to-orange-100/80 border border-orange-200/70 text-[#F47716] flex items-center justify-center flex-shrink-0 shadow-2xs group-hover:scale-110 transition-transform duration-300">
                    <Building2 className="w-5 h-5" strokeWidth={2.1} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xl lg:text-[24px] font-black text-[#0B1B36] tracking-tight leading-none tabular-nums">
                      {statCounts.countries}+
                    </p>
                    <p className="text-[11px] lg:text-xs font-semibold text-slate-600 mt-1 leading-tight">
                      Countries
                    </p>
                  </div>
                </div>

                <div className="group flex items-center justify-center gap-3 px-2 lg:px-3 py-1 rounded-xl hover:bg-orange-50/40 transition-all duration-300">
                  <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-orange-50 to-orange-100/80 border border-orange-200/70 text-[#F47716] flex items-center justify-center flex-shrink-0 shadow-2xs group-hover:scale-110 transition-transform duration-300">
                    <Layers className="w-5 h-5" strokeWidth={2.1} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xl lg:text-[24px] font-black text-[#0B1B36] tracking-tight leading-none tabular-nums">
                      {statCounts.certifications}+
                    </p>
                    <p className="text-[11px] lg:text-xs font-semibold text-slate-600 mt-1 leading-tight">
                      Certifications
                    </p>
                  </div>
                </div>

                <div className="group flex items-center justify-center gap-3 px-2 lg:px-3 py-1 rounded-xl hover:bg-orange-50/40 transition-all duration-300">
                  <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-orange-50 to-orange-100/80 border border-orange-200/70 text-[#F47716] flex items-center justify-center flex-shrink-0 shadow-2xs group-hover:scale-110 transition-transform duration-300">
                    <Calendar className="w-5 h-5" strokeWidth={2.1} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xl lg:text-[24px] font-black text-[#0B1B36] tracking-tight leading-none tabular-nums">
                      {statCounts.exams.toLocaleString('en-US')}+
                    </p>
                    <p className="text-[11px] lg:text-xs font-semibold text-slate-600 mt-1 leading-tight">
                      Exams Conducted
                    </p>
                  </div>
                </div>

                <div className="group flex items-center justify-center gap-3 px-2 lg:px-3 py-1 rounded-xl hover:bg-orange-50/40 transition-all duration-300">
                  <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-orange-50 to-orange-100/80 border border-orange-200/70 text-[#F47716] flex items-center justify-center flex-shrink-0 shadow-2xs group-hover:scale-110 transition-transform duration-300">
                    <ShieldCheck className="w-5 h-5" strokeWidth={2.1} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xl lg:text-[24px] font-black text-[#0B1B36] tracking-tight leading-none tabular-nums">
                      {statCounts.satisfaction}%
                    </p>
                    <p className="text-[11px] lg:text-xs font-semibold text-slate-600 mt-1 leading-tight">
                      Candidate Satisfaction
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* 2-Column Feature Row: AIICQB Global Registry + Key Benefits */}
          <section className="max-w-7xl mx-auto px-6 lg:px-8 pt-8 pb-4">
            <div className="grid grid-cols-12 gap-6 items-stretch">
              {/* Left Card: AIICQB Global Registry */}
              <div className="col-span-6 rounded-2xl bg-gradient-to-br from-[#071A45] via-[#0B2968] to-[#081F50] text-white p-7 lg:p-8 shadow-xl relative overflow-hidden flex items-center justify-between border border-blue-900/50">
                {/* Ambient Glow */}
                <div className="absolute -right-8 -bottom-10 w-56 h-56 rounded-full bg-sky-400/20 blur-3xl pointer-events-none" />

                <div className="relative z-10 max-w-[60%] space-y-3.5">
                  <h2 className="text-2xl lg:text-[26px] font-extrabold tracking-tight text-white">
                    AIICQB Global Registry
                  </h2>
                  <p className="text-xs lg:text-sm text-slate-200/90 leading-relaxed">
                    Empowering professionals and organizations worldwide with independent,
                    verifiable certifications.
                  </p>
                  <div className="pt-1">
                    <Link
                      to="/signup"
                      className="inline-flex items-center space-x-2 px-5 py-3 rounded-xl bg-gradient-to-r from-[#FF7A18] to-[#E85D04] hover:from-[#E85D04] hover:to-[#C84B02] text-white font-extrabold text-xs lg:text-sm shadow-lg shadow-orange-500/30 transition-all"
                    >
                      <span>Create Candidate Account</span>
                      <ArrowRight className="w-4 h-4" />
                    </Link>
                  </div>
                </div>

                {/* Right Glowing Verified Shield on Luminous Podium */}
                <div className="relative z-10 flex flex-col items-center justify-center flex-shrink-0 pr-2">
                  <div className="relative flex items-center justify-center animate-hero-float-slow">
                    <div className="absolute inset-0 bg-sky-400/30 rounded-full blur-xl scale-125 animate-pulse-glow" />
                    <svg
                      viewBox="0 0 120 130"
                      className="w-28 lg:w-32 h-auto relative z-10 drop-shadow-[0_0_24px_rgba(56,189,248,0.65)]"
                      fill="none"
                      aria-hidden="true"
                    >
                      <defs>
                        <linearGradient id="regShieldGrad" x1="0" y1="0" x2="1" y2="1">
                          <stop offset="0%" stopColor="#60A5FA" />
                          <stop offset="50%" stopColor="#2563EB" />
                          <stop offset="100%" stopColor="#1E3A8A" />
                        </linearGradient>
                      </defs>
                      <path
                        d="M60 8L14 26V60C14 91 33.6 114.8 60 124C86.4 114.8 106 91 106 60V26L60 8Z"
                        fill="url(#regShieldGrad)"
                        stroke="#BAE6FD"
                        strokeWidth="4"
                      />
                      <path
                        d="M41 64L54 77L82 47"
                        stroke="#FFFFFF"
                        strokeWidth="8.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </div>
                  <div className="w-32 h-3 -mt-1 rounded-full bg-gradient-to-r from-transparent via-sky-400/70 to-transparent blur-[2px]" />
                </div>
              </div>

              {/* Right Card: Key Benefits of AIICQB Certification */}
              <div className="col-span-6 rounded-2xl bg-[#F3F6FB] border border-slate-200/80 p-7 lg:p-8 flex flex-col justify-between shadow-xs">
                <div>
                  <h2 className="text-xl lg:text-2xl font-extrabold text-[#0B1B36] tracking-tight">
                    Key Benefits of AIICQB Certification
                  </h2>
                  <div className="w-14 h-1 bg-[#F47716] rounded-full mt-2" />
                </div>

                <div className="grid grid-cols-4 gap-3 mt-5">
                  <div className="bg-white rounded-xl p-3.5 text-center border border-slate-100 shadow-xs flex flex-col items-center justify-center space-y-1.5">
                    <Briefcase className="w-7 h-7 text-[#F47716]" strokeWidth={1.9} />
                    <p className="text-xs font-extrabold text-[#0B1B36] leading-tight">
                      Boost
                      <span className="block font-semibold text-slate-600 mt-0.5">
                        Career Growth
                      </span>
                    </p>
                  </div>

                  <div className="bg-white rounded-xl p-3.5 text-center border border-slate-100 shadow-xs flex flex-col items-center justify-center space-y-1.5">
                    <Globe2 className="w-7 h-7 text-[#F47716]" strokeWidth={1.9} />
                    <p className="text-xs font-extrabold text-[#0B1B36] leading-tight">
                      Global
                      <span className="block font-semibold text-slate-600 mt-0.5">
                        Recognition
                      </span>
                    </p>
                  </div>

                  <div className="bg-white rounded-xl p-3.5 text-center border border-slate-100 shadow-xs flex flex-col items-center justify-center space-y-1.5">
                    <Target className="w-7 h-7 text-[#F47716]" strokeWidth={1.9} />
                    <p className="text-xs font-extrabold text-[#0B1B36] leading-tight">
                      Industry
                      <span className="block font-semibold text-slate-600 mt-0.5">
                        Relevance
                      </span>
                    </p>
                  </div>

                  <div className="bg-white rounded-xl p-3.5 text-center border border-slate-100 shadow-xs flex flex-col items-center justify-center space-y-1.5">
                    <Laptop className="w-7 h-7 text-[#F47716]" strokeWidth={1.9} />
                    <p className="text-xs font-extrabold text-[#0B1B36] leading-tight">
                      100%
                      <span className="block font-semibold text-slate-600 mt-0.5">
                        Online &amp; Flexible
                      </span>
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>

      {/* Featured Certifications Section */}
      <section className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
        {/* ============================================================ */}
        {/* MOBILE-ONLY FEATURED CERTIFICATIONS (< md) MATCHING MOCKUP   */}
        {/* ============================================================ */}
        <div className="md:hidden bg-white rounded-3xl p-4 sm:p-5 shadow-[0_8px_28px_rgba(16,38,75,0.06)] border border-slate-100 space-y-4">
          <div>
            <span className="text-[11px] font-extrabold text-[#E85D04] uppercase tracking-wider block">
              Multi-Industry Catalog
            </span>
            <h2 className="text-[26px] font-extrabold text-[#0B1B36] leading-[1.15] tracking-tight mt-1">
              Explore Featured
              <br />
              Certifications
            </h2>
            <div className="w-14 h-[2.5px] bg-[#F47716] rounded-full mt-2.5" />
            <p className="text-xs text-slate-600 leading-relaxed mt-2.5">
              From Artificial Intelligence and Playwright Automation to Cybersecurity and Cloud Computing.
            </p>
            <Link
              to="/certifications"
              className="inline-flex items-center gap-1.5 text-sm font-extrabold text-[#0B1B36] hover:text-[#F47716] transition-colors mt-3"
            >
              <span>View Full Catalogue</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>

          <div className="space-y-4 pt-1">
            {certifications.slice(0, 3).map((cert, idx) => {
              const nameLower = (cert.name || '').toLowerCase();
              const isJava = nameLower.includes('java');
              const isPlaywrightOrTesting =
                nameLower.includes('playwright') ||
                nameLower.includes('testing') ||
                nameLower.includes('automation');
              const isFoundation = (cert.level || '').toLowerCase().includes('foundation');

              return (
                <div
                  key={cert.id}
                  className={`rounded-2xl bg-white p-4 shadow-[0_4px_18px_rgba(16,38,75,0.05)] border transition-all ${idx === 0 ? 'border-[#F47716]/75' : 'border-slate-200/90'
                    }`}
                >
                  {/* Top Row: Left Tech Icon Tile + Right Badges/Title/Desc/Meta */}
                  <div className="flex items-start gap-3">
                    {/* Left Rounded Square Icon Tile */}
                    <div
                      className={`w-14 h-14 mt-4 rounded-2xl flex items-center justify-center flex-shrink-0 shadow-sm border ${isPlaywrightOrTesting
                          ? 'bg-gradient-to-br from-indigo-50 to-violet-100/90 border-indigo-100'
                          : isJava
                            ? 'bg-gradient-to-br from-white to-sky-50 border-slate-200/80'
                            : 'bg-gradient-to-br from-orange-50 to-amber-100/70 border-orange-100'
                        }`}
                    >
                      {isPlaywrightOrTesting ? (
                        <svg viewBox="0 0 40 40" className="w-9 h-9" fill="none" aria-hidden="true">
                          <rect x="4" y="7" width="32" height="25" rx="4" stroke="#4338CA" strokeWidth="2.2" fill="#EEF2FF" />
                          <line x1="4" y1="14" x2="36" y2="14" stroke="#4338CA" strokeWidth="2" />
                          <circle cx="9" cy="10.5" r="1.2" fill="#6366F1" />
                          <circle cx="13" cy="10.5" r="1.2" fill="#6366F1" />
                          <circle cx="17" cy="10.5" r="1.2" fill="#6366F1" />
                          <path d="M15 20L11.5 23.5L15 27M25 20L28.5 23.5L25 27M21.5 18.5L18.5 28.5" stroke="#4338CA" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      ) : isJava ? (
                        <svg viewBox="0 0 40 40" className="w-9 h-9" fill="none" aria-hidden="true">
                          <path d="M21 7C21 10 17.5 11.5 19.5 15M24.5 9.5C24.5 11.5 22 12.8 23.2 15.2" stroke="#E11D48" strokeWidth="2.2" strokeLinecap="round" />
                          <path d="M12 18.5H27C27 23.5 24 27 19.5 27C15 27 12 23.5 12 18.5Z" stroke="#0284C7" strokeWidth="2.2" fill="#E0F2FE" strokeLinejoin="round" />
                          <path d="M27 19.8H29.5C31 19.8 31.8 20.8 31.8 22.1C31.8 23.5 30.8 24.4 29.2 24.4H26.5" stroke="#0284C7" strokeWidth="2.1" strokeLinecap="round" />
                          <path d="M10 30.2C14.5 31.8 24.5 31.8 29.5 30.2" stroke="#0369A1" strokeWidth="2.2" strokeLinecap="round" />
                        </svg>
                      ) : (
                        <Cpu className="w-7 h-7 text-[#F47716]" />
                      )}
                    </div>

                    {/* Right Content Column */}
                    <div className="flex-1 min-w-0 space-y-1.5">
                      {/* Code + Level Badges */}
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className="px-2.5 py-0.5 rounded-full bg-orange-50 border border-orange-100 text-[#E85D04] font-mono font-extrabold text-[10.5px]">
                          {cert.code}
                        </span>
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-blue-50/90 border border-blue-100 text-[#0B1B36] font-bold text-[10.5px]">
                          {isFoundation ? (
                            <Layers className="w-3 h-3 text-[#1D4ED8]" />
                          ) : (
                            <Award className="w-3 h-3 text-[#1D4ED8]" />
                          )}
                          <span>{cert.level || 'Professional Level'}</span>
                        </span>
                      </div>

                      {/* Title & Description */}
                      <h3 className="text-[16px] font-extrabold text-[#0B1B36] leading-snug pt-0.5">
                        {cert.name}
                      </h3>
                      <p className="text-[11.5px] text-slate-600 leading-relaxed line-clamp-2">
                        {cert.description}
                      </p>

                      {/* Duration & Passing Criteria 2-Col Strip */}
                      <div className="grid grid-cols-2 divide-x divide-slate-200 pt-2">
                        <div className="flex items-start gap-1.5 pr-2">
                          <Clock className="w-4 h-4 text-emerald-600 flex-shrink-0 mt-0.5" />
                          <div className="leading-tight">
                            <p className="text-[10.5px] font-bold text-[#0B1B36]">Duration:</p>
                            <p className="text-[11px] font-extrabold text-[#0B1B36]">{cert.duration}</p>
                          </div>
                        </div>
                        <div className="flex items-start gap-1.5 pl-2.5">
                          <Target className="w-4 h-4 text-emerald-600 flex-shrink-0 mt-0.5" />
                          <div className="leading-tight">
                            <p className="text-[10.5px] font-bold text-[#0B1B36]">Passing Criteria:</p>
                            <p className="text-[11px] font-extrabold text-[#0B1B36]">{cert.passingCriteria}%</p>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Bottom Row: Exam Fee (Orange) + View Details Button */}
                  <div className="mt-4 pt-2 flex items-end justify-between gap-2">
                    <div>
                      <span className="text-[11px] text-slate-500 font-semibold block leading-none">
                        Exam Fee (INR)
                      </span>
                      <span className="text-[22px] font-black text-[#E85D04] leading-tight block mt-0.5">
                        {formatInr(getInrPrice(cert))}
                      </span>
                    </div>
                    <Link
                      to={`/certifications/${cert.code || cert.id}`}
                      className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#FF7A18] to-[#E85D04] hover:from-[#E85D04] hover:to-[#C84B02] text-white font-extrabold text-[13px] shadow-md shadow-orange-500/25 inline-flex items-center gap-1.5 active:scale-[0.98] transition-all"
                    >
                      <span>View Details</span>
                      <ArrowRight className="w-4 h-4" />
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* ============================================================ */}
        {/* DESKTOP FEATURED CERTIFICATIONS (>= md) - UNCHANGED          */}
        {/* ============================================================ */}
        <div className="hidden md:block space-y-8">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div>
              <span className="text-xs font-bold text-[#F47716] uppercase tracking-wider">Multi-Industry Catalog</span>
              <h2 className="text-2xl sm:text-3xl font-extrabold text-[#10264B] mt-1">
                Explore Featured Certifications
              </h2>
              <p className="text-xs sm:text-sm text-gray-500 mt-1 max-w-xl">
                From Artificial Intelligence and Playwright Automation to Cybersecurity and Cloud Computing.
              </p>
            </div>
            <Link
              to="/certifications"
              className="inline-flex items-center text-xs font-bold text-[#10264B] hover:text-[#F47716] transition-colors"
            >
              <span>View Full Catalogue</span>
              <ChevronRight className="w-4 h-4 ml-1 text-[#F47716] stroke-[2.5]" />
            </Link>
          </div>

          {/* Cert Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {certifications.slice(0, 3).map((cert) => (
              <div
                key={cert.id}
                className="bg-white rounded-xl border border-gray-200 shadow-sm hover:shadow-md transition-shadow p-6 flex flex-col justify-between"
              >
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold px-2.5 py-1 bg-orange-50 text-[#F47716] rounded-md font-mono">
                      {cert.code}
                    </span>
                    <span className="text-[11px] font-semibold px-2.5 py-1 bg-slate-100 text-slate-700 rounded-md">
                      {cert.level}
                    </span>
                  </div>

                  <div>
                    <h3 className="text-base font-bold text-[#10264B] leading-snug">{cert.name}</h3>
                    <p className="text-xs text-gray-500 mt-1.5 line-clamp-2">{cert.description}</p>
                  </div>

                  <div className="space-y-1.5 text-xs text-gray-600 pt-2 border-t border-gray-100">
                    <div className="flex items-center space-x-2">
                      <CheckCircle2 className="w-3.5 h-3.5 text-green-600 flex-shrink-0" />
                      <span>Duration: {cert.duration}</span>
                    </div>
                    <div className="flex items-center space-x-2">
                      <CheckCircle2 className="w-3.5 h-3.5 text-green-600 flex-shrink-0" />
                      <span>Passing Criteria: {cert.passingCriteria}%</span>
                    </div>
                  </div>
                </div>

                <div className="pt-6 mt-4 border-t border-gray-100 flex items-center justify-between">
                  <div>
                    <span className="text-[10px] text-gray-400 block font-medium">Exam Fee (INR)</span>
                    <span className="text-lg font-black text-[#10264B]">{formatInr(getInrPrice(cert))}</span>
                  </div>
                  <Link
                    to={`/certifications/${cert.code || cert.id}`}
                    className="px-4 py-2 bg-[#F47716] hover:bg-[#DC660E] text-white font-semibold text-xs rounded-md shadow-sm transition-colors"
                  >
                    View Details
                  </Link>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ================================================================= */}
      {/* MOBILE-ONLY VERIFY + GLOBAL INDUSTRY NETWORK (< md) MATCH MOCKUP  */}
      {/* ================================================================= */}
      <div className="md:hidden">
        {/* Verify Any AIICQB Certificate Instantly */}
        <section className="relative bg-gradient-to-b from-[#071A3F] via-[#0B2250] to-[#061635] text-white pt-6 pb-10 px-4 overflow-hidden">
          {/* Subtle glowing ambient orb */}
          <div className="absolute -right-12 top-6 w-48 h-48 rounded-full bg-blue-500/20 blur-2xl pointer-events-none" />

          <div className="relative z-10 space-y-4">
            {/* Top Orange Pill */}
            <span className="inline-block px-3.5 py-1.5 rounded-full bg-gradient-to-r from-[#FF7A18] to-[#F46A0A] text-white font-extrabold text-[10.5px] uppercase tracking-wider shadow-md shadow-orange-500/25">
              Online Credential Registry
            </span>

            {/* Heading + Glowing Certificate & Shield Visual */}
            <div className="flex items-center justify-between gap-3">
              <div className="flex-1 min-w-0 space-y-2">
                <h2 className="text-[22px] font-extrabold leading-[1.16] tracking-tight">
                  <span className="text-white block">Verify Any AIICQB</span>
                  <span className="text-[#F7A41D] block">Certificate Instantly</span>
                </h2>
                <p className="text-[11.5px] text-slate-200/90 leading-relaxed">
                  Employers, institutions, and candidates can validate certificate authenticity in
                  real time against the official AIICQB central verification database.
                </p>
              </div>

              {/* Right Glowing Certificate Card + Verified Shield Graphic */}
              <div className="w-[132px] flex-shrink-0 relative flex items-center justify-center">
                <img
                  src="/mobile-verify-cert-icon.jpg"
                  alt="Verified AIICQB Certificate"
                  className="w-[132px] h-auto object-contain rounded-2xl mix-blend-lighten drop-shadow-[0_0_18px_rgba(56,189,248,0.35)]"
                  style={{
                    WebkitMaskImage: 'radial-gradient(ellipse 75% 75% at 50% 50%, black 60%, transparent 100%)',
                    maskImage: 'radial-gradient(ellipse 75% 75% at 50% 50%, black 60%, transparent 100%)',
                  }}
                />
              </div>
            </div>

            {/* White Interactive Certificate Verification Form Card */}
            <form
              onSubmit={handleMobileQuickVerify}
              className="bg-white rounded-2xl p-4 shadow-[0_12px_30px_rgba(4,12,30,0.4)] space-y-3"
            >
              <label
                htmlFor="mobile-verify-cert-id"
                className="block text-xs font-extrabold text-[#0B1B36]"
              >
                Enter Certificate ID
              </label>
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="mobile-verify-cert-id"
                  type="text"
                  value={verifyCertId}
                  onChange={(e) => setVerifyCertId(e.target.value)}
                  placeholder="e.g. AIICQB-ST-CP-001"
                  className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-xs text-[#0B1B36] placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#F47716]/40 focus:border-[#F47716]"
                />
              </div>
              <button
                type="submit"
                className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-[#FF7A18] to-[#E85D04] hover:from-[#E85D04] hover:to-[#C84B02] text-white font-extrabold text-sm shadow-md shadow-orange-500/30 flex items-center justify-center gap-2 active:scale-[0.99] transition-all cursor-pointer"
              >
                <span>Verify Certificate</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>

            {/* 3-Column Trust Badges Strip */}
            <div className="grid grid-cols-3 divide-x divide-white/20 pt-2">
              <div className="flex items-center justify-center gap-1.5 px-1">
                <ShieldCheck className="w-5 h-5 text-[#F7A41D] flex-shrink-0" />
                <span className="text-[10.5px] font-bold text-white leading-tight">
                  Secure
                  <br />
                  Verification
                </span>
              </div>
              <div className="flex items-center justify-center gap-1.5 px-1">
                <Zap className="w-5 h-5 text-[#F7A41D] flex-shrink-0" />
                <span className="text-[10.5px] font-bold text-white leading-tight">
                  Real-time
                  <br />
                  Results
                </span>
              </div>
              <div className="flex items-center justify-center gap-1.5 px-1">
                <Database className="w-5 h-5 text-[#F7A41D] flex-shrink-0" />
                <span className="text-[10px] font-bold text-white leading-tight">
                  Official
                  <br />
                  AIICQB
                  <br />
                  Database
                </span>
              </div>
            </div>
          </div>

          {/* Curved Orange & White Bottom Wave Transition */}
          <svg
            viewBox="0 0 400 28"
            preserveAspectRatio="none"
            className="absolute bottom-0 left-0 w-full h-6 block"
            aria-hidden="true"
          >
            <path d="M0,4 Q100,24 220,12 T400,16 L400,28 L0,28 Z" fill="#F47716" />
            <path d="M0,10 Q105,28 225,16 T400,20 L400,28 L0,28 Z" fill="#FFFFFF" />
          </svg>
        </section>

        {/* Mobile Global Industry Network (3x4 Grid matching Mockup) */}
        <section className="bg-white px-4 pt-5 pb-7 space-y-3">
          <div>
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#E85D04] block">
              Global Industry Collaboration
            </span>
            <h2 className="text-[22px] font-extrabold text-[#0B1B36] leading-tight mt-0.5">
              Our Global Industry Network
            </h2>
            <p className="text-xs text-slate-600 leading-relaxed mt-1">
              Collaborating with industry leaders, training institutes and organizations worldwide.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-2.5 pt-1">
            <div className="p-2.5 bg-white rounded-xl border border-slate-200/90 shadow-xs flex items-center justify-center h-14">
              <WiproLogo className="h-6 w-auto max-w-full object-contain" />
            </div>
            <div className="p-2.5 bg-white rounded-xl border border-slate-200/90 shadow-xs flex items-center justify-center h-14">
              <CapgeminiLogo className="h-6 w-auto max-w-full object-contain" />
            </div>
            <div className="p-2.5 bg-white rounded-xl border border-slate-200/90 shadow-xs flex items-center justify-center h-14">
              <InfosysLogo className="h-6 w-auto max-w-full object-contain" />
            </div>
            <div className="p-2.5 bg-white rounded-xl border border-slate-200/90 shadow-xs flex items-center justify-center h-14">
              <TelusLogo className="h-6 w-auto max-w-full object-contain" />
            </div>
            <div className="p-2.5 bg-white rounded-xl border border-slate-200/90 shadow-xs flex items-center justify-center h-14">
              <DnbLogo className="h-6 w-auto max-w-full object-contain" />
            </div>
            <div className="p-2.5 bg-white rounded-xl border border-slate-200/90 shadow-xs flex items-center justify-center h-14">
              <IrisSoftwareLogo className="h-6 w-auto max-w-full object-contain" />
            </div>
            <div className="p-2.5 bg-white rounded-xl border border-slate-200/90 shadow-xs flex items-center justify-center h-14">
              <TcsLogo className="h-6 w-auto max-w-full object-contain" />
            </div>
            <div className="p-2.5 bg-white rounded-xl border border-slate-200/90 shadow-xs flex items-center justify-center h-14">
              <CognizantLogo className="h-6 w-auto max-w-full object-contain" />
            </div>
            <div className="p-2.5 bg-white rounded-xl border border-slate-200/90 shadow-xs flex items-center justify-center h-14">
              <AccentureLogo className="h-6 w-auto max-w-full object-contain" />
            </div>
            <div className="p-2.5 bg-white rounded-xl border border-slate-200/90 shadow-xs flex items-center justify-center h-14">
              <HclTechLogo className="h-6 w-auto max-w-full object-contain" />
            </div>
            <div className="p-2.5 bg-white rounded-xl border border-slate-200/90 shadow-xs flex items-center justify-center h-14">
              <MicrosoftLogo className="h-6 w-auto max-w-full object-contain" />
            </div>
            <div className="p-2.5 bg-white rounded-xl border border-slate-200/90 shadow-xs flex items-center justify-center h-14">
              <AwsLogo className="h-6 w-auto max-w-full object-contain" />
            </div>
          </div>
        </section>
      </div>

      {/* ================================================================= */}
      {/* DESKTOP VERIFY BANNER & PARTNERS (>= md) - UNCHANGED              */}
      {/* ================================================================= */}
      {/* Verify Certificate Banner matching Image 3 #7 */}
      <section className="hidden md:block max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="bg-[#10264B] text-white rounded-2xl p-8 sm:p-12 relative overflow-hidden border border-slate-700 shadow-xl">
          <div className="relative z-10 max-w-2xl space-y-4">
            <span className="inline-block px-3 py-1 bg-[#F47716] text-white font-bold text-xs uppercase tracking-wider rounded">
              Online Credential Registry
            </span>
            <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
              Verify Any AIICQB Certificate Instantly
            </h2>
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
              Employers, institutions, and candidates can validate certificate authenticity in real time against the
              official AIICQB central verification database.
            </p>
            <div className="pt-2">
              <Link
                to="/verify"
                className="inline-flex items-center space-x-2 px-6 py-3 bg-white text-[#10264B] font-bold text-xs rounded-lg hover:bg-gray-100 shadow transition-colors"
              >
                <ShieldCheck className="w-4 h-4 text-[#F47716]" />
                <span>Go to Certificate Verification Portal</span>
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Partners Section matching Image 3 #10 in FULL COLOR */}
      <section className="hidden md:block bg-white py-14 border-y border-gray-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8 text-center">
          <div className="space-y-2">
            <span className="inline-block text-sm sm:text-base md:text-lg font-black uppercase tracking-wider text-[#F47716]">
              Global Industry Collaboration
            </span>
            <h2 className="text-xl sm:text-2xl md:text-3xl font-extrabold text-[#10264B] tracking-tight">
              Collaborating with industry leaders, training institutes and organizations worldwide
            </h2>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4 sm:gap-6 items-center justify-items-center">
            {/* 1. Wipro */}
            <div className="p-4 bg-slate-50/70 rounded-xl border border-gray-100 flex items-center justify-center h-20 w-full hover:shadow-md transition-all hover:bg-white hover:border-orange-300 group">
              <WiproLogo className="h-8 w-auto max-w-[130px] object-contain transition-transform group-hover:scale-105" />
            </div>
            {/* 2. Capgemini */}
            <div className="p-4 bg-slate-50/70 rounded-xl border border-gray-100 flex items-center justify-center h-20 w-full hover:shadow-md transition-all hover:bg-white hover:border-orange-300 group">
              <CapgeminiLogo className="h-8 w-auto max-w-[130px] object-contain transition-transform group-hover:scale-105" />
            </div>
            {/* 3. Infosys */}
            <div className="p-4 bg-slate-50/70 rounded-xl border border-gray-100 flex items-center justify-center h-20 w-full hover:shadow-md transition-all hover:bg-white hover:border-orange-300 group">
              <InfosysLogo className="h-8 w-auto max-w-[130px] object-contain transition-transform group-hover:scale-105" />
            </div>
            {/* 4. TELUS */}
            <div className="p-4 bg-slate-50/70 rounded-xl border border-gray-100 flex items-center justify-center h-20 w-full hover:shadow-md transition-all hover:bg-white hover:border-orange-300 group">
              <TelusLogo className="h-8 w-auto max-w-[130px] object-contain transition-transform group-hover:scale-105" />
            </div>
            {/* 5. DNB */}
            <div className="p-4 bg-slate-50/70 rounded-xl border border-gray-100 flex items-center justify-center h-20 w-full hover:shadow-md transition-all hover:bg-white hover:border-orange-300 group">
              <DnbLogo className="h-8 w-auto max-w-[130px] object-contain transition-transform group-hover:scale-105" />
            </div>
            {/* 6. AWS */}
            <div className="p-4 bg-slate-50/70 rounded-xl border border-gray-100 flex items-center justify-center h-20 w-full hover:shadow-md transition-all hover:bg-white hover:border-orange-300 group">
              <AwsLogo className="h-8 w-auto max-w-[130px] object-contain transition-transform group-hover:scale-105" />
            </div>
            {/* 7. Iris Software */}
            <div className="p-4 bg-slate-50/70 rounded-xl border border-gray-100 flex items-center justify-center h-20 w-full hover:shadow-md transition-all hover:bg-white hover:border-orange-300 group">
              <IrisSoftwareLogo className="h-8 w-auto max-w-[130px] object-contain transition-transform group-hover:scale-105" />
            </div>
            {/* 8. TCS */}
            <div className="p-4 bg-slate-50/70 rounded-xl border border-gray-100 flex items-center justify-center h-20 w-full hover:shadow-md transition-all hover:bg-white hover:border-orange-300 group">
              <TcsLogo className="h-8 w-auto max-w-[130px] object-contain transition-transform group-hover:scale-105" />
            </div>
            {/* 9. Cognizant */}
            <div className="p-4 bg-slate-50/70 rounded-xl border border-gray-100 flex items-center justify-center h-20 w-full hover:shadow-md transition-all hover:bg-white hover:border-orange-300 group">
              <CognizantLogo className="h-8 w-auto max-w-[130px] object-contain transition-transform group-hover:scale-105" />
            </div>
            {/* 10. Accenture */}
            <div className="p-4 bg-slate-50/70 rounded-xl border border-gray-100 flex items-center justify-center h-20 w-full hover:shadow-md transition-all hover:bg-white hover:border-orange-300 group">
              <AccentureLogo className="h-8 w-auto max-w-[130px] object-contain transition-transform group-hover:scale-105" />
            </div>
            {/* 11. HCLTech */}
            <div className="p-4 bg-slate-50/70 rounded-xl border border-gray-100 flex items-center justify-center h-20 w-full hover:shadow-md transition-all hover:bg-white hover:border-orange-300 group">
              <HclTechLogo className="h-8 w-auto max-w-[130px] object-contain transition-transform group-hover:scale-105" />
            </div>
            {/* 12. Microsoft */}
            <div className="p-4 bg-slate-50/70 rounded-xl border border-gray-100 flex items-center justify-center h-20 w-full hover:shadow-md transition-all hover:bg-white hover:border-orange-300 group">
              <MicrosoftLogo className="h-8 w-auto max-w-[130px] object-contain transition-transform group-hover:scale-105" />
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};

