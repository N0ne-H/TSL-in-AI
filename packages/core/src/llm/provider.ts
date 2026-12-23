import type { TermDomain, DifficultyLevel, TermEntry } from '../types/glossary';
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

export interface LLMProvider {
  explainTerm(req: ExplainTermRequest): Promise<TermEntry>;
  translateSentence(req: TranslateSentenceRequest): Promise<TranslateSentenceResponse>;
  explainInContext(req: ContextDeepDiveRequest): Promise<string>;
}

const VALID_DOMAINS: TermDomain[] = [
  'dl-foundations',
  'llm-transformer',
  'visual-reasoning',
  'multimodal-gen',
  'rl-decision',
  'cv-classic-ml',
];

const VALID_DIFFICULTIES: DifficultyLevel[] = ['beginner', 'intermediate', 'frontier'];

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
    throw new Error('模型返回内容不是有效的 JSON 格式。');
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

export class OpenAICompatibleProvider implements LLMProvider {
  private readonly config: LLMConfig;
  private readonly fetchImpl: typeof fetch;

  constructor(config: LLMConfig, fetchImpl: typeof fetch = fetch) {
    this.config = config;
    this.fetchImpl = fetchImpl;
  }

  private assertConfigured(): { baseUrl: string; model: string; apiKey: string } {
    const preset = LLM_PRESETS[this.config.presetId];
    const baseUrl = (this.config.baseUrl || preset?.baseUrl || '').trim().replace(/\/+$/, '');
    const model = (this.config.model || preset?.defaultModel || '').trim();
    const apiKey = this.config.apiKey.trim();

    if (!baseUrl) {
      throw new Error('未配置 API Base URL，请先在插件选项页完成设置。');
    }
    if (!model) {
      throw new Error('未配置模型名称，请先在插件选项页完成设置。');
    }
    if (preset?.requiresApiKey !== false && !apiKey) {
      throw new Error(`未配置 ${preset?.label ?? 'LLM'} API Key。内置词库可离线使用，新词与划句翻译需先填写 Key。`);
    }
    return { baseUrl, model, apiKey };
  }

  private async chat(messages: ChatPromptMessage[]): Promise<string> {
    const { baseUrl, model, apiKey } = this.assertConfigured();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const res = await this.fetchImpl(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        messages,
        temperature: 0.2,
      }),
    });

    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      throw new Error(`LLM 请求失败 (${res.status}): ${bodyText.slice(0, 200) || res.statusText}`);
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content;
    if (!content) {
      throw new Error('LLM 返回了空响应。');
    }
    return content;
  }

  async explainTerm(req: ExplainTermRequest): Promise<TermEntry> {
    const raw = await this.chat(buildExplainTermPrompt(req));
    const parsed = extractJsonObject(raw);
    const term = String(parsed.term || req.term).trim();
    const domain = VALID_DOMAINS.includes(parsed.domain as TermDomain)
      ? (parsed.domain as TermDomain)
      : 'dl-foundations';
    const difficulty = VALID_DIFFICULTIES.includes(parsed.difficulty as DifficultyLevel)
      ? (parsed.difficulty as DifficultyLevel)
      : 'intermediate';

    return {
      id: toTermId(term),
      term,
      aliases: Array.isArray(parsed.aliases) ? parsed.aliases.map(String) : [],
      zhName: String(parsed.zhName || term),
      domain,
      difficulty,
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

  async translateSentence(req: TranslateSentenceRequest): Promise<TranslateSentenceResponse> {
    const raw = await this.chat(buildTranslateSentencePrompt(req));
    try {
      const parsed = extractJsonObject(raw);
      return {
        translation: String(parsed.translation || raw).trim(),
        notes: parsed.notes ? String(parsed.notes) : undefined,
        matchedTerms: req.matchedTerms,
      };
    } catch {
      return {
        translation: raw.trim(),
        matchedTerms: req.matchedTerms,
      };
    }
  }

  async explainInContext(req: ContextDeepDiveRequest): Promise<string> {
    const raw = await this.chat(buildContextDeepDivePrompt(req));
    return raw.trim();
  }
}
