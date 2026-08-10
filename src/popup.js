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
  diagOut: document.getElementById('diag-out')
};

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

  if (state.cue) {
    el.name.textContent = state.cue.label || state.cue.videoId;

    if (!state.owner) {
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

el.diag.addEventListener('click', async () => {
  const out = await api.runtime.sendMessage({ type: 'wocs:diag' });
  el.diagOut.hidden = false;
  el.diagOut.textContent = JSON.stringify(out, null, 1);
});

api.storage.local.get(['autoPopout', 'hideCraftPopout', 'playerMode', 'playerOpacity']).then((s) => {
  const op = Math.max(30, Math.min(100, Number(s.playerOpacity) || 30));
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
