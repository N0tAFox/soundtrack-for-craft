#!/usr/bin/env node
// Does the background survive being retired and restarted?
//
//   npm test          (or: node test/background-restart.test.mjs)
//
// No dependencies and no test runner, same as build.mjs. It loads the REAL
// src/background-core.js into a vm sandbox with stubbed browser APIs and
// replays the sequence Chromium actually produces.
//
// WHY THIS EXISTS. Chromium retires an MV3 service worker after ~30s idle, and
// a hidden tab cannot outrun it — Chrome throttles background-tab timers to
// roughly once a minute, so the 20s keepalive stops firing in time the moment
// the user tabs away. The worker comes back with `state` and `tabs` empty.
//
// The bug that produced this file: on that restart `tabsOnGame()` read a null
// `state.gameId`, returned nothing, and the handler took it as "every tab left
// the game" — clearing the cue and broadcasting `cue: null`, which player.js
// correctly obeys by tearing the player down. Minutes after tabbing away the
// music was simply gone, and it stayed gone, because publish() suppresses an
// unchanged cue so the fresh worker was never told again.
//
// A NULL CUE IN A BROADCAST IS THE TEARDOWN INSTRUCTION. That is what every
// assertion below is really checking.

import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'background-core.js');

// --- harness ---------------------------------------------------------------

// Each call is a COLD worker: fresh module state, exactly like a restart.
// `storage` is passed in and persists across workers, because
// chrome.storage.local does.
function freshWorker(storage, manifestName = 'Soundtrack for Craft') {
  const source = readFileSync(SRC, 'utf8');
  const listeners = { connect: [] };
  const api = {
    runtime: {
      getManifest: () => ({ name: manifestName }),
      onConnect: { addListener: (f) => listeners.connect.push(f) },
      onMessage: { addListener: () => {} }
    },
    storage: {
      local: {
        get: async (keys) => {
          const out = {};
          for (const k of Array.isArray(keys) ? keys : [keys]) {
            if (k in storage) out[k] = storage[k];
          }
          return out;
        },
        set: async (obj) => { Object.assign(storage, obj); }
      },
      onChanged: { addListener: () => {} }
    },
    permissions: { getAll: async () => ({ origins: [] }) }
  };
  const ctx = { api, console, setTimeout, clearTimeout, Promise, Object, Array, JSON };
  createContext(ctx);
  runInContext(`${source}\n;globalThis.__core = WocsCore;`, ctx);
  ctx.__core.install();
  return { core: ctx.__core, listeners };
}

function connectTab(listeners, tabId) {
  const sent = [];
  const port = {
    name: 'wocs-tab',
    sender: { tab: { id: tabId } },
    onMessage: { addListener: (f) => (port._msg = f) },
    onDisconnect: { addListener: (f) => (port._dc = f) },
    postMessage: (m) => sent.push(m)
  };
  listeners.connect.forEach((f) => f(port));
  return { port, sent };
}

// The handler is a promise chain; give it microtasks to drain.
const settle = () => new Promise((r) => setTimeout(r, 30));
const renders = (sent) => sent.filter((m) => m.type === 'wocs:render');

const CUE = { videoId: 'abc123', status: 'Playing', label: 'Call of Silence', gameId: 'G1' };
const CUE2 = { videoId: 'zzz999', status: 'Playing', label: 'Ashes on the Fire', gameId: 'G2' };

let pass = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`  ok    ${name}`); return; }
  failures.push(name);
  console.log(`  FAIL  ${name}${detail ? `\n          ${detail}` : ''}`);
}

// --- scenarios -------------------------------------------------------------

console.log('\n1. worker restart · tab reports its game and a readable cue');
{
  const { listeners } = freshWorker({ cueCache: { G1: CUE } });
  const { port, sent } = connectTab(listeners, 1);
  port._msg({ type: 'wocs:tab-state', gameId: 'G1', visible: true, cue: CUE });
  await settle();
  const r = renders(sent);
  check('a broadcast happened', r.length > 0);
  check('cue is NOT null — the player survives', r.every((m) => m.cue !== null),
    JSON.stringify(r.map((m) => m.cue)));
  check('and it is the right track', r.at(-1)?.cue?.videoId === 'abc123');
  check('visible tab owns it and plays', r.at(-1)?.cue?.status === 'Playing');
}

console.log('\n2. worker restart · tab is hidden — pause in place, never tear down');
{
  const { listeners } = freshWorker({ cueCache: { G1: CUE } });
  const { port, sent } = connectTab(listeners, 1);
  port._msg({ type: 'wocs:tab-state', gameId: 'G1', visible: false, cue: CUE });
  await settle();
  const last = renders(sent).at(-1);
  check('cue is NOT null', last && last.cue !== null, JSON.stringify(last));
  check('paused, not torn down', last?.cue?.status === 'Paused');
}

console.log('\n3. worker restart · sidebar collapsed, cue unreadable · cache carries it');
{
  const { listeners } = freshWorker({ cueCache: { G1: CUE } });
  const { port, sent } = connectTab(listeners, 1);
  port._msg({ type: 'wocs:tab-state', gameId: 'G1', visible: true, cue: null });
  await settle();
  check('recovered from cache', renders(sent).at(-1)?.cue?.videoId === 'abc123',
    JSON.stringify(renders(sent).at(-1)));
}

