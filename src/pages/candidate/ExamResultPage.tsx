import React, { useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  User,
  IdCard,
  BookOpen,
  Award,
  Calendar,
  HelpCircle,
  CheckCircle2,
  XCircle,
  MinusCircle,
  Star,
  Trophy,
  BarChart2,
  Target,
  Download,
  CreditCard,
  AlertCircle,
  Loader2,
  Globe,
  ShieldAlert,
  RefreshCw,
} from 'lucide-react';
import { api } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { ExamPostFlowShell } from '../../components/ExamPostFlowShell';
import { CertificateModal } from '../../components/CertificateModal';
import { RazorpayModal } from '../../components/RazorpayModal';
import { normalizeLevelKey } from '../../utils/examLevels';
import { getPortalCache, setPortalCache, trackBackgroundSync, invalidatePortalCache } from '../../utils/portalDataCache';

export interface FormattedExamResult {
  attemptId: string;
  scheduleId?: string | null;
  candidateName: string;
  candidateId: string;
  examName: string;
  certificationId?: string | null;
  certificationName?: string;
  certificationCode?: string;
  certificationLevel: string;
  certificationLevelLabel?: string;
  examDate: string;
  totalQuestions: number;
  correctAnswers: number;
  incorrectAnswers: number;
  unansweredQuestions: number;
  totalMarks: number;
  marksObtained: number;
  percentage: number;
  passingPercentage: number;
  passed: boolean;
  finalStatus: 'PASS' | 'FAIL';
  examStatus: string;
  certificateAllowed: boolean;
  certificate?: any | null;
  certificateNo?: string | null;
  reEnrollRequired?: boolean;
  attemptsCompleted?: number;
  totalAttemptsAllowed?: number;
  attemptsRemaining?: number;
  autoSubmitted?: boolean;
}

function formatExamResultDate(isoStr: string): string {
  try {
    const dt = new Date(isoStr);
    if (Number.isNaN(dt.getTime())) return isoStr;
    const datePart = dt.toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
    const timePart = dt.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
    return `${datePart}, ${timePart}`;
  } catch {
    return isoStr;
  }
}

