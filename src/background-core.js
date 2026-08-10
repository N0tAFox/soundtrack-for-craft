// Coordination only. The player itself lives in the Craft page now, so this no
// longer hosts audio, manages network rules, or fights an event page's
// lifetime — all of which existed solely because the player used to live at an
// extension address.
//
// What is left is the one job a page cannot do for itself: deciding WHICH tab
// plays, when several are open on the same game.

/* exported WocsCore */
/* global api */
const WocsCore = (() => {
  const PORT_NAME = 'wocs-tab';

  const state = {
    cue: null,              // { videoId, status, label, gameId }
    gameId: null,
    cueSource: null,        // 'dom' when read live, 'cache' when replayed
    enabled: true,
    volume: 55,
    pauseWhenHidden: true,
    lastError: null
  };

  // tabId -> { port, gameId, visible, snapshot }
  const tabs = new Map();

  // Whether this build may keep playing while NO tab showing the game is in
  // front. Personal builds only.
  //
  // Developer Policies §III.I.9 forbids playing from "a player that is not
  // displayed in the page, tab, or screen that the user is viewing", and the
  // test is DISPLAY, not process lifetime — audio continuing past a tab switch
  // is the violation however the setting came to be off. So a store build must
  // not merely DEFAULT pauseWhenHidden to true: no stored value and no crafted
  // message may be able to turn it off. Same doctrine as the opacity floor,
  // which is clamped in JS as well as floored in CSS, and the same reason
  // ghost.js is excluded from the package rather than switched off in it.
  //
  // Keyed on the MANIFEST because that is the one input nothing at runtime can
  // edit: build.mjs stamps " (personal)" / " (legacy)" into the name, and the
  // name travels inside the signed package. Storage cannot reach it.
  const BACKGROUND_PLAYBACK_ALLOWED = (() => {
    try { return / \((?:personal|legacy)\)$/.test(api.runtime.getManifest().name); }
    catch { return false; }        // cannot tell — comply
  })();

  // Legacy variant overrides this to feed an extension-hosted player instead.
  let deliver = null;
  let hydrated = false;
  let chain = Promise.resolve();

  async function hydrate() {
    if (hydrated) return;
    hydrated = true;
    const local = await api.storage.local.get(['enabled', 'volume', 'pauseWhenHidden']);
    if (typeof local.enabled === 'boolean') state.enabled = local.enabled;
    if (typeof local.volume === 'number') state.volume = local.volume;
    if (typeof local.pauseWhenHidden === 'boolean') state.pauseWhenHidden = local.pauseWhenHidden;
    // A value left in storage by a personal build — or edited by hand — must not
    // survive into a store build.
    if (!BACKGROUND_PLAYBACK_ALLOWED) state.pauseWhenHidden = true;
  }

  // Craft unmounts the cue link when the sidebar or its collapsible closes, so
  // arriving with the UI collapsed means there is no cue to read. Remembering
  // the last one per game lets the music start anyway. It cannot learn about
  // cue CHANGES while the link is unmounted — this fixes "no music", never
  // "wrong music".
  const CUE_CACHE_LIMIT = 20;

  async function cacheCue(cue) {
    if (!cue?.gameId) return;
    const { cueCache = {} } = await api.storage.local.get('cueCache');
    cueCache[cue.gameId] = cue;
    const keys = Object.keys(cueCache);
    for (const stale of keys.slice(0, Math.max(0, keys.length - CUE_CACHE_LIMIT))) {
      delete cueCache[stale];
    }
    await api.storage.local.set({ cueCache });
  }

  async function cachedCueFor(gameId) {
    if (!gameId) return null;
    const { cueCache = {} } = await api.storage.local.get('cueCache');
    return cueCache[gameId] ?? null;
  }

  function tabsOnGame() {
    if (!state.gameId) return [];
    return [...tabs.entries()].filter(([, t]) => t.gameId === state.gameId);
  }

  // Exactly one tab plays. RMF allows at most one auto-playing player per
  // page/screen, and two tabs playing the same track slightly out of sync is
  // audibly awful regardless of what the rules say.
  function ownerTabId() {
    const onGame = tabsOnGame();
    if (!onGame.length) return null;
    const visible = onGame.find(([, t]) => t.visible);
    if (visible) return visible[0];
    // Nothing showing this game is in front. Handing ownership to a hidden tab
    // is the §III.I.9 case, so it takes a personal build AND the setting.
    return (BACKGROUND_PLAYBACK_ALLOWED && !state.pauseWhenHidden) ? onGame[0][0] : null;
  }

  function broadcast() {
    const owner = ownerTabId();

    if (deliver) {
      deliver({
        cue: owner ? state.cue : null,
        enabled: state.enabled && !!owner,
        volume: state.volume
      });
      return;
    }

    for (const [tabId, t] of tabs) {
      const mine = tabId === owner;

      // PAUSED, not null. A null cue means "tear the player down", and tearing
      // down loses the playback position -- so sending null to a tab that is
      // merely not in front made every tab switch restart the track from 0:00.
      // Null is reserved for genuinely having no cue, i.e. having left the game.
      const cue = state.cue
        ? { ...state.cue, status: mine ? state.cue.status : 'Paused' }
        : null;

      try {
        t.port.postMessage({
          type: 'wocs:render',
          cue,
          enabled: state.enabled,
          volume: state.volume
        });
      } catch {
        // Port died; onDisconnect will clean it up.
      }
    }
  }

  async function adoptCue(cue, source) {
    state.cue = cue;
    state.cueSource = source;
    if (cue?.gameId) state.gameId = cue.gameId;
    if (source === 'dom') await cacheCue(cue);
    broadcast();
  }

  async function handleInner(msg) {
    await hydrate();

    switch (msg?.type) {
      case 'wocs:get-state': {
        const owner = ownerTabId();
        return {
          ...state,
          tabCount: tabs.size,
          onGame: tabsOnGame().length > 0,
          owner,
          player: owner ? tabs.get(owner)?.snapshot ?? null : null
        };
      }

      case 'wocs:set-volume':
        state.volume = msg.volume;
        await api.storage.local.set({ volume: state.volume });
        broadcast();
        return { ok: true };

      case 'wocs:set-enabled':
        state.enabled = msg.enabled;
        await api.storage.local.set({ enabled: state.enabled });
        broadcast();
        return { ok: true, state: { ...state } };

      case 'wocs:set-pause-hidden':
        // The store popup has no such control — build.mjs strips the row — so
        // this is only reachable there by a crafted message. Refuse it.
        if (!BACKGROUND_PLAYBACK_ALLOWED) return { ok: false, state: { ...state } };
        state.pauseWhenHidden = msg.on;
        await api.storage.local.set({ pauseWhenHidden: state.pauseWhenHidden });
        broadcast();
        return { ok: true, state: { ...state } };

      // Only the legacy variant reaches this: its player lives in the extension
      // and reports errors here rather than through a tab port.
      case 'wocs:player-error':
        state.lastError = msg.error;
        return { ok: true };

      case 'wocs:retry':
        state.lastError = null;
        broadcast();
        return { ok: true, state: { ...state } };

      case 'wocs:diag': {
        const owner = ownerTabId();
        return {
          cue: state.cue,
          cueSource: state.cueSource,
          gameId: state.gameId,
          enabled: state.enabled,
          volume: state.volume,
          pauseWhenHidden: state.pauseWhenHidden,
          backgroundPlaybackAllowed: BACKGROUND_PLAYBACK_ALLOWED,
          lastError: state.lastError,
          owner,
          tabs: [...tabs.entries()].map(([id, t]) => ({
            id, gameId: t.gameId, visible: t.visible, isOwner: id === owner
          })),
          player: owner ? tabs.get(owner)?.snapshot ?? null : null,
          grantedOrigins: await api.permissions.getAll().then((p) => p.origins).catch(() => null)
        };
      }

      default:
        return { ok: false };
    }
  }

  function handle(msg) {
    chain = chain.then(() => handleInner(msg), () => handleInner(msg));
    return chain;
  }

  function installPorts() {
    api.runtime.onConnect.addListener((port) => {
      if (port.name !== PORT_NAME) return;
      const tabId = port.sender?.tab?.id;
      if (tabId === undefined) return;

      tabs.set(tabId, { port, gameId: null, visible: false, snapshot: null });

      port.onMessage.addListener((msg) => {
        const entry = tabs.get(tabId);
        if (!entry) return;

        if (msg?.type === 'wocs:tab-state') {
          entry.gameId = msg.gameId ?? null;
          entry.visible = !!msg.visible;
          entry.snapshot = msg.snapshot ?? entry.snapshot;
          if (msg.error !== undefined) state.lastError = msg.error;

          hydrate().then(async () => {
            // RE-ADOPT BEFORE CONCLUDING ANYTHING.
            //
            // This background is disposable. Chromium retires an MV3 service
            // worker after ~30s idle, and a hidden tab cannot prevent it: Chrome
            // throttles background-tab timers to roughly once a minute, so the
            // 20s keepalive stops outrunning the idle timer the moment the user
            // tabs away. The worker dies, restarts on reconnect, and comes back
            // with `state` and `tabs` empty.
            //
            // At that point `tabsOnGame()` reads a null `state.gameId`, returns
            // nothing, and the old code read that as "every tab left the game" —
            // clearing the cue and broadcasting a null one, which player.js
            // correctly treats as an instruction to TEAR THE PLAYER DOWN. The
            // worker's own amnesia was killing a player that was working fine,
            // and it stayed dead because publish() suppresses an unchanged cue.
            //
            // The tab is the authority on what game it is on. Take its word for
            // it first; only then is an empty tab list evidence of anything.
            if (!state.gameId && msg.gameId) state.gameId = msg.gameId;

            if (!state.cue && msg.gameId) {
              if (msg.cue) return adoptCue(msg.cue, 'dom');
              const cached = await cachedCueFor(msg.gameId);
              if (cached) return adoptCue(cached, 'cache');
            }

            // A tab that moved to a DIFFERENT game with nothing readable yet —
            // fall back to what that game was last playing.
            if (msg.gameId && msg.gameId !== state.gameId && msg.cue == null) {
              const cached = await cachedCueFor(msg.gameId);
              if (cached) return adoptCue(cached, 'cache');
            }

            // Genuinely nobody on this game any more: leaving clears the cue.
            if (!tabsOnGame().length) {
              state.cue = null;
              state.gameId = null;
            } else if (!state.cue) {
              // Tabs are still on the game and we have not worked out what is
              // playing — no cache, nothing readable yet. Absence is NO NEW
              // INFORMATION, never "stop", exactly as it is on the content
              // script's side. Broadcasting here would send a null cue and tear
              // down a player that is running perfectly well.
              return;
            }
            broadcast();
          }).catch(() => {});
          return;
        }

        if (msg?.type === 'wocs:cue' && msg.cue) {
          hydrate().then(() => adoptCue(msg.cue, 'dom')).catch(() => {});
        }
      });

      port.onDisconnect.addListener(() => {
        // Fires on tab close AND on navigation away from craftrpgs.com.
        tabs.delete(tabId);
        if (!tabsOnGame().length) { state.cue = null; state.gameId = null; }
        broadcast();
      });
    });
  }

  function install() {
    api.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      handle(msg).then(sendResponse).catch(() => sendResponse({ ok: false }));
      return true;
    });
    installPorts();
  }

  return {
    install,
    handle,
    broadcast,
    get state() { return state; },
    set deliverHook(fn) { deliver = fn; }
  };
})();
