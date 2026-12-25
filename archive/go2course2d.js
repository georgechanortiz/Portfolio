// Homepage banner: a Unitree Go2 (side view) walking a looping obstacle course:
// deep mud, then a tangle of vines, then a narrow balance beam.
(() => {
  const canvas = document.getElementById('go2-course');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const motionMQ = matchMedia('(prefers-reduced-motion: reduce)');

  // Lengths are in base px, multiplied by the scale s.
  const BODY_L = 100, HIP_X = 37, HIP_Y = 6, L1 = 33, L2 = 35, STAND = 54, STRIDE = 72, DEPTH = 7;
  const BEAM_H = 30, BEAM_T = 9, MUD_SINK = 12, GRAVITY = 1500;
  const SPEED = { free: 105, mud: 60, vines: 70, beam: 66 };
  const VINE_GREENS = ['#2f4a22', '#3b5a29', '#4a6e32', '#355026'];
  const ZONE_LABEL = { mud: 'Deep mud', vines: 'Vines', beam: 'Balance beam' };

  const LEGS = [
    { front: true,  near: true,  off: 0 },    // FL
    { front: false, near: true,  off: 0.5 },  // RL
    { front: true,  near: false, off: 0.5 },  // FR
    { front: false, near: false, off: 0 },    // RR
  ].map(l => ({ ...l, state: 'stance', fx: 0, fy: 0, x0: 0, y0: 0, lift: 0, st: 0, sink: 0, dirt: 0 }));

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const ease = t => t * t * (3 - 2 * t);
  const rand = (a, b) => a + Math.random() * (b - a);

  let W = 0, H = 0, s = 1, groundY = 0;
  let m0, m1, v0, v1, r0, b0, b1, ramp, bh;
  let field = new Float32Array(0); // mud surface deformation, + = depression
  const COL = 3;
  let specks = [], vines = [];
  const drops = [];
  const R = { x: 0, y: 0, vx: 0, vy: 0, pitch: 0, pv: 0, phase: 0, time: 0, state: 'walk', wait: 0 };
  let running = false, inView = true, lastTime = 0, rafId = 0;
  let reduced = motionMQ.matches;

  // ---------- course geometry ----------
  function layout() {
    s = clamp(H / 300, 0.8, 1.3);
    groundY = H - 62 * s;
    bh = BEAM_H * s;
    ramp = clamp(W * 0.055, 30 * s, 70 * s);
    m0 = W * 0.04; m1 = W * 0.34;
    v0 = W * 0.40; v1 = W * 0.62;
    r0 = W * 0.68; b0 = r0 + ramp; b1 = W * 0.88;
  }
  function groundH(x) {
    if (x <= r0) return 0;
    if (x < b0) return bh * (x - r0) / ramp;
    if (x <= b1) return bh;
    if (x < b1 + ramp) return bh * (1 - (x - b1) / ramp);
    return 0;
  }
  const inMud = x => x > m0 && x < m1;
  const inVines = x => x > v0 - 8 * s && x < v1 + 8 * s;
  function zoneAt(x) {
    if (inMud(x)) return 'mud';
    if (inVines(x)) return 'vines';
    if (x > r0 && x < b1 + ramp) return 'beam';
    return 'free';
  }
  // Screen y of the surface a foot stands on (far feet sit a little higher, except on the beam)
  function surfY(x, near) {
    const h = groundH(x);
    return groundY - h - (near ? 0 : DEPTH * s * (1 - h / bh));
  }
  const fieldAt = x => field[clamp(Math.round(x / COL), 0, field.length - 1)] || 0;

  // ---------- geometry ----------
  function toWorld(lx, ly) {
    const c = Math.cos(R.pitch), sn = Math.sin(R.pitch);
    return [R.x + (lx * c - ly * sn) * s, R.y + (lx * sn + ly * c) * s];
  }
  const hipOf = leg => toWorld(leg.front ? HIP_X : -HIP_X, HIP_Y);

  function solveKnee(hx, hy, fx, fy) {
    const l1 = L1 * s, l2 = L2 * s;
    let dx = fx - hx, dy = fy - hy, d = Math.hypot(dx, dy);
    if (d < 1e-3) { dx = 0; dy = 1; d = 1; }
    const dc = clamp(d, Math.abs(l1 - l2) + 2, (l1 + l2) * 0.999);
    fx = hx + dx / d * dc; fy = hy + dy / d * dc;
    const a = Math.acos(clamp((l1 * l1 + dc * dc - l2 * l2) / (2 * l1 * dc), -1, 1));
    const base = Math.atan2(fy - hy, fx - hx);
    const ka = [hx + l1 * Math.cos(base + a), hy + l1 * Math.sin(base + a)];
    const kb = [hx + l1 * Math.cos(base - a), hy + l1 * Math.sin(base - a)];
    const k = ka[0] < kb[0] ? ka : kb; // knees point backward
    return { kx: k[0], ky: k[1], fx, fy };
  }

  // ---------- mud ----------
  function deform(x, depth, width) {
    const i0 = Math.floor((x - width * 3) / COL), i1 = Math.ceil((x + width * 3) / COL);
    for (let i = Math.max(0, i0); i <= Math.min(field.length - 1, i1); i++) {
      const u = (i * COL - x) / width;
      const v = depth * (Math.exp(-u * u) - 0.3 * Math.exp(-(((Math.abs(u) - 1.7) / 0.6) ** 2)));
      if (v > 0) field[i] = Math.max(field[i], v);
      else if (field[i] < 0.5) field[i] = Math.min(field[i], v);
    }
  }
  function relaxField(dt) {
    const k = Math.min(0.45, 2 * dt), decay = Math.exp(-0.25 * dt);
    let prev = field[0];
    for (let i = 1; i < field.length - 1; i++) {
      const cur = field[i];
      field[i] = (cur + (prev + field[i + 1] - 2 * cur) * k) * decay;
      prev = cur;
    }
  }
  function splash(x, y, n, power, leaf) {
    if (reduced) return;
    for (let i = 0; i < n && drops.length < 200; i++) {
      const ang = -Math.PI / 2 + rand(-0.9, 0.9), sp = power * rand(0.35, 1.1) * s;
      drops.push({ x, y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, r: rand(1, 2.6) * s, leaf, c: Math.random() < 0.5 ? 0 : 1, floor: y + rand(0, 6) * s });
    }
  }

  // ---------- vines ----------
  function buildVines() {
    vines = [];
    const n = Math.max(8, Math.round((v1 - v0) / 16));
    for (let i = 0; i < n; i++) {
      const x0 = rand(v0 - 10 * s, v1 - 50 * s), x1 = Math.min(v1 + 10 * s, x0 + rand(60, 140) * s);
      const leaves = [];
      for (let u = rand(0, 14) * s; u < x1 - x0; u += rand(12, 22) * s) leaves.push({ u, side: Math.random() < 0.5 ? -1 : 1, r: rand(2.2, 3.8) });
      vines.push({ x0, x1, front: Math.random() < 0.4, lift: rand(0, 5) * s, h: rand(9, 24) * s, k: rand(0.03, 0.065) / s, ph: rand(0, 6.28), w: rand(1.3, 2.6) * s, c: VINE_GREENS[i % 4], leaves });
    }
  }
  function vineY(v, x) {
    const u = (x - v.x0) / (v.x1 - v.x0), taper = Math.min(1, u * 5, (1 - u) * 5);
    let press = 0;
    for (const leg of LEGS) if (leg.state === 'stance') press = Math.max(press, 1 - Math.abs(leg.fx - x) / (16 * s));
    const sway = reduced ? 0 : Math.sin(R.time * 1.3 + v.ph + x * 0.02) * 0.8 * s;
    return groundY - v.lift - (v.h * Math.abs(Math.sin(v.k * (x - v.x0) + v.ph)) + sway) * taper * (1 - Math.max(0, press) * 0.85);
  }
  function drawVines(front) {
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const v of vines) {
      if (v.front !== front) continue;
      ctx.strokeStyle = v.c; ctx.lineWidth = v.w;
      ctx.beginPath();
      for (let x = v.x0; x <= v.x1 + 0.1; x += 3) ctx[x === v.x0 ? 'moveTo' : 'lineTo'](x, vineY(v, Math.min(x, v.x1)));
      ctx.stroke();
      ctx.fillStyle = v.c;
      for (const lf of v.leaves) {
        const x = v.x0 + lf.u, y = vineY(v, x);
        const ang = Math.atan2(vineY(v, x + 2) - vineY(v, x - 2), 4);
        ctx.beginPath();
        ctx.ellipse(x, y + lf.side * 2.5 * s, lf.r * s * 1.6, lf.r * s * 0.7, ang + lf.side * 0.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // ---------- robot ----------
  function plantAll() {
    for (const leg of LEGS) {
      leg.state = 'stance'; leg.fx = hipOf(leg)[0]; leg.fy = surfY(leg.fx, leg.near);
      leg.st = 0; leg.sink = 0;
    }
  }
  function reset() {
    R.x = -90 * s; R.vx = SPEED.free * s; R.vy = 0; R.pitch = R.pv = 0; R.phase = 0; R.state = 'walk';
    R.y = groundY - (STAND + HIP_Y) * s;
    field.fill(0); drops.length = 0;
    for (const leg of LEGS) leg.dirt = 0;
    plantAll();
    buildVines();
  }

  function liftAt(x) {
    const z = zoneAt(x);
    if (z === 'vines') return 36 * s;
    if (z === 'mud') return 25 * s;
    if (z === 'beam') return groundH(x) > 0 && groundH(x) < bh ? 16 * s : 11 * s;
    return 14 * s;
  }

  function stepRobot(dt) {
    const z = zoneAt(R.x + 30 * s);
    const vt = SPEED[z] * s;
    const acc = 120 * s * dt;
    R.vx += clamp(vt - R.vx, -acc, acc);
    R.x += R.vx * dt;
    const freq = Math.max(0.5, R.vx / (STRIDE * s));
    const duty = 0.6 + 0.15 * clamp(groundH(R.x) / bh, 0, 1) * (R.x < b1 ? 1 : 0.5);
    R.phase = (R.phase + dt * freq) % 1;

    let speedN = R.vx / (SPEED.free * s);
    for (const leg of LEGS) {
      const p = (R.phase + leg.off) % 1;
      const [hx] = hipOf(leg);
      const wantSwing = p >= duty;
      if (wantSwing && leg.state === 'stance') {
        leg.state = 'swing'; leg.x0 = leg.fx; leg.y0 = leg.fy;
        const txEst = hx + R.vx * (((1 - p) + 0.5 * duty) / freq);
        leg.lift = Math.max(liftAt(leg.x0), liftAt(txEst));
        if (inMud(leg.x0) && leg.sink > 2 * s) splash(leg.x0, groundY + fieldAt(leg.x0), 4, 170);
      } else if (!wantSwing && leg.state === 'swing') {
        leg.state = 'stance'; leg.st = 0; leg.sink = 0;
        leg.fy = surfY(leg.fx, leg.near);
        if (inMud(leg.fx)) { splash(leg.fx, groundY, 3, 130); leg.dirt = Math.min(1, leg.dirt + 0.18); }
        else if (inVines(leg.fx) && !reduced) { splash(leg.fx, leg.fy, 2, 110, true); }
      }

      if (leg.state === 'stance') {
        leg.st += dt;
        leg.sink = inMud(leg.fx) ? MUD_SINK * s * (1 - Math.exp(-7 * leg.st)) : 0;
        leg.fy = surfY(leg.fx, leg.near) + leg.sink;
        if (leg.near && inMud(leg.fx)) deform(leg.fx, leg.sink * 0.95, 7 * s);
      } else {
        const su = clamp((p - duty) / (1 - duty), 0, 1);
        const remain = (1 - p) / freq;
        const reach = 0.5 * (L1 + L2) * s;
        const tx = hx + clamp(R.vx * (remain + 0.5 * duty / freq), -reach, reach);
        const cbT = surfY(tx, leg.near);
        leg.fx = leg.x0 + (tx - leg.x0) * ease(su);
        leg.fy = leg.y0 + (cbT - leg.y0) * su - leg.lift * Math.sin(Math.PI * su);
      }
      if (!inMud(leg.fx) && leg.dirt > 0) leg.dirt = Math.max(0, leg.dirt - dt * 0.12);
    }

    // body height and pitch follow the support feet
    let sum = 0, front = 0, rear = 0;
    for (const leg of LEGS) {
      const [hx] = hipOf(leg);
      const sup = leg.state === 'stance' ? leg.fy : surfY(hx, leg.near) + MUD_SINK * s * (inMud(hx) ? 0.5 : 0);
      sum += sup;
      if (leg.front) front += sup / 2; else rear += sup / 2;
    }
    const bob = reduced ? 0 : -1.3 * s * Math.cos(4 * Math.PI * R.phase) * clamp(speedN, 0, 1);
    const ty = sum / 4 - (STAND + HIP_Y - 3) * s + bob;
    const k = 150, c = 2 * 0.55 * Math.sqrt(k);
    R.vy += (k * (ty - R.y) - c * R.vy) * dt; R.y += R.vy * dt;
    const tp = clamp(Math.atan2(front - rear, 2 * HIP_X * s), -0.36, 0.36);
    R.pv += (70 * (tp - R.pitch) - 2 * 0.7 * Math.sqrt(70) * R.pv) * dt; R.pitch += R.pv * dt;
  }

  function update(dt) {
    R.time += dt;
    if (R.state === 'pause') {
      R.wait -= dt;
      if (R.wait <= 0) reset();
    } else {
      stepRobot(dt);
      if (R.x > W + 100 * s) { R.state = 'pause'; R.wait = 0.8; }
    }
    relaxField(dt);
    for (let i = drops.length - 1; i >= 0; i--) {
      const d = drops[i];
      d.vy += GRAVITY * 0.8 * dt; d.x += d.vx * dt; d.y += d.vy * dt;
      if ((d.vy > 0 && d.y >= d.floor) || d.x < -20 || d.x > W + 20) drops.splice(i, 1);
    }
  }

  // ---------- drawing ----------
  function rr(x, y, w, h, r) {
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h);
  }
  function buildSpecks() {
    specks = [];
    for (let i = 0; i < Math.round(W / 9); i++) specks.push({ x: Math.random() * W, t: Math.random(), r: rand(0.6, 2.2), light: Math.random() < 0.35 });
  }

  function drawScene() {
    const bg = ctx.createLinearGradient(0, 0, 0, groundY);
    bg.addColorStop(0, '#0b0c0d'); bg.addColorStop(1, '#17181b');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(255,255,255,.035)'; ctx.lineWidth = 1;
    ctx.beginPath();
    const g = 48 * s;
    for (let x = (W / 2) % g; x < W; x += g) { ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, groundY); }
    for (let y = groundY - g; y > 0; y -= g) { ctx.moveTo(0, y + 0.5); ctx.lineTo(W, y + 0.5); }
    ctx.stroke();

    // base floor
    const fl = ctx.createLinearGradient(0, groundY, 0, H);
    fl.addColorStop(0, '#26282b'); fl.addColorStop(1, '#0f1011');
    ctx.fillStyle = fl; ctx.fillRect(0, groundY, W, H - groundY);
    ctx.fillStyle = 'rgba(255,255,255,.06)'; ctx.fillRect(0, groundY, W, 1);
    // vine patch: slightly green, mossy ground
    const vg = ctx.createLinearGradient(0, groundY, 0, H);
    vg.addColorStop(0, '#2a3022'); vg.addColorStop(1, '#10130d');
    ctx.fillStyle = vg; ctx.fillRect(v0 - 8 * s, groundY, v1 - v0 + 16 * s, H - groundY);

    // beam posts (behind the robot) and plank
    ctx.fillStyle = '#2d3135';
    for (let x = b0 + 20 * s; x < b1; x += 130 * s) ctx.fillRect(x, groundY - bh + BEAM_T * s, 7 * s, bh - BEAM_T * s);
    drawBeam();

    // mud pit
    ctx.beginPath(); ctx.moveTo(m0, H);
    for (let x = m0; x <= m1 + 0.1; x += COL) ctx.lineTo(x, groundY + fieldAt(x) - 1);
    ctx.lineTo(m1, H); ctx.closePath();
    const mg = ctx.createLinearGradient(0, groundY, 0, H);
    mg.addColorStop(0, '#3b2d20'); mg.addColorStop(1, '#0e0905');
    ctx.fillStyle = mg; ctx.fill();
    ctx.save(); ctx.clip();
    for (const t of specks) {
      if (t.x < m0 || t.x > m1) continue;
      ctx.fillStyle = t.light ? 'rgba(255,220,180,.07)' : 'rgba(0,0,0,.3)';
      ctx.beginPath(); ctx.arc(t.x, groundY + 6 * s + t.t * (H - groundY - 6 * s), t.r * s * 0.8, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
    ctx.strokeStyle = 'rgba(245,215,175,.3)'; ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let x = m0; x <= m1 + 0.1; x += COL) ctx[x === m0 ? 'moveTo' : 'lineTo'](x, groundY + fieldAt(x) + 0.5);
    ctx.stroke();

    drawLabels();
    drawVines(false);
  }

  function drawBeam() {
    const t = BEAM_T * s, top = groundY - bh;
    const pg = ctx.createLinearGradient(0, top, 0, top + t);
    pg.addColorStop(0, '#a1aab2'); pg.addColorStop(1, '#5b636a');
    ctx.fillStyle = pg;
    ctx.beginPath();
    ctx.moveTo(r0, groundY - 0); ctx.lineTo(b0, top); ctx.lineTo(b1, top); ctx.lineTo(b1 + ramp, groundY);
    ctx.lineTo(b1 + ramp, groundY + t * 0.6); ctx.lineTo(b1, top + t); ctx.lineTo(b0, top + t); ctx.lineTo(r0, groundY + t * 0.6);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(r0, groundY); ctx.lineTo(b0, top); ctx.lineTo(b1, top); ctx.lineTo(b1 + ramp, groundY); ctx.stroke();
  }

  function drawLabels() {
    const active = zoneAt(R.x);
    const items = [['mud', (m0 + m1) / 2], ['vines', (v0 + v1) / 2], ['beam', (b0 + b1) / 2]];
    ctx.font = `600 ${Math.round(11 * Math.max(1, s * 0.95))}px "Onest", system-ui, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if ('letterSpacing' in ctx) ctx.letterSpacing = '1.5px';
    for (const [z, x] of items) {
      const on = active === z, label = ZONE_LABEL[z].toUpperCase();
      const w = ctx.measureText(label).width + 20, h = 22;
      rr(x - w / 2, 22, w, h, 11);
      ctx.fillStyle = on ? 'rgba(121,0,0,.9)' : 'rgba(11,12,13,.55)'; ctx.fill();
      ctx.strokeStyle = on ? '#9c1414' : 'rgba(255,255,255,.14)'; ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = on ? '#fff' : '#8b939c';
      ctx.fillText(label, x + 0.75, 22 + h / 2 + 0.5);
    }
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  }

  function drawLeg(leg, far) {
    const [hx, hy] = hipOf(leg);
    const { kx, ky, fx, fy } = solveKnee(hx, hy, leg.fx, leg.fy);
    ctx.save();
    ctx.beginPath(); ctx.rect(-50, -H * 4, W + 100, H * 4 + (inMud(leg.fx) ? groundY + fieldAt(leg.fx) : H + 50)); ctx.clip();
    ctx.lineCap = 'round';
    ctx.strokeStyle = far ? '#6f767d' : '#9aa1a8'; ctx.lineWidth = 8.5 * s;
    ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(kx, ky); ctx.stroke();
    ctx.strokeStyle = far ? '#262a2e' : '#3a4046'; ctx.lineWidth = 5.5 * s;
    ctx.beginPath(); ctx.moveTo(kx, ky); ctx.lineTo(fx, fy); ctx.stroke();
    const coat = Math.min(1, (MUD_SINK * 0.9 * s + leg.dirt * 18 * s) / Math.hypot(kx - fx, ky - fy));
    if (leg.dirt > 0.03 || (leg.sink > 1 && inMud(leg.fx))) {
      ctx.strokeStyle = far ? '#1d140c' : '#4a3421'; ctx.lineWidth = 6.3 * s;
      ctx.beginPath(); ctx.moveTo(fx, fy); ctx.lineTo(fx + (kx - fx) * coat, fy + (ky - fy) * coat); ctx.stroke();
    }
    ctx.fillStyle = far ? '#1e2226' : '#5a626a';
    ctx.beginPath(); ctx.arc(kx, ky, 3.8 * s, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = leg.dirt > 0.3 ? '#4a3421' : '#111';
    ctx.beginPath(); ctx.arc(fx, fy, 4.3 * s, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  function drawBody() {
    ctx.save();
    ctx.translate(R.x, R.y); ctx.rotate(R.pitch); ctx.scale(s, s);
    rr(-50, -12, 100, 24, 10); ctx.fillStyle = '#e4e7ea'; ctx.fill();            // shell
    rr(-50, 3, 100, 9, 5); ctx.fillStyle = '#2b2f33'; ctx.fill();                // underbelly
    rr(-34, -12, 52, 4, 2); ctx.fillStyle = 'rgba(255,255,255,.7)'; ctx.fill();  // highlight
    rr(38, -10, 22, 19, 8); ctx.fillStyle = '#1f2327'; ctx.fill();               // head
    ctx.fillStyle = '#4fb0ff'; ctx.beginPath(); ctx.arc(54, -2, 2, 0, Math.PI * 2); ctx.fill(); // sensor
    rr(26, -17, 14, 6, 3); ctx.fillStyle = '#2b2f33'; ctx.fill();                // lidar dome
    ctx.restore();
  }

  function drawRobot() {
    for (const leg of LEGS) if (!leg.near) drawLeg(leg, true);
    drawBody();
    for (const leg of LEGS) if (leg.near) drawLeg(leg, false);
    for (const leg of LEGS) {
      if (!leg.near) continue;
      const [hx, hy] = hipOf(leg);
      ctx.fillStyle = '#2a2f34'; ctx.beginPath(); ctx.arc(hx, hy, 6 * s, 0, Math.PI * 2); ctx.fill();
    }
  }

  function render() {
    ctx.clearRect(0, 0, W, H);
    drawScene();
    // shadow
    ctx.fillStyle = 'rgba(0,0,0,.28)';
    ctx.beginPath(); ctx.ellipse(R.x, groundY - groundH(R.x) + 2 * s, 56 * s, 4 * s, 0, 0, Math.PI * 2); ctx.fill();
    drawRobot();
    drawVines(true);
    for (const d of drops) {
      ctx.fillStyle = d.leaf ? VINE_GREENS[d.c] : (d.c ? '#58412a' : '#3d2a19');
      ctx.beginPath(); ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2); ctx.fill();
    }
  }

  // ---------- loop ----------
  function frame(t) {
    if (!running) return;
    const dt = clamp((t - lastTime) / 1000 || 0, 0, 1 / 30);
    lastTime = t;
    update(dt); render();
    rafId = requestAnimationFrame(frame);
  }
  function start() {
    if (running || !inView || !W || reduced) return;
    running = true; lastTime = performance.now();
    rafId = requestAnimationFrame(frame);
  }
  function stop() { running = false; cancelAnimationFrame(rafId); }

  function showStill() {
    // reduced motion: freeze a frame with the robot mid-mud
    reset();
    while (R.x < m0 + (m1 - m0) * 0.55) update(1 / 60);
    render();
  }

  function resize() {
    const r = canvas.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return;
    W = r.width; H = r.height;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    layout();
    field = new Float32Array(Math.ceil(W / COL) + 2);
    buildSpecks();
    reset();
    if (reduced) showStill(); else { render(); start(); }
  }

  motionMQ.addEventListener?.('change', e => {
    reduced = e.matches;
    if (reduced) { stop(); showStill(); } else start();
  });
  new ResizeObserver(resize).observe(canvas);
  new IntersectionObserver(([entry]) => {
    inView = entry.isIntersecting;
    if (inView) start(); else stop();
  }).observe(canvas);
})();
