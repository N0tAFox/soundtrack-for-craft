// The ambience bed under the music (1.1.0+; balanced in 1.2.0): wind, rain, a fire, a crowd... looping recordings
// mixed in the page with Web Audio, two or three at once, soft and always below the music.
//
// Not YouTube. These are the extension's own public-domain recordings (ambience/, listed in ambience/index.json, with
// their sources in ambience/CREDITS.md), so the one-auto-playing-player rule and the display rules that bind the
// YouTube player do not reach them. The tab that plays the music is the one that plays the ambience: the background
// sends layers to that tab only.
//
// What keeps it an undercoat and not the show:
// - Every recording is brought to one loudness. The numbers are measured when a recording is installed (broadcast
//   loudness, LUFS: the unit YouTube levels its music by) and shipped in index.json; a file with no number is measured
//   here, more roughly.
// - Inside a recording a gentle leveller holds back swells and a limiter holds back pops, so nothing steps forward.
// - Two or three layers together are as loud as one.
// - Under music the whole bed is at least MARGIN_LU below what that music is taken to be at the listener's own music
//   volume. A cross-origin player cannot be measured, so the music's loudness is an estimate by its size: a big piece
//   is near YouTube's own level, a quiet one well under it, an unknown song counts as quiet.
//
// A file that is missing is simply not played: a build with no recordings yet is silent here and breaks nothing.
//
// 1.3.0: the listener's own sounds. A recording added on the extension's "Your own sounds" page is kept in the
// extension's local storage (ownSounds lists them; ownSound:<name> holds each file as base64) and measured there with
// analyse() below, the same code the installer uses for the bundled ones. One with a built-in name replaces that sound;
// a new name is a sound a world can ask for. Nothing about them leaves the browser.
/* global api */
const WocsAmbience = (() => {
  const FADE_S = 2.5;            // a layer fades in and out over this long
  const THUNDER_GAP_S = [28, 75];
  const RATE = 32000;            // 16 kHz of bandwidth is plenty for wind and rain, and a third less memory
  const MAX_LOOP_S = 75;         // the longest loop kept in memory
  const CROSSFADE_S = 3;         // how much of a loop's end is folded into its start
  const MAX_CACHED = 4;          // prepared loops kept around; the rest are decoded again when asked for

  const TARGET_LUFS = -24;       // every loop, at full slider, with no music playing
  const MUSIC_LUFS = { Score: -14, Spotlight: -17, Underscore: -22 };   // what the music is taken to be, by its size
  const MARGIN_LU = 10;          // at full slider the bed is this far under the music; at the default about 15
  const DUCK = 0.5;              // ...and under music it is never more than half as loud as it is alone

  const TARGET_RMS_DB = -26;     // the rough stand-in for TARGET_LUFS when a file carries no measured number
  const PEAK_LIMIT = 0.7;
  const MAX_GAIN = 8;            // never lift a very quiet recording by more than 18 dB: its hiss would come with it
  const LEVEL_STRENGTH = 0.6;    // how much of a swell the leveller takes back...
  const LEVEL_MAX_DB = 10;       // ...and at most this much, up or down
  const CREST_DB = 17;           // pops are held to this far above a loop's own loudness

  // Taste trims against the common loudness: voices and shrill sounds sit back, broad textures sit forward. Fire and
  // water are 6 dB under where they were: the owner heard them too loud (2026-11-27).
  const LEVEL = { wind: 0.9, rain: 0.9, storm: 1, birds: 0.7, insects: 0.65, fire: 0.42, crowd: 0.6, street: 0.8, hall: 0.65, water: 0.38, sea: 0.9, forest: 0.85, room: 0.6, thunder: 0.9 };
  const SUDDEN = new Set(['thunder']);   // one-shots the "No sudden sounds" switch keeps out

  // The listener's own sounds (1.3.0).
  const NAME = /^[a-z]{2,12}$/;  // the names a world's cue link can carry
  const OWN_LIST = 'ownSounds';
  const OWN_KEY = 'ownSound:';
  const OWN_LEVEL = 0.7;         // the taste trim for a new name: sits back a little, like most of the built-ins
  const NUDGE_DB = [-12, 6];     // how far the listener may move one of their own sounds from where it was measured

  let ctx = null;
  let master = null;
  let files = null;              // layer -> { file, gain, from, to } (ambience/index.json) or an own sound; {} when none
  const decoded = new Map();     // layer -> { src, p: Promise<{ buffer, gain } | null> }
  const cacheOrder = [];
  const live = new Map();        // layer -> { source, gain, level }
  let wanted = [];
  let slider = 0.4;              // where the owner listened and found it right (2026-11-27)
  let noSudden = false;
  let playing = false;
  let preview = false;           // the popup's "Try a sound"
  let musicOn = false;
  let musicVolume = 0.55;
  let musicSize = null;
  let wantThunder = false;
  let stormBefore = false;
  let thunderTimer = null;
  let lastError = null;
  let lastArgs = null;           // the last render's arguments: an own sound added or changed renders again with them
  const prepared = {};           // layer -> { gain, seconds } for the diagnostics

  const clamp01 = (x) => Math.max(0, Math.min(1, Number(x) || 0));
  const toGain = (db) => Math.pow(10, db / 20);
  const nudgeOf = (x) => Math.max(NUDGE_DB[0], Math.min(NUDGE_DB[1], Math.round(Number(x) || 0)));
  const srcOf = (entry) => entry.src || entry.file;

  // ---- pure arithmetic (tested without a browser)

  // Gated RMS in dB: 400 ms blocks, quiet blocks (below -60 dB, or more than 10 dB under the mean) left out, so a
  // recording with a pause in it is not called quiet. A rough loudness; the measured LUFS in index.json is the real one.
  // `usual` is the level the samples stay under 99.9% of the time: a few loud pops must not hold a whole fire down.
  function measure(buffer) {
    const block = Math.max(1, Math.round(buffer.sampleRate * 0.4));
    const chans = [];
    for (let c = 0; c < buffer.numberOfChannels; c++) chans.push(buffer.getChannelData(c));
    let peak = 0;
    const bins = new Uint32Array(1001);            // a histogram of |sample|, in thousandths
    let counted = 0;
    const blocks = [];
    for (let at = 0; at < buffer.length; at += block) {
      let sum = 0, n = 0;
      const end = Math.min(buffer.length, at + block);
      for (const data of chans) {
        for (let i = at; i < end; i += 4) {           // every fourth sample: plenty for a level, a quarter of the work
          const v = data[i];
          const a = v < 0 ? -v : v;
          if (a > peak) peak = a;
          bins[Math.min(1000, (a * 1000) | 0)] += 1;
          counted += 1;
          sum += v * v;
          n += 1;
        }
      }
      if (n) blocks.push(sum / n);
    }
    const audible = blocks.filter((p) => p > 1e-6);
    let over = counted * 0.001;                     // the loudest one sample in a thousand
    let usual = peak;
    for (let k = 1000; k >= 0; k--) { over -= bins[k]; if (over <= 0) { usual = Math.max(0.001, (k + 1) / 1000); break; } }
    if (!audible.length) return { db: -90, peak, usual };
    const mean = audible.reduce((a, b) => a + b, 0) / audible.length;
    const gated = audible.filter((p) => p >= mean * 0.1);
    const ms = gated.reduce((a, b) => a + b, 0) / gated.length;
    return { db: 10 * Math.log10(ms), peak, usual };
  }

  // The gain for a recording that carries no measured number: to the target loudness, its everyday peaks under the limit.
  function normGain(db, usual) {
    if (db <= -89 || !(usual > 0)) return 0;
    return Math.min(toGain(TARGET_RMS_DB - db), PEAK_LIMIT / usual, MAX_GAIN);
  }

  // How loud the whole bed plays. With no music: the slider. Under music: at least MARGIN_LU below what the music is
  // taken to be at the listener's own music volume, times the slider, and never over half of what it is alone. Music
  // turned right down to zero is no music.
  function masterGain(sliderValue, underMusic, musicVol, size) {
    const s = clamp01(sliderValue);
    const v = clamp01(musicVol);
    if (!underMusic || v === 0) return s;
    const room = toGain((MUSIC_LUFS[size] ?? MUSIC_LUFS.Underscore) - MARGIN_LU - TARGET_LUFS);
    return s * Math.min(DUCK, v * room);
  }

  // Two or three layers together are about as loud as one.
  function layerShare(n) {
    return n > 1 ? 1 / Math.sqrt(n) : 1;
  }

  // Where a recording really begins and ends: many fade in and out, and looping the fades would leave a hole in the
  // bed. Windows of 100 ms; everything more than 14 dB under the recording's loudness at an end is trimmed, at most a
  // fifth of it at either end.
  function trimmed(buffer, db) {
    const rate = buffer.sampleRate;
    const win = Math.max(1, Math.round(rate * 0.1));
    const total = Math.floor(buffer.length / win);
    const data = buffer.getChannelData(0);
    const floor = toGain(db - 14);
    const level = (k) => { let sum = 0; for (let i = k * win; i < (k + 1) * win; i += 4) sum += data[i] * data[i]; return Math.sqrt(sum / (win / 4)); };
    let a = 0;
    while (a < total && level(a) < floor && (a + 1) * win <= buffer.length * 0.2) a += 1;
    let b = total - 1;
    while (b > a && level(b) < floor && (total - b) * win <= buffer.length * 0.2) b -= 1;
    return { from: a * win, to: Math.min(buffer.length, (b + 1) * win) };
  }

  // The slow gain, one number per quarter second: passages louder than the recording's own loudness are held back,
  // quieter ones brought up. Averaged over three seconds so it never pumps; the ends wrap, because the loop does.
  function levelGains(parts, rate, refDb) {
    const hop = Math.max(1, Math.round(rate * 0.25));
    const n = Math.max(1, Math.ceil(parts[0].length / hop));
    const lv = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      let sum = 0, m = 0;
      const end = Math.min(parts[0].length, (k + 1) * hop);
      for (const d of parts) for (let i = k * hop; i < end; i += 4) { sum += d[i] * d[i]; m += 1; }
      lv[k] = Math.max(-80, 10 * Math.log10(sum / Math.max(1, m) + 1e-12));
    }
    const out = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      let sum = 0;
      for (let j = -6; j <= 6; j++) sum += lv[(k + j + n * 8) % n];
      const gain = LEVEL_STRENGTH * (refDb - sum / 13);
      out[k] = Math.max(-LEVEL_MAX_DB, Math.min(LEVEL_MAX_DB, gain));
    }
    return { hop, db: out };
  }

  // Fold the last seconds into the first, so the loop has no seam (equal power: the bed does not dip there).
  function foldParts(parts, rate, seconds) {
    const total = parts[0].length;
    const x = Math.min(Math.round(rate * seconds), Math.floor(total / 4));
    const length = total - x;
    return parts.map((src) => {
      const dst = new Float32Array(length);
      dst.set(src.subarray(0, length));
      for (let i = 0; i < x; i++) {
        const w = i / x;
        dst[i] = src[i] * Math.sin(w * Math.PI / 2) + src[length + i] * Math.cos(w * Math.PI / 2);
      }
      return dst;
    });
  }

  // The part of a recording that is used, levelled, its pops held back, and folded into a loop. `opts.from` / `opts.to`
  // in seconds (from index.json); without them the silent ends are found here. `opts.loop: false` is a one-shot: the
  // same care, short fades at its ends instead of a fold.
  function prepare(buffer, opts = {}) {
    const rate = buffer.sampleRate;
    let from, to;
    if (typeof opts.from === 'number' && typeof opts.to === 'number' && opts.to > opts.from) {
      from = Math.max(0, Math.min(buffer.length - 1, Math.round(opts.from * rate)));
      to = Math.max(from + 1, Math.min(buffer.length, Math.round(opts.to * rate)));
    } else ({ from, to } = trimmed(buffer, measure(buffer).db));
    to = Math.min(to, from + Math.round((MAX_LOOP_S + CROSSFADE_S) * rate));
    const parts = [];
    for (let c = 0; c < buffer.numberOfChannels; c++) parts.push(buffer.getChannelData(c).slice(from, to));
    const asBuffer = () => ({ numberOfChannels: parts.length, sampleRate: rate, length: parts[0].length, getChannelData: (c) => parts[c] });
    const ref = measure(asBuffer()).db;
    const slow = opts.loop === false ? null : levelGains(parts, rate, ref);
    const slowAt = (i) => {
      if (!slow) return 1;
      const p = i / slow.hop - 0.5;
      const k = Math.max(0, Math.min(slow.db.length - 1, Math.floor(p)));
      const j = Math.min(slow.db.length - 1, k + 1);
      const w = Math.max(0, Math.min(1, p - k));
      return toGain(slow.db[k] * (1 - w) + slow.db[j] * w);
    };
    // Fast: 4 ms steps. Where a step's peak is over the ceiling, it and its neighbours come down to it.
    const step = Math.max(1, Math.round(rate * 0.004));
    const steps = Math.ceil(parts[0].length / step) + 1;
    const ceiling = toGain(ref + CREST_DB);
    const need = new Float32Array(steps).fill(1);
    for (let k = 0; k < steps; k++) {
      let pk = 0;
      const end = Math.min(parts[0].length, (k + 1) * step);
      for (const d of parts) for (let i = k * step; i < end; i++) { const a = d[i] < 0 ? -d[i] : d[i]; if (a > pk) pk = a; }
      pk *= slowAt(k * step);
      if (pk > ceiling) need[k] = ceiling / pk;
    }
    // A step's gain at its own start: the least of the steps that touch that instant, so the ramp is already down.
    const edge = (k) => Math.min(need[Math.max(0, k - 1)] ?? 1, need[Math.min(steps - 1, k)] ?? 1);
    for (const d of parts) {
      for (let k = 0; k < steps; k++) {
        const a = k * step;
        const b = Math.min(d.length, a + step);
        if (a >= d.length) break;
        const g0 = slowAt(a) * edge(k);
        const g1 = slowAt(a + step) * edge(k + 1);
        const d1 = (g1 - g0) / step;
        for (let i = a; i < b; i++) d[i] *= g0 + d1 * (i - a);
      }
    }
    if (opts.loop === false) {
      const inN = Math.min(parts[0].length >> 2, Math.round(rate * 0.02));
      const outN = Math.min(parts[0].length >> 2, Math.round(rate * 0.8));
      for (const d of parts) {
        for (let i = 0; i < inN; i++) d[i] *= i / inN;
        for (let i = 0; i < outN; i++) d[d.length - 1 - i] *= i / outN;
      }
      return { channels: parts, length: parts[0].length, rate };
    }
    const channels = foldParts(parts, rate, CROSSFADE_S);
    return { channels, length: channels[0].length, rate };
  }

  // ---- measuring a recording (1.3.0: here, so the "Your own sounds" page and the installer measure the same way)

  // ITU-R BS.1770 K-weighting at any sample rate: the two filters, their coefficients worked out for the rate.
  function kWeight(x, rate) {
    const f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196;
    let K = Math.tan(Math.PI * f0 / rate);
    const Vh = Math.pow(10, G / 20), Vb = Math.pow(Vh, 0.4996667741545416);
    let a0 = 1 + K / Q + K * K;
    const p = { b0: (Vh + Vb * K / Q + K * K) / a0, b1: 2 * (K * K - Vh) / a0, b2: (Vh - Vb * K / Q + K * K) / a0, a1: 2 * (K * K - 1) / a0, a2: (1 - K / Q + K * K) / a0 };
    const f1 = 38.13547087602444, Q1 = 0.5003270373238773;
    K = Math.tan(Math.PI * f1 / rate);
    a0 = 1 + K / Q1 + K * K;
    const r = { b0: 1, b1: -2, b2: 1, a1: 2 * (K * K - 1) / a0, a2: (1 - K / Q1 + K * K) / a0 };
    const out = new Float64Array(x.length);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0, u1 = 0, u2 = 0, v1 = 0, v2 = 0;
    for (let i = 0; i < x.length; i++) {
      const a = x[i];
      const y = p.b0 * a + p.b1 * x1 + p.b2 * x2 - p.a1 * y1 - p.a2 * y2;
      x2 = x1; x1 = a; y2 = y1; y1 = y;
      const z = r.b0 * y + r.b1 * u1 + r.b2 * u2 - r.a1 * v1 - r.a2 * v2;
      u2 = u1; u1 = y; v2 = v1; v1 = z;
      out[i] = z;
    }
    return out;
  }

  // Loudness in LUFS, the unit YouTube levels its music by: integrated and gated (400 ms blocks every 100 ms), with the
  // loudest, the quietest and the 5th and 95th percentile block. A mono recording plays on both speakers.
  function loudness(channels, rate) {
    const w = channels.map((c) => kWeight(c, rate));
    const block = Math.round(rate * 0.4), hop = Math.round(rate * 0.1);
    const z = [];
    for (let at = 0; at + block <= w[0].length; at += hop) {
      let sum = 0;
      for (const c of w) { let s = 0; for (let i = at; i < at + block; i++) s += c[i] * c[i]; sum += s / block; }
      if (w.length === 1) sum *= 2;
      z.push(sum);
    }
    const L = (ms) => -0.691 + 10 * Math.log10(ms + 1e-12);
    const abs = z.filter((v) => L(v) > -70);
    if (!abs.length) return { lufs: -90, max: -90, min: -90, p5: -90, p95: -90, series: [] };
    const rel = L(abs.reduce((a, b) => a + b, 0) / abs.length) - 10;
    const kept = abs.filter((v) => L(v) > rel);
    const all = z.map(L);
    const sorted = [...all].sort((a, b) => a - b);
    return { lufs: L(kept.reduce((a, b) => a + b, 0) / kept.length), max: sorted[sorted.length - 1], min: sorted[0], p5: sorted[Math.floor(sorted.length * 0.05)], p95: sorted[Math.floor(sorted.length * 0.95)], series: all };
  }

  // Which `seconds` of a long recording (between samples from and to) are the most even: the lowest spread of one-second
  // levels, a single big jump counting extra.
  function evenPart(buffer, from, to, seconds) {
    const rate = buffer.sampleRate;
    const d = buffer.getChannelData(0);
    const secs = [];
    for (let k = Math.ceil(from / rate); (k + 1) * rate <= to; k++) { let s = 0; for (let i = k * rate; i < (k + 1) * rate; i += 4) s += d[i] * d[i]; secs.push({ k, db: 10 * Math.log10(s / (rate / 4) + 1e-12) }); }
    let best = null;
    for (let a = 0; a + seconds <= secs.length; a++) {
      const part = secs.slice(a, a + seconds).map((s) => s.db);
      const mean = part.reduce((x, y) => x + y, 0) / part.length;
      const dev = Math.sqrt(part.reduce((x, y) => x + (y - mean) * (y - mean), 0) / part.length) + 0.15 * Math.max(...part.map((v) => Math.abs(v - mean)));
      if (!best || dev < best.dev) best = { from: secs[a].k, to: secs[a].k + seconds, dev };
    }
    return best;
  }

  // What gets written down for a recording when it is installed or added: the part that is used (seconds) and the gain
  // that brings it to the common loudness once prepared. A loop: its integrated loudness to TARGET_LUFS. A one-shot
  // (thunder): its loudest moment 4 LU over that, a rumble and no more. `opts.part` [from, to] picks the part by hand.
  // The buffer should be decoded at RATE, as the player decodes it.
  function analyse(raw, opts = {}) {
    const rate = raw.sampleRate;
    const shot = !!opts.oneShot;
    const t = trimmed(raw, measure(raw).db);
    let from = t.from / rate, to = t.to / rate;
    const want = MAX_LOOP_S + CROSSFADE_S;
    if (Array.isArray(opts.part)) [from, to] = opts.part;
    else if (!shot && to - from > want) { const e = evenPart(raw, t.from, t.to, want); if (e) ({ from, to } = e); }
    const made = prepare(raw, { from, to, loop: !shot });
    const after = loudness(made.channels, rate);
    const gain = Math.min(MAX_GAIN, toGain(shot ? TARGET_LUFS + 4 - after.max : TARGET_LUFS - after.lufs));
    return {
      from: Number(from.toFixed(2)),
      to: Number(to.toFixed(2)),
      gain: Number(gain.toFixed(3)),
      lufs: Number(after.lufs.toFixed(1)),
      seconds: Number((made.length / rate).toFixed(1)),
      made,
      after
    };
  }

  // ---- the player

  function entryOf(value) {
    if (typeof value === 'string') return { file: value };
    return value && typeof value === 'object' && typeof value.file === 'string' ? value : null;
  }

  // The built-in recordings, then the listener's own on top: an own sound with a built-in name replaces it. A built-in
  // that is another one's recording put to another use (the storm is the rain, with thunder: "same": "rain") follows
  // that one when the listener replaces it.
  let builtInFiles = null;       // Promise of the package's own list, read once
  let indexGen = 0;              // moves on every change to the own list, so a read that raced a change is read again

  function readBuiltIn() {
    if (!builtInFiles) {
      builtInFiles = (async () => {
        const out = {};
        try {
          const res = await fetch(api.runtime.getURL('ambience/index.json'));
          const index = res.ok ? await res.json() : {};
          for (const [layer, value] of Object.entries((index && index.files) || {})) {
            const entry = entryOf(value);
            if (entry) out[layer] = entry;
          }
        } catch { /* no recordings in this build */ }
        return out;
      })();
    }
    return builtInFiles;
  }

  async function loadIndex() {
    while (!files) {
      const gen = indexGen;
      const builtIn = await readBuiltIn();
      const own = await ownList();
      const out = { ...builtIn };
      for (const s of own) {
        out[s.name] = { own: true, key: OWN_KEY + s.name, src: 'own:' + s.name + ':' + (Number(s.added) || 0), gain: s.gain, from: s.from, to: s.to, nudge: nudgeOf(s.nudge) };
      }
      for (const [layer, entry] of Object.entries(builtIn)) {
        if (entry.same && out[layer] === entry && out[entry.same] && out[entry.same].own) out[layer] = { ...out[entry.same] };
      }
      if (gen === indexGen) files = out;
    }
    return files;
  }

  async function ownList() {
    try {
      if (typeof api === 'undefined' || !api.storage || !api.storage.local) return [];
      const got = await api.storage.local.get(OWN_LIST);
      const list = got && got[OWN_LIST];
      return Array.isArray(list) ? list.filter((s) => s && typeof s === 'object' && NAME.test(s.name)) : [];
    } catch { return []; }
  }

  function fromBase64(text) {
    if (typeof text !== 'string' || !text) return null;
    const bin = atob(text);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out.buffer;
  }

  // The file itself: a bundled one from the package, an own one from storage.
  function bytesOf(entry) {
    if (entry.own) return api.storage.local.get(entry.key).then((got) => fromBase64(got && got[entry.key]));
    return fetch(api.runtime.getURL(entry.file)).then((res) => (res.ok ? res.arrayBuffer() : null));
  }

  // How loud a layer plays inside the bed: its taste trim, its measured gain, and the listener's nudge for an own sound.
  function levelOf(layer, entry, gain) {
    return (LEVEL[layer] ?? OWN_LEVEL) * gain * toGain(entry && entry.own ? nudgeOf(entry.nudge) : 0);
  }

  // The last thing before the speakers: the identity up to 0.7, rounded off above it. (Not a compressor node: that one
  // adds 4 dB of make-up gain to everything, which is the one thing a bed must not get.)
  function softClip() {
    const n = 2049;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      const a = Math.abs(x);
      curve[i] = Math.sign(x) * (a <= 0.7 ? a : 0.7 + 0.25 * Math.tanh((a - 0.7) / 0.25));
    }
    return curve;
  }

  function context() {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try { ctx = new AC({ sampleRate: RATE }); } catch { ctx = new AC(); }
    master = ctx.createGain();
    master.gain.value = 0;
    const shaper = ctx.createWaveShaper();
    shaper.curve = softClip();
    master.connect(shaper);
    shaper.connect(ctx.destination);
    // A context made before the page has had a click or a key starts suspended. The first one wakes it.
    const wake = () => { if (ctx && ctx.state === 'suspended' && playing) ctx.resume().catch(() => {}); };
    document.addEventListener('pointerdown', wake, true);
    document.addEventListener('keydown', wake, true);
    return ctx;
  }

  function decode(layer) {
    const entry = files && files[layer];
    const src = entry ? srcOf(entry) : null;
    const have = decoded.get(layer);
    if (have && have.src === src) return have.p;
    const p = !entry ? Promise.resolve(null) : bytesOf(entry)
      .then((data) => (data ? new Promise((resolve) => ctx.decodeAudioData(data, resolve, () => resolve(null))) : null))
      .then((raw) => {
        if (!raw) return null;
        const made = prepare(raw, { from: entry.from, to: entry.to, loop: !SUDDEN.has(layer) });
        const buffer = ctx.createBuffer(made.channels.length, made.length, made.rate);
        made.channels.forEach((d, c) => buffer.copyToChannel(d, c));
        let gain = Number(entry.gain);
        if (!(gain > 0)) { const m = measure(buffer); gain = normGain(m.db, m.usual); }
        gain = Math.min(gain, MAX_GAIN);
        prepared[layer] = { gain: Number(gain.toFixed(2)), seconds: Number((made.length / made.rate).toFixed(1)), ...(entry.own ? { own: true } : {}) };
        return { buffer, gain };
      })
      .catch((e) => { lastError = String(e && e.message || e); return null; });
    decoded.set(layer, { src, p });
    const at = cacheOrder.indexOf(layer);
    if (at >= 0) cacheOrder.splice(at, 1);
    cacheOrder.push(layer);
    while (cacheOrder.length > MAX_CACHED) {
      const idx = cacheOrder.findIndex((l) => l !== layer && !wanted.includes(l) && !live.has(l));
      if (idx < 0) break;
      decoded.delete(cacheOrder.splice(idx, 1)[0]);
    }
    return p;
  }

  function ramp(param, to, seconds) {
    const now = ctx.currentTime;
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    param.linearRampToValueAtTime(to, now + seconds);
  }

  function rampMaster() {
    if (ctx) ramp(master.gain, playing ? masterGain(slider, musicOn, musicVolume, musicSize) : 0, 1.2);
  }

  function rampLayers() {
    const share = layerShare(wanted.length);
    for (const node of live.values()) {
      const to = node.level * share;
      if (Math.abs(to - node.target) > 1e-4) { node.target = to; ramp(node.gain.gain, to, FADE_S); }
    }
  }

  async function start(layer) {
    const asked = files && files[layer];
    if (!asked) return;
    const d = await decode(layer);
    // The list may have been read again while this decoded (an own sound added or changed): play what is there now.
    const entry = files && files[layer];
    if (!d || !entry || srcOf(entry) !== srcOf(asked) || !wanted.includes(layer) || live.has(layer)) return;
    const source = ctx.createBufferSource();
    source.buffer = d.buffer;
    source.loop = true;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    source.connect(gain);
    gain.connect(master);
    // Begin somewhere in the loop, so two visits to the same street never sound identical.
    source.start(0, Math.random() * Math.max(0, d.buffer.duration - 1));
    const level = levelOf(layer, entry, d.gain);
    const node = { source, gain, level, base: d.gain, src: srcOf(entry), target: level * layerShare(wanted.length) };
    ramp(gain.gain, node.target, FADE_S);
    live.set(layer, node);
  }

  function stop(layer) {
    const node = live.get(layer);
    if (!node) return;
    live.delete(layer);
    ramp(node.gain.gain, 0, FADE_S);
    try { node.source.stop(ctx.currentTime + FADE_S + 0.05); } catch { /* already stopped */ }
  }

  // Thunder is a one-shot now and then under a storm (or when the GM names it), never a loop.
  function thunderWanted() {
    return (wanted.includes('storm') || wantThunder) && !noSudden && playing && !!files && !!files.thunder;
  }

  async function crack() {
    const d = await decode('thunder');
    if (!d || !thunderWanted() || !ctx || ctx.state !== 'running') return;
    const source = ctx.createBufferSource();
    source.buffer = d.buffer;
    const gain = ctx.createGain();
    gain.gain.value = levelOf('thunder', files.thunder, d.gain) * (0.6 + Math.random() * 0.4);
    source.connect(gain);
    gain.connect(master);
    source.start();
  }

  function scheduleThunder(firstIn) {
    clearTimeout(thunderTimer);
    thunderTimer = null;
    if (!thunderWanted()) return;
    const [lo, hi] = THUNDER_GAP_S;
    const wait = typeof firstIn === 'number' ? firstIn : lo + Math.random() * (hi - lo);
    thunderTimer = setTimeout(() => {
      thunderTimer = null;
      crack().finally(() => scheduleThunder());
    }, wait * 1000);
  }

  // Called with every render: { layers, volume (0-100), noSudden, playing, preview }, whether music is playing, how loud
  // the listener has it (0-100), and how big the playing track is (Score, Spotlight, Underscore, or unknown).
  async function render(spec, musicPlaying, musicVolumePercent, trackSize) {
    lastArgs = [spec, musicPlaying, musicVolumePercent, trackSize];
    const s = spec || {};
    const layers = Array.isArray(s.layers) ? s.layers.filter((l) => typeof l === 'string') : [];
    slider = clamp01(Number(s.volume ?? 40) / 100);
    noSudden = !!s.noSudden;
    playing = !!s.playing && layers.length > 0;
    musicOn = !!musicPlaying;
    musicSize = MUSIC_LUFS[trackSize] !== undefined ? trackSize : null;
    if (typeof musicVolumePercent === 'number') musicVolume = clamp01(musicVolumePercent / 100);
    const thunderBefore = wantThunder;
    wantThunder = layers.includes('thunder');
    preview = !!s.preview;
    wanted = layers.filter((l) => !SUDDEN.has(l));

    if (!playing && !ctx) return;                 // nothing to play and nothing playing: build nothing
    await loadIndex();
    // "No sudden sounds": the storm recording has thunder in it, so rain stands in for it (or nothing, with no rain).
    if (noSudden && wanted.includes('storm')) {
      wanted = wanted.map((l) => (l === 'storm' ? 'rain' : l)).filter((l, i, all) => all.indexOf(l) === i && (l !== 'rain' || !!files.rain));
    }
    wanted = wanted.filter((l) => !!files[l]);    // a layer with no recording must not count toward the share
    // The storm is the rain recording with thunder: asked for both, the rain plays once, as the storm.
    if (wanted.includes('storm') && wanted.includes('rain') && srcOf(files.storm) === srcOf(files.rain)) wanted = wanted.filter((l) => l !== 'rain');
    if (!context()) return;
    if (playing && ctx.state === 'suspended') ctx.resume().catch(() => {});

    // A layer no longer wanted fades out; one whose recording was replaced (an own sound) fades out and starts again with
    // the new one; one the listener only nudged moves to its new level.
    for (const [layer, node] of [...live]) {
      const entry = files[layer];
      if (!wanted.includes(layer) || !entry || srcOf(entry) !== node.src) stop(layer);
      else node.level = levelOf(layer, entry, node.base);
    }
    for (const layer of wanted) if (!live.has(layer)) start(layer);
    rampLayers();
    rampMaster();
    // Tried in the popup, thunder is heard at once and a storm's first roll comes within seconds; in the game it comes
    // when it comes.
    const stormy = wanted.includes('storm');
    const firstRoll = !preview ? undefined : wantThunder && !thunderBefore ? 0.2 : stormy && !stormBefore ? 5 : undefined;
    if (thunderTimer === null || !thunderWanted() || firstRoll !== undefined) scheduleThunder(firstRoll);
    stormBefore = stormy;

    if (!playing && ctx.state === 'running') {
      // Let the fade finish, then stop the clock: a silent context still costs CPU.
      setTimeout(() => { if (!playing && ctx && ctx.state === 'running') ctx.suspend().catch(() => {}); }, 1500);
    }
  }

  // An own sound added, nudged, replaced or removed anywhere (the "Your own sounds" page) is heard at once: the list is
  // read again and the last render repeated. Only the list's key matters; the files ride along with it.
  try {
    if (typeof api !== 'undefined' && api.storage && api.storage.onChanged) {
      api.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local' || !changes || !(OWN_LIST in changes)) return;
        indexGen += 1;
        files = null;
        if (lastArgs) render(...lastArgs);
      });
    }
  } catch { /* no storage events here */ }

  function snapshot() {
    return {
      available: files ? Object.keys(files) : null,
      own: files ? Object.keys(files).filter((l) => files[l].own) : null,
      wanted: [...wanted],
      live: [...live.keys()],
      playing,
      preview,
      musicOn,
      musicSize,
      volume: Math.round(slider * 100),
      masterGain: ctx ? Number(masterGain(slider, musicOn, musicVolume, musicSize).toFixed(3)) : null,
      prepared: { ...prepared },
      context: ctx ? ctx.state : 'none',
      lastError
    };
  }

  return {
    render,
    snapshot,
    math: { measure, normGain, masterGain, layerShare, trimmed, levelGains, foldParts, prepare, softClip, kWeight, loudness, evenPart, analyse, TARGET_LUFS, TARGET_RMS_DB, MUSIC_LUFS, MARGIN_LU, PEAK_LIMIT, MAX_GAIN, MAX_LOOP_S, CROSSFADE_S, CREST_DB, LEVEL, RATE, OWN_LEVEL, NUDGE_DB, NAME }
  };
})();
