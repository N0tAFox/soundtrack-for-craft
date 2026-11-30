#!/usr/bin/env node
// Does the content script read what a 1.1.0 world writes? The REAL src/content.js in a vm sandbox with a tiny fake
// page: the player link with size, ambience, mood and packed runner-ups, ambience alone, and the Song list.
//
//   node test/content-parse.test.mjs

import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'content.js');

// The world's own packing (setSoundtrack's packAlternates): JSON rows, percent-encoded, brackets and quotes too.
function pack(rows) {
  return encodeURIComponent(JSON.stringify(rows)).replace(/[()'*!]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}

function page(anchors) {
  const posted = [];
  const anchor = (href, text) => ({ getAttribute: (k) => (k === 'href' ? href : null), textContent: text, closest: () => null });
  const els = anchors.map(([href, text]) => ({ href, el: anchor(href, text) }));
  const document = {
    visibilityState: 'visible',
    documentElement: {},
    querySelectorAll: (sel) => {
      if (sel.includes('wocsCue=1')) return els.filter((a) => a.href.includes('wocsCue=1')).map((a) => a.el);
      if (sel.includes('wocsLib=1')) return els.filter((a) => a.href.includes('wocsLib=1')).map((a) => a.el);
      return [];
    },
    querySelector: () => null,
    addEventListener: () => {}
  };
  const api = {
    runtime: {
      connect: () => ({ postMessage: (m) => posted.push(m), onMessage: { addListener() {} }, onDisconnect: { addListener() {} } }),
      sendMessage: () => Promise.resolve()
    },
    storage: { local: { get: () => Promise.resolve({}), set: () => Promise.resolve() }, onChanged: { addListener() {} } }
  };
  const ctx = {
    api, document, URL, JSON, Math, Number, String, Array, Object, Promise, console,
    location: { href: 'https://www.craftrpgs.com/games/G1', pathname: '/games/G1', origin: 'https://www.craftrpgs.com' },
    window: { addEventListener() {}, innerWidth: 1280 },
    MutationObserver: class { observe() {} },
    getComputedStyle: () => ({ position: 'static' }),
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {}
  };
  createContext(ctx);
  runInContext(readFileSync(SRC, 'utf8'), ctx);
  return { ctx, posted };
}

let pass = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`  ok    ${name}`); return; }
  failures.push(name);
  console.log(`  FAIL  ${name}${detail ? `\n          ${detail}` : ''}`);
}

console.log('\n1. the full 1.1.0 player link');
{
  const alts = pack([['irw_2ffUXyw', 0, 0, 'Enders Revenge (Our Titan)'], ['abcDEF12345', 12, 90, "TWO-lives (Shifter Clash Alt) it's"]]);
  const href = `https://www.youtube.com/watch?v=H76_uW1Fnso&wocsCue=1&wocsStatus=Playing&wocsStart=161&wocsEnd=0&wocsSize=Score&wocsTrack=Spotlight&wocsAmb=storm,street&wocsMood=Chaotic&wocsAlt=${alts}`;
  const { ctx } = page([[href, '▶ 2Volt (Shifter Clash) — Playing']]);
  const cue = ctx.readCue();
  check('video, status and segment as before', cue.videoId === 'H76_uW1Fnso' && cue.status === 'Playing' && cue.start === 161, JSON.stringify(cue));
  check('the track\'s own size beside the moment\'s', cue.trackSize === 'Spotlight', JSON.stringify(cue));
  check('size, ambience and mood', cue.size === 'Score' && cue.ambience.join(',') === 'storm,street' && cue.mood === 'Chaotic', JSON.stringify(cue));
  check('runner-ups unpack, brackets and apostrophes intact', cue.alternates.length === 2 && cue.alternates[0].name === 'Enders Revenge (Our Titan)' && cue.alternates[1].start === 12 && cue.alternates[1].name.endsWith("it's"), JSON.stringify(cue.alternates));
}

console.log('\n2. ambience with no music, and an old-style link');
{
  const { ctx } = page([['https://www.youtube.com/watch?v=&wocsCue=1&wocsStatus=Silent&wocsStart=0&wocsEnd=0&wocsSize=Silence&wocsAmb=hall,fire&wocsMood=Tense&wocsAlt=', '▶ Ambience — Silent']]);
  const cue = ctx.readCue();
  check('an empty v= with ambience is still a cue', cue && cue.videoId === null && cue.ambience.join(',') === 'hall,fire' && cue.size === 'Silence', JSON.stringify(cue));
  const { ctx: c2 } = page([['https://www.youtube.com/watch?v=&wocsCue=1&wocsStatus=Silent', '▶ Cue — Silent']]);
  check('an empty v= with nothing else is no cue', c2.readCue() === null);
  const { ctx: c3 } = page([['https://www.youtube.com/watch?v=H76_uW1Fnso&wocsCue=1&wocsStatus=Paused', '▶ Old — Paused']]);
  const old = c3.readCue();
  check('a 1.0 world\'s link reads as before', old.videoId === 'H76_uW1Fnso' && old.status === 'Paused' && old.size === null && old.trackSize === null && old.ambience.length === 0 && old.alternates.length === 0, JSON.stringify(old));
  const { ctx: c4 } = page([['https://www.youtube.com/watch?v=x"><script&wocsCue=1', '▶ Bad']]);
  check('a malformed video id is refused', c4.readCue() === null);
}

console.log('\n3. the Song list');
{
  const lib = (id, name, moods, size) => [`https://www.youtube.com/watch?v=${id}&wocsLib=1&wocsMood=${moods}&wocsSize=${size}&wocsStart=0&wocsEnd=0`, name];
  const rows = [lib('aaaaaaaaaa1', 'Quiet One', 'Melancholic,Grief', 'Underscore'), lib('bbbbbbbbbb2', 'Big One', 'Tense', 'Score'), lib('cccccccccc3', 'Song One', 'Tender', 'Spotlight')];
  const { ctx, posted } = page([...rows, ...rows]);   // the sheet shows twice: hidden window and panel
  ctx.publishLibrary();
  const msg = posted.find((m) => m.type === 'wocs:library');
  check('it is read and sent once per change', !!msg && msg.gameId === 'G1', JSON.stringify(posted.map((m) => m.type)));
  check('duplicates from the two copies are dropped', msg && msg.library.length === 3, JSON.stringify(msg && msg.library));
  check('moods and size come with each song', msg && msg.library[0].moods.join(',') === 'Melancholic,Grief' && msg.library[1].size === 'Score' && msg.library[2].size === 'Spotlight', JSON.stringify(msg && msg.library));
  const before = posted.length;
  ctx.publishLibrary();
  check('an unchanged list is not sent again', posted.length === before);
}

console.log(`\n${pass} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);
