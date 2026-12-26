import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../services/api';
import { AdminPagination } from '../../components/AdminPagination';
import { CountryFlag } from '../../components/CountryFlag';
import { useFirestoreRealtimeSync } from '../../hooks/useFirestoreRealtimeSync';
import { getAdminCache, setAdminCache } from '../../utils/adminDataCache';
import {
  CreditCard,
  DollarSign,
  ArrowUpRight,
  RotateCcw,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Download,
  Filter,
  Search,
  Globe2,
  Clock,
  XCircle,
  FileSpreadsheet,
  Trash2,
  Edit2,
  Eye,
  Plus,
  X,
  RefreshCw,
  Building2,
  User,
  Users,
  ShieldCheck,
  BarChart3,
  Layers,
  Calendar,
} from 'lucide-react';

export const AdminFinance: React.FC = () => {
  const initialFinanceCache = getAdminCache<any>('admin_finance_payments');
  const initialCertOptsCache = getAdminCache<any[]>('admin_finance_cert_options') || [];
  const [financeData, setFinanceData] = useState<any>(() => initialFinanceCache);
  const [loading, setLoading] = useState(() => !initialFinanceCache);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [filterTab, setFilterTab] = useState<'all' | 'success' | 'failed' | 'pending' | 'inr' | 'usd'>('all');
  const [certFilter, setCertFilter] = useState('All');
  const [countryFilter, setCountryFilter] = useState('All');
  const [gatewayFilter, setGatewayFilter] = useState('All');
  const [periodFilter, setPeriodFilter] = useState<'30d' | '6m' | '12m' | 'all' | 'custom'>('6m');
  const [customStartDate, setCustomStartDate] = useState('');
  const [customEndDate, setCustomEndDate] = useState('');
  const [searchTerm, setSearchTerm] = useState('');

  // Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  // Modals state
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [editingPayment, setEditingPayment] = useState<any | null>(null);
  const [viewingPayment, setViewingPayment] = useState<any | null>(null);
  const [confirmDeletePayment, setConfirmDeletePayment] = useState<any | null>(null);
  const [deletingPayment, setDeletingPayment] = useState(false);

  // Toast notification
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  // Real Certifications list from API
  const [certOptions, setCertOptions] = useState<any[]>([]);

  // Add / Edit Form State
  const [formData, setFormData] = useState({
    candidateName: '',
    candidateEmail: '',
    country: 'India',
    certificationName: '',
    certificationLevel: 'Professional Level',
    amount: 0,
    currency: 'INR',
    paymentStatus: 'success',
    razorpayOrderId: '',
    razorpayPaymentId: '',
  });

  const showToast = (message: string, type: 'success' | 'error' = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3500);
  };

  useEffect(() => {
    loadFinance(Boolean(getAdminCache('admin_finance_payments')));
    if (initialCertOptsCache.length > 0) {
      setCertOptions(initialCertOptsCache);
    }
    api.getCertifications().then((res) => {
      if (res && res.success && Array.isArray(res.certifications)) {
        setCertOptions(res.certifications);
        setAdminCache('admin_finance_cert_options', res.certifications);
      }
    }).catch(() => {});
  }, []);

  const loadFinance = async (silent = false) => {
    const existingCached = getAdminCache<any>('admin_finance_payments');
    try {
      if (!silent && !financeData && !existingCached) setLoading(true);
      else if (!silent) setRefreshing(true);
      const res = await api.getAdminPayments();
      if (res.success) {
        setFinanceData(res);
        setAdminCache('admin_finance_payments', res);
      }
    } catch (err) {
      console.error('Failed to load finance data:', err);
      if (!silent && !financeData && !existingCached) showToast('Failed to load real finance records', 'error');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useFirestoreRealtimeSync(['payments', 'refunds', 'enrollments'], () => {
    loadFinance(true);
  });

  const rawPayments = financeData?.payments || [];

  const getGatewayLabel = (p: any): string => {
    const explicit = String(p.paymentGateway || p.gateway || '').trim();
    if (explicit) return explicit;
    const raw = String(p.paymentMethod || p.method || '').trim();
    const low = raw.toLowerCase();
    if (low.includes('stripe')) return 'Stripe';
    if (low.includes('paypal')) return 'PayPal';
    if (low.includes('international card')) return 'International Card';
    if (low === 'upi') return 'UPI';
    if (low.includes('razorpay') || low.includes('upi / cards') || p.razorpayPaymentId || p.razorpay_payment_id || p.razorpayOrderId || p.razorpay_order_id) {
      return 'Razorpay';
    }
    return raw || 'Direct';
  };

  const toInrAmount = (p: any): number => {
    const amt = Number(p.amount) || 0;
    const cur = String(p.currency || 'INR').toUpperCase();
    return cur === 'USD' ? Math.round(amt * 85) : cur === 'GBP' ? Math.round(amt * 108) : cur === 'AED' ? Math.round(amt * 23) : amt;
  };

  const getPaymentDate = (p: any): Date | null => {
    const rawDt = p.paidAt || p.createdAt || p.created_at;
    if (!rawDt) return null;
    const dt = new Date(rawDt);
    return Number.isNaN(dt.getTime()) ? null : dt;
  };

  // Scope payments dynamically by timeframe, certification, country, and gateway
  const baseScopedPayments = React.useMemo(() => {
    const nowRef = new Date();
    let rangeStart: Date | null = null;
    let rangeEnd: Date | null = null;

    if (periodFilter === '30d') {
      rangeStart = new Date(nowRef.getTime() - 30 * 24 * 60 * 60 * 1000);
    } else if (periodFilter === '6m') {
      rangeStart = new Date(nowRef.getFullYear(), nowRef.getMonth() - 5, 1);
    } else if (periodFilter === '12m') {
      rangeStart = new Date(nowRef.getFullYear(), nowRef.getMonth() - 11, 1);
    } else if (periodFilter === 'custom') {
      if (customStartDate) rangeStart = new Date(`${customStartDate}T00:00:00`);
      if (customEndDate) rangeEnd = new Date(`${customEndDate}T23:59:59.999`);
    }

    const q = searchTerm.trim().toLowerCase();

    return rawPayments.filter((p: any) => {
      const dt = getPaymentDate(p);
      if (rangeStart && (!dt || dt < rangeStart)) return false;
      if (rangeEnd && (!dt || dt > rangeEnd)) return false;
      if (certFilter !== 'All' && (p.certificationName || p.certification_name || '') !== certFilter) return false;
      if (countryFilter !== 'All' && (p.country || 'India').toLowerCase() !== countryFilter.toLowerCase()) return false;
      if (gatewayFilter !== 'All' && getGatewayLabel(p).toLowerCase() !== gatewayFilter.toLowerCase()) return false;
      if (filterTab === 'inr') {
        const isINR = (p.currency || 'INR').toUpperCase() === 'INR' || (p.country || '').toLowerCase() === 'india';
        if (!isINR) return false;
      }
      if (filterTab === 'usd') {
        const isUSD = (p.currency || '').toUpperCase() === 'USD' || (p.country && p.country.toLowerCase() !== 'india');
        if (!isUSD) return false;
      }
      if (q) {
        const matches =
          (p.candidateName || p.candidate_name || '').toLowerCase().includes(q) ||
          (p.candidateId || p.candidate_id || '').toLowerCase().includes(q) ||
          (p.candidateEmail || p.candidate_email || '').toLowerCase().includes(q) ||
          (p.paymentId || p.payment_id || '').toLowerCase().includes(q) ||
          (p.certificationName || p.certification_name || '').toLowerCase().includes(q) ||
          (p.razorpayOrderId || p.razorpay_order_id || '').toLowerCase().includes(q) ||
          (p.razorpayPaymentId || p.razorpay_payment_id || '').toLowerCase().includes(q);
        if (!matches) return false;
      }
      return true;
    });
  }, [rawPayments, periodFilter, customStartDate, customEndDate, certFilter, countryFilter, gatewayFilter, filterTab, searchTerm]);

  // Dynamic real-time revenue & KPI computations scoped to current filters
  const isPaymentSuccessful = (p: any) => {
    const s = (p.paymentStatus || p.payment_status || p.status || '').toLowerCase();
    return s === 'success' || s === 'successful' || s === 'paid';
  };
  const isPaymentFailed = (p: any) => {
    const s = (p.paymentStatus || p.payment_status || p.status || '').toLowerCase();
    return s === 'failed' || s === 'unpaid';
  };
  const isPaymentPending = (p: any) => {
    const s = (p.paymentStatus || p.payment_status || p.status || '').toLowerCase();
    return s === 'pending';
  };

  const successfulPayments = baseScopedPayments.filter(isPaymentSuccessful);
  const pendingPaymentsList = baseScopedPayments.filter(isPaymentPending);
  const failedPaymentsList = baseScopedPayments.filter(isPaymentFailed);

  const totalRevenue = successfulPayments.reduce((sum: number, p: any) => sum + toInrAmount(p), 0);

  const now = new Date();
  const currentMonth = now.getMonth();
  const currentYear = now.getFullYear();

  const thisMonthRevenue = successfulPayments
    .filter((p: any) => {
      const dt = getPaymentDate(p);
      return dt ? dt.getMonth() === currentMonth && dt.getFullYear() === currentYear : false;
    })
    .reduce((sum: number, p: any) => sum + toInrAmount(p), 0);

  const totalTransactions = baseScopedPayments.length;
  const successRatePct = totalTransactions > 0 ? Math.round((successfulPayments.length / totalTransactions) * 100) : 0;
  const pendingRatePct = totalTransactions > 0 ? Math.round((pendingPaymentsList.length / totalTransactions) * 100) : 0;
  const failedRatePct = totalTransactions > 0 ? Math.round((failedPaymentsList.length / totalTransactions) * 100) : 0;
  const activeCountryCount = new Set(baseScopedPayments.map((p: any) => (p.country || 'India').trim() || 'India')).size;
  const activeProgramCount = new Set(baseScopedPayments.map((p: any) => p.certificationName || p.certification_name).filter(Boolean)).size;

  // Dynamic Revenue Trend from real scoped successfulPayments
  const monthlyTrend = React.useMemo(() => {
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const refDate = new Date();
    const buckets: { label: string; year: number; month: number; amount: number }[] = [];

    if (periodFilter === 'all' || periodFilter === 'custom') {
      const monthKeys = new Map<string, { year: number; month: number }>();
      for (const p of successfulPayments) {
        const dt = getPaymentDate(p);
        if (!dt) continue;
        const k = `${dt.getFullYear()}-${dt.getMonth()}`;
        monthKeys.set(k, { year: dt.getFullYear(), month: dt.getMonth() });
      }
      const sorted = Array.from(monthKeys.values()).sort((a, b) => (a.year !== b.year ? a.year - b.year : a.month - b.month));
      if (sorted.length > 0) {
        for (const item of sorted.slice(-12)) {
          buckets.push({ label: `${monthNames[item.month]} '${String(item.year).slice(-2)}`, year: item.year, month: item.month, amount: 0 });
        }
      }
    }

    if (buckets.length === 0) {
      const monthsCount = periodFilter === '12m' ? 12 : periodFilter === '30d' ? 3 : 6;
      for (let i = monthsCount - 1; i >= 0; i--) {
        const d = new Date(refDate.getFullYear(), refDate.getMonth() - i, 1);
        buckets.push({ label: monthNames[d.getMonth()], year: d.getFullYear(), month: d.getMonth(), amount: 0 });
      }
    }

    for (const p of successfulPayments) {
      const dt = getPaymentDate(p);
      if (!dt) continue;
      const target = buckets.find((b) => b.year === dt.getFullYear() && b.month === dt.getMonth());
      if (target) target.amount += toInrAmount(p);
    }
    const maxVal = Math.max(1, ...buckets.map((b) => b.amount));
    return { buckets, maxVal };
  }, [successfulPayments, periodFilter]);

  // Dynamic Payment Gateway Overview from real scoped successfulPayments
  const gatewayBreakdown = React.useMemo(() => {
    const map: Record<string, { amount: number; count: number }> = {};
    let totalInr = 0;
    for (const p of successfulPayments) {
      const label = getGatewayLabel(p);
      const inrVal = toInrAmount(p);
      if (!map[label]) map[label] = { amount: 0, count: 0 };
      map[label].amount += inrVal;
      map[label].count += 1;
      totalInr += inrVal;
    }
    return Object.entries(map)
      .map(([name, info]) => ({
        name,
        amount: info.amount,
        count: info.count,
        pct: totalInr > 0 ? ((info.amount / totalInr) * 100).toFixed(1) : '0.0',
      }))
      .sort((a, b) => b.amount - a.amount);
  }, [successfulPayments]);

  // Dynamic Revenue by Country from real scoped successfulPayments
  const countryBreakdown = React.useMemo(() => {
    const map: Record<string, number> = {};
    let totalInr = 0;
    for (const p of successfulPayments) {
      const cRaw = String(p.country || 'India').trim();
      const country = cRaw || 'India';
      const inrVal = toInrAmount(p);
      map[country] = (map[country] || 0) + inrVal;
      totalInr += inrVal;
    }
    const palette = ['#2563EB', '#F47716', '#7C3AED', '#16A34A', '#94A3B8'];
    return {
      totalInr,
      items: Object.entries(map)
        .map(([country, amount], i) => ({
          country,
          amount,
          pct: totalInr > 0 ? ((amount / totalInr) * 100).toFixed(1) : '0.0',
          pctNum: totalInr > 0 ? (amount / totalInr) * 100 : 0,
          color: palette[i % palette.length],
        }))
        .sort((a, b) => b.amount - a.amount),
    };
  }, [successfulPayments]);

  // Filter payments according to required status tabs & search query
  const filteredPayments = baseScopedPayments.filter((p: any) => {
    const matchesSearch =
      searchTerm === '' ||
      (p.candidateName || p.candidate_name || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
      (p.candidateId || p.candidate_id || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
      (p.candidateEmail || p.candidate_email || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
      (p.paymentId || p.payment_id || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
      (p.certificationName || p.certification_name || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
      (p.razorpayOrderId || p.razorpay_order_id || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
      (p.razorpayPaymentId || p.razorpay_payment_id || '').toLowerCase().includes(searchTerm.toLowerCase());

    if (!matchesSearch) return false;

    const isSuccess = isPaymentSuccessful(p);
    const isFailed = isPaymentFailed(p);
    const isPending = isPaymentPending(p);
    const isINR = (p.currency || 'INR').toUpperCase() === 'INR' || (p.country || '').toLowerCase() === 'india';
    const isUSD = (p.currency || '').toUpperCase() === 'USD' || (p.country && p.country.toLowerCase() !== 'india');

    if (filterTab === 'success') return isSuccess;
    if (filterTab === 'failed') return isFailed;
    if (filterTab === 'pending') return isPending;
    if (filterTab === 'inr') return isINR;
    if (filterTab === 'usd') return isUSD;
    return true; // 'all'
  });

  // Confirmed Permanent Delete Payment
  const handleConfirmDeletePayment = async () => {
    if (!confirmDeletePayment || deletingPayment) return;
    const payment = confirmDeletePayment;
    const targetId = payment._firestoreDocId || payment.id || payment.paymentId || payment.razorpayOrderId || payment.razorpayPaymentId;
    if (!targetId) return;

    try {
      setDeletingPayment(true);
      const res = await api.deleteAdminPayment(encodeURIComponent(String(targetId)));
      if (!res.success) {
        showToast(res.message || 'Failed to delete payment from server', 'error');
        await loadFinance(false);
        return;
      }

      setConfirmDeletePayment(null);
      setFinanceData((prev: any) => {
        const nextPayments = (prev?.payments || []).filter(
          (p: any) =>
            p._firestoreDocId !== targetId &&
            p.id !== targetId &&
            p.paymentId !== targetId &&
            p.razorpayOrderId !== targetId &&
            p.razorpayPaymentId !== targetId
        );
        return { ...(prev || {}), payments: nextPayments };
      });
      showToast(`Payment record ${payment.razorpayPaymentId || targetId} permanently deleted.`);
      await loadFinance(true);
    } catch (err: any) {
      console.error('Delete error:', err);
      showToast(err.message || 'Error deleting payment record', 'error');
      await loadFinance(false);
    } finally {
      setDeletingPayment(false);
    }
  };

  // Open Edit Payment Modal
  const handleOpenEdit = (p: any) => {
    setEditingPayment(p);
    const curStatus = (p.paymentStatus || p.payment_status || p.status || 'pending').toLowerCase();
    setFormData({
      candidateName: p.candidateName || p.candidate_name || '',
      candidateEmail: p.candidateEmail || p.candidate_email || '',
      country: p.country || 'India',
      certificationName: p.certificationName || p.certification_name || '',
      certificationLevel: p.certificationLevel || p.certification_level || 'Professional Level',
      amount: Number(p.amount) || 0,
      currency: (p.currency || 'INR').toUpperCase(),
      paymentStatus: curStatus === 'successful' ? 'success' : curStatus,
      razorpayOrderId: p.razorpayOrderId || p.razorpay_order_id || '',
      razorpayPaymentId: p.razorpayPaymentId || p.razorpay_payment_id || '',
    });
  };

  // Save Edited Payment
  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPayment || saving) return;

    const targetId = editingPayment.id || editingPayment.paymentId;
    try {
      setSaving(true);
      const res = await api.updateAdminPayment(targetId, {
        ...formData,
        status: formData.paymentStatus === 'success' ? 'Successful' : formData.paymentStatus === 'failed' ? 'Failed' : 'Pending',
      });
      if (res.success) {
        showToast('Payment record updated successfully!');
        setEditingPayment(null);
        await loadFinance();
      } else {
        showToast(res.message || 'Failed to update payment', 'error');
      }
    } catch (err: any) {
      showToast(err.message || 'Error updating payment', 'error');
    } finally {
      setSaving(false);
    }
  };

  // Open Record Manual Payment Modal
  const handleOpenAdd = () => {
    const ts = Date.now();
    const firstCert = certOptions[0];
    setFormData({
      candidateName: '',
      candidateEmail: '',
      country: 'India',
      certificationName: firstCert?.name || '',
      certificationLevel: firstCert?.level || 'Professional Level',
      amount: Number(firstCert?.examFee || firstCert?.examFeeINR || 0),
      currency: 'INR',
      paymentStatus: 'success',
      razorpayOrderId: `order_man_${ts}`,
      razorpayPaymentId: `pay_man_${ts}`,
    });
    setIsAddOpen(true);
  };

  // Save New Manual Payment
  const handleSaveAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (!formData.candidateName.trim() || !formData.candidateEmail.trim()) {
      showToast('Candidate name and email are required', 'error');
      return;
    }

    try {
      setSaving(true);
      const res = await api.createAdminPayment(formData);
      if (res.success) {
        showToast('Payment recorded successfully!');
        setIsAddOpen(false);
        await loadFinance();
      } else {
        showToast(res.message || 'Failed to record payment', 'error');
      }
    } catch (err: any) {
      showToast(err.message || 'Error recording payment', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleRefund = async (paymentId: string) => {
    const reason = prompt('Enter reason for processing refund via Razorpay:');
    if (!reason) return;
    try {
      await api.processRefund({ paymentId, reason });
      showToast('Refund processed successfully');
      loadFinance();
    } catch (err: any) {
      showToast(err.message || 'Refund failed', 'error');
    }
  };

  // Export to Excel / CSV format
  const handleExportExcel = () => {
    if (!filteredPayments || filteredPayments.length === 0) {
      showToast('No payment records to export.', 'error');
      return;
    }

    const headers = [
      'Candidate Name',
      'Email',
      'Country',
      'Certification',
      'Certification Level',
      'Payment Amount',
      'Currency',
      'Razorpay Order ID',
      'Razorpay Payment ID',
      'Payment Status',
      'Transaction Date',
    ];

    const rows = filteredPayments.map((p: any) => [
      `"${p.candidateName || p.candidate_name || 'Candidate'}"`,
      `"${p.candidateEmail || p.candidate_email || 'N/A'}"`,
      `"${p.country || 'India'}"`,
      `"${p.certificationName || p.certification_name || 'N/A'}"`,
      `"${p.certificationLevel || p.certification_level || 'Professional Level'}"`,
      p.amount || 0,
      p.currency || 'INR',
      `"${p.razorpayOrderId || p.razorpay_order_id || 'N/A'}"`,
      `"${p.razorpayPaymentId || p.razorpay_payment_id || 'N/A'}"`,
      `"${p.paymentStatus || p.payment_status || p.status || 'pending'}"`,
      `"${p.paidAt || p.createdAt || p.created_at || 'N/A'}"`,
    ]);

    const csvContent = [headers.join(','), ...rows.map((r: any) => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `AIICQB_Payments_Report_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed bottom-6 right-6 z-[1000] px-5 py-3.5 rounded-2xl shadow-2xl border text-xs font-bold flex items-center space-x-2.5 animate-in slide-in-from-bottom duration-200 ${toast.type === 'success'
            ? 'bg-emerald-950 text-emerald-100 border-emerald-500/50 shadow-emerald-950/40'
            : 'bg-red-950 text-red-100 border-red-500/50 shadow-red-950/40'
            }`}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 text-red-400 flex-shrink-0" />
          )}
          <span>{toast.message}</span>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div className="flex items-start space-x-3">
          <div className="w-10 h-10 rounded-xl bg-orange-50 border border-orange-200 text-[#F47716] flex items-center justify-center flex-shrink-0">
            <CreditCard className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-[#0A1D37]">Finance &amp; Payment Management</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Monitor real-time Razorpay orders, international payments, candidate enrollments, and revenue reconciliation.
            </p>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => loadFinance(false)}
            disabled={refreshing}
            title="Refresh live payment records"
            className="p-2 bg-white border border-slate-200 hover:border-slate-300 text-slate-600 hover:text-[#0A1D37] rounded-xl shadow-sm transition-all cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin text-[#F47716]' : ''}`} />
          </button>

          <div className="flex items-center bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-[#0A1D37] shadow-sm">
            <Calendar className="w-3.5 h-3.5 text-slate-500 mr-1.5" />
            <select
              value={periodFilter}
              onChange={(e) => {
                setPeriodFilter(e.target.value as any);
                setCurrentPage(1);
              }}
              className="bg-transparent focus:outline-none cursor-pointer"
            >
              <option value="30d">Last 30 Days</option>
              <option value="6m">Last 6 Months</option>
              <option value="12m">Last 12 Months</option>
              <option value="all">All Time</option>
              <option value="custom">Custom Range</option>
            </select>
          </div>

          {periodFilter === 'custom' && (
            <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-xl px-2.5 py-1.5 text-[11px] font-bold text-[#0A1D37] shadow-sm">
              <input
                type="date"
                value={customStartDate}
                onChange={(e) => {
                  setCustomStartDate(e.target.value);
                  setCurrentPage(1);
                }}
                className="bg-transparent focus:outline-none cursor-pointer"
              />
              <span className="text-slate-400">to</span>
              <input
                type="date"
                value={customEndDate}
                onChange={(e) => {
                  setCustomEndDate(e.target.value);
                  setCurrentPage(1);
                }}
                className="bg-transparent focus:outline-none cursor-pointer"
              />
            </div>
          )}

          <button
            onClick={handleExportExcel}
            className="px-3.5 py-2 bg-white border border-slate-200 hover:border-slate-300 text-[#0A1D37] font-bold text-xs rounded-xl shadow-sm transition-all flex items-center space-x-1.5 cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
            <span>Export CSV</span>
          </button>

          <button
            onClick={handleOpenAdd}
            className="px-4 py-2 bg-[#F47716] hover:bg-[#DC660E] text-white font-bold text-xs rounded-xl shadow-sm transition-all flex items-center space-x-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Record Payment</span>
          </button>
        </div>
      </div>

      {/* 5 Pastel KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-3.5">
        <div className="rounded-2xl p-4 bg-gradient-to-br from-[#FFF3E6] to-[#FFECD9] border border-[#FDE2C8] flex items-center space-x-3">
          <div className="w-10 h-10 rounded-xl bg-white/90 text-[#F47716] border border-[#FDE2C8] flex items-center justify-center flex-shrink-0 shadow-sm">
            <CreditCard className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <span className="text-[11px] font-bold text-[#0A1F3D] block">Total Revenue</span>
            <p className="text-xl font-black text-[#0A1F3D] leading-tight truncate">
              ₹{totalRevenue.toLocaleString('en-IN')}
            </p>
            <span className="text-[10px] text-[#16A34A] font-bold block truncate">
              ₹{thisMonthRevenue.toLocaleString('en-IN')} this month
            </span>
          </div>
        </div>

        <div className="rounded-2xl p-4 bg-gradient-to-br from-[#EAF4FF] to-[#E0EEFF] border border-[#D4E7FC] flex items-center space-x-3">
          <div className="w-10 h-10 rounded-xl bg-white/90 text-[#2563EB] border border-[#D4E7FC] flex items-center justify-center flex-shrink-0 shadow-sm">
            <CheckCircle2 className="w-5 h-5" />
          </div>
          <div>
            <span className="text-[11px] font-bold text-[#0A1F3D] block">Successful Payments</span>
            <p className="text-xl font-black text-[#0A1F3D] leading-tight">{successfulPayments.length}</p>
            <span className="text-[10px] text-[#16A34A] font-bold block">{successRatePct}% conversion rate</span>
          </div>
        </div>

        <div className="rounded-2xl p-4 bg-gradient-to-br from-[#FEF7E6] to-[#FDF0D5] border border-[#FBE6B8] flex items-center space-x-3">
          <div className="w-10 h-10 rounded-xl bg-white/90 text-[#D97706] border border-[#FBE6B8] flex items-center justify-center flex-shrink-0 shadow-sm">
            <Clock className="w-5 h-5" />
          </div>
          <div>
            <span className="text-[11px] font-bold text-[#0A1F3D] block">Pending Payments</span>
            <p className="text-xl font-black text-[#0A1F3D] leading-tight">{pendingPaymentsList.length}</p>
            <span className="text-[10px] text-[#B45309] font-semibold block">{pendingRatePct}% awaiting capture</span>
          </div>
        </div>

        <div className="rounded-2xl p-4 bg-gradient-to-br from-[#FEEEEE] to-[#FDE3E3] border border-[#FBCFCF] flex items-center space-x-3">
          <div className="w-10 h-10 rounded-xl bg-white/90 text-[#DC2626] border border-[#FBCFCF] flex items-center justify-center flex-shrink-0 shadow-sm">
            <XCircle className="w-5 h-5" />
          </div>
          <div>
            <span className="text-[11px] font-bold text-[#0A1F3D] block">Failed Payments</span>
            <p className="text-xl font-black text-[#0A1F3D] leading-tight">{failedPaymentsList.length}</p>
            <span className="text-[10px] text-[#B91C1C] font-semibold block">{failedRatePct}% declined / unpaid</span>
          </div>
        </div>

        <div className="rounded-2xl p-4 bg-gradient-to-br from-[#F3EEFF] to-[#ECE4FF] border border-[#E4DAFC] flex items-center space-x-3 col-span-2 sm:col-span-1">
          <div className="w-10 h-10 rounded-xl bg-white/90 text-[#7C3AED] border border-[#E4DAFC] flex items-center justify-center flex-shrink-0 shadow-sm">
            <Users className="w-5 h-5" />
          </div>
          <div>
            <span className="text-[11px] font-bold text-[#0A1F3D] block">Total Transactions</span>
            <p className="text-xl font-black text-[#0A1F3D] leading-tight">{totalTransactions}</p>
            <span className="text-[10px] text-[#6D28D9] font-semibold block">
              {activeCountryCount} {activeCountryCount === 1 ? 'country' : 'countries'} • {activeProgramCount} certs
            </span>
          </div>
        </div>
      </div>

      {/* 3 Dynamic Visual Analytics Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* 1. Revenue Trend Bar Chart */}
        <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-sm space-y-3">
          <div className="flex items-center space-x-2">
            <BarChart3 className="w-4 h-4 text-[#F47716]" />
            <h3 className="text-xs sm:text-sm font-black text-[#0A1D37]">
              Revenue Trend (
              {periodFilter === '12m'
                ? 'Last 12 Months'
                : periodFilter === '30d'
                  ? 'Last 3 Months / 30d'
                  : periodFilter === 'all'
                    ? 'All Active Months'
                    : periodFilter === 'custom'
                      ? 'Custom Range'
                      : 'Last 6 Months'}
              )
            </h3>
          </div>
          <div className="h-36 flex items-end justify-between gap-2 pt-5 border-b border-slate-100 pb-1">
            {monthlyTrend.buckets.map((b, i) => {
              const pct = Math.max(8, Math.round((b.amount / monthlyTrend.maxVal) * 100));
              return (
                <div key={`${b.label}-${i}`} className="flex-1 flex flex-col items-center justify-end h-full">
                  <span className="text-[9.5px] font-bold text-[#0A1D37] mb-1 truncate max-w-full">
                    ₹{b.amount.toLocaleString('en-IN')}
                  </span>
                  <div
                    className="w-full max-w-[34px] rounded-t-lg bg-gradient-to-t from-[#F47716] to-orange-300 transition-all"
                    style={{ height: `${b.amount > 0 ? pct : 6}%` }}
                  />
                </div>
              );
            })}
          </div>
          <div className="flex items-center justify-between gap-2 text-[10.5px] font-bold text-slate-600">
            {monthlyTrend.buckets.map((b, i) => (
              <span key={`${b.label}-lbl-${i}`} className="flex-1 text-center">
                {b.label}
              </span>
            ))}
          </div>
        </div>

        {/* 2. Payment Gateway Overview */}
        <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-sm space-y-3">
          <div className="flex items-center space-x-2">
            <Layers className="w-4 h-4 text-[#F47716]" />
            <h3 className="text-xs sm:text-sm font-black text-[#0A1D37]">Payment Gateway Overview</h3>
          </div>
          {gatewayBreakdown.length === 0 ? (
            <p className="text-xs text-slate-400 py-8 text-center">No captured gateway revenue yet.</p>
          ) : (
            <div className="divide-y divide-slate-100 text-xs">
              {gatewayBreakdown.map((g) => (
                <div key={g.name} className="py-2.5 flex items-center justify-between">
                  <div>
                    <span className="font-extrabold text-[#0A1D37] block">{g.name}</span>
                    <span className="text-[10px] text-slate-400 font-semibold">{g.count} txns</span>
                  </div>
                  <div className="flex items-center space-x-3">
                    <span className="font-mono font-bold text-[#0A1D37]">₹{g.amount.toLocaleString('en-IN')}</span>
                    <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 font-bold text-[10.5px]">
                      {g.pct}%
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 3. Revenue by Country Donut */}
        <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-sm space-y-3">
          <div className="flex items-center space-x-2">
            <Globe2 className="w-4 h-4 text-[#F47716]" />
            <h3 className="text-xs sm:text-sm font-black text-[#0A1D37]">Revenue by Country</h3>
          </div>
          <div className="flex items-center justify-between gap-4">
            <div className="relative w-28 h-28 flex-shrink-0 flex items-center justify-center">
              <svg viewBox="0 0 100 100" className="w-full h-full -rotate-90">
                <circle cx="50" cy="50" r="38" fill="none" stroke="#E2E8F0" strokeWidth="14" />
                {(() => {
                  const circ = 2 * Math.PI * 38;
                  let offset = 0;
                  return countryBreakdown.items.map((item) => {
                    const seg = (item.pctNum / 100) * circ;
                    const el = (
                      <circle
                        key={item.country}
                        cx="50"
                        cy="50"
                        r="38"
                        fill="none"
                        stroke={item.color}
                        strokeWidth="14"
                        strokeDasharray={`${seg} ${circ - seg}`}
                        strokeDashoffset={-offset}
                      />
                    );
                    offset += seg;
                    return el;
                  });
                })()}
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="text-[11px] font-black text-[#0A1D37] leading-tight">
                  ₹{countryBreakdown.totalInr.toLocaleString('en-IN')}
                </span>
                <span className="text-[9px] text-slate-400 font-semibold">Total</span>
              </div>
            </div>
            <div className="flex-1 space-y-1.5 text-[11px] min-w-0">
              {countryBreakdown.items.length === 0 ? (
                <p className="text-slate-400">No country revenue yet.</p>
              ) : (
                countryBreakdown.items.slice(0, 5).map((item) => (
                  <div key={item.country} className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 truncate font-semibold text-slate-700">
                      <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: item.color }} />
                      <CountryFlag country={item.country} />
                      <span className="truncate">{item.country}</span>
                    </span>
                    <span className="font-mono font-bold text-[#0A1D37] whitespace-nowrap">
                      ₹{item.amount.toLocaleString('en-IN')} ({item.pct}%)
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Filter Row & Payment Management Section */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <select
            value={filterTab}
            onChange={(e) => {
              setFilterTab(e.target.value as any);
              setCurrentPage(1);
            }}
            className="px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl font-bold text-[#0A1D37] shadow-sm cursor-pointer"
          >
            <option value="all">All Payments ({baseScopedPayments.length})</option>
            <option value="success">Successful ({successfulPayments.length})</option>
            <option value="pending">Pending ({pendingPaymentsList.length})</option>
            <option value="failed">Failed ({failedPaymentsList.length})</option>
            <option value="inr">INR (₹)</option>
            <option value="usd">USD ($)</option>
          </select>

          <select
            value={certFilter}
            onChange={(e) => {
              setCertFilter(e.target.value);
              setCurrentPage(1);
            }}
            className="px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl font-bold text-[#0A1D37] shadow-sm cursor-pointer"
          >
            <option value="All">All Certifications</option>
            {Array.from(new Set(rawPayments.map((p: any) => p.certificationName || p.certification_name).filter(Boolean))).map((name: any) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>

          <select
            value={countryFilter}
            onChange={(e) => {
              setCountryFilter(e.target.value);
              setCurrentPage(1);
            }}
            className="px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl font-bold text-[#0A1D37] shadow-sm cursor-pointer"
          >
            <option value="All">All Countries</option>
            {Array.from(new Set(rawPayments.map((p: any) => p.country || 'India').filter(Boolean))).map((ctry: any) => (
              <option key={ctry} value={ctry}>
                {ctry}
              </option>
            ))}
          </select>

          <select
            value={gatewayFilter}
            onChange={(e) => {
              setGatewayFilter(e.target.value);
              setCurrentPage(1);
            }}
            className="px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl font-bold text-[#0A1D37] shadow-sm cursor-pointer"
          >
            <option value="All">All Gateways</option>
            {Array.from(new Set(rawPayments.map((p: any) => getGatewayLabel(p)).filter(Boolean))).map((gw: any) => (
              <option key={gw} value={gw}>
                {gw}
              </option>
            ))}
          </select>

          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setCurrentPage(1);
              }}
              placeholder="Search by candidate, order ID, or email..."
              className="w-full pl-9 pr-3.5 py-2.5 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#F47716]/25 focus:border-[#F47716] font-medium shadow-sm"
            />
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">

        {/* Mobile & Tablet Card Layout (Zero Horizontal Scroll on screens < lg) */}
        <div className="lg:hidden divide-y divide-gray-100">
          {loading ? (
            <div className="py-12 text-center text-gray-400">
              <Loader2 className="w-8 h-8 animate-spin text-[#F47716] mx-auto mb-2" />
              <p className="text-xs font-semibold">Loading real payment records...</p>
            </div>
          ) : filteredPayments.length === 0 ? (
            <div className="py-12 text-center text-gray-400">
              <p className="text-sm font-semibold">No payment records matching this filter.</p>
            </div>
          ) : (
            filteredPayments
              .slice((currentPage - 1) * pageSize, currentPage * pageSize)
              .map((p: any, idx: number) => {
                const status = (p.paymentStatus || p.payment_status || p.status || 'pending').toLowerCase();
                const isSuccess = status === 'success' || status === 'successful' || status === 'paid';
                const isUnpaid = status === 'unpaid';
                const isFailed = status === 'failed' || isUnpaid;
                const cur = (p.currency || 'INR').toUpperCase();
                const symbol = cur === 'INR' ? '₹' : '$';

                return (
                  <div key={p.id || p.paymentId || idx} className="p-4 sm:p-5 hover:bg-slate-50/80 transition-colors space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="font-extrabold text-[#10264B] text-sm flex items-center gap-1.5 flex-wrap">
                          <span className="truncate">{p.candidateName || p.candidate_name || 'Candidate'}</span>
                          <span className="text-[10px] font-medium text-slate-600 bg-slate-100 px-2 py-0.5 rounded-full inline-flex items-center space-x-1.5 flex-shrink-0">
                            <CountryFlag country={p.country || 'India'} />
                            <span>{p.country || 'India'}</span>
                          </span>
                        </div>
                        <div className="text-gray-500 font-mono text-[11px] truncate">
                          {p.candidateEmail || p.candidate_email || '—'}
                        </div>
                      </div>

                      {/* Status Badge */}
                      <div className="flex-shrink-0">
                        {isSuccess ? (
                          <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-green-50 text-green-700 border border-green-200 inline-flex items-center space-x-1">
                            <CheckCircle2 className="w-3 h-3 text-green-600" />
                            <span>Paid</span>
                          </span>
                        ) : isFailed ? (
                          <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-red-50 text-red-700 border border-red-200 inline-flex items-center space-x-1">
                            <XCircle className="w-3 h-3 text-red-600" />
                            <span>{isUnpaid ? 'Unpaid' : 'Failed'}</span>
                          </span>
                        ) : (
                          <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200 inline-flex items-center space-x-1">
                            <Clock className="w-3 h-3 text-amber-600" />
                            <span>Pending</span>
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="bg-slate-50 rounded-xl p-3 border border-slate-100 space-y-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-gray-400 text-[11px] flex-shrink-0">Certification</span>
                        <div className="text-right min-w-0">
                          <div className="font-bold text-[#10264B] text-[12px] truncate max-w-[240px]">
                            {p.certificationName || p.certification_name || 'AI Certification'}
                          </div>
                          <span className="inline-block mt-0.5 px-1.5 py-0.2 rounded text-[9.5px] font-semibold bg-blue-50 text-blue-700 border border-blue-100">
                            {p.certificationLevel || p.certification_level || 'Professional Level'}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center justify-between border-t border-slate-200/60 pt-2">
                        <span className="text-gray-400 text-[11px]">Amount</span>
                        <span className="font-black text-[#F47716] text-sm font-mono">
                          {symbol} {(p.amount || 0).toLocaleString(cur === 'INR' ? 'en-IN' : 'en-US')} <span className="text-[10px] text-gray-400 font-bold">{cur}</span>
                        </span>
                      </div>

                      <div className="flex items-center justify-between border-t border-slate-200/60 pt-2 text-[11px] font-mono">
                        <span className="text-gray-400 text-[11px] font-sans">Payment / Order</span>
                        <div className="text-right truncate max-w-[200px]">
                          <div className="text-slate-800 font-bold truncate">{p.razorpayPaymentId || p.razorpay_payment_id || p.paymentId || '—'}</div>
                          <div className="text-slate-400 text-[10px] truncate">{p.razorpayOrderId || p.razorpay_order_id || '—'}</div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between border-t border-slate-200/60 pt-2 text-[11px]">
                        <span className="text-gray-400 text-[11px]">Date</span>
                        <span className="text-gray-600 font-medium">
                          {p.paidAt || p.createdAt || p.created_at
                            ? new Date(p.paidAt || p.createdAt || p.created_at).toLocaleDateString('en-GB', {
                              day: '2-digit',
                              month: 'short',
                              year: 'numeric',
                            })
                            : '—'}
                        </span>
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="flex items-center justify-end gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => setViewingPayment(p)}
                        className="px-2.5 py-1 rounded-lg text-slate-600 bg-slate-100 hover:bg-slate-200 text-xs font-semibold flex items-center space-x-1 cursor-pointer transition-colors"
                        title="View Details"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>View</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenEdit(p)}
                        className="px-2.5 py-1 rounded-lg text-blue-600 bg-blue-50 hover:bg-blue-100 text-xs font-semibold flex items-center space-x-1 cursor-pointer transition-colors"
                        title="Edit Record"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeletePayment(p)}
                        className="px-2.5 py-1 rounded-lg text-red-500 bg-red-50 hover:bg-red-100 text-xs font-semibold flex items-center space-x-1 cursor-pointer transition-colors"
                        title="Delete Record"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete</span>
                      </button>
                      {isSuccess && (
                        <button
                          type="button"
                          onClick={() => handleRefund(p.paymentId || p.id)}
                          className="px-2.5 py-1 bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200 rounded-lg text-xs font-bold flex items-center space-x-1 cursor-pointer transition-colors"
                          title="Process Razorpay Refund"
                        >
                          <RotateCcw className="w-3 h-3 text-amber-600" />
                          <span>Refund</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
          )}
        </div>

        {/* Desktop Zero-Scroll Fit-All Table (All 11 Columns & All Action Buttons Always Visible) */}
        <div className="hidden lg:block w-full">
          <table className="w-full table-fixed text-left text-[11px]">
            <thead className="bg-[#0A1D37] text-white font-bold text-[10px] leading-tight">
              <tr>
                <th className="py-3 px-1.5 text-center w-[3%]">#</th>
                <th className="py-3 px-1.5 w-[15%]">Order ID / Payment ID</th>
                <th className="py-3 px-1.5 w-[13%]">Candidate Name</th>
                <th className="py-3 px-1.5 w-[16%]">Certification</th>
                <th className="py-3 px-1.5 w-[6%]">Amount</th>
                <th className="py-3 px-1.5 w-[6%]">Currency</th>
                <th className="py-3 px-1.5 w-[9%]">Payment Method</th>
                <th className="py-3 px-1.5 w-[8%]">Country</th>
                <th className="py-3 px-1.5 w-[7%]">Status</th>
                <th className="py-3 px-1.5 w-[7%]">Payment Date</th>
                <th className="py-3 px-1.5 text-right w-[10%]">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={11} className="py-12 text-center text-gray-400">
                    <Loader2 className="w-8 h-8 animate-spin text-[#F47716] mx-auto mb-2" />
                    <p className="text-xs font-semibold">Loading real payment records...</p>
                  </td>
                </tr>
              ) : filteredPayments.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-12 text-center text-gray-400">
                    <p className="text-sm font-semibold">No payment records matching this filter.</p>
                  </td>
                </tr>
              ) : (
                filteredPayments
                  .slice((currentPage - 1) * pageSize, currentPage * pageSize)
                  .map((p: any, idx: number) => {
                    const status = (p.paymentStatus || p.payment_status || p.status || 'pending').toLowerCase();
                    const isSuccess = status === 'success' || status === 'successful' || status === 'paid';
                    const isUnpaid = status === 'unpaid';
                    const isFailed = status === 'failed' || isUnpaid;
                    const isRefunded = status === 'refunded';
                    const cur = (p.currency || 'INR').toUpperCase();
                    const symbol = cur === 'INR' ? '₹' : cur === 'GBP' ? '£' : cur === 'AED' ? 'AED ' : '$';
                    const payId = p.razorpayPaymentId || p.razorpay_payment_id || p.paymentId || p.razorpayOrderId || p.id || '—';
                    const orderId = p.razorpayOrderId || p.razorpay_order_id || '';
                    const methodLabel = String(p.paymentMethod || p.method || getGatewayLabel(p));

                    return (
                      <tr key={p.id || p.paymentId || idx} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3 px-1.5 text-center font-bold text-slate-600 align-middle">
                          {(currentPage - 1) * pageSize + idx + 1}
                        </td>
                        <td className="py-3 px-1.5 align-middle">
                          <span
                            className="inline-block max-w-full truncate px-2 py-0.5 rounded-full bg-[#EEF2F7] border border-slate-200 font-mono font-bold text-[#0A1F3D] text-[10px]"
                            title={payId}
                          >
                            {payId}
                          </span>
                          {orderId && orderId !== payId && (
                            <div className="text-[9.5px] font-mono text-slate-400 mt-0.5 pl-0.5 truncate" title={orderId}>
                              {orderId}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-1.5 align-middle">
                          <div className="font-bold text-[#0A1D37] text-[11px] truncate" title={p.candidateName || p.candidate_name || 'Candidate'}>
                            {p.candidateName || p.candidate_name || 'Candidate'}
                          </div>
                          <div className="text-slate-500 text-[9.5px] truncate" title={p.candidateEmail || p.candidate_email || '—'}>
                            {p.candidateEmail || p.candidate_email || '—'}
                          </div>
                        </td>
                        <td className="py-3 px-1.5 align-middle">
                          <div className="font-bold text-[#0A1D37] text-[11px] truncate" title={p.certificationName || p.certification_name}>
                            {p.certificationName || p.certification_name || 'AIICQB Certification'}
                          </div>
                          <span className="text-[9.5px] text-slate-500 font-semibold block truncate" title={p.certificationLevel || p.certification_level || 'Professional Level'}>
                            {p.certificationLevel || p.certification_level || 'Professional Level'}
                          </span>
                        </td>
                        <td className="py-3 px-1.5 align-middle font-bold text-[#0A1D37] font-mono text-[11px] truncate">
                          {symbol}{(Number(p.amount) || 0).toLocaleString(cur === 'INR' ? 'en-IN' : 'en-US')}
                        </td>
                        <td className="py-3 px-1.5 align-middle font-bold text-slate-600 text-[10.5px]">{cur}</td>
                        <td className="py-3 px-1.5 align-middle font-bold text-[#0A1D37] text-[10px] truncate" title={methodLabel}>
                          {methodLabel}
                        </td>
                        <td className="py-3 px-1.5 align-middle text-slate-700 font-medium text-[10.5px]">
                          <span className="inline-flex items-center gap-1 max-w-full">
                            <CountryFlag country={p.country || 'India'} />
                            <span className="truncate">{p.country || 'India'}</span>
                          </span>
                        </td>
                        <td className="py-3 px-1.5 align-middle">
                          {isSuccess ? (
                            <span className="px-1.5 py-0.5 rounded-full text-[9.5px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 inline-flex items-center space-x-1">
                              <CheckCircle2 className="w-2.5 h-2.5 text-emerald-600 flex-shrink-0" />
                              <span>Paid</span>
                            </span>
                          ) : isRefunded ? (
                            <span className="px-1.5 py-0.5 rounded-full text-[9.5px] font-bold bg-orange-50 text-amber-700 border border-orange-200 inline-flex items-center space-x-1">
                              <RotateCcw className="w-2.5 h-2.5 flex-shrink-0" />
                              <span>Refunded</span>
                            </span>
                          ) : isFailed ? (
                            <span className="px-1.5 py-0.5 rounded-full text-[9.5px] font-bold bg-rose-50 text-rose-700 border border-rose-200 inline-flex items-center space-x-1">
                              <XCircle className="w-2.5 h-2.5 text-rose-600 flex-shrink-0" />
                              <span>{isUnpaid ? 'Unpaid' : 'Failed'}</span>
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded-full text-[9.5px] font-bold bg-amber-50 text-amber-700 border border-amber-200 inline-flex items-center space-x-1">
                              <Clock className="w-2.5 h-2.5 text-amber-600 flex-shrink-0" />
                              <span>Pending</span>
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-1.5 align-middle text-slate-600 text-[10px] font-medium whitespace-nowrap">
                          {p.paidAt || p.createdAt || p.created_at
                            ? new Date(p.paidAt || p.createdAt || p.created_at).toLocaleDateString('en-GB', {
                                day: '2-digit',
                                month: 'short',
                                year: 'numeric',
                              })
                            : '—'}
                        </td>
                        <td className="py-3 px-1.5 align-middle text-right">
                          <div className="inline-flex items-center justify-end gap-0.5 flex-wrap">
                            <button
                              type="button"
                              onClick={() => setViewingPayment(p)}
                              className="w-5 h-5 xl:w-6 xl:h-6 rounded-md border border-slate-200 bg-white text-slate-600 hover:text-[#0A1D37] hover:bg-slate-50 inline-flex items-center justify-center transition-colors cursor-pointer"
                              title="View Transaction Breakdown"
                            >
                              <Eye className="w-3 h-3 xl:w-3.5 xl:h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenEdit(p)}
                              className="w-5 h-5 xl:w-6 xl:h-6 rounded-md border border-slate-200 bg-white text-blue-600 hover:bg-blue-50 inline-flex items-center justify-center transition-colors cursor-pointer"
                              title="Edit Payment Record"
                            >
                              <Edit2 className="w-3 h-3 xl:w-3.5 xl:h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeletePayment(p)}
                              className="w-5 h-5 xl:w-6 xl:h-6 rounded-md border border-rose-200 bg-rose-50/50 text-rose-600 hover:bg-rose-100 inline-flex items-center justify-center transition-colors cursor-pointer"
                              title="Delete Payment Record"
                            >
                              <Trash2 className="w-3 h-3 xl:w-3.5 xl:h-3.5" />
                            </button>
                            {isSuccess && (
                              <button
                                type="button"
                                onClick={() => handleRefund(p.paymentId || p.id)}
                                className="w-5 h-5 xl:w-6 xl:h-6 rounded-md border border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100 inline-flex items-center justify-center transition-colors cursor-pointer"
                                title="Process Razorpay Refund"
                              >
                                <RotateCcw className="w-3 h-3 xl:w-3.5 xl:h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
              )}
            </tbody>
          </table>
        </div>

        <AdminPagination
          currentPage={currentPage}
          totalRecords={filteredPayments.length}
          pageSize={pageSize}
          onPageChange={(page) => setCurrentPage(page)}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setCurrentPage(1);
          }}
          pageSizeOptions={[10, 25, 50, 100]}
        />
      </div>
      </div>

      {/* ======================================================== */}
      {/* ADD / RECORD MANUAL PAYMENT MODAL                        */}
      {/* ======================================================== */}
      {isAddOpen && (
        <div className="fixed inset-0 z-[10000] bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl max-w-lg w-full shadow-2xl border border-slate-200 overflow-hidden transform animate-in zoom-in-95 duration-150">
            <div className="bg-[#10264B] px-6 py-5 text-white flex items-center justify-between border-b border-slate-800">
              <div className="flex items-center space-x-3">
                <div className="w-10 h-10 rounded-xl bg-[#F47716]/20 border border-[#F47716]/40 flex items-center justify-center text-[#F47716]">
                  <CreditCard className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-black text-white leading-tight">Record Payment Transaction</h3>
                  <p className="text-xs text-slate-300">Add an offline, direct, or verified Razorpay order</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsAddOpen(false)}
                className="w-8 h-8 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 flex items-center justify-center transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveAdd} className="p-6 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Candidate Name *</label>
                  <input
                    type="text"
                    required
                    value={formData.candidateName}
                    onChange={(e) => setFormData({ ...formData, candidateName: e.target.value })}
                    placeholder="e.g. Candidate Name"
                    className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-medium focus:outline-none focus:ring-1 focus:ring-[#F47716]"
                  />
                </div>
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Candidate Email *</label>
                  <input
                    type="email"
                    required
                    value={formData.candidateEmail}
                    onChange={(e) => setFormData({ ...formData, candidateEmail: e.target.value })}
                    placeholder="e.g. candidate@gmail.com"
                    className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-medium focus:outline-none focus:ring-1 focus:ring-[#F47716]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Certification Name</label>
                  <select
                    value={formData.certificationName}
                    onChange={(e) => setFormData({ ...formData, certificationName: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-medium focus:outline-none focus:ring-1 focus:ring-[#F47716]"
                  >
                    {certOptions.length === 0 ? (
                      <option value="">No active certifications</option>
                    ) : (
                      certOptions.map((c: any) => (
                        <option key={c.id} value={c.name}>
                          {c.name}
                        </option>
                      ))
                    )}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Certification Level</label>
                  <select
                    value={formData.certificationLevel}
                    onChange={(e) => setFormData({ ...formData, certificationLevel: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-medium focus:outline-none focus:ring-1 focus:ring-[#F47716]"
                  >
                    <option value="Professional Level">Professional Level</option>
                    <option value="Foundation Level">Foundation Level</option>
                    <option value="Expert Level">Expert Level</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Amount *</label>
                  <input
                    type="number"
                    required
                    value={formData.amount}
                    onChange={(e) => setFormData({ ...formData, amount: Number(e.target.value) })}
                    className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-bold font-mono focus:outline-none focus:ring-1 focus:ring-[#F47716]"
                  />
                </div>
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Currency</label>
                  <select
                    value={formData.currency}
                    onChange={(e) => setFormData({ ...formData, currency: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-bold focus:outline-none focus:ring-1 focus:ring-[#F47716]"
                  >
                    <option value="INR">INR (₹)</option>
                    <option value="USD">USD ($)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Payment Status</label>
                  <select
                    value={formData.paymentStatus}
                    onChange={(e) => setFormData({ ...formData, paymentStatus: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-bold focus:outline-none focus:ring-1 focus:ring-[#F47716]"
                  >
                    <option value="success">Successful</option>
                    <option value="pending">Pending</option>
                    <option value="failed">Failed</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Razorpay Order ID</label>
                  <input
                    type="text"
                    value={formData.razorpayOrderId}
                    onChange={(e) => setFormData({ ...formData, razorpayOrderId: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-mono text-[11px] focus:outline-none focus:ring-1 focus:ring-[#F47716]"
                  />
                </div>
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Razorpay Payment ID</label>
                  <input
                    type="text"
                    value={formData.razorpayPaymentId}
                    onChange={(e) => setFormData({ ...formData, razorpayPaymentId: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-mono text-[11px] focus:outline-none focus:ring-1 focus:ring-[#F47716]"
                  />
                </div>
              </div>

              <div className="pt-2 flex items-center justify-end space-x-2">
                <button
                  type="button"
                  onClick={() => setIsAddOpen(false)}
                  className="px-4 py-2 border border-gray-300 text-gray-700 font-bold rounded-xl hover:bg-gray-100 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 bg-[#F47716] hover:bg-[#DC660E] text-white font-bold rounded-xl shadow-md transition-all disabled:opacity-50"
                >
                  {saving ? 'Recording...' : 'Record Payment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* EDIT PAYMENT MODAL                                       */}
      {/* ======================================================== */}
      {editingPayment && (
        <div className="fixed inset-0 z-[10000] bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl max-w-lg w-full shadow-2xl border border-slate-200 overflow-hidden transform animate-in zoom-in-95 duration-150">
            <div className="bg-[#10264B] px-6 py-5 text-white flex items-center justify-between border-b border-slate-800">
              <div className="flex items-center space-x-3">
                <div className="w-10 h-10 rounded-xl bg-blue-500/20 border border-blue-500/40 flex items-center justify-center text-blue-400">
                  <Edit2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-black text-white leading-tight">Edit Payment Record</h3>
                  <p className="text-xs text-slate-300">
                    Modifying {editingPayment.razorpayPaymentId || editingPayment.paymentId}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingPayment(null)}
                className="w-8 h-8 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 flex items-center justify-center transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="p-6 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Candidate Name</label>
                  <input
                    type="text"
                    required
                    value={formData.candidateName}
                    onChange={(e) => setFormData({ ...formData, candidateName: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-medium focus:outline-none focus:ring-1 focus:ring-[#F47716]"
                  />
                </div>
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Candidate Email</label>
                  <input
                    type="email"
                    required
                    value={formData.candidateEmail}
                    onChange={(e) => setFormData({ ...formData, candidateEmail: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-medium focus:outline-none focus:ring-1 focus:ring-[#F47716]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Amount</label>
                  <input
                    type="number"
                    required
                    value={formData.amount}
                    onChange={(e) => setFormData({ ...formData, amount: Number(e.target.value) })}
                    className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-bold font-mono focus:outline-none focus:ring-1 focus:ring-[#F47716]"
                  />
                </div>
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Currency</label>
                  <select
                    value={formData.currency}
                    onChange={(e) => setFormData({ ...formData, currency: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-bold focus:outline-none focus:ring-1 focus:ring-[#F47716]"
                  >
                    <option value="INR">INR (₹)</option>
                    <option value="USD">USD ($)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Status</label>
                  <select
                    value={formData.paymentStatus}
                    onChange={(e) => setFormData({ ...formData, paymentStatus: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-bold focus:outline-none focus:ring-1 focus:ring-[#F47716]"
                  >
                    <option value="success">Successful</option>
                    <option value="pending">Pending</option>
                    <option value="failed">Failed</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Razorpay Order ID</label>
                  <input
                    type="text"
                    value={formData.razorpayOrderId}
                    onChange={(e) => setFormData({ ...formData, razorpayOrderId: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-mono text-[11px] focus:outline-none focus:ring-1 focus:ring-[#F47716]"
                  />
                </div>
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Razorpay Payment ID</label>
                  <input
                    type="text"
                    value={formData.razorpayPaymentId}
                    onChange={(e) => setFormData({ ...formData, razorpayPaymentId: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-mono text-[11px] focus:outline-none focus:ring-1 focus:ring-[#F47716]"
                  />
                </div>
              </div>

              <div className="pt-2 flex items-center justify-end space-x-2">
                <button
                  type="button"
                  onClick={() => setEditingPayment(null)}
                  className="px-4 py-2 border border-gray-300 text-gray-700 font-bold rounded-xl hover:bg-gray-100 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl shadow-md transition-all disabled:opacity-50"
                >
                  {saving ? 'Saving...' : 'Update Payment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* VIEW PAYMENT AUDIT DETAILS MODAL                         */}
      {/* ======================================================== */}
      {viewingPayment && (
        <div className="fixed inset-0 z-[10000] bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl max-w-lg w-full shadow-2xl border border-slate-200 overflow-hidden transform animate-in zoom-in-95 duration-150">
            <div className="bg-[#10264B] px-6 py-5 text-white flex items-center justify-between border-b border-slate-800">
              <div className="flex items-center space-x-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-emerald-400">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-black text-white leading-tight">Payment Audit & Registry</h3>
                  <p className="text-xs text-slate-300">
                    {viewingPayment.razorpayPaymentId || viewingPayment.paymentId}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setViewingPayment(null)}
                className="w-8 h-8 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 flex items-center justify-center transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3 bg-slate-50 p-4 rounded-2xl border border-slate-200">
                <div>
                  <span className="text-[10px] text-gray-400 font-bold uppercase block">Candidate</span>
                  <strong className="text-sm text-[#10264B] block">{viewingPayment.candidateName}</strong>
                  <span className="text-gray-500 font-mono text-[11px]">{viewingPayment.candidateEmail}</span>
                </div>
                <div>
                  <span className="text-[10px] text-gray-400 font-bold uppercase block">Amount Paid</span>
                  <strong className="text-base font-black text-[#F47716] block">
                    {(viewingPayment.currency || 'INR').toUpperCase() === 'INR' ? '₹' : '$'}{' '}
                    {(viewingPayment.amount || 0).toLocaleString()} {viewingPayment.currency || 'INR'}
                  </strong>
                  <span className="text-emerald-700 font-bold text-[10px]">
                    Status: {viewingPayment.paymentStatus || viewingPayment.status}
                  </span>
                </div>
              </div>

              <div className="space-y-2 border-t pt-3">
                <div className="flex justify-between py-1 border-b border-gray-100">
                  <span className="text-gray-500 font-medium">Certification:</span>
                  <span className="font-bold text-[#10264B]">{viewingPayment.certificationName}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-gray-100">
                  <span className="text-gray-500 font-medium">Credential Level:</span>
                  <span className="font-semibold text-slate-700">{viewingPayment.certificationLevel || 'Professional Level'}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-gray-100">
                  <span className="text-gray-500 font-medium">Country / Jurisdiction:</span>
                  <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
                    <CountryFlag country={viewingPayment.country || 'India'} />
                    <span>{viewingPayment.country || 'India'}</span>
                  </span>
                </div>
                <div className="flex justify-between py-1 border-b border-gray-100 font-mono text-[11px]">
                  <span className="text-gray-500 font-medium font-sans">Razorpay Order ID:</span>
                  <span className="text-slate-800 font-bold">{viewingPayment.razorpayOrderId || '—'}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-gray-100 font-mono text-[11px]">
                  <span className="text-gray-500 font-medium font-sans">Razorpay Payment ID:</span>
                  <span className="text-slate-800 font-bold">{viewingPayment.razorpayPaymentId || '—'}</span>
                </div>
                <div className="flex justify-between py-1">
                  <span className="text-gray-500 font-medium">Transaction Date:</span>
                  <span className="font-semibold text-slate-700">
                    {viewingPayment.paidAt || viewingPayment.createdAt
                      ? new Date(viewingPayment.paidAt || viewingPayment.createdAt).toLocaleString()
                      : '—'}
                  </span>
                </div>
              </div>

              <div className="pt-2 flex justify-end">
                <button
                  type="button"
                  onClick={() => setViewingPayment(null)}
                  className="px-5 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold rounded-xl transition-colors cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Permanent Delete Confirmation Modal */}
      {confirmDeletePayment && createPortal(
        <div className="fixed inset-0 z-[9999] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-start space-x-3">
              <div className="w-10 h-10 rounded-xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center flex-shrink-0">
                <AlertCircle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-black text-[#0A1D37]">Delete Payment Record</h3>
                <p className="text-xs text-slate-600 mt-1">
                  Permanently delete payment record{' '}
                  <strong>
                    {confirmDeletePayment.razorpayPaymentId || confirmDeletePayment.paymentId || confirmDeletePayment.id}
                  </strong>{' '}
                  for <strong>{confirmDeletePayment.candidateName || 'Candidate'}</strong>? This cannot be undone.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={deletingPayment}
                onClick={() => setConfirmDeletePayment(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-slate-700 font-bold text-xs hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingPayment}
                onClick={handleConfirmDeletePayment}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {deletingPayment && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{deletingPayment ? 'Deleting...' : 'Delete Permanently'}</span>
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};
