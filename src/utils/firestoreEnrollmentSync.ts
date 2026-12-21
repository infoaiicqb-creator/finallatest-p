import { collection, doc, getDoc, getDocs, limit, query, setDoc, where } from 'firebase/firestore';
import { db as firestoreWebDb } from '../config/firebase';

const stripUndefined = (obj: Record<string, any>) => {
  const out: Record<string, any> = {};
  Object.entries(obj || {}).forEach(([k, v]) => {
    if (v !== undefined) out[k] = v;
  });
  return out;
};

/**
 * Mirrors cryptographically server-verified Razorpay payment & enrollment documents
 * directly to Firestore (aiicqb / defalut) via Firebase Web SDK so live production
 * persistence still lands in Firestore even if serverless Admin SDK env vars are pending.
 */
export async function syncVerifiedPaymentToClientFirestore(resData: any) {
  if (!resData || !resData.success) return;
  try {
    const writes: Promise<any>[] = [];
    if (resData.examEnrollment?.id) {
      writes.push(
        setDoc(
          doc(firestoreWebDb, 'examEnrollments', String(resData.examEnrollment.id)),
          stripUndefined({ ...resData.examEnrollment, syncedByClientAt: new Date().toISOString() }),
          { merge: true }
        )
      );
    }
    if (resData.payment?.id) {
      writes.push(
        setDoc(
          doc(firestoreWebDb, 'payments', String(resData.payment.id)),
          stripUndefined(resData.payment),
          { merge: true }
        )
      );
    }
    if (resData.enrollment?.id) {
      writes.push(
        setDoc(
          doc(firestoreWebDb, 'enrollments', String(resData.enrollment.id)),
          stripUndefined(resData.enrollment),
          { merge: true }
        )
      );
    }
    if (resData.schedule?.id) {
      writes.push(
        setDoc(
          doc(firestoreWebDb, 'examSchedules', String(resData.schedule.id)),
          stripUndefined(resData.schedule),
          { merge: true }
        )
      );
    }
    if (resData.registration?.id) {
      writes.push(
        setDoc(
          doc(firestoreWebDb, 'examRegistrations', String(resData.registration.id)),
          stripUndefined(resData.registration),
          { merge: true }
        )
      );
    }
    if (resData.invoice?.id) {
      writes.push(
        setDoc(
          doc(firestoreWebDb, 'invoices', String(resData.invoice.id)),
          stripUndefined(resData.invoice),
          { merge: true }
        )
      );
    }
    if (writes.length > 0) {
      await Promise.allSettled(writes);
    }
  } catch (_) {
    // Non-blocking fallback when Firestore client rules restrict direct writes
  }
}

export async function fetchCandidateEnrollmentsFromClientFirestore(uid?: string, email?: string, candidateId?: string) {
  const results = new Map<string, any>();
  const cleanEmail = (email || '').trim().toLowerCase();
  try {
    const queries: Promise<any>[] = [];
    if (uid) {
      queries.push(
        getDocs(query(collection(firestoreWebDb, 'examEnrollments'), where('candidateUid', '==', uid), limit(50))).catch(() => null)
      );
    }
    if (cleanEmail) {
      queries.push(
        getDocs(query(collection(firestoreWebDb, 'examEnrollments'), where('candidateEmail', '==', cleanEmail), limit(50))).catch(() => null)
      );
    }
    if (candidateId) {
      queries.push(
        getDocs(query(collection(firestoreWebDb, 'examEnrollments'), where('candidateId', '==', candidateId), limit(50))).catch(() => null)
      );
    }
    const snaps = await Promise.all(queries);
    for (const snap of snaps) {
      if (!snap || snap.empty) continue;
      snap.docs.forEach((d: any) => {
        results.set(d.id, { id: d.id, ...d.data() });
      });
    }
  } catch (_) {}
  return Array.from(results.values());
}

export async function syncCertificateToClientFirestore(certificate: any) {
  if (!certificate || !(certificate.id || certificate.certificateNo)) return;
  try {
    const docId = String(certificate.id || certificate.certificateNo);
    await setDoc(
      doc(firestoreWebDb, 'certificates', docId),
      stripUndefined({ ...certificate, syncedByClientAt: new Date().toISOString() }),
      { merge: true }
    );
  } catch (_) {}
}

