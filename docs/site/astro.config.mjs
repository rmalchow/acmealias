// @ts-check
// The documentation site (openspec docs-site, docs-users-folder design). Static output under /docs, written into
// backend/internal/docs/dist/site, which the idp binary embeds. Nothing inline: the idp serves /docs with a CSP that
// allows no script and no inline style (docs-site design.md Decision 6). The pages are read from docs/public, where
// every page is a file of its own; check.mjs holds what must hold for them.
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { defineConfig, passthroughImageService } from 'astro/config';
import { finish, readSources } from './check.mjs';
import { indexSite } from './search.mjs';

const users = fileURLToPath(new URL('../public/', import.meta.url));
const shots = fileURLToPath(new URL('./shots.json', import.meta.url));

/** @type {import('astro').AstroIntegration} */
const checked = {
  name: 'picoalias-docs',
  hooks: {
    'astro:build:done': async ({ dir, logger }) => {
      const { pages, bytes, mistakes } = await finish(fileURLToPath(dir), await readSources(users, shots));
      if (mistakes.length) {
        await rm(dir, { recursive: true }); // or the next server would have it inside
        throw new Error(`the documentation has mistakes:\n  ${mistakes.join('\n  ')}`);
      }
      logger.info(`${pages} pages, ${Math.round(bytes / 1024)} KB`);
      // After the checks: an index of a site that failed them would be an index of mistakes.
      const indexed = await indexSite(fileURLToPath(dir));
      logger.info(`search index: ${indexed} pages`);
    },
  },
};

export default defineConfig({
  base: '/docs',
  outDir: '../../backend/internal/docs/dist/site',
  build: { format: 'directory', inlineStylesheets: 'never' },
  // Colours in code would be styles of their own.
  markdown: { syntaxHighlight: false },
  // Pictures are stored in their final size; no image service is needed, and the pages' own are not converted.
  image: { service: passthroughImageService() },
  integrations: [checked],
  devToolbar: { enabled: false },
  vite: {
    // A small picture inlined as a data: address would be blocked by the policy (img-src 'self').
    build: { assetsInlineLimit: 0 },
    // astro dev runs behind Traefik, which routes /docs (and Vite's own paths) to it: the HMR socket must live under
    // /docs too. The pages and their pictures live outside the project (../public): dev serves them from there only.
    server: { ws: { path: '/docs/__hmr' }, fs: { allow: ['.', '../public'] } },
  },
});
