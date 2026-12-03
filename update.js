// Watches the site's own files. When any of them change on GitHub Pages,
// the game saves where you are and reloads itself, so you never need to refresh.

window.AutoUpdate = (() => {
  const FILES = ["index.html", "style.css", "audio.js", "draw.js", "save.js", "scenery.js", "update.js", "game.js", "town.json"];
  const EVERY_MS = 30000;
  let base = null, hooks = null, pending = null, checking = false;

  function hash(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36);
  }

  async function fingerprint() {
    const stamp = Date.now();
    const texts = await Promise.all(FILES.map((f) =>
      fetch(`${f}?check=${stamp}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.text() : ""))
        .catch(() => null)));
    if (texts.some((t) => t === null)) return null;   // offline: try again later
    return hash(texts.join("\u0000"));
  }

  async function check() {
    if (checking || pending) return;
    checking = true;
    try {
      const fp = await fingerprint();
      if (!fp) return;
      if (!base) base = fp;
      else if (fp !== base) { pending = fp; hooks.notify(); waitAndReload(); }
    } finally {
      checking = false;
    }
  }

  function waitAndReload() {
    if (!hooks.canReload()) { setTimeout(waitAndReload, 500); return; }
    hooks.reload(pending);
  }

  return {
    start(h) {
      hooks = h;
      check();
      setInterval(check, EVERY_MS);
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") check();
      });
    },
    checkNow: check,
  };
})();
