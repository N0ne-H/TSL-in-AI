import { describe, expect, it } from 'vitest';
import { BUILTIN_GLOSSARY } from '../glossary/loader';
import {
  LLMError,
  OpenAICompatibleProvider,
  extractPartialJsonStringField,
  formatPartialTermPreview,
} from '../llm/provider';
import { DEFAULT_USER_SETTINGS, LLM_PRESETS } from '../types/settings';

function makeSseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
  });
}

describe('extractPartialJsonStringField', () => {
  it('extracts partial unclosed JSON string fields with escapes and code fences', () => {
    expect(extractPartialJsonStringField('{"translation": "视觉思', 'translation')).toBe('视觉思');
    expect(
      extractPartialJsonStringField(
        '```json\n{"translation": "结合\\"Visual CoT\\"\\n效果显著',
        'translation',
      ),
    ).toBe('结合"Visual CoT"\n效果显著');
    expect(
      extractPartialJsonStringField('{"translation": "完整译文", "notes": "说明"}', 'translation'),
    ).toBe('完整译文');
    expect(extractPartialJsonStringField('{"notes": "还没出现"}', 'translation')).toBeNull();
    expect(extractPartialJsonStringField('{"translation": "Unicode \\u4e2d', 'translation')).toBe(
      'Unicode 中',
    );
  });
});

describe('OpenAICompatibleProvider streaming & errors', () => {
  it('streams SSE chunks split mid-line in streamExplainInContext', async () => {
    const sseChunks = [
      'data: {"choices":[{"delta":{"content":"视觉思维链"}}]}\n\ndata: {"choi',
      'ces":[{"delta":{"content":"先锁定区域"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"再推理结论。"}}]}\n\ndata: [DONE]\n\n',
    ];
    const provider = new OpenAICompatibleProvider(
      {
        presetId: 'ollama',
        baseUrl: LLM_PRESETS.ollama.baseUrl,
        apiKey: '',
        model: LLM_PRESETS.ollama.defaultModel,
      },
      (async () => makeSseResponse(sseChunks)) as typeof fetch,
    );

    const entry = BUILTIN_GLOSSARY.find((t) => t.id === 'visual-cot')!;
    const snapshots: string[] = [];
    const finalText = await provider.streamExplainInContext(
      { entry, contextSentence: 'Visual CoT focuses on the key chart region first.' },
      (accumulated) => snapshots.push(accumulated),
    );

    expect(snapshots).toEqual([
      '视觉思维链',
      '视觉思维链先锁定区域',
      '视觉思维链先锁定区域再推理结论。',
    ]);
    expect(finalText).toBe('视觉思维链先锁定区域再推理结论。');
  });

  it('streams incremental JSON translation deltas and returns final notes and matchedTerms', async () => {
    const visualCot = BUILTIN_GLOSSARY.find((t) => t.id === 'visual-cot')!;
    const sseChunks = [
      'data: {"choices":[{"delta":{"content":"{\\"transla"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"tion\\": \\"视觉思"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"维链提升了推理准确率。\\","}}]}\n\n',
      'data: {"choices":[{"delta":{"content":" \\"notes\\": \\"保留 Visual CoT 简称\\"}"}}]}\n\n',
      'data: [DONE]\n\n',
    ];

    const provider = new OpenAICompatibleProvider(
      {
        presetId: 'ollama',
        baseUrl: LLM_PRESETS.ollama.baseUrl,
        apiKey: '',
        model: LLM_PRESETS.ollama.defaultModel,
      },
      (async () => makeSseResponse(sseChunks)) as typeof fetch,
    );

    const partials: string[] = [];
    const result = await provider.streamTranslateSentence(
      { sentence: 'Visual CoT improves reasoning accuracy.', matchedTerms: [visualCot] },
      (partial) => partials.push(partial),
    );

    expect(partials).toEqual(['视觉思', '视觉思维链提升了推理准确率。']);
    expect(result.translation).toBe('视觉思维链提升了推理准确率。');
    expect(result.notes).toBe('保留 Visual CoT 简称');
    expect(result.matchedTerms).toEqual([visualCot]);
  });

  it('falls back gracefully when endpoint returns non-streaming JSON', async () => {
    const mockFetch = async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: '{"translation":"非流式兜底译文","notes":"OK"}',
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

    const partials: string[] = [];
    const result = await provider.streamTranslateSentence(
      { sentence: 'Fallback test.', matchedTerms: [] },
      (p) => partials.push(p),
    );

    expect(partials).toEqual(['非流式兜底译文']);
    expect(result.translation).toBe('非流式兜底译文');
  });

  it('classifies missing config, auth, rate-limit, and network failures as LLMError', async () => {
    const missingKey = new OpenAICompatibleProvider({
      presetId: 'deepseek',
      baseUrl: LLM_PRESETS.deepseek.baseUrl,
      apiKey: '',
      model: LLM_PRESETS.deepseek.defaultModel,
    });
    await expect(missingKey.explainTerm({ term: 'Test' })).rejects.toMatchObject({
      name: 'LLMError',
      code: 'MISSING_CONFIG',
      canOpenSettings: true,
    });

    const authFail = new OpenAICompatibleProvider(
      {
        presetId: 'deepseek',
        baseUrl: LLM_PRESETS.deepseek.baseUrl,
        apiKey: 'bad-key',
        model: LLM_PRESETS.deepseek.defaultModel,
      },
      (async () => new Response('unauthorized', { status: 401 })) as typeof fetch,
    );
    await expect(authFail.explainTerm({ term: 'Test' })).rejects.toMatchObject({
      name: 'LLMError',
      code: 'AUTH_ERROR',
      canOpenSettings: true,
    });

    const rateLimit = new OpenAICompatibleProvider(
      {
        presetId: 'deepseek',
        baseUrl: LLM_PRESETS.deepseek.baseUrl,
        apiKey: 'ok-key',
        model: LLM_PRESETS.deepseek.defaultModel,
      },
      (async () => new Response('too many requests', { status: 429 })) as typeof fetch,
    );
    await expect(rateLimit.explainTerm({ term: 'Test' })).rejects.toMatchObject({
      name: 'LLMError',
      code: 'RATE_LIMIT',
    });

    const ollamaDown = new OpenAICompatibleProvider(
      {
        presetId: 'ollama',
        baseUrl: LLM_PRESETS.ollama.baseUrl,
        apiKey: '',
        model: LLM_PRESETS.ollama.defaultModel,
      },
      (async () => {
        throw new TypeError('Failed to fetch');
      }) as typeof fetch,
    );
    try {
      await ollamaDown.explainTerm({ term: 'Test' });
      expect.unreachable('should have thrown LLMError');
    } catch (err) {
      expect(err).toBeInstanceOf(LLMError);
      expect((err as LLMError).code).toBe('NETWORK_ERROR');
      expect((err as LLMError).canOpenSettings).toBe(true);
      expect((err as LLMError).message).toContain('Ollama');
      expect((err as LLMError).message).toContain('Failed to fetch');
    }
  });
});

