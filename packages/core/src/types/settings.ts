export type LLMProviderPresetId =
  | 'deepseek'
  | 'qwen'
  | 'zhipu'
  | 'gemini'
  | 'openai'
  | 'ollama'
  | 'custom';

export interface LLMProviderPreset {
  id: LLMProviderPresetId;
  label: string;
  baseUrl: string;
  defaultModel: string;
  requiresApiKey: boolean;
}

export const LLM_PRESETS: Record<LLMProviderPresetId, LLMProviderPreset> = {
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    requiresApiKey: true,
  },
  qwen: {
    id: 'qwen',
    label: '通义千问 (Qwen)',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    requiresApiKey: true,
  },
  zhipu: {
    id: 'zhipu',
    label: '智谱 (GLM)',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4-flash',
    requiresApiKey: true,
  },
  gemini: {
    id: 'gemini',
    label: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.5-flash',
    requiresApiKey: true,
  },
  openai: {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    requiresApiKey: true,
  },
  ollama: {
    id: 'ollama',
    label: 'Ollama (本地)',
    baseUrl: 'http://localhost:11434/v1',
    defaultModel: 'qwen2.5:7b',
    requiresApiKey: false,
  },
  custom: {
    id: 'custom',
    label: '自定义 (OpenAI 兼容)',
    baseUrl: '',
    defaultModel: '',
    requiresApiKey: true,
  },
};

export interface LLMConfig {
  presetId: LLMProviderPresetId;
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface UserSettings {
  llm: LLMConfig;
  autoRedirectArxivPdf: boolean;
  firstOccurrenceOnly: boolean;
  hoverDelayMs: number;
  aiSiteAllowlist: string[];
  siteBlocklist: string[];
}

export const DEFAULT_AI_SITES: string[] = [
  'arxiv.org',
  'ar5iv.labs.arxiv.org',
  'huggingface.co',
  'openreview.net',
  'aclanthology.org',
  'paperswithcode.com',
  'github.com',
  'pytorch.org',
  'openai.com',
  'anthropic.com',
  'deepmind.google',
  'distill.pub',
  'lilianweng.github.io',
  'jalammar.github.io',
];

export const DEFAULT_USER_SETTINGS: UserSettings = {
  llm: {
    presetId: 'deepseek',
    baseUrl: LLM_PRESETS.deepseek.baseUrl,
    apiKey: '',
    model: LLM_PRESETS.deepseek.defaultModel,
  },
  autoRedirectArxivPdf: false,
  firstOccurrenceOnly: true,
  hoverDelayMs: 180,
  aiSiteAllowlist: [...DEFAULT_AI_SITES],
  siteBlocklist: [],
};
