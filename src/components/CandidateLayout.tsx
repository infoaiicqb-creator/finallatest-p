import React, { useState, useEffect, Suspense } from 'react';
import { Link, useLocation, useNavigate, Outlet } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import {
  LayoutDashboard,
  User,
  Award,
  CalendarCheck,
  FileCheck2,
  ShieldCheck,
  CreditCard,
  Headphones,
  Settings,
  LogOut,
  Menu,
  X,
  Bell,
  Home,
  Calendar,
} from 'lucide-react';

export const CandidateLayout: React.FC = () => {
  const { user, candidate, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const candidateNav = [
    { label: 'Dashboard', path: '/portal/dashboard', icon: LayoutDashboard },
    { label: 'My Profile', path: '/portal/profile', icon: User },
    { label: 'Certifications', path: '/portal/certifications', icon: Award },
    { label: 'My Exams', path: '/portal/exams', icon: CalendarCheck },
    { label: 'My Certificates', path: '/portal/certificates', icon: FileCheck2 },
    { label: 'Verification', path: '/portal/verification', icon: ShieldCheck },
    { label: 'Payments', path: '/portal/payments', icon: CreditCard },
    { label: 'Support', path: '/portal/support', icon: Headphones },
    { label: 'Settings', path: '/portal/settings', icon: Settings },
  ];

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  const displayName = user?.fullName || candidate?.fullName || 'Candidate';
  const candidateId = user?.candidateId || candidate?.candidateId || (user?.id ? `AIICQB-${user.id.slice(0, 6).toUpperCase()}` : '');

  // On-demand hover/focus route prefetching (keeps initial portal login instant)
  const prefetchCandidateRoute = (path: string) => {
    switch (path) {
      case '/portal/dashboard': import('../pages/candidate/CandidateDashboard'); break;
      case '/portal/profile': import('../pages/candidate/CandidateProfile'); break;
      case '/portal/certifications': import('../pages/candidate/CandidateCertifications'); break;
      case '/portal/exams': import('../pages/candidate/CandidateExams'); break;
      case '/portal/certificates': import('../pages/candidate/CandidateCertificates'); break;
      case '/portal/verification': import('../pages/candidate/CandidateVerify'); break;
      case '/portal/payments': import('../pages/candidate/CandidatePayments'); break;
      case '/portal/support': import('../pages/candidate/CandidateSupport'); break;
      case '/portal/settings': import('../pages/candidate/CandidateSettings'); break;
      default: break;
    }
  };

  return (
    <div className="min-h-screen bg-[#F3F6FB] md:bg-[#F7F9FC] flex flex-col md:flex-row">
      {/* Mobile Backdrop Overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs z-40 md:hidden transition-opacity"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Mobile Header: Crisp white background with high-clarity centered logo and orange accent line */}
      <div className="md:hidden bg-white text-gray-800 px-3 sm:px-5 h-[72px] sm:h-[78px] flex items-center justify-between sticky top-0 z-40 shadow-[0_2px_12px_rgba(16,38,75,0.06)] relative overflow-hidden">
        {/* Hamburger Menu Toggle on Left */}
        <button
          onClick={() => setSidebarOpen(!sidebarOpen)}
          className="p-2 -ml-1 rounded-xl text-[#10264B] hover:bg-slate-100 active:scale-95 transition-all cursor-pointer z-10 flex-shrink-0"
          aria-label="Toggle Navigation Menu"
        >
          {sidebarOpen ? (
            <X className="w-7 h-7 text-[#F47716] stroke-[3]" />
          ) : (
            <Menu className="w-7 h-7 stroke-[2.75] text-[#10264B]" />
          )}
        </button>

        {/* High-clarity Center Logo sized fluidly for mobile headers */}
        <Link
          to="/portal/dashboard"
          className="absolute left-1/2 -translate-x-1/2 flex items-center justify-center z-10 max-w-[66vw] sm:max-w-[235px]"
        >
          <img
            src="/aiicqb-full-logo.png"
            alt="AIICQB Logo"
            className="h-[52px] sm:h-[58px] w-auto max-w-full object-contain select-none"
          />
        </Link>

        {/* Right Notification Bell with Red Badge Dot */}
        <div className="relative z-10 flex-shrink-0">
          <button
            onClick={() => navigate('/portal/support')}
            className="p-2 -mr-1 rounded-xl text-[#10264B] hover:bg-slate-100 transition-colors cursor-pointer"
            aria-label="Notifications"
          >
            <Bell className="w-5 h-5 text-[#10264B]" />
            <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-red-500 ring-2 ring-white" />
          </button>
        </div>

        {/* Subtle Solid Crisp Orange Accent Line along Bottom of Mobile Header */}
        <div className="absolute bottom-0 inset-x-0 h-[2.5px] bg-gradient-to-r from-[#FF9B35] via-[#F47716] to-[#FF9B35] pointer-events-none" />
      </div>

      {/* Candidate Left Sidebar: Slide-over drawer on mobile, sticky w-80 on desktop */}
      <aside
        className={`fixed inset-y-0 left-0 w-80 max-w-[85vw] z-[60] md:z-auto bg-[#10264B] text-white flex flex-col justify-between flex-shrink-0 select-none border-r border-slate-800 shadow-2xl transition-transform duration-300 ease-in-out ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'
          } md:translate-x-0 md:static md:sticky md:top-0 md:h-screen md:w-80 md:shadow-xl`}
      >
        {/* Top: AICQB Logo Header & Navigation */}
        <div className="flex flex-col flex-1 min-h-0 justify-start">
          <div className="px-5 py-4 border-b border-slate-700/60 flex items-center justify-between">
            <Link
              to="/"
              onClick={() => setSidebarOpen(false)}
              className="flex items-center space-x-2 bg-white px-4 py-2.5 rounded-xl w-full justify-center shadow-md hover:opacity-95 transition-opacity"
            >
              <img src="/aiicqb-full-logo.png" alt="AIICQB Logo" className="h-10 sm:h-12 w-auto object-contain" />
            </Link>
            <button
              onClick={() => setSidebarOpen(false)}
              className="md:hidden p-1.5 text-[#F47716] hover:bg-orange-500/15 rounded-lg ml-2 cursor-pointer"
              aria-label="Close Sidebar"
            >
              <X className="w-6 h-6 text-[#F47716] stroke-[3]" />
            </button>
          </div>

          {/* Navigation Items: Big & bold on mobile drawer, clean standard sizing on desktop */}
          <nav className="p-3.5 sm:p-4 space-y-2 md:space-y-1.5 flex-1 overflow-y-auto min-h-0 sidebar-scroll">
            {candidateNav.map((item) => {
              const Icon = item.icon;
              const active = location.pathname === item.path;
              return (
                <Link
                  key={item.path}
                  to={item.path}
                  onMouseEnter={() => prefetchCandidateRoute(item.path)}
                  onFocus={() => prefetchCandidateRoute(item.path)}
                  onClick={() => setSidebarOpen(false)}
                  className={`flex items-center space-x-4 md:space-x-3.5 px-4 py-3.5 md:py-2.5 rounded-xl text-base md:text-[15px] font-extrabold md:font-semibold transition-all ${active
                    ? 'bg-[#F47716] text-white shadow-lg font-black md:font-bold scale-[1.01]'
                    : 'text-slate-100 md:text-slate-300 hover:bg-[#1E3A6E] hover:text-white'
                    }`}
                >
                  <Icon
                    className={`w-6 h-6 md:w-5 md:h-5 flex-shrink-0 stroke-[2.5] md:stroke-2 ${active ? 'text-white' : 'text-slate-300 md:text-slate-400'}`}
                  />
                  <span className="truncate tracking-wide">{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>

        {/* Bottom Actions */}
        <div className="p-4 border-t border-slate-700/60 bg-[#0d203f]/60 space-y-2 flex-shrink-0">
          <button
            onClick={handleLogout}
            className="w-full flex items-center space-x-4 md:space-x-3 px-4 py-3.5 md:py-2.5 text-base md:text-sm text-red-300 hover:text-red-100 rounded-xl hover:bg-red-900/40 transition-colors font-extrabold md:font-semibold cursor-pointer"
          >
            <LogOut className="w-6 h-6 md:w-4 md:h-4 stroke-[2.5] md:stroke-2 text-red-400" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Candidate Topbar - Hidden on Mobile, Shown on Desktop */}
        <header className="hidden md:flex bg-white border-b border-gray-200 h-14 sm:h-16 items-center justify-between px-3 sm:px-6 lg:px-8 sticky top-0 z-20 shadow-xs">
          <div className="flex items-center space-x-2 sm:space-x-3">
            <span className="text-[11px] sm:text-xs font-bold uppercase tracking-wider text-[#10264B] bg-slate-100 px-2.5 py-1 rounded-md">
              Candidate Portal
            </span>
            <span className="hidden sm:inline-block text-xs text-slate-500">
              Candidate ID: <span className="font-mono font-bold text-[#F47716]">{candidateId}</span>
            </span>
          </div>

          <div className="flex items-center space-x-2 sm:space-x-4">
            {/* Candidate User Pill */}
            <div className="flex items-center space-x-2.5 sm:space-x-3">
              <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-[#10264B] text-white flex items-center justify-center font-bold text-xs ring-2 ring-orange-200">
                {displayName.charAt(0).toUpperCase()}
              </div>
              <div className="text-left">
                <p className="text-xs font-bold text-[#10264B] leading-none truncate max-w-[120px] sm:max-w-none">{displayName}</p>
                <p className="text-[10px] sm:text-[11px] text-gray-500 leading-none mt-1">Candidate</p>
              </div>
            </div>
          </div>
        </header>

        {/* Page View Body with Clean Bottom Clearance for Fixed Mobile Nav */}
        <main className="flex-1 flex flex-col px-2.5 sm:px-5 md:p-6 lg:p-8 pt-2.5 sm:pt-3.5 pb-[calc(4.85rem+env(safe-area-inset-bottom))] sm:pb-[calc(5.25rem+env(safe-area-inset-bottom))] md:pb-8 w-full overflow-y-auto">
          <Suspense fallback={<div className="h-0.5 w-full bg-gradient-to-r from-transparent via-[#F47716] to-transparent animate-pulse" />}>
            <Outlet />
          </Suspense>
        </main>
      </div>

      {/* Mobile Fixed Bottom Navigation Bar (Floating Navy Pill) */}
      <nav className="md:hidden fixed bottom-2 inset-x-1.5 sm:inset-x-3 z-50 bg-gradient-to-b from-[#0E3168] to-[#081F44] text-white pt-2 pb-1.5 px-1 sm:px-2 rounded-2xl flex flex-col items-center shadow-[0_8px_24px_rgba(8,31,68,0.35)] border border-blue-800/40">
        <div className="w-full max-w-xl flex items-center justify-between">
          {[
            {
              to: '/portal/dashboard',
              label: 'Home',
              icon: Home,
              active: location.pathname === '/portal/dashboard' || location.pathname === '/portal',
            },
            {
              to: '/portal/exams',
              label: 'Exams',
              icon: Calendar,
              active: location.pathname.startsWith('/portal/exams'),
            },
            {
              to: '/portal/certificates',
              label: 'Certificates',
              icon: Award,
              active: location.pathname.startsWith('/portal/certificates'),
            },
            {
              to: '/portal/verification',
              label: 'Verify',
              icon: ShieldCheck,
              active: location.pathname.startsWith('/portal/verification'),
            },
            {
              to: '/portal/profile',
              label: 'Profile',
              icon: User,
              active: location.pathname.startsWith('/portal/profile'),
            },
          ].map((tab) => {
            const TabIcon = tab.icon;
            const isHomeTab = tab.to === '/portal/dashboard';
            const usePillHighlight = tab.active && !isHomeTab;
            return (
              <Link
                key={tab.to}
                to={tab.to}
                className={`flex-1 min-w-0 flex flex-col items-center justify-center rounded-xl text-[9px] min-[360px]:text-[10.5px] sm:text-xs transition-all ${usePillHighlight
                  ? 'bg-gradient-to-b from-[#FFA52B] via-[#F47716] to-[#DE5400] text-white font-extrabold py-1.5 px-1 shadow-[0_4px_12px_rgba(244,119,22,0.42)]'
                  : tab.active
                    ? 'py-0.5 px-0.5 text-[#FF9429] font-bold'
                    : 'py-0.5 px-0.5 text-white/90 hover:text-white font-medium'
                  }`}
              >
                <TabIcon className="w-[18px] h-[18px] sm:w-5 sm:h-5 mb-0.5 flex-shrink-0" strokeWidth={tab.active ? 2.4 : 2} />
                <span className="truncate max-w-full leading-tight">{tab.label}</span>
                {!usePillHighlight && (
                  <span
                    className={`mt-1 h-[3px] w-7 rounded-full transition-opacity ${tab.active ? 'bg-[#F47716] opacity-100' : 'opacity-0'
                      }`}
                  />
                )}
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
};
