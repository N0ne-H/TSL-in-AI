export type DifficultyLevel = 'beginner' | 'intermediate' | 'frontier';

export type MetricDirection = 'higher' | 'lower';

export const METRIC_DIRECTION_LABELS: Record<MetricDirection, string> = {
  higher: '↑ 越高越好',
  lower: '↓ 越低越好',
};

export type TermDomain =
  | 'dl-foundations'
  | 'llm-transformer'
  | 'infra-systems'
  | 'visual-reasoning'
  | 'multimodal-gen'
  | 'rl-decision'
  | 'cv-classic-ml'
  | 'paper-metrics';

export const TERM_DOMAIN_LABELS: Record<TermDomain, string> = {
  'dl-foundations': '深度学习底座',
  'llm-transformer': 'LLM / Transformer',
  'infra-systems': 'AI 推理与系统工程',
  'visual-reasoning': '视觉推理模型',
  'multimodal-gen': '多模态与生成',
  'rl-decision': '强化学习与决策',
  'cv-classic-ml': '视觉与经典 ML',
  'paper-metrics': '论文指标与实验方法',
};

export const DIFFICULTY_LABELS: Record<DifficultyLevel, string> = {
  beginner: '入门',
  intermediate: '进阶',
  frontier: '前沿',
};

export interface TermEntry {
  id: string;
  term: string;
  aliases: string[];
  zhName: string;
  domain: TermDomain;
  difficulty: DifficultyLevel;
  metricDirection?: MetricDirection;
  caseSensitive?: boolean;
  briefIntuition: string;
  roleInAI: string;
  analogy: string;
  formalDefinition: string;
  mechanismIntuition?: string;
  prerequisites?: string[];
  relatedTerms?: string[];
  source?: 'builtin' | 'llm-cache';
}

export interface TermMatch {
  start: number;
  end: number;
  matchedText: string;
  entry: TermEntry;
}
