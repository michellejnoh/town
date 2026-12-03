// Pencil helpers: wobbly lines, lumpy shapes and the hand-drawn landscape.
// Everything is seeded, so the same spot of the street always looks the same.

window.Sketch = (() => {
  const PENCIL = "#a0978a";

  function hash(n) {
    n = (n << 13) ^ n;
    const t = (Math.imul(n, (Math.imul(Math.imul(n, n), 15731) + 789221) | 0) + 1376312589) & 0x7fffffff;
    return 1 - t / 1073741824;                        // -1 .. 1
  }
  const rand = (i, seed = 0) => (hash((i | 0) * 7919 + seed * 104729) + 1) / 2;   // 0 .. 1
  function noise(x, seed = 0) {
    const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
    return hash(i + seed * 1013) * (1 - u) + hash(i + 1 + seed * 1013) * u;        // -1 .. 1
  }

  // Resample a polyline every `step` px and push each point sideways by noise.
  function wobble(pts, seed, amp, step = 7) {
    const out = [];
    let dist = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
      const len = Math.hypot(bx - ax, by - ay) || 1;
      const nx = -(by - ay) / len, ny = (bx - ax) / len;
      const n = Math.max(1, Math.round(len / step));
      for (let k = 0; k < n; k++) {
        const f = k / n;
        const off = noise((dist + f * len) / 38, seed) * amp;
        out.push([ax + (bx - ax) * f + nx * off, ay + (by - ay) * f + ny * off]);
      }
      dist += len;
    }
    const [lx, ly] = pts[pts.length - 1];
    out.push([lx, ly]);
    return out;
  }

  function smoothPath(ctx, pts, closed) {
    if (pts.length < 2) return;
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
      ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last[0], last[1]);
    if (closed) ctx.closePath();
  }

  // A pencil stroke: wobbly, slightly uneven width, with a faint second pass.
  function stroke(ctx, pts, o = {}) {
    const seed = o.seed || 1, amp = o.amp ?? 1.6, width = o.width || 2;
    const color = o.color || PENCIL, alpha = o.alpha ?? 1;
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = color;
    const w = wobble(pts, seed, amp);
    const chunk = 6;
    for (let i = 0; i < w.length - 1; i += chunk) {
      const part = w.slice(i, Math.min(w.length, i + chunk + 1));
      ctx.globalAlpha = alpha;
      ctx.lineWidth = width * (0.8 + 0.35 * (noise(i / 9, seed + 5) + 1) / 2);
      ctx.beginPath();
      smoothPath(ctx, part);
      ctx.stroke();
    }
    if (o.double !== false) {
      const w2 = wobble(pts, seed + 31, amp * 1.3);
      ctx.globalAlpha = alpha * 0.35;
      ctx.lineWidth = width * 0.6;
      ctx.beginPath();
      smoothPath(ctx, w2);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Points around a lumpy ellipse.
  function lumpy(cx, cy, rx, ry, seed, lump = 0.12, n = 28) {
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2;
      const k = 1 + noise(i / 3.5 + seed * 3, seed) * lump;
      pts.push([cx + Math.cos(a) * rx * k, cy + Math.sin(a) * ry * k]);
    }
    return pts;
  }

  // Points around a rounded rectangle, nudged by noise (for speech bubbles).
  function blobRect(x, y, w, h, r, seed, amp = 1.6) {
    const pts = [];
    const corner = (cx, cy, a0) => {
      for (let i = 0; i <= 5; i++) {
        const a = a0 + (i / 5) * Math.PI / 2;
        pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
      }
    };
    corner(x + w - r, y + r, -Math.PI / 2);
    corner(x + w - r, y + h - r, 0);
    corner(x + r, y + h - r, Math.PI / 2);
    corner(x + r, y + r, Math.PI);
    pts.push(pts[0]);
    return wobble(pts, seed, amp, 9);
  }

  // ---------- the landscape ----------

  function hillY(x, base, seed, big, small) {
    return base - (noise(x / 320, seed) + 1) * big - noise(x / 95, seed + 3) * small;
  }

  // Draw a long line as several overlapping strokes with small gaps, like a hand would.
  function brokenLine(ctx, x0, x1, yAt, o) {
    let x = Math.floor(x0 / 200) * 200 - 200;
    let i = Math.floor(x / 200);
    while (x < x1) {
      const len = 130 + rand(i, o.seed) * 160;
      const gap = -14 + rand(i, o.seed + 7) * 26;
      const pts = [];
      for (let px = x; px <= x + len; px += 22) pts.push([px, yAt(px)]);
      stroke(ctx, pts, { ...o, seed: o.seed * 100 + i });
      x += len + gap;
      i++;
    }
  }

  function cloud(ctx, x, y, s, seed) {
    const pts = [];
    const bumps = 4 + Math.floor(rand(seed, 2) * 3);
    for (let i = 0; i <= 40; i++) {
      const a = (i / 40) * Math.PI * 2;
      const top = Math.sin(a) < 0;
      const k = top ? 1 + Math.abs(Math.sin(a * bumps / 2)) * 0.35 : 0.75;
      pts.push([x + Math.cos(a) * s * k, y + Math.sin(a) * s * 0.42 * k]);
    }
    stroke(ctx, pts, { seed, amp: 1.2, width: 1.8, alpha: 0.5 });
  }

  function farTree(ctx, x, y, s, seed) {
    stroke(ctx, [[x, y], [x + 1, y - s * 0.55]], { seed, amp: 0.6, width: 1.6, alpha: 0.5, double: false });
    stroke(ctx, lumpy(x, y - s * 0.78, s * 0.32, s * 0.36, seed, 0.22, 22), { seed: seed + 1, amp: 1, width: 1.6, alpha: 0.5 });
  }

  function tuft(ctx, x, y, size, seed, time, alpha) {
    const blades = 3 + Math.floor(rand(seed, 1) * 3);
    const sway = Math.sin(time * 1.4 + x / 90) * 0.12 + noise(time * 0.3 + x / 200, 9) * 0.08;
    ctx.save();
    ctx.strokeStyle = PENCIL;
    ctx.lineCap = "round";
    ctx.globalAlpha = alpha;
    for (let b = 0; b < blades; b++) {
      const f = blades === 1 ? 0 : b / (blades - 1) - 0.5;
      const h = size * (0.55 + rand(seed * 7 + b, 3) * 0.6) * (1 - Math.abs(f) * 0.5);
      const lean = f * 0.9 + (rand(seed * 5 + b, 4) - 0.5) * 0.5 + sway;
      const bx = x + f * size * 0.35;
      ctx.lineWidth = 1.4 + rand(seed + b, 6) * 0.9;
      ctx.beginPath();
      ctx.moveTo(bx, y);
      ctx.quadraticCurveTo(bx + lean * h * 0.15, y - h * 0.6, bx + lean * h * 0.55, y - h);
      ctx.stroke();
    }
    ctx.restore();
  }

  function flower(ctx, x, y, size, seed, time) {
    const sway = Math.sin(time * 1.2 + x / 70) * 3;
    const tx = x + sway, ty = y - size;
    stroke(ctx, [[x, y], [x + sway * 0.4, y - size * 0.5], [tx, ty]], { seed, amp: 0.6, width: 1.5, alpha: 0.7, double: false });
    stroke(ctx, lumpy(tx, ty - 4, 5, 5, seed, 0.3, 14), { seed: seed + 2, amp: 0.5, width: 1.4, alpha: 0.75, double: false });
    ctx.save();
    ctx.fillStyle = ["#d9a441", "#d98c9a", "#e8dccb"][Math.floor(rand(seed, 8) * 3)];
    ctx.globalAlpha = 0.7;
    ctx.beginPath();
    ctx.arc(tx, ty - 4, 2.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Everything behind the characters. Coordinates are world units.
  function back(ctx, camX, viewW, ground, time) {
    // clouds drift slowly
    const cShift = camX * 0.85 - time * 5;
    for (let i = Math.floor((camX - cShift) / 480) - 1; i * 480 + cShift < camX + viewW + 480; i++) {
      if (rand(i, 11) < 0.35) continue;
      const x = i * 480 + cShift + rand(i, 12) * 200;
      cloud(ctx, x, 70 + rand(i, 13) * 90, 38 + rand(i, 14) * 40, 500 + i);
    }
    // far hills and their trees
    const s1 = camX * 0.7;
    const far = (x) => hillY(x - s1, ground - 115, 1, 26, 10);
    brokenLine(ctx, camX - 50, camX + viewW + 50, far, { seed: 1, amp: 1.8, width: 2, alpha: 0.45 });
    for (let i = Math.floor((camX - s1) / 170) - 1; i * 170 + s1 < camX + viewW + 170; i++) {
      if (rand(i, 21) < 0.62) continue;
      const x = i * 170 + s1 + rand(i, 22) * 80;
      farTree(ctx, x, far(x) + 2, 26 + rand(i, 23) * 22, 900 + i);
    }
    // nearer hills
    const s2 = camX * 0.45;
    const near = (x) => hillY(x - s2, ground - 40, 4, 22, 8);
    brokenLine(ctx, camX - 50, camX + viewW + 50, near, { seed: 2, amp: 2, width: 2, alpha: 0.38 });
    // the street edge, with pebbles and little tufts
    brokenLine(ctx, camX - 50, camX + viewW + 50, (x) => ground + noise(x / 140, 6) * 2.5, { seed: 3, amp: 1.4, width: 2.6, alpha: 0.95 });
    for (let i = Math.floor(camX / 37) - 1; i * 37 < camX + viewW + 40; i++) {
      const r = rand(i, 31);
      const x = i * 37 + rand(i, 32) * 30;
      if (r < 0.32) tuft(ctx, x, ground + 1, 10 + rand(i, 33) * 12, i, time, 0.75);
      else if (r < 0.45) {
        const y = ground + 18 + rand(i, 34) * 50;
        stroke(ctx, [[x, y], [x + 4 + rand(i, 35) * 7, y + (rand(i, 36) - 0.5) * 2]], { seed: i, amp: 0.4, width: 1.6, alpha: 0.4, double: false });
      }
    }
  }

  // Grass and flowers in front of everything, moving a little faster than the street.
  function front(ctx, camX, viewW, bottom, time) {
    const shift = -camX * 0.2;
    for (let i = Math.floor((camX - shift) / 52) - 1; i * 52 + shift < camX + viewW + 60; i++) {
      const r = rand(i, 41);
      if (r < 0.42) continue;
      const x = i * 52 + shift + rand(i, 42) * 36;
      const y = bottom - 4 - rand(i, 43) * 22;
      if (r > 0.94) flower(ctx, x, y, 20 + rand(i, 44) * 14, 700 + i, time);
      else tuft(ctx, x, y, 16 + rand(i, 45) * 20, 300 + i, time, 0.9);
    }
  }

  return { PENCIL, noise, rand, wobble, smoothPath, stroke, lumpy, blobRect, back, front };
})();
