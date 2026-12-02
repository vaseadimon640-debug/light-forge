/**
 * Theme preference: `system` (default) follows the operating system; `light` and `dark` are explicit.
 * The resolved theme is written to `<html data-theme>`, which every stylesheet reads via tokens.css.
 */
export type ThemePreference = 'system' | 'light' | 'dark';

export const themeKey = 'light-forge-theme';
const darkQuery = '(prefers-color-scheme: dark)';

/** Runs before first paint (inline in layout.tsx) so the page never flashes the wrong theme. */
export const themeBootScript =
  `try{var p=localStorage.getItem('${themeKey}');var d=p==='dark'||(p!=='light'&&matchMedia('${darkQuery}').matches);` +
  `document.documentElement.dataset.theme=d?'dark':'light'}catch(e){}`;

export function readThemePreference(): ThemePreference {
  try {
    const stored = localStorage.getItem(themeKey);
    return stored === 'light' || stored === 'dark' ? stored : 'system';
  } catch {
    return 'system';
  }
}

export function resolveTheme(preference: ThemePreference): 'light' | 'dark' {
  if (preference !== 'system') return preference;
  return typeof matchMedia === 'function' && matchMedia(darkQuery).matches ? 'dark' : 'light';
}

/** Applies and stores the preference. Returns false when the browser refused to store it. */
export function applyThemePreference(preference: ThemePreference): boolean {
  document.documentElement.dataset.theme = resolveTheme(preference);
  try {
    if (preference === 'system') localStorage.removeItem(themeKey);
    else localStorage.setItem(themeKey, preference);
    return true;
  } catch {
    return false;
  }
}

/** Keeps `system` in sync with the operating system while the app is open. */
export function watchSystemTheme(): () => void {
  if (typeof matchMedia !== 'function') return () => undefined;
  const query = matchMedia(darkQuery);
  const sync = () => {
    if (readThemePreference() === 'system') document.documentElement.dataset.theme = query.matches ? 'dark' : 'light';
  };
  query.addEventListener('change', sync);
  return () => query.removeEventListener('change', sync);
}
