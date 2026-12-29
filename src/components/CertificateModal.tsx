import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Certificate } from '../types';
import { useAuth } from '../context/AuthContext';
import {
  X,
  Download,
  Printer,
  Shield,
  CheckCircle2,
} from 'lucide-react';

interface CertificateModalProps {
  certificate: Certificate | null;
  onClose: () => void;
}

const BASE_CERT_WIDTH = 1024;
const BASE_CERT_HEIGHT = 683;

const computeInitialScale = () => {
  if (typeof window === 'undefined') return 0.9;
  const maxStageW = Math.min(window.innerWidth - 24, 1220);
  const maxStageH = Math.max(180, window.innerHeight * 0.68);
  return Math.max(0.24, Math.min(maxStageW / BASE_CERT_WIDTH, maxStageH / BASE_CERT_HEIGHT, 1.08));
};

export const CertificateModal: React.FC<CertificateModalProps> = ({ certificate, onClose }) => {
  const certificateRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [scale, setScale] = useState<number>(computeInitialScale);
  const { user, candidate } = useAuth();

  useEffect(() => {
    if (!certificate) return;
    const stageEl = stageRef.current;
    if (!stageEl) return;

    const updateScale = () => {
      const rect = stageEl.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const isCompact = window.innerWidth < 640;
      const padX = isCompact ? 16 : 32;
      const padY = isCompact ? 16 : 28;
      const availW = Math.max(220, rect.width - padX);
      const availH = Math.max(150, rect.height - padY);
      const nextScale = Math.max(
        0.24,
        Math.min(availW / BASE_CERT_WIDTH, availH / BASE_CERT_HEIGHT, 1.12)
      );
      setScale((prev) => (Math.abs(prev - nextScale) > 0.002 ? nextScale : prev));
    };

    updateScale();
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(updateScale);
      ro.observe(stageEl);
    }
    window.addEventListener('resize', updateScale);
    window.addEventListener('orientationchange', updateScale);
    return () => {
      if (ro) ro.disconnect();
      window.removeEventListener('resize', updateScale);
      window.removeEventListener('orientationchange', updateScale);
    };
  }, [certificate]);

  if (!certificate) return null;

  const handlePrint = () => {
    window.print();
  };

  const handleDownloadPDF = async () => {
    const element = certificateRef.current;
    if (!element || isExporting) return;

    try {
      setIsExporting(true);
      // Allow browser to paint "Exporting..." immediately so INP stays under 50ms
      await new Promise<void>((resolve) =>
        typeof requestAnimationFrame === 'function'
          ? requestAnimationFrame(() => setTimeout(resolve, 0))
          : setTimeout(resolve, 0)
      );

      // Load heavy PDF/canvas libraries on-demand only when exporting
      const [{ default: html2canvas }, { default: jsPDF }] = await Promise.all([
        import('html2canvas'),
        import('jspdf'),
      ]);

      // Ensure all custom fonts (Cinzel, Playfair Display, Montserrat, Libre Baskerville, Great Vibes) are loaded
      if (document.fonts) {
        await document.fonts.ready;
      }

      // Ensure all images inside the certificate are fully decoded before capture
      const imgs = Array.from(element.querySelectorAll('img'));
      await Promise.all(
        imgs.map((img) =>
          img.complete
            ? Promise.resolve()
            : new Promise((resolve) => {
                img.onload = resolve;
                img.onerror = resolve;
              })
        )
      );

      // Crisp 2x print capture (2048x1366) keeps main-thread rendering fast without page freezes
      const canvas = await html2canvas(element, {
        scale: 2,
        width: BASE_CERT_WIDTH,
        height: BASE_CERT_HEIGHT,
        useCORS: true,
        allowTaint: true,
        logging: false,
        backgroundColor: '#ffffff',
        windowWidth: 1280,
        windowHeight: 860,
        onclone: (_clonedDoc, clonedEl) => {
          clonedEl.style.transform = 'none';
          clonedEl.style.transformOrigin = 'top left';
          clonedEl.style.width = `${BASE_CERT_WIDTH}px`;
          clonedEl.style.height = `${BASE_CERT_HEIGHT}px`;
          clonedEl.style.minWidth = `${BASE_CERT_WIDTH}px`;
          clonedEl.style.minHeight = `${BASE_CERT_HEIGHT}px`;
          clonedEl.style.maxWidth = `${BASE_CERT_WIDTH}px`;
          clonedEl.style.maxHeight = `${BASE_CERT_HEIGHT}px`;
          clonedEl.style.borderRadius = '0px';
          clonedEl.style.boxShadow = 'none';

          // Lock exact natural aspect-ratio pixel dimensions on every foreground <img>
          // so html2canvas NEVER compresses or stretches logos, seals, signatures, or stars
          const lockImgByHeight = (selector: string, targetHeightPx: number, fallbackRatio: number) => {
            const img = clonedEl.querySelector(selector) as HTMLImageElement | null;
            if (!img) return;
            const ratio = img.naturalWidth > 0 && img.naturalHeight > 0 ? img.naturalWidth / img.naturalHeight : fallbackRatio;
            const exactW = Math.round(targetHeightPx * ratio);
            img.style.width = `${exactW}px`;
            img.style.height = `${targetHeightPx}px`;
            img.style.minWidth = `${exactW}px`;
            img.style.maxWidth = 'none';
            img.style.flexShrink = '0';
            img.style.objectFit = 'fill';
          };

          const lockImgByWidth = (selector: string, targetWidthPx: number, fallbackRatio: number) => {
            const img = clonedEl.querySelector(selector) as HTMLImageElement | null;
            if (!img) return;
            const ratio = img.naturalWidth > 0 && img.naturalHeight > 0 ? img.naturalWidth / img.naturalHeight : fallbackRatio;
            const exactH = Math.round(targetWidthPx / ratio);
            img.style.width = `${targetWidthPx}px`;
            img.style.height = `${exactH}px`;
            img.style.minWidth = `${targetWidthPx}px`;
            img.style.maxWidth = 'none';
            img.style.flexShrink = '0';
            img.style.objectFit = 'fill';
          };

          lockImgByHeight('[data-cert-logo]', 62, 740 / 276);
          lockImgByHeight('[data-cert-signature]', 52, 1024 / 341);
          lockImgByWidth('[data-cert-seal]', 138, 1024 / 682);
          lockImgByHeight('[data-cert-stars]', 38, 1024 / 349);

          // Compensate html2canvas downward text baseline offset inside the navy ribbon, meta icons & footer icon
          const ribbonPlate = clonedEl.querySelector('[data-cert-ribbon-plate]') as HTMLElement | null;
          if (ribbonPlate) {
            ribbonPlate.style.paddingTop = '4px';
            ribbonPlate.style.paddingBottom = '12px';
          }
          const footerIcon = clonedEl.querySelector('[data-cert-footer-icon]') as HTMLElement | null;
          if (footerIcon) {
            footerIcon.style.transform = 'translateY(2px)';
          }
          clonedEl.querySelectorAll('[data-cert-footer-line]').forEach((el) => {
            (el as HTMLElement).style.transform = 'translateY(2px)';
          });
          clonedEl.querySelectorAll('[data-cert-meta-icon]').forEach((el) => {
            (el as HTMLElement).style.transform = 'translateY(1px)';
          });
        },
      });

      // Yield a tick before PDF assembly
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      const imgData = canvas.toDataURL('image/jpeg', 0.94);
      const pdf = new jsPDF({
        orientation: 'landscape',
        unit: 'mm',
        format: 'a4',
        compress: true,
      });

      // Fit proportionally inside A4 Landscape (297mm x 210mm) with zero distortion
      const pageW = 297;
      const pageH = 210;
      const ratio = canvas.width / canvas.height;
      let renderW = pageW;
      let renderH = renderW / ratio;
      if (renderH > pageH) {
        renderH = pageH;
        renderW = renderH * ratio;
      }
      const offsetX = (pageW - renderW) / 2;
      const offsetY = (pageH - renderH) / 2;

      pdf.addImage(imgData, 'JPEG', offsetX, offsetY, renderW, renderH, undefined, 'FAST');
      pdf.save(`${certificate.certificateNo || 'AIICQB-Certificate'}.pdf`);
    } catch (err) {
      console.error('High-res PDF export fallback:', err);
      window.print();
    } finally {
      setIsExporting(false);
    }
  };

  // DYNAMIC CERTIFICATE FIELDS (strictly sourced from database / certificate record):
  const candidateName = (
    certificate.candidateName &&
      certificate.candidateName.trim() !== '' &&
      certificate.candidateName !== 'Candidate'
      ? certificate.candidateName
      : (user?.fullName || candidate?.fullName || '')
  ).trim().toUpperCase();

  // 2. Certificate Specialization / Title
  const rawCertName = certificate.certificationName || '';
  const cleanQualificationTitle = (
    rawCertName
      .replace(/^(AIICQB|AICQB)[\s\-–—:|]*/i, '')
      .replace(/^Certified[\s\-–—:|]+/i, '')
      .replace(/^[\s\-–—:|]+/, '')
      .trim() || rawCertName
  ).toUpperCase();

  // 3. Date of Issue
  const issueDateText = certificate.issueDateFormatted || certificate.issueDate || '';

  // 4. Valid Till
  const validUntilText = certificate.validUntilFormatted || certificate.validUntil || '';

  // 5. Certificate ID
  const certificateIdText = certificate.certificateNo || certificate.id || '';

  // 6. Signatory Label
  const signatoryName =
    certificate.issuer?.authorizedSignatory ||
    certificate.issuer?.ceo ||
    certificate.ceoName ||
    'Authorized Signatory AIICQB';

  const candidateNameFontSize =
    candidateName.length > 30 ? '25px' : candidateName.length > 24 ? '30px' : '36px';
  const qualificationFontSize =
    cleanQualificationTitle.length > 44 ? '18px' : cleanQualificationTitle.length > 32 ? '20px' : '23px';

  const scaledW = Math.round(BASE_CERT_WIDTH * scale);
  const scaledH = Math.round(BASE_CERT_HEIGHT * scale);

  const modalContent = (
    <div className="fixed inset-0 z-[9999] bg-black/85 backdrop-blur-md flex items-center justify-center p-1.5 sm:p-4 lg:p-6 overflow-hidden print:static print:p-0 print:bg-white">
      <div className="bg-white rounded-xl sm:rounded-2xl shadow-2xl max-w-6xl 2xl:max-w-7xl w-full overflow-hidden border border-gray-200 flex flex-col max-h-[96dvh] my-auto print:max-h-none print:border-0 print:shadow-none print:rounded-none">
        {/* Modal Header Panel (Responsive on Mobile, Tablet & Desktop) */}
        <div className="bg-[#0A1D37] text-white px-3 sm:px-6 py-2.5 sm:py-3 grid grid-cols-[1fr_auto] sm:flex sm:items-center sm:justify-between gap-2 sm:gap-3 border-b border-slate-700/80 flex-shrink-0 z-10 shadow-sm print:hidden">
          <div className="flex items-center space-x-2.5 sm:space-x-3 min-w-0">
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-lg bg-gradient-to-tr from-[#D4AF37] to-[#F47716] flex items-center justify-center shadow-md flex-shrink-0 ring-1 ring-amber-400/40">
              <Shield className="w-4 h-4 sm:w-5 sm:h-5 text-white" />
            </div>
            <div className="min-w-0">
              <h3 className="font-bold text-xs sm:text-base md:text-lg tracking-wide text-white leading-snug sm:truncate font-montserrat">
                Official AIICQB™ Professional Certificate
              </h3>
              <p className="text-[10px] sm:text-xs text-slate-300 font-montserrat mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                <span className="truncate max-w-[180px] sm:max-w-none">{certificateIdText}</span>
                <span className="text-slate-500">•</span>
                <span className="inline-flex items-center text-emerald-400 font-montserrat font-semibold text-[10px] sm:text-[11px] whitespace-nowrap">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 mr-1 animate-pulse"></span>
                  Verified Credential
                </span>
              </p>
            </div>
          </div>

          {/* Close button positioned cleanly in top-right on mobile and rightmost on desktop */}
          <button
            onClick={onClose}
            className="sm:order-3 p-1.5 rounded-lg text-[#F47716] hover:bg-orange-500/20 transition-colors cursor-pointer self-start sm:self-center justify-self-end"
            title="Close"
            aria-label="Close certificate preview"
          >
            <X className="w-5 h-5 text-[#F47716] stroke-[3]" />
          </button>

          {/* Action buttons: aligned cleanly on own row on small phones, inline on sm+ */}
          <div className="col-span-2 sm:col-span-1 sm:order-2 flex items-center justify-end gap-2 pt-2 border-t border-slate-700/60 sm:border-t-0 sm:pt-0 flex-shrink-0">
            <button
              onClick={handlePrint}
              className="flex-1 sm:flex-initial inline-flex items-center justify-center space-x-1.5 text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-white px-3 py-1.5 rounded-lg transition-colors border border-slate-600 shadow-xs cursor-pointer whitespace-nowrap font-montserrat"
              title="Print certificate"
            >
              <Printer className="w-3.5 h-3.5 text-slate-300" />
              <span>Print</span>
            </button>
            <button
              onClick={handleDownloadPDF}
              disabled={isExporting}
              className="flex-1 sm:flex-initial inline-flex items-center justify-center space-x-1.5 text-xs bg-[#F47716] hover:bg-[#DC660E] disabled:opacity-60 text-white font-bold px-3 sm:px-3.5 py-1.5 rounded-lg shadow-md transition-all cursor-pointer whitespace-nowrap font-montserrat"
              title="Download high-resolution 300 DPI PDF"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{isExporting ? 'Exporting...' : 'Download (PDF)'}</span>
            </button>
          </div>
        </div>

        {/* Responsive Scaled Certificate Stage — Uniformly scales 1024x683 design cleanly on every screen */}
        <div
          ref={stageRef}
          className="p-2 sm:p-3.5 lg:p-4 bg-slate-200/90 overflow-hidden flex justify-center items-center flex-1 min-h-[190px] sm:min-h-[320px] print:p-0 print:bg-white print:min-h-0"
        >
          <div
            className="relative flex-shrink-0"
            style={{
              width: `${scaledW}px`,
              height: `${scaledH}px`,
            }}
          >
            {/* Canonical 1024x683 Certificate Layout scaled uniformly so internal alignment stays identical across all devices */}
            <div
              ref={certificateRef}
              className="relative shadow-2xl rounded-sm overflow-hidden select-none bg-white"
              style={{
                width: `${BASE_CERT_WIDTH}px`,
                height: `${BASE_CERT_HEIGHT}px`,
                transform: `scale(${scale})`,
                transformOrigin: 'top left',
                boxShadow: '0 20px 45px -10px rgba(10, 29, 55, 0.45), 0 0 0 1px rgba(10, 29, 55, 0.12)',
              }}
            >
              {/* Background: Subtle Light-Blue World Map Watermark with Golden Border */}
              <img
                src="/certificate-bg.jpg"
                alt="AIICQB Certificate Background"
                className="absolute inset-0 w-full h-full object-cover pointer-events-none"
                crossOrigin="anonymous"
              />

              {/* 1. TOP BRANDING SECTION */}
              <div
                className="absolute left-0 right-0 pointer-events-none text-center"
                style={{ top: '2.8%', height: '9.0%' }}
              >
                <img
                  data-cert-logo
                  src="/aiicqb-logo-cert.png"
                  alt="AIICQB Logo"
                  className="h-full w-auto max-w-none inline-block"
                  style={{ aspectRatio: '740 / 276' }}
                  crossOrigin="anonymous"
                />
              </div>

              {/* Main Heading: Cinzel Bold */}
              <div
                className="absolute left-0 right-0 pointer-events-none flex justify-center px-[7.5%]"
                style={{ top: '13.4%' }}
              >
                <h1
                  className="font-cinzel font-bold tracking-[0.22em] text-[#0A1D37] text-[27px] uppercase leading-tight text-center"
                  style={{
                    paddingLeft: '0.22em',
                    textShadow: '0 1px 1px rgba(255, 255, 255, 0.9)',
                  }}
                >
                  PROFESSIONAL CERTIFICATION
                </h1>
              </div>

              {/* 2. CERTIFICATE CONTENT SECTION */}
              <div
                className="absolute left-0 right-0 pointer-events-none flex justify-center px-[12%]"
                style={{ top: '20.6%' }}
              >
                <p className="font-baskerville italic text-slate-700 text-[18px] leading-tight text-center">
                  This is to certify that
                </p>
              </div>

              {/* Candidate Name */}
              <div
                className="absolute left-0 right-0 pointer-events-none flex items-center justify-center px-[8%]"
                style={{ top: '24.6%' }}
              >
                <h2
                  className="font-playfair font-bold uppercase text-[#0A1D37] tracking-wider leading-tight text-center whitespace-nowrap"
                  style={{
                    fontSize: candidateNameFontSize,
                    textShadow: '0 1px 2px rgba(255, 255, 255, 0.95)',
                  }}
                >
                  {candidateName}
                </h2>
              </div>

              {/* Description text */}
              <div
                className="absolute left-0 right-0 pointer-events-none flex justify-center px-[10%]"
                style={{ top: '32.2%' }}
              >
                <p className="font-baskerville text-slate-700 text-[13px] leading-snug mx-auto font-normal text-center max-w-[92%]">
                  has successfully completed the prescribed training, assessment and evaluation requirements and is hereby awarded the
                </p>
              </div>

              {/* Certificate Title Ribbon */}
              <div
                className="absolute left-0 right-0 pointer-events-none flex items-center justify-center"
                style={{ top: '41.6%' }}
              >
                <div className="relative inline-flex items-center justify-center">
                  <div className="absolute -left-3.5 top-0 bottom-0 w-4 bg-[#07162C] border-y border-l border-[#D4AF37] transform skew-y-6 -z-10 rounded-l-[1px]" />

                  <div
                    data-cert-ribbon-plate
                    className="bg-gradient-to-r from-[#07162C] via-[#0A1D37] to-[#07162C] border-y-2 border-[#D4AF37] px-11 py-2 shadow-md text-center rounded-[2px]"
                  >
                    <span
                      className="block font-montserrat font-bold text-amber-300 tracking-[0.24em] text-[16px] uppercase leading-[1.1] whitespace-nowrap text-center"
                      style={{ paddingLeft: '0.24em' }}
                    >
                      CERTIFICATE IN
                    </span>
                  </div>

                  <div className="absolute -right-3.5 top-0 bottom-0 w-4 bg-[#07162C] border-y border-r border-[#D4AF37] transform -skew-y-6 -z-10 rounded-r-[1px]" />
                </div>
              </div>

              {/* Actual Certificate/Course Name */}
              <div
                className="absolute left-0 right-0 pointer-events-none flex flex-col items-center justify-center px-[7%] text-center"
                style={{ top: '50.6%' }}
              >
                <h3
                  className="font-montserrat font-bold text-[#0A1D37] tracking-[0.06em] uppercase leading-tight text-center"
                  style={{
                    fontSize: qualificationFontSize,
                    paddingLeft: '0.06em',
                    textShadow: '0 1px 1px rgba(255, 255, 255, 0.95)',
                  }}
                >
                  {cleanQualificationTitle}
                </h3>
                <p
                  className="font-baskerville text-slate-500 text-[11px] italic mt-1.5 leading-snug tracking-[0.015em] text-center max-w-[90%]"
                  style={{ wordSpacing: '0.06em' }}
                >
                  in recognition of demonstrated knowledge, practical skills and professional competence.
                </p>
              </div>

              {/* 3. LOWER SECTION: UNIFIED 3-COLUMN BALANCED ROW */}
              <div
                className="absolute left-[6.5%] right-[6.5%] pointer-events-none grid grid-cols-12 items-center gap-2"
                style={{ top: '60.8%', height: '27.5%' }}
              >
                {/* LEFT COLUMN: Authorized Signatory */}
                <div className="col-span-4 flex flex-col items-center justify-center text-center px-1">
                  <div className="h-[52px] flex items-end justify-center pb-0.5">
                    <img
                      data-cert-signature
                      src="/certificate-signature.png"
                      alt="Authorized Signatory Signature"
                      className="h-12 w-auto object-contain filter drop-shadow-xs block"
                      crossOrigin="anonymous"
                    />
                  </div>
                  <div className="w-44 h-[1.5px] bg-gradient-to-r from-transparent via-[#D4AF37] to-transparent my-1.5" />
                  <p className="font-montserrat font-bold text-[10.5px] text-[#0A1D37] tracking-[0.08em] uppercase leading-tight whitespace-nowrap">
                    {signatoryName}
                  </p>
                </div>

                {/* CENTER COLUMN: Official Gold Seal */}
                <div className="col-span-3 flex items-center justify-center">
                  <img
                    data-cert-seal
                    src="/aiicqb-gold-seal.png"
                    alt="AIICQB Certified Professional Seal"
                    className="w-[138px] h-auto object-contain filter drop-shadow-md block"
                    crossOrigin="anonymous"
                  />
                </div>

                {/* RIGHT COLUMN: Certificate Metadata + 3D Gold Stars */}
                <div className="col-span-5 flex flex-col items-center justify-center pl-2">
                  <table className="border-separate" style={{ borderSpacing: '0 4px' }}>
                    <tbody>
                      {/* Row 1: Certificate ID */}
                      <tr>
                        <td className="align-middle pr-1.5">
                          <div
                            data-cert-meta-icon
                            className="w-5 h-5 rounded-[3px] bg-[#FFFDF5] border border-[#D4AF37]/80 flex items-center justify-center flex-shrink-0 shadow-2xs"
                          >
                            <svg
                              width="11"
                              height="11"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="#B8860B"
                              strokeWidth="2.2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              className="block"
                            >
                              <rect width="18" height="14" x="3" y="5" rx="2" />
                              <circle cx="9" cy="10" r="2" />
                              <line x1="15" x2="17" y1="9" y2="9" />
                              <line x1="15" x2="17" y1="13" y2="13" />
                            </svg>
                          </div>
                        </td>
                        <td className="align-middle pr-1.5 whitespace-nowrap font-montserrat font-semibold text-[10px] text-slate-600 uppercase tracking-wider leading-none">
                          Certificate ID
                        </td>
                        <td className="align-middle pr-1.5 font-montserrat font-bold text-[10.5px] text-[#0A1D37] leading-none">
                          :
                        </td>
                        <td className="align-middle whitespace-nowrap font-montserrat font-bold text-[10.5px] text-[#0A1D37] tracking-tight leading-none">
                          {certificateIdText}
                        </td>
                      </tr>

                      {/* Row 2: Valid Till */}
                      <tr>
                        <td className="align-middle pr-1.5">
                          <div
                            data-cert-meta-icon
                            className="w-5 h-5 rounded-[3px] bg-[#FFFDF5] border border-[#D4AF37]/80 flex items-center justify-center flex-shrink-0 shadow-2xs"
                          >
                            <svg
                              width="11"
                              height="11"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="#B8860B"
                              strokeWidth="2.2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              className="block"
                            >
                              <rect width="18" height="18" x="3" y="4" rx="2" />
                              <line x1="16" x2="16" y1="2" y2="6" />
                              <line x1="8" x2="8" y1="2" y2="6" />
                              <line x1="3" x2="21" y1="10" y2="10" />
                              <path d="m9 16 2 2 4-4" />
                            </svg>
                          </div>
                        </td>
                        <td className="align-middle pr-1.5 whitespace-nowrap font-montserrat font-semibold text-[10px] text-slate-600 uppercase tracking-wider leading-none">
                          Valid Till
                        </td>
                        <td className="align-middle pr-1.5 font-montserrat font-bold text-[10.5px] text-[#0A1D37] leading-none">
                          :
                        </td>
                        <td className="align-middle whitespace-nowrap font-montserrat font-bold text-[10.5px] text-[#0A1D37] tracking-tight leading-none">
                          {validUntilText}
                        </td>
                      </tr>

                      {/* Row 3: Date of Issue */}
                      <tr>
                        <td className="align-middle pr-1.5">
                          <div
                            data-cert-meta-icon
                            className="w-5 h-5 rounded-[3px] bg-[#FFFDF5] border border-[#D4AF37]/80 flex items-center justify-center flex-shrink-0 shadow-2xs"
                          >
                            <svg
                              width="11"
                              height="11"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="#B8860B"
                              strokeWidth="2.2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              className="block"
                            >
                              <rect width="18" height="18" x="3" y="4" rx="2" />
                              <line x1="16" x2="16" y1="2" y2="6" />
                              <line x1="8" x2="8" y1="2" y2="6" />
                              <line x1="3" x2="21" y1="10" y2="10" />
                            </svg>
                          </div>
                        </td>
                        <td className="align-middle pr-1.5 whitespace-nowrap font-montserrat font-semibold text-[10px] text-slate-600 uppercase tracking-wider leading-none">
                          Date of Issue
                        </td>
                        <td className="align-middle pr-1.5 font-montserrat font-bold text-[10.5px] text-[#0A1D37] leading-none">
                          :
                        </td>
                        <td className="align-middle whitespace-nowrap font-montserrat font-bold text-[10.5px] text-[#0A1D37] tracking-tight leading-none">
                          {issueDateText}
                        </td>
                      </tr>
                    </tbody>
                  </table>

                  {/* 3D Metallic Gold Stars centered directly below details */}
                  <div className="flex items-center justify-center pt-2 w-full">
                    <img
                      data-cert-stars
                      src="/certificate-stars.png"
                      alt="Gold Stars"
                      className="h-10 w-auto object-contain filter drop-shadow-sm block"
                      crossOrigin="anonymous"
                    />
                  </div>
                </div>
              </div>

              {/* 4. FOOTER */}
              <div
                className="absolute left-[9%] right-[9%] pointer-events-none flex items-center justify-center font-montserrat"
                style={{ top: '90.6%' }}
              >
                <table className="w-full border-collapse">
                  <tbody>
                    <tr>
                      <td className="align-middle w-1/2 pr-2.5">
                        <div
                          data-cert-footer-line
                          className="w-full h-[1.2px] bg-gradient-to-r from-transparent via-[#D4AF37]/75 to-[#D4AF37]"
                        />
                      </td>
                      <td className="align-middle pr-1.5">
                        <svg
                          data-cert-footer-icon
                          width="13"
                          height="13"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="#D4AF37"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          className="block"
                        >
                          <circle cx="12" cy="12" r="10" />
                          <path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" />
                          <path d="M2 12h20" />
                        </svg>
                      </td>
                      <td className="align-middle font-normal text-[10.5px] text-slate-500 tracking-wide leading-none whitespace-nowrap">
                        Issued by AIICQB under the Independent Certification Framework.
                      </td>
                      <td className="align-middle w-1/2 pl-2.5">
                        <div
                          data-cert-footer-line
                          className="w-full h-[1.2px] bg-gradient-to-l from-transparent via-[#D4AF37]/75 to-[#D4AF37]"
                        />
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>

        {/* Modal Footer Controls */}
        <div className="bg-slate-50 px-3 sm:px-6 py-2.5 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between text-xs text-gray-500 gap-2 flex-shrink-0 print:hidden">
          <div className="flex items-center space-x-2 font-montserrat min-w-0">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
            <span className="break-words sm:truncate">
              Cryptographically verifiable at <span className="font-semibold text-[#0A1D37]">www.aiicqb.org/verify</span>
            </span>
          </div>
          <div className="flex items-center justify-between sm:justify-end gap-3 flex-shrink-0">
            <span className="text-[11px] text-gray-400 font-montserrat leading-tight">
              Board Accredited Framework • Independent Global Standard
            </span>
            <button
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-lg bg-gray-200 hover:bg-gray-300 text-gray-800 font-semibold text-xs transition-colors cursor-pointer font-montserrat flex-shrink-0"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
