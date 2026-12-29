import type { ReleaseHistoryItem, ReleaseRelation } from './types';

export const RELEASE_RELATION_LABELS: Record<ReleaseRelation, string> = {
  newer: '较新版本',
  current: '当前版本',
  older: '历史版本',
};

export function formatBytes(bytes?: number | null): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) {
    return '';
  }
  if (bytes === 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;

  const units = ['KB', 'MB', 'GB', 'TB'] as const;
  let value = bytes;
  let unitIndex = -1;
  do {
    value /= 1024;
    unitIndex += 1;
  } while (value >= 1024 && unitIndex < units.length - 1);

  const digits = value >= 100 ? 0 : 1;
  const formatted = value.toFixed(digits).replace(/\.0$/, '');
  return `${formatted} ${units[unitIndex]}`;
}

export function formatReleaseDate(value?: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function summarizeReleaseNotes(notes?: string | null, maxLength = 160): string {
  if (!notes || maxLength <= 0) return '';
  const cleaned = notes
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+[.)]\s+/gm, '')
    .replace(/[*_~]/g, '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength).trimEnd()}…` : cleaned;
}

export function isSwitchableRelease(item: ReleaseHistoryItem): boolean {
  return (
    item.relation !== 'current' &&
    item.canInAppSwitch &&
    Boolean(item.assetUrl) &&
    Boolean(item.assetName)
  );
}

export function getRollbackCandidates(items: ReleaseHistoryItem[]): ReleaseHistoryItem[] {
  return items.filter((item) => item.relation === 'older' && isSwitchableRelease(item));
}
