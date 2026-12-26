import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { GraduationCap, LayoutGrid } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

interface ExamPostFlowShellProps {
  candidateName?: string;
  children: React.ReactNode;
}

export const ExamPostFlowShell: React.FC<ExamPostFlowShellProps> = ({
  candidateName,
  children,
}) => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const displayName = candidateName || user?.fullName || user?.email?.split('@')[0] || 'Candidate';

  return (
    <div className="min-h-screen flex flex-col bg-[#F5F7FB] relative overflow-x-hidden">
      {/* Soft top-left & bottom ambient wave backdrop matching AIICQB portal */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 bottom-0 h-44 sm:h-56 overflow-hidden z-0"
      >
        <svg
          viewBox="0 0 1440 220"
          preserveAspectRatio="none"
          className="w-full h-full opacity-90"
        >
          <path
            d="M0,96 C260,185 520,25 840,120 C1100,196 1300,115 1440,68 L1440,220 L0,220 Z"
            fill="#E2EBF8"
          />
          <path
            d="M520,175 C780,90 1080,198 1440,112 L1440,220 L520,220 Z"
            fill="#FBE5D1"
          />
        </svg>
      </div>

      {/* Branded Top Bar with thin orange bottom border */}
      <header className="sticky top-0 z-30 bg-white border-b-2 border-[#F47716] shadow-xs">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 sm:h-[72px] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 sm:gap-4 min-w-0">
            <Link to="/portal/dashboard" className="flex items-center flex-shrink-0">
              <img
                src="/aicqb-logo.png"
                alt="AIICQB"
                className="h-10 sm:h-12 w-auto object-contain"
              />
            </Link>
            <div className="hidden sm:block h-9 w-px bg-slate-200 flex-shrink-0" />
            <div className="hidden sm:flex flex-col leading-tight min-w-0">
              <span className="text-[13px] md:text-sm font-extrabold text-[#10264B] truncate">
                AI International Certification
              </span>
              <span className="text-[13px] md:text-sm font-extrabold text-[#10264B] truncate">
                &amp; Qualification Board
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 sm:gap-4 flex-shrink-0">
            <div className="hidden xs:flex sm:flex items-center gap-2 text-xs sm:text-sm text-[#10264B]">
              <GraduationCap className="w-5 h-5 text-[#10264B] flex-shrink-0" />
              <div className="leading-tight text-right sm:text-left">
                <span className="block text-[10px] font-semibold text-slate-500">Welcome,</span>
                <span className="block font-bold text-[#10264B] truncate max-w-[130px] sm:max-w-[200px]">
                  {displayName}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => navigate('/portal/dashboard')}
              className="inline-flex items-center gap-2 px-3.5 sm:px-4 py-2 rounded-lg bg-[#0B2C66] hover:bg-[#10387E] text-white text-xs sm:text-sm font-bold shadow-sm transition-colors cursor-pointer"
            >
              <LayoutGrid className="w-4 h-4 flex-shrink-0" />
              <span>Dashboard</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="relative z-10 flex-1 w-full max-w-5xl mx-auto px-3.5 sm:px-6 py-6 sm:py-9 flex flex-col justify-center">
        {children}
      </main>
    </div>
  );
};
