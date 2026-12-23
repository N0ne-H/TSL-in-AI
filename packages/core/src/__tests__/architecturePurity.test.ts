import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const CORE_SRC = path.resolve(THIS_DIR, '..');
const UI_SRC = path.resolve(THIS_DIR, '../../../ui/src');

function collectSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__') continue;
      results.push(...collectSourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.test.ts')) {
      results.push(full);
    }
  }
  return results;
}

describe('desktop reusability architecture purity', () => {
  it('keeps @tsl-in-ai/core free of browser, DOM, React, WXT, and PDF.js dependencies', () => {
    const files = collectSourceFiles(CORE_SRC);
    expect(files.length).toBeGreaterThanOrEqual(5);

    const forbiddenImports = /\bfrom\s+['"](wxt|react|react-dom|pdfjs-dist|chrome)([/'"]|$)/;
    const forbiddenGlobals = /\b(window|document|chrome|browser)\./;

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      expect(content, `Forbidden import in ${file}`).not.toMatch(forbiddenImports);
      expect(content, `Forbidden browser/DOM global in ${file}`).not.toMatch(forbiddenGlobals);
    }
  });

  it('keeps @tsl-in-ai/ui free of extension-specific WXT and chrome imports', () => {
    const files = collectSourceFiles(UI_SRC);
    expect(files.length).toBeGreaterThanOrEqual(4);

    const forbiddenImports = /\bfrom\s+['"](wxt|chrome)([/'"]|$)/;
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      expect(content, `Forbidden extension import in ${file}`).not.toMatch(forbiddenImports);
    }
  });
});
