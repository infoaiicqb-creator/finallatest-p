import React, { Suspense, lazy } from 'react';
import { Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { ShieldCheck, ShieldAlert, Loader2 } from 'lucide-react';
import { Navbar } from './components/Navbar';
import { Footer } from './components/Footer';
import { ScrollToTop } from './components/ScrollToTop';
import { CandidateLayout } from './components/CandidateLayout';
import { AdminLayout } from './components/AdminLayout';
import { useAuth } from './context/AuthContext';

// Zero-blocking Suspense fallback for route transitions
const PageLoadingFallback: React.FC = () => null;

const CHUNK_RELOAD_KEY = 'aicqb_chunk_reload_at';

function lazyRetry<T extends React.ComponentType<any>>(
  importer: () => Promise<{ default: T }>,
): React.LazyExoticComponent<T> {
  return lazy(async () => {
    try {
      const mod = await importer();
      try { sessionStorage.removeItem(CHUNK_RELOAD_KEY); } catch (_) { }
      return mod;
    } catch (err) {
      try {
        const lastReload = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || 0);
        if (!lastReload || Date.now() - lastReload > 15000) {
          sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
          window.location.reload();
          return new Promise<{ default: T }>(() => {});
        }
      } catch (_) { }
      throw err;
    }
  });
}

// Public Pages (Lazy Loaded for high-speed bundle splitting)
const Home = lazyRetry(() => import('./pages/public/Home').then(m => ({ default: m.Home })));
const AboutUs = lazyRetry(() => import('./pages/public/AboutUs').then(m => ({ default: m.AboutUs })));
const Certifications = lazyRetry(() => import('./pages/public/Certifications').then(m => ({ default: m.Certifications })));
const CertificationDetails = lazyRetry(() => import('./pages/public/CertificationDetails').then(m => ({ default: m.CertificationDetails })));
const Exams = lazyRetry(() => import('./pages/public/Exams').then(m => ({ default: m.Exams })));
const Learning = lazyRetry(() => import('./pages/public/Learning').then(m => ({ default: m.Learning })));
const VerifyCertificate = lazyRetry(() => import('./pages/public/VerifyCertificate').then(m => ({ default: m.VerifyCertificate })));
const PricingPlans = lazyRetry(() => import('./pages/public/PricingPlans').then(m => ({ default: m.PricingPlans })));
const EventsWebinars = lazyRetry(() => import('./pages/public/EventsWebinars').then(m => ({ default: m.EventsWebinars })));
const Partners = lazyRetry(() => import('./pages/public/Partners').then(m => ({ default: m.Partners })));
const Resources = lazyRetry(() => import('./pages/public/Resources').then(m => ({ default: m.Resources })));
const Careers = lazyRetry(() => import('./pages/public/Careers').then(m => ({ default: m.Careers })));
const SupportHelpCenter = lazyRetry(() => import('./pages/public/SupportHelpCenter').then(m => ({ default: m.SupportHelpCenter })));
const BlogInsights = lazyRetry(() => import('./pages/public/BlogInsights').then(m => ({ default: m.BlogInsights })));
const ContactUs = lazyRetry(() => import('./pages/public/ContactUs').then(m => ({ default: m.ContactUs })));
const Login = lazyRetry(() => import('./pages/public/Login').then(m => ({ default: m.Login })));
const SignUp = lazyRetry(() => import('./pages/public/SignUp').then(m => ({ default: m.SignUp })));
const ResetPassword = lazyRetry(() => import('./pages/public/ResetPassword').then(m => ({ default: m.ResetPassword })));
const TermsOfService = lazyRetry(() => import('./pages/public/TermsOfService').then(m => ({ default: m.TermsOfService })));
const PrivacyPolicy = lazyRetry(() => import('./pages/public/PrivacyPolicy').then(m => ({ default: m.PrivacyPolicy })));
const ExaminationCodeOfEthics = lazyRetry(() => import('./pages/public/ExaminationCodeOfEthics').then(m => ({ default: m.ExaminationCodeOfEthics })));

