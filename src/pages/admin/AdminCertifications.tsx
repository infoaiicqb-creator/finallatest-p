import React, { useState, useEffect } from 'react';
import { api } from '../../services/api';
import { Certification, CertificationDomain, CertificationLevel } from '../../types';
import { AdminPagination } from '../../components/AdminPagination';
import { useFirestoreRealtimeSync } from '../../hooks/useFirestoreRealtimeSync';
import { getAdminCache, setAdminCache } from '../../utils/adminDataCache';
import { formatUsd, getUsdPrice } from '../../utils/currency';
import {
  Award,
  Plus,
  Search,
  Edit2,
  Trash2,
  CheckCircle2,
  X,
  Loader2,
  Power,
  AlertCircle,
  Lock,
  Sparkles,
  FileText,
  Layers,
  Settings,
  Bookmark,
  Save,
  Clock,
  Copy,
} from 'lucide-react';

export interface CertificationLevelRow {
  id?: string;
  levelName: string;
  levelCode: string;
  examFeeINR: number | string;
  examFeeUSD: number | string;
  examDuration: number | string;
  passingThreshold: number | string;
}

export const AdminCertifications: React.FC = () => {
  // Main Data States
  const initialCertsCache = getAdminCache<{ certifications: Certification[]; stats: any }>('admin_certifications:All:All:All::createdAt:desc');
  const initialDomainsCache = getAdminCache<CertificationDomain[]>('admin_cert_domains') || [];
  const initialLevelsCache = getAdminCache<CertificationLevel[]>('admin_cert_levels') || [];
  const [certifications, setCertifications] = useState<Certification[]>(() => initialCertsCache?.certifications || []);

  const [domains, setDomains] = useState<CertificationDomain[]>(() => initialDomainsCache);
  const [levels, setLevels] = useState<CertificationLevel[]>(() => initialLevelsCache);
  const [stats, setStats] = useState(() =>
    initialCertsCache?.stats || {
      total: 0,
      active: 0,
      inactive: 0,
      usdExchangeRate: 85,
    }
  );

  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Filters & Sorting
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedDomain, setSelectedDomain] = useState('All');
  const [selectedLevel, setSelectedLevel] = useState('All');
  const [selectedStatus, setSelectedStatus] = useState('All');
  const [sortBy, setSortBy] = useState<'name' | 'code' | 'fee' | 'createdAt'>('createdAt');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');

  // Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  // Modals
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingCert, setEditingCert] = useState<Certification | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; code: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Form States (matching Image 1)
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [domain, setDomain] = useState('');
  const [domainId, setDomainId] = useState('');
  const [status, setStatus] = useState<'Active' | 'Inactive' | 'Draft'>('Active');
  const [exchangeRate, setExchangeRate] = useState<number>(85);

  // Section B: Levels & Examination Pricing
  const [modalLevels, setModalLevels] = useState<CertificationLevelRow[]>([
    {
      levelName: 'Foundation Level',
      levelCode: 'AT-FL',
      examFeeINR: 4999,
      examFeeUSD: 59.0,
      examDuration: 90,
      passingThreshold: 50,
    },
    {
      levelName: 'Professional Level',
      levelCode: 'AT-PL',
      examFeeINR: 9999,
      examFeeUSD: 117.64,
      examDuration: 120,
      passingThreshold: 50,
    },
    {
      levelName: 'Expert Level',
      levelCode: 'AT-EL',
      examFeeINR: 14999,
      examFeeUSD: 176.47,
      examDuration: 150,
      passingThreshold: 50,
    },
  ]);

  // Section C: Examination Configuration
  const [defaultExamPattern, setDefaultExamPattern] = useState('MCQ (Single Correct)');
  const [totalQuestions, setTotalQuestions] = useState<number | string>(50);
  const [questionMarks, setQuestionMarks] = useState<number | string>(2);
  const [enableNegativeMarking, setEnableNegativeMarking] = useState(false);
  const [negativeMarksPercentage, setNegativeMarksPercentage] = useState<number | string>(0);

  // Section D: Additional Details
  const [description, setDescription] = useState('');
  const [eligibility, setEligibility] = useState('');

  const [generatingCode, setGeneratingCode] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const showFeedback = (message: string, type: 'success' | 'error' = 'success') => {
    setFeedback({ type, message });
    setTimeout(() => {
      setFeedback(null);
    }, 4500);
  };

  // Initial Load & Global Event Listener for Instant Real-Time Sync
  useEffect(() => {
    loadDomains();
    loadLevels();

    const handleGlobalSync = (e: any) => {
      if (e.detail) {
        setCertifications((prev) =>
          prev.map((c) => (c.id === e.detail.id || c.code === e.detail.code ? { ...c, ...e.detail } : c))
        );
      }
    };
    window.addEventListener('aicqb_certifications_updated', handleGlobalSync);
    return () => {
      window.removeEventListener('aicqb_certifications_updated', handleGlobalSync);
    };
  }, []);

  useEffect(() => {
    setCurrentPage(1);
    const cacheKey = `admin_certifications:${selectedDomain}:${selectedLevel}:${selectedStatus}:${searchTerm}:${sortBy}:${sortOrder}`;
    const cached = getAdminCache<{ certifications: Certification[]; stats: any }>(cacheKey);
    if (cached) {
      setCertifications(cached.certifications);
      if (cached.stats) setStats(cached.stats);
      setLoading(false);
    }
    loadCertifications(Boolean(cached));
  }, [searchTerm, selectedDomain, selectedLevel, selectedStatus, sortBy, sortOrder]);

  useFirestoreRealtimeSync(['certifications', 'examLevels', 'certification_domains', 'certification_levels'], () => {
    loadCertifications(true);
    loadDomains();
  }, [searchTerm, selectedDomain, selectedLevel, selectedStatus, sortBy, sortOrder]);

  // Load Certifications from Database
  const loadCertifications = async (silent = false) => {
    const cacheKey = `admin_certifications:${selectedDomain}:${selectedLevel}:${selectedStatus}:${searchTerm}:${sortBy}:${sortOrder}`;
    const existingCached = getAdminCache<{ certifications: Certification[]; stats: any }>(cacheKey);
    try {
      if (!silent && certifications.length === 0 && !existingCached) setLoading(true);
      const params: any = {
        search: searchTerm,
        sortBy,
        sortOrder,
        adminView: 'true',
      };
      if (selectedDomain && selectedDomain !== 'All') params.domain = selectedDomain;
      if (selectedLevel && selectedLevel !== 'All') params.level = selectedLevel;
      if (selectedStatus && selectedStatus !== 'All') params.status = selectedStatus;
      else params.status = 'All';

      const res = await api.getCertifications(params);
      if (res.success && res.certifications) {
        setCertifications(res.certifications);
        const nextStats = res.stats
          ? {
              total: res.stats.total || res.certifications.length,
              active: res.stats.active || res.certifications.filter((c: any) => c.status === 'Active').length,
              inactive: res.stats.inactive || res.certifications.filter((c: any) => c.status === 'Inactive').length,
              usdExchangeRate: res.stats.usdExchangeRate || 85,
            }
          : stats;
        if (res.stats) {
          setStats(nextStats);
          if (res.stats.usdExchangeRate) {
            setExchangeRate(res.stats.usdExchangeRate);
          }
        }
        setAdminCache(cacheKey, { certifications: res.certifications, stats: nextStats });
      } else if (!res.success && certifications.length === 0) {
        showFeedback(res.message || 'Failed to load certifications', 'error');
      }
    } catch (err: any) {
      console.error('Failed to load certifications:', err);
      if (certifications.length === 0) {
        showFeedback(err.message || 'Failed to load certifications from Firebase', 'error');
      }
    } finally {
      setLoading(false);
    }
  };

  // Load Domains
  const loadDomains = async () => {
    try {
      const res = await api.getCertificationDomains();
      if (res.success && res.domains) {
        setDomains(res.domains);
        setAdminCache('admin_cert_domains', res.domains);
        if (!domain && res.domains.length > 0) {
          setDomain(res.domains[0].name);
          setDomainId(res.domains[0].id);
        }
      }
    } catch (err) {
      console.error('Failed to load domains:', err);
    }
  };

  // Load Levels
  const loadLevels = async () => {
    try {
      const res = await api.getCertificationLevels();
      if (res.success && res.levels) {
        setLevels(res.levels);
        setAdminCache('admin_cert_levels', res.levels);
      }
    } catch (err) {
      console.error('Failed to load levels:', err);
    }
  };

  // Auto Generate Code when Domain Changes in Add Modal
  const handleDomainChange = async (newDomainName: string) => {
    setDomain(newDomainName);
    const selected = domains.find((d) => d.name === newDomainName);
    const prefix = selected?.codePrefix || (newDomainName.includes('Testing') ? 'AT' : 'CP');
    if (selected) {
      setDomainId(selected.id);
      fetchAutoGeneratedCode(selected.name, selected.codePrefix);
    } else {
      fetchAutoGeneratedCode(newDomainName);
    }

    // Update level codes with new domain prefix
    setModalLevels((prev) =>
      prev.map((l) => {
        let suffix = 'PL';
        const nameLower = l.levelName.toLowerCase();
        if (nameLower.includes('foundation')) suffix = 'FL';
        else if (nameLower.includes('associate')) suffix = 'AL';
        else if (nameLower.includes('advanced')) suffix = 'AL';
        else if (nameLower.includes('expert')) suffix = 'EL';
        return {
          ...l,
          levelCode: `${prefix}-${suffix}`,
        };
      })
    );
  };

  const fetchAutoGeneratedCode = async (domainNameVal: string, prefixVal?: string) => {
    try {
      setGeneratingCode(true);
      const res = await api.generateCertificationCode({
        domain: domainNameVal,
        domainPrefix: prefixVal,
      });
      if (res.success && res.code) {
        setCode(res.code);
        const codePrefix = res.code.split('-')[1] || prefixVal || 'AT';
        setModalLevels((prev) =>
          prev.map((l) => {
            let suffix = 'PL';
            const nameLower = l.levelName.toLowerCase();
            if (nameLower.includes('foundation')) suffix = 'FL';
            else if (nameLower.includes('associate')) suffix = 'AL';
            else if (nameLower.includes('advanced')) suffix = 'AL';
            else if (nameLower.includes('expert')) suffix = 'EL';
            return {
              ...l,
              levelCode: `${codePrefix}-${suffix}`,
            };
          })
        );
      }
    } catch (err) {
      console.error('Failed to generate code:', err);
    } finally {
      setGeneratingCode(false);
    }
  };

  // Level Table Actions in Modal
  const handleLevelINRChange = (idx: number, inrVal: string | number) => {
    setModalLevels((prev) => {
      const next = [...prev];
      const inr = Number(inrVal) || 0;
      const rate = exchangeRate || 85;
      const usd = Math.round((inr / rate) * 100) / 100;
      next[idx] = {
        ...next[idx],
        examFeeINR: inrVal,
        examFeeUSD: usd,
      };
      return next;
    });
  };

  const handleAddLevelRow = () => {
    const prefix = code.split('-')[1] || 'AT';
    setModalLevels((prev) => [
      ...prev,
      {
        levelName: 'Expert Level',
        levelCode: `${prefix}-EL`,
        examFeeINR: 16999,
        examFeeUSD: 200.0,
        examDuration: 150,
        passingThreshold: 50,
      },
    ]);
  };

  const handleDeleteLevelRow = (idx: number) => {
    if (modalLevels.length <= 1) {
      showFeedback('At least one examination level is required.', 'error');
      return;
    }
    setModalLevels((prev) => prev.filter((_, i) => i !== idx));
  };

  // Toggle Status (Confirmed by Firebase before reporting success)
  const handleToggleStatus = async (id: string) => {
    try {
      const res = await api.toggleCertificationStatus(id);
      if (res && res.success && res.certification) {
        const nextStatus = res.certification.status || 'Active';
        setCertifications((prev) =>
          prev.map((c) => (c.id === id || c.code === id ? res.certification : c))
        );
        showFeedback(`Status updated to ${nextStatus}.`);
        window.dispatchEvent(new CustomEvent('aicqb_certifications_updated', { detail: res.certification }));
        await loadCertifications();
      } else {
        showFeedback(res?.message || 'Failed to update certification status', 'error');
      }
    } catch (err: any) {
      showFeedback(err.message || 'Failed to toggle status', 'error');
      loadCertifications();
    }
  };

  // Confirm & Execute Permanent Delete Certification
  const handleConfirmDeleteCertification = async () => {
    if (!deleteTarget || deleting) return;
    const { id, code: certCode } = deleteTarget;
    try {
      setDeleting(true);
      const res = await api.deleteCertification(id);
      if (!res || !res.success) {
        showFeedback(res?.message || 'Failed to delete certification', 'error');
        return;
      }

      setDeleteTarget(null);
      setCertifications((prev) => prev.filter((c) => c.id !== id && c.code !== certCode));
      showFeedback(`Certification "${certCode}" permanently deleted.`);
      await loadCertifications();
    } catch (err: any) {
      showFeedback(err.message || 'Failed to delete certification', 'error');
      await loadCertifications();
    } finally {
      setDeleting(false);
    }
  };

  // Open Add Modal
  const handleOpenAddModal = () => {
    const defaultDomain = domains.length > 0 ? domains[0] : null;
    const dName = defaultDomain ? defaultDomain.name : '';
    const prefix = defaultDomain?.codePrefix || 'CERT';

    setName('');
    setDomain(dName);
    setDomainId(defaultDomain ? defaultDomain.id : '');
    setStatus('Active');

    setModalLevels([
      {
        levelName: 'Foundation Level',
        levelCode: `${prefix}-FL`,
        examFeeINR: 0,
        examFeeUSD: 0,
        examDuration: 90,
        passingThreshold: 50,
      },
      {
        levelName: 'Professional Level',
        levelCode: `${prefix}-PL`,
        examFeeINR: 0,
        examFeeUSD: 0,
        examDuration: 120,
        passingThreshold: 50,
      },
      {
        levelName: 'Expert Level',
        levelCode: `${prefix}-EL`,
        examFeeINR: 0,
        examFeeUSD: 0,
        examDuration: 150,
        passingThreshold: 50,
      },
    ]);

    setDefaultExamPattern('MCQ (Single Correct)');
    setTotalQuestions(50);
    setQuestionMarks(2);
    setEnableNegativeMarking(false);
    setNegativeMarksPercentage(0);

    setDescription('');
    setEligibility('');

    setShowAddModal(true);
    if (dName) fetchAutoGeneratedCode(dName, defaultDomain?.codePrefix);
  };

  // Open Edit Modal
  const handleOpenEdit = (cert: Certification) => {
    const normalizedCode = (cert.code || '').replace(/^AICQB-/i, 'AIICQB-');
    setEditingCert(cert);
    setName((cert.name || '').replace(/\bAICQB\b/g, 'AIICQB'));
    setCode(normalizedCode);
    setDomain(cert.domain || 'Software Testing & QA');
    setDomainId(cert.domainId || '');
    setStatus((cert.status as any) || 'Active');

    const prefix = (cert.code || '').split('-')[1] || 'AT';

    if (Array.isArray(cert.levels) && cert.levels.length > 0) {
      setModalLevels(
        cert.levels.map((lvl, idx) => {
          const inrFee = Number(lvl.examFeeINR ?? lvl.examFee ?? 0);
          const usdFee = lvl.examFeeUSD !== undefined && lvl.examFeeUSD !== null && String(lvl.examFeeUSD) !== ''
            ? Number(lvl.examFeeUSD)
            : Math.round((inrFee / (exchangeRate || 85)) * 100) / 100;
          return {
            id: lvl.id,
            levelName: lvl.levelName || 'Professional Level',
            levelCode: lvl.levelCode || `${prefix}-L${idx + 1}`,
            examFeeINR: inrFee,
            examFeeUSD: usdFee,
            examDuration: Number(lvl.examDuration ?? 90),
            passingThreshold: Number(lvl.passingThreshold ?? (lvl as any).passingPercentage ?? 50),
          };
        })
      );
    } else {
      setModalLevels([
        {
          levelName: 'Foundation Level',
          levelCode: `${prefix}-FL`,
          examFeeINR: 4999,
          examFeeUSD: 59.0,
          examDuration: 90,
          passingThreshold: 50,
        },
        {
          levelName: 'Professional Level',
          levelCode: `${prefix}-PL`,
          examFeeINR: 9999,
          examFeeUSD: 117.64,
          examDuration: 120,
          passingThreshold: 50,
        },
        {
          levelName: 'Expert Level',
          levelCode: `${prefix}-EL`,
          examFeeINR: 14999,
          examFeeUSD: 176.47,
          examDuration: 150,
          passingThreshold: 50,
        },
      ]);
    }

    const patternConfig = cert.examPatternConfig || {};
    setDefaultExamPattern(patternConfig.pattern || cert.examPattern || 'MCQ (Single Correct)');
    setTotalQuestions(patternConfig.totalQuestions || 50);
    setQuestionMarks(patternConfig.questionMarks || 2);
    setEnableNegativeMarking(patternConfig.enableNegativeMarking || false);
    setNegativeMarksPercentage(patternConfig.negativeMarksPercentage || 0);

    setDescription(cert.description || '');
    setEligibility(cert.eligibility || '');
  };

  // Helper for Level Pill Styling
  const getLevelPillStyle = (lvlName: string) => {
    const l = (lvlName || '').toLowerCase();
    if (l.includes('foundation') || l.includes('associate')) {
      return 'bg-[#DCFCE7] text-[#15803D] border-[#86EFAC]';
    }
    if (l.includes('professional')) {
      return 'bg-[#DBEAFE] text-[#1E40AF] border-[#93C5FD]';
    }
    return 'bg-[#F3E8FF] text-[#7E22CE] border-[#D8B4FE]';
  };

  // Create Certification
  const handleCreateCertification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    try {
      setSubmitting(true);

      const parsedLevels = modalLevels.map((lvl) => {
        const inr = Number(lvl.examFeeINR ?? 0) || 0;
        const usd =
          lvl.examFeeUSD !== undefined && lvl.examFeeUSD !== ''
            ? Number(lvl.examFeeUSD)
            : Math.round((inr / (exchangeRate || 85)) * 100) / 100;
        return {
          ...lvl,
          examFee: inr,
          examFeeINR: inr,
          examFeeUSD: usd,
          examDuration: Number(lvl.examDuration) || 90,
          passingThreshold: Number(lvl.passingThreshold) || 50,
        };
      });

      const primaryLevel = parsedLevels[1] || parsedLevels[0];

      const payload = {
        name: name.trim(),
        code: code.trim().toUpperCase(),
        domain,
        domainId,
        status,
        levels: parsedLevels,
        examFee: primaryLevel.examFeeINR,
        examFeeINR: primaryLevel.examFeeINR,
        examFeeUSD: primaryLevel.examFeeUSD,
        exchangeRate: exchangeRate || 85,
        duration: `${primaryLevel.examDuration} Minutes`,
        examDuration: primaryLevel.examDuration,
        passingCriteria: primaryLevel.passingThreshold,
        passingThreshold: primaryLevel.passingThreshold,
        examPatternConfig: {
          pattern: defaultExamPattern,
          totalQuestions: Number(totalQuestions) || 50,
          questionMarks: Number(questionMarks) || 2,
          enableNegativeMarking,
          negativeMarksPercentage: Number(negativeMarksPercentage) || 0,
        },
        examPattern: defaultExamPattern,
        description: description.trim(),
        eligibility: eligibility.trim(),
      };

      const res = await api.createCertification(payload);
      if (res.success && res.certification) {
        setShowAddModal(false);
        showFeedback(`Certification "${payload.code}" published successfully!`);
        window.dispatchEvent(new CustomEvent('aicqb_certifications_updated', { detail: res.certification }));
        await loadCertifications();
      } else {
        showFeedback(res.message || 'Failed to create certification', 'error');
      }
    } catch (err: any) {
      showFeedback(err.message || 'Failed to create certification', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  // Update Certification
  const handleUpdateCertification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCert || submitting) return;

    try {
      setSubmitting(true);

      const parsedLevels = modalLevels.map((lvl) => {
        const inr = Number(lvl.examFeeINR ?? 0) || 0;
        const usd =
          lvl.examFeeUSD !== undefined && lvl.examFeeUSD !== ''
            ? Number(lvl.examFeeUSD)
            : Math.round((inr / (exchangeRate || 85)) * 100) / 100;
        return {
          ...lvl,
          examFee: inr,
          examFeeINR: inr,
          examFeeUSD: usd,
          examDuration: Number(lvl.examDuration) || 90,
          passingThreshold: Number(lvl.passingThreshold) || 50,
        };
      });

      const primaryLevel = parsedLevels[1] || parsedLevels[0];

      const payload = {
        name: name.trim(),
        code: code.trim().toUpperCase(),
        domain,
        domainId,
        status,
        levels: parsedLevels,
        examFee: primaryLevel.examFeeINR,
        examFeeINR: primaryLevel.examFeeINR,
        examFeeUSD: primaryLevel.examFeeUSD,
        exchangeRate: exchangeRate || 85,
        duration: `${primaryLevel.examDuration} Minutes`,
        examDuration: primaryLevel.examDuration,
        passingCriteria: primaryLevel.passingThreshold,
        passingThreshold: primaryLevel.passingThreshold,
        examPatternConfig: {
          pattern: defaultExamPattern,
          totalQuestions: Number(totalQuestions) || 50,
          questionMarks: Number(questionMarks) || 2,
          enableNegativeMarking,
          negativeMarksPercentage: Number(negativeMarksPercentage) || 0,
        },
        examPattern: defaultExamPattern,
        description: description.trim(),
        eligibility: eligibility.trim(),
      };

      const targetId = editingCert.id;
      const res = await api.updateCertification(targetId, payload);
      if (res.success && res.certification) {
        setEditingCert(null);
        showFeedback(`Certification "${payload.code}" updated successfully!`);
        window.dispatchEvent(new CustomEvent('aicqb_certifications_updated', { detail: res.certification }));
        await loadCertifications();
      } else {
        showFeedback(res.message || 'Failed to update certification', 'error');
      }
    } catch (err: any) {
      showFeedback(err.message || 'Failed to update certification', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Toast Feedback Notification Banner */}
      {feedback && (
        <div
          className={`p-4 rounded-xl border flex items-center justify-between shadow-sm animate-fadeIn ${feedback.type === 'success'
            ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
            : 'bg-rose-50 border-rose-300 text-rose-900'
            }`}
        >
          <div className="flex items-center space-x-2.5 text-xs font-bold">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-600 flex-shrink-0" />
            )}
            <span>{feedback.message}</span>
          </div>
          <button onClick={() => setFeedback(null)} className="text-gray-400 hover:text-gray-600 p-1 cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Header Section */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-[#0A1D37]">Certifications</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Create and manage AIICQB certifications, levels, exam fees and exam configuration.
          </p>
        </div>
        <div className="flex items-center space-x-2.5">
          <button
            onClick={handleOpenAddModal}
            className="px-4 py-2.5 bg-[#F47716] hover:bg-[#DC660E] text-white font-bold text-xs rounded-xl shadow-sm transition-all flex items-center space-x-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Add New Certification</span>
          </button>
        </div>
      </div>

      {/* 4 Pastel Dashboard Statistics Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="rounded-2xl p-4 sm:p-5 bg-gradient-to-br from-[#FFF3E6] to-[#FFECD9] border border-[#FDE2C8] flex items-center space-x-3.5">
          <div className="w-11 h-11 rounded-xl bg-white/90 text-[#F47716] border border-[#FDE2C8] flex items-center justify-center flex-shrink-0 shadow-sm">
            <Layers className="w-6 h-6" />
          </div>
          <div>
            <div className="text-[11px] font-bold text-[#0A1F3D]">Total Certifications</div>
            <div className="text-2xl font-black text-[#0A1F3D] leading-tight mt-0.5">
              {stats.total || certifications.length}
            </div>
          </div>
        </div>

        <div className="rounded-2xl p-4 sm:p-5 bg-gradient-to-br from-[#EAF4FF] to-[#E0EEFF] border border-[#D4E7FC] flex items-center space-x-3.5">
          <div className="w-11 h-11 rounded-xl bg-white/90 text-[#2563EB] border border-[#D4E7FC] flex items-center justify-center flex-shrink-0 shadow-sm">
            <Award className="w-6 h-6" />
          </div>
          <div>
            <div className="text-[11px] font-bold text-[#0A1F3D]">Active Certifications</div>
            <div className="text-2xl font-black text-[#0A1F3D] leading-tight mt-0.5">{stats.active}</div>
          </div>
        </div>

        <div className="rounded-2xl p-4 sm:p-5 bg-gradient-to-br from-[#EAFBF0] to-[#DFF7E8] border border-[#CEF2DB] flex items-center space-x-3.5">
          <div className="w-11 h-11 rounded-xl bg-white/90 text-[#16A34A] border border-[#CEF2DB] flex items-center justify-center flex-shrink-0 shadow-sm">
            <Clock className="w-6 h-6" />
          </div>
          <div>
            <div className="text-[11px] font-bold text-[#0A1F3D]">Draft Certifications</div>
            <div className="text-2xl font-black text-[#0A1F3D] leading-tight mt-0.5">
              {certifications.filter((c: any) => String(c.status || '').toLowerCase() === 'draft').length}
            </div>
          </div>
        </div>

        <div className="rounded-2xl p-4 sm:p-5 bg-gradient-to-br from-[#F3EEFF] to-[#ECE4FF] border border-[#E4DAFC] flex items-center space-x-3.5">
          <div className="w-11 h-11 rounded-xl bg-white/90 text-[#7C3AED] border border-[#E4DAFC] flex items-center justify-center flex-shrink-0 shadow-sm">
            <Power className="w-6 h-6" />
          </div>
          <div>
            <div className="text-[11px] font-bold text-[#0A1F3D]">Inactive Certifications</div>
            <div className="text-2xl font-black text-[#0A1F3D] leading-tight mt-0.5">{stats.inactive}</div>
          </div>
        </div>
      </div>

      {/* CERTIFICATIONS MAIN TABLE & FILTERS */}
      <div className="space-y-4">
        {/* Clean Filter Bar */}
        <div className="flex flex-col md:flex-row gap-3">
          <select
            value={selectedStatus}
            onChange={(e) => setSelectedStatus(e.target.value)}
            className="px-3.5 py-2.5 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none text-[#0A1D37] font-bold cursor-pointer shadow-sm"
          >
            <option value="All">All Status</option>
            <option value="Active">Active Only</option>
            <option value="Draft">Draft Only</option>
            <option value="Inactive">Inactive Only</option>
          </select>

          <select
            value={selectedDomain}
            onChange={(e) => setSelectedDomain(e.target.value)}
            className="px-3.5 py-2.5 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none text-[#0A1D37] font-bold cursor-pointer shadow-sm"
          >
            <option value="All">All Domains</option>
            {domains.map((d) => (
              <option key={d.id} value={d.name}>
                {d.name}
              </option>
            ))}
          </select>

          <select
            value={selectedLevel}
            onChange={(e) => setSelectedLevel(e.target.value)}
            className="px-3.5 py-2.5 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none text-[#0A1D37] font-bold cursor-pointer shadow-sm"
          >
            <option value="All">All Levels</option>
            <option value="Foundation Level">Foundation Level</option>
            <option value="Professional Level">Professional Level</option>
            <option value="Expert Level">Expert Level</option>
          </select>

          <select
            value={`${sortBy}_${sortOrder}`}
            onChange={(e) => {
              const [sb, so] = e.target.value.split('_');
              setSortBy(sb as any);
              setSortOrder(so as any);
            }}
            className="px-3.5 py-2.5 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none text-[#0A1D37] font-bold cursor-pointer shadow-sm"
          >
            <option value="createdAt_desc">Sort: Newest First</option>
            <option value="createdAt_asc">Sort: Oldest First</option>
            <option value="name_asc">Sort: Name (A-Z)</option>
            <option value="fee_desc">Sort: Fee (High to Low)</option>
            <option value="fee_asc">Sort: Fee (Low to High)</option>
          </select>

          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search by certification name, code, or domain..."
              className="w-full pl-9 pr-3.5 py-2.5 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#F47716]/25 focus:border-[#F47716] shadow-sm"
            />
          </div>
        </div>

        {/* Table */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="w-full">
            <table className="w-full table-fixed text-left text-[11px]">
              <thead className="bg-[#0A1D37] text-white font-bold text-[10.5px]">
                <tr>
                  <th className="py-3 px-2 text-center w-[4%]">#</th>
                  <th className="py-3 px-2 w-[13%]">Certification Code</th>
                  <th className="py-3 px-2 w-[15%]">Certification Name</th>
                  <th className="py-3 px-2 w-[14%]">Domain</th>
                  <th className="py-3 px-2 w-[12%]">Levels</th>
                  <th className="py-3 px-2 w-[13%]">Exam Fee (USD)</th>
                  <th className="py-3 px-2 text-center w-[9%]">Status</th>
                  <th className="py-3 px-2 w-[10%]">Updated / Created</th>
                  <th className="py-3 px-2 text-right w-[10%]">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading && certifications.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-12 text-center text-gray-400">
                      <Loader2 className="w-8 h-8 mx-auto animate-spin text-[#F47716] mb-2" />
                      <p className="font-semibold text-sm">Loading Certification Programs...</p>
                    </td>
                  </tr>
                ) : certifications.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-12 text-center text-gray-400">
                      <Award className="w-8 h-8 mx-auto text-gray-300 mb-2" />
                      <p className="font-semibold text-sm">No Certification Programs Found</p>
                      <p className="text-[11px] mt-0.5">Click "Add New Certification" to publish a new program.</p>
                    </td>
                  </tr>
                ) : (
                  certifications
                    .slice((currentPage - 1) * pageSize, currentPage * pageSize)
                    .map((cert, index) => {
                      const certLevels =
                        Array.isArray(cert.levels) && cert.levels.length > 0
                          ? cert.levels
                          : [
                            {
                              levelName: cert.level || 'Standard Level',
                              examFeeINR: Number(cert.examFeeINR ?? cert.examFee ?? 0),
                              examFeeUSD: Number(cert.examFeeUSD ?? 0),
                            },
                          ];

                      return (
                        <tr key={cert.id} className="hover:bg-slate-50/80 transition-colors">
                          {/* # */}
                          <td className="py-3.5 px-2 font-bold text-slate-600 text-center">
                            {(currentPage - 1) * pageSize + index + 1}
                          </td>

                          {/* CERTIFICATION CODE */}
                          <td className="py-3.5 px-2">
                            <span className="inline-block max-w-full truncate px-2 py-0.5 rounded-full bg-[#EEF2F7] border border-slate-200 font-mono font-bold text-[#0A1F3D] text-[10.5px]" title={cert.code}>
                              {cert.code}
                            </span>
                          </td>

                          {/* CERTIFICATION NAME */}
                          <td className="py-3.5 px-2 font-bold text-[#0A1F3D] text-[11.5px]" title={cert.name}>
                            {cert.name}
                          </td>

                          {/* DOMAIN */}
                          <td className="py-3.5 px-2">
                            <span className="inline-flex items-center px-2 py-0.5 rounded-lg bg-[#F8FAFC] border border-slate-200 text-slate-700 font-semibold text-[10.5px] max-w-full truncate" title={cert.domain}>
                              {cert.domain}
                            </span>
                          </td>

                          {/* LEVELS */}
                          <td className="py-3 px-2">
                            <div className="space-y-1.5">
                              {certLevels.map((lvl: any, lIdx: number) => {
                                const ln = String(lvl.levelName || '').toLowerCase();
                                const ringCol = ln.includes('expert')
                                  ? 'border-[#9333EA]'
                                  : ln.includes('professional')
                                    ? 'border-[#2563EB]'
                                    : 'border-[#16A34A]';
                                const badgeCol = ln.includes('expert')
                                  ? 'bg-[#F3E8FF] text-[#6B21A8] border-[#E9D5FF]'
                                  : ln.includes('professional')
                                    ? 'bg-[#DBEAFE] text-[#1D4ED8] border-[#BFDBFE]'
                                    : 'bg-[#DCFCE7] text-[#15803D] border-[#BBF7D0]';
                                return (
                                  <div key={lIdx}>
                                    <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${badgeCol}`}>
                                      <span className={`w-2 h-2 rounded-full border-2 ${ringCol}`} />
                                      <span>{(lvl.levelName || '').replace(' Level', '')}</span>
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          </td>

                          {/* EXAM FEE (USD) */}
                          <td className="py-3 px-2 whitespace-nowrap">
                            <div className="space-y-1.5 text-[10.5px] font-bold text-[#0A1D37] font-mono">
                              {certLevels.map((lvl: any, lIdx: number) => {
                                const usd = getUsdPrice({ examFeeUSD: lvl.examFeeUSD, examFeeINR: lvl.examFeeINR ?? lvl.examFee }, 0);
                                return (
                                  <div key={lIdx}>
                                    {usd > 0 ? `${formatUsd(usd)} USD` : '—'}
                                  </div>
                                );
                              })}
                            </div>
                          </td>

                          {/* STATUS */}
                          <td className="py-3.5 px-2 text-center whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => handleToggleStatus(cert.id)}
                              className={`inline-flex items-center space-x-1 px-2.5 py-0.5 rounded-full text-[10.5px] font-bold transition-all cursor-pointer ${
                                cert.status === 'Active'
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100'
                                  : String(cert.status || '').toLowerCase() === 'draft'
                                    ? 'bg-orange-50 text-amber-700 border border-orange-200'
                                    : 'bg-slate-100 text-slate-600 border border-slate-200 hover:bg-slate-200'
                              }`}
                              title={`Click to change status to ${cert.status === 'Active' ? 'Inactive' : 'Active'}`}
                            >
                              <CheckCircle2 className={`w-3 h-3 ${cert.status === 'Active' ? 'text-emerald-600' : 'text-slate-400'}`} />
                              <span>{cert.status || 'Inactive'}</span>
                            </button>
                          </td>

                          {/* LAST UPDATED / CREATED DATE */}
                          <td className="py-3.5 px-2 text-slate-600 font-medium text-[10.5px] whitespace-nowrap">
                            <div className="font-bold text-[#0A1D37]">
                              {(cert.updatedAt || cert.createdAt)
                                ? new Date(cert.updatedAt || cert.createdAt).toLocaleDateString('en-GB', {
                                    day: '2-digit',
                                    month: 'short',
                                    year: 'numeric',
                                  })
                                : '—'}
                            </div>
                            {cert.createdAt && cert.updatedAt && (
                              <div className="text-[9.5px] text-slate-400">
                                Cr:{' '}
                                {new Date(cert.createdAt).toLocaleDateString('en-GB', {
                                  day: '2-digit',
                                  month: 'short',
                                  year: '2-digit',
                                })}
                              </div>
                            )}
                          </td>

                          {/* ACTIONS */}
                          <td className="py-3.5 px-2 text-right">
                            <div className="inline-flex items-center gap-1 flex-wrap justify-end">
                              <button
                                type="button"
                                onClick={() => handleOpenEdit(cert)}
                                className="w-7 h-7 rounded-lg border border-slate-200 bg-white text-blue-600 hover:bg-blue-50 inline-flex items-center justify-center transition-colors cursor-pointer"
                                title="Edit Certification"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  navigator.clipboard?.writeText(cert.code || '');
                                  showFeedback(`Copied certification code ${cert.code}`);
                                }}
                                className="w-7 h-7 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 inline-flex items-center justify-center transition-colors cursor-pointer"
                                title="Copy Code"
                              >
                                <Copy className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTarget({ id: cert.id, code: cert.code, name: cert.name })}
                                className="w-7 h-7 rounded-lg border border-rose-200 bg-rose-50/50 text-rose-600 hover:bg-rose-100 inline-flex items-center justify-center transition-colors cursor-pointer"
                                title="Delete Certification"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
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
            totalRecords={certifications.length}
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

      {/* CREATE NEW CERTIFICATION PROGRAM MODAL (matching Image 1) */}
      {(showAddModal || editingCert) && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-4xl w-full p-6 sm:p-7 space-y-5 shadow-2xl border border-gray-200 max-h-[94vh] overflow-y-auto">
            {/* Modal Header (matching Image 1) */}
            <div className="border-b border-gray-200 pb-4">
              <div className="flex items-center justify-between mb-3">
                {/* AIICQB Board Logo Banner */}
                <div className="flex items-center space-x-2">
                  <div className="w-7 h-7 rounded-full bg-gradient-to-tr from-[#10264B] to-[#F47716] flex items-center justify-center text-white font-black text-xs">
                    <Award className="w-4 h-4 text-white" />
                  </div>
                  <span className="font-black text-xl tracking-tight text-[#10264B]">
                    AIICQB<sup className="text-[10px]">®</sup>
                  </span>
                  <span className="text-gray-300">|</span>
                  <span className="text-[10.5px] font-bold text-[#10264B] leading-tight">
                    AI International Certification &<br />
                    Qualification Board
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setShowAddModal(false);
                    setEditingCert(null);
                  }}
                  className="text-gray-400 hover:text-gray-600 p-1.5 rounded-lg hover:bg-gray-100 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Title & Subtitle */}
              <div className="flex items-center space-x-3">
                <div className="w-9 h-9 rounded-xl bg-orange-50 text-[#F47716] flex items-center justify-center font-bold flex-shrink-0">
                  <Award className="w-6 h-6 stroke-[2]" />
                </div>
                <div>
                  <h3 className="font-black text-lg text-[#10264B]">
                    {editingCert ? `Edit Certification Program (${editingCert.code})` : 'Create New Certification Program'}
                  </h3>
                  <p className="text-xs text-gray-500 font-medium">
                    AIICQB Official Certification Registry & Pricing Authority
                  </p>
                </div>
              </div>
            </div>

            <form
              onSubmit={editingCert ? handleUpdateCertification : handleCreateCertification}
              className="space-y-4 text-xs"
            >
              {/* SECTION A: Basic Certification Information */}
              <div className="bg-slate-50/70 border border-slate-200 rounded-xl p-4 space-y-3.5">
                <div className="flex items-center space-x-2 font-bold text-[#10264B] text-sm">
                  <FileText className="w-4 h-4 text-blue-600" />
                  <span>A. Basic Certification Information</span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block font-bold text-gray-700 mb-1 text-xs">Certification Name *</label>
                    <input
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Playwright Automation Testing + AI Testing"
                      className="w-full p-2.5 bg-white border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#F47716] focus:outline-none font-semibold text-gray-900 text-xs"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block font-bold text-gray-700 text-xs">Program Code (Auto-Generated) *</label>
                      {!editingCert && (
                        <button
                          type="button"
                          onClick={() => fetchAutoGeneratedCode(domain)}
                          className="text-[10px] text-[#F47716] hover:underline flex items-center space-x-0.5 cursor-pointer font-bold"
                          title="Regenerate unique code"
                        >
                          {generatingCode ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Sparkles className="w-3 h-3" />
                          )}
                          <span>Auto-Generate</span>
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <input
                        type="text"
                        readOnly
                        value={code}
                        className="w-full p-2.5 bg-slate-100 border border-gray-300 rounded-lg font-mono font-black text-[#F47716] text-xs cursor-not-allowed select-all pr-8"
                      />
                      <Lock className="w-3.5 h-3.5 text-gray-400 absolute right-3 top-3" />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block font-bold text-gray-700 mb-1 text-xs">Domain *</label>
                    <select
                      value={domain}
                      onChange={(e) => handleDomainChange(e.target.value)}
                      className="w-full p-2.5 bg-white border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#F47716] font-semibold text-gray-800 text-xs cursor-pointer"
                    >
                      {domains.map((dom) => (
                        <option key={dom.id} value={dom.name}>
                          {dom.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block font-bold text-gray-700 mb-1 text-xs">Status *</label>
                    <select
                      value={status}
                      onChange={(e) => setStatus(e.target.value as any)}
                      className={`w-full p-2.5 bg-white border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#F47716] font-bold text-xs cursor-pointer ${status === 'Active' ? 'text-green-700' : 'text-gray-700'
                        }`}
                    >
                      <option value="Active">● Active (Published)</option>
                      <option value="Inactive">● Inactive</option>
                      <option value="Draft">● Draft</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* SECTION B: Levels & Examination Pricing (matching Image 1) */}
              <div className="bg-orange-50/40 border border-orange-200 rounded-xl p-4 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center space-x-2">
                    <Layers className="w-4 h-4 text-[#F47716]" />
                    <span className="font-bold text-[#10264B] text-sm">B. Levels & Examination Pricing</span>
                    <span className="bg-[#F47716] text-white text-[10px] font-bold px-2.5 py-0.5 rounded-full">
                      Add multiple levels with different fees
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={handleAddLevelRow}
                    className="px-3 py-1.5 bg-[#F47716] hover:bg-[#DC660E] text-white font-bold text-xs rounded-lg shadow-sm transition-all flex items-center space-x-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Level</span>
                  </button>
                </div>

                {/* Interactive Dynamic Levels Table */}
                <div className="border border-orange-200 rounded-xl overflow-hidden bg-white shadow-sm">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-gray-700 font-bold border-b border-gray-200 text-[11px]">
                      <tr>
                        <th className="py-2.5 px-3 text-center">#</th>
                        <th className="py-2.5 px-3">Level Name *</th>
                        <th className="py-2.5 px-3">Level Code</th>
                        <th className="py-2.5 px-3">Exam Fee (INR) *</th>
                        <th className="py-2.5 px-3">Exam Fee (USD) *</th>
                        <th className="py-2.5 px-3">Exam Duration (Minutes) *</th>
                        <th className="py-2.5 px-3">Passing Threshold (%) *</th>
                        <th className="py-2.5 px-3 text-center">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {modalLevels.map((lvl, idx) => (
                        <tr key={idx} className="hover:bg-slate-50/60">
                          {/* # */}
                          <td className="py-2.5 px-3 font-bold text-gray-600 text-center">{idx + 1}</td>

                          {/* Level Name with Pill Styling */}
                          <td className="py-2.5 px-3">
                            <select
                              value={lvl.levelName}
                              onChange={(e) => {
                                const val = e.target.value;
                                const prefix = code.split('-')[1] || 'AT';
                                let suffix = 'PL';
                                const lLower = val.toLowerCase();
                                if (lLower.includes('foundation')) suffix = 'FL';
                                else if (lLower.includes('associate')) suffix = 'AL';
                                else if (lLower.includes('advanced')) suffix = 'AL';
                                else if (lLower.includes('expert')) suffix = 'EL';

                                setModalLevels((prev) => {
                                  const next = [...prev];
                                  next[idx] = {
                                    ...next[idx],
                                    levelName: val,
                                    levelCode: `${prefix}-${suffix}`,
                                  };
                                  return next;
                                });
                              }}
                              className={`px-3 py-1.5 rounded-lg font-bold text-xs border cursor-pointer focus:outline-none ${getLevelPillStyle(
                                lvl.levelName
                              )}`}
                            >
                              <option value="Foundation Level">Foundation Level</option>
                              <option value="Professional Level">Professional Level</option>
                              <option value="Expert Level">Expert Level</option>
                            </select>
                          </td>

                          {/* Level Code */}
                          <td className="py-2.5 px-3">
                            <input
                              type="text"
                              value={lvl.levelCode}
                              onChange={(e) => {
                                const val = e.target.value.toUpperCase();
                                setModalLevels((prev) => {
                                  const next = [...prev];
                                  next[idx] = { ...next[idx], levelCode: val };
                                  return next;
                                });
                              }}
                              placeholder="AT-FL"
                              className="w-24 p-1.5 bg-slate-50 border border-gray-300 rounded-lg font-mono font-bold text-gray-800 text-center"
                            />
                          </td>

                          {/* Exam Fee (INR) */}
                          <td className="py-2.5 px-3">
                            <div className="relative">
                              <span className="absolute left-2.5 top-2 font-bold text-gray-500">₹</span>
                              <input
                                type="number"
                                required
                                min={0}
                                value={lvl.examFeeINR}
                                onChange={(e) => handleLevelINRChange(idx, e.target.value)}
                                className="w-28 pl-6 pr-2 py-1.5 bg-white border border-gray-300 rounded-lg font-bold text-gray-900"
                              />
                            </div>
                          </td>

                          {/* Exam Fee (USD) */}
                          <td className="py-2.5 px-3">
                            <div className="relative">
                              <span className="absolute left-2.5 top-2 font-bold text-gray-500">$</span>
                              <input
                                type="number"
                                step="0.01"
                                min={0}
                                value={lvl.examFeeUSD}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setModalLevels((prev) => {
                                    const next = [...prev];
                                    next[idx] = { ...next[idx], examFeeUSD: val };
                                    return next;
                                  });
                                }}
                                className="w-24 pl-6 pr-2 py-1.5 bg-white border border-gray-300 rounded-lg font-bold text-gray-900"
                              />
                            </div>
                          </td>

                          {/* Exam Duration */}
                          <td className="py-2.5 px-3">
                            <input
                              type="number"
                              required
                              min={10}
                              max={300}
                              value={lvl.examDuration}
                              onChange={(e) => {
                                const val = e.target.value;
                                setModalLevels((prev) => {
                                  const next = [...prev];
                                  next[idx] = { ...next[idx], examDuration: val };
                                  return next;
                                });
                              }}
                              className="w-20 p-1.5 bg-white border border-gray-300 rounded-lg font-bold text-center text-gray-900"
                            />
                          </td>

                          {/* Passing Threshold */}
                          <td className="py-2.5 px-3">
                            <input
                              type="number"
                              required
                              min={0}
                              max={100}
                              value={lvl.passingThreshold}
                              onChange={(e) => {
                                const val = e.target.value;
                                setModalLevels((prev) => {
                                  const next = [...prev];
                                  next[idx] = { ...next[idx], passingThreshold: val };
                                  return next;
                                });
                              }}
                              className="w-18 p-1.5 bg-white border border-gray-300 rounded-lg font-bold text-center text-gray-900"
                            />
                          </td>

                          {/* Actions */}
                          <td className="py-2.5 px-3 text-center whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => handleDeleteLevelRow(idx)}
                              className="p-1 text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded-md transition-colors cursor-pointer"
                              title="Delete Level"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* SECTION C: Examination Configuration (matching Image 1) */}
              <div className="bg-slate-50/70 border border-slate-200 rounded-xl p-4 space-y-3.5">
                <div className="flex items-center space-x-2 font-bold text-[#10264B] text-sm">
                  <Settings className="w-4 h-4 text-slate-600" />
                  <span>C. Examination Configuration</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block font-bold text-gray-700 mb-1 text-xs">Default Exam Pattern *</label>
                    <select
                      value={defaultExamPattern}
                      onChange={(e) => setDefaultExamPattern(e.target.value)}
                      className="w-full p-2.5 bg-white border border-gray-300 rounded-lg font-semibold text-gray-800 text-xs cursor-pointer"
                    >
                      <option value="MCQ (Single Correct)">MCQ (Single Correct)</option>
                      <option value="Multiple Choice (Multiple Correct)">Multiple Choice (Multiple Correct)</option>
                      <option value="Hands-on Scenario / Coding">Hands-on Scenario / Coding</option>
                    </select>
                  </div>

                  <div>
                    <label className="block font-bold text-gray-700 mb-1 text-xs">Total Questions *</label>
                    <input
                      type="number"
                      required
                      min={5}
                      max={200}
                      value={totalQuestions}
                      onChange={(e) => setTotalQuestions(e.target.value)}
                      className="w-full p-2.5 bg-white border border-gray-300 rounded-lg font-bold text-gray-900 text-xs"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-gray-700 mb-1 text-xs">Question Marks *</label>
                    <input
                      type="number"
                      required
                      min={1}
                      max={10}
                      value={questionMarks}
                      onChange={(e) => setQuestionMarks(e.target.value)}
                      className="w-full p-2.5 bg-white border border-gray-300 rounded-lg font-bold text-gray-900 text-xs"
                    />
                  </div>
                </div>

                <div className="flex items-center space-x-4 pt-1">
                  <label className="flex items-center space-x-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={enableNegativeMarking}
                      onChange={(e) => setEnableNegativeMarking(e.target.checked)}
                      className="w-4 h-4 text-[#F47716] rounded border-gray-300 focus:ring-[#F47716]"
                    />
                    <span className="font-bold text-gray-700 text-xs">Enable negative marking</span>
                  </label>

                  {enableNegativeMarking && (
                    <div className="flex items-center space-x-1.5">
                      <span className="font-semibold text-gray-600 text-xs">Negative Marks (%):</span>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={negativeMarksPercentage}
                        onChange={(e) => setNegativeMarksPercentage(e.target.value)}
                        className="w-18 p-1 bg-white border border-gray-300 rounded-lg font-bold text-center text-xs"
                      />
                      <span className="font-bold text-gray-500">%</span>
                    </div>
                  )}
                </div>
              </div>

              {/* SECTION D: Additional Details (matching Image 1) */}
              <div className="bg-slate-50/70 border border-slate-200 rounded-xl p-4 space-y-3.5">
                <div className="flex items-center space-x-2 font-bold text-[#10264B] text-sm">
                  <Bookmark className="w-4 h-4 text-slate-600" />
                  <span>D. Additional Details</span>
                </div>

                <div>
                  <label className="block font-bold text-gray-700 mb-1 text-xs">Program Description *</label>
                  <textarea
                    rows={2}
                    required
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Industry-focused certification in Playwright Automation Testing with AI-powered testing concepts."
                    className="w-full p-2.5 bg-white border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#F47716] focus:outline-none text-xs"
                  />
                </div>

                <div>
                  <label className="block font-bold text-gray-700 mb-1 text-xs">Eligibility Criteria</label>
                  <textarea
                    rows={2}
                    value={eligibility}
                    onChange={(e) => setEligibility(e.target.value)}
                    placeholder="Basic knowledge of Testing, JavaScript/TypeScript and Web Applications."
                    className="w-full p-2.5 bg-white border border-gray-300 rounded-lg text-xs"
                  />
                </div>
              </div>

              {/* Modal Footer (matching Image 1) */}
              <div className="flex items-center justify-end space-x-3 pt-4 border-t border-gray-200">
                <button
                  type="button"
                  onClick={() => {
                    setShowAddModal(false);
                    setEditingCert(null);
                  }}
                  className="px-6 py-2.5 bg-white hover:bg-gray-100 text-gray-700 border border-gray-300 font-bold rounded-xl cursor-pointer text-xs transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-6 py-2.5 bg-[#F47716] hover:bg-[#DC660E] text-white font-bold rounded-xl shadow-sm transition-all flex items-center space-x-2 cursor-pointer disabled:opacity-60 text-xs"
                >
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4 stroke-[2.5]" />
                  )}
                  <span>{submitting ? 'Saving Program...' : 'Save Program'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Permanent Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-start space-x-3">
              <div className="w-10 h-10 rounded-xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center flex-shrink-0">
                <AlertCircle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-black text-[#0A1D37]">Delete Certification Program</h3>
                <p className="text-xs text-slate-600 mt-1">
                  Are you sure you want to permanently delete <strong>{deleteTarget.name}</strong> ({deleteTarget.code})?
                  This action cannot be undone and removes it from the database.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-slate-700 font-bold text-xs hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDeleteCertification}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {deleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{deleting ? 'Deleting...' : 'Delete Permanently'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
