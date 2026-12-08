import React, { useEffect, useState } from 'react';
import {
  Target,
  Rocket,
  Eye,
  Gem,
  Check,
  Users,
  Globe,
  Layers,
  Calendar,
  ShieldCheck,
} from 'lucide-react';

import { api } from '../../services/api';

export const AboutUs: React.FC = () => {
  const [statCounts, setStatCounts] = useState({
    professionals: 0,
    countries: 0,
    certifications: 0,
    exams: 0,
    satisfaction: 0,
  });

  useEffect(() => {
    let rafId = 0;
    let active = true;

    api
      .getSiteConfig()
      .then((res) => {
        if (!active || !res?.success || !res.stats) return;
        const targets = {
          professionals: Number(res.stats.certifiedProfessionals ?? 0),
          countries: Number(res.stats.countriesCount ?? 0),
          certifications: Number(res.stats.activeCertifications ?? 0),
          exams: Number(res.stats.examsDelivered ?? 0),
          satisfaction: Number(res.stats.satisfactionRate ?? 0),
        };

        const prefersReducedMotion =
          typeof window !== 'undefined' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches;

        if (prefersReducedMotion) {
          setStatCounts(targets);
          return;
        }

        const duration = 1200;
        const startTime = performance.now();

        const tick = (now: number) => {
          const progress = Math.min((now - startTime) / duration, 1);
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
      })
      .catch(() => {});

    return () => {
      active = false;
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, []);

  const coreValues = [
    'Credibility & Trust',
    'Global Recognition',
    'Quality & Excellence',
    'Innovation & Continuous Learning',
    'Learner Success',
  ];

  const whyChooseItems = [
    'Internationally Recognized Certifications',
    'Industry-Aligned & Updated Curriculum',
    'Online, Flexible & Accessible Exams',
    'Verification & Global Credential Validity',
    'Trusted by Learners & Employers Worldwide',
  ];

  return (
    <div className="bg-white min-h-screen pb-14 md:pb-20">
      {/* ================================================================= */}
      {/* HERO BANNER: ABOUT US + AIICQB GLASS HEADQUARTERS & ORANGE WAVE   */}
      {/* ================================================================= */}
      {/* Mobile Hero (< md): Stacked text above full uncropped building + wave banner */}
      <section className="md:hidden bg-[#05235B] overflow-hidden">
        <div className="px-5 pt-7 pb-4 space-y-3 relative z-10">
          <div className="animate-hero-1 flex items-center gap-3">
            <span className="w-1 h-9 rounded-full bg-[#F47716] flex-shrink-0" />
            <h1 className="text-3xl font-black tracking-tight leading-none text-white">
              About <span className="text-[#F47716]">Us</span>
            </h1>
          </div>

          <h2 className="animate-hero-2 text-[15px] font-bold text-white leading-snug">
            AIICQB – AI International Certification &amp; Qualification Board
          </h2>

          <p className="animate-hero-3 text-[13px] text-slate-100/95 leading-relaxed">
            A global, independent certification board dedicated to validating skills, building
            industry-ready talent, and advancing professional careers worldwide.
          </p>
        </div>

        <div className="w-full -mt-1">
          <img
            src="/about-hero-bg.jpg?v=2"
            alt="AIICQB International Headquarters"
            className="w-full h-auto block object-cover border-0 outline-none"
          />
        </div>
      </section>

      {/* Desktop Hero (>= md): Full uncropped banner artwork with left typography in navy zone */}
      <section className="hidden md:block relative w-full bg-white overflow-hidden">
        <img
          src="/about-hero-bg.jpg?v=2"
          alt="AIICQB International Headquarters"
          className="w-full h-auto block select-none pointer-events-none border-0 outline-none"
        />

        <div className="absolute inset-0 flex items-center">
          <div className="max-w-7xl mx-auto w-full px-6 lg:px-8 pb-8 lg:pb-12">
            <div className="max-w-[45%] lg:max-w-[44%] space-y-3 lg:space-y-4">
              <div className="animate-hero-1 flex items-center gap-3.5">
                <span className="w-[3.5px] h-10 lg:h-12 rounded-full bg-[#F47716] flex-shrink-0" />
                <h1 className="text-4xl lg:text-[48px] xl:text-[52px] font-black tracking-tight leading-none text-white drop-shadow-sm">
                  About <span className="text-[#F47716]">Us</span>
                </h1>
              </div>

              <h2 className="animate-hero-2 text-base lg:text-[19px] xl:text-[21px] font-bold text-white leading-snug drop-shadow-xs">
                AIICQB – AI International Certification &amp; Qualification Board
              </h2>

              <p className="animate-hero-3 text-xs lg:text-[14.5px] xl:text-[15.5px] text-slate-100/95 leading-relaxed font-normal max-w-md drop-shadow-xs">
                A global, independent certification board dedicated to validating skills, building
                industry-ready talent, and advancing professional careers worldwide.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* ================================================================= */}
      {/* MAIN CONTENT CONTAINER                                            */}
      {/* ================================================================= */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 md:pt-8 space-y-8 md:space-y-10">
        {/* --------------------------------------------------------------- */}
        {/* ROW 1: WHO WE ARE (IMAGE + TEXT) & OUR PURPOSE CARD             */}
        {/* --------------------------------------------------------------- */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-7 items-center">
          {/* Left Visual Card: Hand Holding Glowing Globe + Cap + Laurels */}
          <div className="lg:col-span-4">
            <div className="rounded-2xl overflow-hidden shadow-[0_10px_28px_rgba(11,27,54,0.14)] border border-slate-200/80 bg-[#051B42] group">
              <img
                src="/about-who-we-are.jpg?v=2"
                alt="Global Professional Certification Excellence"
                className="w-full h-auto block object-cover group-hover:scale-[1.03] transition-transform duration-500"
              />
            </div>
          </div>

          {/* Center Copy: Who We Are */}
          <div className="lg:col-span-5 space-y-3 lg:px-1">
            <h2 className="text-2xl sm:text-[28px] font-extrabold text-[#0B1B36] tracking-tight">
              Who We Are
            </h2>
            <p className="text-sm sm:text-[15px] text-slate-700 leading-[1.7] font-normal">
              AIICQB (AI International Certification &amp; Qualification Board) is a leading
              international certification body that offers industry-recognized certifications and
              qualifications in emerging and high-demand domains such as Software Testing, AI,
              Cloud, Data Science, Quality Engineering, and more.
            </p>
          </div>

          {/* Right Highlight Card: Our Purpose */}
          <div className="lg:col-span-3 h-full flex items-center">
            <div className="w-full rounded-2xl bg-[#EEF3FA] border border-[#DCE6F5] p-6 shadow-xs hover:shadow-md transition-shadow">
              <div className="flex items-center gap-3 mb-3">
                <div className="w-10 h-10 rounded-xl bg-white/90 border border-orange-200/70 text-[#F47716] flex items-center justify-center flex-shrink-0 shadow-2xs">
                  <Target className="w-6 h-6 stroke-[2.2]" />
                </div>
                <h3 className="text-xl font-extrabold text-[#0B1B36] tracking-tight">
                  Our Purpose
                </h3>
              </div>
              <p className="text-sm text-slate-700 leading-relaxed">
                To bridge the gap between learning and real-world industry requirements through
                globally trusted certifications.
              </p>
            </div>
          </div>
        </section>

        {/* --------------------------------------------------------------- */}
        {/* ROW 2: OUR MISSION / OUR VISION / OUR VALUES                    */}
        {/* --------------------------------------------------------------- */}
        <section className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {/* Card 1: Our Mission */}
          <div className="rounded-2xl bg-[#FDF2E9] border border-[#F7E0CC] p-6 lg:p-7 shadow-xs hover:shadow-md hover:-translate-y-0.5 transition-all">
            <div className="flex items-center gap-3.5 mb-4">
              <Rocket className="w-9 h-9 text-[#F47716] stroke-[1.9] flex-shrink-0" />
              <h3 className="text-xl lg:text-[22px] font-extrabold text-[#0B1B36] tracking-tight">
                Our Mission
              </h3>
            </div>
            <p className="text-sm lg:text-[15px] text-slate-700 leading-[1.68]">
              To empower learners and professionals worldwide with high-quality, industry-relevant
              certifications that enhance employability, credibility, and career growth.
            </p>
          </div>

          {/* Card 2: Our Vision */}
          <div className="rounded-2xl bg-[#EAF1FB] border border-[#D7E4F7] p-6 lg:p-7 shadow-xs hover:shadow-md hover:-translate-y-0.5 transition-all">
            <div className="flex items-center gap-3.5 mb-4">
              <Eye className="w-9 h-9 text-[#1557B0] stroke-[2.1] flex-shrink-0" />
              <h3 className="text-xl lg:text-[22px] font-extrabold text-[#0B1B36] tracking-tight">
                Our Vision
              </h3>
            </div>
            <p className="text-sm lg:text-[15px] text-slate-700 leading-[1.68]">
              To be a globally trusted certification authority, recognized for excellence,
              innovation, and contribution to a skilled future workforce.
            </p>
          </div>

          {/* Card 3: Our Values */}
          <div className="rounded-2xl bg-[#FDF4EE] border border-[#F5E2D5] p-6 lg:p-7 shadow-xs hover:shadow-md hover:-translate-y-0.5 transition-all">
            <div className="flex items-center gap-3.5 mb-4">
              <Gem className="w-9 h-9 text-[#F47716] stroke-[1.9] flex-shrink-0" />
              <h3 className="text-xl lg:text-[22px] font-extrabold text-[#0B1B36] tracking-tight">
                Our Values
              </h3>
            </div>
            <ul className="space-y-2">
              {coreValues.map((value) => (
                <li
                  key={value}
                  className="flex items-center gap-2.5 text-sm lg:text-[14.5px] font-medium text-slate-800"
                >
                  <Check className="w-4 h-4 text-[#F47716] stroke-[3] flex-shrink-0" />
                  <span>{value}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* --------------------------------------------------------------- */}
        {/* ROW 3: DARK NAVY ROUNDED 5-STAT STRIP                           */}
        {/* --------------------------------------------------------------- */}
        <section className="rounded-2xl bg-gradient-to-r from-[#07265E] via-[#09327A] to-[#062256] text-white shadow-[0_14px_34px_rgba(7,38,94,0.22)] py-5 px-4 sm:px-6 border border-blue-900/40">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-y-5 gap-x-3 lg:gap-x-0 lg:divide-x lg:divide-white/15 items-center">
            {/* Stat 1 */}
            <div className="flex items-center justify-start lg:justify-center gap-3 px-2 lg:px-3">
              <Users className="w-8 h-8 text-[#F7941D] stroke-[1.9] flex-shrink-0" />
              <div>
                <p className="text-xl lg:text-[23px] font-black leading-none tracking-tight tabular-nums">
                  {statCounts.professionals.toLocaleString('en-US')}+
                </p>
                <p className="text-[11px] lg:text-xs text-slate-200/90 font-medium mt-1">
                  Certified Professionals
                </p>
              </div>
            </div>

            {/* Stat 2 */}
            <div className="flex items-center justify-start lg:justify-center gap-3 px-2 lg:px-3">
              <Globe className="w-8 h-8 text-[#F7941D] stroke-[1.9] flex-shrink-0" />
              <div>
                <p className="text-xl lg:text-[23px] font-black leading-none tracking-tight tabular-nums">
                  {statCounts.countries}+
                </p>
                <p className="text-[11px] lg:text-xs text-slate-200/90 font-medium mt-1">
                  Countries
                </p>
              </div>
            </div>

            {/* Stat 3 */}
            <div className="flex items-center justify-start lg:justify-center gap-3 px-2 lg:px-3">
              <Layers className="w-8 h-8 text-[#F7941D] stroke-[1.9] flex-shrink-0" />
              <div>
                <p className="text-xl lg:text-[23px] font-black leading-none tracking-tight tabular-nums">
                  {statCounts.certifications}+
                </p>
                <p className="text-[11px] lg:text-xs text-slate-200/90 font-medium mt-1">
                  Certifications
                </p>
              </div>
            </div>

            {/* Stat 4 */}
            <div className="flex items-center justify-start lg:justify-center gap-3 px-2 lg:px-3">
              <Calendar className="w-8 h-8 text-[#F7941D] stroke-[1.9] flex-shrink-0" />
              <div>
                <p className="text-xl lg:text-[23px] font-black leading-none tracking-tight tabular-nums">
                  {statCounts.exams.toLocaleString('en-US')}+
                </p>
                <p className="text-[11px] lg:text-xs text-slate-200/90 font-medium mt-1">
                  Exams Conducted
                </p>
              </div>
            </div>

            {/* Stat 5 */}
            <div className="col-span-2 sm:col-span-1 flex items-center justify-start lg:justify-center gap-3 px-2 lg:px-3">
              <ShieldCheck className="w-8 h-8 text-[#F7941D] stroke-[1.9] flex-shrink-0" />
              <div>
                <p className="text-xl lg:text-[23px] font-black leading-none tracking-tight tabular-nums">
                  {statCounts.satisfaction}%
                </p>
                <p className="text-[11px] lg:text-xs text-slate-200/90 font-medium mt-1">
                  Candidate Satisfaction
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* --------------------------------------------------------------- */}
        {/* ROW 4: WHY CHOOSE AIICQB? + OUR GLOBAL PRESENCE MAP BANNER      */}
        {/* --------------------------------------------------------------- */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-7 lg:gap-8 items-stretch pt-1">
          {/* Left Column: Why Choose AIICQB? */}
          <div className="lg:col-span-5 flex flex-col justify-center">
            <h2 className="text-2xl sm:text-[27px] font-extrabold text-[#0B1B36] tracking-tight">
              Why Choose AIICQB?
            </h2>
            <div className="w-16 h-1 rounded-full bg-[#F47716] mt-2 mb-6" />

            <ul className="space-y-4">
              {whyChooseItems.map((item) => (
                <li key={item} className="flex items-center gap-3.5">
                  <span className="w-6 h-6 rounded-full bg-[#F47716] text-white flex items-center justify-center flex-shrink-0 shadow-xs">
                    <Check className="w-3.5 h-3.5 stroke-[3.2]" />
                  </span>
                  <span className="text-sm sm:text-[15.5px] font-medium text-slate-800 leading-snug">
                    {item}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          {/* Right Column: Our Global Presence Card */}
          <div className="lg:col-span-7">
            {/* Desktop / Tablet (>= sm): Seamless wide banner with world map on left & text in right dark navy zone */}
            <div className="hidden sm:flex relative rounded-2xl overflow-hidden shadow-[0_14px_34px_rgba(6,28,74,0.22)] bg-[#041C4C] min-h-[265px] lg:min-h-[290px] h-full items-center">
              <img
                src="/about-global-presence.jpg?v=2"
                alt="AIICQB Global Presence Connected World Map"
                className="absolute inset-0 w-full h-full object-cover object-left select-none pointer-events-none"
              />
              <div className="relative z-10 w-[37%] ml-auto pr-6 lg:pr-8 pl-2 py-6 text-white">
                <h2 className="text-2xl lg:text-[26px] font-extrabold leading-[1.15] tracking-tight">
                  Our
                  <br />
                  Global Presence
                </h2>
                <div className="w-10 h-1 rounded-full bg-[#F47716] mt-2.5 mb-3.5" />
                <p className="text-xs lg:text-[14px] text-slate-100/95 leading-relaxed font-normal">
                  Serving learners and professionals in{' '}
                  <strong className="text-base lg:text-lg font-extrabold text-white">{statCounts.countries}+</strong>{' '}
                  countries worldwide.
                </p>
              </div>
            </div>

            {/* Mobile (< sm): Clean stacked map artwork above Global Presence copy */}
            <div className="sm:hidden rounded-2xl overflow-hidden shadow-lg bg-[#041C4C] text-white">
              <img
                src="/about-global-presence.jpg?v=2"
                alt="AIICQB Global Presence Connected World Map"
                className="w-full h-auto block object-cover object-left"
              />
              <div className="p-5">
                <h2 className="text-2xl font-extrabold leading-tight tracking-tight">
                  Our Global Presence
                </h2>
                <div className="w-10 h-1 rounded-full bg-[#F47716] mt-2 mb-3" />
                <p className="text-sm text-slate-100/95 leading-relaxed">
                  Serving learners and professionals in{' '}
                  <strong className="text-base font-extrabold text-white">{statCounts.countries}+</strong> countries
                  worldwide.
                </p>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
