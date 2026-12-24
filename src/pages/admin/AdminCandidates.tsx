import React, { useState, useEffect } from 'react';
import { api } from '../../services/api';
import { CandidateProfile } from '../../types';
import { AdminPagination } from '../../components/AdminPagination';
import { useFirestoreRealtimeSync } from '../../hooks/useFirestoreRealtimeSync';
import {
  Users,
  Plus,
  Search,
  Eye,
  Edit3,
  Trash2,
  Power,
  CheckCircle2,
  X,
  Loader2,
  Award,
  CreditCard,
  ShieldOff,
  AlertTriangle,
  Monitor,
  Clock,
  ClipboardList,
  BookOpen,
  FileCheck2,
  XCircle,
} from 'lucide-react';

export const AdminCandidates: React.FC = () => {
  const [candidates, setCandidates] = useState<CandidateProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedStatus, setSelectedStatus] = useState('All');
  const [selectedDomain, setSelectedDomain] = useState('All Domains');
  const [reEnrollFilter, setReEnrollFilter] = useState<'all' | 'failed_max' | 're_enrolled'>('all');
  const [activeCandidateDetail, setActiveCandidateDetail] = useState<any>(null);
  const [detailTab, setDetailTab] = useState<'overview' | 'exams' | 'payments' | 'enrollments'>('overview');
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  // CRUD & Confirmation Modals State
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingCandidate, setEditingCandidate] = useState<any>(null);
  const [confirmDeleteTarget, setConfirmDeleteTarget] = useState<{ candidateId: string; fullName: string; email?: string } | null>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  const showToast = (message: string, type: 'success' | 'error' = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3500);
  };

  const [formData, setFormData] = useState({
    fullName: '',
    email: '',
    phoneNumber: '',
    country: 'India',
    domain: 'Technology & IT',
    status: 'Active',
    rewardPoints: 100,
  });

  useEffect(() => {
    setCurrentPage(1);
    loadCandidates();
  }, [searchTerm, selectedStatus, selectedDomain, reEnrollFilter]);

  const loadCandidates = async () => {
    try {
      setLoading(true);
      setLoadError(null);
      const res = await api.getAdminCandidates({
        search: searchTerm || undefined,
        status: selectedStatus !== 'All' ? selectedStatus : undefined,
        domain: selectedDomain !== 'All Domains' ? selectedDomain : undefined,
        reEnrollFilter: reEnrollFilter !== 'all' ? reEnrollFilter : undefined,
      });
      if (res.success && Array.isArray(res.candidates)) {
        setCandidates(res.candidates);
      } else {
        setCandidates([]);
        const errMsg = res.message || 'Failed to load candidates from Firebase';
        setLoadError(errMsg);
        showToast(errMsg, 'error');
      }
    } catch (err: any) {
      console.error('Failed to load candidates:', err);
      setCandidates([]);
      const errMsg = err.message || 'Failed to load candidates from Firebase';
      setLoadError(errMsg);
      showToast(errMsg, 'error');
    } finally {
      setLoading(false);
    }
  };

  useFirestoreRealtimeSync(['candidates', 'users', 'deletedAccounts', 'payments', 'examAttempts', 'certificates'], () => {
    loadCandidates();
  }, [searchTerm, selectedStatus, selectedDomain, reEnrollFilter]);

  const handleOpenAdd = () => {
    setFormData({
      fullName: '',
      email: '',
      phoneNumber: '',
      country: '',
      domain: 'Technology & IT',
      status: 'Active',
      rewardPoints: 0,
    });
    setShowAddModal(true);
  };

  const handleOpenEdit = (cand: any) => {
    setEditingCandidate(cand);
    setFormData({
      fullName: cand.fullName || '',
      email: cand.email || '',
      phoneNumber: cand.phoneNumber || '',
      country: cand.country || '',
      domain: cand.domain || '',
      status: cand.status || 'Active',
      rewardPoints: cand.rewardPoints ?? 0,
    });
  };

  const handleSaveAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (actionLoading) return;
    try {
      setActionLoading(true);
      const res = await api.createAdminCandidate(formData);
      if (res.success) {
        setShowAddModal(false);
        await loadCandidates();
        showToast('Candidate added successfully!');
      } else {
        showToast(res.message || 'Failed to create candidate', 'error');
      }
    } catch (err: any) {
      showToast(err.message || 'Failed to create candidate', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCandidate || actionLoading) return;
    try {
      setActionLoading(true);
      const res = await api.updateAdminCandidate(editingCandidate.candidateId || editingCandidate.id, formData);
      if (res.success) {
        setEditingCandidate(null);
        await loadCandidates();
        showToast('Candidate updated successfully!');
      } else {
        showToast(res.message || 'Failed to update candidate', 'error');
      }
    } catch (err: any) {
      showToast(err.message || 'Failed to update candidate', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  const handleConfirmDeleteCandidate = async () => {
    if (!confirmDeleteTarget || actionLoading) return;
    const target = confirmDeleteTarget;
    try {
      setActionLoading(true);
      const res = await api.deleteAdminCandidate(target.candidateId);
      if (res && res.success === false) {
        showToast(res.message || 'Failed to delete candidate', 'error');
        return;
      }
      setConfirmDeleteTarget(null);
      setActiveCandidateDetail(null);
      setCandidates((prev) =>
        prev.filter(
          (c) => c.uid !== target.candidateId && c.id !== target.candidateId && c.candidateId !== target.candidateId
        )
      );
      showToast(`Candidate ${target.fullName || target.candidateId} deleted and sessions revoked.`);
      await loadCandidates();
    } catch (err: any) {
      showToast(err.message || 'Failed to delete candidate', 'error');
      await loadCandidates();
    } finally {
      setActionLoading(false);
    }
  };

  const handleToggleAccountStatus = async (cand: any) => {
    const id = cand.candidateId || cand.uid || cand.id;
    const current = String(cand.accountStatus || cand.status || 'Active').toLowerCase();
    try {
      setActionLoading(true);
      if (current === 'active') {
        await api.deactivateAdminCandidate(id);
        showToast(`Deactivated ${cand.fullName} and logged out all devices.`);
      } else {
        await api.activateAdminCandidate(id);
        showToast(`Reactivated ${cand.fullName}.`);
      }
      await loadCandidates();
      if (activeCandidateDetail?.candidate?.candidateId === cand.candidateId) {
        handleViewCandidate(id);
      }
    } catch (err: any) {
      showToast(err.message || 'Failed to update account status', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  const handleRevokeSessions = async (cand: any) => {
    const id = cand.candidateId || cand.uid || cand.id;
    try {
      setActionLoading(true);
      await api.revokeCandidateSessions(id);
      showToast(`Revoked all active login sessions for ${cand.fullName}.`);
      await loadCandidates();
      if (activeCandidateDetail?.candidate?.candidateId === cand.candidateId) {
        handleViewCandidate(id);
      }
    } catch (err: any) {
      showToast(err.message || 'Failed to revoke sessions', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  const handleViewCandidate = async (candidateId: string) => {
    try {
      setLoadingDetail(true);
      setDetailTab('overview');
      const res = await api.getAdminCandidateDetails(candidateId);
      if (res.success) {
        setActiveCandidateDetail(res);
      }
    } catch (err: any) {
      showToast('Failed to load candidate details.', 'error');
    } finally {
      setLoadingDetail(false);
    }
  };

  const displayCandidates = candidates;
  const totalPages = Math.max(1, Math.ceil(displayCandidates.length / pageSize));
  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  const isCandidatePaid = (c: any) =>
    Number(c?.paidPaymentsCount || 0) > 0 ||
    Number(c?.activeEnrollmentsCount || 0) > 0 ||
    /^paid\b/i.test(String(c?.paymentStatusSummary || '').trim());

  const paidEnrollmentsCount = candidates.filter(isCandidatePaid).length;
  const unpaidEnrollmentsCount = candidates.filter((c: any) => !isCandidatePaid(c)).length;
  const inProgressExamsCount = candidates.filter(
    (c: any) =>
      Number(c.activeEnrollmentsCount || 0) > 0 &&
      !String(c.certificateEligibility || '').startsWith('Issued') &&
      String(c.certificateEligibility || '') !== 'Eligible'
  ).length;
  const certificateEligibleCount = candidates.filter(
    (c: any) =>
      String(c.certificateEligibility || '').startsWith('Issued') ||
      c.certificateEligibility === 'Eligible'
  ).length;

  const formatDateTime = (iso?: string | null) => {
    if (!iso) return 'Never';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  return (
    <div className="space-y-6">
      {toast && (
        <div
          className={`fixed bottom-6 right-6 z-[1000] px-5 py-3.5 rounded-2xl shadow-2xl border text-xs font-bold flex items-center space-x-2.5 animate-in slide-in-from-bottom duration-200 ${
            toast.type === 'success'
              ? 'bg-emerald-950 text-emerald-100 border-emerald-500/50 shadow-emerald-950/40'
              : 'bg-red-950 text-red-100 border-red-500/50 shadow-red-950/40'
          }`}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0" />
          ) : (
            <X className="w-4 h-4 text-red-400 flex-shrink-0" />
          )}
          <span>{toast.message}</span>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center space-x-2.5">
            <div className="w-9 h-9 rounded-xl bg-orange-50 border border-orange-200 text-[#F47716] flex items-center justify-center flex-shrink-0">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-black text-[#0A1D37]">Live Candidate Roster</h1>
              <p className="text-xs text-slate-500 mt-0.5">
                Monitor exam attempts, enrollments, payments, certificate eligibility, and active login sessions.
              </p>
            </div>
          </div>
        </div>
        <button
          onClick={handleOpenAdd}
          className="px-4 py-2.5 bg-[#F47716] hover:bg-[#DC660E] text-white font-bold text-xs rounded-xl shadow-sm transition-all flex items-center space-x-1.5 self-start sm:self-auto cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Add Candidate</span>
        </button>
      </div>

      {/* 5 Pastel KPI Cards (100% Real Computed Totals) */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-3.5">
        <div className="rounded-2xl p-4 bg-gradient-to-br from-[#FFF3E6] to-[#FFECD9] border border-[#FDE2C8] flex items-center space-x-3">
          <div className="w-10 h-10 rounded-xl bg-white/90 text-[#F47716] border border-[#FDE2C8] flex items-center justify-center flex-shrink-0 shadow-sm">
            <Users className="w-5 h-5" />
          </div>
          <div>
            <div className="text-xl font-black text-[#0A1F3D] leading-tight">
              {loading && candidates.length === 0 ? '…' : candidates.length}
            </div>
            <div className="text-[11px] font-bold text-slate-700">Total Candidates</div>
          </div>
        </div>

        <div className="rounded-2xl p-4 bg-gradient-to-br from-[#EAFBF0] to-[#DFF7E8] border border-[#CEF2DB] flex items-center space-x-3">
          <div className="w-10 h-10 rounded-xl bg-white/90 text-[#16A34A] border border-[#CEF2DB] flex items-center justify-center flex-shrink-0 shadow-sm">
            <CheckCircle2 className="w-5 h-5" />
          </div>
          <div>
            <div className="text-xl font-black text-[#0A1F3D] leading-tight">
              {loading && candidates.length === 0 ? '…' : paidEnrollmentsCount}
            </div>
            <div className="text-[11px] font-bold text-slate-700">Paid Enrollments</div>
          </div>
        </div>

        <div className="rounded-2xl p-4 bg-gradient-to-br from-[#EAF4FF] to-[#E0EEFF] border border-[#D4E7FC] flex items-center space-x-3">
          <div className="w-10 h-10 rounded-xl bg-white/90 text-[#2563EB] border border-[#D4E7FC] flex items-center justify-center flex-shrink-0 shadow-sm">
            <ClipboardList className="w-5 h-5" />
          </div>
          <div>
            <div className="text-xl font-black text-[#0A1F3D] leading-tight">
              {loading && candidates.length === 0 ? '…' : unpaidEnrollmentsCount}
            </div>
            <div className="text-[11px] font-bold text-slate-700">Unpaid Enrollments</div>
          </div>
        </div>

        <div className="rounded-2xl p-4 bg-gradient-to-br from-[#F3EEFF] to-[#ECE4FF] border border-[#E4DAFC] flex items-center space-x-3">
          <div className="w-10 h-10 rounded-xl bg-white/90 text-[#7C3AED] border border-[#E4DAFC] flex items-center justify-center flex-shrink-0 shadow-sm">
            <Award className="w-5 h-5" />
          </div>
          <div>
            <div className="text-xl font-black text-[#0A1F3D] leading-tight">
              {loading && candidates.length === 0 ? '…' : inProgressExamsCount}
            </div>
            <div className="text-[11px] font-bold text-slate-700">In Progress (Exams)</div>
          </div>
        </div>

        <div className="rounded-2xl p-4 bg-gradient-to-br from-[#FEF7E6] to-[#FDF0D5] border border-[#FBE6B8] flex items-center space-x-3 col-span-2 md:col-span-1">
          <div className="w-10 h-10 rounded-xl bg-white/90 text-[#F47716] border border-[#FBE6B8] flex items-center justify-center flex-shrink-0 shadow-sm">
            <FileCheck2 className="w-5 h-5" />
          </div>
          <div>
            <div className="text-xl font-black text-[#0A1F3D] leading-tight">
              {loading && candidates.length === 0 ? '…' : certificateEligibleCount}
            </div>
            <div className="text-[11px] font-bold text-slate-700">Certificate Eligible</div>
          </div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-col sm:flex-row gap-3 text-xs">
        <select
          value={selectedDomain}
          onChange={(e) => setSelectedDomain(e.target.value)}
          className="px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl focus:outline-none text-[#0A1D37] font-bold shadow-sm cursor-pointer"
        >
          <option value="All Domains">All Domains</option>
          <option value="Software Testing & Quality Engineering">Software Testing &amp; Quality Engineering</option>
          <option value="Artificial Intelligence & Machine Learning">Artificial Intelligence &amp; Machine Learning</option>
          <option value="Playwright Automation Engineering">Playwright Automation Engineering</option>
          <option value="Data Science & Machine Learning">Data Science &amp; Machine Learning</option>
          <option value="Cybersecurity & Governance">Cybersecurity &amp; Governance</option>
          <option value="Technology & IT">Technology &amp; IT</option>
        </select>

        <select
          value={selectedStatus}
          onChange={(e) => setSelectedStatus(e.target.value)}
          className="px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl focus:outline-none text-[#0A1D37] font-bold shadow-sm cursor-pointer"
        >
          <option value="All">Status: All</option>
          <option value="Active">Active</option>
          <option value="Suspended">Suspended</option>
        </select>

        <select
          value={reEnrollFilter}
          onChange={(e) => setReEnrollFilter(e.target.value as any)}
          className="px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl focus:outline-none text-[#0A1D37] font-bold shadow-sm cursor-pointer"
        >
          <option value="all">Re-Enroll: All Candidates</option>
          <option value="failed_max">Failed 3/3 • Re-Enroll Required</option>
          <option value="re_enrolled">Re-Enrolled (Active / Completed)</option>
        </select>

        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search by Candidate ID (AIICQB-...), name or email..."
            className="w-full pl-9 pr-3.5 py-2.5 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#F47716]/25 focus:border-[#F47716] shadow-sm"
          />
        </div>
      </div>

      {/* Candidates List: Mobile/Tablet Cards (< lg) + Zero-Scroll Desktop Table (lg+) */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        {/* Mobile & Tablet Card View (Zero Horizontal Scroll) */}
        <div className="lg:hidden divide-y divide-slate-100">
          {displayCandidates.length === 0 ? (
            <div className="py-12 text-center text-gray-400 px-4">
              {loading ? (
                <Loader2 className="w-7 h-7 animate-spin mx-auto text-[#F47716]" />
              ) : loadError ? (
                <div className="space-y-2 text-rose-600">
                  <AlertTriangle className="w-8 h-8 mx-auto text-rose-500" />
                  <p className="font-bold text-sm">Failed to load candidates from database</p>
                  <p className="text-xs text-rose-500">{loadError}</p>
                  <button
                    type="button"
                    onClick={loadCandidates}
                    className="px-4 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-bold hover:bg-rose-700 cursor-pointer"
                  >
                    Retry
                  </button>
                </div>
              ) : (
                <>
                  <Users className="w-8 h-8 mx-auto text-gray-300 mb-2" />
                  <p className="font-semibold text-sm">No Candidate Records Found</p>
                </>
              )}
            </div>
          ) : (
            displayCandidates
              .slice((currentPage - 1) * pageSize, currentPage * pageSize)
              .map((c: any, idx: number) => {
                const acctSt = String(c.accountStatus || c.status || 'Active');
                const isActiveAcct = acctSt.toLowerCase() === 'active';
                const isPaidCand = isCandidatePaid(c);
                const isEligibleCand =
                  String(c.certificateEligibility || '').startsWith('Issued') ||
                  c.certificateEligibility === 'Eligible';
                return (
                  <div key={c.id || c.candidateId} className="p-4 space-y-2.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-slate-500">#{(currentPage - 1) * pageSize + idx + 1}</span>
                          <span className="inline-block px-2.5 py-0.5 rounded-full bg-[#E0ECFF] border border-[#BFDBFE] font-mono font-bold text-[#0A1F3D] text-[10.5px]">
                            {c.candidateId}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                              isActiveAcct
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-rose-50 text-rose-700 border-rose-200'
                            }`}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full ${isActiveAcct ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                            <span>{acctSt}</span>
                          </span>
                        </div>
                        <div className="font-extrabold text-[#0A1D37] text-sm mt-1">{c.fullName}</div>
                        <div className="text-slate-500 text-[11px] truncate">{c.email}</div>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border flex-shrink-0 ${
                          isEligibleCand
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : String(c.certificateEligibility || '').startsWith('Blocked')
                              ? 'bg-rose-50 text-rose-700 border-rose-200'
                              : isPaidCand
                                ? 'bg-sky-50 text-blue-700 border-sky-200'
                                : 'bg-slate-100 text-slate-600 border-slate-200'
                        }`}
                      >
                        {c.certificateEligibility || 'Unpaid'}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 bg-slate-50 rounded-xl p-2.5 text-[11px]">
                      <div>
                        <span className="text-slate-400 block text-[10px]">Attempts &amp; Result</span>
                        <span className="font-bold text-[#0A1D37]">
                          Total: {c.totalAttempts ?? 0} | Failed: <span className="text-rose-600">{c.failedAttempts ?? 0}</span>
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400 block text-[10px]">Payments &amp; Enrollments</span>
                        <span className={`font-bold ${isPaidCand ? 'text-emerald-700' : 'text-rose-600'}`}>
                          {c.paymentStatusSummary || 'Unpaid'} ({c.activeEnrollmentsCount ?? 0} active)
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <div className="text-[10.5px] text-slate-500 truncate">
                        {c.activeSession?.isActive ? c.activeSession.deviceInfo || 'Active Session' : 'Offline'} •{' '}
                        {formatDateTime(c.lastLoginAt)}
                      </div>
                      <div className="inline-flex items-center gap-1 flex-shrink-0">
                        <button
                          onClick={() => handleViewCandidate(c.candidateId || c.uid)}
                          className="w-7 h-7 rounded-lg border border-slate-200 bg-white text-slate-600 hover:text-[#0A1D37] inline-flex items-center justify-center cursor-pointer"
                          title="View History & Details"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => handleOpenEdit(c)}
                          className="w-7 h-7 rounded-lg border border-slate-200 bg-white text-blue-600 hover:bg-blue-50 inline-flex items-center justify-center cursor-pointer"
                          title="Edit Candidate"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => handleRevokeSessions(c)}
                          className="w-7 h-7 rounded-lg border border-slate-200 bg-white text-amber-600 hover:bg-amber-50 inline-flex items-center justify-center cursor-pointer"
                          title="Revoke Active Sessions"
                        >
                          <ShieldOff className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => handleToggleAccountStatus(c)}
                          className={`w-7 h-7 rounded-lg border border-slate-200 bg-white inline-flex items-center justify-center cursor-pointer ${
                            isActiveAcct ? 'text-orange-600 hover:bg-orange-50' : 'text-emerald-600 hover:bg-emerald-50'
                          }`}
                          title={isActiveAcct ? 'Deactivate Candidate' : 'Reactivate Candidate'}
                        >
                          <Power className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() =>
                            setConfirmDeleteTarget({
                              candidateId: c.uid || c.id || c.candidateId,
                              fullName: c.fullName,
                              email: c.email,
                            })
                          }
                          className="w-7 h-7 rounded-lg border border-rose-200 bg-rose-50/60 text-rose-600 hover:bg-rose-100 inline-flex items-center justify-center cursor-pointer"
                          title="Delete Candidate Account"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
          )}
        </div>

        {/* Desktop Compact Fit-All Table (Zero Horizontal Scroll, All Actions Always Visible) */}
        <div className="hidden lg:block w-full">
          <table className="w-full table-fixed text-left text-[11px]">
            <thead className="bg-[#0A1D37] text-white font-bold text-[10px] leading-tight">
              <tr>
                <th className="py-3 px-1.5 text-center w-[3%]">#</th>
                <th className="py-3 px-1.5 w-[12%]">Candidate ID</th>
                <th className="py-3 px-1.5 w-[10%]">Candidate Name</th>
                <th className="py-3 px-1.5 w-[13%]">Email</th>
                <th className="py-3 px-1.5 w-[11%]">Exam Attempts &amp; Result</th>
                <th className="py-3 px-1.5 w-[12%]">Payments &amp; Enrollments</th>
                <th className="py-3 px-1.5 w-[9%]">Cert Eligibility</th>
                <th className="py-3 px-1.5 w-[11%]">Session &amp; Last Login</th>
                <th className="py-3 px-1.5 w-[7%]">Account Status</th>
                <th className="py-3 px-2 text-right w-[12%]">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {displayCandidates.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-12 text-center text-gray-400">
                    {loading ? (
                      <Loader2 className="w-7 h-7 animate-spin mx-auto text-[#F47716]" />
                    ) : loadError ? (
                      <div className="space-y-2 text-rose-600">
                        <AlertTriangle className="w-8 h-8 mx-auto text-rose-500" />
                        <p className="font-bold text-sm">Failed to load candidates from database</p>
                        <p className="text-xs text-rose-500">{loadError}</p>
                        <button
                          type="button"
                          onClick={loadCandidates}
                          className="px-4 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-bold hover:bg-rose-700 cursor-pointer"
                        >
                          Retry
                        </button>
                      </div>
                    ) : (
                      <>
                        <Users className="w-8 h-8 mx-auto text-gray-300 mb-2" />
                        <p className="font-semibold text-sm">No Candidate Records Found</p>
                        <p className="text-[11px] mt-0.5">
                          Click &quot;Add Candidate&quot; to register a candidate or adjust search filters.
                        </p>
                      </>
                    )}
                  </td>
                </tr>
              ) : (
                displayCandidates
                  .slice((currentPage - 1) * pageSize, currentPage * pageSize)
                  .map((c: any, idx: number) => {
                    const acctSt = String(c.accountStatus || c.status || 'Active');
                    const isActiveAcct = acctSt.toLowerCase() === 'active';
                    const isPaidCand = isCandidatePaid(c);
                    const isEligibleCand =
                      String(c.certificateEligibility || '').startsWith('Issued') ||
                      c.certificateEligibility === 'Eligible';
                    return (
                      <tr key={c.id || c.candidateId} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3 px-1.5 text-center font-bold text-slate-600 align-middle">
                          {(currentPage - 1) * pageSize + idx + 1}
                        </td>
                        <td className="py-3 px-1.5 align-middle">
                          <span
                            className="inline-block max-w-full truncate px-2 py-0.5 rounded-full bg-[#E0ECFF] border border-[#BFDBFE] font-mono font-bold text-[#0A1F3D] text-[10px]"
                            title={c.candidateId}
                          >
                            {c.candidateId}
                          </span>
                        </td>
                        <td className="py-3 px-1.5 align-middle font-bold text-[#0A1D37] truncate" title={c.fullName}>
                          {c.fullName}
                        </td>
                        <td className="py-3 px-1.5 align-middle text-slate-600 text-[10.5px] truncate" title={c.email}>
                          {c.email}
                        </td>
                        <td className="py-3 px-1.5 align-middle space-y-0.5">
                          <div className="font-semibold text-slate-700 text-[10px] leading-snug">
                            Total: <span className="text-[#0A1D37] font-bold">{c.totalAttempts ?? 0}</span>{' '}
                            <span className="text-slate-300">|</span> Failed:{' '}
                            <span className="text-rose-600 font-bold">{c.failedAttempts ?? 0}</span>
                          </div>
                          {c.maxAttemptsReached && (
                            <span className="inline-block px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-rose-50 text-rose-700 border border-rose-200 truncate max-w-full">
                              {c.reEnrollmentStatus || 'Re-Enroll'}
                            </span>
                          )}
                          {(Number(c.reEnrollmentCount || 0) > 0 || Number(c.reEnrollmentPaymentsCount || 0) > 0) && (
                            <div className="text-[9.5px] text-slate-500 truncate">
                              Re-Enrolls: <strong>{c.reEnrollmentCount ?? 0}</strong> • Active: <strong>{c.activeReEnrollmentsCount ?? 0}</strong>
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-1.5 align-middle space-y-0.5">
                          <span
                            className={`inline-flex items-center gap-1 font-bold text-[10.5px] ${
                              isPaidCand ? 'text-emerald-700' : 'text-rose-600'
                            }`}
                          >
                            {isPaidCand ? <CheckCircle2 className="w-3 h-3 flex-shrink-0" /> : <XCircle className="w-3 h-3 flex-shrink-0" />}
                            <span className="truncate">{c.paymentStatusSummary || 'Unpaid'}</span>
                          </span>
                          <span className="text-[9.5px] text-slate-500 block leading-tight">
                            Enrollments: <strong className="text-slate-700">{c.activeEnrollmentsCount ?? 0}</strong>
                          </span>
                        </td>
                        <td className="py-3 px-1.5 align-middle">
                          <span
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9.5px] font-bold border max-w-full truncate ${
                              isEligibleCand
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : String(c.certificateEligibility || '').startsWith('Blocked')
                                  ? 'bg-rose-50 text-rose-700 border-rose-200'
                                  : isPaidCand
                                    ? 'bg-sky-50 text-blue-700 border-sky-200'
                                    : 'bg-slate-100 text-slate-600 border-slate-200'
                            }`}
                            title={c.certificateEligibility || 'Unpaid'}
                          >
                            {c.certificateEligibility || 'Unpaid'}
                          </span>
                        </td>
                        <td className="py-3 px-1.5 align-middle space-y-0.5">
                          <div className="flex items-center gap-1 min-w-0">
                            <span
                              className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${
                                c.activeSession?.isActive ? 'bg-emerald-500' : 'bg-slate-300'
                              }`}
                            />
                            <span
                              className="font-semibold text-[10px] text-[#0A1D37] truncate"
                              title={c.activeSession?.isActive ? c.activeSession.deviceInfo || 'Active Session' : 'Offline'}
                            >
                              {c.activeSession?.isActive ? c.activeSession.deviceInfo || 'Active Session' : 'Offline'}
                            </span>
                          </div>
                          <span className="text-[9.5px] text-slate-400 block truncate" title={formatDateTime(c.lastLoginAt)}>
                            {formatDateTime(c.lastLoginAt)}
                          </span>
                        </td>
                        <td className="py-3 px-1.5 align-middle">
                          <span
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9.5px] font-bold border ${
                              isActiveAcct
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-rose-50 text-rose-700 border-rose-200'
                            }`}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full ${isActiveAcct ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                            <span>{acctSt}</span>
                          </span>
                        </td>
                        <td className="py-3 px-1.5 align-middle text-right">
                          <div className="inline-flex items-center justify-end gap-0.5 flex-wrap">
                            <button
                              onClick={() => handleViewCandidate(c.candidateId || c.uid)}
                              className="w-5 h-5 xl:w-6 xl:h-6 rounded-md border border-slate-200 bg-white text-slate-600 hover:text-[#0A1D37] hover:bg-slate-50 inline-flex items-center justify-center transition-colors cursor-pointer"
                              title="View History & Details"
                            >
                              <Eye className="w-3 h-3 xl:w-3.5 xl:h-3.5" />
                            </button>
                            <button
                              onClick={() => handleOpenEdit(c)}
                              className="w-5 h-5 xl:w-6 xl:h-6 rounded-md border border-slate-200 bg-white text-blue-600 hover:bg-blue-50 inline-flex items-center justify-center transition-colors cursor-pointer"
                              title="Edit Candidate"
                            >
                              <Edit3 className="w-3 h-3 xl:w-3.5 xl:h-3.5" />
                            </button>
                            <button
                              onClick={() => handleRevokeSessions(c)}
                              className="w-5 h-5 xl:w-6 xl:h-6 rounded-md border border-slate-200 bg-white text-amber-600 hover:bg-amber-50 inline-flex items-center justify-center transition-colors cursor-pointer"
                              title="Revoke Active Sessions"
                            >
                              <ShieldOff className="w-3 h-3 xl:w-3.5 xl:h-3.5" />
                            </button>
                            <button
                              onClick={() => handleToggleAccountStatus(c)}
                              className={`w-5 h-5 xl:w-6 xl:h-6 rounded-md border border-slate-200 bg-white inline-flex items-center justify-center transition-colors cursor-pointer ${
                                isActiveAcct ? 'text-orange-600 hover:bg-orange-50' : 'text-emerald-600 hover:bg-emerald-50'
                              }`}
                              title={isActiveAcct ? 'Deactivate Candidate' : 'Reactivate Candidate'}
                            >
                              <Power className="w-3 h-3 xl:w-3.5 xl:h-3.5" />
                            </button>
                            <button
                              onClick={() =>
                                setConfirmDeleteTarget({
                                  candidateId: c.uid || c.id || c.candidateId,
                                  fullName: c.fullName,
                                  email: c.email,
                                })
                              }
                              className="w-5 h-5 xl:w-6 xl:h-6 rounded-md border border-rose-200 bg-rose-50/50 text-rose-600 hover:bg-rose-100 inline-flex items-center justify-center transition-colors cursor-pointer"
                              title="Delete Candidate Account"
                            >
                              <Trash2 className="w-3 h-3 xl:w-3.5 xl:h-3.5" />
                            </button>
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
          totalRecords={displayCandidates.length}
          pageSize={pageSize}
          onPageChange={(page) => setCurrentPage(page)}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setCurrentPage(1);
          }}
          pageSizeOptions={[10, 25, 50, 100]}
        />
      </div>

      {/* Confirmation Popup before Deleting User */}
      {confirmDeleteTarget && (
        <div className="fixed inset-0 z-[60] bg-black/65 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-red-100">
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-xl bg-red-100 text-red-600 flex items-center justify-center flex-shrink-0">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-black text-[#10264B]">Confirm Delete User</h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Are you sure you want to permanently delete{' '}
                  <strong className="text-[#10264B]">{confirmDeleteTarget.fullName}</strong> (
                  <span className="font-mono font-bold text-[#F47716]">{confirmDeleteTarget.candidateId}</span>)?
                </p>
                <p className="text-[11px] text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5 mt-2">
                  This will immediately revoke all active login sessions, delete Firebase Authentication access, and log the candidate out across all devices.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={actionLoading}
                onClick={() => setConfirmDeleteTarget(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={actionLoading}
                onClick={handleConfirmDeleteCandidate}
                className="px-5 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold shadow-sm flex items-center gap-1.5 cursor-pointer disabled:opacity-65"
              >
                {actionLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                <span>Delete User</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Candidate Profile Details & History Modal */}
      {(activeCandidateDetail || loadingDetail) && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-3xl w-full p-6 space-y-4 shadow-2xl border border-gray-200 max-h-[90vh] overflow-y-auto">
            {loadingDetail && !activeCandidateDetail ? (
              <div className="py-12 text-center space-y-2">
                <Loader2 className="w-8 h-8 animate-spin text-[#F47716] mx-auto" />
                <p className="text-xs text-slate-500 font-semibold">Loading candidate history...</p>
              </div>
            ) : activeCandidateDetail ? (
              <>
                <div className="flex items-center justify-between border-b pb-3">
                  <h3 className="font-bold text-sm text-[#10264B] flex items-center space-x-2">
                    <Users className="w-4 h-4 text-[#F47716]" />
                    <span>Candidate Dossier &amp; Complete History</span>
                  </h3>
                  <button onClick={() => setActiveCandidateDetail(null)} className="text-gray-400 hover:text-gray-600 cursor-pointer">
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Top Summary Card */}
                <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs">
                  <div className="flex items-center space-x-3.5">
                    <div className="w-12 h-12 rounded-full bg-[#10264B] text-white flex items-center justify-center font-bold text-base flex-shrink-0">
                      {activeCandidateDetail.candidate.fullName?.charAt(0) || 'C'}
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <h4 className="text-sm font-black text-[#10264B]">{activeCandidateDetail.candidate.fullName}</h4>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            String(activeCandidateDetail.userSession?.accountStatus || 'Active').toLowerCase() === 'active'
                              ? 'bg-emerald-100 text-emerald-700'
                              : 'bg-red-100 text-red-700'
                          }`}
                        >
                          {activeCandidateDetail.userSession?.accountStatus || 'Active'}
                        </span>
                      </div>
                      <p className="text-[#F47716] font-mono font-bold">{activeCandidateDetail.candidate.candidateId}</p>
                      <p className="text-gray-500">{activeCandidateDetail.candidate.email}</p>
                    </div>
                  </div>

                  {/* Quick Admin Actions */}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleRevokeSessions(activeCandidateDetail.candidate)}
                      className="px-3 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 font-bold text-[11px] flex items-center gap-1 cursor-pointer"
                    >
                      <ShieldOff className="w-3.5 h-3.5" />
                      <span>Revoke Sessions</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleAccountStatus(activeCandidateDetail.candidate)}
                      className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-[#10264B] font-bold text-[11px] flex items-center gap-1 cursor-pointer"
                    >
                      <Power className="w-3.5 h-3.5" />
                      <span>
                        {String(activeCandidateDetail.userSession?.accountStatus || 'Active').toLowerCase() === 'active'
                          ? 'Deactivate'
                          : 'Activate'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmDeleteTarget({
                          candidateId: activeCandidateDetail.candidate.uid || activeCandidateDetail.candidate.id || activeCandidateDetail.candidate.candidateId,
                          fullName: activeCandidateDetail.candidate.fullName,
                          email: activeCandidateDetail.candidate.email,
                        })
                      }
                      className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold text-[11px] flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete User</span>
                    </button>
                  </div>
                </div>

                {/* History Navigation Tabs */}
                <div className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setDetailTab('overview')}
                    className={`px-3 py-1.5 rounded-lg font-bold flex items-center gap-1.5 cursor-pointer ${
                      detailTab === 'overview' ? 'bg-[#10264B] text-white' : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <Monitor className="w-3.5 h-3.5" />
                    <span>Session &amp; Certificates</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDetailTab('exams')}
                    className={`px-3 py-1.5 rounded-lg font-bold flex items-center gap-1.5 cursor-pointer ${
                      detailTab === 'exams' ? 'bg-[#10264B] text-white' : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <ClipboardList className="w-3.5 h-3.5" />
                    <span>Exam History ({activeCandidateDetail.examAttempts?.length || 0})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDetailTab('payments')}
                    className={`px-3 py-1.5 rounded-lg font-bold flex items-center gap-1.5 cursor-pointer ${
                      detailTab === 'payments' ? 'bg-[#10264B] text-white' : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <CreditCard className="w-3.5 h-3.5" />
                    <span>Payment History ({activeCandidateDetail.payments?.length || 0})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDetailTab('enrollments')}
                    className={`px-3 py-1.5 rounded-lg font-bold flex items-center gap-1.5 cursor-pointer ${
                      detailTab === 'enrollments' ? 'bg-[#10264B] text-white' : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    <span>Enrollment History ({activeCandidateDetail.enrollments?.length || 0})</span>
                  </button>
                </div>

                {/* Tab Content */}
                {detailTab === 'overview' && (
                  <div className="space-y-4 text-xs">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                        <span className="text-[10px] font-bold uppercase text-slate-400 block">Active Login Session</span>
                        <span className="font-bold text-[#10264B]">
                          {activeCandidateDetail.userSession?.isActive
                            ? activeCandidateDetail.userSession.activeDeviceInfo || 'Online'
                            : 'No Active Session'}
                        </span>
                      </div>
                      <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                        <span className="text-[10px] font-bold uppercase text-slate-400 block">Last Login Timestamp</span>
                        <span className="font-bold text-slate-700 flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5 text-slate-400" />
                          {formatDateTime(activeCandidateDetail.userSession?.lastLoginAt)}
                        </span>
                      </div>
                      <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                        <span className="text-[10px] font-bold uppercase text-slate-400 block">Issued Certificates</span>
                        <span className="font-bold text-emerald-700">
                          {activeCandidateDetail.certificates?.length || 0} Certificate(s)
                        </span>
                      </div>
                    </div>

                    <div>
                      <h5 className="font-bold text-[#10264B] mb-2 flex items-center gap-1.5">
                        <Award className="w-4 h-4 text-[#F47716]" />
                        <span>Issued Certificates ({activeCandidateDetail.certificates?.length || 0})</span>
                      </h5>
                      {activeCandidateDetail.certificates?.length > 0 ? (
                        <div className="space-y-2">
                          {activeCandidateDetail.certificates.map((cert: any) => (
                            <div key={cert.id} className="p-3 bg-slate-50 border rounded-xl flex justify-between items-center">
                              <div>
                                <span className="font-mono text-[#F47716] font-bold block">{cert.certificateNo}</span>
                                <span className="font-semibold text-[#10264B]">{cert.certificationName}</span>
                              </div>
                              <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-bold border border-emerald-200">
                                {cert.status || 'Issued'} • {cert.examScore ?? cert.score}%
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-gray-400 italic">No certificates issued yet.</p>
                      )}
                    </div>
                  </div>
                )}

                {detailTab === 'exams' && (
                  <div className="space-y-2 text-xs">
                    {activeCandidateDetail.examAttempts?.length > 0 ? (
                      activeCandidateDetail.examAttempts.map((att: any) => (
                        <div key={att.id || att.attemptId} className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex flex-wrap justify-between gap-2 items-center">
                          <div>
                            <span className="font-bold text-[#10264B] block">
                              {att.certificationName} ({att.levelName || att.certificationLevel || 'Standard'})
                            </span>
                            <span className="text-[11px] text-slate-500">
                              Cycle {att.attemptCycle || 1} • Attempt {att.attemptNumber || 1} of {att.allowedAttempts || 3} •{' '}
                              {formatDateTime(att.submittedAt || att.startTime || att.createdAt)}
                            </span>
                          </div>
                          <div className="text-right">
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                                att.passed
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : att.status === 'in-progress'
                                    ? 'bg-amber-50 text-amber-700 border-amber-200'
                                    : 'bg-rose-50 text-rose-700 border-rose-200'
                              }`}
                            >
                              {att.passed ? `Passed (${att.percentage ?? att.score}%)` : att.status === 'in-progress' ? 'In Progress' : `Failed (${att.percentage ?? att.score ?? 0}%)`}
                            </span>
                          </div>
                        </div>
                      ))
                    ) : (
                      <p className="text-gray-400 italic py-4 text-center">No exam attempt history recorded.</p>
                    )}
                  </div>
                )}

                {detailTab === 'payments' && (
                  <div className="space-y-2 text-xs">
                    {activeCandidateDetail.payments?.length > 0 ? (
                      activeCandidateDetail.payments.map((pay: any) => (
                        <div key={pay.id || pay.paymentId} className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex flex-wrap justify-between gap-2 items-center">
                          <div>
                            <span className="font-bold text-[#10264B] block">
                              {pay.certificationName} ({pay.certificationLevel || pay.levelName || 'Standard'})
                              {pay.isReEnrollment && (
                                <span className="ml-2 px-2 py-0.5 bg-purple-100 text-purple-700 rounded-full text-[9.5px] font-bold">
                                  Re-Enrollment
                                </span>
                              )}
                            </span>
                            <span className="font-mono text-[11px] text-slate-500 block">
                              Order: {pay.razorpayOrderId || 'N/A'} • Payment: {pay.razorpayPaymentId || pay.paymentId}
                            </span>
                          </div>
                          <div className="text-right">
                            <span className="font-bold text-[#10264B] block">
                              {pay.currency || 'INR'} {pay.amount}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                ['success', 'successful', 'paid'].includes(String(pay.paymentStatus || pay.status || '').toLowerCase())
                                  ? 'bg-emerald-100 text-emerald-700'
                                  : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {pay.paymentStatus || pay.status}
                            </span>
                          </div>
                        </div>
                      ))
                    ) : (
                      <p className="text-gray-400 italic py-4 text-center">No payment transactions recorded.</p>
                    )}
                  </div>
                )}

                {detailTab === 'enrollments' && (
                  <div className="space-y-2 text-xs">
                    {activeCandidateDetail.enrollments?.length > 0 ? (
                      activeCandidateDetail.enrollments.map((enr: any) => (
                        <div key={enr.id} className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex flex-wrap justify-between gap-2 items-center">
                          <div>
                            <span className="font-bold text-[#10264B] block">
                              {enr.certificationName} ({enr.certificationLevel || enr.examLevel || 'Standard'})
                              {(enr.isReEnrollment || Number(enr.reEnrollmentCount || 0) > 0) && (
                                <span className="ml-2 px-2 py-0.5 bg-purple-100 text-purple-700 rounded-full text-[9.5px] font-bold">
                                  Re-Enrollment Cycle {enr.attemptCycle || 2}
                                </span>
                              )}
                            </span>
                            <span className="font-mono text-[11px] text-slate-500 block">
                              {enr.enrollmentId || enr.id} • Cycle {enr.attemptCycle || 1} • Remaining Attempts: {enr.attemptsRemaining ?? 1}/{enr.totalAttemptsAllowed ?? 1}
                            </span>
                            {(enr.isReEnrollment || Number(enr.previousAttemptCount || 0) > 0) && (
                              <span className="text-[10.5px] text-slate-600 block mt-0.5">
                                Prev Failed Attempts: {enr.previousAttemptCount ?? 1} • Order: {enr.razorpayOrderId || 'N/A'} • Payment: {enr.paymentId || 'N/A'}
                              </span>
                            )}
                          </div>
                          <span className="px-2.5 py-0.5 rounded-full font-bold bg-blue-50 text-[#10264B] border border-blue-200">
                            {enr.examStatus || enr.enrollmentStatus || enr.status}
                          </span>
                        </div>
                      ))
                    ) : (
                      <p className="text-gray-400 italic py-4 text-center">No enrollment records found.</p>
                    )}
                  </div>
                )}
              </>
            ) : null}
          </div>
        </div>
      )}

      {/* Add Candidate Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl border border-gray-200">
            <div className="flex items-center justify-between border-b pb-3">
              <h3 className="font-bold text-base text-[#10264B] flex items-center space-x-2">
                <Plus className="w-5 h-5 text-[#F47716]" />
                <span>Add New Candidate</span>
              </h3>
              <button onClick={() => setShowAddModal(false)} className="text-gray-400 hover:text-gray-600 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveAdd} className="space-y-4 text-xs">
              <div>
                <label className="block font-bold text-gray-700 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={formData.fullName}
                  onChange={(e) => setFormData({ ...formData, fullName: e.target.value })}
                  placeholder="e.g. Ramesh Patel"
                  className="w-full p-2.5 border rounded-lg focus:ring-1 focus:ring-[#F47716] focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Email Address</label>
                  <input
                    type="email"
                    required
                    value={formData.email}
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                    placeholder="ramesh@example.com"
                    className="w-full p-2.5 border rounded-lg focus:ring-1 focus:ring-[#F47716] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Phone Number</label>
                  <input
                    type="text"
                    value={formData.phoneNumber}
                    onChange={(e) => setFormData({ ...formData, phoneNumber: e.target.value })}
                    className="w-full p-2.5 border rounded-lg focus:ring-1 focus:ring-[#F47716] focus:outline-none"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Domain</label>
                  <select
                    value={formData.domain}
                    onChange={(e) => setFormData({ ...formData, domain: e.target.value })}
                    className="w-full p-2.5 border rounded-lg focus:ring-1 focus:ring-[#F47716] focus:outline-none bg-white"
                  >
                    <option>Technology &amp; IT</option>
                    <option>Data &amp; AI</option>
                    <option>Business &amp; Mgmt</option>
                    <option>Healthcare</option>
                    <option>Cloud Computing</option>
                    <option>Cybersecurity</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Status</label>
                  <select
                    value={formData.status}
                    onChange={(e) => setFormData({ ...formData, status: e.target.value })}
                    className="w-full p-2.5 border rounded-lg focus:ring-1 focus:ring-[#F47716] focus:outline-none bg-white"
                  >
                    <option value="Active">Active</option>
                    <option value="Suspended">Suspended</option>
                  </select>
                </div>
              </div>
              <div className="flex justify-end space-x-2 pt-3 border-t">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 border rounded-lg hover:bg-slate-50 font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionLoading}
                  className="px-5 py-2 bg-[#F47716] hover:bg-[#DC660E] text-white font-bold rounded-lg shadow-sm flex items-center space-x-1.5 cursor-pointer"
                >
                  {actionLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>Save Candidate</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Candidate Modal */}
      {editingCandidate && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl border border-gray-200">
            <div className="flex items-center justify-between border-b pb-3">
              <h3 className="font-bold text-base text-[#10264B] flex items-center space-x-2">
                <Edit3 className="w-5 h-5 text-blue-600" />
                <span>Edit Candidate ({editingCandidate.candidateId})</span>
              </h3>
              <button onClick={() => setEditingCandidate(null)} className="text-gray-400 hover:text-gray-600 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveEdit} className="space-y-4 text-xs">
              <div>
                <label className="block font-bold text-gray-700 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={formData.fullName}
                  onChange={(e) => setFormData({ ...formData, fullName: e.target.value })}
                  className="w-full p-2.5 border rounded-lg focus:ring-1 focus:ring-[#F47716] focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Email Address</label>
                  <input
                    type="email"
                    required
                    value={formData.email}
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                    className="w-full p-2.5 border rounded-lg focus:ring-1 focus:ring-[#F47716] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Phone Number</label>
                  <input
                    type="text"
                    value={formData.phoneNumber}
                    onChange={(e) => setFormData({ ...formData, phoneNumber: e.target.value })}
                    className="w-full p-2.5 border rounded-lg focus:ring-1 focus:ring-[#F47716] focus:outline-none"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Country</label>
                  <input
                    type="text"
                    value={formData.country}
                    onChange={(e) => setFormData({ ...formData, country: e.target.value })}
                    className="w-full p-2.5 border rounded-lg focus:ring-1 focus:ring-[#F47716] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Domain</label>
                  <input
                    type="text"
                    value={formData.domain}
                    onChange={(e) => setFormData({ ...formData, domain: e.target.value })}
                    className="w-full p-2.5 border rounded-lg focus:ring-1 focus:ring-[#F47716] focus:outline-none"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Status</label>
                  <select
                    value={formData.status}
                    onChange={(e) => setFormData({ ...formData, status: e.target.value })}
                    className="w-full p-2.5 border rounded-lg focus:ring-1 focus:ring-[#F47716] focus:outline-none bg-white"
                  >
                    <option value="Active">Active</option>
                    <option value="Suspended">Suspended</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Reward Points</label>
                  <input
                    type="number"
                    value={formData.rewardPoints}
                    onChange={(e) => setFormData({ ...formData, rewardPoints: Number(e.target.value) })}
                    className="w-full p-2.5 border rounded-lg focus:ring-1 focus:ring-[#F47716] focus:outline-none"
                  />
                </div>
              </div>
              <div className="flex justify-end space-x-2 pt-3 border-t">
                <button
                  type="button"
                  onClick={() => setEditingCandidate(null)}
                  className="px-4 py-2 border rounded-lg hover:bg-slate-50 font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionLoading}
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-lg shadow-sm flex items-center space-x-1.5 cursor-pointer"
                >
                  {actionLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>Save Changes</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
