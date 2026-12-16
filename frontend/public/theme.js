// Applies the colour theme before the first paint (ci-ux 2.4.5). Loaded as a synchronous external
// script from <head> of both consoles; kept out of the HTML so no inline script is needed.
// Storage key per ci-ux 2.4.3: values light or dark; no value means follow prefers-color-scheme.
(function () {
  var KEY = 'acme.theme';
  var MODES = ['light', 'dark'];
  try {
    var url = new URL(window.location.href);
    var hand = url.searchParams.get('theme');
    if (hand !== null) {
      if (MODES.indexOf(hand) !== -1) localStorage.setItem(KEY, hand);
      url.searchParams.delete('theme');
      history.replaceState(history.state, '', url.pathname + url.search + url.hash);
    }
  } catch (e) {
    // no URL or no storage: the page follows the system preference
  }
  try {
    var stored = localStorage.getItem(KEY);
    if (MODES.indexOf(stored) !== -1) document.documentElement.setAttribute('data-theme', stored);
  } catch (e) {
    // no storage: the page follows the system preference
  }
})();
