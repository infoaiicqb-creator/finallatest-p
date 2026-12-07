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
    <div className="min-h-screen bg-[#F7F9FC] flex flex-col md:flex-row">
      {/* Mobile Backdrop Overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs z-40 md:hidden transition-opacity"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Mobile Header: Clean white background with perfectly centered crisp logo */}
      <div className="md:hidden bg-white text-gray-800 px-4 h-[72px] flex items-center justify-between sticky top-0 z-40 border-b border-gray-100 shadow-xs relative">
        {/* Hamburger Menu on Left */}
        <button
          onClick={() => setSidebarOpen(!sidebarOpen)}
          className="p-2 -ml-1 rounded-xl text-[#10264B] hover:bg-slate-100 active:scale-95 transition-all cursor-pointer z-10"
          aria-label="Toggle Navigation Menu"
        >
          {sidebarOpen ? (
            <X className="w-6 h-6 text-[#F47716] stroke-[3]" />
          ) : (
            <Menu className="w-6 h-6" />
          )}
        </button>

        {/* Center Logo with pure white clean background */}
        <Link
          to="/portal/dashboard"
          className="absolute left-1/2 -translate-x-1/2 flex items-center justify-center"
        >
          <img
            src="/aiicqb-mobile-logo.png"
            alt="AIICQB Logo"
            className="h-14 w-auto max-w-[195px] object-contain"
            style={{ imageRendering: '-webkit-optimize-contrast' }}
          />
        </Link>

        {/* Right Notification Bell with Red Badge Dot */}
        <div className="relative">
          <button
            onClick={() => navigate('/portal/support')}
            className="p-2 -mr-1 rounded-xl text-[#10264B] hover:bg-slate-100 transition-colors cursor-pointer"
            aria-label="Notifications"
          >
            <Bell className="w-5 h-5 text-[#10264B]" />
            <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-red-500 ring-2 ring-white" />
          </button>
        </div>
      </div>

      {/* Candidate Left Sidebar: Slide-over drawer on mobile, sticky w-80 on desktop */}
      <aside
        className={`fixed inset-y-0 left-0 w-80 max-w-[85vw] z-50 bg-[#10264B] text-white flex flex-col justify-between flex-shrink-0 select-none border-r border-slate-800 shadow-2xl transition-transform duration-300 ease-in-out ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'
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

          {/* Navigation Items: Scrollable on mobile, evenly distributed on desktop */}
          <nav className="p-3 sm:p-4 space-y-1.5 flex-1 overflow-y-auto min-h-0 sidebar-scroll">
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
                  className={`flex items-center space-x-3.5 px-4 py-2.5 rounded-xl text-sm sm:text-[15px] font-semibold transition-all ${active
                    ? 'bg-[#F47716] text-white shadow-lg font-bold scale-[1.01]'
                    : 'text-slate-300 hover:bg-[#1E3A6E] hover:text-white'
                    }`}
                >
                  <Icon className={`w-5 h-5 flex-shrink-0 ${active ? 'text-white' : 'text-slate-400'}`} />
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
            className="w-full flex items-center space-x-3 px-4 py-2.5 text-sm text-red-300 hover:text-red-100 rounded-xl hover:bg-red-900/40 transition-colors font-semibold cursor-pointer"
          >
            <LogOut className="w-4 h-4 text-red-400" />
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

        {/* Page View Body with Safe Bottom Padding for Mobile Nav */}
        <main className="flex-1 p-3.5 sm:p-6 lg:p-8 pb-32 md:pb-8 w-full overflow-y-auto">
          <Suspense fallback={<div className="h-0.5 w-full bg-gradient-to-r from-transparent via-[#F47716] to-transparent animate-pulse" />}>
            <Outlet />
          </Suspense>
        </main>
      </div>

      {/* Mobile Fixed Bottom Navigation Bar matching Screen 2 Screenshot */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-50 bg-[#0B1B36] text-white pt-2.5 pb-1.5 px-3 flex flex-col items-center shadow-[0_-5px_25px_rgba(0,0,0,0.35)] border-t border-slate-800/80">
        <div className="w-full flex items-center justify-around">
          <Link
            to="/portal/dashboard"
            className={`flex flex-col items-center justify-center py-1 px-2.5 rounded-xl text-[11px] font-bold transition-all ${location.pathname === '/portal/dashboard' || location.pathname === '/portal'
              ? 'text-[#F47716]'
              : 'text-white/90 hover:text-white'
              }`}
          >
            <Home className="w-5 h-5 mb-0.5" />
            <span>Home</span>
          </Link>

          <Link
            to="/portal/exams"
            className={`flex flex-col items-center justify-center py-1 px-2.5 rounded-xl text-[11px] font-medium transition-all ${location.pathname.startsWith('/portal/exams')
              ? 'text-[#F47716] font-bold'
              : 'text-white/90 hover:text-white'
              }`}
          >
            <Calendar className="w-5 h-5 mb-0.5" />
            <span>Exams</span>
          </Link>

          <Link
            to="/portal/certificates"
            className={`flex flex-col items-center justify-center py-1 px-2.5 rounded-xl text-[11px] font-medium transition-all ${location.pathname.startsWith('/portal/certificates')
              ? 'text-[#F47716] font-bold'
              : 'text-white/90 hover:text-white'
              }`}
          >
            <Award className="w-5 h-5 mb-0.5" />
            <span>Certificates</span>
          </Link>

          <Link
            to="/portal/verification"
            className={`flex flex-col items-center justify-center py-1 px-2.5 rounded-xl text-[11px] font-medium transition-all ${location.pathname.startsWith('/portal/verification')
              ? 'text-[#F47716] font-bold'
              : 'text-white/90 hover:text-white'
              }`}
          >
            <ShieldCheck className="w-5 h-5 mb-0.5" />
            <span>Verify</span>
          </Link>

          <Link
            to="/portal/profile"
            className={`flex flex-col items-center justify-center py-1 px-2.5 rounded-xl text-[11px] font-medium transition-all ${location.pathname.startsWith('/portal/profile')
              ? 'text-[#F47716] font-bold'
              : 'text-white/90 hover:text-white'
              }`}
          >
            <User className="w-5 h-5 mb-0.5" />
            <span>Profile</span>
          </Link>
        </div>

        {/* iOS Home Indicator Bar matching Screenshot */}
        <div className="w-36 h-1 bg-white/70 rounded-full mx-auto mt-2 mb-1" />
      </nav>
    </div>
  );
};
