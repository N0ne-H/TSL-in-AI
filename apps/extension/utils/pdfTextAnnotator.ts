import type { TermEntry, TermMatch, TermMatcher } from '@tsl-in-ai/core';

export const PDF_TERM_MARK_CLASS = 'tsl-in-ai-pdf-term';
export const PDF_TERM_HOVER_CLASS = 'tsl-in-ai-pdf-term-hover';

const DASH_END_RE = /[-\u2010-\u2015\u2212]$/;
const ASCII_ALPHA_START_RE = /^[A-Za-z]/;
const WHITESPACE_END_RE = /\s$/;
const WHITESPACE_START_RE = /^\s/;

export interface VirtualSegmentSpan {
  index: number;
  start: number;
  end: number;
}

export interface VirtualTextMap {
  fullText: string;
  segments: VirtualSegmentSpan[];
}

export interface SegmentHighlightSlice {
  localStart: number;
  localEnd: number;
  entry: TermEntry;
  matchGroupId: string;
  matchedText: string;
}

export interface AnnotatePdfResult {
  matches: TermMatch[];
  uniqueTerms: TermEntry[];
  fullText: string;
}

/**
 * Normalizes bare arXiv IDs, /abs/ links, /html/ links, and extensionless /pdf/ links
 * into direct PDF URLs.
 */
