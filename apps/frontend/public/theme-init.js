// Runs before the app renders so the page never flashes the wrong theme.
// External file (not inline) so it is allowed by the Content-Security-Policy `script-src 'self'`.
// Dark ("Obsidian") is the default; users can choose light or follow the system.
(function () {
  try {
    var pref = localStorage.getItem('vaultdrop.theme') || 'dark';
    var dark = pref === 'dark' || (pref === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    if (dark) document.documentElement.classList.add('dark');
  } catch (e) {
    document.documentElement.classList.add('dark');
  }
})();
