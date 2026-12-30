import React, { useState, useEffect, useRef, Suspense, lazy } from 'react';
import { Link, useNavigate, useSearchParams, Navigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { AuthLeftBanner } from '../../components/AuthLeftBanner';
import { api } from '../../services/api';
import { lockActiveInteraction } from '../../utils/globalClickGuard';
import {
  Mail,
  Lock,
  Eye,
  EyeOff,
  ArrowRight,
  AlertCircle,
  Loader2,
  CheckCircle2,
  X,
  ShieldCheck,
  ShieldAlert,
} from 'lucide-react';

const NetworkStarsBackground = lazy(() =>
  import('../../components/NetworkStarsBackground').then((m) => ({ default: m.NetworkStarsBackground }))
);

export const Login: React.FC = () => {
  const { user, loading: authLoading, login, googleLogin } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const redirect = searchParams.get('redirect');
  const roleParam = searchParams.get('role');
  const message = searchParams.get('message');

  const isAdminUser = (u: any) =>
    Boolean(u && (u.role === 'Super Admin' || (u.role && u.role !== 'Candidate')));

  const resolveDestination = (u: any) => {
    const admin = isAdminUser(u);
    if (redirect && redirect.startsWith('/') && !redirect.startsWith('//') && !redirect.startsWith('/login')) {
      if (!admin && redirect.startsWith('/admin')) {
        return '/portal/dashboard';
      }
      return redirect;
    }
    return admin ? '/admin/dashboard' : '/portal/dashboard';
  };

  const isCandidateSwitchingToAdmin = Boolean(user && !isAdminUser(user) && roleParam === 'admin');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const loginSubmittingRef = useRef(false);
  const googleSubmittingRef = useRef(false);
  const emailInputRef = useRef<HTMLInputElement>(null);
  const passwordInputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [forgotSuccess, setForgotSuccess] = useState('');
  const [showForgotModal, setShowForgotModal] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotError, setForgotError] = useState('');

  const saveBrowserCredential = (id: string, pwd: string, displayName?: string) => {
    try {
      const win = window as any;
      if (win?.PasswordCredential && navigator?.credentials?.store) {
        const cred = new win.PasswordCredential({
          id,
          password: pwd,
          name: displayName || id,
        });
        navigator.credentials.store(cred).catch(() => { });
      }
    } catch (_) { }
  };

  // Condition: Do not show login page to already logged-in users — send directly to target destination
  // Exception: if a Candidate explicitly navigated to /login?role=admin to switch to an Admin account, keep the form accessible.
  useEffect(() => {
    if (user && !isCandidateSwitchingToAdmin) {
      navigate(resolveDestination(user), { replace: true });
    }
  }, [user, navigate, isCandidateSwitchingToAdmin, redirect]);

  // Pre-warm destination portal & dashboard chunks so a single click on Login transitions instantaneously
  useEffect(() => {
    if (user && !isCandidateSwitchingToAdmin) return;
    let cancelled = false;
    const warm = () => {
      if (cancelled) return;
      if (roleParam === 'admin') {
        void import('../../components/AdminLayout');
        void import('../admin/AdminDashboard');
      } else {
        void import('../../components/CandidateLayout');
        void import('../candidate/CandidateDashboard');
        void import('../candidate/CandidateExams');
        void import('../candidate/CandidateCertifications');
      }
    };
    const ric = (window as any).requestIdleCallback;
    const id = typeof ric === 'function' ? ric(warm, { timeout: 600 }) : window.setTimeout(warm, 120);
    return () => {
      cancelled = true;
      if (typeof ric === 'function' && (window as any).cancelIdleCallback) {
        (window as any).cancelIdleCallback(id);
      } else {
        window.clearTimeout(id);
      }
    };
  }, [user, isCandidateSwitchingToAdmin, roleParam]);

  // Prevent flash of login screen if session is already active
  if (user && !isCandidateSwitchingToAdmin) {
    return <Navigate to={resolveDestination(user)} replace />;
  }

  const validateEmailFormat = (val: string) => {
    // Allows valid email or mobile number with digits
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const isMobile = /^\+?[0-9]{7,15}$/.test(val.replace(/[\s-]/g, ''));
    return emailRegex.test(val) || isMobile;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loginSubmittingRef.current) return;
    setError('');
    setForgotSuccess('');

    const rawEmail = emailInputRef.current?.value ?? email;
    const rawPassword = passwordInputRef.current?.value ?? password;
    if (rawEmail !== email) setEmail(rawEmail);
    if (rawPassword !== password) setPassword(rawPassword);

    const cleanInput = rawEmail.trim();
    if (!cleanInput) {
      setError('Please enter your email address or mobile number.');
      return;
    }

    if (!validateEmailFormat(cleanInput)) {
      setError('Please provide a valid email format (e.g. name@example.com) or phone number.');
      return;
    }

    if (!rawPassword) {
      setError('Please enter your account password.');
      return;
    }

    const releaseLock = lockActiveInteraction();
    try {
      loginSubmittingRef.current = true;
      setLoading(true);
      const res = await login({ email: cleanInput, password: rawPassword, rememberMe });
      if (res && res.success) {
        saveBrowserCredential(cleanInput, rawPassword, res.user?.fullName);
        navigate(resolveDestination(res.user), { replace: true });
      } else {
        setError(res?.message || 'Invalid email or password. Please check your credentials.');
      }
    } catch (err: any) {
      setError(err.message || 'Invalid email or password. Please check your credentials.');
    } finally {
      loginSubmittingRef.current = false;
      setLoading(false);
      releaseLock();
    }
  };

  const handleGoogleSignIn = async () => {
    if (googleSubmittingRef.current) return;
    const releaseLock = lockActiveInteraction();
    try {
      googleSubmittingRef.current = true;
      setGoogleLoading(true);
      setError('');
      const res = await googleLogin({ rememberMe });
      if (res && res.success) {
        navigate(resolveDestination(res.user), { replace: true });
      } else if (res && res.message && !res.message.includes('cancelled')) {
        setError(res.message);
      }
    } catch (err: any) {
      setError(err?.message || 'Google sign-in failed. Please try again.');
    } finally {
      googleSubmittingRef.current = false;
      setGoogleLoading(false);
      releaseLock();
    }
  };

  const handleForgotPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setForgotError('');
    const cleanEmail = forgotEmail.trim().toLowerCase();

    if (!cleanEmail) {
      setForgotError('Please enter your registered email address.');
      return;
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(cleanEmail)) {
      setForgotError('Please enter a valid email address (e.g. name@example.com).');
      return;
    }

    try {
      setForgotLoading(true);

      // Step 1: Verify whether the user exists in database
      let backendSuccess = false;
      try {
        const res = await api.forgotPassword(cleanEmail);
        if (res && res.success) {
          backendSuccess = true;
        }
      } catch (beErr: any) {
        if (
          beErr?.message?.includes('No registered account') ||
          beErr?.message?.includes('404') ||
          beErr?.message?.includes('USER_NOT_FOUND')
        ) {
          setForgotError('No registered account found with this email address. Please verify your email or sign up.');
          setForgotLoading(false);
          return;
        }
        console.warn('Backend forgot-password notification note:', beErr?.message);
      }

      // Step 2: Send official Firebase Authentication password reset email (lazy-loaded on demand)
      try {
        const [{ auth }, { sendPasswordResetEmail }] = await Promise.all([
          import('../../config/firebase'),
          import('firebase/auth'),
        ]);
        const actionCodeSettings = {
          url: `${window.location.origin}/reset-password`,
          handleCodeInApp: true,
        };
        await sendPasswordResetEmail(auth, cleanEmail, actionCodeSettings).catch(async (fbInnerErr: any) => {
          // If continuing URL domain is not authorized in console, fallback to standard Firebase template
          if (
            fbInnerErr?.code === 'auth/unauthorized-continue-uri' ||
            fbInnerErr?.code === 'auth/invalid-continue-uri'
          ) {
            await sendPasswordResetEmail(auth, cleanEmail);
          } else {
            throw fbInnerErr;
          }
        });
      } catch (fbErr: any) {
        console.warn('Firebase sendPasswordResetEmail note:', fbErr);
        if (fbErr?.code === 'auth/user-not-found') {
          setForgotError('No registered account found with this email address.');
          setForgotLoading(false);
          return;
        } else if (fbErr?.code === 'auth/invalid-email') {
          setForgotError('Please enter a valid email address.');
          setForgotLoading(false);
          return;
        } else if (fbErr?.code === 'auth/too-many-requests') {
          setForgotError('Too many password reset requests. Please wait a few moments before trying again.');
          setForgotLoading(false);
          return;
        } else if (fbErr?.code === 'auth/network-request-failed') {
          setForgotError('Network error connecting to authentication servers. Please verify your internet connection.');
          setForgotLoading(false);
          return;
        }

        if (!backendSuccess) {
          setForgotError(fbErr?.message || 'Failed to dispatch password reset email. Please try again.');
          setForgotLoading(false);
          return;
        }
      }

      setShowForgotModal(false);
      setForgotSuccess(
        `Password reset instructions have been dispatched to ${cleanEmail}. Please check your inbox (and spam folder) to set your new password.`
      );
      setError('');
    } catch (err: any) {
      setForgotError(err?.message || 'Failed to send reset link. Please try again.');
    } finally {
      setForgotLoading(false);
    }
  };

  return (
    <div
      className="min-h-screen lg:h-screen lg:max-h-screen w-full flex flex-col lg:flex-row items-center justify-center lg:justify-between relative bg-[#FFF9F5] lg:bg-cover lg:bg-center font-sans overflow-x-hidden lg:overflow-hidden"
      style={{ backgroundImage: `url('/login-bg-clean.jpg')` }}
    >
      {/* Dark Subtle Backdrop Overlay on Large Screens */}
      <div className="absolute inset-0 bg-[#06142A]/30 pointer-events-none z-0 hidden lg:block" />

      {/* Animated Moving Stars & Interconnected International Network Background on Desktop (Lazy Loaded) */}
      <div className="hidden lg:block">
        <Suspense fallback={null}>
          <NetworkStarsBackground />
        </Suspense>
      </div>

      {/* LEFT COLUMN: Hero Content (Hidden on Mobile/Tablet, Displayed on Large Screens) */}
      <AuthLeftBanner />

      {/* RIGHT COLUMN: Authentication Container - Matching Screenshot exactly on mobile */}
      <div className="relative w-full lg:w-[48%] xl:w-[45%] min-h-screen lg:min-h-0 lg:h-full flex flex-col items-center justify-center px-4 py-6 sm:px-6 lg:px-8 z-10 bg-white lg:bg-transparent overflow-y-auto overflow-x-hidden">

        {/* Mobile Decorative Top Curved Orange Waves matching Screenshot */}
        <div className="lg:hidden absolute top-0 left-0 right-0 h-40 overflow-hidden pointer-events-none z-0">
          <svg viewBox="0 0 400 160" preserveAspectRatio="none" className="w-full h-full">
            <path
              d="M0,0 L400,0 L400,60 C320,130 180,40 0,110 Z"
              fill="url(#orangeGradTopMobile)"
            />
            <path
              d="M0,0 L400,0 L400,40 C280,100 140,20 0,80 Z"
              fill="#F47716"
              opacity="0.85"
            />
            <defs>
              <linearGradient id="orangeGradTopMobile" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#F47716" />
                <stop offset="60%" stopColor="#FF8F33" />
                <stop offset="100%" stopColor="#FFAA5C" />
              </linearGradient>
            </defs>
          </svg>
        </div>

        {/* Mobile Decorative Bottom Curved Orange Waves matching Screenshot */}
        <div className="lg:hidden absolute bottom-0 left-0 right-0 h-36 overflow-hidden pointer-events-none z-0">
          <svg viewBox="0 0 400 140" preserveAspectRatio="none" className="w-full h-full">
            <path
              d="M0,100 C120,40 260,120 400,60 L400,140 L0,140 Z"
              fill="url(#orangeGradBottomMobile)"
            />
            <path
              d="M0,120 C140,65 280,135 400,85 L400,140 L0,140 Z"
              fill="#F47716"
              opacity="0.9"
            />
            <defs>
              <linearGradient id="orangeGradBottomMobile" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#FF9B42" />
                <stop offset="50%" stopColor="#FF8324" />
                <stop offset="100%" stopColor="#F47716" />
              </linearGradient>
            </defs>
          </svg>
        </div>

        <div className="relative w-full max-w-[390px] sm:max-w-[420px] lg:max-w-[440px] bg-white rounded-3xl lg:shadow-[0_20px_60px_-15px_rgba(10,30,60,0.25)] lg:border lg:border-gray-100 px-4 py-5 sm:p-6 lg:p-7 transition-all my-auto z-10">

          {/* AIICQB Official Logo matching Screenshot */}
          <div className="flex flex-col items-center mt-2 mb-4">
            <Link to="/" className="inline-block transition-transform hover:scale-105">
              <img
                src="/aiicqb-full-logo.png"
                alt="AIICQB – AI International Certification & Qualification Board"
                loading="eager"
                decoding="async"
                className="h-14 sm:h-16 w-auto object-contain drop-shadow-xs"
              />
            </Link>
          </div>

          {/* Heading & Subtitle matching Screenshot */}
          <div className="text-center space-y-1 mb-5">
            <h1 className="text-2xl sm:text-3xl font-black text-[#10264B] tracking-tight">
              Welcome Back
            </h1>
            <p className="text-xs sm:text-sm text-gray-500 font-medium">
              Login to your AIICQB account
            </p>
          </div>

          {/* Candidate switching to Admin prompt */}
          {isCandidateSwitchingToAdmin && (
            <div className="mb-4 p-3 bg-amber-50 border border-amber-200 rounded-xl flex items-start space-x-2.5">
              <ShieldAlert className="w-4 h-4 text-[#F47716] flex-shrink-0 mt-0.5" />
              <div className="flex-1 text-xs text-[#10264B]">
                <p className="font-bold">Administrator Sign-In Required</p>
                <p className="text-[11px] text-amber-900 mt-0.5">
                  Currently signed in as <strong>{user?.fullName || user?.email}</strong>. Sign in with an administrator account below.
                </p>
              </div>
            </div>
          )}

          {/* Enrollment Login Prompt if redirected */}
          {message && (
            <div className="mb-4 p-3 bg-blue-50 border border-blue-200 rounded-xl flex items-start space-x-2.5">
              <ShieldAlert className="w-4 h-4 text-[#10264B] flex-shrink-0 mt-0.5" />
              <div className="flex-1 text-xs text-[#10264B]">
                <p className="font-bold">{message}</p>
              </div>
            </div>
          )}

          {/* Error Message Alert */}
          {error && (
            <div className="mb-4 p-3 bg-rose-50 border border-rose-200 rounded-xl flex items-start space-x-2 text-rose-700 text-xs font-semibold animate-fadeIn">
              <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
              <span className="flex-1 leading-snug">{error}</span>
            </div>
          )}

          {/* Forgot Password Success Feedback */}
          {forgotSuccess && (
            <div className="mb-4 p-3 bg-emerald-50 border border-emerald-200 rounded-xl flex items-start space-x-2 text-emerald-800 text-xs font-semibold animate-fadeIn">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0 mt-0.5" />
              <span className="flex-1 leading-snug">{forgotSuccess}</span>
            </div>
          )}

          {/* Login Form — semantic form attributes for native browser autofill & password manager compatibility */}
          <form
            id="login-form"
            name="login"
            autoComplete="on"
            onSubmit={handleSubmit}
            className="space-y-4 lg:space-y-5"
            noValidate
          >
            {/* Email Address Input - Responsive touch target height (48px mobile, 56px desktop) */}
            <div>
              <label htmlFor="login-email" className="sr-only">
                Email Address
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 lg:pl-4 flex items-center pointer-events-none text-gray-500">
                  <Mail className="w-5 h-5 lg:w-5.5 lg:h-5.5 stroke-[1.8]" />
                </div>
                <input
                  ref={emailInputRef}
                  id="login-email"
                  name="email"
                  type="email"
                  inputMode="email"
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Email Address"
                  className="w-full pl-11 lg:pl-12 pr-4 h-12 lg:h-14 text-base sm:text-sm lg:text-base bg-white border border-gray-300 rounded-xl lg:rounded-2xl text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-[#F47716] focus:border-transparent transition-all shadow-xs hover:border-gray-400"
                />
              </div>
            </div>

            {/* Password Input - Responsive touch target height (48px mobile, 56px desktop) */}
            <div>
              <label htmlFor="login-password" className="sr-only">
                Password
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 lg:pl-4 flex items-center pointer-events-none text-gray-500">
                  <Lock className="w-5 h-5 lg:w-5.5 lg:h-5.5 stroke-[1.8]" />
                </div>
                <input
                  ref={passwordInputRef}
                  id="login-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Password"
                  className="w-full pl-11 lg:pl-12 pr-11 lg:pr-12 h-12 lg:h-14 text-base sm:text-sm lg:text-base bg-white border border-gray-300 rounded-xl lg:rounded-2xl text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-[#F47716] focus:border-transparent transition-all shadow-xs hover:border-gray-400"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute inset-y-0 right-0 w-11 lg:w-12 h-full flex items-center justify-center text-gray-500 hover:text-gray-800 transition-colors cursor-pointer"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="w-5 h-5 stroke-[1.8]" /> : <Eye className="w-5 h-5 stroke-[1.8]" />}
                </button>
              </div>
            </div>

            {/* Remember Me & Forgot Password */}
            <div className="flex items-center justify-between pt-0.5 text-xs sm:text-sm">
              <label className="flex items-center space-x-2 cursor-pointer select-none py-1">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="w-4 h-4 lg:w-4.5 lg:h-4.5 rounded text-[#F47716] border-gray-300 focus:ring-[#F47716]"
                />
                <span className="text-gray-700 lg:text-gray-800 font-medium lg:text-sm">Remember Me</span>
              </label>

              <button
                type="button"
                onClick={() => {
                  setForgotEmail(email);
                  setShowForgotModal(true);
                }}
                className="font-bold text-[#F47716] hover:text-[#DC660E] transition-colors py-1 cursor-pointer lg:text-sm"
              >
                Forgot Password?
              </button>
            </div>

            {/* Login Primary Button - Instant inline spinner feedback while authenticating */}
            <button
              type="submit"
              disabled={loading}
              className="w-full h-12 lg:h-14 bg-[#F47716] hover:bg-[#E35D00] active:bg-[#C95000] active:scale-[0.99] text-white font-bold text-base lg:text-lg rounded-xl lg:rounded-2xl shadow-md hover:shadow-orange-500/25 flex items-center justify-center space-x-2 transition-colors transition-transform cursor-pointer disabled:opacity-90 disabled:cursor-wait mt-3 lg:mt-4"
            >
              {loading ? (
                <>
                  <Loader2 className="w-5 h-5 animate-spin flex-shrink-0" />
                  <span>Signing in...</span>
                </>
              ) : (
                <span>Login</span>
              )}
            </button>
          </form>

          {/* OR Divider matching Screenshot */}
          <div className="relative my-4 sm:my-5 lg:my-6">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-gray-300"></div>
            </div>
            <div className="relative flex justify-center text-xs lg:text-sm">
              <span className="px-3 bg-white text-gray-700 font-bold tracking-wider">OR</span>
            </div>
          </div>

          {/* Continue with Google Button - Real Functional Google Authentication */}
          <div>
            <button
              type="button"
              disabled={googleLoading}
              onClick={handleGoogleSignIn}
              className="w-full h-12 lg:h-14 flex items-center justify-center space-x-2.5 bg-white border border-gray-300 hover:border-gray-400 hover:bg-gray-50 rounded-xl lg:rounded-2xl text-sm lg:text-base font-bold text-[#10264B] shadow-2xs transition-all cursor-pointer disabled:opacity-80 disabled:cursor-wait"
            >
              {googleLoading ? (
                <Loader2 className="w-5 h-5 animate-spin text-[#F47716] flex-shrink-0" />
              ) : (
                <svg className="w-5 h-5 lg:w-5.5 lg:h-5.5 flex-shrink-0" viewBox="0 0 24 24">
                  <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.8-2.4 3.66v3.04h3.88c2.27-2.09 3.665-5.17 3.665-9.14z" />
                  <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.04c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.25v3.13C3.26 21.36 7.33 24 12 24z" />
                  <path fill="#FBBC05" d="M5.28 14.28c-.25-.72-.38-1.49-.38-2.28s.14-1.56.38-2.28V6.59H1.25C.45 8.18 0 9.99 0 12s.45 3.82 1.25 5.41l4.03-3.13z" />
                  <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.33 0 3.26 2.64 1.25 6.59l4.03 3.13c.95-2.83 3.6-4.97 6.72-4.97z" />
                </svg>
              )}
              <span>{googleLoading ? 'Connecting...' : 'Continue with Google'}</span>
            </button>
          </div>

          {/* Sign Up Redirect Link matching Screenshot */}
          <div className="mt-4 text-center">
            <p className="text-xs sm:text-sm text-gray-700 font-medium">
              Don’t have an account?{' '}
              <Link
                to={`/signup${searchParams.toString() ? `?${searchParams.toString()}` : ''}`}
                className="font-bold text-[#F47716] hover:text-[#DC660E] underline transition-colors ml-1"
              >
                Sign Up
              </Link>
            </p>
          </div>
        </div>
      </div>

      {/* Forgot Password Modal */}
      {showForgotModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-6 shadow-2xl space-y-4 animate-scaleUp">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#10264B]">Reset Password</h3>
              <button
                onClick={() => {
                  setShowForgotModal(false);
                  setForgotError('');
                }}
                className="text-[#F47716] hover:bg-orange-50 p-1 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4 text-[#F47716] stroke-[3]" />
              </button>
            </div>
            <p className="text-xs text-gray-500 leading-relaxed">
              Enter your registered email address to receive password reset instructions.
            </p>

            {forgotError && (
              <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl flex items-start gap-2 animate-fadeIn">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span className="leading-snug">{forgotError}</span>
              </div>
            )}

            <form onSubmit={handleForgotPasswordSubmit} autoComplete="on" className="space-y-3">
              <div>
                <label htmlFor="forgot-email" className="block text-[11px] font-semibold text-gray-700 mb-1">
                  Registered Email Address
                </label>
                <input
                  id="forgot-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  value={forgotEmail}
                  onChange={(e) => {
                    setForgotEmail(e.target.value);
                    if (forgotError) setForgotError('');
                  }}
                  placeholder="name@example.com"
                  className="w-full px-3 py-2.5 text-xs border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#10264B]"
                />
              </div>
              <button
                type="submit"
                disabled={forgotLoading}
                className="w-full py-2.5 bg-[#10264B] hover:bg-[#1B365D] text-white font-bold text-xs rounded-lg shadow-sm flex items-center justify-center space-x-1.5 transition-all cursor-pointer disabled:opacity-50"
              >
                {forgotLoading ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Validating & Sending...</span>
                  </>
                ) : (
                  <span>Send Reset Link</span>
                )}
              </button>
            </form>
          </div>
        </div>
      )}

    </div>
  );
};
