import React, { useState, useEffect, Suspense } from 'react';
import { Link, useLocation, useNavigate, Outlet } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import {
  LayoutDashboard,
  Award,
  CalendarCheck,
  Users,
  Building2,
  BadgeCheck,
  FileCheck2,
  ShieldCheck,
  BookOpen,
  Megaphone,
  BarChart3,
  CreditCard,
  Settings,
  Database,
  LogOut,
  Bell,
  Search,
  Menu,
  X,
  ChevronDown,
} from 'lucide-react';

export const AdminLayout: React.FC = () => {
  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const adminNav = [
    { label: 'Dashboard', path: '/admin/dashboard', icon: LayoutDashboard },
    { label: 'Certifications', path: '/admin/certifications', icon: Award },
    { label: 'Examinations', path: '/admin/examinations', icon: CalendarCheck },
    { label: 'Candidates', path: '/admin/candidates', icon: Users },
    { label: 'Certificates', path: '/admin/certificates', icon: FileCheck2 },
    { label: 'Verification', path: '/admin/verification', icon: ShieldCheck },
    { label: 'Reports & Analytics', path: '/admin/reports', icon: BarChart3 },
    { label: 'Finance & Payments', path: '/admin/finance', icon: CreditCard },
    { label: 'System & Settings', path: '/admin/settings', icon: Settings },
  ];

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  // Clear all legacy client-side admin caches so Firestore via API is always the single source of truth
  useEffect(() => {
    try {
      const CACHE_VERSION = 'firestore_single_source_v2';
      if (localStorage.getItem('aicqb_admin_cache_version') !== CACHE_VERSION) {
        Object.keys(localStorage).forEach((key) => {
          if (key.startsWith('aicqb_admin_')) {
            localStorage.removeItem(key);
          }
        });
        localStorage.setItem('aicqb_admin_cache_version', CACHE_VERSION);
      }
    } catch (_) {}
  }, []);

  // On-demand hover/focus route prefetching (avoids saturating bandwidth right after login)
  const prefetchAdminRoute = (path: string) => {
    switch (path) {
      case '/admin/dashboard': import('../pages/admin/AdminDashboard'); break;
      case '/admin/certifications': import('../pages/admin/AdminCertifications'); break;
      case '/admin/examinations': import('../pages/admin/AdminExaminations'); break;
      case '/admin/candidates': import('../pages/admin/AdminCandidates'); break;
      case '/admin/certificates': import('../pages/admin/AdminCertificates'); break;
      case '/admin/verification': import('../pages/admin/AdminVerification'); break;
      case '/admin/reports': import('../pages/admin/AdminReports'); break;
      case '/admin/finance': import('../pages/admin/AdminFinance'); break;
      case '/admin/settings': import('../pages/admin/AdminSettings'); break;
      default: break;
    }
  };

  return (
    <div className="min-h-screen bg-[#F6F8FC] flex flex-col md:flex-row">
      {/* Mobile Backdrop Overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-slate-950/70 backdrop-blur-sm z-40 md:hidden transition-opacity"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Mobile Header */}
      <div className="md:hidden bg-[#071A36] text-white px-4 py-3 flex items-center justify-between sticky top-0 z-40 border-b border-slate-800 shadow-md">
        <div className="flex items-center space-x-2.5">
          <button
            onClick={() => setSidebarOpen(!sidebarOpen)}
            className="p-1.5 -ml-1 rounded-lg text-white hover:bg-slate-800 active:scale-95 transition-all cursor-pointer"
            aria-label="Toggle Admin Navigation"
          >
            {sidebarOpen ? <X className="w-6 h-6 text-[#F47716] stroke-[3]" /> : <Menu className="w-6 h-6" />}
          </button>
          <Link to="/" className="flex items-center space-x-2">
            <img src="/aicqb-logo.png" alt="AIICQB Logo" className="h-9 w-auto bg-white p-1 rounded-lg object-contain" />
          </Link>
        </div>
        <div className="flex items-center space-x-2">
          <span className="text-[10px] font-bold text-white bg-[#0A1D37] px-2.5 py-0.5 rounded border border-slate-700 uppercase tracking-wider">
            Super Admin
          </span>
          <div className="w-7 h-7 rounded-full bg-[#F47716] text-white flex items-center justify-center font-bold text-xs ring-1 ring-white/30">
            SA
          </div>
        </div>
      </div>

      {/* Admin Left Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 w-64 lg:w-72 max-w-[85vw] z-50 bg-[#081C3A] text-white flex flex-col justify-between flex-shrink-0 select-none border-r border-slate-800/80 shadow-2xl transition-transform duration-300 ease-in-out ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'
          } md:translate-x-0 md:static md:sticky md:top-0 md:h-screen md:shadow-xl`}
      >
        {/* Top: White Rounded Logo Box */}
        <div className="p-4 flex items-center justify-between flex-shrink-0">
          <Link
            to="/"
            onClick={() => setSidebarOpen(false)}
            className="flex items-center bg-white px-4 py-2.5 rounded-2xl w-full justify-center shadow-md hover:opacity-95 transition-opacity"
          >
            <img src="/aicqb-logo.png" alt="AIICQB Logo" className="h-11 sm:h-12 w-auto object-contain" />
          </Link>
          <button
            onClick={() => setSidebarOpen(false)}
            className="md:hidden p-1.5 text-[#F47716] hover:bg-orange-500/15 rounded-lg ml-2 cursor-pointer"
            aria-label="Close Sidebar"
          >
            <X className="w-6 h-6 text-[#F47716] stroke-[3]" />
          </button>
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 overflow-y-auto px-3.5 py-2 space-y-1 sidebar-scroll min-h-0">
          {adminNav.map((item) => {
            const Icon = item.icon;
            const active = location.pathname === item.path;
            return (
              <Link
                key={item.path}
                to={item.path}
                onMouseEnter={() => prefetchAdminRoute(item.path)}
                onFocus={() => prefetchAdminRoute(item.path)}
                onClick={() => setSidebarOpen(false)}
                className={`flex items-center space-x-3 px-4 py-2.5 rounded-xl text-[13.5px] font-semibold transition-all ${active
                  ? 'bg-[#F47716] text-white shadow-[0_6px_16px_rgba(244,119,22,0.35)] font-bold'
                  : 'text-slate-200 hover:bg-white/10 hover:text-white'
                  }`}
              >
                <Icon className={`w-[18px] h-[18px] flex-shrink-0 ${active ? 'text-white' : 'text-slate-300'}`} />
                <span className="truncate">{item.label}</span>
              </Link>
            );
          })}
        </nav>

        {/* Bottom Sign Out */}
        <div className="p-4 border-t border-white/10 bg-[#05142B] flex-shrink-0">
          <button
            onClick={handleLogout}
            className="w-full flex items-center space-x-3 px-4 py-2.5 text-sm text-slate-200 hover:text-white rounded-xl hover:bg-white/10 transition-colors font-semibold cursor-pointer"
          >
            <LogOut className="w-4 h-4 text-slate-300" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 relative overflow-x-hidden">
        {/* Clean White Top Header matching Mockups */}
        <header className="bg-white border-b border-slate-200/90 px-4 sm:px-6 lg:px-8 py-3 flex items-center justify-between gap-4 sticky top-0 z-20">
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-black text-[#0A1D37] leading-tight truncate">
              Super Admin Portal
            </h2>
            <p className="text-[11px] sm:text-xs text-slate-500 font-medium truncate">
              Certification, Exam &amp; Candidate Management
            </p>
          </div>

          <div className="flex items-center space-x-3 sm:space-x-5">
            {/* Search Input */}
            <div className="relative hidden md:block w-56 lg:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search anything..."
                className="w-full pl-9 pr-3.5 py-2 text-xs bg-slate-50/80 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#F47716]/25 focus:border-[#F47716] text-slate-700"
              />
            </div>

            {/* Notification Bell */}
            <button
              type="button"
              onClick={() => navigate('/admin/verification')}
              className="relative p-2 text-slate-600 hover:text-[#0A1D37] hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
              title="Notifications & Verification Traffic"
            >
              <Bell className="w-5 h-5" />
              <span className="absolute top-1.5 right-1.5 w-2.5 h-2.5 bg-[#F47716] rounded-full ring-2 ring-white" />
            </button>

            {/* Profile Badge */}
            <div className="flex items-center space-x-2.5 pl-1 sm:pl-2">
              <div className="w-9 h-9 rounded-full bg-[#F47716] text-white flex items-center justify-center font-black text-xs shadow-sm">
                SA
              </div>
              <div className="hidden sm:block text-left">
                <p className="text-xs font-extrabold text-[#0A1D37] leading-tight">
                  {user?.fullName || 'Super Admin'}
                </p>
                <p className="text-[11px] text-slate-500 font-medium leading-tight">
                  Super Administrator
                </p>
              </div>
              <ChevronDown className="w-4 h-4 text-slate-400 hidden sm:block" />
            </div>
          </div>
        </header>

        {/* Admin Page Content */}
        <main className="flex-1 p-4 sm:p-6 lg:px-8 lg:pt-6 lg:pb-14 relative z-10">
          <Suspense fallback={<div className="h-0.5 w-full bg-gradient-to-r from-transparent via-[#F47716] to-transparent animate-pulse" />}>
            <Outlet />
          </Suspense>
        </main>

        {/* Bottom Decorative Orange Curved Wave Footer Accent */}
        <div className="w-full overflow-hidden pointer-events-none select-none mt-auto">
          <svg
            viewBox="0 0 1440 56"
            preserveAspectRatio="none"
            className="w-full h-10 sm:h-12 block"
          >
            <defs>
              <linearGradient id="adminWaveGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#F47716" />
                <stop offset="50%" stopColor="#FB923C" />
                <stop offset="100%" stopColor="#F47716" />
              </linearGradient>
            </defs>
            <path
              d="M0,22 C300,56 600,4 980,30 C1230,48 1360,20 1440,10 L1440,56 L0,56 Z"
              fill="#FED7AA"
              opacity="0.7"
            />
            <path
              d="M0,34 C360,6 690,54 1080,22 C1260,8 1370,18 1440,28 L1440,56 L0,56 Z"
              fill="url(#adminWaveGrad)"
            />
          </svg>
        </div>
      </div>
    </div>
  );
};
