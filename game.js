// town — you draw everyone you meet, and the town slowly remembers itself.
// Story, people and quests live in town.json. Saving lives in save.js,
// pencil scenery in scenery.js, the drawing window in draw.js.

(() => {
  const H = 540;            // logical scene height
  const GROUND = 450;       // where feet touch the street
  const MIN_VIEW_W = 380;
  const PAPER = "#f4f1e8";
  const PAPER_RGB = [244, 241, 232];
  const INK = "#2c2b27";
  const S = window.Sketch;
  const PENCIL = S.PENCIL;
  const HAND = '"Caveat", "Nanum Pen Script", cursive';

  const $ = (id) => document.getElementById(id);
  const canvas = $("game");
  const ctx = canvas.getContext("2d");
  const ui = {
    clock: $("clock"), exit: $("exit"), menuBtn: $("menuBtn"), journalBtn: $("journalBtn"), rest: $("restBtn"),
    menu: $("menu"), journal: $("journal"), page: $("journalPage"), hint: $("hint"), toast: $("toast"),
    title: $("title"), choice: $("choice"), cards: $("cards"), file: $("fileInput"),
  };

  const params = new URLSearchParams(location.search);
  const skipTitle = sessionStorage.getItem("town-skip-title") === "1";
  sessionStorage.removeItem("town-skip-title");

  let town, dpr = 1, scale = 1, viewW = 960, offY = 0, camX = 0;
  let mode = "title";               // "title" | "town" | "inside"
  let started = false, beginning = false;
  let insideHouse = null, iris = null;
  let bubbles = [], hearts = [], effects = [];
  let elapsed = 0, startT = 0.1, clockTime = 0;
  let meeting = null, convo = null, choosing = false, cardsOpen = false, gathering = null;
  let redrawMode = false, pointerDown = false;
  const keys = {};
  let player, people = [], pets = [], houses = [], decor = [];
  let carried = null;
  let baseScale = 1, baseOffY = 0, zoom = 1;
  let puffs = [];
  let rain = 0, rainUntil = 0, nextRainRoll = 60;
  let state = freshState();

  function freshState() {
    return { quests: {}, carrying: null, companions: [], areas: {}, ended: false, walked: 0, x: null, t: null };
  }

  const ease = {
    outBack: (t) => { const c = 1.7; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); },
    inCubic: (t) => t * t * t,
    outCubic: (t) => 1 - Math.pow(1 - t, 3),
  };
  const clamp01 = (v) => Math.max(0, Math.min(1, v));

  // ---------- turning a drawing into a paper cut-out ----------

  function loadImage(src) {
    return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
  }

  function dilate(m, w, h, R) {
    const t = new Uint8Array(m.length), o = new Uint8Array(m.length);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let c = 0;
      for (let x = 0; x < Math.min(R, w); x++) c += m[row + x];
      for (let x = 0; x < w; x++) {
        if (x + R < w) c += m[row + x + R];
        if (x - R - 1 >= 0) c -= m[row + x - R - 1];
        t[row + x] = c > 0 ? 1 : 0;
      }
    }
    for (let x = 0; x < w; x++) {
      let c = 0;
      for (let y = 0; y < Math.min(R, h); y++) c += t[y * w + x];
      for (let y = 0; y < h; y++) {
        if (y + R < h) c += t[(y + R) * w + x];
        if (y - R - 1 >= 0) c -= t[(y - R - 1) * w + x];
        o[y * w + x] = c > 0 ? 1 : 0;
      }
    }
    return o;
  }

  // Crop to what was drawn, then fill everything enclosed by the lines with paper,
  // so a drawing in front hides whatever is behind it.
  function cutout(img) {
    const W = img.naturalWidth || img.width, Hh = img.naturalHeight || img.height;
    const c = document.createElement("canvas");
    c.width = W; c.height = Hh;
    const g = c.getContext("2d", { willReadFrequently: true });
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, W, Hh).data;
    let x0 = W, y0 = Hh, x1 = -1, y1 = -1;
    for (let y = 0; y < Hh; y += 2) {
      for (let x = 0; x < W; x += 2) {
        if (d[(y * W + x) * 4 + 3] > 8) {
          if (x < x0) x0 = x; if (x > x1) x1 = x;
          if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
      }
    }
    if (x1 < 0) return null;
    const pad = 14;
    x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad);
    x1 = Math.min(W, x1 + pad); y1 = Math.min(Hh, y1 + pad);
    const w = x1 - x0, h = y1 - y0, n = w * h;
    const src = g.getImageData(x0, y0, w, h).data;
    const m = new Uint8Array(n);
    for (let i = 0; i < n; i++) m[i] = src[i * 4 + 3] > 24 ? 1 : 0;
    const wall = dilate(m, w, h, 8);
    const outside = new Uint8Array(n);
    const stack = new Int32Array(n);
    let sp = 0;
    const push = (i) => { if (!outside[i] && !wall[i]) { outside[i] = 1; stack[sp++] = i; } };
    for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
    while (sp) {
      const i = stack[--sp], x = i % w;
      if (x > 0) push(i - 1);
      if (x < w - 1) push(i + 1);
      if (i >= w) push(i - w);
      if (i < n - w) push(i + w);
    }
    const out = document.createElement("canvas");
    out.width = w; out.height = h;
    const og = out.getContext("2d");
    const fill = og.createImageData(w, h);
    for (let i = 0; i < n; i++) {
      if (!outside[i]) {
        fill.data[i * 4] = PAPER_RGB[0]; fill.data[i * 4 + 1] = PAPER_RGB[1];
        fill.data[i * 4 + 2] = PAPER_RGB[2]; fill.data[i * 4 + 3] = 255;
      }
    }
    og.putImageData(fill, 0, 0);
    og.drawImage(c, x0, y0, w, h, 0, 0, w, h);
    return out;
  }

  const fit = (img, bw, bh) => { const k = Math.min(bw / img.width, bh / img.height); return { img, w: img.width * k, h: img.height * k }; };

  // Draw a sprite as horizontal slices so it can bend and squash softly
  // (the top sways, the feet stay planted), instead of tilting like a board.
  function drawSoft(sprite, bend, squash, stretch = 1) {
    const { img, w, h } = sprite;
    const N = 16, sh = img.height / N, hh = h * stretch, dh = hh / N;
    for (let i = 0; i < N; i++) {
      const f = 1 - (i + 0.5) / N;
      const dx = bend * f * f;
      const sx = 1 + squash * Math.sin(f * Math.PI);
      const ww = w * sx;
      ctx.drawImage(img, 0, i * sh, img.width, sh + 0.8, -ww / 2 + dx, -hh + i * dh, ww, dh + 0.8);
    }
  }

  // ---------- things in the world ----------

  class Thing {
    constructor(def, kind) {
      this.def = def;
      this.kind = kind;
      this.id = def.id;
      this.name = def.name || def.id;
      this.key = kind === "player" ? "me" : `${kind}:${def.id}`;
      this.x = def.x;
      this.seed = Math.floor(Math.random() * 1000);
      this.sprite = null;
      this.full = null;
      this.appear = 1;
      if (kind === "house") {
        this.boxW = def.width || 280;
        this.boxH = def.height || 300;
        this.inside = { key: `inside:${def.id}`, full: null, appear: 1 };
      } else {
        this.boxH = def.height || (kind === "pet" ? 80 : 150);
        this.boxW = this.boxH * (kind === "pet" ? 1.9 : 1.1);
        this.speed = def.speed || (kind === "pet" ? 75 : 48);
        this.vx = 0; this.dir = 1; this.phase = 0; this.moving = false;
        this.state = "pause"; this.timer = 1 + Math.random() * 3;
        this.lineIndex = 0; this.jump = 0; this.goal = def.x;
      }
    }
    get w() { return this.sprite ? this.sprite.w : this.boxW * (this.kind === "house" ? 1 : 0.6); }
    get h() { return this.sprite ? this.sprite.h : this.boxH; }
    async setDrawing(dataURL, animate) {
      const img = await loadImage(dataURL);
      const cut = cutout(img);
      if (!cut) return;
      this.full = img;
      this.sprite = fit(cut, this.boxW, this.boxH);
      this.appear = animate ? 0 : 1;
      if (animate) Sound.pop();
    }
    hit(wx, wy) {
      if (this.kind === "house") return Math.abs(wx - this.x) < this.w / 2 && wy > GROUND - this.h && wy < GROUND + 10;
      const w = Math.max(this.w, 60);
      return Math.abs(wx - this.x) < w / 2 + 12 && wy > GROUND - this.h - 24 && wy < GROUND + 24;
    }
  }

  const Q = () => town.quests || [];
  const qs = (id) => state.quests[id];
  const byId = (id) => people.find((p) => p.id === id) || pets.find((p) => p.id === id) || null;
  const areaOf = (p) => state.areas[p.id] || p.def.area || [p.def.x - 200, p.def.x + 200];

  // ---------- movement ----------

  function accelerate(m, desired, dt, acc) {
    const dv = desired - m.vx, step = acc * dt;
    const before = m.x;
    m.vx += Math.max(-step, Math.min(step, dv));
    m.x = Math.max(30, Math.min(town.worldWidth - 30, m.x + m.vx * dt));
    m.moving = Math.abs(m.vx) > 6;
    if (m.moving) { m.dir = Math.sign(m.vx); m.phase += Math.abs(m.vx) * dt / (m.h * 0.13); }
    return Math.abs(m.x - before);
  }

  function approach(m, goal, dt, speed, acc) {
    const dx = goal - m.x;
    accelerate(m, Math.sign(dx) * Math.min(speed, Math.abs(dx) * 2.6), dt, acc);
    return Math.abs(dx) < 5 && Math.abs(m.vx) < 25;
  }

  // ---------- drawing the world ----------

  // A new drawing is "drawn in" from the feet up, with a pencil line at the edge,
  // then gives a little squash when it's finished.
  function withReveal(appear, w, h, draw) {
    if (appear >= 1) return draw();
    const k = ease.outCubic(clamp01(appear / 0.8));
    const bounce = appear > 0.8 ? Math.sin(((appear - 0.8) / 0.2) * Math.PI) * 0.07 : 0;
    ctx.save();
    ctx.scale(1 + bounce * 0.6, 1 - bounce);
    ctx.beginPath();
    ctx.rect(-w, -h * k - 3, w * 2, h * k + 10);
    ctx.clip();
    draw();
    ctx.restore();
    if (k < 0.99) {
      const y = -h * k;
      S.stroke(ctx, [[-w * 0.55, y + 2], [-w * 0.1, y - 1], [w * 0.55, y + 1]], { seed: Math.floor(clockTime * 24), amp: 2.2, width: 1.6, color: INK, alpha: 0.55, double: false });
    }
  }

  function shadow(x, w, lift = 0, alpha = 0.1) {
    const k = 1 - Math.min(0.5, Math.abs(lift) / 60);
    ctx.save();
    ctx.fillStyle = `rgba(44, 43, 39, ${alpha * k})`;
    ctx.beginPath();
    ctx.ellipse(x, GROUND + 3, w * 0.4 * k, 5.5 * k, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawMover(m) {
    if (!m.sprite) return drawGhost(m);
    const talking = convo && convo.who === m && convo.bubble && convo.bubble.shown < convo.bubble.text.length;
    const walk = m.moving ? Math.min(1, Math.abs(m.vx) / 60) : 0;
    const w = m.sprite.w;
    const bend = Math.sin(m.phase) * w * 0.07 * walk + m.dir * w * 0.04 * walk
      + Math.sin(clockTime * 1.1 + m.seed) * w * 0.015 * (1 - walk);
    const sleeping = m.kind === "pet" && m.state === "sleep" && !m.moving;
    const chatter = talking ? Math.abs(Math.sin(clockTime * 20)) : 0;
    const squash = walk * Math.abs(Math.sin(m.phase)) * 0.05 + (1 - walk) * Math.sin(clockTime * 2 + m.seed) * 0.02 + (sleeping ? 0.08 : 0) + chatter * 0.05;
    const stretch = (sleeping ? 0.86 : 1) * (1 - walk * Math.abs(Math.sin(m.phase)) * 0.03) * (1 - chatter * 0.035);
    const bob = -Math.abs(Math.sin(m.phase)) * 5 * walk;
    const lift = -Math.sin(clamp01(m.jump) * Math.PI) * 20;
    shadow(m.x, w, lift + bob);
    ctx.save();
    ctx.translate(m.x, GROUND + bob + lift);
    withReveal(m.appear, w, m.sprite.h, () => drawSoft(m.sprite, bend, squash, stretch));
    ctx.restore();
    if (sleeping) {
      ctx.save();
      ctx.fillStyle = INK;
      const z = (clockTime * 0.5 + m.seed) % 1;
      ctx.globalAlpha = 0.6 * Math.sin(z * Math.PI);
      ctx.font = `26px ${HAND}`;
      ctx.textAlign = "center";
      ctx.fillText("z", m.x + w * 0.35 + z * 12, GROUND - m.h - z * 26);
      ctx.restore();
    }
  }

  function drawHouse(hs) {
    if (!hs.sprite) return drawGhost(hs);
    shadow(hs.x, hs.sprite.w * 1.15, 0, 0.08);
    ctx.save();
    ctx.translate(hs.x, GROUND);
    withReveal(hs.appear, hs.sprite.w, hs.sprite.h, () => ctx.drawImage(hs.sprite.img, -hs.sprite.w / 2, -hs.sprite.h, hs.sprite.w, hs.sprite.h));
    ctx.restore();
  }

  function drawGhost(t) {
    const isMeeting = meeting && meeting.thing === t;
    const alpha = isMeeting ? 0.95 : 0.45 + Math.sin(clockTime * 2 + t.seed) * 0.12;
    const wob = isMeeting ? Math.sin(clockTime * 18) * 2 : 0;
    const h = t.boxH;
    ctx.save();
    ctx.translate(t.x + wob, GROUND);
    ctx.setLineDash([7, 9]);
    const o = { seed: t.seed, amp: 1.2, width: 2.2, alpha, double: false };
    if (t.kind === "house") {
      const w = t.boxW;
      S.stroke(ctx, [[-w / 2, 0], [-w / 2, -h * 0.64], [0, -h], [w / 2, -h * 0.64], [w / 2, 0]], o);
    } else if (t.kind === "pet") {
      S.stroke(ctx, S.lumpy(0, -h * 0.42, h * 0.75, h * 0.42, t.seed, 0.08), o);
    } else {
      S.stroke(ctx, S.lumpy(0, -h * 0.86, h * 0.14, h * 0.14, t.seed, 0.08, 18), o);
      S.stroke(ctx, [[-h * 0.2, 0], [-h * 0.2, -h * 0.45], [-h * 0.1, -h * 0.68], [h * 0.1, -h * 0.68], [h * 0.2, -h * 0.45], [h * 0.2, 0]], o);
    }
    ctx.setLineDash([]);
    ctx.fillStyle = PENCIL;
    ctx.globalAlpha = alpha;
    ctx.font = `${isMeeting ? 52 : 40}px ${HAND}`;
    ctx.textAlign = "center";
    ctx.fillText("?", 0, -h * (t.kind === "house" ? 0.38 : t.kind === "pet" ? 0.3 : 0.32));
    ctx.restore();
  }

  // decorations you drew for people: a sign, a tree, lanterns, the moon
  function addDecor(q, cut, animate) {
    const p = q.place;
    if (!p || p.eat) return;
    if (animate) Sound.pop();
    decor = decor.filter((d) => d.q !== q.id);
    if (p.along) {
      p.along.forEach((x, i) => decor.push({ q: q.id, kind: "lantern", x, sprite: fit(cut, p.height * 1.3, p.height), seed: i * 13 + 3, appear: animate ? -i * 0.15 : 1 }));
    } else if (p.sky) {
      decor.push({ q: q.id, kind: "sky", sprite: fit(cut, p.height * 1.5, p.height), appear: animate ? 0 : 1 });
    } else {
      decor.push({ q: q.id, kind: "ground", x: p.x, sprite: fit(cut, p.height * 1.6, p.height), seed: q.id.length * 7, appear: animate ? 0 : 1 });
    }
  }

  const STRING_Y = GROUND - 262;
  function drawGroundDecor() {
    for (const d of decor) {
      if (d.kind !== "ground") continue;
      shadow(d.x, d.sprite.w * 0.9, 0, 0.08);
      ctx.save();
      ctx.translate(d.x, GROUND);
      withReveal(d.appear, d.sprite.w, d.sprite.h, () => drawSoft(d.sprite, Math.sin(clockTime * 0.8 + d.seed) * d.sprite.w * 0.025, 0));
      ctx.restore();
    }
  }

  function drawLanterns() {
    const ls = decor.filter((d) => d.kind === "lantern");
    if (!ls.length) return;
    for (let i = 0; i < ls.length - 1; i++) {
      const a = ls[i], b = ls[i + 1];
      if (b.x < camX - 50 || a.x > camX + viewW + 50) continue;
      const pts = [];
      for (let k = 0; k <= 10; k++) {
        const f = k / 10;
        pts.push([a.x + (b.x - a.x) * f, STRING_Y + Math.sin(f * Math.PI) * 22]);
      }
      S.stroke(ctx, pts, { seed: i + 40, amp: 0.6, width: 1.4, alpha: clamp01(Math.min(a.appear, b.appear) + 1) * 0.75, double: false });
    }
    for (const d of ls) {
      if (d.appear <= 0) continue;
      const a = Math.max(0.01, ease.outBack(clamp01(d.appear)));
      ctx.save();
      ctx.translate(d.x, STRING_Y);
      ctx.rotate(Math.sin(clockTime * 1.5 + d.seed) * 0.09);
      ctx.strokeStyle = PENCIL;
      ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, 12); ctx.stroke();
      ctx.scale(a, a);
      ctx.drawImage(d.sprite.img, -d.sprite.w / 2, 12, d.sprite.w, d.sprite.h);
      ctx.restore();
    }
  }

  function moonPos(d) { return { x: camX * 0.97 + viewW * 0.78, y: 50 + d.sprite.h / 2 }; }

  function drawGlows(night) {
    if (night <= 0) return;
    const glow = (x, y, r, a) => {
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(255, 206, 128, ${a})`);
      g.addColorStop(1, "rgba(255, 206, 128, 0)");
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    };
    for (const hs of houses) if (hs.sprite) glow(hs.x, GROUND - hs.sprite.h * 0.3, hs.sprite.w * 0.7, 0.36 * night);
    for (const d of decor) {
      if (d.kind === "lantern" && d.appear > 0) glow(d.x, STRING_Y + 12 + d.sprite.h / 2, 70, 0.5 * night);
      if (d.kind === "sky") {
        const p = moonPos(d);
        glow(p.x, p.y, d.sprite.w * 1.1, 0.25 * night);
        ctx.save();
        ctx.globalAlpha = night * clamp01(d.appear + 0.01);
        ctx.drawImage(d.sprite.img, p.x - d.sprite.w / 2, p.y - d.sprite.h / 2, d.sprite.w, d.sprite.h);
        ctx.restore();
      }
    }
  }

  function drawCarried() {
    if (!carried || !player.sprite) return;
    const walk = player.moving ? 1 : 0;
    const x = player.x + player.dir * (player.w / 2 + 6);
    const y = GROUND - player.h * 0.42 - Math.abs(Math.sin(player.phase)) * 4 * walk + Math.sin(clockTime * 2) * 1.5;
    ctx.drawImage(carried.img, x - carried.w / 2, y - carried.h / 2, carried.w, carried.h);
  }

  function drawEffects(dt) {
    for (const e of effects) {
      e.t += dt;
      const k = clamp01(e.t / e.dur);
      const s = (1 - ease.inCubic(k)) * Math.min(1, e.t * 5);
      const x = e.x + (e.tx - e.x) * k, y = e.y + (e.ty - e.y) * k - Math.sin(k * Math.PI) * 30;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.sin(e.t * 9) * 0.15);
      ctx.scale(s, s);
      ctx.drawImage(e.sprite.img, -e.sprite.w / 2, -e.sprite.h / 2, e.sprite.w, e.sprite.h);
      ctx.restore();
    }
    effects = effects.filter((e) => e.t < e.dur);
  }

  // ---------- markers: "!" over people with something to say ----------

  function readyFetch(t) {
    return Q().find((q) => q.type === "fetch" && q.giver === t.id && qs(q.id) === "active" && (() => {
      const p = byId(q.pet); return p && p.state === "follow";
    })());
  }
  function deliveryFor(id) {
    return Q().find((q) => q.type === "deliver" && q.to === id && qs(q.id) === "active" && state.carrying === q.id);
  }
  function prereqOK(q) {
    return (q.after || []).every((k) => k.startsWith("quest:") ? qs(k.slice(6)) === "done" : Save.drawings.has(k));
  }
  const available = (id) => Q().find((q) => q.giver === id && !qs(q.id) && prereqOK(q));
  const activeFrom = (id) => Q().find((q) => q.giver === id && qs(q.id) === "active");

  function markerFor(t) {
    if (!t.sprite) return null;
    if (deliveryFor(t.id) || readyFetch(t) || available(t.id)) return "!";
    if (activeFrom(t.id)) return "...";
    return null;
  }

  function drawMarker(t, mark) {
    const x = t.x, y = GROUND - t.h - 34 + Math.sin(clockTime * 3 + t.seed) * 4;
    ctx.save();
    ctx.fillStyle = "#fbf9f3";
    const pts = S.lumpy(x, y, 15, 15, t.seed, 0.1, 20);
    ctx.beginPath(); S.smoothPath(ctx, pts, true); ctx.fill();
    S.stroke(ctx, pts, { seed: t.seed + 3, amp: 0.6, width: 1.6, color: INK, alpha: 0.9 });
    ctx.fillStyle = INK;
    ctx.font = `${mark === "!" ? 28 : 22}px ${HAND}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(mark, x, mark === "!" ? y + 1 : y - 4);
    ctx.restore();
  }

  function guideTarget() {
    for (const q of Q()) {
      if (qs(q.id) !== "active") continue;
      if (q.type === "deliver") return state.carrying === q.id ? byId(q.to) : byId(q.giver);
      if (q.type === "fetch") { const p = byId(q.pet); return p && p.state === "follow" ? byId(q.giver) : p; }
      return byId(q.giver);
    }
    let best = null, bd = Infinity;
    for (const t of [...people, ...pets]) {
      if (t.sprite && available(t.id)) { const d = Math.abs(t.x - player.x); if (d < bd) { bd = d; best = t; } }
    }
    return best;
  }

  function drawGuide() {
    const t = guideTarget();
    if (!t || !t.sprite) return;
    const left = t.x < camX - 10, right = t.x > camX + viewW + 10;
    if (!left && !right) return;
    const x = left ? camX + 34 : camX + viewW - 34, y = GROUND - 175 + Math.sin(clockTime * 2.5) * 3;
    const d = left ? -1 : 1;
    S.stroke(ctx, [[x - d * 16, y], [x + d * 16, y]], { seed: 11, amp: 0.5, width: 2, color: INK, alpha: 0.75, double: false });
    S.stroke(ctx, [[x + d * 6, y - 9], [x + d * 16, y], [x + d * 6, y + 9]], { seed: 12, amp: 0.5, width: 2, color: INK, alpha: 0.75, double: false });
    ctx.save();
    ctx.fillStyle = INK;
    ctx.globalAlpha = 0.75;
    ctx.font = `24px ${HAND}`;
    ctx.textAlign = left ? "left" : "right";
    ctx.fillText(t.name, x - d * 18, y + 30);
    ctx.restore();
  }

  // ---------- time of day ----------

  const TINTS = [
    [0.00, 255, 205, 160, 0.20], [0.20, 255, 250, 240, 0.00], [0.48, 255, 250, 240, 0.00],
    [0.58, 255, 150, 100, 0.24], [0.68, 70, 60, 120, 0.40], [0.76, 22, 28, 70, 0.55],
    [0.94, 22, 28, 70, 0.55], [1.00, 255, 205, 160, 0.20],
  ];
  const dayLen = () => town.dayLengthSeconds || 420;
  const dayT = () => (((startT + elapsed / dayLen()) % 1) + 1) % 1;
  function setTime(t) { startT = (((t - elapsed / dayLen()) % 1) + 1) % 1; }
  function tintAt(t) {
    for (let i = 0; i < TINTS.length - 1; i++) {
      const a = TINTS[i], b = TINTS[i + 1];
      if (t >= a[0] && t <= b[0]) {
        const k = (t - a[0]) / (b[0] - a[0] || 1);
        return a.slice(1).map((v, j) => v + (b[j + 1] - v) * k);
      }
    }
    return TINTS[0].slice(1);
  }
  const phase = (t) => (t < 0.2 ? "morning" : t < 0.52 ? "day" : t < 0.68 ? "evening" : "night");
  const nightness = (t) => (t > 0.6 ? clamp01((tintAt(t)[3] - 0.25) / 0.25) : 0);

  // ---------- speech bubbles and conversations ----------

  // Text types itself out; each couple of letters makes a little voice blip.
  function say(text, x, y, owner, dur = 4, more = false) {
    bubbles = bubbles.filter((b) => b.owner !== owner);
    const who = byId(owner);
    const b = { text, x, y, owner, t: dur, age: 0, more, seed: 1 + Math.floor(Math.random() * 900), shown: 0, voice: who ? who.kind : null };
    bubbles.push(b);
    return b;
  }

  function typeBubbles(dt) {
    for (const b of bubbles) {
      if (b.shown >= b.text.length) continue;
      const before = Math.floor(b.shown);
      b.shown = Math.min(b.text.length, b.shown + dt * 40);
      for (let i = before; i < Math.floor(b.shown); i++) {
        const c = b.text[i];
        if (i % 2 === 0 && /[A-Za-z0-9가-힣]/.test(c) && b.voice) Sound.voice(b.owner, b.voice);
      }
    }
  }
  function endBubble(owner) { for (const b of bubbles) if (b.owner === owner) b.t = Math.min(b.t, 0.3); }

  function wrap(text, maxW) {
    const words = text.split(" ");
    const lines = [];
    let line = "";
    for (const w of words) {
      const test = line ? line + " " + w : w;
      if (ctx.measureText(test).width > maxW && line) { lines.push(line); line = w; } else line = test;
    }
    if (line) lines.push(line);
    return lines;
  }

  function drawBubble(b) {
    ctx.font = `30px ${HAND}`;
    const lines = wrap(b.text, 250);
    const lh = 28;
    const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 34;
    const h = lines.length * lh + 18;
    const pop = Math.min(1, ease.outBack(Math.min(1, b.age * 4)));
    let bx = b.x;
    if (mode === "town") bx = Math.max(camX + w / 2 + 8, Math.min(camX + viewW - w / 2 - 8, b.x));
    ctx.save();
    ctx.globalAlpha = Math.min(1, b.t * 3);
    ctx.translate(bx, b.y);
    ctx.scale(pop, pop);
    const x = -w / 2, y = -h - 16, tx = Math.max(x + 18, Math.min(x + w - 18, b.x - bx));
    const pts = S.blobRect(x, y, w, h, 15, b.seed, 1.3);
    ctx.fillStyle = "#fbf9f3";
    ctx.beginPath(); S.smoothPath(ctx, pts, true); ctx.fill();
    ctx.beginPath(); ctx.moveTo(tx - 9, y + h - 3); ctx.lineTo(tx - 1, y + h + 14); ctx.lineTo(tx + 9, y + h - 3); ctx.fill();
    S.stroke(ctx, pts, { seed: b.seed, amp: 0.7, width: 1.7, color: INK, alpha: 0.9 });
    S.stroke(ctx, [[tx - 9, y + h - 1], [tx - 1, y + h + 14], [tx + 9, y + h - 1]], { seed: b.seed + 9, amp: 0.4, width: 1.7, color: INK, alpha: 0.9, double: false });
    ctx.fillStyle = INK;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    let left = Math.floor(b.shown);
    lines.forEach((l, i) => {
      if (left <= 0) return;
      const part = l.slice(0, left);
      left -= l.length + 1;
      ctx.textAlign = "left";
      ctx.fillText(part, -ctx.measureText(l).width / 2, y + 9 + lh / 2 + i * lh);
    });
    if (b.more && b.shown >= b.text.length) {
      ctx.globalAlpha *= 0.5 + 0.5 * Math.sin(clockTime * 5);
      ctx.beginPath(); ctx.moveTo(w / 2 - 20, y + h - 13); ctx.lineTo(w / 2 - 12, y + h - 13); ctx.lineTo(w / 2 - 16, y + h - 8); ctx.fill();
    }
    ctx.restore();
  }

  function drawHeart(hh) {
    const s = 9, x = hh.x, y = hh.y - (1.4 - hh.t) * 30;
    ctx.save();
    ctx.globalAlpha = Math.min(1, hh.t * 2);
    ctx.strokeStyle = "#b5523b";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, y + s);
    ctx.bezierCurveTo(x - s * 1.6, y - s * 0.2, x - s * 0.6, y - s * 1.3, x, y - s * 0.3);
    ctx.bezierCurveTo(x + s * 0.6, y - s * 1.3, x + s * 1.6, y - s * 0.2, x, y + s);
    ctx.stroke();
    ctx.restore();
  }

  function anchorOf(who) {
    if (who === "room") { const r = insideRect(); return { x: r.x + r.w / 2, y: r.y + r.h - 20 }; }
    return { x: who.x, y: GROUND - who.h - 14 };
  }
  const ownerOf = (who) => (who === "room" ? "room" : who.id);

  function speak(who, lines, then) {
    lines = (lines || []).filter(Boolean);
    if (!lines.length) { if (then) then(); return; }
    if (who !== "room" && who.kind !== "player") { who.state = "talk"; who.timer = 999; }
    convo = { who, lines, i: 0, then, t: 0, dur: 3 };
    showLine();
  }
  function showLine() {
    const a = anchorOf(convo.who), text = convo.lines[convo.i];
    convo.bubble = say(text, a.x, a.y, ownerOf(convo.who), 999, convo.i < convo.lines.length - 1);
    convo.t = 0;
    convo.dur = Math.max(1.8, text.length * 0.035 + 1.4);
  }
  function advance() {
    if (!convo) return;
    const b = convo.bubble;
    if (b && b.shown < b.text.length) { if (b.age > 0.15) b.shown = b.text.length; return; }
    if (convo.t < 0.2) return;
    convo.i++;
    if (convo.i >= convo.lines.length) {
      const c = convo;
      convo = null;
      endBubble(ownerOf(c.who));
      if (c.who !== "room" && c.who.state === "talk") {
        if (c.who.kind === "pet" && keepsFollowing(c.who)) { c.who.state = "follow"; c.who.timer = Infinity; }
        else c.who.timer = 2.5;
      }
      if (c.then) c.then();
    } else showLine();
  }

  function choose(options) {
    return new Promise((resolve) => {
      choosing = true;
      ui.choice.innerHTML = "";
      options.forEach((o, i) => {
        const b = document.createElement("button");
        b.className = "choice-btn";
        b.textContent = o;
        b.addEventListener("click", (e) => {
          e.stopPropagation();
          ui.choice.hidden = true;
          choosing = false;
          resolve(i);
        });
        ui.choice.appendChild(b);
      });
      ui.choice.hidden = false;
    });
  }

  let cardNext = null;
  function showCards(lines) {
    return new Promise((resolve) => {
      cardsOpen = true;
      const txt = ui.cards.querySelector(".card-text");
      let i = 0, lock = true;
      txt.textContent = lines[0];
      ui.cards.classList.add("fading");
      ui.cards.hidden = false;
      requestAnimationFrame(() => requestAnimationFrame(() => ui.cards.classList.remove("fading")));
      setTimeout(() => { lock = false; }, 700);
      cardNext = () => {
        if (lock) return;
        lock = true;
        i++;
        if (i >= lines.length) {
          ui.cards.classList.add("fading");
          setTimeout(() => { ui.cards.hidden = true; cardsOpen = false; cardNext = null; resolve(); }, 620);
          return;
        }
        txt.classList.add("out");
        setTimeout(() => {
          txt.textContent = lines[i];
          txt.classList.remove("out");
          txt.classList.add("in");
          requestAnimationFrame(() => requestAnimationFrame(() => { txt.classList.remove("in"); setTimeout(() => { lock = false; }, 300); }));
        }, 450);
      };
    });
  }
  ui.cards.addEventListener("pointerdown", () => cardNext && cardNext());

  function toast(text, ms = 3200) {
    ui.toast.hidden = true;
    void ui.toast.offsetWidth;
    ui.toast.textContent = text;
    ui.toast.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { ui.toast.hidden = true; }, ms);
  }

  // ---------- meeting things and drawing them ----------

  function padText(t) {
    if (t.kind === "player") return { title: "draw yourself", sub: t.def.meet || "This is you." };
    const fallback = { person: "Someone is here. Who are they?", pet: "Something small is here.", house: "There's a building here." };
    return { title: `draw ${t.name}`, sub: t.def.meet || fallback[t.kind] };
  }
  const aspectFor = (t) => (t.kind === "house" ? t.boxW / t.boxH : t.kind === "pet" ? 4 / 3 : 3 / 4);

  async function savePad(blob, key) {
    const url = await Save.blobToDataURL(blob);
    await Save.put(key, url);
    return url;
  }

  async function drawFor(t, { cancelable = false, redraw = false } = {}) {
    const blob = await DrawPad.open({ ...padText(t), aspect: aspectFor(t), initial: t.full, cancelable });
    meeting = null;
    if (!blob) return;
    const url = await savePad(blob, t.key);
    await t.setDrawing(url, true);
    persist();
    if (redraw) return;
    if (t.kind === "player") return;
    if (t.kind === "person") {
      setTimeout(() => speak(t, t.def.hello, () => {
        if (available(t.id) || deliveryFor(t.id)) talk(t);
      }), 650);
    } else if (t.kind === "pet") {
      setTimeout(() => { petPet(t); if (available(t.id)) setTimeout(() => talk(t), 900); }, 650);
    }
  }

  async function drawInsideFor(hs, cancelable) {
    const blob = await DrawPad.open({
      title: `inside ${hs.name}`, sub: "What does it look like in here?",
      aspect: 16 / 10, initial: hs.inside.full, cancelable,
    });
    if (blob) {
      const url = await savePad(blob, hs.inside.key);
      hs.inside.full = await loadImage(url);
      hs.inside.appear = 0;
      Sound.pop();
    }
    if (hs.inside.full) showCaption();
  }

  function checkEncounter() {
    if (isBusy() || mode !== "town" || !player.sprite) return;
    let best = null, bestD = Infinity;
    for (const t of [...pets, ...people, ...houses]) {
      if (t.sprite) continue;
      const d = Math.abs(t.x - player.x);
      if (d < t.boxW / 2 + 170 && d < bestD) { best = t; bestD = d; }
    }
    if (best) { meeting = { thing: best, t: 0 }; player.target = null; }
  }

  // ---------- quests ----------

  function talk(t) {
    const d = deliveryFor(t.id);
    if (d) return speak(t, d.delivered, () => complete(d, t));
    const ready = readyFetch(t);
    if (ready) return complete(ready, t);
    const act = activeFrom(t.id);
    if (act) {
      if (act.type === "fetch") return speak(t, act.remind);
      if (act.type === "answer") return speak(t, act.remind, () => askQuestion(act, t));
      if (act.type === "deliver" && state.carrying === act.id) return speak(t, act.remind);
      return speak(t, act.remind, () => drawQuestItem(act, t));
    }
    const q = available(t.id);
    if (q) {
      return speak(t, q.ask, async () => {
        if (q.type === "answer") { state.quests[q.id] = "active"; persist(); return askQuestion(q, t); }
        const pick = await choose([q.accept || "okay", q.decline || "not now"]);
        if (pick !== 0) return speak(t, [q.declined || (t.kind === "pet" ? "..." : "Okay. Maybe later.")]);
        state.quests[q.id] = "active";
        persist();
        toast(`new in your journal: ${q.journal}`);
        if (q.type !== "fetch") drawQuestItem(q, t);
      });
    }
    if (t.kind === "pet") return petPet(t);
    speak(t, [nextLine(t)]);
  }

  async function askQuestion(q, t) {
    say(q.question, t.x, GROUND - t.h - 14, t.id, 999);
    t.state = "talk"; t.timer = 999;
    const pick = await choose([...q.options, q.notSure || "not sure"]);
    endBubble(t.id);
    if (pick === q.answer) return complete(q, t);
    if (pick === q.options.length) return speak(t, ["Take your time."]);
    speak(t, q.wrong);
  }

  async function drawQuestItem(q, t) {
    const key = `item:${q.id}`;
    const old = Save.drawings.get(key);
    const blob = await DrawPad.open({ ...q.draw, initial: old ? await loadImage(old) : null, cancelable: true });
    if (!blob) return speak(t, ["Whenever you're ready."]);
    const url = await savePad(blob, key);
    const cut = cutout(await loadImage(url));
    if (!cut) return;
    if (q.type === "deliver") {
      state.carrying = q.id;
      carried = fit(cut, 52, 46);
      persist();
      toast(`carrying ${q.carry || "something"}`);
      return speak(t, ["Thank you!"]);
    }
    if (q.place && q.place.eat) {
      effects.push({ sprite: fit(cut, 60, 44), x: player.x, y: GROUND - 80, tx: t.x, ty: GROUND - t.h * 0.5, t: 0, dur: 1.4 });
      setTimeout(() => { hearts.push({ x: t.x, y: GROUND - t.h - 6, t: 1.4 }); t.jump = 0.001; complete(q, t); }, 1500);
      return;
    }
    addDecor(q, cut, true);
    setTimeout(() => complete(q, t), 700);
  }

  async function redrawItem(q) {
    const key = `item:${q.id}`;
    const old = Save.drawings.get(key);
    const blob = await DrawPad.open({ ...q.draw, initial: old ? await loadImage(old) : null, cancelable: true });
    if (!blob) return;
    const url = await savePad(blob, key);
    const cut = cutout(await loadImage(url));
    if (cut) addDecor(q, cut, true);
  }

  function complete(q, who) {
    state.quests[q.id] = "done";
    if (state.carrying === q.id) { state.carrying = null; carried = null; }
    if (q.type === "fetch") {
      if (q.newArea) state.areas[q.pet] = q.newArea;
      const p = byId(q.pet);
      if (p) { p.state = "sit"; p.timer = 3; }
    }
    if (q.companion) {
      const p = byId(q.giver);
      if (p && !state.companions.includes(p.id)) state.companions.push(p.id);
      if (p) { p.state = "follow"; p.timer = Infinity; }
    }
    persist();
    toast(`done: ${q.journal}`);
    Sound.chime();
    if (q.weather === "rain") startRain(45);
    speak(who, q.done, () => {
      if (q.ending) maybeEnding();
      if (available(who.id) || deliveryFor(who.id)) setTimeout(() => { if (!isBusy()) talk(who); }, 400);
    });
  }

  function startRain(seconds) { rainUntil = clockTime + seconds; }

  function nextLine(p) {
    const L = p.def.lines || {};
    if (rain > 0.4 && L.rain && L.rain.length) return L.rain[p.lineIndex++ % L.rain.length];
    const pool = [...(L[phase(dayT())] || []), ...(L.all || [])];
    const list = pool.length ? pool : (L.day || ["..."]);
    return list[p.lineIndex++ % list.length];
  }

  const keepsFollowing = (p) => state.companions.includes(p.id)
    || Q().some((q) => q.type === "fetch" && q.pet === p.id && qs(q.id) === "active");

  function petPet(p) {
    p.jump = 0.001;
    if (p.def.sound === "meow") Sound.meow(); else Sound.bark();
    p.state = "follow";
    p.timer = keepsFollowing(p) ? Infinity : 15;
    hearts.push({ x: p.x, y: GROUND - p.h - 6, t: 1.4 });
    const says = p.def.says || [];
    if (says.length) say(says[p.lineIndex++ % says.length], p.x, GROUND - p.h - 30, p.id, 2.2);
  }

  function interactWith(t) {
    const side = Math.sign(player.x - t.x) || -1;
    if (t.kind === "house") return goTo(t.x, () => enterHouse(t));
    goTo(t.x + side * (t.w / 2 + (t.kind === "pet" ? 35 : 50)), () => {
      if (t.kind === "pet" && !available(t.id) && !activeFrom(t.id)) petPet(t);
      else talk(t);
    });
    if (t.state !== "follow" && t.state !== "talk") { t.state = "wait"; t.timer = 4; }
  }

  function maybeEnding() {
    const last = Q().find((q) => q.ending);
    if (!last || qs(last.id) !== "done" || state.ended || mode !== "town" || isBusy()) return;
    if (phase(dayT()) !== "night") return;
    state.ended = true;
    persist();
    gathering = { t: 0, carded: false };
    const offs = [-170, 170, 290, -290];
    people.forEach((p, i) => { if (p.sprite) { p.state = "gather"; p.goal = player.x + offs[i % offs.length]; } });
    pets.forEach((p) => { if (p.sprite) { p.state = "follow"; p.timer = 30; } });
  }

  // ---------- houses ----------

  const screenPoint = (wx, wy) => ({ x: (wx - camX) * scale, y: wy * scale + offY });

  function goTo(x, then) {
    player.target = { x: Math.max(30, Math.min(town.worldWidth - 30, x)), then };
  }

  function enterHouse(hs) {
    Sound.door();
    startIris(screenPoint(hs.x, GROUND - hs.h * 0.2), () => {
      mode = "inside";
      insideHouse = hs;
      bubbles = [];
      return { x: canvas.width / 2, y: canvas.height / 2 };
    }, () => {
      if (!hs.inside.full) drawInsideFor(hs, false);
      else showCaption();
    });
  }

  function leaveHouse() {
    if (isBusy() || mode !== "inside") return;
    const hs = insideHouse;
    startIris({ x: canvas.width / 2, y: canvas.height / 2 }, () => {
      mode = "town";
      insideHouse = null;
      bubbles = [];
      player.x = hs.x;
      player.vx = 0;
      snapCamera();
      return screenPoint(hs.x, GROUND - hs.h * 0.2);
    });
  }

  function showCaption() {
    if (!insideHouse || !insideHouse.def.inside) return;
    const r = insideRect();
    say(insideHouse.def.inside, r.x + r.w / 2, r.y + r.h - 20, "room", 4.5);
  }

  function insideRect() {
    const img = insideHouse && insideHouse.inside.full;
    const aspect = img ? img.width / img.height : 1.6;
    const top = 74, margin = 26;
    let w = viewW - margin * 2, h = w / aspect;
    if (h > H - top - margin) { h = H - top - margin; w = h * aspect; }
    return { x: (viewW - w) / 2, y: top + (H - top - margin - h) / 2, w, h };
  }

  function drawInside() {
    const r = insideRect();
    const room = insideHouse.inside;
    if (room.full) {
      ctx.save();
      ctx.globalAlpha = room.appear < 1 ? Math.max(0.01, ease.outCubic(clamp01(room.appear))) : 1;
      ctx.fillStyle = "#fffdf8";
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.drawImage(room.full, r.x, r.y, r.w, r.h);
      ctx.restore();
    }
    const pts = [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h], [r.x, r.y]];
    if (!room.full) ctx.setLineDash([7, 9]);
    S.stroke(ctx, pts, { seed: 77, amp: 1.2, width: 2, alpha: room.full ? 0.8 : 0.5 });
    ctx.setLineDash([]);
  }

  async function rest() {
    if (isBusy()) return;
    const night = phase(dayT()) === "night";
    await showCards(night ? ["You sleep soundly.", "Morning comes."] : ["You curl up for a nap.", "When you wake, it's dark outside."]);
    setTime(night ? 0.06 : 0.78);
    persist();
  }

  // ---------- circle-wipe transition ----------

  function startIris(from, swap, after) { Sound.whoosh(); iris = { stage: "close", t: 0, at: from, swap, after }; }

  function updateIris(dt) {
    if (!iris) return;
    iris.t += dt / 0.55;
    if (iris.t < 1) return;
    if (iris.stage === "close") {
      iris.at = (iris.swap && iris.swap()) || iris.at;
      iris.stage = "open";
      iris.t = 0;
    } else {
      const after = iris.after;
      iris = null;
      if (after) after();
    }
  }

  function drawIris() {
    if (!iris) return;
    const { x, y } = iris.at;
    const maxR = Math.hypot(Math.max(x, canvas.width - x), Math.max(y, canvas.height - y)) + 30;
    const k = iris.stage === "close" ? 1 - ease.inCubic(clamp01(iris.t)) : ease.outCubic(clamp01(iris.t));
    const r = Math.max(0, maxR * k);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const pts = S.lumpy(x, y, r, r, 5, 0.04, 48);
    ctx.fillStyle = PAPER;
    ctx.beginPath();
    ctx.rect(0, 0, canvas.width, canvas.height);
    if (r > 1) S.smoothPath(ctx, pts, true);
    ctx.fill("evenodd");
    if (r > 1) S.stroke(ctx, pts, { seed: 6, amp: 1, width: 2 * dpr, color: INK, alpha: 0.8 });
  }

  // ---------- updates ----------

  function updatePlayer(dt) {
    if (!player.sprite) return;
    const kdir = (keys.ArrowRight || keys.d ? 1 : 0) - (keys.ArrowLeft || keys.a ? 1 : 0);
    let moved = 0;
    if (isBusy()) moved = accelerate(player, 0, dt, 1000);
    else if (kdir) { player.target = null; moved = accelerate(player, kdir * player.speed, dt, 900); }
    else if (player.target) {
      const before = player.x;
      if (approach(player, player.target.x, dt, player.speed, 900)) {
        player.vx = 0;
        player.moving = false;
        const then = player.target.then;
        player.target = null;
        if (then) then();
      }
      moved = Math.abs(player.x - before);
    } else moved = accelerate(player, 0, dt, 1000);
    state.walked += moved;
    const stepNow = Math.floor(player.phase / Math.PI);
    if (player.moving && stepNow !== player.lastStep) {
      player.lastStep = stepNow;
      Sound.step(Math.min(1, Math.abs(player.vx) / 200));
      if (stepNow % 2 === 0) puff(player.x - player.dir * player.w * 0.2, 1);
    }
    if (player.lastDir && Math.sign(player.vx) && Math.sign(player.vx) !== player.lastDir && Math.abs(player.vx) > 40) {
      for (let i = 0; i < 3; i++) puff(player.x + (i - 1) * 8, 1.4);
    }
    if (Math.abs(player.vx) > 40) player.lastDir = Math.sign(player.vx);
  }

  function puff(x, size) {
    puffs.push({ x: x + (Math.random() - 0.5) * 8, y: GROUND - 2, r: 3 * size, vx: (Math.random() - 0.5) * 20, t: 0, dur: 0.5 + Math.random() * 0.25, seed: Math.floor(Math.random() * 500) });
  }

  function drawPuffs(dt) {
    for (const p of puffs) {
      p.t += dt;
      const k = p.t / p.dur;
      p.x += p.vx * dt;
      S.stroke(ctx, S.lumpy(p.x, p.y - k * 10, p.r + k * 7, (p.r + k * 7) * 0.7, p.seed, 0.2, 12),
        { seed: p.seed, amp: 0.5, width: 1.3, alpha: (1 - k) * 0.5, double: false });
    }
    puffs = puffs.filter((p) => p.t < p.dur);
  }

  function updatePerson(p, dt) {
    if (!p.sprite) return;
    if (p.appear < 1) p.appear = Math.min(1, p.appear + dt * 1.1);
    p.timer -= dt;
    if (p.state === "gather") {
      if (approach(p, p.goal, dt, 70, 160)) p.dir = Math.sign(player.x - p.x) || p.dir;
      return;
    }
    if (p.state === "walk") {
      if (approach(p, p.goal, dt, p.speed, 160)) { p.state = "pause"; p.timer = 2 + Math.random() * 5; }
      return;
    }
    accelerate(p, 0, dt, 200);
    if (p.timer <= 0) {
      const [a, b] = p.def.route || [p.def.x, p.def.x];
      p.state = "walk";
      p.goal = a + Math.random() * (b - a);
    }
  }

  function updatePet(p, dt) {
    if (!p.sprite) return;
    if (p.appear < 1) p.appear = Math.min(1, p.appear + dt * 1.1);
    if (p.jump > 0) { p.jump += dt * 2.5; if (p.jump >= 1) p.jump = 0; }
    p.timer -= dt;
    const [a, b] = areaOf(p);
    if (p.state === "follow" && mode === "town") {
      const slot = state.companions.indexOf(p.id);
      const want = player.x - (player.dir || 1) * (75 + Math.max(0, slot) * 55 + (p.id.length % 3) * 12);
      const far = Math.abs(want - p.x);
      if (far > 18) approach(p, want, dt, far > 160 ? 240 : 125, 520);
      else accelerate(p, 0, dt, 520);
      if (p.timer <= 0) { p.state = "sit"; p.timer = 4; }
      return;
    }
    if (p.state === "talk" || p.state === "wait") { accelerate(p, 0, dt, 300); if (p.timer <= 0) p.state = "sit"; return; }
    if (p.state === "wander") {
      if (approach(p, p.goal, dt, p.speed, 220)) p.timer = Math.min(p.timer, 0);
    } else accelerate(p, 0, dt, 300);
    if (p.timer <= 0) {
      const night = phase(dayT()) === "night";
      const r = Math.random();
      if (r < (night ? 0.5 : 0.15)) { p.state = "sleep"; p.timer = 8 + Math.random() * 10; }
      else if (r < 0.55) { p.state = "sit"; p.timer = 2 + Math.random() * 4; }
      else { p.state = "wander"; p.goal = a + Math.random() * (b - a); p.timer = 14; }
    }
  }

  function cameraTarget() {
    let focus = player.x + player.vx * 0.35;
    if (meeting) focus = (player.x + meeting.thing.x) / 2;
    else if (convo && convo.who !== "room") focus = (player.x + convo.who.x) / 2;
    if (town.worldWidth <= viewW) return (town.worldWidth - viewW) / 2;
    return Math.max(0, Math.min(town.worldWidth - viewW, focus - viewW / 2));
  }
  function snapCamera() { camX = cameraTarget(); }

  function isBusy() {
    return DrawPad.isOpen() || !!meeting || !!convo || choosing || cardsOpen || !!iris || !!gathering
      || !ui.menu.hidden || !ui.journal.hidden;
  }

  // ---------- input ----------

  function toWorld(e) {
    const lx = e.clientX * dpr / scale, ly = (e.clientY * dpr - offY) / scale;
    return mode === "town" ? { x: lx + camX, y: ly } : { x: lx, y: ly };
  }

  function decorHit(p) {
    return decor.find((d) => {
      if (d.kind === "ground") return Math.abs(p.x - d.x) < d.sprite.w / 2 && p.y > GROUND - d.sprite.h && p.y < GROUND;
      if (d.kind === "lantern") return Math.abs(p.x - d.x) < d.sprite.w / 2 + 8 && p.y > STRING_Y && p.y < STRING_Y + 20 + d.sprite.h;
      return false;
    });
  }

  canvas.addEventListener("pointerdown", (e) => {
    if (!town || mode === "title") return;
    if (convo) return advance();
    if (isBusy()) return;
    const p = toWorld(e);
    if (mode === "inside") {
      if (redrawMode) { setRedraw(false); drawInsideFor(insideHouse, true); return; }
      showCaption();
      return;
    }
    if (redrawMode) {
      setRedraw(false);
      const t = [player, ...pets, ...people, ...houses].find((d) => d.sprite && d.hit(p.x, p.y));
      if (t) return drawFor(t, { cancelable: true, redraw: true });
      const d = decorHit(p);
      if (d) redrawItem(Q().find((q) => q.id === d.q));
      return;
    }
    for (const t of [...pets, ...people]) if (t.sprite && t.hit(p.x, p.y)) return interactWith(t);
    for (const hs of houses) if (hs.sprite && hs.hit(p.x, p.y)) return interactWith(hs);
    pointerDown = true;
    goTo(p.x);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (pointerDown && mode === "town" && !isBusy()) goTo(toWorld(e).x);
  });
  const release = () => { pointerDown = false; };
  addEventListener("pointerup", release);
  addEventListener("pointercancel", release);

  addEventListener("keydown", (e) => {
    if (DrawPad.isOpen()) return;
    const act = e.key === " " || e.key === "Enter";
    if (act) e.preventDefault();
    keys[e.key] = true;
    if (mode === "title" && act) return begin();
    if (cardsOpen && act) return cardNext && cardNext();
    if (convo && act) return advance();
    if (isBusy()) return;
    if (act) {
      if (mode === "inside") return leaveHouse();
      let best = null, bestD = 150;
      for (const t of [...pets, ...people]) {
        if (t.kind === "pet" && t.state === "follow") continue;   // skip pets already trailing you
        const d = Math.abs(t.x - player.x);
        if (t.sprite && d < bestD) { best = t; bestD = d; }
      }
      if (!best) best = houses.find((hs) => hs.sprite && Math.abs(hs.x - player.x) < hs.w * 0.3);
      if (best) interactWith(best);
    }
    if (e.key === "Escape") { if (redrawMode) setRedraw(false); else leaveHouse(); }
  });
  addEventListener("keyup", (e) => { keys[e.key] = false; });
  addEventListener("blur", () => { for (const k in keys) keys[k] = false; });

  ["contextmenu", "selectstart", "dragstart", "gesturestart", "dblclick"].forEach((ev) =>
    document.addEventListener(ev, (e) => e.preventDefault()));
  document.addEventListener("touchmove", (e) => {
    if (!e.target.closest || !e.target.closest(".page")) e.preventDefault();
  }, { passive: false });

  ui.exit.addEventListener("click", leaveHouse);

  // sound can only start after the first touch or key press
  const wake = () => Sound.init();
  document.addEventListener("pointerdown", wake, true);
  document.addEventListener("keydown", wake, true);
  document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("button");
    if (b && !b.closest(".pad")) Sound.tick();
  }, true);
  ui.rest.addEventListener("click", rest);

  // ---------- menu and journal ----------

  let resetArmed = false;
  ui.menuBtn.addEventListener("click", () => {
    if (mode === "title" || (isBusy() && ui.menu.hidden)) return;
    ui.menu.hidden = false;
    resetArmed = false;
    ui.menu.querySelector('[data-act="sound"]').textContent = Sound.muted ? "sound: off" : "sound: on";
    ui.menu.querySelector('[data-act="reset"]').textContent = "start over";
  });
  ui.menu.addEventListener("click", async (e) => {
    const act = e.target.dataset && e.target.dataset.act;
    if (e.target === ui.menu) { ui.menu.hidden = true; return; }
    if (!act) return;
    if (act === "reset") {
      if (!resetArmed) { resetArmed = true; e.target.textContent = "tap again to erase everything"; return; }
      await Save.clearAll();
      location.replace(location.pathname);
      return;
    }
    ui.menu.hidden = true;
    if (act === "redraw") setRedraw(true);
    if (act === "sound") { Sound.setMuted(!Sound.muted); return; }
    if (act === "export") { persist(); Save.exportFile(state); toast("save file downloaded"); }
    if (act === "import") ui.file.click();
  });
  ui.file.addEventListener("change", async () => {
    const f = ui.file.files[0];
    ui.file.value = "";
    if (!f) return;
    try {
      await Save.importFile(f);
      sessionStorage.setItem("town-skip-title", "1");
      location.replace(location.pathname);
    } catch (err) { toast("that file isn't a town save"); }
  });

  function setRedraw(on) {
    redrawMode = on;
    refreshHint();
  }

  function refreshHint() {
    let text = "";
    if (redrawMode) text = mode === "inside" ? "tap the room to redraw it" : "tap something you drew to redraw it";
    else if (started && mode === "town" && player && player.sprite && state.walked < 160 && !isBusy()) text = "tap or hold the ground to walk";
    ui.hint.hidden = !text;
    if (text && ui.hint.textContent !== text) ui.hint.textContent = text;
  }

  function labelFor(key) {
    if (key === "me") return "you";
    const [kind, id] = key.split(":");
    if (kind === "item") { const q = Q().find((q) => q.id === id); return q ? q.draw.title.replace(/^draw /, "") : id; }
    if (kind === "inside") { const h = town.houses.find((h) => h.id === id); return `inside ${h ? h.name : id}`; }
    const d = [...town.people, ...town.pets, ...town.houses].find((d) => d.id === id);
    return d ? d.name || id : id;
  }

  function renderJournal(tab) {
    ui.journal.querySelectorAll(".tab").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
    const page = ui.page;
    page.innerHTML = "";
    if (tab === "todo") {
      const active = Q().filter((q) => qs(q.id) === "active");
      const done = Q().filter((q) => qs(q.id) === "done");
      if (!active.length && !done.length) {
        page.innerHTML = '<div class="empty">Nothing yet. Keep walking, and say hello to people.</div>';
        return;
      }
      const ul = document.createElement("ul");
      ul.className = "todo";
      for (const q of [...active, ...done]) {
        const li = document.createElement("li");
        li.textContent = q.journal;
        if (qs(q.id) === "done") li.className = "done";
        ul.appendChild(li);
      }
      page.appendChild(ul);
      const left = Q().length - done.length;
      const c = document.createElement("div");
      c.className = "count";
      c.textContent = left ? `${done.length} of ${Q().length} favours done` : "every favour done";
      page.prepend(c);
    } else {
      const entries = [...Save.drawings.entries()];
      const c = document.createElement("div");
      c.className = "count";
      c.textContent = `${entries.length} drawing${entries.length === 1 ? "" : "s"}`;
      page.appendChild(c);
      const grid = document.createElement("div");
      grid.className = "book";
      for (const [key, url] of entries) {
        const fig = document.createElement("figure");
        fig.innerHTML = '<div class="frame"><img alt=""></div><figcaption></figcaption>';
        fig.querySelector("img").src = url;
        fig.querySelector("figcaption").textContent = labelFor(key);
        grid.appendChild(fig);
      }
      page.appendChild(grid);
    }
  }

  ui.journalBtn.addEventListener("click", () => {
    if (isBusy() && ui.journal.hidden) return;
    ui.journal.hidden = false;
    renderJournal("todo");
  });
  ui.journal.addEventListener("click", (e) => {
    if (e.target === ui.journal) { ui.journal.hidden = true; return; }
    const tab = e.target.dataset && e.target.dataset.tab;
    if (tab === "close") ui.journal.hidden = true;
    else if (tab) renderJournal(tab);
  });

  // ---------- saving ----------

  function persist() {
    if (!started || !player) return;
    state.x = Math.round(mode === "inside" && insideHouse ? insideHouse.x : player.x);
    state.t = dayT();
    Save.saveState(state);
  }
  addEventListener("pagehide", persist);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") persist(); });

  // ---------- main loop ----------

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(innerWidth * dpr);
    canvas.height = Math.round(innerHeight * dpr);
    baseScale = Math.min(canvas.height / H, canvas.width / MIN_VIEW_W);
    baseOffY = canvas.height - H * baseScale;
    applyZoom();
    if (town && player) snapCamera();
  }

  // Zooming keeps a point just above the street fixed on screen.
  function applyZoom() {
    const z = mode === "inside" ? 1 : zoom;
    scale = baseScale * z;
    viewW = canvas.width / scale;
    const anchor = GROUND - 90;
    offY = anchor * baseScale + baseOffY - anchor * scale;
  }
  addEventListener("resize", resize);

  let last = performance.now();
  function loop(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    clockTime += dt;
    if (!params.has("t")) elapsed += dt;
    updateIris(dt);
    const close = mode === "town" && !gathering && (convo || meeting || choosing) && !DrawPad.isOpen();
    zoom += ((close ? 1.16 : 1) - zoom) * (1 - Math.exp(-dt * 2.6));
    applyZoom();
    typeBubbles(dt);
    if (convo && convo.bubble && convo.bubble.shown >= convo.bubble.text.length) { convo.t += dt; if (convo.t > convo.dur) advance(); }

    nextRainRoll -= dt;
    if (nextRainRoll <= 0) { nextRainRoll = 90; if (Math.random() < 0.14) startRain(35 + Math.random() * 35); }
    rain += ((clockTime < rainUntil ? 1 : 0) - rain) * (1 - Math.exp(-dt * 0.5));

    if (mode === "town") {
      updatePlayer(dt);
      people.forEach((p) => updatePerson(p, dt));
      pets.forEach((p) => updatePet(p, dt));
      for (const t of [player, ...houses]) if (t.appear < 1) t.appear = Math.min(1, t.appear + dt * 1.0);
      for (const d of decor) if (d.appear < 1) d.appear = Math.min(1, d.appear + dt * 1.1);
      checkEncounter();
      if (meeting && !meeting.opened) {
        meeting.t += dt;
        if (meeting.t > 0.8) { meeting.opened = true; drawFor(meeting.thing); }
      }
      if (!isBusy()) {
        for (const t of people) { if (t.sprite && readyFetch(t) && Math.abs(player.x - t.x) < 230) { talk(t); break; } }
        maybeEnding();
      }
      if (gathering) {
        gathering.t += dt;
        if (gathering.t > 5 && !gathering.carded) {
          gathering.carded = true;
          Sound.tune([72, 76, 79, 84, 83, 79, 76, 79, 77, 74, 71, 74, 72, 0, 76, 72]);
          showCards(town.ending).then(() => {
            gathering = null;
            people.forEach((p) => { p.state = "pause"; p.timer = 2 + Math.random() * 3; });
            toast(town.afterEnding, 6000);
          });
        }
      }
      for (const b of bubbles) {
        const who = [...people, ...pets].find((m) => m.id === b.owner);
        if (who) b.x = who.x;
      }
      camX += (cameraTarget() - camX) * (1 - Math.exp(-dt * 4.5));
    } else if (mode === "inside" && insideHouse.inside.appear < 1) {
      insideHouse.inside.appear = Math.min(1, insideHouse.inside.appear + dt * 1.5);
    }

    const tt = dayT(), nn = nightness(tt);
    if (mode === "town") S.updateLife(dt, clockTime, camX, viewW, GROUND, tt > 0.04 && tt < 0.6 ? 1 : 0, nn, rain);
    Sound.ambient({ day: tt > 0.04 && tt < 0.6 ? 1 : 0, night: nn, rain, inside: mode === "inside", quiet: mode === "title" || cardsOpen });

    bubbles.forEach((b) => { b.t -= dt; b.age += dt; });
    bubbles = bubbles.filter((b) => b.t > 0);
    hearts.forEach((h) => (h.t -= dt));
    hearts = hearts.filter((h) => h.t > 0);

    const t = dayT();
    const [r, g, b, a] = tintAt(t);
    const night = nightness(t);
    ui.clock.textContent = mode === "title" ? "" : phase(t);
    ui.clock.style.color = night > 0.3 && mode === "town" ? "#e9e5da" : "";
    ui.exit.hidden = mode !== "inside";
    ui.rest.hidden = !(mode === "inside" && insideHouse.def.rest);
    if (!ui.rest.hidden) ui.rest.textContent = phase(t) === "night" ? "sleep until morning" : "nap until night";
    ui.journalBtn.hidden = !started;
    refreshHint();

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    if (mode === "inside") {
      ctx.setTransform(scale, 0, 0, scale, 0, offY);
      drawInside();
    } else {
      ctx.setTransform(scale, 0, 0, scale, -camX * scale, offY);
      S.sun(ctx, camX, viewW, t, clockTime, 1 - rain);
      const pushers = [{ x: player.x, r: 36, s: player.sprite ? 0.45 + Math.min(0.6, Math.abs(player.vx) / 200) : 0 }];
      for (const p of [...pets, ...people]) if (p.sprite && p.moving) pushers.push({ x: p.x, r: 30, s: 0.5 });
      S.back(ctx, camX, viewW, GROUND, clockTime, pushers);
      houses.forEach(drawHouse);
      drawGroundDecor();
      drawLanterns();
      people.forEach(drawMover);
      pets.forEach(drawMover);
      if (player.sprite) drawMover(player);
      drawCarried();
      drawEffects(dt);
      drawPuffs(dt);
      S.drawLife(ctx);
      S.front(ctx, camX, viewW, H, clockTime);
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (rain > 0.01) {
      ctx.fillStyle = `rgba(96, 100, 104, ${rain * 0.16})`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    if (a > 0.005) {
      ctx.fillStyle = `rgba(${r | 0},${g | 0},${b | 0},${mode === "inside" ? a * 0.45 : a})`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    if (mode === "inside") {
      ctx.setTransform(scale, 0, 0, scale, 0, offY);
    } else {
      ctx.setTransform(scale, 0, 0, scale, -camX * scale, offY);
      S.stars(ctx, camX, viewW, night * (1 - rain), clockTime);
      drawGlows(night);
      S.drawGlowLife(ctx, clockTime);
      hearts.forEach(drawHeart);
      if (started && !gathering) {
        for (const p of [...people, ...pets]) {
          const m = markerFor(p);
          if (m && !bubbles.some((bb) => bb.owner === p.id)) drawMarker(p, m);
        }
        if (!isBusy()) drawGuide();
      }
    }
    bubbles.forEach(drawBubble);
    drawIris();

    requestAnimationFrame(loop);
  }

  // ---------- start ----------

  async function begin() {
    if (mode !== "title" || !player || beginning) return;
    beginning = true;
    const isNew = !player.sprite;
    ui.title.classList.add("gone");
    setTimeout(() => { ui.title.hidden = true; }, 850);
    if (isNew && town.intro) await showCards(town.intro);
    mode = "town";
    started = true;
    snapCamera();
    if (isNew) setTimeout(() => drawFor(player), 300);
  }
  ui.title.addEventListener("pointerdown", begin);

  async function start() {
    resize();
    town = await (await fetch(`town.json?v=${Date.now()}`, { cache: "no-store" })).json();
    await Save.open();
    const saved = Save.loadState();
    if (saved) state = Object.assign(freshState(), saved);

    const presets = { morning: 0.08, day: 0.35, evening: 0.6, night: 0.82 };
    startT = state.t ?? 0.1;
    if (params.has("t")) startT = presets[params.get("t")] ?? (parseFloat(params.get("t")) || 0.1);

    player = new Thing(town.player, "player");
    player.speed = town.player.speed || 230;
    pets = town.pets.map((d) => new Thing(d, "pet"));
    people = town.people.map((d) => new Thing(d, "person"));
    houses = town.houses.map((d) => new Thing(d, "house"));

    await Promise.all([player, ...pets, ...people, ...houses].map(async (t) => {
      const url = Save.drawings.get(t.key);
      if (url) { try { await t.setDrawing(url, false); } catch (e) {} }
      if (t.kind === "house") {
        const inside = Save.drawings.get(t.inside.key);
        if (inside) { try { t.inside.full = await loadImage(inside); } catch (e) {} }
      }
    }));
    for (const q of Q()) {
      const url = Save.drawings.get(`item:${q.id}`);
      if (!url) continue;
      try {
        const cut = cutout(await loadImage(url));
        if (!cut) continue;
        if (qs(q.id) === "done" && q.place) addDecor(q, cut, false);
        if (state.carrying === q.id) carried = fit(cut, 52, 46);
      } catch (e) {}
    }

    if (state.x != null) player.x = state.x;
    for (const p of pets) {
      const [a, b] = areaOf(p);
      if (p.x < a || p.x > b) p.x = (a + b) / 2;
      if (state.companions.includes(p.id)) { p.state = "follow"; p.timer = Infinity; p.x = player.x - 90; }
    }

    try { await document.fonts.load(`30px ${HAND}`); } catch (e) {}
    ui.title.querySelector(".t-sub").textContent = player.sprite ? "tap anywhere to continue" : "tap anywhere to begin";
    snapCamera();

    if (skipTitle && player.sprite) {
      ui.title.hidden = true;
      mode = "town";
      started = true;
      iris = { stage: "open", t: 0, at: { x: canvas.width / 2, y: canvas.height / 2 } };
    }

    setInterval(persist, 2000);

    AutoUpdate.start({
      canReload: () => !isBusy() && mode !== "title",
      notify: () => toast("a new version is here, updating...", 10000),
      reload: (version) => {
        persist();
        sessionStorage.setItem("town-skip-title", "1");
        startIris({ x: canvas.width / 2, y: canvas.height / 2 }, () => {
          const q = new URLSearchParams(location.search);
          q.set("v", version);
          location.replace(`${location.pathname}?${q}`);
        });
      },
    });

    requestAnimationFrame((n) => { last = n; loop(n); });
  }

  // small hook for automated play-testing
  window.__town = {
    state: () => state, x: () => player && player.x, busy: () => isBusy(), talking: () => !!convo,
    mode: () => mode, phase: () => phase(dayT()), rain: (sec) => startRain(sec), setTime: (t) => setTime(t),
    guide: () => { const t = player && guideTarget(); return t ? { x: t.x, id: t.id } : null; },
  };

  start();
})();
