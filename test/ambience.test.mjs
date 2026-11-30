#!/usr/bin/env node
// Is the ambience really an undercoat? The arithmetic of src/ambience.js, with no browser: every recording is brought
// to one loudness and evened out, the bed under music is always well below the music at any volume, two or three layers
// are as loud as one, and loops have no seam. Then the player itself, on a fake audio engine.
//
//   node test/ambience.test.mjs

import { readFileSync, existsSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, '..', 'src');

function load(extra = {}) {
  const ctx = { window: {}, document: { addEventListener() {} }, api: { runtime: { getURL: (p) => p } }, Math, Number, Map, Set, Float32Array, Uint32Array, Promise, Array, Object, String, setTimeout, clearTimeout, fetch: async () => { throw new Error('offline'); }, ...extra };
  createContext(ctx);
  runInContext(readFileSync(join(SRC, 'ambience.js'), 'utf8') + '\n;globalThis.__a = WocsAmbience;', ctx);
  return ctx.__a;
}
const A = load();
const { math } = A;

let pass = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`  ok    ${name}`); return; }
  failures.push(name);
  console.log(`  FAIL  ${name}${detail !== undefined ? `\n          ${JSON.stringify(detail)}` : ''}`);
}
function buffer(fn, seconds = 4, rate = 8000, channels = 1) {
  const length = Math.round(seconds * rate);
  const chans = Array.from({ length: channels }, () => {
    const d = new Float32Array(length);
    for (let i = 0; i < length; i++) d[i] = fn(i / rate, i);
    return d;
  });
  return { numberOfChannels: channels, sampleRate: rate, length, getChannelData: (c) => chans[c] };
}
const db = (x) => 20 * Math.log10(x);
const tone = (amp, f = 220) => (t) => amp * Math.sin(2 * Math.PI * f * t);
const asBuffer = (made) => ({ numberOfChannels: made.channels.length, sampleRate: made.rate, length: made.length, getChannelData: (c) => made.channels[c] });
const levelOf = (d, from, to) => { let s = 0; for (let i = from; i < to; i++) s += d[i] * d[i]; return 10 * Math.log10(s / (to - from) + 1e-12); };

console.log('\n1. measuring and evening out loudness');
{
  const loud = math.measure(buffer(tone(0.5)));
  check('a half-scale tone reads about -9 dB', Math.abs(loud.db + 9.03) < 0.3, loud.db);
  check('…and its peak is the peak', Math.abs(loud.peak - 0.5) < 0.01, loud.peak);
  const gap = math.measure(buffer((t) => (t < 2 ? tone(0.5)(t) : 0)));
  check('a recording with a silence in it is not called quiet', Math.abs(gap.db - loud.db) < 0.5, gap.db);
  check('silence is silence', math.measure(buffer(() => 0)).db <= -89);
  const pops = math.measure(buffer((t, i) => (i % 8000 === 0 ? 0.9 : tone(0.02)(t)), 8));
  check('a few pops do not set the everyday level', pops.usual < 0.1 && pops.peak > 0.8, pops);
  const g = math.normGain(loud.db, loud.usual);
  check('a file with no measured number: the gain brings it to the target', Math.abs(loud.db + db(g) - math.TARGET_RMS_DB) < 0.3, db(g));
  check('a very quiet one is never lifted past the cap', math.normGain(-70, 0.001) <= math.MAX_GAIN, math.normGain(-70, 0.001));
}

