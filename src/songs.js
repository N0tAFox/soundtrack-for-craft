// The "Add songs to a world" page (1.3.0). A world's maker fills in songs; the page keeps them in the extension's local
// storage until they are added, then builds one zip of Stored Soundtrack files (songs-core.js) for Craft's own
// Settings › CDF Import/Export. "Add to my world" leaves the zip in storage as songImport and opens that settings page;
// songs-import.js, on the Craft page, hands the zip to Craft's import box, and Craft shows its preview. The page itself
// sends nothing anywhere.
/* global api, WocsPacks, WocsSongs */

const S = WocsSongs;
const KEYS = { drafts: 'songDrafts', world: 'songWorld', folder: 'songFolder', words: 'songWords', job: 'songImport' };

const $ = (id) => document.getElementById(id);
const el = {
  address: $('world-address'), worldHint: $('world-hint'), folder: $('folder'), moodWords: $('mood-words'),
  modeWords: $('mode-words'), wordsReset: $('words-reset'), formTitle: $('form-title'), link: $('link'), name: $('name'),
  moods: $('moods'), modes: $('modes'), size: $('size'), intensity: $('intensity'), kept: $('kept'), tags: $('tags'),
  start: $('start'), end: $('end'), notes: $('notes'), avoid: $('avoid'), description: $('description'),
  enabled: $('enabled'), save: $('save'), cancel: $('cancel'), formNote: $('form-note'), formProblems: $('form-problems'),
  none: $('none'), songs: $('songs'), toWorld: $('to-world'), saveFile: $('save-file'), clear: $('clear'),
  readyNote: $('ready-note')
};

let drafts = [];
let vocab = { moods: [...S.MOODS], modes: [...S.MODES] };
let editing = null;              // the id of the song in the form, when it is being changed

function say(node, text, kind) {
  node.textContent = text || '';
  node.className = 'note' + (kind ? ' ' + kind : '');
}
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// ---- the form

function chips(box, choices, picked) {
  box.textContent = '';
  const all = [...choices];
  for (const p of picked) if (!all.some((c) => c.toLowerCase() === p.toLowerCase())) all.push(p);   // kept from an older list
  for (const word of all) {
    const label = document.createElement('label');
    const box2 = document.createElement('input');
    box2.type = 'checkbox';
    box2.value = word;
    box2.checked = picked.some((p) => p.toLowerCase() === word.toLowerCase());
    label.append(box2, word);
    box.append(label);
  }
}
const picked = (box) => [...box.querySelectorAll('input:checked')].map((i) => i.value);

function fillForm(song) {
  el.link.value = song ? song.link : '';
  el.name.value = song ? song.name : '';
  chips(el.moods, vocab.moods, song ? song.moods : []);
  chips(el.modes, vocab.modes, song ? song.modes || [] : []);
  el.size.value = song && song.size ? song.size : 'Underscore';
  el.intensity.value = song ? song.intensity : 'Moderate';
  el.kept.value = song && song.kept ? song.kept : 'any';
  el.tags.value = song ? (song.tags || []).join(', ') : '';
  el.start.value = song ? song.start || '' : '';
  el.end.value = song ? song.end || '' : '';
  el.notes.value = song ? song.selectionNotes || '' : '';
  el.avoid.value = song ? song.avoidWhen || '' : '';
  el.description.value = song ? song.description || '' : '';
  el.enabled.checked = song ? song.enabled !== false : true;
  el.formTitle.textContent = song ? `Change "${song.name}"` : 'Add a song';
  el.save.textContent = song ? 'Save changes' : 'Add to the list';
  el.cancel.hidden = !song;
  el.formProblems.hidden = true;
}

function readForm() {
  return {
    id: editing || newId(),
    link: el.link.value.trim(),
    name: el.name.value.trim(),
    moods: picked(el.moods),
    modes: picked(el.modes),
    size: el.size.value,
    intensity: el.intensity.value,
    kept: el.kept.value,
    tags: S.words(el.tags.value),
    start: el.start.value.trim(),
    end: el.end.value.trim(),
    selectionNotes: el.notes.value.trim(),
    avoidWhen: el.avoid.value.trim(),
    description: el.description.value.trim(),
    enabled: el.enabled.checked
  };
}

