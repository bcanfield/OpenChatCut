// The phone UI (mobile/) and the desktop UI (src/) share the rendering engine
// but no UI code. The engine is not a directory: it is computed as the import
// closure of the export renderer's entry (remotion/index.ts), so it stays
// exactly where upstream keeps it and upstream merges stay conflict-free.
//   - mobile/ imports only mobile/, files in the engine closure,
//     shared/mobile-api.ts (the HTTP contract), node: builtins and the
//     packages mobile/package.json declares. Any other bare specifier, such as
//     an alias like `@/x` or `src/x`, is rejected: the check can't see where it leads.
//   - Nothing outside mobile/ imports from mobile/.
// Scans JS/TS (static, dynamic, export-from, require, import.meta.glob) and
// CSS @import. Part of `npm test -w mobile`, which root `npm test` and
// `npm run lint` (through `prelint`) both run.  node mobile/check-boundary.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ENGINE_ENTRY = 'remotion/index.ts';
const CONTRACT = 'shared/mobile-api.ts';
const SOURCE = /\.(?:[cm]?[jt]sx?|css)$/;
const SCRIPT_IMPORT = /\b(?:import|export)\s+(?:type\s+)?(?:[^'"`;]*?\sfrom\s*)?['"]([^'"]+)['"]|\b(?:import|require)\(\s*['"]([^'"]+)['"]\s*[,)]|\bimport\.meta\.glob\(\s*\[?\s*['"]([^'"]+)['"]/g;
const CSS_IMPORT = /@import\s+(?:url\(\s*)?['"]([^'"]+)['"]/g;
const EXTENSIONS = ['', '.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs', '/index.ts', '/index.tsx'];

const inMobile = (path) => path === 'mobile' || path.startsWith('mobile/');
/** The npm package a bare specifier names: `react-dom/client` → `react-dom`, `@a/b/c` → `@a/b`. */
const packageName = (specifier) => specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/');

function specifiers(file, text) {
  const pattern = file.endsWith('.css') ? CSS_IMPORT : SCRIPT_IMPORT;
  return [...text.matchAll(pattern)].map((match) => ({
    specifier: (match[1] ?? match[2] ?? match[3]).replace(/\?.*$/, ''),
    glob: match[3] !== undefined,
  }));
}

/** The repo file a relative specifier names, or null. `.js` may name its `.ts` source. */
function resolve(files, from, specifier) {
  const base = normalize(join(dirname(from), specifier));
  const hit = EXTENSIONS.map((ext) => base + ext).find((path) => files.has(path));
  if (hit) return hit;
  const stem = base.replace(/\.m?jsx?$/, '');
  return stem === base ? null : ['.ts', '.tsx', '.mts'].map((ext) => stem + ext).find((path) => files.has(path)) ?? null;
}

/** Every repo file reachable by relative imports from the entry (type-only imports included). */
export function engineClosure(files, entry = ENGINE_ENTRY) {
  const seen = new Set();
  const stack = [entry];
  while (stack.length) {
    const file = stack.pop();
    if (seen.has(file) || !files.has(file)) continue;
    seen.add(file);
    for (const { specifier } of specifiers(file, files.get(file))) {
      if (!specifier.startsWith('.')) continue;
      const target = resolve(files, file, specifier);
      if (target) stack.push(target);
    }
  }
  return seen;
}

/**
 * files: Map of repo-relative path → source text; packages: the npm packages mobile/ declares.
 * Returns human-readable violations.
 */
export function boundaryViolations(files, entry = ENGINE_ENTRY, packages = new Set()) {
  const engine = engineClosure(files, entry);
  const found = [];
  for (const [file, text] of files) {
    for (const { specifier, glob } of specifiers(file, text)) {
      const relative = specifier.startsWith('.');
      const bareMobile = /^(?:openchatcut-mobile|mobile)(?:\/|$)/.test(specifier);
      if (!inMobile(file)) {
        const target = relative ? normalize(join(dirname(file), specifier)) : null;
        if (bareMobile || (target !== null && inMobile(target))) {
          found.push(`${file}: imports ${specifier}: nothing outside mobile/ may import the phone app`);
        }
        continue;
      }
      if (specifier.startsWith('/')) {
        found.push(`${file}: imports ${specifier}: use a relative path, so the check can see where it leads`);
        continue;
      }
      if (!relative) {
        if (specifier.startsWith('node:') || packages.has(packageName(specifier))) continue;
        found.push(`${file}: imports ${specifier}, which is neither a relative path nor a package mobile/package.json `
          + 'declares; aliases hide where an import leads, so use a relative path (or declare the package)');
        continue;
      }
      const base = normalize(join(dirname(file), specifier));
      if (glob) {
        if (!inMobile(base)) found.push(`${file}: globs ${specifier}: mobile/ may only glob inside mobile/`);
        continue;
      }
      const target = resolve(files, file, specifier);
      if (target === null) {
        if (!inMobile(base)) found.push(`${file}: imports ${specifier}, which resolves to no file, so it can't be checked`);
        continue;
      }
      if (inMobile(target) || target === CONTRACT || engine.has(target)) continue;
      found.push(`${file}: imports ${target}, which is not in the render engine (the import closure of ${entry}) `
        + `and is not ${CONTRACT}; mobile/ shares no UI code with the desktop. Rebuild it in mobile/, or serve it from a server route`);
    }
  }
  return found;
}

// The rule, on fixtures: an engine of four files reached from the entry.
const PACKAGES = new Set(['react', 'react-dom', 'remotion', '@remotion/player']);
const fixture = (extra) => new Map([
  ['remotion/index.ts', "import { Root } from './Root';"],
  ['remotion/Root.tsx', "import { TimelineComposition } from '../src/editor/TimelineComposition';"],
  ['src/editor/TimelineComposition.tsx', "import type { ProjectDoc } from './types.js';\nimport 'remotion';"],
  ['src/editor/types.ts', 'export type ProjectDoc = {};'],
  ['src/components/TopBar.tsx', "import { x } from '../editor/types';"],
  ['src/i18n/locale.ts', 'export const t = 1;'],
  ['shared/mobile-api.ts', "import type { ProjectDoc } from '../src/editor/types.ts';"],
  ['shared/project-version.ts', 'export const v = 1;'],
  ['mobile/app/App.tsx', "import { a } from './api.ts';"],
  ['mobile/app/api.ts', "import type { MobileProject } from '../../shared/mobile-api.ts';"],
  ...extra,
]);
assert.deepEqual(engineClosure(fixture([])), new Set(['remotion/index.ts', 'remotion/Root.tsx', 'src/editor/TimelineComposition.tsx', 'src/editor/types.ts']));
assert.deepEqual(boundaryViolations(fixture([
  ['mobile/app/main.tsx', "import { createRoot } from 'react-dom/client';\nimport { strict } from 'node:assert';"],
  ['mobile/app/Preview.tsx', "import { TimelineComposition } from '../../src/editor/TimelineComposition.tsx';\nimport { Player } from '@remotion/player';"],
  ['mobile/app/theme.css', "@import './tokens.css';"],
  ['mobile/app/tokens.css', ':root {}'],
  ['src/ok.ts', "import { y } from '../shared/mobile-api.ts';\nconst m = 'mobile/x';"],
]), ENGINE_ENTRY, PACKAGES), [], 'mobile/ may use the engine, the contract and itself');
const mobileOut = boundaryViolations(fixture([
  ['mobile/app/a.tsx', "import { t } from '../../src/i18n/locale';"],
  ['mobile/app/b.ts', "export * from '../../shared/project-version.ts';"],
  ['mobile/app/c.ts', "const m = await import('../../src/components/TopBar.tsx');"],
  ['mobile/app/d.ts', "const all = import.meta.glob('../../src/**/*.tsx');"],
  ['mobile/app/e.css', "@import '../../src/index.css';"],
  ['mobile/app/f.ts', "import { x } from '/src/editor/types.ts';"],
  ['mobile/app/g.ts', "import { x } from '../../src/editor/missing';"],
  ['mobile/app/h.ts', "import { t } from '@/i18n/locale';"],
  ['mobile/app/i.ts', "import { TopBar } from 'src/components/TopBar';"],
  ['mobile/app/j.ts', "import { v } from 'lodash';"],
]), ENGINE_ENTRY, PACKAGES);
assert.equal(mobileOut.length, 10, mobileOut.join('\n'));
assert.ok(mobileOut.slice(7).every((line) => line.includes('neither a relative path nor a package')), mobileOut.slice(7).join('\n'));
assert.match(mobileOut[0], /src\/i18n\/locale\.ts, which is not in the render engine \(the import closure of remotion\/index\.ts\)/);
const intoMobile = boundaryViolations(fixture([
  ['src/app/h.tsx', "import { App } from '../../mobile/app/App.tsx';"],
  ['server/i.ts', "import 'openchatcut-mobile/app/api.ts';"],
  ['remotion/j.ts', "const p = import('../mobile/app/api.ts');"],
  ['src/k.css', "@import '../mobile/app/theme.css';"],
]));
assert.equal(intoMobile.length, 4, intoMobile.join('\n'));
assert.ok(intoMobile.every((line) => line.includes('nothing outside mobile/ may import the phone app')));

// The real tree: tracked and new, unignored files.
const root = fileURLToPath(new URL('..', import.meta.url));
const paths = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' })
  .split('\n')
  .filter((path) => SOURCE.test(path) && path !== 'mobile/check-boundary.mjs');
const files = new Map();
for (const path of paths) {
  try {
    files.set(path, readFileSync(join(root, path), 'utf8'));
  } catch {
    // Deleted in the working tree but still in the index.
  }
}
assert.ok(files.has(ENGINE_ENTRY), `expected the render entry ${ENGINE_ENTRY}`);
const engine = engineClosure(files);
assert.ok(engine.has('src/editor/TimelineComposition.tsx'), 'the engine closure must reach TimelineComposition');
const manifest = JSON.parse(readFileSync(join(root, 'mobile/package.json'), 'utf8'));
const declared = new Set(['openchatcut-mobile', ...Object.keys({ ...manifest.dependencies, ...manifest.devDependencies })]);
const violations = boundaryViolations(files, ENGINE_ENTRY, declared);
assert.deepEqual(violations, [], `mobile/ boundary broken:\n  ${violations.join('\n  ')}`);
console.log(`check-boundary: ${files.size} files, engine closure ${engine.size} files, no imports cross the mobile/ boundary`);
