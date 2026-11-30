/* global api */

const el = {
  dot: document.getElementById('dot'),
  name: document.getElementById('cue-name'),
  status: document.getElementById('cue-status'),
  error: document.getElementById('cue-error'),
  volume: document.getElementById('volume'),
  volVal: document.getElementById('vol-val'),
  opacity: document.getElementById('opacity'),
  opacityVal: document.getElementById('opacity-val'),
  enabled: document.getElementById('enabled'),
  pauseHidden: document.getElementById('pause-hidden'),
  autoPopout: document.getElementById('auto-popout'),
  hideCraft: document.getElementById('hide-craft'),
  playerMode: document.getElementById('player-mode'),   // personal build only
  diag: document.getElementById('diag'),
  diagOut: document.getElementById('diag-out'),
  // 1.1.0
  next: document.getElementById('next'),
  pickOpen: document.getElementById('pick-open'),
  release: document.getElementById('release'),
  note: document.getElementById('action-note'),
  picker: document.getElementById('picker'),
  pickSearch: document.getElementById('pick-search'),
  pickList: document.getElementById('pick-list'),
  pickLink: document.getElementById('pick-link'),
  pickLinkGo: document.getElementById('pick-link-go'),
  keepPick: document.getElementById('keep-pick'),
  musicAmount: document.getElementById('music-amount'),
  fade: document.getElementById('fade'),
  ambienceOn: document.getElementById('ambience-on'),
  ambienceNow: document.getElementById('ambience-now'),
  ambienceVolume: document.getElementById('ambience-volume'),
  ambVal: document.getElementById('amb-val'),
  noSudden: document.getElementById('no-sudden'),
  trySound: document.getElementById('try-sound'),       // 1.2.0
  tryHint: document.getElementById('try-hint'),
  ownSounds: document.getElementById('own-sounds'),     // 1.3.0
  addSongs: document.getElementById('add-songs')        // 1.3.0
};

const LAYER_NAMES = {
  wind: 'wind', rain: 'rain', storm: 'a storm', thunder: 'thunder', birds: 'birds', insects: 'insects at night',
  fire: 'a fire', crowd: 'a crowd', street: 'the street', hall: 'a full hall', water: 'running water',
  sea: 'the sea', forest: 'the forest', room: 'a quiet room'
};
const MOOD_ORDER = ['Tense', 'Peaceful', 'Chaotic', 'Melancholic', 'Mysterious', 'Desperate', 'Hopeful', 'Eerie', 'Grief', 'Dread', 'Awe', 'Resolve', 'Tender', 'Triumph'];
const SIZE_NAMES = { Score: 'big', Spotlight: 'spotlight', Underscore: 'quiet' };
let lastState = null;
let ambienceHeld = false;
let installedLayers = null;   // what this build carries, read from its own ambience/index.json

const ERROR_TEXT = {
  2: 'YouTube rejected the video id.',
  5: 'The HTML5 player could not play this video.',
  100: 'Video removed or private.',
  101: 'The uploader disabled embedding. Replace this cue.',
  150: 'The uploader disabled embedding. Replace this cue.',
  153: 'YouTube could not identify the embedder.'
};

let hasSiteAccess = true;

// Held while the user is actually dragging the volume slider, so paint() does
// not overwrite the thumb from under them. Declared up here because paint()
// reads it — leaving it beside the listeners further down works only by
// accident of the current call order. Keyboard use never sets it: arrow keys
// fire `input` discretely and the repaint agrees with them anyway.
let volumeHeld = false;

