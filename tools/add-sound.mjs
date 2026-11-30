#!/usr/bin/env node
// Add an ambience recording to the extension's own built-in sounds, for everyone who installs this build:
// copy it into src/ambience/, list it in src/ambience/index.json, credit it in src/ambience/CREDITS.md, and measure it
// (the part that loops and the gain that brings it to the common loudness) with the extension's own code,
// WocsAmbience.math.analyse in src/ambience.js, the same code the "Your own sounds" page uses for a listener's own.
//
//   node tools/add-sound.mjs <audio file> --name cave --credit '"Cave drips" by …, CC0, <https://…>'
//   node tools/add-sound.mjs --measure            measure every listed recording again (after replacing a file by hand)
//   node tools/add-sound.mjs --remove cave        take a sound out again
//
// A built-in name (wind, rain, fire…) replaces that sound; a new name is one a world can ask for. Only recordings you
// may share belong here: public domain or CC0, or a licence whose terms the credit line meets.
// Measuring needs a Chromium browser (Edge or Chrome; --browser <path> or the BROWSER variable to pick one). It runs
// headless with a throwaway profile, offline, and is closed afterwards. No dependencies.

import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const AMB = join(ROOT, 'src', 'ambience');
const INDEX = join(AMB, 'index.json');
const CREDITS = join(AMB, 'CREDITS.md');
const NAME = /^[a-z]{2,12}$/;
const RESERVED = new Set(['none', 'silence', 'nothing', 'off']);
const AUDIO = /\.(ogg|oga|opus|mp3|wav|m4a|flac|webm)$/i;

function fail(message) {
  console.error('add-sound: ' + message);
  process.exit(1);
}

function args() {
  const a = process.argv.slice(2);
  const opt = (flag) => { const i = a.indexOf(flag); return i >= 0 ? a[i + 1] : undefined; };
  return {
    file: a.find((x, i) => !x.startsWith('--') && !['--name', '--credit', '--remove', '--browser'].includes(a[i - 1])),
    name: opt('--name'),
    credit: opt('--credit'),
    remove: opt('--remove'),
    browser: opt('--browser') || process.env.BROWSER,
    measure: a.includes('--measure')
  };
}

function findBrowser(wanted) {
  if (wanted) return existsSync(wanted) ? wanted : fail(`no browser at ${wanted}`);
  const pf = process.env.ProgramFiles || 'C:/Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)';
  const local = process.env.LOCALAPPDATA || '';
  const known = [
    join(pf86, 'Microsoft/Edge/Application/msedge.exe'), join(pf, 'Microsoft/Edge/Application/msedge.exe'),
    join(pf, 'Google/Chrome/Application/chrome.exe'), join(pf86, 'Google/Chrome/Application/chrome.exe'), join(local, 'Google/Chrome/Application/chrome.exe'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge', '/snap/bin/chromium'
  ];
  return known.find((p) => p && existsSync(p)) || fail('no Edge or Chrome found; pass --browser <path to the browser>');
}

const readIndex = () => (existsSync(INDEX) ? JSON.parse(readFileSync(INDEX, 'utf8')) : { files: {} });
const writeIndex = (index) => writeFileSync(INDEX, JSON.stringify(index, null, 2) + '\n');
const fileOf = (v) => (typeof v === 'string' ? v : v.file);

// Decode and analyse in a headless browser: the page carries src/ambience.js and the recordings, and writes its
// answer into the title, read back over the DevTools pipe.
async function measure(browserPath, wanted) {
  const ambience = readFileSync(join(ROOT, 'src', 'ambience.js'), 'utf8');
  const data = {};
  for (const [layer, file] of Object.entries(wanted)) data[layer] = readFileSync(join(ROOT, 'src', file)).toString('base64');
  const work = mkdtempSync(join(tmpdir(), 'add-sound-'));
  const page = join(work, 'measure.html');
  writeFileSync(page, `<!doctype html><meta charset="utf-8"><script>window.api = { runtime: { getURL: (p) => p } };</script>
<script>${ambience.replace(/<\/script>/gi, '<\\/script>')}</script>
<script type="module">
const DATA = ${JSON.stringify(data)};
const A = WocsAmbience.math;
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)).buffer;
const out = {};
for (const [layer, s] of Object.entries(DATA)) {
  try {
    const raw = await new OfflineAudioContext(2, A.RATE, A.RATE).decodeAudioData(b64(s));
    const r = A.analyse(raw, { oneShot: layer === 'thunder' });
    out[layer] = r.lufs > -70 ? { gain: r.gain, from: r.from, to: r.to, lufs: r.lufs, seconds: r.seconds } : { error: 'silent' };
  } catch (e) { out[layer] = { error: String(e && e.message || e) }; }
}
document.title = 'done:' + JSON.stringify(out);
</script>`);
  const child = spawn(browserPath, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--mute-audio', '--remote-debugging-pipe', '--user-data-dir=' + join(work, 'profile'), 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const [, , , toBrowser, fromBrowser] = child.stdio;
  let id = 0;
  let buf = '';
  const pending = new Map();
  fromBrowser.setEncoding('utf8');
  fromBrowser.on('data', (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\0')) >= 0) {
      const msg = JSON.parse(buf.slice(0, i));
      buf = buf.slice(i + 1);
      if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    }
  });
  const send = (method, params = {}, sessionId) => new Promise((done) => {
    const n = ++id;
    pending.set(n, done);
    toBrowser.write(JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0');
  });
  try {
    const target = await send('Target.createTarget', { url: 'about:blank' });
    const attached = await send('Target.attachToTarget', { targetId: target.result.targetId, flatten: true });
    const session = attached.result.sessionId;
    await send('Page.navigate', { url: 'file:///' + page.replace(/\\/g, '/') }, session);
    const until = Date.now() + 300000;
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, 500));
      const res = await send('Runtime.evaluate', { expression: 'document.title', returnByValue: true }, session);
      const title = res.result && res.result.result && res.result.result.value;
      if (typeof title === 'string' && title.startsWith('done:')) return JSON.parse(title.slice(5));
    }
    throw new Error('measuring took more than five minutes');
  } finally {
    child.kill();
    setTimeout(() => { try { rmSync(work, { recursive: true, force: true }); } catch { /* the browser may still hold it */ } }, 1500);
  }
}

