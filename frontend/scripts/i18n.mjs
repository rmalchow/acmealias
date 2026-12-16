// i18n generator (checksum: none yet; the canonical copy picorules/i18n/generate.mjs does not exist, so C16's vendored compare is open).
//
// Checks the catalogue in i18n/ (see i18n/README.md) and writes the modules the code imports.
//   node frontend/scripts/i18n.mjs           check, then write the generated files (refuses to write when a check fails)
//   node frontend/scripts/i18n.mjs --check  check, and fail when a committed generated file differs from what would be written
// Node built-ins only. Paths come from i18n/config.json, not from this file.

import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const I18N = join(ROOT, 'i18n');
const CHECK_ONLY = process.argv.includes('--check');

/** @type {{cat: string, where: string, msg: string}[]} */
const problems = [];
function fail(cat, where, msg) {
  problems.push({ cat, where, msg });
}
const rel = (p) => relative(ROOT, p).split(sep).join('/');
const lineOf = (text, index) => text.slice(0, index).split('\n').length;

// Rule constants. The plural categories come from Intl.PluralRules (C17); these are the exceptions.
const KEY_RE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
const PLACEHOLDER_NAME_RE = /^[A-Za-z_]+$/;
const FRACTION_ONLY = { es: ['many'], fr: ['many'], it: ['many'] }; // CLDR `many` is for large or fractional numbers (i18n.md "Entries")
const FRAGMENT_SUFFIX_RE = /_(link|before|after)$/; // C18: keys that split a sentence around a link
const LITERAL_ATTRS = new Set(['aria-label', 'aria-description', 'aria-placeholder', 'aria-roledescription', 'title', 'placeholder', 'alt']);
const MARKUP_RE = /<\/?[a-zA-Z][^>]*>|&[a-zA-Z][a-zA-Z0-9]*;|&#\d+;|&#x[0-9a-fA-F]+;/;
const SKIP_DIRS = new Set(['node_modules', 'dist', '.angular', 'out-tsc']);

// ---------------------------------------------------------------- config and layout

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

let config;
let offered;
try {
  config = readJson(join(I18N, 'config.json'));
  offered = readJson(join(I18N, 'languages.json'));
} catch (e) {
  console.error(`i18n: cannot read i18n/config.json or i18n/languages.json: ${e.message}`);
  process.exit(1);
}

if (!Array.isArray(offered) || offered.length === 0 || !offered.every((t) => typeof t === 'string')) {
  fail('layout', 'i18n/languages.json', 'must be a non-empty array of language tags');
}
if (Array.isArray(offered) && offered[0] !== 'en') fail('layout', 'i18n/languages.json', 'English must be first');
for (const tag of Array.isArray(offered) ? offered : []) {
  try {
    Intl.getCanonicalLocales(tag);
  } catch {
    fail('layout', 'i18n/languages.json', `"${tag}" is not a language tag`);
  }
}
if (!Array.isArray(offered) || !offered.includes(config.defaultLanguage)) {
  fail('layout', 'i18n/config.json', 'defaultLanguage must be one of the offered languages');
}

const areas = config.areas ?? {};
for (const [name, area] of Object.entries(areas)) {
  const firstParts = area.firstParts ?? [name];
  area.firstParts = firstParts;
  if (!/^[a-z][a-z0-9_]*$/.test(name)) fail('layout', 'i18n/config.json', `area "${name}" is not lower snake case`);
}

/** Lists the files under a language folder, relative to it, e.g. "app/admin.json". */
function listFiles(dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir).sort()) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) out.push(...listFiles(p).map((f) => `${entry}/${f}`));
    else out.push(entry);
  }
  return out;
}

const englishFiles = listFiles(join(I18N, 'en'));
const fileToArea = new Map();
for (const f of englishFiles) {
  const hit = Object.entries(areas).find(([, a]) => a.file === f);
  if (!hit) {
    fail('layout', `i18n/en/${f}`, 'no area in i18n/config.json names this file (a file with no output is not allowed)');
    continue;
  }
  fileToArea.set(f, hit[0]);
}
for (const f of Object.values(areas).map((a) => a.file)) {
  if (!englishFiles.includes(f)) fail('layout', 'i18n/config.json', `area file "${f}" does not exist in i18n/en/`);
}

