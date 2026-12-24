import React from 'react';

interface CountryFlagProps {
  country?: string;
  className?: string;
}

/**
 * Cross-platform SVG country flag badge (renders crisp flags on Windows, macOS, and mobile
 * where Unicode regional-indicator emojis such as 🇮🇳 render only as "IN" letters).
 */
export const CountryFlag: React.FC<CountryFlagProps> = ({ country = 'India', className = '' }) => {
  const key = String(country || 'India').trim().toLowerCase();
  const base = `inline-block w-5 h-3.5 rounded-[2px] overflow-hidden border border-slate-200/90 shadow-sm flex-shrink-0 ${className}`;

  if (key === 'india' || key === 'in') {
    return (
      <svg viewBox="0 0 30 20" className={base} aria-label="India flag" role="img">
        <rect width="30" height="6.67" y="0" fill="#FF9933" />
        <rect width="30" height="6.67" y="6.66" fill="#FFFFFF" />
        <rect width="30" height="6.67" y="13.33" fill="#138808" />
        <circle cx="15" cy="10" r="2.4" fill="none" stroke="#000080" strokeWidth="0.65" />
        <circle cx="15" cy="10" r="0.6" fill="#000080" />
      </svg>
    );
  }

  if (key === 'usa' || key === 'us' || key === 'united states' || key === 'united states of america') {
    return (
      <svg viewBox="0 0 30 20" className={base} aria-label="USA flag" role="img">
        <rect width="30" height="20" fill="#FFFFFF" />
        <rect width="30" height="2.85" y="0" fill="#B22234" />
        <rect width="30" height="2.85" y="5.7" fill="#B22234" />
        <rect width="30" height="2.85" y="11.4" fill="#B22234" />
        <rect width="30" height="2.9" y="17.1" fill="#B22234" />
        <rect width="13" height="11.4" x="0" y="0" fill="#3C3B6E" />
        <circle cx="3.2" cy="3" r="0.7" fill="#FFFFFF" />
        <circle cx="6.5" cy="3" r="0.7" fill="#FFFFFF" />
        <circle cx="9.8" cy="3" r="0.7" fill="#FFFFFF" />
        <circle cx="4.8" cy="5.7" r="0.7" fill="#FFFFFF" />
        <circle cx="8.2" cy="5.7" r="0.7" fill="#FFFFFF" />
        <circle cx="3.2" cy="8.4" r="0.7" fill="#FFFFFF" />
        <circle cx="6.5" cy="8.4" r="0.7" fill="#FFFFFF" />
        <circle cx="9.8" cy="8.4" r="0.7" fill="#FFFFFF" />
      </svg>
    );
  }

  if (key === 'uk' || key === 'gb' || key === 'united kingdom' || key === 'great britain') {
    return (
      <svg viewBox="0 0 30 20" className={base} aria-label="UK flag" role="img">
        <rect width="30" height="20" fill="#012169" />
        <path d="M0 0 L30 20 M30 0 L0 20" stroke="#FFFFFF" strokeWidth="3.6" />
        <path d="M0 0 L30 20 M30 0 L0 20" stroke="#C8102E" strokeWidth="1.6" />
        <path d="M15 0 V20 M0 10 H30" stroke="#FFFFFF" strokeWidth="5.4" />
        <path d="M15 0 V20 M0 10 H30" stroke="#C8102E" strokeWidth="3" />
      </svg>
    );
  }

  if (key === 'uae' || key === 'ae' || key === 'united arab emirates') {
    return (
      <svg viewBox="0 0 30 20" className={base} aria-label="UAE flag" role="img">
        <rect width="30" height="6.67" y="0" fill="#00732F" />
        <rect width="30" height="6.67" y="6.66" fill="#FFFFFF" />
        <rect width="30" height="6.67" y="13.33" fill="#000000" />
        <rect width="8" height="20" x="0" y="0" fill="#FF0000" />
      </svg>
    );
  }

  if (key === 'singapore' || key === 'sg') {
    return (
      <svg viewBox="0 0 30 20" className={base} aria-label="Singapore flag" role="img">
        <rect width="30" height="10" y="0" fill="#EF3340" />
        <rect width="30" height="10" y="10" fill="#FFFFFF" />
        <circle cx="7.5" cy="5" r="3" fill="#FFFFFF" />
        <circle cx="8.6" cy="5" r="2.6" fill="#EF3340" />
      </svg>
    );
  }

  if (key === 'germany' || key === 'de') {
    return (
      <svg viewBox="0 0 30 20" className={base} aria-label="Germany flag" role="img">
        <rect width="30" height="6.67" y="0" fill="#000000" />
        <rect width="30" height="6.67" y="6.66" fill="#DD0000" />
        <rect width="30" height="6.67" y="13.33" fill="#FFCE00" />
      </svg>
    );
  }

  if (key === 'canada' || key === 'ca') {
    return (
      <svg viewBox="0 0 30 20" className={base} aria-label="Canada flag" role="img">
        <rect width="7.5" height="20" x="0" fill="#D80621" />
        <rect width="15" height="20" x="7.5" fill="#FFFFFF" />
        <rect width="7.5" height="20" x="22.5" fill="#D80621" />
        <path d="M15 4.5 L16.4 8.5 L19.2 8 L17.4 10.6 L19 12.2 L16 12.3 L15.5 15.5 H14.5 L14 12.3 L11 12.2 L12.6 10.6 L10.8 8 L13.6 8.5 Z" fill="#D80621" />
      </svg>
    );
  }

  if (key === 'australia' || key === 'au') {
    return (
      <svg viewBox="0 0 30 20" className={base} aria-label="Australia flag" role="img">
        <rect width="30" height="20" fill="#00008B" />
        <rect width="13" height="9" fill="#012169" />
        <path d="M0 0 L13 9 M13 0 L0 9" stroke="#FFFFFF" strokeWidth="1.6" />
        <path d="M6.5 0 V9 M0 4.5 H13" stroke="#FFFFFF" strokeWidth="2.4" />
        <path d="M6.5 0 V9 M0 4.5 H13" stroke="#C8102E" strokeWidth="1.3" />
        <circle cx="6.5" cy="14" r="1.6" fill="#FFFFFF" />
        <circle cx="22" cy="5.5" r="1" fill="#FFFFFF" />
        <circle cx="25" cy="9" r="1" fill="#FFFFFF" />
        <circle cx="21" cy="12.5" r="1" fill="#FFFFFF" />
        <circle cx="24" cy="15.5" r="0.9" fill="#FFFFFF" />
      </svg>
    );
  }

  if (key === 'france' || key === 'fr') {
    return (
      <svg viewBox="0 0 30 20" className={base} aria-label="France flag" role="img">
        <rect width="10" height="20" x="0" fill="#0055A4" />
        <rect width="10" height="20" x="10" fill="#FFFFFF" />
        <rect width="10" height="20" x="20" fill="#EF4135" />
      </svg>
    );
  }

  if (key === 'japan' || key === 'jp') {
    return (
      <svg viewBox="0 0 30 20" className={base} aria-label="Japan flag" role="img">
        <rect width="30" height="20" fill="#FFFFFF" />
        <circle cx="15" cy="10" r="5" fill="#BC002D" />
      </svg>
    );
  }

  if (key === 'saudi arabia' || key === 'sa') {
    return (
      <svg viewBox="0 0 30 20" className={base} aria-label="Saudi Arabia flag" role="img">
        <rect width="30" height="20" fill="#006C35" />
        <path d="M8 12.5 H22 M20.5 11.5 V13.5" stroke="#FFFFFF" strokeWidth="1.4" strokeLinecap="round" />
        <path d="M9 7.5 C12 6.5, 18 6.5, 21 8" stroke="#FFFFFF" strokeWidth="1.2" fill="none" strokeLinecap="round" />
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 30 20" className={base} aria-label={`${country} flag`} role="img">
      <rect width="30" height="20" fill="#EFF6FF" />
      <circle cx="15" cy="10" r="6" fill="none" stroke="#2563EB" strokeWidth="1.3" />
      <ellipse cx="15" cy="10" rx="2.8" ry="6" fill="none" stroke="#2563EB" strokeWidth="1" />
      <line x1="9" y1="10" x2="21" y2="10" stroke="#2563EB" strokeWidth="1" />
    </svg>
  );
};
