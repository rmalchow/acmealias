// The search of the documentation: Pagefind's index, which the build writes next to the pages. This is a file of its
// own, because the pages allow no inline script. Without the index (as in a development server) the box stays empty.
const input = document.getElementById('docs-find');
const results = document.getElementById('docs-results');
if (input && results) {
  let engine = null;
  const load = () => (engine ??= import('/docs/pagefind/pagefind.js').catch(() => null));
  const close = () => {
    results.hidden = true;
    results.replaceChildren();
  };
  input.addEventListener('input', async () => {
    const query = input.value.trim();
    const pagefind = await load();
    if (!pagefind || query === '') return close();
    const found = await pagefind.search(query);
    const hits = await Promise.all(found.results.slice(0, 8).map((result) => result.data()));
    results.replaceChildren(...hits.map((hit) => {
      const link = document.createElement('a');
      link.href = hit.url;
      link.textContent = hit.meta.title;
      const excerpt = document.createElement('p');
      excerpt.innerHTML = hit.excerpt; // Pagefind escapes the text and marks the words it found
      link.append(excerpt);
      return link;
    }));
    results.hidden = hits.length === 0;
    if (hits.length === 0) results.replaceChildren(Object.assign(document.createElement('p'), { textContent: 'Nothing found.' }));
  });
  input.addEventListener('keydown', (event) => { if (event.key === 'Escape') { input.value = ''; close(); } });
  document.addEventListener('click', (event) => { if (!event.target.closest('.find')) close(); });
}
