// Sketch helper: a System / Light / Dark switch in the corner. Sets data-theme on <html>.
(() => {
  const root = document.documentElement;
  const box = document.createElement('div');
  box.className = 'theme-switch';
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', 'Theme');
  const choices = [['system', 'System'], ['light', 'Light'], ['dark', 'Dark']];
  const buttons = choices.map(([value, label]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.addEventListener('click', () => set(value));
    box.append(b);
    return [value, b];
  });
  function set(value) {
    if (value === 'system') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', value);
    for (const [v, b] of buttons) b.setAttribute('aria-pressed', String(v === value));
  }
  set(new URLSearchParams(location.search).get('theme') || root.getAttribute('data-theme') || 'system');
  document.addEventListener('DOMContentLoaded', () => document.body.append(box));
})();
