import React, { useState, useEffect } from 'react';
import { api } from '../../services/api';
import { SupportTicket } from '../../types';
import { useAuth } from '../../context/AuthContext';
import { useFirestoreRealtimeSync } from '../../hooks/useFirestoreRealtimeSync';
import { getPortalCache, setPortalCache, trackBackgroundSync, invalidatePortalCache } from '../../utils/portalDataCache';
import {
  Headphones,
  MessageSquare,
  HelpCircle,
  Plus,
  CheckCircle2,
  Clock,
  X,
  Send,
  Loader2,
  Mail,
  Ticket,
  BookOpen,
  ChevronRight,
  CircleDot,
  AlertCircle,
} from 'lucide-react';

export const CandidateSupport: React.FC = () => {
  const { user, candidate } = useAuth();
  const cacheScope = user?.uid || (user as any)?.id || candidate?.candidateId || 'anon';
  const cachedTickets = getPortalCache<SupportTicket[]>(cacheScope, 'support_tickets');
  const [tickets, setTickets] = useState<SupportTicket[]>(() => (Array.isArray(cachedTickets) ? cachedTickets : []));
  const [loading, setLoading] = useState(() => !Array.isArray(cachedTickets));
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState('Exam Support');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [showAllRequests, setShowAllRequests] = useState(false);
  const [selectedTicket, setSelectedTicket] = useState<SupportTicket | null>(null);
  const [infoModal, setInfoModal] = useState<'chat' | 'faq' | 'guides' | null>(null);

  useEffect(() => {
    loadTickets();
  }, []);

  useFirestoreRealtimeSync(['supportTickets'], () => {
    loadTickets();
  });

  const loadTickets = async () => {
    try {
      const res = await trackBackgroundSync(api.getMyTickets());
      if (res?.success && Array.isArray(res.tickets)) {
        setTickets(res.tickets);
        setPortalCache(cacheScope, 'support_tickets', res.tickets);
      }
    } catch (err) {
      // Preserve previously cached tickets when offline
      console.error('Failed to load tickets:', err);
    } finally {
      setLoading(false);
    }
  };

  // Candidate's live support requests (Strict fresh data isolation)
  const displayTickets = tickets;

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subject.trim() || !message.trim()) return;

    try {
      setSubmitting(true);
      const res = await api.createTicket({ subject, category, message });
      if (res && res.success) {
        setShowCreateModal(false);
        setSubject('');
        setMessage('');
        if (res.ticket) {
          setTickets((prev) => {
            const next = [res.ticket, ...prev.filter((t) => t.id !== res.ticket.id)];
            setPortalCache(cacheScope, 'support_tickets', next);
            return next;
          });
        }
        invalidatePortalCache(cacheScope, ['support_tickets']);
        await loadTickets();
      } else {
        alert(res?.message || 'Failed to raise ticket.');
      }
    } catch (err: any) {
      alert(err.message || 'Failed to raise ticket.');
    } finally {
      setSubmitting(false);
    }
  };

  const visibleMobileTickets = showAllRequests ? displayTickets : displayTickets.slice(0, 5);

  const renderMobileStatusBadge = (rawStatus?: string) => {
    const s = String(rawStatus || 'Open').trim();
    const lower = s.toLowerCase();
    if (lower === 'resolved' || lower === 'completed') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9.5px] font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap">
          <CheckCircle2 className="w-2.5 h-2.5 fill-emerald-600 text-white flex-shrink-0" />
          <span>{s}</span>
        </span>
      );
    }
    if (lower === 'closed') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9.5px] font-extrabold bg-slate-100 text-slate-600 border border-slate-200 whitespace-nowrap">
          <CheckCircle2 className="w-2.5 h-2.5 text-slate-500 flex-shrink-0" />
          <span>{s}</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9.5px] font-extrabold bg-blue-50 text-[#1D4ED8] border border-blue-200 whitespace-nowrap">
        <CircleDot className="w-2.5 h-2.5 text-[#2563EB] flex-shrink-0" />
        <span>{lower === 'open' ? 'In Progress' : s}</span>
      </span>
    );
  };

  return (
    <div className="space-y-6">
      {/* ===================================================================== */}
      {/* MOBILE-ONLY SUPPORT VIEW (< 768px)                                    */}
      {/* ===================================================================== */}
      <div className="md:hidden space-y-3.5 pb-2 max-w-xl mx-auto">
        {/* Top Support Header + Agent Illustration */}
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <div className="flex items-start gap-2.5 flex-1 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-[#FFA52B] via-[#F47716] to-[#DE5400] text-white flex items-center justify-center flex-shrink-0 shadow-[0_6px_14px_rgba(244,119,22,0.3)] mt-0.5">
              <Headphones className="w-6 h-6" strokeWidth={2.3} />
            </div>
            <div className="min-w-0">
              <h1 className="text-[25px] font-black text-[#081B3A] leading-none tracking-tight">
                Support
              </h1>
              <p className="text-[11px] font-medium text-slate-600 leading-snug mt-1">
                Get help, raise a request or contact our support team.
              </p>
            </div>
          </div>

          {/* Support Specialist SVG Illustration */}
          <svg viewBox="0 0 130 92" className="w-[104px] h-[76px] flex-shrink-0" aria-hidden="true">
            <ellipse cx="68" cy="52" rx="54" ry="34" fill="#FFF1E0" />
            {/* Jacket & Torso */}
            <path d="M36 86 C36 66, 98 66, 98 86 Z" fill="#F97316" />
            <path d="M56 68 L67 86 L78 68 Z" fill="#FFFFFF" />
            {/* Neck & Face */}
            <rect x="61" y="54" width="12" height="14" rx="5" fill="#FDBA74" />
            <path d="M47 36 C47 16, 87 16, 87 38 C87 50, 81 56, 67 56 C53 56, 47 50, 47 36 Z" fill="#1E293B" />
            <ellipse cx="67" cy="39" rx="14" ry="15" fill="#FED7AA" />
            {/* Hair bangs */}
            <path d="M52 34 C54 22, 80 22, 82 34 C76 28, 60 28, 52 34 Z" fill="#0F172A" />
            {/* Eyes & Smile */}
            <circle cx="62" cy="38" r="1.5" fill="#0F172A" />
            <circle cx="72" cy="38" r="1.5" fill="#0F172A" />
            <path d="M63 45 Q67 48 71 45" fill="none" stroke="#9A3412" strokeWidth="1.6" strokeLinecap="round" />
            {/* Headset */}
            <path d="M51 37 C51 20, 83 20, 83 37" fill="none" stroke="#10264B" strokeWidth="3.2" strokeLinecap="round" />
            <rect x="48" y="34" width="6" height="10" rx="3" fill="#F47716" />
            <rect x="80" y="34" width="6" height="10" rx="3" fill="#F47716" />
            <path d="M51 42 Q55 49 63 48" fill="none" stroke="#10264B" strokeWidth="1.6" strokeLinecap="round" />
            {/* Laptop */}
            <path d="M18 60 L64 60 L68 88 L22 88 Z" fill="#10264B" stroke="#081B3A" strokeWidth="1.5" strokeLinejoin="round" />
            <text x="43" y="77" textAnchor="middle" fill="#FFFFFF" fontSize="8" fontWeight="900" fontFamily="system-ui, sans-serif">
              AIICQB
            </text>
          </svg>
        </div>

        {/* Direct Candidate Email Support Royal-Blue Banner */}
        <div className="rounded-2xl bg-gradient-to-br from-[#062252] via-[#0B3C82] to-[#082A5E] text-white p-3.5 shadow-[0_10px_24px_rgba(6,34,82,0.22)] relative overflow-hidden">
          <div className="flex items-center justify-between gap-2.5">
            <div className="flex items-start gap-2.5 flex-1 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-white/10 border border-amber-400/35 flex items-center justify-center flex-shrink-0 mt-0.5">
                <Mail className="w-4 h-4 text-[#FFA52B]" strokeWidth={2.2} />
              </div>
              <div className="min-w-0">
                <h2 className="text-[14px] font-black text-white leading-tight">
                  Direct Candidate Email Support
                </h2>
                <p className="text-[10.5px] font-medium text-blue-100/90 leading-snug mt-1">
                  For immediate inquiries regarding exams, certificates, payments, or invoicing, reach our team directly at:
                </p>
                <a
                  href="mailto:support@aiicqb.org"
                  className="inline-flex items-center gap-1.5 mt-2.5 px-3.5 py-1.5 rounded-full bg-gradient-to-r from-[#FF9A1F] via-[#F47716] to-[#DE5400] text-white font-extrabold text-[11.5px] shadow-[0_4px_12px_rgba(244,119,22,0.35)] active:scale-[0.98] transition-transform"
                >
                  <Mail className="w-3.5 h-3.5 flex-shrink-0" />
                  <span>support@aiicqb.org</span>
                </a>
              </div>
            </div>

            {/* Orange Open Envelope @ Graphic */}
            <svg viewBox="0 0 88 84" className="w-[74px] h-[72px] flex-shrink-0 drop-shadow-sm" aria-hidden="true">
              <path d="M58 10 L62 18 M67 13 L73 17 M64 24 L72 24" stroke="#FF9A1F" strokeWidth="2.5" strokeLinecap="round" />
              <rect x="20" y="20" width="44" height="36" rx="4" fill="#F8FAFC" />
              <line x1="27" y1="29" x2="57" y2="29" stroke="#CBD5E1" strokeWidth="2.5" strokeLinecap="round" />
              <line x1="27" y1="36" x2="57" y2="36" stroke="#CBD5E1" strokeWidth="2.5" strokeLinecap="round" />
              <line x1="27" y1="43" x2="48" y2="43" stroke="#CBD5E1" strokeWidth="2.5" strokeLinecap="round" />
              <path d="M12 38 L42 56 L72 38 L72 72 C72 75 70 77 67 77 L17 77 C14 77 12 75 12 72 Z" fill="#F97316" />
              <path d="M12 72 L42 51 L72 72" fill="#EA580C" opacity="0.85" />
              <text x="42" y="72" textAnchor="middle" fill="#FFFFFF" fontSize="16" fontWeight="900" fontFamily="system-ui, sans-serif">
                @
              </text>
            </svg>
          </div>
        </div>

        {/* 2x2 Quick Action Tiles Grid */}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => setShowCreateModal(true)}
            className="text-left rounded-2xl p-2.5 bg-gradient-to-br from-white via-[#FFF9F2] to-[#FFEDD5] border border-[#FED7AA] shadow-[0_3px_10px_rgba(15,23,42,0.05)] flex items-center gap-2 cursor-pointer active:scale-[0.98] transition-transform"
          >
            <div className="w-8 h-8 rounded-xl bg-white/80 text-[#F47716] flex items-center justify-center flex-shrink-0 shadow-2xs">
              <Ticket className="w-5 h-5" strokeWidth={2.2} />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[12.5px] font-black text-[#081B3A] leading-tight">Raise a Ticket</p>
              <p className="text-[9.5px] font-medium text-slate-600 leading-[1.25] mt-0.5">
                Get technical or certification support for any issue.
              </p>
            </div>
            <span className="w-5 h-5 rounded-full bg-[#FED7AA]/70 text-[#EA580C] flex items-center justify-center flex-shrink-0">
              <ChevronRight className="w-3.5 h-3.5 stroke-[2.6]" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => setInfoModal('chat')}
            className="text-left rounded-2xl p-2.5 bg-gradient-to-br from-white via-[#F5F9FF] to-[#DBEAFE] border border-[#BFDBFE] shadow-[0_3px_10px_rgba(15,23,42,0.05)] flex items-center gap-2 cursor-pointer active:scale-[0.98] transition-transform"
          >
            <div className="w-8 h-8 rounded-xl bg-white/80 text-[#2563EB] flex items-center justify-center flex-shrink-0 shadow-2xs">
              <MessageSquare className="w-5 h-5" strokeWidth={2.2} />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[12.5px] font-black text-[#081B3A] leading-tight">Live Chat</p>
              <p className="text-[9.5px] font-medium text-slate-600 leading-[1.25] mt-0.5">
                Chat in real-time with our candidate support desk.
              </p>
            </div>
            <span className="w-5 h-5 rounded-full bg-[#BFDBFE]/70 text-[#1D4ED8] flex items-center justify-center flex-shrink-0">
              <ChevronRight className="w-3.5 h-3.5 stroke-[2.6]" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => setInfoModal('faq')}
            className="text-left rounded-2xl p-2.5 bg-gradient-to-br from-white via-[#F2FBF5] to-[#DCFCE7] border border-[#BBF7D0] shadow-[0_3px_10px_rgba(15,23,42,0.05)] flex items-center gap-2 cursor-pointer active:scale-[0.98] transition-transform"
          >
            <div className="w-8 h-8 rounded-xl bg-white/80 text-[#16A34A] flex items-center justify-center flex-shrink-0 shadow-2xs">
              <HelpCircle className="w-5 h-5" strokeWidth={2.2} />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[12.5px] font-black text-[#081B3A] leading-tight">FAQ</p>
              <p className="text-[9.5px] font-medium text-slate-600 leading-[1.25] mt-0.5">
                Find instant answers to common candidate questions.
              </p>
            </div>
            <span className="w-5 h-5 rounded-full bg-[#BBF7D0]/70 text-[#15803D] flex items-center justify-center flex-shrink-0">
              <ChevronRight className="w-3.5 h-3.5 stroke-[2.6]" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => setInfoModal('guides')}
            className="text-left rounded-2xl p-2.5 bg-gradient-to-br from-white via-[#F9F5FF] to-[#EDE9FE] border border-[#DDD6FE] shadow-[0_3px_10px_rgba(15,23,42,0.05)] flex items-center gap-2 cursor-pointer active:scale-[0.98] transition-transform"
          >
            <div className="w-8 h-8 rounded-xl bg-white/80 text-[#7C3AED] flex items-center justify-center flex-shrink-0 shadow-2xs">
              <BookOpen className="w-5 h-5" strokeWidth={2.2} />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[12.5px] font-black text-[#081B3A] leading-tight">Help &amp; Guides</p>
              <p className="text-[9.5px] font-medium text-slate-600 leading-[1.25] mt-0.5">
                Step-by-step guides, exam process and platform support.
              </p>
            </div>
            <span className="w-5 h-5 rounded-full bg-[#DDD6FE]/70 text-[#6D28D9] flex items-center justify-center flex-shrink-0">
              <ChevronRight className="w-3.5 h-3.5 stroke-[2.6]" />
            </span>
          </button>
        </div>

        {/* My Support Requests (Live Database Tickets) */}
        <div className="space-y-2 pt-0.5">
          <div className="flex items-center justify-between">
            <h2 className="text-[15px] font-black text-[#081B3A]">My Support Requests</h2>
            {displayTickets.length > 0 && (
              <button
                type="button"
                onClick={() => setShowAllRequests((v) => !v)}
                className="text-[11.5px] font-extrabold text-[#F47716] inline-flex items-center gap-1 cursor-pointer"
              >
                <span>{showAllRequests ? 'Show Recent' : 'View All'}</span>
                <span>→</span>
              </button>
            )}
          </div>

          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-[0_6px_18px_rgba(15,23,42,0.05)] overflow-hidden">
            {/* Table Column Header */}
            <div className="grid grid-cols-[78px_1fr_76px_64px_14px] items-center gap-1.5 px-3 py-2 bg-slate-50/90 border-b border-slate-200/80 text-[10px] font-extrabold text-[#081B3A]">
              <span>Ticket ID</span>
              <span>Subject</span>
              <span>Status</span>
              <span>Updated</span>
              <span />
            </div>

            {loading && visibleMobileTickets.length === 0 ? null : visibleMobileTickets.length > 0 ? (
              <div className="divide-y divide-slate-100">
                {visibleMobileTickets.map((t, idx) => (
                  <button
                    key={t.ticketId || idx}
                    type="button"
                    onClick={() => setSelectedTicket(t)}
                    className="w-full text-left grid grid-cols-[78px_1fr_76px_64px_14px] items-center gap-1.5 px-3 py-2.5 hover:bg-slate-50/70 transition-colors cursor-pointer"
                  >
                    <span className="font-mono text-[10px] font-extrabold text-[#081B3A] truncate">
                      {t.ticketId || `TKT-${idx + 1}`}
                    </span>
                    <span className="text-[10.5px] font-semibold text-slate-700 truncate">
                      {t.subject}
                    </span>
                    <div className="min-w-0">{renderMobileStatusBadge(t.status)}</div>
                    <span className="text-[10px] font-medium text-slate-600 truncate">
                      {t.dateFormatted || 'Today'}
                    </span>
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 flex-shrink-0" />
                  </button>
                ))}
              </div>
            ) : (
              <div className="py-7 px-4 text-center space-y-2">
                <Headphones className="w-8 h-8 text-slate-300 mx-auto" />
                <p className="text-xs font-black text-[#081B3A]">No Support Tickets Raised</p>
                <p className="text-[11px] text-slate-500 leading-snug">
                  Tap &quot;Raise a Ticket&quot; above whenever you need help with exams, payments, or certificates.
                </p>
                <button
                  type="button"
                  onClick={() => setShowCreateModal(true)}
                  className="px-4 py-1.5 rounded-full bg-gradient-to-r from-[#FF9A1F] to-[#DE5400] text-white text-[11px] font-extrabold shadow-xs cursor-pointer"
                >
                  + Raise a Ticket
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* DESKTOP VIEW (>= 768px) — Preserved Intact                            */}
      {/* ===================================================================== */}
      <div className="hidden md:block space-y-6">
        {/* Header matching Image 2 #9 */}
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-[#10264B]">Support</h1>
          <p className="text-xs text-gray-500 mt-0.5">
            Get help, raise a request or contact our support team.
          </p>
        </div>

      {/* Official Helpdesk Banner */}
      <div className="bg-gradient-to-r from-[#10264B] to-[#1E3A6E] text-white p-4 sm:p-5 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm border border-slate-700">
        <div className="flex items-center space-x-3.5">
          <div className="w-10 h-10 rounded-xl bg-orange-500/20 text-[#F47716] flex items-center justify-center flex-shrink-0 border border-orange-500/30">
            <Mail className="w-5 h-5" />
          </div>
          <div>
            <h4 className="font-bold text-sm text-white">Direct Candidate Email Support</h4>
            <p className="text-xs text-slate-300">
              For immediate inquiries regarding exams, certificates, or invoicing, reach our team directly at:
            </p>
          </div>
        </div>
        <a
          href="mailto:support@aiicqb.org"
          className="inline-flex items-center space-x-2 px-4 py-2 bg-[#F47716] hover:bg-[#E35D00] text-white rounded-xl text-xs font-bold transition-all shadow-md self-start sm:self-auto cursor-pointer flex-shrink-0"
        >
          <Mail className="w-3.5 h-3.5" />
          <span>support@aiicqb.org</span>
        </a>
      </div>

      {/* 3 Shortcut Action Cards matching Image 2 #9 */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div
          onClick={() => setShowCreateModal(true)}
          className="bg-white p-6 rounded-2xl border border-gray-200 shadow-sm hover:shadow-md transition-shadow cursor-pointer space-y-3 text-center group"
        >
          <div className="w-12 h-12 rounded-xl bg-orange-50 text-[#F47716] flex items-center justify-center mx-auto group-hover:scale-105 transition-transform">
            <Plus className="w-6 h-6" />
          </div>
          <h3 className="font-bold text-sm text-[#10264B]">Raise a Ticket</h3>
          <p className="text-xs text-gray-500">Get technical or certification support for any issue.</p>
        </div>

        <div
          onClick={() => alert('Live Chat Agent is online. Connecting to advisor...')}
          className="bg-white p-6 rounded-2xl border border-gray-200 shadow-sm hover:shadow-md transition-shadow cursor-pointer space-y-3 text-center group"
        >
          <div className="w-12 h-12 rounded-xl bg-blue-50 text-[#10264B] flex items-center justify-center mx-auto group-hover:scale-105 transition-transform">
            <MessageSquare className="w-6 h-6" />
          </div>
          <h3 className="font-bold text-sm text-[#10264B]">Live Chat</h3>
          <p className="text-xs text-gray-500">Chat in real-time with our candidate support desk.</p>
        </div>

        <div
          onClick={() => alert('Accessing AIICQB Knowledge Base & Frequently Asked Questions.')}
          className="bg-white p-6 rounded-2xl border border-gray-200 shadow-sm hover:shadow-md transition-shadow cursor-pointer space-y-3 text-center group"
        >
          <div className="w-12 h-12 rounded-xl bg-green-50 text-green-700 flex items-center justify-center mx-auto group-hover:scale-105 transition-transform">
            <HelpCircle className="w-6 h-6" />
          </div>
          <h3 className="font-bold text-sm text-[#10264B]">FAQ</h3>
          <p className="text-xs text-gray-500">Find instant answers to common candidate questions.</p>
        </div>
      </div>

      {/* Support Requests Table matching Image 2 #9 */}
      <div className="bg-white rounded-2xl border border-gray-200 p-6 shadow-sm space-y-4">
        <div className="flex items-center justify-between border-b border-gray-100 pb-3">
          <h3 className="font-bold text-sm text-[#10264B]">My Support Requests</h3>
          <span className="text-xs font-bold text-[#F47716]">View All</span>
        </div>

        <div className="divide-y divide-gray-100">
          {displayTickets.length > 0 ? (
            displayTickets.map((t, idx) => (
              <div key={idx} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center space-x-3">
                  <span className="font-mono text-xs font-bold text-gray-500 bg-slate-100 px-2 py-1 rounded">
                    {t.ticketId}
                  </span>
                  <span className="text-xs sm:text-sm font-bold text-[#10264B]">{t.subject}</span>
                </div>

                <div className="flex items-center space-x-4 self-start sm:self-auto text-xs">
                  <span className="text-gray-400">{t.dateFormatted || 'Today'}</span>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${t.status === 'Resolved'
                      ? 'bg-green-50 text-green-700 border border-green-200'
                      : 'bg-orange-50 text-[#F47716] border border-orange-200'
                      }`}
                  >
                    {t.status}
                  </span>
                </div>
              </div>
            ))
          ) : (
            <div className="py-10 text-center space-y-2">
              <Headphones className="w-8 h-8 text-gray-300 mx-auto" />
              <p className="text-xs font-bold text-[#10264B]">No Support Tickets Raised</p>
              <p className="text-xs text-gray-400">Click &quot;Raise Support Ticket&quot; above if you need assistance with exams, verification or credentials.</p>
            </div>
          )}
        </div>
      </div>
      </div>

      {/* Ticket Detail Modal */}
      {selectedTicket && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-3 shadow-2xl border border-slate-200">
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div>
                <span className="font-mono text-[11px] font-bold text-[#F47716]">{selectedTicket.ticketId}</span>
                <h3 className="text-sm font-black text-[#10264B] mt-0.5">{selectedTicket.subject}</h3>
              </div>
              <button
                onClick={() => setSelectedTicket(null)}
                className="text-[#F47716] hover:bg-orange-50 p-1 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4 stroke-[3]" />
              </button>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-500">Category: {selectedTicket.category || 'Support'}</span>
              {renderMobileStatusBadge(selectedTicket.status)}
            </div>
            <p className="text-xs text-slate-700 bg-slate-50 rounded-xl p-3 border border-slate-100 leading-relaxed whitespace-pre-wrap">
              {(selectedTicket as any).message || 'Your support request is logged with the AIICQB Support Desk.'}
            </p>
            <p className="text-[11px] text-slate-400">Updated: {selectedTicket.dateFormatted || 'Today'}</p>
          </div>
        </div>
      )}

      {/* Quick Info Modal (Live Chat / FAQ / Help & Guides) */}
      {infoModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-3.5 shadow-2xl border border-slate-200 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <h3 className="font-black text-sm text-[#10264B]">
                {infoModal === 'chat'
                  ? 'AIICQB Candidate Support Desk'
                  : infoModal === 'faq'
                    ? 'Frequently Asked Questions'
                    : 'Exam Process & Platform Guides'}
              </h3>
              <button
                onClick={() => setInfoModal(null)}
                className="text-[#F47716] hover:bg-orange-50 p-1 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4 stroke-[3]" />
              </button>
            </div>

            {infoModal === 'chat' && (
              <div className="space-y-3 text-xs text-slate-600 leading-relaxed">
                <p>
                  Our support advisors are available to help with exam launches, Razorpay payment reconciliation, and certificate verification.
                </p>
                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setInfoModal(null);
                      setShowCreateModal(true);
                    }}
                    className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#FF9A1F] to-[#DE5400] text-white font-extrabold text-xs cursor-pointer"
                  >
                    Open Direct Ticket with Advisor
                  </button>
                  <a
                    href="mailto:support@aiicqb.org"
                    className="w-full py-2.5 px-4 rounded-xl bg-[#10264B] text-white font-bold text-xs text-center"
                  >
                    Email support@aiicqb.org
                  </a>
                </div>
              </div>
            )}

            {infoModal === 'faq' && (
              <div className="space-y-2.5 text-xs text-slate-600">
                <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-100">
                  <p className="font-bold text-[#10264B]">When does my exam appear after payment?</p>
                  <p className="mt-0.5">Immediately after Razorpay verifies your payment under My Exams.</p>
                </div>
                <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-100">
                  <p className="font-bold text-[#10264B]">How do I get my official certificate?</p>
                  <p className="mt-0.5">Pass with 50% or higher; your verifiable certificate unlocks instantly under Certificates.</p>
                </div>
                <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-100">
                  <p className="font-bold text-[#10264B]">Are different exam levels separate?</p>
                  <p className="mt-0.5">Yes. Foundation, Professional, and Expert levels have independent exams and certificates.</p>
                </div>
              </div>
            )}

            {infoModal === 'guides' && (
              <ol className="space-y-2 text-xs text-slate-600 list-decimal pl-4">
                <li>Select a certification level under <strong>Enroll Exam</strong> and complete Razorpay checkout.</li>
                <li>Go to <strong>My Exams</strong> and review <strong>Exam Guidelines</strong> before launching fullscreen test mode.</li>
                <li>Submit your assessment to view your score report and download your certificate.</li>
              </ol>
            )}
          </div>
        </div>
      )}

      {/* Create Ticket Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl border border-gray-200">
            <div className="flex items-center justify-between border-b pb-3">
              <h3 className="font-bold text-sm text-[#10264B] flex items-center space-x-2">
                <Headphones className="w-4 h-4 text-[#F47716]" />
                <span>Raise a Support Ticket</span>
              </h3>
              <button onClick={() => setShowCreateModal(false)} className="text-[#F47716] hover:bg-orange-50 p-1 rounded-lg cursor-pointer">
                <X className="w-4 h-4 text-[#F47716] stroke-[3]" />
              </button>
            </div>

            <form onSubmit={handleCreateTicket} className="space-y-4 text-xs">
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Issue Category</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 border border-gray-300 rounded focus:ring-1 focus:ring-[#F47716] focus:outline-none"
                >
                  <option>Exam Support</option>
                  <option>Certificate Download / Verification</option>
                  <option>Payment & Invoicing</option>
                  <option>Course & Learning Hub Access</option>
                  <option>General Support</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold text-gray-700 mb-1">Subject</label>
                <input
                  type="text"
                  required
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="e.g. Issue launching exam session"
                  className="w-full p-2.5 bg-slate-50 border border-gray-300 rounded focus:ring-1 focus:ring-[#F47716] focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-semibold text-gray-700 mb-1">Detailed Description</label>
                <textarea
                  rows={4}
                  required
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Explain what happened and how our support desk can help..."
                  className="w-full p-2.5 bg-slate-50 border border-gray-300 rounded focus:ring-1 focus:ring-[#F47716] focus:outline-none"
                />
              </div>

              <div className="flex items-center space-x-3 pt-2">
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-6 py-2.5 bg-[#F47716] hover:bg-[#DC660E] text-white font-bold rounded shadow transition-colors flex items-center space-x-1.5"
                >
                  {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  <span>Submit Ticket</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 font-semibold rounded"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

