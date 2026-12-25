import type { TermDomain, DifficultyLevel, MetricDirection, TermEntry } from '../types/glossary';
import { LLM_PRESETS, type LLMConfig } from '../types/settings';
import {
  buildContextDeepDivePrompt,
  buildExplainTermPrompt,
  buildTranslateSentencePrompt,
  type ChatPromptMessage,
  type ContextDeepDiveRequest,
  type ExplainTermRequest,
  type TranslateSentenceRequest,
} from './prompts';

export interface TranslateSentenceResponse {
  translation: string;
  notes?: string;
  matchedTerms: TermEntry[];
}

export type LLMErrorCode =
  | 'MISSING_CONFIG'
  | 'AUTH_ERROR'
  | 'RATE_LIMIT'
  | 'NETWORK_ERROR'
  | 'TIMEOUT'
  | 'INVALID_RESPONSE'
  | 'HTTP_ERROR';

export class LLMError extends Error {
  readonly code: LLMErrorCode;
  readonly canOpenSettings: boolean;

  constructor(code: LLMErrorCode, message: string, canOpenSettings = false) {
    super(message);
    this.name = 'LLMError';
    this.code = code;
    this.canOpenSettings = canOpenSettings;
  }
}

export interface ConnectionTestResult {
  ok: true;
  latencyMs: number;
  model: string;
}

export interface LLMProvider {
  explainTerm(req: ExplainTermRequest): Promise<TermEntry>;
  translateSentence(req: TranslateSentenceRequest): Promise<TranslateSentenceResponse>;
  explainInContext(req: ContextDeepDiveRequest): Promise<string>;
  streamExplainTerm?(
    req: ExplainTermRequest,
    onDelta?: (rawAccumulated: string) => void,
    signal?: AbortSignal,
  ): Promise<TermEntry>;
  streamTranslateSentence?(
    req: TranslateSentenceRequest,
    onDelta: (partialTranslation: string) => void,
    signal?: AbortSignal,
  ): Promise<TranslateSentenceResponse>;
  streamExplainInContext?(
    req: ContextDeepDiveRequest,
    onDelta: (accumulated: string, delta: string) => void,
    signal?: AbortSignal,
  ): Promise<string>;
  listModels?(signal?: AbortSignal): Promise<string[]>;
  testConnection?(signal?: AbortSignal): Promise<ConnectionTestResult>;
}

const VALID_DOMAINS: TermDomain[] = [
  'dl-foundations',
  'llm-transformer',
  'infra-systems',
  'visual-reasoning',
  'multimodal-gen',
  'rl-decision',
  'cv-classic-ml',
  'paper-metrics',
];

const VALID_DIFFICULTIES: DifficultyLevel[] = ['beginner', 'intermediate', 'frontier'];
const VALID_METRIC_DIRECTIONS: MetricDirection[] = ['higher', 'lower'];
const STREAM_TIMEOUT_MS = 60_000;

