// Saving. Progress goes to localStorage every few seconds; each drawing is
// kept twice (IndexedDB and localStorage) so one failing doesn't lose it.
// A save file can also be downloaded and loaded back.

window.Save = (() => {
  const STATE_KEY = "town-save-v1";
  const DRAW_PREFIX = "town-drawing:";
  const drawings = new Map();
  let db = null;

  const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

  function blobToDataURL(blob) {
    return new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(blob); });
  }

  async function openDB() {
    try {
      const r = indexedDB.open("town-v2", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("drawings");
      db = await req(r);
    } catch (e) { db = null; }
  }

  async function readDB() {
    if (!db) return;
    try {
      const store = db.transaction("drawings").objectStore("drawings");
      const keys = await req(store.getAllKeys());
      const vals = await req(db.transaction("drawings").objectStore("drawings").getAll());
      keys.forEach((k, i) => { if (typeof vals[i] === "string") drawings.set(k, vals[i]); });
    } catch (e) {}
  }

  function readLocal() {
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(DRAW_PREFIX) && !drawings.has(k.slice(DRAW_PREFIX.length))) {
          drawings.set(k.slice(DRAW_PREFIX.length), localStorage.getItem(k));
        }
      }
    } catch (e) {}
  }

  // Drawings made with the first version of the game.
  async function migrateOld() {
    try {
      if (indexedDB.databases) {
        const list = await indexedDB.databases();
        if (!list.some((d) => d.name === "town")) return;
      }
      const old = await req(indexedDB.open("town"));
      if (!old.objectStoreNames.contains("drawings")) { old.close(); return; }
      const store = old.transaction("drawings").objectStore("drawings");
      const keys = await req(store.getAllKeys());
      const vals = await req(old.transaction("drawings").objectStore("drawings").getAll());
      for (let i = 0; i < keys.length; i++) {
        if (!drawings.has(keys[i]) && vals[i] instanceof Blob) await put(keys[i], await blobToDataURL(vals[i]));
      }
      old.close();
    } catch (e) {}
  }

  async function put(key, dataURL) {
    drawings.set(key, dataURL);
    if (db) {
      try { await req(db.transaction("drawings", "readwrite").objectStore("drawings").put(dataURL, key)); } catch (e) {}
    }
    try { localStorage.setItem(DRAW_PREFIX + key, dataURL); } catch (e) {}
  }

  function loadState() {
    try { return JSON.parse(localStorage.getItem(STATE_KEY) || "null"); } catch (e) { return null; }
  }

  function saveState(s) {
    try { localStorage.setItem(STATE_KEY, JSON.stringify(s)); } catch (e) {}
  }

  async function clearAll() {
    drawings.clear();
    try {
      Object.keys(localStorage).filter((k) => k.startsWith(DRAW_PREFIX) || k === STATE_KEY)
        .forEach((k) => localStorage.removeItem(k));
    } catch (e) {}
    if (db) { try { await req(db.transaction("drawings", "readwrite").objectStore("drawings").clear()); } catch (e) {} }
    try { indexedDB.deleteDatabase("town"); } catch (e) {}
  }

  function exportFile(state) {
    const data = { format: "town-save", version: 1, saved: new Date().toISOString(), state, drawings: Object.fromEntries(drawings) };
    const blob = new Blob([JSON.stringify(data)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "town-save.json";
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  async function importFile(file) {
    const data = JSON.parse(await file.text());
    if (!data || data.format !== "town-save" || typeof data.drawings !== "object") throw new Error("not a town save");
    await clearAll();
    for (const [k, v] of Object.entries(data.drawings)) {
      if (typeof v === "string" && v.startsWith("data:image/")) await put(k, v);
    }
    saveState(data.state || {});
  }

  return {
    drawings,
    async open() {
      await openDB();
      await readDB();
      readLocal();
      await migrateOld();
      try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}
    },
    put, blobToDataURL, loadState, saveState, clearAll, exportFile, importFile,
  };
})();
