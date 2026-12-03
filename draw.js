// The drawing window. DrawPad.open({...}) shows it and resolves with a PNG blob
// (or null if cancelled).

window.DrawPad = (() => {
  const COLORS = ["#2c2b27", "#b5523b", "#d9a441", "#6f9a6a", "#4f74a8", "#d98c9a"];
  const SIZES = [5, 11, 22];
  const LONG_SIDE = 900;

  let el, sheet, wrap, cv, cx, titleEl, subEl, doneBtn, cancelBtn, eraseBtn;
  let color = COLORS[0], size = SIZES[1], erasing = false;
  let history = [], drawing = false, pts = [], resolver = null, open = false;

  function build() {
    el = document.createElement("div");
    el.className = "pad";
    el.hidden = true;
    el.innerHTML = `
      <div class="pad-sheet">
        <div class="pad-head"><div class="pad-title"></div><div class="pad-sub"></div></div>
        <div class="pad-wrap"><canvas class="pad-canvas"></canvas></div>
        <div class="pad-tools">
          <div class="pad-group">${COLORS.map((c) => `<button class="swatch" data-c="${c}" style="--c:${c}" aria-label="colour"></button>`).join("")}</div>
          <div class="pad-group">${SIZES.map((s) => `<button class="size" data-s="${s}" aria-label="size"><i style="--s:${Math.round(s / 2 + 4)}px"></i></button>`).join("")}</div>
          <div class="pad-group">
            <button class="tool erase">eraser</button>
            <button class="tool undo">undo</button>
            <button class="tool clear">clear</button>
          </div>
        </div>
        <div class="pad-actions">
          <button class="pad-cancel">cancel</button>
          <button class="pad-done">done</button>
        </div>
      </div>`;
    document.body.appendChild(el);

    sheet = el.querySelector(".pad-sheet");
    wrap = el.querySelector(".pad-wrap");
    cv = el.querySelector("canvas");
    cx = cv.getContext("2d");
    titleEl = el.querySelector(".pad-title");
    subEl = el.querySelector(".pad-sub");
    doneBtn = el.querySelector(".pad-done");
    cancelBtn = el.querySelector(".pad-cancel");
    eraseBtn = el.querySelector(".erase");

    el.querySelectorAll(".swatch").forEach((b) => b.addEventListener("click", () => {
      color = b.dataset.c; erasing = false; refreshTools();
    }));
    el.querySelectorAll(".size").forEach((b) => b.addEventListener("click", () => {
      size = +b.dataset.s; refreshTools();
    }));
    eraseBtn.addEventListener("click", () => { erasing = !erasing; refreshTools(); });
    el.querySelector(".undo").addEventListener("click", undo);
    el.querySelector(".clear").addEventListener("click", () => {
      snapshot();
      cx.clearRect(0, 0, cv.width, cv.height);
    });
    doneBtn.addEventListener("click", finish);
    cancelBtn.addEventListener("click", () => close(null));

    cv.addEventListener("pointerdown", down);
    cv.addEventListener("pointermove", move);
    cv.addEventListener("pointerup", up);
    cv.addEventListener("pointercancel", up);

    addEventListener("keydown", (e) => {
      if (!open) return;
      if ((e.metaKey || e.ctrlKey) && e.key === "z") { e.preventDefault(); undo(); }
    });
    el.querySelectorAll(".pad-tools button").forEach((b) => b.addEventListener("click", () => window.Sound && Sound.tick()));
    refreshTools();
  }

  function refreshTools() {
    el.querySelectorAll(".swatch").forEach((b) => b.classList.toggle("on", !erasing && b.dataset.c === color));
    el.querySelectorAll(".size").forEach((b) => b.classList.toggle("on", +b.dataset.s === size));
    eraseBtn.classList.toggle("on", erasing);
  }

  function snapshot() {
    history.push(cx.getImageData(0, 0, cv.width, cv.height));
    if (history.length > 30) history.shift();
  }

  function undo() {
    const img = history.pop();
    if (img) cx.putImageData(img, 0, 0);
  }

  function pos(e) {
    const r = cv.getBoundingClientRect();
    const pressure = e.pointerType === "pen" && e.pressure > 0 ? e.pressure : 0.5;
    return {
      x: (e.clientX - r.left) * cv.width / r.width,
      y: (e.clientY - r.top) * cv.height / r.height,
      w: size * (0.35 + pressure * 1.3),
    };
  }

  function style() {
    cx.lineCap = "round";
    cx.lineJoin = "round";
    cx.strokeStyle = color;
    cx.fillStyle = color;
    cx.globalCompositeOperation = erasing ? "destination-out" : "source-over";
  }

  function down(e) {
    e.preventDefault();
    cv.setPointerCapture(e.pointerId);
    snapshot();
    drawing = true;
    const p = pos(e);
    pts = [p];
    style();
    cx.beginPath();
    cx.arc(p.x, p.y, (erasing ? p.w * 1.8 : p.w) / 2, 0, Math.PI * 2);
    cx.fill();
  }

  function move(e) {
    if (!drawing) return;
    const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    style();
    let travelled = 0;
    for (const ev of events.length ? events : [e]) {
      const p = pos(ev);
      travelled += Math.hypot(p.x - pts[pts.length - 1].x, p.y - pts[pts.length - 1].y);
      const last = pts[pts.length - 1];
      if (Math.hypot(p.x - last.x, p.y - last.y) < 1.5) continue;
      pts.push(p);
      const n = pts.length;
      const p0 = pts[n - 3] || pts[n - 2], p1 = pts[n - 2], p2 = pts[n - 1];
      const m1 = { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 };
      const m2 = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
      cx.lineWidth = (erasing ? p1.w * 1.8 : p1.w);
      cx.beginPath();
      cx.moveTo(m1.x, m1.y);
      cx.quadraticCurveTo(p1.x, p1.y, m2.x, m2.y);
      cx.stroke();
    }
    const r = cv.getBoundingClientRect();
    lastSpeed = travelled * r.width / cv.width;
    lastMove = performance.now();
  }

  // pencil sound follows how fast the pen moves
  let lastSpeed = 0, lastMove = 0;
  function scratchLoop() {
    if (!open) { if (window.Sound) Sound.scratch(0); return; }
    const idle = performance.now() - lastMove > 60;
    if (window.Sound) Sound.scratch(drawing && !idle ? (erasing ? lastSpeed * 0.5 : lastSpeed) : 0);
    requestAnimationFrame(scratchLoop);
  }

  function up() {
    if (!drawing) return;
    drawing = false;
    const n = pts.length;
    if (n >= 2) {
      const a = pts[n - 2], b = pts[n - 1];
      style();
      cx.lineWidth = erasing ? b.w * 1.8 : b.w;
      cx.beginPath();
      cx.moveTo((a.x + b.x) / 2, (a.y + b.y) / 2);
      cx.lineTo(b.x, b.y);
      cx.stroke();
    }
    cx.globalCompositeOperation = "source-over";
  }

  function isBlank() {
    const d = cx.getImageData(0, 0, cv.width, cv.height).data;
    for (let i = 3; i < d.length; i += 16) if (d[i] > 10) return false;
    return true;
  }

  function finish() {
    if (isBlank()) {
      if (window.Sound) Sound.tick();
      sheet.classList.remove("shake");
      void sheet.offsetWidth;
      sheet.classList.add("shake");
      return;
    }
    cv.toBlob((blob) => close(blob), "image/png");
  }

  function close(result) {
    if (!open) return;
    open = false;
    if (window.Sound) Sound.paper();
    el.classList.add("closing");
    el.classList.remove("open");
    setTimeout(() => {
      el.hidden = true;
      el.classList.remove("closing");
      const r = resolver;
      resolver = null;
      if (r) r(result);
    }, 380);
  }

  return {
    isOpen: () => open,
    open(opts) {
      if (!el) build();
      const aspect = opts.aspect || 1;
      if (aspect >= 1) { cv.width = LONG_SIDE; cv.height = Math.round(LONG_SIDE / aspect); }
      else { cv.height = LONG_SIDE; cv.width = Math.round(LONG_SIDE * aspect); }
      sheet.style.setProperty("--ar", aspect);
      cx.clearRect(0, 0, cv.width, cv.height);
      if (opts.initial) cx.drawImage(opts.initial, 0, 0, cv.width, cv.height);
      history = [];
      erasing = false;
      refreshTools();
      titleEl.textContent = opts.title || "draw";
      subEl.textContent = opts.sub || "";
      cancelBtn.hidden = !opts.cancelable;
      el.hidden = false;
      open = true;
      if (window.Sound) Sound.paper();
      requestAnimationFrame(scratchLoop);
      requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add("open")));
      return new Promise((resolve) => { resolver = resolve; });
    },
  };
})();
