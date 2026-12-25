import type { TermEntry, TermMatch } from '../types/glossary';
import type { UserSettings } from '../types/settings';

interface IndexedSurface {
  surface: string;
  lower: string;
  caseSensitive: boolean;
  entry: TermEntry;
}

interface TrieNode {
  children: Map<string, number>;
  fail: number;
  outputs: IndexedSurface[];
}

export interface FindMatchesOptions {
  firstOccurrenceOnly?: boolean;
  seenTermIds?: Set<string>;
}

export interface PageDensityResult {
  uniqueTermCount: number;
  totalMatches: number;
  wordCount: number;
  isHighDensityAiPage: boolean;
}

const ASCII_WORD_CHAR_RE = /[A-Za-z0-9]/;
const UNICODE_DASH_RE = /[\u2010-\u2015\u2212]/g;
const ALPHA_HYPHEN_ALPHA_RE = /[A-Za-z]{2,}-[A-Za-z]{2,}/;
const PLURAL_ELIGIBLE_LAST_CHAR_RE = /[a-rt-z]/;

function normalizeDashes(text: string): string {
  // 1-to-1 replacement preserves exact character offsets into original text.
  return text.replace(UNICODE_DASH_RE, '-');
}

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
  const uppercaseCount = (compact.match(/[A-Z]/g) ?? []).length;
  return (
    (compact.length <= 5 && uppercaseCount >= 2) ||
    (compact.length <= 6 && uppercaseCount >= 2 && compact === compact.toUpperCase())
  );
}

function deriveHyphenSpaceVariant(surface: string): string | null {
  if (!surface.includes('-')) return null;
  if (!ALPHA_HYPHEN_ALPHA_RE.test(surface)) return null;
  // Avoid mangling symbol hyphens such as "R1-V", "Q-Former", "t-SNE", "3D-aware", "L1-norm".
  if (/(?:^|[\s-])[A-Za-z0-9](?:-|$)/.test(surface)) return null;
  const variant = surface.replace(/-/g, ' ');
  return variant !== surface ? variant : null;
}

class AhoCorasickAutomaton {
  private nodes: TrieNode[] = [{ children: new Map(), fail: 0, outputs: [] }];

  constructor(items: IndexedSurface[]) {
    for (const item of items) {
      let state = 0;
      for (const ch of item.lower) {
        let next = this.nodes[state]!.children.get(ch);
        if (next === undefined) {
          next = this.nodes.length;
          this.nodes.push({ children: new Map(), fail: 0, outputs: [] });
          this.nodes[state]!.children.set(ch, next);
        }
        state = next;
      }
      this.nodes[state]!.outputs.push(item);
    }

    // BFS to compute failure links and merge dictionary outputs.
    const queue: number[] = [];
    for (const child of this.nodes[0]!.children.values()) {
      this.nodes[child]!.fail = 0;
      queue.push(child);
    }

    let head = 0;
    while (head < queue.length) {
      const current = queue[head++]!;
      const currentNode = this.nodes[current]!;
      for (const [ch, child] of currentNode.children.entries()) {
        let fail = currentNode.fail;
        while (fail !== 0 && !this.nodes[fail]!.children.has(ch)) {
          fail = this.nodes[fail]!.fail;
        }
        const failTarget = this.nodes[fail]!.children.get(ch) ?? 0;
        const childNode = this.nodes[child]!;
        childNode.fail = failTarget;
        const failOutputs = this.nodes[failTarget]!.outputs;
        if (failOutputs.length > 0) {
          childNode.outputs.push(...failOutputs);
        }
        queue.push(child);
      }
    }
  }

  scan(textLower: string): Array<{ start: number; end: number; item: IndexedSurface }> {
    const hits: Array<{ start: number; end: number; item: IndexedSurface }> = [];
    let state = 0;

    for (let i = 0; i < textLower.length; i++) {
      const ch = textLower[i]!;
      while (state !== 0 && !this.nodes[state]!.children.has(ch)) {
        state = this.nodes[state]!.fail;
      }
      state = this.nodes[state]!.children.get(ch) ?? 0;
      const outputs = this.nodes[state]!.outputs;
      if (outputs.length > 0) {
        const end = i + 1;
        for (const item of outputs) {
          hits.push({ start: end - item.lower.length, end, item });
        }
      }
    }

    return hits;
  }
}

