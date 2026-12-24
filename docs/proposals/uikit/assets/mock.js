/* Mock-only behaviour for the uikit proposal pages. Not part of the app.
 * Theme: the same contract as pico-uikit USAGE.md section 14: data-theme on <html>, the pick stored
 * under the kit's default key (kit.theme), and no pick means the system's mode.
 * Language: a mock switch that only changes the lang attribute and the label; no catalogue is loaded. */
(function () {
  var KEY = 'kit.theme';
  var root = document.documentElement;

  function applyStored() {
    var pick = null;
    try { pick = localStorage.getItem(KEY); } catch (e) { /* storage may be blocked in a file:// page */ }
    if (pick === 'light' || pick === 'dark') root.setAttribute('data-theme', pick);
    else root.removeAttribute('data-theme');
    var dark = root.getAttribute('data-theme') === 'dark' ||
      (!root.hasAttribute('data-theme') && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
    root.style.colorScheme = dark ? 'dark' : 'light';
    document.querySelectorAll('[data-mock-theme-label]').forEach(function (el) {
      el.textContent = dark ? 'Light mode' : 'Dark mode';
    });
  }

  window.mockToggleTheme = function () {
    var dark = root.getAttribute('data-theme') === 'dark' ||
      (!root.hasAttribute('data-theme') && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
    var next = dark ? 'light' : 'dark';
    root.setAttribute('data-theme', next);
    try { localStorage.setItem(KEY, next); } catch (e) { /* ignore */ }
    applyStored();
  };

  window.mockSetLang = function (tag, label) {
    root.setAttribute('lang', tag);
    document.querySelectorAll('[data-mock-lang-label]').forEach(function (el) { el.textContent = label; });
  };

  applyStored();
})();