function stripLeadingFence(raw: string): string {
  const trimmedStart = raw.trimStart();
  const fenceMatch = trimmedStart.match(/^```(?:json)?\s*/i);
  if (fenceMatch) {
    return trimmedStart.slice(fenceMatch[0].length);
  }
  return trimmedStart;
}

/**
 * Incrementally decodes a JSON string field from a partially streamed response.
 * Handles common JSON escape sequences even before the closing quote arrives.
 */
export function extractPartialJsonStringField(raw: string, field: string): string | null {
  const cleaned = stripLeadingFence(raw);
  const escapedField = field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const headerRe = new RegExp(`"${escapedField}"\\s*:\\s*"`);
  const match = headerRe.exec(cleaned);
  if (!match) return null;

  const start = match.index + match[0].length;
  let result = '';
  let i = start;

  while (i < cleaned.length) {
    const ch = cleaned[i]!;
    if (ch === '"') {
      break;
    }
    if (ch === '\\') {
      if (i + 1 >= cleaned.length) {
        // Incomplete escape sequence at chunk boundary; wait for next chunk.
        break;
      }
      const esc = cleaned[i + 1]!;
      switch (esc) {
        case '"':
          result += '"';
          i += 2;
          break;
        case '\\':
          result += '\\';
          i += 2;
          break;
        case '/':
          result += '/';
          i += 2;
          break;
        case 'n':
          result += '\n';
          i += 2;
          break;
        case 'r':
          result += '\r';
          i += 2;
          break;
        case 't':
          result += '\t';
          i += 2;
          break;
        case 'b':
          result += '\b';
          i += 2;
          break;
        case 'f':
          result += '\f';
          i += 2;
          break;
        case 'u': {
          if (i + 5 >= cleaned.length) {
            return result;
          }
          const hex = cleaned.slice(i + 2, i + 6);
          if (/^[0-9a-fA-F]{4}$/.test(hex)) {
            result += String.fromCharCode(parseInt(hex, 16));
            i += 6;
          } else {
            result += esc;
            i += 2;
          }
          break;
        }
        default:
          result += esc;
          i += 2;
          break;
      }
      continue;
    }
    result += ch;
    i += 1;
  }

  return result;
}

/**
 * Formats user-facing summary fields from a partially streamed term-explanation JSON object.
 */
export function formatPartialTermPreview(raw: string): string | null {
  const zhName = extractPartialJsonStringField(raw, 'zhName')?.trim() ?? '';
  const briefIntuition = extractPartialJsonStringField(raw, 'briefIntuition')?.trim() ?? '';
  const roleInAI = extractPartialJsonStringField(raw, 'roleInAI')?.trim() ?? '';
  const analogy = extractPartialJsonStringField(raw, 'analogy')?.trim() ?? '';

  const lines: string[] = [];
  if (zhName) lines.push(zhName);
  if (briefIntuition) lines.push(`直觉：${briefIntuition}`);
  if (roleInAI) lines.push(`作用：${roleInAI}`);
  if (analogy) lines.push(`类比：${analogy}`);

  return lines.length > 0 ? lines.join('\n') : null;
}

function extractJsonObject(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  try {
    return JSON.parse(candidate) as Record<string, unknown>;
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
    }
    throw new LLMError('INVALID_RESPONSE', '模型返回内容不是有效的 JSON 格式，请重试或更换模型。');
  }
}

function toTermId(term: string): string {
  return (
    term
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || `term-${Date.now()}`
  );
}

function parseTermEntry(raw: string, fallbackTerm: string): TermEntry {
  const parsed = extractJsonObject(raw);
  const term = String(parsed.term || fallbackTerm).trim();
  const domain = VALID_DOMAINS.includes(parsed.domain as TermDomain)
    ? (parsed.domain as TermDomain)
    : 'dl-foundations';
  const difficulty = VALID_DIFFICULTIES.includes(parsed.difficulty as DifficultyLevel)
    ? (parsed.difficulty as DifficultyLevel)
    : 'intermediate';
  const metricDirection = VALID_METRIC_DIRECTIONS.includes(parsed.metricDirection as MetricDirection)
    ? (parsed.metricDirection as MetricDirection)
    : undefined;

  return {
    id: toTermId(term),
    term,
    aliases: Array.isArray(parsed.aliases) ? parsed.aliases.map(String) : [],
    zhName: String(parsed.zhName || term),
    domain,
    difficulty,
    ...(metricDirection ? { metricDirection } : {}),
    briefIntuition: String(parsed.briefIntuition || ''),
    roleInAI: String(parsed.roleInAI || ''),
    analogy: String(parsed.analogy || ''),
    formalDefinition: String(parsed.formalDefinition || ''),
    mechanismIntuition: parsed.mechanismIntuition ? String(parsed.mechanismIntuition) : undefined,
    prerequisites: Array.isArray(parsed.prerequisites) ? parsed.prerequisites.map(String) : undefined,
    relatedTerms: Array.isArray(parsed.relatedTerms) ? parsed.relatedTerms.map(String) : undefined,
    source: 'llm-cache',
  };
}

