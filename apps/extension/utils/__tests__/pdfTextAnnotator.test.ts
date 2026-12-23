import { describe, expect, it } from 'vitest';
import { BUILTIN_GLOSSARY, TermMatcher } from '@tsl-in-ai/core';
import {
  buildVirtualPageText,
  cleanPdfSelectedText,
  extractPdfContextSentence,
  mapMatchesToSegments,
  normalizePdfInput,
} from '../pdfTextAnnotator';

describe('normalizePdfInput', () => {
  it('normalizes bare arXiv IDs and /abs/, /html/, /pdf/ links into PDF URLs', () => {
    expect(normalizePdfInput('2305.13245')).toBe('https://arxiv.org/pdf/2305.13245.pdf');
    expect(normalizePdfInput('2401.01234v2')).toBe('https://arxiv.org/pdf/2401.01234v2.pdf');
    expect(normalizePdfInput('https://arxiv.org/abs/2305.13245')).toBe(
      'https://arxiv.org/pdf/2305.13245.pdf',
    );
    expect(normalizePdfInput('https://arxiv.org/html/2403.00123v1#S2')).toBe(
      'https://arxiv.org/pdf/2403.00123v1.pdf',
    );
    expect(normalizePdfInput('https://arxiv.org/pdf/2305.13245')).toBe(
      'https://arxiv.org/pdf/2305.13245.pdf',
    );
    expect(normalizePdfInput('https://example.com/paper.pdf')).toBe(
      'https://example.com/paper.pdf',
    );
  });
});

describe('cleanPdfSelectedText', () => {
  it('rejoins hyphenated line breaks and collapses embedded newlines', () => {
    expect(
      cleanPdfSelectedText('We adopt Visual Chain-of-\nThought with Self-\n  Attention in\nlong contexts.'),
    ).toBe('We adopt Visual Chain-of-Thought with Self-Attention in long contexts.');
    expect(cleanPdfSelectedText('Line one\n\n  Line two   Line three')).toBe(
      'Line one Line two Line three',
    );
  });
});

describe('buildVirtualPageText & mapMatchesToSegments', () => {
  const matcher = new TermMatcher(BUILTIN_GLOSSARY);

  it('matches single-span and multiple terms inside one segment', () => {
    const map = buildVirtualPageText([
      { text: 'We pair KV Cache with LoRA and R1-V rewards.' },
    ]);
    const matches = matcher.findMatches(map.fullText, { firstOccurrenceOnly: true });
    expect(matches.map((m) => m.entry.id)).toEqual(['kv-cache', 'lora', 'r1-v']);

    const bySeg = mapMatchesToSegments(map, matches, 'p1');
    const slices = bySeg.get(0) ?? [];
    expect(slices).toHaveLength(3);
    expect(slices.map((s) => s.matchGroupId)).toEqual(['p1-0', 'p1-1', 'p1-2']);
  });

  it('stitches cross-span phrases and hyphen-wrapped terms with shared matchGroupId', () => {
    const segments = [
      { text: 'Our model uses Grouped-Query' },
      { text: 'Attention and Visual Chain-of-' },
      { text: 'Thought on MathVista.' },
    ];
    const map = buildVirtualPageText(segments);
    expect(map.fullText).toBe(
      'Our model uses Grouped-Query Attention and Visual Chain-of-Thought on MathVista.',
    );

    const matches = matcher.findMatches(map.fullText, { firstOccurrenceOnly: true });
    expect(matches.map((m) => m.entry.id)).toEqual([
      'grouped-query-attention',
      'visual-cot',
      'mathvista',
    ]);

    const bySeg = mapMatchesToSegments(map, matches, 'p2');
    const seg0 = bySeg.get(0)!;
    const seg1 = bySeg.get(1)!;
    const seg2 = bySeg.get(2)!;

    // "Grouped-Query" (seg0) + "Attention" (seg1) share group p2-0
    expect(segments[0]!.text.slice(seg0[0]!.localStart, seg0[0]!.localEnd)).toBe('Grouped-Query');
    expect(segments[1]!.text.slice(seg1[0]!.localStart, seg1[0]!.localEnd)).toBe('Attention');
    expect(seg0[0]!.matchGroupId).toBe(seg1[0]!.matchGroupId);

    // "Visual Chain-of-" (seg1) + "Thought" (seg2) share group p2-1
    expect(segments[1]!.text.slice(seg1[1]!.localStart, seg1[1]!.localEnd)).toBe(
      'Visual Chain-of-',
    );
    expect(segments[2]!.text.slice(seg2[0]!.localStart, seg2[0]!.localEnd)).toBe('Thought');
    expect(seg1[1]!.matchGroupId).toBe(seg2[0]!.matchGroupId);
  });

  it('deduplicates repeated terms across the virtual page when firstOccurrenceOnly is true', () => {
    const map = buildVirtualPageText([
      { text: 'First mention of Visual CoT.' },
      { text: 'Second mention of Visual CoT and Set-of-Mark.' },
    ]);
    const matches = matcher.findMatches(map.fullText, { firstOccurrenceOnly: true });
    expect(matches.map((m) => m.entry.id)).toEqual(['visual-cot', 'set-of-mark']);
  });
});

describe('extractPdfContextSentence', () => {
  it('extracts readable context around the matched term', () => {
    const fullText =
      'Introduction. Many prior baselines ignore high-resolution text details. We introduce Dynamic Resolution to slice images adaptively while preserving aspect ratio. Experiments confirm gains on DocVQA.';
    const ctx = extractPdfContextSentence(fullText, 'Dynamic Resolution');
    expect(ctx).toContain('Dynamic Resolution');
    expect(ctx).toContain('slice images adaptively');
    expect(ctx.length).toBeLessThanOrEqual(450);
  });
});
