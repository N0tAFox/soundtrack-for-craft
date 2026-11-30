// The "Your own sounds" page (1.3.0): add a recording for the ambience, hear it, nudge it, try it in the game, delete
// it, and save or load sound packs. Everything stays in the extension's local storage in this browser:
//   ownSounds            the list: [{ name, file, type, bytes, gain, from, to, seconds, lufs, nudge, credit, pack, added, cut }]
//   ownSound:<name>      the recording itself, as base64 (extension storage cannot hold raw bytes in every browser)
// A recording is measured here with the same code the installer uses for the bundled sounds (WocsAmbience.math.analyse),
// so it plays at the same soft loudness. This page makes no network request.
/* global api, WocsAmbience, WocsPacks */

const A = WocsAmbience.math;
const P = WocsPacks;
const OWN_LIST = 'ownSounds';
const OWN_KEY = 'ownSound:';
const MIN_LOOP_S = 6;            // shorter than this, a loop comes round so fast that it is heard as a loop
const MIN_SHOT_S = 0.3;
const KEEP_WHOLE_S = 240;        // a longer recording keeps only the part the loop uses (as WAV), so games stay light
const BUILT_IN = {
  wind: 'wind', rain: 'rain', storm: 'a storm (rain with thunder now and then)', thunder: 'thunder (a roll now and then)',
  birds: 'birds', insects: 'insects at night', fire: 'a fire', crowd: 'a crowd', street: 'the street',
  hall: 'a full hall', water: 'running water', sea: 'the sea', forest: 'the forest', room: 'a quiet room'
};

const $ = (id) => document.getElementById(id);
const el = {
  file: $('add-file'), as: $('add-as'), builtins: $('add-builtins'), nameField: $('name-field'), name: $('add-name'),
  credit: $('add-credit'), go: $('add-go'), note: $('add-note'), list: $('list'), empty: $('empty'),
  packName: $('pack-name'), packBy: $('pack-by'), packSave: $('pack-save'), packFile: $('pack-file'),
  packNote: $('pack-note'), usage: $('usage')
};

let sounds = [];
let bundled = null;              // the names this build carries a recording for
let previewing = null;
let busy = false;
const outOfPack = new Set();     // sounds the listener unticked for the next pack
const nudgeTimers = new Map();

function say(node, text, kind) {
  node.textContent = text || '';
  node.className = 'note' + (kind ? ' ' + kind : '');
}
const mb = (bytes) => (bytes / 1048576).toFixed(bytes < 10 * 1048576 ? 1 : 0) + ' MB';
const pause = () => new Promise((r) => setTimeout(r, 30));   // lets "Measuring…" paint before the work starts

async function readList() {
  const got = await api.storage.local.get(OWN_LIST);
  const list = got && got[OWN_LIST];
  sounds = Array.isArray(list) ? list.filter((s) => s && P.checkName(s.name).ok) : [];
  sounds.sort((a, b) => a.name.localeCompare(b.name));
}

// Writes the list and any recordings in one go, so a game tab never sees a sound listed without its file.
async function store(list, files = {}) {
  const write = { [OWN_LIST]: list };
  for (const [name, b64] of Object.entries(files)) write[OWN_KEY + name] = b64;
  await api.storage.local.set(write);
}

function decodeAt(bytes) {
  const ctx = new OfflineAudioContext(2, A.RATE, A.RATE);   // the rate the game decodes at, so the numbers hold there
  return ctx.decodeAudioData(bytes.slice().buffer);           // decodeAudioData takes the buffer away: hand it a copy
}

// Decodes and measures a recording for the sound `name`. Returns what is stored for it, or throws a plain reason.
async function prepareSound(bytes, name, fileName, type) {
  let raw;
  try { raw = await decodeAt(bytes); } catch {
    throw new Error("Your browser can't read this file as audio. OGG or MP3 are the safest.");
  }
  const shot = name === 'thunder';
  if (raw.duration < (shot ? MIN_SHOT_S : MIN_LOOP_S)) {
    throw new Error(shot ? 'This recording is too short.' : `This recording is ${raw.duration.toFixed(1)} seconds long; a looping sound needs at least ${MIN_LOOP_S}.`);
  }
  const m = A.analyse(raw, { oneShot: shot });
  if (!(m.lufs > -70)) throw new Error('This recording is silent, or nearly.');
  let data = bytes;
  let from = m.from;
  let to = m.to;
  let file = P.baseName(fileName) || `${name}.${P.extOf(fileName, type)}`;
  let fileType = P.typeOf(fileName, type);
  let cut = false;
  if (raw.duration > KEEP_WHOLE_S) {
    const a = Math.round(from * raw.sampleRate);
    const b = Math.round(to * raw.sampleRate);
    const parts = [];
    for (let c = 0; c < raw.numberOfChannels; c++) parts.push(raw.getChannelData(c).subarray(a, b));
    data = P.wav(parts, raw.sampleRate);
    to = Number((to - from).toFixed(2));
    from = 0;
    file = `${name}.wav`;
    fileType = 'audio/wav';
    cut = true;
  }
  return {
    record: { name, file, type: fileType, bytes: data.length, gain: m.gain, from, to, seconds: m.seconds, lufs: m.lufs, nudge: 0, credit: '', pack: null, added: Date.now(), cut },
    b64: P.toBase64(data)
  };
}