console.log('\n2. under music the bed always sits below it');
{
  let worst = Infinity, at = null, louderThanAlone = 0;
  for (const size of ['Score', 'Spotlight', 'Underscore']) {
    for (let v = 1; v <= 100; v += 3) {
      for (let s = 1; s <= 100; s += 3) {
        const bed = math.TARGET_LUFS + db(math.masterGain(s / 100, true, v / 100, size));
        const music = math.MUSIC_LUFS[size] + db(v / 100);
        if (music - bed < worst) { worst = music - bed; at = [size, v, s, worst.toFixed(1)]; }
        if (math.masterGain(s / 100, true, v / 100, size) > math.masterGain(s / 100, false, v / 100, size) + 1e-9) louderThanAlone++;
      }
    }
  }
  check('for every size of song, at any music volume and any ambience volume, at least 10 below the music', worst >= 10 - 1e-6, at);
  check('the default ambience volume is 40, where the owner listened', math.masterGain(0.4, false, 0.55, null) === 0.4);
  const atDefault = (size) => math.MUSIC_LUFS[size] + db(0.55) - (math.TARGET_LUFS + db(math.masterGain(0.4, true, 0.55, size)));
  check('at the default volumes, about 18 below', ['Score', 'Spotlight', 'Underscore'].every((z) => atDefault(z) >= 17 && atDefault(z) <= 20), ['Score', 'Spotlight', 'Underscore'].map((z) => [z, atDefault(z).toFixed(1)]));
  check('even a song 8 quieter than its kind stays above the bed at the defaults', atDefault('Underscore') - 8 > 4, atDefault('Underscore'));
  check('a quiet song gets a softer bed than a big one', math.masterGain(0.6, true, 0.55, 'Underscore') < math.masterGain(0.6, true, 0.55, 'Score'));
  check('an unknown song counts as a quiet one', math.masterGain(0.6, true, 0.55, null) === math.masterGain(0.6, true, 0.55, 'Underscore') && math.masterGain(0.6, true, 0.55, 'Loud') === math.masterGain(0.6, true, 0.55, 'Underscore'));
  check('music on never makes the bed louder than it is alone', louderThanAlone === 0, louderThanAlone);
  check('turning the music down turns the bed down with it', math.masterGain(1, true, 0.1, 'Score') < math.masterGain(1, true, 0.5, 'Score'));
  check('music turned right down to nothing is no music', math.masterGain(0.6, true, 0, 'Score') === 0.6);
  check('the ambience slider at zero is silence', math.masterGain(0, true, 0.5, 'Score') === 0 && math.masterGain(0, false, 0.5, 'Score') === 0);
  check('no layer is ever trimmed up past the common loudness', Object.values(math.LEVEL).every((l) => l > 0 && l <= 1), math.LEVEL);
  check('three layers are about as loud as one', Math.abs(10 * Math.log10(3 * math.layerShare(3) ** 2)) < 0.01 && math.layerShare(1) === 1 && math.layerShare(0) === 1);
}

console.log('\n3. inside a recording nothing steps forward');
{
  const swell = buffer((t) => tone(t > 20 && t < 30 ? 0.4 : 0.04)(t), 60);   // a passage 20 dB louder than the rest
  const made = math.prepare(swell, { from: 0, to: 60 });
  const d = made.channels[0];
  const before = levelOf(swell.getChannelData(0), 22 * 8000, 28 * 8000) - levelOf(swell.getChannelData(0), 40 * 8000, 50 * 8000);
  const after = levelOf(d, 22 * 8000, 28 * 8000) - levelOf(d, 40 * 8000, 50 * 8000);
  check('a swell 20 dB over the rest is held back to about half of that', before > 19 && after < 11 && after > 3, [before, after]);
  const steady = math.prepare(buffer(tone(0.1), 60), { from: 0, to: 60 });
  check('a steady recording is left as it is', Math.abs(levelOf(steady.channels[0], 80000, 160000) - levelOf(buffer(tone(0.1), 60).getChannelData(0), 80000, 160000)) < 0.3);
  const fire = buffer((t, i) => (i % 12000 === 6000 ? 0.9 : 0) + tone(0.02)(t), 40);
  const heard = math.measure(asBuffer(math.prepare(fire, { from: 0, to: 40 })));
  check('a pop is held to a little over the loop\'s own loudness', db(heard.peak) - heard.db < math.CREST_DB + 3, [db(heard.peak), heard.db]);
  const long = math.prepare(buffer(tone(0.1), 300, 4000), { from: 0, to: 300 });
  check('a long recording becomes a loop of bearable size', long.length / long.rate <= math.MAX_LOOP_S + 0.01, long.length / long.rate);
  const faded = buffer((t) => tone(0.2)(t) * (t < 4 ? t / 4 : t > 36 ? (40 - t) / 4 : 1) * (t > 38.5 ? 0 : 1), 40);
  const t = math.trimmed(faded, math.measure(faded).db);
  check('silent ends are cut before looping', t.from > 0 && t.to < faded.length, t);
  const shot = math.prepare(buffer(tone(0.5), 10), { from: 0, to: 10, loop: false });
  check('a one-shot keeps its length and starts and ends in silence', shot.length === 80000 && Math.abs(shot.channels[0][0]) < 1e-6 && Math.abs(shot.channels[0][79999]) < 1e-6, shot.length);
}

