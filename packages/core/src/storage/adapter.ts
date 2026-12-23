import type { TermEntry } from '../types/glossary';
import { DEFAULT_USER_SETTINGS, type UserSettings } from '../types/settings';

export interface StorageAdapter {
  getMasteredIds(): Promise<string[]>;
  addMasteredId(id: string): Promise<string[]>;
  removeMasteredId(id: string): Promise<string[]>;
  getCachedTerms(): Promise<Record<string, TermEntry>>;
  upsertCachedTerm(entry: TermEntry): Promise<Record<string, TermEntry>>;
  getSettings(): Promise<UserSettings>;
  saveSettings(settings: UserSettings): Promise<UserSettings>;
  resetLearningData(): Promise<void>;
}

export class MemoryStorageAdapter implements StorageAdapter {
  private masteredIds = new Set<string>();
  private cachedTerms: Record<string, TermEntry> = {};
  private settings: UserSettings = {
    ...DEFAULT_USER_SETTINGS,
    llm: { ...DEFAULT_USER_SETTINGS.llm },
    aiSiteAllowlist: [...DEFAULT_USER_SETTINGS.aiSiteAllowlist],
    siteBlocklist: [...DEFAULT_USER_SETTINGS.siteBlocklist],
  };

  async getMasteredIds(): Promise<string[]> {
    return Array.from(this.masteredIds);
  }

  async addMasteredId(id: string): Promise<string[]> {
    this.masteredIds.add(id);
    return Array.from(this.masteredIds);
  }

  async removeMasteredId(id: string): Promise<string[]> {
    this.masteredIds.delete(id);
    return Array.from(this.masteredIds);
  }

  async getCachedTerms(): Promise<Record<string, TermEntry>> {
    return { ...this.cachedTerms };
  }

  async upsertCachedTerm(entry: TermEntry): Promise<Record<string, TermEntry>> {
    this.cachedTerms[entry.id] = { ...entry, source: 'llm-cache' };
    return { ...this.cachedTerms };
  }

  async getSettings(): Promise<UserSettings> {
    return {
      ...this.settings,
      llm: { ...this.settings.llm },
      aiSiteAllowlist: [...this.settings.aiSiteAllowlist],
      siteBlocklist: [...this.settings.siteBlocklist],
    };
  }

  async saveSettings(settings: UserSettings): Promise<UserSettings> {
    this.settings = {
      ...settings,
      llm: { ...settings.llm },
      aiSiteAllowlist: [...settings.aiSiteAllowlist],
      siteBlocklist: [...settings.siteBlocklist],
    };
    return this.getSettings();
  }

  async resetLearningData(): Promise<void> {
    this.masteredIds.clear();
    this.cachedTerms = {};
  }
}