function parseTranslateResult(raw: string, matchedTerms: TermEntry[]): TranslateSentenceResponse {
  try {
    const parsed = extractJsonObject(raw);
    return {
      translation: String(parsed.translation || raw).trim(),
      notes: parsed.notes ? String(parsed.notes) : undefined,
      matchedTerms,
    };
  } catch {
    return {
      translation: raw.trim(),
      matchedTerms,
    };
  }
}

export class OpenAICompatibleProvider implements LLMProvider {
  private readonly config: LLMConfig;
  private readonly fetchImpl: typeof fetch;

  constructor(config: LLMConfig, fetchImpl?: typeof fetch) {
    this.config = config;
    this.fetchImpl =
      !fetchImpl || fetchImpl === globalThis.fetch
        ? (input, init) => globalThis.fetch(input, init)
        : (input, init) => fetchImpl(input, init);
  }

  private assertConfigured(): { baseUrl: string; model: string; apiKey: string } {
    const preset = LLM_PRESETS[this.config.presetId];
    const baseUrl = (this.config.baseUrl || preset?.baseUrl || '').trim().replace(/\/+$/, '');
    const model = (this.config.model || preset?.defaultModel || '').trim();
    const apiKey = this.config.apiKey.trim();

    if (!baseUrl) {
      throw new LLMError('MISSING_CONFIG', '未配置 API Base URL，请先在插件设置中完成配置。', true);
    }
    if (!model) {
      throw new LLMError('MISSING_CONFIG', '未配置模型名称，请先在插件设置中完成配置。', true);
    }
    if (preset?.requiresApiKey !== false && !apiKey) {
      throw new LLMError(
        'MISSING_CONFIG',
        `未配置 ${preset?.label ?? 'LLM'} API Key。内置词库可离线使用，新词解释与划句翻译需先填写 Key。`,
        true,
      );
    }
    return { baseUrl, model, apiKey };
  }

  private buildHttpError(status: number, bodyText: string, statusText: string): LLMError {
    if (status === 403 && this.config.presetId === 'ollama') {
      return new LLMError(
        'AUTH_ERROR',
        'Ollama 拒绝了浏览器扩展请求 (403)。若使用了非 11434 端口或仍被拦截，请设置环境变量 OLLAMA_ORIGINS=* 并重启 Ollama。',
        true,
      );
    }
    if (status === 404 && this.config.presetId === 'ollama') {
      const targetModel = this.config.model || LLM_PRESETS.ollama.defaultModel;
      return new LLMError(
        'HTTP_ERROR',
        `Ollama 中未找到模型 "${targetModel}" (404)。请先运行 ollama pull ${targetModel}，或在设置页点击“检测本地模型”选择已拉取的模型。`,
        true,
      );
    }
    if (status === 401 || status === 403) {
      return new LLMError(
        'AUTH_ERROR',
        `API Key 无效或无权访问该模型 (${status})，请前往设置检查 Key 与模型名称。`,
        true,
      );
    }
    if (status === 429) {
      return new LLMError(
        'RATE_LIMIT',
        '请求过于频繁或额度已用尽 (429)，请稍后再试或检查账户配额。',
        false,
      );
    }
    const detail = bodyText.slice(0, 180).trim() || statusText;
    return new LLMError('HTTP_ERROR', `LLM 请求失败 (${status}): ${detail}`, false);
  }

  private buildNetworkError(err: unknown): LLMError {
    const detail = err instanceof Error ? err.message : String(err);
    if (this.config.presetId === 'ollama') {
      return new LLMError(
        'NETWORK_ERROR',
        `无法连接到本地 Ollama 服务（${detail}），请确认 Ollama 已启动、Base URL 正确，且未被代理软件拦截。`,
        true,
      );
    }
    return new LLMError(
      'NETWORK_ERROR',
      `网络请求失败（${detail}），请检查网络连接或 API Base URL 配置。`,
      true,
    );
  }

