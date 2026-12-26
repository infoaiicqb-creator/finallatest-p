import React, { useState, useEffect } from 'react';
import { api } from '../../services/api';
import { useFirestoreRealtimeSync } from '../../hooks/useFirestoreRealtimeSync';
import { getAdminCache, setAdminCache } from '../../utils/adminDataCache';
import {
  BookOpen,
  Plus,
  Search,
  Edit2,
  Trash2,
  X,
  Loader2,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';

interface LMSCourse {
  id: string;
  courseCode: string;
  title: string;
  domain: string;
  type: string;
  status: string;
  description?: string;
  modulesCount?: number;
  createdAt?: string;
}

export const AdminLMS: React.FC = () => {
  const initialCourses = getAdminCache<LMSCourse[]>('admin_lms_courses') || [];
  const [courses, setCourses] = useState<LMSCourse[]>(() => initialCourses);
  const [loading, setLoading] = useState(() => initialCourses.length === 0);
  const [domainFilter, setDomainFilter] = useState('All');
  const [typeFilter, setTypeFilter] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingCourse, setEditingCourse] = useState<LMSCourse | null>(null);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  const [formData, setFormData] = useState({
    courseCode: '',
    title: '',
    domain: 'AI & Machine Learning',
    type: 'Course',
    status: 'Active',
    description: '',
    modulesCount: 6,
  });

  const showToast = (message: string, type: 'success' | 'error' = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4000);
  };

  const fetchCourses = async (silent = false) => {
    const existingCached = getAdminCache<LMSCourse[]>('admin_lms_courses');
    try {
      if (!silent && courses.length === 0 && !existingCached) setLoading(true);
      const res = await api.getAdminLMS();
      if (res && res.success && Array.isArray(res.courses)) {
        setCourses(res.courses);
        setAdminCache('admin_lms_courses', res.courses);
      } else if (!existingCached && courses.length === 0) {
        setCourses([]);
      }
    } catch (err: any) {
      console.error('Failed to load LMS courses:', err);
      if (!existingCached && courses.length === 0) {
        setCourses([]);
        showToast(err.message || 'Failed to load LMS content', 'error');
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchCourses(initialCourses.length > 0);
  }, []);

  useFirestoreRealtimeSync(['learningMaterials'], () => {
    fetchCourses(true);
  });

  const openAddModal = () => {
    setEditingCourse(null);
    setFormData({
      courseCode: '',
      title: '',
      domain: 'AI & Machine Learning',
      type: 'Course',
      status: 'Active',
      description: '',
      modulesCount: 6,
    });
    setModalOpen(true);
  };

  const openEditModal = (course: LMSCourse) => {
    setEditingCourse(course);
    setFormData({
      courseCode: course.courseCode || '',
      title: course.title || '',
      domain: course.domain || 'AI & Machine Learning',
      type: course.type || 'Course',
      status: course.status || 'Active',
      description: course.description || '',
      modulesCount: Number(course.modulesCount) || 0,
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (!formData.title.trim()) {
      showToast('Course title is required', 'error');
      return;
    }
    try {
      setSaving(true);
      const res = editingCourse
        ? await api.updateAdminLMS(editingCourse.id, formData)
        : await api.addAdminLMS(formData);
      if (res && res.success) {
        showToast(editingCourse ? 'Course updated successfully' : 'Course created successfully');
        setModalOpen(false);
        await fetchCourses();
      } else {
        showToast(res?.message || 'Failed to save course', 'error');
      }
    } catch (err: any) {
      showToast(err.message || 'Failed to save course', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (course: LMSCourse) => {
    if (!window.confirm(`Delete learning material "${course.title}"?`)) return;
    try {
      const res = await api.deleteAdminLMS(course.id);
      if (res && res.success) {
        showToast(`Deleted "${course.title}"`);
        await fetchCourses();
      } else {
        showToast(res?.message || 'Failed to delete course', 'error');
      }
    } catch (err: any) {
      showToast(err.message || 'Failed to delete course', 'error');
    }
  };

  const uniqueDomains = Array.from(new Set(courses.map((c) => c.domain).filter(Boolean)));
  const filteredCourses = courses.filter((c) => {
    const matchesDomain = domainFilter === 'All' || c.domain === domainFilter;
    const matchesType = typeFilter === 'All' || c.type === typeFilter;
    const q = searchQuery.trim().toLowerCase();
    const matchesQuery =
      !q ||
      (c.title && c.title.toLowerCase().includes(q)) ||
      (c.courseCode && c.courseCode.toLowerCase().includes(q)) ||
      (c.domain && c.domain.toLowerCase().includes(q));
    return matchesDomain && matchesType && matchesQuery;
  });

  return (
    <div className="space-y-6">
      {toast && (
        <div
          className={`fixed top-5 right-5 z-50 px-4 py-3 rounded-xl shadow-lg text-xs font-bold flex items-center gap-2 border ${toast.type === 'success'
            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
            : 'bg-red-50 text-red-800 border-red-200'
            }`}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          ) : (
            <AlertCircle className="w-4 h-4 text-red-600" />
          )}
          <span>{toast.message}</span>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-[#10264B]">
            Content &amp; Learning Management (LMS)
          </h1>
          <p className="text-xs text-gray-500 mt-0.5">
            Manage real courses, study materials and learning content stored in the database.
          </p>
        </div>
        <button
          type="button"
          onClick={openAddModal}
          className="px-4 py-2.5 bg-[#F47716] hover:bg-[#DC660E] text-white font-bold text-xs rounded-lg shadow-sm transition-all flex items-center space-x-1.5 self-start sm:self-auto cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Add Course</span>
        </button>
      </div>

      {/* Filter Bar */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm flex flex-col sm:flex-row gap-3 text-xs">
        <select
          value={domainFilter}
          onChange={(e) => setDomainFilter(e.target.value)}
          className="px-3 py-2 bg-slate-50 border border-gray-300 rounded-lg focus:outline-none text-gray-700 font-medium"
        >
          <option value="All">Domain: All</option>
          {uniqueDomains.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>

        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="px-3 py-2 bg-slate-50 border border-gray-300 rounded-lg focus:outline-none text-gray-700 font-medium"
        >
          <option value="All">Type: All</option>
          <option value="Course">Course</option>
          <option value="Study Material">Study Material</option>
          <option value="Practice Test">Practice Test</option>
        </select>

        <div className="relative flex-1">
          <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-2.5" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search course title or code..."
            className="w-full pl-9 pr-3.5 py-2 bg-slate-50 border border-gray-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-[#F47716]"
          />
        </div>
      </div>

      {/* Table */}
      <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
        {loading ? (
          <div className="py-16 text-center">
            <Loader2 className="w-7 h-7 animate-spin text-[#F47716] mx-auto" />
            <p className="text-xs text-gray-500 mt-2">Loading learning content...</p>
          </div>
        ) : filteredCourses.length === 0 ? (
          <div className="py-16 text-center space-y-2 px-4">
            <BookOpen className="w-10 h-10 text-gray-300 mx-auto" />
            <p className="text-sm font-bold text-[#10264B]">No LMS courses or study materials yet</p>
            <p className="text-xs text-gray-500">
              Click &ldquo;Add Course&rdquo; to publish real learning materials to the database.
            </p>
          </div>
        ) : (
          <div className="w-full">
            <table className="w-full table-fixed text-left text-xs">
              <thead className="bg-slate-50 text-gray-600 font-semibold uppercase tracking-wider text-[10.5px] border-b border-gray-200">
                <tr>
                  <th className="py-3 px-4 w-[15%]">Course ID</th>
                  <th className="py-3 px-4 w-[28%]">Course Title</th>
                  <th className="py-3 px-4 w-[21%]">Domain</th>
                  <th className="py-3 px-4 w-[14%]">Type</th>
                  <th className="py-3 px-4 w-[12%]">Status</th>
                  <th className="py-3 px-4 text-right w-[10%]">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredCourses.map((c) => (
                  <tr key={c.id || c.courseCode} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-4 px-6 font-mono font-bold text-[#F47716]">{c.courseCode}</td>
                    <td className="py-4 px-6 font-bold text-[#10264B]">{c.title}</td>
                    <td className="py-4 px-6 text-gray-600">{c.domain}</td>
                    <td className="py-4 px-6 text-gray-600 font-medium">{c.type}</td>
                    <td className="py-4 px-6">
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${c.status === 'Active'
                          ? 'bg-green-50 text-green-700 border-green-200'
                          : 'bg-gray-100 text-gray-600 border-gray-200'
                          }`}
                      >
                        {c.status}
                      </span>
                    </td>
                    <td className="py-4 px-6 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditModal(c)}
                          className="p-1.5 rounded text-gray-400 hover:text-[#10264B] hover:bg-slate-100 cursor-pointer"
                          title="Edit course"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(c)}
                          className="p-1.5 rounded text-gray-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                          title="Delete course"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-gray-200 shadow-2xl w-full max-w-lg overflow-hidden">
            <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between">
              <h3 className="font-bold text-sm text-[#10264B]">
                {editingCourse ? 'Edit Learning Material' : 'Add New Learning Material'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 rounded-lg text-[#F47716] hover:bg-orange-50 cursor-pointer"
              >
                <X className="w-4 h-4 text-[#F47716] stroke-[3]" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-6 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Course Code</label>
                  <input
                    type="text"
                    value={formData.courseCode}
                    onChange={(e) => setFormData({ ...formData, courseCode: e.target.value })}
                    placeholder="e.g. LMS-AI-01"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-[#F47716]"
                  />
                </div>
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Modules Count</label>
                  <input
                    type="number"
                    min={0}
                    value={formData.modulesCount}
                    onChange={(e) =>
                      setFormData({ ...formData, modulesCount: Number(e.target.value) || 0 })
                    }
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-[#F47716]"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-gray-700 mb-1">Title *</label>
                <input
                  type="text"
                  required
                  value={formData.title}
                  onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                  placeholder="Enter course or study material title"
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-[#F47716]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Domain</label>
                  <input
                    type="text"
                    value={formData.domain}
                    onChange={(e) => setFormData({ ...formData, domain: e.target.value })}
                    placeholder="e.g. Software Testing"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-[#F47716]"
                  />
                </div>
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Type</label>
                  <select
                    value={formData.type}
                    onChange={(e) => setFormData({ ...formData, type: e.target.value })}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-[#F47716]"
                  >
                    <option value="Course">Course</option>
                    <option value="Study Material">Study Material</option>
                    <option value="Practice Test">Practice Test</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Status</label>
                  <select
                    value={formData.status}
                    onChange={(e) => setFormData({ ...formData, status: e.target.value })}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-[#F47716]"
                  >
                    <option value="Active">Active</option>
                    <option value="Draft">Draft</option>
                    <option value="Archived">Archived</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-bold text-gray-700 mb-1">Description</label>
                <textarea
                  rows={3}
                  value={formData.description}
                  onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                  placeholder="Optional description..."
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-[#F47716]"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-gray-300 text-gray-700 font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-lg bg-[#F47716] hover:bg-[#DC660E] text-white font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{editingCourse ? 'Update' : 'Save Course'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
