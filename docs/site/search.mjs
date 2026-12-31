// The search index of the documentation (openspec docs-search, design: indexing). After the pages are built and
// checked, Pagefind reads each page and writes its index into dist/site/pagefind, so the site is searchable without
// a server. The 404 page is left out: it is not a page of the documentation.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { close, createIndex } from 'pagefind';

/**
 * The HTML pages of a built site, as paths relative to it with forward slashes (`passkeys/index.html`), without
 * the not-found page at the top.
 * @param {string} dir the built site
 * @param {string} [rel] the folder inside it, '' for the top
 * @returns {Promise<string[]>}
 */
async function htmlPages(dir, rel = '') {
  const found = [];
  for (const entry of await readdir(join(dir, rel), { withFileTypes: true })) {
    const path = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      found.push(...(await htmlPages(dir, path)));
    } else if (entry.name.endsWith('.html') && path !== '404.html') {
      found.push(path);
    }
  }
  return found.sort();
}

/**
 * Write the search index of the built site into `<dir>/pagefind`. Throws, naming the errors, when Pagefind reports
 * any; the build fails, as it does for a failed check.
 * @param {string} dir the built site
 * @returns {Promise<number>} the number of pages indexed
 */
export async function indexSite(dir) {
  const pages = await htmlPages(dir);
  const errors = [];
  const created = await createIndex();
  if (!created.index) {
    throw new Error(`the search index failed:\n  ${created.errors.join('\n  ')}`);
  }
  const index = created.index;
  try {
    for (const page of pages) {
      const content = await readFile(join(dir, page), 'utf8');
      // A page's address is its folder under /docs/: passkeys/index.html is /docs/passkeys/.
      const url = `/docs/${page.replace(/index\.html$/, '')}`;
      const added = await index.addHTMLFile({ sourcePath: page, url, content });
      errors.push(...added.errors);
    }
    const written = await index.writeFiles({ outputPath: join(dir, 'pagefind') });
    errors.push(...written.errors);
  } finally {
    await close();
  }
  if (errors.length) {
    throw new Error(`the search index failed:\n  ${errors.join('\n  ')}`);
  }
  return pages.length;
}
