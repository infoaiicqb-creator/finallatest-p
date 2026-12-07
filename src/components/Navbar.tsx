import React, { useState, useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import {
  Menu,
  X,
  Globe,
  User,
  LogOut,
  ChevronDown,
  Award,
  Home,
  Monitor,
  GraduationCap,
  Users,
  Headphones,
  ChevronRight,
  UserPlus,
  BadgeCheck,
} from 'lucide-react';

export const Navbar: React.FC = () => {
  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);

  // Lock background page scroll while full-screen mobile menu is open
  useEffect(() => {
    if (mobileMenuOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [mobileMenuOpen]);

  const navLinks = [
    { label: 'Home', path: '/', icon: Home },
    { label: 'Certifications', path: '/certifications', icon: Award },
    { label: 'Exams', path: '/exams', icon: Monitor },
    { label: 'About Us', path: '/about', icon: Users },
    { label: 'Support', path: '/support', icon: Headphones },
  ];

  const isActive = (path: string) => {
    if (path === '/' && location.pathname === '/') return true;
    if (path !== '/' && location.pathname.startsWith(path)) return true;
    return false;
  };

  return (
    <header className="sticky top-0 z-50 bg-white border-b border-gray-200 shadow-sm">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="relative flex items-center justify-between h-[72px] sm:h-20">
          {/* Mobile Left Spacer so Logo stays perfectly centered and Menu Button stays on right */}
          <div className="w-10 md:hidden flex-shrink-0" aria-hidden="true" />

          {/* AIICQB Logo (Centered dedicated mobile logo on mobile, Left-aligned on desktop) */}
          <Link
            to="/"
            className="absolute left-1/2 -translate-x-1/2 md:static md:translate-x-0 flex items-center justify-center group py-1 sm:py-2"
          >
            <img
              src="/aiicqb-mobile-logo.png"
              alt="AIICQB Logo"
              className="md:hidden h-14 w-auto max-w-[195px] object-contain"
              style={{ imageRendering: '-webkit-optimize-contrast' }}
            />
            <img
              src="/aicqb-logo.png"
              alt="AIICQB Logo"
              className="hidden md:block h-16 w-auto object-contain transition-transform group-hover:scale-105"
              style={{ imageRendering: '-webkit-optimize-contrast' }}
            />
          </Link>

          {/* Desktop Navigation */}
          <nav className="hidden md:flex items-center space-x-2 lg:space-x-6">
            {navLinks.map((item) => (
              <Link
                key={item.path}
                to={item.path}
                className={`px-3 py-2 rounded-md text-sm font-medium transition-colors ${isActive(item.path)
                  ? 'text-[#F47716] font-semibold border-b-2 border-[#F47716]'
                  : 'text-[#10264B] hover:text-[#F47716]'
                  }`}
              >
                {item.label}
              </Link>
            ))}
          </nav>

          {/* Right Action Buttons */}
          <div className="hidden md:flex items-center space-x-3">
            <Link
              to="/verify"
              className="inline-flex items-center text-xs font-semibold text-[#10264B] bg-slate-100 hover:bg-slate-200 px-3 py-2 rounded-md transition-colors"
            >
              <Award className="w-3.5 h-3.5 mr-1.5 text-[#F47716]" />
              Verify Certificate
            </Link>

            {user ? (
              <div className="relative">
                <button
                  onClick={() => setDropdownOpen(!dropdownOpen)}
                  className="flex items-center space-x-2 bg-[#10264B] text-white px-3.5 py-2 rounded-md text-sm font-medium hover:bg-[#1E3A6E] transition-colors"
                >
                  <User className="w-4 h-4 text-[#F47716]" />
                  <span>{user.fullName || user.email}</span>
                  <ChevronDown className="w-3.5 h-3.5 opacity-80" />
                </button>

                {dropdownOpen && (
                  <div className="absolute right-0 mt-2 w-56 bg-white rounded-lg shadow-xl border border-gray-100 py-1.5 z-50 text-sm">
                    <div className="px-4 py-2 border-b border-gray-100">
                      <p className="text-xs text-gray-500">Signed in as</p>
                      <p className="font-semibold text-[#10264B] truncate">{user.email}</p>
                      <span className="inline-block mt-1 px-2 py-0.5 text-xs bg-orange-100 text-[#F47716] font-medium rounded">
                        {user.role}
                      </span>
                    </div>

                    {user.role === 'Candidate' ? (
                      <>
                        <Link
                          to="/portal/dashboard"
                          onClick={() => setDropdownOpen(false)}
                          className="block px-4 py-2 text-[#10264B] hover:bg-gray-50 font-medium"
                        >
                          Candidate Portal
                        </Link>
                        <Link
                          to="/portal/certificates"
                          onClick={() => setDropdownOpen(false)}
                          className="block px-4 py-2 text-[#10264B] hover:bg-gray-50 font-medium"
                        >
                          My Certificates
                        </Link>
                        <Link
                          to="/portal/exams"
                          onClick={() => setDropdownOpen(false)}
                          className="block px-4 py-2 text-[#10264B] hover:bg-gray-50 font-medium"
                        >
                          My Exams
                        </Link>
                      </>
                    ) : (
                      <>
                        <Link
                          to="/admin/dashboard"
                          onClick={() => setDropdownOpen(false)}
                          className="block px-4 py-2 text-[#10264B] hover:bg-gray-50 font-medium"
                        >
                          Super Admin Portal
                        </Link>
                        <Link
                          to="/portal/dashboard"
                          onClick={() => setDropdownOpen(false)}
                          className="block px-4 py-2 text-gray-600 hover:bg-gray-50 font-medium text-xs"
                        >
                          Candidate Portal View
                        </Link>
                      </>
                    )}

                    <Link
                      to="/portal/profile"
                      onClick={() => setDropdownOpen(false)}
                      className="block px-4 py-2 text-gray-600 hover:bg-gray-50"
                    >
                      My Profile
                    </Link>

                    <button
                      onClick={() => {
                        setDropdownOpen(false);
                        logout();
                        navigate('/');
                      }}
                      className="w-full text-left flex items-center px-4 py-2 text-red-600 hover:bg-red-50 border-t border-gray-100 mt-1"
                    >
                      <LogOut className="w-4 h-4 mr-2" />
                      Sign Out
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex items-center space-x-2">
                <Link
                  to="/login"
                  className="px-4 py-2 rounded-md text-sm font-semibold text-[#10264B] hover:text-[#F47716] transition-colors"
                >
                  Login
                </Link>
                <Link
                  to="/signup"
                  className="px-5 py-2 rounded-md text-sm font-semibold text-white bg-[#F47716] hover:bg-[#DC660E] shadow-sm transition-all transform active:scale-95"
                >
                  Sign Up
                </Link>
              </div>
            )}
          </div>

          {/* Mobile menu button matching uploaded screenshot */}
          <div className="flex md:hidden items-center">
            <button
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className={`p-2 sm:p-2.5 rounded-xl border active:scale-95 transition-all shadow-xs cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#F47716]/40 ${
                mobileMenuOpen
                  ? 'border-orange-300 bg-orange-50 text-[#F47716]'
                  : 'border-gray-300 hover:border-[#F47716] bg-white text-[#10264B] hover:bg-gray-50'
              }`}
              aria-label="Toggle navigation menu"
            >
              {mobileMenuOpen ? (
                <X className="w-6 h-6 text-[#F47716] stroke-[3]" />
              ) : (
                <Menu className="w-6 h-6 text-[#10264B]" />
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Full-Screen Mobile Toggle Menu */}
      {mobileMenuOpen && (
        <div className="md:hidden fixed inset-0 z-[100] bg-white flex flex-col h-[100dvh] w-full overflow-hidden">
          {/* Full-Screen Menu Top Bar (Centered Logo matching main mobile header) */}
          <div className="relative flex items-center justify-between px-4 h-[72px] sm:h-20 border-b border-gray-100 flex-shrink-0 bg-white">
            <div className="w-10 flex-shrink-0" aria-hidden="true" />
            <Link
              to="/"
              onClick={() => setMobileMenuOpen(false)}
              className="absolute left-1/2 -translate-x-1/2 flex items-center justify-center py-1"
            >
              <img
                src="/aiicqb-mobile-logo.png"
                alt="AIICQB Logo"
                className="h-14 w-auto max-w-[195px] object-contain"
                style={{ imageRendering: '-webkit-optimize-contrast' }}
              />
            </Link>
            <button
              onClick={() => setMobileMenuOpen(false)}
              className="p-2 sm:p-2.5 rounded-xl border border-orange-300 hover:border-[#F47716] bg-orange-50/70 hover:bg-orange-100 text-[#F47716] active:scale-95 transition-all shadow-xs cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#F47716]/40"
              aria-label="Close navigation menu"
            >
              <X className="w-6 h-6 text-[#F47716] stroke-[3]" />
            </button>
          </div>

          {/* Scrollable Navigation Links & Featured Card */}
          <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
            <div className="space-y-1.5">
              {navLinks.map((item) => {
                const Icon = item.icon;
                const active = isActive(item.path);
                return (
                  <Link
                    key={item.path}
                    to={item.path}
                    onClick={() => setMobileMenuOpen(false)}
                    className={`group flex items-center justify-between px-3.5 py-3.5 rounded-xl transition-all relative ${active
                      ? 'bg-gradient-to-r from-orange-100 via-orange-50 to-orange-50/30 text-[#F47716] font-bold border border-orange-200/80 shadow-xs'
                      : 'text-[#10264B] hover:bg-orange-50/40 font-semibold border-b border-gray-100'
                      }`}
                  >
                    {/* Active Left Indicator Pill */}
                    {active && (
                      <span className="absolute left-0 top-2 bottom-2 w-1.5 bg-[#F47716] rounded-r-md" />
                    )}
                    <div className="flex items-center space-x-3.5 pl-1">
                      <Icon className={`w-5 h-5 flex-shrink-0 ${active ? 'text-[#F47716]' : 'text-[#10264B]'}`} />
                      <span className="text-base tracking-tight">{item.label}</span>
                    </div>
                    <ChevronRight className="w-4 h-4 flex-shrink-0 text-[#F47716] stroke-[2.5] group-hover:translate-x-0.5 transition-transform" />
                  </Link>
                );
              })}
            </div>

            {/* Verify Certificate Featured Card */}
            <Link
              to="/verify"
              onClick={() => setMobileMenuOpen(false)}
              className="group flex items-center justify-between p-4 rounded-2xl border border-orange-200/90 bg-gradient-to-r from-orange-50/60 via-orange-50/30 to-orange-100/40 hover:from-orange-100/80 hover:to-orange-100 transition-all shadow-xs"
            >
              <div className="flex items-center space-x-3.5">
                <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#F47716] to-[#E06305] text-white flex items-center justify-center shadow-md shadow-orange-500/20 flex-shrink-0">
                  <BadgeCheck className="w-5 h-5 text-white" />
                </div>
                <span className="font-bold text-[#10264B] text-[15px] tracking-tight">
                  Verify Certificate
                </span>
              </div>
              <ChevronRight className="w-4 h-4 text-[#F47716] stroke-[2.5] group-hover:translate-x-0.5 transition-transform flex-shrink-0" />
            </Link>
          </div>

          {/* Pinned Bottom Actions Area */}
          <div className="px-4 py-4 pb-6 border-t border-gray-100 bg-white flex-shrink-0">
            {user ? (
              <div className="space-y-2.5">
                <div className="px-3.5 py-2.5 bg-slate-50 rounded-xl border border-slate-200 flex items-center justify-between">
                  <div className="truncate pr-2">
                    <p className="text-xs font-bold text-[#10264B] truncate">{user.fullName || user.email}</p>
                    <p className="text-[10px] text-gray-500 font-medium">{user.role}</p>
                  </div>
                  <span className="px-2 py-0.5 text-[10px] bg-orange-100 text-[#F47716] font-bold rounded">
                    Active
                  </span>
                </div>

                <Link
                  to={user.role === 'Candidate' ? '/portal/dashboard' : '/admin/dashboard'}
                  onClick={() => setMobileMenuOpen(false)}
                  className="block w-full text-center py-3 px-4 rounded-xl font-bold text-sm text-white bg-[#10264B] hover:bg-[#1E3A6E] shadow-sm transition-all"
                >
                  Go to {user.role === 'Candidate' ? 'Candidate Portal' : 'Admin Portal'}
                </Link>

                <button
                  onClick={() => {
                    setMobileMenuOpen(false);
                    logout();
                    navigate('/');
                  }}
                  className="w-full text-center flex items-center justify-center space-x-2 py-2.5 px-4 text-xs font-bold text-red-600 hover:bg-red-50 rounded-xl border border-red-200 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <Link
                  to="/login"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex items-center justify-center space-x-2 py-3.5 px-4 rounded-xl font-bold text-sm text-[#10264B] bg-white border border-gray-300 hover:border-[#10264B] active:bg-gray-50 transition-all shadow-xs"
                >
                  <User className="w-4 h-4 text-[#10264B]" />
                  <span>Login</span>
                </Link>
                <Link
                  to="/signup"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex items-center justify-center space-x-2 py-3.5 px-4 rounded-xl font-bold text-sm text-white bg-[#F47716] hover:bg-[#DC660E] active:scale-[0.98] shadow-md shadow-orange-500/25 transition-all"
                >
                  <UserPlus className="w-4 h-4 text-white" />
                  <span>Sign Up</span>
                </Link>
              </div>
            )}
          </div>
        </div>
      )}
    </header>
  );
};

