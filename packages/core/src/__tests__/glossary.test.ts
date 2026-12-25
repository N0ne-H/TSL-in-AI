import { describe, expect, it } from 'vitest';
import {
  BUILTIN_GLOSSARY,
  GLOSSARY_BY_DOMAIN,
  GLOSSARY_STATS,
  validateGlossary,
} from '../glossary/loader';
import { TermMatcher } from '../matcher/termMatcher';
import type { TermDomain } from '../types/glossary';

describe('BUILTIN_GLOSSARY', () => {
  it('contains 500-800 validated entries with zero errors', () => {
    const errors = validateGlossary(BUILTIN_GLOSSARY);
    expect(errors).toEqual([]);
    expect(BUILTIN_GLOSSARY.length).toBeGreaterThanOrEqual(500);
    expect(BUILTIN_GLOSSARY.length).toBeLessThanOrEqual(800);
    expect(GLOSSARY_STATS.total).toBe(BUILTIN_GLOSSARY.length);
  });

  it('keeps each domain JSON pure and gives infra-systems and visual-reasoning deep coverage', () => {
    const domains: TermDomain[] = [
      'dl-foundations',
      'llm-transformer',
      'infra-systems',
      'visual-reasoning',
      'multimodal-gen',
      'rl-decision',
      'cv-classic-ml',
    ];

    for (const domain of domains) {
      const entries = GLOSSARY_BY_DOMAIN[domain];
      expect(entries.length).toBeGreaterThanOrEqual(40);
      expect(GLOSSARY_STATS.byDomain[domain]).toBe(entries.length);
      for (const entry of entries) {
        expect(entry.domain).toBe(domain);
        expect(entry.source).toBe('builtin');
      }
    }

    expect(GLOSSARY_BY_DOMAIN['infra-systems'].length).toBeGreaterThanOrEqual(60);
    expect(GLOSSARY_BY_DOMAIN['visual-reasoning'].length).toBeGreaterThanOrEqual(80);
  });

  it('preserves all original seed IDs and key 2025-2026 concepts', () => {
    const ids = new Set(BUILTIN_GLOSSARY.map((e) => e.id));
    for (const requiredId of [
      'backpropagation',
      'embedding',
      'ablation-study',
      'layer-normalization',
      'self-attention',
      'multi-head-attention',
      'grouped-query-attention',
      'kv-cache',
      'lora',
      'rlhf',
      'grpo',
      'rag',
      'visual-cot',
      'thinking-with-images',
      'set-of-mark',
      'dynamic-resolution',
      'visual-grounding',
      'multimodal-cot',
      'spatial-reasoning',
      'vision-token-compression',
      'q-former',
      'r1-v',
      'diffusion-model',
      'ppo',
      'vision-transformer',
      'vllm',
      'sglang',
      'llm',
      'dapo',
      'jepa',
      'v-jepa',
      'swe-bench',
      'context-engineering',
      'disaggregated-prefill',
      'muon-optimizer',
    ]) {
      expect(ids.has(requiredId), `Missing expected seed id: ${requiredId}`).toBe(true);
    }
  });

  it('avoids overly generic standalone everyday words as surfaces', () => {
    const banned = new Set([
      'model',
      'data',
      'image',
      'text',
      'layer',
      'input',
      'output',
      'head',
      'mask',
      'loss',
      'weight',
      'attention',
      'prompt',
      'agent',
      'map',
      'sam',
      'cat',
      'return',
    ]);

    for (const entry of BUILTIN_GLOSSARY) {
      for (const surface of [entry.term, ...entry.aliases]) {
        const lower = surface.trim().toLowerCase();
        // Acronyms like SAM or mAP are allowed only when explicitly case-sensitive.
        if (banned.has(lower)) {
          expect(
            surface !== lower && surface.length <= 4,
            `Overly generic lowercase surface "${surface}" on "${entry.id}"`,
          ).toBe(true);
        }
      }
    }
  });

  it('maintains strong internal prerequisite and related-term graph connectivity', () => {
    const matcher = new TermMatcher(BUILTIN_GLOSSARY);
    let totalRefs = 0;
    let resolvedRefs = 0;

    for (const entry of BUILTIN_GLOSSARY) {
      for (const ref of [...(entry.prerequisites ?? []), ...(entry.relatedTerms ?? [])]) {
        totalRefs += 1;
        if (matcher.lookupExact(ref)) {
          resolvedRefs += 1;
        }
      }
    }

    expect(totalRefs).toBeGreaterThan(300);
    expect(resolvedRefs / totalRefs).toBeGreaterThanOrEqual(0.85);
  });
});
