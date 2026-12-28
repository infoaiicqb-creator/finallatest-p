import React, { useState, useRef, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ChevronDown, User, LayoutDashboard, CalendarCheck, LogOut } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

interface ExamVerificationHeaderProps {
  candidatePhotoUrl?: string | null;
}

export const ExamVerificationHeader: React.FC<ExamVerificationHeaderProps> = ({ candidatePhotoUrl }) => {
  const { user, candidate, logout } = useAuth();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const displayName = user?.fullName || candidate?.fullName || 'Candidate';
  const candidateId = user?.candidateId || candidate?.candidateId || 'AIICQB';
  const avatarSrc =
    candidatePhotoUrl ||
    (candidate as any)?.profilePhoto ||
    (candidate as any)?.photoUrl ||
    (user as any)?.photoUrl ||
    null;

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const handleLogout = () => {
    setMenuOpen(false);
    logout();
    navigate('/login');
  };

  return (
    <header className="w-full bg-white border-b border-[#E5E7EB] sticky top-0 z-30">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 h-16 sm:h-[72px] flex items-center justify-between gap-2 sm:gap-4">
        {/* Left: Official AIICQB Logo & Full Board Name */}
        <Link to="/portal/dashboard" className="flex items-center gap-2.5 sm:gap-3.5 min-w-0 flex-shrink">
          <img
            src="/aiicqb-full-logo.png"
            alt="AIICQB – AI International Certification & Qualification Board"
            loading="eager"
            decoding="async"
            className="h-9 sm:h-11 md:h-12 w-auto object-contain flex-shrink-0"
          />
          <span className="sr-only">AI International Certification &amp; Qualification Board</span>
        </Link>

        {/* Right: Dynamic Candidate ID & Profile Dropdown */}
        <div className="flex items-center gap-2.5 sm:gap-5 flex-shrink-0 min-w-0">
          <div className="hidden sm:flex items-center gap-1.5 text-xs md:text-sm font-semibold text-[#101D40]">
            <span className="text-slate-500 font-medium">Candidate:</span>
            <span className="font-bold text-[#F47700] font-mono tracking-tight">{candidateId}</span>
          </div>

          <div className="relative" ref={menuRef}>
            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-expanded={menuOpen}
              aria-haspopup="menu"
              className="flex items-center gap-2 sm:gap-2.5 py-1.5 px-2 sm:px-3 rounded-xl hover:bg-slate-50 border border-transparent hover:border-[#E5E7EB] transition-colors cursor-pointer min-h-[40px]"
            >
              <div className="w-8 h-8 rounded-full bg-[#F8FAFC] border border-[#CBD5E1] text-[#101D40] flex items-center justify-center overflow-hidden flex-shrink-0">
                {avatarSrc ? (
                  <img src={avatarSrc} alt={displayName} className="w-full h-full object-cover" />
                ) : (
                  <User className="w-4 h-4 text-[#101D40]" />
                )}
              </div>
              <div className="text-left min-w-0">
                <span className="block text-xs sm:text-sm font-bold text-[#101D40] truncate max-w-[100px] sm:max-w-[170px] leading-tight">
                  {displayName}
                </span>
                <span className="sm:hidden block text-[10px] font-mono font-bold text-[#F47700] leading-tight">
                  {candidateId}
                </span>
              </div>
              <ChevronDown className={`w-4 h-4 text-slate-500 transition-transform ${menuOpen ? 'rotate-180' : ''}`} />
            </button>

            {menuOpen && (
              <div
                role="menu"
                className="absolute right-0 mt-1.5 w-52 bg-white rounded-xl shadow-xl border border-[#E5E7EB] py-1.5 z-50 text-xs"
              >
                <div className="px-3.5 py-2 border-b border-slate-100">
                  <p className="font-bold text-[#101D40] truncate">{displayName}</p>
                  <p className="font-mono text-[11px] font-semibold text-[#F47700]">{candidateId}</p>
                </div>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    navigate('/portal/dashboard');
                  }}
                  className="w-full px-3.5 py-2.5 text-left text-slate-700 hover:bg-[#F8FAFC] hover:text-[#101D40] font-semibold flex items-center gap-2.5 cursor-pointer"
                >
                  <LayoutDashboard className="w-4 h-4 text-slate-400" />
                  <span>Dashboard</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    navigate('/portal/exams');
                  }}
                  className="w-full px-3.5 py-2.5 text-left text-slate-700 hover:bg-[#F8FAFC] hover:text-[#101D40] font-semibold flex items-center gap-2.5 cursor-pointer"
                >
                  <CalendarCheck className="w-4 h-4 text-slate-400" />
                  <span>My Exams</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    navigate('/portal/profile');
                  }}
                  className="w-full px-3.5 py-2.5 text-left text-slate-700 hover:bg-[#F8FAFC] hover:text-[#101D40] font-semibold flex items-center gap-2.5 cursor-pointer"
                >
                  <User className="w-4 h-4 text-slate-400" />
                  <span>My Profile</span>
                </button>
                <div className="my-1 border-t border-slate-100" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleLogout}
                  className="w-full px-3.5 py-2.5 text-left text-[#DC2626] hover:bg-red-50 font-semibold flex items-center gap-2.5 cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Sign Out</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
};
