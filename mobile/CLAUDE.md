# mobile/: the phone UI

A separate app for using OpenChatCut on a phone (watch a draft, comment, make small tweaks, approve). It shares no UI code with the desktop UI in `src/`. Both render with the same engine as the export, which stays in `src/` where upstream keeps it.

## Boundary

- The engine isn't a directory. `mobile/check-boundary.mjs` computes it as the import closure of the export renderer's entry, `remotion/index.ts`: `TimelineComposition` and everything it renders with, about 150 files in `src/`.
- `mobile/` imports only its own files, files in that closure, `shared/mobile-api.ts` (the HTTP contract), `node:` builtins and packages `mobile/package.json` declares. Engine logic the phone needs is reused from the closure, not copied: `trim.ts` clamps trims with `src/editor/sourceLimit.ts`, as the reducer and the MCP tool do. Use relative paths: an alias such as `@/x` or `src/x` fails the check.
- Nothing outside `mobile/` imports from it. The dev server loads it by path (`server/mobile-app-dev.ts`).
- The check scans JS/TS imports, `import.meta.glob` and CSS `@import`. It runs in root `npm test` and `npm run lint` (both through `npm test -w mobile`), and each error names the file and why.
- Don't loosen the check, and don't move upstream files to make an import pass. If you need UI logic from `src/`, rebuild it here. If you need non-UI logic, add a server route that does the work.

## Contract

- Reads go through `GET /api/mobile/v1/*` (`server/plugins/mobile-api.ts`), which returns the shapes in `shared/mobile-api.ts`.
  - `/projects` is the list, with each project's review verdict.
  - `/projects/:id` is one project with its migrated `ProjectDoc`, the sequence to play, a filmstrip URL per video source (the desktop's cached `/api/filmstrip` image, which spans the whole source), and a peaks URL per audio source (the desktop's cached `/api/waveform` JSON, `MobilePeaks`), which `api.ts` `fetchPeaks` reads.
  - `/projects/:id/thumb` is the project's poster.
  - `mobile/` never reads the store's keys.
