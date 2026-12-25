import react from '@vitejs/plugin-react';
import { existsSync } from 'node:fs';
import { rename } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { adminAliases } from './vite.alias.ts';
import { keresFavicon, keresLogo } from './vite.keresIcon.ts';

const webDirectory = path.dirname(fileURLToPath(import.meta.url));

/**
 * The entry point is called `landing.html` so it can live alongside the panel's
 * `index.html` and the showcase's `showcase.html`; the server looks for `index.html` in
 * the output directory, as in any SPA. Renaming on emit is simpler than a dedicated root.
 */
function emitAsIndexHtml(): Plugin {
  return {
    name: 'keres-landing-index',
    async closeBundle() {
      const outDir = path.resolve(webDirectory, 'dist-landing');
      const source = path.join(outDir, 'landing.html');
      if (existsSync(source)) {
        await rename(source, path.join(outDir, 'index.html'));
      }
    },
  };
}

/**
 * This project's third build: the landing page a Keres API serves at its own root, picked
 * with `--mode landing` (`vite.config.ts`). It carries the code that used to live in the
 * standalone `apps/site` project; there is no GitHub Pages variant any more (the Pages
 * root only redirects here - see `.github/workflows/pages.yml`).
 *
 * `base: '/_landing/'` with the *page* at `/` mirrors how the API mounts the showcase
 * under `/_showcase/`: mounting the static files directly at `/` would shadow the API
 * routes (see apps/api/src/web/webRoutes.ts).
 *
 * `VITE_SITE_VARIANT` is a `define`, not a shell env var, so the build needs no shell
 * features (`VAR=value vite build` does not work in PowerShell/cmd).
 */
export const landingConfig = defineConfig(({ command }) => ({
  resolve: { alias: adminAliases },
  plugins: [react(), emitAsIndexHtml(), keresFavicon(), keresLogo()],
  define: {
    'import.meta.env.VITE_SITE_VARIANT': JSON.stringify('landing'),
  },
  base: command === 'build' ? '/_landing/' : '/',
  // The landing's own screenshots; keeping them out of the default public dir keeps them
  // out of the panel and showcase bundles.
  publicDir: 'site-public',
  build: {
    outDir: 'dist-landing',
    emptyOutDir: true,
    rollupOptions: {
      input: path.resolve(webDirectory, 'landing.html'),
    },
  },
  server: {
    port: 5176,
    proxy: {
      // The tiers section and the contact form talk to the API they are served by.
      '/api': {
        target: process.env.VITE_API_PROXY_TARGET || 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
}));
