(function () {
  try {
    var info = window.api && window.api.initialTheme;
    if (!info || typeof info.css !== 'string' || typeof info.id !== 'string') return;
    var style = document.createElement('style');
    style.id = 'sidetone-theme-tokens';
    style.textContent = info.css;
    document.head.appendChild(style);
    document.documentElement.dataset.theme = info.id;
  } catch (err) {
    /* The Default :root tokens in styles.css remain in place. */
  }
})();