  private async request(
    messages: ChatPromptMessage[],
    stream: boolean,
    signal?: AbortSignal,
    maxTokens?: number,
  ): Promise<Response> {
    const { baseUrl, model, apiKey } = this.assertConfigured();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    let res: Response;
    try {
      res = await this.fetchImpl(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model,
          messages,
          temperature: 0.2,
          ...(stream ? { stream: true } : {}),
          ...(maxTokens ? { max_tokens: maxTokens } : {}),
        }),
        signal,
      });
    } catch (err) {
      if (signal?.aborted) {
        throw err;
      }
      throw this.buildNetworkError(err);
    }

    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      throw this.buildHttpError(res.status, bodyText, res.statusText);
    }

    return res;
  }

  private async chat(messages: ChatPromptMessage[], maxTokens?: number): Promise<string> {
    const res = await this.request(messages, false, undefined, maxTokens);
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content;
    if (!content) {
      throw new LLMError('INVALID_RESPONSE', 'LLM 返回了空响应，请稍后重试。');
    }
    return content;
  }

  private async chatStream(
    messages: ChatPromptMessage[],
    onDelta: (accumulated: string, delta: string) => void,
    externalSignal?: AbortSignal,
    maxTokens?: number,
  ): Promise<string> {
    const controller = new AbortController();
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, STREAM_TIMEOUT_MS);

    const onExternalAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) {
        clearTimeout(timer);
        const abortErr = new Error('Request aborted');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }

    try {
      const res = await this.request(messages, true, controller.signal, maxTokens);
      const contentType = (res.headers.get('content-type') ?? '').toLowerCase();

      // Fallback when endpoint ignores stream: true and returns JSON directly.
      if (!contentType.includes('text/event-stream') || !res.body) {
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const content = data.choices?.[0]?.message?.content;
        if (!content) {
          throw new LLMError('INVALID_RESPONSE', 'LLM 返回了空响应，请稍后重试。');
        }
        onDelta(content, content);
        return content;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      let accumulated = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line || line.startsWith(':') || !line.startsWith('data:')) {
            continue;
          }
          const payload = line.slice(5).trim();
          if (payload === '[DONE]') {
            continue;
          }
          try {
            const parsed = JSON.parse(payload) as {
              choices?: Array<{ delta?: { content?: string } }>;
            };
            const delta = parsed.choices?.[0]?.delta?.content;
            if (typeof delta === 'string' && delta.length > 0) {
              accumulated += delta;
              onDelta(accumulated, delta);
            }
          } catch {
            // Skip malformed/keepalive SSE JSON frames safely.
          }
        }
      }

      // Flush remaining buffered line if server omitted trailing newline.
      const tail = (buffer + decoder.decode()).trim();
      if (tail.startsWith('data:')) {
        const payload = tail.slice(5).trim();
        if (payload && payload !== '[DONE]') {
          try {
            const parsed = JSON.parse(payload) as {
              choices?: Array<{ delta?: { content?: string } }>;
            };
            const delta = parsed.choices?.[0]?.delta?.content;
            if (typeof delta === 'string' && delta.length > 0) {
              accumulated += delta;
              onDelta(accumulated, delta);
            }
          } catch {
            // Ignore trailing incomplete frame.
          }
        }
      }

      if (!accumulated) {
        throw new LLMError('INVALID_RESPONSE', 'LLM 流式响应为空，请重试。');
      }
      return accumulated;
    } catch (err) {
      if (timedOut) {
        throw new LLMError('TIMEOUT', 'LLM 响应超时（60s），请检查网络或切换更快的模型。', false);
      }
      throw err;
    } finally {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    }
  }

  async explainTerm(req: ExplainTermRequest): Promise<TermEntry> {
    const raw = await this.chat(buildExplainTermPrompt(req), 420);
    return parseTermEntry(raw, req.term);
  }

  async streamExplainTerm(
    req: ExplainTermRequest,
    onDelta?: (rawAccumulated: string) => void,
    signal?: AbortSignal,
  ): Promise<TermEntry> {
    const raw = await this.chatStream(
      buildExplainTermPrompt(req),
      (accumulated) => onDelta?.(accumulated),
      signal,
      420,
    );
    return parseTermEntry(raw, req.term);
  }

  async translateSentence(req: TranslateSentenceRequest): Promise<TranslateSentenceResponse> {
    const maxTokens = Math.min(1024, Math.max(256, req.sentence.length * 2));
    const raw = await this.chat(buildTranslateSentencePrompt(req), maxTokens);
    return parseTranslateResult(raw, req.matchedTerms);
  }

  async streamTranslateSentence(
    req: TranslateSentenceRequest,
    onDelta: (partialTranslation: string) => void,
    signal?: AbortSignal,
  ): Promise<TranslateSentenceResponse> {
    let lastEmitted = '';
    const maxTokens = Math.min(1024, Math.max(256, req.sentence.length * 2));
    const raw = await this.chatStream(
      buildTranslateSentencePrompt(req),
      (accumulated) => {
        const extracted = extractPartialJsonStringField(accumulated, 'translation');
        if (extracted !== null) {
          if (extracted !== lastEmitted) {
            lastEmitted = extracted;
            onDelta(extracted);
          }
          return;
        }
        const trimmed = accumulated.trimStart();
        if (trimmed.length >= 4 && !trimmed.startsWith('{') && !trimmed.startsWith('`')) {
          if (trimmed !== lastEmitted) {
            lastEmitted = trimmed;
            onDelta(trimmed);
          }
        }
      },
      signal,
      maxTokens,
    );
    return parseTranslateResult(raw, req.matchedTerms);
  }

  async explainInContext(req: ContextDeepDiveRequest): Promise<string> {
    const raw = await this.chat(buildContextDeepDivePrompt(req), 320);
    return raw.trim();
  }

  async streamExplainInContext(
    req: ContextDeepDiveRequest,
    onDelta: (accumulated: string, delta: string) => void,
    signal?: AbortSignal,
  ): Promise<string> {
    const raw = await this.chatStream(buildContextDeepDivePrompt(req), onDelta, signal, 320);
    return raw.trim();
  }

  async listModels(signal?: AbortSignal): Promise<string[]> {
    const preset = LLM_PRESETS[this.config.presetId];
    const baseUrl = (this.config.baseUrl || preset?.baseUrl || '').trim().replace(/\/+$/, '');
    if (!baseUrl) {
      throw new LLMError('MISSING_CONFIG', '未配置 API Base URL，请先填写后再检测模型。', true);
    }

    const headers: Record<string, string> = {};
    const apiKey = this.config.apiKey.trim();
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    let res: Response;
    try {
      res = await this.fetchImpl(`${baseUrl}/models`, {
        method: 'GET',
        headers,
        signal,
      });
    } catch (err) {
      if (signal?.aborted) throw err;
      throw this.buildNetworkError(err);
    }

    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      throw this.buildHttpError(res.status, bodyText, res.statusText);
    }

    const data = (await res.json()) as {
      data?: Array<{ id?: string }>;
    };
    const ids = new Set<string>();
    for (const item of data.data ?? []) {
      if (typeof item?.id === 'string' && item.id.trim()) {
        ids.add(item.id.trim());
      }
    }
    return Array.from(ids).sort((a, b) => a.localeCompare(b));
  }

  async testConnection(signal?: AbortSignal): Promise<ConnectionTestResult> {
    const { baseUrl, model, apiKey } = this.assertConfigured();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const t0 = Date.now();
    let res: Response;
    try {
      res = await this.fetchImpl(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: 'Reply with OK' }],
          max_tokens: 16,
          temperature: 0,
        }),
        signal,
      });
    } catch (err) {
      if (signal?.aborted) throw err;
      throw this.buildNetworkError(err);
    }

    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      throw this.buildHttpError(res.status, bodyText, res.statusText);
    }

    const data = (await res.json()) as {
      choices?: Array<{
        message?: { content?: string; reasoning?: string; reasoning_content?: string };
      }>;
    };
    const msg = data.choices?.[0]?.message;
    const output = msg?.content || msg?.reasoning || msg?.reasoning_content;
    if (!output) {
      throw new LLMError('INVALID_RESPONSE', '连接已建立，但模型返回了空内容。');
    }

    return {
      ok: true,
      latencyMs: Date.now() - t0,
      model,
    };
  }
}
