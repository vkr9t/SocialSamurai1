import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { handleApi } from './server/api.ts';
import { startScheduler } from './server/connect/schedule.ts';

/** Serves /api from the dev server, so `npm run dev` is the whole app. */
const api = (env: Record<string, string>): Plugin => ({
  name: 'socialsamurai-api',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      handleApi(req, res, env).then((handled) => !handled && next(), next);
    });
    // Scheduled posts, as in production; stopped when Vite restarts the server
    const stop = startScheduler(env);
    server.httpServer?.once('close', stop);
  },
});

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // '' prefix: load every variable from .env files, not just VITE_* — these stay on the server.
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env } as Record<string, string>;
  return { plugins: [react(), tailwindcss(), api(env)] };
});
