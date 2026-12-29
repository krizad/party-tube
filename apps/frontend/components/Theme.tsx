'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Moon, Sun } from 'lucide-react';
import { Toaster } from 'sonner';
import { useTranslation } from '@/lib/i18n';

type Theme = 'light' | 'dark';
const ThemeContext = createContext<{ theme: Theme; toggle: () => void } | null>(null);

function apply(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  return theme;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>('dark');

  useEffect(() => {
    const system = window.matchMedia('(prefers-color-scheme: light)');
    function sync() {
      let saved: string | null;
      try {
        saved = localStorage.getItem('partytube_theme');
      } catch {
        // Keep a manual choice in this tab even when storage is blocked.
        saved = document.documentElement.dataset.theme ?? null;
      }
      setTheme(apply(saved === 'light' || saved === 'dark' ? saved : system.matches ? 'light' : 'dark'));
    }
    function onStorage(event: StorageEvent) {
      if (event.key === 'partytube_theme' || event.key === null) sync();
    }
    sync();
    system.addEventListener?.('change', sync);
    window.addEventListener('storage', onStorage);
    return () => {
      system.removeEventListener?.('change', sync);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  function toggle() {
    const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    setTheme(apply(next));
    try { localStorage.setItem('partytube_theme', next); } catch { /* Session only. */ }
  }

  return (
    <ThemeContext.Provider value={{ theme, toggle }}>
      {children}
      <Toaster position="top-center" offset={76} mobileOffset={{ top: 70, left: 12, right: 12 }}
        theme={theme} toastOptions={{ className: 'party-toast' }} />
    </ThemeContext.Provider>
  );
}

export function ThemeToggle() {
  const { t } = useTranslation();
  const context = useContext(ThemeContext);
  if (!context) return null;
  const light = context.theme === 'light';
  const label = t(light ? 'switchDark' : 'switchLight');
  const Icon = light ? Moon : Sun;
  return (
    <button type="button" className="icon-btn" onClick={context.toggle} title={label} aria-label={label}>
      <Icon size={19} aria-hidden="true" />
    </button>
  );
}
