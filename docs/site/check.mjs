// What must hold for the documentation, and the last changes to the built pages (docs-users-folder design, decisions 1, 5
// and 8). Every mistake is named, not only the first.
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

export const MOST_BYTES = 3 * 1024 * 1024;

/**
 * The menu, from README.md: each heading of the second level is a group, each entry of a list below it a page.
 * @param {string} readme
 */
export function menuOf(readme) {
  /** @type {{ title: string, pages: { id: string, title: string }[] }[]} */
  const groups = [];
  for (const line of readme.split('\n')) {
    const group = line.match(/^## (.+)$/);
    const page = line.match(/^- \[([^\]]+)\]\(([^)#/]+)\.md\)/);
    if (group) groups.push({ title: group[1].trim(), pages: [] });
    else if (page && groups.length) groups.at(-1).pages.push({ id: page[2], title: page[1] });
  }
  return groups.filter((group) => group.pages.length);
}

/**
 * The files of docs/public, the pictures in its images folder and the list of pictures (shots.json).
 * @param {string} users
 * @param {string} shots
 */
export async function readSources(users, shots) {
  /** @type {Map<string, string>} */
  const files = new Map();
  /** @type {Map<string, Buffer>} */
  const pictures = new Map();
  const links = [];
  for (const entry of await readdir(users, { withFileTypes: true, recursive: true })) {
    const path = join(entry.parentPath, entry.name);
    const name = relative(users, path).split(sep).join('/');
    // It could bring any file of the computer into the website.
    if (entry.isSymbolicLink()) links.push(name);
    else if (entry.isFile() && /^[^/]+\.md$/.test(name)) files.set(name, await readFile(path, 'utf8'));
    else if (entry.isFile() && /^images\/[^./][^/]*$/.test(name)) pictures.set(name.slice('images/'.length), await readFile(path));
  }
  return { files, pictures, links, shots: JSON.parse(await readFile(shots, 'utf8')) };
}

/** Without what stands in code, where every sign may stand. */
const prose = (text) => text.replace(/^(\s*)(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\s*\2[^\n]*$/gm, '').replace(/(`+)[^`][\s\S]*?\1/g, '');

/** @param {Awaited<ReturnType<typeof readSources>>} sources */
export function checkSources({ files, pictures, shots, links = [] }) {
  const mistakes = links.map((name) => `${name}: a symbolic link`);
  const used = new Set();
  const listed = menuOf(files.get('README.md') ?? '').flatMap((group) => group.pages.map((page) => `${page.id}.md`));
  if (!files.has('README.md')) mistakes.push('README.md: the menu is missing');
  for (const [name, text] of files) {
    if (!/^(README|[a-z0-9][a-z0-9-]*)\.md$/.test(name)) mistakes.push(`${name}: a name has only a-z, 0-9 and -`);
    if (text.startsWith('---')) mistakes.push(`${name}: front matter; remove the block between the --- lines, the first line is the title, "# …"`);
    else if (!text.startsWith('# ')) mistakes.push(`${name}: the first line must be the title, "# …"`);
    const html = prose(text).match(/<(?!https?:\/\/)[a-z!/][^>]*>/i);
    if (html) mistakes.push(`${name}: HTML, ${html[0]}`);
    for (const [, alt, target] of prose(text).matchAll(/!\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g)) {
      if (!alt.trim()) mistakes.push(`${name}: the picture ${target} has no description`);
      const picture = target.match(/^images\/([^/]+)$/)?.[1];
      if (!picture || !pictures.has(picture)) mistakes.push(`${name}: there is no picture ${target}`);
      else used.add(picture);
    }
  }
  for (const name of listed) if (!files.has(name)) mistakes.push(`README.md: there is no page ${name}`);
  for (const name of new Set(listed)) if (listed.filter((one) => one === name).length > 1) mistakes.push(`README.md: ${name} is there twice`);
  for (const name of files.keys()) if (name !== 'README.md' && !listed.includes(name)) mistakes.push(`${name}: it is not in the menu of README.md`);
  for (const name of pictures.keys()) {
    if (!used.has(name)) mistakes.push(`images/${name}: no page shows it`);
    if (!shots.some((shot) => shot.file === name)) mistakes.push(`images/${name}: not in shots.json`);
  }
  for (const shot of shots) {
    if (!pictures.has(shot.file)) mistakes.push(`shots.json: there is no picture ${shot.file}`);
    if (!String(shot.shows ?? '').trim()) mistakes.push(`shots.json: ${shot.file} says nothing of what it shows`);
  }
  return mistakes;
}

// What Markdown makes, and finishPage of it: the elements of a page's text with their attributes.
const ELEMENTS = {
  a: ['href', 'class'], blockquote: [], br: [], code: ['class'], del: [], em: [], h1: ['id'], h2: ['id'], h3: ['id'], h4: ['id'], h5: ['id'], h6: ['id'], hr: [],
  img: ['src', 'alt', 'title', 'width', 'height', 'loading', 'decoding'], input: ['type', 'checked', 'disabled'], li: ['class'], ol: ['start'], p: [], pre: [], strong: [], table: [], tbody: [],
  td: ['class'], th: ['class'], thead: [], tr: [], ul: ['class'],
};

/**
 * What a page's text holds besides that. Whatever does not read as one of these elements, whole and with its values in
 * double quotes, is a mistake, however it came in.
 * @param {string} html a whole page
 * @param {Set<string>} own the addresses of the pictures of docs/public/images in the website
 */
export function checkPage(html, own) {
  const parts = html.split(/<main\b[^>]*>|<\/main\s*>/i);
  if (parts.length !== 3) return ['the text does not stand in one <main>'];
  const mistakes = [];
  for (const [i, part] of parts[1].split('<').entries()) {
    if (i === 0) continue;
    const [, end, name, given] = part.match(/^(\/?)([a-z][a-z0-9]*)((?:\s+[a-z-]+(?:="[^"]*")?)*)\s*\/?>/) ?? [];
    const allowed = Object.hasOwn(ELEMENTS, name) ? ELEMENTS[name] : undefined;
    const attributes = [...(given ?? '').matchAll(/([a-z-]+)(?:="([^"]*)")?/g)].map(([, key, value = '']) => [key, value]);
    if (!allowed || (end && given) || attributes.some(([key]) => !allowed.includes(key))) mistakes.push(`not from Markdown: <${part.slice(0, 60).trim()}`);
    else if (name === 'img' && !own.has(attributes.find(([key]) => key === 'src')?.[1] ?? '')) mistakes.push(`a picture that is not in docs/public/images: <${part.slice(0, 100).trim()}`);
  }
  return mistakes;
}

const addressOf = (file) => (file === 'README.md' ? '/docs/' : `/docs/${file.slice(0, -3)}/`);

/**
 * The name a picture has in the built website, without the content hash Astro puts in front of its extension:
 * `/docs/_astro/overview-idp.Ab12Cd34.webp` is `overview-idp`. Null for any other address.
 * @param {string} src
 */
export function pictureName(src) {
  const file = src.split('/').pop() ?? '';
  return file.match(/^(.+)\.[A-Za-z0-9_-]{6,}\.webp$/)?.[1] ?? null;
}

/**
 * Changes one page as the build made it: links to files become addresses, a picture becomes a link to itself, the
 * alignment of a table a class, and a drawing gets the class that turns it over in dark mode.
 * @param {string} html
 * @param {Set<string>} [drawn] the names of the drawings, without .webp
 */
export function finishPage(html, drawn = new Set()) {
  return html
    .replace(/(<a\s[^>]*?href=")([^":/#]+\.md)(#[^"]*)?"/g, (_, before, file, place = '') => `${before}${addressOf(file)}${place}"`)
    .replace(/ style="text-align:\s*(left|center|right);?"/g, ' class="align-$1"')
    .replace(/<img\s[^>]*?src="([^"]+)"[^>]*>/g, (picture, src) => {
      const drawing = drawn.has(pictureName(src) ?? '') ? ' drawing' : '';
      return `<a class="picture${drawing}" href="${src}">${picture}</a>`;
    });
}

/**
 * @param {string} dir where the build wrote the pages
 * @param {Awaited<ReturnType<typeof readSources>>} sources
 */
export async function finish(dir, sources) {
  const mistakes = checkSources(sources);
  const drawn = new Set(sources.shots.filter((shot) => shot.drawn).map((shot) => shot.file.replace(/\.webp$/, '')));
  /** @type {Map<string, string>} */
  const pages = new Map();
  const files = [];
  // By content, because a file from elsewhere can have the same name.
  const known = [...sources.pictures.values()];
  const own = new Set();
  const shown = new Set();
  for (const name of await readdir(dir, { recursive: true })) {
    const path = join(dir, name);
    const about = await stat(path);
    if (!about.isFile()) continue;
    const address = '/docs/' + name.split(sep).join('/');
    if (name.endsWith('.html')) {
      const html = finishPage(await readFile(path, 'utf8'), drawn);
      await writeFile(path, html);
      pages.set(address.replace(/index\.html$/, ''), html);
      for (const [, src] of html.matchAll(/<img\s[^>]*?src="([^"]+)"/g)) if (drawn.has(pictureName(src) ?? '')) shown.add(pictureName(src));
    }
    if (known.some((picture) => picture.length === about.size) && address.startsWith('/docs/_astro/')) {
      const built = await readFile(path);
      if (known.some((picture) => picture.equals(built))) own.add(address);
    }
    files.push({ address, bytes: (await stat(path)).size });
  }
  for (const name of drawn) if (!shown.has(name)) mistakes.push(`images/${name}.webp: a drawing that no built page shows under its own name (Astro's naming changed?)`);
  const all = new Set([...files.map((file) => file.address), ...pages.keys()]);
  for (const [page, html] of pages) {
    mistakes.push(...checkPage(html, own).map((mistake) => `${page}: ${mistake}`));
    // A script is allowed only as a file of the site: `<script src="…"></script>`, with nothing inline (docs-search
    // design). A style is never allowed in the page; neither is an event attribute.
    const scripts = html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi);
    for (const [, attributes, body] of scripts) {
      if (!/\ssrc="\/docs\/_astro\/[^"]+"/.test(attributes) || body.trim() !== '') mistakes.push(`${page}: a script that is not a file of the site`);
    }
    if (/<script\b(?![^>]*\ssrc=)/i.test(html) || /<style|\sstyle="|\son\w+="/i.test(html)) mistakes.push(`${page}: a script or a style in the page`);
    for (const [, href] of html.matchAll(/\s(?:href|src)="([^"]*)"/g)) {
      // Only the site's own addresses: /static/ (the font, the icon) is the idp's, and another server is not opened.
      if (!href.startsWith('/docs') && !href.startsWith('#')) continue;
      const [path, place] = href.split('#');
      const target = path === '' ? page : path;
      if (!all.has(target)) mistakes.push(`${page}: a link to ${href}, which does not exist`);
      else if (place && !pages.get(target)?.includes(` id="${decodeURIComponent(place)}"`)) mistakes.push(`${page}: a link to ${href}, but the page has no such heading`);
    }
  }
  const bytes = files.reduce((sum, file) => sum + file.bytes, 0);
  if (bytes > MOST_BYTES) {
    const largest = files.sort((a, b) => b.bytes - a.bytes).slice(0, 5);
    mistakes.push(`${bytes} bytes, more than ${MOST_BYTES}; the largest: ${largest.map((file) => `${file.address} ${file.bytes}`).join(', ')}`);
  }
  return { pages: pages.size, bytes, mistakes: [...new Set(mistakes)] };
}
