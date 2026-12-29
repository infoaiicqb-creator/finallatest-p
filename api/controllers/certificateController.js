import crypto from 'crypto';
import QRCode from 'qrcode';
import db from '../config/db.js';
import { syncDocToFirestore } from '../config/firebase.js';
import { hydrateCandidateStateFromFirestore, matchesCandidateEnrollment, matchesRecordLevel } from '../services/examEnrollmentService.js';
import { generateCertificate, ensureCandidateCertificates } from '../services/certificateService.js';
import { logAudit } from '../middleware/auth.js';
import { resolveOrCreateCanonicalCandidateId } from '../services/candidateIdService.js';

function extractVerificationQueryId(rawParam) {
  let cleanNo = '';
  try {
    cleanNo = decodeURIComponent(String(rawParam || '')).trim();
  } catch (_) {
    cleanNo = String(rawParam || '').trim();
  }

  if (cleanNo.includes('id=')) {
    const match = cleanNo.match(/[?&]id=([^&]+)/) || cleanNo.match(/id=([^&]+)/);
    if (match) {
      try {
        cleanNo = decodeURIComponent(match[1]).trim();
      } catch (_) {
        cleanNo = match[1].trim();
      }
    }
  }
  if (cleanNo.startsWith('http://') || cleanNo.startsWith('https://')) {
    try {
      const u = new URL(cleanNo);
      const qId = u.searchParams.get('id');
      if (qId) {
        cleanNo = qId.trim();
      } else {
        const segments = u.pathname.split('/').filter(Boolean);
        if (segments.length > 0) {
          cleanNo = decodeURIComponent(segments[segments.length - 1]).trim();
        }
      }
    } catch (_) {}
  }
  return cleanNo;
}

function computeCertificateStanding(cert) {
  const statusStr = String(cert?.status || cert?.certificateStatus || '').trim();
  const isRevoked = statusStr === 'Revoked';
  const rawExpiry = cert?.expiryDate || cert?.validUntil;
  const expiryDateObj = rawExpiry ? new Date(rawExpiry) : null;
  const isExpiredByDate = expiryDateObj && !Number.isNaN(expiryDateObj.getTime()) && expiryDateObj < new Date();
  const isExpired = statusStr === 'Expired' || (!isRevoked && Boolean(isExpiredByDate));
  const isIssued = !isRevoked && !isExpired && (statusStr === 'Issued' || !statusStr);
  const effectiveStatus = isRevoked ? 'Revoked' : isExpired ? 'Expired' : 'Issued';

  return { isIssued, isRevoked, isExpired, effectiveStatus };
}

function computeVerificationHash(cert, effectiveStatus) {
  const certNo = cert?.certificateNo || cert?.certificateNumber || cert?.id || '';
  const payload = [
    certNo,
    cert?.candidateId || '',
    cert?.candidateName || '',
    cert?.certificationCode || '',
    cert?.issueDate || '',
    effectiveStatus || '',
  ].join('|');
  return crypto.createHash('sha256').update(payload).digest('hex');
}

async function formatVerifiedCertificate(cert) {
  const { isIssued, isRevoked, isExpired, effectiveStatus } = computeCertificateStanding(cert);
  const certNo = cert.certificateNo || cert.certificateNumber || cert.id || cert.certificateId;
  const verificationUrl =
    cert.verificationUrl || `https://aiicqb.org/verify?id=${encodeURIComponent(certNo)}`;
  let qrCodeDataUrl = cert.qrCodeDataUrl || null;
  if (!qrCodeDataUrl) {
    try {
      qrCodeDataUrl = await QRCode.toDataURL(verificationUrl, {
        width: 240,
        margin: 1,
        color: { dark: '#041E54', light: '#FFFFFF' },
      });
    } catch (_) {}
  }

  return {
    id: cert.id || cert.certificateId,
    certificateId: cert.certificateId || cert.id,
    certificateNo: certNo,
    certificateNumber: cert.certificateNumber || certNo,
    candidateName: cert.candidateName,
    candidateId: cert.candidateId,
    candidateEmail: cert.candidateEmail,
    certificationName: cert.certificationName,
    certificationCode: cert.certificationCode,
    certificationLevel: cert.certificationLevel || cert.credentialLevel || null,
    credentialLevel: cert.credentialLevel || cert.certificationLevel || null,
    grade: cert.grade || null,
    examScore: cert.examScore !== undefined ? cert.examScore : (cert.score !== undefined ? cert.score : null),
    score: cert.score !== undefined ? cert.score : (cert.examScore !== undefined ? cert.examScore : null),
    issueDate: cert.issueDateFormatted || cert.issueDate,
    expiryDate: cert.validUntilFormatted || cert.validUntil || cert.expiryDate,
    validUntil: cert.validUntilFormatted || cert.validUntil || cert.expiryDate,
    status: effectiveStatus,
    certificateStatus: effectiveStatus,
    isValid: isIssued,
    isRevoked,
    isExpired,
    certificatePdfUrl:
      cert.certificatePdfUrl || `/api/certificates/download/${encodeURIComponent(certNo)}`,
    revocationReason:
      cert.revocationReason ||
      (isRevoked ? 'Credential revoked by AIICQB Academic & Certification Council.' : null),
    revokedAt: cert.revokedAt || null,
    qrCodeDataUrl,
    verificationUrl,
    verificationHash: computeVerificationHash(cert, effectiveStatus),
    createdTimestamp: cert.createdTimestamp || cert.createdAt,
    issuer: cert.issuer || 'AIICQB (AI International Certification & Qualification Board)',
    disclaimer: cert.disclaimer || null,
  };
}

