import React, { useState, useEffect, useRef, Suspense } from 'react';
import { Link, useLocation, useNavigate, Outlet } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { api, getAuthToken } from '../services/api';
import {
  prefetchCandidatePortalChunks,
  setPortalCache,
  getPortalCache,
  fetchPortalSWR,
  invalidatePortalCache,
  subscribePortalSyncStatus,
} from '../utils/portalDataCache';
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
  const [mobileHeaderVisible, setMobileHeaderVisible] = useState(true);
  const [mobileHeaderCompact, setMobileHeaderCompact] = useState(false);
  const [isBgSyncing, setIsBgSyncing] = useState(false);

  useEffect(() => {
    return subscribePortalSyncStatus((syncing) => {
      setIsBgSyncing(syncing);
    });
  }, []);

  const mainContentRef = useRef<HTMLElement | null>(null);
  const lastScrollYRef = useRef(0);
  const headerVisibleRef = useRef(true);
  const headerCompactRef = useRef(false);
  const sidebarOpenRef = useRef(false);

  useEffect(() => {
    prefetchCandidatePortalChunks();
  }, []);

  // Quietly pre-warm ALL Candidate portal module caches once authenticated so every tab opens instantaneously
  useEffect(() => {
    const scope = user?.uid || (user as any)?.id || candidate?.candidateId;
    if (!scope || !getAuthToken()) return;
    const warm = () => {
      Promise.allSettled([
        fetchPortalSWR('public', 'pricing_all', async () => {
          const res = await api.getCertificationPricing({ publicOnly: 'true' }).catch(() => null);
          return res?.success && Array.isArray(res.certifications)
            ? { certifications: res.certifications, pricingItems: (res as any).items || [] }
            : null;
        }),
        fetchPortalSWR(scope, 'exams', async () => {
          const res = await api.getMySchedules().catch(() => null);
          return res?.success
            ? { upList: res.upcoming || [], compList: res.completed || [], attempts: res.attempts || [] }
            : null;
        }),
        fetchPortalSWR(scope, 'certificates', async () => {
          const res = await api.getMyCertificates().catch(() => null);
          if (!res?.success || !Array.isArray(res.certificates)) return null;
          setPortalCache(scope, 'verify_my_certs', res.certificates);
          const existing = getPortalCache<{ inProg?: any[] }>(scope, 'certificates');
          return { earned: res.certificates, inProg: existing?.inProg || [] };
        }),
        (candidate?.candidateId || (user as any)?.candidateId)
          ? fetchPortalSWR(scope, 'payments', async () => {
              const cid = candidate?.candidateId || (user as any)?.candidateId;
              const res = await api.getCandidatePayments(cid).catch(() => null);
              return res?.success && Array.isArray(res.payments) ? res.payments : null;
            })
          : Promise.resolve(null),
        fetchPortalSWR(scope, 'support_tickets', async () => {
          const res = await api.getMyTickets().catch(() => null);
          return res?.success && Array.isArray(res.tickets) ? res.tickets : null;
        }),
      ]).catch(() => {});
    };

    const onInvalidateAll = () => {
      invalidatePortalCache(scope, [
        'dashboard',
        'exams',
        'my_certifications',
        'certificates',
        'verify_my_certs',
        'payments',
        'support_tickets',
      ]);
    };
    window.addEventListener('aicqb:exam-enrolled', onInvalidateAll);
    window.addEventListener('aicqb:exam-completed', onInvalidateAll);
    window.addEventListener('aicqb:certificate-earned', onInvalidateAll);

    let bc: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        bc = new BroadcastChannel('aicqb_portal_cache_sync');
        bc.onmessage = (evt) => {
          if (evt?.data?.scope === scope) {
            invalidatePortalCache(scope, evt.data.keys || undefined, false);
          }
        };
      } catch {}
    }

    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      const id = (window as any).requestIdleCallback(warm, { timeout: 900 });
      return () => {
        (window as any).cancelIdleCallback?.(id);
        window.removeEventListener('aicqb:exam-enrolled', onInvalidateAll);
        window.removeEventListener('aicqb:exam-completed', onInvalidateAll);
        window.removeEventListener('aicqb:certificate-earned', onInvalidateAll);
        try { bc?.close(); } catch {}
      };
    }
    const t = setTimeout(warm, 100);
    return () => {
      clearTimeout(t);
      window.removeEventListener('aicqb:exam-enrolled', onInvalidateAll);
      window.removeEventListener('aicqb:exam-completed', onInvalidateAll);
      window.removeEventListener('aicqb:certificate-earned', onInvalidateAll);
      try { bc?.close(); } catch {}
    };
  }, [user?.uid, candidate?.candidateId]);

  useEffect(() => {
    sidebarOpenRef.current = sidebarOpen;
    if (sidebarOpen && !headerVisibleRef.current) {
      headerVisibleRef.current = true;
      setMobileHeaderVisible(true);
    }
  }, [sidebarOpen]);

  // Reset mobile header state cleanly on route change without altering scroll restoration
  useEffect(() => {
    const initialY = Math.max(window.scrollY || 0, mainContentRef.current?.scrollTop || 0);
    lastScrollYRef.current = initialY;
    if (!headerVisibleRef.current) {
      headerVisibleRef.current = true;
      setMobileHeaderVisible(true);
    }
    const nextCompact = initialY > 24;
    if (headerCompactRef.current !== nextCompact) {
      headerCompactRef.current = nextCompact;
      setMobileHeaderCompact(nextCompact);
    }
  }, [location.pathname]);

  // Intelligent mobile scroll-direction detection (12px threshold, rAF-throttled, zero unnecessary re-renders)
  useEffect(() => {
    const SCROLL_THRESHOLD = 12;
    let rafId: number | null = null;

    const getScrollY = () => {
      const winY = window.scrollY ?? window.pageYOffset ?? document.documentElement.scrollTop ?? 0;
      const mainY = mainContentRef.current?.scrollTop ?? 0;
      return Math.max(winY, mainY, 0);
    };

    const updateFromScroll = () => {
      rafId = null;
      // Mobile-only behavior (< 768px)
      if (window.innerWidth >= 768) {
        if (!headerVisibleRef.current) {
          headerVisibleRef.current = true;
          setMobileHeaderVisible(true);
        }
        if (headerCompactRef.current) {
          headerCompactRef.current = false;
          setMobileHeaderCompact(false);
        }
        return;
      }

      if (sidebarOpenRef.current) return;

      const currentY = getScrollY();
      const delta = currentY - lastScrollYRef.current;

      if (currentY <= 12) {
        lastScrollYRef.current = currentY;
        if (!headerVisibleRef.current) {
          headerVisibleRef.current = true;
          setMobileHeaderVisible(true);
        }
        if (headerCompactRef.current) {
          headerCompactRef.current = false;
          setMobileHeaderCompact(false);
        }
        return;
      }

      if (Math.abs(delta) < SCROLL_THRESHOLD) {
        return;
      }

      lastScrollYRef.current = currentY;

      if (delta > 0 && currentY > 72) {
        if (headerVisibleRef.current) {
          headerVisibleRef.current = false;
          setMobileHeaderVisible(false);
        }
      } else if (delta < 0) {
        if (!headerVisibleRef.current) {
          headerVisibleRef.current = true;
          setMobileHeaderVisible(true);
        }
        const nextCompact = currentY > 24;
        if (headerCompactRef.current !== nextCompact) {
          headerCompactRef.current = nextCompact;
          setMobileHeaderCompact(nextCompact);
        }
      }
    };

    const handleScroll = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(updateFromScroll);
    };

    lastScrollYRef.current = getScrollY();
    window.addEventListener('scroll', handleScroll, { passive: true });
    const mainEl = mainContentRef.current;
    mainEl?.addEventListener('scroll', handleScroll, { passive: true });

    return () => {
      window.removeEventListener('scroll', handleScroll);
      mainEl?.removeEventListener('scroll', handleScroll);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, []);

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
    <div className="min-h-screen bg-[#F3F6FB] md:bg-[#F7F9FC] flex flex-col md:flex-row overflow-x-clip">
      {/* Mobile Backdrop Overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs z-40 md:hidden transition-opacity"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Mobile Header: Scroll-aware fixed header (hides smoothly on scroll-down, reveals compact sticky bar on scroll-up) */}
      <header
        aria-label="Mobile Navigation Header"
        className={`md:hidden fixed top-0 left-0 right-0 z-40 px-3 sm:px-5 flex items-center justify-between overflow-hidden transition-[transform,height,background-color,box-shadow] duration-300 ease-out will-change-transform ${
          mobileHeaderVisible
            ? 'translate-y-0 pointer-events-auto'
            : '-translate-y-full pointer-events-none'
        } ${
          mobileHeaderCompact
            ? 'h-[60px] sm:h-[64px] bg-white/95 backdrop-blur-md shadow-[0_6px_22px_rgba(16,38,75,0.12)]'
            : 'h-[72px] sm:h-[78px] bg-white shadow-[0_2px_12px_rgba(16,38,75,0.06)]'
        }`}
      >
        {/* Hamburger Menu Toggle on Left */}
        <button
          onClick={() => setSidebarOpen(!sidebarOpen)}
          className="p-2 -ml-1 rounded-xl text-[#10264B] hover:bg-slate-100 active:scale-95 transition-all cursor-pointer z-10 flex-shrink-0"
          aria-label="Toggle Navigation Menu"
        >
          {sidebarOpen ? (
            <X className={`stroke-[3] text-[#F47716] transition-all duration-200 ${mobileHeaderCompact ? 'w-6 h-6' : 'w-7 h-7'}`} />
          ) : (
            <Menu className={`stroke-[2.75] text-[#10264B] transition-all duration-200 ${mobileHeaderCompact ? 'w-6 h-6' : 'w-7 h-7'}`} />
          )}
        </button>

        {/* High-clarity Center Logo sized fluidly for standard & compact mobile headers */}
        <Link
          to="/portal/dashboard"
          className="absolute left-1/2 -translate-x-1/2 flex items-center justify-center z-10 max-w-[66vw] sm:max-w-[235px]"
        >
          <img
            src="/aiicqb-full-logo.png"
            alt="AIICQB Logo"
            className={`w-auto max-w-full object-contain select-none transition-[height] duration-300 ease-out ${
              mobileHeaderCompact ? 'h-[44px] sm:h-[48px]' : 'h-[52px] sm:h-[58px]'
            }`}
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
      </header>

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

      {/* Main Content Area (Top clearance matches fixed mobile header so scroll never jumps) */}
      <div className="flex-1 flex flex-col min-w-0 pt-[72px] sm:pt-[78px] md:pt-0">
        {/* Candidate Topbar - Hidden on Mobile, Shown on Desktop */}
        <header className="hidden md:flex bg-white border-b border-gray-200 h-14 sm:h-16 items-center justify-between px-3 sm:px-6 lg:px-8 sticky top-0 z-20 shadow-xs">
          <div className="flex items-center space-x-2 sm:space-x-3">
            <span className="text-[11px] sm:text-xs font-bold uppercase tracking-wider text-[#10264B] bg-slate-100 px-2.5 py-1 rounded-md">
              Candidate Portal
            </span>
            <span className="hidden sm:inline-block text-xs text-slate-500">
              Candidate ID: <span className="font-mono font-bold text-[#F47716]">{candidateId}</span>
            </span>
            {isBgSyncing && (
              <span
                className="hidden sm:inline-flex items-center gap-1.5 text-[10px] font-semibold text-slate-500 bg-slate-50 border border-slate-200 px-2 py-0.5 rounded-full"
                aria-live="polite"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-[#F47716] animate-pulse" />
                <span>Syncing</span>
              </span>
            )}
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
        <main
          ref={mainContentRef}
          className="flex-1 flex flex-col px-2.5 sm:px-5 md:p-6 lg:p-8 pt-2.5 sm:pt-3.5 pb-[calc(4.75rem+env(safe-area-inset-bottom,0px))] sm:pb-[calc(5rem+env(safe-area-inset-bottom,0px))] md:pb-8 w-full overflow-x-clip md:overflow-y-auto"
        >
          <Suspense fallback={null}>
            <Outlet />
          </Suspense>
        </main>
      </div>

      {/* Mobile Fixed Bottom Navigation Bar (Full-Width, Edge-to-Edge Bottom with Safe Area Extension) */}
      <nav
        aria-label="Mobile Bottom Navigation"
        style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
        className="md:hidden fixed bottom-0 left-0 right-0 w-full z-50 bg-gradient-to-b from-[#0E3168] to-[#081F44] text-white border-t border-blue-800/50 shadow-[0_-6px_22px_rgba(8,31,68,0.28)]"
      >
        <div className="w-full max-w-xl mx-auto px-1.5 sm:px-3 pt-1.5 pb-1.5 flex items-center justify-between gap-0.5">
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
