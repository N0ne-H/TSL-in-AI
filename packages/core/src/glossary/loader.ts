import seedData from './seed.json' with { type: 'json' };
import {
  TERM_DOMAIN_LABELS,
  type DifficultyLevel,
  type TermDomain,
  type TermEntry,
} from '../types/glossary';

const VALID_DOMAINS = new Set<TermDomain>(Object.keys(TERM_DOMAIN_LABELS) as TermDomain[]);
const VALID_DIFFICULTIES = new Set<DifficultyLevel>(['beginner', 'intermediate', 'frontier']);

export const BUILTIN_GLOSSARY: TermEntry[] = (seedData as TermEntry[]).map((entry) => ({
  ...entry,
  source: 'builtin',
}));

export function validateGlossary(entries: TermEntry[]): string[] {
  const errors: string[] = [];
  const seenIds = new Set<string>();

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
    if (!entry.briefIntuition?.trim()) {
      errors.push(`Entry "${entry.id}" is missing briefIntuition.`);
    }
    if (!entry.roleInAI?.trim()) {
      errors.push(`Entry "${entry.id}" is missing roleInAI.`);
    }
    if (!entry.analogy?.trim()) {
      errors.push(`Entry "${entry.id}" is missing analogy.`);
    }
    if (!entry.formalDefinition?.trim()) {
      errors.push(`Entry "${entry.id}" is missing formalDefinition.`);
    }
  }

  return errors;
}
