import React, { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ClipboardCheck,
  Star,
  BarChart2,
  Monitor,
  CheckCircle2,
  MessageSquareText,
  Send,
  Info,
  AlertCircle,
  Loader2,
  Globe,
} from 'lucide-react';
import { api } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { ExamPostFlowShell } from '../../components/ExamPostFlowShell';

type DifficultyOption = 'Easy' | 'Moderate' | 'Difficult';
type InterfaceOption = 'Excellent' | 'Good' | 'Average' | 'Poor';
type SyllabusOption = 'Yes' | 'No';

interface FeedbackContextMeta {
  attemptId: string;
  candidateName?: string;
  candidateId?: string;
  examName?: string;
  certificationName?: string;
  certificationLevel?: string;
  submitTime?: string;
  autoSubmitted?: boolean;
  feedbackSubmitted?: boolean;
}

const DIFFICULTY_OPTIONS: DifficultyOption[] = ['Easy', 'Moderate', 'Difficult'];
const INTERFACE_OPTIONS: InterfaceOption[] = ['Excellent', 'Good', 'Average', 'Poor'];
const SYLLABUS_OPTIONS: SyllabusOption[] = ['Yes', 'No'];

export const ExamFeedbackPage: React.FC = () => {
  const { attemptId } = useParams<{ attemptId: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();

  const navState = (location.state as { justSubmitted?: boolean; autoSubmitted?: boolean; examMeta?: FeedbackContextMeta } | null) || {};
  const showSubmittedNotice = Boolean(navState?.justSubmitted || searchParams.get('submitted') === '1');
  const isAutoSubmitted = Boolean(navState?.autoSubmitted || searchParams.get('auto') === '1');

  const [contextMeta, setContextMeta] = useState<FeedbackContextMeta | null>(navState?.examMeta || null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [overallExperience, setOverallExperience] = useState<number>(0);
  const [hoverRating, setHoverRating] = useState<number>(0);
  const [questionDifficulty, setQuestionDifficulty] = useState<DifficultyOption | ''>('');
  const [interfaceExperience, setInterfaceExperience] = useState<InterfaceOption | ''>('');
  const [syllabusRelevant, setSyllabusRelevant] = useState<SyllabusOption | ''>('');
  const [suggestions, setSuggestions] = useState<string>('');

  const [submitting, setSubmitting] = useState(false);
  const [feedbackPhase, setFeedbackPhase] = useState<
    'awaiting_feedback' | 'feedback_submitting' | 'feedback_submitted' | 'result_published' | 'error'
  >('awaiting_feedback');
  const [formError, setFormError] = useState<string | null>(null);
  const feedbackInFlightRef = useRef(false);
  const navigatedToResultRef = useRef(false);

  useEffect(() => {
    let active = true;
    const targetAttemptId = String(attemptId || '').trim();
    if (!targetAttemptId) {
      navigate('/portal/exams', { replace: true });
      return;
    }

    (async () => {
      try {
        const res = await api.getExamFeedbackContext(targetAttemptId);
        if (!active) return;
        if (res?.feedbackSubmitted) {
          setFeedbackPhase('result_published');
          if (!navigatedToResultRef.current) {
            navigatedToResultRef.current = true;
            navigate(`/portal/exams/${encodeURIComponent(targetAttemptId)}/result`, { replace: true });
          }
          return;
        }
        setFeedbackPhase('awaiting_feedback');
        setContextMeta({
          attemptId: res.attemptId || targetAttemptId,
          candidateName: res.candidateName,
          candidateId: res.candidateId,
          examName: res.examName,
          certificationName: res.certificationName,
          certificationLevel: res.certificationLevel,
          submitTime: res.submitTime,
          autoSubmitted: res.autoSubmitted,
          feedbackSubmitted: Boolean(res.feedbackSubmitted),
        });
        setLoadError(null);
      } catch (err: any) {
        if (!active) return;
        setLoadError(err?.message || 'Unable to load examination feedback form.');
      }
    })();

    return () => {
      active = false;
    };
  }, [attemptId, navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || feedbackInFlightRef.current || !attemptId) return;
    setFormError(null);

    if (overallExperience < 1 || overallExperience > 5) {
      setFormError('Please rate your Overall Exam Experience (1 to 5 stars).');
      return;
    }
    if (!questionDifficulty) {
      setFormError('Please select Question Difficulty.');
      return;
    }
    if (!interfaceExperience) {
      setFormError('Please select Exam Interface Experience.');
      return;
    }
    if (!syllabusRelevant) {
      setFormError('Please select whether the Exam Syllabus was relevant.');
      return;
    }

    feedbackInFlightRef.current = true;
    setSubmitting(true);
    setFeedbackPhase('feedback_submitting');
    try {
      const res = await api.submitExamFeedback({
        attemptId,
        overallExperience,
        questionDifficulty,
        interfaceExperience,
        syllabusRelevant,
        suggestions: suggestions.trim(),
      });

      setFeedbackPhase(res?.result ? 'result_published' : 'feedback_submitted');
      window.dispatchEvent(new CustomEvent('aicqb:exam-feedback-submitted', { detail: res }));

      if (!navigatedToResultRef.current) {
        navigatedToResultRef.current = true;
        navigate(`/portal/exams/${encodeURIComponent(attemptId)}/result`, {
          replace: true,
          state: {
            unlockedResult: res?.result || null,
            fromFeedback: true,
          },
        });
      }
    } catch (err: any) {
      const errData = err?.data || err;
      if (errData?.duplicate || errData?.feedbackSubmitted || String(err?.message || '').toLowerCase().includes('already been submitted')) {
        setFeedbackPhase('result_published');
        if (!navigatedToResultRef.current) {
          navigatedToResultRef.current = true;
          navigate(`/portal/exams/${encodeURIComponent(attemptId)}/result`, { replace: true });
        }
        return;
      }
      setFeedbackPhase('error');
      setFormError(err?.message || 'Failed to submit feedback. Please try again.');
    } finally {
      feedbackInFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const activeStarValue = hoverRating || overallExperience;

  return (
    <ExamPostFlowShell candidateName={contextMeta?.candidateName || user?.fullName}>
      <div className="w-full max-w-[880px] mx-auto bg-white rounded-2xl border border-slate-200/90 shadow-[0_18px_50px_rgba(11,44,102,0.10)] p-3 sm:p-4">
        {/* Royal Blue World-Map Banner */}
        <div className="relative overflow-hidden rounded-xl bg-gradient-to-r from-[#09275C] via-[#0D387F] to-[#124596] px-5 sm:px-8 py-5 sm:py-6 text-white flex items-center justify-between gap-4">
          <div className="flex items-center gap-4 sm:gap-5 relative z-10 min-w-0">
            <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-xl bg-white/95 text-[#0B2C66] shadow-md flex items-center justify-center flex-shrink-0">
              <ClipboardCheck className="w-7 h-7 sm:w-8 sm:h-8 text-[#0B2C66]" />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl md:text-[26px] font-extrabold tracking-tight leading-tight">
                Exam Feedback
              </h1>
              <p className="text-xs sm:text-sm text-blue-100/90 mt-0.5 font-medium">
                Your feedback helps us improve the exam experience
              </p>
              {contextMeta?.examName ? (
                <p className="text-[11px] sm:text-xs text-amber-300 font-semibold mt-1 truncate">
                  {contextMeta.examName}
                  {contextMeta.certificationLevel ? ` • ${contextMeta.certificationLevel}` : ''}
                </p>
              ) : null}
            </div>
          </div>

          <Globe
            aria-hidden="true"
            className="hidden sm:block w-28 h-28 text-blue-300/15 -mr-4 -my-6 flex-shrink-0"
          />
        </div>

        {/* Submission Success Confirmation Banner */}
        {(showSubmittedNotice || contextMeta?.autoSubmitted || isAutoSubmitted) && !loadError && (
          <div className="mx-2 sm:mx-4 mt-4 rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 flex items-center gap-3 text-emerald-900">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 flex-shrink-0" />
            <div className="text-xs sm:text-sm font-semibold">
              {isAutoSubmitted || contextMeta?.autoSubmitted
                ? 'Time Expired – Exam Automatically Submitted. Your examination has been submitted successfully.'
                : 'Your examination has been submitted successfully.'}
            </div>
          </div>
        )}

        {/* Error Fallback or Immediate Feedback Form */}
        {loadError ? (
          <div className="p-6 sm:p-8 text-center space-y-4">
            <AlertCircle className="w-10 h-10 text-rose-500 mx-auto" />
            <p className="text-sm sm:text-base font-bold text-[#10264B]">{loadError}</p>
            <button
              type="button"
              onClick={() => navigate('/portal/exams', { replace: true })}
              className="px-5 py-2.5 rounded-lg bg-[#0B2C66] text-white text-xs sm:text-sm font-bold cursor-pointer"
            >
              Back to My Exams
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="px-2 sm:px-6 pt-5 pb-3 space-y-5">
            {formError && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 flex items-center gap-2.5 text-rose-800 text-xs sm:text-sm font-semibold">
                <AlertCircle className="w-4 h-4 text-rose-600 flex-shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            {/* 1. Overall Exam Experience (1–5 Stars) */}
            <div className="space-y-2">
              <div className="flex items-center gap-2.5">
                <Star className="w-5 h-5 text-[#F59E0B] fill-[#F59E0B] flex-shrink-0" />
                <label className="text-sm sm:text-[15px] font-bold text-[#10264B]">
                  Overall Exam Experience <span className="text-rose-500">*</span>
                </label>
              </div>
              <div className="pl-7 sm:pl-8 flex items-center gap-2 flex-wrap">
                {[1, 2, 3, 4, 5].map((star) => {
                  const isFilled = star <= activeStarValue;
                  return (
                    <button
                      key={star}
                      type="button"
                      aria-label={`Rate ${star} out of 5 stars`}
                      onMouseEnter={() => setHoverRating(star)}
                      onMouseLeave={() => setHoverRating(0)}
                      onClick={() => setOverallExperience(star)}
                      className="p-0.5 transition-transform hover:scale-110 focus:outline-none cursor-pointer"
                    >
                      <Star
                        className={`w-7 h-7 sm:w-8 sm:h-8 transition-colors ${
                          isFilled
                            ? 'text-[#F59E0B] fill-[#F59E0B]'
                            : 'text-slate-300 fill-transparent'
                        }`}
                      />
                    </button>
                  );
                })}
                {overallExperience > 0 && (
                  <span className="ml-2 text-xs font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-0.5 rounded-full">
                    {overallExperience} / 5
                  </span>
                )}
              </div>
            </div>

            {/* 2. Question Difficulty */}
            <div className="space-y-2">
              <div className="flex items-center gap-2.5">
                <BarChart2 className="w-5 h-5 text-[#0B2C66] flex-shrink-0" />
                <label className="text-sm sm:text-[15px] font-bold text-[#10264B]">
                  Question Difficulty <span className="text-rose-500">*</span>
                </label>
              </div>
              <div className="pl-7 sm:pl-8 flex flex-wrap items-center gap-x-6 gap-y-2.5">
                {DIFFICULTY_OPTIONS.map((opt) => {
                  const selected = questionDifficulty === opt;
                  return (
                    <label
                      key={opt}
                      className="inline-flex items-center gap-2 cursor-pointer select-none text-sm font-medium text-slate-700"
                    >
                      <input
                        type="radio"
                        name="questionDifficulty"
                        value={opt}
                        checked={selected}
                        onChange={() => setQuestionDifficulty(opt)}
                        className="sr-only"
                      />
                      <span
                        className={`w-5 h-5 rounded-full border-2 flex items-center justify-center transition-colors ${
                          selected ? 'border-[#1E40AF] bg-white' : 'border-slate-300 bg-white'
                        }`}
                      >
                        {selected && <span className="w-2.5 h-2.5 rounded-full bg-[#1E40AF]" />}
                      </span>
                      <span className={selected ? 'font-bold text-[#10264B]' : ''}>{opt}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* 3. Exam Interface Experience */}
            <div className="space-y-2">
              <div className="flex items-center gap-2.5">
                <Monitor className="w-5 h-5 text-[#0B2C66] flex-shrink-0" />
                <label className="text-sm sm:text-[15px] font-bold text-[#10264B]">
                  Exam Interface Experience <span className="text-rose-500">*</span>
                </label>
              </div>
              <div className="pl-7 sm:pl-8 flex flex-wrap items-center gap-x-6 gap-y-2.5">
                {INTERFACE_OPTIONS.map((opt) => {
                  const selected = interfaceExperience === opt;
                  return (
                    <label
                      key={opt}
                      className="inline-flex items-center gap-2 cursor-pointer select-none text-sm font-medium text-slate-700"
                    >
                      <input
                        type="radio"
                        name="interfaceExperience"
                        value={opt}
                        checked={selected}
                        onChange={() => setInterfaceExperience(opt)}
                        className="sr-only"
                      />
                      <span
                        className={`w-5 h-5 rounded-full border-2 flex items-center justify-center transition-colors ${
                          selected ? 'border-[#1E40AF] bg-white' : 'border-slate-300 bg-white'
                        }`}
                      >
                        {selected && <span className="w-2.5 h-2.5 rounded-full bg-[#1E40AF]" />}
                      </span>
                      <span className={selected ? 'font-bold text-[#10264B]' : ''}>{opt}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* 4. Was the Exam Syllabus Relevant? */}
            <div className="space-y-2">
              <div className="flex items-center gap-2.5">
                <CheckCircle2 className="w-5 h-5 text-[#0B2C66] flex-shrink-0" />
                <label className="text-sm sm:text-[15px] font-bold text-[#10264B]">
                  Was the Exam Syllabus Relevant? <span className="text-rose-500">*</span>
                </label>
              </div>
              <div className="pl-7 sm:pl-8 flex flex-wrap items-center gap-x-6 gap-y-2.5">
                {SYLLABUS_OPTIONS.map((opt) => {
                  const selected = syllabusRelevant === opt;
                  return (
                    <label
                      key={opt}
                      className="inline-flex items-center gap-2 cursor-pointer select-none text-sm font-medium text-slate-700"
                    >
                      <input
                        type="radio"
                        name="syllabusRelevant"
                        value={opt}
                        checked={selected}
                        onChange={() => setSyllabusRelevant(opt)}
                        className="sr-only"
                      />
                      <span
                        className={`w-5 h-5 rounded-full border-2 flex items-center justify-center transition-colors ${
                          selected ? 'border-[#1E40AF] bg-white' : 'border-slate-300 bg-white'
                        }`}
                      >
                        {selected && <span className="w-2.5 h-2.5 rounded-full bg-[#1E40AF]" />}
                      </span>
                      <span className={selected ? 'font-bold text-[#10264B]' : ''}>{opt}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* 5. Suggestions or Comments (Optional) */}
            <div className="space-y-2">
              <div className="flex items-center gap-2.5">
                <MessageSquareText className="w-5 h-5 text-[#0B2C66] flex-shrink-0" />
                <label htmlFor="exam-feedback-suggestions" className="text-sm sm:text-[15px] font-bold text-[#10264B]">
                  Suggestions or Comments (Optional)
                </label>
              </div>
              <div className="pl-7 sm:pl-8">
                <textarea
                  id="exam-feedback-suggestions"
                  rows={3}
                  value={suggestions}
                  onChange={(e) => setSuggestions(e.target.value)}
                  maxLength={2000}
                  placeholder="Share your suggestions or comments..."
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-800 placeholder:text-slate-400 focus:border-[#0B2C66] focus:outline-none focus:ring-2 focus:ring-[#0B2C66]/15 resize-y"
                />
              </div>
            </div>

            {/* Centered Submit Button */}
            <div className="pt-1 flex justify-center">
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center justify-center gap-2.5 px-8 py-3 rounded-xl bg-gradient-to-r from-[#FF8C1A] to-[#F47716] hover:from-[#F47716] hover:to-[#E0640A] disabled:opacity-60 text-white text-sm sm:text-base font-extrabold shadow-[0_6px_18px_rgba(244,119,22,0.35)] transition-all cursor-pointer"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Submitting Feedback...</span>
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    <span>Submit Feedback</span>
                  </>
                )}
              </button>
            </div>

            {/* Mandatory Notice Banner */}
            <div className="rounded-xl bg-[#EAF2FF] border border-[#C6DAFC] px-4 py-2.5 flex items-center gap-2.5 text-[#17469E]">
              <Info className="w-4 h-4 text-[#1D5BC6] flex-shrink-0" />
              <span className="text-xs sm:text-[13px] font-semibold italic">
                Please submit your feedback before you can view your result.
              </span>
            </div>
          </form>
        )}
      </div>
    </ExamPostFlowShell>
  );
};
