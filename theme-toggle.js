// Light / dark mode switch in the header.
// The tiny inline script in each page's <head> has already set <html data-theme> (saved choice, or the system
// setting) before the CSS painted, so there is no flash. This file wires up the button and keeps it in sync.
(() => {
  'use strict';

  const KEY = 'theme';
  const root = document.documentElement;
  const media = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : null;
  const reduced = window.matchMedia ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  const buttons = [...document.querySelectorAll('.theme-toggle')];
  let animTimer = 0;

  function saved() {
    try {
      const t = localStorage.getItem(KEY);
      return t === 'light' || t === 'dark' ? t : null;
    } catch (e) { return null; }
  }
  const current = () => (root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');

  function sync() {
    const dark = current() === 'dark';
    const label = dark ? 'Switch to light mode' : 'Switch to dark mode';
    for (const b of buttons) {
      b.setAttribute('aria-pressed', String(dark));
      b.setAttribute('aria-label', label);
      b.title = label;
    }
  }

  function apply(theme, animate) {
    if (animate && !(reduced && reduced.matches)) {
      root.classList.add('theme-anim');      // colours ease for a moment, then the class goes away
      clearTimeout(animTimer);
      animTimer = setTimeout(() => root.classList.remove('theme-anim'), 350);
    }
    root.setAttribute('data-theme', theme);
    sync();
  }

  if (!root.hasAttribute('data-theme')) apply(saved() || (media && media.matches ? 'dark' : 'light'));

  for (const b of buttons) {
    b.hidden = false;                        // the switch only shows when this script runs
    b.addEventListener('click', () => {
      const next = current() === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem(KEY, next); } catch (e) { /* storage blocked: still switch for this visit */ }
      apply(next, true);
    });
  }

  // follow the system setting until the visitor picks one
  if (media) {
    const onChange = e => { if (!saved()) apply(e.matches ? 'dark' : 'light', true); };
    if (media.addEventListener) media.addEventListener('change', onChange);
    else if (media.addListener) media.addListener(onChange);
  }
  sync();
})();
