import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, clearApiCache } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { DEFAULT_USD_TO_INR_RATE, convertUsdToInr, formatUsd } from '../utils/currency';
import { canonicalLevelName, getLevelExamCode, getScopedExamId, normalizeLevelKey } from '../utils/examLevels';
import { syncVerifiedPaymentToClientFirestore } from '../utils/firestoreEnrollmentSync';
import {
  CheckCircle2,
  X,
  Loader2,
  AlertCircle,
  CalendarCheck,
  Download,
  ArrowRight,
  Sparkles,
  RefreshCw,
} from 'lucide-react';
import confetti from 'canvas-confetti';

interface RazorpayModalProps {
  certificationId: string;
  certificationName: string;
  certificationCode: string;
  certificationLevel?: string;
  amount: number; // in INR
  amountUSD?: number; // in USD
  examDuration?: number;
  taxPercentage?: number;
  currency?: string;
  onSuccess?: (payment: any) => void;
  onClose: () => void;
}

declare global {
  interface Window {
    Razorpay: any;
  }
}

export const DEFAULT_RAZORPAY_TEMP_KEY =
  ((import.meta as any).env?.VITE_RAZORPAY_KEY_ID || '').trim();

// Live Razorpay Checkout enabled (never bypass payment verification)
export const BYPASS_RAZORPAY = false;

const detectUserCountry = (userCountry?: string) => {
  if (userCountry && userCountry.trim()) return userCountry.trim();
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    if (tz.includes('Calcutta') || tz.includes('Kolkata') || tz.includes('Asia/Kolkata')) {
      return 'India';
    }
  } catch { }
  return 'India';
};

let cachedRazorpayLogoPromise: Promise<string> | null = null;

const loadRazorpayLogoUrl = async (): Promise<string> => {
  if (cachedRazorpayLogoPromise) return cachedRazorpayLogoPromise;
  const absoluteFallback =
    typeof window !== 'undefined' ? `${window.location.origin}/aicqb-favicon.png` : '/aicqb-favicon.png';
  cachedRazorpayLogoPromise = (async () => {
    try {
      // Convert square AIICQB emblem to inline Data URI so Razorpay's HTTPS checkout iframe
      // displays it cleanly on both localhost and production domains without mixed-content blocks.
      const resp = await fetch('/aicqb-favicon.png');
      if (!resp.ok) return absoluteFallback;
      const blob = await resp.blob();
      return await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : absoluteFallback);
        reader.onerror = () => resolve(absoluteFallback);
        reader.readAsDataURL(blob);
      });
    } catch {
      return absoluteFallback;
    }
  })();
  return cachedRazorpayLogoPromise;
};

