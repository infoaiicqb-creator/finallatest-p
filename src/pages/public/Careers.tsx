import React, { useEffect, useState } from 'react';
import { Briefcase, ArrowRight, Globe2, HeartHandshake, Loader2, CheckCircle2, X } from 'lucide-react';
import { api } from '../../services/api';

export const Careers: React.FC = () => {
  const [jobs, setJobs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedJob, setSelectedJob] = useState<any | null>(null);
  const [form, setForm] = useState({ fullName: '', email: '', phone: '', portfolioUrl: '', coverNote: '' });
  const [submitting, setSubmitting] = useState(false);
  const [submittedMsg, setSubmittedMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    let active = true;
    api
      .getCareers()
      .then((res) => {
        if (active && res?.success && Array.isArray(res.jobs)) {
          setJobs(res.jobs);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedJob) return;
    try {
      setSubmitting(true);
      setErrorMsg('');
      const res = await api.applyCareer({
        jobId: selectedJob.id,
        jobTitle: selectedJob.title,
        ...form,
      });
      if (res?.success) {
        setSubmittedMsg(`Application submitted for ${selectedJob.title}.`);
        setSelectedJob(null);
        setForm({ fullName: '', email: '', phone: '', portfolioUrl: '', coverNote: '' });
      } else {
        setErrorMsg(res?.message || 'Unable to submit application.');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to submit application.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-12">
      <div className="text-center max-w-2xl mx-auto space-y-2">
        <span className="text-xs font-bold text-[#F47716] uppercase tracking-wider">Join Our Mission</span>
        <h1 className="text-3xl font-extrabold text-[#10264B]">Careers at AIICQB</h1>
        <p className="text-xs sm:text-sm text-gray-500">
          Help build an independent, accessible, and transparent global certification ecosystem.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="bg-white p-6 rounded-xl border border-gray-200 text-center space-y-3 shadow-sm">
          <div className="w-12 h-12 rounded-xl bg-orange-100 text-[#F47716] flex items-center justify-center mx-auto">
            <Globe2 className="w-6 h-6" />
          </div>
          <h3 className="font-bold text-sm text-[#10264B]">Global Brand Impact</h3>
          <p className="text-xs text-gray-500">Shape skill benchmarking standards reaching practitioners worldwide.</p>
        </div>

        <div className="bg-white p-6 rounded-xl border border-gray-200 text-center space-y-3 shadow-sm">
          <div className="w-12 h-12 rounded-xl bg-blue-100 text-[#10264B] flex items-center justify-center mx-auto">
            <HeartHandshake className="w-6 h-6" />
          </div>
          <h3 className="font-bold text-sm text-[#10264B]">Hybrid & Flexible Work</h3>
          <p className="text-xs text-gray-500">Modern operational freedom designed around results and technical curiosity.</p>
        </div>

        <div className="bg-white p-6 rounded-xl border border-gray-200 text-center space-y-3 shadow-sm">
          <div className="w-12 h-12 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto">
            <Briefcase className="w-6 h-6" />
          </div>
          <h3 className="font-bold text-sm text-[#10264B]">Continuous Development</h3>
          <p className="text-xs text-gray-500">Professional learning stipends and access to certification programs.</p>
        </div>
      </div>

      {submittedMsg && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-3 rounded-xl text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
          <span>{submittedMsg}</span>
        </div>
      )}

      <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-6 sm:p-8 space-y-4">
        <h3 className="text-lg font-bold text-[#10264B]">Current Open Positions</h3>
        {loading ? (
          <div className="py-10 text-center">
            <Loader2 className="w-6 h-6 animate-spin text-[#F47716] mx-auto" />
          </div>
        ) : jobs.length === 0 ? (
          <p className="text-xs text-gray-500 py-4">No open positions are listed in the database at this time.</p>
        ) : (
          <div className="divide-y divide-gray-100">
            {jobs.map((job) => (
              <div key={job.id || job.title} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h4 className="text-sm font-bold text-[#10264B]">{job.title}</h4>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500 mt-1">
                    <span>{job.department}</span>
                    <span>•</span>
                    <span>{job.location}</span>
                    <span>•</span>
                    <span className="text-[#F47716] font-semibold">{job.type}</span>
                  </div>
                  {job.summary && <p className="text-xs text-gray-400 mt-1.5 max-w-2xl">{job.summary}</p>}
                </div>
                <button
                  onClick={() => {
                    setSubmittedMsg('');
                    setErrorMsg('');
                    setSelectedJob(job);
                  }}
                  className="px-4 py-2 bg-[#10264B] hover:bg-[#1E3A6E] text-white text-xs font-semibold rounded-md shadow-sm transition-colors flex items-center justify-center space-x-1.5 self-start sm:self-auto cursor-pointer"
                >
                  <span>Apply Now</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {selectedJob && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-bold text-[#10264B]">Apply for Role</h3>
                <p className="text-xs text-[#F47716] font-semibold">{selectedJob.title}</p>
              </div>
              <button onClick={() => setSelectedJob(null)} className="text-gray-400 hover:text-gray-700 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            {errorMsg && <p className="text-xs text-rose-600 bg-rose-50 px-3 py-2 rounded-lg">{errorMsg}</p>}
            <form onSubmit={handleApply} className="space-y-3">
              <input
                required
                placeholder="Full Name"
                value={form.fullName}
                onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-xs"
              />
              <input
                required
                type="email"
                placeholder="Email Address"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-xs"
              />
              <input
                placeholder="Phone Number"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-xs"
              />
              <input
                placeholder="LinkedIn or Portfolio URL"
                value={form.portfolioUrl}
                onChange={(e) => setForm({ ...form, portfolioUrl: e.target.value })}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-xs"
              />
              <textarea
                rows={3}
                placeholder="Brief summary of relevant experience"
                value={form.coverNote}
                onChange={(e) => setForm({ ...form, coverNote: e.target.value })}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-xs"
              />
              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 bg-[#F47716] hover:bg-[#DC660E] text-white text-xs font-bold rounded-lg transition-colors cursor-pointer"
              >
                {submitting ? 'Submitting...' : 'Submit Application'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
