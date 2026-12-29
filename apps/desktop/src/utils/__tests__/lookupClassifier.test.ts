import { describe, expect, it } from 'vitest';
import { BUILTIN_GLOSSARY, TermMatcher } from '@tsl-in-ai/core';
import { classifyDesktopQuery, cleanDesktopSelectedText } from '../lookupClassifier';

const matcher = new TermMatcher(BUILTIN_GLOSSARY);

describe('desktop lookupClassifier', () => {
  it('cleans hyphenated PDF line wraps and collapses whitespace', () => {
    expect(cleanDesktopSelectedText('Chain-of-\r\nThought   prompting\nin LLMs')).toBe(
      'Chain-of-Thought prompting in LLMs',
    );
    expect(cleanDesktopSelectedText('  \n\t ')).toBe('');
  });

  it('classifies exact acronym and full-name matches as term mode', () => {
    const vlm = classifyDesktopQuery('vlm', matcher);
    expect(vlm.defaultMode).toBe('term');
    expect(vlm.exactEntry).not.toBeNull();
    expect(vlm.matchedTerms.length).toBeGreaterThanOrEqual(1);

    const vllm = classifyDesktopQuery('vLLM', matcher);
    expect(vllm.defaultMode).toBe('term');
    expect(vllm.exactEntry).not.toBeNull();
  });

  it('classifies short unknown phrases without punctuation as term mode', () => {
    const unknown = classifyDesktopQuery('speculative tree decoding', matcher);
    expect(unknown.exactEntry).toBeNull();
    expect(unknown.defaultMode).toBe('term');
  });

  it('classifies sentences and punctuated clauses as translate mode with matched terms', () => {
    const sentence = classifyDesktopQuery(
      'We evaluate FlashAttention and vLLM throughput on long-context reasoning.',
      matcher,
    );
    expect(sentence.defaultMode).toBe('translate');
    expect(sentence.matchedTerms.length).toBeGreaterThanOrEqual(1);
    const terms = sentence.matchedTerms.map((t) => t.term.toLowerCase());
    expect(terms.some((t) => t.includes('flashattention') || t.includes('vllm'))).toBe(true);
  });

  it('classifies long unpunctuated text (>4 words or >48 chars) as translate mode', () => {
    const multiWord = classifyDesktopQuery('neural scaling laws for autoregressive vision models', matcher);
    expect(multiWord.defaultMode).toBe('translate');

    const longToken = classifyDesktopQuery('a'.repeat(55), matcher);
    expect(longToken.defaultMode).toBe('translate');
  });

  it('handles empty query safely', () => {
    const empty = classifyDesktopQuery('   ', matcher);
    expect(empty.cleaned).toBe('');
    expect(empty.exactEntry).toBeNull();
    expect(empty.recoveredEntry).toBeNull();
    expect(empty.suggestions).toEqual([]);
    expect(empty.matchedTerms).toEqual([]);
  });

  it('auto-recovers OCR confusables on ocr source and exposes suggestions for non-ocr typos', () => {
    const ocrRecovered = classifyDesktopQuery('vLLIVI', matcher, 'ocr');
    expect(ocrRecovered.exactEntry).toBeNull();
    expect(ocrRecovered.recoveredEntry?.id).toBe('vllm');
    expect(ocrRecovered.recoveryReason).toBe('ocr-confusable');
    expect(ocrRecovered.defaultMode).toBe('term');

    const manualConfusable = classifyDesktopQuery('vLLIVI', matcher, 'manual');
    expect(manualConfusable.recoveredEntry).toBeNull();
    expect(manualConfusable.suggestions[0]?.entry.id).toBe('vllm');

    const exactFlash = classifyDesktopQuery('Flash Attention', matcher, 'selection');
    expect(exactFlash.exactEntry?.id).toBe('flash-attention');
    expect(exactFlash.defaultMode).toBe('term');

    const compact = classifyDesktopQuery('v LLM', matcher, 'selection');
    expect(compact.exactEntry).toBeNull();
    expect(compact.recoveredEntry?.id).toBe('vllm');
    expect(compact.recoveryReason).toBe('compact');
    expect(compact.defaultMode).toBe('term');

    const typo = classifyDesktopQuery('FlasAttention', matcher, 'ocr');
    expect(typo.recoveredEntry).toBeNull();
    expect(typo.suggestions[0]?.entry.id).toBe('flash-attention');
  });
});
