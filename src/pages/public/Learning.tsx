import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, CheckCircle2, ArrowRight, Loader2, Clock } from 'lucide-react';
import { api } from '../../services/api';

export const Learning: React.FC = () => {
  const [materials, setMaterials] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    api
      .getPublicLearning()
      .then((res) => {
        if (active && res?.success && Array.isArray(res.materials)) {
          setMaterials(res.materials);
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
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-16">
      <div className="bg-gradient-to-r from-[#10264B] to-[#1E3A6E] text-white rounded-2xl p-8 sm:p-12 border border-slate-700 shadow-xl grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
        <div className="lg:col-span-8 space-y-6">
          <span className="text-xs font-bold text-[#F47716] uppercase tracking-wider">LMS &amp; Curriculum</span>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight">AIICQB Learning Hub</h1>
          <p className="text-xs sm:text-sm text-slate-300 max-w-xl leading-relaxed">
            Prepare, practice, and get certified with curriculum-aligned study materials and interactive blueprints
            loaded directly from our database.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-slate-200">
            <div className="flex items-center space-x-2">
              <CheckCircle2 className="w-4 h-4 text-[#F47716] flex-shrink-0" />
              <span>Certification-aligned courses</span>
            </div>
            <div className="flex items-center space-x-2">
              <CheckCircle2 className="w-4 h-4 text-[#F47716] flex-shrink-0" />
              <span>Study materials &amp; syllabi</span>
            </div>
            <div className="flex items-center space-x-2">
              <CheckCircle2 className="w-4 h-4 text-[#F47716] flex-shrink-0" />
              <span>Practice blueprints &amp; preparation guides</span>
            </div>
            <div className="flex items-center space-x-2">
              <CheckCircle2 className="w-4 h-4 text-[#F47716] flex-shrink-0" />
              <span>Live candidate workspace integration</span>
            </div>
          </div>

          <div className="pt-2">
            <Link
              to="/certifications"
              className="inline-flex items-center space-x-2 px-6 py-3 bg-[#F47716] hover:bg-[#DC660E] text-white font-bold text-xs rounded-lg shadow transition-colors"
            >
              <span>Explore Learning Resources</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        </div>

        <div className="lg:col-span-4 flex justify-center">
          <div className="bg-white/10 backdrop-blur-md p-6 rounded-2xl border border-white/20 text-center space-y-3">
            <BookOpen className="w-16 h-16 text-[#F47716] mx-auto" />
            <h3 className="font-bold text-base text-white">Full Syllabus Coverage</h3>
            <p className="text-xs text-slate-300">
              Access unlocked immediately inside your Candidate Workspace upon certification enrollment.
            </p>
          </div>
        </div>
      </div>

      <section className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-xl sm:text-2xl font-bold text-[#10264B]">Active Learning Modules</h2>
            <p className="text-xs text-gray-500">Live study tracks managed in the AIICQB database</p>
          </div>
        </div>
        {loading ? (
          <div className="py-10 text-center">
            <Loader2 className="w-6 h-6 animate-spin text-[#F47716] mx-auto" />
          </div>
        ) : materials.length === 0 ? (
          <div className="bg-white rounded-xl border border-gray-200 p-8 text-center text-xs text-gray-500">
            No active LMS learning materials found in the database.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {materials.map((mat) => (
              <div key={mat.id || mat.title} className="bg-white rounded-xl border border-gray-200 p-6 shadow-sm space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="px-2.5 py-0.5 rounded-full bg-orange-50 text-[#F47716] font-bold">
                    {mat.category || mat.domain || 'Curriculum'}
                  </span>
                  {mat.durationMinutes && (
                    <span className="flex items-center gap-1 text-gray-400 font-medium">
                      <Clock className="w-3.5 h-3.5" />
                      {mat.durationMinutes} mins
                    </span>
                  )}
                </div>
                <h3 className="text-sm font-bold text-[#10264B]">{mat.title}</h3>
                <p className="text-xs text-gray-500">{mat.description || mat.format || 'Study module'}</p>
                <Link
                  to={mat.certificationId ? `/certifications/${mat.certificationId}` : '/certifications'}
                  className="inline-flex items-center gap-1 text-xs font-bold text-[#F47716] hover:underline"
                >
                  <span>View Related Certification</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