console.log('\n4. loops without a seam');
{
  const parts = [buffer(tone(0.3, 100), 20).getChannelData(0), buffer(tone(0.3, 100), 20).getChannelData(0)];
  const f = math.foldParts(parts, 8000, 3);
  check('it folds the end into the start (both channels)', f.length === 2 && f[0].length === parts[0].length - 24000, [f[0].length, parts[0].length]);
  check('the first sample continues what the recording was doing', Math.abs(f[0][0] - parts[0][f[0].length]) < 1e-6);
  check('…and the last is the sample right before it', Math.abs(f[0][f[0].length - 1] - parts[0][f[0].length - 1]) < 1e-6);
  const short = math.foldParts([buffer(() => 0.1, 2).getChannelData(0)], 8000, 3);
  check('a short recording folds at most a quarter of itself', short[0].length === 16000 - 4000, short[0].length);
}

console.log('\n5. the last thing before the speakers');
{
  const c = math.softClip();
  const at = (x) => c[Math.round((x + 1) / 2 * (c.length - 1))];
  check('it changes nothing up to 0.7', [0, 0.1, 0.3, -0.5, 0.69].every((x) => Math.abs(at(x) - x) < 2e-3));
  check('it never lets anything reach full scale', at(1) < 0.95 && at(-1) > -0.95, at(1));
  let falls = 0;
  for (let i = 1; i < c.length; i++) if (c[i] < c[i - 1] - 1e-9) falls++;
  check('it is smooth: never turns back', falls === 0);
}

console.log('\n6. the shipped recordings');
{
  const file = join(SRC, 'ambience', 'index.json');
  const index = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).files : {};
  const names = Object.keys(index);
  check('every entry names a file that is there', names.every((l) => existsSync(join(SRC, index[l].file))), names.filter((l) => !existsSync(join(SRC, index[l].file))));
  check('every entry is measured (its gain and the part that is used)', names.every((l) => index[l].gain > 0 && index[l].gain <= math.MAX_GAIN && index[l].to > index[l].from), names.filter((l) => !(index[l].gain > 0)));
  check('every layer it names has a taste trim', names.every((l) => math.LEVEL[l] > 0), names);
  const credits = readFileSync(join(SRC, 'ambience', 'CREDITS.md'), 'utf8');
  check('every recording is credited', names.every((l) => credits.includes(`**${l}**`)), names.filter((l) => !credits.includes(`**${l}**`)));
}

