import type { TermEntry } from '@tsl-in-ai/core';
import { isTauriRuntime, safeInvoke } from './tauri';
import {
  DEFAULT_DESKTOP_SETTINGS,
  toRuntimeConfig,
  type DesktopSettings,
  type LookupHistoryItem,
} from './types';

const SETTINGS_FILE = 'settings.json';
const CACHE_FILE = 'cache.json';
const MASTERED_FILE = 'mastered.json';
const HISTORY_FILE = 'history.json';
const MAX_HISTORY_ITEMS = 60;

async function readJsonFile<T>(fileName: string, fallback: T): Promise<T> {
  try {
    let raw: string | null = null;
    if (isTauriRuntime()) {
      raw = await safeInvoke<string | null>('load_store_file', { fileName }, null);
    } else if (typeof localStorage !== 'undefined') {
      raw = localStorage.getItem(`tsl-desktop:${fileName}`);
    }
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function writeJsonFile(fileName: string, value: unknown, syncEvent?: string): Promise<void> {
  const content = JSON.stringify(value, null, 2);
  if (isTauriRuntime()) {
    await safeInvoke('save_store_file', { fileName, content });
    if (syncEvent) {
      await safeInvoke('broadcast_sync_event', { eventName: syncEvent }).catch(() => {});
    }
  } else if (typeof localStorage !== 'undefined') {
    localStorage.setItem(`tsl-desktop:${fileName}`, content);
  }
}

function mergeSettings(raw: Partial<DesktopSettings> | null | undefined): DesktopSettings {
  return {
    ...DEFAULT_DESKTOP_SETTINGS,
    ...raw,
    llm: {
      ...DEFAULT_DESKTOP_SETTINGS.llm,
      ...(raw?.llm ?? {}),
    },
    selectionTriggerMode:
      raw?.selectionTriggerMode === 'direct' || raw?.selectionTriggerMode === 'icon'
        ? raw.selectionTriggerMode
        : DEFAULT_DESKTOP_SETTINGS.selectionTriggerMode,
    lookupShortcut: raw?.lookupShortcut?.trim() || DEFAULT_DESKTOP_SETTINGS.lookupShortcut,
    snipShortcut: raw?.snipShortcut?.trim() || DEFAULT_DESKTOP_SETTINGS.snipShortcut,
    autoCheckUpdates: raw?.autoCheckUpdates ?? DEFAULT_DESKTOP_SETTINGS.autoCheckUpdates,
  };
}

export const desktopStorage = {
  async getSettings(): Promise<DesktopSettings> {
    const raw = await readJsonFile<Partial<DesktopSettings> | null>(SETTINGS_FILE, null);
    return mergeSettings(raw);
  },

  async saveSettings(next: DesktopSettings): Promise<{ settings: DesktopSettings; warnings: string[] }> {
    const merged = mergeSettings(next);
    await writeJsonFile(SETTINGS_FILE, merged, 'settings-updated');
    let warnings: string[] = [];
    if (isTauriRuntime()) {
      warnings = await safeInvoke<string[]>(
        'apply_runtime_settings',
        { config: toRuntimeConfig(merged) },
        [],
      );
    }
    return { settings: merged, warnings };
  },

  async getCachedTerms(): Promise<Record<string, TermEntry>> {
    return readJsonFile<Record<string, TermEntry>>(CACHE_FILE, {});
  },

  async putCachedTerm(entry: TermEntry): Promise<void> {
    const cached = await this.getCachedTerms();
    cached[entry.id] = entry;
    await writeJsonFile(CACHE_FILE, cached, 'cache-updated');
  },

  async clearCachedTerms(): Promise<void> {
    await writeJsonFile(CACHE_FILE, {}, 'cache-updated');
  },

  async getMasteredIds(): Promise<string[]> {
    const list = await readJsonFile<string[]>(MASTERED_FILE, []);
    return Array.isArray(list) ? list : [];
  },

  async markMastered(id: string): Promise<string[]> {
    const existing = new Set(await this.getMasteredIds());
    existing.add(id);
    const next = Array.from(existing);
    await writeJsonFile(MASTERED_FILE, next, 'mastered-updated');
    return next;
  },

  async resetMastered(): Promise<void> {
    await writeJsonFile(MASTERED_FILE, [], 'mastered-updated');
  },

  async getHistory(): Promise<LookupHistoryItem[]> {
    const list = await readJsonFile<LookupHistoryItem[]>(HISTORY_FILE, []);
    return Array.isArray(list) ? list : [];
  },

  async addHistory(item: Omit<LookupHistoryItem, 'id' | 'timestamp'>): Promise<void> {
    const trimmedQuery = item.query.trim();
    if (!trimmedQuery) return;
    const prev = await this.getHistory();
    const deduped = prev.filter(
      (entry) => !(entry.query.toLowerCase() === trimmedQuery.toLowerCase() && entry.mode === item.mode),
    );
    const next: LookupHistoryItem[] = [
      {
        ...item,
        query: trimmedQuery,
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timestamp: Date.now(),
      },
      ...deduped,
    ].slice(0, MAX_HISTORY_ITEMS);
    await writeJsonFile(HISTORY_FILE, next, 'history-updated');
  },

  async clearHistory(): Promise<void> {
    await writeJsonFile(HISTORY_FILE, [], 'history-updated');
  },
};
