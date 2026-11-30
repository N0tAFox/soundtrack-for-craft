#!/usr/bin/env node
// The listener's own say (1.1.0): how much music, Next, picks, pasted links, keeping a pick, and the ambience
// reaching only the tab that plays.
//
//   node test/listener-controls.test.mjs
//
// Same approach as background-restart.test.mjs: the REAL src/background-core.js in a vm sandbox, browser APIs
// stubbed, messages replayed the way the content script and the popup send them.

import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'background-core.js');

function worker(storage = {}) {
  const source = readFileSync(SRC, 'utf8');
  const listeners = { connect: [], message: [] };
  const api = {
    runtime: {
      getManifest: () => ({ name: 'Soundtrack for Craft' }),
      onConnect: { addListener: (f) => listeners.connect.push(f) },
      onMessage: { addListener: (f) => listeners.message.push(f) }
    },
    storage: {
      local: {
        get: async (keys) => {
          const out = {};
          for (const k of Array.isArray(keys) ? keys : [keys]) if (k in storage) out[k] = storage[k];
          return out;
        },
        set: async (obj) => { Object.assign(storage, JSON.parse(JSON.stringify(obj))); }
      },
      onChanged: { addListener: () => {} }
    },
    permissions: { getAll: async () => ({ origins: [] }) }
  };
  const ctx = { api, console, setTimeout, clearTimeout, Promise, Object, Array, JSON, URL, Math, Number, String };
  createContext(ctx);
  runInContext(`${source}\n;globalThis.__core = WocsCore;`, ctx);
  ctx.__core.install();
  const send = (msg) => ctx.__core.handle(msg);
  return { core: ctx.__core, listeners, send, storage };
}

function tab(listeners, tabId) {
  const sent = [];
  const port = {
    name: 'wocs-tab',
    sender: { tab: { id: tabId } },
    onMessage: { addListener: (f) => (port._msg = f) },
    onDisconnect: { addListener: (f) => (port._dc = f) },
    postMessage: (m) => sent.push(m)
  };
  listeners.connect.forEach((f) => f(port));
  return { port, sent, last: () => sent.filter((m) => m.type === 'wocs:render').at(-1) };
}

const settle = () => new Promise((r) => setTimeout(r, 30));
const ALTS = [
  { videoId: 'alt0000001', start: 0, end: 0, name: 'Runner-up One' },
  { videoId: 'alt0000002', start: 12, end: 0, name: 'Runner-up Two' }
];
const QUIET = { videoId: 'quiet00001', status: 'Playing', label: 'A quiet piece', gameId: 'G1', size: 'Underscore', ambience: ['rain', 'street'], mood: 'Melancholic', alternates: ALTS };
const BIG = { ...QUIET, videoId: 'bigtheme01', label: 'A big theme', size: 'Score', alternates: [] };
const SONG = { ...QUIET, videoId: 'softsong01', label: 'A quiet song', size: 'Spotlight', trackSize: 'Spotlight', alternates: [] };
const AMB_ONLY = { ...QUIET, videoId: null, status: 'Silent', size: 'Silence', alternates: [] };
const LIBRARY = [
  { name: 'Lib Quiet Melancholic', videoId: 'libquiet01', start: 0, end: 0, moods: ['Melancholic'], size: 'Underscore' },
  { name: 'Lib Big Melancholic', videoId: 'libbig0001', start: 0, end: 0, moods: ['Melancholic'], size: 'Score' },
  { name: 'Lib Quiet Hopeful', videoId: 'libquiet02', start: 0, end: 0, moods: ['Hopeful'], size: 'Underscore' },
  { name: 'Lib Song Melancholic', videoId: 'libsong001', start: 0, end: 0, moods: ['Melancholic'], size: 'Spotlight' }
];

let pass = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`  ok    ${name}`); return; }
  failures.push(name);
  console.log(`  FAIL  ${name}${detail ? `\n          ${detail}` : ''}`);
}

async function onGame(cue, storage) {
  const w = worker(storage);
  const t = tab(w.listeners, 1);
  t.port._msg({ type: 'wocs:tab-state', gameId: 'G1', visible: true, cue });
  await settle();
  t.port._msg({ type: 'wocs:cue', cue });
  await settle();
  return { ...w, t };
}

