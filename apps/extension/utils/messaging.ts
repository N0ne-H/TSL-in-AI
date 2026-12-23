import type {
  TermEntry,
  TranslateSentenceResponse,
  UserSettings,
} from '@tsl-in-ai/core';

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
  | { type: 'OPEN_PDF_VIEWER'; pdfUrl?: string };

export interface MessageResponse<T = unknown> {
  ok: boolean;
  data?: T;
  error?: string;
}

export type ExplainTermResult = TermEntry;
export type TranslateResult = TranslateSentenceResponse;
export type ContextResult = string;