console.log('\n4. worker restart · nothing readable and nothing cached');
{
  const { listeners } = freshWorker({});
  const { port, sent } = connectTab(listeners, 1);
  port._msg({ type: 'wocs:tab-state', gameId: 'G1', visible: true, cue: null });
  await settle();
  // We do not know what is playing. Saying nothing beats saying "stop".
  check('stays quiet rather than broadcasting a teardown',
    renders(sent).every((m) => m.cue !== null), JSON.stringify(sent));
}

console.log('\n5. regression guard · genuinely leaving the game still tears down');
{
  const { listeners } = freshWorker({ cueCache: { G1: CUE } });
  const { port, sent } = connectTab(listeners, 1);
  port._msg({ type: 'wocs:tab-state', gameId: 'G1', visible: true, cue: CUE });
  await settle();
  sent.length = 0;
  port._msg({ type: 'wocs:tab-state', gameId: null, visible: false, cue: null });
  await settle();
  const last = renders(sent).at(-1);
  check('teardown fires on leaving', last && last.cue === null, JSON.stringify(last));
}

console.log("\n6. regression guard · switching games picks up the new game's cue");
{
  const { listeners } = freshWorker({ cueCache: { G1: CUE, G2: CUE2 } });
  const { port, sent } = connectTab(listeners, 1);
  port._msg({ type: 'wocs:tab-state', gameId: 'G1', visible: true, cue: CUE });
  await settle();
  sent.length = 0;
  port._msg({ type: 'wocs:tab-state', gameId: 'G2', visible: true, cue: null });
  await settle();
  check('switched to G2', renders(sent).at(-1)?.cue?.videoId === 'zzz999',
    JSON.stringify(renders(sent).at(-1)));
}

console.log('\n7. compliance guard · a store build never plays with no tab in front');
{
  // pauseWhenHidden:false left in storage by a personal build. §III.I.9 means a
  // store build must ignore it — see BACKGROUND_PLAYBACK_ALLOWED.
  const { listeners } = freshWorker({ cueCache: { G1: CUE }, pauseWhenHidden: false });
  const { port, sent } = connectTab(listeners, 1);
  port._msg({ type: 'wocs:tab-state', gameId: 'G1', visible: false, cue: CUE });
  await settle();
  check('stored pauseWhenHidden:false is ignored',
    renders(sent).at(-1)?.cue?.status === 'Paused',
    JSON.stringify(renders(sent).at(-1)));
}

console.log('\n8. control · the PRE-FIX handler still reproduces the teardown');
{
  // If this ever stops reproducing, the scenarios above have stopped exercising
  // the bug and are passing for the wrong reason.
  const source = readFileSync(SRC, 'utf8');
  const start = source.indexOf('          hydrate().then(async () => {');
  const end = source.indexOf('          }).catch(() => {});', start);
  const ORIGINAL = `          hydrate().then(async () => {
            if (msg.gameId && msg.gameId !== state.gameId && msg.cue == null) {
              const cached = await cachedCueFor(msg.gameId);
              if (cached) return adoptCue(cached, 'cache');
            }
            if (!tabsOnGame().length) { state.cue = null; state.gameId = null; }
            broadcast();
`;
  if (start < 0 || end < 0) {
    check('could locate the handler to patch', false, 'handler shape changed — update this control');
  } else {
    const patched = source.slice(0, start) + ORIGINAL + source.slice(end);
    const storage = { cueCache: { G1: CUE } };
    const listeners = { connect: [] };
    const api = {
      runtime: {
        getManifest: () => ({ name: 'Soundtrack for Craft' }),
        onConnect: { addListener: (f) => listeners.connect.push(f) },
        onMessage: { addListener: () => {} }
      },
      storage: {
        local: {
          get: async (keys) => {
            const out = {};
            for (const k of Array.isArray(keys) ? keys : [keys]) if (k in storage) out[k] = storage[k];
            return out;
          },
          set: async (o) => { Object.assign(storage, o); }
        },
        onChanged: { addListener: () => {} }
      },
      permissions: { getAll: async () => ({ origins: [] }) }
    };
    const ctx = { api, console, setTimeout, clearTimeout, Promise, Object, Array, JSON };
    createContext(ctx);
    runInContext(`${patched}\n;globalThis.__core = WocsCore;`, ctx);
    ctx.__core.install();
    const { port, sent } = connectTab(listeners, 1);
    port._msg({ type: 'wocs:tab-state', gameId: 'G1', visible: true, cue: CUE });
    await settle();
    check('pre-fix code broadcasts cue:null (bug reproduces)',
      renders(sent).some((m) => m.cue === null),
      'the control no longer reproduces — these tests may be vacuous');
  }
}

console.log(`\n${pass} passed, ${failures.length} failed`);
if (failures.length) {
  console.log(failures.map((f) => `  - ${f}`).join('\n'));
  process.exit(1);
}
