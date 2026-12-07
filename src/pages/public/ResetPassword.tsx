import React, { useState, useEffect } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import {
  Lock,
  KeyRound,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  Eye,
  EyeOff,
  Loader2,
  ShieldCheck,
  RefreshCw,
} from 'lucide-react';
import { auth } from '../../config/firebase';
import { verifyPasswordResetCode, confirmPasswordReset } from 'firebase/auth';
import { api } from '../../services/api';

export const ResetPassword: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  // Extract oobCode from query parameters
  const oobCode = searchParams.get('oobCode') || searchParams.get('code') || '';
  const mode = searchParams.get('mode') || '';

  const [status, setStatus] = useState<'verifying' | 'valid' | 'invalid' | 'expired' | 'no-code' | 'success'>('verifying');
  const [email, setEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [countdown, setCountdown] = useState(3);

  // Step 1: Verify the action code with Firebase Authentication
  useEffect(() => {
    if (!oobCode) {
      setStatus('no-code');
      return;
    }

    let isMounted = true;
    setStatus('verifying');
    setErrorMessage('');

    verifyPasswordResetCode(auth, oobCode)
      .then((userEmail) => {
        if (!isMounted) return;
        setEmail(userEmail);
        setStatus('valid');
      })
      .catch((err: any) => {
        if (!isMounted) return;
        console.warn('verifyPasswordResetCode warning:', err);
        if (err?.code === 'auth/expired-action-code') {
          setStatus('expired');
          setErrorMessage('This password reset link has expired. Password reset links are valid for a limited time for your security. Please request a new link.');
        } else if (err?.code === 'auth/invalid-action-code') {
          setStatus('invalid');
          setErrorMessage('This password reset link is invalid or has already been used. Please request a new link from the login page.');
        } else if (err?.code === 'auth/network-request-failed') {
          setStatus('invalid');
          setErrorMessage('Network connection error. Please verify your internet connection and refresh this page.');
        } else {
          setStatus('invalid');
          setErrorMessage(err?.message || 'Unable to verify password reset code. Please request a new password reset link.');
        }
      });

    return () => {
      isMounted = false;
    };
  }, [oobCode]);

  // Step 2: Handle successful countdown auto-redirect
  useEffect(() => {
    if (status !== 'success') return;
    const interval = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          navigate('/login', { replace: true });
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [status, navigate]);

  // Step 3: Password submission
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');

    if (!newPassword) {
      setErrorMessage('Please enter a new password.');
      return;
    }

    if (newPassword.length < 6) {
      setErrorMessage('Password must be at least 6 characters in length.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setErrorMessage('Passwords do not match. Please verify your confirmation password.');
      return;
    }

    try {
      setSubmitting(true);

      // 1. Confirm reset in Firebase Authentication
      await confirmPasswordReset(auth, oobCode, newPassword);

      // 2. Synchronize with backend API and Firestore database
      if (email) {
        try {
          await api.resetPassword({
            email,
            newPassword,
            confirmPassword,
          });
        } catch (apiErr: any) {
          console.warn('Backend reset password sync note:', apiErr?.message);
        }
      }

      if (email) {
        try {
          const win = window as any;
          if (win?.PasswordCredential && navigator?.credentials?.store) {
            const cred = new win.PasswordCredential({
              id: email,
              password: newPassword,
            });
            navigator.credentials.store(cred).catch(() => { });
          }
        } catch (_) { }
      }

      setStatus('success');
    } catch (err: any) {
      console.error('Password reset confirmation error:', err);
      if (err?.code === 'auth/expired-action-code') {
        setStatus('expired');
        setErrorMessage('This password reset link has expired. Please request a fresh reset link.');
      } else if (err?.code === 'auth/invalid-action-code') {
        setStatus('invalid');
        setErrorMessage('This password reset link is invalid or has already been used.');
      } else if (err?.code === 'auth/weak-password') {
        setErrorMessage('The chosen password is too weak. Please use at least 6 characters including numbers or special symbols.');
      } else {
        setErrorMessage(err?.message || 'Failed to update password. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen w-full flex items-center justify-center bg-[#FFF9F5] p-4 sm:p-6 font-sans">
      <div className="max-w-md w-full bg-white rounded-3xl shadow-xl border border-gray-100 p-6 sm:p-8 space-y-6">
        {/* Brand Header */}
        <div className="text-center space-y-2">
          <Link to="/" className="inline-flex items-center gap-2 group">
            <div className="w-10 h-10 rounded-xl bg-[#10264B] flex items-center justify-center text-white font-extrabold text-sm shadow-md">
              AI
            </div>
            <span className="text-xl font-black text-[#10264B] tracking-tight">AIICQB</span>
          </Link>
          <div className="text-xs uppercase tracking-wider font-bold text-[#F47716]">
            All India Institute of Certification & Question Bank
          </div>
        </div>

        {/* Loading / Verifying State */}
        {status === 'verifying' && (
          <div className="py-12 text-center space-y-4">
            <Loader2 className="w-10 h-10 text-[#F47716] animate-spin mx-auto" />
            <div className="space-y-1">
              <h2 className="text-base font-bold text-gray-800">Verifying Security Link</h2>
              <p className="text-xs text-gray-500">
                Please wait while we validate your secure password reset credentials...
              </p>
            </div>
          </div>
        )}

        {/* No Code Provided */}
        {status === 'no-code' && (
          <div className="py-6 text-center space-y-4">
            <div className="w-12 h-12 bg-amber-100 text-amber-600 rounded-full flex items-center justify-center mx-auto">
              <KeyRound className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h2 className="text-lg font-bold text-gray-800">Password Reset</h2>
              <p className="text-xs text-gray-600 leading-relaxed">
                To reset your account password, please click the "Forgot Password" option on the sign-in page to receive a secure link in your email.
              </p>
            </div>
            <Link
              to="/login"
              className="inline-flex items-center justify-center w-full py-3 bg-[#10264B] hover:bg-[#1B365D] text-white font-bold text-xs rounded-xl shadow-md transition-colors"
            >
              Go to Sign In
            </Link>
          </div>
        )}

        {/* Expired Link State */}
        {status === 'expired' && (
          <div className="py-6 text-center space-y-4">
            <div className="w-12 h-12 bg-red-100 text-red-600 rounded-full flex items-center justify-center mx-auto">
              <AlertCircle className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h2 className="text-lg font-bold text-gray-900">Reset Link Expired</h2>
              <p className="text-xs text-gray-600 leading-relaxed">
                {errorMessage || 'For your security, password reset links expire after a limited period. Please request a new link.'}
              </p>
            </div>
            <Link
              to="/login"
              className="inline-flex items-center justify-center w-full py-3 bg-[#F47716] hover:bg-[#DC660E] text-white font-bold text-xs rounded-xl shadow-md transition-colors"
            >
              Request New Reset Link
            </Link>
          </div>
        )}

        {/* Invalid Link State */}
        {status === 'invalid' && (
          <div className="py-6 text-center space-y-4">
            <div className="w-12 h-12 bg-red-100 text-red-600 rounded-full flex items-center justify-center mx-auto">
              <AlertCircle className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h2 className="text-lg font-bold text-gray-900">Invalid Link</h2>
              <p className="text-xs text-gray-600 leading-relaxed">
                {errorMessage || 'This password reset link is invalid or has already been used to change your credentials.'}
              </p>
            </div>
            <Link
              to="/login"
              className="inline-flex items-center justify-center w-full py-3 bg-[#10264B] hover:bg-[#1B365D] text-white font-bold text-xs rounded-xl shadow-md transition-colors"
            >
              Return to Sign In
            </Link>
          </div>
        )}

        {/* Success State */}
        {status === 'success' && (
          <div className="py-6 text-center space-y-4 animate-fadeIn">
            <div className="w-14 h-14 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto shadow-sm">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <div className="space-y-1">
              <h2 className="text-lg font-extrabold text-gray-900">Password Reset Successful</h2>
              <p className="text-xs text-gray-600 leading-relaxed">
                Your password has been securely updated. You can now log in with your new credentials.
              </p>
            </div>
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 text-xs font-semibold">
              Redirecting to login in {countdown} seconds...
            </div>
            <Link
              to="/login"
              className="inline-flex items-center justify-center w-full py-3 bg-[#10264B] hover:bg-[#1B365D] text-white font-bold text-xs rounded-xl shadow-md transition-colors"
            >
              Proceed to Sign In Now
            </Link>
          </div>
        )}

        {/* Active Reset Form State */}
        {status === 'valid' && (
          <div className="space-y-5 animate-fadeIn">
            <div className="text-center space-y-1">
              <h2 className="text-xl font-extrabold text-gray-900">Set New Password</h2>
              <p className="text-xs text-gray-500">
                Updating credentials for: <span className="font-semibold text-gray-800">{email}</span>
              </p>
            </div>

            {errorMessage && (
              <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span className="leading-snug">{errorMessage}</span>
              </div>
            )}

            <form
              id="reset-password-form"
              name="reset-password"
              method="post"
              action="/reset-password"
              autoComplete="on"
              onSubmit={handleSubmit}
              className="space-y-4"
            >
              {/* Hidden username hint so browser password managers update the matching saved account */}
              <input
                type="email"
                name="username"
                autoComplete="username"
                value={email}
                readOnly
                tabIndex={-1}
                aria-hidden="true"
                className="sr-only"
              />
              {/* New Password */}
              <div>
                <label htmlFor="reset-new-password" className="block text-xs font-semibold text-gray-700 mb-1">
                  New Password
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-gray-400">
                    <Lock className="w-4 h-4" />
                  </div>
                  <input
                    id="reset-new-password"
                    name="new-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="At least 6 characters"
                    className="w-full pl-9 pr-10 py-3 text-xs sm:text-sm border border-gray-200 rounded-xl focus:outline-none focus:border-[#F47716] focus:ring-1 focus:ring-[#F47716] transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-400 hover:text-gray-600 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <div className="mt-1 flex items-center gap-1.5 text-[11px] text-gray-400">
                  <ShieldCheck className="w-3.5 h-3.5 text-gray-400" />
                  <span>Must be at least 6 characters long</span>
                </div>
              </div>

              {/* Confirm Password */}
              <div>
                <label htmlFor="reset-confirm-password" className="block text-xs font-semibold text-gray-700 mb-1">
                  Confirm New Password
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-gray-400">
                    <Lock className="w-4 h-4" />
                  </div>
                  <input
                    id="reset-confirm-password"
                    name="confirm-password"
                    type={showConfirmPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter new password"
                    className="w-full pl-9 pr-10 py-3 text-xs sm:text-sm border border-gray-200 rounded-xl focus:outline-none focus:border-[#F47716] focus:ring-1 focus:ring-[#F47716] transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                    className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-400 hover:text-gray-600 cursor-pointer"
                  >
                    {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {confirmPassword && newPassword !== confirmPassword && (
                  <p className="mt-1 text-[11px] text-red-500 font-medium">
                    Passwords do not match.
                  </p>
                )}
              </div>

              {/* Submit Button */}
              <button
                type="submit"
                disabled={submitting}
                className="w-full py-3.5 bg-[#F47716] hover:bg-[#DC660E] text-white font-extrabold text-xs sm:text-sm rounded-xl shadow-md hover:shadow-orange-500/20 transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Updating Password...</span>
                  </>
                ) : (
                  <>
                    <span>Save & Update Password</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>

            <div className="pt-2 text-center">
              <Link to="/login" className="text-xs font-semibold text-gray-500 hover:text-[#10264B] underline">
                Cancel & return to Sign In
              </Link>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
export default ResetPassword;
