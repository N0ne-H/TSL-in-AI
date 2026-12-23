import {
  DEFAULT_USER_SETTINGS,
  type StorageAdapter,
  type TermEntry,
  type UserSettings,
} from '@tsl-in-ai/core';
import { browser } from 'wxt/browser';

const STORAGE_KEYS = {
  MASTERED_IDS: 'tsl_mastered_ids',
  CACHED_TERMS: 'tsl_cached_terms',
  SETTINGS: 'tsl_settings',
} as const;

export class ChromeStorageAdapter implements StorageAdapter {
  async getMasteredIds(): Promise<string[]> {
    const data = await browser.storage.local.get(STORAGE_KEYS.MASTERED_IDS);
    const raw = data[STORAGE_KEYS.MASTERED_IDS];
    return Array.isArray(raw) ? raw.map(String) : [];
  }

  async addMasteredId(id: string): Promise<string[]> {
    const current = new Set(await this.getMasteredIds());
    current.add(id);
    const next = Array.from(current);
    await browser.storage.local.set({ [STORAGE_KEYS.MASTERED_IDS]: next });
    return next;
  }

  async removeMasteredId(id: string): Promise<string[]> {
    const current = new Set(await this.getMasteredIds());
    current.delete(id);
    const next = Array.from(current);
    await browser.storage.local.set({ [STORAGE_KEYS.MASTERED_IDS]: next });
    return next;
  }

  async getCachedTerms(): Promise<Record<string, TermEntry>> {
    const data = await browser.storage.local.get(STORAGE_KEYS.CACHED_TERMS);
    const raw = data[STORAGE_KEYS.CACHED_TERMS];
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      return raw as Record<string, TermEntry>;
    }
    return {};
  }

  async upsertCachedTerm(entry: TermEntry): Promise<Record<string, TermEntry>> {
    const current = await this.getCachedTerms();
    const next = {
      ...current,
      [entry.id]: { ...entry, source: 'llm-cache' as const },
    };
    await browser.storage.local.set({ [STORAGE_KEYS.CACHED_TERMS]: next });
    return next;
  }

  async getSettings(): Promise<UserSettings> {
    const data = await browser.storage.local.get(STORAGE_KEYS.SETTINGS);
    const raw = data[STORAGE_KEYS.SETTINGS] as Partial<UserSettings> | undefined;
    if (!raw || typeof raw !== 'object') {
      return {
        ...DEFAULT_USER_SETTINGS,
        llm: { ...DEFAULT_USER_SETTINGS.llm },
        aiSiteAllowlist: [...DEFAULT_USER_SETTINGS.aiSiteAllowlist],
        siteBlocklist: [...DEFAULT_USER_SETTINGS.siteBlocklist],
      };
    }
    return {
      ...DEFAULT_USER_SETTINGS,
      ...raw,
      llm: {
        ...DEFAULT_USER_SETTINGS.llm,
        ...(raw.llm ?? {}),
      },
      aiSiteAllowlist: Array.isArray(raw.aiSiteAllowlist)
        ? raw.aiSiteAllowlist
        : [...DEFAULT_USER_SETTINGS.aiSiteAllowlist],
      siteBlocklist: Array.isArray(raw.siteBlocklist)
        ? raw.siteBlocklist
        : [...DEFAULT_USER_SETTINGS.siteBlocklist],
    };
  }

  async saveSettings(settings: UserSettings): Promise<UserSettings> {
    const next: UserSettings = {
      ...settings,
      llm: { ...settings.llm },
      aiSiteAllowlist: [...settings.aiSiteAllowlist],
      siteBlocklist: [...settings.siteBlocklist],
    };
    await browser.storage.local.set({ [STORAGE_KEYS.SETTINGS]: next });
    return next;
  }

  async resetLearningData(): Promise<void> {
    await browser.storage.local.remove([STORAGE_KEYS.MASTERED_IDS, STORAGE_KEYS.CACHED_TERMS]);
  }
}

export const storage = new ChromeStorageAdapter();