function paint(state) {
  // Report what the PLAYER says, not what we asked for. A boolean we set
  // ourselves tells us nothing about whether sound is coming out.
  const r = state.player?.reported ?? {};
  const audible = r.playerState === 1 && r.muted === false;

  lastState = state;
  const playing = state.playing;
  if (state.cue) {
    el.name.textContent = playing?.mine ? '♪ ' + (playing.label || 'Your pick') : state.cue.label || state.cue.videoId || 'Ambience only';

    if (playing?.heldBack) {
      el.status.textContent = state.musicAmount === 'off'
        ? 'Music off — ambience only'
        : 'Held back — a quiet moment (you chose Big moments only)';
    } else if (state.cue.videoId === null && !playing?.mine) {
      el.status.textContent = 'No music right now — a quiet moment';
    } else if (playing?.mine && state.owner && state.player?.iframeMounted) {
      el.status.textContent = state.override?.keep ? 'Your pick — kept until you go back' : 'Your pick — until the game changes the music';
    } else if (!state.owner) {
      el.status.textContent = state.pauseWhenHidden
        ? 'Paused — the game tab is not in front'
        : 'Waiting for a game tab';
    } else if (!state.player?.iframeMounted) {
      el.status.textContent = 'Starting…';
    } else if (state.player?.userPaused) {
      // Distinguish a deliberate pause from a broken one — otherwise it just
      // looks like the extension stopped working.
      el.status.textContent = 'Paused by you — press play on the player';
    } else if (state.player?.halfVisible === false) {
      // RMF: playback must not start until more than half the player is visible.
      el.status.textContent = 'Paused — the player is off screen';
    } else if (audible) {
      el.status.textContent = state.cue.status +
        (state.cueSource === 'cache' ? ' (remembered)' : '');
    } else {
      el.status.textContent = `${state.cue.status} — starting…`;
    }
  } else if (state.tabCount === 0) {
    if (!hasSiteAccess) {
      el.name.textContent = 'Site access is off for craftrpgs.com';
      el.status.textContent = 'Enable it for this extension, then reload';
    } else {
      el.name.textContent = 'No Craft tab connected';
      el.status.textContent = 'Reload the Craft page';
    }
  } else {
    el.name.textContent = 'No cue detected';
    el.status.textContent = 'Open the Active Soundtrack in Craft';
  }

  // refresh() repaints every 2s. Writing to the slider mid-drag yanks the thumb
  // back to whatever the background last confirmed, which reads as the control
  // fighting you. Leave it alone while it is being held.
  if (!volumeHeld) {
    el.volume.value = state.volume;
    el.volVal.value = state.volume;
  }
  el.enabled.checked = state.enabled;
  // Absent from store builds — build.mjs strips the row.
  if (el.pauseHidden) el.pauseHidden.checked = state.pauseWhenHidden;

  // 1.1.0 controls.
  el.next.disabled = !state.cue || !state.nextAvailable;
  el.release.hidden = !state.override;
  el.keepPick.checked = !!state.keepPick;
  el.musicAmount.value = state.musicAmount || 'all';
  el.fade.checked = state.fade !== false;
  el.ambienceOn.checked = state.ambienceOn !== false;
  el.noSudden.checked = !!state.noSudden;
  if (!ambienceHeld) {
    el.ambienceVolume.value = state.ambienceVolume ?? 40;
    el.ambVal.value = state.ambienceVolume ?? 40;
  }
  const layers = state.cue?.ambience || [];
  const missing = installedLayers ? layers.filter((l) => !installedLayers.includes(l)) : [];
  if (installedLayers && installedLayers.length === 0) el.ambienceNow.textContent = 'No ambience sounds installed in this build yet';
  else if (state.tryLayer) el.ambienceNow.textContent = 'Trying: ' + (LAYER_NAMES[state.tryLayer] || state.tryLayer);
  else if (!state.cue) el.ambienceNow.textContent = 'Wind, a fire, a crowd… softly, below the music';
  else el.ambienceNow.textContent = layers.length ? 'Now: ' + layers.map((l) => (LAYER_NAMES[l] || l) + (missing.includes(l) ? ' (not installed)' : '')).join(', ') : 'Now: nothing';
  if (document.activeElement !== el.trySound) el.trySound.value = state.tryLayer || '';

  el.dot.className = 'dot' + (audible ? ' on' : state.lastError ? ' warn' : '');

  if (state.lastError) {
    el.error.hidden = false;
    el.error.textContent = ERROR_TEXT[state.lastError] || `Player error ${state.lastError}.`;
  } else {
    el.error.hidden = true;
  }
}

async function refresh() {
  const state = await api.runtime.sendMessage({ type: 'wocs:get-state' });
  if (state) paint(state);
}

el.volume.addEventListener('pointerdown', () => { volumeHeld = true; });
el.volume.addEventListener('pointerup', () => { volumeHeld = false; });
el.volume.addEventListener('pointercancel', () => { volumeHeld = false; });

el.volume.addEventListener('input', () => {
  el.volVal.value = el.volume.value;
  api.runtime.sendMessage({ type: 'wocs:set-volume', volume: Number(el.volume.value) });
});