console.log('\n1. how much music · "big moments only" and "off"');
{
  const { send, t } = await onGame(QUIET);
  check('by default a quiet track plays', t.last().cue.status === 'Playing' && t.last().cue.videoId === 'quiet00001', JSON.stringify(t.last().cue));
  await send({ type: 'wocs:set', key: 'musicAmount', value: 'big' });
  check('big moments only: a quiet moment is held back', t.last().cue.status === 'Silent' && t.last().cue.heldBack === true, JSON.stringify(t.last().cue));
  check('…and its ambience still plays', t.last().ambience.layers.join(',') === 'rain,street' && t.last().ambience.playing === true, JSON.stringify(t.last().ambience));
  t.port._msg({ type: 'wocs:cue', cue: BIG });
  await settle();
  check('a Score moment plays under "big moments only"', t.last().cue.status === 'Playing' && t.last().cue.videoId === 'bigtheme01', JSON.stringify(t.last().cue));
  await send({ type: 'wocs:set', key: 'musicAmount', value: 'off' });
  check('off: no music at all', t.last().cue.status === 'Silent', JSON.stringify(t.last().cue));
  const bad = await send({ type: 'wocs:set', key: 'musicAmount', value: 'loud' });
  check('an unknown setting value is refused', bad.ok === false);
}

console.log('\n2. Next · the GM\'s runner-ups, until the GM changes the music');
{
  const { send, t } = await onGame(QUIET);
  const r1 = await send({ type: 'wocs:next' });
  check('Next plays the first runner-up', r1.ok && t.last().cue.videoId === 'alt0000001' && t.last().cue.mine === 'next', JSON.stringify(t.last().cue));
  await send({ type: 'wocs:next' });
  check('Next again plays the second, with its own start', t.last().cue.videoId === 'alt0000002' && t.last().cue.start === 12, JSON.stringify(t.last().cue));
  t.port._msg({ type: 'wocs:cue', cue: { ...QUIET, ambience: ['wind'] } });
  await settle();
  check('an ambience change does not end the pick', t.last().cue.videoId === 'alt0000002', JSON.stringify(t.last().cue));
  t.port._msg({ type: 'wocs:cue', cue: BIG });
  await settle();
  check('the GM changing the music ends the pick', t.last().cue.videoId === 'bigtheme01' && !t.last().cue.mine, JSON.stringify(t.last().cue));
}

console.log('\n3. keep my pick · it outlives the GM\'s next change');
{
  const { send, t } = await onGame(QUIET);
  await send({ type: 'wocs:set', key: 'keepPick', value: true });
  await send({ type: 'wocs:next' });
  t.port._msg({ type: 'wocs:cue', cue: BIG });
  await settle();
  check('kept: the pick stays through a GM change', t.last().cue.videoId === 'alt0000001', JSON.stringify(t.last().cue));
  await send({ type: 'wocs:release' });
  check('back to the game\'s music', t.last().cue.videoId === 'bigtheme01' && !t.last().cue.mine, JSON.stringify(t.last().cue));
}

console.log('\n4. the song list · picks from it, and Next falls back to it');
{
  const { send, t } = await onGame(BIG);
  t.port._msg({ type: 'wocs:library', gameId: 'G1', library: LIBRARY });
  await settle();
  const st = await send({ type: 'wocs:get-state' });
  check('the library arrives', st.library.length === 4 && st.library.some((t) => t.size === 'Spotlight'), JSON.stringify(st.library));
  const r = await send({ type: 'wocs:pick', videoId: 'libquiet02', name: 'Lib Quiet Hopeful' });
  check('a pick from the list plays', r.ok && t.last().cue.videoId === 'libquiet02' && t.last().cue.mine === 'pick', JSON.stringify(t.last().cue));
  await send({ type: 'wocs:release' });
  const n = await send({ type: 'wocs:next' });
  check('no runner-ups: Next takes a song of the same mood and size from the list', n.ok && t.last().cue.videoId === 'libbig0001', JSON.stringify(t.last().cue));
}

console.log('\n5. a pasted link');
{
  const { send, t } = await onGame(QUIET);
  const r = await send({ type: 'wocs:pick-link', url: 'https://youtu.be/dQw4w9WgXcQ?t=1m30s' });
  check('youtu.be with t=1m30s starts at 90 seconds', r.ok && t.last().cue.videoId === 'dQw4w9WgXcQ' && t.last().cue.start === 90, JSON.stringify(t.last().cue));
  const bad = await send({ type: 'wocs:pick-link', url: 'https://example.com/watch?v=dQw4w9WgXcQ' });
  check('another site is refused', bad.ok === false && bad.reason === 'not-a-youtube-link');
}

