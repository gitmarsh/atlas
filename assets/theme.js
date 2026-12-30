/* Light or dark, set before anything is drawn. A file of its own in the head: the page allows no script inside itself. */
(function () {
  var look = '';
  try {
    if (/\/portal\.html$/.test(location.pathname)) look = localStorage.getItem('atlas-portal-look');
    else if (!/\/(share|article)\.html$/.test(location.pathname)) look = (JSON.parse(localStorage.getItem('docs-proto-v1') || '{}').prefs || {}).theme;
  } catch (e) { /* the system decides */ }
  document.documentElement.setAttribute('data-theme', look || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
})();
