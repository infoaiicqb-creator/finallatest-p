import React from 'react';
import { Link } from 'react-router-dom';
import { Mail, MapPin, ShieldCheck, Check, Layers, Laptop, Users } from 'lucide-react';

export const Footer: React.FC = () => {
  const copyrightYear = Math.max(2027, new Date().getFullYear());
  const scrollToTop = () => {
    window.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
  };

  return (
    <footer>
      {/* ============================================================ */}
      {/* MOBILE-ONLY FOOTER (< md) MATCHING UPLOADED MOCKUP           */}
      {/* ============================================================ */}
      <div className="md:hidden">
        {/* Band 1: Dark Navy About AIICQB */}
        <div className="bg-[#091D42] text-white px-4 py-5 border-b-[3px] border-[#F47716]">
          <div className="flex items-start gap-3.5">
            <div className="bg-white rounded-xl px-2.5 py-2 shadow-md flex-shrink-0 mt-1">
              <img
                src="/aicqb-logo.png"
                alt="AIICQB Logo"
                className="h-9 w-auto max-w-[105px] object-contain"
              />
            </div>
            <div className="flex-1 min-w-0 space-y-1.5">
              <h4 className="text-sm font-extrabold text-white tracking-tight">About AIICQB</h4>
              <p className="text-[10.5px] text-slate-200/90 leading-relaxed">
                AI International Certification &amp; Qualification Board (AIICQB) is an independent
                professional body setting benchmarks for global skill standards, verified
                assessments, and multi-industry qualifications.
              </p>
              <div className="pt-1 space-y-1 text-[10px] text-slate-300">
                <div className="flex items-start gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-[#F47716] flex-shrink-0 mt-0.5" />
                  <span>Berlin, Mitte, Federal State of Berlin, Germany</span>
                </div>
                <div className="flex items-start gap-1.5">
                  <Mail className="w-3.5 h-3.5 text-[#F47716] flex-shrink-0 mt-0.5" />
                  <span className="break-all">
                    <a href="mailto:support@aiicqb.org" className="hover:text-white">
                      support@aiicqb.org
                    </a>{' '}
                    |{' '}
                    <a href="mailto:contact@aiicqb.org" className="hover:text-white">
                      contact@aiicqb.org
                    </a>
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Band 2: White 3-Column Quick Links */}
        <div className="bg-white text-[#0B1B36] px-3 py-5 border-b-[3px] border-[#F47716]">
          <div className="grid grid-cols-3 gap-2">
            {/* Col 1: Certification Domains */}
            <div className="space-y-2">
              <div className="flex items-center gap-1.5">
                <Layers className="w-4 h-4 text-[#F47716] flex-shrink-0" />
                <h5 className="text-[9.5px] font-extrabold uppercase tracking-tight text-[#0B1B36] leading-tight">
                  Certification Domains
                </h5>
              </div>
              <ul className="space-y-1.5 text-[10px] font-medium text-slate-700">
                {[
                  { label: 'AI & Machine Learning', to: '/certifications?domain=AI+%26+Machine+Learning' },
                  { label: 'Software Testing & QA', to: '/certifications?domain=Software+Testing' },
                  { label: 'Data Science & Analytics', to: '/certifications?domain=Data+Science' },
                  { label: 'Cybersecurity Defense', to: '/certifications?domain=Cybersecurity' },
                  { label: 'Cloud & DevOps', to: '/certifications?domain=Cloud+Computing' },
                  { label: 'Business Analysis & PM', to: '/certifications?domain=Business+Analysis' },
                ].map((item) => (
                  <li key={item.label}>
                    <Link
                      to={item.to}
                      onClick={scrollToTop}
                      className="flex items-start gap-1 hover:text-[#F47716] transition-colors leading-tight"
                    >
                      <Check className="w-3 h-3 text-[#F47716] flex-shrink-0 mt-0.5" strokeWidth={3} />
                      <span>{item.label}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>

            {/* Col 2: Platform & Verify */}
            <div className="space-y-2 border-x border-slate-100 px-1.5">
              <div className="flex items-center gap-1.5">
                <Laptop className="w-4 h-4 text-[#F47716] flex-shrink-0" />
                <h5 className="text-[9.5px] font-extrabold uppercase tracking-tight text-[#0B1B36] leading-tight">
                  Platform &amp; Verify
                </h5>
              </div>
              <ul className="space-y-1.5 text-[10px] font-medium text-slate-700">
                {[
                  { label: 'Verify Certificate', to: '/verify' },
                  { label: 'Online Examinations', to: '/exams' },
                  { label: 'Learning Hub (LMS)', to: '/learning' },
                  { label: 'Pricing & Plans', to: '/pricing' },
                  { label: 'Study Guides & Syllabi', to: '/resources' },
                  { label: 'Events & Webinars', to: '/events' },
                ].map((item) => (
                  <li key={item.label}>
                    <Link
                      to={item.to}
                      onClick={scrollToTop}
                      className="flex items-start gap-1 hover:text-[#F47716] transition-colors leading-tight"
                    >
                      <Check className="w-3 h-3 text-[#F47716] flex-shrink-0 mt-0.5" strokeWidth={3} />
                      <span>{item.label}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>

            {/* Col 3: Organization */}
            <div className="space-y-2">
              <div className="flex items-center gap-1.5">
                <Users className="w-4 h-4 text-[#F47716] flex-shrink-0" />
                <h5 className="text-[9.5px] font-extrabold uppercase tracking-tight text-[#0B1B36] leading-tight">
                  Organization
                </h5>
              </div>
              <ul className="space-y-1.5 text-[10px] font-medium text-slate-700">
                {[
                  { label: 'About AIICQB', to: '/about' },
                  { label: 'Training Partners', to: '/partners' },
                  { label: 'Careers at AIICQB', to: '/careers' },
                  { label: 'Blog & Industry Insights', to: '/blog' },
                  { label: 'Help Center & Support', to: '/support' },
                  { label: 'Contact Advisory Team', to: '/contact' },
                ].map((item) => (
                  <li key={item.label}>
                    <Link
                      to={item.to}
                      onClick={scrollToTop}
                      className="flex items-start gap-1 hover:text-[#F47716] transition-colors leading-tight"
                    >
                      <Check className="w-3 h-3 text-[#F47716] flex-shrink-0 mt-0.5" strokeWidth={3} />
                      <span>{item.label}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>

        {/* Band 3: Dark Navy Legal & Copyright Bar with Bottom Orange Wave */}
        <div className="bg-[#071633] text-white px-4 pt-4 pb-7 relative overflow-hidden">
          <div className="flex items-center gap-3.5 relative z-10">
            <div className="flex-shrink-0 pr-3 border-r border-slate-700/80">
              <img
                src="/aiicqb-logo-white.png"
                alt="AIICQB"
                className="h-10 w-auto max-w-[115px] object-contain"
              />
            </div>
            <div className="flex-1 min-w-0 space-y-1.5 text-[10px] text-slate-300 leading-snug">
              <p>
                © {copyrightYear} AIICQB – AI International Certification &amp;
                Qualification Board. All rights reserved.
              </p>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] font-semibold text-white">
                <Link to="/terms" onClick={scrollToTop} className="hover:text-[#F47716]">
                  Terms of Service
                </Link>
                <span className="text-[#F47716]">|</span>
                <Link to="/privacy" onClick={scrollToTop} className="hover:text-[#F47716]">
                  Privacy Policy
                </Link>
                <span className="text-[#F47716]">|</span>
                <Link to="/code-of-ethics" onClick={scrollToTop} className="hover:text-[#F47716]">
                  Examination Code of Ethics
                </Link>
              </div>
            </div>
          </div>

          {/* Bottom Orange Curve Accent */}
          <svg
            viewBox="0 0 400 24"
            preserveAspectRatio="none"
            className="absolute bottom-0 left-0 w-full h-5 block"
            aria-hidden="true"
          >
            <path d="M0,20 Q180,24 400,2 L400,24 L0,24 Z" fill="#F47716" />
          </svg>
        </div>
      </div>

      {/* ============================================================ */}
      {/* DESKTOP FOOTER (>= md) - UNCHANGED                           */}
      {/* ============================================================ */}
      <div className="hidden md:block bg-[#10264B] text-white pt-14 pb-8 border-t-4 border-[#F47716]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-8 pb-12 border-b border-slate-700/60">
          {/* Column 1: Brand & About */}
          <div className="lg:col-span-2 space-y-4 text-center md:text-left flex flex-col items-center md:items-start">
            <div className="flex items-center space-x-3 bg-white px-4 py-2.5 rounded-xl max-w-fit shadow-md mx-auto md:mx-0">
              <img src="/aicqb-logo.png" alt="AIICQB Logo" className="h-14 sm:h-16 w-auto object-contain" />
            </div>
            <p className="text-slate-300 text-sm leading-relaxed max-w-sm mx-auto md:mx-0">
              AI International Certification & Qualification Board (AIICQB) is an independent professional body setting
              benchmarks for global skill standards, verified assessments, and multi-industry qualifications.
            </p>
            <div className="pt-2 text-xs text-slate-400 space-y-1.5 w-full flex flex-col items-center md:items-start">
              <div className="flex items-center justify-center md:justify-start space-x-2">
                <MapPin className="w-4 h-4 text-[#F47716] flex-shrink-0" />
                <span>Berlin, Mitte, Federal State of Berlin, Germany</span>
              </div>
              <div className="flex flex-wrap items-center justify-center md:justify-start gap-1.5">
                <Mail className="w-4 h-4 text-[#F47716] flex-shrink-0" />
                <a href="mailto:support@aiicqb.org" className="hover:text-white transition-colors">
                  support@aiicqb.org
                </a>
                <span>|</span>
                <a href="mailto:contact@aiicqb.org" className="hover:text-white transition-colors">
                  contact@aiicqb.org
                </a>
              </div>
            </div>
          </div>

          {/* Column 2: Certifications */}
          <div className="text-center md:text-left flex flex-col items-center md:items-start">
            <h4 className="text-white font-semibold text-sm uppercase tracking-wider mb-4 border-b-2 md:border-b-0 md:border-l-2 pb-1 md:pb-0 md:pl-2 border-[#F47716] inline-block">
              Certification Domains
            </h4>
            <ul className="space-y-2 text-xs text-slate-300 w-full text-center md:text-left">
              <li>
                <Link to="/certifications?domain=AI+%26+Machine+Learning" onClick={scrollToTop} className="hover:text-[#F47716] transition-colors">
                  AI & Machine Learning
                </Link>
              </li>
              <li>
                <Link to="/certifications?domain=Software+Testing" onClick={scrollToTop} className="hover:text-[#F47716] transition-colors">
                  Software Testing & QA
                </Link>
              </li>
              <li>
                <Link to="/certifications?domain=Data+Science" onClick={scrollToTop} className="hover:text-[#F47716] transition-colors">
                  Data Science & Analytics
                </Link>
              </li>
              <li>
                <Link to="/certifications?domain=Cybersecurity" onClick={scrollToTop} className="hover:text-[#F47716] transition-colors">
                  Cybersecurity Defense
                </Link>
              </li>
              <li>
                <Link to="/certifications?domain=Cloud+Computing" onClick={scrollToTop} className="hover:text-[#F47716] transition-colors">
                  Cloud & DevOps
                </Link>
              </li>
              <li>
                <Link to="/certifications?domain=Business+Analysis" onClick={scrollToTop} className="hover:text-[#F47716] transition-colors">
                  Business Analysis & PM
                </Link>
              </li>
            </ul>
          </div>

          {/* Column 3: Platform & Verify */}
          <div className="text-center md:text-left flex flex-col items-center md:items-start">
            <h4 className="text-white font-semibold text-sm uppercase tracking-wider mb-4 border-b-2 md:border-b-0 md:border-l-2 pb-1 md:pb-0 md:pl-2 border-[#F47716] inline-block">
              Platform & Verify
            </h4>
            <ul className="space-y-2 text-xs text-slate-300 w-full text-center md:text-left">
              <li>
                <Link to="/verify" onClick={scrollToTop} className="text-[#F47716] font-semibold hover:underline flex items-center justify-center md:justify-start">
                  <ShieldCheck className="w-3.5 h-3.5 mr-1" />
                  Verify Certificate
                </Link>
              </li>
              <li>
                <Link to="/exams" onClick={scrollToTop} className="hover:text-[#F47716] transition-colors">
                  Online Examinations
                </Link>
              </li>
              <li>
                <Link to="/learning" onClick={scrollToTop} className="hover:text-[#F47716] transition-colors">
                  Learning Hub (LMS)
                </Link>
              </li>
              <li>
                <Link to="/pricing" onClick={scrollToTop} className="hover:text-[#F47716] transition-colors">
                  Pricing & Plans
                </Link>
              </li>
              <li>
                <Link to="/resources" onClick={scrollToTop} className="hover:text-[#F47716] transition-colors">
                  Study Guides & Syllabi
                </Link>
              </li>
              <li>
                <Link to="/events" onClick={scrollToTop} className="hover:text-[#F47716] transition-colors">
                  Events & Webinars
                </Link>
              </li>
            </ul>
          </div>

          {/* Column 4: Trust & Organization */}
          <div className="text-center md:text-left flex flex-col items-center md:items-start">
            <h4 className="text-white font-semibold text-sm uppercase tracking-wider mb-4 border-b-2 md:border-b-0 md:border-l-2 pb-1 md:pb-0 md:pl-2 border-[#F47716] inline-block">
              Organization
            </h4>
            <ul className="space-y-2 text-xs text-slate-300 w-full text-center md:text-left">
              <li>
                <Link to="/about" onClick={scrollToTop} className="hover:text-[#F47716] transition-colors">
                  About AIICQB
                </Link>
              </li>
              <li>
                <Link to="/partners" onClick={scrollToTop} className="hover:text-[#F47716] transition-colors">
                  Training Partners
                </Link>
              </li>
              <li>
                <Link to="/careers" onClick={scrollToTop} className="hover:text-[#F47716] transition-colors">
                  Careers at AIICQB
                </Link>
              </li>
              <li>
                <Link to="/blog" onClick={scrollToTop} className="hover:text-[#F47716] transition-colors">
                  Blog & Industry Insights
                </Link>
              </li>
              <li>
                <Link to="/support" onClick={scrollToTop} className="hover:text-[#F47716] transition-colors">
                  Help Center & Support
                </Link>
              </li>
              <li>
                <Link to="/contact" onClick={scrollToTop} className="hover:text-[#F47716] transition-colors">
                  Contact Advisory Team
                </Link>
              </li>
            </ul>
          </div>
        </div>

        {/* Copyright and Links */}
        <div className="pt-6 pb-4 text-xs text-slate-400 text-center md:text-left">
          <div className="flex flex-col md:flex-row items-center justify-center md:justify-between text-xs text-center md:text-left">
            <p className="text-center md:text-left">© {copyrightYear} AIICQB – AI International Certification & Qualification Board. All rights reserved.</p>
            <div className="flex flex-wrap items-center justify-center md:justify-end gap-2 sm:gap-4 mt-3 md:mt-0 text-slate-400">
              <Link to="/terms" onClick={scrollToTop} className="hover:text-white transition-colors">
                Terms of Service
              </Link>
              <span>•</span>
              <Link to="/privacy" onClick={scrollToTop} className="hover:text-white transition-colors">
                Privacy Policy
              </Link>
              <span>•</span>
              <Link to="/code-of-ethics" onClick={scrollToTop} className="hover:text-white transition-colors">
                Examination Code of Ethics
              </Link>
            </div>
          </div>
        </div>
        </div>
      </div>
    </footer>
  );
};

