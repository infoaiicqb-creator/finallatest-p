import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../services/api';
import { CountryFlag } from '../../components/CountryFlag';
import { useFirestoreRealtimeSync } from '../../hooks/useFirestoreRealtimeSync';
import { getAdminCache, setAdminCache } from '../../utils/adminDataCache';
import {
  Users,
  Award,
  CalendarCheck,
  FileCheck2,
  TrendingUp,
  CreditCard,
  CheckCircle2,
  Loader2,
  Clock,
  ShieldCheck,
  Building2,
  Briefcase,
  Share2,
  Globe2,
  AlertTriangle,
  ArrowUpRight,
  Shield,
  HelpCircle,
  RefreshCw,
  Calendar,
  Filter,
  BarChart3,
  PieChart,
  Search,
  X,
} from 'lucide-react';

export const AdminDashboard: React.FC = () => {
  const navigate = useNavigate();
  const initialDashboardCache = getAdminCache<any>('admin_dashboard:all::');
  const [stats, setStats] = useState<any>(() => initialDashboardCache);
  const [loading, setLoading] = useState(() => !initialDashboardCache);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastRefreshed, setLastRefreshed] = useState<Date>(new Date());
  const [dateFilter, setDateFilter] = useState<string>('all');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');

  useEffect(() => {
    const cacheKey = `admin_dashboard:${dateFilter}:${startDate}:${endDate}`;
    const cached = getAdminCache<any>(cacheKey);
    if (cached) {
      setStats(cached);
      setLoading(false);
    }
    loadDashboard(Boolean(cached));
  }, [dateFilter, startDate, endDate]);

  const loadDashboard = async (silent = true) => {
    const cacheKey = `admin_dashboard:${dateFilter}:${startDate}:${endDate}`;
    const existingCached = getAdminCache<any>(cacheKey);
    try {
      if (!silent && !stats && !existingCached) setLoading(true);
      else setIsRefreshing(true);
      setLoadError(null);

      const params: Record<string, string> = { dateFilter };
      if (dateFilter === 'custom') {
        if (startDate) params.startDate = startDate;
        if (endDate) params.endDate = endDate;
      }

      const res = await api.getAdminDashboard(params);
      if (res && res.success && res.stats) {
        setStats(res.stats);
        setAdminCache(cacheKey, res.stats);
        setLastRefreshed(new Date());
      } else if (!stats && !existingCached) {
        setStats(null);
        setLoadError(res?.message || 'Failed to load dashboard metrics from Firebase.');
      }
    } catch (err: any) {
      console.error('Failed to load admin stats:', err);
      if (!stats && !existingCached) {
        setStats(null);
        setLoadError(err?.message || 'Failed to load dashboard metrics from Firebase.');
      }
    } finally {
      setLoading(false);
      setIsRefreshing(false);
    }
  };

  useFirestoreRealtimeSync(
    ['candidates', 'users', 'certifications', 'payments', 'certificates', 'examAttempts', 'examEnrollments'],
    () => loadDashboard(true),
    [dateFilter, startDate, endDate]
  );

  // Real Enterprise Metrics from Backend Firestore/Database Collections
  const totalCandidates = stats?.totalCandidates ?? 0;
  const totalRegistrations = stats?.totalRegistrations ?? 0;
  const totalPaidCandidates = stats?.totalPaidCandidates ?? 0;
  const successfulPaymentsCount = stats?.successfulPaymentsCount ?? totalPaidCandidates;
  const failedPaymentsCount = stats?.failedPaymentsCount ?? 0;
  const pendingPayments = stats?.pendingPayments ?? 0;
  const activeEnrollments = stats?.activeEnrollments ?? 0;
  const upcomingExams = stats?.upcomingExams ?? 0;
  const paymentConversion = stats?.paymentConversion ?? (totalCandidates > 0 ? Math.round((totalPaidCandidates / totalCandidates) * 100) : 0);

  const totalExams = stats?.totalExams ?? 0;
  const activeExams = stats?.activeExams ?? 0;
  const completedExams = stats?.completedExams ?? Math.max(0, totalExams - activeExams);

  const passedCandidates = stats?.passedCandidates ?? 0;
  const failedCandidates = stats?.failedCandidates ?? 0;
  const passRate = stats?.passRate ?? (passedCandidates + failedCandidates > 0 ? Math.round((passedCandidates / (passedCandidates + failedCandidates)) * 100) : 0);
  const retakeRate = stats?.retakeRate ?? Math.max(0, 100 - passRate);

  const certificatesIssued = stats?.certificatesIssued ?? 0;
  const certificatesPending = stats?.certificatesPending ?? Math.max(0, passedCandidates - certificatesIssued);

  const totalCertifications = stats?.totalCertifications ?? 0;
  const activeCertifications = stats?.activeCertifications ?? 0;
  const totalVerifications = stats?.totalVerifications ?? 0;

  const totalRevenue = stats?.totalRevenue ?? 0;
  const monthlyRevenue = stats?.monthlyRevenue ?? 0;

  // Real Country Breakdown (Zero Mock Data)
  const countryRegistrations: Array<{ country: string; flag: string; count: number; percent: number }> =
    stats?.countryRegistrations || [];

  // Real Domain Breakdown (Zero Mock Data)
  const domainBreakdown: Array<{ name: string; count: number; percentage: number; color: string }> =
    stats?.domainBreakdown || [];

  // Real 6-Month Trajectory (Zero Mock Data)
  const trajectory: Array<{ month: string; candidateCount: number; revenue: number }> =
    stats?.trajectory || [];

  const maxTrajectoryRevenue = Math.max(...trajectory.map((t) => t.revenue || 0), 1000);

  const formatRevenue = (amount: number) => {
    if (!amount || amount === 0) return '₹0';
    if (amount >= 10000000) {
      return `₹${(amount / 10000000).toFixed(2)} Cr`;
    }
    if (amount >= 100000) {
      return `₹${(amount / 100000).toFixed(2)}L`;
    }
    return `₹${amount.toLocaleString('en-IN')}`;
  };

  const verificationUptime = stats?.verificationUptime || '100%';
  const recentActivity = stats?.recentActivity || [];

  return (
    <div className="space-y-6">
      {loadError && (
        <div className="bg-rose-50 border border-rose-200 text-rose-700 px-4 py-3 rounded-xl text-xs font-bold flex items-center justify-between gap-3">
          <div className="flex items-center space-x-2">
            <AlertTriangle className="w-4 h-4 text-rose-500 flex-shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => loadDashboard(false)}
            className="px-3 py-1 rounded-lg bg-rose-600 text-white hover:bg-rose-700 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}
      {/* Header & Date Range Filter Toolbar */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div>
          <div className="flex items-center space-x-2.5">
            <h1 className="text-xl sm:text-2xl font-black text-[#10264B]">
              Super Admin Executive Dashboard
            </h1>
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-[#10264B]/10 text-[#10264B]">
              Real-Time Live Registry
            </span>
          </div>
          <p className="text-xs text-gray-500 mt-0.5">
            100% dynamic metrics from Firebase Firestore and verified transactions. Zero mock data.
          </p>
        </div>

        {/* Date Filter & Refresh Controls */}
        <div className="flex flex-wrap items-center gap-2.5 self-start xl:self-auto">
          {/* Quick Date Filters */}
          <div className="flex items-center bg-white border border-gray-200 rounded-xl p-1 shadow-sm text-xs font-semibold">
            <div className="flex items-center px-2 text-gray-400">
              <Calendar className="w-3.5 h-3.5 mr-1 text-[#F47716]" />
              <span className="hidden sm:inline text-[11px]">Period:</span>
            </div>
            <select
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className="bg-transparent text-gray-700 font-bold focus:outline-hidden text-xs py-1 px-1 cursor-pointer"
            >
              <option value="all">All Time</option>
              <option value="today">Today</option>
              <option value="last7days">Last 7 Days</option>
              <option value="last30days">Last 30 Days</option>
              <option value="thismonth">This Month</option>
              <option value="lastmonth">Last Month</option>
              <option value="thisyear">This Year</option>
              <option value="custom">Custom Date Range</option>
            </select>
          </div>

          {/* Custom Date Inputs if custom selected */}
          {dateFilter === 'custom' && (
            <div className="flex items-center gap-1.5 bg-white border border-gray-200 rounded-xl p-1 shadow-sm text-xs">
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="px-2 py-1 text-xs border border-gray-200 rounded-lg text-gray-700 focus:outline-hidden"
              />
              <span className="text-gray-400 text-xs">to</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="px-2 py-1 text-xs border border-gray-200 rounded-lg text-gray-700 focus:outline-hidden"
              />
            </div>
          )}

          <button
            onClick={() => loadDashboard(false)}
            disabled={loading || isRefreshing}
            className="p-2 bg-white border border-gray-200 hover:border-gray-300 rounded-xl text-gray-600 hover:text-[#10264B] shadow-sm cursor-pointer transition-all"
            title="Refresh Live Data"
          >
            <RefreshCw className={`w-4 h-4 ${loading || isRefreshing ? 'animate-spin text-[#F47716]' : ''}`} />
          </button>
        </div>
      </div>

      {/* Row 1: 4 Primary Executive KPIs (100% Real Database Metrics, Pastel Theme & Clickable) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Candidates */}
        <div
          onClick={() => navigate('/admin/candidates')}
          className="bg-gradient-to-br from-[#FFF3E6] to-[#FFECD9] rounded-2xl border border-[#FDE2C8] p-5 shadow-sm flex items-center space-x-3.5 cursor-pointer hover:border-[#F47716] transition-all group select-none"
          title="Click to view Candidate Management page"
        >
          <div className="w-12 h-12 rounded-xl bg-white/90 border border-[#FDE2C8] text-[#F47716] group-hover:bg-[#F47716] group-hover:text-white flex items-center justify-center transition-all shadow-sm flex-shrink-0">
            <Users className="w-6 h-6" />
          </div>
          <div>
            <span className="text-[11px] text-[#0A1F3D] font-bold block">Registered Candidates</span>
            <span className="text-2xl sm:text-3xl font-black text-[#0A1F3D] block leading-tight mt-0.5">
              {totalCandidates.toLocaleString('en-IN')}
            </span>
          </div>
        </div>

        {/* Real Revenue */}
        <div
          onClick={() => navigate('/admin/finance')}
          className="bg-gradient-to-br from-[#EAFBF0] to-[#DFF7E8] rounded-2xl border border-[#CEF2DB] p-5 shadow-sm flex items-center space-x-3.5 cursor-pointer hover:border-[#16A34A] transition-all group select-none"
          title="Click to view Finance & Payments page"
        >
          <div className="w-12 h-12 rounded-xl bg-white/90 border border-[#CEF2DB] text-[#16A34A] group-hover:bg-[#16A34A] group-hover:text-white flex items-center justify-center shadow-sm transition-all flex-shrink-0">
            <CreditCard className="w-6 h-6" />
          </div>
          <div>
            <span className="text-[11px] text-[#0A1F3D] font-bold block">Total Platform Revenue</span>
            <span className="text-2xl sm:text-3xl font-black text-[#0A1F3D] block leading-tight mt-0.5">
              {formatRevenue(totalRevenue)}
            </span>
          </div>
        </div>

        {/* Real Examinations */}
        <div
          onClick={() => navigate('/admin/examinations')}
          className="bg-gradient-to-br from-[#EAF4FF] to-[#E0EEFF] rounded-2xl border border-[#D4E7FC] p-5 shadow-sm flex items-center space-x-3.5 cursor-pointer hover:border-[#2563EB] transition-all group select-none"
          title="Click to view Examinations page"
        >
          <div className="w-12 h-12 rounded-xl bg-white/90 border border-[#D4E7FC] text-[#2563EB] group-hover:bg-[#2563EB] group-hover:text-white flex items-center justify-center shadow-sm transition-all flex-shrink-0">
            <CalendarCheck className="w-6 h-6" />
          </div>
          <div>
            <span className="text-[11px] text-[#0A1F3D] font-bold block">Total Examinations</span>
            <span className="text-2xl sm:text-3xl font-black text-[#0A1F3D] block leading-tight mt-0.5">
              {totalExams.toLocaleString('en-IN')}
            </span>
          </div>
        </div>

        {/* Real Verified Certificates */}
        <div
          onClick={() => navigate('/admin/certificates')}
          className="bg-gradient-to-br from-[#F3EEFF] to-[#ECE4FF] rounded-2xl border border-[#E4DAFC] p-5 shadow-sm flex items-center space-x-3.5 cursor-pointer hover:border-[#7C3AED] transition-all group select-none"
          title="Click to view Certificates Registry page"
        >
          <div className="w-12 h-12 rounded-xl bg-white/90 border border-[#E4DAFC] text-[#7C3AED] group-hover:bg-[#7C3AED] group-hover:text-white flex items-center justify-center shadow-sm transition-all flex-shrink-0">
            <FileCheck2 className="w-6 h-6" />
          </div>
          <div>
            <span className="text-[11px] text-[#0A1F3D] font-bold block">Verified Certificates Issued</span>
            <span className="text-2xl sm:text-3xl font-black text-[#0A1F3D] block leading-tight mt-0.5">
              {certificatesIssued.toLocaleString('en-IN')}
            </span>
          </div>
        </div>
      </div>

      {/* Row 2: Secondary Metric Strip (Centered, Bold Numbers & Clickable) */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        <div
          onClick={() => navigate('/admin/finance')}
          className="bg-white rounded-xl p-4 border border-gray-200 shadow-sm flex flex-col items-center justify-center text-center cursor-pointer hover:border-emerald-400 hover:shadow-sm transition-all group select-none"
          title="Click to view Paid Candidates in Finance"
        >
          <span className="text-xl sm:text-2xl font-black text-emerald-700 font-mono block group-hover:scale-105 transition-transform">
            {totalPaidCandidates.toLocaleString('en-IN')}
          </span>
          <span className="text-xs font-bold text-gray-600 block mt-1 uppercase tracking-wider group-hover:text-emerald-700 transition-colors">
            Paid Candidates
          </span>
        </div>

        <div
          onClick={() => navigate('/admin/finance')}
          className="bg-white rounded-xl p-4 border border-gray-200 shadow-sm flex flex-col items-center justify-center text-center cursor-pointer hover:border-amber-400 hover:shadow-sm transition-all group select-none"
          title="Click to view Pending Payments in Finance"
        >
          <span className="text-xl sm:text-2xl font-black text-amber-600 font-mono block group-hover:scale-105 transition-transform">
            {pendingPayments.toLocaleString('en-IN')}
          </span>
          <span className="text-xs font-bold text-gray-600 block mt-1 uppercase tracking-wider group-hover:text-amber-700 transition-colors">
            Pending Payments
          </span>
        </div>

        <div
          onClick={() => navigate('/admin/examinations')}
          className="bg-white rounded-xl p-4 border border-gray-200 shadow-sm flex flex-col items-center justify-center text-center cursor-pointer hover:border-emerald-400 hover:shadow-sm transition-all group select-none"
          title="Click to view Passed Candidates in Examinations"
        >
          <span className="text-xl sm:text-2xl font-black text-emerald-600 font-mono block group-hover:scale-105 transition-transform">
            {passedCandidates.toLocaleString('en-IN')}
          </span>
          <span className="text-xs font-bold text-gray-600 block mt-1 uppercase tracking-wider group-hover:text-emerald-700 transition-colors">
            Passed (Honors)
          </span>
        </div>

        <div
          onClick={() => navigate('/admin/certifications')}
          className="bg-white rounded-xl p-4 border border-gray-200 shadow-sm flex flex-col items-center justify-center text-center cursor-pointer hover:border-[#10264B] hover:shadow-sm transition-all group select-none"
          title="Click to view Certification Catalog"
        >
          <span className="text-xl sm:text-2xl font-black text-[#10264B] font-mono block group-hover:scale-105 transition-transform">
            {activeCertifications}
          </span>
          <span className="text-xs font-bold text-gray-600 block mt-1 uppercase tracking-wider group-hover:text-[#10264B] transition-colors">
            Active Certifications
          </span>
        </div>

        <div
          onClick={() => navigate('/admin/examinations')}
          className="bg-white rounded-xl p-4 border border-gray-200 shadow-sm flex flex-col items-center justify-center text-center cursor-pointer hover:border-blue-400 hover:shadow-sm transition-all group select-none"
          title="Click to view Completed Examinations"
        >
          <span className="text-xl sm:text-2xl font-black text-[#10264B] font-mono block group-hover:scale-105 transition-transform">
            {completedExams.toLocaleString('en-IN')}
          </span>
          <span className="text-xs font-bold text-gray-600 block mt-1 uppercase tracking-wider group-hover:text-blue-700 transition-colors">
            Completed Exams
          </span>
        </div>

        <div
          onClick={() => navigate('/admin/verification')}
          className="bg-white rounded-xl p-4 border border-gray-200 shadow-sm flex flex-col items-center justify-center text-center cursor-pointer hover:border-[#F47716] hover:shadow-sm transition-all group select-none"
          title="Click to view Certificate Verification Node"
        >
          <span className="text-xl sm:text-2xl font-black text-[#F47716] font-mono block group-hover:scale-105 transition-transform">
            {totalVerifications.toLocaleString('en-IN')}
          </span>
          <span className="text-xs font-bold text-gray-600 block mt-1 uppercase tracking-wider group-hover:text-[#F47716] transition-colors">
            Verifications
          </span>
        </div>
      </div>

      {/* Row 2B: Extended Real-Time Audit KPIs (Registrations, Payment Breakdown, Enrollments & Schedules) */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div
          onClick={() => navigate('/admin/examinations')}
          className="bg-white rounded-xl p-3.5 border border-gray-200 shadow-sm text-center cursor-pointer hover:border-[#10264B] transition-all"
        >
          <span className="text-lg font-black text-[#10264B] font-mono block">{totalRegistrations.toLocaleString('en-IN')}</span>
          <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">Total Registrations</span>
        </div>
        <div
          onClick={() => navigate('/admin/finance')}
          className="bg-white rounded-xl p-3.5 border border-gray-200 shadow-sm text-center cursor-pointer hover:border-emerald-400 transition-all"
        >
          <span className="text-lg font-black text-emerald-600 font-mono block">{successfulPaymentsCount.toLocaleString('en-IN')}</span>
          <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">Successful Payments</span>
        </div>
        <div
          onClick={() => navigate('/admin/finance')}
          className="bg-white rounded-xl p-3.5 border border-gray-200 shadow-sm text-center cursor-pointer hover:border-rose-400 transition-all"
        >
          <span className="text-lg font-black text-rose-600 font-mono block">{failedPaymentsCount.toLocaleString('en-IN')}</span>
          <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">Failed Payments</span>
        </div>
        <div
          onClick={() => navigate('/admin/examinations')}
          className="bg-white rounded-xl p-3.5 border border-gray-200 shadow-sm text-center cursor-pointer hover:border-blue-400 transition-all"
        >
          <span className="text-lg font-black text-blue-700 font-mono block">{activeEnrollments.toLocaleString('en-IN')}</span>
          <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">Active Enrollments</span>
        </div>
        <div
          onClick={() => navigate('/admin/examinations')}
          className="bg-white rounded-xl p-3.5 border border-gray-200 shadow-sm text-center cursor-pointer hover:border-[#F47716] transition-all"
        >
          <span className="text-lg font-black text-[#F47716] font-mono block">{upcomingExams.toLocaleString('en-IN')}</span>
          <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">Upcoming Exams</span>
        </div>
      </div>

      {/* Row 3: Visual Analytics Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Chart: Real Monthly Revenue & Candidate Registration Trajectory */}
        <div className="lg:col-span-7 bg-white rounded-2xl border border-gray-200 p-6 shadow-sm space-y-4">
          <div className="flex items-center justify-between border-b border-gray-100 pb-3">
            <div>
              <h3 className="font-bold text-sm text-[#10264B]">Candidate Registration & Revenue Trajectory</h3>
              <p className="text-[11px] text-gray-400">Monthly candidate volume and certification revenue trend</p>
            </div>
            <span className="text-xs font-mono font-bold text-[#F47716] bg-orange-50 px-2.5 py-1 rounded-lg border border-orange-200">
              {new Date().getFullYear()} Fiscal Year (Live)
            </span>
          </div>

          {trajectory.length === 0 ? (
            <div className="h-48 flex flex-col items-center justify-center text-xs text-gray-400 gap-1.5">
              <BarChart3 className="w-8 h-8 text-gray-300" />
              <span>No Activity Recorded in Selected Period</span>
            </div>
          ) : (
            <div className="h-48 flex items-end justify-between gap-4 pt-4 px-2">
              {trajectory.map((bar) => {
                const heightPercent = maxTrajectoryRevenue > 0 ? Math.max(6, Math.round((bar.revenue / maxTrajectoryRevenue) * 100)) : 6;
                return (
                  <div key={bar.month} className="flex-1 flex flex-col items-center gap-1.5 group cursor-pointer">
                    <span className="text-[10px] font-mono font-bold text-gray-500 group-hover:text-[#F47716] transition-colors">
                      {formatRevenue(bar.revenue)}
                    </span>
                    <div
                      className="w-full bg-gradient-to-t from-[#10264B] to-[#F47716] rounded-t-lg group-hover:brightness-110 transition-all shadow-sm"
                      style={{ height: `${heightPercent}%` }}
                      title={`${bar.candidateCount} candidates, ${formatRevenue(bar.revenue)}`}
                    ></div>
                    <span className="text-[11px] font-bold text-gray-700">{bar.month}</span>
                    <span className="text-[9px] text-gray-400 font-mono">+{bar.candidateCount} cand</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Chart: Real Enrollments by Domain & Certification */}
        <div className="lg:col-span-5 bg-white rounded-2xl border border-gray-200 p-6 shadow-sm space-y-4">
          <div className="flex items-center justify-between border-b border-gray-100 pb-3">
            <h3 className="font-bold text-sm text-[#10264B]">Enrollments by Certification</h3>
            <span className="text-xs font-bold text-[#F47716]">
              {(stats?.totalEnrollmentsCount !== undefined ? stats.totalEnrollmentsCount : 0).toLocaleString('en-IN')} Total
            </span>
          </div>

          {domainBreakdown.length === 0 ? (
            <div className="py-12 flex flex-col items-center justify-center text-xs text-gray-400 gap-2">
              <PieChart className="w-8 h-8 text-gray-300" />
              <span>No Certification Enrollments Found</span>
            </div>
          ) : (
            <div className="space-y-3.5 pt-1">
              {domainBreakdown.map((d) => (
                <div key={d.name} className="space-y-1">
                  <div className="flex justify-between text-xs font-semibold text-gray-700">
                    <span className="truncate pr-2">{d.name}</span>
                    <span className="font-mono font-bold text-[#10264B]">
                      {d.count} ({d.percentage}%)
                    </span>
                  </div>
                  <div className="w-full h-2 bg-gray-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full ${d.color || 'bg-[#F47716]'} rounded-full transition-all duration-500`}
                      style={{ width: `${Math.max(d.count > 0 ? 5 : 0, d.percentage)}%` }}
                    ></div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Row 4: Real International Country-Wise Registrations (Graphical View) */}
      <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
          <div className="flex items-center space-x-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#FFF3E6] border border-[#FDE2C4] flex items-center justify-center text-[#F47716]">
              <Globe2 className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-extrabold text-sm text-[#0A1F3D]">International Country-Wise Registrations</h3>
              <p className="text-[11px] text-slate-400 font-medium">Real-time candidate distribution across active jurisdictions</p>
            </div>
          </div>
          <span className="inline-flex items-center px-3 py-1 rounded-full bg-[#EAF4FF] border border-[#C7E0FF] text-[#0A1F3D] text-xs font-bold">
            {countryRegistrations.length} Active Jurisdictions
          </span>
        </div>

        {countryRegistrations.length === 0 ? (
          <div className="py-10 flex flex-col items-center justify-center text-xs text-slate-400 gap-2">
            <Globe2 className="w-8 h-8 text-slate-300" />
            <span>No country registration records found.</span>
          </div>
        ) : (
          (() => {
            const palette = ['#2563EB', '#F47716', '#16A34A', '#9333EA', '#0EA5E9', '#64748B'];
            const totalCountryRegistrations = countryRegistrations.reduce((sum, item) => sum + (Number(item.count) || 0), 0);
            const circ = 2 * Math.PI * 38;
            let offset = 0;

            return (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
                {/* Left: Country Share Donut Graph */}
                <div className="lg:col-span-4 flex flex-col sm:flex-row lg:flex-col items-center justify-center gap-4 p-4 rounded-2xl bg-gradient-to-br from-[#F8FAFC] to-[#EEF4FF]/60 border border-slate-200/80">
                  <div className="relative w-36 h-36 flex-shrink-0">
                    <svg viewBox="0 0 100 100" className="w-full h-full -rotate-90">
                      <circle cx="50" cy="50" r="38" fill="none" stroke="#E2E8F0" strokeWidth="14" />
                      {countryRegistrations.map((c, idx) => {
                        const pctVal = totalCountryRegistrations > 0
                          ? ((Number(c.count) || 0) / totalCountryRegistrations) * 100
                          : Number(c.percent) || 0;
                        const seg = (pctVal / 100) * circ;
                        const color = palette[idx % palette.length];
                        const el = (
                          <circle
                            key={c.country}
                            cx="50"
                            cy="50"
                            r="38"
                            fill="none"
                            stroke={color}
                            strokeWidth="14"
                            strokeDasharray={`${seg} ${Math.max(0, circ - seg)}`}
                            strokeDashoffset={-offset}
                            strokeLinecap="butt"
                          />
                        );
                        offset += seg;
                        return el;
                      })}
                    </svg>
                    <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
                      <span className="text-xl font-black text-[#0A1F3D] font-mono leading-tight">
                        {totalCountryRegistrations.toLocaleString('en-IN')}
                      </span>
                      <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider">Total</span>
                    </div>
                  </div>

                  {/* Donut Color Legend */}
                  <div className="w-full space-y-1.5 text-xs">
                    {countryRegistrations.slice(0, 6).map((c, idx) => (
                      <div key={c.country} className="flex items-center justify-between gap-2 px-1">
                        <span className="flex items-center gap-2 min-w-0 font-bold text-[#0A1F3D]">
                          <span
                            className="w-2.5 h-2.5 rounded-full flex-shrink-0"
                            style={{ backgroundColor: palette[idx % palette.length] }}
                          />
                          <CountryFlag country={c.country} />
                          <span className="truncate">{c.country}</span>
                        </span>
                        <span className="font-mono font-bold text-slate-700 whitespace-nowrap">
                          {c.count.toLocaleString('en-IN')} ({c.percent}%)
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Right: Horizontal Bar Graph by Country */}
                <div className="lg:col-span-8 space-y-3.5">
                  {countryRegistrations.map((c, idx) => {
                    const color = palette[idx % palette.length];
                    const barWidth = Math.max(c.count > 0 ? 4 : 0, Math.min(100, Number(c.percent) || 0));
                    return (
                      <div key={c.country} className="p-3.5 rounded-xl bg-slate-50/80 border border-slate-200/80 space-y-2 hover:border-slate-300 transition-colors">
                        <div className="flex items-center justify-between gap-3 text-xs">
                          <div className="flex items-center space-x-2.5 min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-full flex-shrink-0"
                              style={{ backgroundColor: color }}
                            />
                            <CountryFlag country={c.country} />
                            <span className="font-extrabold text-[#0A1F3D] truncate">{c.country}</span>
                          </div>
                          <div className="flex items-center gap-2.5 flex-shrink-0">
                            <span className="font-mono font-black text-sm text-[#0A1F3D]">
                              {c.count.toLocaleString('en-IN')}
                            </span>
                            <span
                              className="px-2.5 py-0.5 rounded-full text-[11px] font-bold text-white shadow-sm"
                              style={{ backgroundColor: color }}
                            >
                              {c.percent}% of total
                            </span>
                          </div>
                        </div>
                        <div className="w-full h-3 bg-slate-200/80 rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all duration-500"
                            style={{
                              width: `${barWidth}%`,
                              background: `linear-gradient(90deg, ${color}, #F47716)`,
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()
        )}
      </div>
    </div>
  );
};
