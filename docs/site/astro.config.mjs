// @ts-check
// The website of docs/public, served by picogit at /docs/ (openspec change user-docs). It is written to where the
// server embeds it. The pages hold no script and no style of their own, because picogit forbids both there.
import { execFileSync } from 'node:child_process';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, passthroughImageService } from 'astro/config';
import { finish, readSources } from './check.mjs';

const users = fileURLToPath(new URL('../public/', import.meta.url));
// The kit's colours and the console's font come from the console's own packages, so the website has no second version
// of them: `npm ci` in frontend/ comes before a build.
const packages = process.env.PICOGIT_CONSOLE_PACKAGES ?? fileURLToPath(new URL('../../frontend/node_modules/', import.meta.url));
const shots = fileURLToPath(new URL('./shots.json', import.meta.url));

/** @type {import('astro').AstroIntegration} */
const checked = {
  name: 'picogit-docs',
  hooks: {
    'astro:build:done': async ({ dir, logger }) => {
      const { pages, bytes, mistakes } = await finish(fileURLToPath(dir), await readSources(users, shots));
      if (mistakes.length) {
        await rm(dir, { recursive: true }); // or the next server would have it inside
        throw new Error(`the documentation has mistakes:\n  ${mistakes.join('\n  ')}`);
      }
      // Pagefind indexes the pages as they are built: its files come after the check, which does not look at them.
      execFileSync(fileURLToPath(new URL('./node_modules/.bin/pagefind', import.meta.url)), ['--site', fileURLToPath(dir), '--quiet'], { stdio: 'inherit' });
      logger.info(`${pages} pages, ${Math.round(bytes / 1024)} KB, search index`);
    },
  },
};

export default defineConfig({
  base: '/docs',
  outDir: process.env.PICOGIT_DOCS_OUT ?? '../../backend/internal/docs/dist/site',
  build: { format: 'directory', inlineStylesheets: 'never' },
  // Colours in code would be styles of their own.
  markdown: { syntaxHighlight: false },
  image: { service: passthroughImageService() },
  integrations: [checked],
  devToolbar: { enabled: false },
  vite: {
    build: { assetsInlineLimit: 0 },
    resolve: { alias: { '@pico': join(packages, '@pico'), '@fontsource-variable': join(packages, '@fontsource-variable') } },
    server: { fs: { allow: ['.', '../public', packages] } },
  },
});
