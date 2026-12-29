import { describe, expect, it } from 'vitest';
import { BUILTIN_GLOSSARY } from '../glossary/loader';
import { TermMatcher, detectAiPageDensity, isAiSite } from '../matcher/termMatcher';
import { DEFAULT_USER_SETTINGS } from '../types/settings';

describe('TermMatcher', () => {
  it('prefers longest phrase matches across overlapping candidates', () => {
    const matcher = new TermMatcher(BUILTIN_GLOSSARY);
    const matches = matcher.findMatches(
      'We combine Grouped-Query Attention, Multimodal Chain-of-Thought, Vision Token Compression, Self-Supervised Learning, and Cross-Entropy Loss.',
    );

    expect(matches.map((m) => m.entry.id)).toEqual([
      'grouped-query-attention',
      'multimodal-cot',
      'vision-token-compression',
      'self-supervised-learning',
      'cross-entropy-loss',
    ]);
  });

  it('prevents inner sub-term leaks when firstOccurrenceOnly suppresses a repeated compound term', () => {
    const matcher = new TermMatcher(BUILTIN_GLOSSARY);
    const seen = new Set<string>();
    const first = matcher.findMatches(
      'Visual Chain-of-Thought boosts Visual Chain-of-Thought benchmarks and Self-Attention.',
      { firstOccurrenceOnly: true, seenTermIds: seen },
    );
    const second = matcher.findMatches(
      'Our method extends Visual Chain-of-Thought and Chain-of-Thought separately.',
      { firstOccurrenceOnly: true, seenTermIds: seen },
    );

    expect(first.map((m) => m.entry.id)).toEqual(['visual-cot', 'self-attention']);
    // Only the standalone second "Chain-of-Thought" should match; the one inside
    // "Visual Chain-of-Thought" must NOT leak!
    expect(second.map((m) => m.entry.id)).toEqual(['chain-of-thought']);
    expect(second[0]!.start).toBeGreaterThan(second[0]!.end - 20);
    expect(
      'Our method extends Visual Chain-of-Thought and Chain-of-Thought separately.'.slice(
        second[0]!.start - 4,
        second[0]!.end,
      ),
    ).toBe('and Chain-of-Thought');
  });

  it('supports hyphen-space variants and Unicode dash normalization', () => {
    const matcher = new TermMatcher(BUILTIN_GLOSSARY);
    const matches = matcher.findMatches(
      'Using self attention, fine tuning, and zero–shot prompting.',
    );

    expect(matches.map((m) => m.entry.id)).toEqual([
      'self-attention',
      'fine-tuning',
      'zero-shot',
    ]);
    expect(matches[2]!.matchedText).toBe('zero–shot');
  });

  it('enforces word boundaries and case sensitivity for short acronyms', () => {
    const matcher = new TermMatcher(BUILTIN_GLOSSARY);

    expect(
      matcher.findMatches(
        'We began a world tour with sam, clip, map, rag dolls, som, cot, and gan.',
      ),
    ).toEqual([]);

    const matches = matcher.findMatches(
      'We combine RAG, SoM, ViT, SAM, mAP, R1-V, and GAN in one pipeline.',
    );
    expect(matches.map((m) => m.entry.id)).toEqual([
      'rag',
      'set-of-mark',
      'vision-transformer',
      'segment-anything-model',
      'mean-average-precision',
      'r1-v',
      'gan',
    ]);
  });

  it('supports safe regular plural matching for multi-letter terms', () => {
    const matcher = new TermMatcher(BUILTIN_GLOSSARY);
    const matches = matcher.findMatches(
      'Dense embeddings, diffusion models, and visual hallucinations affect accuracy.',
    );
    expect(matches.map((m) => m.entry.id)).toEqual([
      'embedding',
      'diffusion-model',
      'visual-hallucination',
    ]);
    expect(matches.map((m) => m.matchedText)).toEqual([
      'embeddings',
      'diffusion models',
      'visual hallucinations',
    ]);
  });

  it('excludes mastered terms and supports case-insensitive exact lookups', () => {
    const matcher = new TermMatcher(BUILTIN_GLOSSARY, ['kv-cache']);
    const matches = matcher.findMatches('We use KV Cache and LoRA.');
    expect(matches.map((m) => m.entry.id)).toEqual(['lora']);
    expect(matcher.lookupExact('anyres')?.id).toBe('dynamic-resolution');
    expect(matcher.lookupExact('self attention')?.id).toBe('self-attention');
  });

  it('normalizes plurals, punctuation, and possessives in lookupExact', () => {
    const matcher = new TermMatcher(BUILTIN_GLOSSARY);
    expect(matcher.lookupExact('Transformers')?.id).toBe('transformer');
    expect(matcher.lookupExact('Transformers,')?.id).toBe('transformer');
    expect(matcher.lookupExact('"Transformer\'s"')?.id).toBe('transformer');
    expect(matcher.lookupExact('MLLMs')?.id).toBe('multimodal-llm');
    expect(matcher.lookupExact('VLMs')?.id).toBe('vision-language-model');
    expect(matcher.lookupExact('ViTs')?.id).toBe('vision-transformer');
    expect(matcher.lookupExact('MoEs')?.id).toBe('mixture-of-experts');
    expect(matcher.lookupExact('embeddings')?.id).toBe('embedding');
    expect(matcher.lookupExact('policies')?.id).toBe('policy');
    expect(matcher.lookupExact('cross-entropy losses')?.id).toBe('cross-entropy-loss');
    expect(matcher.lookupExact('fine tuning')?.id).toBe('fine-tuning');
    expect(matcher.lookupExact('self-attention')?.id).toBe('self-attention');

    const customMatcher = new TermMatcher([
      {
        id: 'bounding-box',
        term: 'Bounding Box',
        aliases: [],
        zhName: '边界框',
        domain: 'cv-classic-ml',
        difficulty: 'beginner',
        briefIntuition: '',
        roleInAI: '',
        analogy: '',
        formalDefinition: '',
        source: 'builtin',
      },
      {
        id: 'matrix',
        term: 'Matrix',
        aliases: [],
        zhName: '矩阵',
        domain: 'dl-foundations',
        difficulty: 'beginner',
        briefIntuition: '',
        roleInAI: '',
        analogy: '',
        formalDefinition: '',
        source: 'builtin',
      },
    ]);
    expect(customMatcher.lookupExact('bounding boxes')?.id).toBe('bounding-box');
    expect(customMatcher.lookupExact('matrices')?.id).toBe('matrix');
  });

  it('matches uppercase acronym plurals without false-matching lowercase words', () => {
    const matcher = new TermMatcher(BUILTIN_GLOSSARY);
    const matches = matcher.findMatches('MLLMs, VLMs, MoEs, and ViTs use Transformers.');
    expect(matches.map((m) => m.entry.id)).toEqual([
      'multimodal-llm',
      'vision-language-model',
      'mixture-of-experts',
      'vision-transformer',
      'transformer',
    ]);
    expect(matcher.findMatches('We saw mllms, vlms, moes, and vits casually.')).toEqual([]);
  });

  it('matches newly added inference systems and 2025-2026 frontier terms', () => {
    const matcher = new TermMatcher(BUILTIN_GLOSSARY);
    expect(matcher.lookupExact('vLLM')?.id).toBe('vllm');
    expect(matcher.lookupExact('vllm')?.id).toBe('vllm');
    expect(matcher.lookupExact('SGLang')?.id).toBe('sglang');
    expect(matcher.lookupExact('LLMs')?.id).toBe('llm');
    expect(matcher.lookupExact('DAPO')?.id).toBe('dapo');
    expect(matcher.lookupExact('RadixAttention')?.id).toBe('radix-attention');
    expect(matcher.lookupExact('TensorRT-LLM')?.id).toBe('tensorrt-llm');
    expect(matcher.lookupExact('SWE-bench')?.id).toBe('swe-bench');
    expect(matcher.lookupExact('VL-JEPA')?.id).toBe('vl-jepa');

    const found = matcher.findMatches(
      'We serve LLMs with vLLM, SGLang (RadixAttention), and TensorRT-LLM, then evaluate DAPO on SWE-bench and VL-JEPA.',
    );
    expect(found.map((m) => m.entry.id)).toEqual([
      'llm',
      'vllm',
      'sglang',
      'radix-attention',
      'tensorrt-llm',
      'dapo',
      'swe-bench',
      'vl-jepa',
    ]);
  });

  it('matches paper-table metrics with @K, arrows, and units while avoiding lowercase false positives', () => {
    const matcher = new TermMatcher(BUILTIN_GLOSSARY);
    expect(matcher.lookupExact('PSNR ↑')?.id).toBe('psnr');
    expect(matcher.lookupExact('LPIPS ↓')?.id).toBe('lpips');
    expect(matcher.lookupExact('mIoU (%)')?.id).toBe('miou');
    expect(matcher.lookupExact('Recall@10')?.id).toBe('recall-at-k');
    expect(matcher.lookupExact('R@20')?.id).toBe('recall-at-k');
    expect(matcher.lookupExact('NDCG@20')?.id).toBe('ndcg');
    expect(matcher.lookupExact('Pass@64')?.id).toBe('pass-at-k');
    expect(matcher.lookupExact('mAP@0.5')?.id).toBe('ap50-ap75');
    expect(matcher.lookupExact('AP50')?.id).toBe('ap50-ap75');
    expect(matcher.lookupExact('WER')?.id).toBe('wer');
    expect(matcher.lookupExact('CIDEr')?.id).toBe('cider');
    expect(matcher.lookupExact('BERTScore')?.id).toBe('bertscore');
    expect(matcher.lookupExact('SOTA')?.id).toBe('sota');
    expect(matcher.lookupExact('FLOPs')?.id).toBe('flops');
    expect(matcher.lookupExact('P99 Latency')?.id).toBe('p99-latency');
    expect(matcher.lookupExact('Mean Absolute Error')?.id).toBe('mean-absolute-error');

    const tableMatches = matcher.findMatches(
      'Our SOTA model achieves higher PSNR, SSIM, mIoU, CIDEr, and BERTScore with lower LPIPS, WER, and P99 Latency at 12 GFLOPs.',
    );
    expect(tableMatches.map((m) => m.entry.id)).toEqual([
      'sota',
      'psnr',
      'ssim',
      'miou',
      'cider',
      'bertscore',
      'lpips',
      'wer',
      'p99-latency',
      'flops',
    ]);

    expect(
      matcher.findMatches('The kid saw a fad, wer, mos, sota, and flop in casual prose.'),
    ).toEqual([]);
  });

  it('matches newly added 2025-2026 frontier, infra, embodied, ML, and benchmark terms safely', () => {
    const matcher = new TermMatcher(BUILTIN_GLOSSARY);
    expect(matcher.lookupExact('MeanFlow')?.id).toBe('meanflow');
    expect(matcher.lookupExact('TeaCache')?.id).toBe('teacache');
    expect(matcher.lookupExact('VGGT')?.id).toBe('vggt');
    expect(matcher.lookupExact('TileLang')?.id).toBe('tilelang');
    expect(matcher.lookupExact('LiveCodeBench')?.id).toBe('livecodebench');
    expect(matcher.lookupExact('Tau-bench')?.id).toBe('tau-bench');
    expect(matcher.lookupExact('Maj@16')?.id).toBe('maj-at-k');
    expect(matcher.lookupExact('ECE')?.id).toBe('model-calibration');
    expect(matcher.lookupExact('SHAP')?.id).toBe('shap');
    expect(matcher.lookupExact('MoBA')?.id).toBe('mixture-of-block-attention');
    expect(matcher.lookupExact('SimPO')?.id).toBe('simpo');

    const matches = matcher.findMatches(
      'We combine MoBA, TileLang, MeanFlow, TeaCache, VGGT, SimPO, and SHAP, evaluated on LiveCodeBench and Tau-bench.',
    );
    expect(matches.map((m) => m.entry.id)).toEqual([
      'mixture-of-block-attention',
      'tilelang',
      'meanflow',
      'teacache',
      'vggt',
      'simpo',
      'shap',
      'livecodebench',
      'tau-bench',
    ]);

    expect(
      matcher.findMatches('She gave her lime and dino sticker per star request in class.'),
    ).toEqual([]);
  });

  it('scans a ~50KB paper text in under 100ms via Aho-Corasick', () => {
    const matcher = new TermMatcher(BUILTIN_GLOSSARY);
    const paragraph =
      'Recent advances in Visual Chain-of-Thought, Thinking with Images, Dynamic Resolution (AnyRes), ' +
      'Set-of-Mark prompting, and R1-V verifiable visual rewards have dramatically improved Spatial Reasoning ' +
      'and Chart Understanding on MathVista and MMMU. Meanwhile, Grouped-Query Attention, KV Cache, ' +
      'FlashAttention, and Vision Token Compression keep Prefill Phase latency and TTFT manageable. ';
    const largePaper = paragraph.repeat(140); // ~50KB
    expect(largePaper.length).toBeGreaterThan(45_000);

    const t0 = performance.now();
    const matches = matcher.findMatches(largePaper, { firstOccurrenceOnly: false });
    const elapsedMs = performance.now() - t0;

    expect(matches.length).toBeGreaterThan(1000);
    expect(elapsedMs).toBeLessThan(100);
  });
});

