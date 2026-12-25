import type { TermEntry, TermMatcher } from '@tsl-in-ai/core';

export interface ClassifiedQuery {
  cleaned: string;
  exactEntry: TermEntry | null;
  matchedTerms: TermEntry[];
  defaultMode: 'term' | 'translate';
}

const SENTENCE_PUNCTUATION_RE = /[.?!;:。？！；：]/;

/**
 * Cleans selected text copied from PDFs or desktop software:
 * rejoins hyphenated line wraps and collapses embedded newlines/spaces.
 */
export function cleanDesktopSelectedText(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/([A-Za-z0-9])[-\u2010-\u2015\u2212]\s*[\r\n]+\s*([A-Za-z0-9])/g, '$1-$2')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Classifies a desktop lookup string into either a term explanation or a sentence translation.
 * Exact glossary matches always open as term cards. Short phrases without sentence punctuation
 * (<= 4 words and <= 48 chars) also default to term mode.
 */
export function classifyDesktopQuery(raw: string, matcher: TermMatcher): ClassifiedQuery {
  const cleaned = cleanDesktopSelectedText(raw);
  if (!cleaned) {
    return {
      cleaned: '',
      exactEntry: null,
      matchedTerms: [],
      defaultMode: 'term',
    };
  }

  const exactEntry = matcher.lookupExact(cleaned) ?? null;
  const matches = matcher.findMatches(cleaned, { firstOccurrenceOnly: true });
  const uniqueMap = new Map<string, TermEntry>();
  if (exactEntry) {
    uniqueMap.set(exactEntry.id, exactEntry);
  }
  for (const m of matches) {
    uniqueMap.set(m.entry.id, m.entry);
  }
  const matchedTerms = Array.from(uniqueMap.values());

  if (exactEntry) {
    return {
      cleaned,
      exactEntry,
      matchedTerms,
      defaultMode: 'term',
    };
  }

  const wordCount = cleaned.split(/\s+/).filter(Boolean).length;
  const hasSentencePunctuation = SENTENCE_PUNCTUATION_RE.test(cleaned);
  const isShortPhrase = wordCount <= 4 && cleaned.length <= 48 && !hasSentencePunctuation;

  return {
    cleaned,
    exactEntry: null,
    matchedTerms,
    defaultMode: isShortPhrase ? 'term' : 'translate',
  };
}
