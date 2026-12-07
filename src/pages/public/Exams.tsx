import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../services/api';
import { Certification } from '../../types';
import {
  Monitor,
  ArrowRight,
  ShieldCheck,
  UserPlus,
  FileEdit,
  MonitorPlay,
  Award,
  ChevronRight,
  Calendar,
  Laptop,
  Code2,
  Coffee,
  Database,
  Cpu,
  Cloud,
  Trophy,
  Check,
  BookOpen,
} from 'lucide-react';

const FALLBACK_SCHEDULES = [
  {
    id: 'fallback-playwright',
    name: 'AIICQB-Playwright Automation Testing',
    code: 'AIICQB-ST-CT-001',
  },
  {
    id: 'fallback-java',
    name: 'AIICQB-Java Developer',
    code: 'AIICQB-JD-CT-001',
  },
  {
    id: 'fallback-datascience',
    name: 'AIICQB-Data Science Professional',
    code: 'AIICQB-DS-CT-001',
  },
];

export const Exams: React.FC = () => {
  const [certifications, setCertifications] = useState<Certification[]>([]);
  const [showAllSchedules, setShowAllSchedules] = useState(false);

  useEffect(() => {
    api
      .getCertifications()
      .then((res) => {
        if (res.success && Array.isArray(res.certifications)) {
          setCertifications(res.certifications);
        }
      })
      .catch(() => {
        // Fallback rows render cleanly if backend is unreachable
      });
  }, []);

  const scheduleSource =
    certifications.length > 0
      ? certifications.map((c) => ({
          id: c.id,
          name: c.name,
          code: c.code || 'AIICQB-CERT-001',
        }))
      : FALLBACK_SCHEDULES;

  const visibleSchedules = showAllSchedules ? scheduleSource : scheduleSource.slice(0, 3);

  const renderCertIcon = (name: string, index: number) => {
    const lower = name.toLowerCase();
    if (lower.includes('java') && !lower.includes('javascript')) {
      return (
        <span className="w-8 h-8 rounded-lg bg-sky-50 border border-sky-200/80 text-[#0B4EA2] flex items-center justify-center flex-shrink-0">
          <Coffee className="w-4 h-4 stroke-[2.2]" />
        </span>
      );
    }
    if (lower.includes('data') || lower.includes('sql') || lower.includes('analytics')) {
      return (
        <span className="w-8 h-8 rounded-lg bg-amber-50 border border-amber-200/80 text-[#D97706] flex items-center justify-center flex-shrink-0">
          <Database className="w-4 h-4 stroke-[2.2]" />
        </span>
      );
    }
    if (lower.includes('cloud') || lower.includes('devops') || lower.includes('aws')) {
      return (
        <span className="w-8 h-8 rounded-lg bg-blue-50 border border-blue-200/80 text-[#1D4ED8] flex items-center justify-center flex-shrink-0">
          <Cloud className="w-4 h-4 stroke-[2.2]" />
        </span>
      );
    }
    if (lower.includes('ai') && !lower.includes('playwright') && index > 0) {
      return (
        <span className="w-8 h-8 rounded-lg bg-purple-50 border border-purple-200/80 text-[#7C3AED] flex items-center justify-center flex-shrink-0">
          <Cpu className="w-4 h-4 stroke-[2.2]" />
        </span>
      );
    }
    return (
      <span className="w-8 h-8 rounded-lg bg-orange-50 border border-orange-200/80 text-[#F47716] flex items-center justify-center flex-shrink-0">
        <Code2 className="w-4 h-4 stroke-[2.3]" />
      </span>
    );
  };

  const steps = [
    {
      num: '01',
      title: 'Register',
      description: 'Create your account and receive your AIICQB Candidate ID.',
      icon: UserPlus,
      badgeBg: 'bg-gradient-to-br from-[#FF922B] to-[#F46A0A]',
      iconColor: 'text-[#F47716]',
      borderColor: 'border-orange-300/85',
      glowBg: 'from-orange-50/70 via-white to-orange-50/40',
      shadow: 'shadow-[0_10px_28px_rgba(244,119,22,0.14)]',
      connectorBg: 'bg-[#F47716]',
    },
    {
      num: '02',
      title: 'Enroll',
      description: 'Choose your certification program and complete the fee payment.',
      icon: FileEdit,
      badgeBg: 'bg-gradient-to-br from-[#38BDF8] to-[#0284C7]',
      iconColor: 'text-[#0284C7]',
      borderColor: 'border-sky-300/85',
      glowBg: 'from-sky-50/70 via-white to-sky-50/40',
      shadow: 'shadow-[0_10px_28px_rgba(14,165,233,0.14)]',
      connectorBg: 'bg-[#0EA5E9]',
    },
    {
      num: '03',
      title: 'Take Exam',
      description: 'Join the proctored online test environment within your scheduled window.',
      icon: MonitorPlay,
      badgeBg: 'bg-gradient-to-br from-[#4ADE80] to-[#16A34A]',
      iconColor: 'text-[#16A34A]',
      borderColor: 'border-emerald-300/85',
      glowBg: 'from-emerald-50/70 via-white to-emerald-50/40',
      shadow: 'shadow-[0_10px_28px_rgba(34,197,94,0.14)]',
      connectorBg: 'bg-[#22C55E]',
    },
    {
      num: '04',
      title: 'Get Certified',
      description: 'Receive instant evaluation and a globally verifiable digital certificate.',
      icon: Award,
      badgeBg: 'bg-gradient-to-br from-[#A78BFA] to-[#7C3AED]',
      iconColor: 'text-[#7C3AED]',
      borderColor: 'border-purple-300/85',
      glowBg: 'from-purple-50/70 via-white to-purple-50/40',
      shadow: 'shadow-[0_10px_28px_rgba(139,92,246,0.14)]',
      connectorBg: '',
    },
  ];

  const whyTakeExamPoints = [
    'Globally Recognized Certifications',
    'Secure & Proctored Online Exams',
    'Flexible Scheduling (On-Demand)',
    'Instant Results & Verifiable Certificates',
  ];

  return (
    <div className="bg-white min-h-screen pb-14 md:pb-20">
      {/* ================================================================= */}
      {/* HERO BANNER: ONLINE EXAMINATIONS & CERTIFICATIONS                 */}
      {/* ================================================================= */}
      {/* Mobile Hero (< md): Stacked text above full uncropped laptop + wave graphic */}
      <section className="md:hidden bg-[#041D4E] overflow-hidden">
        <div className="px-5 pt-7 pb-4 space-y-3.5 relative z-10">
          <div className="animate-hero-1 inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#0B2A6B]/85 border border-sky-300/35 text-xs font-semibold text-white">
            <Monitor className="w-3.5 h-3.5 text-[#FFB347]" />
            <span>Examination Engine</span>
          </div>

          <h1 className="animate-hero-2 font-black tracking-tight leading-[1.12] text-[28px]">
            <span className="block text-white">AIICQB</span>
            <span className="block text-white">Online Examinations &amp;</span>
            <span className="block bg-gradient-to-r from-[#FFD074] via-[#FF8C24] to-[#F46A0A] bg-clip-text text-transparent animate-gradient-text">
              Certifications
            </span>
          </h1>

          <p className="animate-hero-3 text-[13.5px] text-slate-100/95 leading-relaxed">
            Take globally recognized certification exams securely online, anytime, anywhere.
          </p>

          <div className="animate-hero-4 flex flex-col sm:flex-row gap-2.5 pt-1">
            <Link
              to="/signup"
              className="group relative overflow-hidden px-5 py-3 rounded-xl text-sm font-extrabold text-white bg-gradient-to-r from-[#FF8424] via-[#F47716] to-[#E05804] shadow-[0_8px_22px_rgba(244,119,22,0.4)] flex items-center justify-center gap-2"
            >
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/35 to-transparent animate-btn-shine"
              />
              <span className="relative z-10">Register for Exam</span>
              <ArrowRight className="w-4 h-4 stroke-[2.5] relative z-10" />
            </Link>
            <Link
              to="/verify"
              className="px-5 py-3 rounded-xl text-sm font-bold text-white bg-white/10 border border-white/70 flex items-center justify-center gap-2"
            >
              <ShieldCheck className="w-4 h-4 text-[#FFB347]" />
              <span>Verify Certificate</span>
            </Link>
          </div>
        </div>

        <div className="w-full -mt-1">
          <img
            src="/exams-hero-bg.jpg"
            alt="AIICQB Online Examination Platform"
            className="w-full h-auto block object-cover border-0 outline-none"
          />
        </div>
      </section>

      {/* Desktop Hero (>= md): Full uncropped banner artwork with left typography in spotless navy zone */}
      <section className="hidden md:block relative w-full bg-white overflow-hidden">
        <img
          src="/exams-hero-bg.jpg"
          alt="AIICQB Online Examination Platform"
          className="w-full h-auto block select-none pointer-events-none border-0 outline-none"
        />

        <div className="absolute inset-0 flex items-center">
          <div className="max-w-7xl mx-auto w-full px-6 lg:px-8 pb-8 lg:pb-12">
            <div className="max-w-[46%] lg:max-w-[45%] space-y-3 lg:space-y-4">
              {/* Examination Engine Pill */}
              <div className="animate-hero-1 inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-[#0A2A6A]/80 backdrop-blur-md border border-sky-300/35 shadow-sm text-xs lg:text-[13px] font-semibold text-white">
                <Monitor className="w-4 h-4 text-[#FFB347]" />
                <span>Examination Engine</span>
              </div>

              {/* 3-Line Bold Headline */}
              <h1 className="animate-hero-2 text-3xl lg:text-[42px] xl:text-[48px] font-black tracking-tight leading-[1.08] drop-shadow-sm">
                <span className="block text-white">AIICQB</span>
                <span className="block text-white">Online Examinations &amp;</span>
                <span className="block bg-gradient-to-r from-[#FFD074] via-[#FF8C24] to-[#F46A0A] bg-clip-text text-transparent pb-0.5 animate-gradient-text">
                  Certifications
                </span>
              </h1>

              {/* Subtitle */}
              <p className="animate-hero-3 text-xs lg:text-[15px] xl:text-[16px] text-slate-100/95 max-w-md leading-relaxed font-normal drop-shadow-xs">
                Take globally recognized certification exams securely online, anytime, anywhere.
              </p>

              {/* CTA Buttons */}
              <div className="animate-hero-4 flex flex-wrap items-center gap-3.5 pt-1">
                <Link
                  to="/signup"
                  className="group relative overflow-hidden px-6 py-3 rounded-xl text-xs lg:text-sm font-extrabold text-white bg-gradient-to-r from-[#FF8424] via-[#F47716] to-[#E05804] hover:from-[#FF9038] hover:to-[#C84B02] shadow-[0_10px_26px_rgba(244,119,22,0.42)] hover:-translate-y-0.5 transition-all inline-flex items-center gap-2"
                >
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/35 to-transparent animate-btn-shine"
                  />
                  <span className="relative z-10">Register for Exam</span>
                  <ArrowRight className="w-4 h-4 stroke-[2.5] relative z-10 transition-transform group-hover:translate-x-1" />
                </Link>

                <Link
                  to="/verify"
                  className="group px-6 py-3 rounded-xl text-xs lg:text-sm font-bold text-white bg-[#072156]/80 hover:bg-white/15 border-[1.5px] border-white/80 hover:border-white backdrop-blur-md hover:-translate-y-0.5 transition-all inline-flex items-center gap-2 shadow-md"
                >
                  <ShieldCheck className="w-4 h-4 text-white group-hover:text-[#FFB347] transition-colors" />
                  <span>Verify Certificate</span>
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ================================================================= */}
      {/* MAIN CONTENT CONTAINER                                            */}
      {/* ================================================================= */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 md:pt-8 space-y-10 md:space-y-12">
        {/* --------------------------------------------------------------- */}
        {/* SECTION 1: HOW IT WORKS? (4 COLOR-CODED CONNECTED STEP CARDS)   */}
        {/* --------------------------------------------------------------- */}
        <section className="space-y-7">
          <div className="text-center space-y-1.5">
            <div className="flex items-center justify-center gap-3 sm:gap-5">
              <span className="h-[3px] w-14 sm:w-24 rounded-full bg-gradient-to-r from-transparent via-[#F47716]/70 to-[#F47716]" />
              <h2 className="text-2xl sm:text-[32px] font-black text-[#0B1B36] tracking-tight">
                How It Works?
              </h2>
              <span className="h-[3px] w-14 sm:w-24 rounded-full bg-gradient-to-l from-transparent via-[#F47716]/70 to-[#F47716]" />
            </div>
            <p className="text-sm sm:text-[15px] text-slate-600">
              Get certified in{' '}
              <strong className="font-bold text-[#0B1B36]">4 simple and secure steps.</strong>
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 lg:gap-6 relative">
            {steps.map((step, idx) => {
              const IconComp = step.icon;
              return (
                <div key={step.num} className="relative flex">
                  <div
                    className={`w-full rounded-2xl bg-gradient-to-b ${step.glowBg} border-[1.5px] ${step.borderColor} ${step.shadow} px-5 pt-7 pb-6 text-center flex flex-col items-center relative hover:-translate-y-1 transition-all duration-300`}
                  >
                    {/* Top-Left Numbered Circle Badge */}
                    <span
                      className={`absolute -top-3.5 left-4 w-9 h-9 rounded-full ${step.badgeBg} text-white text-sm font-black flex items-center justify-center shadow-md ring-4 ring-white`}
                    >
                      {step.num}
                    </span>

                    <div className={`mb-3 ${step.iconColor}`}>
                      <IconComp className="w-9 h-9 stroke-[1.9]" />
                    </div>

                    <h3 className="text-lg font-extrabold text-[#0B1B36] tracking-tight mb-1.5">
                      {step.title}
                    </h3>
                    <p className="text-xs sm:text-[13.5px] text-slate-600 leading-relaxed">
                      {step.description}
                    </p>
                  </div>

                  {/* Desktop Circular Arrow Connector Between Steps */}
                  {idx < steps.length - 1 && (
                    <div
                      aria-hidden="true"
                      className={`hidden lg:flex items-center justify-center w-7 h-7 rounded-full ${step.connectorBg} text-white shadow-md ring-2 ring-white absolute -right-[26px] top-1/2 -translate-y-1/2 z-20`}
                    >
                      <ChevronRight className="w-4 h-4 stroke-[3]" />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* --------------------------------------------------------------- */}
        {/* SECTION 2: ACTIVE EXAMINATION SCHEDULES                         */}
        {/* --------------------------------------------------------------- */}
        <section className="rounded-2xl overflow-hidden shadow-[0_14px_38px_rgba(11,27,54,0.10)] border border-sky-200/80 bg-gradient-to-b from-white via-[#F5FAFF] to-[#E4F2FE]">
          {/* Navy Header Banner */}
          <div className="bg-gradient-to-r from-[#07265E] via-[#0B347C] to-[#082458] px-5 sm:px-7 py-4 sm:py-5 text-white flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-white/10 border border-orange-300/30 flex items-center justify-center flex-shrink-0">
              <Calendar className="w-6 h-6 text-[#F7A41D] stroke-[2.1]" />
            </div>
            <div>
              <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight leading-tight">
                <span className="text-[#F7A41D]">Active</span> Examination Schedules
              </h2>
              <p className="text-xs sm:text-[13.5px] text-slate-200/90 mt-0.5">
                Standard proctored exam cycles conducted daily across all time zones.
              </p>
            </div>
          </div>

          {/* Desktop Schedule Table (>= md) */}
          <div className="hidden md:block px-5 sm:px-7 pt-4 pb-2">
            <div className="bg-white/90 backdrop-blur-xs rounded-xl border border-slate-200/80 overflow-hidden shadow-2xs">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#EEF5FC] text-[#0B1B36] text-xs font-extrabold tracking-wide border-b border-slate-200/90">
                    <th className="py-3.5 px-5">Certification</th>
                    <th className="py-3.5 px-4">Exam Code</th>
                    <th className="py-3.5 px-4">Available Window</th>
                    <th className="py-3.5 px-4">Mode</th>
                    <th className="py-3.5 px-5 text-center">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {visibleSchedules.map((item, idx) => (
                    <tr
                      key={item.id}
                      className="hover:bg-sky-50/50 transition-colors"
                    >
                      <td className="py-3.5 px-5">
                        <Link
                          to={
                            item.id.startsWith('fallback-')
                              ? '/certifications'
                              : `/certifications/${item.code || item.id}`
                          }
                          className="flex items-center gap-3 group"
                        >
                          {renderCertIcon(item.name, idx)}
                          <span className="font-bold text-[#0B1B36] group-hover:text-[#F47716] transition-colors">
                            {item.name}
                          </span>
                        </Link>
                      </td>
                      <td className="py-3.5 px-4">
                        <span className="inline-block px-3 py-1 rounded-full bg-[#FFF3E6] border border-orange-200/80 text-[#D95B00] font-bold text-xs font-mono tracking-tight">
                          {item.code}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-slate-700 font-medium text-xs lg:text-[13.5px]">
                        <span className="inline-flex items-center gap-2">
                          <Calendar className="w-4 h-4 text-[#0B2D6B] flex-shrink-0" />
                          <span>Daily Slots (On-Demand)</span>
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-slate-700 font-medium text-xs lg:text-[13.5px]">
                        <span className="inline-flex items-center gap-2">
                          <Laptop className="w-4 h-4 text-[#0B2D6B] flex-shrink-0" />
                          <span>Online Proctored</span>
                        </span>
                      </td>
                      <td className="py-3.5 px-5 text-center">
                        <span className="inline-flex items-center justify-center px-3.5 py-1 rounded-full bg-[#DCFCE7] border border-emerald-200 text-[#15803D] font-bold text-xs">
                          Slots Open
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Schedule Cards (< md) */}
          <div className="md:hidden px-4 pt-4 space-y-3">
            {visibleSchedules.map((item, idx) => (
              <div
                key={item.id}
                className="bg-white rounded-xl border border-slate-200/85 p-4 shadow-2xs space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <Link
                    to={
                      item.id.startsWith('fallback-')
                        ? '/certifications'
                        : `/certifications/${item.code || item.id}`
                    }
                    className="flex items-center gap-2.5 min-w-0"
                  >
                    {renderCertIcon(item.name, idx)}
                    <span className="font-bold text-sm text-[#0B1B36] leading-snug">
                      {item.name}
                    </span>
                  </Link>
                  <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#DCFCE7] text-[#15803D] font-bold text-[11px] flex-shrink-0">
                    Slots Open
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="px-2.5 py-0.5 rounded-full bg-[#FFF3E6] border border-orange-200/80 text-[#D95B00] font-bold font-mono">
                    {item.code}
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-slate-600 font-medium">
                    <Calendar className="w-3.5 h-3.5 text-[#0B2D6B]" />
                    Daily Slots (On-Demand)
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-slate-600 font-medium">
                    <Laptop className="w-3.5 h-3.5 text-[#0B2D6B]" />
                    Online Proctored
                  </span>
                </div>
              </div>
            ))}
          </div>

          {/* Bottom Centered Schedule Buttons */}
          <div className="px-5 py-6 flex flex-col sm:flex-row items-center justify-center gap-3.5">
            <Link
              to="/signup"
              className="w-full sm:w-auto px-7 py-3 rounded-xl bg-gradient-to-r from-[#FF8424] via-[#F47716] to-[#E05804] hover:from-[#FF9038] hover:to-[#C84B02] text-white font-extrabold text-sm shadow-[0_8px_22px_rgba(244,119,22,0.35)] hover:-translate-y-0.5 transition-all inline-flex items-center justify-center gap-2"
            >
              <span>Register for Exam</span>
              <ArrowRight className="w-4 h-4 stroke-[2.5]" />
            </Link>

            {scheduleSource.length > 3 ? (
              <button
                type="button"
                onClick={() => setShowAllSchedules((prev) => !prev)}
                className="w-full sm:w-auto px-6 py-3 rounded-xl bg-white hover:bg-slate-50 text-[#0B1B36] font-bold text-sm border-[1.5px] border-[#0B2D6B]/60 shadow-2xs hover:-translate-y-0.5 transition-all inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Calendar className="w-4 h-4 text-[#0B2D6B]" />
                <span>
                  {showAllSchedules
                    ? 'Show Fewer Schedules'
                    : `View All Exam Schedules (${scheduleSource.length})`}
                </span>
              </button>
            ) : (
              <Link
                to="/certifications"
                className="w-full sm:w-auto px-6 py-3 rounded-xl bg-white hover:bg-slate-50 text-[#0B1B36] font-bold text-sm border-[1.5px] border-[#0B2D6B]/60 shadow-2xs hover:-translate-y-0.5 transition-all inline-flex items-center justify-center gap-2"
              >
                <Calendar className="w-4 h-4 text-[#0B2D6B]" />
                <span>View All Exam Schedules</span>
              </Link>
            )}
          </div>
        </section>

        {/* --------------------------------------------------------------- */}
        {/* SECTION 3: WHY TAKE AIICQB EXAMS? + EXAM GUIDELINES & RESOURCES */}
        {/* --------------------------------------------------------------- */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* Left Navy Card: Why Take AIICQB Exams? */}
          <div className="lg:col-span-6 relative rounded-2xl overflow-hidden shadow-[0_14px_34px_rgba(7,38,94,0.22)] bg-[#07265E] text-white min-h-[225px] flex items-center">
            <img
              src="/exams-why-bg.jpg"
              alt=""
              aria-hidden="true"
              className="hidden sm:block absolute inset-0 w-full h-full object-cover object-right select-none pointer-events-none"
            />

            <div className="relative z-10 w-full sm:w-[68%] p-6 sm:p-7 space-y-4">
              <div>
                <div className="flex items-center gap-2.5">
                  <Trophy className="w-6 h-6 text-[#FFB347] flex-shrink-0" />
                  <h2 className="text-xl sm:text-[22px] font-extrabold tracking-tight text-white">
                    Why Take AIICQB Exams?
                  </h2>
                </div>
                <div className="w-16 h-0.5 rounded-full bg-[#F47716] mt-2" />
              </div>

              <ul className="space-y-2.5">
                {whyTakeExamPoints.map((point) => (
                  <li key={point} className="flex items-center gap-2.5 text-sm font-medium text-slate-100">
                    <span className="w-5 h-5 rounded-full bg-[#F47716] text-white flex items-center justify-center flex-shrink-0 shadow-xs">
                      <Check className="w-3 h-3 stroke-[3.2]" />
                    </span>
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {/* Right Warm Peach Card: Exam Guidelines & Resources */}
          <div className="lg:col-span-6 rounded-2xl overflow-hidden shadow-md border border-[#F6DFC9] bg-[#FEF3E8] p-6 sm:p-7 flex flex-col sm:flex-row items-center justify-between gap-5">
            <div className="space-y-3.5 w-full sm:max-w-[58%]">
              <div className="flex items-center gap-2.5">
                <BookOpen className="w-7 h-7 text-[#F47716] stroke-[2] flex-shrink-0" />
                <h2 className="text-xl sm:text-[22px] font-extrabold tracking-tight text-[#0B1B36] leading-tight">
                  Exam Guidelines &amp; Resources
                </h2>
              </div>

              <p className="text-sm text-slate-700 leading-relaxed">
                Prepare with official study materials, syllabi, and exam policies.
              </p>

              <div className="pt-1">
                <Link
                  to="/resources"
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-white hover:bg-orange-50/70 text-[#0B1B36] font-extrabold text-xs sm:text-sm border-[1.5px] border-[#0B2D6B]/65 shadow-2xs hover:-translate-y-0.5 transition-all"
                >
                  <span>View Study Guides &amp; Syllabi</span>
                  <ArrowRight className="w-4 h-4 stroke-[2.5] text-[#0B1B36]" />
                </Link>
              </div>
            </div>

            <div className="w-44 sm:w-48 lg:w-52 flex-shrink-0">
              <img
                src="/exams-guidelines-laptop.jpg"
                alt="Official AIICQB Study Guides and Syllabi"
                className="w-full h-auto block object-contain rounded-xl select-none"
              />
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
