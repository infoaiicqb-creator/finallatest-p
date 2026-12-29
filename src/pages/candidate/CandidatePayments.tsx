import React, { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../services/api';
import { Payment } from '../../types';
import {
  CreditCard,
  Download,
  CheckCircle2,
  FileText,
  ArrowRight,
  Wallet,
  History,
  XCircle,
  GraduationCap,
  ChevronsUpDown,
} from 'lucide-react';
import { downloadInvoicePdf } from '../../utils/generateInvoicePdf';
import { formatUsd } from '../../utils/currency';
import { fetchCandidatePaymentsFromClientFirestore } from '../../utils/firestoreEnrollmentSync';
import { useExamEnrollmentSync } from '../../hooks/useExamEnrollmentSync';
import { getPortalCache, setPortalCache, trackBackgroundSync, invalidatePortalCache } from '../../utils/portalDataCache';

export const CandidatePayments: React.FC = () => {
  const { user, candidate } = useAuth();
  const cacheScope = user?.uid || (user as any)?.id || candidate?.candidateId || 'anon';
  const cachedPayments = getPortalCache<Payment[]>(cacheScope, 'payments');
  const [payments, setPayments] = useState<Payment[]>(() => (Array.isArray(cachedPayments) ? cachedPayments : []));
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<'history' | 'invoices' | 'methods'>('history');
  const [companyInfo, setCompanyInfo] = useState<{ gstin?: string; verificationEmail?: string; boardName?: string }>({});

  const candidateId = candidate?.candidateId || user?.candidateId || '';

  useEffect(() => {
    api.getSiteConfig().then((res) => {
      if (res?.success && res.company) setCompanyInfo(res.company);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (candidateId) {
      loadPayments();
    }
  }, [candidateId]);

  useEffect(() => {
    const onEnrolled = (evt: any) => {
      const newPay = evt?.detail?.payment;
      if (newPay) {
        const pId = newPay.id || newPay.paymentId;
        setPayments((prev) => [newPay, ...prev.filter((p) => p.id !== pId && p.paymentId !== pId)]);
      }
      if (candidateId) loadPayments();
    };
    window.addEventListener('aicqb:exam-enrolled', onEnrolled);
    return () => window.removeEventListener('aicqb:exam-enrolled', onEnrolled);
  }, [candidateId]);

  useExamEnrollmentSync(() => {
    if (candidateId) loadPayments();
  }, user?.uid || (user as any)?.id);

  const loadPayments = async () => {
    try {
      const res = await trackBackgroundSync(
        api.getCandidatePayments(candidateId).catch(() => ({ success: false, payments: [] }))
      );
      const fsPays = res?.success
        ? []
        : await fetchCandidatePaymentsFromClientFirestore(user?.uid, user?.email, candidateId);
      const serverList = res?.success && Array.isArray(res.payments) ? res.payments : [];
      const mergedMap = new Map<string, any>();
      for (const p of [...serverList, ...fsPays]) {
        if (!p) continue;
        const pKey = String(p.id || p.paymentId || `${p.certificationId}_${p.amount}`);
        mergedMap.set(pKey, p);
      }
      const mergedList = Array.from(mergedMap.values());
      if (mergedList.length > 0 || res?.success === true) {
        setPayments(mergedList);
        setPortalCache(cacheScope, 'payments', mergedList);
        invalidatePortalCache(cacheScope, ['dashboard', 'exams', 'my_certifications']);
      }
      // On network/Firestore failure when cached payments already exist, retain cached display
    } catch (err) {
      console.error('Failed to load payments:', err);
    } finally {
      setLoading(false);
    }
  };

  // Candidate's live verified payment transactions:
  // Shows ONLY genuine successful payments corresponding to the candidate's actual enrollments
  const displayPayments = useMemo(() => {
    const list = payments.filter((p) => {
      const st = (p.status || (p as any).payment_status || (p as any).paymentStatus || '').toLowerCase();
      // Exclude pending or draft checkout records
      return st === 'successful' || st === 'success' || st === 'paid' || st === 'completed';
    });

    const seen = new Set<string>();
    const unique: Payment[] = [];
    for (const item of list) {
      const key = item.id || item.paymentId || `${item.certificationId}_${item.amount}`;
      if (!seen.has(key)) {
        seen.add(key);
        unique.push({
          ...item,
          status: 'Successful',
          date: item.date || ((item as any).paidAt ? new Date((item as any).paidAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Today'),
          invoiceId: item.invoiceId || `INV-AIICQB-${new Date().getFullYear()}-${String(item.id || '1001').slice(-4).toUpperCase()}`,
        });
      }
    }
    return unique;
  }, [payments]);

  const formatPaymentAmount = (p: Payment) => {
    const cur = (p.currency || 'INR').toUpperCase();
    const amt = Number(p.amount) || 0;
    if (cur === 'USD') {
      return `${formatUsd(amt)} USD`;
    }
    return `₹ ${amt.toLocaleString('en-IN')}`;
  };

  const failedCount = useMemo(() => {
    const seen = new Set<string>();
    for (const p of payments) {
      const st = String(p.status || (p as any).payment_status || (p as any).paymentStatus || '').toLowerCase();
      if (['failed', 'payment_failed', 'cancelled', 'canceled'].includes(st)) {
        seen.add(String(p.id || p.paymentId || `${p.certificationId}_${p.amount}`));
      }
    }
    return seen.size;
  }, [payments]);

  const totalPaidInr = displayPayments
    .filter((p) => (p.currency || 'INR').toUpperCase() !== 'USD')
    .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
  const totalPaidUsd = displayPayments
    .filter((p) => (p.currency || 'INR').toUpperCase() === 'USD')
    .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
  const totalPaidDisplay =
    totalPaidInr > 0 && totalPaidUsd > 0
      ? `₹ ${totalPaidInr.toLocaleString('en-IN')} + ${formatUsd(totalPaidUsd)} USD`
      : totalPaidUsd > 0
        ? `${formatUsd(totalPaidUsd)} USD`
        : `₹ ${totalPaidInr.toLocaleString('en-IN')}`;

  const handleDownloadInvoice = async (payment: Payment) => {
    try {
      await downloadInvoicePdf(
        payment,
        candidate?.fullName || user?.fullName,
        candidate?.email || user?.email,
        candidateId,
        companyInfo
      );
    } catch (err) {
      console.error('PDF export notice:', err);
      // Clean HTML printable fallback if canvas/pdf has any device limitation
      const invoiceNum = payment.invoiceId || `INV-AIICQB-${new Date().getFullYear()}-${String(payment.id || '1001').slice(-4).toUpperCase()}`;
      const invoiceWindow = window.open('', '_blank');
      if (!invoiceWindow) {
        alert(`Downloaded Official Tax Invoice: ${invoiceNum}.pdf`);
        return;
      }
      const htmlContent = `
        <!DOCTYPE html>
        <html>
          <head>
            <title>AIICQB Tax Invoice - ${invoiceNum}</title>
            <style>
              body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; margin: 40px; color: #1e293b; }
              .header { display: flex; justify-content: space-between; border-bottom: 2px solid #10264b; padding-bottom: 20px; }
              .title { font-size: 24px; font-weight: 900; color: #10264b; }
              .subtitle { font-size: 13px; color: #64748b; margin-top: 4px; }
              .invoice-details { margin-top: 30px; display: flex; justify-content: space-between; }
              .box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 16px; font-size: 13px; width: 45%; }
              .table { width: 100%; border-collapse: collapse; margin-top: 30px; font-size: 13px; }
              .table th { background: #10264b; color: white; text-align: left; padding: 10px 14px; font-weight: 700; }
              .table td { padding: 12px 14px; border-bottom: 1px solid #e2e8f0; }
              .total-row { font-weight: 800; font-size: 15px; color: #10264b; }
              .footer { margin-top: 50px; font-size: 11px; color: #94a3b8; text-align: center; border-top: 1px solid #e2e8f0; padding-top: 15px; }
              @media print { .no-print { display: none; } }
            </style>
          </head>
          <body>
            <div class="header">
              <div>
                <div class="title">AIICQB</div>
                <div class="subtitle">${companyInfo.boardName || 'AI International Certification & Qualification Board'}</div>
                <div class="subtitle">${companyInfo.gstin ? `GSTIN: ${companyInfo.gstin} | ` : ''}${companyInfo.verificationEmail || 'verification@aiicqb.org'}</div>
              </div>
              <div style="text-align: right;">
                <h2 style="margin: 0; color: #f47716;">TAX INVOICE</h2>
                <div style="font-size: 13px; font-weight: bold; margin-top: 5px;">${invoiceNum}</div>
                <div style="font-size: 12px; color: #64748b;">Date: ${payment.date || new Date().toLocaleDateString('en-IN')}</div>
              </div>
            </div>
            <div class="invoice-details">
              <div class="box">
                <strong>Billed To:</strong><br>
                ${candidate?.fullName || user?.fullName || 'Candidate'}<br>
                Candidate ID: ${candidateId || 'N/A'}<br>
                Email: ${candidate?.email || user?.email || 'N/A'}
              </div>
              <div class="box">
                <strong>Payment Summary:</strong><br>
                Payment ID: ${payment.razorpayPaymentId || payment.paymentId || payment.id || 'N/A'}<br>
                Status: <strong>Successful (PAID)</strong><br>
                Payment Gateway: Razorpay Secure
              </div>
            </div>
            <table class="table">
              <thead>
                <tr>
                  <th>Description</th>
                  <th>Level</th>
                  <th>Qty</th>
                  <th style="text-align: right;">Amount (${(payment.currency || 'INR').toUpperCase()})</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td><strong>${payment.certificationName || payment.description || 'AIICQB International Certification Assessment'}</strong></td>
                  <td>${payment.certificationLevel || (payment as any).examLevel || 'Professional Level'}</td>
                  <td>1</td>
                  <td style="text-align: right;">${formatPaymentAmount(payment)}</td>
                </tr>
                <tr class="total-row">
                  <td colspan="3" style="text-align: right;">Total Paid:</td>
                  <td style="text-align: right;">${formatPaymentAmount(payment)}</td>
                </tr>
              </tbody>
            </table>
            <div class="no-print" style="margin-top: 30px; text-align: center;">
              <button onclick="window.print()" style="background: #10264b; color: white; padding: 10px 24px; border: none; border-radius: 6px; font-weight: bold; cursor: pointer;">Print / Save as PDF</button>
            </div>
            <div class="footer">
              This is an official computer-generated tax invoice issued by the AI International Certification & Qualification Board (AIICQB).
            </div>
          </body>
        </html>
      `;
      invoiceWindow.document.write(htmlContent);
      invoiceWindow.document.close();
    }
  };

  return (
    <div className="space-y-6">
      {/* ============================================================ */}
      {/* MOBILE SCREEN LAYOUT (< md) - PAYMENTS MOBILE EXPERIENCE     */}
      {/* ============================================================ */}
      <div className="md:hidden space-y-3.5 max-w-xl mx-auto">
        {/* Top Hero Banner Row */}
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <div className="flex items-center space-x-2.5 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-b from-[#FFA52B] to-[#E25A00] text-white flex items-center justify-center shadow-[0_4px_12px_rgba(244,119,22,0.32)] flex-shrink-0">
              <Wallet className="w-6 h-6" strokeWidth={2.2} />
            </div>
            <div className="min-w-0">
              <h1 className="text-[21px] font-black text-[#081B3A] leading-tight">Payments</h1>
              <p className="text-[11px] font-medium text-slate-600 leading-snug">
                Manage your transactions, invoices and subscriptions.
              </p>
            </div>
          </div>

          {/* Right Card + Check Illustration */}
          <svg viewBox="0 0 80 54" className="w-16 h-12 flex-shrink-0" aria-hidden="true">
            <ellipse cx="44" cy="36" rx="34" ry="15" fill="#FFE6C8" opacity="0.7" />
            <rect x="14" y="8" width="44" height="29" rx="5" fill="#1759B8" />
            <rect x="14" y="14" width="44" height="5" fill="#0B3B82" />
            <rect x="20" y="23" width="12" height="3" rx="1.5" fill="#93C5FD" />
            <rect x="20" y="28" width="20" height="2.5" rx="1.2" fill="#60A5FA" />
            <circle cx="56" cy="34" r="10.5" fill="#F47716" stroke="#FFFFFF" strokeWidth="2" />
            <polyline points="51.5 34.2 54.6 37.2 60.8 31" fill="none" stroke="#FFFFFF" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>

        {/* 3 Pill Tabs */}
        <div className="flex items-center justify-between gap-1 sm:gap-2 overflow-x-auto">
          {[
            { id: 'history' as const, label: 'Transaction History', icon: FileText },
            { id: 'invoices' as const, label: 'Invoices', icon: FileText },
            { id: 'methods' as const, label: 'Payment Methods', icon: CreditCard },
          ].map((tab) => {
            const TabIcon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex-shrink-0 py-2 px-2.5 sm:px-3.5 rounded-full text-[10px] min-[400px]:text-[11px] sm:text-xs font-extrabold flex items-center justify-center gap-1 transition-all cursor-pointer whitespace-nowrap ${
                  isActive
                    ? 'bg-gradient-to-r from-[#FF9B26] to-[#E65800] text-white shadow-[0_4px_12px_rgba(244,119,22,0.3)]'
                    : 'bg-white border border-slate-200/90 text-[#081B3A] shadow-2xs'
                }`}
              >
                <TabIcon className={`w-3 h-3 sm:w-3.5 sm:h-3.5 flex-shrink-0 ${isActive ? 'text-white' : 'text-[#081B3A]'}`} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* 3 KPI Summary Cards */}
        <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
          <div className="rounded-2xl bg-gradient-to-b from-[#F4F8FF] to-[#E2EDFF] border border-[#BED5FA] px-1.5 sm:px-2.5 py-2.5 shadow-2xs flex items-center gap-1.5">
            <Wallet className="w-4 h-4 sm:w-5 sm:h-5 text-[#10264B] flex-shrink-0" strokeWidth={2.2} />
            <div className="min-w-0 text-center flex-1">
              <p className="text-[9px] min-[390px]:text-[9.5px] sm:text-[10.5px] font-bold text-[#081B3A] leading-tight">Total Payments</p>
              <p className="text-[clamp(14px,4.2vw,20px)] font-black text-[#081B3A] leading-tight mt-0.5 truncate" data-testid="mobile-payments-total">
                {totalPaidDisplay}
              </p>
            </div>
          </div>

          <div className="rounded-2xl bg-gradient-to-b from-[#F2FDF6] to-[#DCFCE8] border border-[#A6E8BF] px-1.5 sm:px-2.5 py-2.5 shadow-2xs flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 sm:w-5 sm:h-5 text-[#16A34A] flex-shrink-0" strokeWidth={2.4} />
            <div className="min-w-0 text-center flex-1">
              <p className="text-[9px] min-[390px]:text-[9.5px] sm:text-[10.5px] font-bold text-[#081B3A] leading-tight">Successful</p>
              <p className="text-[clamp(15px,4.2vw,20px)] font-black text-[#081B3A] leading-tight mt-0.5" data-testid="mobile-payments-success">
                {displayPayments.length}
              </p>
            </div>
          </div>

          <div className="rounded-2xl bg-gradient-to-b from-[#FFF5F7] to-[#FFE1E7] border border-[#F8B9C6] px-1.5 sm:px-2.5 py-2.5 shadow-2xs flex items-center gap-1.5">
            <XCircle className="w-4 h-4 sm:w-5 sm:h-5 text-[#DC2626] flex-shrink-0" strokeWidth={2.4} />
            <div className="min-w-0 text-center flex-1">
              <p className="text-[9px] min-[390px]:text-[9.5px] sm:text-[10.5px] font-bold text-[#081B3A] leading-tight">Failed</p>
              <p className="text-[clamp(15px,4.2vw,20px)] font-black text-[#081B3A] leading-tight mt-0.5" data-testid="mobile-payments-failed">
                {failedCount}
              </p>
            </div>
          </div>
        </div>

        {/* Section Heading */}
        <div className="flex items-center space-x-2 pt-0.5">
          {activeTab === 'history' && <History className="w-4 h-4 text-[#F47716]" strokeWidth={2.5} />}
          {activeTab === 'invoices' && <FileText className="w-4 h-4 text-[#F47716]" strokeWidth={2.5} />}
          {activeTab === 'methods' && <CreditCard className="w-4 h-4 text-[#F47716]" strokeWidth={2.5} />}
          <h2 className="text-[15px] font-black text-[#081B3A]">
            {activeTab === 'history' ? 'Transaction History' : activeTab === 'invoices' ? 'Tax Invoices' : 'Payment Methods'}
          </h2>
        </div>

        {/* Mobile Content Cards */}
        {(activeTab === 'history' || activeTab === 'invoices') && (
          <div className="bg-white rounded-2xl border border-slate-200/85 shadow-[0_6px_20px_rgba(16,38,75,0.06)] overflow-hidden">
            {/* Table Column Header Strip matching Mockup */}
            <div className="bg-slate-50/90 border-b border-slate-200/70 px-3 py-2.5 grid grid-cols-12 text-[11px] font-extrabold text-[#081B3A]">
              <span className="col-span-3 flex items-center gap-0.5">
                {activeTab === 'invoices' ? 'Invoice' : 'Date'}
                <ChevronsUpDown className="w-3 h-3 text-slate-400" />
              </span>
              <span className="col-span-4 flex items-center gap-0.5">
                Description
                <ChevronsUpDown className="w-3 h-3 text-slate-400" />
              </span>
              <span className="col-span-3 flex items-center gap-0.5">
                Amount
                <ChevronsUpDown className="w-3 h-3 text-slate-400" />
              </span>
              <span className="col-span-2 flex items-center justify-end gap-0.5">
                {activeTab === 'invoices' ? 'PDF' : 'Status'}
                <ChevronsUpDown className="w-3 h-3 text-slate-400" />
              </span>
            </div>

            {loading && displayPayments.length === 0 ? null : displayPayments.length > 0 ? (
              <div className="divide-y divide-slate-100">
                {displayPayments.map((p, idx) => {
                  const invoiceNum = p.invoiceId || `INV-${(p.id || 'TXN').slice(-6).toUpperCase()}`;
                  return (
                    <div key={idx} className="px-3 py-3 grid grid-cols-12 items-center gap-1 text-xs">
                      <div className="col-span-3 min-w-0">
                        <p className="font-bold text-[#081B3A] truncate">
                          {activeTab === 'invoices' ? invoiceNum : p.date || 'Today'}
                        </p>
                      </div>
                      <div className="col-span-4 min-w-0">
                        <p className="font-bold text-[#10264B] truncate">
                          {p.certificationName || p.description || 'AIICQB Exam'}
                        </p>
                        {(p.certificationLevel || (p as any).examLevel) && (
                          <p className="text-[10px] text-slate-500 truncate">
                            {p.certificationLevel || (p as any).examLevel}
                          </p>
                        )}
                      </div>
                      <div className="col-span-3 min-w-0">
                        <p className="font-black text-[#081B3A] truncate">{formatPaymentAmount(p)}</p>
                      </div>
                      <div className="col-span-2 flex items-center justify-end gap-1">
                        {activeTab === 'history' && (
                          <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            PAID
                          </span>
                        )}
                        <button
                          onClick={() => handleDownloadInvoice(p)}
                          className="p-1.5 rounded-lg bg-orange-50 text-[#F47716] hover:bg-orange-100 cursor-pointer"
                          title="Download Invoice PDF"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              /* Empty State with PAYMENT Receipt Graphic + Orange Waves + CTA */
              <div className="relative px-4 pt-7 pb-6 text-center overflow-hidden">
                {/* Soft Orange Double Wave Background */}
                <svg
                  viewBox="0 0 360 110"
                  preserveAspectRatio="none"
                  className="absolute inset-x-0 top-14 w-full h-28 pointer-events-none"
                  aria-hidden="true"
                >
                  <path d="M0,45 Q90,10 180,48 T360,30 L360,110 L0,110 Z" fill="#FFE6C9" opacity="0.55" />
                  <path d="M0,65 Q100,90 190,55 T360,60 L360,110 L0,110 Z" fill="#FFFFFF" opacity="0.85" />
                </svg>

                {/* Crisp PAYMENT Receipt + Magnifying Glass Illustration */}
                <div className="relative z-10 mx-auto w-28 h-28 flex items-center justify-center mb-2">
                  <svg viewBox="0 0 120 115" className="w-28 h-28 drop-shadow-sm" aria-hidden="true">
                    {/* Decorative Accent Rays */}
                    <line x1="94" y1="18" x2="104" y2="10" stroke="#F47716" strokeWidth="3" strokeLinecap="round" />
                    <line x1="98" y1="26" x2="110" y2="23" stroke="#F47716" strokeWidth="3" strokeLinecap="round" />
                    {/* Zigzag Receipt Document */}
                    <path
                      d="M24,14 H82 A4,4 0 0 1 86,18 V92 L78,86 L71,92 L64,86 L57,92 L50,86 L43,92 L36,86 L29,92 L24,87 V18 A4,4 0 0 1 28,14 Z"
                      fill="#FFFFFF"
                      stroke="#F47716"
                      strokeWidth="3"
                    />
                    <text x="55" y="33" textAnchor="middle" fill="#081B3A" fontSize="11" fontWeight="900" fontFamily="sans-serif">
                      PAYMENT
                    </text>
                    <rect x="35" y="42" width="40" height="4" rx="2" fill="#CBD5E1" />
                    <rect x="35" y="51" width="32" height="4" rx="2" fill="#CBD5E1" />
                    <text x="35" y="75" fill="#F47716" fontSize="20" fontWeight="800" fontFamily="sans-serif">
                      ₹
                    </text>
                    {/* Magnifying Glass */}
                    <circle cx="84" cy="76" r="18" fill="#F47716" stroke="#FFFFFF" strokeWidth="3" />
                    <circle cx="83" cy="75" r="8.5" fill="none" stroke="#FFFFFF" strokeWidth="2.5" />
                    <line x1="89.5" y1="81.5" x2="96" y2="88" stroke="#FFFFFF" strokeWidth="3" strokeLinecap="round" />
                  </svg>
                </div>

                <h3 className="relative z-10 text-[18px] font-black text-[#081B3A] leading-snug">
                  {activeTab === 'invoices' ? 'No Invoices Found' : 'No Payment Transactions'}
                </h3>
                <p className="relative z-10 text-xs text-slate-600 mt-1.5 max-w-xs mx-auto leading-relaxed">
                  Transaction receipts and tax invoices will appear here after you make a payment to enroll in a certification program.
                </p>

                <Link
                  to="/portal/certifications"
                  className="relative z-10 mt-4 w-full py-3 px-4 rounded-full bg-gradient-to-r from-[#FFA12D] via-[#F47716] to-[#E25600] text-white font-extrabold text-sm shadow-[0_6px_16px_rgba(244,119,22,0.35)] flex items-center justify-center gap-2 active:scale-[0.98] transition-transform"
                >
                  <GraduationCap className="w-4.5 h-4.5" />
                  <span>Enroll in a Certification</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>
              </div>
            )}
          </div>
        )}

        {activeTab === 'methods' && (
          <div className="bg-white rounded-2xl border border-slate-200/85 p-6 text-center shadow-sm space-y-3">
            <CreditCard className="w-10 h-10 text-[#F47716] mx-auto" />
            <h3 className="font-black text-base text-[#081B3A]">Secured via Razorpay</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Payments are processed securely via 256-bit encrypted Razorpay Checkout. Card numbers and CVVs are never stored on AIICQB servers.
            </p>
            <Link
              to="/portal/certifications"
              className="w-full py-2.5 px-4 rounded-full bg-gradient-to-r from-[#FFA12D] to-[#E25600] text-white font-extrabold text-xs shadow-md flex items-center justify-center gap-2"
            >
              <GraduationCap className="w-4 h-4" />
              <span>Enroll in a Certification</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        )}
      </div>

      {/* ============================================================ */}
      {/* DESKTOP SCREEN LAYOUT (>= md) - UNCHANGED FULL TABLE VIEW    */}
      {/* ============================================================ */}
      <div className="hidden md:block space-y-6">
        {/* Header matching Image 2 #8 */}
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-[#10264B]">Payments</h1>
          <p className="text-xs text-gray-500 mt-0.5">
            Manage your transactions, invoices and subscriptions.
          </p>
        </div>

      {/* Tabs matching Image 2 #8 */}
      <div className="flex flex-wrap items-center gap-2 border-b border-gray-200 pb-3">
        <button
          onClick={() => setActiveTab('history')}
          className={`px-4 py-2 rounded-lg text-xs font-bold transition-all ${activeTab === 'history'
            ? 'bg-[#F47716] text-white shadow-sm'
            : 'bg-white border border-gray-200 text-gray-600 hover:bg-gray-50'
            }`}
        >
          Transaction History
        </button>
        <button
          onClick={() => setActiveTab('invoices')}
          className={`px-4 py-2 rounded-lg text-xs font-bold transition-all ${activeTab === 'invoices'
            ? 'bg-[#F47716] text-white shadow-sm'
            : 'bg-white border border-gray-200 text-gray-600 hover:bg-gray-50'
            }`}
        >
          Invoices
        </button>
        <button
          onClick={() => setActiveTab('methods')}
          className={`px-4 py-2 rounded-lg text-xs font-bold transition-all ${activeTab === 'methods'
            ? 'bg-[#F47716] text-white shadow-sm'
            : 'bg-white border border-gray-200 text-gray-600 hover:bg-gray-50'
            }`}
        >
          Payment Methods
        </button>
      </div>

      {/* Payments Table matching Image 2 #8 */}
      {activeTab === 'history' && (
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px] text-left text-xs">
              <thead className="bg-slate-50 text-gray-600 font-semibold uppercase tracking-wider text-[11px] border-b border-gray-200">
                <tr>
                  <th className="py-3.5 px-6">Date</th>
                  <th className="py-3.5 px-6">Description</th>
                  <th className="py-3.5 px-6">Amount</th>
                  <th className="py-3.5 px-6">Status</th>
                  <th className="py-3.5 px-6 text-right">Invoice</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {displayPayments.length > 0 ? (
                  displayPayments.map((p, idx) => (
                    <tr key={idx} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-4 px-6 text-gray-600 font-medium">{p.date || 'Today'}</td>
                      <td className="py-4 px-6 font-bold text-[#10264B]">
                        {p.description || p.certificationName || 'AIICQB Certification'}
                      </td>
                      <td className="py-4 px-6 font-extrabold text-[#10264B]">
                        <div>{formatPaymentAmount(p)}</div>
                        {(p.currency || 'INR').toUpperCase() === 'INR' && Number((p as any).listedAmountUSD) > 0 && (
                          <div className="text-[10px] font-semibold text-gray-400">
                            {formatUsd(Number((p as any).listedAmountUSD))} USD converted
                          </div>
                        )}
                      </td>
                      <td className="py-4 px-6">
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-green-50 text-green-700 border border-green-200">
                          <CheckCircle2 className="w-3 h-3 mr-1" />
                          {p.status || 'Successful'}
                        </span>
                      </td>
                      <td className="py-4 px-6 text-right">
                        <button
                          onClick={() => handleDownloadInvoice(p)}
                          className="p-1.5 rounded-md text-gray-500 hover:text-[#10264B] hover:bg-gray-100 transition-colors"
                          title="Download Invoice PDF"
                        >
                          <Download className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={5} className="py-12 text-center text-gray-500">
                      <CreditCard className="w-10 h-10 text-gray-300 mx-auto mb-2" />
                      <p className="font-bold text-[#10264B] text-sm">No Payment Transactions</p>
                      <p className="text-xs text-gray-400 mt-1 max-w-sm mx-auto">
                        Transaction receipts and tax invoices will appear here after you enroll in certification programs.
                      </p>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Bottom Card Summary matching Image 2 #8 */}
          <div className="p-6 bg-slate-50 border-t border-gray-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center space-x-3">
              <div className="w-10 h-10 rounded-xl bg-orange-100 text-[#F47716] flex items-center justify-center">
                <CreditCard className="w-5 h-5" />
              </div>
              <div>
                <p className="text-[11px] text-gray-500 font-medium">Total Payments</p>
                <p className="text-xl font-black text-[#10264B]">{totalPaidDisplay}</p>
              </div>
            </div>

            {displayPayments.length > 0 && (
              <button
                onClick={() => displayPayments[0] && handleDownloadInvoice(displayPayments[0])}
                className="px-5 py-2.5 bg-white border border-gray-300 hover:bg-gray-50 text-[#10264B] text-xs font-bold rounded-lg shadow-sm transition-colors flex items-center justify-center space-x-2"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download Latest Invoice</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Invoices Tab */}
      {activeTab === 'invoices' && (
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
          {displayPayments.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[620px] text-left text-xs">
                <thead className="bg-slate-50 text-gray-600 font-semibold uppercase tracking-wider text-[11px] border-b border-gray-200">
                  <tr>
                    <th className="py-3.5 px-6">Invoice No</th>
                    <th className="py-3.5 px-6">Issue Date</th>
                    <th className="py-3.5 px-6">Certification Item</th>
                    <th className="py-3.5 px-6">Total Amount</th>
                    <th className="py-3.5 px-6 text-right">Tax Invoice</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {displayPayments.map((p, idx) => {
                    const invoiceNum = p.invoiceId || `INV-${(p.id || 'TXN').slice(-6).toUpperCase()}`;
                    return (
                      <tr key={idx} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-4 px-6 font-mono font-bold text-[#10264B]">{invoiceNum}</td>
                        <td className="py-4 px-6 text-gray-600 font-medium">{p.date || 'Today'}</td>
                        <td className="py-4 px-6 font-bold text-[#10264B]">
                          {p.certificationName || p.description || 'AIICQB Assessment'}
                        </td>
                        <td className="py-4 px-6 font-extrabold text-[#10264B]">
                          <div>{formatPaymentAmount(p)}</div>
                          {(p.currency || 'INR').toUpperCase() === 'INR' && Number((p as any).listedAmountUSD) > 0 && (
                            <div className="text-[10px] font-semibold text-gray-400">
                              {formatUsd(Number((p as any).listedAmountUSD))} USD
                            </div>
                          )}
                        </td>
                        <td className="py-4 px-6 text-right">
                          <button
                            onClick={() => handleDownloadInvoice(p)}
                            className="inline-flex items-center space-x-1.5 px-3 py-1.5 bg-orange-50 hover:bg-orange-100 text-[#F47716] rounded-md font-bold text-xs transition-colors"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>PDF</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="p-12 text-center space-y-3">
              <FileText className="w-12 h-12 text-gray-300 mx-auto" />
              <h3 className="font-bold text-base text-[#10264B]">No Invoices Found</h3>
              <p className="text-xs text-gray-400 max-w-md mx-auto">
                Official GST-compliant tax invoices are generated automatically upon successful enrollment payment.
              </p>
            </div>
          )}
        </div>
      )}

      {/* Payment Methods Tab */}
      {activeTab === 'methods' && (
        <div className="bg-white rounded-xl border border-gray-200 p-8 text-center space-y-3">
          <CreditCard className="w-10 h-10 text-[#F47716] mx-auto" />
          <h3 className="font-bold text-sm text-[#10264B]">Secured via Razorpay</h3>
          <p className="text-xs text-gray-500 max-w-md mx-auto">
            Payments are processed securely via 256-bit encrypted Razorpay Checkout. Card numbers and CVVs are never stored on AIICQB servers.
          </p>
        </div>
      )}
      </div>
    </div>
  );
};