export async function fetchCandidateCertificatesFromClientFirestore(uid?: string, email?: string, candidateId?: string) {
  const results = new Map<string, any>();
  const cleanEmail = (email || '').trim().toLowerCase();
  try {
    const queries: Promise<any>[] = [];
    if (uid) {
      queries.push(
        getDocs(query(collection(firestoreWebDb, 'certificates'), where('candidateUid', '==', uid), limit(50))).catch(() => null)
      );
    }
    if (cleanEmail) {
      queries.push(
        getDocs(query(collection(firestoreWebDb, 'certificates'), where('candidateEmail', '==', cleanEmail), limit(50))).catch(() => null)
      );
    }
    if (candidateId) {
      queries.push(
        getDocs(query(collection(firestoreWebDb, 'certificates'), where('candidateId', '==', candidateId), limit(50))).catch(() => null)
      );
    }
    const snaps = await Promise.all(queries);
    for (const snap of snaps) {
      if (!snap || snap.empty) continue;
      snap.docs.forEach((d: any) => {
        const data = d.data() || {};
        const key = String(data.certificateNo || data.certificateNumber || d.id);
        results.set(key, { id: d.id, ...data });
      });
    }
  } catch (_) {}
  return Array.from(results.values());
}

export async function fetchCandidatePaymentsFromClientFirestore(uid?: string, email?: string, candidateId?: string) {
  const results = new Map<string, any>();
  const cleanEmail = (email || '').trim().toLowerCase();
  try {
    const queries: Promise<any>[] = [];
    if (uid) {
      queries.push(
        getDocs(query(collection(firestoreWebDb, 'payments'), where('candidateUid', '==', uid), limit(50))).catch(() => null)
      );
    }
    if (cleanEmail) {
      queries.push(
        getDocs(query(collection(firestoreWebDb, 'payments'), where('candidateEmail', '==', cleanEmail), limit(50))).catch(() => null)
      );
    }
    if (candidateId) {
      queries.push(
        getDocs(query(collection(firestoreWebDb, 'payments'), where('candidateId', '==', candidateId), limit(50))).catch(() => null)
      );
    }
    const snaps = await Promise.all(queries);
    for (const snap of snaps) {
      if (!snap || snap.empty) continue;
      snap.docs.forEach((d: any) => {
        results.set(d.id, { id: d.id, ...d.data() });
      });
    }
  } catch (_) {}
  return Array.from(results.values());
}

/**
 * Fetches live platform statistics directly from Firestore Web SDK
 * (`systemSettings/general`, `certifications`, `certificates`, `examEnrollments`)
 * as a zero-hardcode fallback if the serverless backend container is cold.
 */
export async function fetchSiteStatsFromClientFirestore() {
  try {
    const [generalSnap, certsSnap, certificatesSnap, enrollmentsSnap] = await Promise.all([
      getDoc(doc(firestoreWebDb, 'systemSettings', 'general')).catch(() => null),
      getDocs(collection(firestoreWebDb, 'certifications')).catch(() => null),
      getDocs(collection(firestoreWebDb, 'certificates')).catch(() => null),
      getDocs(collection(firestoreWebDb, 'examEnrollments')).catch(() => null),
    ]);
    const g = generalSnap?.exists() ? generalSnap.data() || {} : {};
    const activeCertsCount = certsSnap
      ? certsSnap.docs.filter((d: any) => {
          const st = d.data()?.status;
          return !st || st === 'Active';
        }).length
      : 0;
    const certificatesCount = certificatesSnap ? certificatesSnap.size : 0;
    const completedExamsCount = enrollmentsSnap
      ? enrollmentsSnap.docs.filter((d: any) => String(d.data()?.examStatus || '').toUpperCase() === 'COMPLETED').length
      : 0;

    return {
      certifiedProfessionals: certificatesCount + Number(g.baseProfessionalsCount || 0),
      countriesCount: Number(g.baseCountriesCount || 0),
      activeCertifications: Math.max(activeCertsCount, Number(g.baseCertificationsCount || 0)),
      examsDelivered: completedExamsCount + Number(g.baseExamsCount || 0),
      satisfactionRate: Number(g.satisfactionRate || 0),
    };
  } catch (_) {
    return null;
  }
}

export async function loadResolvedSiteStats(fetchSiteConfig: () => Promise<any>) {
  try {
    const res = await fetchSiteConfig().catch(() => null);
    let stats = res?.success && res.stats ? res.stats : null;
    if (!stats || Number(stats.satisfactionRate ?? 0) === 0 || Number(stats.examsDelivered ?? 0) === 0) {
      const fsStats = await fetchSiteStatsFromClientFirestore();
      if (fsStats) {
        stats = {
          certifiedProfessionals: Math.max(Number(stats?.certifiedProfessionals ?? 0), fsStats.certifiedProfessionals),
          countriesCount: Math.max(Number(stats?.countriesCount ?? 0), fsStats.countriesCount),
          activeCertifications: Math.max(Number(stats?.activeCertifications ?? 0), fsStats.activeCertifications),
          examsDelivered: Math.max(Number(stats?.examsDelivered ?? 0), fsStats.examsDelivered),
          satisfactionRate: Math.max(Number(stats?.satisfactionRate ?? 0), fsStats.satisfactionRate),
        };
      }
    }
    return stats;
  } catch (_) {
    return await fetchSiteStatsFromClientFirestore();
  }
}
