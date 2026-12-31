// The docs search: Pagefind's index, built with the site (see package.json), searched in the reader's browser.
// It is an external file because the server forbids inline scripts. Nothing here calls a server but /docs/pagefind/.
const input = document.getElementById('search-input');
const list = document.getElementById('search-results');
let pagefind = null;

async function load() {
  if (!pagefind) {
    pagefind = await import('/docs/pagefind/pagefind.js');
    await pagefind.options({ baseUrl: '/docs/' });
  }
  return pagefind;
}

function show(items) {
  list.replaceChildren(...items.map((item) => {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = item.url;
    a.textContent = item.meta?.title ?? item.url;
    const excerpt = document.createElement('p');
    excerpt.innerHTML = item.excerpt; // Pagefind escapes the page text and marks the matches itself.
    li.append(a, excerpt);
    return li;
  }));
  list.hidden = items.length === 0;
}

let run = 0;
input.addEventListener('input', async () => {
  const query = input.value.trim();
  const id = ++run;
  if (!query) { list.hidden = true; list.replaceChildren(); return; }
  const p = await load();
  const found = await p.search(query);
  const items = await Promise.all(found.results.slice(0, 8).map((r) => r.data()));
  if (id === run) show(items);
});

input.closest('form').addEventListener('submit', (event) => event.preventDefault());
input.addEventListener('keydown', (event) => { if (event.key === 'Escape') { input.value = ''; list.hidden = true; } });