async function saveSong() {
  const song = readForm();
  const issues = S.problems(song);
  if (drafts.some((d) => d.id !== song.id && d.name.trim().toLowerCase() === song.name.toLowerCase())) issues.push('Another song in the list has this name.');
  if (issues.length) {
    el.formProblems.textContent = '';
    for (const p of issues) { const li = document.createElement('li'); li.textContent = p; el.formProblems.append(li); }
    el.formProblems.hidden = false;
    say(el.formNote, '');
    return;
  }
  const at = drafts.findIndex((d) => d.id === song.id);
  const list = [...drafts];
  if (at >= 0) list[at] = song; else list.push(song);
  await api.storage.local.set({ [KEYS.drafts]: list });
  drafts = list;
  say(el.formNote, `${at >= 0 ? 'Saved' : 'Added'} "${song.name}".`, 'good');
  editing = null;
  fillForm(null);
  draw();
}

// ---- the list

function facts(song) {
  const bits = [song.size, song.intensity, song.moods.join(', ')];
  if (song.modes && song.modes.length) bits.push(song.modes.join(', '));
  if (song.kept && song.kept !== 'any') bits.push({ reserve: 'only when named', opener: 'opening song', closer: 'closing song' }[song.kept]);
  const start = S.parseTime(song.start);
  const end = S.parseTime(song.end);
  if (start > 0 || end > 0) bits.push(`${S.timeText(start)}–${end > 0 ? S.timeText(end) : 'end'}`);
  if (song.enabled === false) bits.push('the GM may not pick it');
  return bits.filter(Boolean).join(' · ');
}

function draw() {
  el.songs.textContent = '';
  el.none.hidden = drafts.length > 0;
  for (const song of drafts) {
    const li = document.createElement('li');
    li.className = 'sound song';
    const top = document.createElement('div');
    top.className = 'top';
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = song.name;
    top.append(name);
    const link = document.createElement('div');
    link.className = 'link';
    link.textContent = song.link;
    const info = document.createElement('div');
    info.className = 'facts';
    info.textContent = facts(song);
    const controls = document.createElement('div');
    controls.className = 'controls';
    const edit = document.createElement('button');
    edit.textContent = 'Change';
    edit.addEventListener('click', () => { editing = song.id; fillForm(song); el.formTitle.scrollIntoView({ behavior: 'smooth' }); });
    const copy = document.createElement('button');
    copy.textContent = 'Copy JSON';
    const note = document.createElement('span');
    note.className = 'note';
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(JSON.stringify(S.songFile(song), null, 2));
        say(note, 'Copied: the fields of a Stored Soundtrack file.', 'good');
      } catch { say(note, "Your browser didn't allow copying.", 'bad'); }
    });
    const remove = document.createElement('button');
    remove.className = 'danger';
    remove.textContent = 'Remove';
    remove.addEventListener('click', async () => {
      drafts = drafts.filter((d) => d.id !== song.id);
      await api.storage.local.set({ [KEYS.drafts]: drafts });
      if (editing === song.id) { editing = null; fillForm(null); }
      draw();
    });
    controls.append(edit, copy, remove, note);
    const issues = S.problems(song);
    li.append(top, link, info, controls);
    if (issues.length) {
      const ul = document.createElement('ul');
      ul.className = 'problems';
      for (const p of issues) { const x = document.createElement('li'); x.textContent = p; ul.append(x); }
      li.append(ul);
    }
    el.songs.append(li);
  }
  el.toWorld.textContent = drafts.length ? `Add ${drafts.length} song${drafts.length === 1 ? '' : 's'} to my world` : 'Add to my world';
}

// ---- out to Craft

function readyBatch() {
  if (!drafts.length) { say(el.readyNote, 'Add a song to the list first.', 'bad'); return null; }
  const bad = drafts.filter((d) => S.problems(d).length);
  if (bad.length) { say(el.readyNote, `Fix ${bad.map((d) => `"${d.name || 'a song with no name'}"`).join(', ')} first (Change).`, 'bad'); return null; }
  return WocsPacks.zip(S.importEntries(drafts, el.folder.value));
}

const stamp = () => new Date().toISOString().slice(0, 10);

