#!/usr/bin/env node
// CSS token and construct checks for frontend/projects. Dependency-free (Node built-ins only).
//
// Rules, from picorules ci-ux.md (copied to the rule text here, not read at run time, because
// this repo must not depend on a shared file):
//   C2  (2.5.1, 2.5.3) no hex colour, rgb(), hsl() outside the token file
//   C3  (2.5.1, 2.5.2) no literal px/rem in font-size, padding, margin, gap, *radius, *shadow
//                      outside the token file. Exceptions: 0; a border width of exactly 1px.
//   VAR (2.1.2)        every var(--name) is defined in the token file or in a scanned stylesheet
//   C21 (2.7, 3.6)     @media/@container lengths are on the approved breakpoint list;
//                      z-index is a token (or 0); dialog widths are 28rem, 40rem or 56rem
//   C6  (2.6, 2.1.4)  no ::ng-deep; no !important outside prefers-reduced-motion; no style="…"
//                      attributes; no outline:none (except main/h1); no styles: literals in TS
//   C4  (2.2)          class selectors start with kit-, the app prefix, is-, or a shared modifier
//   C5  (2.2.5, 2.8)   each class selector is defined in exactly one file
//
// Not implemented here: C1 (drift against the picorules canonical copy; needs a shared file,
// which the owner ruled out), C7 (contrast), C8, C9, C10, C11 (stylelint).
//
// Exit status: 0 when clean, 1 on any violation or when the check cannot run (no token file,
// no files found). Nothing is skipped silently.

import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, relative, resolve, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const projects = join(root, 'frontend', 'projects');
// The token file is the kit's, from the installed package (the copied kit is gone); the app's own tokens
// (projects/admin/src/acme-tokens.css) are scanned as stylesheets like the rest.
const tokenCandidates = [
  join(root, 'frontend', 'node_modules', '@pico', 'pico-uikit', 'styles', 'tokens.css'),
];

const APP_PREFIX = 'acme-';
const MODIFIERS = new Set(['primary', 'danger', 'ghost', 'link', 'icon', 'sm', 'flush', 'muted', 'ok', 'info', 'warn', 'bad', 'neutral', 'wide', 'end']);
const APPROVED_BREAKPOINTS = new Set(['37.5rem', '40rem', '48rem', '60rem', '64rem', '86.5rem']);
const DIALOG_WIDTHS = new Set(['28rem', '40rem', '56rem']);

const SIZE_PROP = /^(font|font-size|padding(-[\w-]+)?|margin(-[\w-]+)?|gap|row-gap|column-gap|[\w-]*radius|box-shadow|text-shadow)$/;
const BORDER_PROP = /^border(-(top|right|bottom|left|block|inline|block-start|block-end|inline-start|inline-end))*(-width)?$/;
const SIZE_NAME = /^[-$]+(space|sp|gap|pad|margin|font|fs|radius|r|shadow)([-\w]*)$/;
const DIALOG_SIZE_PROP =/^(width|max-width|min-width|inline-size|max-inline-size|min-inline-size)$/;

const violations = [];
const seen = new Set();

function blank(s) {
  return s.replace(/[^\n]/g, ' ');
}

function stripComments(src, ext) {
  let out = src.replace(/\/\*[\s\S]*?\*\//g, (m) => blank(m));
  if (ext === 'html') out = out.replace(/<!--[\s\S]*?-->/g, (m) => blank(m));
  if (ext === 'scss' || ext === 'ts') {
    out = out.replace(/(^|[\s;])\/\/[^\n]*/gm, (m, p) => p + blank(m.slice(p.length)));
  }
  return out;
}

function makeLiner(src) {
  const starts = [0];
  for (let i = 0; i < src.length; i++) if (src.charCodeAt(i) === 10) starts.push(i + 1);
  return (pos) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= pos) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist' || e.name.startsWith('.')) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(scss|css|ts|html)$/.test(e.name)) out.push(p);
  }
  return out;
}

