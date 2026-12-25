import React, { useEffect, useState } from 'react';
import { api } from '../../services/api';
import { resolveCompanyPartnersForDisplay } from '../../components/PartnerLogos';
import { Building2, CheckCircle2, ArrowRight } from 'lucide-react';

export const Partners: React.FC = () => {
  const [partners, setPartners] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [partnerName, setPartnerName] = useState('');
  const [contactName, setContactName] = useState('');
  const [email, setEmail] = useState('');
  const [location, setLocation] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    let active = true;
    api
      .getPublicPartners()
      .then((res) => {
        if (active && res?.success && Array.isArray(res.partners)) {
          setPartners(res.partners);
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSubmitting(true);
      setErrorMsg('');
      const res = await api.applyPartner({
        organizationName: partnerName,
        contactName: contactName || partnerName,
        email,
        country: location,
      });
      if (res?.success) {
        setSubmitted(true);
      } else {
        setErrorMsg(res?.message || 'Unable to submit partner application.');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to submit partner application.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-16">
      <div className="text-center max-w-3xl mx-auto space-y-2.5">
        <span className="inline-block text-sm sm:text-base font-black text-[#F47716] uppercase tracking-wider">
          Global Industry Collaboration
        </span>
        <h1 className="text-3xl sm:text-4xl lg:text-5xl font-black text-[#10264B] tracking-tight">Our Partners</h1>
        <p className="text-sm sm:text-base text-gray-500 font-medium">
          Authorized training institutes and industry partners loaded live from the AIICQB registry
        </p>
      </div>

      <div className="bg-white rounded-2xl border border-gray-200 p-8 sm:p-10 shadow-sm">
        {loading && partners.length === 0 ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-5">
            {resolveCompanyPartnersForDisplay([]).map((p) => (
              <div
                key={p.key}
                className="p-5 rounded-xl border border-gray-200 hover:border-orange-300 transition-all hover:shadow-md bg-slate-50/50 flex flex-col items-center justify-center gap-2 h-28"
              >
                {p.Logo ? (
                  <p.Logo className="h-9 w-auto max-w-full" />
                ) : (
                  <Building2 className="w-6 h-6 text-[#F47716]" />
                )}
                <span className="text-[11px] font-semibold text-gray-500 text-center truncate max-w-full">{p.category}</span>
              </div>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-5">
            {resolveCompanyPartnersForDisplay(partners).map((p) => (
              <div
                key={p.key}
                className="p-5 rounded-xl border border-gray-200 hover:border-orange-300 transition-all hover:shadow-md bg-slate-50/50 flex flex-col items-center justify-center gap-2 h-28 text-center"
              >
                {p.Logo ? (
                  <p.Logo className="h-9 w-auto max-w-full" />
                ) : p.logoUrl ? (
                  <img src={p.logoUrl} alt={p.name} className="h-10 w-auto max-w-full object-contain" />
                ) : (
                  <div className="flex items-center gap-2">
                    <Building2 className="w-5 h-5 text-[#F47716]" />
                    <span className="text-sm font-bold text-[#10264B] truncate">{p.name}</span>
                  </div>
                )}
                <p className="text-[11px] text-gray-500 truncate max-w-full">{p.category}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="bg-[#10264B] text-white rounded-2xl p-8 sm:p-12 shadow-xl border border-slate-700 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
        <div className="lg:col-span-6 space-y-4">
          <span className="text-xs font-bold text-[#F47716] uppercase tracking-wider">Partnership Opportunities</span>
          <h2 className="text-2xl sm:text-3xl font-bold">Become an Authorized Training Partner (ATP)</h2>
          <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
            Deliver official AIICQB aligned training curricula, host institutional proctored certification drives, and
            provide students with globally authenticated credentials.
          </p>
          <div className="space-y-2 text-xs text-slate-300 pt-2">
            <div className="flex items-center space-x-2">
              <CheckCircle2 className="w-4 h-4 text-[#F47716]" />
              <span>Official AIICQB Syllabus and Teaching Assets</span>
            </div>
            <div className="flex items-center space-x-2">
              <CheckCircle2 className="w-4 h-4 text-[#F47716]" />
              <span>Institutional bulk candidate examination pricing</span>
            </div>
            <div className="flex items-center space-x-2">
              <CheckCircle2 className="w-4 h-4 text-[#F47716]" />
              <span>Dedicated Partner Management Dashboard</span>
            </div>
          </div>
        </div>

        <div className="lg:col-span-6 bg-white text-[#10264B] p-6 sm:p-8 rounded-xl shadow-lg">
          {submitted ? (
            <div className="text-center py-6 space-y-3">
              <div className="w-12 h-12 bg-green-100 text-green-600 rounded-full flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <h3 className="text-lg font-bold text-[#10264B]">Application Submitted</h3>
              <p className="text-xs text-gray-500">
                Your partner inquiry has been saved to our database. Our Partner Onboarding Team will respond shortly.
              </p>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4 text-xs">
              <h3 className="text-base font-bold text-[#10264B]">Apply for Training Partner Status</h3>
              {errorMsg && <p className="text-xs text-rose-600 bg-rose-50 p-2 rounded">{errorMsg}</p>}
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Institution / Organization Name</label>
                <input
                  type="text"
                  required
                  value={partnerName}
                  onChange={(e) => setPartnerName(e.target.value)}
                  placeholder="e.g. Apex Learning Institute"
                  className="w-full p-2.5 border border-gray-300 rounded focus:ring-1 focus:ring-[#F47716] focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Contact Person Name</label>
                <input
                  type="text"
                  required
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder="Full Name"
                  className="w-full p-2.5 border border-gray-300 rounded focus:ring-1 focus:ring-[#F47716] focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Official Business Email</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="partner@institution.edu"
                  className="w-full p-2.5 border border-gray-300 rounded focus:ring-1 focus:ring-[#F47716] focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">City &amp; Country</label>
                <input
                  type="text"
                  required
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="e.g. Berlin, Germany"
                  className="w-full p-2.5 border border-gray-300 rounded focus:ring-1 focus:ring-[#F47716] focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full py-3 bg-[#F47716] hover:bg-[#DC660E] text-white font-bold rounded shadow transition-colors flex items-center justify-center space-x-2 cursor-pointer"
              >
                <span>{submitting ? 'Submitting...' : 'Submit Partner Application'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