el.opacity.addEventListener('input', () => {
  el.opacityVal.value = el.opacity.value + '%';
  api.storage.local.set({ playerOpacity: Number(el.opacity.value) });
});

el.enabled.addEventListener('change', async () => {
  const res = await api.runtime.sendMessage({
    type: 'wocs:set-enabled', enabled: el.enabled.checked
  });
  if (res?.state) paint(res.state);
});

// Store builds have no such control; the background refuses the message there
// regardless, so this is belt and braces rather than the guard itself.
el.pauseHidden?.addEventListener('change', async () => {
  const res = await api.runtime.sendMessage({
    type: 'wocs:set-pause-hidden', on: el.pauseHidden.checked
  });
  if (res?.state) paint(res.state);
  setTimeout(refresh, 500);
});

// Written straight to storage; the content script watches storage.onChanged, so
// these apply without a background round-trip.
el.autoPopout.addEventListener('change', () => {
  api.storage.local.set({ autoPopout: el.autoPopout.checked });
});

el.hideCraft.addEventListener('change', () => {
  api.storage.local.set({ hideCraftPopout: el.hideCraft.checked });
});

// Absent from store builds — build.mjs strips the row, so guard the wiring.
el.playerMode?.addEventListener('change', () => {
  api.storage.local.set({ playerMode: el.playerMode.value });
});

// ---------------------------------------------------------------------------
// 1.1.0: Next, the song picker, a pasted link, and the listener's own settings.
// ---------------------------------------------------------------------------
function note(text) {
  el.note.textContent = text || '';
  el.note.hidden = !text;
}

function setting(key, value) {
  return api.runtime.sendMessage({ type: 'wocs:set', key, value }).then(() => refresh());
}

el.next.addEventListener('click', async () => {
  const res = await api.runtime.sendMessage({ type: 'wocs:next' });
  note(res?.ok ? '' : 'No other songs for this moment.');
  refresh();
});

el.release.addEventListener('click', async () => {
  await api.runtime.sendMessage({ type: 'wocs:release' });
  note('');
  refresh();
});

