// Dev server only: serves the phone app (mobile/) at /m/ from a second Vite
// instance in middleware mode, sharing this server's port and HMR socket.
// Same origin as the editor, so the server API's loopback + Origin checks pass
// with no token. mobile/ is loaded by path, never imported: it is its own
// package with its own vite.config.ts.
import { resolve } from 'node:path';
import { createServer, type Plugin, type ViteDevServer } from 'vite';

export const MOBILE_BASE = '/m/';

export function mobileAppDevPlugin(root = resolve(process.cwd(), 'mobile')): Plugin {
  return {
    name: 'openchatcut-mobile-app',
    apply: 'serve',
    async configureServer(server) {
      let mobile: ViteDevServer | undefined;
      try {
        mobile = await createServer({
          configFile: resolve(root, 'vite.config.ts'),
          clearScreen: false,
          server: { middlewareMode: true, ws: { server: server.httpServer ?? undefined } },
        });
        server.httpServer?.once('close', () => { void mobile?.close(); });
      } catch (error) {
        // A broken phone app must never take the desktop editor down with it.
        server.config.logger.error(`[mobile] /m/ is unavailable: ${error instanceof Error ? error.message : String(error)}`);
      }
      server.middlewares.use((req, res, next) => {
        const url = req.url ?? '';
        if (url === '/m' || url.startsWith('/m?')) {
          res.statusCode = 302;
          res.setHeader('Location', `/m/${url.slice(2)}`);
          res.end();
          return;
        }
        if (!url.startsWith(MOBILE_BASE)) {
          next();
          return;
        }
        if (!mobile) {
          res.statusCode = 503;
          res.end('The phone app failed to start; see the server log.');
          return;
        }
        mobile.middlewares(req, res, next);
      });
    },
  };
}
