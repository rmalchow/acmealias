// @ts-check
// The website of docs/public, served by picoalias at /docs/ (backend/internal/docs). It is written to where the server
// embeds it. The pages hold no script and no style of their own, because the server forbids both there.
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, passthroughImageService } from 'astro/config';

// A link to another guide is written as its file name, `installation.md#upgrades`, and leads to /docs/installation/#upgrades.
// The overview, README.md, is /docs/. Other links, and links within a page, are left as they are.
async function relinkIn(folder) {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) await relinkIn(path);
    else if (entry.name.endsWith('.html')) {
      const html = await readFile(path, 'utf8');
      const out = html.replace(/(<a\s[^>]*?href=")([A-Za-z0-9-]+)\.md(#[^"]*)?"/g, (_, before, id, place = '') =>
        `${before}${id === 'README' ? '/docs/' : `/docs/${id}/`}${place}"`);
      if (out !== html) await writeFile(path, out);
    }
  }
}

/** @type {import('astro').AstroIntegration} */
const relink = {
  name: 'picoalias-docs',
  hooks: {
    'astro:build:done': async ({ dir }) => relinkIn(fileURLToPath(dir)),
  },
};

export default defineConfig({
  base: '/docs',
  outDir: '../../backend/internal/docs/dist/site',
  build: { format: 'directory', inlineStylesheets: 'never' },
  // Colours in code would be styles of their own.
  markdown: { syntaxHighlight: false },
  image: { service: passthroughImageService() },
  integrations: [relink],
  devToolbar: { enabled: false },
  vite: {
    build: { assetsInlineLimit: 0 },
  },
});
