import type {
  LLMConfig,
  TermEntry,
  TranslateSentenceResponse,
  UserSettings,
} from '@tsl-in-ai/core';

export const LLM_STREAM_PORT_NAME = 'tsl-llm-stream';

export interface ExtensionStatePayload {
  masteredIds: string[];
  cachedTerms: Record<string, TermEntry>;
  settings: UserSettings;
}

export type ExtensionMessage =
  | { type: 'GET_STATE' }
  | { type: 'MARK_MASTERED'; id: string }
  | { type: 'EXPLAIN_TERM'; term: string; contextSentence?: string }
  | { type: 'TRANSLATE_SENTENCE'; sentence: string }
  | { type: 'EXPLAIN_IN_CONTEXT'; entry: TermEntry; contextSentence: string }
  | { type: 'OPEN_PDF_VIEWER'; pdfUrl?: string }
  | { type: 'OPEN_NATIVE_PDF'; url: string }
  | { type: 'OPEN_EXTENSION_SETTINGS_PAGE' }
  | { type: 'OPEN_OPTIONS' }
  | { type: 'SET_SITE_RULE'; hostname: string; mode: 'allow' | 'block' }
  | { type: 'TEST_LLM_CONNECTION'; config: LLMConfig }
  | { type: 'LIST_LLM_MODELS'; config: LLMConfig };

export type StreamRequest =
  | { kind: 'TRANSLATE_SENTENCE'; sentence: string }
  | { kind: 'EXPLAIN_TERM'; term: string; contextSentence?: string }
  | { kind: 'EXPLAIN_IN_CONTEXT'; entry: TermEntry; contextSentence: string };

export type StreamEvent =
  | { type: 'matched_terms'; matchedTerms: TermEntry[] }
  | { type: 'delta'; text: string }
  | { type: 'done'; data: TermEntry | TranslateSentenceResponse | string }
  | { type: 'error'; message: string; canOpenSettings?: boolean };

export interface MessageResponse<T = unknown> {
  ok: boolean;
  data?: T;
  error?: string;
  canOpenSettings?: boolean;
}

export type ExplainTermResult = TermEntry;
export type TranslateResult = TranslateSentenceResponse;
export type ContextResult = string;
