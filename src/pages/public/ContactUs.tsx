import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../services/api';
import {
  Mail,
  Phone,
  MapPin,
  Send,
  CheckCircle2,
  Loader2,
  Headphones,
  MessageCircle,
  User,
  Layers,
  MessageSquare,
  ShieldCheck,
  Globe2,
  Calendar,
  ArrowRight,
  ChevronDown,
} from 'lucide-react';

export const ContactUs: React.FC = () => {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setLoading(true);
      setError('');
      const finalSubject = subject || 'Certification Inquiry';
      const formattedMessage = phone.trim()
        ? `${message.trim()}\n\nPhone: ${phone.trim()}`
        : message.trim();
      const res = await api.contactSubmit({
        name: name.trim(),
        email: email.trim(),
        subject: finalSubject,
        message: formattedMessage,
      });
      if (res.success) {
        setSubmitted(true);
      }
    } catch (err: any) {
      setError(err.message || 'Failed to submit message.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="bg-white min-h-screen">
      {/* ================================================================= */}
      {/* HERO BANNER WITH UPLOADED GLOBE + ORANGE WAVE ARTWORK             */}
      {/* ================================================================= */}
      {/* Mobile Hero (< md): Clean stacked text above seamless globe + wave graphic (zero overlap) */}
      <section className="md:hidden bg-[#041A47] overflow-hidden">
        <div className="px-4 pt-7 pb-3 space-y-2 relative z-10">
          <span className="inline-block text-xs font-extrabold uppercase tracking-widest text-[#F7A41D]">
            Contact Us
          </span>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight leading-tight">
            Get in Touch with AIICQB
          </h1>
          <p className="text-xs sm:text-sm text-slate-200/95 leading-relaxed">
            Have questions about our certifications, exams, partnerships or any other services?
            We&apos;re here to help you.
          </p>
        </div>
        <div className="w-full -mt-1">
          <img
            src="/contact-hero-bg.jpg"
            alt="AIICQB Global Support Network"
            className="w-full h-auto block object-cover"
          />
        </div>
      </section>

      {/* Desktop Hero (>= md): Full uncropped background image visible edge-to-edge with left text aligned cleanly in navy zone */}
      <section className="hidden md:block relative w-full bg-white overflow-hidden">
        <img
          src="/contact-hero-bg.jpg"
          alt="AIICQB Global Support Network"
          className="w-full h-auto block select-none"
        />

        <div className="absolute inset-0 flex items-center pb-[7%]">
          <div className="max-w-7xl mx-auto w-full px-6 lg:px-8">
            <div className="max-w-[47%] lg:max-w-[46%] space-y-2 lg:space-y-3">
              <span className="inline-block text-xs lg:text-sm font-extrabold uppercase tracking-widest text-[#F7A41D]">
                Contact Us
              </span>
              <h1 className="text-2xl md:text-3xl lg:text-4xl xl:text-[44px] font-extrabold text-white tracking-tight leading-tight">
                Get in Touch with AIICQB
              </h1>
              <p className="text-xs md:text-sm lg:text-base text-slate-100/95 leading-relaxed">
                Have questions about our certifications, exams, partnerships or any other services?
                We&apos;re here to help you.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* ================================================================= */}
      {/* MAIN CONTENT: CONTACT INFORMATION + SEND US A MESSAGE             */}
      {/* ================================================================= */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start">
          {/* LEFT COLUMN: Contact Info Channels + Berlin Registered Office */}
          <div className="lg:col-span-7 space-y-7">
            <div className="space-y-2">
              <h2 className="text-2xl sm:text-3xl font-extrabold text-[#0B1B36] tracking-tight">
                Contact Information
              </h2>
              <div className="w-14 h-1 bg-[#F47716] rounded-full" />
              <p className="text-xs sm:text-sm text-slate-600 pt-1">
                Reach out to us through any of the following channels.
              </p>
            </div>

            {/* 4 Contact Channel Cards (2x2 on mobile, 4-col on sm/desktop) */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
              {/* 1. Email Us */}
              <div className="bg-white rounded-2xl border border-slate-100 p-3.5 sm:p-4 shadow-xs hover:shadow-md hover:border-orange-200 transition-all space-y-2">
                <div className="w-10 h-10 rounded-full bg-orange-50 text-[#F47716] flex items-center justify-center">
                  <Mail className="w-5 h-5" />
                </div>
                <h3 className="text-sm font-extrabold text-[#0B1B36]">Email Us</h3>
                <div className="text-[11px] text-slate-600 space-y-0.5 break-all leading-snug">
                  <a
                    href="mailto:support@aiicqb.org"
                    className="block hover:text-[#F47716] font-medium transition-colors"
                  >
                    support@aiicqb.org
                  </a>
                  <a
                    href="mailto:contact@aiicqb.org"
                    className="block hover:text-[#F47716] font-medium transition-colors"
                  >
                    contact@aiicqb.org
                  </a>
                </div>
              </div>

              {/* 2. Call Us */}
              <div className="bg-white rounded-2xl border border-slate-100 p-3.5 sm:p-4 shadow-xs hover:shadow-md hover:border-orange-200 transition-all space-y-2">
                <div className="w-10 h-10 rounded-full bg-orange-50 text-[#F47716] flex items-center justify-center">
                  <Phone className="w-5 h-5" />
                </div>
                <h3 className="text-sm font-extrabold text-[#0B1B36]">Call Us</h3>
                <div className="text-[11px] text-slate-600 space-y-0.5 leading-snug">
                  <a
                    href="tel:+493065432100"
                    className="block font-bold text-[#0B1B36] hover:text-[#F47716] transition-colors"
                  >
                    +49 30 6543 2100
                  </a>
                  <p className="text-[10.5px] text-slate-500">
                    (Mon – Fri, 9:00 AM – 6:00 PM CET)
                  </p>
                </div>
              </div>

              {/* 3. WhatsApp */}
              <div className="bg-white rounded-2xl border border-slate-100 p-3.5 sm:p-4 shadow-xs hover:shadow-md hover:border-emerald-200 transition-all space-y-2">
                <div className="w-10 h-10 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center">
                  <MessageCircle className="w-5 h-5" />
                </div>
                <h3 className="text-sm font-extrabold text-[#0B1B36]">WhatsApp</h3>
                <div className="text-[11px] text-slate-600 space-y-0.5 leading-snug">
                  <a
                    href="https://wa.me/4915234567890"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block font-bold text-[#0B1B36] hover:text-emerald-600 transition-colors"
                  >
                    +49 152 3456 7890
                  </a>
                  <p className="text-[10.5px] text-slate-500">Quick Support</p>
                </div>
              </div>

              {/* 4. Help & Support */}
              <Link
                to="/support"
                className="bg-white rounded-2xl border border-slate-100 p-3.5 sm:p-4 shadow-xs hover:shadow-md hover:border-orange-200 transition-all space-y-2 block group"
              >
                <div className="w-10 h-10 rounded-full bg-orange-50 text-[#F47716] flex items-center justify-center group-hover:scale-105 transition-transform">
                  <Headphones className="w-5 h-5" />
                </div>
                <h3 className="text-sm font-extrabold text-[#0B1B36] group-hover:text-[#F47716] transition-colors">
                  Help &amp; Support
                </h3>
                <p className="text-[11px] text-slate-600 leading-snug">
                  Submit a request or check our FAQs
                </p>
              </Link>
            </div>

            {/* Our Registered Office Card with Berlin Headquarters Photo */}
            <div className="bg-[#F5F8FD] border border-slate-200/80 rounded-2xl p-4 sm:p-5 shadow-xs flex flex-col sm:flex-row items-stretch sm:items-center gap-4 sm:gap-5">
              <div className="w-full sm:w-56 flex-shrink-0 overflow-hidden rounded-xl shadow-sm">
                <img
                  src="/aiicqb-berlin-office.jpg"
                  alt="AIICQB Registered Office — Berlin, Germany"
                  className="w-full h-44 sm:h-36 object-cover hover:scale-105 transition-transform duration-500"
                />
              </div>

              <div className="flex-1 min-w-0 space-y-2">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-full bg-orange-100 text-[#F47716] flex items-center justify-center flex-shrink-0">
                    <MapPin className="w-4 h-4" />
                  </div>
                  <h3 className="text-base sm:text-lg font-extrabold text-[#0B1B36]">
                    Our Registered Office
                  </h3>
                </div>
                <p className="text-xs sm:text-sm font-semibold text-[#10264B] leading-snug">
                  AI International Certification &amp; Qualification Board (AIICQB)
                </p>
                <div className="flex items-start gap-1.5 text-xs sm:text-sm text-slate-600 pt-0.5">
                  <MapPin className="w-4 h-4 text-[#F47716] flex-shrink-0 mt-0.5" />
                  <span>Berlin, Mitte, Federal State of Berlin, Germany</span>
                </div>
              </div>
            </div>
          </div>

          {/* RIGHT COLUMN: Send Us a Message Card */}
          <div className="lg:col-span-5 bg-[#EEF3FA] border border-slate-200/90 rounded-3xl p-5 sm:p-7 shadow-sm">
            {submitted ? (
              <div className="text-center py-10 space-y-4">
                <div className="w-16 h-16 bg-emerald-100 text-emerald-600 rounded-2xl flex items-center justify-center mx-auto shadow-xs">
                  <CheckCircle2 className="w-9 h-9" />
                </div>
                <h3 className="text-xl font-extrabold text-[#0B1B36]">
                  Message Sent Successfully
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 max-w-sm mx-auto leading-relaxed">
                  Thank you for getting in touch with AIICQB. Your message has been logged and our
                  advisory team will reply via email shortly.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSubmitted(false);
                    setMessage('');
                    setPhone('');
                  }}
                  className="px-5 py-2.5 rounded-xl bg-[#F47716] hover:bg-[#DC660E] text-white font-bold text-xs shadow-sm transition-all cursor-pointer"
                >
                  Send Another Message
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="space-y-1.5">
                  <h2 className="text-xl sm:text-2xl font-extrabold text-[#0B1B36] tracking-tight">
                    Send Us a Message
                  </h2>
                  <div className="w-12 h-1 bg-[#F47716] rounded-full" />
                  <p className="text-xs text-slate-600 pt-1">
                    Fill out the form below and our team will get back to you shortly.
                  </p>
                </div>

                {error && (
                  <div className="p-3 bg-red-50 border border-red-200 text-xs text-red-600 rounded-xl font-medium">
                    {error}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Full Name */}
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Full Name *"
                      className="w-full pl-10 pr-3.5 py-2.5 text-xs sm:text-sm bg-white border border-slate-200 rounded-xl text-[#0B1B36] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#F47716]/40 focus:border-[#F47716] transition-all"
                    />
                  </div>

                  {/* Email Address */}
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="Email Address *"
                      className="w-full pl-10 pr-3.5 py-2.5 text-xs sm:text-sm bg-white border border-slate-200 rounded-xl text-[#0B1B36] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#F47716]/40 focus:border-[#F47716] transition-all"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Phone Number */}
                  <div className="relative">
                    <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="Phone Number"
                      className="w-full pl-10 pr-3.5 py-2.5 text-xs sm:text-sm bg-white border border-slate-200 rounded-xl text-[#0B1B36] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#F47716]/40 focus:border-[#F47716] transition-all"
                    />
                  </div>

                  {/* Select Enquiry Type */}
                  <div className="relative">
                    <Layers className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <select
                      required
                      value={subject}
                      onChange={(e) => setSubject(e.target.value)}
                      className={`w-full pl-10 pr-8 py-2.5 text-xs sm:text-sm bg-white border border-slate-200 rounded-xl appearance-none focus:outline-none focus:ring-2 focus:ring-[#F47716]/40 focus:border-[#F47716] transition-all cursor-pointer ${
                        subject ? 'text-[#0B1B36]' : 'text-slate-400'
                      }`}
                    >
                      <option value="" disabled>
                        Select Enquiry Type *
                      </option>
                      <option value="Certification Inquiry">Certification Inquiry</option>
                      <option value="Exam Scheduling & Proctoring">Exam Scheduling &amp; Proctoring</option>
                      <option value="Payment & Invoice Question">Payment &amp; Invoice Question</option>
                      <option value="Certificate Verification Assistance">
                        Certificate Verification Assistance
                      </option>
                      <option value="Training Partner Application">Training Partner Application</option>
                      <option value="Other Matter">Other Matter</option>
                    </select>
                    <ChevronDown className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  </div>
                </div>

                {/* Your Message */}
                <div className="relative">
                  <MessageSquare className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5 pointer-events-none" />
                  <textarea
                    rows={4}
                    required
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="Your Message *"
                    className="w-full pl-10 pr-3.5 py-2.5 text-xs sm:text-sm bg-white border border-slate-200 rounded-xl text-[#0B1B36] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#F47716]/40 focus:border-[#F47716] transition-all resize-none"
                  />
                </div>

                {/* Send Message CTA Button */}
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-3.5 px-5 rounded-xl bg-gradient-to-r from-[#FF7A18] to-[#E85D04] hover:from-[#E85D04] hover:to-[#C84B02] text-white font-extrabold text-sm shadow-lg shadow-orange-500/25 transition-all flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99] disabled:opacity-50"
                >
                  {loading ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Send className="w-4 h-4" />
                  )}
                  <span>Send Message</span>
                  {!loading && <ArrowRight className="w-4 h-4" />}
                </button>
              </form>
            )}
          </div>
        </div>
      </section>

      {/* ================================================================= */}
      {/* BOTTOM 4-COLUMN SUPPORT HIGHLIGHTS STRIP                          */}
      {/* ================================================================= */}
      <section className="bg-[#F6F8FC] border-t border-slate-200/80 py-6 sm:py-8">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 lg:gap-0 lg:divide-x divide-slate-200">
            <div className="flex items-center gap-3.5 lg:pr-6">
              <div className="w-10 h-10 rounded-xl bg-orange-50 text-[#F47716] flex items-center justify-center flex-shrink-0">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs sm:text-sm font-extrabold text-[#0B1B36]">Quick Response</p>
                <p className="text-[11px] text-slate-500 mt-0.5">We typically reply within 24 hours</p>
              </div>
            </div>

            <div className="flex items-center gap-3.5 lg:px-6">
              <div className="w-10 h-10 rounded-xl bg-orange-50 text-[#F47716] flex items-center justify-center flex-shrink-0">
                <Globe2 className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs sm:text-sm font-extrabold text-[#0B1B36]">Global Support</p>
                <p className="text-[11px] text-slate-500 mt-0.5">Assistance for candidates worldwide</p>
              </div>
            </div>

            <div className="flex items-center gap-3.5 lg:px-6">
              <div className="w-10 h-10 rounded-xl bg-orange-50 text-[#F47716] flex items-center justify-center flex-shrink-0">
                <Calendar className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs sm:text-sm font-extrabold text-[#0B1B36]">Mon – Fri</p>
                <p className="text-[11px] text-slate-500 mt-0.5">9:00 AM – 6:00 PM (CET)</p>
              </div>
            </div>

            <div className="flex items-center gap-3.5 lg:pl-6">
              <div className="w-10 h-10 rounded-xl bg-orange-50 text-[#F47716] flex items-center justify-center flex-shrink-0">
                <Headphones className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs sm:text-sm font-extrabold text-[#0B1B36]">Dedicated Support</p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  For exams, certification and partnerships
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};

