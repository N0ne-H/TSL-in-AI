import type { TermEntry } from '../types/glossary';

export interface ExplainTermRequest {
  term: string;
  contextSentence?: string;
}

export interface TranslateSentenceRequest {
  sentence: string;
  matchedTerms: TermEntry[];
}

export interface ContextDeepDiveRequest {
  entry: TermEntry;
  contextSentence: string;
}

export interface ChatPromptMessage {
  role: 'system' | 'user';
  content: string;
}

export function buildExplainTermPrompt(req: ExplainTermRequest): ChatPromptMessage[] {
  const clippedContext = req.contextSentence
    ? req.contextSentence.replace(/\s+/g, ' ').trim().slice(0, 220)
    : '';
  const contextLine = clippedContext ? `\n出现语境：${clippedContext}` : '';
  return [
    {
      role: 'system',
      content:
        '你是面向 AI 初学者的术语讲师。仅返回一个合法 JSON 对象，不要输出 Markdown 代码块或多余文字。' +
        '请严格按以下字段顺序输出（便于流式展示）：' +
        'zhName (标准中文名), briefIntuition (一句话白话直觉，≤35字), roleInAI (在 AI 中的作用，≤35字), ' +
        'analogy (1个生活类比，≤35字), formalDefinition (严谨学术定义，≤60字), ' +
        'domain (dl-foundations | llm-transformer | infra-systems | visual-reasoning | multimodal-gen | rl-decision | cv-classic-ml | paper-metrics 之一), ' +
        'difficulty (beginner | intermediate | frontier 之一), term (英文原词), ' +
        'aliases (string[]，最多2个), prerequisites (string[]，最多3个英文术语), relatedTerms (string[]，最多3个英文术语), ' +
        'metricDirection ("higher" | "lower"，仅评估指标词条输出，否则省略)。',
    },
    {
      role: 'user',
      content: `解释 AI 术语：${req.term}${contextLine}`,
    },
  ];
}

export function buildTranslateSentencePrompt(req: TranslateSentenceRequest): ChatPromptMessage[] {
  const glossaryLines = req.matchedTerms.length
    ? req.matchedTerms
        .map((t) => `- ${t.term} -> 建议译法：${t.zhName}`)
        .join('\n')
    : '（句中暂未匹配到内置术语，请按 AI 顶会论文通用专业译法翻译）';

  return [
    {
      role: 'system',
      content:
        '你是人工智能学术文献英译中专家。结合术语表准确、流畅翻译；高频缩写（如 KV Cache、LoRA、GRPO、SoM、ViT）可保留英文。' +
        '仅返回 JSON：{"translation": "流畅准确的中文译文", "notes": "仅在有关键术语需说明时写1句，否则留空字符串"}，不要输出 Markdown 代码块。',
    },
    {
      role: 'user',
      content: `【术语校准表】\n${glossaryLines}\n\n【原文】\n${req.sentence}`,
    },
  ];
}

export function buildContextDeepDivePrompt(req: ContextDeepDiveRequest): ChatPromptMessage[] {
  const clippedContext = req.contextSentence.replace(/\s+/g, ' ').trim().slice(0, 300);
  return [
    {
      role: 'system',
      content:
        '你是面向 AI 初学者的论文伴读助教。结合原句，用 2-3 句简明中文（约 120 字内）解释该术语在这句话里的具体作用，不要空泛重复定义。',
    },
    {
      role: 'user',
      content: `术语：${req.entry.term}（${req.entry.zhName}）\n直觉：${req.entry.briefIntuition}\n原句：${clippedContext}`,
    },
  ];
}
