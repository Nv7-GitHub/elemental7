// Applies the saved light/dark preference before first paint.
(function () {
  var p = localStorage.getItem('e12-admin:theme');
  var dark = p === 'dark' || (p !== 'light' && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
})();
