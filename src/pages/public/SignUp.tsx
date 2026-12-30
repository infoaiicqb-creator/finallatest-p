import React, { useState, useEffect, useRef, Suspense, lazy } from 'react';
import { Link, useNavigate, useSearchParams, Navigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { lockActiveInteraction } from '../../utils/globalClickGuard';
import { AuthLeftBanner } from '../../components/AuthLeftBanner';
import {
  User,
  Mail,
  Lock,
  Phone,
  Eye,
  EyeOff,
  ArrowRight,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';

const NetworkStarsBackground = lazy(() =>
  import('../../components/NetworkStarsBackground').then((m) => ({ default: m.NetworkStarsBackground }))
);

const COUNTRY_CODES = [
  { code: '+91', country: 'India', flag: '🇮🇳' },
  { code: '+1', country: 'USA / Canada', flag: '🇺🇸' },
  { code: '+44', country: 'United Kingdom', flag: '🇬🇧' },
  { code: '+971', country: 'United Arab Emirates', flag: '🇦🇪' },
  { code: '+61', country: 'Australia', flag: '🇦🇺' },
  { code: '+65', country: 'Singapore', flag: '🇸🇬' },
  { code: '+49', country: 'Germany', flag: '🇩🇪' },
  { code: '+33', country: 'France', flag: '🇫🇷' },
  { code: '+81', country: 'Japan', flag: '🇯🇵' },
  { code: '+966', country: 'Saudi Arabia', flag: '🇸🇦' },
  { code: '+41', country: 'Switzerland', flag: '🇨🇭' },
  { code: '+31', country: 'Netherlands', flag: '🇳🇱' },
];

export const SignUp: React.FC = () => {
  const { user, register, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  // Form Fields State (all hooks must run before any conditional return)
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [countryCode, setCountryCode] = useState('+91');
  const [mobileNumber, setMobileNumber] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [agreeTerms, setAgreeTerms] = useState(true);

  // Status & Validation State
  const submittingRef = useRef(false);
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  useEffect(() => {
    if (user) {
      navigate('/portal/dashboard', { replace: true });
    }
  }, [user, navigate]);

  if (user) {
    return <Navigate to="/portal/dashboard" replace />;
  }

  const validateForm = () => {
    if (!fullName.trim()) {
      setError('Please provide your Full Name.');
      return false;
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!email.trim() || !emailRegex.test(email.trim())) {
      setError('Please provide a valid email address (e.g. name@example.com).');
      return false;
    }

    const cleanMobile = mobileNumber.replace(/\D/g, '');
    if (!cleanMobile || cleanMobile.length < 7 || cleanMobile.length > 15) {
      setError('Please provide a valid mobile number (7 to 15 digits).');
      return false;
    }

    if (!password || password.length < 6) {
      setError('Password must be at least 6 characters in length.');
      return false;
    }

    if (password !== confirmPassword) {
      setError('Confirm Password does not match Password.');
      return false;
    }

    if (!agreeTerms) {
      setError('You must accept the AIICQB Terms & Conditions and Privacy Policy to proceed.');
      return false;
    }

    return true;
  };

  // Registration with immediate duplicate-click lock & loading feedback
  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;
    setError('');
    setSuccessMessage('');

    if (!validateForm()) return;

    const releaseLock = lockActiveInteraction();
    try {
      submittingRef.current = true;

      const regRes = await register({
        fullName: fullName.trim(),
        email: email.trim(),
        countryCode,
        phoneNumber: mobileNumber.trim(),
        password,
        confirmPassword,
        agreeTerms,
        emailVerified: true,
      });

      if (regRes && regRes.success) {
        try {
          const win = window as any;
          if (win?.PasswordCredential && navigator?.credentials?.store) {
            const cred = new win.PasswordCredential({
              id: email.trim(),
              password,
              name: fullName.trim() || email.trim(),
            });
            navigator.credentials.store(cred).catch(() => { });
          }
        } catch (_) { }
        setSuccessMessage('Congratulations! Your AIICQB account has been created successfully.');
        navigate('/portal/dashboard', { replace: true });
        return;
      } else {
        setError(regRes?.message || 'Registration failed. Please try again.');
      }
    } catch (err: any) {
      console.error('[Registration Error]:', err);
      setError(err?.message || 'Registration failed. Please check your information and try again.');
    } finally {
      submittingRef.current = false;
      releaseLock();
    }
  };

  return (
    <div
      className="min-h-screen lg:h-screen lg:max-h-screen w-full flex flex-col lg:flex-row items-center justify-center lg:justify-between relative bg-cover bg-center font-sans overflow-x-hidden lg:overflow-hidden"
      style={{ backgroundImage: `url('/login-bg-clean.jpg')` }}
    >
      {/* Dark Subtle Backdrop Overlay for Perfect Contrast */}
      <div className="absolute inset-0 bg-[#06142A]/30 pointer-events-none z-0" />

      {/* Animated Moving Stars & Interconnected International Network Background (Lazy Loaded on Desktop) */}
      <div className="hidden lg:block">
        <Suspense fallback={null}>
          <NetworkStarsBackground />
        </Suspense>
      </div>

      {/* LEFT COLUMN: Hero Content (Hidden on Mobile/Tablet, Displayed on Large Screens) */}
      <AuthLeftBanner />

      {/* RIGHT COLUMN: Registration Form Container - Mobile First Full Width */}
      <div className="relative w-full lg:w-[48%] xl:w-[45%] min-h-screen lg:min-h-0 lg:h-full flex items-center justify-center px-3 py-6 sm:px-6 lg:p-6 z-10 overflow-y-auto overflow-x-hidden">
        <div className="w-full max-w-[460px] bg-white rounded-2xl sm:rounded-3xl shadow-[0_20px_60px_-15px_rgba(10,30,60,0.25)] border border-gray-100 px-4 py-5 sm:p-7 transition-all my-auto backdrop-blur-xs">

          {/* AIICQB Official Logo */}
          <div className="flex flex-col items-center mb-3">
            <Link to="/" className="inline-block transition-transform hover:scale-105">
              <img
                src="/aiicqb-full-logo.png"
                alt="AIICQB – AI International Certification & Qualification Board"
                className="h-12 sm:h-14 w-auto object-contain drop-shadow-xs"
              />
            </Link>
          </div>

          {/* Heading & Subtitle */}
          <div className="text-center space-y-1 mb-4">
            <h1 className="text-xl sm:text-2xl font-black text-[#10264B] tracking-tight">
              Create Your Account
            </h1>
            <p className="text-xs sm:text-sm text-gray-500 font-medium">
              Register for your AIICQB certification portal
            </p>
          </div>

          {/* Error Message Alert */}
          {error && (
            <div className="mb-4 p-3 bg-rose-50 border border-rose-200 rounded-xl flex items-start space-x-2 text-rose-700 text-xs font-semibold animate-fadeIn">
              <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
              <span className="flex-1 leading-snug">{error}</span>
            </div>
          )}

          {/* Registration Success Alert */}
          {successMessage && (
            <div className="mb-4 p-3 bg-emerald-50 border border-emerald-200 rounded-xl flex items-start space-x-2 text-emerald-800 text-xs font-semibold animate-fadeIn">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0 mt-0.5" />
              <span className="flex-1 leading-snug">{successMessage}</span>
            </div>
          )}

          {/* Registration Form */}
          <form
            id="signup-form"
            name="signup"
            method="post"
            action="/signup"
            autoComplete="on"
            onSubmit={handleRegister}
            className="space-y-3.5"
            noValidate
          >
            {/* Full Name */}
            <div>
              <label htmlFor="signup-fullname" className="block text-xs font-bold text-gray-700 mb-1">
                Full Name
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-gray-400">
                  <User className="w-4 h-4" />
                </div>
                <input
                  id="signup-fullname"
                  name="name"
                  type="text"
                  autoComplete="name"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Enter your full name"
                  className="w-full pl-10 pr-4 h-12 text-base sm:text-sm bg-white border border-gray-300 rounded-xl text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-[#10264B] focus:border-transparent transition-all shadow-xs"
                />
              </div>
            </div>

            {/* Email Address */}
            <div>
              <label htmlFor="signup-email" className="block text-xs font-bold text-gray-700 mb-1">
                Email Address
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-gray-400">
                  <Mail className="w-4 h-4" />
                </div>
                <input
                  id="signup-email"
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
                  placeholder="Enter your email address"
                  className="w-full pl-10 pr-4 h-12 text-base sm:text-sm bg-white border border-gray-300 rounded-xl text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-[#10264B] focus:border-transparent transition-all shadow-xs"
                />
              </div>
            </div>

            {/* Mobile Number with Country Code Selection */}
            <div>
              <label htmlFor="signup-mobile" className="block text-xs font-bold text-gray-700 mb-1">
                Mobile Number
              </label>
              <div className="flex rounded-xl shadow-xs border border-gray-300 overflow-hidden focus-within:ring-2 focus-within:ring-[#10264B] focus-within:border-transparent bg-white">
                {/* Country Code Select */}
                <select
                  name="tel-country-code"
                  autoComplete="tel-country-code"
                  value={countryCode}
                  onChange={(e) => setCountryCode(e.target.value)}
                  className="h-12 px-2.5 sm:px-3 text-xs sm:text-sm bg-slate-50 border-r border-gray-200 text-gray-800 font-bold focus:outline-none cursor-pointer flex-shrink-0"
                  aria-label="Country Code"
                >
                  {COUNTRY_CODES.map((c) => (
                    <option key={c.code + c.country} value={c.code}>
                      {c.flag} {c.code}
                    </option>
                  ))}
                </select>

                {/* Mobile Number Input */}
                <div className="relative flex-1">
                  <input
                    id="signup-mobile"
                    name="tel"
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel-national"
                    required
                    value={mobileNumber}
                    onChange={(e) => setMobileNumber(e.target.value)}
                    placeholder="Enter mobile number"
                    className="w-full pl-3 pr-3 h-12 text-base sm:text-sm bg-white text-gray-800 placeholder-gray-400 focus:outline-none"
                  />
                </div>
              </div>
            </div>

            {/* Password */}
            <div>
              <label htmlFor="signup-password" className="block text-xs font-bold text-gray-700 mb-1">
                Password
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-gray-400">
                  <Lock className="w-4 h-4" />
                </div>
                <input
                  id="signup-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Create a password (min. 6 characters)"
                  className="w-full pl-10 pr-11 h-12 text-base sm:text-sm bg-white border border-gray-300 rounded-xl text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-[#10264B] focus:border-transparent transition-all shadow-xs"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute inset-y-0 right-0 w-11 h-full flex items-center justify-center text-gray-400 hover:text-gray-600 transition-colors cursor-pointer"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Confirm Password */}
            <div>
              <label htmlFor="signup-confirm-password" className="block text-xs font-bold text-gray-700 mb-1">
                Confirm Password
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-gray-400">
                  <Lock className="w-4 h-4" />
                </div>
                <input
                  id="signup-confirm-password"
                  name="confirm-password"
                  type={showConfirmPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Confirm your password"
                  className="w-full pl-10 pr-11 h-12 text-base sm:text-sm bg-white border border-gray-300 rounded-xl text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-[#10264B] focus:border-transparent transition-all shadow-xs"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                  className="absolute inset-y-0 right-0 w-11 h-full flex items-center justify-center text-gray-400 hover:text-gray-600 transition-colors cursor-pointer"
                  aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                >
                  {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Agree Terms Checkbox */}
            <div className="flex items-start space-x-2 pt-1">
              <input
                type="checkbox"
                id="agreeTerms"
                checked={agreeTerms}
                onChange={(e) => setAgreeTerms(e.target.checked)}
                className="mt-0.5 w-4 h-4 rounded text-[#10264B] border-gray-300 focus:ring-[#10264B] cursor-pointer"
              />
              <label htmlFor="agreeTerms" className="text-xs text-gray-600 cursor-pointer select-none leading-relaxed">
                I agree to the{' '}
                <Link to="/terms" target="_blank" className="text-[#10264B] font-bold hover:underline">
                  Terms & Conditions
                </Link>{' '}
                and{' '}
                <Link to="/privacy" target="_blank" className="text-[#10264B] font-bold hover:underline">
                  Privacy Policy
                </Link>
                .
              </label>
            </div>

            {/* Submit Button - Instant submit without spinner/loading state */}
            <button
              type="submit"
              className="w-full h-11 sm:h-12 bg-[#10264B] hover:bg-[#1B365D] active:bg-[#0A1A33] text-white font-bold text-sm sm:text-base rounded-xl shadow-md flex items-center justify-center space-x-2 transition-all cursor-pointer mt-2"
            >
              <span>Create Account</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          {/* Login Redirect Link */}
          <div className="mt-5 text-center">
            <p className="text-xs text-gray-600">
              Already have an account?{' '}
              <Link
                to={`/login${searchParams.toString() ? `?${searchParams.toString()}` : ''}`}
                className="font-bold text-[#F47716] hover:text-[#DC660E] hover:underline transition-colors"
              >
                Login
              </Link>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
