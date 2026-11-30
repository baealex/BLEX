(() => {
  const chosen = /(?:^|;\s*)blex_theme=(light|dark)(?:;|$)/.exec(document.cookie)?.[1];
  const theme = chosen ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
})();
