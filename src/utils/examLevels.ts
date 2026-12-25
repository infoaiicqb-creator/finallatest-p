export type ExamLevelKey = 'foundation' | 'professional' | 'expert';

export function normalizeLevelKey(levelName?: string): ExamLevelKey {
  const l = (levelName || '').toLowerCase().trim();
  if (l.includes('foundation') || l.includes('fnd') || l.endsWith('-cf')) return 'foundation';
  if (l.includes('expert') || l.includes('advanced') || l.includes('exp') || l.endsWith('-ce')) return 'expert';
  return 'professional';
}

export function canonicalLevelName(levelNameOrKey?: string): string {
  const key = normalizeLevelKey(levelNameOrKey);
  if (key === 'foundation') return 'Foundation Level';
  if (key === 'expert') return 'Expert Level';
  return 'Professional Level';
}

export function getLevelSuffix(levelNameOrKey?: string): 'CF' | 'CP' | 'CE' {
  const key = normalizeLevelKey(levelNameOrKey);
  if (key === 'foundation') return 'CF';
  if (key === 'expert') return 'CE';
  return 'CP';
}

export function getLevelExamCode(baseCode?: string, levelNameOrKey?: string): string {
  const clean = (baseCode || 'AIICQB-CERT')
    .replace(/®/g, '')
    .replace(/-\d+$/, '')
    .replace(/-(CF|CP|CE)$/i, '')
    .trim();
  return `${clean}-${getLevelSuffix(levelNameOrKey)}`;
}

export function getScopedExamId(certificationId?: string, levelNameOrKey?: string): string {
  const raw = String(certificationId || '').trim();
  if (!raw) return '';
  if (raw.endsWith('__foundation') || raw.endsWith('__professional') || raw.endsWith('__expert')) {
    return raw;
  }
  return `${raw}__${normalizeLevelKey(levelNameOrKey)}`;
}

export function extractBaseCertId(examId?: string): string {
  return String(examId || '').replace(/__(foundation|professional|expert)$/i, '');
}