// Candidate Portal Pages (Lazy Loaded)
const CandidateDashboard = lazyRetry(() => import('./pages/candidate/CandidateDashboard').then(m => ({ default: m.CandidateDashboard })));
const CandidateProfile = lazyRetry(() => import('./pages/candidate/CandidateProfile').then(m => ({ default: m.CandidateProfile })));
const CandidateCertifications = lazyRetry(() => import('./pages/candidate/CandidateCertifications').then(m => ({ default: m.CandidateCertifications })));
const CandidateExams = lazyRetry(() => import('./pages/candidate/CandidateExams').then(m => ({ default: m.CandidateExams })));
const ExamFeedbackPage = lazyRetry(() => import('./pages/candidate/ExamFeedbackPage').then(m => ({ default: m.ExamFeedbackPage })));
const ExamResultPage = lazyRetry(() => import('./pages/candidate/ExamResultPage').then(m => ({ default: m.ExamResultPage })));
const LiveFaceVerificationPage = lazyRetry(() => import('./pages/candidate/LiveFaceVerificationPage').then(m => ({ default: m.LiveFaceVerificationPage })));
const SystemCheckPage = lazyRetry(() => import('./pages/candidate/SystemCheckPage').then(m => ({ default: m.SystemCheckPage })));
const CandidateCertificates = lazyRetry(() => import('./pages/candidate/CandidateCertificates').then(m => ({ default: m.CandidateCertificates })));
const CandidateVerify = lazyRetry(() => import('./pages/candidate/CandidateVerify').then(m => ({ default: m.CandidateVerify })));
const CandidatePayments = lazyRetry(() => import('./pages/candidate/CandidatePayments').then(m => ({ default: m.CandidatePayments })));
const CandidateSupport = lazyRetry(() => import('./pages/candidate/CandidateSupport').then(m => ({ default: m.CandidateSupport })));
const CandidateSettings = lazyRetry(() => import('./pages/candidate/CandidateSettings').then(m => ({ default: m.CandidateSettings })));

// Admin Portal Pages (Lazy Loaded)
const AdminDashboard = lazyRetry(() => import('./pages/admin/AdminDashboard').then(m => ({ default: m.AdminDashboard })));
const AdminCertifications = lazyRetry(() => import('./pages/admin/AdminCertifications').then(m => ({ default: m.AdminCertifications })));
const AdminExaminations = lazyRetry(() => import('./pages/admin/AdminExaminations').then(m => ({ default: m.AdminExaminations })));
const AdminCandidates = lazyRetry(() => import('./pages/admin/AdminCandidates').then(m => ({ default: m.AdminCandidates })));
const AdminPartners = lazyRetry(() => import('./pages/admin/AdminPartners').then(m => ({ default: m.AdminPartners })));
const AdminMemberships = lazyRetry(() => import('./pages/admin/AdminMemberships').then(m => ({ default: m.AdminMemberships })));
const AdminCertificates = lazyRetry(() => import('./pages/admin/AdminCertificates').then(m => ({ default: m.AdminCertificates })));
const AdminVerification = lazyRetry(() => import('./pages/admin/AdminVerification').then(m => ({ default: m.AdminVerification })));
const AdminAnnouncements = lazyRetry(() => import('./pages/admin/AdminAnnouncements').then(m => ({ default: m.AdminAnnouncements })));
const AdminReports = lazyRetry(() => import('./pages/admin/AdminReports').then(m => ({ default: m.AdminReports })));
const AdminFinance = lazyRetry(() => import('./pages/admin/AdminFinance').then(m => ({ default: m.AdminFinance })));
const AdminFirebase = lazyRetry(() => import('./pages/admin/AdminFirebase').then(m => ({ default: m.AdminFirebase })));
const AdminSettings = lazyRetry(() => import('./pages/admin/AdminSettings').then(m => ({ default: m.AdminSettings })));

// Public Layout Wrapper
const PublicLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Lightly prefetch only the two most likely next public routes after browser is fully idle
  React.useEffect(() => {
    const timer = setTimeout(() => {
      const prefetch = () => {
        import('./pages/public/Certifications').catch(() => {});
        import('./pages/public/Login').catch(() => {});
      };
      if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
        (window as any).requestIdleCallback(prefetch);
      } else {
        prefetch();
      }
    }, 2000);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F9FC]">
      <Navbar />
      <main className="flex-1">
        <Suspense fallback={<PageLoadingFallback />}>
          {children}
        </Suspense>
      </main>
      <Footer />
    </div>
  );
};

