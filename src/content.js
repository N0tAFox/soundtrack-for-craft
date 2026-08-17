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

function readCue() {
  // LAST match, not first. The transcript accumulates one entry per cue change,
  // so several sentinels can be present and querySelector would take the oldest.
  const anchors = document.querySelectorAll(SENTINEL_SELECTOR);
  const anchor = anchors[anchors.length - 1];
  if (!anchor) return null;

  let url;
  try { url = new URL(anchor.getAttribute('href'), location.href); } catch { return null; }

  const videoId = url.searchParams.get('v');
  if (!videoId) return null;

  return {
    videoId,
    status: url.searchParams.get('wocsStatus') || 'Playing',
    // Segment loop bounds (extension 1.0.2+). Craft emits 0 for "unset";
    // anything non-numeric collapses to 0, which means "whole video".
    start: Math.max(0, parseInt(url.searchParams.get('wocsStart') || '0', 10) || 0),
    end: Math.max(0, parseInt(url.searchParams.get('wocsEnd') || '0', 10) || 0),
    label: (anchor.textContent || '').trim().replace(/^▶\s*/, ''),
    gameId: currentGameId()
  };
}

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
    if ((root.innerText || '').toUpperCase().includes(TYPE_LABEL)) found.push(root);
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
// Craft labels every pop-out control "Open <name> in a popout". An aria-label
// is an accessibility contract, so it outlives restyling; the row's own text
// carries the FILE TYPE in caps, which identifies the soundtrack file even if
// the record is renamed.
// ---------------------------------------------------------------------------
const POPOUT_BUTTON_SELECTOR =
  'button[aria-label$="in a popout"],[role="button"][aria-label$="in a popout"]';

let autoPopoutEnabled = true;
let autoPopoutTriedFor = null;

function findSoundtrackPopoutButton() {
  for (const button of document.querySelectorAll(POPOUT_BUTTON_SELECTOR)) {
    let row = button.parentElement;
    for (let i = 0; i < 3 && row; i++) {
      if ((row.innerText || '').trim().toUpperCase().startsWith(TYPE_LABEL)) return button;
      row = row.parentElement;
    }
  }
  return null;
}

function maybeAutoPopout() {
  if (!autoPopoutEnabled) return;
  const gameId = currentGameId();
  if (!gameId || autoPopoutTriedFor === gameId) return;
  if (findPopoutRoots().size > 0) { autoPopoutTriedFor = gameId; return; }

  // Absent while the sidebar is collapsed. Do NOT spend the attempt — try again
  // if it is reopened. One attempt per game otherwise: reopening a window the
  // user deliberately closed is a fight they cannot win.
  const button = findSoundtrackPopoutButton();
  if (!button) return;
  autoPopoutTriedFor = gameId;
  button.click();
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
      error: lastError,
      ...extra
    });
  } catch { /* port died; onDisconnect reconnects */ }
}

function publish() {
  const cue = readCue();
  // Absence means "no new information", never "stop" — the link unmounts
  // constantly as Craft's UI opens and closes.
  if (!cue) return;

  const key = `${cue.videoId}|${cue.status}|${cue.gameId}`;
  if (key === lastPublished) return;
  lastPublished = key;
  lastError = null;

  try { port?.postMessage({ type: 'wocs:cue', cue }); } catch { /* reconnecting */ }
}

function connect() {
  try {
    port = api.runtime.connect({ name: PORT_NAME });

    port.onMessage.addListener((msg) => {
      if (msg?.type === 'wocs:render' && hasLocalPlayer) WocsPlayer.render(msg);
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
      }
      reportTabState();
    }
    maybeAutoPopout();
    applyGhost();
    publish();
  }, 250);
}

new MutationObserver(tick).observe(document.documentElement, {
  childList: true, subtree: true, attributes: true, attributeFilter: ['href']
});

document.addEventListener('visibilitychange', () => reportTabState());
window.addEventListener('pagehide', () => {
  try { port?.postMessage({ type: 'wocs:tab-state', gameId: null, visible: false }); } catch {}
});

api.storage.local.get(['hideCraftPopout', 'autoPopout']).then((r) => {
  if (typeof r.hideCraftPopout === 'boolean') hideCraftPopout = r.hideCraftPopout;
  if (typeof r.autoPopout === 'boolean') autoPopoutEnabled = r.autoPopout;
  maybeAutoPopout();
  applyGhost();
}).catch(() => {});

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
    maybeAutoPopout();
  }
});

connect();
tick();
