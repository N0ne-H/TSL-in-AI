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
  const contextLine = req.contextSentence
    ? `\n出现语境：${req.contextSentence}`
    : '';
  return [
    {
      role: 'system',
      content:
        '你是面向 AI 初学者的专业术语讲师。请严格返回一个合法 JSON 对象，不要包含多余解释文本。字段包括：' +
        'term (英文原词), aliases (string[]), zhName (标准中文名), domain (dl-foundations | llm-transformer | visual-reasoning | multimodal-gen | rl-decision | cv-classic-ml 之一), ' +
        'difficulty (beginner | intermediate | frontier 之一), briefIntuition (一句话白话直觉), roleInAI (在 AI 中的作用), ' +
        'analogy (1 个生活类比), formalDefinition (严谨学术定义), mechanismIntuition (可选，核心机制或公式直觉), ' +
        'prerequisites (string[] 可选), relatedTerms (string[] 可选)。',
    },
    {
      role: 'user',
      content: `请解释以下 AI 文献术语：${req.term}${contextLine}`,
    },
  ];
}

export function buildTranslateSentencePrompt(req: TranslateSentenceRequest): ChatPromptMessage[] {
  const glossaryLines = req.matchedTerms.length
    ? req.matchedTerms
        .map((t) => `- ${t.term} -> 建议译法：${t.zhName}（可保留英文缩写并加中文注释，如需要）`)
        .join('\n')
    : '（句中暂未匹配到内置术语，请按 AI 顶会论文通用专业译法翻译）';

  return [
    {
      role: 'system',
      content:
        '你是精通人工智能学术文献的英译中专家。请结合术语表进行准确、流畅的中文翻译。' +
        '业界高频缩写（如 KV Cache、LoRA、GRPO、SoM、ViT）可保留英文并视需要附注中文。' +
        '请严格返回 JSON：{"translation": "中文译文", "notes": "可选的 1 句术语译法提醒"}。',
    },
    {
      role: 'user',
      content: `【术语校准表】\n${glossaryLines}\n\n【原文】\n${req.sentence}`,
    },
  ];
}

export function buildContextDeepDivePrompt(req: ContextDeepDiveRequest): ChatPromptMessage[] {
  return [
    {
      role: 'system',
      content:
        '你是面向 AI 初学者的论文伴读助教。请结合原句，用 2-4 句通俗清晰的中文解释该术语在这句话里具体起什么作用、为什么作者这样写。不要空泛重复定义。',
    },
    {
      role: 'user',
      content: `术语：${req.entry.term}（${req.entry.zhName}）\n基础直觉：${req.entry.briefIntuition}\n当前原句：${req.contextSentence}`,
    },
  ];
}
