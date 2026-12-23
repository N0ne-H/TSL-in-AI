import type { TermEntry, TermMatch } from '../types/glossary';
import type { UserSettings } from '../types/settings';

interface IndexedSurface {
  surface: string;
  lower: string;
  caseSensitive: boolean;
  entry: TermEntry;
}

export interface FindMatchesOptions {
  firstOccurrenceOnly?: boolean;
  seenTermIds?: Set<string>;
}

const ASCII_WORD_CHAR_RE = /[A-Za-z0-9]/;

function isWordBoundary(text: string, start: number, end: number): boolean {
  const prev = start > 0 ? text[start - 1] : '';
  const next = end < text.length ? text[end] : '';
  if (prev && ASCII_WORD_CHAR_RE.test(prev)) {
    return false;
  }
  if (next && ASCII_WORD_CHAR_RE.test(next)) {
    return false;
  }
  return true;
}

function shouldMatchCaseSensitively(surface: string, entry: TermEntry): boolean {
  if (entry.caseSensitive !== undefined) {
    return entry.caseSensitive;
  }
  const compact = surface.replace(/[^A-Za-z0-9]/g, '');
  if (!compact) return false;
  // Short uppercase/mixed acronyms like RL, SoM, RAG, PPO, ViT, GRPO, LoRA, MDP, LN
  const uppercaseCount = (compact.match(/[A-Z]/g) ?? []).length;
  return compact.length <= 4 && uppercaseCount >= 2;
}

export class TermMatcher {
  private surfaces: IndexedSurface[] = [];
  private byExactLower = new Map<string, TermEntry>();
  private entries: TermEntry[] = [];

  constructor(entries: TermEntry[], masteredIds: Iterable<string> = []) {
    this.rebuild(entries, masteredIds);
  }

  rebuild(entries: TermEntry[], masteredIds: Iterable<string> = []): void {
    const masteredSet = new Set(masteredIds);
    this.entries = entries.filter((entry) => !masteredSet.has(entry.id));
    this.surfaces = [];
    this.byExactLower.clear();

    const dedupeSurface = new Set<string>();
    for (const entry of this.entries) {
      const candidates = [entry.term, ...(entry.aliases ?? [])];
      for (const raw of candidates) {
        const surface = raw.trim();
        if (!surface) continue;
        const lower = surface.toLowerCase();
        if (!this.byExactLower.has(lower)) {
          this.byExactLower.set(lower, entry);
        }
        const key = `${entry.id}::${lower}`;
        if (dedupeSurface.has(key)) continue;
        dedupeSurface.add(key);

        this.surfaces.push({
          surface,
          lower,
          caseSensitive: shouldMatchCaseSensitively(surface, entry),
          entry,
        });
      }
    }

    // Sort longest surface form first so "Grouped-Query Attention" beats "Attention".
    this.surfaces.sort((a, b) => b.surface.length - a.surface.length);
  }

  findMatches(text: string, options: FindMatchesOptions = {}): TermMatch[] {
    if (!text) return [];
    const { firstOccurrenceOnly = false, seenTermIds } = options;
    const textLower = text.toLowerCase();
    const candidates: TermMatch[] = [];

    for (const item of this.surfaces) {
      const haystack = item.caseSensitive ? text : textLower;
      const needle = item.caseSensitive ? item.surface : item.lower;
      let searchFrom = 0;

      while (searchFrom <= haystack.length - needle.length) {
        const idx = haystack.indexOf(needle, searchFrom);
        if (idx === -1) break;
        const end = idx + needle.length;
        if (isWordBoundary(text, idx, end)) {
          candidates.push({
            start: idx,
            end,
            matchedText: text.slice(idx, end),
            entry: item.entry,
          });
        }
        searchFrom = idx + 1;
      }
    }

    // Prefer earliest start; on ties prefer longest match.
    candidates.sort((a, b) => a.start - b.start || b.end - a.end);

    const accepted: TermMatch[] = [];
    const localSeen = seenTermIds ?? new Set<string>();
    let cursorEnd = -1;

    for (const candidate of candidates) {
      if (candidate.start < cursorEnd) {
        continue;
      }
      if (firstOccurrenceOnly && localSeen.has(candidate.entry.id)) {
        continue;
      }
      accepted.push(candidate);
      cursorEnd = candidate.end;
      if (firstOccurrenceOnly) {
        localSeen.add(candidate.entry.id);
      }
    }

    return accepted;
  }

  extractTermsInText(text: string): TermEntry[] {
    const matches = this.findMatches(text, { firstOccurrenceOnly: true });
    return matches.map((m) => m.entry);
  }

  lookupExact(query: string): TermEntry | undefined {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return undefined;
    return this.byExactLower.get(normalized);
  }

  getAllEntries(): TermEntry[] {
    return [...this.entries];
  }
}

export function isAiSite(hostname: string, settings: Pick<UserSettings, 'aiSiteAllowlist' | 'siteBlocklist'>): boolean {
  const host = hostname.trim().toLowerCase();
  if (!host) return false;

  const matchesDomain = (domain: string): boolean => {
    const clean = domain.trim().toLowerCase();
    if (!clean) return false;
    return host === clean || host.endsWith(`.${clean}`);
  };

  if (settings.siteBlocklist.some(matchesDomain)) {
    return false;
  }
  return settings.aiSiteAllowlist.some(matchesDomain);
}