// Every top-level folder under i18n/ is a language and is offered.
for (const entry of readdirSync(I18N)) {
  const p = join(I18N, entry);
  if (!statSync(p).isDirectory()) continue;
  if (!Array.isArray(offered) || !offered.includes(entry)) fail('layout', `i18n/${entry}/`, 'folder for a language that is not in languages.json');
}
for (const tag of Array.isArray(offered) ? offered : []) {
  const dir = join(I18N, tag);
  if (!existsSync(dir)) {
    fail('layout', `i18n/${tag}/`, 'offered language has no folder');
    continue;
  }
  const files = listFiles(dir);
  const missing = englishFiles.filter((f) => !files.includes(f));
  const extra = files.filter((f) => !englishFiles.includes(f));
  for (const f of missing) fail('missing-key', `i18n/${tag}/${f}`, 'file missing (every language has every English file)');
  for (const f of extra) fail('layout', `i18n/${tag}/${f}`, 'file that English does not have');
}

// ---------------------------------------------------------------- catalogue entries

/** Reads one catalogue file and returns its flat entries. Duplicate keys are an error (JSON.parse would keep the last). */
function readCatalogue(path, where) {
  const text = readFileSync(path, 'utf8');
  let obj;
  try {
    obj = JSON.parse(text);
  } catch (e) {
    fail('layout', where, `not valid JSON: ${e.message}`);
    return {};
  }
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
    fail('layout', where, 'must be one flat JSON object');
    return {};
  }
  // Only the top-level keys: a counted entry's own "one" and "other" are not keys of the file (5.4.2).
  const seen = new Set();
  let depth = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') {
        inString = false;
        const m = /^\s*:/.exec(text.slice(i + 1, i + 40));
        if (m && depth === 1) {
          const start = text.lastIndexOf('"', i - 1);
          const name = text.slice(start + 1, i);
          if (seen.has(name)) fail('layout', `${where}:${lineOf(text, start)}`, `key "${name}" appears twice`);
          seen.add(name);
        }
      }
    } else if (c === '"') inString = true;
    else if (c === '{' || c === '[') depth++;
    else if (c === '}' || c === ']') depth--;
  }
  return obj;
}

/** @type {Record<string, Record<string, Record<string, unknown>>>} tag -> file -> key -> entry */
const catalogue = {};
for (const tag of Array.isArray(offered) ? offered : []) {
  catalogue[tag] = {};
  for (const f of englishFiles) {
    const path = join(I18N, tag, f);
    if (!existsSync(path)) continue;
    catalogue[tag][f] = readCatalogue(path, rel(path));
  }
}

const en = catalogue.en ?? {};
const englishKeys = new Map(); // key -> {file, where}
const prefixes = new Set();
for (const area of Object.values(areas)) for (const p of area.firstParts) prefixes.add(p);
const prefixAlt = [...prefixes].map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');

function pluralCategories(tag) {
  const all = new Intl.PluralRules(tag).resolvedOptions().pluralCategories;
  return all.filter((c) => !(FRACTION_ONLY[tag] ?? []).includes(c));
}

/** The placeholders of one text, as a sorted list of names. */
function placeholdersOf(text) {
  return [...new Set([...text.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]))].sort();
}

/** The forms of an entry: a text is one form under '', a counted entry has one per category. */
function formsOf(entry) {
  return typeof entry === 'string' ? { '': entry } : entry;
}

// Check every English entry on its own: key shape, area prefix, placeholders, markup, fragments, plural shape.
for (const [file, entries] of Object.entries(en)) {
  const area = fileToArea.get(file);
  const where0 = `i18n/en/${file}`;
  for (const [key, entry] of Object.entries(entries)) {
    const where = where0;
    if (englishKeys.has(key)) fail('layout', where, `key "${key}" is also in ${englishKeys.get(key).file}`);
    englishKeys.set(key, { file, where });
    if (!KEY_RE.test(key)) fail('key', where, `key "${key}" must be dotted lower snake case (5.2.1)`);
    const first = key.split('.')[0];
    if (area && !areas[area].firstParts.includes(first)) {
      fail('key', where, `key "${key}" must start with ${areas[area].firstParts.map((p) => `"${p}."`).join(' or ')} (5.2.2)`);
    }
    if (FRAGMENT_SUFFIX_RE.test(key)) fail('fragment', where, `key "${key}" looks like a fragment around a link; use {link} in one text (C18, 5.7.2)`);
    if (typeof entry !== 'string') {
      if (entry === null || typeof entry !== 'object' || Object.values(entry).some((v) => typeof v !== 'string')) {
        fail('shape', where, `key "${key}": an entry is a text or an object of plural-category texts`);
        continue;
      }
      const cats = Object.keys(entry);
      const expect = pluralCategories('en');
      if (!cats.includes('other')) fail('plural', where, `key "${key}" has no "other" form`);
      if (cats.length !== expect.length || expect.some((c) => !cats.includes(c))) {
        fail('plural', where, `key "${key}" has forms [${cats}], English needs [${expect}] (C17)`);
      }
    }
  }
}

