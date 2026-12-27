import QRCode from 'qrcode';
import db from '../config/db.js';
import { syncDocToFirestore } from '../config/firebase.js';
import { matchesCandidateEnrollment } from './examEnrollmentService.js';

/**
 * Maps certification name, code or domain to standardized 2-letter abbreviation
 * Format: AT (Automation Testing), AI (Artificial Intelligence), ST (Software Testing), PT (Performance Testing), etc.
 */
export function parseCertificationCode(code = '', name = '', domain = '') {
  const combined = `${code} ${name} ${domain}`.toUpperCase();

  if (
    combined.includes('AUTOMATION') ||
    combined.includes('PLAYWRIGHT') ||
    combined.includes('CYPRESS') ||
    combined.includes('SELENIUM') ||
    combined.includes('-AT-') ||
    combined.includes('-AT')
  ) {
    return 'AT';
  }
  if (
    combined.includes('ARTIFICIAL INTELLIGENCE') ||
    combined.includes('MACHINE LEARNING') ||
    combined.includes('-AI-') ||
    combined.includes('-AI') ||
    combined.includes('AI PROFESSIONAL')
  ) {
    return 'AI';
  }
  if (
    combined.includes('SOFTWARE TEST') ||
    combined.includes('MANUAL TEST') ||
    combined.includes('QUALITY ASSURANCE') ||
    combined.includes('QUALITY ENGINEERING') ||
    combined.includes('QA') ||
    combined.includes('-ST-') ||
    combined.includes('-ST')
  ) {
    return 'ST';
  }
  if (
    combined.includes('PERFORMANCE') ||
    combined.includes('JMETER') ||
    combined.includes('LOAD') ||
    combined.includes('-PT-')
  ) {
    return 'PT';
  }
  if (
    combined.includes('CYBER') ||
    combined.includes('SECURITY') ||
    combined.includes('-CS-')
  ) {
    return 'CS';
  }
  if (
    combined.includes('DEVOPS') ||
    combined.includes('CLOUD') ||
    combined.includes('-DV-')
  ) {
    return 'DV';
  }
  if (
    combined.includes('DATA SCIENCE') ||
    combined.includes('DATA ANALYTICS') ||
    combined.includes('-DS-')
  ) {
    return 'DS';
  }
  if (domain && domain.length >= 2) {
    return domain.toUpperCase().slice(0, 2).replace(/[^A-Z]/g, '');
  }
  return 'AT';
}

/**
 * Maps level string to standardized 3-letter abbreviation:
 * FND (Foundation), PRF (Professional), EXP (Expert)
 */
export function parseLevelCode(levelStr = '', certCode = '', certName = '') {
  const combined = `${levelStr} ${certCode} ${certName}`.toUpperCase();

  if (
    combined.includes('FND') ||
    combined.includes('FOUNDATION') ||
    combined.includes('ASSOCIATE') ||
    combined.includes('ENTRY') ||
    combined.includes('BASIC')
  ) {
    return 'FND';
  }
  if (
    combined.includes('EXP') ||
    combined.includes('EXPERT') ||
    combined.includes('ADVANCED') ||
    combined.includes('MASTER')
  ) {
    return 'EXP';
  }
  if (
    combined.includes('PRF') ||
    combined.includes('PROFESSIONAL') ||
    combined.includes('PRACTITIONER') ||
    combined.includes('INTERMEDIATE')
  ) {
    return 'PRF';
  }
  return 'PRF';
}

/**
 * Returns human-readable level title
 */
export function getFullLevelName(levelCode) {
  switch (levelCode) {
    case 'FND':
      return 'Foundation Level';
    case 'EXP':
      return 'Expert Level';
    case 'PRF':
    default:
      return 'Professional Level';
  }
}

/**
 * Generates guaranteed unique sequential Certificate Number:
 * Format: AIICQB-[CERTIFICATION]-[LEVEL]-[YEAR]-[SERIAL NUMBER]
 * Examples:
 * AIICQB-AT-FND-2026-000001
 * AIICQB-AT-PRF-2026-000002
 * AIICQB-AI-FND-2026-000003
 * AIICQB-AT-EXP-2026-000004
 */