console.log('\n7. the player, on a fake audio engine');
{
  // Just enough Web Audio to see what is connected, started, stopped and how loud it is asked to be.
  class Param { constructor(v) { this.value = v; this.asked = v; } cancelScheduledValues() {} setValueAtTime(v) { this.value = v; } linearRampToValueAtTime(v) { this.asked = v; this.value = v; } }
  const engine = { sources: [] };
  class Ctx {
    constructor() { this.state = 'running'; this.currentTime = 0; this.destination = {}; engine.ctx = this; this.gains = []; }
    createGain() { const g = { gain: new Param(1), connect() {} }; this.gains.push(g); return g; }
    createWaveShaper() { engine.shaper = { connect() {}, curve: null }; return engine.shaper; }
    createDynamicsCompressor() { engine.compressor = true; return { connect() {} }; }
    createBufferSource() { const s = { connect(g) { s.out = g; }, start() { s.started = true; }, stop() { s.stopped = true; } }; engine.sources.push(s); return s; }
    createBuffer(channels, length, rate) { const b = buffer(() => 0, length / rate, rate, channels); b.duration = length / rate; b.copyToChannel = (d, c) => b.getChannelData(c).set(d); return b; }
    decodeAudioData(data, ok) { ok(buffer(tone(0.1), 20)); }
    resume() { this.state = 'running'; return Promise.resolve(); }
    suspend() { this.state = 'suspended'; return Promise.resolve(); }
  }
  const index = { files: { wind: { file: 'ambience/wind.ogg', gain: 0.5, from: 0, to: 20 }, rain: 'ambience/rain.ogg', storm: { file: 'ambience/rain.ogg', gain: 1, from: 0, to: 20 }, thunder: { file: 'ambience/thunder.ogg', gain: 0.3, from: 0, to: 10 }, fire: { file: 'ambience/fire.ogg', gain: 2, from: 0, to: 20 } } };
  const P = load({ window: { AudioContext: Ctx }, fetch: async (u) => ({ ok: true, json: async () => index, arrayBuffer: async () => new ArrayBuffer(8) }) });
  const settle = () => new Promise((r) => setTimeout(r, 40));
  const spec = (layers, more) => ({ layers, volume: 40, noSudden: false, playing: true, ...more });

  await P.render({ layers: ['wind'], volume: 40, playing: false }, false, 55, null);
  check('nothing playing: no audio engine is built', P.snapshot().context === 'none');
  await P.render(spec(['wind', 'fire']), false, 55, null);
  await settle();
  check('it plays the layers asked for', P.snapshot().live.sort().join(',') === 'fire,wind', P.snapshot());
  check('it uses no compressor (one would make everything louder)', !engine.compressor && !!engine.shaper.curve);
  const alone = P.snapshot().masterGain;
  await P.render(spec(['wind', 'fire']), true, 55, 'Underscore');
  check('music starting brings the bed down', P.snapshot().masterGain < alone * 0.5, [alone, P.snapshot().masterGain]);
  const under = P.snapshot().masterGain;
  await P.render(spec(['wind', 'fire']), true, 55, 'Score');
  check('a big song lets it be a little louder, still below what it is alone', P.snapshot().masterGain > under && P.snapshot().masterGain < alone, [under, P.snapshot().masterGain, alone]);
  const node = engine.sources.find((s) => s.started && s.out);
  const two = node.out.gain.asked;
  await P.render(spec(['wind']), false, 55, null);
  await settle();
  check('one layer left: it plays at its full share again', Math.max(...engine.sources.filter((s) => s.started && !s.stopped).map((s) => s.out.gain.asked)) > two, two);
  await P.render(spec(['wind', 'birds']), false, 55, null);
  await settle();
  check('a layer with no recording is skipped and takes no share', P.snapshot().wanted.join(',') === 'wind', P.snapshot().wanted);
  await P.render(spec(['storm'], { noSudden: true }), false, 55, null);
  await settle();
  check('no sudden sounds: rain stands in for the storm', P.snapshot().wanted.join(',') === 'rain', P.snapshot().wanted);
  await P.render(spec(['rain', 'storm']), false, 55, null);
  await settle();
  check('rain and a storm together: the rain plays once, as the storm', P.snapshot().wanted.join(',') === 'storm', P.snapshot().wanted);
  const beforeStorm = engine.sources.length;
  await P.render({ layers: [], volume: 40, playing: false }, false, 55, null);
  await P.render(spec(['storm'], { preview: true }), false, 55, null);
  await new Promise((r) => setTimeout(r, 5600));
  check('Try a sound: the storm\'s first thunder comes within seconds', engine.sources.length >= beforeStorm + 2, [beforeStorm, engine.sources.length]);
  const before = engine.sources.length;
  await P.render(spec(['thunder'], { preview: true }), false, 55, null);
  await new Promise((r) => setTimeout(r, 400));
  check('Try a sound: thunder is heard at once', engine.sources.length > before, [before, engine.sources.length]);
  await P.render({ layers: [], volume: 40, playing: false }, false, 55, null);
  await settle();
  check('stopping stops every layer', P.snapshot().live.length === 0 && P.snapshot().playing === false, P.snapshot());
}