// Home Route: Show Candidate/Admin Dashboard directly if already logged in
const HomeRoute: React.FC = () => {
  const { user } = useAuth();
  if (user && typeof user === 'object') {
    const role = typeof user.role === 'string' ? user.role : '';
    const dest =
      role === 'Super Admin' || (role !== '' && role !== 'Candidate')
        ? '/admin/dashboard'
        : '/portal/dashboard';
    return <Navigate to={dest} replace />;
  }
  return (
    <PublicLayout>
      <Home />
    </PublicLayout>
  );
};

// Route Guards
const ProtectedCandidateRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, loading, sessionReplacedNotice } = useAuth();
  const location = useLocation();

  if (sessionReplacedNotice) {
    return null;
  }

  if (loading && !user) {
    return null;
  }

  if (!user) {
    const returnUrl = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?redirect=${returnUrl}`} replace />;
  }

  return <>{children}</>;
};

const ProtectedAdminRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, loading, logout, sessionReplacedNotice } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  if (sessionReplacedNotice) {
    return null;
  }

  if (loading && !user) {
    return null;
  }

  if (!user) {
    const returnUrl = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?role=admin&redirect=${returnUrl}`} replace />;
  }
  if (user.role === 'Candidate') {
    return (
      <div className="min-h-screen bg-[#10264B] flex items-center justify-center p-4">
        <div className="bg-white rounded-3xl p-8 sm:p-10 max-w-md w-full shadow-2xl text-center space-y-5 border border-slate-200 animate-fadeIn">
          <div className="w-14 h-14 bg-orange-100 text-[#F47716] rounded-2xl flex items-center justify-center mx-auto shadow-inner">
            <ShieldCheck className="w-8 h-8" />
          </div>
          <div className="space-y-1">
            <h2 className="text-xl font-black text-[#10264B]">Super Admin Portal Access</h2>
            <p className="text-xs text-gray-500">
              You are currently signed in as Candidate (<strong>{user.fullName}</strong>).
            </p>
          </div>
          <p className="text-xs text-slate-600 bg-slate-50 p-3 rounded-xl border border-slate-200">
            Super Administrator privilege is required to access the 13 platform management modules.
          </p>
          <button
            onClick={() => {
              logout();
              navigate('/login?role=admin&redirect=%2Fadmin%2Fdashboard', { replace: true });
            }}
            className="w-full py-3.5 bg-[#F47716] hover:bg-[#DC660E] text-white font-extrabold text-xs rounded-xl shadow-lg hover:shadow-orange-500/25 transition-all cursor-pointer"
          >
            Sign In With Administrator Account
          </button>
          <div className="pt-2">
            <a href="/portal/dashboard" className="text-xs font-semibold text-slate-500 hover:text-[#10264B] underline">
              Return to Candidate Portal
            </a>
          </div>
        </div>
      </div>
    );
  }
  return <>{children}</>;
};

