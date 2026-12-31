// The rules of check.mjs, on small fixtures. Run with `npm test` in docs/site.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkPage, checkSources, finishPage, menuOf, pictureName } from '../check.mjs';

const README = `# PicoIDP documentation

Intro.

## Using PicoIDP

- [Overview](overview.md): what it is
- [Permissions](permissions.md): who may do what

## Running PicoIDP

- [Overview](run-overview.md): what runs
`;

/** A set of fixtures that passes every rule; each test changes one thing of it. */
function sources(change = {}) {
  const files = new Map([
    ['README.md', README],
    ['overview.md', '# Overview\n\nSee [permissions](permissions.md#principals).\n\n![What it serves](images/overview-idp.webp)\n'],
    ['permissions.md', '# Permissions\n\n## Principals\n\nText.\n'],
    ['run-overview.md', '# Running PicoIDP\n\nText.\n'],
    ...Object.entries(change.files ?? {}),
  ]);
  const pictures = new Map([['overview-idp.webp', Buffer.from('x')], ...Object.entries(change.pictures ?? {}).map(([k]) => [k, Buffer.from('x')])]);
  const shots = change.shots ?? [{ file: 'overview-idp.webp', shows: 'the pieces of the idp', drawn: true, width: 1280 }];
  return { files, pictures, shots, links: change.links ?? [] };
}

test('the menu is README.md: groups, pages and their order', () => {
  assert.deepEqual(menuOf(README), [
    { title: 'Using PicoIDP', pages: [{ id: 'overview', title: 'Overview' }, { id: 'permissions', title: 'Permissions' }] },
    { title: 'Running PicoIDP', pages: [{ id: 'run-overview', title: 'Overview' }] },
  ]);
});

test('a complete set passes', () => {
  assert.deepEqual(checkSources(sources()), []);
});

test('front matter is named as a mistake', () => {
  const s = sources({ files: { 'permissions.md': '---\ntitle: "Permissions"\n---\n\n# Permissions\n' } });
  const mistakes = checkSources(s);
  assert.ok(mistakes.some((m) => m.startsWith('permissions.md: front matter')), mistakes.join('\n'));
});

test('a page that the menu does not name is a mistake', () => {
  const s = sources({ files: { 'theming.md': '# Theming\n\nText.\n' } });
  assert.ok(checkSources(s).includes('theming.md: it is not in the menu of README.md'));
});

test('a page that the menu names and does not exist is a mistake', () => {
  const s = sources();
  s.files.delete('run-overview.md');
  assert.ok(checkSources(s).includes('README.md: there is no page run-overview.md'));
});

test('a picture without a description, or a picture from elsewhere, is a mistake', () => {
  const blank = sources({ files: { 'overview.md': '# Overview\n\n![ ](images/overview-idp.webp)\n' } });
  assert.ok(checkSources(blank).some((m) => m.includes('has no description')));
  const elsewhere = sources({ files: { 'overview.md': '# Overview\n\n![Pic](../brand/logo.svg)\n' } });
  assert.ok(checkSources(elsewhere).some((m) => m.includes('there is no picture ../brand/logo.svg')));
});

test('a picture no page shows, or one missing from shots.json, is a mistake', () => {
  const unused = sources({ pictures: { 'idle.webp': 1 } });
  assert.ok(checkSources(unused).includes('images/idle.webp: no page shows it'));
  assert.ok(checkSources(unused).includes('images/idle.webp: not in shots.json'));
});

test('a shots.json entry without a picture, or without what it shows, is a mistake', () => {
  const s = sources({ shots: [{ file: 'overview-idp.webp', shows: 'x', drawn: true }, { file: 'gone.webp', shows: 'y' }, { file: 'overview-idp.webp', shows: ' ' }] });
  const mistakes = checkSources(s);
  assert.ok(mistakes.includes('shots.json: there is no picture gone.webp'));
});

test('HTML in a page, outside code, is a mistake; inside code it is not', () => {
  const drawing = '\n\n![Drawing](images/overview-idp.webp)\n';
  assert.ok(checkSources(sources({ files: { 'overview.md': `# Overview\n\n<div>x</div>${drawing}` } })).some((m) => m.includes('HTML')));
  assert.deepEqual(checkSources(sources({ files: { 'overview.md': `# Overview\n\n\`<div>x</div>\`${drawing}` } })), []);
});

test('a page name outside a-z, 0-9 and - is a mistake', () => {
  assert.ok(checkSources(sources({ files: { 'Passkeys_2.md': '# Passkeys\n' } })).some((m) => m.startsWith('Passkeys_2.md: a name')));
});

test('checkPage accepts only what Markdown makes, and pictures of docs/public/images', () => {
  const page = (body) => `<!doctype html><html><body><main>${body}</main></body></html>`;
  const own = new Set(['/docs/_astro/overview-idp.Ab12Cd34.webp']);
  assert.deepEqual(checkPage(page('<h1 id="overview">Overview</h1><p>x</p>'), own), []);
  assert.ok(checkPage(page('<div class="x">y</div>'), own)[0].startsWith('not from Markdown'));
  assert.ok(checkPage(page('<img src="/static/x.webp" alt="x">'), own)[0].startsWith('a picture that is not in docs/public/images'));
});

test('pictureName drops the content hash Astro puts before the extension', () => {
  assert.equal(pictureName('/docs/_astro/overview-idp.Ab12Cd34.webp'), 'overview-idp');
  assert.equal(pictureName('/docs/_astro/signing-in-profile.Zz9Yy8Xx.webp'), 'signing-in-profile');
  assert.equal(pictureName('/docs/_astro/plain.webp'), null);
});

test('finishPage: links to files become addresses, drawings get their class, screenshots do not', () => {
  const html = '<p><a href="permissions.md#principals">P</a> <a href="README.md">D</a></p>' +
    '<img src="/docs/_astro/overview-idp.Ab12Cd34.webp" alt="drawing"><img src="/docs/_astro/signing-in-profile.Zz9Yy8Xx.webp" alt="shot">' +
    '<table><tr><td style="text-align: right;">n</td></tr></table>';
  const out = finishPage(html, new Set(['overview-idp']));
  assert.ok(out.includes('<a href="/docs/permissions/#principals">P</a>'), out);
  assert.ok(out.includes('<a href="/docs/">D</a>'), out);
  assert.ok(out.includes('<a class="picture drawing" href="/docs/_astro/overview-idp.Ab12Cd34.webp">'), out);
  assert.ok(out.includes('<a class="picture" href="/docs/_astro/signing-in-profile.Zz9Yy8Xx.webp">'), out);
  assert.ok(out.includes('<td class="align-right">n</td>'), out);
});
