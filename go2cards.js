// Homepage project cards: three tall cards, each with its OWN real Unitree Go2 (official meshes,
// Files/Go2Model/go2.json) in its own three.js scene: deep mud, vines, balance beam.
// A card is dimmed and paused on a still frame; hovering or focusing it brightens it and plays the animation.
// Touch devices (no hover) play whenever a card is on screen; reduced-motion keeps the still frame.
// Each card is a real <a>, so it links to its project with or without this script.
(() => {
  'use strict';

  const cards = [...document.querySelectorAll('.pcard[data-scene]')];
  if (!cards.length) return;
  const noScene = c => c.classList.add('pcard--static');
  if (!window.THREE) { cards.forEach(noScene); return; }
  const motionMQ = matchMedia('(prefers-reduced-motion: reduce)'), touchMQ = matchMedia('(hover: none)');
  const reduced = () => motionMQ.matches;

  fetch('Files/Go2Model/go2.json').then(r => { if (!r.ok) throw 0; return r.json(); }).then(MODEL => {
    const G = buildGeometry(MODEL);
    for (const card of cards) {
      try { setup(card, G); } catch (e) { noScene(card); console.warn('Go2 card scene failed', e); }
    }
  }).catch(() => cards.forEach(noScene));

  function buildGeometry(MODEL) {
    const b64 = (s, T) => { const bin = atob(s), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i); return new T(u8.buffer); };
    const G = {};
    for (const name of Object.keys(MODEL)) {
      const m = MODEL[name], grp = [];
      for (const g of m.g) {
        const q = b64(g.v, Uint16Array), pos = new Float32Array(q.length);
        for (let i = 0; i < q.length; i++) pos[i] = m.min[i % 3] + q[i] / 65535 * (m.max[i % 3] - m.min[i % 3]);
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geo.setIndex(new THREE.BufferAttribute(b64(g.i, g.nv > 65535 ? Uint32Array : Uint16Array), 1));
        geo.computeVertexNormals();
        grp.push({ geo, color: g.c });
      }
      G[name] = grp;
    }
    return G;
  }

  // plays only while the card is on screen AND hovered / keyboard-focused (or on touch devices)
  function setup(card, G) {
    const ctl = createScene(card.querySelector('canvas'), card.dataset.scene, G);
    let hov = false, foc = false, vis = false;
    const sync = () => {
      const live = !reduced() && vis && (hov || foc || touchMQ.matches);
      card.classList.toggle('is-live', live);
      ctl.setPlaying(live);
    };
    card.addEventListener('pointerenter', () => { hov = true; sync(); });
    card.addEventListener('pointerleave', () => { hov = false; sync(); });
    card.addEventListener('focusin', () => { foc = card.matches(':focus-visible'); sync(); });
    card.addEventListener('focusout', () => { foc = false; sync(); });
    new IntersectionObserver(([en]) => { vis = en.isIntersecting; sync(); }, { threshold: 0.15 }).observe(card);
    const onChange = () => { if (reduced()) ctl.poster(); sync(); };
    motionMQ.addEventListener?.('change', onChange);
    touchMQ.addEventListener?.('change', sync);
  }

  function createScene(canvas, kind, G) {
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    const HAS = { mud: kind === 'mud', vines: kind === 'vines', beam: kind === 'beam' }, FAR = 1e3;

    // ---- constants (meters; Unitree Go2 dimensions from its URDF) ----
    const HIP_X = 0.1934, HIP_Y = 0.0465, THIGH_D = 0.0955, L1 = 0.213, L2 = 0.213;
    const FOOT_R = 0.022, STAND = 0.30, STRIDE = 0.42;
    const BEAM_H = 0.28, BEAM_W = 0.15, BEAM_T = 0.04, RAMP = 0.7, MUD_SINK = 0.13, MUD_HALF = 0.8;
    const SPEED = { free: 0.7, mud: 0.38, vines: 0.5, beam: 0.45 };
    // each card has just its own obstacle (the others are parked far away and never trigger)
    const m0 = HAS.mud ? 1.2 : FAR, m1 = HAS.mud ? 4.2 : FAR, v0 = HAS.vines ? 1.2 : FAR, v1 = HAS.vines ? 3.85 : FAR;
    const r0 = HAS.beam ? 1.2 : FAR, b0 = r0 + RAMP, e1 = r0 + 3.55, b1 = e1 - RAMP;
    const START = 0, END = (HAS.mud ? m1 : HAS.vines ? v1 : e1) + 1.6;
    const POSTER_X = HAS.mud ? m0 + 1.5 : HAS.vines ? v0 + 0.95 : b0 + 1.0;   // a good moment for the still frame

    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const ease = t => t * t * (3 - 2 * t);
    const lerp = (a, b, t) => a + (b - a) * t;
    // Seeded PRNG so the vines, leaves and splashes look identical on every loop and page load
    function mulberry32(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
    const VINE_SEED = 20260611, SIM_SEED = 7, STEP = 1 / 120; // fixed simulation step
    let rng = mulberry32(VINE_SEED);
    const rand = (a, b) => a + rng() * (b - a);

    function groundH(x) {
      if (x <= r0) return 0;
      if (x < b0) return BEAM_H * (x - r0) / RAMP;
      if (x <= b1) return BEAM_H;
      if (x < e1) return BEAM_H * (1 - (x - b1) / RAMP);
      return 0;
    }
    const inMud = x => x > m0 && x < m1;
    const inVines = x => x > v0 - 0.1 && x < v1 + 0.1;
    const zoneAt = x => inMud(x) ? 'mud' : inVines(x) ? 'vines' : (x > r0 && x < e1) ? 'beam' : 'free';
    const latOf = x => lerp(0.142, 0.035, clamp(groundH(x) / BEAM_H, 0, 1)); // feet pull in onto the beam

    // ---- renderer / scene ----
    renderer.setClearColor(0x1c1c1d, 1);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 60);
    scene.add(new THREE.HemisphereLight(0xdfe8f2, 0x2a2018, 0.85));
    const sun = new THREE.DirectionalLight(0xfff2e0, 1.0);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.left = -2.5; sun.shadow.camera.right = 2.5; sun.shadow.camera.top = 2.5; sun.shadow.camera.bottom = -2.5;
    sun.shadow.camera.near = 0.5; sun.shadow.camera.far = 12; sun.shadow.bias = -0.0006;
    scene.add(sun, sun.target);

    // floor
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 8), new THREE.MeshStandardMaterial({ color: 0x27282b, roughness: 0.95 }));
    floor.rotation.x = -Math.PI / 2; floor.position.set(7, 0, 0); floor.receiveShadow = true; scene.add(floor);
    const grid = new THREE.GridHelper(60, 120, 0x3a3d41, 0x2e3033);
    grid.position.set(7, 0.001, 0); grid.scale.z = 8 / 60; scene.add(grid);

    // mossy ground under the vines
    const ANCHOR_Z = 0.98; // the vines are tied to trunks/stumps this far out on either side of the lane
    const moss = new THREE.Mesh(new THREE.PlaneGeometry(v1 - v0 + 0.7, 2 * ANCHOR_Z + 0.5), new THREE.MeshStandardMaterial({ color: 0x232a1d, roughness: 1 }));
    moss.rotation.x = -Math.PI / 2; moss.position.set((v0 + v1) / 2, 0.002, 0); moss.receiveShadow = true; if (HAS.vines) scene.add(moss);

    // ---- mud pit: a flat, glossy surface (the feet sink straight into it, no dents) ----
    const MLEN = m1 - m0;
    const mudGeo = new THREE.PlaneGeometry(MLEN, 2 * MUD_HALF, 150, 40);
    mudGeo.rotateX(-Math.PI / 2);
    {
      const pos = mudGeo.attributes.position, col = new Float32Array(pos.count * 3), c = new THREE.Color(0x5a4430);
      for (let i = 0; i < pos.count; i++) { pos.setY(i, 0); col[3 * i] = c.r; col[3 * i + 1] = c.g; col[3 * i + 2] = c.b; }
      mudGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      mudGeo.computeVertexNormals();
    }
    const mud = new THREE.Mesh(mudGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.05 }));
    mud.position.set((m0 + m1) / 2, 0.004, 0); mud.receiveShadow = true; if (HAS.mud) scene.add(mud);
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x2b2118, roughness: 0.9 });
    for (const sgn of [-1, 1]) {
      const w = new THREE.Mesh(new THREE.BoxGeometry(MLEN + 0.1, 0.08, 0.06), wallMat);
      w.position.set((m0 + m1) / 2, 0.03, sgn * (MUD_HALF + 0.03)); w.castShadow = true; w.receiveShadow = true; if (HAS.mud) scene.add(w);
    }
    for (const x of [m0 - 0.03, m1 + 0.03]) {
      const w = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.08, 2 * MUD_HALF + 0.12), wallMat);
      w.position.set(x, 0.03, 0); w.castShadow = true; w.receiveShadow = true; if (HAS.mud) scene.add(w);
    }

    // ---- beam ----
    const metal = new THREE.MeshStandardMaterial({ color: 0x9aa3ab, roughness: 0.45, metalness: 0.5 });
    const post = new THREE.MeshStandardMaterial({ color: 0x2d3135, roughness: 0.8 });
    function plank(len, x, y, rotZ) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(len, BEAM_T, BEAM_W), metal);
      m.position.set(x, y, 0); m.rotation.z = rotZ; m.castShadow = true; m.receiveShadow = true; scene.add(m);
    }
    if (HAS.beam) {
      const a = Math.atan2(BEAM_H, RAMP), Lr = Math.hypot(RAMP, BEAM_H), nx = Math.sin(a), ny = Math.cos(a);
      plank(Lr, (r0 + b0) / 2 + nx * BEAM_T / 2, BEAM_H / 2 - ny * BEAM_T / 2, a);
      plank(b1 - b0, (b0 + b1) / 2, BEAM_H - BEAM_T / 2, 0);
      plank(Lr, (b1 + e1) / 2 - nx * BEAM_T / 2, BEAM_H / 2 - ny * BEAM_T / 2, -a);
      for (let x = b0 + 0.2; x < b1; x += 0.9) {
        const p = new THREE.Mesh(new THREE.BoxGeometry(0.06, BEAM_H - BEAM_T, 0.06), post);
        p.position.set(x, (BEAM_H - BEAM_T) / 2, 0); p.castShadow = true; scene.add(p);
      }
      for (const x of [(r0 + b0) / 2, (b1 + e1) / 2]) {
        const p = new THREE.Mesh(new THREE.BoxGeometry(0.06, BEAM_H / 2 - BEAM_T, 0.06), post);
        p.position.set(x, (BEAM_H / 2 - BEAM_T) / 2, 0); p.castShadow = true; scene.add(p);
      }
    }

    // Leg joint angles for the foot target, plus world positions of the thigh joint, knee and foot
    // (the vines use these as capsules to wrap around).
    function legIK(leg) {
      const c = Math.cos(R.pitch), s = Math.sin(R.pitch);
      const dx = leg.fx - R.x, dy = leg.fy - R.y;
      const px = dx * c + dy * s - leg.hx, pzUp = -dx * s + dy * c, py = -leg.fz - leg.hy;
      const d = leg.sideR * THIGH_D;
      const h = Math.sqrt(Math.max(1e-4, py * py + pzUp * pzUp - d * d));
      const q0 = Math.atan2(pzUp, py) - Math.atan2(-h, d);
      const D = clamp(Math.hypot(px, h), Math.abs(L1 - L2) + 0.02, (L1 + L2) * 0.998);
      const q2 = -Math.acos(clamp((D * D - L1 * L1 - L2 * L2) / (2 * L1 * L2), -1, 1));
      const delta = Math.atan2(L2 * Math.sin(q2), L1 + L2 * Math.cos(q2));
      const q1 = Math.atan2(-px, h) - delta;
      leg.q0 = q0; leg.q1 = q1; leg.q2 = q2;
      const sq = Math.sin(q0), cq = Math.cos(q0);
      // base frame (x fwd, y left, z up) -> world (x, y up, z = -left), with body pitch
      const toW = (bx, by, bz, out) => out.set(R.x + bx * c - bz * s, R.y + bx * s + bz * c, -by);
      toW(leg.hx, leg.hy + d * cq, d * sq, leg.tw);
      toW(leg.hx - L1 * Math.sin(q1), leg.hy + d * cq + L1 * Math.cos(q1) * sq, d * sq - L1 * Math.cos(q1) * cq, leg.kw);
      leg.fp.set(leg.fx, leg.fy, leg.fz);
      toW(leg.hx, leg.hy, 0, leg.hw);
    }

    // ---- vines: strands lying across the Go2's path (long axis along z) ----
    // Each strand is a pinned-at-both-ends rope: a spring pulls it back to its resting arch, a hooked foot
    // drags it, and every part of the robot (thigh, calf, foot, hip, body, head) pushes it out of the way,
    // so strands drape around legs instead of passing through them and spring back when released.
    const vineMats = [0x2f4a22, 0x3b5a29, 0x4a6e32, 0x355026].map(c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.8 }));
    const leafGeo = new THREE.SphereGeometry(1, 8, 6);
    const vines = [], M = 96, _pp = new THREE.Vector3();
    // rope dynamics: a taut string (wave equation along the strand, Omega in nodes/s) pinned at the real ties,
    // so a pull on any point is carried by the whole strand, straight back to the trunk and stump
    const OM2 = 672 * 672, KREST = 57, DAMP = 6, KT = 2500, KTD = 2 * Math.sqrt(2500), NSUB = 8;
    // Each strand is tied to a trunk on the far side (z < 0) and a stump on the near side (z > 0): its ends are
    // pinned at the ties and it sags down to foot height across the lane.
    const vBaseX = (v, z) => { const t = (z - v.zc) / v.zr; const e = Math.max(0, 1 - t * t); return lerp(v.xF, v.xN, (t + 1) / 2) + v.bow * e + v.wob * Math.sin(z * 3 + v.ph) * e * e; };
    const vBaseY = (v, z) => { const t = clamp((z - v.zc) / v.zr, -1, 1); return Math.max(0.012, lerp(v.hF, v.hN, (t + 1) / 2) - v.sag * (1 - t * t)); };
    // ---- trunks, stumps and rocks the vines are tied to ----
    const barkMats = [0x3b2d21, 0x33271c, 0x44342a].map(c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.95 }));
    const rockMats = [0x4b4a47, 0x3d3d3b].map(c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.9, flatShading: true }));
    const rockGeo = new THREE.IcosahedronGeometry(1, 0), knotGeo = new THREE.TorusGeometry(1, 0.1, 6, 16);
    const shadowed = m => { m.castShadow = true; m.receiveShadow = true; return m; };
    // returns the trunk radius at the tie height (strand ends are pinned on its surface)
    function makeTrunk(x, z, rt, h, tie, far, mat) {
      const g = new THREE.Group(); g.position.set(x, 0, z);
      const bark = barkMats[Math.floor(rand(0, 3))], h1 = far ? h * rand(0.5, 0.6) : h;
      const lower = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(rt * 0.88, rt * 1.12, h1, 9), bark)); lower.position.y = h1 / 2; g.add(lower);
      const flare = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(rt * 1.1, rt * 1.55, 0.07, 9), bark)); flare.position.y = 0.035; g.add(flare);
      if (far) { // gnarled: a leaning upper section and a broken branch stub
        const h2 = h - h1, up = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(rt * 0.6, rt * 0.86, h2, 9), bark));
        up.position.set(rand(-0.02, 0.02), h1 + h2 / 2 - 0.01, rand(-0.02, 0.02)); up.rotation.z = rand(-0.14, 0.14); up.rotation.x = rand(-0.1, 0.1); g.add(up);
        const br = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(rt * 0.22, rt * 0.3, 0.2, 6), bark));
        br.position.set(rand(-1, 1) * rt * 1.1, h1 + h2 * 0.35, 0); br.rotation.z = (br.position.x < 0 ? 1 : -1) * rand(0.9, 1.2); g.add(br);
      }
      const rTie = rt * (1.12 - 0.24 * tie / h1);                 // radius of the lower section at the tie
      for (let q = 0; q < 2; q++) {                                  // two turns of vine wrapped around the trunk
        const kn = shadowed(new THREE.Mesh(knotGeo, mat)); kn.scale.set(rTie + 0.007, rTie + 0.007, 0.07);
        kn.position.y = tie + q * 0.028; kn.rotation.x = Math.PI / 2 + (q ? 0.35 : 0); kn.rotation.y = q ? rand(0, 3) : 0; kn.scale.z = 0.08; g.add(kn);
      }
      for (let q = 0; q < 2; q++) { // rocks at the base, kept out of the lane
        const rs = rand(0.04, 0.085), rk = shadowed(new THREE.Mesh(rockGeo, rockMats[q]));
        rk.scale.set(rs * rand(1, 1.5), rs * 0.7, rs); rk.position.set(rand(-0.3, 0.3), rs * 0.35, (far ? -1 : 1) * rand(0.05, 0.22) + (far ? 0 : 0.1)); rk.rotation.y = rand(0, 3); g.add(rk);
      }
      scene.add(g);
      return rTie;
    }
    if (HAS.vines) {
      const N = 6, span = (v1 - v0 - 0.3) / N;
      for (let i = 0; i < N; i++) {
        const x0 = v0 + 0.15 + (i + rand(0.1, 0.9)) * span, mat = vineMats[i % 4];
        const rtF = rand(0.07, 0.1), rtN = rand(0.065, 0.09), xF = x0 + rand(-0.06, 0.06), xN = x0 + rand(-0.06, 0.06);
        const hF = rand(0.2, 0.3), hN = rand(0.17, 0.27);
        const rF = makeTrunk(xF, -ANCHOR_Z, rtF, rand(0.55, 0.85), hF, true, mat);
        const rN = makeTrunk(xN, ANCHOR_Z, rtN, rand(0.34, 0.44), hN, false, mat);
        const zF = -(ANCHOR_Z - rF + 0.004), zN = ANCHOR_Z - rN + 0.004, H = rand(0.097, 0.162);
        const v = {
          x0, xF, xN, hF, hN, zc: (zF + zN) / 2, zr: (zN - zF) / 2, sag: (hF + hN) / 2 - H,
          bow: rand(-0.12, 0.12), wob: rand(0.008, 0.03), ph: rand(0, 6.28), r: rand(0.009, 0.016),
          hook: null, active: false, rebuild: true, leaves: [], mat,
          rx: new Float64Array(M + 1), ry: new Float64Array(M + 1), rz: new Float64Array(M + 1),
          d: new Float64Array(3 * (M + 1)), vd: new Float64Array(3 * (M + 1)), dOld: new Float64Array(3 * (M + 1)),
        };
        for (let k = 0; k <= M; k++) {
          const z = v.zc + (2 * k / M - 1) * v.zr;
          v.rx[k] = vBaseX(v, z); v.ry[k] = Math.max(v.r, vBaseY(v, z)); v.rz[k] = z;
        }
        v.mesh = new THREE.Mesh(new THREE.BufferGeometry(), v.mat); v.mesh.castShadow = true; v.mesh.frustumCulled = false; scene.add(v.mesh);
        for (let k = 0; k < 7; k++) {
          const lf = new THREE.Mesh(leafGeo, vineMats[(i + k) % 4]);
          lf.scale.set(0.035, 0.006, 0.02); lf.rotation.y = rand(0, 3); lf.castShadow = true; scene.add(lf);
          v.leaves.push({ u: rand(0.1, 0.9), side: k % 2 ? 1 : -1, m: lf });
        }
        vines.push(v);
      }
    }
    rng = mulberry32(SIM_SEED);

    // body colliders in the base frame: x forward, up, lateral half-width
    const BOX_SHELL = { x0: -0.128, x1: 0.25, u0: -0.075, u1: 0.085, l: 0.085 };
    const BOX_HEAD = { x0: 0.25, x1: 0.332, u0: -0.097, u1: 0.05, l: 0.07 };
    // push point P out of the capsule A-B (radius rad); the strand can't be pushed into the ground,
    // so under a planted foot it slides out sideways instead
    function pushCap(P, A, B, rad, vr) {
      const abx = B.x - A.x, aby = B.y - A.y, abz = B.z - A.z, l2 = abx * abx + aby * aby + abz * abz;
      const t = l2 > 1e-12 ? clamp(((P.x - A.x) * abx + (P.y - A.y) * aby + (P.z - A.z) * abz) / l2, 0, 1) : 0;
      const cx = A.x + abx * t, cy = A.y + aby * t, cz = A.z + abz * t;
      let nx = P.x - cx, ny = P.y - cy, nz = P.z - cz;
      const d = Math.hypot(nx, ny, nz);
      if (d >= rad) return;
      if (d < 1e-6) { nx = 0; ny = 1; nz = 0; } else { nx /= d; ny /= d; nz /= d; }
      let px = cx + nx * rad, py = cy + ny * rad, pz = cz + nz * rad;
      if (py < vr) {
        py = vr;
        const dy = py - cy, h2 = rad * rad - dy * dy;
        let hx = nx, hz = nz * 0.25, hl = Math.hypot(hx, hz);
        if (hl < 1e-4) { hx = P.x >= cx ? 1 : -1; hz = 0; hl = 1; }
        const sd = h2 > 0 ? Math.sqrt(h2) : 0;
        px = cx + hx / hl * sd; pz = cz + hz / hl * sd;
      }
      P.set(px, py, pz);
    }
    function pushBox(P, b, rad) {
      const c = Math.cos(R.pitch), s = Math.sin(R.pitch), dx = P.x - R.x, dy = P.y - R.y;
      if (dx > 0.6 || dx < -0.5) return;
      let bx = dx * c + dy * s, bu = -dx * s + dy * c, bl = -P.z;
      const qx = clamp(bx, b.x0, b.x1), qu = clamp(bu, b.u0, b.u1), ql = clamp(bl, -b.l, b.l);
      const nx = bx - qx, nu = bu - qu, nl = bl - ql, d = Math.hypot(nx, nu, nl);
      if (d >= rad) return;
      if (d > 1e-6) { const k = rad / d; bx = qx + nx * k; bu = qu + nu * k; bl = ql + nl * k; }
      else {
        const ds = [bx - b.x0, b.x1 - bx, bu - b.u0, b.u1 - bu, bl + b.l, b.l - bl];
        let m = 0; for (let i = 1; i < 6; i++) if (ds[i] < ds[m]) m = i;
        if (m === 0) bx = b.x0 - rad; else if (m === 1) bx = b.x1 + rad; else if (m === 2) bu = b.u0 - rad; else if (m === 3) bu = b.u1 + rad; else if (m === 4) bl = -b.l - rad; else bl = b.l + rad;
      }
      P.set(R.x + bx * c - bu * s, R.y + bx * s + bu * c, -bl);
    }
    function collideStrand(v) {
      const d = v.d, hl = v.hook ? v.hook.leg : null, kc = v.hook ? v.hook.kc : -1;
      for (let k = 1; k < M; k++) {
        if (k === kc) continue;
        _pp.set(v.rx[k] + d[3 * k], v.ry[k] + d[3 * k + 1], v.rz[k] + d[3 * k + 2]);
        for (const leg of LEGS) {
          if (leg === hl) continue;            // a hooked foot is caught in its loop, not colliding with it
          for (const c of leg.cols) pushCap(_pp, c.A, c.B, c.r + v.r, v.r);
        }
        pushBox(_pp, BOX_SHELL, v.r); pushBox(_pp, BOX_HEAD, v.r);
        if (_pp.y < v.r) _pp.y = v.r;
        d[3 * k] = _pp.x - v.rx[k]; d[3 * k + 1] = _pp.y - v.ry[k]; d[3 * k + 2] = _pp.z - v.rz[k];
      }
    }
    // closest points between segments P1-Q1 and P2-Q2 (Ericson); returns s on the first, t on the second
    let _s = 0, _t = 0;
    function segSeg(p1x, p1y, p1z, q1x, q1y, q1z, p2x, p2y, p2z, q2x, q2y, q2z) {
      const d1x = q1x - p1x, d1y = q1y - p1y, d1z = q1z - p1z, d2x = q2x - p2x, d2y = q2y - p2y, d2z = q2z - p2z;
      const rx = p1x - p2x, ry = p1y - p2y, rz = p1z - p2z;
      const a = d1x * d1x + d1y * d1y + d1z * d1z, e = d2x * d2x + d2y * d2y + d2z * d2z, f = d2x * rx + d2y * ry + d2z * rz;
      let s = 0, t = 0;
      if (a < 1e-12 && e < 1e-12) { _s = 0; _t = 0; return; }
      if (a < 1e-12) { t = clamp(f / e, 0, 1); }
      else {
        const c = d1x * rx + d1y * ry + d1z * rz;
        if (e < 1e-12) { s = clamp(-c / a, 0, 1); }
        else {
          const b = d1x * d2x + d1y * d2y + d1z * d2z, den = a * e - b * b;
          s = den > 1e-12 ? clamp((b * f - c * e) / den, 0, 1) : 0;
          t = (b * s + f) / e;
          if (t < 0) { t = 0; s = clamp(-c / a, 0, 1); } else if (t > 1) { t = 1; s = clamp((b - c) / a, 0, 1); }
        }
      }
      _s = s; _t = t;
    }
    // strand segments (not just the nodes) must not cut through a capsule between two nodes
    function collideSegments(v) {
      const d = v.d, hl = v.hook ? v.hook.leg : null, kc = v.hook ? v.hook.kc : -1;
      for (let k = 0; k < M; k++) {
        const i = 3 * k, j = i + 3;
        const ax = v.rx[k] + d[i], ay = v.ry[k] + d[i + 1], az = v.rz[k] + d[i + 2];
        const bx = v.rx[k + 1] + d[j], by = v.ry[k + 1] + d[j + 1], bz = v.rz[k + 1] + d[j + 2];
        const minx = Math.min(ax, bx), maxx = Math.max(ax, bx), minz = Math.min(az, bz), maxz = Math.max(az, bz), maxy = Math.max(ay, by);
        for (const leg of LEGS) {
          if (leg === hl) continue;
          for (const c of leg.cols) {
            const rad = c.r + v.r;
            if (Math.max(c.A.x, c.B.x) + rad < minx || Math.min(c.A.x, c.B.x) - rad > maxx || Math.max(c.A.z, c.B.z) + rad < minz || Math.min(c.A.z, c.B.z) - rad > maxz || Math.min(c.A.y, c.B.y) - rad > maxy) continue;
            segSeg(ax, ay, az, bx, by, bz, c.A.x, c.A.y, c.A.z, c.B.x, c.B.y, c.B.z);
            const s = _s, t = _t;
            const sx = ax + (bx - ax) * s, sy = ay + (by - ay) * s, sz = az + (bz - az) * s;
            const cx = c.A.x + (c.B.x - c.A.x) * t, cy = c.A.y + (c.B.y - c.A.y) * t, cz = c.A.z + (c.B.z - c.A.z) * t;
            let nx = sx - cx, ny = sy - cy, nz = sz - cz;
            const dist = Math.hypot(nx, ny, nz);
            if (dist >= rad) continue;
            let px, py, pz;
            if (ny < 0 && sy - v.r < 0.012) {
              // resting on the ground under the part: slide out sideways (mostly along x) instead of down
              const hreq = Math.sqrt(Math.max(0, rad * rad - ny * ny));
              let hx = nx, hz = nz * 0.25, hl2 = Math.hypot(hx, hz);
              if (hl2 < 1e-4) { hx = sx >= cx ? 1 : -1; hz = 0; hl2 = 1; }
              const cur = Math.hypot(nx, nz), push = hreq - cur;
              px = hx / hl2 * push; py = 0; pz = hz / hl2 * push;
            } else {
              const dd = dist < 1e-6 ? 1 : dist, push = rad - dist;
              if (dist < 1e-6) { nx = 0; ny = 1; nz = 0; }
              px = nx / dd * push; py = ny / dd * push; pz = nz / dd * push;
            }
            const w = (1 - s) * (1 - s) + s * s, wa = (1 - s) / w, wb = s / w;
            if (k > 0 && k !== kc) { d[i] += px * wa; d[i + 1] += py * wa; d[i + 2] += pz * wa; }
            if (k + 1 < M && k + 1 !== kc) { d[j] += px * wb; d[j + 1] += py * wb; d[j + 2] += pz * wb; }
            // keep nodes above the ground
            if (k > 0 && v.ry[k] + d[i + 1] < v.r) d[i + 1] = v.r - v.ry[k];
            if (k + 1 < M && v.ry[k + 1] + d[j + 1] < v.r) d[j + 1] = v.r - v.ry[k + 1];
          }
        }
      }
    }
    function pinHook(v) {
      if (!v.hook) return;
      const h = v.hook, i = 3 * h.kc;
      v.d[i] = h.d0[0] + h.leg.fx - h.cx; v.d[i + 1] = h.d0[1] + h.leg.fy - h.cy; v.d[i + 2] = h.d0[2] + h.leg.fz - h.cz;
      v.vd[i] = v.vd[i + 1] = v.vd[i + 2] = 0;
    }
    function smoothStrand(v) {
      const d = v.d, kc = v.hook ? v.hook.kc : -1;
      for (let k = 1; k < M; k++) {
        if (k === kc) continue;
        for (let c = 0; c < 3; c++) { const i = 3 * k + c; d[i] += 0.3 * ((d[i - 3] + d[i + 3]) * 0.5 - d[i]); }
      }
    }
    // while a foot has the strand hooked it is pulled taut: two straight runs, tie -> foot -> tie
    function tautTarget(v) {
      if (!v.tg) v.tg = new Float64Array(3 * (M + 1));
      if (!v.hook) return;
      const kc = v.hook.kc, i = 3 * kc, rest = [v.rx, v.ry, v.rz];
      for (let k = 1; k < M; k++) {
        if (k === kc) continue;
        const f = k < kc ? k / kc : (k - kc) / (M - kc);
        for (let c = 0; c < 3; c++) {
          const r = rest[c], p0 = k < kc ? r[0] : r[kc] + v.d[i + c], p1 = k < kc ? r[kc] + v.d[i + c] : r[M];
          v.tg[3 * k + c] = p0 * (1 - f) + p1 * f - r[k];
        }
      }
    }
    // one substep of the string: tension along the strand, a weak pull back to its resting arch, damping
    function stringStep(v, h) {
      const d = v.d, vd = v.vd, kc = v.hook ? v.hook.kc : -1, tau = v.hook ? Math.min(1, v.hook.age / 0.03) : 0;
      for (let k = 1; k < M; k++) {
        if (k === kc) continue;
        for (let c = 0; c < 3; c++) {
          const i = 3 * k + c;
          let a = OM2 * (d[i - 3] - 2 * d[i] + d[i + 3]) - KREST * d[i] - DAMP * vd[i];
          if (tau) a += tau * (KT * (v.tg[i] - d[i]) - KTD * vd[i]);
          vd[i] += a * h;
        }
      }
      for (let k = 1; k < M; k++) { if (k === kc) continue; for (let c = 0; c < 3; c++) d[3 * k + c] += vd[3 * k + c] * h; }
    }
    // one sim step of every strand the robot can reach (or that is still swinging back)
    function stepVines(dt) {
      for (const leg of LEGS) {
        legIK(leg);
        if (!leg.cols) leg.cols = [{ A: leg.tw, B: leg.kw, r: 0.03 }, { A: leg.kw, B: leg.fp, r: 0.018 }, { A: leg.fp, B: leg.fp, r: 0.022 }, { A: leg.hw, B: leg.hw, r: 0.04 }];
      }
      const n3 = 3 * (M + 1);
      for (const v of vines) {
        if (Math.abs(v.x0 - R.x) > 0.9 && !v.active && !v.hook) continue;
        const d = v.d, vd = v.vd, dO = v.dOld;
        for (let i = 0; i < n3; i++) dO[i] = d[i];
        if (v.hook) v.hook.age += dt;
        pinHook(v); tautTarget(v);
        const h = dt / NSUB;
        for (let q = 0; q < NSUB; q++) { stringStep(v, h); pinHook(v); }
        for (let it = 0; it < 6; it++) { if (it < 2) smoothStrand(v); pinHook(v); collideStrand(v); collideSegments(v); }
        collideStrand(v);
        // the ties never move: both end nodes stay exactly on the trunk and stump
        for (let c = 0; c < 3; c++) d[c] = d[3 * M + c] = 0;
        let mx = 0, mv = 0;
        for (let i = 0; i < n3; i++) { vd[i] = clamp((d[i] - dO[i]) / dt, -4, 4); mx = Math.max(mx, Math.abs(d[i])); mv = Math.max(mv, Math.abs(vd[i])); }
        if (v.hook) { const i = 3 * v.hook.kc; vd[i] = vd[i + 1] = vd[i + 2] = 0; }
        const was = v.active; v.active = mx > 2e-4 || mv > 2e-3 || !!v.hook;
        if (v.active || was) v.rebuild = true;
        if (!v.active) { d.fill(0); vd.fill(0); }
      }
    }
    // highest strand top under the body, so the belly rides over strands it would otherwise crush
    function strandTopUnderBody() {
      let top = 0;
      for (const v of vines) {
        if (Math.abs(v.x0 - R.x) > 0.6) continue;
        for (let k = 0; k <= M; k++) {
          const x = v.rx[k] + v.d[3 * k], z = v.rz[k] + v.d[3 * k + 2];
          if (x > R.x - 0.2 && x < R.x + 0.35 && Math.abs(z) < 0.11) top = Math.max(top, v.ry[k] + v.d[3 * k + 1] + v.r);
        }
      }
      return top;
    }
    function rebuildVine(v) {
      const pts = [];
      for (let k = 0; k <= M; k++) pts.push(new THREE.Vector3(v.rx[k] + v.d[3 * k], v.ry[k] + v.d[3 * k + 1], v.rz[k] + v.d[3 * k + 2]));
      v.curve = new THREE.CatmullRomCurve3(pts);
      v.mesh.geometry.dispose();
      v.mesh.geometry = new THREE.TubeGeometry(v.curve, 120, v.r, 5);
      for (const lf of v.leaves) { const p = pts[Math.round(lf.u * M)]; lf.m.position.set(p.x, p.y + 0.012, p.z + lf.side * 0.02); }
    }
    // top of the tallest strand under (or just ahead of/behind) a foot: a foot that is high-stepping
    // keeps its sole above this so it visibly clears the strand instead of cutting through it
    function clearAbove(x, z) {
      let top = 0;
      for (const v of vines) {
        if (z < v.zc - v.zr || z > v.zc + v.zr || Math.abs(x - vBaseX(v, z)) > 0.07) continue;
        top = Math.max(top, vBaseY(v, z) + v.r);
      }
      return top;
    }
    // an un-hooked strand a swinging foot ran into this step (swept, so a fast foot can't jump over it)
    function strandAt(x, z, footBottom, prevX, prevBottom) {
      const low = Math.min(footBottom, prevBottom);
      for (const v of vines) {
        if (v.hook || z < v.zc - v.zr + 0.03 || z > v.zc + v.zr - 0.03) continue;
        const vx = vBaseX(v, z);
        if (prevX > vx + 0.01 || x < vx - 0.035) continue;
        if (low > vBaseY(v, z) + v.r * 0.5 + 0.004) continue;
        return v;
      }
      return null;
    }

    // ---- the Go2 (official meshes, URDF kinematics); geometry is shared between the cards ----
    function linkMesh(name, tint) {
      const o = new THREE.Object3D();
      for (const { geo, color } of G[name]) {
        const mat = new THREE.MeshStandardMaterial({ color: new THREE.Color(color[0], color[1], color[2]), roughness: 0.45, metalness: 0.15, side: THREE.DoubleSide });
        const mesh = new THREE.Mesh(geo, mat); mesh.castShadow = true; mesh.receiveShadow = true;
        if (tint) tint.push(mat);
        o.add(mesh);
      }
      return o;
    }

    const body = new THREE.Group();       // world position + pitch
    const ros = new THREE.Group();        // URDF frame: x forward, y left, z up
    ros.rotation.x = -Math.PI / 2;
    body.add(ros); scene.add(body);
    ros.add(linkMesh('base'));

    const LEGS = [
      { id: 'FL', front: true,  sideR: +1, off: 0,   hip: [0, 0, 0],            mirror: false },
      { id: 'FR', front: true,  sideR: -1, off: 0.5, hip: [Math.PI, 0, 0],      mirror: true },
      { id: 'RL', front: false, sideR: +1, off: 0.5, hip: [0, Math.PI, 0],      mirror: false },
      { id: 'RR', front: false, sideR: -1, off: 0,   hip: [Math.PI, Math.PI, 0], mirror: true },
    ];
    for (const leg of LEGS) {
      Object.assign(leg, { state: 'stance', fx: 0, fy: 0, fz: 0, x0: 0, y0: 0, z0: 0, lift: 0, st: 0, sink: 0, dirt: 0, tint: [], high: false, snag: null, catch: null, catchCool: 0, tw: new THREE.Vector3(), kw: new THREE.Vector3(), fp: new THREE.Vector3(), hw: new THREE.Vector3(), q0: 0, q1: 0, q2: 0 });
      leg.hx = (leg.front ? 1 : -1) * HIP_X; leg.hy = leg.sideR * HIP_Y;
      leg.jHip = new THREE.Object3D(); leg.jHip.position.set(leg.hx, leg.hy, 0);
      const hm = linkMesh('hip'); hm.rotation.order = 'ZYX'; hm.rotation.set(...leg.hip);
      leg.jHip.add(hm);
      leg.jThigh = new THREE.Object3D(); leg.jThigh.position.set(0, leg.sideR * THIGH_D, 0);
      leg.jThigh.add(linkMesh(leg.mirror ? 'thigh_mirror' : 'thigh'));
      leg.jCalf = new THREE.Object3D(); leg.jCalf.position.set(0, 0, -L1);
      leg.jCalf.add(linkMesh(leg.mirror ? 'calf_mirror' : 'calf', leg.tint));
      const jFoot = new THREE.Object3D(); jFoot.position.set(0, 0, -L2); jFoot.add(linkMesh('foot'));
      leg.jCalf.add(jFoot); leg.jThigh.add(leg.jCalf); leg.jHip.add(leg.jThigh); ros.add(leg.jHip);
      leg.tint.forEach(m => { m.userData.base = m.color.clone(); });
    }
    const mudTint = new THREE.Color(0x4a3421);

    // ---- splash particles ----
    const dropMats = [0x3d2a19, 0x58412a].map(c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.6 }));
    const dropGeo = new THREE.SphereGeometry(1, 6, 4);
    const pool = [];
    for (let i = 0; i < 120; i++) { const m = new THREE.Mesh(dropGeo, dropMats[0]); m.visible = false; scene.add(m); pool.push({ m, live: false, vx: 0, vy: 0, vz: 0 }); }
    function splash(x, y, z, n, power, leaf, floorY) {
      if (reduced()) return;
      for (let i = 0; i < n; i++) {
        const d = pool.find(p => !p.live); if (!d) return;
        const a = rand(0, 6.28), sp = power * rand(0.3, 1);
        d.live = true; d.vx = Math.cos(a) * sp * 0.5; d.vz = Math.sin(a) * sp * 0.5; d.vy = sp * rand(0.7, 1.4); d.fl = (floorY === undefined ? y : floorY) - 0.01;
        d.m.material = leaf ? vineMats[i % 4] : dropMats[i % 2];
        d.m.scale.set(1, leaf ? 0.4 : 1, 1).multiplyScalar(leaf ? rand(0.008, 0.014) : rand(0.006, 0.014));
        d.m.position.set(x, y, z); d.m.visible = true;
      }
    }

    // ---- robot state ----
    const R = { x: 0, y: 0, vx: 0, vy: 0, pitch: 0, pv: 0, phase: 0, state: 'walk', wait: 0, camSnap: true, highStep: false, hurry: null, duty: 0.6, shake: null, shaken: false };
    function hipWorld(leg, out) {
      const c = Math.cos(R.pitch), s = Math.sin(R.pitch);
      return out.set(R.x + leg.hx * c, R.y + leg.hx * s, -leg.hy);
    }
    const _h = new THREE.Vector3();
    function plantAll() {
      for (const leg of LEGS) {
        hipWorld(leg, _h);
        leg.state = 'stance'; leg.fx = _h.x; leg.fz = -leg.sideR * latOf(leg.fx); leg.fy = groundH(leg.fx) + FOOT_R;
        leg.st = 0; leg.sink = 0;
      }
    }
    function reset() {
      rng = mulberry32(SIM_SEED); R.camSnap = true;
      R.x = START; R.vx = SPEED.free; R.vy = 0; R.pitch = R.pv = 0; R.phase = 0; R.state = 'walk';
      R.y = FOOT_R + STAND;
      for (const p of pool) { p.live = false; p.m.visible = false; }
      for (const leg of LEGS) { leg.dirt = 0; leg.snag = null; leg.catch = null; leg.catchCool = 0; leg.high = false; }
      for (const v of vines) { v.hook = null; v.d.fill(0); v.vd.fill(0); v.active = false; v.rebuild = true; }
      R.highStep = false; R.hurry = null; R.shake = null; R.shaken = false;
      plantAll();
      canvas.style.opacity = 1;
    }
    function hook(leg, v) {
      const kc = clamp(Math.round(clamp((leg.fz - (v.zc - v.zr)) / (2 * v.zr), 0.08, 0.92) * M), 4, M - 4);
      v.hook = { leg, kc, age: 0, cx: leg.fx, cy: leg.fy, cz: leg.fz, d0: [v.d[3 * kc], v.d[3 * kc + 1], v.d[3 * kc + 2]] };
      leg.snag = v;
    }
    // foot slips free: the strand springs back and sheds a few leaves
    function unhook(leg, leaves) {
      const v = leg.snag;
      splash(leg.fx, leg.fy, leg.fz, leaves, 1.1, true);
      v.hook = null; leg.snag = null;
    }
    function liftAt(x) {
      const z = zoneAt(x);
      if (z === 'vines') return 0.07;
      if (z === 'mud') return 0.17;
      if (z === 'beam') { const h = groundH(x); return h > 0 && h < BEAM_H ? 0.08 : 0.05; }
      return 0.06;
    }

    function stepRobot(dt) {
      if (R.highStep && !inVines(R.x) && LEGS.every(l => !inVines(l.fx))) R.highStep = false;
      const pulling = LEGS.some(l => l.catch);
      for (const leg of LEGS) leg.catchCool = Math.max(0, leg.catchCool - dt);
      // out of the mud with all four feet planted: stop and shake the mud off, one leg at a time
      const SLOT = 0.22;
      if (!R.shake && !R.shaken && !pulling && LEGS.every(l => l.state === 'stance' && l.fx > m1 + 0.02)) {
        R.shake = { t: 0 };
        for (const l of LEGS) { l.sx = l.fx; l.sy = l.fy; l.sz = l.fz; l.dirt0 = l.dirt; l.shk = 0; }
      }
      if (R.shake) R.shake.t += dt;
      const shaking = !!R.shake;
      const vt = SPEED[zoneAt(R.x + 0.2)] * (R.highStep ? 0.75 : 1);
      if (shaking) R.vx *= Math.exp(-12 * dt);           // brake with the feet planted
      else if (pulling) R.vx *= Math.exp(-7 * dt);       // a foot is caught: the body stalls
      else R.vx += clamp(vt - R.vx, -1.6 * dt, 1.6 * dt);
      R.x += R.vx * dt;
      const muddy = inMud(R.x);
      const freq = Math.max(0.5, R.vx / STRIDE) * (R.highStep ? 0.8 : 1) * (muddy ? 0.75 : 1);
      const dutyT = muddy ? 0.55 : 0.6 + 0.15 * clamp(groundH(R.x) / BEAM_H, 0, 1) * (R.x < b1 ? 1 : 0.5);
      R.duty += clamp(dutyT - R.duty, -0.5 * dt, 0.5 * dt);
      const duty = R.duty;
      if (!pulling && !shaking) R.phase = (R.phase + dt * freq * (R.hurry ? 2.6 : 1)) % 1; // gait holds while a foot works free
      const PUSH = 0.14, FLICK = 0.2;   // brief contact, then a reflex retraction

      for (const leg of LEGS) {
        if (shaking) {
          // lift this leg in turn and give it ONE smooth flick (up, forward, snap back, down) that throws the mud off
          const local = R.shake.t - LEGS.indexOf(leg) * SLOT, on = local > 0 && local < SLOT;
          const u = on ? local / SLOT : 0, env = Math.sin(Math.PI * u);
          leg.fx = leg.sx + 0.05 * Math.sin(2 * Math.PI * u) * env; leg.fz = leg.sz;
          leg.fy = leg.sy + 0.1 * env;
          if (on) {
            leg.dirt = leg.dirt0 * (1 - ease(u));
            if (!leg.shk && u > 0.5) { leg.shk = 1; splash(leg.fx, leg.fy, leg.fz, 8, 1.5, false, 0); }
          } else if (local >= SLOT) leg.dirt = 0;
          continue;
        }
        const p = (R.phase + leg.off) % 1;
        hipWorld(leg, _h);
        const wantSwing = p >= duty;
        if (wantSwing && leg.state === 'stance') {
          leg.state = 'swing'; leg.pulled = false; leg.x0 = leg.fx; leg.y0 = leg.fy; leg.z0 = leg.fz;
          const txEst = _h.x + R.vx * (((1 - p) + 0.5 * duty) / freq);
          leg.high = R.highStep && (inVines(leg.x0) || inVines(txEst));
          leg.mud = inMud(leg.x0) && leg.sink > 0.02;
          leg.lift = Math.max(liftAt(leg.x0), liftAt(txEst));
        } else if (!wantSwing && leg.state === 'swing') {
          leg.state = 'stance'; leg.st = 0; leg.sink = 0; leg.high = false; leg.mud = false;
          if (R.hurry === leg) R.hurry = null;
          if (inMud(leg.fx)) { splash(leg.fx, 0.03, leg.fz, 4, 1.0); leg.dirt = Math.min(1, leg.dirt + 0.2); }
        }
        if (leg.state === 'stance') {
          leg.st += dt;
          leg.sink = inMud(leg.fx) ? MUD_SINK * (1 - Math.exp(-5 * leg.st)) : 0;
          leg.fy = groundH(leg.fx) + FOOT_R - leg.sink;
        } else if (leg.catch) {
          // The swinging foot, walking normally, runs into a vine: it is stopped dead (the strand
          // stretches a little), then reflexively snaps back and up and clears the tangle.
          const c = leg.catch; c.t += dt;
          if (c.t < PUSH) {
            const push = Math.min(1, c.t / 0.05);
            leg.fx = c.x + 0.012 * push; leg.fy = c.y; leg.fz = c.z;
          } else {
            if (leg.snag) unhook(leg, 4);
            const u = clamp((c.t - PUSH) / FLICK, 0, 1);
            const top = Math.max(c.y, groundH(c.x) + FOOT_R + 0.2);
            leg.fx = c.x + 0.012 - 0.08 * (1 - Math.pow(1 - u, 3)); leg.fy = lerp(c.y, top, 1 - Math.pow(1 - u, 2)); leg.fz = c.z;
            if (u >= 1) {
              leg.catch = null; leg.catchCool = 0.3; R.hurry = leg; R.highStep = true;
              // restart this pair's swing from where the feet are now, for a full fast high step over the vines
              R.phase = ((duty - leg.off) % 1 + 1) % 1 + 0.001;
              for (const o of LEGS) if (o.off === leg.off && o.state === 'swing') { o.x0 = o.fx; o.y0 = o.fy; o.z0 = o.fz; }
              leg.high = true;
            }
          }
        } else {
          const su = clamp((p - duty) / (1 - duty), 0, 1);
          const remain = (1 - p) / freq;
          const tx = _h.x + clamp(R.vx * (remain + 0.5 * duty / freq), -0.2, 0.2);
          const tz = -leg.sideR * latOf(tx), ty = groundH(tx) + FOOT_R;
          if (leg.mud) {
            // the foot went in straight down, so it comes out the same way: straight up the hole
            // to the surface, then a normal swing forward
            const clearY = groundH(leg.x0) + FOOT_R + 0.03, SPLIT = 0.35;
            if (su < SPLIT) {
              leg.fx = leg.x0; leg.fz = leg.z0;
              leg.fy = lerp(leg.y0, clearY, ease(su / SPLIT));
              if (!leg.pulled && su > SPLIT * 0.6) { leg.pulled = true; splash(leg.x0, 0.03, leg.fz, 6, 1.4); }
            } else {
              const u = (su - SPLIT) / (1 - SPLIT);
              leg.fx = lerp(leg.x0, tx, ease(u)); leg.fz = lerp(leg.z0, tz, ease(u));
              leg.fy = lerp(clearY, ty, u) + 0.09 * Math.sin(Math.PI * u);
            }
            continue;
          }
          if (!leg.high && R.highStep && su < 0.35 && inVines(tx)) leg.high = true;
          const base = groundH(leg.x0) + FOOT_R;
          const lift = leg.high ? Math.max(0.04, 0.2 - (leg.y0 - base) * 0.8) : leg.lift;
          const arc = leg.high ? Math.pow(Math.sin(Math.PI * su), 0.55) : Math.sin(Math.PI * su);
          const e = leg.high ? ease(clamp((su - 0.15) / 0.7, 0, 1)) : ease(su);
          const prevX = leg.fx, prevBottom = leg.fy - FOOT_R;
          leg.fx = lerp(leg.x0, tx, e);
          leg.fz = lerp(leg.z0, tz, e);
          leg.fy = lerp(leg.y0, ty, su) + lift * arc;
          if (leg.high || leg.catchCool > 0) leg.fy = Math.max(leg.fy, clearAbove(leg.fx, leg.fz) + FOOT_R + 0.015);
          // does the moving foot run into a strand that is really in its way?
          if (!leg.snag && leg.catchCool <= 0 && inVines(leg.fx) && leg.fx > prevX) {
            const v = strandAt(leg.fx, leg.fz, leg.fy - FOOT_R, prevX, prevBottom);
            if (v) { hook(leg, v); leg.catch = { t: 0, x: leg.fx, y: leg.fy, z: leg.fz }; }
          }
        }
        if (!inMud(leg.fx) && leg.dirt > 0) leg.dirt = Math.max(0, leg.dirt - dt * 0.12);
      }

      // the shake is done once every leg has had its turn (the body stays steady throughout)
      if (shaking && R.shake.t >= 4 * SLOT + 0.05) { R.shake = null; R.shaken = true; for (const l of LEGS) l.dirt = 0; }

      // body height and pitch follow the support feet
      let sum = 0, front = 0, rear = 0;
      for (const leg of LEGS) {
        hipWorld(leg, _h);
        const sup = leg.state === 'stance' ? (shaking ? leg.sy : leg.fy) : groundH(_h.x) + FOOT_R - (inMud(_h.x) ? MUD_SINK * 0.5 : 0);
        sum += sup; if (leg.front) front += sup / 2; else rear += sup / 2;
      }
      const bob = reduced() ? 0 : -0.006 * Math.cos(4 * Math.PI * R.phase) * clamp(R.vx / SPEED.free, 0, 1);
      let ty = sum / 4 + STAND + bob - (pulling ? 0.012 : 0);
      const strandTop = strandTopUnderBody();
      if (strandTop > 0) ty = Math.max(ty, strandTop + 0.097 + 0.01);
      const k = 150, c = 2 * 0.55 * Math.sqrt(k);
      R.vy += (k * (ty - R.y) - c * R.vy) * dt; R.y += R.vy * dt;
      const tp = clamp(Math.atan2(front - rear, 2 * HIP_X), -0.4, 0.4);
      R.pv += (70 * (tp - R.pitch) - 2 * 0.7 * Math.sqrt(70) * R.pv) * dt; R.pitch += R.pv * dt;
    }

    function update(dt) {
      if (R.state === 'pause') {
        R.wait -= dt;
        if (R.wait <= 0) reset();
      } else {
        stepRobot(dt);
        stepVines(dt);
        if (R.x > END) { R.state = 'pause'; R.wait = 0.9; canvas.style.opacity = 0; }
      }
      for (const d of pool) {
        if (!d.live) continue;
        d.vy -= 9.8 * dt; d.m.position.x += d.vx * dt; d.m.position.y += d.vy * dt; d.m.position.z += d.vz * dt;
        if (d.vy < 0 && d.m.position.y <= d.fl) { d.live = false; d.m.visible = false; }
      }
    }
    // re-mesh only the strands being touched, once per drawn frame
    function refreshVines() {
      for (const v of vines) if (v.rebuild) { rebuildVine(v); v.rebuild = false; }
    }

    // ---- pose the meshes ----
    function poseLegs() {
      body.position.set(R.x, R.y, 0); body.rotation.z = R.pitch;
      for (const leg of LEGS) {
        legIK(leg);
        leg.jHip.rotation.x = leg.q0; leg.jThigh.rotation.y = leg.q1; leg.jCalf.rotation.y = leg.q2;
        const coat = Math.max(leg.dirt, leg.sink > 0.01 ? 0.8 : 0);
        for (const m of leg.tint) m.color.copy(m.userData.base).lerp(mudTint, coat * 0.85);
      }
    }

    // ---- camera: orthographic three-quarter view, facing the robot a little, follows it ----
    const VIEW_W = 2.4;
    const camTarget = new THREE.Vector3(), camSmooth = { x: START };
    const ISO = new THREE.Vector3(1, 0.6, 0.5).normalize().multiplyScalar(20);
    function placeCamera(snap, dt) {
      const want = clamp(R.x + 0.1, START - 0.2, END);
      camSmooth.x = snap ? want : lerp(camSmooth.x, want, 1 - Math.exp(-5 * (dt || 1 / 60)));
      camTarget.set(camSmooth.x, 0.13, 0);
      camera.position.copy(camTarget).add(ISO); camera.lookAt(camTarget);
      sun.position.set(camTarget.x - 1.5, 4, 2.2); sun.target.position.copy(camTarget);
    }
    function render(snap, dt) {
      poseLegs(); refreshVines(); placeCamera(snap || R.camSnap, dt); R.camSnap = false;
      renderer.render(scene, camera);
    }

    // ---- loop ----
    let running = false, playing = false, inited = false, acc = 0, lastTime = 0, rafId = 0, W = 0, H = 0;
    function frame(t) {
      if (!running) return;
      const dt = clamp((t - lastTime) / 1000 || 0, 0, 1 / 30);
      lastTime = t; acc += dt;
      while (acc >= STEP) { update(STEP); acc -= STEP; }   // fixed step: same result at any frame rate
      render(false, dt);
      rafId = requestAnimationFrame(frame);
    }
    function start() { if (running || !playing || !W || reduced()) return; running = true; acc = 0; lastTime = performance.now(); rafId = requestAnimationFrame(frame); }
    function stop() { running = false; cancelAnimationFrame(rafId); }
    // the still frame shown while the card is idle: the robot in the middle of its obstacle
    function poster() {
      reset();
      for (let n = 0; R.x < POSTER_X && n < 40000; n++) update(STEP);
      render(true, 0);
    }
    function resize() {
      const r = canvas.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      W = r.width; H = r.height;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(W, H, false);
      const viewH = VIEW_W * H / W;                       // robot sits just under the card's title, little empty floor above it
      camera.left = -VIEW_W / 2; camera.right = VIEW_W / 2; camera.top = viewH * 0.52; camera.bottom = -viewH * 0.48;
      camera.updateProjectionMatrix();
      if (!inited) { inited = true; poster(); } else render(true, 0);
      start();
    }

    reset();
    new ResizeObserver(resize).observe(canvas);
    resize();
    return {
      setPlaying(p) { playing = p; if (p) start(); else { stop(); if (R.state === 'pause') poster(); } },
      poster() { stop(); poster(); },
    };
  }
})();
