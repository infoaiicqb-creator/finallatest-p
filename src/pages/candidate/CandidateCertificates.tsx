import React, { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { api, getAuthToken } from '../../services/api';
import { Certificate } from '../../types';
import { CertificateModal } from '../../components/CertificateModal';
import { Award, Download, Share2, Eye, CheckCircle2, ChevronRight } from 'lucide-react';
import { useExamEnrollmentSync } from '../../hooks/useExamEnrollmentSync';
import {
  fetchCandidateCertificatesFromClientFirestore,
  fetchCandidateEnrollmentsFromClientFirestore,
} from '../../utils/firestoreEnrollmentSync';
import { normalizeLevelKey, canonicalLevelName, getLevelExamCode } from '../../utils/examLevels';
import { getPortalCache, setPortalCache, trackBackgroundSync } from '../../utils/portalDataCache';

export const CandidateCertificates: React.FC = () => {
  const { user, candidate, examEnrollments: authExamEnrollments, loading: authLoading } = useAuth();
  const fetchSeqRef = useRef(0);
  const cacheScope = user?.uid || user?.id || candidate?.candidateId || 'anon';
  const cachedCerts = getPortalCache<{ earned: Certificate[]; inProg: any[] }>(cacheScope, 'certificates');
  const initialCertSeed = React.useMemo(() => {
    if (cachedCerts && Array.isArray(cachedCerts.earned)) {
      return {
        earned: cachedCerts.earned,
        inProg: Array.isArray(cachedCerts.inProg) ? cachedCerts.inProg : [],
      };
    }
    const earned: Certificate[] = [];
    const inProg: any[] = [];
    for (const ee of Array.isArray(authExamEnrollments) ? authExamEnrollments : []) {
      if (!ee) continue;
      const pSt = String(ee.paymentStatus || '').toUpperCase();
      const eSt = String(ee.examStatus || '').toUpperCase();
      const lvlName = canonicalLevelName(ee.examLevel || ee.certificationLevel);
      if (eSt === 'COMPLETED' && (ee.result?.passed === true || Boolean(ee.result?.certificateNo))) {
        const certNo = ee.result?.certificateNo || `AIICQB-${getLevelExamCode(ee.certificationCode || 'ST', lvlName)}-${new Date().getFullYear()}`;
        earned.push({
          id: ee.result?.certificateId || certNo,
          certificateNo: certNo,
          candidateUid: ee.candidateUid || user?.uid,
          candidateId: ee.candidateId,
          candidateName: ee.candidateName || user?.fullName || 'Candidate',
          certificationId: ee.certificationId,
          certificationName: ee.examName || 'AIICQB Certification',
          certificationCode: ee.certificationCode || ee.examCode,
          credentialLevel: lvlName,
          certificationLevel: lvlName,
          grade: ee.result?.grade || 'Verified Pass',
          percentage: ee.result?.percentage,
          score: ee.result?.score ?? ee.result?.percentage,
          issueDate: ee.completedAt || ee.updatedAt || new Date().toISOString(),
          issueDateFormatted: ee.completedAt ? new Date(ee.completedAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Verified',
          validUntilFormatted: '3 Years Validity',
          status: 'Issued',
        } as any);
      } else if (
        (pSt === 'PAID' || pSt === 'SUCCESS') &&
        !ee.reEnrollRequired &&
        ee.attemptsRemaining !== 0 &&
        !['EXAM FAILED', 'EXAM_FAILED', 'FAILED_MAX_ATTEMPTS', 'EXHAUSTED'].includes(eSt)
      ) {
        inProg.push({
          id: ee.scheduleId || `sch_${ee.id}`,
          examId: ee.examId,
          certificationId: ee.certificationId,
          certificationCode: ee.certificationCode || ee.examCode,
          certificationName: ee.examName,
          examName: ee.examName,
          level: lvlName,
          examLevel: lvlName,
          certificationLevel: lvlName,
        });
      }
    }
    return { earned, inProg };
  }, []);
  const [certificates, setCertificates] = useState<Certificate[]>(initialCertSeed.earned);
  const [enrolledExams, setEnrolledExams] = useState<any[]>(initialCertSeed.inProg);
  const [loading, setLoading] = useState(() => !cachedCerts && initialCertSeed.earned.length === 0 && initialCertSeed.inProg.length === 0);
  const [selectedCert, setSelectedCert] = useState<Certificate | null>(null);
  const [activeTab, setActiveTab] = useState<'earned' | 'progress'>('earned');

  const candidateName = user?.fullName || candidate?.fullName || 'Candidate';
  const candidateId = user?.candidateId || candidate?.candidateId || '';

  useEffect(() => {
    if (authLoading || !(user || getAuthToken())) return;
    loadCertificates();
  }, [authLoading, user?.uid, user?.id, user?.candidateId]);

  useEffect(() => {
    const onPortalUpdate = () => loadCertificates();
    window.addEventListener('aicqb:exam-enrolled', onPortalUpdate);
    window.addEventListener('aicqb:exam-completed', onPortalUpdate);
    window.addEventListener('aicqb:certificate-earned', onPortalUpdate);
    return () => {
      window.removeEventListener('aicqb:exam-enrolled', onPortalUpdate);
      window.removeEventListener('aicqb:exam-completed', onPortalUpdate);
      window.removeEventListener('aicqb:certificate-earned', onPortalUpdate);
    };
  }, []);

  useExamEnrollmentSync(() => {
    if (!authLoading && (user || getAuthToken())) {
      loadCertificates();
    }
  }, authLoading ? undefined : (user?.uid || user?.id));

  const loadCertificates = async () => {
    if (authLoading || !(user || getAuthToken())) return;
    const seq = ++fetchSeqRef.current;
    try {
      const resolvedCid = candidate?.candidateId || user?.candidateId;
      const [resCert, resSched] = await trackBackgroundSync(
        Promise.all([
          api.getMyCertificates().catch(() => ({ success: false, certificates: [] })),
          api.getMySchedules().catch(() => ({ success: false, upcoming: [], completed: [], examEnrollments: [] })),
        ])
      );

      let fsCerts: any[] = [];
      let fsEe: any[] = [];
      if (!resCert?.success || !resSched?.success) {
        [fsCerts, fsEe] = await Promise.all([
          fetchCandidateCertificatesFromClientFirestore(user?.uid, user?.email, resolvedCid),
          fetchCandidateEnrollmentsFromClientFirestore(user?.uid, user?.email, resolvedCid),
        ]);
      }

      if (seq !== fetchSeqRef.current) return;

      const serverCerts = resCert?.success && Array.isArray(resCert.certificates) ? resCert.certificates : [];
      const schedCompleted = Array.isArray((resSched as any)?.completed) ? (resSched as any).completed : [];
      const schedEe = Array.isArray((resSched as any)?.examEnrollments) ? (resSched as any).examEnrollments : [];
      const mergedEe = [...schedEe, ...fsEe];

      const certMap = new Map<string, any>();
      const levelSet = new Set<string>();
      const addCertEntry = (c: any) => {
        if (!c) return;
        const st = String(c.status || 'Issued').toLowerCase();
        if (st === 'revoked' || st === 'rejected') return;
        const cKey = String(c.certificateNo || c.certificateNumber || c.id || '');
        const lvlKey = `${c.certificationId || c.certificationCode || ''}__${normalizeLevelKey(c.credentialLevel || c.certificationLevel || c.level || c.examLevel)}`;
        if (cKey) certMap.set(cKey, c);
        if (c.certificationId || c.certificationCode) levelSet.add(lvlKey);
      };

      for (const c of [...serverCerts, ...fsCerts]) addCertEntry(c);

      // Include completed & passed examEnrollments or completed schedules dynamically
      for (const ee of mergedEe) {
        const isCompletedPassed =
          String(ee?.examStatus || '').toUpperCase() === 'COMPLETED' &&
          (ee?.result?.passed === true || Boolean(ee?.result?.certificateNo));
        if (!isCompletedPassed) continue;
        const lvlName = canonicalLevelName(ee.examLevel || ee.certificationLevel);
        const lvlKey = `${ee.certificationId || ee.certificationCode || ''}__${normalizeLevelKey(lvlName)}`;
        if (levelSet.has(lvlKey)) continue;
        const certNo = ee.result?.certificateNo || `AIICQB-${getLevelExamCode(ee.certificationCode || 'ST', lvlName)}-${new Date().getFullYear()}`;
        addCertEntry({
          id: ee.result?.certificateId || certNo,
          certificateNo: certNo,
          candidateUid: ee.candidateUid || user?.uid,
          candidateId: resolvedCid || ee.candidateId,
          candidateName: ee.candidateName || candidateName,
          certificationId: ee.certificationId,
          certificationName: ee.examName || ee.certificationName || 'AIICQB Certification',
          certificationCode: ee.certificationCode || ee.examCode,
          credentialLevel: lvlName,
          certificationLevel: lvlName,
          grade: ee.result?.grade || 'Verified Pass',
          percentage: ee.result?.percentage,
          score: ee.result?.score ?? ee.result?.percentage,
          issueDate: ee.completedAt || ee.updatedAt || new Date().toISOString(),
          issueDateFormatted: ee.completedAt ? new Date(ee.completedAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Verified',
          validUntilFormatted: '3 Years Validity',
          status: 'Issued',
        });
      }

      for (const comp of schedCompleted) {
        const isPassedComp = comp?.passed === true || Boolean(comp?.certificateNo);
        if (!isPassedComp) continue;
        const lvlName = canonicalLevelName(comp.level || comp.examLevel || comp.certificationLevel || comp.credentialLevel);
        const lvlKey = `${comp.certificationId || comp.certificationCode || ''}__${normalizeLevelKey(lvlName)}`;
        if (levelSet.has(lvlKey)) continue;
        const certNo = comp.certificateNo || `AIICQB-${getLevelExamCode(comp.certificationCode || 'ST', lvlName)}-${new Date().getFullYear()}`;
        addCertEntry({
          id: comp.certificateId || certNo,
          certificateNo: certNo,
          candidateUid: comp.candidateUid || user?.uid,
          candidateId: resolvedCid || comp.candidateId,
          candidateName: comp.candidateName || candidateName,
          certificationId: comp.certificationId,
          certificationName: comp.certificationName || comp.examName || 'AIICQB Certification',
          certificationCode: comp.certificationCode || comp.examCode,
          credentialLevel: lvlName,
          certificationLevel: lvlName,
          grade: comp.grade || 'Verified Pass',
          percentage: comp.percentage,
          score: comp.score ?? comp.percentage,
          issueDate: comp.completedAt || comp.scheduledDate || new Date().toISOString(),
          issueDateFormatted: comp.scheduledDateFormatted || 'Verified',
          validUntilFormatted: '3 Years Validity',
          status: 'Issued',
        });
      }

      const finalCerts = Array.from(certMap.values());
      if (resCert?.success || resSched?.success || finalCerts.length > 0) {
        setCertificates(finalCerts);
      }

      const rawUpcoming = resSched?.success && Array.isArray(resSched.upcoming) ? [...resSched.upcoming] : [];
      const freshUpcoming = rawUpcoming.filter(
        (u: any) =>
          !u?.reEnrollRequired &&
          u?.attemptsRemaining !== 0 &&
          !['EXAM FAILED', 'EXAM_FAILED', 'FAILED_MAX_ATTEMPTS', 'EXHAUSTED'].includes(String(u?.examStatus || '').toUpperCase())
      );
      const upSeen = new Set(
        freshUpcoming.map((u: any) => `${u.certificationId || u.certificationCode}__${normalizeLevelKey(u.level || u.examLevel || u.certificationLevel)}`)
      );
      for (const ee of mergedEe) {
        const paySt = String(ee?.paymentStatus || '').toUpperCase();
        const enrSt = String(ee?.enrollmentStatus || '').toUpperCase();
        const exSt = String(ee?.examStatus || '').toUpperCase();
        if (
          exSt === 'COMPLETED' ||
          exSt === 'PASSED' ||
          ee?.reEnrollRequired === true ||
          ee?.attemptsRemaining === 0 ||
          ['FAILED', 'EXAM FAILED', 'EXAM_FAILED', 'FAILED_MAX_ATTEMPTS', 'EXHAUSTED', 'PAYMENT_FAILED', 'UNPAID', 'PENDING', 'PAYMENT_PENDING', 'CANCELLED', 'REFUNDED', 'REVOKED'].includes(exSt) ||
          ['FAILED', 'EXAM FAILED', 'EXAM_FAILED', 'FAILED_MAX_ATTEMPTS', 'PAYMENT_FAILED', 'UNPAID', 'PENDING', 'PAYMENT_PENDING', 'CANCELLED', 'REFUNDED', 'REVOKED'].includes(paySt)
        ) {
          continue;
        }
        if (paySt !== 'PAID' && !['ACTIVE', 'ENROLLED', 'RE-ENROLLED', 'RE_ENROLLED'].includes(enrSt)) continue;
        const lvlName = canonicalLevelName(ee.examLevel || ee.certificationLevel);
        const key = `${ee.certificationId || ee.certificationCode}__${normalizeLevelKey(lvlName)}`;
        if (!upSeen.has(key) && !levelSet.has(key)) {
          upSeen.add(key);
          freshUpcoming.push({
            id: ee.scheduleId || `sch_${ee.id}`,
            certificationId: ee.certificationId,
            certificationName: ee.examName,
            examName: ee.examName,
            certificationCode: ee.certificationCode,
            level: lvlName,
            mode: 'Online Proctored',
          });
        }
      }

      if (resSched?.success || freshUpcoming.length > 0) {
        setEnrolledExams(freshUpcoming);
      }
      if (resCert?.success || resSched?.success || finalCerts.length > 0 || freshUpcoming.length > 0) {
        setPortalCache(cacheScope, 'certificates', {
          earned: (resCert?.success || resSched?.success || finalCerts.length > 0) ? finalCerts : certificates,
          inProg: (resSched?.success || freshUpcoming.length > 0) ? freshUpcoming : enrolledExams,
        });
      }
    } catch (err) {
      console.error('Failed to load certificates:', err);
    } finally {
      if (seq === fetchSeqRef.current) setLoading(false);
    }
  };

  // Only show verified active certificates earned after completing/passing the exam
  const displayCertificates = certificates.map((c) => ({
    ...c,
    candidateName: user?.fullName || candidate?.fullName || c.candidateName || candidateName,
    candidateId: user?.candidateId || candidate?.candidateId || c.candidateId || candidateId,
    grade: c.grade || '',
  }));

  const handleShare = (cert: any) => {
    const url = cert.verificationUrl || `${window.location.origin}/verify?id=${cert.certificateNo}`;
    navigator.clipboard.writeText(url);
    alert('Public verification URL copied to clipboard:\n' + url);
  };

  return (
    <div className="space-y-6">
      {/* Header matching Image 2 #6 */}
      <div>
        <h1 className="text-xl sm:text-2xl font-black text-[#10264B]">My Certificates</h1>
        <p className="text-xs text-gray-500 mt-0.5">
          View, download and share your earned certificates.
        </p>
      </div>

      {/* Tabs matching Image 2 #6 */}
      <div className="flex items-center gap-2 border-b border-gray-200 pb-3 overflow-x-auto no-scrollbar flex-nowrap whitespace-nowrap">
        <button
          onClick={() => setActiveTab('earned')}
          className={`flex-shrink-0 px-4 py-2 rounded-xl sm:rounded-lg text-xs font-bold transition-all ${activeTab === 'earned'
            ? 'bg-[#F47716] text-white shadow-sm'
            : 'bg-white border border-gray-200 text-gray-600 hover:bg-gray-50'
            }`}
        >
          Earned Certificates ({displayCertificates.length})
        </button>
        <button
          onClick={() => setActiveTab('progress')}
          className={`flex-shrink-0 px-4 py-2 rounded-xl sm:rounded-lg text-xs font-bold transition-all cursor-pointer ${activeTab === 'progress'
            ? 'bg-[#F47716] text-white shadow-sm'
            : 'bg-white border border-gray-200 text-gray-600 hover:bg-gray-50'
            }`}
        >
          Enrolled / In Progress ({enrolledExams.length})
        </button>
      </div>

      {/* Certificates Grid: Only shown after exam */}
      {activeTab === 'earned' && (
        <>
          {displayCertificates.length > 0 ? (
            <div className="space-y-4">
              {displayCertificates.map((cert) => (
                <div
                  key={cert.id}
                  className="bg-white rounded-2xl border border-gray-200 p-4 sm:p-6 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4 sm:gap-6 hover:shadow-md transition-shadow"
                >
                  <div className="flex flex-col sm:flex-row items-start sm:items-center space-y-3 sm:space-y-0 sm:space-x-5">
                    {/* Certificate Thumbnail using Master Certificate */}
                    <div
                      onClick={() => setSelectedCert(cert)}
                      className="w-full sm:w-36 h-36 sm:h-24 rounded-xl sm:rounded-lg overflow-hidden border border-[#D4AF37] shadow-sm cursor-pointer hover:shadow-md transition-all relative flex-shrink-0 group"
                      title="Click to view full certificate"
                    >
                      <img
                        src="/certificate-master.jpg"
                        alt="Certificate Preview"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                      />
                      <div className="absolute inset-0 bg-[#0A1D37]/30 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                        <span className="text-[10px] font-bold text-white bg-black/60 px-2 py-1 rounded backdrop-blur-xs">
                          View
                        </span>
                      </div>
                    </div>

                    {/* Details */}
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-bold text-[#10264B]">{cert.certificationName}</h3>
                        {(cert.credentialLevel || cert.certificationLevel) && (
                          <span className="px-2 py-0.5 bg-[#10264B] text-white text-[10px] font-bold rounded-full">
                            {cert.credentialLevel || cert.certificationLevel}
                          </span>
                        )}
                      </div>
                      <div className="space-y-0.5 text-xs text-gray-600">
                        <p>
                          <span className="text-gray-400">Certificate ID: </span>
                          <span className="font-mono font-bold text-[#10264B]">{cert.certificateNo}</span>
                        </p>
                        <p className="flex flex-wrap items-center gap-1.5">
                          <span className="text-gray-400">Issued: </span>
                          <span className="font-medium text-gray-700">{cert.issueDateFormatted || cert.issueDate}</span>
                          <span className="text-gray-300">•</span>
                          <span className="text-gray-400">Valid: </span>
                          <span className="font-medium text-gray-700">{cert.validUntilFormatted || cert.validUntil}</span>
                        </p>
                      </div>
                      <span className="inline-flex items-center text-[10px] font-bold text-green-700 bg-green-50 px-2.5 py-0.5 rounded-full border border-green-200">
                        <CheckCircle2 className="w-3 h-3 mr-1 text-green-600" />
                        Verified Active
                      </span>
                    </div>
                  </div>

                  {/* Action Buttons */}
                  <div className="grid grid-cols-1 sm:flex sm:flex-nowrap items-center gap-2 pt-3 md:pt-0 border-t md:border-t-0 border-gray-100 w-full md:w-auto">
                    <button
                      onClick={() => setSelectedCert(cert)}
                      className="w-full sm:w-auto px-3.5 py-2.5 sm:py-2 bg-slate-100 hover:bg-slate-200 text-[#10264B] text-xs font-semibold rounded-xl sm:rounded-lg transition-colors flex items-center justify-center space-x-1.5 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>View Certificate</span>
                    </button>
                    <button
                      onClick={() => setSelectedCert(cert)}
                      className="w-full sm:w-auto px-3.5 py-2.5 sm:py-2 bg-[#10264B] hover:bg-[#1E3A6E] text-white text-xs font-semibold rounded-xl sm:rounded-lg shadow-sm transition-colors flex items-center justify-center space-x-1.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download (PDF)</span>
                    </button>
                    <button
                      onClick={() => handleShare(cert)}
                      className="w-full sm:w-auto px-3.5 py-2.5 sm:py-2 border border-gray-300 hover:bg-gray-50 text-gray-700 text-xs font-semibold rounded-xl sm:rounded-lg transition-colors flex items-center justify-center space-x-1.5 cursor-pointer"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      <span>Share Link</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-gray-200 p-8 sm:p-10 text-center space-y-4 shadow-sm">
              <div className="w-16 h-16 rounded-full bg-orange-50 text-[#F47716] flex items-center justify-center mx-auto ring-8 ring-orange-50/50">
                <Award className="w-8 h-8" />
              </div>
              <div className="max-w-md mx-auto space-y-1">
                <h3 className="text-base font-bold text-[#10264B]">No Certificates Earned Yet</h3>
                <p className="text-xs text-gray-500 leading-relaxed">
                  Your official AIICQB International Certificate with unique QR verification and awarded Grade is issued automatically after completing and passing your proctored certification exam.
                </p>
              </div>
              <div className="pt-2">
                <Link
                  to="/portal/exams"
                  className="inline-flex items-center space-x-2 px-5 py-2.5 bg-[#F47716] hover:bg-[#DC660E] text-white text-xs font-bold rounded-xl shadow-md transition-all cursor-pointer"
                >
                  <span>Go to Scheduled Exams</span>
                  <ChevronRight className="w-4 h-4" />
                </Link>
              </div>
            </div>
          )}
        </>
      )}

      {/* Enrolled / In Progress Tab */}
      {activeTab === 'progress' && (
        <div className="space-y-4">
          {enrolledExams.length > 0 ? (
            enrolledExams.map((exam) => (
              <div
                key={exam.id}
                className="bg-white rounded-2xl border border-gray-200 p-4 sm:p-6 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4 sm:gap-6 hover:shadow-md transition-shadow"
              >
                <div className="flex flex-col sm:flex-row items-start sm:items-center space-y-3 sm:space-y-0 sm:space-x-5">
                  {/* Watermark certificate preview icon */}
                  <div className="w-full sm:w-32 h-24 bg-gradient-to-br from-slate-50 to-orange-50/30 border-2 border-dashed border-[#F47716]/40 rounded-xl sm:rounded-lg p-2.5 flex flex-col justify-between shadow-xs flex-shrink-0 relative overflow-hidden">
                    <div className="flex justify-between items-center text-[7px] text-[#10264B] font-bold uppercase">
                      <span>AIICQB</span>
                      <span>ENROLLED</span>
                    </div>
                    <div className="text-center">
                      <p className="text-[9px] font-bold text-[#10264B] leading-tight truncate">{exam.examName || exam.certificationName}</p>
                      <p className="text-[8px] text-[#F47716] font-mono">{exam.certificationCode}</p>
                    </div>
                    <div className="text-center text-[7px] text-gray-400 border-t border-gray-200 pt-0.5 font-semibold">
                      Exam Pending (50% Pass)
                    </div>
                  </div>

                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                      <span className="px-2.5 py-0.5 bg-blue-50 text-[#10264B] font-bold text-[10px] rounded-full border border-blue-200">
                        Enrolled Certificate
                      </span>
                      <span className="px-2.5 py-0.5 bg-orange-50 text-[#F47716] font-bold text-[10px] rounded-full border border-orange-200">
                        Exam Ready in My Exams
                      </span>
                    </div>
                    <h3 className="text-base font-bold text-[#10264B]">{exam.examName || exam.certificationName}</h3>
                    <p className="text-xs text-gray-600">
                      Scheduled Date: <span className="font-semibold text-gray-800">{exam.scheduledDateDay} {exam.scheduledDateMonth || exam.scheduledDate}</span> • Mode: <span className="font-semibold text-gray-800">{exam.mode || 'Online Proctored'}</span>
                    </p>
                    <p className="text-[11px] text-gray-500">
                      Complete and pass this proctored examination (minimum 50%) to automatically generate your official international QR-verifiable certificate.
                    </p>
                  </div>
                </div>

                <div className="flex items-center pt-3 md:pt-0 border-t md:border-t-0 border-gray-100 flex-shrink-0 w-full md:w-auto">
                  <Link
                    to="/portal/exams"
                    className="w-full md:w-auto px-5 py-2.5 bg-[#F47716] hover:bg-[#DC660E] text-white text-xs font-bold rounded-xl shadow-md transition-all flex items-center justify-center space-x-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <span>Take Exam in My Exams</span>
                    <ChevronRight className="w-4 h-4" />
                  </Link>
                </div>
              </div>
            ))
          ) : (
            <div className="bg-white rounded-2xl border border-gray-200 p-10 text-center space-y-4 shadow-sm">
              <div className="w-16 h-16 rounded-full bg-orange-50 text-[#F47716] flex items-center justify-center mx-auto ring-8 ring-orange-50/50">
                <Award className="w-8 h-8" />
              </div>
              <div className="max-w-md mx-auto space-y-1">
                <h3 className="text-base font-bold text-[#10264B]">No Enrolled Certificates In Progress</h3>
                <p className="text-xs text-gray-500 leading-relaxed">
                  Browse our international certification catalog to enroll in programs and start taking proctored examinations.
                </p>
              </div>
              <div className="pt-2">
                <Link
                  to="/portal/certifications"
                  className="inline-flex items-center space-x-2 px-5 py-2.5 bg-[#10264B] hover:bg-[#1E3A6E] text-white text-xs font-bold rounded-xl shadow-md transition-all cursor-pointer"
                >
                  <span>Browse Certifications</span>
                  <ChevronRight className="w-4 h-4 text-[#F47716]" />
                </Link>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Official Certificate Modal */}
      {selectedCert && (
        <CertificateModal certificate={selectedCert} onClose={() => setSelectedCert(null)} />
      )}
    </div>
  );
};

