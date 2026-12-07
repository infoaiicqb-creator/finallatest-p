import React, { useState, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
  Headphones,
  Search,
  ArrowRight,
  User,
  Monitor,
  Award,
  Settings,
  HelpCircle,
  Ticket,
  Mail,
  ChevronDown,
  ChevronUp,
  ChevronRight,
  Phone,
  MessageCircle,
  MessageSquare,
} from 'lucide-react';

interface FaqItem {
  category: 'Registration' | 'Examination' | 'Certification' | 'Account';
  q: string;
  a: string;
}

const ALL_FAQS: FaqItem[] = [
  {
    category: 'Registration',
    q: 'How do I register and enroll for a certification?',
    a: 'Browse the Certifications catalogue, select your desired program, click "Enroll Now", and complete the secure payment. Your candidate account will immediately reflect the active enrollment.',
  },
  {
    category: 'Examination',
    q: 'How does the online proctored exam work?',
    a: 'Once enrolled, navigate to "My Exams" in your Candidate Portal and choose an available exam window. When your slot opens, click "Join Exam" to enter the secure browser-based testing environment with live timer countdown and automated evaluation.',
  },
  {
    category: 'Certification',
    q: 'How and when do I receive my certificate?',
    a: 'Examinations scoring 70% or higher pass automatically. Your official AIICQB Professional Certificate—complete with a unique Certificate ID and verifiable QR code—is issued immediately in your Candidate Portal for PDF download and sharing.',
  },
  {
    category: 'Examination',
    q: 'What is the retake policy if I score below 70%?',
    a: 'Candidates who score below the 70% passing threshold can review their domain performance breakdown and schedule a retake directly from "My Exams" after the recommended 48-hour preparation window.',
  },
  {
    category: 'Certification',
    q: 'Can employers verify my certificate without an account?',
    a: 'Yes. Employers and institutions can visit the public Certificate Verification Registry (/verify), enter your unique Certificate ID or Candidate ID, or scan the QR code on your certificate to instantly confirm authenticity and active standing.',
  },
  {
    category: 'Account',
    q: 'How do I update my candidate profile or reset my password?',
    a: 'Sign in to your Candidate Portal and open "Profile" or "Settings" to update your contact details or change your password. If you cannot sign in, use the "Forgot Password" option on the Login page for instant email recovery.',
  },
  {
    category: 'Registration',
    q: 'What payment methods are accepted for exam enrollment?',
    a: 'AIICQB accepts major credit/debit cards, UPI, net banking, and international payment methods through our encrypted checkout gateway, with automated payment receipts generated in your portal.',
  },
];

