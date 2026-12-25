import dlFoundations from './data/dl-foundations.json' with { type: 'json' };
import llmTransformer from './data/llm-transformer.json' with { type: 'json' };
import infraSystems from './data/infra-systems.json' with { type: 'json' };
import visualReasoning from './data/visual-reasoning.json' with { type: 'json' };
import multimodalGen from './data/multimodal-gen.json' with { type: 'json' };
import rlDecision from './data/rl-decision.json' with { type: 'json' };
import cvClassicMl from './data/cv-classic-ml.json' with { type: 'json' };
import paperMetrics from './data/paper-metrics.json' with { type: 'json' };
import {
  TERM_DOMAIN_LABELS,
  type DifficultyLevel,
  type MetricDirection,
  type TermDomain,
  type TermEntry,
} from '../types/glossary';

const VALID_DOMAINS = new Set<TermDomain>(Object.keys(TERM_DOMAIN_LABELS) as TermDomain[]);
const VALID_DIFFICULTIES = new Set<DifficultyLevel>(['beginner', 'intermediate', 'frontier']);
const VALID_METRIC_DIRECTIONS = new Set<MetricDirection>(['higher', 'lower']);
const CJK_CHAR_RE = /[\u4e00-\u9fff]/;

function markBuiltin(entries: unknown): TermEntry[] {
  return (entries as TermEntry[]).map((entry) => ({
    ...entry,
    source: 'builtin',
  }));
}

export const GLOSSARY_BY_DOMAIN: Record<TermDomain, TermEntry[]> = {
  'dl-foundations': markBuiltin(dlFoundations),
  'llm-transformer': markBuiltin(llmTransformer),
  'infra-systems': markBuiltin(infraSystems),
  'visual-reasoning': markBuiltin(visualReasoning),
  'multimodal-gen': markBuiltin(multimodalGen),
  'rl-decision': markBuiltin(rlDecision),
  'cv-classic-ml': markBuiltin(cvClassicMl),
  'paper-metrics': markBuiltin(paperMetrics),
};

export const BUILTIN_GLOSSARY: TermEntry[] = (
  Object.keys(GLOSSARY_BY_DOMAIN) as TermDomain[]
).flatMap((domain) => GLOSSARY_BY_DOMAIN[domain]);

export interface GlossaryStats {
  total: number;
  byDomain: Record<TermDomain, number>;
  byDifficulty: Record<DifficultyLevel, number>;
}

export const GLOSSARY_STATS: GlossaryStats = (() => {
  const byDomain: Record<TermDomain, number> = {
    'dl-foundations': 0,
    'llm-transformer': 0,
    'infra-systems': 0,
    'visual-reasoning': 0,
    'multimodal-gen': 0,
    'rl-decision': 0,
    'cv-classic-ml': 0,
    'paper-metrics': 0,
  };
  const byDifficulty: Record<DifficultyLevel, number> = {
    beginner: 0,
    intermediate: 0,
    frontier: 0,
  };

  for (const entry of BUILTIN_GLOSSARY) {
    byDomain[entry.domain] += 1;
    byDifficulty[entry.difficulty] += 1;
  }

  return {
    total: BUILTIN_GLOSSARY.length,
    byDomain,
    byDifficulty,
  };
})();

function normalizeSurfaceKey(surface: string): string {
  return surface
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export function validateGlossary(entries: TermEntry[]): string[] {
  const errors: string[] = [];
  const seenIds = new Set<string>();
  const surfaceOwners = new Map<string, string>();

  for (const entry of entries) {
    if (!entry.id || !entry.id.trim()) {
      errors.push(`Term "${entry.term}" is missing a valid id.`);
    } else if (seenIds.has(entry.id)) {
      errors.push(`Duplicate term id: "${entry.id}".`);
    } else {
      seenIds.add(entry.id);
    }

    if (!entry.term?.trim()) {
      errors.push(`Entry "${entry.id}" is missing term text.`);
    }
    if (!entry.zhName?.trim()) {
      errors.push(`Entry "${entry.id}" is missing zhName.`);
    }
    if (!VALID_DOMAINS.has(entry.domain)) {
      errors.push(`Entry "${entry.id}" has invalid domain: "${String(entry.domain)}".`);
    }
    if (!VALID_DIFFICULTIES.has(entry.difficulty)) {
      errors.push(`Entry "${entry.id}" has invalid difficulty: "${String(entry.difficulty)}".`);
    }
    if (
      entry.metricDirection !== undefined &&
      !VALID_METRIC_DIRECTIONS.has(entry.metricDirection)
    ) {
      errors.push(
        `Entry "${entry.id}" has invalid metricDirection: "${String(entry.metricDirection)}".`,
      );
    }

    const richFields: Array<['briefIntuition' | 'roleInAI' | 'analogy' | 'formalDefinition', string | undefined]> = [
      ['briefIntuition', entry.briefIntuition],
      ['roleInAI', entry.roleInAI],
      ['analogy', entry.analogy],
      ['formalDefinition', entry.formalDefinition],
    ];
    for (const [field, value] of richFields) {
      const trimmed = value?.trim() ?? '';
      if (!trimmed) {
        errors.push(`Entry "${entry.id}" is missing ${field}.`);
      } else if (trimmed.length < 8) {
        errors.push(`Entry "${entry.id}" field ${field} is too short (< 8 chars).`);
      } else if (!CJK_CHAR_RE.test(trimmed)) {
        errors.push(`Entry "${entry.id}" field ${field} must contain Chinese characters.`);
      }
    }

    if (!Array.isArray(entry.aliases)) {
      errors.push(`Entry "${entry.id}" aliases must be an array.`);
    } else {
      for (const alias of entry.aliases) {
        if (typeof alias !== 'string' || !alias.trim()) {
          errors.push(`Entry "${entry.id}" contains an empty alias.`);
        }
      }
    }

    if (entry.prerequisites) {
      for (const p of entry.prerequisites) {
        if (typeof p !== 'string' || !p.trim()) {
          errors.push(`Entry "${entry.id}" contains an empty prerequisite.`);
        }
      }
    }

    if (entry.relatedTerms) {
      for (const r of entry.relatedTerms) {
        if (typeof r !== 'string' || !r.trim()) {
          errors.push(`Entry "${entry.id}" contains an empty relatedTerm.`);
        }
      }
    }

    const surfaces = [entry.term, ...(entry.aliases ?? [])];
    for (const s of surfaces) {
      if (typeof s !== 'string' || !s.trim()) continue;
      const key = normalizeSurfaceKey(s);
      const owner = surfaceOwners.get(key);
      if (owner && owner !== entry.id) {
        errors.push(`Surface collision on "${s}" between "${owner}" and "${entry.id}".`);
      } else {
        surfaceOwners.set(key, entry.id);
      }
    }
  }

  return errors;
}