console.log('\n6. ambience alone, and only for the tab that plays');
{
  const w = worker({});
  const a = tab(w.listeners, 1);
  const b = tab(w.listeners, 2);
  a.port._msg({ type: 'wocs:tab-state', gameId: 'G1', visible: true, cue: AMB_ONLY });
  b.port._msg({ type: 'wocs:tab-state', gameId: 'G1', visible: false, cue: AMB_ONLY });
  await settle();
  a.port._msg({ type: 'wocs:cue', cue: AMB_ONLY });
  await settle();
  check('a cue with no video means no music', a.last().cue.status === 'Silent', JSON.stringify(a.last().cue));
  check('…but the tab in front gets the ambience', a.last().ambience.layers.join(',') === 'rain,street', JSON.stringify(a.last().ambience));
  check('the hidden tab gets none', b.last().ambience.layers.length === 0 && b.last().ambience.playing === false, JSON.stringify(b.last().ambience));
  await w.send({ type: 'wocs:set', key: 'ambienceOn', value: false });
  check('ambience off: no layers', a.last().ambience.layers.length === 0);
}

console.log('\n8. Spotlight · a quiet song with the moment to itself');
{
  const { send, t } = await onGame(SONG);
  await send({ type: 'wocs:set', key: 'musicAmount', value: 'big' });
  check('"big moments only" keeps a Spotlight moment\'s song', t.last().cue.status === 'Playing' && t.last().cue.videoId === 'softsong01', JSON.stringify(t.last().cue));
  check('the tab is told the track\'s own size', t.last().cue.trackSize === 'Spotlight', JSON.stringify(t.last().cue));
  t.port._msg({ type: 'wocs:library', gameId: 'G1', library: LIBRARY });
  await settle();
  const n1 = await send({ type: 'wocs:next' });
  check('Next takes another song of the same kind first', n1.ok && t.last().cue.videoId === 'libsong001', JSON.stringify(t.last().cue));
  await send({ type: 'wocs:next' });
  check('…then a quiet track, never a big one', t.last().cue.videoId === 'libquiet01', JSON.stringify(t.last().cue));
}

console.log('\n9. how loud the music is taken to be, for the ambience under it');
{
  const { send, t } = await onGame({ ...BIG, trackSize: 'Underscore' });
  check('the track\'s own size wins over the moment\'s', t.last().cue.trackSize === 'Underscore', JSON.stringify(t.last().cue));
  t.port._msg({ type: 'wocs:cue', cue: BIG });
  await settle();
  check('an older world sends none: the moment\'s size stands in', t.last().cue.trackSize === 'Score', JSON.stringify(t.last().cue));
  t.port._msg({ type: 'wocs:library', gameId: 'G1', library: LIBRARY });
  await settle();
  await send({ type: 'wocs:pick', videoId: 'libsong001', name: 'Lib Song Melancholic' });
  check('a pick from the list brings its size', t.last().cue.trackSize === 'Spotlight', JSON.stringify(t.last().cue));
  await send({ type: 'wocs:pick-link', url: 'https://youtu.be/dQw4w9WgXcQ' });
  check('a pasted link is unknown', t.last().cue.trackSize === null, JSON.stringify(t.last().cue));
}

console.log('\n10. try a sound · one layer, in the tab that plays, nothing stored');
{
  const { send, t, storage } = await onGame(QUIET);
  const r = await send({ type: 'wocs:try', layer: 'fire' });
  check('the tab gets the one sound', r.playing === true && t.last().ambience.layers.join(',') === 'fire' && t.last().ambience.preview === true, JSON.stringify(t.last().ambience));
  check('the music goes on', t.last().cue.status === 'Playing');
  check('nothing is stored', !('tryLayer' in storage));
  await send({ type: 'wocs:try', layer: null });
  check('Off gives the game\'s own ambience back', t.last().ambience.layers.join(',') === 'rain,street' && !t.last().ambience.preview, JSON.stringify(t.last().ambience));
  const bad = await send({ type: 'wocs:try', layer: '../../x' });
  check('anything that is not a layer\'s name plays nothing', bad.playing === false && t.last().ambience.layers.join(',') === 'rain,street', JSON.stringify(t.last().ambience));
}

console.log('\n7. a pick survives the worker being retired');
{
  const storage = {};
  const first = await onGame(QUIET, storage);
  await first.send({ type: 'wocs:next' });
  const second = await onGame(QUIET, storage);
  check('the restarted worker still plays the pick', second.t.last().cue.videoId === 'alt0000001', JSON.stringify(second.t.last().cue));
}

console.log(`\n${pass} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);