export const SupportHelpCenter: React.FC = () => {
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<string | null>(null);
  const [showAllFaqs, setShowAllFaqs] = useState(false);
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const faqSectionRef = useRef<HTMLDivElement>(null);

  const scrollToFaqs = () => {
    faqSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setActiveCategory(null);
    setShowAllFaqs(true);
    setOpenFaq(0);
    scrollToFaqs();
  };

  const handleQuickLink = (cat: string) => {
    const next = activeCategory === cat ? null : cat;
    setActiveCategory(next);
    setSearchQuery('');
    setShowAllFaqs(true);
    setOpenFaq(0);
    scrollToFaqs();
  };

  const filteredFaqs = ALL_FAQS.filter((item) => {
    if (activeCategory && item.category !== activeCategory) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      return (
        item.q.toLowerCase().includes(q) ||
        item.a.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const displayedFaqs =
    showAllFaqs || activeCategory || searchQuery.trim()
      ? filteredFaqs
      : filteredFaqs.slice(0, 5);

  const quickLinks = [
    { label: 'Registration', icon: User },
    { label: 'Examination', icon: Monitor },
    { label: 'Certification', icon: Award },
    { label: 'Account', icon: Settings },
  ];

  return (
    <div className="bg-white min-h-screen pb-14 md:pb-20">
      {/* ================================================================= */}
      {/* HERO BANNER: HELP CENTER & SUPPORT                                */}
      {/* ================================================================= */}
      {/* Mobile Hero (< md): Stacked text + search above uncropped banner */}
      <section className="md:hidden bg-[#042159] overflow-hidden">
        <div className="px-5 pt-7 pb-4 space-y-3.5 relative z-10">
          <div className="animate-hero-1 inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#0A3075]/90 border border-sky-300/35 text-xs font-semibold text-white">
            <Headphones className="w-3.5 h-3.5 text-[#FFB347]" />
            <span>Candidate Care</span>
          </div>

          <h1 className="animate-hero-2 font-black tracking-tight leading-[1.1] text-3xl">
            <span className="block text-white">Help Center &amp;</span>
            <span className="block bg-gradient-to-r from-[#FFD074] via-[#FF8C24] to-[#F46A0A] bg-clip-text text-transparent animate-gradient-text">
              Support
            </span>
          </h1>

          <p className="animate-hero-3 text-[13.5px] text-slate-100/95 leading-relaxed">
            Get answers to common queries, raise a support ticket, or contact our expert support
            team.
          </p>

          {/* Mobile Search Bar */}
          <form
            onSubmit={handleSearchSubmit}
            className="animate-hero-4 flex items-center bg-white rounded-full p-1.5 shadow-xl"
          >
            <Search className="w-4 h-4 text-slate-400 ml-3 flex-shrink-0" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search for help (e.g., registration, exam)..."
              className="flex-1 px-2.5 py-2 text-xs text-slate-800 placeholder:text-slate-400 bg-transparent focus:outline-none min-w-0"
            />
            <button
              type="submit"
              className="px-4 py-2 rounded-full bg-gradient-to-r from-[#FF8424] to-[#E85D04] text-white font-bold text-xs inline-flex items-center gap-1 flex-shrink-0 cursor-pointer"
            >
              <span>Search</span>
              <ArrowRight className="w-3.5 h-3.5 stroke-[2.5]" />
            </button>
          </form>

          {/* Mobile Quick Links */}
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <span className="text-[11px] font-semibold text-slate-200">Quick Links:</span>
            {quickLinks.map((ql) => {
              const IconComp = ql.icon;
              const isSelected = activeCategory === ql.label;
              return (
                <button
                  key={ql.label}
                  type="button"
                  onClick={() => handleQuickLink(ql.label)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-[#F47716] border-[#F47716] text-white'
                      : 'bg-[#082B6B]/80 border-sky-300/35 text-slate-100 hover:border-[#F47716]'
                  }`}
                >
                  <IconComp className="w-3 h-3" />
                  <span>{ql.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="w-full -mt-1">
          <img
            src="/support-hero-bg.jpg"
            alt="AIICQB Candidate Support Specialist"
            className="w-full h-auto block object-cover border-0 outline-none"
          />
        </div>
      </section>

      {/* Desktop Hero (>= md): Full uncropped banner artwork with left search & quick links */}
      <section className="hidden md:block relative w-full bg-white overflow-hidden">
        <img
          src="/support-hero-bg.jpg"
          alt="AIICQB Candidate Support Specialist"
          className="w-full h-auto block select-none pointer-events-none border-0 outline-none"
        />

        <div className="absolute inset-0 flex items-center">
          <div className="max-w-7xl mx-auto w-full px-6 lg:px-8 pb-8 lg:pb-12">
            <div className="max-w-[56%] lg:max-w-[54%] space-y-3 lg:space-y-4">
              {/* Candidate Care Pill */}
              <div className="animate-hero-1 inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#092C6D]/85 backdrop-blur-md border border-sky-300/35 shadow-sm text-xs lg:text-[13px] font-semibold text-white">
                <Headphones className="w-4 h-4 text-[#FFB347]" />
                <span>Candidate Care</span>
              </div>

              {/* Bold 2-Line Headline */}
              <h1 className="animate-hero-2 text-3xl lg:text-[44px] xl:text-[50px] font-black tracking-tight leading-[1.06] drop-shadow-sm">
                <span className="block text-white">Help Center &amp;</span>
                <span className="block bg-gradient-to-r from-[#FFD074] via-[#FF8C24] to-[#F46A0A] bg-clip-text text-transparent pb-0.5 animate-gradient-text">
                  Support
                </span>
              </h1>

              {/* Subtitle */}
              <p className="animate-hero-3 text-xs lg:text-[15px] text-slate-100/95 max-w-md leading-relaxed drop-shadow-xs">
                Get answers to common queries, raise a support ticket, or contact our expert support
                team.
              </p>

              {/* Integrated Search Bar */}
              <form
                onSubmit={handleSearchSubmit}
                className="animate-hero-4 flex items-center bg-white rounded-full p-1.5 shadow-[0_12px_30px_rgba(4,20,56,0.32)] max-w-xl border border-white/80"
              >
                <Search className="w-5 h-5 text-slate-400 ml-3.5 flex-shrink-0" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search for help (e.g., registration, exam, certificate)"
                  className="flex-1 px-3 py-2 text-xs lg:text-sm text-slate-800 placeholder:text-slate-400 bg-transparent focus:outline-none min-w-0"
                />
                <button
                  type="submit"
                  className="group relative overflow-hidden px-5 lg:px-6 py-2.5 rounded-full bg-gradient-to-r from-[#FF8424] via-[#F47716] to-[#E05804] hover:from-[#FF9038] hover:to-[#C84B02] text-white font-extrabold text-xs lg:text-sm shadow-md inline-flex items-center gap-1.5 flex-shrink-0 transition-all cursor-pointer"
                >
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/35 to-transparent animate-btn-shine"
                  />
                  <span className="relative z-10">Search</span>
                  <ArrowRight className="w-4 h-4 stroke-[2.5] relative z-10 transition-transform group-hover:translate-x-0.5" />
                </button>
              </form>

              {/* Quick Links Pills */}
              <div className="animate-hero-5 flex flex-wrap items-center gap-2 pt-0.5">
                <span className="text-xs font-semibold text-slate-200 mr-0.5">Quick Links:</span>
                {quickLinks.map((ql) => {
                  const IconComp = ql.icon;
                  const isSelected = activeCategory === ql.label;
                  return (
                    <button
                      key={ql.label}
                      type="button"
                      onClick={() => handleQuickLink(ql.label)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border backdrop-blur-xs transition-all cursor-pointer ${
                        isSelected
                          ? 'bg-[#F47716] border-[#F47716] text-white shadow-sm'
                          : 'bg-[#082A6B]/80 border-sky-300/35 text-slate-100 hover:bg-white/15 hover:border-[#F47716]'
                      }`}
                    >
                      <IconComp className="w-3.5 h-3.5 text-[#FFB347]" />
                      <span>{ql.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ================================================================= */}
      {/* MAIN CONTENT CONTAINER                                            */}
      {/* ================================================================= */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 md:pt-8 space-y-8 md:space-y-10">
        {/* --------------------------------------------------------------- */}
        {/* ROW 1: 3 COLOR-CODED SUPPORT ACTION CARDS                       */}
        {/* --------------------------------------------------------------- */}
        <section className="grid grid-cols-1 md:grid-cols-3 gap-5 lg:gap-6">
          {/* Card 1: FAQs */}
          <button
            type="button"
            onClick={() => {
              setActiveCategory(null);
              setSearchQuery('');
              setShowAllFaqs(true);
              scrollToFaqs();
            }}
            className="group text-left rounded-2xl bg-gradient-to-br from-[#FFF9F2] via-[#FFF4E6] to-[#FFE7CC] border-[1.5px] border-orange-300/80 shadow-[0_10px_28px_rgba(244,119,22,0.13)] hover:shadow-[0_14px_34px_rgba(244,119,22,0.22)] hover:-translate-y-1 transition-all p-5 lg:p-6 flex items-center gap-4 relative cursor-pointer"
          >
            <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-[#FF9A34] to-[#E85D04] text-white flex items-center justify-center flex-shrink-0 shadow-[0_8px_20px_rgba(244,119,22,0.35)] group-hover:scale-105 transition-transform">
              <HelpCircle className="w-9 h-9 stroke-[2.2]" />
            </div>
            <div className="min-w-0 pr-7">
              <h3 className="text-xl font-black text-[#0B1B36] tracking-tight">FAQs</h3>
              <p className="text-xs sm:text-[13px] text-slate-700 leading-relaxed mt-1">
                Find quick answers to commonly asked questions about registration, exams, and
                certifications.
              </p>
            </div>
            <span className="absolute bottom-4 right-4 w-8 h-8 rounded-full bg-white shadow-sm border border-orange-200 text-[#F47716] flex items-center justify-center group-hover:bg-[#F47716] group-hover:text-white transition-colors">
              <ArrowRight className="w-4 h-4 stroke-[2.5]" />
            </span>
          </button>

          {/* Card 2: Raise a Ticket */}
          <Link
            to="/portal/support"
            className="group rounded-2xl bg-gradient-to-br from-[#F4FAFF] via-[#EBF5FF] to-[#D6EBFF] border-[1.5px] border-sky-300/80 shadow-[0_10px_28px_rgba(14,165,233,0.13)] hover:shadow-[0_14px_34px_rgba(14,165,233,0.22)] hover:-translate-y-1 transition-all p-5 lg:p-6 flex items-center gap-4 relative"
          >
            <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-[#2B8EF7] to-[#0B57D0] text-white flex items-center justify-center flex-shrink-0 shadow-[0_8px_20px_rgba(14,116,214,0.32)] group-hover:scale-105 transition-transform">
              <Ticket className="w-9 h-9 stroke-[2.1] -rotate-12" />
            </div>
            <div className="min-w-0 pr-7">
              <h3 className="text-xl font-black text-[#0B1B36] tracking-tight">Raise a Ticket</h3>
              <p className="text-xs sm:text-[13px] text-slate-700 leading-relaxed mt-1">
                Submit a support request and get assistance from our technical team.
              </p>
            </div>
            <span className="absolute bottom-4 right-4 w-8 h-8 rounded-full bg-white shadow-sm border border-sky-200 text-[#F47716] flex items-center justify-center group-hover:bg-[#F47716] group-hover:text-white transition-colors">
              <ArrowRight className="w-4 h-4 stroke-[2.5]" />
            </span>
          </Link>

          {/* Card 3: Email Support */}
          <a
            href="mailto:support@aiicqb.org"
            className="group rounded-2xl bg-gradient-to-br from-[#F3FDF7] via-[#E9FBF0] to-[#D4F6E2] border-[1.5px] border-emerald-300/80 shadow-[0_10px_28px_rgba(34,197,94,0.13)] hover:shadow-[0_14px_34px_rgba(34,197,94,0.22)] hover:-translate-y-1 transition-all p-5 lg:p-6 flex items-center gap-4 relative"
          >
            <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-[#34D369] to-[#16A34A] text-white flex items-center justify-center flex-shrink-0 shadow-[0_8px_20px_rgba(22,163,74,0.32)] group-hover:scale-105 transition-transform">
              <Mail className="w-9 h-9 stroke-[2.1]" />
            </div>
            <div className="min-w-0 pr-7">
              <h3 className="text-xl font-black text-[#0B1B36] tracking-tight">Email Support</h3>
              <p className="text-xs sm:text-[13px] font-extrabold text-[#15803D] mt-0.5 truncate">
                support@aiicqb.org
              </p>
              <p className="text-xs sm:text-[13px] text-slate-700 leading-relaxed mt-0.5">
                Get direct help from our candidate support team.
              </p>
            </div>
            <span className="absolute bottom-4 right-4 w-8 h-8 rounded-full bg-white shadow-sm border border-emerald-200 text-[#F47716] flex items-center justify-center group-hover:bg-[#F47716] group-hover:text-white transition-colors">
              <ArrowRight className="w-4 h-4 stroke-[2.5]" />
            </span>
          </a>
        </section>

        {/* --------------------------------------------------------------- */}
        {/* ROW 2: POPULAR QUESTIONS (LEFT) + CONTACT SUPPORT CARD (RIGHT)  */}
        {/* --------------------------------------------------------------- */}
        <section
          ref={faqSectionRef}
          className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-7 items-start scroll-mt-24"
        >
          {/* Left Column: Popular Questions Accordion */}
          <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200/85 shadow-[0_12px_32px_rgba(11,27,54,0.07)] p-5 sm:p-7 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="w-1 h-7 rounded-full bg-[#F47716]" />
                <h2 className="text-xl sm:text-2xl font-black text-[#0B1B36] tracking-tight">
                  Popular Questions
                </h2>
                {activeCategory && (
                  <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-orange-50 text-[#F47716] border border-orange-200">
                    {activeCategory}
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  setActiveCategory(null);
                  setSearchQuery('');
                  setShowAllFaqs((prev) => !prev);
                }}
                className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-[#0B1B36] hover:text-[#F47716] transition-colors cursor-pointer"
              >
                <span>{showAllFaqs ? 'Show Top FAQs' : 'View All FAQs'}</span>
                <ArrowRight className="w-4 h-4 text-[#F47716] stroke-[2.5]" />
              </button>
            </div>

            {displayedFaqs.length === 0 ? (
              <div className="py-10 text-center space-y-2 bg-slate-50 rounded-xl border border-slate-100">
                <p className="text-sm font-bold text-[#0B1B36]">
                  No matching help articles found for &ldquo;{searchQuery}&rdquo;
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setActiveCategory(null);
                  }}
                  className="text-xs font-bold text-[#F47716] hover:underline cursor-pointer"
                >
                  Clear search filter
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {displayedFaqs.map((faq, idx) => {
                  const isOpen = openFaq === idx;
                  return (
                    <div
                      key={faq.q}
                      className={`rounded-xl border transition-all ${
                        isOpen
                          ? 'bg-[#F5F9FF] border-sky-200/90 shadow-xs'
                          : 'bg-white border-slate-200/80 hover:border-orange-200'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setOpenFaq(isOpen ? null : idx)}
                        className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left cursor-pointer"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="w-7 h-7 rounded-full bg-gradient-to-br from-[#FF8C24] to-[#E85D04] text-white font-black text-xs flex items-center justify-center flex-shrink-0 shadow-2xs">
                            Q
                          </span>
                          <span className="text-sm sm:text-[15px] font-bold text-[#0B1B36] leading-snug">
                            {faq.q}
                          </span>
                        </div>
                        {isOpen ? (
                          <ChevronUp className="w-5 h-5 text-[#F47716] stroke-[2.5] flex-shrink-0" />
                        ) : (
                          <ChevronDown className="w-5 h-5 text-slate-500 stroke-[2.5] flex-shrink-0" />
                        )}
                      </button>

                      {isOpen && (
                        <div className="px-4 pb-4 pt-0.5">
                          <div className="bg-white rounded-xl border border-sky-100 p-3.5 sm:p-4 flex items-start gap-3">
                            <span className="w-7 h-7 rounded-full bg-gradient-to-br from-[#2B8EF7] to-[#1565C0] text-white font-black text-xs flex items-center justify-center flex-shrink-0 mt-0.5 shadow-2xs">
                              A
                            </span>
                            <p className="text-xs sm:text-[13.5px] text-slate-700 leading-relaxed">
                              {faq.a}
                            </p>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right Column: Glowing Contact Support Panel */}
          <div className="lg:col-span-5 rounded-2xl bg-gradient-to-br from-[#06327E] via-[#07265E] to-[#051B47] p-6 sm:p-7 text-white shadow-[0_16px_38px_rgba(6,44,110,0.28)] relative overflow-hidden border border-sky-400/25">
            {/* Ambient Neon Glow Accents */}
            <div
              aria-hidden="true"
              className="absolute -top-10 -right-10 w-44 h-44 rounded-full bg-sky-400/25 blur-3xl pointer-events-none"
            />
            <div
              aria-hidden="true"
              className="absolute -bottom-10 -left-10 w-44 h-44 rounded-full bg-[#F47716]/30 blur-3xl pointer-events-none"
            />

            {/* Header Row with Neon Headset Accent */}
            <div className="relative z-10 flex items-start justify-between gap-3 mb-5">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2.5">
                  <span className="w-1 h-7 rounded-full bg-[#F47716]" />
                  <h2 className="text-xl sm:text-2xl font-black tracking-tight text-white">
                    Contact Support
                  </h2>
                </div>
                <p className="text-xs sm:text-[13.5px] text-slate-200/90 leading-relaxed max-w-[260px]">
                  Need more help? Reach out to us through any of the following channels.
                </p>
              </div>
              <div className="w-12 h-12 rounded-2xl bg-sky-400/15 border border-sky-300/35 flex items-center justify-center flex-shrink-0 shadow-[0_0_24px_rgba(56,189,248,0.45)]">
                <Headphones className="w-6 h-6 text-[#FFB347]" />
              </div>
            </div>

            {/* 3 White Contact Channel Cards */}
            <div className="relative z-10 space-y-3.5">
              {/* Phone Support */}
              <a
                href="tel:+493065432100"
                className="group flex items-center justify-between gap-3 bg-white hover:bg-orange-50/60 text-[#0B1B36] rounded-xl p-3.5 sm:p-4 shadow-md transition-all hover:-translate-y-0.5"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <span className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#2B8EF7] to-[#0B57D0] text-white flex items-center justify-center flex-shrink-0 shadow-sm">
                    <Phone className="w-5 h-5" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-500">Phone Support</p>
                    <p className="text-sm sm:text-[15px] font-black text-[#0B1B36] truncate">
                      +49 30 6543 2100
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Mon – Fri, 9:00 AM – 6:00 PM (CET)
                    </p>
                  </div>
                </div>
                <ChevronRight className="w-5 h-5 text-[#F47716] stroke-[2.5] flex-shrink-0 group-hover:translate-x-0.5 transition-transform" />
              </a>

              {/* WhatsApp Support */}
              <a
                href="https://wa.me/4915234567890"
                target="_blank"
                rel="noopener noreferrer"
                className="group flex items-center justify-between gap-3 bg-white hover:bg-orange-50/60 text-[#0B1B36] rounded-xl p-3.5 sm:p-4 shadow-md transition-all hover:-translate-y-0.5"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <span className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#25D366] to-[#128C4A] text-white flex items-center justify-center flex-shrink-0 shadow-sm">
                    <MessageCircle className="w-5 h-5" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-500">WhatsApp Support</p>
                    <p className="text-sm sm:text-[15px] font-black text-[#0B1B36] truncate">
                      +49 152 3456 7890
                    </p>
                    <p className="text-[11px] text-slate-500">Quick assistance via WhatsApp</p>
                  </div>
                </div>
                <ChevronRight className="w-5 h-5 text-[#F47716] stroke-[2.5] flex-shrink-0 group-hover:translate-x-0.5 transition-transform" />
              </a>

              {/* Live Chat / Contact Form */}
              <Link
                to="/contact"
                className="group flex items-center justify-between gap-3 bg-white hover:bg-orange-50/60 text-[#0B1B36] rounded-xl p-3.5 sm:p-4 shadow-md transition-all hover:-translate-y-0.5"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <span className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#FF8C24] to-[#E85D04] text-white flex items-center justify-center flex-shrink-0 shadow-sm">
                    <MessageSquare className="w-5 h-5" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm sm:text-[15px] font-black text-[#0B1B36]">Live Chat</p>
                    <p className="text-[11.5px] text-slate-600 leading-snug">
                      Chat with our support team (Available during business hours)
                    </p>
                  </div>
                </div>
                <ChevronRight className="w-5 h-5 text-[#F47716] stroke-[2.5] flex-shrink-0 group-hover:translate-x-0.5 transition-transform" />
              </Link>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