const loadRazorpayScript = (): Promise<boolean> => {
  return new Promise((resolve) => {
    if (typeof window !== 'undefined' && (window as any).Razorpay) {
      return resolve(true);
    }
    const existing = document.querySelector('script[src="https://checkout.razorpay.com/v1/checkout.js"]');
    if (existing) {
      if ((window as any).Razorpay) return resolve(true);
      let checks = 0;
      const interval = setInterval(() => {
        checks++;
        if ((window as any).Razorpay) {
          clearInterval(interval);
          return resolve(true);
        }
        if (checks > 30) {
          clearInterval(interval);
          return resolve(false);
        }
      }, 100);
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
};

export const RazorpayModal: React.FC<RazorpayModalProps> = ({
  certificationId,
  certificationName,
  certificationCode,
  certificationLevel = 'Professional Level',
  amount,
  amountUSD,
  examDuration,
  onSuccess,
  onClose,
}) => {
  const { user, candidate } = useAuth();
  const navigate = useNavigate();

  const country = detectUserCountry((candidate as any)?.country || (user as any)?.country);
  const isIndia = country.toLowerCase() === 'india';
  const effectiveCurrency = isIndia ? 'INR' : 'USD';
  const isTestMode = DEFAULT_RAZORPAY_TEMP_KEY.startsWith('rzp_test_');

  const candidateName = user?.fullName || candidate?.fullName || '';
  const candidateEmail = user?.email || candidate?.email || '';
  const rawPhone =
    (candidate as any)?.phoneNumber ||
    (user as any)?.phoneNumber ||
    (user as any)?.mobileNumber ||
    '';
  const cleanPhone = String(rawPhone).replace(/\D/g, '').slice(-10);

  const [status, setStatus] = useState<'launching' | 'open' | 'verifying' | 'success' | 'error' | 'already_enrolled'>('launching');
  const [error, setError] = useState('');
  const [orderData, setOrderData] = useState<any>(null);
  const [receiptData, setReceiptData] = useState<any>(null);
  const [alreadyEnrolledInfo, setAlreadyEnrolledInfo] = useState<any>(null);

  const launchedRef = useRef(false);
  const paymentCompletedRef = useRef(false);

  const exchangeRate = Number(orderData?.exchangeRate) || DEFAULT_USD_TO_INR_RATE;
  const listedUsdFee = (() => {
    if (orderData?.listedAmountUSD && Number(orderData.listedAmountUSD) > 0) {
      return Number(Number(orderData.listedAmountUSD).toFixed(2));
    }
    if (amountUSD && amountUSD > 0) return Number(Number(amountUSD).toFixed(2));
    if (amount && amount > 0) return Number((Number(amount) / exchangeRate).toFixed(2));
    return 0.01;
  })();
  const inrConvertedFee =
    orderData?.amount && Number(orderData.amount) > 0 && (orderData?.currency || effectiveCurrency) === 'INR'
      ? Math.max(1, Math.round(Number(orderData.amount) / 100))
      : amount && Number(amount) > 0
        ? Math.max(1, Math.round(Number(amount)))
        : Math.max(1, convertUsdToInr(listedUsdFee, amount, exchangeRate));
  const effectiveFee = isIndia ? inrConvertedFee : listedUsdFee;
  const displayCertCode = (certificationCode || '').replace(/-(CF|CP|CE)-\1(®?)$/i, '-$1$2');

  const handleVerificationSuccess = (resData: any) => {
    paymentCompletedRef.current = true;
    clearApiCache();
    // Mirror server-verified payment & enrollment documents directly to Firestore Web SDK cleanly in background
    syncVerifiedPaymentToClientFirestore({ success: true, ...resData }).catch(() => { });

    // Ensure a concrete level-scoped schedule object is always available immediately (no refresh needed)
    const targetLevel = canonicalLevelName(certificationLevel);
    const targetLevelKey = normalizeLevelKey(targetLevel);
    const scopedExamId = getScopedExamId(certificationId, targetLevel);
    const scopedExamCode = getLevelExamCode(displayCertCode, targetLevel);
    const examDate = new Date();
    examDate.setDate(examDate.getDate() + 7);
    const day = String(examDate.getDate()).padStart(2, '0');
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const monthYear = `${monthNames[examDate.getMonth()]} ${examDate.getFullYear()}`;
    const scheduleToStore = resData?.schedule || {
      id: `sch_${Date.now()}`,
      scheduleId: `sch_${Date.now()}`,
      certificationId,
      certificationName,
      certificationCode: displayCertCode,
      certificationLevel: targetLevel,
      level: targetLevel,
      examLevel: targetLevel,
      examId: scopedExamId,
      examName: certificationName,
      examCode: scopedExamCode,
      scheduledDate: examDate.toISOString().split('T')[0],
      scheduledDateDay: day,
      scheduledDateMonth: monthYear,
      scheduledDateFormatted: `${day} ${monthYear}`,
      scheduledTime: '10:00 AM – 11:30 AM (IST)',
      mode: 'Online Proctored',
      durationMinutes: examDuration || 90,
      status: 'scheduled',
      totalAttemptsAllowed: 3,
      attemptsCompleted: 0,
      attemptsRemaining: 3,
      isRetake: false,
    };

    const enrichedResData = { ...resData, schedule: scheduleToStore };
    setReceiptData(enrichedResData);
    setStatus('success');

    confetti({
      particleCount: 150,
      spread: 90,
      origin: { y: 0.55 },
    });

    try {
      const normCode = (v?: string) => (v || '').replace(/®/g, '').trim().toLowerCase();
      const rawEnr = localStorage.getItem('aicqb_enrolled_cert_ids');
      const enrList = rawEnr ? JSON.parse(rawEnr) : [];
      const updatedEnr = Array.from(new Set([...(Array.isArray(enrList) ? enrList : []), scopedExamId, scopedExamCode].filter(Boolean)));
      localStorage.setItem('aicqb_enrolled_cert_ids', JSON.stringify(updatedEnr));

      if (resData?.enrollment) {
        const rawEnrs = localStorage.getItem('aicqb_my_enrollments');
        const enrsList = rawEnrs ? JSON.parse(rawEnrs) : [];
        const filteredEnrs = (Array.isArray(enrsList) ? enrsList : []).filter(
          (e: any) =>
            !(
              e &&
              (e.examId === scopedExamId ||
                ((e.certificationId === certificationId || normCode(e.certificationCode) === normCode(displayCertCode)) &&
                  normalizeLevelKey(e.certificationLevel || e.examLevel || e.levelName) === targetLevelKey))
            )
        );
        localStorage.setItem('aicqb_my_enrollments', JSON.stringify([resData.enrollment, ...filteredEnrs]));
      }

      const rawUpcoming = localStorage.getItem('aicqb_my_upcoming');
      const upcomingList = rawUpcoming ? JSON.parse(rawUpcoming) : [];
      const filteredUpcoming = (Array.isArray(upcomingList) ? upcomingList : []).filter(
        (u: any) =>
          u &&
          u.id !== scheduleToStore.id &&
          !(
            u.examId === scopedExamId ||
            ((u.certificationId === certificationId || normCode(u.certificationCode) === normCode(displayCertCode)) &&
              normalizeLevelKey(u.level || u.examLevel || u.certificationLevel) === targetLevelKey)
          )
      );
      const mergedList = [scheduleToStore, ...filteredUpcoming];
      localStorage.setItem('aicqb_my_upcoming', JSON.stringify(mergedList));
      localStorage.setItem('aicqb_my_schedules', JSON.stringify(mergedList));

      if (resData?.payment) {
        const rawPays = localStorage.getItem('aicqb_my_payments');
        const payList = rawPays ? JSON.parse(rawPays) : [];
        const safePays = Array.isArray(payList) ? payList : [];
        const pId = resData.payment.id || resData.payment.paymentId;
        const filteredPays = safePays.filter((p: any) => p && (p.id !== pId && p.paymentId !== pId));
        localStorage.setItem('aicqb_my_payments', JSON.stringify([resData.payment, ...filteredPays]));
      }

      if (resData?.examEnrollment) {
        const rawEe = localStorage.getItem('aicqb_exam_enrollments');
        const eeList = rawEe ? JSON.parse(rawEe) : [];
        const safeEe = Array.isArray(eeList) ? eeList : [];
        const filteredEe = safeEe.filter(
          (e: any) =>
            e &&
            !(
              e.examId === scopedExamId ||
              (e.certificationId === certificationId && normalizeLevelKey(e.examLevel || e.certificationLevel) === targetLevelKey)
            )
        );
        localStorage.setItem('aicqb_exam_enrollments', JSON.stringify([resData.examEnrollment, ...filteredEe]));
      }

      // Notify My Exams, Dashboard, Certifications, Certificates & Payments immediately so everything updates with zero refresh
      window.dispatchEvent(
        new CustomEvent('aicqb:exam-enrolled', {
          detail: {
            schedule: scheduleToStore,
            enrollment: resData?.enrollment,
            examEnrollment: resData?.examEnrollment,
            payment: resData?.payment,
            counts: resData?.counts,
            certificationId,
            examId: scopedExamId,
            certificationLevel: targetLevel,
            certificationCode: displayCertCode,
          },
        })
      );
    } catch (_) { }

    if (onSuccess) {
      onSuccess(enrichedResData);
    }
  };

  const launchRazorpayCheckout = async () => {
    try {
      setStatus('launching');
      setError('');

      // Create server-side order, load Razorpay SDK & inline AIICQB logo in parallel
      const [orderRes, scriptLoaded, razorpayLogoUrl] = await Promise.all([
        api
          .createPaymentOrder({
            certificationId,
            certificationLevel: certificationLevel || 'Professional Level',
            level: certificationLevel || 'Professional Level',
            candidateName,
            candidateEmail,
            candidatePhone: isIndia ? `+91 ${cleanPhone}` : cleanPhone,
            country,
            currency: effectiveCurrency,
          })
          .catch((err: any) => ({ success: false, message: err?.message })),
        BYPASS_RAZORPAY ? Promise.resolve(true) : loadRazorpayScript(),
        BYPASS_RAZORPAY ? Promise.resolve('') : loadRazorpayLogoUrl(),
      ]);

      if (!BYPASS_RAZORPAY && (!scriptLoaded || typeof (window as any).Razorpay !== 'function')) {
        setError('Unable to load Razorpay payment gateway. Please check your internet connection or ad-blocker and retry.');
        setStatus('error');
        return;
      }

      if (
        orderRes &&
        !orderRes.success &&
        (orderRes.alreadyEnrolled ||
          orderRes.retakeAvailable ||
          orderRes.alreadyCompleted ||
          orderRes.message?.toLowerCase().includes('already enrolled') ||
          orderRes.message?.toLowerCase().includes('no additional payment'))
      ) {
        setAlreadyEnrolledInfo(orderRes);
        setError(orderRes.message);
        setStatus('already_enrolled');
        return;
      }

      const order: any = orderRes?.success && orderRes?.order?.id ? orderRes.order : null;
      if (!order) {
        setError(
          orderRes?.message ||
          'Unable to create Razorpay payment order on server. Please check your connection or retry.'
        );
        setStatus('error');
        return;
      }

      const activeKey = (order.key || DEFAULT_RAZORPAY_TEMP_KEY || '').trim();
      if (!activeKey) {
        setError('Razorpay LIVE Key ID is not configured. Please contact support@aiicqb.org.');
        setStatus('error');
        return;
      }

      setOrderData(order);

      const apiCallbackUrl = `${window.location.origin}/api/razorpay/callback?paymentId=${encodeURIComponent(order.paymentId || '')}`;

      const options: any = {
        key: activeKey,
        amount: order.amount,
        currency: order.currency || effectiveCurrency,
        name: 'AIICQB International Certification Board',
        description: `${certificationName} (${certificationLevel})`,
        image: razorpayLogoUrl || `${window.location.origin}/aicqb-favicon.png`,
        order_id: order.id,
        callback_url: apiCallbackUrl,
        handler: async function (response: any) {
          paymentCompletedRef.current = true;
          try {
            setStatus('verifying');
            const verifyRes = await api.verifyPayment({
              razorpayOrderId: response.razorpay_order_id || order.id,
              razorpayPaymentId: response.razorpay_payment_id,
              razorpaySignature: response.razorpay_signature,
              paymentId: order.paymentId,
              certificationId,
              certificationName,
              certificationCode: displayCertCode,
              certificationLevel,
              candidateName,
              candidateEmail,
              candidatePhone: isIndia ? `+91 ${cleanPhone}` : cleanPhone,
              amount: Math.round(order.amount / 100),
              currency: order.currency || effectiveCurrency,
            });

            if (verifyRes && verifyRes.success) {
              handleVerificationSuccess(verifyRes);
            } else {
              // Recovery retry if payment verified but Firestore enrollment write encountered transient sync delay
              if (verifyRes?.enrollmentPendingRecovery && (order.paymentId || order.id)) {
                const recovered = await api.recoverEnrollment({
                  paymentId: order.paymentId,
                  razorpayOrderId: response.razorpay_order_id || order.id,
                  razorpayPaymentId: response.razorpay_payment_id,
                }).catch(() => null);
                if (recovered?.success) {
                  handleVerificationSuccess(recovered);
                  return;
                }
              }
              // Fallback check via Razorpay API order reconciliation in case webhook/mobile capture succeeded
              const statusCheck = order.paymentId
                ? await api.checkPaymentStatus(order.paymentId).catch(() => null)
                : null;
              if (statusCheck?.isPaid) {
                handleVerificationSuccess(statusCheck);
              } else {
                paymentCompletedRef.current = false;
                setError(verifyRes?.message || 'Payment verification failed on server. Please retry or contact support@aiicqb.org.');
                setStatus('error');
              }
            }
          } catch (vErr: any) {
            if (vErr?.data?.enrollmentPendingRecovery || vErr?.status === 503) {
              const recovered = await api.recoverEnrollment({
                paymentId: order.paymentId,
                razorpayOrderId: response.razorpay_order_id || order.id,
                razorpayPaymentId: response.razorpay_payment_id,
              }).catch(() => null);
              if (recovered?.success) {
                handleVerificationSuccess(recovered);
                return;
              }
            }
            const statusCheck = order.paymentId
              ? await api.checkPaymentStatus(order.paymentId).catch(() => null)
              : null;
            if (statusCheck?.isPaid) {
              handleVerificationSuccess(statusCheck);
              return;
            }
            paymentCompletedRef.current = false;
            setError(vErr?.message || 'Unable to verify payment signature on server. Please retry.');
            setStatus('error');
          }
        },
        prefill: {
          name: candidateName,
          email: candidateEmail,
          ...(cleanPhone ? { contact: isIndia ? `91${cleanPhone}` : cleanPhone } : {}),
        },
        notes: {
          paymentId: order.paymentId,
          certificationId,
          certificationCode: displayCertCode,
          certificationLevel,
          listedAmountUSD: String(listedUsdFee),
        },
        theme: {
          color: '#10264B',
        },
        modal: {
          ondismiss: async function () {
            if (paymentCompletedRef.current) return;
            try {
              const statusCheck = order.paymentId
                ? await api.checkPaymentStatus(order.paymentId).catch(() => null)
                : null;
              if (statusCheck?.isPaid) {
                handleVerificationSuccess(statusCheck);
                return;
              }
            } catch (_) { }
            api.markPaymentFailed({ paymentId: order.paymentId, razorpayOrderId: order.id, reason: 'checkout_cancelled' }).catch(() => { });
            onClose();
          },
        },
      };

      const rzp = new window.Razorpay(options);
      rzp.on('payment.failed', function (resp: any) {
        const failReason =
          resp?.error?.description || resp?.error?.reason || 'Payment transaction failed or was cancelled.';
        api.markPaymentFailed({ paymentId: order.paymentId, razorpayOrderId: order.id, reason: failReason }).catch(() => { });
        setError(`Payment Failed: ${failReason}`);
        setStatus('error');
      });

      setStatus('open');
      rzp.open();
    } catch (err: any) {
      console.error('Direct Razorpay launch error:', err);
      setError(err?.message || 'Failed to launch Razorpay payment gateway. Please retry.');
      setStatus('error');
    }
  };

  useEffect(() => {
    if (launchedRef.current) return;
    launchedRef.current = true;
    launchRazorpayCheckout();
  }, []);

  useEffect(() => {
    if (status === 'open') {
      document.body.classList.add('rzp-checkout-active');
      return () => {
        document.body.classList.remove('rzp-checkout-active');
      };
    }
    document.body.classList.remove('rzp-checkout-active');
    return undefined;
  }, [status]);

  // Mobile UPI / GPay / PhonePe background return synchronization & webhook polling
  useEffect(() => {
    if (!orderData?.paymentId || status === 'success' || status === 'already_enrolled') return;
    if (status !== 'open' && status !== 'verifying') return;

    let active = true;
    const pollStatus = async () => {
      if (!active || paymentCompletedRef.current) return;
      try {
        const res = await api.checkPaymentStatus(orderData.paymentId);
        if (active && res?.isPaid && !paymentCompletedRef.current) {
          handleVerificationSuccess(res);
        }
      } catch (_) { }
    };

    const interval = setInterval(pollStatus, 2500);
    const onResume = () => {
      if (document.visibilityState === 'visible') {
        pollStatus();
      }
    };
    window.addEventListener('focus', pollStatus);
    document.addEventListener('visibilitychange', onResume);

    return () => {
      active = false;
      clearInterval(interval);
      window.removeEventListener('focus', pollStatus);
      document.removeEventListener('visibilitychange', onResume);
    };
  }, [orderData?.paymentId, status]);

  // While initializing order or while Razorpay's own official checkout page is open,
  // render nothing in front of/behind it so clicking Enroll opens Razorpay directly without intermediate popups.
  if (status === 'launching' || status === 'open') {
    return null;
  }

  // Verification feedback screen after Razorpay payment returns while backend/Firestore confirms enrollment
  if (status === 'verifying') {
    return (
      <div className="fixed inset-0 z-50 bg-[#050E1F]/60 backdrop-blur-xs flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl px-6 py-5 shadow-2xl border border-slate-200 flex flex-col items-center gap-3 max-w-xs w-full text-center">
          <img src="/aiicqb-full-logo.png" alt="AIICQB International" className="h-9 w-auto object-contain" />
          <div className="flex items-center gap-2.5">
            <Loader2 className="w-5 h-5 animate-spin text-[#F47716] flex-shrink-0" />
            <div className="text-left min-w-0">
              <p className="text-sm font-extrabold text-[#10264B]">
                Completing Enrollment...
              </p>
              <p className="text-[11px] text-slate-500 truncate">
                Confirming enrollment & assigning exam
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Already Enrolled / Free Retake Available Notice (Never ask for payment while attempts remain)
  if (status === 'already_enrolled') {
    const isCompleted = Boolean(alreadyEnrolledInfo?.alreadyCompleted);
    return (
      <div className="fixed inset-0 z-50 bg-[#050E1F]/70 backdrop-blur-sm flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto border border-emerald-200">
            <CheckCircle2 className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h3 className="text-base font-black text-[#10264B]">
              {isCompleted
                ? 'Certification Already Completed'
                : alreadyEnrolledInfo?.retakeAvailable
                  ? 'No Payment Required — Retake Available'
                  : 'Already Enrolled'}
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">{error}</p>
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => {
                onClose();
                navigate(isCompleted ? '/portal/certificates' : '/portal/exams');
              }}
              className="flex-1 py-2.5 px-4 bg-[#F47716] hover:bg-[#DC660E] text-white font-bold text-xs rounded-xl shadow-sm flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <CalendarCheck className="w-4 h-4" />
              <span>{isCompleted ? 'View My Certificates' : 'Go to My Exams'}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Compact Error Dialog with Retry
  if (status === 'error') {
    return (
      <div className="fixed inset-0 z-50 bg-[#050E1F]/70 backdrop-blur-sm flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto border border-rose-200">
            <AlertCircle className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h3 className="text-base font-black text-[#10264B]">Payment Not Completed</h3>
            <p className="text-xs text-slate-600 leading-relaxed">{error}</p>
          </div>
          <div className="flex items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={launchRazorpayCheckout}
              className="flex-1 py-2.5 px-4 bg-[#F47716] hover:bg-[#DC660E] text-white font-bold text-xs rounded-xl shadow-sm flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry Razorpay</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Payment Completed Successfully! Responsive Receipt Modal (Mobile, Tablet, Desktop & Print Ready)
  return (
    <div className="fixed inset-0 z-50 bg-[#050E1F]/80 backdrop-blur-md flex items-center justify-center p-2.5 sm:p-4 overflow-y-auto print:static print:bg-white print:p-0">
      <div className="bg-white rounded-2xl sm:rounded-3xl shadow-2xl max-w-lg sm:max-w-xl w-full max-h-[94dvh] flex flex-col overflow-hidden border border-slate-200 my-auto animate-scaleUp print:max-h-none print:shadow-none print:border-0">
        {/* Compact Celebratory Navy Header */}
        <div className="relative bg-gradient-to-r from-[#081933] via-[#10264B] to-[#173766] text-white px-4 sm:px-6 py-4 sm:py-5 flex-shrink-0">
          <button
            onClick={onClose}
            aria-label="Close receipt"
            className="absolute right-3 top-3 sm:right-4 sm:top-4 w-8 h-8 rounded-full bg-white/10 hover:bg-orange-500/25 flex items-center justify-center transition-colors cursor-pointer print:hidden"
          >
            <X className="w-5 h-5 text-[#F47716] stroke-[3]" />
          </button>

          <div className="flex items-center gap-3 sm:gap-4 pr-9">
            <div className="w-11 h-11 sm:w-13 sm:h-13 bg-emerald-500/20 text-emerald-300 rounded-xl sm:rounded-2xl flex items-center justify-center flex-shrink-0 ring-2 sm:ring-4 ring-emerald-400/20 shadow-lg">
              <CheckCircle2 className="w-6 h-6 sm:w-8 sm:h-8 text-emerald-400" />
            </div>
            <div className="min-w-0 text-left">
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[9.5px] sm:text-[10px] font-extrabold tracking-wider uppercase bg-emerald-500/20 text-emerald-200 border border-emerald-400/30">
                <Sparkles className="w-2.5 h-2.5 sm:w-3 sm:h-3 flex-shrink-0" />
                <span>{isTestMode ? 'Test Payment Verified • Paid' : 'Payment Verified • Paid'}</span>
              </span>
              <h3 className="text-base sm:text-xl font-black tracking-tight text-white mt-1 leading-tight">
                Payment Completed Successfully!
              </h3>
            </div>
          </div>
        </div>

        {/* Scroll-safe Body on ultra-small phones, single-screen fit on tablet/desktop */}
        <div className="p-3.5 sm:p-5 space-y-3 sm:space-y-4 overflow-y-auto flex-1 min-h-0">
          <div className="bg-emerald-50/90 border border-emerald-200 rounded-xl px-3 py-2.5 text-center">
            <p className="text-[11.5px] sm:text-xs text-emerald-950 font-semibold leading-snug">
              Congratulations! Your enrollment payment has been completed successfully. You can now start your certification examination.
            </p>
          </div>

          <div className="bg-slate-50/90 border border-slate-200 rounded-2xl p-3 sm:p-4 text-left text-xs space-y-2.5 sm:space-y-3">
            {/* Receipt Brand Header */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-dashed border-slate-300">
              <div className="flex items-center gap-2 min-w-0">
                <div className="bg-white px-1.5 py-1 rounded-lg border border-slate-200 flex-shrink-0">
                  <img
                    src="/aiicqb-full-logo.png"
                    alt="AIICQB International"
                    className="h-5 sm:h-6 w-auto object-contain"
                  />
                </div>
                <span className="font-extrabold text-[#10264B] text-xs sm:text-sm truncate">
                  Official Payment Receipt
                </span>
              </div>
              <span className="font-mono font-extrabold text-emerald-700 bg-emerald-100 border border-emerald-200 px-2.5 py-0.5 rounded-full text-[10px] flex-shrink-0">
                {isTestMode ? 'TEST • PAID' : 'PAID'}
              </span>
            </div>

            {/* Responsive Details Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-2.5 text-[11px] sm:text-xs">
              <div className="bg-white rounded-xl p-2.5 border border-slate-100 min-w-0">
                <span className="text-[9.5px] uppercase tracking-wider font-bold text-slate-400 block">
                  Candidate
                </span>
                <span className="font-bold text-slate-800 block truncate capitalize">{candidateName}</span>
              </div>

              <div className="bg-white rounded-xl p-2.5 border border-slate-100 min-w-0">
                <span className="text-[9.5px] uppercase tracking-wider font-bold text-slate-400 block">
                  Payment ID
                </span>
                <span className="font-mono font-bold text-emerald-700 break-all block">
                  {receiptData?.payment?.razorpayPaymentId ||
                    receiptData?.payment?.paymentId ||
                    receiptData?.payment?.id ||
                    'Verified'}
                </span>
              </div>

              <div className="bg-white rounded-xl p-2.5 border border-slate-100 min-w-0">
                <span className="text-[9.5px] uppercase tracking-wider font-bold text-slate-400 block">
                  Enrollment ID
                </span>
                <span className="font-mono font-bold text-[#0A1D37] break-all block">
                  {receiptData?.enrollment?.enrollmentId || receiptData?.enrollment?.id || 'Enrolled'}
                </span>
              </div>

              <div className="bg-white rounded-xl p-2.5 border border-slate-100 min-w-0">
                <span className="text-[9.5px] uppercase tracking-wider font-bold text-slate-400 block">
                  Exam Registration ID
                </span>
                <span className="font-mono font-bold text-[#F47716] break-all block">
                  {receiptData?.registration?.registrationId ||
                    receiptData?.schedule?.registrationId ||
                    receiptData?.schedule?.id ||
                    'Assigned'}
                </span>
              </div>

              <div className="bg-white rounded-xl p-2.5 border border-slate-100 sm:col-span-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 min-w-0">
                <div className="min-w-0">
                  <span className="text-[9.5px] uppercase tracking-wider font-bold text-slate-400 block">
                    Certification Program
                  </span>
                  <span className="font-bold text-[#10264B] leading-snug block break-words">
                    {certificationName}{' '}
                    <span className="font-mono text-[10.5px] text-slate-500">({displayCertCode})</span>
                  </span>
                </div>
                <span className="self-start sm:self-center px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-orange-50 text-[#F47716] border border-orange-200 whitespace-nowrap flex-shrink-0">
                  {certificationLevel}
                </span>
              </div>

              {/* Amount & Date side-by-side on ALL screen sizes (mobile, tablet, desktop) */}
              <div className="grid grid-cols-2 gap-2 sm:gap-2.5 sm:col-span-2">
                <div className="bg-orange-50/70 rounded-xl p-2.5 border border-orange-200/70 min-w-0">
                  <span className="text-[9.5px] uppercase tracking-wider font-bold text-orange-700/70 block">
                    Amount Paid
                  </span>
                  <span className="text-sm sm:text-base font-black text-[#F47716] block">
                    {effectiveCurrency === 'INR'
                      ? `₹${effectiveFee.toLocaleString('en-IN')} INR`
                      : `${formatUsd(effectiveFee)} USD`}
                  </span>
                </div>

                <div className="bg-white rounded-xl p-2.5 border border-slate-100 min-w-0">
                  <span className="text-[9.5px] uppercase tracking-wider font-bold text-slate-400 block">
                    Date
                  </span>
                  <span className="text-xs sm:text-sm font-bold text-slate-700 block mt-0.5">
                    {new Date().toLocaleDateString('en-GB', {
                      day: '2-digit',
                      month: 'short',
                      year: 'numeric',
                    })}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Pinned Responsive Action Footer */}
        <div className="px-3.5 sm:px-5 py-3 sm:py-3.5 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row items-stretch sm:items-center gap-2 sm:gap-2.5 flex-shrink-0 print:hidden">
          <button
            onClick={() => {
              onClose();
              navigate(`/portal/exams?enrolled=${encodeURIComponent(certificationName)}`, {
                state: { newSchedule: receiptData?.schedule, certificationId, certificationCode: displayCertCode },
              });
            }}
            className="w-full sm:flex-1 min-h-[42px] py-2.5 px-4 bg-gradient-to-r from-[#F47716] to-[#E35D00] hover:brightness-105 text-white font-extrabold text-xs sm:text-sm rounded-xl shadow-md shadow-orange-500/20 transition-all flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <CalendarCheck className="w-4 h-4 flex-shrink-0" />
            <span>Start Examination Now</span>
            <ArrowRight className="w-4 h-4 flex-shrink-0" />
          </button>

          <button
            onClick={() => window.print()}
            className="w-full sm:w-auto min-h-[42px] py-2.5 px-4 bg-white hover:bg-slate-100 text-slate-800 font-bold text-xs sm:text-sm rounded-xl border border-slate-300 transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Download className="w-4 h-4 text-slate-600 flex-shrink-0" />
            <span>Print Receipt</span>
          </button>
        </div>
      </div>
    </div>
  );
};