// ---- adding one sound

function chosenName() {
  if (el.as.value) return P.checkName(el.as.value);
  return P.checkName(el.name.value);
}

async function addSound() {
  if (busy) return;
  const file = el.file.files && el.file.files[0];
  if (!file) return say(el.note, 'Choose a recording first.', 'bad');
  if (file.size > P.MAX_SOUND_BYTES) return say(el.note, `This file is ${mb(file.size)}; a sound can be at most ${mb(P.MAX_SOUND_BYTES)}.`, 'bad');
  const check = chosenName();
  if (!check.ok) return say(el.note, check.why, 'bad');
  const name = check.name;
  if (sounds.some((s) => s.name === name) && !confirm(`You already have a sound called "${name}". Replace it with this recording?`)) return;
  busy = true;
  el.go.disabled = true;
  say(el.note, 'Measuring…');
  await pause();
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const made = await prepareSound(bytes, name, file.name, file.type);
    made.record.credit = P.cleanCredit(el.credit.value);
    const old = sounds.find((s) => s.name === name);
    if (old) made.record.nudge = old.nudge || 0;
    await store([...sounds.filter((s) => s.name !== name), made.record], { [name]: made.b64 });
    outOfPack.delete(name);
    const kind = BUILT_IN[name] ? `It replaces the built-in ${name}.` : 'A world can ask for it by this name.';
    say(el.note, `Added "${name}". ${made.record.cut ? 'The recording is long, so only the part that loops was kept. ' : ''}${kind}`, 'good');
    el.file.value = '';
    el.name.value = '';
    el.credit.value = '';
  } catch (e) {
    say(el.note, quota(e) || e.message, 'bad');
  } finally {
    busy = false;
    el.go.disabled = false;
  }
}

function quota(e) {
  return /quota|QUOTA_BYTES|exceeded/i.test(String(e && e.message)) ? 'Your browser has no room left for this sound.' : null;
}

// ---- one sound's controls

async function ambienceVolume() {
  try {
    const { ambienceVolume: v } = await api.storage.local.get('ambienceVolume');
    return typeof v === 'number' ? v : 40;
  } catch { return 40; }
}

async function togglePreview(name) {
  if (previewing === name) {
    previewing = null;
    WocsAmbience.render({ layers: [], playing: false }, false, 0, null);
  } else {
    previewing = name;
    WocsAmbience.render({ layers: [name], volume: await ambienceVolume(), noSudden: false, playing: true, preview: true }, false, 0, null);
  }
  draw();
}

async function tryInGame(name, note) {
  try {
    const res = await api.runtime.sendMessage({ type: 'wocs:try', layer: name });
    say(note, res && res.playing ? `Playing "${name}" in your game for a minute.` : 'Open a game in Craft first, with the soundtrack on.', res && res.playing ? 'good' : 'bad');
  } catch {
    say(note, 'Open a game in Craft first, with the soundtrack on.', 'bad');
  }
}

function nudge(name, value) {
  clearTimeout(nudgeTimers.get(name));
  nudgeTimers.set(name, setTimeout(async () => {
    nudgeTimers.delete(name);
    const list = sounds.map((s) => (s.name === name ? { ...s, nudge: value } : s));
    await store(list);
  }, 250));
}

async function remove(name) {
  if (!confirm(`Delete your sound "${name}"? This can't be undone.${BUILT_IN[name] ? ` The built-in ${name} comes back.` : ''}`)) return;
  if (previewing === name) await togglePreview(name);
  await store(sounds.filter((s) => s.name !== name));          // the list first: nothing then asks for the file
  await api.storage.local.remove(OWN_KEY + name);
}