export async function generateUniqueCertificateNumber({ certificationCode, levelCode, year, customCertNo }) {
  await db.hydrateCollection('certificates');
  if (customCertNo && customCertNo.trim()) {
    return {
      certificateNo: customCertNo.trim(),
      serialNumber: customCertNo.split('-').pop() || '000001',
    };
  }

  const effectiveYear = year || new Date().getFullYear();
  const certAbbr = certificationCode || 'AT';
  const lvlAbbr = levelCode || 'PRF';

  // Obtain atomic sequence counter from Firestore / database
  let seq = await db.getNextSequenceAsync('certificate_serial', 1);
  let serialNumber = String(seq).padStart(6, '0');
  let candidateCertNo = `AIICQB-${certAbbr}-${lvlAbbr}-${effectiveYear}-${serialNumber}`;

  // Collision prevention loop against entire database
  const allCerts = db.getCollection('certificates');
  while (allCerts.some(c => c && (c.certificateNo === candidateCertNo || c.certificateNumber === candidateCertNo))) {
    seq = await db.getNextSequenceAsync('certificate_serial');
    serialNumber = String(seq).padStart(6, '0');
    candidateCertNo = `AIICQB-${certAbbr}-${lvlAbbr}-${effectiveYear}-${serialNumber}`;
  }

  return { certificateNo: candidateCertNo, serialNumber, sequence: seq };
}

/**
 * Automates certificate generation after successful exam completion or admin issuance.
 * Enforces:
 * 1. Minimum 70% passing standard
 * 2. Strict unique Certificate ID and unique Certificate Number
 * 3. Dedicated number per certification and per level
 * 4. Storing all required database fields
 * 5. High-resolution cryptographic QR code pointing to /verification/:id
 */
