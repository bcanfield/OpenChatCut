// The phone app (mobile/) and the desktop app stay decoupled: mobile/ talks to
// the server only over HTTP, so no code crosses the boundary in either direction.
//   - Files in mobile/ import only files in mobile/ and npm packages. The one
//     exception is `import type` from shared/mobile-api.ts, the HTTP contract.
//   - Files outside mobile/ never import from mobile/.
// Runs in `npm run lint`. node scripts/mobile-boundary.verify.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const CONTRACT = 'shared/mobile-api.ts';
const SOURCE = /\.(?:[cm]?[jt]sx?)$/;
const IMPORT = /\b(?:import|export)\s+(type\s+)?(?:[^'"`;]*?\sfrom\s*)?['"]([^'"]+)['"]|\b(?:import|require)\(\s*['"]([^'"]+)['"]\s*\)/g;

const inMobile = (path) => path === 'mobile' || path.startsWith('mobile/');

/** files: Map of repo-relative path → source text. Returns human-readable violations. */
export function boundaryViolations(files) {
  const found = [];
  for (const [file, text] of files) {
    for (const match of text.matchAll(IMPORT)) {
      const typeOnly = Boolean(match[1]);
      const specifier = match[2] ?? match[3];
      const target = specifier.startsWith('.') ? normalize(join(dirname(file), specifier)) : null;
      if (inMobile(file)) {
        if (target === null || inMobile(target)) continue;
        if (target === CONTRACT && typeOnly) continue;
        found.push(`${file}: imports ${specifier} (mobile/ may only \`import type\` ${CONTRACT} from outside mobile/)`);
      } else if ((target !== null && inMobile(target)) || /^(?:openchatcut-mobile|mobile)(?:\/|$)/.test(specifier)) {
        found.push(`${file}: imports ${specifier} (nothing outside mobile/ may import the phone app)`);
      }
    }
  }
  return found;
}

// The rule itself, on fixtures.
assert.deepEqual(boundaryViolations(new Map([
  ['mobile/app/a.tsx', "import { x } from './b.ts';\nimport React from 'react';\nimport type { MobileProject } from '../../shared/mobile-api.ts';"],
  ['src/ok.ts', "import { y } from '../shared/mobile-api.ts';\nconst m = 'mobile/x';"],
])), []);
assert.deepEqual(boundaryViolations(new Map([
  ['mobile/app/a.tsx', "import { t } from '../../src/i18n/locale';"],
  ['mobile/app/b.ts', "import { MOBILE_API_PREFIX } from '../../shared/mobile-api.ts';"],
  ['mobile/app/c.ts', "const m = await import('../../server/x.ts');"],
  ['mobile/app/d.ts', "export * from '../../shared/project-version.ts';"],
  ['src/app/e.tsx', "import { App } from '../../mobile/app/App.tsx';"],
  ['server/f.ts', "import 'openchatcut-mobile/app/api.ts';"],
])).length, 6);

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
const violations = boundaryViolations(files);
assert.deepEqual(violations, [], `mobile/ boundary broken:\n  ${violations.join('\n  ')}`);
console.log(`mobile-boundary.verify: ${files.size} files, no imports cross the mobile/ boundary`);
