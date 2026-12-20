// The phone app's own Vite config. In development the main dev server mounts
// this at /m/ (server/mobile-app-dev.ts), so the phone UI shares the editor's
// origin and the server API needs no CORS or token. `npm run build -w mobile`
// bundles it on its own into mobile/dist.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, searchForWorkspaceRoot } from 'vite';

const root = fileURLToPath(new URL('.', import.meta.url));
const nodeModules = fileURLToPath(new URL('../node_modules', import.meta.url));

export default defineConfig({
  root,
  base: '/m/',
  cacheDir: `${nodeModules}/.vite-mobile`,
  plugins: [react()],
  server: {
    // Worktrees may symlink node_modules to the primary checkout.
    fs: { allow: [searchForWorkspaceRoot(root), realpathSync(nodeModules)] },
  },
  build: { outDir: 'dist', emptyOutDir: true },
});