export async function getCandidateCertificates(req, res) {
  try {
    const uid = req.user.uid;
    const candidateId = req.user.candidateId;
    const email = req.user.email?.toLowerCase();
    await Promise.all([
      db.hydrateCollections(['certifications', 'examLevels', 'systemSettings']),
      hydrateCandidateStateFromFirestore(uid, candidateId, email),
    ]);

    const list = await ensureCandidateCertificates({
      uid,
      email,
      candidateId,
      fullName: req.user.fullName,
      skipFullHydration: true,
    });

    const normalized = list.map(c => ({
      ...c,
      certificateNo: c.certificateNo || c.certificateNumber,
      certificateNumber: c.certificateNumber || c.certificateNo,
    }));

    return res.json({ success: true, count: normalized.length, certificates: normalized });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to fetch certificates' });
  }
}

export async function verifyCertificate(req, res) {
  try {
    // Hydrate only primary certificate & directory collections first; avoid hydrating 9 collections up front
    await db.hydrateCollections([
      'certificates',
      'systemSettings',
      'candidates',
      'users',
    ]);
    const { certificateNo } = req.params;
    if (!certificateNo) {
      return res.status(400).json({ success: false, message: 'Certificate ID or Candidate ID is required' });
    }

    const cleanNo = extractVerificationQueryId(certificateNo);
    const cleanLower = cleanNo.toLowerCase();
    const cleanNorm = cleanLower.replace(/[^a-z0-9]/g, '');

    if (!cleanNo) {
      return res.status(400).json({ success: false, message: 'Certificate ID or Candidate ID is required' });
    }

    const forwardedFor = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    const ipAddress = forwardedFor || req.ip || req.connection?.remoteAddress || '';
    const userAgent = req.headers['user-agent'] || 'Unknown';
    const verifiedAt = new Date().toISOString();
    const verificationRefId = `VER-${Date.now().toString(36).toUpperCase()}-${crypto
      .createHash('sha256')
      .update(`${cleanNo}|${verifiedAt}`)
      .digest('hex')
      .slice(0, 6)
      .toUpperCase()}`;

    const allCerts = () => db.getCollection('certificates') || [];
    const normStr = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '');

    let matchedBy = 'certificateId';
    let matchedCertificates = [];

    // 1. Exact Certificate ID / Certificate Number / Document ID match
    const exactCertMatches = allCerts().filter(c => {
      if (!c) return false;
      const certNo = String(c.certificateNo || c.certificateNumber || '').trim();
      const idVal = String(c.id || c.certificateId || '').trim();
      return (
        certNo.toLowerCase() === cleanLower ||
        normStr(certNo) === cleanNorm ||
        idVal.toLowerCase() === cleanLower ||
        (cleanNorm.length > 0 && normStr(idVal) === cleanNorm)
      );
    });

    if (exactCertMatches.length > 0) {
      matchedCertificates = exactCertMatches;
      matchedBy = 'certificateId';
    }

    // 2. Check Candidate ID / Email / UID in candidates & users directory
    let candidateUser =
      db.findOne(
        'candidates',
        c =>
          c &&
          ((c.candidateId &&
            (String(c.candidateId).toLowerCase() === cleanLower || normStr(c.candidateId) === cleanNorm)) ||
            (c.email && String(c.email).toLowerCase() === cleanLower) ||
            (c.uid && String(c.uid).toLowerCase() === cleanLower))
      ) ||
      db.findOne(
        'users',
        u =>
          u &&
          ((u.candidateId &&
            (String(u.candidateId).toLowerCase() === cleanLower || normStr(u.candidateId) === cleanNorm)) ||
            (u.email && String(u.email).toLowerCase() === cleanLower) ||
            (u.uid && String(u.uid).toLowerCase() === cleanLower))
      );

    if (matchedCertificates.length === 0 && (candidateUser || cleanLower.startsWith('aiicqb-') || cleanLower.startsWith('aicqb-') || cleanLower.includes('@'))) {
      await db.hydrateCollections(['results', 'examSchedules', 'enrollments', 'examEnrollments']);
      if (candidateUser) {
        await ensureCandidateCertificates({
          uid: candidateUser.uid || candidateUser.id,
          email: candidateUser.email,
          candidateId: candidateUser.candidateId,
          fullName: candidateUser.fullName,
        });
      }

      const targetUid = candidateUser?.uid || candidateUser?.id || '';
      const targetCid = candidateUser?.candidateId || (!cleanLower.includes('@') ? cleanNo : '');
      const targetEmail = candidateUser?.email || (cleanLower.includes('@') ? cleanLower : '');

      matchedCertificates = allCerts().filter(c => {
        if (!c) return false;
        if (candidateUser && matchesCandidateEnrollment(c, targetUid, targetCid, targetEmail)) {
          return true;
        }
        const candId = String(c.candidateId || '').trim();
        const candEmail = String(c.candidateEmail || '').toLowerCase().trim();
        return (
          (candId && (candId.toLowerCase() === cleanLower || normStr(candId) === cleanNorm)) ||
          (candEmail && candEmail === cleanLower)
        );
      });

      if (matchedCertificates.length > 0 || candidateUser) {
        matchedBy = cleanLower.includes('@') ? 'email' : 'candidateId';
      }
    }

    // 3. Fallback partial / verificationUrl match if still empty
    if (matchedCertificates.length === 0 && cleanNorm.length >= 6) {
      matchedCertificates = allCerts().filter(c => {
        if (!c) return false;
        const certNoNorm = normStr(c.certificateNo || c.certificateNumber);
        const candIdNorm = normStr(c.candidateId);
        return (
          (certNoNorm && (certNoNorm.includes(cleanNorm) || cleanNorm.includes(certNoNorm))) ||
          (candIdNorm && candIdNorm.includes(cleanNorm)) ||
          (c.verificationUrl && c.verificationUrl.toLowerCase().includes(cleanLower))
        );
      });
      if (matchedCertificates.length > 0) {
        matchedBy = 'verificationUrl';
      }
    }

    // Deduplicate and order matched certificates (Issued first, then latest issueDate)
    const seenCertKeys = new Set();
    const dedupedCerts = [];
    for (const c of matchedCertificates) {
      const key = String(c.certificateNo || c.certificateNumber || c.id || '').toUpperCase();
      if (!key || seenCertKeys.has(key)) continue;
      seenCertKeys.add(key);
      dedupedCerts.push(c);
    }

    dedupedCerts.sort((a, b) => {
      const sa = computeCertificateStanding(a);
      const sb = computeCertificateStanding(b);
      if (sa.isIssued !== sb.isIssued) return sa.isIssued ? -1 : 1;
      const ta = new Date(a.issueDate || a.createdAt || 0).getTime();
      const tb = new Date(b.issueDate || b.createdAt || 0).getTime();
      return tb - ta;
    });

    // If Candidate ID exists in registry but has 0 issued certificates yet
    if (dedupedCerts.length === 0 && candidateUser) {
      const targetUid = candidateUser.uid || candidateUser.id || '';
      const targetCid = candidateUser.candidateId || cleanNo;
      const targetEmail = (candidateUser.email || '').toLowerCase();

      const allEnr = [
        ...(db.getCollection('enrollments') || []),
        ...(db.getCollection('examEnrollments') || []),
      ].filter(e => matchesCandidateEnrollment(e, targetUid, targetCid, targetEmail));

      const activeEnrollmentsCount = allEnr.filter(e => {
        const st = String(e.enrollmentStatus || e.status || '').toUpperCase();
        return st === 'ACTIVE' || st === 'PAID' || st === 'ENROLLED' || st === 'IN_PROGRESS';
      }).length;

      const candidateSummary = {
        candidateId: candidateUser.candidateId || cleanNo,
        fullName: candidateUser.fullName || 'AIICQB Registered Candidate',
        activeEnrollmentsCount,
        totalCertificatesCount: 0,
      };

      const logDoc = db.addDoc('certificateVerification', {
        certificateNo: cleanNo,
        candidateId: candidateSummary.candidateId,
        candidateName: candidateSummary.fullName,
        certificationName: 'Candidate Standing Check (No Issued Credentials)',
        verifiedAt,
        verificationRefId,
        matchedBy,
        ipAddress,
        userAgent,
        isValid: false,
        status: 'No Certificates Issued Yet',
      });
      syncDocToFirestore('certificateVerification', logDoc.id, logDoc).catch(() => {});

      return res.json({
        success: true,
        isValid: false,
        isRevoked: false,
        isExpired: false,
        candidateFound: true,
        hasIssuedCertificates: false,
        status: 'No Certificates Issued Yet',
        certificateStatus: 'No Certificates Issued Yet',
        message: `Candidate ID ${candidateSummary.candidateId} is registered in the AIICQB directory, but has not earned any issued certificates yet.`,
        candidateProfile: candidateSummary,
        certificate: null,
        certificates: [],
        matchedCount: 0,
        verificationMeta: {
          verificationRefId,
          matchedBy,
          verifiedAt,
          verificationHash: crypto
            .createHash('sha256')
            .update(`${candidateSummary.candidateId}|NO_CERTIFICATES`)
            .digest('hex'),
          registrySource: 'AIICQB Official Registry',
        },
      });
    }

    if (dedupedCerts.length === 0) {
      const logDoc = db.addDoc('certificateVerification', {
        certificateNo: cleanNo,
        candidateName: 'Unknown',
        certificationName: 'Unregistered Record',
        verifiedAt,
        verificationRefId,
        matchedBy,
        ipAddress,
        userAgent,
        isValid: false,
        status: 'Invalid / Not Found',
      });
      syncDocToFirestore('certificateVerification', logDoc.id, logDoc).catch(() => {});

      return res.status(404).json({
        success: false,
        isValid: false,
        candidateFound: false,
        status: 'Invalid / Not Found',
        message: `No certificate or candidate credential found with ID: ${cleanNo}. Please verify the ID and try again.`,
        verificationMeta: {
          verificationRefId,
          matchedBy,
          verifiedAt,
          registrySource: 'AIICQB Official Registry',
        },
      });
    }

    const serializedCerts = await Promise.all(dedupedCerts.map(c => formatVerifiedCertificate(c)));
    const primaryCert = serializedCerts[0];
    const isRevoked = Boolean(primaryCert.isRevoked);
    const isExpired = Boolean(primaryCert.isExpired);
    const isIssued = Boolean(primaryCert.isValid);
    const effectiveStatus = primaryCert.status;

    const candidateProfile = {
      candidateId: primaryCert.candidateId || candidateUser?.candidateId || null,
      fullName: primaryCert.candidateName || candidateUser?.fullName || null,
      totalCertificatesCount: serializedCerts.length,
      activeCertificatesCount: serializedCerts.filter(c => c.isValid).length,
    };

    const logDoc = db.addDoc('certificateVerification', {
      certificateNo: primaryCert.certificateNo,
      candidateId: primaryCert.candidateId || null,
      candidateName: primaryCert.candidateName,
      certificationName: primaryCert.certificationName,
      verifiedAt,
      verificationRefId,
      matchedBy,
      matchedCount: serializedCerts.length,
      verificationHash: primaryCert.verificationHash,
      ipAddress,
      userAgent,
      isValid: isIssued,
      status: isIssued ? 'Valid Record' : isRevoked ? 'Invalid / Revoked' : isExpired ? 'Invalid / Expired' : effectiveStatus,
    });
    syncDocToFirestore('certificateVerification', logDoc.id, logDoc).catch(() => {});

    return res.json({
      success: true,
      isValid: isIssued,
      isRevoked,
      isExpired,
      candidateFound: true,
      hasIssuedCertificates: true,
      status: effectiveStatus,
      certificateStatus: effectiveStatus,
      revocationReason: primaryCert.revocationReason,
      revokedAt: primaryCert.revokedAt,
      message: isIssued
        ? 'Certificate is valid and officially verified in the AIICQB registry.'
        : isRevoked
        ? `Certificate is Revoked. ${primaryCert.revocationReason || ''}`
        : 'Certificate has expired.',
      candidateProfile,
      certificate: primaryCert,
      certificates: serializedCerts,
      matchedCount: serializedCerts.length,
      verificationMeta: {
        verificationRefId,
        matchedBy,
        verifiedAt,
        verificationHash: primaryCert.verificationHash,
        registrySource: 'AIICQB Official Registry',
      },
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error during certificate verification.' });
  }
}

export async function getPublicCertificatesRegistry(req, res) {
  try {
    await db.hydrateCollection('certificates');
    const list = db.getCollection('certificates') || [];
    const publicList = list
      .filter(c => c && c.status === 'Issued')
      .map(c => ({
        certificateNo: c.certificateNo,
        candidateName: c.candidateName,
        candidateId: c.candidateId,
        certificationName: c.certificationName,
        certificationCode: c.certificationCode,
        issueDateFormatted: c.issueDateFormatted || c.issueDate,
        validUntilFormatted: c.validUntilFormatted || c.validUntil,
        status: c.status,
      }))
      .slice(-10)
      .reverse();

    return res.json({ success: true, count: publicList.length, certificates: publicList });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to fetch public registry' });
  }
}

export async function getAllCertificatesAdmin(req, res) {
  try {
    await db.hydrateCollections(['certificates', 'certificateVerification']);
    const list = db.getCollection('certificates');
    const verifications = db.getCollection('certificateVerification');

    return res.json({
      success: true,
      count: list.length,
      certificates: list,
      verificationHistory: verifications.slice(-50).reverse(),
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to fetch certificates' });
  }
}

export async function issueCertificateAdmin(req, res) {
  try {
    const {
      candidateEmail,
      candidateName,
      candidateId,
      certificationId,
      credentialLevel,
      grade,
      score,
      issueDate,
      validUntil,
      certificateNo,
      forceNew = true,
    } = req.body;

    await db.hydrateCollections(['candidates', 'certifications', 'results', 'examAttempts', 'examLevels']);
    let candidate = candidateEmail
      ? db.findOne('candidates', c => c.email && c.email.toLowerCase() === candidateEmail.trim().toLowerCase())
      : (candidateId ? db.findOne('candidates', c => c.candidateId === candidateId) : null);
    let uid = candidate ? candidate.uid : null;
    let candId = candidateId || (candidate ? candidate.candidateId : null);

    const cert = db.findOne('certifications', c => c.id === certificationId || c.code === certificationId);
    if (!cert) {
      return res.status(404).json({ success: false, message: 'Certification not found' });
    }

    const targetLevel = credentialLevel || cert.level || 'Professional Level';
    const cleanEmail = (candidateEmail || candidate?.email || '').trim().toLowerCase();
    const matchingResult = db.findOne('results', r =>
      ((uid && r.candidateUid === uid) ||
        (candId && r.candidateId === candId) ||
        (cleanEmail && r.candidateEmail?.toLowerCase() === cleanEmail)) &&
      (r.certificationId === cert.id || r.certificationCode === cert.code) &&
      matchesRecordLevel(r, targetLevel) &&
      r.passed === true &&
      String(r.examStatus || 'Passed').toLowerCase() === 'passed'
    );

    if (!matchingResult) {
      return res.status(403).json({
        success: false,
        code: 'CERTIFICATE_BLOCKED_NOT_PASSED',
        message: 'You have not passed the examination. Your certificate cannot be generated.',
      });
    }

    const certificate = await generateCertificate({
      candidateUid: uid || matchingResult.candidateUid,
      candidateName: candidateName || (candidate ? candidate.fullName : matchingResult.candidateName || 'Certified Candidate'),
      candidateId: candId || matchingResult.candidateId,
      candidateEmail: cleanEmail || matchingResult.candidateEmail,
      certificationId: cert.id,
      certificationName: cert.name,
      certificationCode: cert.code,
      credentialLevel: matchingResult.certificationLevel || targetLevel,
      domainCode: cert.domainCode || 'AI',
      grade,
      examStatus: 'Passed',
      passed: true,
      percentage: Number(matchingResult.percentage ?? score ?? 0),
      score: Number(matchingResult.score ?? matchingResult.percentage ?? score ?? 0),
      issueDate,
      validUntil,
      certificateNo,
      forceNew,
    });

    logAudit(req, 'ISSUE_CERTIFICATE_MANUAL', 'Certificate Management', `Issued ${certificate.certificateNo} to ${candidateName || cleanEmail}`);
    await db.assertFirestoreSynced();

    return res.status(201).json({ success: true, message: 'Certificate issued successfully', certificate });
  } catch (err) {
    const status = err.message?.includes('not passed') || err.message?.includes('blocked') ? 403 : 500;
    return res.status(status).json({ success: false, message: err.message || 'Failed to issue certificate' });
  }
}

export async function revokeCertificate(req, res) {
  try {
    await db.hydrateCollection('certificates', { force: true });
    const { id } = req.params;
    const { reason } = req.body;

    const cert = db.findOne('certificates', c => c.id === id || c.certificateNo === id);
    if (!cert) {
      return res.status(404).json({ success: false, message: 'Certificate not found' });
    }

    const updated = db.updateDoc('certificates', cert.id, {
      status: 'Revoked',
      revocationReason: reason || 'Administrative compliance action.',
      revokedAt: new Date().toISOString(),
      revokedBy: req.user?.email || 'admin@aiicqb.org',
      updatedAt: new Date().toISOString(),
    });
    await db.assertFirestoreSynced();

    logAudit(req, 'REVOKE_CERTIFICATE', 'Certificate Management', `Revoked ${cert.certificateNo} - Reason: ${reason}`);

    return res.json({ success: true, message: `Certificate ${cert.certificateNo} has been revoked.`, certificate: updated });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to revoke certificate' });
  }
}

export async function reinstateCertificate(req, res) {
  try {
    await db.hydrateCollection('certificates', { force: true });
    const { id } = req.params;

    const cert = db.findOne('certificates', c => c.id === id || c.certificateNo === id);
    if (!cert) {
      return res.status(404).json({ success: false, message: 'Certificate not found' });
    }

    const updated = db.updateDoc('certificates', cert.id, {
      status: 'Issued',
      revocationReason: null,
      revokedAt: null,
      revokedBy: null,
      reinstatedAt: new Date().toISOString(),
      reinstatedBy: req.user?.email || 'admin@aiicqb.org',
      updatedAt: new Date().toISOString(),
    });
    await db.assertFirestoreSynced();

    logAudit(req, 'REINSTATE_CERTIFICATE', 'Certificate Management', `Reinstated ${cert.certificateNo} to Issued`);

    return res.json({ success: true, message: `Certificate ${cert.certificateNo} has been reinstated to Issued.`, certificate: updated });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to reinstate certificate' });
  }
}

export async function suspendCertificateAdmin(req, res) {
  try {
    await db.hydrateCollection('certificates', { force: true });
    const { id } = req.params;
    const { reason = 'Administrative suspension pending review' } = req.body;
    const cert = db.findOne('certificates', c => c.id === id || c.certificateNo === id);
    if (!cert) return res.status(404).json({ success: false, message: 'Certificate not found' });

    const updated = db.updateDoc('certificates', cert.id, {
      status: 'Suspended',
      suspensionReason: reason,
      suspendedAt: new Date().toISOString(),
      suspendedBy: req.user?.email || 'admin@aiicqb.org',
      updatedAt: new Date().toISOString(),
    });
    await db.assertFirestoreSynced();

    logAudit(req, 'SUSPEND_CERTIFICATE', 'Certificate Management', `Suspended ${cert.certificateNo} - Reason: ${reason}`);
    return res.json({ success: true, message: `Certificate ${cert.certificateNo} has been suspended.`, certificate: updated });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to suspend certificate' });
  }
}

export async function approveCertificateAdmin(req, res) {
  try {
    await db.hydrateCollection('certificates', { force: true });
    const { id } = req.params;
    const cert = db.findOne('certificates', c => c.id === id || c.certificateNo === id);
    if (!cert) return res.status(404).json({ success: false, message: 'Certificate not found' });

    const updated = db.updateDoc('certificates', cert.id, {
      status: 'Issued',
      verificationStatus: 'Verified',
      approvedAt: new Date().toISOString(),
      approvedBy: req.user?.email || 'admin@aiicqb.org',
      updatedAt: new Date().toISOString(),
    });
    await db.assertFirestoreSynced();

    logAudit(req, 'APPROVE_CERTIFICATE', 'Certificate Management', `Approved and verified ${cert.certificateNo}`);
    return res.json({ success: true, message: `Certificate ${cert.certificateNo} approved and verified.`, certificate: updated });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to approve certificate' });
  }
}

export async function rejectCertificateAdmin(req, res) {
  try {
    await db.hydrateCollection('certificates', { force: true });
    const { id } = req.params;
    const { reason = 'Verification criteria not satisfied' } = req.body;
    const cert = db.findOne('certificates', c => c.id === id || c.certificateNo === id);
    if (!cert) return res.status(404).json({ success: false, message: 'Certificate not found' });

    const updated = db.updateDoc('certificates', cert.id, {
      status: 'Rejected',
      verificationStatus: 'Rejected',
      rejectionReason: reason,
      rejectedAt: new Date().toISOString(),
      rejectedBy: req.user?.email || 'admin@aiicqb.org',
      updatedAt: new Date().toISOString(),
    });
    await db.assertFirestoreSynced();

    logAudit(req, 'REJECT_CERTIFICATE', 'Certificate Management', `Rejected ${cert.certificateNo} - Reason: ${reason}`);
    return res.json({ success: true, message: `Certificate ${cert.certificateNo} marked as Rejected.`, certificate: updated });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to reject certificate' });
  }
}

export async function getVerificationStatsAdmin(req, res) {
  try {
    await db.hydrateCollections(['certificates', 'certificateVerification']);
    const list = db.getCollection('certificates') || [];
    const verifications = db.getCollection('certificateVerification') || [];

    const now = new Date();
    const todayStr = now.toISOString().split('T')[0];

    const totalIssued = list.filter(c => c.status === 'Issued' || !c.status).length;
    const pendingVerification = list.filter(c => c.status === 'Pending').length;
    const rejectedCertificates = list.filter(c => c.status === 'Rejected').length;
    const suspendedCertificates = list.filter(c => c.status === 'Suspended').length;
    const revokedCertificates = list.filter(c => c.status === 'Revoked').length;

    const expiredCertificates = list.filter(c => {
      if (c.status === 'Expired') return true;
      if (c.validUntil) {
        return new Date(c.validUntil) < now;
      }
      return false;
    }).length;

    const activeCertificates = list.filter(c => {
      const isIssued = c.status === 'Issued' || !c.status;
      const notExpired = !c.validUntil || new Date(c.validUntil) >= now;
      return isIssued && notExpired;
    }).length;

    const requestsToday = verifications.filter(v => {
      const d = v.verifiedAt || v.createdAt || v.timestamp;
      return d && d.startsWith(todayStr);
    }).length;

    // Monthly Verification activity
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const monthlyStats = [];
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth();

    for (let i = 5; i >= 0; i--) {
      const d = new Date(currentYear, currentMonth - i, 1);
      const mIdx = d.getMonth();
      const yr = d.getFullYear();
      const mName = monthNames[mIdx];

      const count = verifications.filter(v => {
        const dateStr = v.verifiedAt || v.createdAt || v.timestamp;
        if (!dateStr) return false;
        const dt = new Date(dateStr);
        return dt.getFullYear() === yr && dt.getMonth() === mIdx;
      }).length;

      const issuedCount = list.filter(c => {
        const dateStr = c.issueDate || c.createdAt;
        if (!dateStr) return false;
        const dt = new Date(dateStr);
        return dt.getFullYear() === yr && dt.getMonth() === mIdx;
      }).length;

      monthlyStats.push({ month: mName, verifications: count, issued: issuedCount });
    }

    const totalLookups = verifications.length;
    const validVerifications = verifications.filter(v => v.isValid !== false);
    const totalVerified = validVerifications.length;
    const verificationHealth = totalLookups > 0
      ? (Math.min(100, (validVerifications.length / totalLookups) * 100)).toFixed(2) + '%'
      : '100%';

    return res.json({
      success: true,
      stats: {
        totalIssued,
        totalVerified,
        pendingVerification,
        rejectedCertificates,
        suspendedCertificates,
        revokedCertificates,
        expiredCertificates,
        activeCertificates,
        requestsToday,
        verificationHealth,
        monthlyStats,
      },
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to fetch verification statistics' });
  }
}

export async function updateCertificateAdmin(req, res) {
  try {
    await db.hydrateCollection('certificates', { force: true });
    const { id } = req.params;
    const cert = db.findOne('certificates', c => c._firestoreDocId === id || c.id === id || c.certificateNo === id);
    if (!cert) {
      return res.status(404).json({ success: false, message: 'Certificate not found' });
    }

    const updates = { ...req.body };
    delete updates.id;
    delete updates._id;
    delete updates.createdAt;
    const newCertNo = (updates.certificateNo || cert.certificateNo).trim();

    // Regenerate QR code if certificate number changed or QR missing
    let qrCodeDataUrl = cert.qrCodeDataUrl;
    let verificationUrl = cert.verificationUrl;
    const clientUrl = process.env.CLIENT_URL || 'https://www.aiicqb.org';

    if (newCertNo !== cert.certificateNo || !qrCodeDataUrl) {
      verificationUrl = `${clientUrl}/verify?id=${encodeURIComponent(newCertNo)}`;
      qrCodeDataUrl = await QRCode.toDataURL(verificationUrl, {
        errorCorrectionLevel: 'H',
        margin: 1,
        width: 250,
        color: { dark: '#10264B', light: '#FFFFFF' },
      });
    }

    const updated = db.updateDoc('certificates', cert.id, {
      ...updates,
      certificateNo: newCertNo,
      verificationUrl,
      qrCodeDataUrl,
      updatedAt: new Date().toISOString(),
    });
    await db.assertFirestoreSynced();

    logAudit(req, 'UPDATE_CERTIFICATE', 'Certificate Management', `Updated certificate: ${cert.certificateNo}`);
    return res.json({ success: true, message: 'Certificate updated successfully', certificate: updated });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to update certificate' });
  }
}

export async function deleteCertificateAdmin(req, res) {
  try {
    await db.hydrateCollections(['certificates', 'certificateVerification'], { force: true });
    const { id } = req.params;
    const cert = db.findOne('certificates', c => c._firestoreDocId === id || c.id === id || c.certificateNo === id);
    if (!cert) {
      return res.status(404).json({ success: false, message: 'Certificate not found' });
    }

    db.deleteDoc('certificates', cert._firestoreDocId || cert.id);
    const linkedVerifs = (db.getCollection('certificateVerification') || []).filter(
      v => v && (v.certificateId === cert.id || v.certificateNo === cert.certificateNo || v.certificateNumber === cert.certificateNo)
    );
    for (const v of linkedVerifs) {
      db.deleteDoc('certificateVerification', v._firestoreDocId || v.id);
    }
    db.invalidateCache('certificates');
    db.invalidateCache('certificateVerification');
    await db.assertFirestoreSynced();
    logAudit(req, 'DELETE_CERTIFICATE', 'Certificate Management', `Deleted certificate: ${cert.certificateNo}`);
    return res.json({ success: true, message: 'Certificate deleted successfully' });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to delete certificate' });
  }
}

export async function reissueCertificateAdmin(req, res) {
  try {
    await db.hydrateCollection('certificates', { force: true });
    const { id } = req.params;
    const { reason = 'Certificate reissuance by board decision' } = req.body;

    const oldCert = db.findOne('certificates', c => c.id === id || c.certificateNo === id);
    if (!oldCert) {
      return res.status(404).json({ success: false, message: 'Original certificate not found' });
    }

    // Reissuing a certificate must create a new issuance record and unique number, retaining the original history
    const newCert = await generateCertificate({
      candidateUid: oldCert.candidateUid,
      candidateName: oldCert.candidateName,
      candidateId: oldCert.candidateId,
      candidateEmail: oldCert.candidateEmail,
      certificationId: oldCert.certificationId,
      certificationName: oldCert.certificationName,
      certificationCode: oldCert.certificationCode,
      certificationLevel: oldCert.certificationLevel || oldCert.credentialLevel,
      credentialLevel: oldCert.credentialLevel || oldCert.certificationLevel,
      grade: oldCert.grade,
      score: oldCert.examScore || oldCert.score,
      percentage: oldCert.examScore || oldCert.score,
      examStatus: 'Passed',
      passed: true,
      allowReissueFromCertId: oldCert.id,
      forceNew: true, // Forces brand new unique Certificate ID and Certificate Number
    });

    // Mark previous certificate as superseded in history
    db.updateDoc('certificates', oldCert.id, {
      status: 'Superseded',
      certificateStatus: 'Superseded',
      supersededBy: newCert.certificateNo,
      supersededAt: new Date().toISOString(),
      reissueReason: reason,
      updatedAt: new Date().toISOString(),
    });

    logAudit(
      req,
      'REISSUE_CERTIFICATE',
      'Certificate Management',
      `Reissued certificate for ${oldCert.candidateName}. Old: ${oldCert.certificateNo}, New: ${newCert.certificateNo}`
    );
    await db.assertFirestoreSynced();

    return res.status(201).json({
      success: true,
      message: `Certificate successfully reissued. New Certificate Number: ${newCert.certificateNo}`,
      certificate: newCert,
      previousCertificateNo: oldCert.certificateNo,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message || 'Failed to reissue certificate' });
  }
}

export async function regenerateQrAdmin(req, res) {
  try {
    await db.hydrateCollection('certificates', { force: true });
    const { id } = req.params;
    const cert = db.findOne('certificates', c => c.id === id || c.certificateNo === id);
    if (!cert) {
      return res.status(404).json({ success: false, message: 'Certificate not found' });
    }

    const clientUrl = process.env.CLIENT_URL || 'https://www.aiicqb.org';
    const certNo = cert.certificateNo || cert.id;
    const verificationUrl = `${clientUrl}/verification/${encodeURIComponent(certNo)}`;
    const qrCodeDataUrl = await QRCode.toDataURL(verificationUrl, {
      errorCorrectionLevel: 'H',
      margin: 1,
      width: 250,
      color: { dark: '#10264B', light: '#FFFFFF' },
    });

    const updated = db.updateDoc('certificates', cert.id, {
      verificationUrl,
      qrCodeDataUrl,
      updatedAt: new Date().toISOString(),
    });
    await db.assertFirestoreSynced();

    logAudit(req, 'REGENERATE_QR', 'Certificate Verification', `Regenerated QR code for ${certNo}`);
    return res.json({
      success: true,
      message: `Dynamic QR Code regenerated successfully for ${certNo}`,
      certificate: updated,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to regenerate QR code' });
  }
}

export async function downloadCertificatePdf(req, res) {
  try {
    await db.hydrateCollections(['certificates', 'results'], { force: true });
    const { certificateNo } = req.params;
    const cleanNo = decodeURIComponent(certificateNo).trim();
    const cert = db.findOne(
      'certificates',
      c =>
        (c.certificateNo && c.certificateNo.toLowerCase() === cleanNo.toLowerCase()) ||
        (c.id && c.id === cleanNo)
    );
    if (!cert) {
      return res.status(404).json({ success: false, message: 'Certificate not found' });
    }
    if (['revoked', 'rejected'].includes(String(cert.status || 'Issued').toLowerCase())) {
      return res.status(403).json({ success: false, message: 'This certificate is no longer active or has been revoked.' });
    }
    const certPassedMatch = db.findOne(
      'results',
      r =>
        (r.certificationId === cert.certificationId || r.certificationCode === cert.certificationCode) &&
        ((cert.candidateUid && r.candidateUid === cert.candidateUid) || (cert.candidateId && r.candidateId === cert.candidateId)) &&
        matchesRecordLevel(r, cert.credentialLevel || cert.certificationLevel || 'Professional Level') &&
        r.passed === true
    );
    const certFailedMatch = db.findOne(
      'results',
      r =>
        (r.certificationId === cert.certificationId || r.certificationCode === cert.certificationCode) &&
        ((cert.candidateUid && r.candidateUid === cert.candidateUid) || (cert.candidateId && r.candidateId === cert.candidateId)) &&
        matchesRecordLevel(r, cert.credentialLevel || cert.certificationLevel || 'Professional Level') &&
        r.passed === false
    );
    if (certFailedMatch && !certPassedMatch && cert.passed !== true) {
      return res.status(403).json({ success: false, message: 'Certificate access blocked: examination not passed.' });
    }
    const clientUrl = process.env.CLIENT_URL || 'https://www.aiicqb.org';
    return res.redirect(`${clientUrl}/verification/${encodeURIComponent(cert.certificateNo || cert.id)}?download=true`);
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to process certificate download' });
  }
}


