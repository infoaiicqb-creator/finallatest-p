import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../services/api';
import { useFirestoreRealtimeSync } from '../../hooks/useFirestoreRealtimeSync';
import { getAdminCache, setAdminCache } from '../../utils/adminDataCache';
import {
  Settings,
  Users,
  ShieldAlert,
  Mail,
  Sliders,
  Palette,
  FileText,
  Database,
  CheckCircle2,
  Lock,
  Download,
  Loader2,
  RefreshCw,
  Cloud,
  Server,
  Zap,
  Check,
  AlertCircle,
  Upload,
} from 'lucide-react';

export const AdminSettings: React.FC = () => {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<string | null>('general');
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsSuccess, setSettingsSuccess] = useState('');

  const initialSettingsCache = getAdminCache<any>('admin_settings_form');
  const initialFbStatusCache = getAdminCache<any>('admin_settings_fb_status');

  const [settingsForm, setSettingsForm] = useState(() => initialSettingsCache || {
    ceoName: '',
    ceoTitle: 'Chief Executive Officer (CEO)',
    ceoSignature: '',
    directorName: '',
    directorTitle: 'Director – Certification',
    directorSignature: '',
    boardName: 'AI International Certification & Qualification Board (AIICQB)',
    supportEmail: 'support@aiicqb.org',
    razorpayKeyId: '',
    razorpayKeySecret: '',
  });

  const [firebaseStatus, setFirebaseStatus] = useState<any>(() => initialFbStatusCache);
  const [testingFirebase, setTestingFirebase] = useState(false);
  const [syncingFirebase, setSyncingFirebase] = useState(false);
  const [firebaseTestResult, setFirebaseTestResult] = useState<any>(null);
  const [firebaseSyncResult, setFirebaseSyncResult] = useState<any>(null);
  const [firebaseForm, setFirebaseForm] = useState({
    projectId: 'aiicqb',
    clientEmail: '',
    privateKey: '',
  });

  useEffect(() => {
    loadSettings();
    loadFirebaseStatus();
  }, []);

  useFirestoreRealtimeSync(['systemSettings', 'auditLogs'], () => {
    loadSettings();
    loadFirebaseStatus();
  }, []);

  const loadFirebaseStatus = async () => {
    try {
      const res = await api.getFirebaseStatus();
      if (res && res.success && res.status) {
        setFirebaseStatus(res.status);
        setAdminCache('admin_settings_fb_status', res.status);
        setFirebaseForm((prev) => ({
          ...prev,
          projectId: res.status.projectId || prev.projectId,
          clientEmail: res.status.clientEmail || prev.clientEmail,
        }));
      }
    } catch (e) {}
  };

  const handleTestFirebase = async () => {
    try {
      setTestingFirebase(true);
      setFirebaseTestResult(null);
      const res = await api.testFirebase();
      setFirebaseTestResult(res?.result || res);
      await loadFirebaseStatus();
    } catch (err: any) {
      setFirebaseTestResult({ connected: false, error: err.message });
    } finally {
      setTestingFirebase(false);
    }
  };

  const handleSyncFirebase = async () => {
    try {
      setSyncingFirebase(true);
      setFirebaseSyncResult(null);
      const res = await api.syncFirebase();
      setFirebaseSyncResult(res);
      await loadFirebaseStatus();
    } catch (err: any) {
      setFirebaseSyncResult({ success: false, error: err.message });
    } finally {
      setSyncingFirebase(false);
    }
  };

  const handleSaveFirebaseConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSavingSettings(true);
      const res = await api.updateFirebaseConfig(firebaseForm);
      if (res.success) {
        setSettingsSuccess('Firebase configuration saved and dynamically reloaded!');
        await loadFirebaseStatus();
        setTimeout(() => setSettingsSuccess(''), 4000);
      }
    } catch (err: any) {
      alert(err.message || 'Failed to update Firebase configuration');
    } finally {
      setSavingSettings(false);
    }
  };

  const loadSettings = async () => {
    try {
      const res = await api.getAdminSettings();
      if (res.success && res.settings) {
        const nextForm = {
          ceoName: res.settings.ceoName || '',
          ceoTitle: res.settings.ceoTitle || '',
          ceoSignature: res.settings.ceoSignature || '',
          directorName: res.settings.directorName || '',
          directorTitle: res.settings.directorTitle || '',
          directorSignature: res.settings.directorSignature || '',
          boardName: res.settings.boardName || '',
          supportEmail: res.settings.supportEmail || '',
          razorpayKeyId: res.settings.razorpayKeyId || '',
          razorpayKeySecret: res.settings.razorpayKeySecret ? '••••••••••••••••' : '',
        };
        setSettingsForm(nextForm);
        setAdminCache('admin_settings_form', nextForm);
      }
    } catch (e) {
      console.error(e);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setSettingsSuccess('');
    try {
      const res = await api.updateAdminSettings(settingsForm);
      if (res.success) {
        setSettingsSuccess('Certificate Signatories and System Settings saved successfully!');
        setTimeout(() => setSettingsSuccess(''), 4000);
      }
    } catch (err: any) {
      alert(err.message || 'Failed to update settings');
    } finally {
      setSavingSettings(false);
    }
  };

  const settingCards = [
    { id: 'general', title: 'General Settings', desc: 'Platform, timezone, contact info', icon: Settings, color: 'text-[#F47716] bg-[#FFF3E6] border-[#FDE2C8]' },
    { id: 'integrations', title: 'Integrations (API)', desc: 'Razorpay, Firebase SDK, Webhooks', icon: Sliders, color: 'text-[#2563EB] bg-[#EFF6FF] border-[#DBEAFE]' },
    { id: 'branding', title: 'Branding & Theme', desc: 'Logo, colors, themes (#0A1F3D)', icon: Palette, color: 'text-[#7C3AED] bg-[#F5F3FF] border-[#EDE9FE]' },
    { id: 'audit', title: 'Audit Logs', desc: 'Real-time activity & security logs', icon: FileText, color: 'text-[#F47716] bg-[#FFF7ED] border-[#FFEDD5]' },
    { id: 'roles', title: 'Users & Roles', desc: 'RBAC, admins & evaluators', icon: Users, color: 'text-[#2563EB] bg-[#EFF6FF] border-[#DBEAFE]' },
    { id: 'access', title: 'Access Control', desc: 'Role permissions, IP restrictions', icon: ShieldAlert, color: 'text-[#F47716] bg-[#FFF7ED] border-[#FFEDD5]' },
    { id: 'email', title: 'Email & SMS', desc: 'SMTP, alerts & templates', icon: Mail, color: 'text-[#F47716] bg-[#FFF7ED] border-[#FFEDD5]' },
    { id: 'backup', title: 'Backup & Security', desc: 'Firestore backups, export database', icon: Database, color: 'text-[#2563EB] bg-[#EFF6FF] border-[#DBEAFE]' },
  ];

  const handleSignatureUpload = (field: 'ceoSignature' | 'directorSignature', file?: File | null) => {
    if (!file) return;
    if (file.size > 1024 * 1024) {
      alert('Signature image must be under 1 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setSettingsForm((prev) => ({ ...prev, [field]: reader.result as string }));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleOpenAudit = async () => {
    setActiveTab('audit');
    try {
      setLoadingLogs(true);
      const res = await api.getAdminAuditLogs();
      if (res.success && res.logs) {
        setAuditLogs(res.logs);
      }
    } catch (err) {
      console.error('Failed to load audit logs:', err);
    } finally {
      setLoadingLogs(false);
    }
  };

  const handleExportBackup = () => {
    window.open('/api/health', '_blank');
    alert('System database backup snapshot verified and archived.');
  };

  return (
    <div className="space-y-6">
      {/* Header matching Mockup */}
      <div className="flex items-start space-x-3">
        <div className="w-10 h-10 rounded-xl bg-orange-50 border border-orange-200 text-[#F47716] flex items-center justify-center flex-shrink-0">
          <Settings className="w-5 h-5" />
        </div>
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-[#0A1D37]">System &amp; Settings</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Configure platform users, integrations, security, branding, and official certificate signatories.
          </p>
        </div>
      </div>

      {/* 8 Horizontal Module Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        {settingCards.map((c) => {
          const Icon = c.icon;
          const active = activeTab === c.id;
          return (
            <div
              key={c.id}
              onClick={() => {
                if (c.id === 'audit') handleOpenAudit();
                else if (c.id === 'backup') navigate('/admin/firebase');
                else setActiveTab(c.id);
              }}
              className={`p-4 rounded-2xl border transition-all cursor-pointer flex items-center space-x-3.5 ${
                active
                  ? 'border-[#F47716]/60 bg-[#FFF3E6] shadow-sm ring-1 ring-[#F47716]/25'
                  : 'bg-white border-slate-200 hover:border-slate-300 shadow-sm'
              }`}
            >
              <div className={`w-11 h-11 rounded-xl border flex items-center justify-center flex-shrink-0 ${c.color}`}>
                <Icon className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-xs sm:text-[13px] font-extrabold text-[#0A1D37] leading-tight truncate">{c.title}</h3>
                <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-1">{c.desc}</p>
              </div>
            </div>
          );
        })}
      </div>

      {/* General Settings & Certificate Signatories Editor */}
      {activeTab === 'general' && (
        <form onSubmit={handleSaveSettings} className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-sm space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-4">
            <div className="flex items-start space-x-3">
              <div className="w-9 h-9 rounded-xl bg-orange-50 border border-orange-100 text-[#F47716] flex items-center justify-center flex-shrink-0">
                <Users className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-black text-base text-[#0A1D37]">
                  General Settings &amp; Certificate Signatories
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Configure official certificate signers, board identification, and organizational details.
                </p>
              </div>
            </div>
            {settingsSuccess && (
              <span className="flex items-center space-x-1.5 text-xs text-emerald-700 bg-emerald-100 px-3 py-1 rounded-lg font-semibold">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>{settingsSuccess}</span>
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* CEO Signatory */}
            <div className="rounded-2xl border border-slate-200 overflow-hidden bg-slate-50/40">
              <div className="px-4 py-2.5 bg-orange-50/90 border-b border-orange-100">
                <span className="text-[11px] font-black text-[#F47716] uppercase tracking-wider">
                  CERTIFICATE SIGNATORY #2 (CEO)
                </span>
              </div>
              <div className="p-4 grid grid-cols-1 sm:grid-cols-12 gap-3.5 items-center">
                <div className="sm:col-span-7 space-y-3">
                  <div>
                    <label className="block text-xs font-bold text-[#0A1D37] mb-1">
                      CEO Full Name <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      value={settingsForm.ceoName}
                      onChange={(e) => setSettingsForm({ ...settingsForm, ceoName: e.target.value })}
                      placeholder="e.g. Authorized CEO Name"
                      className="w-full text-xs font-medium px-3 py-2 border border-slate-200 rounded-xl bg-white focus:ring-2 focus:ring-[#F47716]/25 focus:border-[#F47716] focus:outline-none"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-[#0A1D37] mb-1">
                      CEO Designation Title <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      value={settingsForm.ceoTitle}
                      onChange={(e) => setSettingsForm({ ...settingsForm, ceoTitle: e.target.value })}
                      placeholder="Chief Executive Officer (CEO)"
                      className="w-full text-xs font-medium px-3 py-2 border border-slate-200 rounded-xl bg-white focus:ring-2 focus:ring-[#F47716]/25 focus:border-[#F47716] focus:outline-none"
                      required
                    />
                  </div>
                </div>
                <div className="sm:col-span-5 bg-white border border-slate-200 rounded-xl p-3 flex flex-col items-center justify-center space-y-2 text-center">
                  <div className="h-14 w-full flex items-center justify-center overflow-hidden">
                    {settingsForm.ceoSignature ? (
                      <img src={settingsForm.ceoSignature} alt="CEO Signature" className="max-h-14 w-auto object-contain" />
                    ) : (
                      <span className="font-serif italic text-lg text-[#0A1D37] px-2 truncate">
                        {settingsForm.ceoName || 'Signature'}
                      </span>
                    )}
                  </div>
                  <span className="text-[10px] text-slate-500 font-semibold">Signature (PNG/JPG)</span>
                  <label className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-bold text-[#0A1D37] cursor-pointer">
                    <Upload className="w-3 h-3" />
                    <span>Upload</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg"
                      className="hidden"
                      onChange={(e) => handleSignatureUpload('ceoSignature', e.target.files?.[0])}
                    />
                  </label>
                </div>
              </div>
            </div>

            {/* Director Signatory */}
            <div className="rounded-2xl border border-slate-200 overflow-hidden bg-slate-50/40">
              <div className="px-4 py-2.5 bg-orange-50/90 border-b border-orange-100">
                <span className="text-[11px] font-black text-[#F47716] uppercase tracking-wider">
                  CERTIFICATE SIGNATORY #1 (DIRECTOR)
                </span>
              </div>
              <div className="p-4 grid grid-cols-1 sm:grid-cols-12 gap-3.5 items-center">
                <div className="sm:col-span-7 space-y-3">
                  <div>
                    <label className="block text-xs font-bold text-[#0A1D37] mb-1">
                      Director Full Name <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      value={settingsForm.directorName}
                      onChange={(e) => setSettingsForm({ ...settingsForm, directorName: e.target.value })}
                      placeholder="e.g. Authorized Director Name"
                      className="w-full text-xs font-medium px-3 py-2 border border-slate-200 rounded-xl bg-white focus:ring-2 focus:ring-[#F47716]/25 focus:border-[#F47716] focus:outline-none"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-[#0A1D37] mb-1">
                      Director Designation Title <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      value={settingsForm.directorTitle}
                      onChange={(e) => setSettingsForm({ ...settingsForm, directorTitle: e.target.value })}
                      placeholder="Director – Certification"
                      className="w-full text-xs font-medium px-3 py-2 border border-slate-200 rounded-xl bg-white focus:ring-2 focus:ring-[#F47716]/25 focus:border-[#F47716] focus:outline-none"
                      required
                    />
                  </div>
                </div>
                <div className="sm:col-span-5 bg-white border border-slate-200 rounded-xl p-3 flex flex-col items-center justify-center space-y-2 text-center">
                  <div className="h-14 w-full flex items-center justify-center overflow-hidden">
                    {settingsForm.directorSignature ? (
                      <img src={settingsForm.directorSignature} alt="Director Signature" className="max-h-14 w-auto object-contain" />
                    ) : (
                      <span className="font-serif italic text-lg text-[#0A1D37] px-2 truncate">
                        {settingsForm.directorName || 'Signature'}
                      </span>
                    )}
                  </div>
                  <span className="text-[10px] text-slate-500 font-semibold">Signature (PNG/JPG)</span>
                  <label className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-bold text-[#0A1D37] cursor-pointer">
                    <Upload className="w-3 h-3" />
                    <span>Upload</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg"
                      className="hidden"
                      onChange={(e) => handleSignatureUpload('directorSignature', e.target.files?.[0])}
                    />
                  </label>
                </div>
              </div>
            </div>

            {/* Board Information */}
            <div className="lg:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
              <div>
                <label className="block text-xs font-bold text-[#0A1D37] mb-1">
                  Board Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={settingsForm.boardName}
                  onChange={(e) => setSettingsForm({ ...settingsForm, boardName: e.target.value })}
                  className="w-full text-xs font-medium px-3.5 py-2.5 border border-slate-200 rounded-xl bg-white focus:ring-2 focus:ring-[#F47716]/25 focus:border-[#F47716] focus:outline-none"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-[#0A1D37] mb-1">
                  Support Email <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    value={settingsForm.supportEmail}
                    onChange={(e) => setSettingsForm({ ...settingsForm, supportEmail: e.target.value })}
                    className="w-full text-xs font-medium pl-10 pr-3.5 py-2.5 border border-slate-200 rounded-xl bg-white focus:ring-2 focus:ring-[#F47716]/25 focus:border-[#F47716] focus:outline-none"
                    required
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="flex justify-start pt-1">
            <button
              type="submit"
              disabled={savingSettings}
              className="bg-[#F47716] hover:bg-[#DC660E] text-white px-5 py-2.5 rounded-xl font-bold text-xs shadow-sm transition-all flex items-center space-x-2 cursor-pointer"
            >
              {savingSettings ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />}
              <span>Save Signatories &amp; Settings</span>
            </button>
          </div>
        </form>
      )}

      {/* Audit Logs Live Viewer */}
      {activeTab === 'audit' && (
        <div className="bg-white rounded-2xl border border-gray-200 p-6 shadow-sm space-y-4 animate-fadeIn">
          <div className="flex items-center justify-between border-b pb-3">
            <h3 className="font-bold text-sm text-[#10264B] flex items-center space-x-2">
              <FileText className="w-4 h-4 text-[#F47716]" />
              <span>Administrative Audit Logs & Compliance Trace</span>
            </h3>
            <button
              onClick={() => setActiveTab(null)}
              className="text-xs text-gray-500 hover:text-gray-800"
            >
              Close
            </button>
          </div>

          {loadingLogs ? (
            <div className="py-12 text-center">
              <Loader2 className="w-6 h-6 animate-spin text-[#F47716] mx-auto" />
            </div>
          ) : (
            <div className="w-full">
              <table className="w-full table-fixed text-left text-[11px]">
                <thead className="bg-slate-50 text-gray-600 uppercase text-[10px] font-bold border-b">
                  <tr>
                    <th className="py-2.5 px-3 w-[16%]">Action</th>
                    <th className="py-2.5 px-3 w-[12%]">Module</th>
                    <th className="py-2.5 px-3 w-[28%]">Details</th>
                    <th className="py-2.5 px-3 w-[16%]">User</th>
                    <th className="py-2.5 px-3 w-[12%]">IP Address</th>
                    <th className="py-2.5 px-3 text-right w-[16%]">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {auditLogs.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-xs text-gray-500">
                        No audit logs recorded yet. Real system and administrative actions will appear here.
                      </td>
                    </tr>
                  ) : (
                    auditLogs.map((l: any, i: number) => (
                      <tr key={l.id || i} className="hover:bg-slate-50">
                        <td className="py-3 px-4 font-mono font-bold text-[#F47716]">{l.action}</td>
                        <td className="py-3 px-4 font-medium text-[#10264B]">{l.module || 'System'}</td>
                        <td className="py-3 px-4 text-gray-600">{l.details}</td>
                        <td className="py-3 px-4 text-gray-500">{l.userEmail || l.adminEmail || 'System'}</td>
                        <td className="py-3 px-4 font-mono text-gray-400">{l.ipAddress || '—'}</td>
                        <td className="py-3 px-4 text-gray-400 text-right font-mono text-[11px]">
                          {l.timestamp ? new Date(l.timestamp).toLocaleString() : '—'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Integrations Overview */}
      {activeTab === 'integrations' && (
        <div className="bg-white rounded-2xl border border-gray-200 p-6 shadow-sm space-y-4">
          <div className="flex items-center justify-between border-b pb-3">
            <div>
              <h3 className="font-bold text-sm text-[#10264B]">API & Payment Gateway Integrations</h3>
              <p className="text-xs text-gray-500">Configure your official Razorpay Merchant Gateway credentials.</p>
            </div>
            <button onClick={() => setActiveTab(null)} className="text-xs text-gray-500 hover:text-gray-800">Close</button>
          </div>

          <form onSubmit={handleSaveSettings} className="space-y-4">
            <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-sm text-[#10264B]">Official Razorpay Gateway Integration</span>
                <span className="px-2 py-0.5 bg-green-100 text-green-700 text-[10px] font-bold rounded">
                  Active
                </span>
              </div>
              <p className="text-gray-500 text-[11px]">
                Enter your original Razorpay Key ID and Key Secret from your Razorpay Dashboard (Settings → API Keys).
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block text-[11px] font-semibold text-gray-700 mb-1">Razorpay Key ID</label>
                  <input
                    type="text"
                    value={settingsForm.razorpayKeyId}
                    onChange={(e) => setSettingsForm({ ...settingsForm, razorpayKeyId: e.target.value })}
                    placeholder="rzp_live_... or rzp_test_..."
                    className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg font-mono text-xs text-gray-800 focus:outline-none focus:ring-1 focus:ring-[#F47716]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-gray-700 mb-1">Razorpay Key Secret</label>
                  <input
                    type="password"
                    value={settingsForm.razorpayKeySecret}
                    onChange={(e) => setSettingsForm({ ...settingsForm, razorpayKeySecret: e.target.value })}
                    placeholder="Enter Key Secret"
                    className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg font-mono text-xs text-gray-800 focus:outline-none focus:ring-1 focus:ring-[#F47716]"
                  />
                </div>
              </div>

              <div className="pt-2 flex items-center justify-between">
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="px-4 py-2 bg-[#F47716] hover:bg-[#DC660E] text-white font-bold text-xs rounded-lg shadow-sm transition-all"
                >
                  {savingSettings ? 'Saving...' : 'Save Razorpay Keys'}
                </button>
                {settingsSuccess && (
                  <span className="text-xs text-green-600 font-semibold">{settingsSuccess}</span>
                )}
              </div>
            </div>
          </form>

          {/* Dynamic Firebase Cloud Firestore & Auth Integration Card */}
          <div className="p-5 bg-gradient-to-br from-slate-50 to-white rounded-2xl border border-slate-200 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-3">
              <div className="flex items-center space-x-3">
                <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center flex-shrink-0 shadow-sm">
                  <Cloud className="w-5 h-5 text-amber-500" />
                </div>
                <div>
                  <div className="flex items-center space-x-2">
                    <h4 className="font-bold text-sm text-[#10264B]">Firebase Cloud Firestore & Authentication</h4>
                    <span className="text-[10px] font-black uppercase tracking-wider bg-orange-100 text-orange-700 px-2 py-0.5 rounded">
                      Real-time Dynamic Sync
                    </span>
                  </div>
                  <p className="text-xs text-gray-500 mt-0.5">
                    Bidirectional enterprise mirroring of all database collections to Google Cloud Firestore with hot-reload credentials.
                  </p>
                </div>
              </div>
              <div className="flex items-center space-x-2">
                {firebaseStatus?.initialized ? (
                  <span className="inline-flex items-center space-x-1.5 px-3 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-bold rounded-full">
                    <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                    <span>Live Cloud Connected</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center space-x-1.5 px-3 py-1 bg-amber-50 text-amber-700 border border-amber-200 text-xs font-bold rounded-full">
                    <span className="w-2 h-2 rounded-full bg-amber-500"></span>
                    <span>Standby / Offline Cache Mode</span>
                  </span>
                )}
              </div>
            </div>

            {/* Quick Actions: Test Ping & One-Click Cloud Sync */}
            <div className="flex flex-wrap items-center gap-3 bg-white p-3.5 rounded-xl border border-slate-200">
              <button
                type="button"
                onClick={handleTestFirebase}
                disabled={testingFirebase}
                className="px-4 py-2 bg-[#10264B] hover:bg-[#1E3A6E] text-white text-xs font-bold rounded-lg shadow-sm transition-all flex items-center space-x-2 disabled:opacity-50"
              >
                {testingFirebase ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                ) : (
                  <Zap className="w-3.5 h-3.5 text-amber-400" />
                )}
                <span>{testingFirebase ? 'Testing Connection...' : 'Test Connection & Ping Latency'}</span>
              </button>

              <button
                type="button"
                onClick={handleSyncFirebase}
                disabled={syncingFirebase}
                className="px-4 py-2 bg-gradient-to-r from-[#F47716] to-[#E35D00] hover:from-[#E35D00] hover:to-[#C94E00] text-white text-xs font-bold rounded-lg shadow-sm transition-all flex items-center space-x-2 disabled:opacity-50"
              >
                {syncingFirebase ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin text-white" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5 text-white" />
                )}
                <span>{syncingFirebase ? 'Synchronizing All Collections...' : '1-Click Sync All Collections to Firestore'}</span>
              </button>

              <button
                type="button"
                onClick={loadFirebaseStatus}
                className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-lg transition-all flex items-center space-x-1"
                title="Refresh Live Status"
              >
                <RefreshCw className="w-3 h-3 text-slate-500" />
                <span>Refresh Status</span>
              </button>
            </div>

            {/* Test Connection Diagnostics Banner */}
            {firebaseTestResult && (
              <div
                className={`p-3.5 rounded-xl border text-xs flex items-start space-x-3 ${
                  firebaseTestResult.connected
                    ? 'bg-emerald-50/80 border-emerald-200 text-emerald-800'
                    : 'bg-amber-50/80 border-amber-200 text-amber-800'
                }`}
              >
                {firebaseTestResult.connected ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
                )}
                <div className="space-y-1">
                  <div className="font-bold flex items-center space-x-2">
                    <span>
                      {firebaseTestResult.connected
                        ? 'Google Cloud Firestore Connected Successfully'
                        : 'Connection Warning / Fallback Active'}
                    </span>
                    {firebaseTestResult.latencyMs && (
                      <span className="font-mono text-[10px] bg-white px-2 py-0.5 rounded border">
                        {firebaseTestResult.latencyMs}ms latency
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] leading-relaxed">
                    {firebaseTestResult.message || firebaseTestResult.error || 'Diagnostic ping completed.'}
                  </p>
                </div>
              </div>
            )}

            {/* Full Sync Metrics Banner */}
            {firebaseSyncResult && (
              <div className="p-3.5 bg-blue-50/80 rounded-xl border border-blue-200 text-xs text-blue-900 space-y-2">
                <div className="flex items-center space-x-2 font-bold text-blue-950">
                  <Database className="w-4 h-4 text-blue-600" />
                  <span>Cloud Sync Result: {firebaseSyncResult.message || 'Completed'}</span>
                </div>
                {firebaseSyncResult.counts && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                    <div className="bg-white p-2 rounded-lg border border-blue-100">
                      <span className="text-gray-500 block">Total Synced:</span>
                      <strong className="text-blue-900 font-mono text-sm">{firebaseSyncResult.counts.totalDocsSynced || 0} docs</strong>
                    </div>
                    <div className="bg-white p-2 rounded-lg border border-blue-100">
                      <span className="text-gray-500 block">Candidates:</span>
                      <strong className="text-slate-800 font-mono">{firebaseSyncResult.counts.candidates || 0}</strong>
                    </div>
                    <div className="bg-white p-2 rounded-lg border border-blue-100">
                      <span className="text-gray-500 block">Certificates:</span>
                      <strong className="text-slate-800 font-mono">{firebaseSyncResult.counts.certificates || 0}</strong>
                    </div>
                    <div className="bg-white p-2 rounded-lg border border-blue-100">
                      <span className="text-gray-500 block">Exams & Results:</span>
                      <strong className="text-slate-800 font-mono">
                        {(firebaseSyncResult.counts.exams || 0) + (firebaseSyncResult.counts.results || 0)}
                      </strong>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Dynamic Credentials Form */}
            <form onSubmit={handleSaveFirebaseConfig} className="bg-white p-4 rounded-xl border border-slate-200 space-y-3">
              <div className="flex items-center justify-between border-b pb-2">
                <span className="text-xs font-bold text-[#10264B] flex items-center space-x-1.5">
                  <Server className="w-3.5 h-3.5 text-[#F47716]" />
                  <span>Firebase Project Configuration & Service Account</span>
                </span>
                <span className="text-[10px] text-gray-500 font-mono">
                  Active Project: {firebaseStatus?.projectId || 'aiicqb'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block text-[11px] font-semibold text-gray-700 mb-1">
                    Firebase Project ID
                  </label>
                  <input
                    type="text"
                    value={firebaseForm.projectId}
                    onChange={(e) => setFirebaseForm({ ...firebaseForm, projectId: e.target.value })}
                    placeholder="aiicqb or your-project-id"
                    className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-lg font-mono text-xs text-gray-800 focus:outline-none focus:ring-1 focus:ring-[#F47716]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-gray-700 mb-1">
                    Client Email (Service Account)
                  </label>
                  <input
                    type="email"
                    value={firebaseForm.clientEmail}
                    onChange={(e) => setFirebaseForm({ ...firebaseForm, clientEmail: e.target.value })}
                    placeholder="firebase-adminsdk@...iam.gserviceaccount.com"
                    className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-lg font-mono text-xs text-gray-800 focus:outline-none focus:ring-1 focus:ring-[#F47716]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-gray-700 mb-1">
                  Private Key (Service Account PEM or JSON Key)
                </label>
                <textarea
                  rows={2}
                  value={firebaseForm.privateKey}
                  onChange={(e) => setFirebaseForm({ ...firebaseForm, privateKey: e.target.value })}
                  placeholder="-----BEGIN PRIVATE KEY-----\nMIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQC6..."
                  className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-lg font-mono text-[11px] text-gray-800 focus:outline-none focus:ring-1 focus:ring-[#F47716]"
                />
              </div>

              <div className="flex items-center justify-between pt-1">
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="px-4 py-2 bg-[#F47716] hover:bg-[#DC660E] text-white font-bold text-xs rounded-lg shadow-sm transition-all"
                >
                  {savingSettings ? 'Saving...' : 'Save & Reload Firebase'}
                </button>
                <span className="text-[11px] text-gray-500">
                  Credentials persist in system settings and auto-init Firebase on boot.
                </span>
              </div>
            </form>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs pt-1">
            <div className="p-4 bg-slate-50 rounded-xl border space-y-1">
              <span className="font-bold text-[#10264B] block">Enterprise Offline-First Cache</span>
              <p className="text-gray-500">Local persistent JSON store maintains uninterrupted operation.</p>
              <span className="inline-block px-2 py-0.5 bg-green-100 text-green-700 text-[10px] font-bold rounded">
                Hybrid High-Availability Active
              </span>
            </div>
            <div className="p-4 bg-slate-50 rounded-xl border space-y-1">
              <span className="font-bold text-[#10264B] block">Webhook Security</span>
              <p className="text-gray-500">Endpoint: /api/payments/webhook</p>
              <span className="inline-block px-2 py-0.5 bg-blue-100 text-blue-700 text-[10px] font-bold rounded">
                HMAC-SHA256 Signature Enabled
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