function normalizeLookupKey(query: string): string {
  return normalizeDashes(query).trim().toLowerCase().replace(/\s+/g, ' ');
}

function cleanLookupQuery(query: string): string {
  return normalizeLookupKey(query)
    .replace(/^[^a-z0-9]+|[^a-z0-9+]+$/g, '')
    .replace(/(?:'s|\u2019s)$/, '');
}

export class TermMatcher {
  private automaton = new AhoCorasickAutomaton([]);
  private byExactLower = new Map<string, TermEntry>();
  private entries: TermEntry[] = [];

  constructor(entries: TermEntry[], masteredIds: Iterable<string> = []) {
    this.rebuild(entries, masteredIds);
  }

  rebuild(entries: TermEntry[], masteredIds: Iterable<string> = []): void {
    const masteredSet = new Set(masteredIds);
    this.entries = entries.filter((entry) => !masteredSet.has(entry.id));
    const surfaces: IndexedSurface[] = [];
    this.byExactLower.clear();

    const dedupeSurface = new Set<string>();
    const registerSurface = (surface: string, entry: TermEntry): void => {
      const lower = surface.toLowerCase();
      const lookupKey = normalizeLookupKey(surface);
      if (!this.byExactLower.has(lookupKey)) {
        this.byExactLower.set(lookupKey, entry);
      }
      const spaceLookupKey = lookupKey.replace(/-/g, ' ');
      if (spaceLookupKey !== lookupKey && !this.byExactLower.has(spaceLookupKey)) {
        this.byExactLower.set(spaceLookupKey, entry);
      }

      const key = `${entry.id}::${lower}`;
      if (dedupeSurface.has(key)) return;
      dedupeSurface.add(key);

      surfaces.push({
        surface,
        lower,
        caseSensitive: shouldMatchCaseSensitively(surface, entry),
        entry,
      });
    };

    for (const entry of this.entries) {
      const candidates = [entry.term, ...(entry.aliases ?? [])];
      for (const raw of candidates) {
        const surface = normalizeDashes(raw).trim();
        if (!surface) continue;
        registerSurface(surface, entry);

        const variant = deriveHyphenSpaceVariant(surface);
        if (variant) {
          registerSurface(variant, entry);
        }
      }
    }

    this.automaton = new AhoCorasickAutomaton(surfaces);
  }

  findMatches(text: string, options: FindMatchesOptions = {}): TermMatch[] {
    if (!text) return [];
    const { firstOccurrenceOnly = false, seenTermIds } = options;
    const normalized = normalizeDashes(text);
    const textLower = normalized.toLowerCase();
    const rawHits = this.automaton.scan(textLower);
    if (rawHits.length === 0) return [];

    const candidates: TermMatch[] = [];
    for (const hit of rawHits) {
      const { start, end, item } = hit;
      let matchEnd = end;

      if (item.caseSensitive) {
        // Case-sensitive exact check against dash-normalized text.
        if (normalized.slice(start, end) !== item.surface) {
          continue;
        }
        const uppercaseCount = (item.surface.match(/[A-Z]/g) ?? []).length;
        const canAcronymPluralize =
          item.surface.length >= 3 &&
          uppercaseCount >= 2 &&
          normalized[end] === 's' &&
          isWordBoundary(normalized, start, end + 1);

        if (canAcronymPluralize) {
          matchEnd = end + 1;
        } else if (!isWordBoundary(normalized, start, end)) {
          continue;
        }
      } else {
        const nextChar = end < normalized.length ? normalized[end]! : '';
        const lastChar = item.lower[item.lower.length - 1] ?? '';
        const canPluralize =
          item.surface.length >= 5 &&
          PLURAL_ELIGIBLE_LAST_CHAR_RE.test(lastChar) &&
          (nextChar === 's' || nextChar === 'S') &&
          isWordBoundary(normalized, start, end + 1);

        if (canPluralize) {
          matchEnd = end + 1;
        } else if (!isWordBoundary(normalized, start, end)) {
          continue;
        }
      }

      candidates.push({
        start,
        end: matchEnd,
        matchedText: text.slice(start, matchEnd),
        entry: item.entry,
      });
    }

    if (candidates.length === 0) return [];

    // Step A: Global longest-match-first non-overlapping span resolution.
    // Resolving overlaps BEFORE firstOccurrenceOnly prevents inner sub-terms from leaking
    // when a longer compound term's subsequent occurrence is suppressed.
    candidates.sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start);

    const nonOverlapping: TermMatch[] = [];
    for (const candidate of candidates) {
      let overlaps = false;
      for (const accepted of nonOverlapping) {
        if (candidate.start < accepted.end && candidate.end > accepted.start) {
          overlaps = true;
          break;
        }
      }
      if (!overlaps) {
        nonOverlapping.push(candidate);
      }
    }

    // Restore reading order.
    nonOverlapping.sort((a, b) => a.start - b.start);

    if (!firstOccurrenceOnly) {
      return nonOverlapping;
    }

    // Step B: Filter already-seen terms after full spans are locked in.
    const localSeen = seenTermIds ?? new Set<string>();
    const result: TermMatch[] = [];
    for (const match of nonOverlapping) {
      if (localSeen.has(match.entry.id)) {
        continue;
      }
      localSeen.add(match.entry.id);
      result.push(match);
    }
    return result;
  }

  extractTermsInText(text: string): TermEntry[] {
    const matches = this.findMatches(text, { firstOccurrenceOnly: true });
    return matches.map((m) => m.entry);
  }

  private lookupNormalized(key: string): TermEntry | undefined {
    if (!key) return undefined;
    return (
      this.byExactLower.get(key) ??
      this.byExactLower.get(key.replace(/-/g, ' ')) ??
      this.byExactLower.get(key.replace(/\s+/g, '-'))
    );
  }

  lookupExact(query: string): TermEntry | undefined {
    const cleaned = cleanLookupQuery(query);
    if (!cleaned) return undefined;

    const direct = this.lookupNormalized(cleaned);
    if (direct) return direct;

    // Paper-table @K / @threshold metric lookup: Recall@10 -> Recall@k / Recall, mAP@0.5 -> mAP
    if (/@[0-9]+(?:\.[0-9]+)?$/.test(cleaned)) {
      const asK = this.lookupNormalized(cleaned.replace(/@[0-9]+(?:\.[0-9]+)?$/, '@k'));
      if (asK) return asK;
      const base = this.lookupNormalized(cleaned.replace(/@[0-9]+(?:\.[0-9]+)?$/, ''));
      if (base) return base;
    }

    // Regular -s plural: Transformers -> Transformer, LLMs -> LLM, embeddings -> embedding
    if (cleaned.endsWith('s') && !cleaned.endsWith('ss') && cleaned.length >= 4) {
      const singular = this.lookupNormalized(cleaned.slice(0, -1));
      if (singular) return singular;
    }

    // -ies plural: policies -> policy, modalities -> modality
    if (cleaned.endsWith('ies') && cleaned.length >= 5) {
      const singular = this.lookupNormalized(`${cleaned.slice(0, -3)}y`);
      if (singular) return singular;
    }

    // -es plural: bounding boxes -> bounding box, batches -> batch
    if (cleaned.endsWith('es') && cleaned.length >= 5) {
      const singular = this.lookupNormalized(cleaned.slice(0, -2));
      if (singular) return singular;
    }

    // -ices plural: matrices -> matrix
    if (cleaned.endsWith('ices') && cleaned.length >= 6) {
      const singular = this.lookupNormalized(`${cleaned.slice(0, -4)}ix`);
      if (singular) return singular;
    }

    return undefined;
  }

  getAllEntries(): TermEntry[] {
    return [...this.entries];
  }
}

export function detectAiPageDensity(text: string, matcher: TermMatcher): PageDensityResult {
  const matches = matcher.findMatches(text, { firstOccurrenceOnly: false });
  const uniqueIds = new Set(matches.map((m) => m.entry.id));
  const wordCount = text.trim() ? text.trim().split(/\s+/).filter(Boolean).length : 0;
  const uniqueTermCount = uniqueIds.size;
  const totalMatches = matches.length;

  return {
    uniqueTermCount,
    totalMatches,
    wordCount,
    isHighDensityAiPage:
      uniqueTermCount >= 5 || (uniqueTermCount >= 3 && totalMatches >= 6),
  };
}

export function isAiSite(
  hostname: string,
  settings: Pick<UserSettings, 'aiSiteAllowlist' | 'siteBlocklist'>,
): boolean {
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