export function normalizePdfInput(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';

  // Bare arXiv ID like 2305.13245 or 2401.01234v2
  if (/^\d{4}\.\d{4,5}(?:v\d+)?$/i.test(trimmed)) {
    return `https://arxiv.org/pdf/${trimmed}.pdf`;
  }

  const arxivMatch = trimmed.match(
    /^https?:\/\/arxiv\.org\/(?:abs|html|pdf)\/([^?#]+?)(?:\.pdf)?(?:[?#].*)?$/i,
  );
  if (arxivMatch?.[1]) {
    return `https://arxiv.org/pdf/${arxivMatch[1]}.pdf`;
  }

  return trimmed;
}

/**
 * Cleans PDF selection artifacts: rejoins hyphenated line breaks and collapses
 * embedded line wraps into single spaces for cleaner matching and translation.
 */
export function cleanPdfSelectedText(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/([A-Za-z0-9])[-\u2010-\u2015\u2212]\s*[\r\n]+\s*([A-Za-z0-9])/g, '$1-$2')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Stitches sequential PDF text runs into one virtual string while tracking each
 * segment's exact [start, end) range in the virtual text.
 */
export function buildVirtualPageText(segments: Array<{ text: string }>): VirtualTextMap {
  let fullText = '';
  const mapped: VirtualSegmentSpan[] = [];

  for (let i = 0; i < segments.length; i += 1) {
    const text = segments[i]?.text ?? '';
    if (!text) {
      mapped.push({ index: i, start: fullText.length, end: fullText.length });
      continue;
    }

    if (fullText.length > 0) {
      const endsWithDash = DASH_END_RE.test(fullText);
      const startsWithAlpha = ASCII_ALPHA_START_RE.test(text);
      const alreadySpaced = WHITESPACE_END_RE.test(fullText) || WHITESPACE_START_RE.test(text);

      if (endsWithDash && startsWithAlpha) {
        // Rejoin hyphen-wrapped words directly: "Visual Chain-of-" + "Thought"
      } else if (!alreadySpaced) {
        fullText += ' ';
      }
    }

    const start = fullText.length;
    fullText += text;
    const end = fullText.length;
    mapped.push({ index: i, start, end });
  }

  return { fullText, segments: mapped };
}

/**
 * Maps virtual-page TermMatches back onto individual PDF text segment slices,
 * linking fragments of cross-span matches with a shared matchGroupId.
 */
export function mapMatchesToSegments(
  virtualMap: VirtualTextMap,
  matches: TermMatch[],
  groupPrefix = 'pdf',
): Map<number, SegmentHighlightSlice[]> {
  const bySegment = new Map<number, SegmentHighlightSlice[]>();

  matches.forEach((match, matchIdx) => {
    const matchGroupId = `${groupPrefix}-${matchIdx}`;
    for (const seg of virtualMap.segments) {
      if (seg.end <= match.start) continue;
      if (seg.start >= match.end) break;

      const overlapStart = Math.max(seg.start, match.start);
      const overlapEnd = Math.min(seg.end, match.end);
      if (overlapEnd <= overlapStart) continue;

      const slice: SegmentHighlightSlice = {
        localStart: overlapStart - seg.start,
        localEnd: overlapEnd - seg.start,
        entry: match.entry,
        matchGroupId,
        matchedText: match.matchedText,
      };
      const list = bySegment.get(seg.index);
      if (list) {
        list.push(slice);
      } else {
        bySegment.set(seg.index, [slice]);
      }
    }
  });

  for (const list of bySegment.values()) {
    list.sort((a, b) => a.localStart - b.localStart);
  }

  return bySegment;
}

/**
 * Extracts a clean ~450-char sentence window surrounding matchedText inside virtual fullText.
 */
export function extractPdfContextSentence(fullText: string, matchedText: string): string {
  const cleaned = fullText.replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';

  const needle = matchedText.replace(/\s+/g, ' ').trim();
  const idx = needle ? cleaned.toLowerCase().indexOf(needle.toLowerCase()) : -1;
  if (idx === -1) {
    return cleaned.slice(0, 450);
  }

  const maxWindow = 450;
  let start = Math.max(0, idx - 180);
  let end = Math.min(cleaned.length, idx + needle.length + 220);

  if (start > 0) {
    const prevBoundary = cleaned.lastIndexOf('. ', idx);
    if (prevBoundary !== -1 && idx - prevBoundary <= 260) {
      start = prevBoundary + 2;
    }
  }
  if (end < cleaned.length) {
    const nextBoundary = cleaned.indexOf('. ', idx + needle.length);
    if (nextBoundary !== -1 && nextBoundary - idx <= 300) {
      end = nextBoundary + 1;
    }
  }

  const slice = cleaned.slice(start, end).trim();
  return slice.length > maxWindow ? slice.slice(0, maxWindow) : slice;
}

export function clearPdfAnnotations(container: HTMLElement): void {
  const marks = container.querySelectorAll(`mark.${PDF_TERM_MARK_CLASS}`);
  for (const mark of marks) {
    mark.replaceWith(document.createTextNode(mark.textContent ?? ''));
  }
  container.normalize();
}

export function unmarkPdfTermId(container: HTMLElement, termId: string): void {
  const escaped =
    typeof CSS !== 'undefined' && CSS.escape
      ? CSS.escape(termId)
      : termId.replace(/["\\]/g, '\\$&');
  const marks = container.querySelectorAll(`mark.${PDF_TERM_MARK_CLASS}[data-term-id="${escaped}"]`);
  for (const mark of marks) {
    mark.replaceWith(document.createTextNode(mark.textContent ?? ''));
  }
  container.normalize();
}

export function setPdfMatchGroupHover(container: HTMLElement, groupId: string | null): void {
  const active = container.querySelectorAll(`mark.${PDF_TERM_HOVER_CLASS}`);
  for (const el of active) {
    el.classList.remove(PDF_TERM_HOVER_CLASS);
  }
  if (!groupId) return;

  const escaped =
    typeof CSS !== 'undefined' && CSS.escape
      ? CSS.escape(groupId)
      : groupId.replace(/["\\]/g, '\\$&');
  const targets = container.querySelectorAll(
    `mark.${PDF_TERM_MARK_CLASS}[data-match-group="${escaped}"]`,
  );
  for (const el of targets) {
    el.classList.add(PDF_TERM_HOVER_CLASS);
  }
}

/**
 * Highlights glossary terms across PDF.js TextLayer nodes using <mark> elements
 * to avoid colliding with PDF.js v6's `.textLayer :is(span, br)` absolute positioning.
 */
export function annotatePdfTextLayer(
  container: HTMLElement,
  matcher: TermMatcher,
  options: { firstOccurrenceOnly?: boolean; groupPrefix?: string } = {},
): AnnotatePdfResult {
  clearPdfAnnotations(container);

  const textNodes: Text[] = [];
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const value = node.nodeValue;
      if (!value || value.length === 0) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  let current = walker.nextNode();
  while (current) {
    textNodes.push(current as Text);
    current = walker.nextNode();
  }

  if (textNodes.length === 0) {
    return { matches: [], uniqueTerms: [], fullText: '' };
  }

  const virtualMap = buildVirtualPageText(
    textNodes.map((n) => ({ text: n.nodeValue ?? '' })),
  );
  const matches = matcher.findMatches(virtualMap.fullText, {
    firstOccurrenceOnly: options.firstOccurrenceOnly ?? true,
  });

  if (matches.length === 0) {
    return { matches: [], uniqueTerms: [], fullText: virtualMap.fullText };
  }

  const bySegment = mapMatchesToSegments(
    virtualMap,
    matches,
    options.groupPrefix ?? 'pdf',
  );

  for (const [segIndex, slices] of bySegment.entries()) {
    const node = textNodes[segIndex];
    if (!node || !node.parentNode) continue;
    const raw = node.nodeValue ?? '';
    const fragment = document.createDocumentFragment();
    let cursor = 0;

    for (const slice of slices) {
      if (slice.localStart > cursor) {
        fragment.appendChild(document.createTextNode(raw.slice(cursor, slice.localStart)));
      }
      const mark = document.createElement('mark');
      mark.className = PDF_TERM_MARK_CLASS;
      mark.dataset.termId = slice.entry.id;
      mark.dataset.matchGroup = slice.matchGroupId;
      mark.dataset.matchedText = slice.matchedText;
      mark.textContent = raw.slice(slice.localStart, slice.localEnd);
      fragment.appendChild(mark);
      cursor = slice.localEnd;
    }

    if (cursor < raw.length) {
      fragment.appendChild(document.createTextNode(raw.slice(cursor)));
    }

    node.parentNode.replaceChild(fragment, node);
  }

  const seenIds = new Set<string>();
  const uniqueTerms: TermEntry[] = [];
  for (const match of matches) {
    if (!seenIds.has(match.entry.id)) {
      seenIds.add(match.entry.id);
      uniqueTerms.push(match.entry);
    }
  }

  return { matches, uniqueTerms, fullText: virtualMap.fullText };
}
