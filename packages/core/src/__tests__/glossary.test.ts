import { describe, expect, it } from 'vitest';
import { BUILTIN_GLOSSARY, validateGlossary } from '../glossary/loader';
import type { TermDomain } from '../types/glossary';

describe('BUILTIN_GLOSSARY', () => {
  it('passes validation with zero errors', () => {
    const errors = validateGlossary(BUILTIN_GLOSSARY);
    expect(errors).toEqual([]);
    expect(BUILTIN_GLOSSARY.length).toBeGreaterThanOrEqual(20);
  });

  it('covers all 6 confirmed domains including visual-reasoning', () => {
    const domains = new Set<TermDomain>(BUILTIN_GLOSSARY.map((e) => e.domain));
    expect(domains.has('dl-foundations')).toBe(true);
    expect(domains.has('llm-transformer')).toBe(true);
    expect(domains.has('visual-reasoning')).toBe(true);
    expect(domains.has('multimodal-gen')).toBe(true);
    expect(domains.has('rl-decision')).toBe(true);
    expect(domains.has('cv-classic-ml')).toBe(true);
  });

  it('includes dedicated visual reasoning concepts', () => {
    const ids = new Set(BUILTIN_GLOSSARY.map((e) => e.id));
    expect(ids.has('visual-cot')).toBe(true);
    expect(ids.has('thinking-with-images')).toBe(true);
    expect(ids.has('set-of-mark')).toBe(true);
    expect(ids.has('dynamic-resolution')).toBe(true);
    expect(ids.has('visual-grounding')).toBe(true);
    expect(ids.has('r1-v')).toBe(true);
  });
});