// The world's song list, grouped by each song's first mood. Built when the picker opens or the search changes,
// never by the 2-second repaint, so it does not jump under the pointer.
function drawPicker() {
  const library = lastState?.library || [];
  const q = el.pickSearch.value.trim().toLowerCase();
  el.pickList.textContent = '';
  if (!library.length) {
    const p = document.createElement('div');
    p.className = 'pick-note';
    p.textContent = 'The song list comes from the game. Open a game in Craft, and it appears here once the soundtrack sheet has loaded.';
    el.pickList.appendChild(p);
    return;
  }
  const groups = new Map();
  for (const t of library) {
    if (q && !t.name.toLowerCase().includes(q)) continue;
    const g = t.moods[0] || 'Other';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(t);
  }
  const order = [...groups.keys()].sort((a, b) => {
    const ia = MOOD_ORDER.indexOf(a), ib = MOOD_ORDER.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  // The current moment's mood first: the likeliest thing to want.
  const mood = lastState?.cue?.mood;
  if (mood && groups.has(mood)) order.splice(order.indexOf(mood), 1), order.unshift(mood);
  for (const g of order) {
    const h = document.createElement('h2');
    h.textContent = g;
    el.pickList.appendChild(h);
    for (const t of groups.get(g)) {
      const b = document.createElement('button');
      b.textContent = t.name + ' ';
      const s = document.createElement('span');
      s.className = 'size';
      s.textContent = '· ' + (SIZE_NAMES[t.size] || 'quiet');
      b.appendChild(s);
      b.addEventListener('click', async () => {
        const res = await api.runtime.sendMessage({ type: 'wocs:pick', videoId: t.videoId, name: t.name });
        note(res?.ok ? '' : 'That song could not be played.');
        el.picker.hidden = true;
        refresh();
      });
      el.pickList.appendChild(b);
    }
  }
  if (!el.pickList.children.length) {
    const p = document.createElement('div');
    p.className = 'pick-note';
    p.textContent = 'No song by that name.';
    el.pickList.appendChild(p);
  }
}

el.pickOpen.addEventListener('click', () => {
  el.picker.hidden = !el.picker.hidden;
  if (!el.picker.hidden) { drawPicker(); el.pickSearch.focus(); }
});
el.pickSearch.addEventListener('input', drawPicker);

async function playLink() {
  const url = el.pickLink.value.trim();
  if (!url) return;
  const res = await api.runtime.sendMessage({ type: 'wocs:pick-link', url });
  if (res?.ok) { el.pickLink.value = ''; el.picker.hidden = true; note(''); }
  else note("That isn't a YouTube link.");
  refresh();
}
el.pickLinkGo.addEventListener('click', playLink);
el.pickLink.addEventListener('keydown', (e) => { if (e.key === 'Enter') playLink(); });

el.keepPick.addEventListener('change', () => setting('keepPick', el.keepPick.checked));
el.musicAmount.addEventListener('change', () => setting('musicAmount', el.musicAmount.value));
el.fade.addEventListener('change', () => setting('fade', el.fade.checked));
el.ambienceOn.addEventListener('change', () => setting('ambienceOn', el.ambienceOn.checked));
el.noSudden.addEventListener('change', () => setting('noSudden', el.noSudden.checked));

// 1.2.0: hear one ambience sound in the game tab, under the music that is playing there. 1.3.0: the listener's own
// sounds are in the list too (an own sound with a built-in name is marked as theirs), and count as installed.
Promise.all([
  fetch(api.runtime.getURL('ambience/index.json')).then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
  api.storage.local.get('ownSounds').catch(() => ({}))
]).then(([index, got]) => {
  const bundled = Object.keys((index && index.files) || {});
  const own = (Array.isArray(got && got.ownSounds) ? got.ownSounds : []).map((s) => s && s.name).filter((n) => typeof n === 'string' && /^[a-z]{2,12}$/.test(n));
  installedLayers = [...new Set([...bundled, ...own])];
  for (const layer of installedLayers) {
    const o = document.createElement('option');
    o.value = layer;
    o.textContent = (LAYER_NAMES[layer] || layer) + (own.includes(layer) ? ' (yours)' : '');
    el.trySound.appendChild(o);
  }
  refresh();
}).catch(() => { installedLayers = []; });

el.ownSounds.addEventListener('click', () => {
  Promise.resolve(api.tabs.create({ url: api.runtime.getURL('sounds.html') })).catch(() => {}).finally(() => window.close());
});
el.addSongs.addEventListener('click', () => {
  Promise.resolve(api.tabs.create({ url: api.runtime.getURL('songs.html') })).catch(() => {}).finally(() => window.close());
});
el.trySound.addEventListener('change', async () => {
  const layer = el.trySound.value;
  const res = await api.runtime.sendMessage({ type: 'wocs:try', layer: layer || null });
  el.tryHint.textContent = layer && res && !res.playing ? 'Open a game in Craft first, with the soundtrack on' : 'Hear it in your game for a minute';
  refresh();
});
el.ambienceVolume.addEventListener('pointerdown', () => { ambienceHeld = true; });
el.ambienceVolume.addEventListener('pointerup', () => { ambienceHeld = false; });
el.ambienceVolume.addEventListener('pointercancel', () => { ambienceHeld = false; });
el.ambienceVolume.addEventListener('input', () => {
  el.ambVal.value = el.ambienceVolume.value;
  api.runtime.sendMessage({ type: 'wocs:set', key: 'ambienceVolume', value: Number(el.ambienceVolume.value) });
});

el.diag.addEventListener('click', async () => {
  const out = await api.runtime.sendMessage({ type: 'wocs:diag' });
  el.diagOut.hidden = false;
  el.diagOut.textContent = JSON.stringify(out, null, 1);
});

api.storage.local.get(['autoPopout', 'hideCraftPopout', 'playerMode', 'playerOpacity']).then((s) => {
  // 1.3.2: solid (100) unless the listener chose a fade, and never under 50: an older stored 30 shows as 50.
  const op = Math.max(50, Math.min(100, Number(s.playerOpacity) || 100));
  el.opacity.value = op;
  el.opacityVal.value = op + '%';
  el.autoPopout.checked = s.autoPopout !== false;        // default on
  el.hideCraft.checked = s.hideCraftPopout !== false;    // default on
  if (el.playerMode) el.playerMode.value = s.playerMode || 'open';
});

api.permissions.contains({ origins: ['https://craftrpgs.com/*'] })
  .then((ok) => { hasSiteAccess = ok; refresh(); })
  .catch(() => {});

refresh();
setInterval(refresh, 2000);