const nudgeText = (v) => (v === 0 ? 'as measured' : `${v > 0 ? '+' : '−'}${Math.abs(v)} dB`);
const builtInLabel = (name) => (BUILT_IN[name] === name ? name : `${name} — ${BUILT_IN[name]}`);

function draw() {
  el.list.textContent = '';
  el.empty.hidden = sounds.length > 0;
  for (const s of sounds) {
    const li = document.createElement('li');
    li.className = 'sound';

    const top = document.createElement('div');
    top.className = 'top';
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = s.name;
    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = BUILT_IN[s.name] ? `replaces the built-in ${s.name}` : 'new sound';
    const meta = document.createElement('span');
    meta.className = 'meta';
    meta.textContent = `${mb(s.bytes || 0)} · ${s.name === 'thunder' ? 'one-shot' : 'loop'} of ${Math.round(s.seconds || 0)} s`;
    top.append(name, tag, meta);
    li.append(top);

    const creditText = [s.credit, s.pack ? `from the pack "${s.pack}"` : ''].filter(Boolean).join(' · ');
    if (creditText) {
      const credit = document.createElement('div');
      credit.className = 'credit';
      credit.textContent = creditText;
      li.append(credit);
    }

    const controls = document.createElement('div');
    controls.className = 'controls';
    const play = document.createElement('button');
    play.textContent = previewing === s.name ? '■ Stop' : '▶ Preview';
    play.addEventListener('click', () => togglePreview(s.name));
    const tryBtn = document.createElement('button');
    tryBtn.textContent = 'Try in game';
    const note = document.createElement('span');
    note.className = 'note';
    tryBtn.addEventListener('click', () => tryInGame(s.name, note));

    const nudgeBox = document.createElement('label');
    nudgeBox.className = 'nudge';
    const range = document.createElement('input');
    range.type = 'range';
    range.min = String(A.NUDGE_DB[0]);
    range.max = String(A.NUDGE_DB[1]);
    range.step = '1';
    range.value = String(s.nudge || 0);
    range.setAttribute('aria-label', `How loud ${s.name} is`);
    const out = document.createElement('output');
    out.textContent = nudgeText(s.nudge || 0);
    range.addEventListener('input', () => { out.textContent = nudgeText(Number(range.value)); nudge(s.name, Number(range.value)); });
    nudgeBox.append('Softer', range, 'Louder', out);

    const del = document.createElement('button');
    del.className = 'danger';
    del.textContent = 'Delete';
    del.addEventListener('click', () => remove(s.name));

    const inPack = document.createElement('label');
    inPack.className = 'inpack';
    const tick = document.createElement('input');
    tick.type = 'checkbox';
    tick.checked = !outOfPack.has(s.name);
    tick.addEventListener('change', () => { if (tick.checked) outOfPack.delete(s.name); else outOfPack.add(s.name); });
    inPack.append(tick, ' in a pack');

    controls.append(play, tryBtn, nudgeBox, del, inPack, note);
    li.append(controls);
    el.list.append(li);
  }
  const total = sounds.reduce((n, s) => n + (s.bytes || 0), 0);
  el.usage.textContent = sounds.length
    ? `Your sounds take ${mb(total)} of this browser's storage. Removing the extension removes them too.`
    : 'Your sounds will be kept in this browser only. Removing the extension removes them too.';
  for (const option of el.builtins.children) {
    const mine = sounds.some((s) => s.name === option.value);
    const none = bundled && !bundled.includes(option.value);
    option.textContent = `${builtInLabel(option.value)}${mine ? ' (yours now)' : none ? ' (none in this build yet)' : ''}`;
  }
}

// ---- packs

function slug(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
}

function download(bytes, fileName) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

async function savePack() {
  const chosen = sounds.filter((s) => !outOfPack.has(s.name));
  if (!chosen.length) return say(el.packNote, sounds.length ? 'Tick at least one sound for the pack.' : 'Add a sound first.', 'bad');
  const name = P.cleanCredit(el.packName.value).slice(0, 80);
  if (!name) return say(el.packNote, 'Give the pack a name.', 'bad');
  say(el.packNote, 'Packing…');
  await pause();
  try {
    const got = await api.storage.local.get(chosen.map((s) => OWN_KEY + s.name));
    const items = chosen.map((s) => ({ name: s.name, file: s.file, type: s.type, credit: s.credit, nudge: s.nudge || 0, data: P.fromBase64(got[OWN_KEY + s.name] || '') }));
    const missing = items.filter((s) => !s.data.length).map((s) => s.name);
    if (missing.length) throw new Error(`The recording for ${missing.join(', ')} is missing; add it again.`);
    const bytes = P.makePack({ name, by: el.packBy.value }, items);
    download(bytes, `${slug(name) || 'sounds'}.zip`);
    say(el.packNote, `Saved "${name}" with ${items.length} sound${items.length === 1 ? '' : 's'} (${mb(bytes.length)}).`, 'good');
  } catch (e) {
    say(el.packNote, e.message, 'bad');
  }
}

