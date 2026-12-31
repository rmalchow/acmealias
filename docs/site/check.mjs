// What must hold for the documentation, and the last changes to the built pages. Every mistake is named, not only
// the first.
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

export const MOST_BYTES = 3 * 1024 * 1024;
/** The one script of the pages: the search, as a file of its own (public/search.js). Any other script is refused. */
export const SEARCH_SCRIPT = /<script(?: is:inline)? src="\/docs\/search\.js" defer><\/script>/g;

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
 * The files of docs/public and the list of pictures.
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
  return { files, pictures, links, shots: JSON.parse(await readFile(shots, 'utf8')).map((shot) => shot.file) };
}

/** Without what stands in code, where every sign may stand. */
const prose = (text) => text.replace(/^(\s*)(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\s*\2[^\n]*$/gm, '').replace(/(`+)[^`][\s\S]*?\1/g, '');

/** @param {Awaited<ReturnType<typeof readSources>>} sources */
export function checkSources({ files, pictures, shots, links = [] }) {
  const mistakes = links.map((name) => `${name}: a symbolic link`);
  const used = new Set();
  const listed = menuOf(files.get('README.md') ?? '').flatMap((group) => group.pages.map((page) => `${page.id}.md`));
  for (const [name, text] of files) {
    if (!/^(README|[a-z0-9][a-z0-9-]*)\.md$/.test(name)) mistakes.push(`${name}: a name has only a-z, 0-9 and -`);
    if (!text.startsWith('# ')) mistakes.push(`${name}: the first line must be the title, "# …"`);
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
  for (const name of pictures.keys()) {
    if (!used.has(name)) mistakes.push(`images/${name}: no page shows it`);
    if (!shots.includes(name)) mistakes.push(`images/${name}: not in shots.json`);
  }
  for (const name of shots) if (!pictures.has(name)) mistakes.push(`shots.json: there is no picture ${name}`);
  return mistakes;
}

// What Markdown makes, and finishPage of it: the elements of a page's text with their attributes.
const ELEMENTS = {
  a: ['href', 'class'], blockquote: [], br: [], code: ['class'], del: [], em: [], h1: ['id'], h2: ['id'], h3: ['id'], h4: ['id'], h5: ['id'], h6: ['id'], hr: [],
  img: ['src', 'alt', 'title', 'width', 'height', 'loading', 'decoding'], li: [], ol: ['start'], p: [], pre: [], strong: [], table: [], tbody: [],
  td: ['class'], th: ['class'], thead: [], tr: [], ul: [],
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
 * Changes one page as the build made it: links to files become addresses, a picture becomes a link to itself, and
 * the alignment of a table a class.
 * @param {string} html
 */
export function finishPage(html) {
  return html
    .replace(/(<a\s[^>]*?href=")([^":/#]+\.md)(#[^"]*)?"/g, (_, before, file, place = '') => `${before}${addressOf(file)}${place}"`)
    .replace(/ style="text-align:\s*(left|center|right);?"/g, ' class="align-$1"')
    .replace(/<img\s[^>]*?src="([^"]+)"[^>]*>/g, (picture, src) => `<a class="picture" href="${src}">${picture}</a>`);
}

/**
 * @param {string} dir where the build wrote the pages
 * @param {Awaited<ReturnType<typeof readSources>>} sources
 */
export async function finish(dir, sources) {
  const mistakes = checkSources(sources);
  /** @type {Map<string, string>} */
  const pages = new Map();
  const files = [];
  // By content, because a file from elsewhere can have the same name.
  const known = [...sources.pictures.values()];
  const own = new Set();
  for (const name of await readdir(dir, { recursive: true })) {
    const path = join(dir, name);
    const about = await stat(path);
    if (!about.isFile()) continue;
    const address = '/docs/' + name.split(sep).join('/');
    if (name.endsWith('.html')) {
      const html = finishPage(await readFile(path, 'utf8'));
      await writeFile(path, html);
      pages.set(address.replace(/index\.html$/, ''), html);
    }
    if (known.some((picture) => picture.length === about.size) && address.startsWith('/docs/_astro/')) {
      const built = await readFile(path);
      if (known.some((picture) => picture.equals(built))) own.add(address);
    }
    files.push({ address, bytes: (await stat(path)).size });
  }
  const all = new Set([...files.map((file) => file.address), ...pages.keys()]);
  for (const [page, html] of pages) {
    mistakes.push(...checkPage(html, own).map((mistake) => `${page}: ${mistake}`));
    if (/<script|<style|\sstyle="|\son\w+="/i.test(html.replace(SEARCH_SCRIPT, ''))) mistakes.push(`${page}: a script or a style in the page`);
    for (const [, href] of html.matchAll(/\s(?:href|src)="([^"]*)"/g)) {
      if (/^(https?:|mailto:)/.test(href) || href === '/') continue;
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
