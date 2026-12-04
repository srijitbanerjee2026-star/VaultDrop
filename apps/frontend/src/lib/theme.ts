import { useEffect, useState } from 'react';

/**
 * Theme preference: 'light', 'dark' or 'system' (follow the OS). Stored in localStorage; dark is the default.
 * public/theme-init.js applies it before first paint so there is no flash of the wrong theme.
 */
export type ThemePref = 'light' | 'dark' | 'system';

const KEY = 'vaultdrop.theme';
const media = window.matchMedia('(prefers-color-scheme: dark)');

export function getThemePref(): ThemePref {
  const v = localStorage.getItem(KEY);
  return v === 'light' || v === 'system' ? v : 'dark';
}

function apply(pref: ThemePref, animate: boolean) {
  const dark = pref === 'dark' || (pref === 'system' && media.matches);
  const root = document.documentElement;
  if (animate) {
    root.classList.add('theme-transition');
    window.setTimeout(() => root.classList.remove('theme-transition'), 250);
  }
  root.classList.toggle('dark', dark);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#10120F' : '#F4F3EC');
}

export function useTheme() {
  const [pref, setPref] = useState<ThemePref>(getThemePref);

  useEffect(() => {
    if (pref !== 'system') return;
    const onChange = () => apply('system', true);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [pref]);

  const set = (next: ThemePref) => {
    localStorage.setItem(KEY, next);
    apply(next, true);
    setPref(next);
  };

  return { pref, setPref: set };
}
