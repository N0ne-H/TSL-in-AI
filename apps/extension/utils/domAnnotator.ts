import type { TermEntry, TermMatcher } from '@tsl-in-ai/core';
import type { AnchorRect } from './positioning';

export const TERM_SPAN_CLASS = 'tsl-in-ai-term';
export const STYLE_ELEMENT_ID = 'tsl-in-ai-host-underline-style';

const SKIP_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'CODE',
  'PRE',
  'KBD',
  'SAMP',
  'TEXTAREA',
  'INPUT',
  'SELECT',
  'BUTTON',
  'SVG',
  'MATH',
  'CANVAS',
  'IFRAME',
]);

const SKIP_ANCESTOR_SELECTOR = [
  '.katex',
  '.MathJax',
  'mjx-container',
  `.${TERM_SPAN_CLASS}`,
  'tsl-in-ai-ui',
  '[contenteditable="true"]',
].join(', ');

const WORD_CHAR_RE = /[A-Za-z0-9\-/]/;
const HAS_LETTER_RE = /[A-Za-z]/;

interface CaretPositionLike {
  offsetNode: Node;
  offset: number;
}

interface DocumentWithCaret {
  caretPositionFromPoint?: (x: number, y: number) => CaretPositionLike | null;
  caretRangeFromPoint?: (x: number, y: number) => Range | null;
}

export type PointLookupResult =
  | {
      kind: 'known';
      entry: TermEntry;
      matchedText: string;
      rect: AnchorRect;
      contextSentence: string;
    }
  | {
      kind: 'unknown';
      word: string;
      rect: AnchorRect;
      contextSentence: string;
    };

