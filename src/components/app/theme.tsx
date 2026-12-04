'use client';

/**
 * Day / night theme. The dark palette is the default; the `light` class on
 * <html> switches to the day variant. An inline script in the root layout
 * applies the stored choice before the first paint, so there is no flash.
 */
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Moon, Sun } from 'lucide-react';

export type Theme = 'light' | 'dark';
export const THEME_KEY = 'balans-theme';

const ThemeContext = createContext<{ theme: Theme; toggle: () => void }>({ theme: 'dark', toggle: () => undefined });
export const useTheme = () => useContext(ThemeContext);

export function applyTheme(theme: Theme) {
  const root = document.documentElement;
  root.classList.toggle('light', theme === 'light');
  root.classList.toggle('dark', theme === 'dark');
}

function storedTheme(): Theme {
  try {
    const stored = localStorage.getItem(THEME_KEY);
    return stored === 'light' || stored === 'dark' ? stored : 'dark';
  } catch {
    return 'dark';
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>('dark');
  useEffect(() => {
    const initial = storedTheme();
    setTheme(initial);
    applyTheme(initial);
  }, []);
  const toggle = () =>
    setTheme((prev) => {
      const next: Theme = prev === 'light' ? 'dark' : 'light';
      try {
        localStorage.setItem(THEME_KEY, next);
      } catch {
        // private mode: the choice only lasts for this page
      }
      applyTheme(next);
      return next;
    });
  const value = useMemo(() => ({ theme, toggle }), [theme]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function ThemeToggle() {
  const { theme, toggle } = useTheme();
  return (
    <button onClick={toggle} className="rounded-full p-2 text-fg-muted hover:bg-surface-2 hover:text-fg" aria-label="Mavzuni almashtirish" title={theme === 'dark' ? 'Kunduzgi rejim' : 'Tungi rejim'}>
      {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
    </button>
  );
}
