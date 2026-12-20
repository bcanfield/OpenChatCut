# composition/: the rendering engine

`TimelineComposition` and everything it renders with: the project types, sequence graph, media and graphic layers, GL effects and transitions, captions and fonts. The desktop preview (`src/`), the phone preview (`mobile/`) and the export renderer (`remotion/`) all import it, so all three show the same frames.

- It was moved out of `src/` unchanged: `composition/X` was `src/X`, and the tree below matches.
- It imports only `composition/`, `shared/` and npm packages, never `src/`, `mobile/`, `server/` or `desktop/`. `scripts/mobile-boundary.verify.mjs` enforces this in `npm run lint` and `npm test`. Anything with UI state, i18n or app wiring stays in `src/` and passes data in through props.
- After syncing an upstream tag, upstream files still import these modules at their old `src/` paths. Run `node scripts/fix-composition-imports.mjs` to rewrite them, then `npx tsc -b`. Upstream edits to moved files merge through git's rename detection.
- A new upstream module that the composition starts importing must move here too, to the same relative path. The boundary check names it.
- Shader sources are in `composition/gl`: `node scripts/sync-shader-sources.mjs` regenerates their `.frag.ts` twins.
