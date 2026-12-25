import { describe, expect, it } from 'vitest';
import { BUILTIN_GLOSSARY } from '../glossary/loader';
import { buildTranslateSentencePrompt } from '../llm/prompts';
import { OpenAICompatibleProvider } from '../llm/provider';
import { LLM_PRESETS } from '../types/settings';

describe('LLM prompts and provider', () => {
  it('injects matched glossary terms including visual reasoning terms into translation prompt', () => {
    const kvCache = BUILTIN_GLOSSARY.find((t) => t.id === 'kv-cache')!;
    const visualCot = BUILTIN_GLOSSARY.find((t) => t.id === 'visual-cot')!;
    const som = BUILTIN_GLOSSARY.find((t) => t.id === 'set-of-mark')!;
    const r1v = BUILTIN_GLOSSARY.find((t) => t.id === 'r1-v')!;

    const messages = buildTranslateSentencePrompt({
      sentence:
        'Combining Visual CoT, Set-of-Mark, and R1-V improves accuracy while KV Cache speeds up decoding.',
      matchedTerms: [visualCot, som, r1v, kvCache],
    });

    expect(messages).toHaveLength(2);
    expect(messages[1]!.content).toContain('Visual Chain-of-Thought -> 建议译法：视觉思维链');
    expect(messages[1]!.content).toContain('Set-of-Mark -> 建议译法：标记集合提示');
    expect(messages[1]!.content).toContain('R1-V -> 建议译法：视觉可验证奖励强化学习');
    expect(messages[1]!.content).toContain('KV Cache -> 建议译法：键值缓存');
  });

  it('rejects cleanly when cloud preset API key is missing', async () => {
    const provider = new OpenAICompatibleProvider({
      presetId: 'deepseek',
      baseUrl: LLM_PRESETS.deepseek.baseUrl,
      apiKey: '',
      model: LLM_PRESETS.deepseek.defaultModel,
    });

    await expect(provider.explainTerm({ term: 'FlashAttention-3' })).rejects.toThrow(/API Key/);
  });

  it('parses fenced JSON responses when explaining a new term', async () => {
    const mockFetch = async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content:
                  '```json\n{"term":"FlashAttention-3","aliases":["FA3"],"zhName":"闪存注意力 v3","domain":"llm-transformer","difficulty":"frontier","briefIntuition":"利用硬件异步特性加速注意力计算","roleInAI":"提升长上下文训练与推理吞吐","analogy":"像流水线一边搬食材一边炒菜","formalDefinition":"针对 Hopper GPU 优化的 IO 感知精确注意力算法"}\n```',
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );

    const provider = new OpenAICompatibleProvider(
      {
        presetId: 'ollama',
        baseUrl: LLM_PRESETS.ollama.baseUrl,
        apiKey: '',
        model: LLM_PRESETS.ollama.defaultModel,
      },
      mockFetch as typeof fetch,
    );

    const result = await provider.explainTerm({ term: 'FlashAttention-3' });
    expect(result.id).toBe('flashattention-3');
    expect(result.zhName).toBe('闪存注意力 v3');
    expect(result.source).toBe('llm-cache');
  });

  it('parses valid metricDirection and ignores invalid direction values', async () => {
    const lowerFetch = async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content:
                  '{"term":"FVD","aliases":[],"zhName":"视频分布距离","domain":"paper-metrics","difficulty":"intermediate","metricDirection":"lower","briefIntuition":"评估视频分布差异，越低越好","roleInAI":"视频生成核心指标","analogy":"像比对两批影片动作像不像","formalDefinition":"I3D 时空特征分布间 Fréchet 距离"}',
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );

    const invalidFetch = async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content:
                  '{"term":"FooMetric","aliases":[],"zhName":"测试指标","domain":"paper-metrics","difficulty":"beginner","metricDirection":"sideways","briefIntuition":"占位测试说明文字","roleInAI":"仅用于解析单测","analogy":"像一个占位符卡片","formalDefinition":"用于验证非法方向值会被过滤"}',
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );

    const lowerProvider = new OpenAICompatibleProvider(
      {
        presetId: 'ollama',
        baseUrl: LLM_PRESETS.ollama.baseUrl,
        apiKey: '',
        model: LLM_PRESETS.ollama.defaultModel,
      },
      lowerFetch as typeof fetch,
    );
    const lowerEntry = await lowerProvider.explainTerm({ term: 'FVD' });
    expect(lowerEntry.domain).toBe('paper-metrics');
    expect(lowerEntry.metricDirection).toBe('lower');

    const invalidProvider = new OpenAICompatibleProvider(
      {
        presetId: 'ollama',
        baseUrl: LLM_PRESETS.ollama.baseUrl,
        apiKey: '',
        model: LLM_PRESETS.ollama.defaultModel,
      },
      invalidFetch as typeof fetch,
    );
    const invalidEntry = await invalidProvider.explainTerm({ term: 'FooMetric' });
    expect(invalidEntry.metricDirection).toBeUndefined();
  });
});
