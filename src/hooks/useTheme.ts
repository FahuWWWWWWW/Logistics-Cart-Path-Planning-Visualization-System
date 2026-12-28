import { useState, useEffect } from 'react';

export type Theme = 'light' | 'dark' | 'system';

function getSystemTheme(): 'light' | 'dark' {
  if (typeof window === 'undefined') return 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

const THEME_KEY = 'workbench-theme';
const CONSTRUCTIVISM_MIGRATION_KEY = 'gc2027_theme_constructivism_v1';

function readInitialTheme(): Theme {
  if (typeof window === 'undefined') return 'light';
  if (!localStorage.getItem(CONSTRUCTIVISM_MIGRATION_KEY)) {
    localStorage.setItem(THEME_KEY, 'light');
    localStorage.setItem(CONSTRUCTIVISM_MIGRATION_KEY, '1');
    return 'light';
  }
  const saved = localStorage.getItem(THEME_KEY) as Theme | null;
  return saved === 'light' || saved === 'dark' || saved === 'system' ? saved : 'light';
}

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(readInitialTheme);
  const [systemPref, setSystemPref] = useState<'light' | 'dark'>(getSystemTheme);

  const effectiveTheme: 'light' | 'dark' = theme === 'system' ? systemPref : theme;

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', effectiveTheme === 'dark');
    root.setAttribute('data-theme', effectiveTheme);
    localStorage.setItem(THEME_KEY, theme);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', effectiveTheme === 'dark' ? '#1a1a1a' : '#f2e8d5');
    }
  }, [theme, effectiveTheme]);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = (e: MediaQueryListEvent) => {
      setSystemPref(e.matches ? 'dark' : 'light');
    };
    media.addEventListener('change', handler);
    return () => media.removeEventListener('change', handler);
  }, []);

  const cycleTheme = () => {
    setTheme((prev) => (prev === 'light' ? 'dark' : prev === 'dark' ? 'system' : 'light'));
  };

  return { theme, setTheme, cycleTheme, effectiveTheme };
}
