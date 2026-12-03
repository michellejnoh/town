// town — a quiet street made of hand-drawn pictures.
// Drawings live in art/. Anything not drawn yet shows as a grey outline.
// The layout and every line of dialogue live in town.json.

(() => {
  const H = 540;            // logical scene height
  const GROUND = 450;       // where feet touch the street
  const MIN_VIEW_W = 380;   // on narrow phones, keep at least this much street visible
  const PAPER = "#f3eee4";
  const INK = "#4a443c";
  const GHOST = "#b5ada0";  // placeholder outline colour

  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d");
  const clockEl = document.getElementById("clock");
  const exitBtn = document.getElementById("exit");

  const params = new URLSearchParams(location.search);

  let town, dpr = 1, scale = 1, viewW = 960, offY = 0, camX = 0;
  let mode = "town";           // "town" | "inside"
  let insideHouse = null;
  let fade = 0, fadeDir = 0, fadeThen = null;
  let bubbles = [];
  let hearts = [];
  let elapsed = 0;
  let startT = 0.08;
  const keys = {};
  const bg = {};

  // ---------- loading drawings ----------

  function loadImg(src) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }

  async function loadSet(folder, id, names) {
    const set = {};
    await Promise.all(names.map(async (n) => {
      set[n] = await loadImg(`art/${folder}/${id}_${n}.png`);
    }));
    set.walk = [1, 2, 3, 4].map((k) => set["walk_" + k]).filter(Boolean);
    return set;
  }

  const MOVER_FRAMES = ["idle", "walk_1", "walk_2", "walk_3", "walk_4"];
  const PET_FRAMES = [...MOVER_FRAMES, "sit", "sleep"];
  const HOUSE_FRAMES = ["front", "inside", "light"];

  // ---------- characters ----------

  class Mover {
    constructor(def, kind) {
      this.def = def;
      this.kind = kind;
      this.id = def.id;
      this.name = def.name || def.id;
      this.x = def.x;
      this.h = def.height || (kind === "pet" ? 70 : 150);
      this.speed = def.speed || (kind === "pet" ? 70 : 45);
      this.dir = 1;
      this.moving = false;
      this.animT = Math.random() * 10;
      this.target = null;
      this.state = "pause";
      this.timer = 1 + Math.random() * 3;
      this.lineIndex = 0;
      this.jump = 0;
      this.art = {};
    }

    width() {
      const img = this.art.idle;
      if (img) return img.width * this.h / img.height;
      return this.kind === "pet" ? this.h * 1.3 : this.h * 0.45;
    }

    hit(wx, wy) {
      const w = Math.max(this.width(), 60);
      return Math.abs(wx - this.x) < w / 2 + 10 && wy > GROUND - this.h - 20 && wy < GROUND + 20;
    }

    walkToward(x, dt) {
      const dx = x - this.x;
      if (Math.abs(dx) < 3) { this.moving = false; return true; }
      this.dir = Math.sign(dx);
      this.x += this.dir * Math.min(Math.abs(dx), this.speed * dt);
      this.moving = true;
      return false;
    }

    frame() {
      const a = this.art;
      if (this.kind === "pet" && !this.moving) {
        if (this.state === "sleep" && a.sleep) return a.sleep;
        if (this.state === "sit" && a.sit) return a.sit;
      }
      if (this.moving && a.walk && a.walk.length) {
        return a.walk[Math.floor(this.animT * 7) % a.walk.length];
      }
      return a.idle;
    }

    draw() {
      const img = this.frame();
      // gentle bob when walking without walk frames
      const bob = this.moving && !(this.art.walk && this.art.walk.length)
        ? -Math.abs(Math.sin(this.animT * 9)) * 4 : 0;
      const lift = -Math.sin(Math.min(this.jump, 1) * Math.PI) * 18;
      if (img) {
        const w = img.width * this.h / img.height;
        ctx.save();
        ctx.translate(this.x, GROUND + bob + lift);
        ctx.scale(this.dir, 1);
        ctx.drawImage(img, -w / 2, -this.h, w, this.h);
        ctx.restore();
      } else if (this.kind === "pet") {
        ghostPet(this, lift);
      } else {
        ghostPerson(this, bob);
      }
    }

    headY() { return GROUND - this.h - 10; }
  }

  // ---------- placeholder outlines ----------

  function ghostStyle() {
    ctx.strokeStyle = GHOST;
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
  }

  function ghostLabel(text, x, y) {
    ctx.fillStyle = GHOST;
    ctx.font = "16px Gaegu, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(text, x, y);
  }

  function ghostPerson(p, bob) {
    const h = p.h, x = p.x, base = GROUND + bob;
    const r = h * 0.12;
    const swing = p.moving ? Math.sin(p.animT * 9) * h * 0.09 : 0;
    ghostStyle();
    ctx.beginPath();
    ctx.arc(x, base - h + r, r, 0, Math.PI * 2);
    // body
    ctx.moveTo(x, base - h + r * 2);
    ctx.lineTo(x, base - h * 0.4);
    // arms
    ctx.moveTo(x - h * 0.16 - swing * 0.5, base - h * 0.5);
    ctx.lineTo(x, base - h * 0.7);
    ctx.lineTo(x + h * 0.16 + swing * 0.5, base - h * 0.5);
    // legs
    ctx.moveTo(x - swing, base);
    ctx.lineTo(x, base - h * 0.4);
    ctx.lineTo(x + swing, base);
    ctx.stroke();
    ghostLabel(p.name, x, GROUND + 26);
  }

  function ghostPet(p, lift) {
    const h = p.h, x = p.x, base = GROUND + lift, d = p.dir;
    const sleeping = p.state === "sleep" && !p.moving;
    const sitting = p.state === "sit" && !p.moving;
    const step = p.moving ? Math.sin(p.animT * 12) * 6 : 0;
    ghostStyle();
    ctx.beginPath();
    if (sleeping) {
      ctx.ellipse(x, base - h * 0.28, h * 0.6, h * 0.28, 0, 0, Math.PI * 2);
      ctx.stroke();
      ghostLabel("z", x + d * h * 0.5, base - h * 0.7);
    } else {
      const bodyY = base - h * (sitting ? 0.42 : 0.5);
      ctx.ellipse(x, bodyY, h * 0.48, h * 0.24, sitting ? -d * 0.4 : 0, 0, Math.PI * 2);
      ctx.moveTo(x + d * h * 0.78, base - h * 0.78);
      ctx.arc(x + d * h * 0.55, base - h * 0.78, h * 0.23, 0, Math.PI * 2);
      // legs
      if (!sitting) {
        ctx.moveTo(x - h * 0.3 + step, base); ctx.lineTo(x - h * 0.3, bodyY + h * 0.15);
        ctx.moveTo(x + h * 0.3 - step, base); ctx.lineTo(x + h * 0.3, bodyY + h * 0.15);
      }
      // tail
      ctx.moveTo(x - d * h * 0.46, bodyY);
      ctx.quadraticCurveTo(x - d * h * 0.75, bodyY - h * 0.1, x - d * h * 0.7, bodyY - h * 0.4);
      ctx.stroke();
    }
    ghostLabel(p.name, x, GROUND + 26);
  }

  function houseWindows(hs) {
    const w = hs.width, h = hs.height, left = hs.x - w / 2, top = GROUND - h * 0.68;
    return [
      { x: left + w * 0.14, y: top + h * 0.12, w: w * 0.2, h: h * 0.16 },
      { x: left + w * 0.66, y: top + h * 0.12, w: w * 0.2, h: h * 0.16 },
    ];
  }

  function doorRect(hs) {
    const w = hs.width, h = hs.height;
    return { x: hs.x - w * 0.11, y: GROUND - h * 0.34, w: w * 0.22, h: h * 0.34 };
  }

  function ghostHouse(hs) {
    const w = hs.width, h = hs.height, left = hs.x - w / 2;
    const wallTop = GROUND - h * 0.68;
    ghostStyle();
    ctx.beginPath();
    ctx.rect(left, wallTop, w, h * 0.68);
    ctx.moveTo(left - 14, wallTop);
    ctx.lineTo(hs.x, GROUND - h);
    ctx.lineTo(left + w + 14, wallTop);
    ctx.closePath();
    const d = doorRect(hs);
    ctx.rect(d.x, d.y, d.w, d.h);
    for (const win of houseWindows(hs)) ctx.rect(win.x, win.y, win.w, win.h);
    ctx.stroke();
    ghostLabel(hs.name, hs.x, wallTop + h * 0.1);
  }

  // ---------- houses ----------

  function houseHit(hs, wx, wy) {
    return Math.abs(wx - hs.x) < hs.width / 2 && wy > GROUND - hs.height && wy < GROUND + 10;
  }

  function drawHouse(hs) {
    const img = hs.art.front;
    if (img) {
      ctx.drawImage(img, hs.x - hs.width / 2, GROUND - hs.height, hs.width, hs.height);
    } else {
      ghostHouse(hs);
    }
  }

  function drawHouseLight(hs, night) {
    if (night <= 0) return;
    ctx.save();
    ctx.globalAlpha = night;
    if (hs.art.light) {
      ctx.drawImage(hs.art.light, hs.x - hs.width / 2, GROUND - hs.height, hs.width, hs.height);
    } else if (!hs.art.front) {
      ctx.fillStyle = "rgba(255, 214, 140, 0.85)";
      for (const win of houseWindows(hs)) ctx.fillRect(win.x + 2, win.y + 2, win.w - 4, win.h - 4);
    }
    ctx.restore();
  }

  // ---------- background ----------

  function drawLayer(img, parallax, y, h) {
    const w = img.width * h / img.height;
    const shift = camX * (1 - parallax);
    const start = Math.floor((camX - shift) / w) - 1;
    for (let i = start; i * w + shift < camX + viewW + w; i++) {
      ctx.drawImage(img, i * w + shift, y, w + 1, h);
    }
  }

  function drawFar() {
    if (bg.far) return drawLayer(bg.far, 0.3, 0, GROUND);
    ghostStyle();
    ctx.lineWidth = 2;
    ctx.globalAlpha = 0.55;
    const shift = camX * 0.7;
    ctx.beginPath();
    for (let x = camX - 40; x < camX + viewW + 40; x += 8) {
      const wx = x - shift;
      const y = GROUND - 120 - Math.sin(wx / 230) * 40 - Math.sin(wx / 97) * 12;
      x === camX - 40 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  function drawGround() {
    if (bg.ground) return drawLayer(bg.ground, 1, GROUND - 10, H - GROUND + 10);
    ghostStyle();
    ctx.beginPath();
    for (let x = Math.max(0, camX - 20); x < camX + viewW + 20; x += 10) {
      const y = GROUND + Math.sin(x / 61) * 1.5;
      x <= Math.max(0, camX - 20) ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  function drawNear() {
    if (bg.near) return drawLayer(bg.near, 1.25, GROUND - 40, H - GROUND + 40);
    ghostStyle();
    ctx.lineWidth = 2;
    const shift = -camX * 0.25;
    ctx.beginPath();
    for (let i = Math.floor((camX - shift) / 140) - 1; i * 140 + shift < camX + viewW + 140; i++) {
      const x = i * 140 + shift + ((i * 53) % 40);
      const y = H - 18;
      ctx.moveTo(x - 6, y); ctx.lineTo(x - 10, y - 14);
      ctx.moveTo(x, y); ctx.lineTo(x, y - 20);
      ctx.moveTo(x + 6, y); ctx.lineTo(x + 11, y - 13);
    }
    ctx.stroke();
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

  function dayT() {
    return (startT + elapsed / (town.dayLengthSeconds || 360)) % 1;
  }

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

  function phase(t) {
    if (t < 0.2) return "morning";
    if (t < 0.52) return "day";
    if (t < 0.68) return "evening";
    return "night";
  }

  function nightness(t) {
    const a = tintAt(t)[3];
    const isDark = t > 0.6;
    return isDark ? Math.max(0, Math.min(1, (a - 0.25) / 0.25)) : 0;
  }

  // ---------- speech bubbles ----------

  function say(text, x, y, ownerKey) {
    bubbles = bubbles.filter((b) => b.owner !== ownerKey);
    bubbles.push({ text, x, y, owner: ownerKey, t: 3.8 });
  }

  function wrap(text, maxW) {
    const words = text.split(" ");
    const lines = [];
    let line = "";
    for (const w of words) {
      const test = line ? line + " " + w : w;
      if (ctx.measureText(test).width > maxW && line) { lines.push(line); line = w; }
      else line = test;
    }
    if (line) lines.push(line);
    return lines;
  }

  function drawBubble(b) {
    ctx.font = "20px Gaegu, sans-serif";
    const lines = wrap(b.text, 210);
    const lh = 22;
    const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 28;
    const h = lines.length * lh + 16;
    const x = b.x - w / 2, y = b.y - h - 14;
    const alpha = Math.min(1, b.t * 3);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = "#fffcf5";
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 14);
    ctx.moveTo(b.x - 7, y + h);
    ctx.lineTo(b.x - 2, y + h + 12);
    ctx.lineTo(b.x + 7, y + h);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#fffcf5";
    ctx.fillRect(b.x - 6, y + h - 2, 12, 3);
    ctx.fillStyle = INK;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    lines.forEach((l, i) => ctx.fillText(l, b.x, y + 8 + i * lh));
    ctx.textBaseline = "alphabetic";
    ctx.restore();
  }

  function drawHeart(hh) {
    const s = 9, x = hh.x, y = hh.y - (1.4 - hh.t) * 30;
    ctx.save();
    ctx.globalAlpha = Math.min(1, hh.t * 2);
    ctx.strokeStyle = "#c46a5e";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, y + s);
    ctx.bezierCurveTo(x - s * 1.6, y - s * 0.2, x - s * 0.6, y - s * 1.3, x, y - s * 0.3);
    ctx.bezierCurveTo(x + s * 0.6, y - s * 1.3, x + s * 1.6, y - s * 0.2, x, y + s);
    ctx.stroke();
    ctx.restore();
  }

  // ---------- world ----------

  let player, people = [], pets = [], houses = [];

  function nextLine(p) {
    const ph = phase(dayT());
    const L = p.def.lines || {};
    const pool = [...(L[ph] || []), ...(L.all || [])];
    const list = pool.length ? pool : (L.day || ["..."]);
    const line = list[p.lineIndex % list.length];
    p.lineIndex++;
    return line;
  }

  function talkTo(p) {
    p.state = "talk";
    p.timer = 4.5;
    p.moving = false;
    p.dir = Math.sign(player.x - p.x) || 1;
    player.dir = -p.dir;
    say(nextLine(p), p.x, p.headY(), p.id);
  }

  function petPet(p) {
    p.jump = 0.001;
    p.state = "follow";
    p.timer = 15;
    p.dir = Math.sign(player.x - p.x) || 1;
    hearts.push({ x: p.x, y: GROUND - p.h - 6, t: 1.4 });
    const says = p.def.says || [];
    if (says.length) say(says[p.lineIndex++ % says.length], p.x, GROUND - p.h - 30, p.id);
  }

  function goTo(x, then) {
    player.target = { x: Math.max(30, Math.min(town.worldWidth - 30, x)), then };
  }

  function interactWith(thing) {
    if (thing.kind === "person") {
      const side = Math.sign(player.x - thing.x) || -1;
      goTo(thing.x + side * (thing.width() / 2 + 45), () => talkTo(thing));
      if (thing.state !== "talk") { thing.state = "pause"; thing.timer = 3; thing.moving = false; }
    } else if (thing.kind === "pet") {
      const side = Math.sign(player.x - thing.x) || -1;
      goTo(thing.x + side * (thing.width() / 2 + 30), () => petPet(thing));
      if (thing.state !== "follow") { thing.state = "sit"; thing.timer = 3; thing.moving = false; }
    } else if (thing.kind === "house") {
      goTo(thing.x, () => enterHouse(thing));
    }
  }

  function updatePerson(p, dt) {
    p.timer -= dt;
    const [a, b] = p.def.route || [p.def.x, p.def.x];
    if (p.state === "talk" || p.state === "pause") {
      p.moving = false;
      if (p.timer <= 0) {
        p.state = "walk";
        p.goal = a + Math.random() * (b - a);
      }
    } else if (p.state === "walk") {
      if (p.walkToward(p.goal, dt)) { p.state = "pause"; p.timer = 2 + Math.random() * 5; }
    }
  }

  function updatePet(p, dt) {
    p.timer -= dt;
    if (p.jump > 0) { p.jump += dt * 2.5; if (p.jump >= 1) p.jump = 0; }
    const [a, b] = p.def.area || [p.def.x - 200, p.def.x + 200];
    if (p.state === "follow") {
      const want = player.x - player.dir * 70;
      if (Math.abs(want - p.x) > 20) {
        p.speed = Math.abs(want - p.x) > 150 ? 200 : 110;
        p.walkToward(want, dt);
      } else { p.moving = false; p.dir = player.dir; }
      if (p.timer <= 0) { p.state = "sit"; p.timer = 4; p.moving = false; }
      return;
    }
    p.speed = p.def.speed || 70;
    if (p.state === "wander") {
      if (p.walkToward(p.goal, dt)) p.timer = 0;
    }
    if (p.timer <= 0) {
      const night = phase(dayT()) === "night";
      const r = Math.random();
      if (r < (night ? 0.5 : 0.15)) { p.state = "sleep"; p.timer = 8 + Math.random() * 10; p.moving = false; }
      else if (r < 0.55) { p.state = "sit"; p.timer = 2 + Math.random() * 4; p.moving = false; }
      else { p.state = "wander"; p.goal = a + Math.random() * (b - a); p.timer = 12; }
    }
  }

  function updatePlayer(dt) {
    let dirKey = 0;
    if (keys.ArrowLeft || keys.a) dirKey -= 1;
    if (keys.ArrowRight || keys.d) dirKey += 1;
    if (dirKey) {
      player.target = null;
      player.dir = dirKey;
      player.x = Math.max(30, Math.min(town.worldWidth - 30, player.x + dirKey * player.speed * dt));
      player.moving = true;
    } else if (player.target) {
      if (player.walkToward(player.target.x, dt)) {
        const then = player.target.then;
        player.target = null;
        if (then) then();
      }
    } else {
      player.moving = false;
    }
  }

  function nearestThing() {
    let best = null, bestD = 150;
    for (const t of [...pets, ...people]) {
      const d = Math.abs(t.x - player.x);
      if (d < bestD) { best = t; bestD = d; }
    }
    if (best) return best;
    for (const hs of houses) if (Math.abs(hs.x - player.x) < hs.width * 0.25) return hs;
    return null;
  }

  // ---------- inside a house ----------

  function insideRect() {
    const img = insideHouse.art.inside;
    const aspect = img ? img.width / img.height : 1.6;
    const top = 60, margin = 24;
    let w = viewW - margin * 2, h = w / aspect;
    if (h > H - top - margin) { h = H - top - margin; w = h * aspect; }
    return { x: (viewW - w) / 2, y: top + (H - top - margin - h) / 2, w, h };
  }

  function itemRect(item, r) {
    return { x: r.x + item.x * r.w, y: r.y + item.y * r.h, w: item.w * r.w, h: item.h * r.h };
  }

  function drawInside() {
    const r = insideRect();
    const img = insideHouse.art.inside;
    if (img) {
      ctx.drawImage(img, r.x, r.y, r.w, r.h);
    } else {
      ghostStyle();
      ctx.beginPath();
      ctx.rect(r.x, r.y, r.w, r.h);
      ctx.moveTo(r.x, r.y + r.h * 0.82);
      ctx.lineTo(r.x + r.w, r.y + r.h * 0.82);
      ctx.stroke();
      ghostLabel(`inside the ${insideHouse.name}`, r.x + r.w / 2, r.y + 30);
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      for (const it of insideHouse.def.items || []) {
        const ir = itemRect(it, r);
        ctx.rect(ir.x, ir.y, ir.w, ir.h);
      }
      ctx.stroke();
      ctx.setLineDash([]);
      for (const it of insideHouse.def.items || []) {
        const ir = itemRect(it, r);
        ghostLabel(it.name, ir.x + ir.w / 2, ir.y + ir.h / 2 + 5);
      }
    }
  }

  function enterHouse(hs) {
    transition(() => {
      mode = "inside";
      insideHouse = hs;
      bubbles = [];
      exitBtn.hidden = false;
    });
  }

  function leaveHouse() {
    transition(() => {
      mode = "town";
      player.x = insideHouse.x;
      player.dir = 1;
      insideHouse = null;
      bubbles = [];
      exitBtn.hidden = true;
    });
  }

  function transition(fn) {
    if (fadeDir) return;
    fadeDir = 1;
    fadeThen = fn;
  }

  // ---------- input ----------

  function toWorld(e) {
    const sx = e.clientX * dpr, sy = e.clientY * dpr;
    const lx = sx / scale, ly = (sy - offY) / scale;
    return mode === "town" ? { x: lx + camX, y: ly } : { x: lx, y: ly };
  }

  canvas.addEventListener("pointerdown", (e) => {
    if (!town || fadeDir) return;
    const p = toWorld(e);
    if (mode === "inside") {
      const r = insideRect();
      for (const it of insideHouse.def.items || []) {
        const ir = itemRect(it, r);
        if (p.x > ir.x && p.x < ir.x + ir.w && p.y > ir.y && p.y < ir.y + ir.h) {
          say(it.line, ir.x + ir.w / 2, ir.y, "item");
          return;
        }
      }
      return;
    }
    for (const pet of pets) if (pet.hit(p.x, p.y)) return interactWith(pet);
    for (const person of people) if (person.hit(p.x, p.y)) return interactWith(person);
    for (const hs of houses) if (houseHit(hs, p.x, p.y)) return interactWith(hs);
    goTo(p.x);
  });

  addEventListener("keydown", (e) => {
    keys[e.key] = true;
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      if (mode === "inside") return leaveHouse();
      const t = nearestThing();
      if (t) interactWith(t);
    }
    if (e.key === "Escape" && mode === "inside") leaveHouse();
  });
  addEventListener("keyup", (e) => { keys[e.key] = false; });
  exitBtn.addEventListener("click", leaveHouse);

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(innerWidth * dpr);
    canvas.height = Math.round(innerHeight * dpr);
    scale = Math.min(canvas.height / H, canvas.width / MIN_VIEW_W);
    viewW = canvas.width / scale;
    offY = canvas.height - H * scale;
  }
  addEventListener("resize", resize);

  // ---------- main loop ----------

  let last = performance.now();
  function loop(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (!params.has("t")) elapsed += dt;

    // fade between town and inside
    if (fadeDir === 1) {
      fade += dt * 3.5;
      if (fade >= 1) { fade = 1; fadeDir = -1; if (fadeThen) fadeThen(); fadeThen = null; }
    } else if (fadeDir === -1) {
      fade -= dt * 3.5;
      if (fade <= 0) { fade = 0; fadeDir = 0; }
    }

    if (mode === "town") {
      updatePlayer(dt);
      people.forEach((p) => updatePerson(p, dt));
      pets.forEach((p) => updatePet(p, dt));
      [player, ...people, ...pets].forEach((m) => { if (m.moving) m.animT += dt; });
      // speech bubbles follow whoever is talking
      for (const b of bubbles) {
        const who = [...people, ...pets].find((m) => m.id === b.owner);
        if (who) { b.x = who.x; }
      }
    }
    bubbles.forEach((b) => (b.t -= dt));
    bubbles = bubbles.filter((b) => b.t > 0);
    hearts.forEach((h) => (h.t -= dt));
    hearts = hearts.filter((h) => h.t > 0);

    const t = dayT();
    const [r, g, b, a] = tintAt(t);
    const night = nightness(t);
    clockEl.textContent = phase(t);
    clockEl.style.color = night > 0.3 && mode === "town" ? "#e8e1d3" : "#7a7164";

    // background paper
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    if (mode === "town") {
      const target = player.x - viewW / 2;
      camX = town.worldWidth <= viewW ? (town.worldWidth - viewW) / 2
        : Math.max(0, Math.min(town.worldWidth - viewW, target));
      ctx.setTransform(scale, 0, 0, scale, -camX * scale, offY);
      drawFar();
      houses.forEach(drawHouse);
      drawGround();
      people.forEach((p) => p.draw());
      pets.forEach((p) => p.draw());
      player.draw();
      drawNear();
    } else {
      ctx.setTransform(scale, 0, 0, scale, 0, offY);
      drawInside();
    }

    // time-of-day wash over the whole screen
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (a > 0.005) {
      ctx.fillStyle = `rgba(${r | 0},${g | 0},${b | 0},${mode === "inside" ? a * 0.5 : a})`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    // lit windows and speech bubbles sit above the tint
    if (mode === "town") {
      ctx.setTransform(scale, 0, 0, scale, -camX * scale, offY);
      houses.forEach((hs) => drawHouseLight(hs, night));
      hearts.forEach(drawHeart);
    } else {
      ctx.setTransform(scale, 0, 0, scale, 0, offY);
    }
    bubbles.forEach(drawBubble);

    if (fade > 0) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = PAPER;
      ctx.globalAlpha = fade;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.globalAlpha = 1;
    }

    requestAnimationFrame(loop);
  }

  // ---------- start ----------

  async function start() {
    resize();
    town = await (await fetch("town.json", { cache: "no-cache" })).json();

    const presets = { morning: 0.08, day: 0.35, evening: 0.6, night: 0.82 };
    if (params.has("t")) startT = presets[params.get("t")] ?? (parseFloat(params.get("t")) || 0.08);

    player = new Mover(town.player, "player");
    player.speed = town.player.speed || 230;
    people = town.people.map((d) => new Mover(d, "person"));
    pets = town.pets.map((d) => new Mover(d, "pet"));
    houses = town.houses.map((d) => ({ def: d, kind: "house", id: d.id, name: d.name || d.id,
      x: d.x, width: d.width || 280, height: d.height || 300, art: {} }));

    await Promise.all([
      loadSet("people", player.id, MOVER_FRAMES).then((s) => (player.art = s)),
      ...people.map((p) => loadSet("people", p.id, MOVER_FRAMES).then((s) => (p.art = s))),
      ...pets.map((p) => loadSet("pets", p.id, PET_FRAMES).then((s) => (p.art = s))),
      ...houses.map((h) => loadSet("houses", h.id, HOUSE_FRAMES).then((s) => (h.art = s))),
      ...["far", "ground", "near"].map(async (n) => (bg[n] = await loadImg(`art/background/${n}.png`))),
    ]);

    try { await document.fonts.load("20px Gaegu"); } catch (e) {}
    requestAnimationFrame((n) => { last = n; loop(n); });
  }

  start();
})();
