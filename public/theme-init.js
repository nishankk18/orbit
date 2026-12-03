// Apply the saved theme before first paint so dark mode never flashes white. Loaded as a file
// (not inline) so the Content Security Policy can forbid inline scripts.
try {
  var t = localStorage.getItem('orbit.theme');
  var dark = t === 'dark' || ((!t || t === 'system') && matchMedia('(prefers-color-scheme: dark)').matches);
  if (dark) document.documentElement.classList.add('dark');
} catch (e) {}
