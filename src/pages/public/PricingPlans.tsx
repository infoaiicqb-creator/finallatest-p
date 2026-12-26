import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Loader2 } from 'lucide-react';
import { api } from '../../services/api';
import { formatUsd, getUsdPrice } from '../../utils/currency';
import { useFirestoreRealtimeSync } from '../../hooks/useFirestoreRealtimeSync';

export const PricingPlans: React.FC = () => {
  const [plans, setPlans] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const loadPlans = () => {
    api
      .getPricingPlans()
      .then((res) => {
        if (res?.success && Array.isArray(res.plans)) {
          setPlans(res.plans);
        }
      })
      .catch(() => {})
      .finally(() => {
        setLoading(false);
      });
  };

  useEffect(() => {
    loadPlans();
  }, []);

  useFirestoreRealtimeSync(['pricingPlans', 'systemSettings'], loadPlans, []);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-12">
      <div className="text-center max-w-2xl mx-auto space-y-2">
        <span className="text-xs font-bold text-[#F47716] uppercase tracking-wider">Transparent Investment</span>
        <h1 className="text-3xl font-extrabold text-[#10264B]">Certification Plans & Pricing</h1>
        <p className="text-xs sm:text-sm text-gray-500">
          Choose the right certification tier from our live database catalog and begin your exam journey.
        </p>
      </div>

      {loading ? (
        <div className="py-16 text-center">
          <Loader2 className="w-8 h-8 animate-spin text-[#F47716] mx-auto" />
        </div>
      ) : plans.length === 0 ? (
        <div className="bg-white rounded-2xl border border-gray-200 p-10 text-center text-sm text-gray-500">
          No active pricing plans found in the database.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
          {plans.map((plan) => {
            const isPopular = Boolean(plan.recommended || plan.popular);
            const tag = plan.badge || plan.tag || 'Popular';
            return (
              <div
                key={plan.id || plan.name}
                className={`rounded-2xl border p-8 flex flex-col justify-between transition-all relative bg-white ${
                  isPopular
                    ? 'border-2 border-[#F47716] shadow-xl ring-4 ring-orange-50'
                    : 'border-gray-200 shadow-sm hover:shadow-md'
                }`}
              >
                {isPopular && (
                  <span className="absolute -top-3 left-1/2 -translate-x-1/2 bg-[#F47716] text-white text-[11px] font-bold uppercase tracking-wider py-1 px-4 rounded-full shadow">
                    {tag}
                  </span>
                )}

                <div className="space-y-6">
                  <div className="border-b border-gray-100 pb-4">
                    <h3 className="text-lg font-bold text-[#10264B]">{plan.name}</h3>
                    <div className="mt-2 flex items-baseline">
                      <span className="text-3xl font-black text-[#10264B]">
                        {formatUsd(getUsdPrice({ examFeeUSD: plan.priceUSD, examFeeINR: plan.priceINR }, 0))}
                      </span>
                      <span className="text-xs text-gray-400 ml-1.5">
                        {String(plan.period || 'USD / level').replace(/\bINR\b/gi, 'USD')}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1">
                      {plan.subtitle || 'All-inclusive certification examination fee'}
                    </p>
                  </div>

                  <ul className="space-y-3 text-xs text-gray-600">
                    {(plan.features || []).map((f: string, i: number) => (
                      <li key={i} className="flex items-center space-x-2.5">
                        <Check className="w-4 h-4 text-[#F47716] flex-shrink-0" />
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="pt-8">
                  <Link
                    to={plan.ctaLink || '/certifications'}
                    className={`w-full py-3 rounded-lg text-xs font-bold text-center block transition-all ${
                      isPopular
                        ? 'bg-[#F47716] hover:bg-[#DC660E] text-white shadow-md'
                        : 'bg-slate-100 hover:bg-slate-200 text-[#10264B]'
                    }`}
                  >
                    {plan.ctaText || 'Enroll Now'}
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