export const ExamResultPage: React.FC = () => {
  const { attemptId } = useParams<{ attemptId: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { user, candidate } = useAuth();
  const cacheScope = user?.uid || (user as any)?.id || candidate?.candidateId || 'anon';
  const resultCacheKey = attemptId ? `exam_result_${String(attemptId).trim()}` : '';
  const cachedResult = resultCacheKey ? getPortalCache<FormattedExamResult>(cacheScope, resultCacheKey) : null;

  const navState = (location.state as { unlockedResult?: FormattedExamResult } | null) || {};
  const [result, setResult] = useState<FormattedExamResult | null>(navState?.unlockedResult || cachedResult || null);
  const [loading, setLoading] = useState<boolean>(!(navState?.unlockedResult || cachedResult));
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedCert, setSelectedCert] = useState<any | null>(null);
  const [reEnrollModalData, setReEnrollModalData] = useState<any | null>(null);
  const [reEnrollLoading, setReEnrollLoading] = useState(false);

  useEffect(() => {
    let active = true;
    const targetAttemptId = String(attemptId || '').trim();
    if (!targetAttemptId) {
      navigate('/portal/exams', { replace: true });
      return;
    }

    (async () => {
      try {
        // Always perform fresh server-side result & feedback-gate validation
        const res = await trackBackgroundSync(api.getExamAttemptResult(targetAttemptId));
        if (!active) return;
        if (res?.result) {
          setResult(res.result);
          setErrorMsg(null);
          if (resultCacheKey) {
            setPortalCache(cacheScope, resultCacheKey, res.result);
          }
          invalidatePortalCache(cacheScope, [
            'dashboard',
            'exams',
            'my_certifications',
            'certificates',
            'verify_my_certs',
          ]);
          if (res.result.certificate) {
            window.dispatchEvent(
              new CustomEvent('aicqb:exam-completed', {
                detail: {
                  certificate: res.result.certificate,
                  results: res.result,
                },
              })
            );
          }
        } else {
          setErrorMsg('Examination result unavailable.');
        }
      } catch (err: any) {
        if (!active) return;
        const errData = err?.data || err;
        if (errData?.feedbackRequired || err?.status === 403 && String(err?.message || '').toLowerCase().includes('feedback')) {
          navigate(`/portal/exams/${encodeURIComponent(targetAttemptId)}/feedback`, { replace: true });
          return;
        }
        setErrorMsg(err?.message || 'Unable to load examination result.');
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [attemptId, navigate]);

  const handleDownloadResult = () => {
    if (!result) return;
    const statusWord = result.passed ? 'PASS' : 'FAIL';
    const htmlContent = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>AIICQB Exam Result - ${result.candidateName}</title>
  <style>
    body { font-family: 'Segoe UI', Arial, sans-serif; padding: 32px; color: #0f172a; background: #fff; }
    .card { max-width: 760px; margin: 0 auto; border: 1px solid #cbd5e1; border-radius: 14px; overflow: hidden; }
    .banner { background: #0B2C66; color: #fff; padding: 22px 28px; display: flex; justify-content: space-between; align-items: center; }
    .banner h1 { margin: 0; font-size: 24px; }
    .status { font-size: 22px; font-weight: 800; padding: 8px 18px; border-radius: 999px; background: ${result.passed ? '#16A34A' : '#DC2626'}; color: #fff; }
    table { width: 100%; border-collapse: collapse; }
    td { padding: 11px 18px; border-bottom: 1px solid #e2e8f0; font-size: 14px; }
    td:first-child { font-weight: 700; color: #10264B; width: 44%; background: #f8fafc; }
    .footer { text-align: center; padding: 16px; font-size: 12px; color: #475569; background: #f8fafc; }
  </style>
</head>
<body>
  <div class="card">
    <div class="banner">
      <div>
        <h1>AIICQB Official Exam Result</h1>
        <div style="font-size:13px;opacity:0.9;margin-top:4px;">AI International Certification &amp; Qualification Board</div>
      </div>
      <div class="status">${statusWord}</div>
    </div>
    <table>
      <tr><td>Candidate Name</td><td>${result.candidateName}</td></tr>
      <tr><td>Candidate ID</td><td>${result.candidateId || '—'}</td></tr>
      <tr><td>Exam Name</td><td>${result.examName}</td></tr>
      <tr><td>Certification Level</td><td>${result.certificationLevelLabel || result.certificationLevel}</td></tr>
      <tr><td>Exam Date</td><td>${formatExamResultDate(result.examDate)}</td></tr>
      <tr><td>Total Questions</td><td>${result.totalQuestions}</td></tr>
      <tr><td>Correct Answers</td><td>${result.correctAnswers}</td></tr>
      <tr><td>Incorrect Answers</td><td>${result.incorrectAnswers}</td></tr>
      <tr><td>Unanswered Questions</td><td>${result.unansweredQuestions}</td></tr>
      <tr><td>Total Marks</td><td>${result.totalMarks}</td></tr>
      <tr><td>Marks Obtained</td><td>${result.marksObtained}</td></tr>
      <tr><td>Percentage</td><td>${Number(result.percentage || 0).toFixed(2)}%</td></tr>
      <tr><td>Passing Percentage</td><td>${result.passingPercentage}%</td></tr>
      <tr><td>Final Status</td><td><strong>${statusWord}</strong></td></tr>
    </table>
    <div class="footer">Keep Learning. Keep Growing with AIICQB • Attempt ID: ${result.attemptId}</div>
  </div>
  <script>window.onload = function () { window.print(); };</script>
</body>
</html>`;

    const win = window.open('', '_blank', 'width=860,height=740');
    if (win) {
      win.document.open();
      win.document.write(htmlContent);
      win.document.close();
    } else {
      window.print();
    }
  };

  const handleViewCertificate = () => {
    if (!result?.passed) return;
    if (result.certificate) {
      setSelectedCert({
        ...result.certificate,
        candidateName: result.candidateName || result.certificate.candidateName,
        candidateId: result.candidateId || result.certificate.candidateId,
      });
    } else {
      navigate('/portal/certificates');
    }
  };

  const handleOpenReEnrollPayment = async () => {
    if (!result || reEnrollLoading) return;
    try {
      setReEnrollLoading(true);
      const certId = result.certificationId || '';
      const certCode = result.certificationCode || '';
      const lvl = result.certificationLevel || 'Professional Level';
      let certInfo: any = null;
      if (certId) {
        const res = await api.getCertificationById(certId).catch(() => null);
        certInfo = res?.certification || res;
      }
      if (!certInfo) {
        const listRes = await api.getCertifications().catch(() => null);
        const all = Array.isArray(listRes?.certifications) ? listRes.certifications : [];
        certInfo = all.find((c: any) => c.id === certId || c.code === certCode) || all[0];
      }
      const matchedLevelCfg = Array.isArray(certInfo?.examLevels)
        ? certInfo.examLevels.find((l: any) => normalizeLevelKey(l.levelName) === normalizeLevelKey(lvl))
        : null;
      setReEnrollModalData({
        certificationId: certInfo?.id || certId,
        certificationName: result.certificationName || result.examName || certInfo?.name || 'AIICQB Certification',
        certificationCode: certCode || certInfo?.code || '',
        certificationLevel: lvl,
        amount: Number(matchedLevelCfg?.examFee ?? certInfo?.examFee ?? certInfo?.examFeeINR ?? 1),
        amountUSD: Number(matchedLevelCfg?.examFeeUSD ?? certInfo?.examFeeUSD ?? 1),
        examDuration: Number(matchedLevelCfg?.examDuration || certInfo?.duration || 90),
      });
    } finally {
      setReEnrollLoading(false);
    }
  };

  const metricRows = result
    ? [
        { label: 'Candidate Name', value: result.candidateName, icon: User, iconColor: 'text-[#0B2C66]' },
        { label: 'Candidate ID', value: result.candidateId || '—', icon: IdCard, iconColor: 'text-[#0B2C66]' },
        { label: 'Exam Name', value: result.examName, icon: BookOpen, iconColor: 'text-[#0B2C66]' },
        {
          label: 'Certification Level',
          value: result.certificationLevelLabel || result.certificationLevel,
          icon: Award,
          iconColor: 'text-[#0B2C66]',
        },
        { label: 'Exam Date', value: formatExamResultDate(result.examDate), icon: Calendar, iconColor: 'text-[#0B2C66]' },
        { label: 'Total Questions', value: String(result.totalQuestions), icon: HelpCircle, iconColor: 'text-[#0B2C66]' },
        { label: 'Correct Answers', value: String(result.correctAnswers), icon: CheckCircle2, iconColor: 'text-emerald-600' },
        { label: 'Incorrect Answers', value: String(result.incorrectAnswers), icon: XCircle, iconColor: 'text-rose-600' },
        { label: 'Unanswered Questions', value: String(result.unansweredQuestions), icon: MinusCircle, iconColor: 'text-slate-500' },
        { label: 'Total Marks', value: String(result.totalMarks), icon: Star, iconColor: 'text-amber-500 fill-amber-400' },
        { label: 'Marks Obtained', value: String(result.marksObtained), icon: Trophy, iconColor: 'text-amber-500' },
        { label: 'Percentage', value: `${Number(result.percentage || 0).toFixed(2)}%`, icon: BarChart2, iconColor: 'text-[#0B2C66]' },
        { label: 'Passing Percentage', value: `${result.passingPercentage}%`, icon: Target, iconColor: 'text-rose-500' },
      ]
    : [];

  return (
    <ExamPostFlowShell candidateName={result?.candidateName || user?.fullName}>
      <div className="w-full max-w-[940px] mx-auto bg-white rounded-2xl border border-slate-200/90 shadow-[0_18px_50px_rgba(11,44,102,0.10)] p-3 sm:p-4">
        {/* Top Royal Blue Trophy Banner */}
        <div className="relative overflow-hidden rounded-xl bg-gradient-to-r from-[#09275C] via-[#0D387F] to-[#124596] px-5 sm:px-8 py-5 sm:py-6 text-white flex items-center justify-between gap-4">
          <div className="flex items-center gap-4 sm:gap-5 relative z-10 min-w-0">
            <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-white/10 border border-amber-300/35 flex items-center justify-center flex-shrink-0 shadow-inner">
              <Trophy className="w-8 h-8 sm:w-10 sm:h-10 text-amber-300 drop-shadow" />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl md:text-[28px] font-extrabold tracking-tight leading-tight">
                Exam Result
              </h1>
              <p className="text-xs sm:text-sm text-blue-100/95 mt-0.5 font-medium">
                {result?.passed === false
                  ? 'Here is your official examination performance summary'
                  : 'Congratulations! Here is your performance summary'}
              </p>
            </div>
          </div>

          <Globe
            aria-hidden="true"
            className="hidden sm:block w-28 h-28 text-blue-300/15 -mr-4 -my-6 flex-shrink-0"
          />
        </div>

        {loading && !result && !errorMsg ? null : errorMsg || !result ? (
          <div className="p-8 text-center space-y-4">
            <AlertCircle className="w-10 h-10 text-rose-500 mx-auto" />
            <p className="text-sm sm:text-base font-bold text-[#10264B]">
              {errorMsg || 'Examination result could not be found.'}
            </p>
            <button
              type="button"
              onClick={() => navigate('/portal/exams', { replace: true })}
              className="px-5 py-2.5 rounded-lg bg-[#0B2C66] text-white text-xs sm:text-sm font-bold cursor-pointer"
            >
              Return to My Exams
            </button>
          </div>
        ) : (
          <div className="px-1 sm:px-3 pt-5 pb-2 space-y-5">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
              {/* Left Column: 13 Performance Metric Rows */}
              <div className="lg:col-span-6 rounded-xl border border-slate-200 overflow-hidden bg-white shadow-xs">
                <div className="divide-y divide-slate-200/80">
                  {metricRows.map((row, idx) => {
                    const IconComp = row.icon;
                    return (
                      <div
                        key={row.label}
                        className={`grid grid-cols-12 items-center px-3.5 sm:px-4 py-2.5 text-xs sm:text-[13.5px] ${
                          idx % 2 === 1 ? 'bg-slate-50/75' : 'bg-white'
                        }`}
                      >
                        <div className="col-span-6 flex items-center gap-2.5 font-semibold text-[#10264B] pr-2">
                          <IconComp className={`w-4 h-4 flex-shrink-0 ${row.iconColor}`} />
                          <span className="truncate">{row.label}</span>
                        </div>
                        <div className="col-span-6 font-bold text-slate-900 break-words text-left pl-2 border-l border-slate-200/70">
                          {row.value}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Right Column: PASS / FAIL Status Box + Bottom Action Buttons */}
              <div className="lg:col-span-6 flex flex-col justify-between gap-4">
                {result.passed ? (
                  <div className="flex-1 rounded-xl border border-emerald-200 bg-[#F0FDF4] p-5 sm:p-6 flex flex-col items-center justify-center text-center space-y-4">
                    <div className="flex items-center justify-center gap-4">
                      <div className="w-16 h-16 sm:w-[72px] sm:h-[72px] rounded-full bg-[#16A34A] flex items-center justify-center shadow-md flex-shrink-0">
                        <CheckCircle2 className="w-10 h-10 text-white stroke-[2.75]" />
                      </div>
                      <div className="text-left">
                        <div className="text-3xl sm:text-4xl font-black tracking-wide text-[#15803D] leading-none">
                          PASS
                        </div>
                        <div className="text-lg sm:text-xl font-extrabold text-[#10264B] mt-1">
                          Congratulations!
                        </div>
                      </div>
                    </div>

                    <p className="text-sm font-semibold text-slate-700">
                      You have successfully passed the exam.
                    </p>

                    <div className="w-full rounded-xl bg-[#E3F9EB] border border-emerald-200 py-3.5 px-4">
                      <div className="text-2xl sm:text-[30px] font-black text-[#15803D] leading-tight">
                        {Number(result.percentage || 0).toFixed(2)}%
                      </div>
                      <div className="text-xs sm:text-sm font-bold text-[#10264B] mt-0.5">
                        ({result.marksObtained} / {result.totalMarks} Marks)
                      </div>
                    </div>

                    <div className="w-full rounded-xl bg-[#E3F9EB] border border-emerald-200 px-4 py-3 flex items-center gap-3.5 text-left">
                      <div className="w-11 h-11 rounded-full bg-white border border-emerald-200 flex items-center justify-center flex-shrink-0 shadow-xs">
                        <Award className="w-6 h-6 text-[#0B2C66]" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs sm:text-sm font-extrabold text-[#15803D]">
                          You are eligible for Certificate
                        </div>
                        <div className="text-[11px] sm:text-xs text-slate-600 font-medium mt-0.5">
                          {result.certificateNo
                            ? `Official Certificate ID: ${result.certificateNo}`
                            : 'Your certificate will be available shortly in your dashboard.'}
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex-1 rounded-xl border border-rose-200 bg-rose-50/75 p-5 sm:p-6 flex flex-col items-center justify-center text-center space-y-4">
                    <div className="flex items-center justify-center gap-4">
                      <div className="w-16 h-16 sm:w-[72px] sm:h-[72px] rounded-full bg-[#DC2626] flex items-center justify-center shadow-md flex-shrink-0">
                        <XCircle className="w-10 h-10 text-white stroke-[2.75]" />
                      </div>
                      <div className="text-left">
                        <div className="text-3xl sm:text-4xl font-black tracking-wide text-[#B91C1C] leading-none">
                          FAIL
                        </div>
                        <div className="text-base sm:text-lg font-extrabold text-[#10264B] mt-1">
                          Exam Not Passed
                        </div>
                      </div>
                    </div>

                    <p className="text-sm font-semibold text-slate-700">
                      You did not reach the required passing percentage ({result.passingPercentage}%).
                    </p>

                    <div className="w-full rounded-xl bg-white border border-rose-200 py-3.5 px-4">
                      <div className="text-2xl sm:text-[30px] font-black text-[#DC2626] leading-tight">
                        {Number(result.percentage || 0).toFixed(2)}%
                      </div>
                      <div className="text-xs sm:text-sm font-bold text-[#10264B] mt-0.5">
                        ({result.marksObtained} / {result.totalMarks} Marks) • Required: {result.passingPercentage}%
                      </div>
                    </div>

                    <div className="w-full rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-left space-y-1.5">
                      <div className="flex items-center gap-2 text-xs sm:text-sm font-extrabold text-amber-900">
                        <ShieldAlert className="w-4 h-4 text-amber-600 flex-shrink-0" />
                        <span>
                          Remaining Retake Attempts: {Number(result.attemptsRemaining ?? 0)} of {Number(result.totalAttemptsAllowed ?? 3)}
                        </span>
                      </div>
                      <p className="text-[11px] sm:text-xs text-slate-700 font-medium leading-relaxed">
                        {Number(result.attemptsRemaining ?? 0) > 0 ? (
                          <>
                            Certificates are not issued for failed examinations. No additional payment is required — you have{' '}
                            <strong>{Number(result.attemptsRemaining)} retake attempt{Number(result.attemptsRemaining) > 1 ? 's' : ''}</strong> remaining for{' '}
                            <strong>{result.certificationName || result.examName}</strong> ({result.certificationLevelLabel || result.certificationLevel}).
                          </>
                        ) : (
                          <>
                            Certificates are not issued for failed examinations. You have used all {Number(result.totalAttemptsAllowed ?? 3)} attempts for this enrollment. Complete the re-enrollment payment in{' '}
                            <strong>My Exams</strong> to unlock a fresh 3-attempt cycle for{' '}
                            <strong>{result.certificationName || result.examName}</strong> ({result.certificationLevelLabel || result.certificationLevel}).
                          </>
                        )}
                      </p>
                    </div>
                  </div>
                )}

                {/* Bottom Action Buttons */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={handleDownloadResult}
                    className="w-full py-3 px-4 rounded-xl bg-[#0B2C66] hover:bg-[#10387E] text-white text-xs sm:text-sm font-extrabold shadow-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <Download className="w-4 h-4 flex-shrink-0" />
                    <span>Download Result</span>
                  </button>

                  {result.passed ? (
                    <button
                      type="button"
                      onClick={handleViewCertificate}
                      className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-[#FF8C1A] to-[#F47716] hover:from-[#F47716] hover:to-[#E0640A] text-white text-xs sm:text-sm font-extrabold shadow-sm flex items-center justify-center gap-2 transition-all cursor-pointer"
                    >
                      <Trophy className="w-4 h-4 flex-shrink-0" />
                      <span>View Certificate</span>
                    </button>
                  ) : Number(result.attemptsRemaining ?? 0) > 0 ? (
                    <button
                      type="button"
                      onClick={() => navigate('/portal/exams')}
                      className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-[#FF8C1A] to-[#F47716] hover:from-[#F47716] hover:to-[#E0640A] text-white text-xs sm:text-sm font-extrabold shadow-sm flex items-center justify-center gap-2 transition-all cursor-pointer"
                    >
                      <RefreshCw className="w-4 h-4 flex-shrink-0" />
                      <span>Retake Exam ({Number(result.attemptsRemaining)} Left)</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={reEnrollLoading}
                      onClick={handleOpenReEnrollPayment}
                      className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-[#FF8C1A] to-[#F47716] hover:from-[#F47716] hover:to-[#E0640A] disabled:opacity-65 text-white text-xs sm:text-sm font-extrabold shadow-sm flex items-center justify-center gap-2 transition-all cursor-pointer"
                    >
                      {reEnrollLoading ? (
                        <Loader2 className="w-4 h-4 animate-spin flex-shrink-0" />
                      ) : (
                        <CreditCard className="w-4 h-4 flex-shrink-0" />
                      )}
                      <span>Re-Enroll / Retake Exam</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Footer Accent Slogan */}
            <div className="pt-2 pb-1 flex items-center justify-center gap-3">
              <span className="h-[2px] w-10 sm:w-14 bg-[#F47716] rounded-full" />
              <p className="text-xs sm:text-sm italic font-extrabold text-[#10264B]">
                Keep Learning. Keep Growing with AIICQB
              </p>
              <span className="h-[2px] w-10 sm:w-14 bg-[#F47716] rounded-full" />
            </div>
          </div>
        )}
      </div>

      {selectedCert && (
        <CertificateModal certificate={selectedCert} onClose={() => setSelectedCert(null)} />
      )}

      {reEnrollModalData && (
        <RazorpayModal
          certificationId={reEnrollModalData.certificationId}
          certificationName={reEnrollModalData.certificationName}
          certificationCode={reEnrollModalData.certificationCode}
          certificationLevel={reEnrollModalData.certificationLevel}
          amount={reEnrollModalData.amount}
          amountUSD={reEnrollModalData.amountUSD}
          examDuration={reEnrollModalData.examDuration}
          onSuccess={() => {
            // Wait for user to review receipt or click "Start Examination Now"
          }}
          onClose={() => {
            setReEnrollModalData(null);
            navigate('/portal/exams');
          }}
        />
      )}
    </ExamPostFlowShell>
  );
};
