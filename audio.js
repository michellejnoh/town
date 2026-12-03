// All sound is made on the fly with WebAudio — no sound files.
// Soft paper footsteps, babbling voices, pencil scratch, birds, crickets, rain,
// and a little music box for the festival.

window.Sound = (() => {
  let ac = null, master = null, sfx = null, amb = null, ambFilter = null;
  let noise = null;
  let muted = (() => { try { return localStorage.getItem("town-sound") === "off"; } catch (e) { return false; } })();
  let wind = null, rain = null, scratch = null;
  let nextBird = 0, nextCricket = 0;

  function init() {
    if (ac) { if (ac.state === "suspended") ac.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ac = new AC();
    master = ac.createGain();
    master.gain.value = muted ? 0 : 0.9;
    master.connect(ac.destination);
    sfx = ac.createGain(); sfx.gain.value = 0.9; sfx.connect(master);
    ambFilter = ac.createBiquadFilter(); ambFilter.type = "lowpass"; ambFilter.frequency.value = 12000;
    amb = ac.createGain(); amb.gain.value = 0.8; amb.connect(ambFilter); ambFilter.connect(master);
    const len = ac.sampleRate * 2;
    noise = ac.createBuffer(1, len, ac.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    wind = loopNoise("lowpass", 380, 0.7, amb);
    rain = loopNoise("bandpass", 2600, 0.6, amb);
    scratch = loopNoise("bandpass", 3200, 1.4, sfx);
  }

  function loopNoise(type, freq, q, dest) {
    const src = ac.createBufferSource();
    src.buffer = noise; src.loop = true;
    const f = ac.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ac.createGain(); g.gain.value = 0;
    src.connect(f); f.connect(g); g.connect(dest);
    src.start();
    return { g, f };
  }

  const ok = () => ac && !muted && ac.state === "running";
  const now = () => ac.currentTime;

  function env(g, t, a, peak, dec) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + dec);
  }

  function tone(freq, { type = "sine", peak = 0.12, a = 0.005, dec = 0.12, slide = 0, when = 0, dest = sfx } = {}) {
    if (!ok()) return;
    const t = now() + when;
    const o = ac.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, freq * slide), t + a + dec);
    const g = ac.createGain();
    env(g, t, a, peak, dec);
    o.connect(g); g.connect(dest);
    o.start(t); o.stop(t + a + dec + 0.05);
  }

  function burst(freq, { type = "bandpass", q = 1, peak = 0.1, a = 0.004, dec = 0.08, when = 0, dest = sfx } = {}) {
    if (!ok()) return;
    const t = now() + when;
    const src = ac.createBufferSource();
    src.buffer = noise;
    const f = ac.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ac.createGain();
    env(g, t, a, peak, dec);
    src.connect(f); f.connect(g); g.connect(dest);
    src.start(t, Math.random() * 1.5); src.stop(t + a + dec + 0.05);
  }

  function voicePitch(id) {
    let h = 0;
    for (const c of id) h = (h * 31 + c.charCodeAt(0)) % 997;
    return 260 + (h % 9) * 45;
  }

  return {
    init,
    get muted() { return muted; },
    setMuted(m) {
      muted = m;
      try { localStorage.setItem("town-sound", m ? "off" : "on"); } catch (e) {}
      if (master) master.gain.setTargetAtTime(m ? 0 : 0.9, now(), 0.05);
    },

    step(soft = 1) {
      burst(700 + Math.random() * 600, { q: 0.8, peak: 0.05 * soft, dec: 0.06 });
      burst(180, { type: "lowpass", q: 0.5, peak: 0.05 * soft, dec: 0.05 });
    },
    // one syllable of babble; `id` decides the voice
    voice(id, kind) {
      const base = voicePitch(id) * (kind === "pet" ? 1.25 : 1);
      const f = base * (0.85 + Math.random() * 0.35);
      tone(f, { type: "triangle", peak: 0.06, a: 0.006, dec: 0.07, slide: 0.92 + Math.random() * 0.2 });
      tone(f * 2, { type: "sine", peak: 0.015, a: 0.004, dec: 0.05 });
    },
    bark() { tone(420, { type: "square", peak: 0.035, dec: 0.09, slide: 0.6 }); burst(900, { q: 2, peak: 0.04, dec: 0.06 }); },
    meow() { tone(700, { type: "triangle", peak: 0.05, a: 0.04, dec: 0.3, slide: 0.7 }); },
    pop() { tone(320, { peak: 0.1, dec: 0.16, slide: 2.4 }); burst(3000, { q: 3, peak: 0.03, dec: 0.03 }); },
    tick() { burst(4200, { q: 4, peak: 0.04, dec: 0.025 }); },
    paper() { burst(1600, { q: 0.6, peak: 0.06, a: 0.05, dec: 0.25 }); burst(500, { q: 0.7, peak: 0.04, a: 0.03, dec: 0.2, when: 0.05 }); },
    chime() { [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, { type: "triangle", peak: 0.07, dec: 0.6, when: i * 0.09 })); },
    door() { tone(140, { type: "triangle", peak: 0.08, dec: 0.25, slide: 0.8 }); burst(300, { q: 1, peak: 0.05, dec: 0.15 }); },
    whoosh() { burst(800, { q: 0.5, peak: 0.05, a: 0.12, dec: 0.3 }); },
    tune(notes, gap = 0.32) {
      notes.forEach((n, i) => {
        if (!n) return;
        const f = 440 * Math.pow(2, (n - 69) / 12);
        tone(f, { type: "triangle", peak: 0.06, a: 0.004, dec: 0.9, when: i * gap });
        tone(f * 2, { type: "sine", peak: 0.02, a: 0.004, dec: 0.5, when: i * gap });
      });
    },

    // pencil on paper: call every frame while drawing with the pen speed (0 when lifted)
    scratch(speed) {
      if (!ac || !scratch) return;
      const v = muted ? 0 : Math.min(0.09, speed * 0.0016);
      scratch.g.gain.setTargetAtTime(v, now(), 0.02);
      scratch.f.frequency.setTargetAtTime(2600 + Math.min(2000, speed * 20), now(), 0.05);
    },

    // called every frame with the state of the world
    ambient({ day = 0, night = 0, rain: r = 0, inside = false, quiet = false }) {
      if (!ac) return;
      const t = now();
      ambFilter.frequency.setTargetAtTime(inside ? 700 : 12000, t, 0.3);
      wind.g.gain.setTargetAtTime(quiet ? 0 : 0.035 + r * 0.02, t, 0.5);
      rain.g.gain.setTargetAtTime(quiet ? 0 : r * 0.09, t, 0.6);
      if (!ok() || quiet) return;
      if (day > 0.5 && r < 0.3 && t > nextBird) {
        nextBird = t + 2 + Math.random() * 6;
        const base = 2400 + Math.random() * 1400, n = 2 + Math.floor(Math.random() * 4);
        for (let i = 0; i < n; i++) tone(base * (0.9 + Math.random() * 0.25), { peak: 0.018, a: 0.01, dec: 0.07, slide: 1.3, when: i * 0.11, dest: amb });
      }
      if (night > 0.5 && t > nextCricket) {
        nextCricket = t + 0.9 + Math.random() * 1.8;
        for (let i = 0; i < 3; i++) tone(4600, { type: "square", peak: 0.006, a: 0.004, dec: 0.03, when: i * 0.06, dest: amb });
      }
    },
  };
})();