async function loadPack() {
  if (busy) return;
  const file = el.packFile.files && el.packFile.files[0];
  if (!file) return;
  if (file.size > P.MAX_PACK_BYTES) return say(el.packNote, `This file is ${mb(file.size)}; a pack can be at most ${mb(P.MAX_PACK_BYTES)}.`, 'bad');
  busy = true;
  say(el.packNote, 'Opening the pack…');
  await pause();
  try {
    const pack = P.readPack(await P.unzip(new Uint8Array(await file.arrayBuffer())));
    const skipped = [...pack.skipped];
    if (!pack.sounds.length) throw new Error('There are no sounds in this pack' + (skipped.length ? ` (${skipped.map((s) => `${s.name}: ${s.why}`).join('; ')}).` : '.'));
    const clash = pack.sounds.filter((s) => sounds.some((x) => x.name === s.name));
    let replace = true;
    if (clash.length) {
      replace = confirm(`This pack has ${clash.length === 1 ? 'a sound' : 'sounds'} you already have: ${clash.map((s) => s.name).join(', ')}.\n\nOK replaces yours with the pack's. Cancel keeps yours and loads the rest.`);
    }
    const label = pack.name || P.baseName(file.name).replace(/\.zip$/i, '');
    const list = [...sounds];
    const files = {};
    const loaded = [];
    for (const s of pack.sounds) {
      if (!replace && clash.includes(s)) { skipped.push({ name: s.name, why: 'you kept yours' }); continue; }
      say(el.packNote, `Measuring ${s.name}…`);
      await pause();
      try {
        const made = await prepareSound(s.data, s.name, s.file, '');
        made.record.credit = s.credit;
        made.record.nudge = s.nudge;
        made.record.pack = label;
        const at = list.findIndex((x) => x.name === s.name);
        if (at >= 0) list.splice(at, 1);
        list.push(made.record);
        files[s.name] = made.b64;
        loaded.push(s.name);
        outOfPack.delete(s.name);
      } catch (e) {
        skipped.push({ name: s.name, why: e.message });
      }
    }
    if (loaded.length) await store(list, files);
    const left = skipped.length ? ` Left out: ${skipped.map((s) => `${s.name} (${s.why})`).join('; ')}.` : '';
    say(el.packNote, loaded.length ? `Loaded ${loaded.length} sound${loaded.length === 1 ? '' : 's'} from "${label}": ${loaded.join(', ')}.${left}` : `Nothing was loaded.${left}`, loaded.length ? 'good' : 'bad');
  } catch (e) {
    say(el.packNote, quota(e) || e.message, 'bad');
  } finally {
    busy = false;
    el.packFile.value = '';
  }
}

// ---- wiring

for (const name of Object.keys(BUILT_IN)) {
  const o = document.createElement('option');
  o.value = name;
  o.textContent = builtInLabel(name);
  el.builtins.append(o);
}
el.as.addEventListener('change', () => { el.nameField.hidden = !!el.as.value; });
el.file.addEventListener('change', () => {
  const file = el.file.files && el.file.files[0];
  if (file && !el.as.value && !el.name.value) el.name.value = P.nameFromFile(file.name) || '';
  say(el.note, '');
});
el.go.addEventListener('click', addSound);
el.packSave.addEventListener('click', savePack);
el.packFile.addEventListener('change', loadPack);

// A change made here or in another tab. A nudge alone does not redraw: that would pull the slider out from under the
// listener's pointer while they are still moving it.
const shape = (list) => JSON.stringify(list.map(({ nudge: _n, ...rest }) => rest));
api.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !(OWN_LIST in changes)) return;
  const before = shape(sounds);
  readList().then(() => {
    if (previewing && !sounds.some((s) => s.name === previewing)) togglePreview(previewing);
    else if (shape(sounds) !== before) draw();
  });
});

fetch(api.runtime.getURL('ambience/index.json'))
  .then((r) => (r.ok ? r.json() : {}))
  .then((index) => { bundled = Object.keys((index && index.files) || {}); })
  .catch(() => { bundled = []; })
  .finally(() => readList().then(draw));
