import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { MOST_BYTES, checkPage, checkSources, finish, finishPage, menuOf, readSources } from '../check.mjs';

const README = '# picogit\n\nText with [a link](b.md).\n\n## Start\n\n- [First](a.md): one\n- [Second](b.md): two\n\n## Empty\n\n## Pipelines\n\n- [Third](c-d.md)\n';
const sources = (files = {}, pictures = [], shots = pictures) => ({
  files: new Map(Object.entries({ 'README.md': README, 'a.md': '# A\n', 'b.md': '# B\n', 'c-d.md': '# C\n', ...files })), pictures: new Map(pictures.map((name) => [name, Buffer.from(name)])), shots,
});

test('the menu is the list in README.md', () => {
  assert.deepEqual(menuOf(README), [
    { title: 'Start', pages: [{ id: 'a', title: 'First' }, { id: 'b', title: 'Second' }] },
    { title: 'Pipelines', pages: [{ id: 'c-d', title: 'Third' }] },
  ]);
});

test('files without a mistake', () => {
  assert.deepEqual(checkSources(sources({ 'a.md': '# A\n\n![The list](images/x.webp)\n\n`<token>` and <https://example.org>\n\n```sh\necho <name> ![x](y.png)\n```\n\na < b\n' }, ['x.webp'])), []);
});

test('each mistake is named, and all at once', () => {
  const cases = [
    [{ 'a.md': '---\ntitle: A\n---\n' }, 'a.md: the first line must be the title, "# …"'],
    [{ 'a.md': '# A\n\n<br>\n' }, 'a.md: HTML, <br>'],
    [{ 'a.md': '# A\n\n<!-- x -->\n' }, 'a.md: HTML, <!-- x -->'],
    [{ 'a.md': '# A\n\n![x](images/no.webp)\n' }, 'a.md: there is no picture images/no.webp'],
    [{ 'a.md': '# A\n\n![x](https://example.org/x.png)\n' }, 'a.md: there is no picture https://example.org/x.png'],
    [{ 'a.md': '# A\n\n![](images/x.webp)\n' }, 'a.md: the picture images/x.webp has no description', ['x.webp']],
    [{}, 'images/x.webp: no page shows it', ['x.webp']],
    [{ 'a.md': '# A\n\n![x](images/x.webp)\n' }, 'images/x.webp: not in shots.json', ['x.webp'], []],
    [{}, 'shots.json: there is no picture y.webp', [], ['y.webp']],
    [{ 'README.md': `${README}- [Fourth](no.md)\n- [Again](a.md)\n` }, 'README.md: there is no page no.md'],
    [{ 'README.md': `${README}- [Again](a.md)\n` }, 'README.md: a.md is there twice'],
    [{ 'Bad Name.md': '# X\n' }, 'Bad Name.md: a name has only a-z, 0-9 and -'],
  ];
  for (const [files, mistake, pictures, shots] of cases) assert.ok(checkSources(sources(files, pictures, shots)).includes(mistake), mistake);
  assert.equal(checkSources(sources({ 'a.md': 'no title\n\n![](images/no.webp)\n<b>x</b>' })).length, 4);
});

test('links become addresses, and a picture a link to itself', () => {
  assert.equal(
    finishPage('<a href="b.md#x">b</a> <a class="y" href="README.md">r</a> <a href="https://example.org/b.md">o</a><td style="text-align: right">1</td><p><img src="/docs/_astro/x.webp" alt="X"></p>'),
    '<a href="/docs/b/#x">b</a> <a class="y" href="/docs/">r</a> <a href="https://example.org/b.md">o</a><td class="align-right">1</td><p><a class="picture" href="/docs/_astro/x.webp"><img src="/docs/_astro/x.webp" alt="X"></a></p>',
  );
});

test('the search script is the one script allowed, and no other', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'picogit-docs-'));
  t.after(() => rm(dir, { recursive: true }));
  const page = (head) => `<html><head>${head}</head><body><main><h2 id="here">x</h2></main></body></html>`;
  await writeFile(join(dir, 'search.js'), '');
  await writeFile(join(dir, 'index.html'), page('<script src="/docs/search.js" defer></script>'));
  assert.deepEqual((await finish(dir, sources())).mistakes, []);
  await writeFile(join(dir, 'index.html'), page('<script type="module" src="/docs/search.js"></script>'));
  assert.deepEqual((await finish(dir, sources())).mistakes, ['/docs/: a script or a style in the page']);
  await writeFile(join(dir, 'index.html'), page('<script>alert(1)</script>'));
  assert.deepEqual((await finish(dir, sources())).mistakes, ['/docs/: a script or a style in the page']);
});

