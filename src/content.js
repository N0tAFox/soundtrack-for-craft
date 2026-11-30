// Runs on craftrpgs.com. Reads the cue, keeps it readable, and owns the player.
//
// Makes no network requests and reads no credentials — it looks at a link on a
// page you already have open. There is no host permission for craftrpgs.com;
// a declared content script cannot act as you.

/* global api, WocsPlayer */

// The LEGACY variant hosts the player in the extension instead of the page, so
// player.js is not part of that build. Everything else here -- cue reading,
// game scoping, keeping Craft's pop-out mounted -- is shared verbatim.
const hasLocalPlayer = typeof WocsPlayer !== 'undefined';

const SENTINEL_SELECTOR = 'a[href*="wocsCue=1"]';
const PORT_NAME = 'wocs-tab';
const KEEPALIVE_MS = 20000;

let lastPublished = null;
let debounceTimer = null;
let lastHref = location.href;
// Seeded now, not on the first tick. Left null, the first in-game navigation
// would read as a change of game and re-fire the auto-popout — the very bug the
// game-scoped reset exists to prevent. currentGameId is a hoisted declaration.
let lastGameId = currentGameId();

function currentGameId() {
  const m = location.pathname.match(/\/games\/([^/?#]+)/);
  return m ? m[1] : null;
}

const VIDEO_ID = /^[A-Za-z0-9_-]{6,20}$/;
const SIZES = ['Silence', 'Underscore', 'Spotlight', 'Score'];   // how big the moment is, smallest first
const TRACK_SIZES = ['Underscore', 'Spotlight', 'Score'];        // how big a track is

// The Next runner-ups (1.1.0+): [videoId, start, end, name] rows as JSON. URLSearchParams has already undone the
// percent-encoding the world's script applied.
function parseAlternates(raw) {
  if (!raw) return [];
  try {
    const rows = JSON.parse(raw);
    if (!Array.isArray(rows)) return [];
    return rows.filter((r) => Array.isArray(r) && VIDEO_ID.test(r[0])).slice(0, 12).map((r) => ({
      videoId: r[0],
      start: Math.max(0, Number(r[1]) || 0),
      end: Math.max(0, Number(r[2]) || 0),
      name: String(r[3] || '').slice(0, 120)
    }));
  } catch { return []; }
}

function readCue() {
  // LAST match, not first. The transcript accumulates one entry per cue change,
  // so several sentinels can be present and querySelector would take the oldest.
  const anchors = document.querySelectorAll(SENTINEL_SELECTOR);
  const anchor = anchors[anchors.length - 1];
  if (!anchor) return null;

  let url;
  try { url = new URL(anchor.getAttribute('href'), location.href); } catch { return null; }

  // 1.1.0: a world may send ambience with no music at all (a Silence moment before any track), so an empty v= is
  // a cue too when it carries ambience. Older worlds never send one, and older builds ignore it.
  const videoId = url.searchParams.get('v') || null;
  const ambience = (url.searchParams.get('wocsAmb') || '').split(',')
    .map((s) => s.trim().toLowerCase()).filter((s) => /^[a-z]{2,12}$/.test(s)).slice(0, 4);
  if (videoId && !VIDEO_ID.test(videoId)) return null;
  if (!videoId && !ambience.length) return null;
  const size = url.searchParams.get('wocsSize');
  const trackSize = url.searchParams.get('wocsTrack');

  return {
    videoId,
    status: url.searchParams.get('wocsStatus') || 'Playing',
    // Segment loop bounds (extension 1.0.2+). Craft emits 0 for "unset";
    // anything non-numeric collapses to 0, which means "whole video".
    start: Math.max(0, parseInt(url.searchParams.get('wocsStart') || '0', 10) || 0),
    end: Math.max(0, parseInt(url.searchParams.get('wocsEnd') || '0', 10) || 0),
    label: (anchor.textContent || '').trim().replace(/^▶\s*/, ''),
    // 1.1.0: how big the moment is, the room's ambience, its mood and the Next runner-ups.
    size: SIZES.includes(size) ? size : null,
    // 1.2.0: the playing track's own size, for setting the ambience well under it.
    trackSize: TRACK_SIZES.includes(trackSize) ? trackSize : null,
    ambience,
    mood: (url.searchParams.get('wocsMood') || '').slice(0, 20) || null,
    alternates: parseAlternates(url.searchParams.get('wocsAlt')),
    gameId: currentGameId()
  };
}

// ---------------------------------------------------------------------------
// The world's song list (1.1.0+). The Active Soundtrack sheet lists the songs players may pick, each a link with
// wocsLib=1. Reading them gives the popup its picker; clicking one plays it for this listener only.
// ---------------------------------------------------------------------------
const LIBRARY_SELECTOR = 'a[href*="wocsLib=1"]';
let lastLibraryCount = -1;
let lastLibraryKey = null;
let playerEnabled = true;

function trackFromAnchor(a) {
  let url;
  try { url = new URL(a.getAttribute('href'), location.href); } catch { return null; }
  const videoId = url.searchParams.get('v');
  if (!videoId || !VIDEO_ID.test(videoId)) return null;
  return {
    name: (a.textContent || '').trim().slice(0, 120),
    videoId,
    start: Math.max(0, parseInt(url.searchParams.get('wocsStart') || '0', 10) || 0),
    end: Math.max(0, parseInt(url.searchParams.get('wocsEnd') || '0', 10) || 0),
    moods: (url.searchParams.get('wocsMood') || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 14),
    size: TRACK_SIZES.includes(url.searchParams.get('wocsSize')) ? url.searchParams.get('wocsSize') : 'Underscore'
  };
}

function publishLibrary() {
  const anchors = document.querySelectorAll(LIBRARY_SELECTOR);
  if (anchors.length === lastLibraryCount) return;   // cheap check first: the list rarely changes
  lastLibraryCount = anchors.length;
  const gameId = currentGameId();
  if (!gameId || !anchors.length) return;
  const seen = new Set();
  const library = [];
  for (const a of anchors) {
    const t = trackFromAnchor(a);
    if (!t || seen.has(t.videoId + '|' + t.name)) continue;   // the sheet shows twice: the hidden window and the panel
    seen.add(t.videoId + '|' + t.name);
    library.push(t);
  }
  const key = gameId + '|' + library.length + '|' + (library[0]?.videoId || '') + '|' + (library[library.length - 1]?.videoId || '');
  if (key === lastLibraryKey) return;
  lastLibraryKey = key;
  try { port?.postMessage({ type: 'wocs:library', gameId, library }); } catch { /* reconnecting */ }
}

// Clicking a song in the sheet's list plays it here, for this listener, instead of opening YouTube.
document.addEventListener('click', (event) => {
  const a = event.target?.closest?.(LIBRARY_SELECTOR);
  if (!a || !playerEnabled) return;
  const track = trackFromAnchor(a);
  if (!track) return;
  event.preventDefault();
  event.stopPropagation();
  api.runtime.sendMessage({ type: 'wocs:pick', videoId: track.videoId, name: track.name, track }).catch(() => {});
}, true);

// ---------------------------------------------------------------------------
// Keeping Craft's own pop-out out of the way.
//
// This is CRAFT's UI, not YouTube's player, so it carries none of the embedded-
// player restrictions and ships in every build. Craft UNMOUNTS the cue link
// when the sidebar or its collapsible closes; a floating pop-out keeps it
// mounted, and CSS hiding — unlike collapsing — never unmounts anything.
//
// Two ways in, because neither alone is enough. Searching FROM the cue anchor
// scopes by construction — it can only reach the window containing it — but
// finds nothing when the pop-out is open and empty. Matching the TYPE LABEL
// covers that, and stays scoped for the same reason the anchor search does: a
// character-sheet pop-out carries a different one.
//
// The discriminator for a window is `react-draggable`, a functional class the
// drag library requires — far more stable than Craft's cosmetic utility classes.
// Measured signals mislead here: the SIDEBAR is position:fixed while the POP-OUT
// is position:absolute, so any rule keyed on `fixed` hides exactly the wrong one.
// ---------------------------------------------------------------------------
const GHOST_ATTR = 'data-wocs-ghost';
const WINDOW_SELECTOR = '.react-draggable, [role="dialog"]';
// The file TYPE in caps. Craft puts it on the sidebar row and in the pop-out's
// own chrome, and unlike the file's NAME it survives a rename.
const TYPE_LABEL = 'ACTIVE SOUNDTRACK';
// Default ON. The pop-out exists to keep the cue link mounted, not to be looked
// at — the extension opens it by itself, so leaving it visible parks a window
// over the game that the user never asked for. Same shape as autoPopout: only an
// explicit stored boolean turns it off, so `undefined` means on rather than off.
//
// Safe to default on in every build: this is CRAFT's window, not the YouTube
// player, so none of the embedded-player display rules are in play.
let hideCraftPopout = true;

// Windows positively identified as the soundtrack pop-out.
//
// The cue anchor is not a reliable handle on the window that contains it.
// `playerLink` is a computed field that evaluates to null whenever nothing is
// selected — or the selection has no videoId — and Craft renders nothing at all
// for a null. So an open-but-empty pop-out contains no anchor, the anchor-only
// search came back empty, and the window stayed fully opaque: the "no URL shown,
// never goes transparent" case. The WINDOW outlives every change of the link
// inside it, so remembering it bridges the gaps.
const knownPopouts = new Set();

function isWindowRoot(root) {
  if (!root) return null;
  const cs = getComputedStyle(root);
  if (cs.position !== 'absolute' && cs.position !== 'fixed') return null;
  // offsetWidth is the untransformed layout box; getBoundingClientRect would be
  // the post-transform visual box and a mount animation's scale() skews it.
  const w = root.offsetWidth || root.getBoundingClientRect().width;
  return (w > 120 && w < window.innerWidth * 0.98) ? root : null;
}

function popoutRootFor(anchor) {
  return isWindowRoot(anchor.closest(WINDOW_SELECTOR));
}

// Identify the pop-out by what it IS rather than by what it currently contains,
// so an empty one is still found. A character-sheet pop-out carries a different
// type label, which is what keeps this scoped.
//
// Deliberately NOT WINDOW_SELECTOR: that includes [role="dialog"], i.e. every
// Craft modal, and any of them merely MENTIONING the file — a picker listing it,
// a link dialog naming it — would match. The anchor search can afford the wider
// net because an anchor is proof; a text match is not. Ghosting is invisible AND
// click-through, and it is now on by default, so a false positive here reads as
// Craft being broken. `react-draggable` is the pop-out's functional class.
const POPOUT_SELECTOR = '.react-draggable';

function findPopoutsByLabel() {
  const found = [];
  for (const root of document.querySelectorAll(POPOUT_SELECTOR)) {
    if (!isWindowRoot(root)) continue;
    // textContent as well: a window still animating in can be visibility:hidden,
    // and innerText is empty for anything hidden that way.
    const text = root.innerText || root.textContent || '';
    if (text.toUpperCase().includes(TYPE_LABEL)) found.push(root);
  }
  return found;
}

function findPopoutRoots() {
  const roots = new Set();

  document.querySelectorAll(SENTINEL_SELECTOR).forEach((a) => {
    const root = popoutRootFor(a);
    if (root) roots.add(root);
  });
  findPopoutsByLabel().forEach((root) => roots.add(root));

  // Re-admit windows we have seen before and Craft has not torn down. Pruning on
  // isConnected is what keeps this from being a leak — and from ghosting a
  // window the user has actually closed.
  for (const root of knownPopouts) {
    if (root.isConnected) roots.add(root);
    else knownPopouts.delete(root);
  }
  roots.forEach((root) => knownPopouts.add(root));

  return roots;
}

function applyGhost() {
  const roots = hideCraftPopout ? findPopoutRoots() : new Set();
  document.querySelectorAll('[' + GHOST_ATTR + ']').forEach((el) => {
    if (!roots.has(el)) el.removeAttribute(GHOST_ATTR);
  });
  roots.forEach((root) => {
    if (root.getAttribute(GHOST_ATTR) !== '1') root.setAttribute(GHOST_ATTR, '1');
  });
}

// ---------------------------------------------------------------------------
// Opening Craft's pop-out automatically.
//
// Craft labels every pop-out control "Open <name> in a window" ("in a popout"
// before its November 2026 play screen; both are accepted). An aria-label is an
// accessibility contract, so it outlives restyling; the row's own text carries
// the FILE TYPE in caps, which identifies the soundtrack file even if the
// record is renamed.
//
// The button lives in the Pinned files side panel, and Craft builds that panel
// the first time it is opened: on a fresh load there is no button, hidden or
// otherwise. So the extension opens Pinned files, clicks the button and puts
// the side panel back exactly as it found it — whichever panel was open is open
// again, or none. It does this once per game load, right after the page
// arrives. A reload closes every panel and window anyway, so at that moment
// there is nothing of the user's layout to disturb.
// ---------------------------------------------------------------------------
const POPOUT_BUTTON_SELECTOR = [
  'button[aria-label$="in a window"]', '[role="button"][aria-label$="in a window"]',
  'button[aria-label$="in a popout"]', '[role="button"][aria-label$="in a popout"]'
].join(',');
// The rail toggle for the Pinned files panel: "Pinned files (1)", and the panel
// itself: <aside aria-label="Pinned files">.
const PINNED_TOGGLE_SELECTOR =
  'button[aria-label^="Pinned files"],[role="button"][aria-label^="Pinned files"]';
const PINNED_PANEL_SELECTOR = 'aside[aria-label^="Pinned files"]';
const PINNED_HEADING = 'PINNED FILES';
const PANEL_WAIT_MS = 2500;   // the opened panel's rows arrive with its data
const ROW_SETTLE_MS = 600;    // rows can arrive one by one
const WINDOW_WAIT_MS = 2500;  // the clicked button's window
const RETRY_AFTER_MS = 8000;  // a slow Craft gets one more try
// Set on <html> while the extension is reaching the window. player.css (and
// ghost.css, for the builds without it) keep the Pinned files panel and any
// window opening meanwhile invisible and click-through, so the user sees
// nothing but the rail icon lighting for a moment.
const OPENING_ATTR = 'data-wocs-opening';
// Games whose Pinned files hold no soundtrack. A world without one sees the
// panel blink once per game, never on every load. Pinned files are a project
// setting that a game already running cannot gain, so a game's answer holds.
const NO_SOUNDTRACK_KEY = 'noSoundtrackGames';
const NO_SOUNDTRACK_MAX = 100;

let autoPopoutEnabled = true;
let autoPopoutTriedFor = null;
let autoPopoutBusy = false;
let autoPopoutAttempts = 0;   // for this game load; reset with autoPopoutTriedFor
// The stored settings must be read before anything is clicked: until then
// `autoPopoutEnabled` is only the default, and a user who turned it off would
// still see the panel open.
let settingsLoaded = false;
let noSoundtrackGames = [];
let popoutStatus = null;   // how the last attempt went, for the diagnostics

// Which window button is the soundtrack's? Its label names the file ("Open
// Active Soundtrack in a window"); a renamed file still shows its TYPE in caps
// as a line of its own row. Leaf text, not innerText: a panel still sliding in
// is visibility:hidden, and innerText is empty for anything hidden that way.
// Three levels at most — further up, a container lists every pinned row.
function rowShowsType(row) {
  for (const el of row.querySelectorAll('*')) {
    if (el.childElementCount === 0 && (el.textContent || '').trim().toUpperCase() === TYPE_LABEL) return true;
  }
  return false;
}

function findSoundtrackPopoutButton() {
  for (const button of document.querySelectorAll(POPOUT_BUTTON_SELECTOR)) {
    if ((button.getAttribute('aria-label') || '').toUpperCase().includes(' ' + TYPE_LABEL + ' IN A ')) return button;
    let row = button.parentElement;
    for (let i = 0; i < 3 && row; i++) {
      if (rowShowsType(row)) return button;
      row = row.parentElement;
    }
  }
  return null;
}

// Has the opened panel drawn its rows yet? Every row carries a window button.
function pinnedRowsShown() {
  for (const button of document.querySelectorAll(POPOUT_BUTTON_SELECTOR)) {
    if (button.closest(PINNED_PANEL_SELECTOR)) return true;
    let box = button.parentElement;   // a Craft without the labelled <aside>
    for (let i = 0; i < 8 && box; i++) {
      if ((box.innerText || '').trim().toUpperCase().startsWith(PINNED_HEADING)) return true;
      box = box.parentElement;
    }
  }
  return false;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(check, ms) {
  const until = Date.now() + ms;
  for (;;) {
    const found = check();
    if (found) return found;
    if (Date.now() >= until) return null;
    await sleep(50);
  }
}

// The side panel's rail: the toggles beside Pinned files, each keyed by its
// label without the count ("Trackers (4)" -> "Trackers"). A count can change
// while this runs, and React may swap the element itself, so keys, not nodes.
function railKey(button) {
  return (button.getAttribute('aria-label') || '').replace(/\s*[(·].*$/, '').trim();
}

function railButtons() {
  const toggle = document.querySelector(PINNED_TOGGLE_SELECTOR);
  let box = toggle?.parentElement;
  for (let i = 0; i < 4 && box; i++) {
    const pressable = box.querySelectorAll('[aria-pressed]');
    if (pressable.length >= 3) return [...pressable];
    box = box.parentElement;
  }
  return toggle ? [toggle] : [];
}

function railState() {
  const state = new Map();
  for (const button of railButtons()) state.set(railKey(button), button.getAttribute('aria-pressed') === 'true');
  return state;
}

function railButton(key) {
  return railButtons().find((button) => railKey(button) === key) || null;
}

// Put back only what this changed: re-press whatever was open (Craft shows one
// panel at a time, so opening Pinned files shut it — and re-pressing it shuts
// Pinned files again), then release Pinned files if it is still open. Nothing
// else is touched: Craft may still be setting up its own layout (it presses Map
// a moment after load), and that is not ours to undo. Two passes at most —
// never a fight. If Pinned files is already shut and was shut before, someone
// else changed the layout meanwhile (the user, quick off the mark): theirs
// stands, untouched.
// One click, then wait for Craft to show it: a second click before the first
// has registered would toggle the panel straight back.
async function pressAndSettle(key) {
  const before = railState().get(key);
  const button = railButton(key);
  if (!button) return;
  button.click();
  await waitFor(() => railState().get(key) !== before, 1000);
}

async function restoreRail(saved) {
  const pinnedKey = railKey(document.querySelector(PINNED_TOGGLE_SELECTOR) || document.createElement('i'));
  if (saved.get(pinnedKey) === false && railState().get(pinnedKey) === false) return true;
  for (let pass = 0; pass < 2; pass++) {
    const now = railState();
    const reopen = [...saved].filter(([key, was]) => was && now.get(key) === false).map(([key]) => key);
    for (const key of reopen) await pressAndSettle(key);
    const release = railState().get(pinnedKey) === true && saved.get(pinnedKey) === false ? [pinnedKey] : [];
    for (const key of release) await pressAndSettle(key);
    if (!reopen.length && !release.length) return true;
  }
  const final = railState();
  return final.get(pinnedKey) === saved.get(pinnedKey) &&
    [...saved].every(([key, was]) => !was || final.get(key) !== false);
}

function rememberNoSoundtrack(gameId) {
  if (noSoundtrackGames.includes(gameId)) return;
  noSoundtrackGames = [...noSoundtrackGames, gameId].slice(-NO_SOUNDTRACK_MAX);
  api.storage.local.set({ [NO_SOUNDTRACK_KEY]: noSoundtrackGames }).catch(() => {});
}

function setPopoutStatus(status) {
  popoutStatus = status;
  reportTabState();
}

// With Pinned files open: find the soundtrack's row and open its window. Craft
// commits the window on the click itself, so the panel shuts at once rather
// than waiting for the window to draw (tested: it opens all the same).
async function reachTheWindow(gameId, saved) {
  let button = await waitFor(() => findSoundtrackPopoutButton() || (pinnedRowsShown() && 'rows'), PANEL_WAIT_MS);
  if (button === 'rows') button = await waitFor(findSoundtrackPopoutButton, ROW_SETTLE_MS);
  if (!button) {
    if (!pinnedRowsShown()) return 'no-rows';
    rememberNoSoundtrack(gameId);
    return 'no-soundtrack';
  }
  button.click();
  await restoreRail(saved);
  const opened = await waitFor(() => findPopoutsByLabel().length > 0, WINDOW_WAIT_MS);
  applyGhost();   // hide it now rather than on the next tick
  return opened ? 'opened' : 'window-did-not-open';
}

async function openViaPinnedPanel(gameId) {
  const saved = railState();
  const root = document.documentElement;
  root.setAttribute(OPENING_ATTR, '1');
  document.querySelector(PINNED_TOGGLE_SELECTOR)?.click();
  let status = 'failed';
  try {
    status = await reachTheWindow(gameId, saved);
  } finally {
    if (!(await restoreRail(saved))) status += ' (side panel not restored)';
    root.removeAttribute(OPENING_ATTR);
  }
  return status;
}

async function maybeAutoPopout() {
  if (!settingsLoaded || !autoPopoutEnabled || autoPopoutBusy) return;
  const gameId = currentGameId();
  if (!gameId || autoPopoutTriedFor === gameId) return;
  if (findPopoutRoots().size > 0) { autoPopoutTriedFor = gameId; setPopoutStatus('already-open'); return; }

  // The row is already on screen: Pinned files is open, or an older Craft kept
  // it in the sidebar. One attempt per game: reopening a window the user
  // deliberately closed is a fight they cannot win.
  const button = findSoundtrackPopoutButton();
  if (button) { autoPopoutTriedFor = gameId; button.click(); setPopoutStatus('opened'); return; }

  // No rail yet while Craft is still drawing the page. Do NOT spend the attempt.
  const toggle = document.querySelector(PINNED_TOGGLE_SELECTOR);
  if (!toggle) return;
  autoPopoutTriedFor = gameId;
  if (noSoundtrackGames.includes(gameId)) { setPopoutStatus('no-soundtrack (remembered)'); return; }
  if (/\(0\)/.test(toggle.getAttribute('aria-label') || '')) {
    rememberNoSoundtrack(gameId);
    setPopoutStatus('no-pinned-files');
    return;
  }

  autoPopoutBusy = true;
  autoPopoutAttempts += 1;
  let status = 'failed';
  try {
    status = await openViaPinnedPanel(gameId);
  } catch { /* status stays 'failed' */ } finally {
    autoPopoutBusy = false;
  }
  setPopoutStatus(status);
  // The panel's rows never arrived: Craft was slow. One more try later on, from
  // the next tick after the wait, if this is still the same game.
  if ((status === 'no-rows' || status === 'failed') && autoPopoutAttempts < 2) {
    setTimeout(() => {
      if (currentGameId() === gameId && autoPopoutTriedFor === gameId) { autoPopoutTriedFor = null; tick(); }
    }, RETRY_AFTER_MS);
  }
}

// ---------------------------------------------------------------------------
// Talking to the background
// ---------------------------------------------------------------------------
let port = null;
let keepaliveTimer = null;
let lastError = null;

function reportTabState(extra = {}) {
  try {
    port?.postMessage({
      type: 'wocs:tab-state',
      gameId: currentGameId(),
      visible: document.visibilityState === 'visible',
      cue: readCue(),
      snapshot: hasLocalPlayer ? WocsPlayer.snapshot() : null,
      ambience: typeof WocsAmbience !== 'undefined' ? WocsAmbience.snapshot() : null,
      error: lastError,
      popout: popoutStatus,
      ...extra
    });
  } catch { /* port died; onDisconnect reconnects */ }
}

function publish() {
  const cue = readCue();
  // Absence means "no new information", never "stop" — the link unmounts
  // constantly as Craft's UI opens and closes.
  if (!cue) return;

  const alt = cue.alternates.map((t) => t.videoId).join(',');
  const key = `${cue.videoId}|${cue.status}|${cue.gameId}|${cue.size}|${cue.trackSize}|${cue.ambience.join(',')}|${cue.mood}|${alt}`;
  if (key === lastPublished) return;
  lastPublished = key;
  lastError = null;

  try { port?.postMessage({ type: 'wocs:cue', cue }); } catch { /* reconnecting */ }
}

// The ambience sits under whatever music is really sounding: what the player itself says, not what was asked for. A
// song that is paused, muted, blocked or not yet started is no music, and YouTube's own volume control counts.
let lastRender = null;
let lastMusic = null;

function musicNow(msg) {
  const asked = !!(msg.cue && msg.cue.videoId && msg.cue.status === 'Playing' && msg.enabled);
  if (!asked) return { on: false, volume: msg.volume, size: null };
  const size = msg.cue.trackSize || null;
  if (!hasLocalPlayer) return { on: true, volume: msg.volume, size };
  const p = WocsPlayer.snapshot();
  const r = p.reported || {};
  const sounding = !!p.iframeMounted && (r.playerState === 1 || r.playerState === 3) && r.muted !== true;
  const sent = typeof p.sentVolume === 'number' ? p.sentVolume : msg.volume;
  const turned = typeof r.volume === 'number' && Math.abs(r.volume - sent) > 10;   // by hand, on the player itself
  return { on: sounding, volume: turned ? r.volume : msg.volume, size };
}

function renderAmbience(force) {
  if (typeof WocsAmbience === 'undefined' || !lastRender) return;
  const m = musicNow(lastRender);
  if (!force && lastMusic && m.on === lastMusic.on && m.size === lastMusic.size && Math.abs(m.volume - lastMusic.volume) < 4) return;
  lastMusic = m;
  WocsAmbience.render(lastRender.ambience, m.on, m.volume, m.size);
}
if (typeof WocsAmbience !== 'undefined') setInterval(renderAmbience, 1000);

function connect() {
  try {
    port = api.runtime.connect({ name: PORT_NAME });

    port.onMessage.addListener((msg) => {
      if (msg?.type !== 'wocs:render') return;
      playerEnabled = msg.enabled !== false;
      if (hasLocalPlayer) WocsPlayer.render(msg);
      // The ambience follows the same tab-ownership rules as the music: the background sends layers only to the
      // tab that plays, and an empty list everywhere else.
      lastRender = msg;
      renderAmbience(true);
    });

    port.onDisconnect.addListener(() => {
      port = null;
      clearInterval(keepaliveTimer);
      // A disconnect usually means the background went away — on Chromium the
      // service worker is retired after ~30s idle, which a throttled hidden tab
      // cannot outrun. Whatever comes back has no memory of the cue, and
      // publish() sends nothing when the cue has not CHANGED. Forgetting the
      // last published key is what makes the next tick re-tell it; otherwise the
      // fresh worker stays ignorant until the GM happens to change track.
      lastPublished = null;
      setTimeout(connect, 1000);
    });

    reportTabState();
    clearInterval(keepaliveTimer);
    keepaliveTimer = setInterval(reportTabState, KEEPALIVE_MS);
  } catch { /* extension reloading */ }
}

if (hasLocalPlayer) {
  WocsPlayer.errorHandler = (code) => { lastError = code; reportTabState(); };
}

// ---------------------------------------------------------------------------
// Driving it all
// ---------------------------------------------------------------------------
function tick() {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    // Craft is a single-page app: navigating between games replaces the DOM
    // without reloading this script, so the URL must be re-read, not captured.
    //
    // The auto-popout attempt is reset on a change of GAME, never on a change of
    // URL. Craft's file browser is part of the game page and pushes a new URL for
    // every file you select, so resetting on href made the extension re-click
    // "Open Active Soundtrack in a popout" each time — which selects that file
    // again and drags you straight back to it. From the outside it looks like the
    // browser refuses to let you leave the soundtrack file, and it is the
    // extension doing it, once per selection.
    if (location.href !== lastHref) {
      lastHref = location.href;
      lastPublished = null;
      const gameId = currentGameId();
      if (gameId !== lastGameId) {
        lastGameId = gameId;
        autoPopoutTriedFor = null;
        autoPopoutAttempts = 0;
      }
      reportTabState();
    }
    maybeAutoPopout();
    applyGhost();
    publish();
    publishLibrary();
  }, 250);
}

new MutationObserver(tick).observe(document.documentElement, {
  childList: true, subtree: true, attributes: true, attributeFilter: ['href']
});

document.addEventListener('visibilitychange', () => reportTabState());
window.addEventListener('pagehide', () => {
  try { port?.postMessage({ type: 'wocs:tab-state', gameId: null, visible: false }); } catch {}
});

api.storage.local.get(['hideCraftPopout', 'autoPopout', NO_SOUNDTRACK_KEY]).then((r) => {
  if (typeof r.hideCraftPopout === 'boolean') hideCraftPopout = r.hideCraftPopout;
  if (typeof r.autoPopout === 'boolean') autoPopoutEnabled = r.autoPopout;
  if (Array.isArray(r[NO_SOUNDTRACK_KEY])) {
    noSoundtrackGames = r[NO_SOUNDTRACK_KEY].filter((id) => typeof id === 'string');
  }
}).catch(() => {}).finally(() => {
  settingsLoaded = true;
  maybeAutoPopout();
  applyGhost();
});

api.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if ('hideCraftPopout' in changes) {
    // !== false, not !!: clearing the key must fall back to the ON default.
    hideCraftPopout = changes.hideCraftPopout.newValue !== false;
    applyGhost();
  }
  if ('autoPopout' in changes) {
    autoPopoutEnabled = !!changes.autoPopout.newValue;
    autoPopoutTriedFor = null;
    autoPopoutAttempts = 0;
    maybeAutoPopout();
  }
});

connect();
tick();