describe('Ollama default preset & helpers', () => {
  it('defaults to local Ollama qwen2.5:7b', () => {
    expect(DEFAULT_USER_SETTINGS.llm.presetId).toBe('ollama');
    expect(DEFAULT_USER_SETTINGS.llm.baseUrl).toBe('http://localhost:11434/v1');
    expect(DEFAULT_USER_SETTINGS.llm.model).toBe('qwen2.5:7b');
    expect(DEFAULT_USER_SETTINGS.llm.apiKey).toBe('');
  });

  it('gives actionable Chinese hints for Ollama 403 and 404 responses', async () => {
    const forbidden = new OpenAICompatibleProvider(
      DEFAULT_USER_SETTINGS.llm,
      (async () => new Response('forbidden', { status: 403 })) as typeof fetch,
    );
    await expect(forbidden.testConnection()).rejects.toMatchObject({
      name: 'LLMError',
      code: 'AUTH_ERROR',
      message: expect.stringContaining('OLLAMA_ORIGINS'),
    });

    const notFound = new OpenAICompatibleProvider(
      DEFAULT_USER_SETTINGS.llm,
      (async () => new Response('model not found', { status: 404 })) as typeof fetch,
    );
    await expect(notFound.testConnection()).rejects.toMatchObject({
      name: 'LLMError',
      code: 'HTTP_ERROR',
      message: expect.stringContaining('ollama pull'),
    });
  });

  it('lists sorted unique models from /models and reports latency on testConnection', async () => {
    const mockFetch = async (url: string | URL | Request) => {
      const target = String(url);
      if (target.endsWith('/models')) {
        return new Response(
          JSON.stringify({
            data: [
              { id: 'qwen2.5:7b' },
              { id: 'llama3.1:8b' },
              { id: 'qwen2.5:7b' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: 'OK' } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const provider = new OpenAICompatibleProvider(
      DEFAULT_USER_SETTINGS.llm,
      mockFetch as typeof fetch,
    );

    const models = await provider.listModels();
    expect(models).toEqual(['llama3.1:8b', 'qwen2.5:7b']);

    const check = await provider.testConnection();
    expect(check.ok).toBe(true);
    expect(check.model).toBe('qwen2.5:7b');
    expect(check.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('does not bind this to the provider instance when calling fetchImpl', async () => {
    async function strictBrowserFetch(
      this: unknown,
      url: string | URL | Request,
    ): Promise<Response> {
      if (this !== undefined && this !== globalThis) {
        throw new TypeError("Failed to execute 'fetch' on 'WorkerGlobalScope': Illegal invocation");
      }
      if (String(url).endsWith('/models')) {
        return new Response(JSON.stringify({ data: [{ id: 'qwen2.5:7b' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const provider = new OpenAICompatibleProvider(
      DEFAULT_USER_SETTINGS.llm,
      strictBrowserFetch as typeof fetch,
    );
    const entry = BUILTIN_GLOSSARY.find((t) => t.id === 'visual-cot')!;

    await expect(provider.listModels()).resolves.toEqual(['qwen2.5:7b']);
    await expect(provider.testConnection()).resolves.toMatchObject({
      ok: true,
      model: 'qwen2.5:7b',
    });
    await expect(
      provider.explainInContext({ entry, contextSentence: 'Visual CoT test.' }),
    ).resolves.toBe('OK');
  });

  it('invokes globalThis.fetch with globalThis receiver when fetchImpl is omitted', async () => {
    const originalFetch = globalThis.fetch;
    let seenThis: unknown = null;

    globalThis.fetch = async function (this: unknown) {
      seenThis = this;
      return new Response(
        JSON.stringify({ choices: [{ message: { reasoning_content: 'thinking...' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    } as typeof fetch;

    try {
      const provider = new OpenAICompatibleProvider(DEFAULT_USER_SETTINGS.llm);
      const res = await provider.testConnection();
      expect(res.ok).toBe(true);
      expect(seenThis).toBe(globalThis);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('formats partial term previews incrementally and passes max_tokens in streamExplainTerm', async () => {
    expect(formatPartialTermPreview('{"domain": "llm')).toBeNull();
    expect(
      formatPartialTermPreview(
        '{"zhName":"键值缓存","briefIntuition":"避免重复计算历史 token 的 K/V"',
      ),
    ).toBe('键值缓存\n直觉：避免重复计算历史 token 的 K/V');
    expect(
      formatPartialTermPreview(
        '{"zhName":"键值缓存","briefIntuition":"避免重复计算","roleInAI":"加速自回归解码","analogy":"记下算过的草稿"}',
      ),
    ).toBe('键值缓存\n直觉：避免重复计算\n作用：加速自回归解码\n类比：记下算过的草稿');

    let capturedBody: Record<string, unknown> | null = null;
    const sseChunks = [
      'data: {"choices":[{"delta":{"content":"{\\"zhName\\":\\"闪存注意力\\","}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"\\"briefIntuition\\":\\"分块利用 SRAM 加速注意力\\","}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"\\"roleInAI\\":\\"降低显存读写瓶颈\\","}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"\\"analogy\\":\\"在灶台边备菜而不是每步跑仓库\\","}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"\\"formalDefinition\\":\\"IO 感知精确注意力算法\\",\\"domain\\":\\"llm-transformer\\",\\"difficulty\\":\\"intermediate\\",\\"term\\":\\"FlashAttention\\"}"}}]}\n\n',
      'data: [DONE]\n\n',
    ];

    const provider = new OpenAICompatibleProvider(
      DEFAULT_USER_SETTINGS.llm,
      (async (_url: string | URL | Request, init?: RequestInit) => {
        capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return makeSseResponse(sseChunks);
      }) as typeof fetch,
    );

    const deltas: string[] = [];
    const entry = await provider.streamExplainTerm({ term: 'FlashAttention' }, (raw) => {
      const preview = formatPartialTermPreview(raw);
      if (preview) deltas.push(preview);
    });

    expect(capturedBody).not.toBeNull();
    expect((capturedBody as unknown as Record<string, unknown>).max_tokens).toBe(420);
    expect(deltas.length).toBeGreaterThanOrEqual(2);
    expect(deltas[0]).toContain('闪存注意力');
    expect(entry.zhName).toBe('闪存注意力');
    expect(entry.term).toBe('FlashAttention');
  });
});
