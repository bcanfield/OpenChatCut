# mobile/: the phone UI

A separate app for using OpenChatCut on a phone (watch a draft, comment, make small tweaks, approve). It shares no UI code with the desktop UI in `src/`. Both render with the same engine as the export, which stays in `src/` where upstream keeps it.

## Boundary

- The engine isn't a directory. `mobile/check-boundary.mjs` computes it as the import closure of the export renderer's entry, `remotion/index.ts`: `TimelineComposition` and everything it renders with, about 150 files in `src/`.
- `mobile/` imports only its own files, files in that closure, `shared/mobile-api.ts` (the HTTP contract), `node:` builtins and packages `mobile/package.json` declares. Use relative paths: an alias such as `@/x` or `src/x` fails the check.
- Nothing outside `mobile/` imports from it. The dev server loads it by path (`server/mobile-app-dev.ts`).
- The check scans JS/TS imports, `import.meta.glob` and CSS `@import`. It runs in root `npm test` and `npm run lint` (both through `npm test -w mobile`), and each error names the file and why.
- Don't loosen the check, and don't move upstream files to make an import pass. If you need UI logic from `src/`, rebuild it here. If you need non-UI logic, add a server route that does the work.

## Contract

- Reads go through `GET /api/mobile/v1/*` (`server/plugins/mobile-api.ts`), which returns the shapes in `shared/mobile-api.ts`.
  - `/projects` is the list, with each project's review verdict.
  - `/projects/:id` is one project with its migrated `ProjectDoc`, the sequence to play, and a filmstrip URL per video source (the desktop's cached `/api/filmstrip` image, which spans the whole source).
  - `/projects/:id/thumb` is the project's poster.
  - `mobile/` never reads the store's keys.
- `mobile/app/api.ts` is the only file that calls `fetch`.
- A screen that needs data the API lacks adds a route and its type in the same PR, with a case in `server/plugins/mobile-api.test.ts`.
- Requests are same-origin, so the server's loopback and Origin checks pass with no token. Don't add CORS or ship a token to the page.
- **Edits** (owner's call, 2026-12-19): every phone edit goes through the MCP tools agents use (`/api/external-mcp/mcp`; offline sessions edit with no desktop tab open). There is no mobile-only write path: don't add write routes to `mobile-api.ts` or write the store. The first screen that edits adds a small MCP client in `mobile/app/`. Same-origin pages get the MCP token from the editor bootstrap (`server/plugins/external-agent.ts`).
- **Review verdict**: `review-status:<projectId>` (`shared/review-status.ts`) holds `approved` or `needs-changes`, beside the comments in `review:<projectId>`. It's set with MCP `manage_review_comments` `action=set_status`. Every `manage_review_comments` result includes it, so the agent's pull reads it from its `list` call.
- **Strings** are hardcoded English for now: the boundary keeps `mobile/` out of `src/i18n`. When a second language is needed, add a table in `mobile/app/`.
- **Preview**: `app/Preview.tsx` mounts `@remotion/player` with `TimelineComposition` and the same props `remotion/Root.tsx` renders with, so the phone shows the export's frames. It plays master media. The desktop's preview proxies (`src/media/previewMedia.ts`) aren't wired here yet. It has no player controls and the same 32 shared audio tags as the desktop: Remotion's default of 5 crashes a reel with more overlapping sounds.

## Run it

- It's served at `http://127.0.0.1:5199/m/` by the live editor's dev server (`occ-dev`), with HMR. There's no second port. On a phone, open that URL in an Orca browser tab and view it from Orca's phone view.
- Edits under `mobile/` hot-reload. Edits under `server/` need `~/srv/bin/occ-dev restart`.
- To try a branch without touching the live store, run `node scripts/dev-profile.mjs --port 5198` in the worktree, which gives it an isolated profile, then open `:5198/m/`. Don't use `npm run dev` for this: its `predev` hook needs cmake for whisper-cli. Set phone size with `orca viewport --page <id> --width 390 --height 844 --mobile`.
- Checks:
  - `npm test -w mobile` runs the boundary check, the mobile tests and `server/plugins/mobile-api.test.ts`. Root `npm test` runs it after the root suite, and root `npm run lint` runs it first through `prelint`, so both CI steps cover it.
  - `npx tsc -b` covers `mobile/tsconfig.json`.
  - `npm run build -w mobile` makes a standalone bundle in `mobile/dist`.
  - Production and Electron don't serve `/m/` yet.
- Mobile tests are `*.test.ts(x)`, not the repo's `*.verify.*`. The root `npm test` requires every `*.verify.*` file to be listed in `pretest`, `test:serial` or `posttest`, and upstream edits those lines often. Hooking in through `prelint` and the end of the root `test` line, which upstream rarely edits, keeps upstream merges conflict-free.

## Layout

- `main.tsx` is the entry point and imports every stylesheet.
- `app/App.tsx` switches on the route from `app/route.ts` (hash routes, like the desktop).
- `app/theme.css` holds the design tokens.
- `app/Preview.tsx` is the player. `app/usePlayback.ts` turns its events into the playhead (frame, playing) and the transport's seek, step and toggle.
- `app/timeline.ts` is the timeline as data: the sequence, lanes and clips (`lanesOf`, track aliases from the engine), lane collapsing, scale, ruler and formats. `app/Timeline.tsx` draws it with its own `Timeline.css`; later screens reuse both.
- `useProject(id)` (`app/useProjects.ts`) loads a project's detail and refetches when the tab comes back into view. A screen that edits through MCP calls its `reload` afterwards. A reload keeps the last data on screen, and keeps it if it fails, unless the server answers 404.
- Each screen is `app/screens/<Name>Screen.tsx` with its own `.css` file and a `.test.tsx`. A test renders the screen's pure view with `renderToStaticMarkup` and fixture data. Add it to the `test` script in `mobile/package.json`.
- Screens never import `.css` themselves, because node verifies can't load it.

## Design sources

These are in Orca chat scratch (`~/Library/Application Support/orca/chat-scratch/8df4c8e775e90349de0bdb944a157a28/`):

- `occ-mobile-design-3f9a.html`: the mockups for screens 1 to 9, the layout grid, type scale, colours and gesture map.
- `ref-s<N>-*.jpg`: reference screenshots for each screen.
- `2026-12-19-mobile-editor-design-research.md`: the patterns to copy and why.
- `2026-12-19-occ-feature-inventory.md`: what the desktop has and where its code lives.

The scratch dir isn't permanent. If it's gone, ask the owner.

## Screens

One screen per PR, on a branch `clonk/mobile-<screen>` off `clonk/main`. Each PR includes its server route, its test, a phone-width check, and a status update in this table.

| # | Screen | Status | Needs from the server |
|---|---|---|---|
| 1 | Home: project list | Built: list, search, review chip, open | Later: version label. New, ⋯ rename, duplicate and delete go through MCP. Posters exist only for projects the desktop dashboard has rendered. |
| 2 | Main editor (preview, transport, timeline) | Built: `EditorScreen.tsx`. Preview, timecode, ±1 frame and play, lanes under a fixed centre playhead (scroll to scrub, playback scrolls), filmstrips on video clips, past 4 lanes non-video lanes collapse to bars, tap a clip to select it (clip bar), tap elsewhere to clear | Later: the root toolbar (Media, Audio, Text, Captions, Agent: screens 4, 5, 8 and after), Export and the resolution chip (screen 9), pinch zoom, waveforms, a Lanes toggle, safe-zone guides, full screen, undo and redo (through MCP). Preview proxies for heavy media. |
| 3 | Clip selected: edge trim | Not started | Trim, split and nudge through MCP edit tools. The edge frame from the player. Builds on screen 2's selection (`selectedId`, `findClip`) and replaces its clip bar with the clip toolbar. |
| 4 | Tool sheet: volume | Not started | Volume, fade and duck through MCP. |
| 5 | Captions list | Not started | Caption cues read. Text edits (text is baked into PNGs today). |
| 6 | Transition picker | Not started | Transition types (engine) and a set-transition MCP edit. |
| 7 | Review mode | Not started | Comments and the verdict through MCP `manage_review_comments`. The verdict is per project for now, not per version. |
| 8 | Agent bottom sheet | Not started | Agent runs (`server/agent-runs`) and proposal apply or reject. |
| 9 | Export sheet | Not started | Export submit and status (`server/plugins/export-job-routes.ts`). |
