import React from 'react';
import { Check } from 'lucide-react';

export type ExamWorkflowStepKey = 'exam_details' | 'live_face' | 'system_check' | 'start_exam';

interface ExamWorkflowStepperProps {
  activeStep: ExamWorkflowStepKey;
}

const STEPS: { key: ExamWorkflowStepKey; number: number; label: string }[] = [
  { key: 'exam_details', number: 1, label: 'Exam Details' },
  { key: 'live_face', number: 2, label: 'Live Face Verification' },
  { key: 'system_check', number: 3, label: 'System Check' },
  { key: 'start_exam', number: 4, label: 'Start Exam' },
];

export const ExamWorkflowStepper: React.FC<ExamWorkflowStepperProps> = ({ activeStep }) => {
  const activeIdx = Math.max(
    0,
    STEPS.findIndex((s) => s.key === activeStep)
  );

  return (
    <div className="w-full bg-white border-b border-[#E5E7EB]">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
        <div
          aria-label="Examination Verification Progress"
          className="flex items-center md:justify-center overflow-x-auto no-scrollbar gap-2 sm:gap-4 pt-3 pb-0"
        >
          {STEPS.map((step, idx) => {
            const isCompleted = idx < activeIdx;
            const isActive = idx === activeIdx;

            return (
              <React.Fragment key={step.key}>
                <div
                  className={`flex items-center gap-2 pb-3 px-1 sm:px-2 flex-shrink-0 border-b-[2.5px] transition-colors ${
                    isActive
                      ? 'border-[#F47700]'
                      : 'border-transparent'
                  }`}
                >
                  {isCompleted ? (
                    <span className="w-6 h-6 rounded-full bg-[#16A34A] text-white flex items-center justify-center flex-shrink-0 shadow-xs">
                      <Check className="w-3.5 h-3.5 stroke-[3]" />
                    </span>
                  ) : isActive ? (
                    <span className="w-6 h-6 rounded-full bg-[#F47700] text-white text-xs font-extrabold flex items-center justify-center flex-shrink-0 shadow-xs">
                      {step.number}
                    </span>
                  ) : (
                    <span className="w-6 h-6 rounded-full bg-[#CBD5E1] text-white text-xs font-bold flex items-center justify-center flex-shrink-0">
                      {step.number}
                    </span>
                  )}

                  <span
                    className={`text-xs sm:text-sm whitespace-nowrap ${
                      isActive
                        ? 'font-bold text-[#101D40]'
                        : isCompleted
                        ? 'font-semibold text-[#101D40]'
                        : 'font-medium text-slate-400'
                    }`}
                  >
                    {step.label}
                  </span>
                </div>

                {idx < STEPS.length - 1 && (
                  <div
                    aria-hidden="true"
                    className={`hidden sm:block h-[1.5px] w-8 md:w-16 lg:w-24 mb-3 flex-shrink-0 ${
                      idx < activeIdx ? 'bg-[#16A34A]/50' : 'bg-[#E5E7EB]'
                    }`}
                  />
                )}
              </React.Fragment>
            );
          })}
        </div>
      </div>
    </div>
  );
};
