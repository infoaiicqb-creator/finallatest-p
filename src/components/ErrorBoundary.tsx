import React, { Component, ErrorInfo, ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

const CHUNK_RELOAD_KEY = 'aicqb_chunk_reload_at';
const RECOVERABLE_CACHE_KEYS = [
  'aicqb_all_certifications',
  'aicqb_enrolled_cert_ids',
  'aicqb_completed_cert_ids',
  'aicqb_my_enrollments',
  'aicqb_my_upcoming',
  'aicqb_my_schedules',
  'aicqb_my_completed',
  'aicqb_my_certs',
];

function isChunkLoadError(error: Error | null | undefined): boolean {
  if (!error) return false;
  const msg = `${error.name || ''} ${error.message || ''}`.toLowerCase();
  return (
    msg.includes('chunkloaderror') ||
    msg.includes('loading chunk') ||
    msg.includes('failed to fetch dynamically imported module') ||
    msg.includes('importing a module script failed') ||
    msg.includes('error loading dynamically imported module')
  );
}

function clearRecoverableCaches() {
  try {
    for (const key of RECOVERABLE_CACHE_KEYS) {
      localStorage.removeItem(key);
    }
    const rawUser = localStorage.getItem('aicqb_user');
    if (rawUser) {
      const parsed = JSON.parse(rawUser);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        localStorage.removeItem('aicqb_user');
        localStorage.removeItem('aicqb_candidate');
      }
    }
  } catch (_) {
    try {
      localStorage.removeItem('aicqb_user');
      localStorage.removeItem('aicqb_candidate');
    } catch (_) { }
  }
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Uncaught error caught by ErrorBoundary:', error, errorInfo);

    if (isChunkLoadError(error)) {
      try {
        const lastReload = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || 0);
        if (!lastReload || Date.now() - lastReload > 15000) {
          sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
          window.location.reload();
          return;
        }
      } catch (_) { }
    }

    clearRecoverableCaches();
  }

  public handleReload = () => {
    clearRecoverableCaches();
    try { sessionStorage.removeItem(CHUNK_RELOAD_KEY); } catch (_) { }
    this.setState({ hasError: false, error: null }, () => {
      window.location.reload();
    });
  };

  public handleGoHome = () => {
    clearRecoverableCaches();
    try { sessionStorage.removeItem(CHUNK_RELOAD_KEY); } catch (_) { }
    this.setState({ hasError: false, error: null }, () => {
      window.location.assign('/');
    });
  };

  public render() {
    if (this.state.hasError) {
      const errorDetail = this.state.error?.message?.trim();
      return (
        <div className="min-h-screen bg-[#F8FAFC] flex flex-col items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-8 max-w-md w-full shadow-xl border border-gray-100 text-center space-y-4">
            <div className="w-16 h-16 bg-orange-100 text-[#F47716] rounded-2xl flex items-center justify-center mx-auto">
              <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
            </div>
            <h2 className="text-xl font-bold text-[#10264B]">Something went wrong</h2>
            <p className="text-xs text-gray-500 leading-relaxed">
              An unexpected error occurred while loading this page. Please reload or return to the home page.
            </p>
            {errorDetail && (
              <p className="text-[11px] font-mono text-gray-500 bg-gray-50 border border-gray-100 rounded-xl px-3 py-2 break-words">
                {errorDetail}
              </p>
            )}
            <div className="pt-2 flex flex-col gap-2">
              <button
                type="button"
                onClick={this.handleReload}
                className="w-full py-3 bg-[#F47716] hover:bg-[#DC660E] text-white font-bold text-xs rounded-xl shadow-md transition-all cursor-pointer"
              >
                Reload Page
              </button>
              <button
                type="button"
                onClick={this.handleGoHome}
                className="w-full py-2.5 bg-gray-100 hover:bg-gray-200 text-[#10264B] font-bold text-xs rounded-xl transition-all cursor-pointer"
              >
                Return to Home
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