function isZero(len) {
  return parseFloat(len) === 0;
}

// Literal px/rem lengths in a value, zero excluded.
function literalLengths(value) {
  const out = [];
  for (const m of value.matchAll(/(?<![\w.#])-?\d*\.?\d+(?:px|rem)\b/g)) {
    if (!isZero(m[0])) out.push(m[0]);
  }
  return out;
}

function colourLiterals(value) {
  const out = [];
  for (const m of value.matchAll(/#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![\w-])/g)) out.push(m[0]);
  for (const m of value.matchAll(/\b(?:rgba?|hsla?)\(/gi)) out.push(m[0]);
  return out;
}

function skipWs(src, i) {
  while (i < src.length && /[\s,]/.test(src[i])) i++;
  return i;
}

function stringEnd(src, j) {
  const q = src[j];
  let k = j + 1;
  while (k < src.length) {
    if (src[k] === '\\') { k += 2; continue; }
    if (src[k] === q) return k;
    k++;
  }
  return src.length;
}

// The string literals in `styles: [ … ]` or `styles: '…'`, starting after the colon.
function styleLiterals(src, i) {
  let j = skipWs(src, i);
  const bracket = src[j] === '[';
  if (bracket) j++;
  const out = [];
  for (;;) {
    j = skipWs(src, j);
    const q = src[j];
    if (q !== '`' && q !== '"' && q !== "'") break;
    const end = stringEnd(src, j);
    out.push({ start: j + 1, text: src.slice(j + 1, end) });
    j = end + 1;
    if (!bracket) break;
  }
  return out;
}

// Walks CSS text and reports declarations and rule preludes with the block stack around them.
function parseCss(text, base, sink) {
  const stack = [];
  let start = 0;
  const flush = (end) => {
    const stmt = text.slice(start, end);
    const m = /^(\s*)([$\w-]+)\s*:([\s\S]*)$/.exec(stmt);
    if (m) sink.decl(m[2].toLowerCase(), m[3].trim(), base + start + m[1].length, stack);
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '{') {
      const raw = text.slice(start, i);
      const prelude = raw.trim();
      sink.rule(prelude, base + start + (raw.length - raw.trimStart().length), stack);
      stack.push(prelude);
      start = i + 1;
    } else if (c === '}') {
      flush(i);
      stack.pop();
      start = i + 1;
    } else if (c === ';') {
      flush(i);
      start = i + 1;
    }
  }
}

const inReducedMotion = (stack) => stack.some((p) => /prefers-reduced-motion/.test(p));
const enclosingSelector = (stack) => {
  for (let i = stack.length - 1; i >= 0; i--) if (!stack[i].startsWith('@')) return stack[i];
  return '';
};

function report(ctx, pos, rule, msg) {
  const line = ctx.lineAt(pos);
  const key = `${ctx.rel}:${line}:${rule}:${msg}`;
  if (seen.has(key)) return;
  seen.add(key);
  violations.push({ file: ctx.rel, line, rule, msg });
}

// The shared state across files.
const classes = new Map(); // class name -> Map(rel file -> first line)
const defined = new Set(); // custom property names defined anywhere scanned
const files = [];

// Pass 1: read every file, strip comments, collect definitions.
const tokenFile = tokenCandidates.find((p) => existsSync(p));
if (!tokenFile) {
  console.error('check-tokens: no token file found. Expected one of:');
  for (const p of tokenCandidates) console.error('  ' + relative(root, p));
  process.exit(1);
}
// The kit's token file defines the tokens every stylesheet uses. It is read for its definitions only: its own
// classes and rules are the kit's to check, not ours.
for (const m of stripComments(readFileSync(tokenFile, 'utf8'), 'css').matchAll(/(?<![\w-])(--[\w-]+)\s*:/g)) defined.add(m[1]);

const scanned = walk(projects);
if (scanned.length === 0) {
  console.error('check-tokens: no stylesheets or templates found under ' + relative(root, projects));
  process.exit(1);
}

for (const abs of scanned) {
  const ext = abs.split('.').pop();
  const raw = readFileSync(abs, 'utf8');
  const src = stripComments(raw, ext);
  const rel = relative(root, abs);
  const isToken = /tokens\.(css|scss)$/.test(basename(abs));
  files.push({ abs, ext, rel, src, isToken, lineAt: makeLiner(src) });
  for (const m of src.matchAll(/(?<![\w-])(--[\w-]+)\s*:/g)) defined.add(m[1]);
  for (const m of src.matchAll(/['"`](--[\w-]+)['"`]\s*:/g)) defined.add(m[1]);
  for (const m of src.matchAll(/setProperty\(\s*['"`](--[\w-]+)/g)) defined.add(m[1]);
  for (const m of src.matchAll(/@property\s+(--[\w-]+)/g)) defined.add(m[1]);
}

// Pass 2: the checks.
for (const f of files) {
  const { src, rel, isToken, lineAt } = f;
  const ctx = { rel, lineAt };
  const addClass = (name, pos) => {
    if (!classes.has(name)) classes.set(name, new Map());
    const byFile = classes.get(name);
    if (!byFile.has(rel)) byFile.set(rel, lineAt(pos));
    return byFile;
  };

  const checkCssText = (text, base) => {
    parseCss(text, base, {
      rule(prelude, pos, stack) {
        if (prelude.startsWith('@')) {
          if (/^@(media|container)\b/.test(prelude)) {
            for (const m of prelude.matchAll(/(?<![\w.#])\d*\.?\d+(px|rem|em)\b/g)) {
              if (isZero(m[0])) continue;
              if (!APPROVED_BREAKPOINTS.has(m[0]))
                report(ctx, pos, 'C21', `media/container length ${m[0]} is not on the approved breakpoint list (section 3.6)`);
            }
          }
          return;
        }
        for (const m of prelude.matchAll(/\.(-?[A-Za-z_][\w-]*)/g)) {
          const name = m[1];
          const at = pos + m.index;
          addClass(name, at);
          const ok = name.startsWith('kit-') || name.startsWith(APP_PREFIX) || name.startsWith('is-') || MODIFIERS.has(name);
          if (!ok) report(ctx, at, 'C4', `class .${name} does not start with kit-, ${APP_PREFIX}, is- or a shared modifier (section 2.2)`);
        }
      },
      decl(prop, value, pos, stack) {
        if (!isToken) {
          for (const c of colourLiterals(value)) report(ctx, pos, 'C2', `colour literal ${c} outside the token file (use a token)`);
          if (prop.startsWith('--') || prop.startsWith('$')) {
            // A custom property that names a size token (space, font, radius, shadow) must not hold a literal.
            // Layout widths such as --table-min are not in section 2.5.1 and are not checked.
            if (SIZE_NAME.test(prop))
              for (const l of literalLengths(value)) report(ctx, pos, 'C3', `literal ${l} in size token ${prop} outside the token file`);
          } else if (SIZE_PROP.test(prop)) {
            for (const l of literalLengths(value)) report(ctx, pos, 'C3', `literal ${l} in ${prop} (use a --space/--font-size/--radius/--shadow token)`);
          } else if (BORDER_PROP.test(prop)) {
            for (const l of literalLengths(value)) if (l !== '1px') report(ctx, pos, 'C3', `border width ${l} (only 1px is allowed, section 2.5.2)`);
          }
          if (prop === 'z-index' && !/var\(/.test(value) && /\d/.test(value) && value !== '0')
            report(ctx, pos, 'C21', `z-index ${value} is a literal (use a --z-* token)`);
          if (DIALOG_SIZE_PROP.test(prop) && /dialog|modal/i.test(enclosingSelector(stack))) {
            for (const m of value.matchAll(/(?<![\w.#])\d*\.?\d+(px|rem)\b/g)) {
              if (isZero(m[0])) continue;
              if (!DIALOG_WIDTHS.has(m[0]))
                report(ctx, pos, 'C21', `dialog width ${m[0]} is not one of 28rem, 40rem, 56rem (section 3.2)`);
            }
          }
        }
        if (/!\s*important/i.test(value) && !inReducedMotion(stack))
          report(ctx, pos, 'C6', '!important outside the prefers-reduced-motion block (section 2.6)');
        if (prop === 'outline' || prop === 'outline-style') {
          if (/(^|\s)(none|0)(\s|$|!)/.test(value) && !/\bmain\b|\bh1\b/.test(enclosingSelector(stack)))
            report(ctx, pos, 'C6', 'outline: none outside main and h1 (section 2.6)');
        }
      },
    });
  };

  if (f.ext === 'css' || f.ext === 'scss') {
    checkCssText(src, 0);
  } else if (f.ext === 'ts') {
    for (const m of src.matchAll(/\bstyles\s*:/g)) {
      const lits = styleLiterals(src, m.index + m[0].length);
      if (lits.length === 0) continue;
      report(ctx, m.index, 'C6', 'styles: literal in a TypeScript component (move the rules to a co-located .css, section 2.1.4)');
      for (const l of lits) checkCssText(l.text, l.start);
    }
    for (const m of src.matchAll(/(['"`])\s*(#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8}))(?![\w-])\1/g)) {
      if (!isToken) report(ctx, m.index, 'C2', `colour literal ${m[2]} in TypeScript (read it from the token file, section 2.5.3)`);
    }
    if (!isToken) {
      for (const m of src.matchAll(/\b(?:rgba?|hsla?)\(/gi)) report(ctx, m.index, 'C2', `colour function ${m[0]} in TypeScript (use a token, section 2.5.3)`);
    }
  } else if (f.ext === 'html') {
    for (const m of src.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)) {
      const start = m.index + m[0].indexOf('>') + 1;
      checkCssText(m[1], start);
    }
  }

  // Raw-text checks for every file type.
  for (const m of src.matchAll(/::?ng-deep\b/g)) report(ctx, m.index, 'C6', `${m[0]} leaks a rule into a child component (section 2.6)`);
  if (f.ext === 'ts' || f.ext === 'html') {
    for (const m of src.matchAll(/\sstyle\s*=\s*["']/g)) report(ctx, m.index, 'C6', 'style= attribute in a template (section 2.6)');
  }
}

// Undefined var() names (VAR): references in any scanned file that nothing defines.
for (const f of files) {
  for (const m of f.src.matchAll(/var\(\s*(--[\w-]+)/g)) {
    if (!defined.has(m[1])) report({ rel: f.rel, lineAt: f.lineAt }, m.index, 'VAR', `var(${m[1]}) is not defined in the token file or any stylesheet`);
  }
}

// C5: each class selector is defined in one file. Reported at the first line in each later file.
for (const [name, byFile] of classes) {
  if (byFile.size < 2) continue;
  const [first, ...rest] = [...byFile.keys()];
  for (const r of rest) {
    violations.push({ file: r, line: byFile.get(r), rule: 'C5', msg: `class .${name} is also defined in ${first} (section 2.8)` });
  }
}

violations.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
const counts = {};
for (const v of violations) counts[v.rule] = (counts[v.rule] || 0) + 1;

for (const v of violations) console.log(`${v.file}:${v.line}: [${v.rule}] ${v.msg}`);
const fileCount = new Set(violations.map((v) => v.file)).size;
const summary = Object.entries(counts).sort().map(([k, n]) => `${k}=${n}`).join(' ');
if (violations.length) {
  console.error(`check-tokens: ${violations.length} violation(s) in ${fileCount} file(s) [${summary}]; ${files.length} files scanned; token file ${relative(root, tokenFile)}`);
  process.exit(1);
}
console.log(`check-tokens: OK, ${files.length} files scanned; token file ${relative(root, tokenFile)}`);
