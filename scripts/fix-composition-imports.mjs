// composition/ holds the preview/render engine that used to live in src/
// (composition/X was src/X; the tree below it is the same). After an upstream
// sync, upstream files still import those modules at their old src/ paths;
// this rewrites every relative import that no longer resolves but whose
// src/X → composition/X twin does. Idempotent; prints what it changed.
// Usage: node scripts/fix-composition-imports.mjs [--check]
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, normalize, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const check = process.argv.includes('--check');
const SOURCE = /\.(?:[cm]?[jt]sx?)$/;
const IMPORT = /(\b(?:import|export)\s+(?:type\s+)?(?:[^'"`;]*?\sfrom\s*)?|\bimport\(\s*|\bvi\.mock\(\s*)(['"])(\.{1,2}\/[^'"]+)\2/g;
const EXTENSIONS = ['', '.ts', '.tsx', '.mts', '.js', '.mjs', '/index.ts', '/index.tsx'];

const isFile = (path) => existsSync(join(root, path)) && statSync(join(root, path)).isFile();
function resolves(base) {
  if (EXTENSIONS.some((ext) => isFile(base + ext))) return true;
  const stem = base.replace(/\.m?js$/, '');
  return stem !== base && ['.ts', '.tsx', '.mts'].some((ext) => isFile(stem + ext));
}

const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' })
  .split('\n')
  .filter((path) => SOURCE.test(path) && isFile(path));

let changed = 0;
for (const file of files) {
  const text = readFileSync(join(root, file), 'utf8');
  const next = text.replace(IMPORT, (whole, lead, quote, specifier) => {
    const base = normalize(join(dirname(file), specifier));
    if (resolves(base) || !base.startsWith('src/')) return whole;
    const moved = `composition/${base.slice('src/'.length)}`;
    if (!resolves(moved)) return whole;
    let rewritten = relative(dirname(file), moved);
    if (!rewritten.startsWith('.')) rewritten = `./${rewritten}`;
    return `${lead}${quote}${rewritten}${quote}`;
  });
  if (next !== text) {
    changed += 1;
    console.log(`${check ? 'stale' : 'fixed'}: ${file}`);
    if (!check) writeFileSync(join(root, file), next);
  }
}
if (check && changed) process.exit(1);
console.log(`${changed} file(s) ${check ? 'need fixing' : 'rewritten'}`);