console.log('\n8. measuring a recording the way the installer does (1.3.0: shared with "Your own sounds")');
{
  const sine = (amp, seconds, rate = 32000, channels = 1) => buffer(tone(amp, 1000), seconds, rate, channels);
  const mono = math.loudness([sine(0.1, 10).getChannelData(0)], 32000);
  check('a 1 kHz tone at 0.1 reads -20 LUFS (BS.1770; mono plays on both speakers)', Math.abs(mono.lufs + 20) < 0.3, mono.lufs);
  const two = sine(0.1, 10, 32000, 2);
  const stereo = math.loudness([two.getChannelData(0), two.getChannelData(1)], 32000);
  check('…the same tone on two channels reads the same', Math.abs(stereo.lufs - mono.lufs) < 0.05, [stereo.lufs, mono.lufs]);
  check('…at 48 kHz too', Math.abs(math.loudness([sine(0.1, 10, 48000).getChannelData(0)], 48000).lufs + 20) < 0.3);
  check('silence reads as silence', math.loudness([new Float32Array(32000 * 3)], 32000).lufs <= -70);
  const quiet = math.analyse(sine(0.02, 40), {});
  check('analyse: the gain brings a loop to the common loudness', Math.abs(quiet.lufs + 20 * Math.log10(quiet.gain) - math.TARGET_LUFS) < 0.3, quiet);
  check('analyse: a very quiet one is lifted no further than the cap', math.analyse(sine(0.0005, 40), {}).gain === math.MAX_GAIN);
  const long = math.analyse(buffer((t) => tone(t > 100 && t < 180 ? 0.05 : t % 7 < 3.5 ? 0.2 : 0.02, 300)(t), 260, 4000), {});
  check('analyse: from a long recording it takes the most even 78 seconds', Math.abs(long.to - long.from - (math.MAX_LOOP_S + math.CROSSFADE_S)) < 1.01 && long.from >= 99 && long.to <= 181, [long.from, long.to]);
  const shot = math.analyse(buffer((t) => tone(t < 1 ? 0.5 : 0.05, 200)(t), 6, 16000), { oneShot: true });
  check('analyse: a one-shot is set by its loudest moment, 4 LU over the loops', Math.abs(shot.after.max + 20 * Math.log10(shot.gain) - (math.TARGET_LUFS + 4)) < 0.3, shot);
  check('analyse: a part picked by hand is the part used', (() => { const r = math.analyse(sine(0.1, 30), { part: [5, 25] }); return r.from === 5 && r.to === 25; })());
}

