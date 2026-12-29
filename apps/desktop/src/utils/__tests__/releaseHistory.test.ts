import { describe, expect, it } from 'vitest';
import type { ReleaseHistoryItem } from '../types';
import {
  RELEASE_RELATION_LABELS,
  formatBytes,
  formatReleaseDate,
  getRollbackCandidates,
  isSwitchableRelease,
  summarizeReleaseNotes,
} from '../releaseHistory';

function makeRelease(overrides: Partial<ReleaseHistoryItem> = {}): ReleaseHistoryItem {
  return {
    version: '0.2.3',
    tagName: 'v0.2.3',
    relation: 'older',
    installKind: 'installed',
    releaseUrl: 'https://github.com/N0ne-H/TSL-in-AI/releases/tag/v0.2.3',
    releaseNotes: '',
    publishedAt: '2025-04-06T12:00:00Z',
    assetName: 'tsl-in-ai-desktop-v0.2.3-windows-x64-setup.exe',
    assetUrl:
      'https://github.com/N0ne-H/TSL-in-AI/releases/download/v0.2.3/tsl-in-ai-desktop-v0.2.3-windows-x64-setup.exe',
    assetSize: 2_800_000,
    assetSha256: null,
    canInAppSwitch: true,
    ...overrides,
  };
}

describe('desktop releaseHistory helpers', () => {
  it('formats asset byte sizes for compact release metadata', () => {
    expect(formatBytes(null)).toBe('');
    expect(formatBytes(-1)).toBe('');
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1023)).toBe('1023 B');
    expect(formatBytes(1024)).toBe('1 KB');
    expect(formatBytes(2_800_000)).toBe('2.7 MB');
    expect(formatBytes(11_500_000)).toBe('11 MB');
  });

  it('formats release dates in a timezone-stable YYYY-MM-DD form', () => {
    expect(formatReleaseDate('2025-04-06T23:45:00Z')).toBe('2025-04-06');
    expect(formatReleaseDate('invalid')).toBe('');
    expect(formatReleaseDate(null)).toBe('');
  });

  it('strips markdown noise and truncates long release notes', () => {
    const notes =
      '## 新增\n- 支持 **历史版本**\n- 修复 [OCR](https://example.com)\n\n详情：`v0.2.4`';
    expect(summarizeReleaseNotes(notes)).toBe('新增 支持 历史版本 修复 OCR 详情：v0.2.4');
    expect(summarizeReleaseNotes('1234567890', 5)).toBe('12345…');
    expect(summarizeReleaseNotes('   ')).toBe('');
  });

  it('identifies switchable releases and only returns older rollback candidates', () => {
    const items = [
      makeRelease(),
      makeRelease({ tagName: 'v0.2.5', relation: 'newer' }),
      makeRelease({ tagName: 'v0.2.6', relation: 'current' }),
      makeRelease({ tagName: 'v0.2.2', canInAppSwitch: false }),
      makeRelease({ tagName: 'v0.2.1', assetUrl: null }),
    ];

    expect(getRollbackCandidates(items).map((item) => item.tagName)).toEqual(['v0.2.3']);
    expect(isSwitchableRelease(items[0])).toBe(true);
    expect(isSwitchableRelease(items[1])).toBe(true);
    expect(isSwitchableRelease(items[2])).toBe(false);
    expect(isSwitchableRelease(items[3])).toBe(false);
    expect(RELEASE_RELATION_LABELS).toEqual({
      newer: '较新版本',
      current: '当前版本',
      older: '历史版本',
    });
  });
});
