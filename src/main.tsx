import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import App from './App';
import { installGlobalClickProtection } from './utils/globalClickGuard';
import './index.css';

installGlobalClickProtection();

// Invalidate outdated cached candidate/catalog localStorage when a new deployment build is served
// (preserves active authentication credentials and avoids touching immutable static assets)
try {
  const APP_VERSION_KEY = 'aicqb_app_version';
  const currentBuildVersion = typeof __APP_BUILD_VERSION__ !== 'undefined' ? __APP_BUILD_VERSION__ : 'dev';
  const previousBuildVersion = localStorage.getItem(APP_VERSION_KEY);
  if (previousBuildVersion && previousBuildVersion !== currentBuildVersion) {
    [
      'aicqb_all_certifications',
      'aicqb_enrolled_cert_ids',
      'aicqb_completed_cert_ids',
      'aicqb_my_certs',
      'aicqb_my_schedules',
      'aicqb_my_enrollments',
      'aicqb_my_upcoming',
      'aicqb_my_completed',
      'aicqb_my_exams',
      'aicqb_my_all_exams',
      'aicqb_my_payments',
      'aicqb_exam_enrollments',
    ].forEach((k) => localStorage.removeItem(k));

    // Clean up any legacy Service Worker / runtime CacheStorage entries from prior builds
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistrations?.().then((regs) => {
        regs.forEach((r) => r.unregister().catch(() => {}));
      }).catch(() => {});
    }
    if ('caches' in window) {
      caches.keys().then((names) => {
        names.forEach((n) => caches.delete(n).catch(() => {}));
      }).catch(() => {});
    }
  }
  localStorage.setItem(APP_VERSION_KEY, currentBuildVersion);
} catch (_) { }

// Automatically upgrade production HTTP requests to HTTPS (preserving local development on localhost/LAN)
if (typeof window !== 'undefined' && window.location.protocol === 'http:') {
  const host = window.location.hostname;
  const isLocal =
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host.startsWith('192.168.') ||
    host.startsWith('10.');
  if (!isLocal) {
    window.location.replace(`https://${window.location.host}${window.location.pathname}${window.location.search}${window.location.hash}`);
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <BrowserRouter>
        <AuthProvider>
          <App />
        </AuthProvider>
      </BrowserRouter>
    </ErrorBoundary>
  </React.StrictMode>
);

