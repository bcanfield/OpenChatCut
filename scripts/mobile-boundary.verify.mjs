// Two boundaries, enforced in both directions, so the phone UI and the desktop
// UI share the rendering engine but no UI code:
//   - mobile/ imports only mobile/, composition/ (the preview/render engine),
//     shared/mobile-api.ts (the HTTP contract) and npm packages.
//   - composition/ imports only composition/, shared/ and npm packages: never
//     the desktop UI (src/), the phone UI (mobile/), server/ or desktop/.
//   - Nothing outside mobile/ imports from it.
// Runs in `npm run lint` and `npm test`. node scripts/mobile-boundary.verify.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const CONTRACT = 'shared/mobile-api.ts';
const SOURCE = /\.(?:[cm]?[jt]sx?)$/;
const IMPORT = /\b(?:import|export)\s+(?:type\s+)?(?:[^'"`;]*?\sfrom\s*)?['"]([^'"]+)['"]|\b(?:import|require)\(\s*['"]([^'"]+)['"]\s*\)/g;

const under = (dir) => (path) => path === dir || path.startsWith(`${dir}/`);
const inMobile = under('mobile');
const inComposition = under('composition');
const inShared = under('shared');

/** files: Map of repo-relative path → source text. Returns human-readable violations. */
export function boundaryViolations(files) {
  const found = [];
  for (const [file, text] of files) {
    for (const match of text.matchAll(IMPORT)) {
      const specifier = match[1] ?? match[2];
      const target = specifier.startsWith('.') ? normalize(join(dirname(file), specifier)) : null;
      const bareMobile = /^(?:openchatcut-mobile|mobile)(?:\/|$)/.test(specifier);
      if (inMobile(file)) {
        if (target === null || inMobile(target) || inComposition(target) || target === CONTRACT) continue;
        found.push(`${file}: imports ${specifier} (mobile/ may import only mobile/, composition/ and ${CONTRACT})`);
      } else if (inComposition(file)) {
        if (bareMobile || (target !== null && !inComposition(target) && !inShared(target))) {
          found.push(`${file}: imports ${specifier} (composition/ may import only composition/ and shared/)`);
        }
      } else if ((target !== null && inMobile(target)) || bareMobile) {
        found.push(`${file}: imports ${specifier} (nothing outside mobile/ may import the phone app)`);
      }
    }
  }
  return found;
}

// The rule itself, on fixtures.
assert.deepEqual(boundaryViolations(new Map([
  ['mobile/app/a.tsx', "import { x } from './b.ts';\nimport React from 'react';\nimport type { MobileProject } from '../../shared/mobile-api.ts';"],
  ['mobile/app/p.tsx', "import { TimelineComposition } from '../../composition/editor/TimelineComposition.tsx';"],
  ['composition/editor/c.ts', "import { v } from '../../shared/project-version.ts';\nimport { y } from '../gl/z';\nimport { Player } from '@remotion/player';"],
  ['src/ok.ts', "import { y } from '../shared/mobile-api.ts';\nimport { z } from '../composition/editor/types';\nconst m = 'mobile/x';"],
])), []);
assert.deepEqual(boundaryViolations(new Map([
  ['mobile/app/a.tsx', "import { t } from '../../src/i18n/locale';"],
  ['mobile/app/c.ts', "const m = await import('../../server/x.ts');"],
  ['mobile/app/d.ts', "export * from '../../shared/project-version.ts';"],
  ['composition/editor/e.ts', "import { t } from '../../src/i18n/locale';"],
  ['composition/gl/f.ts', "import { App } from '../../mobile/app/App.tsx';"],
  ['composition/g.ts', "import { x } from '../server/plugins/x.ts';"],
  ['src/app/h.tsx', "import { App } from '../../mobile/app/App.tsx';"],
  ['server/i.ts', "import 'openchatcut-mobile/app/api.ts';"],
])).length, 8);

// The real tree: tracked and new, unignored files.
const root = fileURLToPath(new URL('..', import.meta.url));
const paths = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' })
  .split('\n')
  .filter((path) => SOURCE.test(path) && !path.startsWith('scripts/mobile-boundary.'));
const files = new Map();
for (const path of paths) {
  try {
    files.set(path, readFileSync(join(root, path), 'utf8'));
  } catch {
    // Deleted in the working tree but still in the index.
  }
}
assert.ok([...files.keys()].some(inMobile), 'expected to find the phone app in mobile/');
assert.ok([...files.keys()].some(inComposition), 'expected to find the render engine in composition/');
const violations = boundaryViolations(files);
assert.deepEqual(violations, [], `mobile/ or composition/ boundary broken:\n  ${violations.join('\n  ')}`);
console.log(`mobile-boundary.verify: ${files.size} files, no imports cross the mobile/ or composition/ boundaries`);