export async function generateCertificate({
  candidateUid,
  candidateName,
  candidateId,
  candidateEmail,
  certificationId,
  certificationName,
  certificationCode,
  credentialLevel = 'Professional Level',
  certificationLevel,
  domainCode,
  grade,
  percentage,
  score,
  passingThreshold = 70,
  examStatus,
  passed,
  attemptId,
  issueDate: customIssueDate,
  validUntil: customValidUntil,
  certificateNo: customCertNo,
  forceNew = false,
  allowReissueFromCertId = null,
}) {
  // 1. Strict Exam Status & Minimum Passing Criteria Check
  if (passed === false) {
    throw new Error('You have not passed the examination. Your certificate cannot be generated.');
  }
  if (examStatus !== undefined && examStatus !== null) {
    const stNorm = String(examStatus).trim().toLowerCase();
    if (stNorm !== 'passed' && stNorm !== 'completed') {
      throw new Error(
        `You have not passed the examination (${examStatus}). Your certificate cannot be generated.`
      );
    }
  }
  if (score === undefined && percentage === undefined) {
    throw new Error('Cannot generate certificate without a verified passing exam score.');
  }

  await db.hydrateCollections(['systemSettings', 'certificates', 'results', 'examAttempts', 'examLevels', 'certifications']);

  // 2. Derive Standardized Codes & Levels & Authoritative Pass Percentage
  const certCode = parseCertificationCode(certificationCode, certificationName, domainCode);
  const rawLevel = certificationLevel || credentialLevel || 'Professional Level';
  const levelCode = parseLevelCode(rawLevel, certificationCode, certificationName);
  const fullLevelName = getFullLevelName(levelCode);

  const certCatalog = db.findOne(
    'certifications',
    c => (certificationId && c.id === certificationId) || (certificationCode && c.code === certificationCode)
  );
  const allLevels = db.getCollection('examLevels') || [];
  const matchedLevelCfg = allLevels.find(l =>
    ((certificationId && l.certificationId === certificationId) ||
      (certCatalog && l.certificationId === certCatalog.id) ||
      (certificationCode && l.certificationCode === certificationCode)) &&
    parseLevelCode(l.levelName) === levelCode
  );
  const configuredPassPct = Number(matchedLevelCfg?.passingPercentage || certCatalog?.passingCriteria || 70);
  const minRequired = Math.max(Number(passingThreshold || 70), configuredPassPct);
  const effectiveScore = percentage !== undefined && percentage !== null ? Number(percentage) : Number(score);

  if (Number.isNaN(effectiveScore) || effectiveScore < minRequired) {
    throw new Error(
      `You have not passed the examination. Candidate scored ${effectiveScore}%, which is below the ${minRequired}% passing threshold.`
    );
  }

  // 3. Independent Backend Result Verification (Prevents direct API or DB bypass for Failed/Incomplete/Pending candidates)
  if (!allowReissueFromCertId) {
    const cleanEmail = (candidateEmail || '').toLowerCase().trim();
    const matchingResults = db.find('results', r =>
      matchesCandidateEnrollment(r, candidateUid, candidateId, cleanEmail) &&
      ((certificationId && r.certificationId === certificationId) ||
        (certificationCode && r.certificationCode === certificationCode) ||
        (certificationName && r.certificationName?.toLowerCase().trim() === certificationName?.toLowerCase().trim())) &&
      parseLevelCode(r.certificationLevel || r.examLevel || r.levelName || rawLevel) === levelCode
    );
    const matchingAttempts = db.find('examAttempts', a =>
      matchesCandidateEnrollment(a, candidateUid, candidateId, cleanEmail) &&
      ((attemptId && (a.id === attemptId || a.attemptId === attemptId)) ||
        (certificationId && a.certificationId === certificationId) ||
        (certificationCode && a.certificationCode === certificationCode)) &&
      parseLevelCode(a.certificationLevel || a.examLevel || a.levelName || rawLevel) === levelCode
    );

    const hasVerifiedPassResult = matchingResults.some(r => {
      const rPct = Number(r.percentage ?? r.score ?? 0);
      const rStatus = String(r.examStatus || (r.passed ? 'Passed' : 'Failed')).toLowerCase();
      return r.passed === true && rStatus === 'passed' && rPct >= minRequired;
    });
    const hasVerifiedPassAttempt = matchingAttempts.some(a => {
      const aPct = Number(a.percentage ?? a.score ?? 0);
      const aStatus = String(a.status || '').toLowerCase();
      return a.passed === true && aStatus === 'completed' && a.submitted !== false && aPct >= minRequired;
    });

    if (!hasVerifiedPassResult && !hasVerifiedPassAttempt) {
      throw new Error(
        'You have not passed the examination. No verified passing exam result exists for this certification level.'
      );
    }
  }

  // 3. Database Validation & One Certification + Level Idempotency Check
  if (!forceNew) {
    const existingCert = db.findOne('certificates', c => {
      if (!c) return false;
      const matchCandidate = (
        (candidateUid && c.candidateUid === candidateUid) ||
        (candidateId && (c.candidateId === candidateId || c.candidate_id === candidateId)) ||
        (candidateEmail && c.candidateEmail?.toLowerCase() === candidateEmail.toLowerCase())
      );
      if (!matchCandidate) return false;

      // Match certification
      const matchCert = (
        (certificationId && c.certificationId === certificationId) ||
        (certificationCode && c.certificationCode === certificationCode) ||
        (certificationName && c.certificationName?.toLowerCase().trim() === certificationName?.toLowerCase().trim())
      );
      if (!matchCert) return false;

      // Each level must receive its own distinct certificate number
      const existingLvl = parseLevelCode(c.certificationLevel || c.credentialLevel || c.certificateNo);
      return existingLvl === levelCode;
    });

    if (existingCert) {
      return existingCert;
    }
  }

  // 4. Generate Dates & Year
  const issueDate = customIssueDate ? new Date(customIssueDate) : new Date();
  const issueYear = issueDate.getFullYear();
  const validUntil = customValidUntil ? new Date(customValidUntil) : new Date(issueDate);
  if (!customValidUntil) {
    validUntil.setFullYear(validUntil.getFullYear() + 3); // Standard 3 years validity
  }

  const issueDateFormatted = issueDate.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  const validUntilFormatted = validUntil.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

  // 5. Generate Guaranteed Unique Number in AIICQB-[CERTIFICATION]-[LEVEL]-[YEAR]-[SERIAL NUMBER] format
  const { certificateNo: finalCertificateNo } = await generateUniqueCertificateNumber({
    certificationCode: certCode,
    levelCode,
    year: issueYear,
    customCertNo,
  });

  // 6. Generate Unique Certificate ID (Immutable)
  const certificateId = `cert_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;

  // 7. Calculate Grade
  const calculatedGrade = grade || (
    effectiveScore >= 90
      ? 'Grade A+ (Distinction)'
      : effectiveScore >= 80
      ? 'Grade A (Merit)'
      : effectiveScore >= 70
      ? 'Grade B (Pass)'
      : 'Grade A+ (Distinction)'
  );

  // 8. Generate Unique QR Code pointing to verification URL: /verification/CERTIFICATE-ID
  const clientUrl = process.env.CLIENT_URL || 'https://www.aiicqb.org';
  const verificationUrl = `${clientUrl}/verification/${encodeURIComponent(finalCertificateNo)}`;

  const qrCodeDataUrl = await QRCode.toDataURL(verificationUrl, {
    errorCorrectionLevel: 'H',
    margin: 1,
    width: 280,
    color: {
      dark: '#10264B',
      light: '#FFFFFF',
    },
  });

  // 9. Signatories from database systemSettings
  const generalSettings = db.findOne('systemSettings', s => s.id === 'general' || s.key === 'general') || {};
  const currentCeo = generalSettings.ceoName || '';
  const currentCeoTitle = generalSettings.ceoTitle || 'Chief Executive Officer (CEO)';
  const currentDirector = generalSettings.directorName || '';
  const currentDirectorTitle = generalSettings.directorTitle || 'Director – Certification';

  // 10. Assemble Full Database Record
  const certificateRecord = {
    id: certificateId,
    certificateId: certificateId,
    certificateNo: finalCertificateNo,
    certificateNumber: finalCertificateNo,
    candidateName: candidateName || '',
    candidateId: candidateId || '',
    candidateEmail: candidateEmail || '',
    candidateUid: candidateUid || null,
    certificationName: certificationName || '',
    certificationId: certificationId || `cert_${certCode.toLowerCase()}`,
    certificationCode: certificationCode || `AIICQB-${certCode}-${levelCode}`,
    certificationLevel: fullLevelName,
    credentialLevel: fullLevelName,
    examScore: effectiveScore,
    score: effectiveScore,
    grade: calculatedGrade,
    issueDate: issueDate.toISOString(),
    issueDateFormatted: issueDateFormatted,
    expiryDate: validUntil.toISOString(),
    validUntil: validUntil.toISOString(),
    validUntilFormatted: validUntilFormatted,
    certificateStatus: 'Issued',
    status: 'Issued',
    certificatePdfUrl: `/api/certificates/download/${encodeURIComponent(finalCertificateNo)}`,
    verificationUrl: verificationUrl,
    qrCodeDataUrl: qrCodeDataUrl,
    createdTimestamp: new Date().toISOString(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    issuer: {
      director: currentDirector,
      directorTitle: currentDirectorTitle,
      ceo: currentCeo,
      ceoTitle: currentCeoTitle,
      organization: 'AI International Certification & Qualification Board (AIICQB)',
    },
    disclaimer: 'Issued by AIICQB under its independent certification scheme. This is a private professional certification and is not a government qualification or licence.',
  };

  // Add document to database (protected by unique constraint)
  db.addDoc('certificates', certificateRecord);
  await syncDocToFirestore('certificates', certificateRecord.id, certificateRecord).catch(() => {});

  // Log into certificateVerification registry
  const verDoc = db.addDoc('certificateVerification', {
    certificateNo: finalCertificateNo,
    candidateId: certificateRecord.candidateId,
    candidateUid: certificateRecord.candidateUid,
    candidateName: certificateRecord.candidateName,
    certificationName: certificateRecord.certificationName,
    verifiedCount: 0,
    createdAt: new Date().toISOString(),
  });
  if (verDoc?.id) {
    await syncDocToFirestore('certificateVerification', verDoc.id, verDoc).catch(() => {});
  }

  return certificateRecord;
}

/**
 * Ensures candidate receives all certificates for passed exams, schedules, and completed enrollments.
 */
export async function ensureCandidateCertificates({ uid, email, candidateId, fullName, skipFullHydration = false }) {
  await db.hydrateCollections(
    skipFullHydration
      ? ['certifications', 'examLevels', 'systemSettings']
      : ['certificates', 'results', 'examSchedules', 'enrollments', 'examEnrollments', 'certifications', 'examLevels', 'systemSettings']
  );
  const cleanEmail = email ? email.toLowerCase().trim() : '';

  // 1. Current certificates
  let certificates = db.find('certificates', c => matchesCandidateEnrollment(c, uid, candidateId, cleanEmail));

  // 2. Passed results ONLY (must meet passing percentage and must never be Failed/Incomplete/Pending)
  const examLevelsList = db.getCollection('examLevels') || [];
  const certCatalogList = db.getCollection('certifications') || [];
  const isResultTrulyPassed = (r) => {
    if (!r || r.passed !== true) return false;
    const st = String(r.examStatus || r.status || 'Passed').toLowerCase();
    if (['failed', 'exam failed', 'exam_failed', 'incomplete', 'pending', 'in-progress', 'exhausted', 'failed_max_attempts'].includes(st)) {
      return false;
    }
    const rScore = Number(r.percentage ?? r.score ?? -1);
    const lvlCode = parseLevelCode(r.level || r.certificationLevel || r.examLevel || r.levelName || r.credentialLevel || 'Professional Level');
    const cCat = certCatalogList.find(c => (r.certificationId && c.id === r.certificationId) || (r.certificationCode && c.code === r.certificationCode));
    const lCfg = examLevelsList.find(l => ((r.certificationId && l.certificationId === r.certificationId) || (cCat && l.certificationId === cCat.id)) && parseLevelCode(l.levelName) === lvlCode);
    const minPass = Math.max(Number(r.passingThreshold || 0), Number(lCfg?.passingPercentage || cCat?.passingCriteria || 70));
    return rScore >= minPass;
  };

  const passedResults = db.find('results', r =>
    matchesCandidateEnrollment(r, uid, candidateId, cleanEmail) && isResultTrulyPassed(r)
  );

  // 3. Completed / passed schedules (strictly must have passed === true and passing score)
  const completedSchedules = db.find('examSchedules', s =>
    matchesCandidateEnrollment(s, uid, candidateId, cleanEmail) &&
    s.passed === true &&
    s.status === 'completed' &&
    Number(s.percentage ?? s.score ?? 0) >= Number(s.passingPercentage || 70)
  );

  // 4. Completed & passed enrollments
  const completedEnrollments = db.find('enrollments', e =>
    matchesCandidateEnrollment(e, uid, candidateId, cleanEmail) &&
    e.status === 'completed' &&
    String(e.examStatus || '').toUpperCase() === 'PASSED'
  );

  // 5. Passed canonical examEnrollments
  const passedExamEnrollments = db.find('examEnrollments', ee =>
    matchesCandidateEnrollment(ee, uid, candidateId, cleanEmail) &&
    String(ee.examStatus || '').toUpperCase() === 'COMPLETED' &&
    Boolean(ee.result?.passed) &&
    Number(ee.result?.percentage ?? ee.result?.score ?? 0) >= Number(ee.passingPercentage || 70)
  ).map(ee => ({
    ...ee,
    level: ee.examLevel || ee.certificationLevel,
    score: ee.result?.score ?? ee.result?.percentage,
    percentage: ee.result?.percentage,
  }));

  const passedItems = [...passedResults, ...completedSchedules, ...completedEnrollments, ...passedExamEnrollments];

  for (const item of passedItems) {
    const certId = item.certificationId || item.certification_id;
    const certCode = item.certificationCode || item.certification_code;
    const certName = item.certificationName || item.certification_name || item.name;
    const rawLvl =
      item.level ||
      item.certificationLevel ||
      item.certification_level ||
      item.examLevel ||
      item.levelName ||
      item.credentialLevel ||
      'Professional Level';
    const lvlCode = parseLevelCode(rawLvl, certCode, certName);

    const exists = certificates.some(c => {
      const matchCert = (
        (certId && c.certificationId === certId) ||
        (certCode && c.certificationCode === certCode) ||
        (certName && c.certificationName?.toLowerCase().trim() === certName.toLowerCase().trim())
      );
      if (!matchCert) return false;
      const existLvl = parseLevelCode(c.certificationLevel || c.credentialLevel || c.certificateNo);
      return existLvl === lvlCode;
    });

    if (!exists && (certId || certCode || certName)) {
      try {
        const certCatalog = db.findOne('certifications', c =>
          (certId && c.id === certId) ||
          (certCode && c.code === certCode)
        );

        const resolvedScore = item.score ?? item.percentage;
        if (resolvedScore === undefined || resolvedScore === null) continue;
        const newCert = await generateCertificate({
          candidateUid: uid || item.candidateUid,
          candidateName: fullName || item.candidateName || item.candidate_name || '',
          candidateId: candidateId || item.candidateId || item.candidate_id || '',
          candidateEmail: cleanEmail || item.candidateEmail || item.candidate_email || '',
          certificationId: certId || certCatalog?.id,
          certificationName: certName || certCatalog?.name || '',
          certificationCode: certCode || certCatalog?.code,
          credentialLevel: rawLvl,
          percentage: Number(resolvedScore),
          score: Number(resolvedScore),
        });

        certificates.push(newCert);

        // Update enrollment status ONLY for the matching purchased level
        const enr = db.findOne('enrollments', e =>
          ((uid && e.candidateUid === uid) || (cleanEmail && e.candidateEmail?.toLowerCase() === cleanEmail)) &&
          (e.certificationId === certId || e.certificationCode === certCode) &&
          parseLevelCode(e.certificationLevel || e.examLevel || e.levelName || e.level || 'Professional Level', e.certificationCode, e.certificationName) === lvlCode
        );
        if (enr && enr.status !== 'completed') {
          db.updateDoc('enrollments', enr.id, { status: 'completed', progressPercentage: 100 });
        }
      } catch (err) {
        console.warn('Auto certificate generation skipped:', err.message);
      }
    }
  }

  return certificates;
}
