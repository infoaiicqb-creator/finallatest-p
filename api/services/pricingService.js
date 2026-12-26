import db from '../config/db.js';
import {
  normalizeLevelKey,
  canonicalLevelName,
  getScopedExamId,
  getLevelExamCode,
} from './examEnrollmentService.js';

function levelSortRank(name = '') {
  const k = normalizeLevelKey(name);
  if (k === 'foundation') return 1;
  if (k === 'professional') return 2;
  if (k === 'expert') return 3;
  return 4;
}

export function getExchangeRateFromDb() {
  const rateDoc = db.findOne('systemSettings', s => s.key === 'exchangeRate' || s.id === 'exchangeRate') || {};
  const generalDoc = db.findOne('systemSettings', s => s.id === 'general' || s.key === 'general') || {};
  return Number(rateDoc.usdInrRate || generalDoc.exchangeRate) || 85;
}

function toPositiveNumber(val) {
  if (val === undefined || val === null || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function resolveFeePair({ primaryInr, secondaryInr, explicitUsd, exchangeRate }) {
  const inr =
    toPositiveNumber(primaryInr) ??
    toPositiveNumber(secondaryInr) ??
    (toPositiveNumber(explicitUsd) ? Math.max(1, Math.round(Number(explicitUsd) * exchangeRate)) : 0);

  const usd =
    toPositiveNumber(explicitUsd) ??
    (inr > 0 ? Number((inr / exchangeRate).toFixed(2)) : 0);

  return {
    inr: inr > 0 ? Math.round(inr) : 0,
    usd: usd > 0 ? Number(Number(usd).toFixed(2)) : 0,
  };
}

/**
 * Normalizes one certification and its active levels purely from Firestore collections.
 * Never fabricates hardcoded fallback prices when database fee fields are missing or invalid.
 */
export function buildNormalizedCertification(cert, allExamLevels = [], exchangeRate = 85, { activeLevelsOnly = false } = {}) {
  const matchingLevels = (allExamLevels || []).filter(
    el =>
      (el.certificationId === cert.id || (cert.code && el.certificationCode === cert.code)) &&
      (!activeLevelsOnly || (el.levelStatus || 'Active').toLowerCase() === 'active')
  );

  const embeddedLevels = Array.isArray(cert.levels) ? cert.levels : [];
  let certLevels = [];

  if (matchingLevels.length > 0) {
    certLevels = matchingLevels
      .map(ml => {
        const embeddedMatch = embeddedLevels.find(
          el => el.id === ml.id || normalizeLevelKey(el.levelName) === normalizeLevelKey(ml.levelName)
        );
        const { inr: feeInr, usd: feeUsd } = resolveFeePair({
          primaryInr: ml.examFeeINR ?? ml.examFee ?? embeddedMatch?.examFeeINR ?? embeddedMatch?.examFee,
          secondaryInr: cert.examFeeINR ?? cert.examFee,
          explicitUsd: ml.examFeeUSD ?? embeddedMatch?.examFeeUSD ?? cert.examFeeUSD,
          exchangeRate,
        });
        const lvlKey = normalizeLevelKey(ml.levelName);
        const lvlId = ml.levelId || (lvlKey === 'foundation' ? 'lvl_fnd' : lvlKey === 'expert' ? 'lvl_exp' : 'lvl_prf');
        const levelName = canonicalLevelName(ml.levelName);
        const levelCode = ml.levelCode || (lvlKey === 'foundation' ? 'FL' : lvlKey === 'expert' ? 'EL' : 'PL');
        const examDuration = Number(ml.examDuration || embeddedMatch?.examDuration || parseInt(cert.duration, 10)) || 90;
        const totalQuestions = Number(ml.totalQuestions || embeddedMatch?.totalQuestions) || (lvlKey === 'foundation' ? 50 : lvlKey === 'expert' ? 100 : 75);
        const totalMarks = Number(ml.totalMarks) || totalQuestions * 2;
        const passingPercentage = Number(ml.passingPercentage ?? ml.passingThreshold ?? embeddedMatch?.passingThreshold ?? cert.passingCriteria ?? 50);

        return {
          id: ml.id,
          levelId: lvlId,
          levelName,
          levelCode,
          price: feeUsd,
          currency: 'USD',
          examFee: feeInr,
          examFeeINR: feeInr,
          examFeeUSD: feeUsd,
          examDuration,
          totalQuestions,
          totalMarks,
          passingPercentage,
          passingThreshold: passingPercentage,
          allowedAttempts: Math.max(3, Number(ml.allowedAttempts) || 3),
          easyPercentage: ml.easyPercentage ?? 30,
          intermediatePercentage: ml.intermediatePercentage ?? 50,
          hardPercentage: ml.hardPercentage ?? 20,
          negativeMarkingEnabled: Boolean(ml.negativeMarkingEnabled),
          negativeMarkingValue: Number(ml.negativeMarkingValue) || 0,
          taxPercentage: Number(ml.taxPercentage) || 0,
          levelStatus: ml.levelStatus || 'Active',
          updatedAt: ml.updatedAt || cert.updatedAt || null,
        };
      })
      .sort((a, b) => levelSortRank(a.levelName) - levelSortRank(b.levelName));
  } else if (embeddedLevels.length > 0) {
    certLevels = [...embeddedLevels]
      .filter(el => !activeLevelsOnly || (el.levelStatus || 'Active').toLowerCase() === 'active')
      .map(el => {
        const { inr: feeInr, usd: feeUsd } = resolveFeePair({
          primaryInr: el.examFeeINR ?? el.examFee,
          secondaryInr: cert.examFeeINR ?? cert.examFee,
          explicitUsd: el.examFeeUSD ?? cert.examFeeUSD,
          exchangeRate,
        });
        const lvlKey = normalizeLevelKey(el.levelName);
        const examDuration = Number(el.examDuration || parseInt(cert.duration, 10)) || 90;
        const passingPercentage = Number(el.passingPercentage ?? el.passingThreshold ?? cert.passingCriteria ?? 50);
        const totalQuestions = Number(el.totalQuestions) || (lvlKey === 'foundation' ? 50 : lvlKey === 'expert' ? 100 : 75);
        return {
          ...el,
          levelName: canonicalLevelName(el.levelName),
          price: feeUsd,
          currency: 'USD',
          examFee: feeInr,
          examFeeINR: feeInr,
          examFeeUSD: feeUsd,
          examDuration,
          totalQuestions,
          passingPercentage,
          passingThreshold: passingPercentage,
          allowedAttempts: Math.max(3, Number(el.allowedAttempts) || 3),
          levelStatus: el.levelStatus || 'Active',
          updatedAt: el.updatedAt || cert.updatedAt || null,
        };
      })
      .sort((a, b) => levelSortRank(a.levelName) - levelSortRank(b.levelName));
  }

  // Resolve primary display price from matching default level (e.g. Professional Level) or cert document
  const preferredLevelKey = normalizeLevelKey(cert.level || 'Professional Level');
  const primaryLevel =
    certLevels.find(l => normalizeLevelKey(l.levelName) === preferredLevelKey) ||
    certLevels.find(l => normalizeLevelKey(l.levelName) === 'professional') ||
    certLevels[0] ||
    null;

  const { inr: resolvedInr, usd: resolvedUsd } = resolveFeePair({
    primaryInr: primaryLevel?.examFeeINR ?? primaryLevel?.examFee ?? cert.examFeeINR ?? cert.examFee,
    secondaryInr: cert.examFeeINR ?? cert.examFee,
    explicitUsd: primaryLevel?.examFeeUSD ?? cert.examFeeUSD,
    exchangeRate,
  });

  const latestLevelUpdatedAt = certLevels
    .map(l => l.updatedAt)
    .filter(Boolean)
    .sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0];

  const resolvedUpdatedAt =
    latestLevelUpdatedAt && (!cert.updatedAt || new Date(latestLevelUpdatedAt).getTime() > new Date(cert.updatedAt).getTime())
      ? latestLevelUpdatedAt
      : (cert.updatedAt || cert.createdAt || null);

  return {
    ...cert,
    price: resolvedUsd,
    currency: 'USD',
    examFee: resolvedInr,
    examFeeINR: resolvedInr,
    examFeeUSD: resolvedUsd,
    questionCount: primaryLevel?.totalQuestions || Number(cert.examPatternConfig?.totalQuestions || cert.questionsCount || 60),
    passPercentage: primaryLevel?.passingPercentage ?? Number(cert.passingCriteria ?? 50),
    levels: certLevels,
    updatedAt: resolvedUpdatedAt,
  };
}

/**
 * Centralized Firestore pricing snapshot consumed by Web, Mobile, and Admin endpoints.
 */
export async function getPricingSnapshot({
  certificationId,
  domain,
  level,
  search,
  status,
  publicOnly = false,
  sortBy,
  sortOrder,
  fresh = false,
} = {}) {
  await db.hydrateCollections(
    ['certifications', 'certification_domains', 'certification_levels', 'examLevels', 'systemSettings'],
    fresh ? { force: true } : {}
  );

  const exchangeRate = getExchangeRateFromDb();
  const allCerts = db.getCollection('certifications') || [];
  const allExamLevels = db.getCollection('examLevels') || [];
  const domains = db.getCollection('certification_domains') || [];
  const levels = db.getCollection('certification_levels') || [];

  const nonDeleted = allCerts.filter(c => !c.isDeleted && c.status !== 'Archived');
  const archived = allCerts.filter(c => c.isDeleted === true || c.status === 'Archived');
  const stats = {
    total: nonDeleted.length,
    active: nonDeleted.filter(c => (c.status || 'Active').toLowerCase() === 'active').length,
    inactive: nonDeleted.filter(c => (c.status || '').toLowerCase() === 'inactive').length,
    archived: archived.length,
    totalDomains: domains.length,
    totalLevels: levels.length,
    usdExchangeRate: exchangeRate,
  };

  let list = [...allCerts];
  if (publicOnly) {
    list = list.filter(c => !c.isDeleted && (c.status === 'Active' || c.status === 'Published'));
  } else if (status === 'Archived') {
    list = list.filter(c => c.isDeleted === true || c.status === 'Archived');
  } else if (status && status !== 'All') {
    list = list.filter(c => !c.isDeleted && (c.status || 'Active').toLowerCase() === String(status).toLowerCase());
  } else {
    list = list.filter(c => !c.isDeleted && c.status !== 'Archived');
  }

  if (certificationId) {
    const targetId = String(certificationId).trim().toLowerCase();
    list = list.filter(
      c =>
        String(c.id || '').toLowerCase() === targetId ||
        String(c.code || '').toLowerCase() === targetId
    );
  }

  if (domain && domain !== 'All') {
    const d = String(domain).toLowerCase().trim();
    list = list.filter(c => {
      const cd = (c.domain || '').toLowerCase();
      const cs = (c.domainSlug || '').toLowerCase();
      const ci = (c.domainId || '').toLowerCase();
      return cd === d || cs === d || ci === d || cd.includes(d) || d.includes(cd);
    });
  }

  if (level && level !== 'All') {
    const targetLvl = String(level).toLowerCase().trim();
    list = list.filter(c => {
      const certLevelsMatch = allExamLevels.some(
        el =>
          (el.certificationId === c.id || el.certificationCode === c.code) &&
          (el.levelStatus || 'Active').toLowerCase() === 'active' &&
          (el.levelName || '').toLowerCase().includes(targetLvl)
      );
      if (certLevelsMatch) return true;
      return (c.level || '').toLowerCase().includes(targetLvl) || targetLvl.includes((c.level || '').toLowerCase());
    });
  }

  if (search) {
    const q = String(search).toLowerCase();
    list = list.filter(
      c =>
        (c.name && c.name.toLowerCase().includes(q)) ||
        (c.code && c.code.toLowerCase().includes(q)) ||
        (c.description && c.description.toLowerCase().includes(q)) ||
        (c.domain && c.domain.toLowerCase().includes(q)) ||
        (c.level && c.level.toLowerCase().includes(q))
    );
  }

  const normalizedCerts = list.map(cert =>
    buildNormalizedCertification(cert, allExamLevels, exchangeRate, { activeLevelsOnly: Boolean(publicOnly) })
  );

  if (sortBy) {
    const order = sortOrder === 'desc' ? -1 : 1;
    normalizedCerts.sort((a, b) => {
      if (sortBy === 'name') return (a.name || '').localeCompare(b.name || '') * order;
      if (sortBy === 'code') return (a.code || '').localeCompare(b.code || '') * order;
      if (sortBy === 'fee') return ((Number(a.examFeeINR ?? a.examFee) || 0) - (Number(b.examFeeINR ?? b.examFee) || 0)) * order;
      if (sortBy === 'createdAt') return (new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime()) * order;
      if (sortBy === 'updatedAt') return (new Date(a.updatedAt || 0).getTime() - new Date(b.updatedAt || 0).getTime()) * order;
      return 0;
    });
  }

  const pricingItems = normalizedCerts.flatMap(cert => {
    const lvlList =
      Array.isArray(cert.levels) && cert.levels.length > 0
        ? cert.levels
        : [
            {
              id: cert.levelId || 'lvl_prf',
              levelId: cert.levelId || 'lvl_prf',
              levelName: canonicalLevelName(cert.level || 'Professional Level'),
              levelCode: 'PL',
              price: cert.examFeeINR,
              currency: 'INR',
              examFee: cert.examFeeINR,
              examFeeINR: cert.examFeeINR,
              examFeeUSD: cert.examFeeUSD,
              examDuration: parseInt(cert.duration, 10) || 90,
              totalQuestions: cert.questionCount || 60,
              passingPercentage: cert.passPercentage || 50,
              taxPercentage: 0,
              levelStatus: cert.status || 'Active',
              updatedAt: cert.updatedAt,
            },
          ];

    return lvlList.map(lvl => ({
      id: lvl.id,
      examId: getScopedExamId(cert.id, lvl.levelName),
      examCode: getLevelExamCode(cert.code, lvl.levelName),
      certificationId: cert.id,
      certificationCode: cert.code,
      name: cert.name,
      domain: cert.domain,
      level: lvl.levelName,
      levelId: lvl.levelId,
      levelCode: lvl.levelCode,
      price: Number(lvl.examFeeUSD ?? 0),
      priceINR: Number(lvl.examFeeINR ?? lvl.examFee ?? 0),
      priceUSD: Number(lvl.examFeeUSD ?? 0),
      currency: 'USD',
      taxPercentage: Number(lvl.taxPercentage || 0),
      duration: lvl.examDuration,
      durationMinutes: lvl.examDuration,
      questionCount: lvl.totalQuestions,
      passPercentage: lvl.passingPercentage,
      status: cert.status || 'Active',
      levelStatus: lvl.levelStatus || 'Active',
      updatedAt: lvl.updatedAt || cert.updatedAt || null,
    }));
  });

  return {
    exchangeRate,
    currency: 'USD',
    certifications: normalizedCerts,
    pricingItems,
    stats,
  };
}

/**
 * Authoritative server-side price resolver for Razorpay checkout & verification.
 * Reads strictly from Firestore (`certifications` + `examLevels` + `systemSettings`).
 */
export async function resolveServerLevelPricing({
  certificationId,
  certificationCode,
  levelName,
  levelId,
  country,
  currency,
  fresh = true,
}) {
  await db.hydrateCollections(['certifications', 'examLevels', 'systemSettings'], fresh ? { force: true } : {});

  const cert = db.findOne(
    'certifications',
    c =>
      !c.isDeleted &&
      ((certificationId && (c.id === certificationId || String(c.code || '').toLowerCase() === String(certificationId).toLowerCase())) ||
        (certificationCode && String(c.code || '').toLowerCase() === String(certificationCode).toLowerCase()))
  );

  if (!cert) {
    return { found: false, message: 'Certification program not found.' };
  }

  if (String(cert.status || 'Active').toLowerCase() !== 'active' && String(cert.status || '').toLowerCase() !== 'published') {
    return { found: true, active: false, cert, message: 'This certification program is currently inactive.' };
  }

  const exchangeRate = getExchangeRateFromDb();
  const requestedLevel = canonicalLevelName(levelName || cert.level || 'Professional Level');
  const requestedLevelKey = normalizeLevelKey(requestedLevel);
  const allExamLevels = db.getCollection('examLevels') || [];

  const levelConfig =
    allExamLevels.find(
      l =>
        (l.certificationId === cert.id || (cert.code && l.certificationCode === cert.code)) &&
        (normalizeLevelKey(l.levelName) === requestedLevelKey || (levelId && l.levelId === levelId))
    ) ||
    (Array.isArray(cert.levels)
      ? cert.levels.find(
          l => normalizeLevelKey(l.levelName) === requestedLevelKey || (levelId && l.levelId === levelId)
        )
      : null);

  if (levelConfig && String(levelConfig.levelStatus || 'Active').toLowerCase() === 'inactive') {
    return { found: true, active: false, cert, levelConfig, requestedLevel, message: `${requestedLevel} is currently inactive.` };
  }

  const { inr: baseFeeINR, usd: baseFeeUSD } = resolveFeePair({
    primaryInr: levelConfig?.examFeeINR ?? levelConfig?.examFee,
    secondaryInr: cert.examFeeINR ?? cert.examFee,
    explicitUsd: levelConfig?.examFeeUSD ?? cert.examFeeUSD,
    exchangeRate,
  });

  if (!baseFeeINR || baseFeeINR <= 0) {
    return {
      found: true,
      active: true,
      priceConfigured: false,
      cert,
      levelConfig,
      requestedLevel,
      message: `Approved examination fee is not configured for ${cert.name} (${requestedLevel}).`,
    };
  }

  const explicitCountry = typeof country === 'string' && country.trim().length > 0;
  const isIndia = explicitCountry
    ? country.trim().toLowerCase() === 'india'
    : String(currency || 'INR').toUpperCase() === 'INR';
  const finalCurrency = isIndia ? 'INR' : 'USD';

  const taxPercentage = Number(levelConfig?.taxPercentage || 0);
  const taxAmountUSD = Number(((baseFeeUSD * taxPercentage) / 100).toFixed(2));
  const listedAmountUSD = Number((baseFeeUSD + taxAmountUSD).toFixed(2));
  const taxAmountInr = Number(((baseFeeINR * taxPercentage) / 100).toFixed(2));
  const totalInr = Math.max(1, Math.round(baseFeeINR + taxAmountInr));

  const amount = isIndia ? totalInr : listedAmountUSD;
  const taxAmount = isIndia ? Math.round(taxAmountInr) : taxAmountUSD;
  const amountInSubunits = Math.round(amount * 100);

  return {
    found: true,
    active: true,
    priceConfigured: true,
    cert,
    levelConfig,
    requestedLevel,
    scopedExamId: getScopedExamId(cert.id, requestedLevel),
    scopedExamCode: getLevelExamCode(cert.code, requestedLevel),
    examDuration: Number(levelConfig?.examDuration || parseInt(cert.duration, 10)) || 90,
    passingPercentage: Number(levelConfig?.passingPercentage ?? levelConfig?.passingThreshold ?? cert.passingCriteria ?? 50),
    totalQuestions: Number(levelConfig?.totalQuestions || (requestedLevelKey === 'foundation' ? 50 : requestedLevelKey === 'expert' ? 100 : 75)),
    exchangeRate,
    isIndia,
    finalCurrency,
    baseFeeINR,
    baseFeeUSD,
    taxPercentage,
    taxAmount,
    listedAmountUSD,
    totalInr,
    amount,
    amountInSubunits,
  };
}