// One line per sound in CREDITS.md, kept in the list's order; a sound added again gets its line replaced.
function setCredit(name, line) {
  const text = existsSync(CREDITS) ? readFileSync(CREDITS, 'utf8') : '# Ambience recordings\n\n';
  const lines = text.split('\n');
  const at = lines.findIndex((l) => l.startsWith(`- **${name}**`));
  if (line === null) { if (at >= 0) lines.splice(at, 1); }
  else if (at >= 0) lines[at] = line;
  else {
    let last = -1;
    lines.forEach((l, i) => { if (l.startsWith('- **')) last = i; });
    lines.splice(last >= 0 ? last + 1 : lines.length, 0, line);
  }
  writeFileSync(CREDITS, lines.join('\n'));
}

// Layers that play another one's recording (the storm is the rain, "same": "rain") follow it.
function follow(index, name) {
  for (const entry of Object.values(index.files)) {
    if (entry && typeof entry === 'object' && entry.same === name) {
      const of = index.files[name];
      Object.assign(entry, { file: of.file, bytes: of.bytes, gain: of.gain, from: of.from, to: of.to });
    }
  }
}

function dropUnused(index) {
  const used = new Set(Object.values(index.files).map((v) => basename(fileOf(v))));
  for (const f of readdirSync(AMB)) if (AUDIO.test(f) && !used.has(f)) { unlinkSync(join(AMB, f)); console.log(`  removed ${f} (no sound plays it now)`); }
}

const o = args();
if (o.remove) {
  const index = readIndex();
  if (!index.files[o.remove]) fail(`there is no sound called "${o.remove}"`);
  if (Object.values(index.files).some((v) => v && v.same === o.remove)) fail(`"${o.remove}" is played by another sound too (same: "${o.remove}"); change that one first`);
  delete index.files[o.remove];
  writeIndex(index);
  setCredit(o.remove, null);
  dropUnused(index);
  console.log(`removed "${o.remove}". Build again (node build.mjs) to put it in the packages.`);
} else if (o.measure) {
  const index = readIndex();
  const wanted = {};
  for (const [layer, v] of Object.entries(index.files)) if (!(v && v.same)) wanted[layer] = fileOf(v);
  const res = await measure(findBrowser(o.browser), wanted);
  for (const [layer, r] of Object.entries(res)) {
    if (r.error) { console.log(`  ${layer.padEnd(8)} could not be measured: ${r.error}`); continue; }
    const before = index.files[layer];
    index.files[layer] = { ...(typeof before === 'object' ? before : { file: before }), gain: r.gain, from: r.from, to: r.to };
    follow(index, layer);
    console.log(`  ${layer.padEnd(8)} loop ${r.seconds} s, ${r.lufs} LUFS, gain ${r.gain} (part ${r.from}-${r.to} s)`);
  }
  writeIndex(index);
  console.log('written src/ambience/index.json');
} else {
  if (!o.file || !o.name) fail('usage: node tools/add-sound.mjs <audio file> --name <name> [--credit "who, where, licence"]   (or --measure, or --remove <name>)');
  const src = resolve(o.file);
  if (!existsSync(src) || !statSync(src).isFile()) fail(`no file at ${src}`);
  if (!AUDIO.test(src)) fail('use an OGG, MP3, WAV, M4A, FLAC, Opus or WebM recording');
  const name = String(o.name).toLowerCase();
  if (!NAME.test(name) || RESERVED.has(name)) fail('a name is 2 to 12 letters, a to z, and not none, silence, nothing or off');
  const index = readIndex();
  const old = index.files[name];
  if (old && old.same) fail(`"${name}" plays the ${old.same} recording; give it a recording of its own by removing "same" from its entry first`);
  const fileName = name + extname(src).toLowerCase();
  const bytes = statSync(src).size;
  if (bytes > 15 * 1024 * 1024) fail('a recording can be at most 15 MB');
  copyFileSync(src, join(AMB, fileName));
  const measured = await measure(findBrowser(o.browser), { [name]: 'ambience/' + fileName });
  const r = measured[name];
  if (!r || r.error) { unlinkSync(join(AMB, fileName)); fail(`the browser could not use this recording: ${r ? r.error : 'no answer'}`); }
  index.files[name] = { file: 'ambience/' + fileName, gain: r.gain, from: r.from, to: r.to, bytes };
  follow(index, name);
  writeIndex(index);
  dropUnused(index);
  setCredit(name, `- **${name}** (\`${fileName}\`): ${(o.credit || 'credit to be added').replace(/\s+/g, ' ').trim()}`);
  console.log(`added "${name}": loop of ${r.seconds} s at ${r.lufs} LUFS, gain ${r.gain}${old ? ' (it replaces the one before)' : ''}.`);
  if (!o.credit) console.log('  Add its credit to src/ambience/CREDITS.md: who made it, where it is from, and its licence.');
  console.log('  Build again (node build.mjs) to put it in the packages.');
}
