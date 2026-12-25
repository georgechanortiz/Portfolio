// Project pages (robotics, extracurriculars): image/video carousels and the capability filter.
// Progressive enhancement only: every page is complete without this script.
(() => {
  'use strict';

  const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---- don't autoplay looping clips for viewers who asked for reduced motion ----
  if (reducedMotion()) {
    document.querySelectorAll('video[autoplay]').forEach(v => {
      v.autoplay = false;
      v.pause();
    });
  }

  // ---- carousel: a thumbnail swaps what the main slot shows ----
  document.addEventListener('click', e => {
    const thumb = e.target.closest('.thumbs button');
    if (!thumb) return;
    const media = thumb.closest('.media');
    const main = media.querySelector('.main');

    // Rebuild the main slot so it can hold either an image or a video.
    // Replacing the node also stops whatever was playing.
    main.replaceChildren();
    let el;
    if (thumb.dataset.type === 'video') {
      el = document.createElement('video');
      el.controls = true;
      el.loop = true;
      el.playsInline = true;
      el.preload = 'metadata';
      el.muted = true;                       // loop silently like a GIF...
      el.autoplay = !reducedMotion();        // ...unless the viewer asked for reduced motion
    } else {
      el = document.createElement('img');
      el.alt = thumb.dataset.cap || '';
    }
    el.src = thumb.dataset.src;              // set via property, so spaces need no escaping
    main.appendChild(el);

    media.querySelector('.cap').textContent = thumb.dataset.cap || '';
    media.querySelectorAll('.thumbs button').forEach(b =>
      b.setAttribute('aria-selected', String(b === thumb)));
  });

  // ---- capability filter ----
  const dropdown = document.getElementById('filterDropdown');
  const toggle   = document.getElementById('filterToggle');
  const menu     = document.getElementById('filterMenu');
  if (!dropdown || !toggle || !menu) return;

  const projects = [...document.querySelectorAll('.proj')];
  const label    = toggle.querySelector('.dropdown-label');
  const options  = [...menu.querySelectorAll('button')];
  const tally    = document.getElementById('tally');
  const empty    = document.getElementById('empty');

  function applyFilter(cap) {
    let shown = 0;
    let name  = 'All';
    projects.forEach(p => {
      const match = cap === 'all' || p.dataset.cap.split(' ').includes(cap);
      p.hidden = !match;
      if (match) shown++;
    });
    options.forEach(b => {
      const pressed = b.dataset.cap === cap;
      b.setAttribute('aria-pressed', String(pressed));
      if (pressed) name = b.textContent.trim();
    });
    label.textContent = `Filter: ${name}`;
    tally.textContent = `${shown} of ${projects.length} shown`;
    empty.hidden = shown > 0;
  }

  const openMenu  = () => { dropdown.classList.add('open');    toggle.setAttribute('aria-expanded', 'true'); };
  const closeMenu = () => { dropdown.classList.remove('open'); toggle.setAttribute('aria-expanded', 'false'); };

  toggle.addEventListener('click', () => {
    if (dropdown.classList.contains('open')) closeMenu(); else openMenu();
  });
  document.addEventListener('click', e => { if (!dropdown.contains(e.target)) closeMenu(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenu(); });
  options.forEach(b => b.addEventListener('click', () => { applyFilter(b.dataset.cap); closeMenu(); }));
  applyFilter('all');

  // If someone deep-links to a hidden project, reveal everything first.
  if (location.hash) {
    const target = document.querySelector(location.hash);
    if (target && target.classList.contains('proj')) applyFilter('all');
  }
})();
