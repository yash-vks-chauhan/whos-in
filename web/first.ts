// Runs before the first paint, so a page in the dark or sea look never starts white.
{
  let theme: unknown;
  try { theme = JSON.parse(localStorage.getItem('whos-in-2') ?? '{}')?.theme; } catch { /* the light look */ }
  const root = document.documentElement;
  root.style.background = theme === 'dark' ? '#0f1115' : theme === 'sea' ? '#dfeeea' : '#f4f5f7';
  root.style.colorScheme = theme === 'dark' ? 'dark' : 'light';
  // The website opens inside the glass. Its colours stand here until the page itself can draw them.
  let seen: string | null = '1';
  try { seen = sessionStorage.getItem('whos-in:opened'); } catch { /* it does not open then */ }
  if (location.pathname === '/' && !location.hash && !seen && innerWidth > 760 && innerHeight >= 560 && !matchMedia('(prefers-reduced-motion: reduce)').matches)
    root.classList.add('sp-first');
}
