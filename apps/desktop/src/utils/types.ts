import { LLM_PRESETS, type LLMConfig } from '@tsl-in-ai/core';

export type SelectionTriggerMode = 'icon' | 'direct';
export type LookupSource = 'selection' | 'hotkey' | 'ocr' | 'manual';
export type MainTab = 'workbench' | 'glossary' | 'settings';

export interface DesktopSettings {
  llm: LLMConfig;
  autoSelectionEnabled: boolean;
  selectionTriggerMode: SelectionTriggerMode;
  lookupShortcut: string;
  snipShortcut: string;
  skipTerminals: boolean;
  startMinimized: boolean;
  autoCheckUpdates: boolean;
}

export const DEFAULT_DESKTOP_SETTINGS: DesktopSettings = {
  llm: {
    presetId: 'ollama',
    baseUrl: 'http://127.0.0.1:11434/v1',
    apiKey: '',
    model: LLM_PRESETS.ollama.defaultModel,
  },
  autoSelectionEnabled: true,
  selectionTriggerMode: 'icon',
  lookupShortcut: 'Alt+Q',
  snipShortcut: 'Alt+S',
  skipTerminals: true,
  startMinimized: false,
  autoCheckUpdates: true,
};

export const LOOKUP_SHORTCUT_PRESETS = [
  'Alt+Q',
  'Alt+D',
  'Ctrl+Alt+Q',
  'Ctrl+Shift+D',
  'F2',
] as const;

export const SNIP_SHORTCUT_PRESETS = [
  'Alt+S',
  'Alt+X',
  'Ctrl+Alt+S',
  'Ctrl+Shift+S',
  'F4',
] as const;

export interface LookupHistoryItem {
  id: string;
  query: string;
  mode: 'term' | 'translate';
  summary: string;
  source: LookupSource;
  timestamp: number;
}

export interface LookupPayload {
  text: string;
  source: LookupSource;
  nonce: number;
  anchorX: number;
  anchorY: number;
}

export interface SnipReadyPayload {
  imageDataUrl: string;
  width: number;
  height: number;
  nonce: number;
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  installKind: 'installed' | 'portable';
  releaseUrl: string;
  releaseNotes: string;
  publishedAt?: string | null;
  assetName?: string | null;
  assetUrl?: string | null;
  assetSize?: number | null;
  assetSha256?: string | null;
  canInAppUpdate: boolean;
}

export interface UpdateProgressEvent {
  stage: 'downloading' | 'verifying' | 'launching';
  downloadedBytes: number;
  totalBytes?: number | null;
  percent?: number | null;
  message: string;
}

export type ReleaseRelation = 'newer' | 'current' | 'older';

export interface ReleaseHistoryItem {
  version: string;
  tagName: string;
  relation: ReleaseRelation;
  installKind: 'installed' | 'portable';
  releaseUrl: string;
  releaseNotes: string;
  publishedAt?: string | null;
  assetName?: string | null;
  assetUrl?: string | null;
  assetSize?: number | null;
  assetSha256?: string | null;
  canInAppSwitch: boolean;
}

export interface RuntimeConfigPayload {
  autoSelectionEnabled: boolean;
  selectionTriggerMode: SelectionTriggerMode;
  lookupShortcut: string;
  snipShortcut: string;
  skipTerminals: boolean;
  startMinimized: boolean;
  autoCheckUpdates: boolean;
}

export function toRuntimeConfig(settings: DesktopSettings): RuntimeConfigPayload {
  return {
    autoSelectionEnabled: settings.autoSelectionEnabled,
    selectionTriggerMode: settings.selectionTriggerMode,
    lookupShortcut: settings.lookupShortcut,
    snipShortcut: settings.snipShortcut,
    skipTerminals: settings.skipTerminals,
    startMinimized: settings.startMinimized,
    autoCheckUpdates: settings.autoCheckUpdates,
  };
}