const SessionReplacedOverlay: React.FC = () => {
  const { sessionReplacedNotice, clearSessionReplacedNotice } = useAuth();
  const navigate = useNavigate();

  if (!sessionReplacedNotice) return null;

  const isAccountRemoved = sessionReplacedNotice.reason === 'account_deactivated';

  const handleDismissAndNavigate = (targetPath: string) => {
    try {
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
    } catch {}
    // Navigate away from protected routes before clearing the notice so route guards cannot bounce to /login
    navigate(targetPath, { replace: true });
    window.setTimeout(() => {
      clearSessionReplacedNotice();
      if (targetPath === '/' && window.location.pathname !== '/') {
        window.location.replace('/');
      }
    }, 0);
  };

  return (
    <div className="fixed inset-0 z-[2000000] bg-slate-900/75 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl p-7 sm:p-8 max-w-md w-full shadow-2xl border border-gray-100 text-center space-y-4">
        <div
          className={`w-16 h-16 rounded-2xl flex items-center justify-center mx-auto ${
            isAccountRemoved ? 'bg-red-100 text-red-600' : 'bg-orange-100 text-[#F47716]'
          }`}
        >
          <ShieldAlert className="w-8 h-8" />
        </div>
        <div className="space-y-1.5">
          <h2 className="text-xl font-bold text-[#10264B]">
            {isAccountRemoved ? 'Account Deactivated or Removed' : 'Session Logged Out'}
          </h2>
          <p className={`text-xs font-semibold ${isAccountRemoved ? 'text-red-600' : 'text-[#F47716]'}`}>
            {isAccountRemoved ? 'Administrator Action' : 'Logged In on Another Device'}
          </p>
          <p className="text-xs text-gray-600 leading-relaxed pt-1">
            {sessionReplacedNotice.message}
          </p>
          {!isAccountRemoved && sessionReplacedNotice.activeDevice && (
            <p className="text-[11px] font-semibold text-[#10264B] bg-slate-50 border border-slate-200 rounded-lg py-1.5 px-3 inline-block mt-1">
              Active Login Device: {sessionReplacedNotice.activeDevice}
            </p>
          )}
        </div>
        <div className="pt-2 flex flex-col gap-2">
          {isAccountRemoved ? (
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                handleDismissAndNavigate('/contact');
              }}
              className="w-full py-3 bg-[#10264B] hover:bg-[#1E3A6E] text-white font-bold text-xs rounded-xl shadow-md transition-all cursor-pointer"
            >
              Contact Support
            </button>
          ) : (
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                handleDismissAndNavigate('/login');
              }}
              className="w-full py-3 bg-[#F47716] hover:bg-[#DC660E] text-white font-bold text-xs rounded-xl shadow-md transition-all cursor-pointer"
            >
              Login Again
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              handleDismissAndNavigate('/');
            }}
            className="w-full py-2.5 bg-gray-100 hover:bg-gray-200 text-[#10264B] font-bold text-xs rounded-xl transition-all cursor-pointer"
          >
            Return to Home
          </button>
        </div>
      </div>
    </div>
  );
};