- `mobile/app/api.ts` is the only file that calls `fetch`.
- A screen that needs data the API lacks adds a route and its type in the same PR, with a case in `server/plugins/mobile-api.test.ts`.
- Requests are same-origin, so the server's loopback and Origin checks pass with no token. Don't add CORS or ship a token to the page.
- **Edits: THE write pattern** (owner's call, 2026-12-19; built by screen 3). Every phone edit is a call of an agent MCP edit tool, and the browser never holds the MCP token:
  - The phone posts `{ calls: [{ tool, args }], updatedAt, label }` to `POST /api/mobile/v1/projects/:id/edit` (`useEdit` → `api.ts` `editProject`). `tool` and `args` are the agent tool's own name and schema (`assets/agent/openchatcut-tool-schemas.json`), minus the edit session.
  - `server/plugins/mobile-edit.ts` runs them as an MCP client of this server's own `/api/external-mcp/mcp`, over loopback with the server-side token, exactly as `occ_sync.py` does: `target_project`, `begin_edit_session` (auto approval), the calls, then `review_edit_session` (`label` becomes the history step). So phone edits get the agents' binding (the open desktop tab's live state and undo history when there is one, else the offline runtime), their ownership and stale-revision checks, and their sync-lock handling. There is no write logic of its own, and nothing else writes the store.
  - `updatedAt` is the project's as the screen loaded it. If the project was saved since (an agent push, a desktop edit), the edit is refused before anything runs, so a stale screen can't undo an edit it never saw (trim calls carry absolute lengths).
  - All calls of one request apply, or none do. A call that changes nothing (a refused ripple, a split outside the clip) fails the edit with "Nothing changed", and a failed edit's session is discarded, so it can't apply later. An unfinished draft left by another client (an agent that crashed) is left alone for it to recover, and the phone's edit is refused.
  - The response is the project's detail after the edit, which `useEdit` shows at once, so the screen never draws the old timeline.
  - Errors: 400 for a malformed request (a tool not on the list, no `updatedAt`). 404 when the project is gone. 409 when the project changed since the screen loaded it, a tool refused or failed (including "no item": the clip is gone), or another editor holds the project (an agent's open draft: the phone waits its turn and never overwrites it). A 409 carries the fresh `detail`, which `useEdit` shows along with the message, so the next try starts from what is there. 500 otherwise (the MCP server unreachable).
  - Owner edits from the phone are ordinary saved edits, so `occ_sync.py pull` sees them and `push` refuses to overwrite them without `--force`.
  - **To add an edit**: add its `MobileToolCall` variant in `shared/mobile-api.ts` and its name to `EDIT_TOOLS` in `mobile-edit.ts`, build the call in a pure `mobile/app/*.ts` with a test, and call `useEdit().run`. Write tests go against the real MCP server, as `server/plugins/mobile-edit.test.ts` does (an isolated store, never a real one).
  - Tools open to the phone so far: `set_item_timing` (trims, fades), `split_item`, `remove_item`, `edit_item` (`{ type, itemId, volume }` or `{ type, itemId, transform: { y } }` updates, or text-clip adds), `update_item_props` (plain-valued props), `edit_track` (`update`: mute and ducking role; `create`: a video track), and `edit_captions` (`display_text` only). `parseEditRequest` (`ARG_CHECKS` in `mobile-edit.ts`) refuses any other shape of those tools.
  - A tool that answers `ok: false` fails the edit like one that answers `error` (`edit_captions display_text` reports a stale word that way, and would otherwise apply the rest).
  - Writes need the store's write auth (loopback, same-origin `Origin`); reads keep the read auth.
  - Undo and redo aren't wired: the MCP undo tools work only with a desktop tab open (the offline runtime has no history), so they aren't cheap yet.
- **Review verdict**: `review-status:<projectId>` (`shared/review-status.ts`) holds `approved` or `needs-changes`, beside the comments in `review:<projectId>`. It's set with MCP `manage_review_comments` `action=set_status`. Every `manage_review_comments` result includes it, so the agent's pull reads it from its `list` call.
- **Strings** are hardcoded English for now: the boundary keeps `mobile/` out of `src/i18n`. When a second language is needed, add a table in `mobile/app/`.
- **Preview**: `app/Preview.tsx` mounts `@remotion/player` with `TimelineComposition` and the same props `remotion/Root.tsx` renders with, so the phone shows the export's frames. It plays master media. The desktop's preview proxies (`src/media/previewMedia.ts`) aren't wired here yet. It has no player controls and the same 32 shared audio tags as the desktop: Remotion's default of 5 crashes a reel with more overlapping sounds.

## Run it

- It's served at `http://127.0.0.1:5199/m/` by the live editor's dev server (`occ-dev`), with HMR. There's no second port. On a phone, open that URL in an Orca browser tab and view it from Orca's phone view.
- Edits under `mobile/` hot-reload. Edits under `server/` need `~/srv/bin/occ-dev restart`.
- To try a branch without touching the live store, run `node scripts/dev-profile.mjs --port 5198` in the worktree, which gives it an isolated profile, then open `:5198/m/`. To try edits on a real reel, stop it and give the profile a copy: `sqlite3 -readonly ~/.openchatcut/project-store-v1.sqlite3 ".backup <profile>/project-store-v1.sqlite3"` (delete the profile's `-wal` and `-shm` first), and copy that reel's media manifests from the app's `public/media/uploads/.references/` into `<profile>/media/uploads/.references/` (they point at the media in place, which the server only reads). The profile is the newest directory under `~/.openchatcut/dev-profiles/`. Don't use `npm run dev` for this: its `predev` hook needs cmake for whisper-cli. Set phone size with `orca viewport --page <id> --width 390 --height 844 --mobile`.
- Checks:
  - `npm test -w mobile` runs the boundary check, the mobile tests, and the two server tests for the phone's routes: `server/plugins/mobile-api.test.ts` (reads and the edit route) and `server/plugins/mobile-edit.test.ts` (the write path against the real MCP server, with an isolated store). Root `npm test` runs it after the root suite, and root `npm run lint` runs it first through `prelint`, so both CI steps cover it.
  - `npx tsc -b` covers `mobile/tsconfig.json`.
  - `npm run build -w mobile` makes a standalone bundle in `mobile/dist`.
  - Production and Electron don't serve `/m/` yet.
- Mobile tests, and the server tests for the phone's routes, are `*.test.ts(x)`, not the repo's `*.verify.*`, and run only through `npm test -w mobile`. The root `npm test` requires every `*.verify.*` file to be listed in `pretest`, `test:serial` or `posttest`, and upstream edits those lines often. Hooking in through `prelint` and the end of the root `test` line, which upstream rarely edits, keeps upstream merges conflict-free.

## Layout

- `main.tsx` is the entry point and imports every stylesheet.
- `app/App.tsx` switches on the route from `app/route.ts` (hash routes, like the desktop).
- `app/theme.css` holds the design tokens.
- `app/Preview.tsx` is the player. `app/usePlayback.ts` turns its events into the playhead (frame, playing) and the transport's seek, step and toggle.
- `app/timeline.ts` is the timeline as data: the sequence, lanes and clips (`lanesOf`, track aliases from the engine), lane collapsing, scale, ruler and formats. `app/Timeline.tsx` draws it with its own `Timeline.css`, plus the selected clip's trim handles (`onTrim`, `draft`); later screens reuse both.
- `app/trim.ts` is screen 3's edits as data: edge trims clamped as the editor clamps them, the tool call each clip action sends (`clipActions`), a handle drag (`dragStep`) and the edge-frame preview. V1 is magnetic: its trims and deletes ripple, so later clips and their sync-locked groups follow, as the desktop Trim tool does (fork PR #1). Other lanes edit in place, between their neighbours. A rippling in-edge trim keeps the clip's start (the frame at the new in-point becomes its first frame), so the clip settles there on release.
- `app/ClipToolbar.tsx` (with `ClipToolbar.css`) is the clip toolbar that replaces the root toolbar while a clip is selected. Later screens add their tools to it.
- `app/volume.ts` is screen 4's edits as data: a clip's level (dB over the stored 0..2 gain; a volume curve's peak) and fades, its lane's mute and ducking role, the draft the player previews (`volumePreview`), and the calls that save only what changed (`volumeCalls`). `app/VolumeSheet.tsx` (with `VolumeSheet.css`) draws it. A tool sheet is passed to `EditorView` as `sheet` and takes the timeline's and the clip toolbar's place; the screen holds its draft, so the preview plays it before ✓ saves it.
- `app/captions.ts` is screen 5's edits as data: the rows (text clips and motion graphics with a text field, found with the engine's `previewTextEditFields`, and every caption track's cues from the engine's `buildCaptionPages`), the row under the playhead, the sheet's state (`CaptionsUi`, `tapRow`), a cue's new words (`cueEdit`, the desktop's `cueTextPatch` rule as `display_text` overrides), a text clip's draft, preview and save (words, in and out through `trimTiming`, height presets, style presets), and a new text clip (`addText`). `app/CaptionsSheet.tsx` (with `CaptionsSheet.css`) draws the list and `TextEditor`.
- `app/useKeyboard.ts` fits the editor above the on-screen keyboard (the visual viewport) while one is open, and the preview shrinks.
- `app/usePeaks.ts` loads a source's waveform peaks once per URL; `timeline.ts` `waveformPath` draws them on audio clips in open lanes. Clips with fades draw their ramps.
- `app/useEdit.ts` runs edits (see Contract, Edits).
- `useProject(id)` (`app/useProjects.ts`) loads a project's detail and refetches when the tab comes back into view. A reload keeps the last data on screen, and keeps it if it fails, unless the server answers 404. Its `replace` shows an edit's response (`useEdit` calls it).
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
| 2 | Main editor (preview, transport, timeline) | Built: `EditorScreen.tsx`. Preview, timecode, ±1 frame and play, lanes under a fixed centre playhead (scroll to scrub, playback scrolls), filmstrips on video clips, waveforms on audio clips and fade ramps (screen 4), past 4 lanes non-video lanes collapse to bars, tap a clip to select it, tap elsewhere to clear. The root toolbar, with Captions only (screen 5) | Later: the root toolbar's Media, Audio, Text and Agent (screen 8 and after), Export and the resolution chip (screen 9), pinch zoom, waveforms under video clips, an audio meter in the transport while playing, a Lanes toggle, safe-zone guides, full screen. Preview proxies for heavy media. |
| 3 | Clip selected: edge trim | Built: the first screen that writes, and THE write pattern (Contract, Edits). Trim handles outside the selected clip's edges (drag either; a tap picks the active edge); while dragging, the player shows the clip's edge frame and a chip says where the edge lands. Clip toolbar: −1f and +1f nudge the active edge, To playhead, Split at the playhead, Delete (two taps: the first arms it for 3 s, since there's no undo). Ripples on V1 through sync-lock, in place elsewhere. Works offline and with a desktop tab open | Later: undo and redo (the MCP undo tools need a desktop tab), snapping, the Speed, Transform and other clip tools, long-press to reorder. A drag moves about a frame per pixel on a long reel; nudge for precision until pinch zoom lands. |
| 4 | Tool sheet: volume | Built: Volume in the clip toolbar of a clip with sound opens `VolumeSheet` over the timeline zone, and the preview plays the draft live. Reset (clip to 0 dB, no fades) · title · ✓ saves; the grabber closes without saving. Level in dB (Off to +6, clicks at 0 dB; a clip with a volume curve has the whole curve scaled, heard once saved), fade in and out (to 2 s, and each stops where the other begins, since the editor caps the pair at the clip's length; on a video clip they fade the picture too), then the lane: mute, and ducking as the lane's role (Off · Voice · Under voice, with Amount −24 to −6 dB, and a note when no lane is set to Voice). One edit: `edit_item` volume, `set_item_timing` fades, `edit_track` update | Gaps (no MCP tool or engine field): track volume (the engine has no track gain; only mute), the duck fade (ducking is a hard step), fade curve shapes, and a live preview of the level on a clip with a volume curve (saving scales the curve server-side; the phone doesn't copy that). Later (tools exist, not on the design's sheet): volume keyframes, normalise (`normalize_loudness`), dragging the fade corners on the clip. |
| 5 | Captions list | Built: Captions in the root toolbar, or Text in the clip toolbar of a text clip, opens `CaptionsSheet` over the timeline zone: one row per text clip (and motion graphic with a text field) and per caption cue, in time order, the one under the playhead highlighted. A tap picks a row and seeks to it; a second tap edits it. A cue's words are edited in place (`edit_captions display_text`, as the desktop's cue editor: the transcript is untouched). A text clip opens `TextEditor`: words, in and out (±1f, to playhead; not on V1, whose trims ripple), position (Top · Middle · Bottom heights) and style preset (Title · Small · Box, text clips only), played as a draft until ✓ (`update_item_props`, `edit_item` transform, `set_item_timing`). A line at the top adds a 2 s text clip at the playhead on the first free text lane, or on a new lane (`edit_item` adds, `edit_track` create). The editor fits above the keyboard (`useKeyboard.ts`; not yet tried on a real iPhone) | Gaps (no MCP tool): editing a cue's timing (display overrides have no timing field), the words of PNG text layers (the reels' current titles; the words are pixels, so they aren't listed), a caption track's own on/off. Later (tools exist): Style (global caption template and style: `edit_captions template/style/layout`), Split and Merge cues (`display_text forcePageBreak`), Regenerate (`manage_transcript retry_transcription`), dragging the caption block on the canvas against the safe line, scrolling the list to the current cue while playing, free text colour, size and font. An edited cue's row ends at its first word's end, but on screen the cue stays up until the next one, as on the desktop. |
| 6 | Transition picker | Not started | Transition types (engine) and a set-transition MCP edit. |
| 7 | Review mode | Not started | Comments and the verdict through MCP `manage_review_comments`. The verdict is per project for now, not per version. |
| 8 | Agent bottom sheet | Not started | Agent runs (`server/agent-runs`) and proposal apply or reject. |
| 9 | Export sheet | Not started | Export submit and status (`server/plugins/export-job-routes.ts`). |
