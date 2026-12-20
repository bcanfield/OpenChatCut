# OpenChatCut: clonkwork fork

Our fork of [0xsline/OpenChatCut](https://github.com/0xsline/OpenChatCut) (AGPL-3.0), used as clonkwork's shared reel timeline. Their docs are the reference: README "Run from source", "Development and Verification", "Contributing" and "Architecture"; `config/README.md` for where config lives; `.github/workflows/ci.yml` for what CI runs.

## Never upstream

- Never push to, or open a PR or issue on, `0xsline/OpenChatCut`. The `upstream` remote's push URL is `DISABLE`.
- `gh` in a fork defaults to the parent repo, so always pass `--repo bcanfield/OpenChatCut --base clonk/main` to `gh pr create`.

## Branches

- Don't move or rename upstream files. Fork features go in new files or directories, and boundaries are enforced by checks, so upstream merges stay conflict-free. In the 2026-12-19 audit of PR #4, moving the engine out of `src/` turned a one-day upstream merge from 0 conflicts into 13.
- `clonk/main` is what we build and run: an upstream release tag plus our commits. Fork `main` mirrors upstream and gets no commits.
- Features go on `clonk/<feature>` off `clonk/main`, and merge back by PR on our fork with base `clonk/main` (stack a dependent feature on its parent branch, then retarget it after the parent merges).
- Do feature work in a worktree (`git worktree add ../OpenChatCut-wt/<feature> -b clonk/<feature> clonk/main`, then `npm ci` there), never by switching branches in `~/Code/OpenChatCut`: the running editor serves that working tree live. After a merge, `git pull` on `clonk/main` there, then `occ-dev restart`.
- Sync from upstream by release tag, not upstream `main` (it moves by thousands of lines a day): `git fetch upstream --tags`, then on a branch `git merge vX.Y.Z`, then run the checks below and `npm ci`. An upstream fix we need sooner is `git cherry-pick -x <sha>` (bb8c0243, the Vite restart-loop fix, is already in).

## Phone UI

- `mobile/` is a separate phone app served at `/m/`. It shares the render engine with the desktop but no UI code, and lint enforces both directions. Read `mobile/CLAUDE.md` before touching it.

## Build and run

- Node is pinned by `.nvmrc` (24.22.1, installed with nvm; the box default stays 24.13.0): `source ~/.nvm/nvm.sh && nvm use`, then `npm ci`.
- Run with `~/srv/bin/occ-dev start|stop|status`: `npm run dev:shared` (Vite dev server, editor and MCP on `127.0.0.1:5199`), detached, log in `~/srv/log/occ-dev.log`. Quit the dmg app first; both use port 5199 and the same store.
- `dev:shared`, not `dev`: `dev` isolates each checkout under `~/.openchatcut/dev-profiles/` and would not see our projects. `.env.local` (gitignored) sets `MEDIA_DIR` to the dmg app's `~/Library/Application Support/OpenChatCut/public/media/uploads`, plus the app's `AGENT_IMPORT_ROOTS`.
- A worktree that runs its own server would share the real store, so test risky changes with `npm run dev` (isolated profile) instead.
- Server-side edits (`server/`, `vite.config.ts`) need `occ-dev restart`; `src/` hot-reloads.

## Before committing

Run what CI runs, on Node from `.nvmrc`:

- `npm run lint`: oxlint. The baseline is 0 errors and 207 warnings; add no new ones.
- `npx tsc -b`: the typecheck `npm run build` starts with.
- `TEST_CONCURRENCY=2 npm test` (pretest and posttest hooks included; about 12 min). It is heavy, so keep concurrency at 2 on this 16 GB Mac and don't run it beside a render. Baseline: 210 of 211 segments pass. `shared/media-dependencies.verify.mjs` fails here because the onnxruntime-node 1.24.3 nested under `@huggingface/transformers` ships no darwin-x64 binary. Because it fails, npm skips posttest, so run `npm run posttest` on its own afterwards (it passes).
- There is no formatter in the repo (no prettier or biome); match the surrounding style.
- For changes to the agent, timeline, preview or export paths, also run `npm run build` and `npm run verify:agent-skill`.
- Adding or changing an agent or MCP tool schema: run `npm run generate:server-tool-catalog` and commit `assets/agent/openchatcut-tool-schemas.json`. A new `*.verify.*` file must be named in a `package.json` script (`scripts/verify-registration.verify.mjs`), and new UI strings go through `src/i18n` (`npm run verify:i18n`).
- Their rule: add an executable check for any non-trivial logic.
- To live-check an edit, use a scratch project and soft-delete it afterwards, never a reel's project. Tools such as `manage_link_group` and `delete_project` are exposed only to a browser-bound MCP session, so open that project in a browser tab first.