async function toWorld() {
  const world = S.worldOf(el.address.value);
  if (!world) { say(el.readyNote, "Put your world's address in at the top first.", 'bad'); el.address.focus(); return; }
  const bytes = readyBatch();
  if (!bytes) return;
  await api.storage.local.set({
    [KEYS.job]: { project: world.id, b64: WocsPacks.toBase64(bytes), count: drafts.length, fileName: `soundtrack-songs-${stamp()}.zip`, at: Date.now() }
  });
  try {
    await api.tabs.create({ url: S.importPage(world) });
    say(el.readyNote, "Opened your world's import page in Craft with the songs loaded. Check the preview there and confirm it; then clear this list.", 'good');
  } catch {
    say(el.readyNote, "The import page didn't open. Use Save as a file and drop it on Settings › CDF Import/Export.", 'bad');
  }
}

function saveFile() {
  const bytes = readyBatch();
  if (!bytes) return;
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `soundtrack-songs-${stamp()}.zip`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  say(el.readyNote, "Saved. Drop the file on your world's Settings › CDF Import/Export in Craft, check the preview, and confirm it.", 'good');
}

async function clearAll() {
  if (!drafts.length || !confirm(`Clear all ${drafts.length} song${drafts.length === 1 ? '' : 's'} from the list? Songs already added to your world stay there.`)) return;
  drafts = [];
  await api.storage.local.set({ [KEYS.drafts]: [] });
  editing = null;
  fillForm(null);
  draw();
  say(el.readyNote, '');
}

// ---- the world and its words

function showWorld() {
  const text = el.address.value.trim();
  const world = S.worldOf(text);
  el.worldHint.textContent = !text
    ? "Open your world in Craft and copy the address from the browser's address bar."
    : world ? 'Found your world.' : "That isn't a Craft world's address: it should have /projects/ and a long id in it.";
  el.worldHint.style.color = text && !world ? '#f3a3a7' : '';
}

async function saveWords() {
  const moods = S.words(el.moodWords.value);
  const modes = S.words(el.modeWords.value);
  vocab = { moods: moods.length ? moods : [...S.MOODS], modes: modes.length ? modes : [...S.MODES] };
  await api.storage.local.set({ [KEYS.words]: vocab });
  const song = readForm();
  chips(el.moods, vocab.moods, song.moods);
  chips(el.modes, vocab.modes, song.modes);
}

// ---- wiring

el.save.addEventListener('click', saveSong);
el.cancel.addEventListener('click', () => { editing = null; fillForm(null); say(el.formNote, ''); });
el.toWorld.addEventListener('click', toWorld);
el.saveFile.addEventListener('click', saveFile);
el.clear.addEventListener('click', clearAll);
el.link.addEventListener('change', () => {
  const t = S.startOf(el.link.value);
  if (t > 0 && !el.start.value.trim()) el.start.value = S.timeText(t);
  say(el.formNote, el.link.value.trim() && !S.videoIdOf(el.link.value) ? "That isn't a single YouTube video's link." : '', 'bad');
});
el.address.addEventListener('input', showWorld);
el.address.addEventListener('change', () => {
  const world = S.worldOf(el.address.value);
  api.storage.local.set({ [KEYS.world]: { address: el.address.value.trim(), ...(world || {}) } });
});
el.folder.addEventListener('change', () => api.storage.local.set({ [KEYS.folder]: S.folderPath(el.folder.value) }));
el.moodWords.addEventListener('change', saveWords);
el.modeWords.addEventListener('change', saveWords);
el.wordsReset.addEventListener('click', () => {
  el.moodWords.value = S.MOODS.join(', ');
  el.modeWords.value = S.MODES.join(', ');
  saveWords();
});

api.storage.local.get([KEYS.drafts, KEYS.world, KEYS.folder, KEYS.words]).then((got) => {
  drafts = Array.isArray(got[KEYS.drafts]) ? got[KEYS.drafts].filter((d) => d && typeof d === 'object' && d.id) : [];
  const w = got[KEYS.words];
  if (w && Array.isArray(w.moods) && w.moods.length) vocab.moods = w.moods;
  if (w && Array.isArray(w.modes) && w.modes.length) vocab.modes = w.modes;
  el.moodWords.value = vocab.moods.join(', ');
  el.modeWords.value = vocab.modes.join(', ');
  el.address.value = (got[KEYS.world] && got[KEYS.world].address) || '';
  el.folder.value = typeof got[KEYS.folder] === 'string' ? got[KEYS.folder] : '';
  showWorld();
  fillForm(null);
  draw();
});
