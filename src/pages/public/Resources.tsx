import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BookOpen, FileCode2, FileDown, Layers, HelpCircle, Briefcase, Loader2 } from 'lucide-react';
import { api } from '../../services/api';

const iconForResource = (id = '') => {
  const k = id.toLowerCase();
  if (k.includes('sample') || k.includes('question')) return HelpCircle;
  if (k.includes('syllab') || k.includes('handbook')) return FileDown;
  if (k.includes('whitepaper') || k.includes('ebook')) return Layers;
  if (k.includes('matrix') || k.includes('template')) return FileCode2;
  if (k.includes('employer') || k.includes('career')) return Briefcase;
  return BookOpen;
};

export const Resources: React.FC = () => {
  const [resources, setResources] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    api
      .getResources()
      .then((res) => {
        if (active && res?.success && Array.isArray(res.resources)) {
          setResources(res.resources);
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

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-12">
      <div className="text-center max-w-2xl mx-auto space-y-2">
        <span className="text-xs font-bold text-[#F47716] uppercase tracking-wider">Candidate Toolkit</span>
        <h1 className="text-3xl font-extrabold text-[#10264B]">Resources & Learning Assets</h1>
        <p className="text-xs sm:text-sm text-gray-500">
          Access study materials, sample questions, syllabus PDFs and technical templates directly from our database.
        </p>
      </div>

      {loading ? (
        <div className="py-12 text-center">
          <Loader2 className="w-7 h-7 animate-spin text-[#F47716] mx-auto" />
        </div>
      ) : resources.length === 0 ? (
        <div className="bg-white rounded-xl border border-gray-200 p-8 text-center text-xs text-gray-500">
          No resources found in database.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {resources.map((res) => {
            const Icon = iconForResource(res.id || res.title);
            return (
              <div
                key={res.id || res.title}
                className="bg-white rounded-xl border border-gray-200 p-6 shadow-sm hover:shadow-md transition-shadow flex flex-col justify-between space-y-4"
              >
                <div className="space-y-3">
                  <div className="w-12 h-12 rounded-xl bg-orange-50 text-[#F47716] flex items-center justify-center">
                    <Icon className="w-6 h-6" />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-bold text-base text-[#10264B]">{res.title}</h3>
                    {res.countLabel && (
                      <span className="text-[11px] font-semibold text-gray-400 bg-gray-100 px-2 py-0.5 rounded whitespace-nowrap">
                        {res.countLabel}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-gray-500 leading-relaxed">{res.description || res.desc}</p>
                </div>

                <div className="pt-2">
                  <button
                    onClick={() => navigate('/certifications')}
                    className="w-full py-2 bg-slate-50 hover:bg-[#10264B] hover:text-white text-[#10264B] text-xs font-semibold rounded border border-gray-200 transition-colors cursor-pointer"
                  >
                    Access Resource
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