test('the built pages', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'picogit-docs-'));
  t.after(() => rm(dir, { recursive: true }));
  await mkdir(join(dir, 'a'));
  await writeFile(join(dir, 'index.html'), '<main><h2 id="here">x</h2><a href="a.md#there">1</a><a href="#here">2</a><a href="#no">3</a><a href="/docs/c/">4</a><a href="a.md#no">5</a></main>');
  await writeFile(join(dir, 'a', 'index.html'), '<main><h2 id="there">x</h2><p style="color: red">x</p></main>');
  const { pages, mistakes } = await finish(dir, sources());
  assert.equal(pages, 2);
  assert.deepEqual(mistakes.sort(), [
    '/docs/: a link to #no, but the page has no such heading',
    '/docs/: a link to /docs/a/#no, but the page has no such heading',
    '/docs/: a link to /docs/c/, which does not exist',
    '/docs/a/: a script or a style in the page',
    '/docs/a/: not from Markdown: <p style="color: red">x',
  ]);
  assert.match(await readFile(join(dir, 'index.html'), 'utf8'), /href="\/docs\/a\/#there"/);
  await writeFile(join(dir, 'large.webp'), Buffer.alloc(MOST_BYTES));
  assert.match((await finish(dir, sources())).mistakes.at(-1), /the largest: \/docs\/large\.webp/);
});

test('the text of a page is what Markdown makes, and nothing else', () => {
  const own = new Set(['/docs/_astro/x.1.webp']);
  const page = (text) => `<html><body><nav onclick="x"></nav><main id="text">${text}</main></body></html>`;
  const fine = '<h2 id="a">A &#x3C;b></h2><p>a > b<br>c<br /><code>&#x3C;x></code></p><ol start="3"><li><a class="picture" href="/docs/_astro/x.1.webp"><img src="/docs/_astro/x.1.webp" alt="a > b"></a></li></ol><pre><code class="language-sh">x</code></pre><td class="align-right">1</td>';
  assert.deepEqual(checkPage(page(fine), own), []);
  for (const text of [
    '<iframe src="https://example.org"></iframe>',
    `<img src='https://example.org/p.png' onerror='alert(1)'>`,
    '<meta http-equiv="refresh" content="0;url=https://example.org">',
    `<p>x</p><div onclick='x' `,
    `<p onclick='x'>x</p>`,
    '<p onclick=x>x</p>',
    '<P>x</P>',
    '<!-- x -->',
    '<p>x</p',
    '<constructor>',
    '</main><iframe></iframe><main>',
    '</main ><meta http-equiv="refresh">',
    '<img src="https://example.org/p.png" alt="x">',
    '<img src="/docs/_astro/outside.2.svg" alt="x">',
    '<img alt="x">',
  ]) assert.ok(checkPage(page(text), own).length, text);
});

test('only the pictures of docs/public/images, and no symbolic links', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'picogit-docs-'));
  t.after(() => rm(dir, { recursive: true }));
  const [users, site] = [join(dir, 'public'), join(dir, 'site')];
  await mkdir(join(users, 'images'), { recursive: true });
  await mkdir(join(site, '_astro'), { recursive: true });
  await writeFile(join(dir, 'shots.json'), '[{ "file": "x.webp" }]');
  await writeFile(join(dir, 'secret.md'), '# Secret\n');
  await writeFile(join(users, 'README.md'), '# picogit\n\n![X](images/x.webp)\n\n## All\n\n- [L](linked.md)\n');
  await writeFile(join(users, 'images', 'x.webp'), 'inside');
  await symlink('../secret.md', join(users, 'linked.md'));
  await symlink('../../secret.md', join(users, 'images', 'y.webp'));
  const read = await readSources(users, join(dir, 'shots.json'));
  assert.deepEqual([...read.files.keys()], ['README.md']);
  assert.deepEqual(checkSources(read).sort(), ['README.md: there is no page linked.md', 'images/y.webp: a symbolic link', 'linked.md: a symbolic link']);
  await writeFile(join(site, '_astro', 'x.1.webp'), 'inside');
  await writeFile(join(site, '_astro', 'x.2.webp'), 'beside');
  await writeFile(join(site, 'index.html'), '<main><img src="/docs/_astro/x.1.webp" alt="X"><img src="/docs/_astro/x.2.webp" alt="X"></main>');
  const found = (await finish(site, { ...read, links: [] })).mistakes.filter((one) => one.startsWith('/docs/'));
  assert.deepEqual(found, ['/docs/: a picture that is not in docs/public/images: <img src="/docs/_astro/x.2.webp" alt="X">']);
});