console.log('\n9. the listener\'s own sounds (1.3.0)');
{
  class Param { constructor(v) { this.value = v; this.asked = v; } cancelScheduledValues() {} setValueAtTime(v) { this.value = v; } linearRampToValueAtTime(v) { this.asked = v; this.value = v; } }
  const engine = { sources: [], decodes: 0 };
  class Ctx {
    constructor() { this.state = 'running'; this.currentTime = 0; this.destination = {}; }
    createGain() { return { gain: new Param(1), connect() {} }; }
    createWaveShaper() { return { connect() {}, curve: null }; }
    createBufferSource() { const s = { connect(g) { s.out = g; }, start() { s.started = true; }, stop() { s.stopped = true; } }; engine.sources.push(s); return s; }
    createBuffer(channels, length, rate) { const b = buffer(() => 0, length / rate, rate, channels); b.duration = length / rate; b.copyToChannel = (d, c) => b.getChannelData(c).set(d); return b; }
    decodeAudioData(data, ok) { engine.decodes += 1; ok(buffer(tone(0.1), 20)); }
    resume() { this.state = 'running'; return Promise.resolve(); }
    suspend() { this.state = 'suspended'; return Promise.resolve(); }
  }
  const index = { files: { rain: { file: 'ambience/rain.ogg', gain: 1, from: 0, to: 20 }, storm: { file: 'ambience/rain.ogg', gain: 1, from: 0, to: 20, same: 'rain' }, fire: { file: 'ambience/fire.ogg', gain: 2, from: 0, to: 20 } } };
  const store = {
    ownSounds: [
      { name: 'rain', gain: 1.5, from: 0, to: 20, nudge: 0, added: 1 },
      { name: 'cave', gain: 1, from: 0, to: 20, nudge: 0, added: 1 },
      { name: 'Bad Name', gain: 1, from: 0, to: 20 }
    ],
    'ownSound:rain': 'AAAAAAAA', 'ownSound:cave': 'AAAAAAAA'
  };
  let changed = null;
  const fetched = [];
  const api = {
    runtime: { getURL: (p) => p },
    storage: {
      local: { get: async (k) => { const out = {}; for (const x of Array.isArray(k) ? k : [k]) if (x in store) out[x] = JSON.parse(JSON.stringify(store[x])); return out; } },
      onChanged: { addListener: (fn) => { changed = fn; } }
    }
  };
  const set = (patch) => { Object.assign(store, patch); changed(Object.fromEntries(Object.keys(patch).map((k) => [k, { newValue: patch[k] }])), 'local'); };
  const P = load({ api, atob, Uint8Array, window: { AudioContext: Ctx }, fetch: async (u) => { fetched.push(u); return { ok: true, json: async () => index, arrayBuffer: async () => new ArrayBuffer(8) }; } });
  const settle = () => new Promise((r) => setTimeout(r, 60));
  const spec = (layers, more) => ({ layers, volume: 40, noSudden: false, playing: true, ...more });
  const liveGain = () => Math.max(...engine.sources.filter((s) => s.started && !s.stopped).map((s) => s.out.gain.asked));

  await P.render(spec(['cave']), false, 55, null);
  await settle();
  check('a sound of the listener\'s own with a new name plays when a world asks for it', P.snapshot().live.join(',') === 'cave' && P.snapshot().prepared.cave.own === true, P.snapshot());
  check('a name a cue link could not carry is left out', !P.snapshot().available.includes('Bad Name'), P.snapshot().available);
  check('own sounds are read from storage, not from the package', !fetched.some((u) => /cave/.test(u)), fetched);
  await P.render(spec(['rain']), false, 55, null);
  await settle();
  check('an own sound with a built-in name replaces that one', P.snapshot().prepared.rain.own === true && P.snapshot().prepared.rain.gain === 1.5, P.snapshot().prepared.rain);
  await P.render(spec(['storm']), false, 55, null);
  await settle();
  check('the storm follows the listener\'s own rain (it is the rain recording, with thunder)', P.snapshot().prepared.storm.own === true, P.snapshot().prepared.storm);
  await P.render(spec(['cave']), false, 55, null);
  await settle();
  const before = liveGain();
  set({ ownSounds: store.ownSounds.map((s) => (s.name === 'cave' ? { ...s, nudge: -6 } : s)) });
  await settle();
  const after = liveGain();
  check('a nudge 6 dB softer moves a playing sound to half its level, without starting it again', Math.abs(after / before - 0.501) < 0.01 && engine.sources.filter((s) => s.started && !s.stopped).length === 1, [before, after]);
  const startedBefore = engine.sources.length;
  set({ ownSounds: store.ownSounds.map((s) => (s.name === 'cave' ? { ...s, added: 2 } : s)), 'ownSound:cave': 'BBBBBBBB' });
  await settle();
  check('a sound replaced by a new recording fades out and starts again with the new one', engine.sources.length === startedBefore + 1 && engine.sources.filter((s) => s.started && !s.stopped).length === 1, [startedBefore, engine.sources.length]);
  set({ ownSounds: store.ownSounds.map((s) => (s.name === 'cave' ? { ...s, nudge: 40 } : s)) });
  await settle();
  check('a nudge is held to its range: 40 dB louder is only 6 dB louder', Math.abs(20 * Math.log10(liveGain() / before) - 6) < 0.2, 20 * Math.log10(liveGain() / before));
  set({ ownSounds: store.ownSounds.filter((s) => s.name !== 'cave') });
  await settle();
  check('a deleted own sound stops', P.snapshot().live.length === 0 && !P.snapshot().available.includes('cave'), P.snapshot());
  set({ ownSounds: store.ownSounds.filter((s) => s.name !== 'rain') });
  await P.render(spec(['storm']), false, 55, null);
  await settle();
  check('with the own rain gone, the storm is the built-in one again', P.snapshot().prepared.storm && !P.snapshot().prepared.storm.own, P.snapshot().prepared.storm);
  await P.render({ layers: [], volume: 40, playing: false }, false, 55, null);
}

console.log(`\n${pass} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