describe('detectAiPageDensity', () => {
  it('detects high-density AI/visual reasoning pages and stays silent on general news', () => {
    const matcher = new TermMatcher(BUILTIN_GLOSSARY);
    const aiAbstract =
      'We propose a novel Vision-Language Model combining Dynamic Resolution, Visual Grounding, ' +
      'and GRPO with verifiable visual rewards to reduce Object Hallucination on POPE and MMStar.';
    const newsText =
      'Local residents gathered at the park on Sunday morning to enjoy warm weather, live acoustic music, ' +
      'and freshly baked pastries from neighborhood vendors while children played soccer near the fountain.';

    const aiRes = detectAiPageDensity(aiAbstract, matcher);
    const newsRes = detectAiPageDensity(newsText, matcher);

    expect(aiRes.isHighDensityAiPage).toBe(true);
    expect(aiRes.uniqueTermCount).toBeGreaterThanOrEqual(5);
    expect(newsRes.isHighDensityAiPage).toBe(false);
    expect(newsRes.uniqueTermCount).toBe(0);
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

describe('TermMatcher OCR recovery & fuzzy suggestions', () => {
  it('auto-recovers unambiguous OCR confusables and compact spacing variants', () => {
    const matcher = new TermMatcher(BUILTIN_GLOSSARY);

    const auroc = matcher.lookupWithOcrRecovery('AUR0C');
    expect(auroc?.entry.id).toBe('roc-auc');
    expect(auroc?.recovered).toBe(true);
    expect(auroc?.reason).toBe('ocr-confusable');

    for (const ocrVllm of ['vLLIVI', 'v1LM', 'v|LM']) {
      const res = matcher.lookupWithOcrRecovery(ocrVllm);
      expect(res?.entry.id).toBe('vllm');
      expect(res?.recovered).toBe(true);
      expect(res?.reason).toBe('ocr-confusable');
    }

    const transformer = matcher.lookupWithOcrRecovery('Transforrner');
    expect(transformer?.entry.id).toBe('transformer');
    expect(transformer?.recovered).toBe(true);
    expect(transformer?.reason).toBe('ocr-confusable');

    const vllmSpaced = matcher.lookupWithOcrRecovery('v LLM');
    expect(vllmSpaced?.entry.id).toBe('vllm');
    expect(vllmSpaced?.recovered).toBe(true);
    expect(vllmSpaced?.reason).toBe('compact');

    const exact = matcher.lookupWithOcrRecovery('FlashAttention');
    expect(exact?.entry.id).toBe('flash-attention');
    expect(exact?.recovered).toBe(false);
  });

  it('suggests edit-distance matches without silently overriding ambiguous typos', () => {
    const matcher = new TermMatcher(BUILTIN_GLOSSARY);

    expect(matcher.lookupWithOcrRecovery('FlasAttention')).toBeUndefined();
    const flashSuggestions = matcher.suggestCloseTerms('FlasAttention', 3);
    expect(flashSuggestions.length).toBeGreaterThanOrEqual(1);
    expect(flashSuggestions[0]!.entry.id).toBe('flash-attention');
    expect(flashSuggestions[0]!.reason).toBe('edit-distance');

    expect(matcher.lookupWithOcrRecovery('KV Cacne')).toBeUndefined();
    const kvSuggestions = matcher.suggestCloseTerms('KV Cacne', 3);
    expect(kvSuggestions.some((item) => item.entry.id === 'kv-cache')).toBe(true);
  });

  it('ignores very short tokens and full sentences for fuzzy suggestions', () => {
    const matcher = new TermMatcher(BUILTIN_GLOSSARY);

    expect(matcher.suggestCloseTerms('R1')).toEqual([]);
    expect(matcher.suggestCloseTerms('cat')).toEqual([]);
    expect(
      matcher.suggestCloseTerms(
        'We evaluate our vision language model across multiple challenging reasoning benchmarks.',
      ),
    ).toEqual([]);
  });
});

