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
  it('contains 1000-1300 validated entries with zero errors', () => {
    const errors = validateGlossary(BUILTIN_GLOSSARY);
    expect(errors).toEqual([]);
    expect(BUILTIN_GLOSSARY.length).toBeGreaterThanOrEqual(1000);
    expect(BUILTIN_GLOSSARY.length).toBeLessThanOrEqual(1300);
    expect(GLOSSARY_STATS.total).toBe(BUILTIN_GLOSSARY.length);
    expect(BUILTIN_GLOSSARY.filter((e) => e.metricDirection).length).toBeGreaterThanOrEqual(120);
  });

  it('keeps each domain JSON pure and gives core, frontier, and paper-metrics domains deep coverage', () => {
    const domains: TermDomain[] = [
      'dl-foundations',
      'llm-transformer',
      'infra-systems',
      'visual-reasoning',
      'multimodal-gen',
      'rl-decision',
      'cv-classic-ml',
      'paper-metrics',
    ];

    for (const domain of domains) {
      const entries = GLOSSARY_BY_DOMAIN[domain];
      expect(entries.length).toBeGreaterThanOrEqual(90);
      expect(GLOSSARY_STATS.byDomain[domain]).toBe(entries.length);
      for (const entry of entries) {
        expect(entry.domain).toBe(domain);
        expect(entry.source).toBe('builtin');
      }
    }

    expect(GLOSSARY_BY_DOMAIN['llm-transformer'].length).toBeGreaterThanOrEqual(180);
    expect(GLOSSARY_BY_DOMAIN['infra-systems'].length).toBeGreaterThanOrEqual(110);
    expect(GLOSSARY_BY_DOMAIN['visual-reasoning'].length).toBeGreaterThanOrEqual(110);
    expect(GLOSSARY_BY_DOMAIN['paper-metrics'].length).toBeGreaterThanOrEqual(140);
  });

  it('preserves all original seed IDs and key 2025-2026 & paper-metrics concepts', () => {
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
      'psnr',
      'ssim',
      'lpips',
      'miou',
      'wer',
      'ndcg',
      'mrr',
      'cider',
      'bertscore',
      'rmse',
      'mean-absolute-error',
      'sota',
      'flops',
      'p99-latency',
      'mixture-of-block-attention',
      'deepseek-sparse-attention',
      'engram-conditional-memory',
      'mamba-3',
      'latent-reasoning',
      'generative-reward-model',
      'sycophancy',
      'emergent-misalignment',
      'cross-layer-transcoder',
      'mooncake-architecture',
      'nixl',
      'sageattention',
      'flexattention',
      'tilelang',
      'quarot',
      'meanflow',
      'teacache',
      'mmdit',
      'flow-grpo',
      'world-action-model',
      'diffusion-policy',
      'action-chunking',
      'vggt',
      'simpo',
      'lightgbm',
      'shap',
      'livecodebench',
      'frontiermath',
      'tau-bench',
      'ruler-benchmark',
      'video-mme',
      'maj-at-k',
      'calibration-curve',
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