// Check every language against English: same keys, same placeholders, same plural forms, no markup.
for (const tag of Array.isArray(offered) ? offered : []) {
  for (const [file, entries] of Object.entries(catalogue[tag] ?? {})) {
    const where0 = `i18n/${tag}/${file}`;
    const enEntries = en[file] ?? {};
    for (const key of Object.keys(entries)) {
      if (!(key in enEntries)) fail('extra-key', where0, `key "${key}" is not in English (C14)`);
    }
    for (const [key, enEntry] of Object.entries(enEntries)) {
      if (!(key in entries)) {
        fail('missing-key', where0, `key "${key}" missing (5.5.2)`);
        continue;
      }
      const entry = entries[key];
      const where = `${where0}`;
      if (typeof entry === 'string' !== (typeof enEntry === 'string')) {
        fail('plural', where, `key "${key}": a plain text in one language and counted forms in another`);
        continue;
      }
      const enForms = formsOf(enEntry);
      const forms = formsOf(entry);
      if (typeof entry !== 'string') {
        const want = pluralCategories(tag);
        const got = Object.keys(entry);
        if (want.some((c) => !got.includes(c)) || got.some((c) => !want.includes(c))) {
          fail('plural', where, `key "${key}" has forms [${got}]; "${tag}" needs [${want}] (C17, 5.4.2)`);
        }
      }
      const enPh = placeholdersOf(enForms.other ?? enForms['']);
      for (const [cat, text] of Object.entries(forms)) {
        if (typeof text !== 'string' || text.trim() === '') {
          fail('shape', where, `key "${key}"${cat ? ` (${cat})` : ''} is empty`);
          continue;
        }
        const ph = placeholdersOf(text);
        if (ph.join() !== enPh.join()) {
          fail('placeholder', where, `key "${key}"${cat ? ` (${cat})` : ''}: placeholders {${ph}}, English has {${enPh}} (5.4.1)`);
        }
        if (MARKUP_RE.test(text)) fail('markup', where, `key "${key}": markup or an entity in the text (C13, 5.7.3)`);
        if (enPh.includes('link') && (text.match(/\{link\}/g) ?? []).length !== 1) {
          fail('link', where, `key "${key}"${cat ? ` (${cat})` : ''}: {link} must appear exactly once (C18)`);
        }
        for (const name of ph) {
          if (!PLACEHOLDER_NAME_RE.test(name)) fail('placeholder', where, `key "${key}": placeholder {${name}} must be letters and underscores`);
        }
      }
    }
  }
}

// ---------------------------------------------------------------- code: keys and literal text

const allow = new Set(
  readFileSync(join(I18N, 'allow.txt'), 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => l.replace(/\s+/g, ' ')),
);

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|html)$/.test(entry) && !/\.generated\.ts$/.test(entry)) out.push(p);
  }
  return out;
}

const codeFiles = (config.scan ?? []).flatMap((d) => walk(join(ROOT, d)));

/** Replaces the masked parts by spaces, keeping newlines so that line numbers stay true. */
const blank = (s) => s.replace(/[^\n]/g, ' ');

/**
 * Blanks Angular control-flow headers (`@if (a(b); as c) {`, `@else if (...) {`, `@for (...) {`) up to and
 * including their `{`, with balanced parentheses. A word with no block after it is left alone.
 */
function maskControlFlow(src) {
  let out = '';
  let last = 0;
  for (const w of src.matchAll(/@[a-zA-Z]+/g)) {
    let i = w.index + w[0].length;
    const skipWs = () => { while (i < src.length && /\s/.test(src[i])) i++; };
    skipWs();
    if (src.startsWith('if', i) && !/\w/.test(src[i + 2] ?? '')) { i += 2; skipWs(); }
    if (src[i] === '(') {
      let depth = 0;
      for (; i < src.length; i++) {
        if (src[i] === '(') depth++;
        else if (src[i] === ')' && --depth === 0) { i++; break; }
      }
      skipWs();
    }
    if (src[i] !== '{' || w.index < last) continue;
    out += src.slice(last, w.index) + blank(src.slice(w.index, i + 1));
    last = i + 1;
  }
  return out + src.slice(last);
}