export const App: React.FC = () => {
  React.useEffect(() => {
    // Purge any legacy mock test fixture cache from browser localStorage so candidate views real data only
    try {
      const keys = ['aicqb_my_upcoming', 'aicqb_my_completed', 'aicqb_my_schedules', 'aicqb_my_certs'];
      keys.forEach((k) => {
        const val = localStorage.getItem(k);
        if (val && (val.includes('mock_schedule') || val.includes('mock_test_fixture'))) {
          localStorage.removeItem(k);
        }
      });
    } catch (_) {}
  }, []);
  return (
    <>
      <ScrollToTop />
      <SessionReplacedOverlay />
      <Suspense fallback={<PageLoadingFallback />}>
        <Routes>
          {/* 17 Public Pages */}
          <Route path="/" element={<HomeRoute />} />
          <Route path="/about" element={<PublicLayout><AboutUs /></PublicLayout>} />
          <Route path="/certifications" element={<PublicLayout><Certifications /></PublicLayout>} />
          <Route path="/certifications/:id" element={<PublicLayout><CertificationDetails /></PublicLayout>} />
          <Route path="/exams" element={<PublicLayout><Exams /></PublicLayout>} />
          <Route path="/learning" element={<PublicLayout><Learning /></PublicLayout>} />
          <Route path="/verify" element={<PublicLayout><VerifyCertificate /></PublicLayout>} />
          <Route path="/verify/:certificateId" element={<PublicLayout><VerifyCertificate /></PublicLayout>} />
          <Route path="/verification" element={<PublicLayout><VerifyCertificate /></PublicLayout>} />
          <Route path="/verification/:certificateId" element={<PublicLayout><VerifyCertificate /></PublicLayout>} />
          <Route path="/pricing" element={<PublicLayout><PricingPlans /></PublicLayout>} />
          <Route path="/events" element={<PublicLayout><EventsWebinars /></PublicLayout>} />
          <Route path="/partners" element={<PublicLayout><Partners /></PublicLayout>} />
          <Route path="/resources" element={<PublicLayout><Resources /></PublicLayout>} />
          <Route path="/careers" element={<PublicLayout><Careers /></PublicLayout>} />
          <Route path="/support" element={<PublicLayout><SupportHelpCenter /></PublicLayout>} />
          <Route path="/blog" element={<PublicLayout><BlogInsights /></PublicLayout>} />
          <Route path="/contact" element={<PublicLayout><ContactUs /></PublicLayout>} />
          <Route path="/terms" element={<PublicLayout><TermsOfService /></PublicLayout>} />
          <Route path="/privacy" element={<PublicLayout><PrivacyPolicy /></PublicLayout>} />
          <Route path="/code-of-ethics" element={<PublicLayout><ExaminationCodeOfEthics /></PublicLayout>} />
          <Route path="/ethics" element={<Navigate to="/code-of-ethics" replace />} />
          <Route path="/login" element={<Login />} />
          <Route path="/signin" element={<Login />} />
          <Route path="/sign-in" element={<Login />} />
          <Route path="/signup" element={<SignUp />} />
          <Route path="/sign-up" element={<SignUp />} />
          <Route path="/register" element={<SignUp />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/forgot-password" element={<Login />} />

          {/* Aliases for direct URL navigation & refresh */}
          <Route path="/dashboard" element={<Navigate to="/portal/dashboard" replace />} />
          <Route path="/certificate" element={<Navigate to="/verify" replace />} />
          <Route path="/exam" element={<Navigate to="/exams" replace />} />

          {/* Post-Exam Feedback & Score Gate Pages (Full-width branded layout) */}
          <Route
            path="/portal/exams/:scheduleId/live-face-verification"
            element={
              <ProtectedCandidateRoute>
                <LiveFaceVerificationPage />
              </ProtectedCandidateRoute>
            }
          />
          <Route
            path="/portal/exams/:scheduleId/system-check"
            element={
              <ProtectedCandidateRoute>
                <SystemCheckPage />
              </ProtectedCandidateRoute>
            }
          />
          <Route
            path="/portal/exams/:attemptId/feedback"
            element={
              <ProtectedCandidateRoute>
                <ExamFeedbackPage />
              </ProtectedCandidateRoute>
            }
          />
          <Route
            path="/portal/exams/:attemptId/result"
            element={
              <ProtectedCandidateRoute>
                <ExamResultPage />
              </ProtectedCandidateRoute>
            }
          />

          {/* 10 Candidate Portal Pages */}
          <Route
            path="/portal"
            element={
              <ProtectedCandidateRoute>
                <CandidateLayout />
              </ProtectedCandidateRoute>
            }
          >
            <Route index element={<Navigate to="/portal/dashboard" replace />} />
            <Route path="dashboard" element={<CandidateDashboard />} />
            <Route path="profile" element={<CandidateProfile />} />
            <Route path="certifications" element={<CandidateCertifications />} />
            <Route path="exams" element={<CandidateExams />} />
            <Route path="certificates" element={<CandidateCertificates />} />
            <Route path="verification" element={<CandidateVerify />} />
            <Route path="payments" element={<CandidatePayments />} />
            <Route path="support" element={<CandidateSupport />} />
            <Route path="settings" element={<CandidateSettings />} />
          </Route>

          {/* 13 Super Admin Portal Modules */}
          <Route
            path="/admin"
            element={
              <ProtectedAdminRoute>
                <AdminLayout />
              </ProtectedAdminRoute>
            }
          >
            <Route index element={<Navigate to="/admin/dashboard" replace />} />
            <Route path="dashboard" element={<AdminDashboard />} />
            <Route path="certifications" element={<AdminCertifications />} />
            <Route path="examinations" element={<AdminExaminations />} />
            <Route path="candidates" element={<AdminCandidates />} />
            <Route path="partners" element={<AdminPartners />} />
            <Route path="memberships" element={<AdminMemberships />} />
            <Route path="certificates" element={<AdminCertificates />} />
            <Route path="verification" element={<AdminVerification />} />
            <Route path="announcements" element={<AdminAnnouncements />} />
            <Route path="reports" element={<AdminReports />} />
            <Route path="finance" element={<AdminFinance />} />
            <Route path="firebase" element={<AdminFirebase />} />
            <Route path="settings" element={<AdminSettings />} />
          </Route>

          {/* 404 Catch-all */}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </>
  );
};

export default App;

