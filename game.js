// town — you draw everyone you meet.
// Walk down the street; each time you reach someone or something new,
// a drawing window opens and your drawing becomes that thing.
// Drawings are kept in this browser (IndexedDB). Layout and lines live in town.json.

(() => {
  const H = 540;            // logical scene height
  const GROUND = 450;       // where feet touch the street
  const MIN_VIEW_W = 380;
  const PAPER = "#f3eee4";
  const INK = "#4a443c";
  const GHOST = "#b5ada0";
  const FONT = '"Nanum Pen Script", "Gaegu", cursive';

  const $ = (id) => document.getElementById(id);
  const canvas = $("game");
  const ctx = canvas.getContext("2d");
  const clockEl = $("clock"), exitBtn = $("exit"), menuBtn = $("menuBtn"), menuEl = $("menu");
  const hintEl = $("hint"), toastEl = $("toast"), titleEl = $("title");

  const params = new URLSearchParams(location.search);
  const resumed = (() => {
    try { return JSON.parse(sessionStorage.getItem("town-resume") || "null"); } catch (e) { return null; }
  })();
  sessionStorage.removeItem("town-resume");

  let town, dpr = 1, scale = 1, viewW = 960, offY = 0, camX = 0;
  let mode = "title";             // "title" | "town" | "inside"
  let insideHouse = null;
  let iris = null;                // circle-wipe transition
  let bubbles = [], hearts = [];
  let elapsed = 0, startT = 0.08, clockTime = 0;
  let busy = false;               // drawing window or an encounter in progress
  let meeting = null;
  let redrawMode = false;
  let pointerDown = false;
  const keys = {};
  let player, people = [], pets = [], houses = [];

  // ---------- saved drawings ----------

  const Store = (() => {
    let db = null;
    const memory = new Map();
    function req(r) { return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
    return {
      async open() {
        try {
          const r = indexedDB.open("town", 1);
          r.onupgradeneeded = () => r.result.createObjectStore("drawings");
          db = await req(r);
        } catch (e) { db = null; }
      },
      async get(key) {
        if (!db) return memory.get(key) || null;
        return (await req(db.transaction("drawings").objectStore("drawings").get(key))) || null;
      },
      async put(key, blob) {
        memory.set(key, blob);
        if (db) await req(db.transaction("drawings", "readwrite").objectStore("drawings").put(blob, key));
      },
      async clear() {
        memory.clear();
        if (db) await req(db.transaction("drawings", "readwrite").objectStore("drawings").clear());
      },
    };
  })();

  // Crop a drawing to the part that was actually drawn on.
  function trim(bitmap) {
    const c = document.createElement("canvas");
    c.width = bitmap.width; c.height = bitmap.height;
    const g = c.getContext("2d");
    g.drawImage(bitmap, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
    for (let y = 0; y < c.height; y += 2) {
      for (let x = 0; x < c.width; x += 2) {
        if (d[(y * c.width + x) * 4 + 3] > 8) {
          if (x < x0) x0 = x; if (x > x1) x1 = x;
          if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
      }
    }
    if (x1 < 0) return null;
    const pad = 6;
    x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad);
    x1 = Math.min(c.width, x1 + pad); y1 = Math.min(c.height, y1 + pad);
    const out = document.createElement("canvas");
    out.width = x1 - x0; out.height = y1 - y0;
    out.getContext("2d").drawImage(c, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
    return out;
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
      this.seed = Math.random() * 100;
      this.sprite = null;          // { img, w, h }
      this.full = null;            // the untrimmed drawing, for redrawing
      this.appear = 1;
      if (kind === "house") {
        this.boxW = def.width || 280;
        this.boxH = def.height || 300;
        this.inside = { key: `inside:${def.id}`, full: null, appear: 1 };
      } else {
        this.boxH = def.height || (kind === "pet" ? 80 : 150);
        this.boxW = this.boxH * (kind === "pet" ? 1.9 : 1.1);
        this.speed = def.speed || (kind === "pet" ? 75 : 48);
        this.vx = 0;
        this.dir = 1;
        this.phase = 0;
        this.moving = false;
        this.target = null;
        this.state = "pause";
        this.timer = 1 + Math.random() * 3;
        this.lineIndex = 0;
        this.jump = 0;
      }
    }

    get w() { return this.sprite ? this.sprite.w : this.boxW * (this.kind === "house" ? 1 : 0.6); }
    get h() { return this.sprite ? this.sprite.h : this.boxH; }

    async setDrawing(blob, animate) {
      const bitmap = await createImageBitmap(blob);
      const img = trim(bitmap);
      if (!img) return;
      const k = Math.min(this.boxW / img.width, this.boxH / img.height);
      this.full = bitmap;
      this.sprite = { img, w: img.width * k, h: img.height * k };
      this.appear = animate ? 0 : 1;
    }

    hit(wx, wy) {
      const w = Math.max(this.w, 60);
      return Math.abs(wx - this.x) < w / 2 + 12 && wy > GROUND - this.h - 24 && wy < GROUND + 24;
    }
  }

  const ease = {
    outBack: (t) => { const c = 1.7; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); },
    inCubic: (t) => t * t * t,
    outCubic: (t) => 1 - Math.pow(1 - t, 3),
  };

  // Smooth speed changes: speed up and slow down instead of snapping.
  function accelerate(m, desired, dt, acc) {
    const dv = desired - m.vx;
    const step = acc * dt;
    m.vx += Math.max(-step, Math.min(step, dv));
    m.x = Math.max(30, Math.min(town.worldWidth - 30, m.x + m.vx * dt));
    m.moving = Math.abs(m.vx) > 6;
    if (m.moving) {
      m.dir = Math.sign(m.vx);
      m.phase += Math.abs(m.vx) * dt / (m.h * 0.13);
    }
  }

  function approach(m, goal, dt, speed, acc) {
    const dx = goal - m.x;
    const desired = Math.sign(dx) * Math.min(speed, Math.abs(dx) * 2.6);
    accelerate(m, desired, dt, acc);
    return Math.abs(dx) < 5 && Math.abs(m.vx) < 25;
  }

  // ---------- drawing things on screen ----------

  function drawMover(m) {
    if (!m.sprite) return drawGhost(m);
    const { img, w, h } = m.sprite;
    const a = m.appear < 1 ? Math.max(0.01, ease.outBack(m.appear)) : 1;
    const walk = m.moving ? Math.min(1, Math.abs(m.vx) / 60) : 0;
    const rot = Math.sin(m.phase) * 0.065 * walk + Math.sin(clockTime * 1.3 + m.seed) * 0.012 * (1 - walk);
    const bob = -Math.abs(Math.sin(m.phase)) * 6 * walk;
    const breathe = 1 + Math.sin(clockTime * 2 + m.seed) * 0.012 * (1 - walk);
    const lift = -Math.sin(Math.min(m.jump, 1) * Math.PI) * 20;
    const sleeping = m.kind === "pet" && m.state === "sleep" && !m.moving;
    ctx.save();
    ctx.translate(m.x, GROUND + bob + lift);
    ctx.rotate(rot);
    ctx.scale(a, a * (sleeping ? 0.88 : breathe));
    ctx.drawImage(img, -w / 2, -h, w, h);
    ctx.restore();
    if (sleeping) {
      ctx.fillStyle = INK;
      ctx.globalAlpha = 0.6;
      ctx.font = `24px ${FONT}`;
      ctx.textAlign = "center";
      const z = (clockTime * 0.6 + m.seed) % 1;
      ctx.fillText("z", m.x + w * 0.35 + z * 12, GROUND - h - z * 24);
      ctx.globalAlpha = 1;
    }
  }

  function drawHouse(hs) {
    if (!hs.sprite) return drawGhost(hs);
    const { img, w, h } = hs.sprite;
    const a = hs.appear < 1 ? Math.max(0.01, ease.outBack(hs.appear)) : 1;
    ctx.save();
    ctx.translate(hs.x, GROUND);
    ctx.scale(a, a);
    ctx.drawImage(img, -w / 2, -h, w, h);
    ctx.restore();
  }

  function drawHouseGlow(hs, night) {
    if (!hs.sprite || night <= 0) return;
    const r = hs.sprite.w * 0.7;
    const cy = GROUND - hs.sprite.h * 0.3;
    const g = ctx.createRadialGradient(hs.x, cy, 0, hs.x, cy, r);
    g.addColorStop(0, `rgba(255, 205, 130, ${0.38 * night})`);
    g.addColorStop(1, "rgba(255, 205, 130, 0)");
    ctx.fillStyle = g;
    ctx.fillRect(hs.x - r, cy - r, r * 2, r * 2);
  }

  // Not drawn yet: a faint dashed outline with a question mark.
  function drawGhost(t) {
    const isMeeting = meeting && meeting.thing === t;
    const pulse = isMeeting ? 0.9 : 0.4 + Math.sin(clockTime * 2 + t.seed) * 0.12;
    const wob = isMeeting ? Math.sin(clockTime * 18) * 2 : 0;
    ctx.save();
    ctx.globalAlpha = pulse;
    ctx.strokeStyle = GHOST;
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    ctx.setLineDash([8, 9]);
    ctx.translate(t.x + wob, GROUND);
    ctx.beginPath();
    const h = t.boxH;
    if (t.kind === "house") {
      const w = t.boxW;
      ctx.moveTo(-w / 2, 0); ctx.lineTo(-w / 2, -h * 0.66); ctx.lineTo(0, -h); ctx.lineTo(w / 2, -h * 0.66); ctx.lineTo(w / 2, 0);
    } else if (t.kind === "pet") {
      ctx.ellipse(0, -h * 0.42, h * 0.75, h * 0.42, 0, 0, Math.PI * 2);
    } else {
      ctx.arc(0, -h + h * 0.14, h * 0.14, 0, Math.PI * 2);
      ctx.moveTo(-h * 0.2, 0);
      ctx.quadraticCurveTo(-h * 0.24, -h * 0.62, 0, -h * 0.7);
      ctx.quadraticCurveTo(h * 0.24, -h * 0.62, h * 0.2, 0);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = GHOST;
    ctx.font = `${isMeeting ? 44 : 34}px ${FONT}`;
    ctx.textAlign = "center";
    ctx.fillText("?", 0, -h * (t.kind === "house" ? 0.4 : 0.38) + 12);
    ctx.restore();
  }

  function lineStyle(alpha) {
    ctx.strokeStyle = GHOST;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
  }

  function drawBackground() {
    lineStyle(0.5);                     // far hills
    const shift = camX * 0.7;
    ctx.beginPath();
    for (let x = camX - 40; x < camX + viewW + 40; x += 8) {
      const wx = x - shift;
      const y = GROUND - 120 - Math.sin(wx / 230) * 40 - Math.sin(wx / 97) * 12;
      x === camX - 40 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.stroke();
    lineStyle(1);                       // the street
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    const s = Math.floor(camX / 10) * 10 - 20;
    for (let x = s; x < camX + viewW + 20; x += 10) {
      const y = GROUND + Math.sin(x / 61) * 1.5;
      x === s ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  function drawNear() {
    lineStyle(0.9);
    const shift = -camX * 0.25;
    ctx.beginPath();
    for (let i = Math.floor((camX - shift) / 140) - 1; i * 140 + shift < camX + viewW + 140; i++) {
      const x = i * 140 + shift + (((i * 53) % 40) + 40) % 40;
      const y = H - 18;
      ctx.moveTo(x - 6, y); ctx.lineTo(x - 10, y - 14);
      ctx.moveTo(x, y); ctx.lineTo(x, y - 20);
      ctx.moveTo(x + 6, y); ctx.lineTo(x + 11, y - 13);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // ---------- time of day ----------

  const TINTS = [ // [t, r, g, b, alpha]
    [0.00, 255, 205, 160, 0.20],
    [0.20, 255, 250, 240, 0.00],
    [0.48, 255, 250, 240, 0.00],
    [0.58, 255, 150, 100, 0.24],
    [0.68, 70, 60, 120, 0.40],
    [0.76, 22, 28, 70, 0.55],
    [0.94, 22, 28, 70, 0.55],
    [1.00, 255, 205, 160, 0.20],
  ];
  const dayT = () => (startT + elapsed / (town.dayLengthSeconds || 360)) % 1;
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
  const nightness = (t) => (t > 0.6 ? Math.max(0, Math.min(1, (tintAt(t)[3] - 0.25) / 0.25)) : 0);

  // ---------- speech ----------

  function say(text, x, y, owner) {
    bubbles = bubbles.filter((b) => b.owner !== owner);
    bubbles.push({ text, x, y, owner, t: 4, age: 0 });
  }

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
    ctx.font = `28px ${FONT}`;
    const lines = wrap(b.text, 230);
    const lh = 26;
    const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 30;
    const h = lines.length * lh + 16;
    const pop = Math.min(1, ease.outBack(Math.min(1, b.age * 4)));
    ctx.save();
    ctx.globalAlpha = Math.min(1, b.t * 3);
    ctx.translate(b.x, b.y);
    ctx.scale(pop, pop);
    const x = -w / 2, y = -h - 14;
    ctx.fillStyle = "#fffcf5";
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 14);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-7, y + h - 1); ctx.lineTo(-2, y + h + 12); ctx.lineTo(7, y + h - 1);
    ctx.fill();
    ctx.stroke();
    ctx.fillRect(-6, y + h - 3, 12, 3);
    ctx.fillStyle = INK;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    lines.forEach((l, i) => ctx.fillText(l, 0, y + 8 + lh / 2 + i * lh));
    ctx.restore();
  }

  function drawHeart(hh) {
    const s = 9, x = hh.x, y = hh.y - (1.4 - hh.t) * 30;
    ctx.save();
    ctx.globalAlpha = Math.min(1, hh.t * 2);
    ctx.strokeStyle = "#c46a5e";
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(x, y + s);
    ctx.bezierCurveTo(x - s * 1.6, y - s * 0.2, x - s * 0.6, y - s * 1.3, x, y - s * 0.3);
    ctx.bezierCurveTo(x + s * 0.6, y - s * 1.3, x + s * 1.6, y - s * 0.2, x, y + s);
    ctx.stroke();
    ctx.restore();
  }

  // ---------- meeting and drawing ----------

  function padText(t) {
    if (t.kind === "player") return { title: "draw yourself", sub: t.def.meet || "This is you." };
    const fallback = { person: "Someone is here. Who are they?", pet: "Something small is here.", house: "There's a building here." };
    return { title: `draw ${t.name}`, sub: t.def.meet || fallback[t.kind] };
  }

  function aspectFor(t) {
    if (t.kind === "house") return t.boxW / t.boxH;
    if (t.kind === "pet") return 4 / 3;
    return 3 / 4;
  }

  async function drawFor(t, { cancelable = false } = {}) {
    busy = true;
    const blob = await DrawPad.open({ ...padText(t), aspect: aspectFor(t), initial: t.full, cancelable });
    if (blob) {
      await t.setDrawing(blob, true);
      Store.put(t.key, blob);
    }
    meeting = null;
    busy = false;
    if (blob && t.kind === "person") setTimeout(() => { if (!busy) talkTo(t); }, 700);
    if (blob && t.kind === "pet") setTimeout(() => { if (!busy) petPet(t); }, 700);
  }

  async function drawInsideFor(hs, cancelable) {
    busy = true;
    const blob = await DrawPad.open({
      title: `inside ${hs.name}`, sub: "What does it look like in here?",
      aspect: 16 / 10, initial: hs.inside.full, cancelable,
    });
    if (blob) {
      hs.inside.full = await createImageBitmap(blob);
      hs.inside.appear = 0;
      Store.put(hs.inside.key, blob);
    }
    busy = false;
    if (hs.inside.full) showCaption();
  }

  function checkEncounter() {
    if (busy || mode !== "town" || iris || !player.sprite) return;
    let best = null, bestD = Infinity;
    for (const t of [...pets, ...people, ...houses]) {
      if (t.sprite) continue;
      const d = Math.abs(t.x - player.x);
      if (d < t.boxW / 2 + 170 && d < bestD) { best = t; bestD = d; }
    }
    if (best) {
      meeting = { thing: best, t: 0 };
      busy = true;
      player.target = null;
    }
  }

  // ---------- talking, petting, houses ----------

  function nextLine(p) {
    const L = p.def.lines || {};
    const pool = [...(L[phase(dayT())] || []), ...(L.all || [])];
    const list = pool.length ? pool : (L.day || ["..."]);
    return list[p.lineIndex++ % list.length];
  }

  function talkTo(p) {
    p.state = "talk";
    p.timer = 4.5;
    say(nextLine(p), p.x, GROUND - p.h - 10, p.id);
  }

  function petPet(p) {
    p.jump = 0.001;
    p.state = "follow";
    p.timer = 15;
    hearts.push({ x: p.x, y: GROUND - p.h - 6, t: 1.4 });
    const says = p.def.says || [];
    if (says.length) say(says[p.lineIndex++ % says.length], p.x, GROUND - p.h - 30, p.id);
  }

  function goTo(x, then) {
    player.target = { x: Math.max(30, Math.min(town.worldWidth - 30, x)), then };
  }

  function interactWith(t) {
    const side = Math.sign(player.x - t.x) || -1;
    if (t.kind === "person") {
      goTo(t.x + side * (t.w / 2 + 50), () => talkTo(t));
      if (t.state !== "talk") { t.state = "wait"; t.timer = 3; }
    } else if (t.kind === "pet") {
      goTo(t.x + side * (t.w / 2 + 35), () => petPet(t));
      if (t.state !== "follow") { t.state = "sit"; t.timer = 3; }
    } else if (t.kind === "house") {
      goTo(t.x, () => enterHouse(t));
    }
  }

  function screenPoint(wx, wy) {
    return { x: (wx - camX) * scale, y: wy * scale + offY };
  }

  function enterHouse(hs) {
    const door = screenPoint(hs.x, GROUND - hs.h * 0.2);
    startIris(door, () => {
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
    if (busy || iris || mode !== "inside") return;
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
    say(insideHouse.def.inside, r.x + r.w / 2, r.y + r.h - 20, "room");
  }

  function insideRect() {
    const img = insideHouse && insideHouse.inside.full;
    const aspect = img ? img.width / img.height : 1.6;
    const top = 70, margin = 24;
    let w = viewW - margin * 2, h = w / aspect;
    if (h > H - top - margin) { h = H - top - margin; w = h * aspect; }
    return { x: (viewW - w) / 2, y: top + (H - top - margin - h) / 2, w, h };
  }

  function drawInside() {
    const r = insideRect();
    const room = insideHouse.inside;
    ctx.save();
    if (room.full) {
      ctx.globalAlpha = room.appear < 1 ? Math.max(0.01, ease.outCubic(room.appear)) : 1;
      ctx.fillStyle = "#fffdf8";
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.drawImage(room.full, r.x, r.y, r.w, r.h);
    }
    ctx.globalAlpha = 1;
    ctx.strokeStyle = GHOST;
    ctx.lineWidth = 2;
    if (!room.full) ctx.setLineDash([8, 9]);
    ctx.strokeRect(r.x, r.y, r.w, r.h);
    ctx.restore();
  }

  // ---------- circle-wipe transition ----------

  function startIris(from, swap, after) {
    iris = { stage: "close", t: 0, at: from, swap, after };
  }

  function updateIris(dt) {
    if (!iris) return;
    iris.t += dt / 0.55;
    if (iris.t >= 1) {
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
  }

  function drawIris() {
    if (!iris) return;
    const { x, y } = iris.at;
    const maxR = Math.hypot(Math.max(x, canvas.width - x), Math.max(y, canvas.height - y)) + 4;
    const k = iris.stage === "close" ? 1 - ease.inCubic(Math.min(1, iris.t)) : ease.outCubic(Math.min(1, iris.t));
    const r = Math.max(0, maxR * k);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = PAPER;
    ctx.beginPath();
    ctx.rect(0, 0, canvas.width, canvas.height);
    ctx.arc(x, y, r, 0, Math.PI * 2, true);
    ctx.fill("evenodd");
    if (r > 1) {
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2 * dpr;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // ---------- updates ----------

  function updatePlayer(dt) {
    if (!player.sprite) return;
    const kdir = (keys.ArrowRight || keys.d ? 1 : 0) - (keys.ArrowLeft || keys.a ? 1 : 0);
    if (busy) {
      accelerate(player, 0, dt, 1000);
    } else if (kdir) {
      player.target = null;
      accelerate(player, kdir * player.speed, dt, 900);
    } else if (player.target) {
      if (approach(player, player.target.x, dt, player.speed, 900)) {
        player.vx = 0;
        player.moving = false;
        const then = player.target.then;
        player.target = null;
        if (then) then();
      }
    } else {
      accelerate(player, 0, dt, 1000);
    }
  }

  function updatePerson(p, dt) {
    if (!p.sprite) return;
    if (p.appear < 1) p.appear = Math.min(1, p.appear + dt * 1.6);
    p.timer -= dt;
    const [a, b] = p.def.route || [p.def.x, p.def.x];
    if (p.state === "walk") {
      if (approach(p, p.goal, dt, p.speed, 160)) { p.state = "pause"; p.timer = 2 + Math.random() * 5; }
      return;
    }
    accelerate(p, 0, dt, 200);
    if (p.timer <= 0 && p.state !== "wait") { p.state = "walk"; p.goal = a + Math.random() * (b - a); }
    if (p.timer <= -2) p.state = "pause";
  }

  function updatePet(p, dt) {
    if (!p.sprite) return;
    if (p.appear < 1) p.appear = Math.min(1, p.appear + dt * 1.6);
    if (p.jump > 0) { p.jump += dt * 2.5; if (p.jump >= 1) p.jump = 0; }
    p.timer -= dt;
    const [a, b] = p.def.area || [p.def.x - 200, p.def.x + 200];
    if (p.state === "follow") {
      const want = player.x - (player.dir || 1) * 75;
      const far = Math.abs(want - p.x);
      if (far > 18) approach(p, want, dt, far > 160 ? 210 : 120, 500);
      else accelerate(p, 0, dt, 500);
      if (p.timer <= 0) { p.state = "sit"; p.timer = 4; }
      return;
    }
    if (p.state === "wander") {
      if (approach(p, p.goal, dt, p.speed, 220)) p.timer = Math.min(p.timer, 0);
    } else {
      accelerate(p, 0, dt, 300);
    }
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
    if (town.worldWidth <= viewW) return (town.worldWidth - viewW) / 2;
    return Math.max(0, Math.min(town.worldWidth - viewW, focus - viewW / 2));
  }
  function snapCamera() { camX = cameraTarget(); }

  // ---------- input ----------

  function toWorld(e) {
    const lx = e.clientX * dpr / scale, ly = (e.clientY * dpr - offY) / scale;
    return mode === "town" ? { x: lx + camX, y: ly } : { x: lx, y: ly };
  }

  function houseHit(hs, p) {
    return Math.abs(p.x - hs.x) < hs.w / 2 && p.y > GROUND - hs.h && p.y < GROUND + 10;
  }

  function drawnThings() { return [player, ...pets, ...people, ...houses].filter((t) => t.sprite); }

  canvas.addEventListener("pointerdown", (e) => {
    if (!town || mode === "title" || busy || iris) return;
    const p = toWorld(e);
    if (mode === "inside") {
      if (redrawMode) { setRedraw(false); drawInsideFor(insideHouse, true); return; }
      showCaption();
      return;
    }
    if (redrawMode) {
      const t = drawnThings().find((d) => (d.kind === "house" ? houseHit(d, p) : d.hit(p.x, p.y)));
      setRedraw(false);
      if (t) drawFor(t, { cancelable: true });
      return;
    }
    for (const t of [...pets, ...people]) if (t.sprite && t.hit(p.x, p.y)) return interactWith(t);
    for (const hs of houses) if (hs.sprite && houseHit(hs, p)) return interactWith(hs);
    pointerDown = true;
    goTo(p.x);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (pointerDown && mode === "town" && !busy) goTo(toWorld(e).x);
  });
  const release = () => { pointerDown = false; };
  addEventListener("pointerup", release);
  addEventListener("pointercancel", release);

  addEventListener("keydown", (e) => {
    if (DrawPad.isOpen()) return;
    keys[e.key] = true;
    if (mode === "title" && (e.key === " " || e.key === "Enter")) { e.preventDefault(); return begin(); }
    if (busy || iris) return;
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      if (mode === "inside") return leaveHouse();
      let best = null, bestD = 150;
      for (const t of [...pets, ...people]) {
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

  // stop the page from selecting, zooming or scrolling
  ["contextmenu", "selectstart", "dragstart", "gesturestart", "dblclick"].forEach((ev) =>
    document.addEventListener(ev, (e) => e.preventDefault()));
  document.addEventListener("touchmove", (e) => e.preventDefault(), { passive: false });

  exitBtn.addEventListener("click", leaveHouse);

  // ---------- menu ----------

  let resetArmed = false;
  menuBtn.addEventListener("click", () => {
    if (busy || iris || mode === "title") return;
    menuEl.hidden = false;
    resetArmed = false;
    menuEl.querySelector('[data-act="reset"]').textContent = "start over";
  });
  menuEl.addEventListener("click", async (e) => {
    const act = e.target.dataset && e.target.dataset.act;
    if (act === "reset") {
      if (!resetArmed) { resetArmed = true; e.target.textContent = "tap again to erase everything"; return; }
      await Store.clear();
      location.replace(location.pathname);
      return;
    }
    menuEl.hidden = true;
    if (act === "redraw") setRedraw(true);
  });

  function setRedraw(on) {
    redrawMode = on;
    hintEl.hidden = !on;
    hintEl.textContent = mode === "inside" ? "tap the room to redraw it" : "tap something to redraw it";
  }

  // ---------- updates from GitHub ----------

  function saveResume() {
    sessionStorage.setItem("town-resume", JSON.stringify({
      x: player.x, startT: dayT(), house: insideHouse ? insideHouse.id : null,
    }));
  }

  // ---------- main loop ----------

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(innerWidth * dpr);
    canvas.height = Math.round(innerHeight * dpr);
    scale = Math.min(canvas.height / H, canvas.width / MIN_VIEW_W);
    viewW = canvas.width / scale;
    offY = canvas.height - H * scale;
    if (town && player) snapCamera();
  }
  addEventListener("resize", resize);

  let last = performance.now();
  function loop(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    clockTime += dt;
    if (!params.has("t")) elapsed += dt;
    updateIris(dt);

    if (mode === "town") {
      updatePlayer(dt);
      people.forEach((p) => updatePerson(p, dt));
      pets.forEach((p) => updatePet(p, dt));
      houses.forEach((hs) => { if (hs.appear < 1) hs.appear = Math.min(1, hs.appear + dt * 1.4); });
      if (player.appear < 1) player.appear = Math.min(1, player.appear + dt * 1.6);
      checkEncounter();
      if (meeting && !meeting.opened) {
        meeting.t += dt;
        if (meeting.t > 0.8) { meeting.opened = true; drawFor(meeting.thing); }
      }
      for (const b of bubbles) {
        const who = [...people, ...pets].find((m) => m.id === b.owner);
        if (who) b.x = who.x;
      }
      camX += (cameraTarget() - camX) * (1 - Math.exp(-dt * 4.5));
    } else if (mode === "inside" && insideHouse.inside.appear < 1) {
      insideHouse.inside.appear = Math.min(1, insideHouse.inside.appear + dt * 1.5);
    }

    bubbles.forEach((b) => { b.t -= dt; b.age += dt; });
    bubbles = bubbles.filter((b) => b.t > 0);
    hearts.forEach((h) => (h.t -= dt));
    hearts = hearts.filter((h) => h.t > 0);

    const t = dayT();
    const [r, g, b, a] = tintAt(t);
    const night = nightness(t);
    clockEl.textContent = mode === "title" ? "" : phase(t);
    clockEl.style.color = night > 0.3 && mode === "town" ? "#ece5d6" : "#7a7164";
    exitBtn.hidden = mode !== "inside";

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    if (mode === "inside") {
      ctx.setTransform(scale, 0, 0, scale, 0, offY);
      drawInside();
    } else {
      ctx.setTransform(scale, 0, 0, scale, -camX * scale, offY);
      drawBackground();
      houses.forEach(drawHouse);
      people.forEach(drawMover);
      pets.forEach(drawMover);
      if (player.sprite) drawMover(player);
      drawNear();
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (a > 0.005) {
      ctx.fillStyle = `rgba(${r | 0},${g | 0},${b | 0},${mode === "inside" ? a * 0.45 : a})`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    if (mode === "inside") {
      ctx.setTransform(scale, 0, 0, scale, 0, offY);
    } else {
      ctx.setTransform(scale, 0, 0, scale, -camX * scale, offY);
      houses.forEach((hs) => drawHouseGlow(hs, night));
      hearts.forEach(drawHeart);
    }
    bubbles.forEach(drawBubble);
    drawIris();

    requestAnimationFrame(loop);
  }

  // ---------- start ----------

  function begin() {
    if (mode !== "title" || !player) return;
    titleEl.classList.add("gone");
    setTimeout(() => { titleEl.hidden = true; }, 750);
    mode = "town";
    if (!player.sprite) setTimeout(() => drawFor(player), 450);
  }
  titleEl.addEventListener("pointerdown", begin);

  async function start() {
    resize();
    town = await (await fetch(`town.json?v=${Date.now()}`, { cache: "no-store" })).json();

    const presets = { morning: 0.08, day: 0.35, evening: 0.6, night: 0.82 };
    if (params.has("t")) startT = presets[params.get("t")] ?? (parseFloat(params.get("t")) || 0.08);

    player = new Thing(town.player, "player");
    player.speed = town.player.speed || 230;
    pets = town.pets.map((d) => new Thing(d, "pet"));
    people = town.people.map((d) => new Thing(d, "person"));
    houses = town.houses.map((d) => new Thing(d, "house"));

    await Store.open();
    await Promise.all([player, ...pets, ...people, ...houses].map(async (t) => {
      const blob = await Store.get(t.key);
      if (blob) await t.setDrawing(blob, false);
      if (t.kind === "house") {
        const inside = await Store.get(t.inside.key);
        if (inside) t.inside.full = await createImageBitmap(inside);
      }
    }));
    try { await document.fonts.load(`28px ${FONT}`); } catch (e) {}

    if (resumed) {
      player.x = resumed.x ?? player.x;
      if (!params.has("t")) startT = resumed.startT ?? startT;
      titleEl.hidden = true;
      mode = "town";
      const hs = houses.find((h) => h.id === resumed.house);
      if (hs && hs.inside.full) { mode = "inside"; insideHouse = hs; }
      if (!player.sprite) setTimeout(() => drawFor(player), 300);
    }
    snapCamera();
    if (resumed) iris = { stage: "open", t: 0, at: { x: canvas.width / 2, y: canvas.height / 2 } };

    AutoUpdate.start({
      canReload: () => !busy && !iris && !DrawPad.isOpen() && menuEl.hidden,
      notify: () => { toastEl.textContent = "a new version is here, updating..."; toastEl.hidden = false; },
      reload: (version) => {
        saveResume();
        startIris({ x: canvas.width / 2, y: canvas.height / 2 }, () => {
          const q = new URLSearchParams(location.search);
          q.set("v", version);
          location.replace(`${location.pathname}?${q}`);
        });
      },
    });

    requestAnimationFrame((n) => { last = n; loop(n); });
  }

  start();
})();