export function injectHostUnderlineStyle(): void {
  if (document.getElementById(STYLE_ELEMENT_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ELEMENT_ID;
  style.textContent = `
    .${TERM_SPAN_CLASS} {
      text-decoration: underline dotted rgba(79, 70, 229, 0.45);
      text-underline-offset: 3px;
      text-decoration-thickness: 1.5px;
      cursor: help;
      border-radius: 2px;
      transition: background-color 120ms ease, text-decoration-color 120ms ease;
    }
    .${TERM_SPAN_CLASS}:hover {
      background-color: rgba(79, 70, 229, 0.08);
      text-decoration-color: rgba(79, 70, 229, 0.9);
    }
  `;
  document.head.appendChild(style);
}

export function extractSurroundingSentence(el: Element): string {
  const block = el.closest('p, li, td, blockquote, h1, h2, h3, article, section, div') ?? el;
  const text = (block.textContent ?? '').replace(/\s+/g, ' ').trim();
  return text.slice(0, 600);
}

function isSkippedElement(el: Element | null): boolean {
  if (!el) return true;
  if (SKIP_TAGS.has(el.tagName.toUpperCase())) return true;
  if ((el as HTMLElement).isContentEditable) return true;
  if (el.closest(SKIP_ANCESTOR_SELECTOR)) return true;
  // Also skip SVG/MATH descendants whose tagName might be lowercase in XML/HTML namespaces.
  if (el.closest('svg, math, code, pre, textarea, input, select, button')) return true;
  return false;
}

function isOurNode(node: Node): boolean {
  if (node instanceof Element) {
    return (
      node.tagName === 'TSL-IN-AI-UI' ||
      node.classList.contains(TERM_SPAN_CLASS) ||
      Boolean(node.closest?.('tsl-in-ai-ui'))
    );
  }
  return Boolean(node.parentElement?.closest('tsl-in-ai-ui'));
}

export function collectVisibleSampleText(maxChars = 12_000): string {
  if (!document.body) return '';
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (isSkippedElement(node.parentElement)) return NodeFilter.FILTER_REJECT;
      const val = node.nodeValue;
      if (!val || val.trim().length < 2) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  const chunks: string[] = [];
  let length = 0;
  let current = walker.nextNode();
  while (current && length < maxChars) {
    const cleaned = (current.nodeValue ?? '').replace(/\s+/g, ' ').trim();
    if (cleaned) {
      chunks.push(cleaned);
      length += cleaned.length + 1;
    }
    current = walker.nextNode();
  }
  return chunks.join(' ').slice(0, maxChars);
}

export class PageAnnotator {
  private matcher: TermMatcher;
  private firstOccurrenceOnly: boolean;
  private seenTermIds = new Set<string>();
  private observer: MutationObserver | null = null;
  private pendingNodes = new Set<Node>();
  private debounceTimer: number | null = null;
  private active = false;

  constructor(matcher: TermMatcher, firstOccurrenceOnly: boolean) {
    this.matcher = matcher;
    this.firstOccurrenceOnly = firstOccurrenceOnly;
  }

  updateConfig(matcher: TermMatcher, firstOccurrenceOnly: boolean): void {
    this.matcher = matcher;
    this.firstOccurrenceOnly = firstOccurrenceOnly;
  }

  isActive(): boolean {
    return this.active;
  }

  start(root: Node = document.body): void {
    if (this.active || !root) return;
    this.active = true;
    injectHostUnderlineStyle();
    this.annotateSubtree(root);

    this.observer = new MutationObserver((mutations) => {
      if (!this.active) return;
      let queued = false;
      for (const mutation of mutations) {
        if (isOurNode(mutation.target)) continue;
        for (const added of mutation.addedNodes) {
          if (isOurNode(added)) continue;
          if (added.nodeType === Node.TEXT_NODE || added.nodeType === Node.ELEMENT_NODE) {
            this.pendingNodes.add(added);
            queued = true;
          }
        }
      }
      if (queued) {
        this.scheduleFlush();
      }
    });

    this.observer.observe(root, { childList: true, subtree: true });
  }

  restart(matcher: TermMatcher, firstOccurrenceOnly: boolean, root: Node = document.body): void {
    this.stop(true);
    this.matcher = matcher;
    this.firstOccurrenceOnly = firstOccurrenceOnly;
    this.start(root);
  }

  stop(clearExisting = false): void {
    this.active = false;
    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.pendingNodes.clear();
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
    if (clearExisting) {
      this.clearAllAnnotations();
      this.seenTermIds.clear();
    }
  }

  unmarkTermId(termId: string): void {
    const escapedId =
      typeof CSS !== 'undefined' && CSS.escape
        ? CSS.escape(termId)
        : termId.replace(/["\\]/g, '\\$&');
    const spans = document.querySelectorAll(`.${TERM_SPAN_CLASS}[data-term-id="${escapedId}"]`);
    for (const span of spans) {
      span.replaceWith(document.createTextNode(span.textContent ?? ''));
    }
  }

  clearAllAnnotations(): void {
    const spans = document.querySelectorAll(`.${TERM_SPAN_CLASS}`);
    for (const span of spans) {
      span.replaceWith(document.createTextNode(span.textContent ?? ''));
    }
  }

  private scheduleFlush(): void {
    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = window.setTimeout(() => {
      this.debounceTimer = null;
      if (!this.active) return;
      const batch = Array.from(this.pendingNodes);
      this.pendingNodes.clear();

      // Pause observation briefly while inserting our own span wrappers.
      this.observer?.disconnect();
      try {
        for (const node of batch) {
          if (!node.isConnected) continue;
          this.annotateSubtree(node);
        }
      } finally {
        if (this.active && this.observer && document.body) {
          this.observer.observe(document.body, { childList: true, subtree: true });
        }
      }
    }, 250);
  }

  annotateSubtree(root: Node): void {
    if (!root.isConnected && root !== document.body) return;

    const textNodes: Text[] = [];
    if (root.nodeType === Node.TEXT_NODE) {
      const textNode = root as Text;
      if (
        !isSkippedElement(textNode.parentElement) &&
        (textNode.nodeValue?.trim().length ?? 0) >= 2
      ) {
        textNodes.push(textNode);
      }
    } else if (root.nodeType === Node.ELEMENT_NODE) {
      if (isSkippedElement(root as Element)) return;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          if (isSkippedElement(node.parentElement)) return NodeFilter.FILTER_REJECT;
          const value = node.nodeValue;
          if (!value || value.trim().length < 2) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        },
      });
      let current = walker.nextNode();
      while (current) {
        textNodes.push(current as Text);
        current = walker.nextNode();
      }
    }

    for (const node of textNodes) {
      const content = node.nodeValue ?? '';
      const matches = this.matcher.findMatches(content, {
        firstOccurrenceOnly: this.firstOccurrenceOnly,
        seenTermIds: this.seenTermIds,
      });
      if (matches.length === 0) continue;

      const fragment = document.createDocumentFragment();
      let cursor = 0;
      for (const match of matches) {
        if (match.start > cursor) {
          fragment.appendChild(document.createTextNode(content.slice(cursor, match.start)));
        }
        const span = document.createElement('span');
        span.className = TERM_SPAN_CLASS;
        span.dataset.termId = match.entry.id;
        span.textContent = match.matchedText;
        fragment.appendChild(span);
        cursor = match.end;
      }
      if (cursor < content.length) {
        fragment.appendChild(document.createTextNode(content.slice(cursor)));
      }
      node.parentNode?.replaceChild(fragment, node);
    }
  }
}

export function extractWordOrTermAtPoint(
  x: number,
  y: number,
  fullMatcher: TermMatcher,
): PointLookupResult | null {
  const doc = document as DocumentWithCaret;
  let node: Node | null = null;
  let offset = 0;

  if (typeof doc.caretPositionFromPoint === 'function') {
    const pos = doc.caretPositionFromPoint(x, y);
    if (pos) {
      node = pos.offsetNode;
      offset = pos.offset;
    }
  } else if (typeof doc.caretRangeFromPoint === 'function') {
    const range = doc.caretRangeFromPoint(x, y);
    if (range) {
      node = range.startContainer;
      offset = range.startOffset;
    }
  }

  if (!node || node.nodeType !== Node.TEXT_NODE) return null;
  const parent = node.parentElement;
  if (!parent) return null;
  if (parent.closest('tsl-in-ai-ui, .katex, .MathJax, mjx-container, [contenteditable="true"]')) {
    return null;
  }
  if (SKIP_TAGS.has(parent.tagName.toUpperCase())) return null;

  const text = node.nodeValue ?? '';
  if (!text) return null;

  const contextSentence = extractSurroundingSentence(parent);

  // 1. Check if pointer sits on any known glossary term (even repeated or mastered).
  const matches = fullMatcher.findMatches(text, { firstOccurrenceOnly: false });
  const hit = matches.find((m) => offset >= m.start && offset <= m.end);
  if (hit) {
    const range = document.createRange();
    range.setStart(node, hit.start);
    range.setEnd(node, hit.end);
    const r = range.getBoundingClientRect();
    if (r.width > 0 || r.height > 0) {
      return {
        kind: 'known',
        entry: hit.entry,
        matchedText: hit.matchedText,
        rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
        contextSentence,
      };
    }
  }

  // 2. Otherwise extract the English/hyphenated token under the cursor.
  let start = offset;
  let end = offset;
  while (start > 0 && WORD_CHAR_RE.test(text[start - 1]!)) start -= 1;
  while (end < text.length && WORD_CHAR_RE.test(text[end]!)) end += 1;

  // Trim leading/trailing punctuation hyphens/slashes.
  while (start < end && (text[start] === '-' || text[start] === '/')) start += 1;
  while (end > start && (text[end - 1] === '-' || text[end - 1] === '/')) end -= 1;

  const word = text.slice(start, end).trim();
  if (word.length < 2 || !HAS_LETTER_RE.test(word)) return null;

  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  const r = range.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return null;

  return {
    kind: 'unknown',
    word,
    rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
    contextSentence,
  };
}
