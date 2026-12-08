import React, { useEffect, useState } from 'react';
import { Calendar, Clock, Loader2, CheckCircle2, X } from 'lucide-react';
import { api } from '../../services/api';

export const EventsWebinars: React.FC = () => {
  const [events, setEvents] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedEvent, setSelectedEvent] = useState<any | null>(null);
  const [form, setForm] = useState({ fullName: '', email: '', organization: '' });
  const [submitting, setSubmitting] = useState(false);
  const [confirmedMsg, setConfirmedMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    let active = true;
    api
      .getEvents()
      .then((res) => {
        if (active && res?.success && Array.isArray(res.events)) {
          setEvents(res.events);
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

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEvent) return;
    try {
      setSubmitting(true);
      setErrorMsg('');
      const res = await api.registerEvent({
        eventId: selectedEvent.id,
        eventTitle: selectedEvent.title,
        ...form,
      });
      if (res?.success) {
        setConfirmedMsg(`Registered for "${selectedEvent.title}". Details saved to our event registry.`);
        setSelectedEvent(null);
        setForm({ fullName: '', email: '', organization: '' });
      } else {
        setErrorMsg(res?.message || 'Unable to register.');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to register.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-10">
      <div className="text-center max-w-2xl mx-auto space-y-2">
        <span className="text-xs font-bold text-[#F47716] uppercase tracking-wider">Community Knowledge</span>
        <h1 className="text-3xl font-extrabold text-[#10264B]">Events & Webinars</h1>
        <p className="text-xs sm:text-sm text-gray-500">
          Join our live masterclasses, hands-on workshops and certification drives with global industry leaders.
        </p>
      </div>

      {confirmedMsg && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-3 rounded-xl text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
          <span>{confirmedMsg}</span>
        </div>
      )}

      {loading ? (
        <div className="py-12 text-center">
          <Loader2 className="w-7 h-7 animate-spin text-[#F47716] mx-auto" />
        </div>
      ) : events.length === 0 ? (
        <div className="bg-white rounded-xl border border-gray-200 p-8 text-center text-xs text-gray-500">
          No upcoming events scheduled in database.
        </div>
      ) : (
        <div className="space-y-4">
          {events.map((ev) => (
            <div
              key={ev.id || ev.title}
              className="bg-white rounded-xl border border-gray-200 p-6 shadow-sm hover:shadow-md transition-shadow flex flex-col md:flex-row md:items-center justify-between gap-6"
            >
              <div className="space-y-2">
                <div className="flex items-center space-x-2">
                  <span className="px-2.5 py-0.5 bg-orange-100 text-[#F47716] text-[11px] font-bold rounded-full flex items-center space-x-1">
                    <span className="w-1.5 h-1.5 bg-[#F47716] rounded-full animate-ping"></span>
                    <span>{ev.type}</span>
                  </span>
                  <span className="text-xs text-gray-400 font-medium">• {ev.speaker}</span>
                </div>
                <h3 className="text-base sm:text-lg font-bold text-[#10264B]">{ev.title}</h3>
                {ev.description && <p className="text-xs text-gray-500 max-w-2xl">{ev.description}</p>}
                <div className="flex items-center space-x-4 text-xs text-gray-600 pt-1 font-medium">
                  <div className="flex items-center space-x-1.5">
                    <Calendar className="w-4 h-4 text-[#F47716]" />
                    <span>{ev.date}</span>
                  </div>
                  <div className="flex items-center space-x-1.5">
                    <Clock className="w-4 h-4 text-[#F47716]" />
                    <span>{ev.time}</span>
                  </div>
                </div>
              </div>

              <div className="flex-shrink-0">
                <button
                  onClick={() => {
                    setConfirmedMsg('');
                    setErrorMsg('');
                    setSelectedEvent(ev);
                  }}
                  className="w-full md:w-auto px-6 py-2.5 bg-[#F47716] hover:bg-[#DC660E] text-white font-bold text-xs rounded-lg shadow-sm transition-colors cursor-pointer"
                >
                  Free Registration
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {selectedEvent && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-bold text-[#10264B]">Event Registration</h3>
                <p className="text-xs text-[#F47716] font-semibold">{selectedEvent.title}</p>
              </div>
              <button onClick={() => setSelectedEvent(null)} className="text-gray-400 hover:text-gray-700 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            {errorMsg && <p className="text-xs text-rose-600 bg-rose-50 px-3 py-2 rounded-lg">{errorMsg}</p>}
            <form onSubmit={handleRegister} className="space-y-3">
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
                placeholder="Organization / University (optional)"
                value={form.organization}
                onChange={(e) => setForm({ ...form, organization: e.target.value })}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-xs"
              />
              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 bg-[#F47716] hover:bg-[#DC660E] text-white text-xs font-bold rounded-lg transition-colors cursor-pointer"
              >
                {submitting ? 'Registering...' : 'Confirm Registration'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