/**
 * Finds literal text in an Angular template: text between tags, and the words of literal-only attributes.
 * Interpolations, comments, script and style, and control-flow blocks (@if, @for, ...) are blanked first.
 */
function literalHits(src) {
  const m = maskControlFlow(src)
    .replace(/<!--[\s\S]*?-->/g, blank)
    .replace(/<!doctype[^>]*>/gi, blank)
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, blank)
    .replace(/\{\{[\s\S]*?\}\}/g, blank)
    .replace(/\}/g, ' ');
  const hits = [];
  const tagRe = /<\/?[a-zA-Z][^\s/>]*((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*\/?>/g;
  let last = 0;
  const textCheck = (text, index) => {
    const plain = text.replace(/&[#a-zA-Z0-9]+;/g, ' ').replace(/\s+/g, ' ').trim();
    if (!/\p{L}/u.test(plain) || allow.has(plain)) return;
    hits.push({ index, kind: 'text', text: plain });
  };
  for (const t of m.matchAll(tagRe)) {
    textCheck(m.slice(last, t.index), last);
    last = t.index + t[0].length;
    for (const a of t[1].matchAll(/([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
      const name = a[1];
      if (!LITERAL_ATTRS.has(name)) continue;
      const value = (a[2] ?? a[3] ?? a[4] ?? '').replace(/&[#a-zA-Z0-9]+;/g, ' ').replace(/\s+/g, ' ').trim();
      if (value && /\p{L}/u.test(value) && !allow.has(value)) {
        hits.push({ index: t.index + t[0].indexOf(a[0]), kind: `attribute ${name}`, text: value });
      }
    }
  }
  textCheck(m.slice(last), last);
  return hits;
}

/** Inline `template: \`...\`` strings in a component. */
function inlineTemplates(src) {
  const out = [];
  for (const t of src.matchAll(/template\s*:\s*`/g)) {
    let i = t.index + t[0].length;
    const start = i;
    while (i < src.length && !(src[i] === '`' && src[i - 1] !== '\\')) i++;
    out.push({ offset: start, text: src.slice(start, i) });
  }
  return out;
}

const usedKeys = new Map(); // key -> [where]
let literalHitCount = 0;
const literalFiles = new Set();
for (const file of codeFiles) {
  const text = readFileSync(file, 'utf8');
  const where = rel(file);

  // Keys in code: any quoted string that is exactly a key with a known prefix.
  // A quoted key is found by its own quotes, not by pairing every quote in the file: an apostrophe in a
  // comment ("the idp's pager") would otherwise pair with the next quote and hide the key after it.
  const keyLit = new RegExp(`(["'\`])((?:${prefixAlt})\\.[a-z0-9_.]*[a-z0-9_])\\1`, 'g');
  for (const s of text.matchAll(keyLit)) {
    const line = lineOf(text, s.index);
    if (!usedKeys.has(s[2])) usedKeys.set(s[2], []);
    usedKeys.get(s[2]).push(`${where}:${line}`);
  }
  // Computed keys (5.2.3): a prefix glued to a ${...} or a trailing dot joined with +.
  const computedRe = new RegExp(`(\`(?:${prefixAlt})\\.[^\`]*\\$\\{|(["'])(?:${prefixAlt})\\.[a-z0-9_.]*\\.\\2\\s*\\+)`, 'g');
  for (const c of text.matchAll(computedRe)) {
    fail('computed-key', `${where}:${lineOf(text, c.index)}`, `computed message key "${c[0].slice(0, 40)}": name every key in a typed map (5.2.3)`);
  }

  // Literal text in templates (C12).
  const templates = file.endsWith('.html')
    ? [{ offset: 0, text }]
    : inlineTemplates(text);
  for (const tpl of templates) {
    for (const h of literalHits(tpl.text)) {
      const line = lineOf(text, tpl.offset + h.index);
      literalHitCount++;
      literalFiles.add(where);
      fail('literal', `${where}:${line}`, `literal ${h.kind} "${h.text.slice(0, 60)}": use a message key (C12)`);
    }
  }
}

// Missing keys (used in code, not in English) and unused keys (in English, used nowhere) (C14, C15).
for (const [key, places] of usedKeys) {
  if (!englishKeys.has(key)) fail('missing-key', places[0], `key "${key}" is used but not in the catalogue`);
}
for (const [key, info] of englishKeys) {
  if (!usedKeys.has(key)) fail('unused-key', info.where, `key "${key}" is in the catalogue but used nowhere (C15)`);
}

// ---------------------------------------------------------------- generated modules

function generatedHeader(sourceDesc) {
  return `// Generated from ${sourceDesc} by frontend/scripts/i18n.mjs. Edit the source, not this file.\n`;
}

function entryLiteral(entry) {
  if (typeof entry === 'string') return JSON.stringify(entry);
  return `{ ${Object.entries(entry).map(([c, t]) => `${JSON.stringify(c)}: ${JSON.stringify(t)}`).join(', ')} }`;
}

/** Output of one area: one table per offered language, and the union of its keys as a type. */
function renderArea(name, area) {
  const constName = `${name.toUpperCase()}_MESSAGES`;
  const typeName = `${name.charAt(0).toUpperCase()}${name.slice(1)}Key`;
  const files = Object.keys(en).filter((f) => fileToArea.get(f) === name);
  const source = `i18n/<tag>/${files.join(', ')}`;
  const out = [generatedHeader(source)];
  out.push(`export const ${constName} = {\n`);
  for (const tag of offered) {
    out.push(`  ${JSON.stringify(tag)}: {\n`);
    for (const f of files) {
      for (const [key, enEntry] of Object.entries(en[f])) {
        const entry = catalogue[tag]?.[f]?.[key] ?? enEntry;
        out.push(`    ${JSON.stringify(key)}: ${entryLiteral(entry)},\n`);
      }
    }
    out.push('  },\n');
  }
  out.push('} as const;\n\n');
  out.push(`export type ${typeName} = keyof (typeof ${constName})[${JSON.stringify(config.defaultLanguage)}];\n`);
  return out.join('');
}

function renderLanguages() {
  const rows = offered.map((tag) => {
    const dn = new Intl.DisplayNames([tag], { type: 'language' }).of(tag);
    if (!dn) fail('layout', 'i18n/languages.json', `no language name for "${tag}"`);
    const name = dn ? dn.charAt(0).toLocaleUpperCase(tag) + dn.slice(1) : tag;
    return `  { "tag": ${JSON.stringify(tag)}, "name": ${JSON.stringify(name)} },\n`;
  });
  return (
    generatedHeader('i18n/languages.json and i18n/config.json') +
    `export const OFFERED_LANGUAGES = [\n${rows.join('')}] as const;\n\n` +
    `export const DEFAULT_LANGUAGE = ${JSON.stringify(config.defaultLanguage)};\n`
  );
}

const outputs = [];
if (problems.length === 0) {
  outputs.push({ path: join(ROOT, config.languages), text: renderLanguages() });
  for (const [name, area] of Object.entries(areas)) {
    outputs.push({ path: join(ROOT, area.output), text: renderArea(name, area) });
  }
}

// C16: a committed generated file must equal what the generator writes.
if (problems.length === 0) {
  for (const o of outputs) {
    const current = existsSync(o.path) ? readFileSync(o.path, 'utf8') : null;
    if (current === o.text) continue;
    if (CHECK_ONLY) fail('drift', rel(o.path), 'generated file differs from the generator output: run `node frontend/scripts/i18n.mjs` and commit the result (C16)');
  }
}

// ---------------------------------------------------------------- report

const byCat = {};
for (const p of problems) byCat[p.cat] = (byCat[p.cat] ?? 0) + 1;
for (const p of problems) console.error(`i18n: ${p.where}: ${p.msg}`);

if (problems.length > 0) {
  const counts = Object.entries(byCat).map(([c, n]) => `${c} ${n}`).join(', ');
  console.error(`i18n: FAILED, ${problems.length} problem(s) (${counts}); literal text in ${literalFiles.size} file(s)`);
  console.error('i18n: nothing was written');
  process.exit(1);
}

if (!CHECK_ONLY) {
  let written = 0;
  for (const o of outputs) {
    const current = existsSync(o.path) ? readFileSync(o.path, 'utf8') : null;
    if (current !== o.text) {
      writeFileSync(o.path, o.text);
      written++;
    }
  }
  console.log(`i18n: ok, ${written} generated file(s) written`);
} else {
  console.log(`i18n: ok (${outputs.length} generated files match, ${englishKeys.size} keys, languages: ${offered.join(', ')})`);
}
