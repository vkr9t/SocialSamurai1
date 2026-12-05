/**
 * On Vercel, after `vite build`: writes .vercel/output (Build Output API v3) so the site is served as static
 * files and /api runs as one Node function — the same handleApi as `npm run dev` and `npm start`.
 * Does nothing outside Vercel (or set VERCEL=1 to try it locally).
 */
import { cpSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'vite';

if (process.env.VERCEL !== '1') process.exit(0);

const out = '.vercel/output';
const fn = join(out, 'functions', 'api.func');
rmSync(out, { recursive: true, force: true });

// The site
cpSync('dist', join(out, 'static'), { recursive: true });

// The API, bundled with its dependencies into one function
await build({
  configFile: false,
  publicDir: false,
  logLevel: 'warn',
  ssr: { noExternal: true, target: 'node' },
  build: {
    ssr: 'server/vercel.ts',
    outDir: fn,
    emptyOutDir: true,
    target: 'node22',
    minify: false,
    rollupOptions: { output: { format: 'es', entryFileNames: 'index.mjs', chunkFileNames: '[name]-[hash].mjs' } },
  },
});
writeFileSync(join(fn, 'package.json'), JSON.stringify({ type: 'module' }));
writeFileSync(
  join(fn, '.vc-config.json'),
  JSON.stringify({ runtime: 'nodejs22.x', handler: 'index.mjs', launcherType: 'Nodejs', shouldAddHelpers: false, maxDuration: 60 }, null, 2)
);

writeFileSync(
  join(out, 'config.json'),
  JSON.stringify(
    {
      version: 3,
      routes: [
        { src: '^/assets/(.*)$', headers: { 'Cache-Control': 'public, max-age=31536000, immutable' }, continue: true },
        // The path rides along as __path, so the function sees the real route whatever URL it's handed
        { src: '^/api(/.*)?$', dest: '/api?__path=$1' },
        { handle: 'filesystem' },
        { src: '^/(.*)$', dest: '/index.html' },
      ],
    },
    null,
    2
  )
);
console.log('[vercel] Wrote .vercel/output: static site + /api function');
