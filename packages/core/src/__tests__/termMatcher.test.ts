import { describe, expect, it } from 'vitest';
import { BUILTIN_GLOSSARY } from '../glossary/loader';
import { TermMatcher, isAiSite } from '../matcher/termMatcher';
import { DEFAULT_USER_SETTINGS } from '../types/settings';

describe('TermMatcher', () => {
  it('prefers longest phrase match (Grouped-Query Attention over Attention)', () => {
    const matcher = new TermMatcher(BUILTIN_GLOSSARY);
    const matches = matcher.findMatches('We adopt Grouped-Query Attention to shrink KV Cache.');
    expect(matches.map((m) => m.entry.id)).toEqual(['grouped-query-attention', 'kv-cache']);
    expect(matches[0].matchedText).toBe('Grouped-Query Attention');
  });

  it('enforces word boundaries and case sensitivity for short acronyms', () => {
    const matcher = new TermMatcher([
      ...BUILTIN_GLOSSARY,
      {
        id: 'gan',
        term: 'GAN',
        aliases: [],
        zhName: '生成对抗网络',
        domain: 'multimodal-gen',
        difficulty: 'beginner',
        briefIntuition: 'test',
        roleInAI: 'test',
        analogy: 'test',
        formalDefinition: 'test',
      },
    ]);

    expect(matcher.findMatches('We began using some rag dolls and gan methods.')).toEqual([]);
    const matches = matcher.findMatches('We combine RAG, SoM, and ViT in a GAN pipeline.');
    expect(matches.map((m) => m.entry.id)).toEqual(['rag', 'set-of-mark', 'vision-transformer', 'gan']);
  });

  it('supports firstOccurrenceOnly across multiple blocks via shared seenTermIds', () => {
    const matcher = new TermMatcher(BUILTIN_GLOSSARY);
    const seen = new Set<string>();
    const first = matcher.findMatches('Visual CoT improves Visual CoT accuracy.', {
      firstOccurrenceOnly: true,
      seenTermIds: seen,
    });
    const second = matcher.findMatches('Another Visual CoT example with R1-V.', {
      firstOccurrenceOnly: true,
      seenTermIds: seen,
    });

    expect(first.map((m) => m.entry.id)).toEqual(['visual-cot']);
    expect(second.map((m) => m.entry.id)).toEqual(['r1-v']);
  });

  it('excludes mastered terms', () => {
    const matcher = new TermMatcher(BUILTIN_GLOSSARY, ['kv-cache']);
    const matches = matcher.findMatches('We use KV Cache and LoRA.');
    expect(matches.map((m) => m.entry.id)).toEqual(['lora']);
  });

  it('detects exact term lookup case-insensitively', () => {
    const matcher = new TermMatcher(BUILTIN_GLOSSARY);
    expect(matcher.lookupExact('anyres')?.id).toBe('dynamic-resolution');
    expect(matcher.lookupExact('Thinking with Images')?.id).toBe('thinking-with-images');
  });
});

describe('isAiSite', () => {
  it('activates on built-in AI/research hosts and respects blocklist', () => {
    expect(isAiSite('arxiv.org', DEFAULT_USER_SETTINGS)).toBe(true);
    expect(isAiSite('ar5iv.labs.arxiv.org', DEFAULT_USER_SETTINGS)).toBe(true);
    expect(isAiSite('news.example.com', DEFAULT_USER_SETTINGS)).toBe(false);
    expect(
      isAiSite('github.com', {
        ...DEFAULT_USER_SETTINGS,
        siteBlocklist: ['github.com'],
      }),
    ).toBe(false);
  });
});
