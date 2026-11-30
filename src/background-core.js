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
    cue: null,              // { videoId, status, label, gameId, size, trackSize, ambience, alternates, mood }
    gameId: null,
    cueSource: null,        // 'dom' when read live, 'cache' when replayed
    enabled: true,
    volume: 55,
    pauseWhenHidden: true,
    lastError: null,
    // 1.1.0 — the listener's own say over what plays.
    musicAmount: 'all',     // 'all' | 'big' (Score and Spotlight moments only) | 'off' (ambience only)
    fade: true,             // fade between tracks instead of cutting
    ambienceOn: true,
    ambienceVolume: 40,
    noSudden: false,        // no thunder cracks or other one-shot sounds
    keepPick: false,        // a pick outlives the GM's next change of music
    override: null,         // { track: { videoId, start, end, name }, source, keep, baseKey, gameId }
    nextIndex: 0,
    library: [],            // the world's song list, read off the Active Soundtrack sheet
    tryLayer: null          // the popup's "Try a sound": one ambience layer for a minute, then back to the game's own
  };

  const SETTINGS = {
    musicAmount: (v) => ['all', 'big', 'off'].includes(v),
    fade: (v) => typeof v === 'boolean',
    ambienceOn: (v) => typeof v === 'boolean',
    ambienceVolume: (v) => typeof v === 'number' && v >= 0 && v <= 100,
    noSudden: (v) => typeof v === 'boolean',
    keepPick: (v) => typeof v === 'boolean'
  };
  const VIDEO_ID = /^[A-Za-z0-9_-]{6,20}$/;
  const TRACK_SIZES = ['Underscore', 'Spotlight', 'Score'];
  // What Next may play from the song list in a moment of each size, best first.
  const NEXT_SIZES = { Score: ['Score'], Spotlight: ['Spotlight', 'Underscore'], Underscore: ['Underscore'], Silence: ['Underscore'] };
  const TRY_MS = 60000;
  let tryTimer = null;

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
    const local = await api.storage.local.get(['enabled', 'volume', 'pauseWhenHidden', 'override', ...Object.keys(SETTINGS)]);
    if (typeof local.enabled === 'boolean') state.enabled = local.enabled;
    if (typeof local.volume === 'number') state.volume = local.volume;
    if (typeof local.pauseWhenHidden === 'boolean') state.pauseWhenHidden = local.pauseWhenHidden;
    for (const [key, valid] of Object.entries(SETTINGS)) if (valid(local[key])) state[key] = local[key];
    // A pick survives the worker being retired; it is dropped later if it belongs to another game.
    if (local.override && VIDEO_ID.test(local.override.track?.videoId || '')) state.override = local.override;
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

  // What the GM's music is, for telling when it changed: the track and whether it plays. The ambience and the
  // moment's size can move without ending a listener's own pick.
  function musicKey(cue) {
    return cue ? `${cue.videoId || ''}|${cue.status || ''}` : '';
  }

  // How big a track is (so how loud its music is taken to be): what it says itself, else what the song list says.
  // null is unknown, which the ambience treats as a quiet song and stays well under.
  function knownSize(track) {
    if (TRACK_SIZES.includes(track?.size)) return track.size;
    const hit = state.library.find((t) => t.videoId === track?.videoId && (!track?.name || t.name === track.name));
    return hit ? hit.size : null;
  }

  // What actually plays, after the listener's own say:
  // - their pick (Next, the song list, a pasted link) until the GM changes the music, or for good with "keep";
  // - the GM's cue, unless they asked for less music: "big" keeps only Score and Spotlight moments, "off" keeps none.
  // A cue with no video is ambience alone. Holding the music back is Silent, which the player obeys by tearing down.
  function effectiveCue() {
    const cue = state.cue;
    if (!cue) return null;
    const o = state.override;
    if (o && o.gameId && cue.gameId && o.gameId !== cue.gameId) dropOverride();
    else if (o && (o.keep || o.baseKey === musicKey(cue))) {
      return { ...cue, videoId: o.track.videoId, start: o.track.start || 0, end: o.track.end || 0, label: o.track.name || 'Your pick', status: 'Playing', mine: o.source, trackSize: knownSize(o.track) };
    } else if (o) dropOverride();
    if (!cue.videoId) return { ...cue, status: 'Silent' };
    if (state.musicAmount === 'off' || (state.musicAmount === 'big' && (cue.size === 'Underscore' || cue.size === 'Silence'))) {
      return { ...cue, status: 'Silent', heldBack: true };
    }
    // A world from before 1.2.0 sends no track size: its moment's size stands in.
    return { ...cue, trackSize: cue.trackSize || (TRACK_SIZES.includes(cue.size) ? cue.size : null) };
  }

  function dropOverride() {
    state.override = null;
    state.nextIndex = 0;
    api.storage.local.set({ override: null }).catch(() => {});
  }

  async function setOverride(track, source) {
    if (!state.cue || !track || !VIDEO_ID.test(track.videoId || '')) return { ok: false, reason: 'nothing-to-play' };
    state.override = {
      track: { videoId: track.videoId, start: Math.max(0, Number(track.start) || 0), end: Math.max(0, Number(track.end) || 0), name: String(track.name || '').slice(0, 120), size: knownSize(track) },
      source,
      keep: state.keepPick,
      baseKey: musicKey(state.cue),
      gameId: state.cue.gameId || state.gameId
    };
    await api.storage.local.set({ override: state.override });
    broadcast();
    return { ok: true, track: state.override.track };
  }

  // Next: the GM's own runner-ups for this moment, else songs from the world's list in the same mood and size.
  function nextPool() {
    const cue = state.cue;
    if (!cue) return [];
    if (cue.alternates?.length) return cue.alternates.filter((t) => t.videoId !== cue.videoId);
    const sizes = NEXT_SIZES[cue.size] || NEXT_SIZES.Underscore;
    return state.library
      .filter((t) => t.videoId !== cue.videoId && sizes.includes(t.size) && (!cue.mood || t.moods.includes(cue.mood)))
      .sort((a, b) => sizes.indexOf(a.size) - sizes.indexOf(b.size) || a.name.localeCompare(b.name));
  }

  // A YouTube link the listener pasted: watch?v=, youtu.be/, /embed/, /shorts/, with t= or start= for where to begin.
  function trackFromLink(text) {
    let url;
    try { url = new URL(String(text).trim()); } catch { return null; }
    if (!/(^|\.)youtube\.com$|(^|\.)youtu\.be$|(^|\.)youtube-nocookie\.com$/.test(url.hostname)) return null;
    const id = url.searchParams.get('v') || url.pathname.split('/').filter(Boolean).pop() || '';
    if (!VIDEO_ID.test(id)) return null;
    const t = url.searchParams.get('t') || url.searchParams.get('start') || '0';
    const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(t) || [];
    const start = (Number(m[1]) || 0) * 3600 + (Number(m[2]) || 0) * 60 + (Number(m[3]) || 0);
    return { videoId: id, start, end: 0, name: 'Your link' };
  }

  function ambienceFor(mine, cue) {
    if (state.tryLayer && mine && state.enabled) {
      return { layers: [state.tryLayer], volume: state.ambienceVolume, noSudden: false, playing: true, preview: true };
    }
    const layers = mine && state.enabled && state.ambienceOn && cue && Array.isArray(cue.ambience) ? cue.ambience : [];
    return { layers, volume: state.ambienceVolume, noSudden: state.noSudden, playing: mine && state.enabled };
  }

  function broadcast() {
    const owner = ownerTabId();
    const playing = effectiveCue();

    if (deliver) {
      deliver({
        cue: owner ? playing : null,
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
      const cue = playing
        ? { ...playing, status: mine || playing.status === 'Silent' ? playing.status : 'Paused' }
        : null;

      try {
        t.port.postMessage({
          type: 'wocs:render',
          cue,
          enabled: state.enabled,
          volume: state.volume,
          fade: state.fade,
          ambience: ambienceFor(mine, state.cue)
        });
      } catch {
        // Port died; onDisconnect will clean it up.
      }
    }
  }

  const LIBRARY_CACHE_LIMIT = 10;

  async function adoptLibrary(gameId, library) {
    if (!gameId || !Array.isArray(library)) return;
    const clean = library.filter((t) => t && VIDEO_ID.test(t.videoId || '') && typeof t.name === 'string')
      .map((t) => ({ name: t.name.slice(0, 120), videoId: t.videoId, start: Number(t.start) || 0, end: Number(t.end) || 0, moods: Array.isArray(t.moods) ? t.moods.slice(0, 14).map(String) : [], size: TRACK_SIZES.includes(t.size) ? t.size : 'Underscore' }))
      .slice(0, 1000);
    if (gameId === state.gameId || !state.gameId) state.library = clean;
    const { libraryCache = {} } = await api.storage.local.get('libraryCache');
    libraryCache[gameId] = clean;
    const keys = Object.keys(libraryCache);
    for (const stale of keys.slice(0, Math.max(0, keys.length - LIBRARY_CACHE_LIMIT))) delete libraryCache[stale];
    await api.storage.local.set({ libraryCache });
  }

  async function libraryFor(gameId) {
    if (!gameId) return [];
    const { libraryCache = {} } = await api.storage.local.get('libraryCache');
    return libraryCache[gameId] ?? [];
  }

  async function adoptCue(cue, source) {
    const newGame = cue?.gameId && cue.gameId !== state.gameId;
    state.cue = cue;
    state.cueSource = source;
    if (cue?.gameId) state.gameId = cue.gameId;
    if (newGame || !state.library.length) state.library = await libraryFor(state.gameId);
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
          playing: effectiveCue(),
          nextAvailable: nextPool().length,
          tabCount: tabs.size,
          onGame: tabsOnGame().length > 0,
          owner,
          player: owner ? tabs.get(owner)?.snapshot ?? null : null,
          ambienceNow: owner ? tabs.get(owner)?.ambience ?? null : null
        };
      }

      // The listener's own say. Each change is stored, then the tab that plays is told.
      case 'wocs:set': {
        if (!(msg.key in SETTINGS) || !SETTINGS[msg.key](msg.value)) return { ok: false };
        state[msg.key] = msg.value;
        if (msg.key === 'keepPick' && state.override) {
          state.override.keep = msg.value;
          await api.storage.local.set({ override: state.override });
        }
        await api.storage.local.set({ [msg.key]: msg.value });
        broadcast();
        return { ok: true };
      }

      case 'wocs:next': {
        const pool = nextPool();
        if (!pool.length) return { ok: false, reason: 'no-alternatives' };
        const now = effectiveCue();
        let track = pool[state.nextIndex % pool.length];
        if (pool.length > 1 && track.videoId === now?.videoId) { state.nextIndex += 1; track = pool[state.nextIndex % pool.length]; }
        state.nextIndex += 1;
        return setOverride(track, 'next');
      }

      case 'wocs:pick': {
        const track = state.library.find((t) => t.videoId === msg.videoId && (!msg.name || t.name === msg.name)) ||
          (msg.track && VIDEO_ID.test(msg.track.videoId || '') ? msg.track : null);
        return setOverride(track, 'pick');
      }

      case 'wocs:pick-link': {
        const track = trackFromLink(msg.url);
        if (!track) return { ok: false, reason: 'not-a-youtube-link' };
        return setOverride(track, 'link');
      }

      case 'wocs:release':
        dropOverride();
        broadcast();
        return { ok: true };

      // Hear one ambience sound in the game for a minute, under whatever music plays. Nothing is stored.
      case 'wocs:try':
        clearTimeout(tryTimer);
        tryTimer = null;
        state.tryLayer = typeof msg.layer === 'string' && /^[a-z]{2,12}$/.test(msg.layer) ? msg.layer : null;
        if (state.tryLayer) tryTimer = setTimeout(() => { state.tryLayer = null; tryTimer = null; broadcast(); }, TRY_MS);
        broadcast();
        return { ok: true, playing: !!state.tryLayer && !!ownerTabId() };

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
            id, gameId: t.gameId, visible: t.visible, isOwner: id === owner, popout: t.popout ?? null, ambience: t.ambience ?? null
          })),
          playing: effectiveCue(),
          override: state.override,
          settings: Object.fromEntries(Object.keys(SETTINGS).map((k) => [k, state[k]])),
          librarySize: state.library.length,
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

      tabs.set(tabId, { port, gameId: null, visible: false, snapshot: null, popout: null });

      port.onMessage.addListener((msg) => {
        const entry = tabs.get(tabId);
        if (!entry) return;

        if (msg?.type === 'wocs:tab-state') {
          entry.gameId = msg.gameId ?? null;
          entry.visible = !!msg.visible;
          entry.snapshot = msg.snapshot ?? entry.snapshot;
          if (msg.ambience !== undefined) entry.ambience = msg.ambience;
          if (msg.popout !== undefined) entry.popout = msg.popout;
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

        if (msg?.type === 'wocs:library' && msg.gameId) {
          hydrate().then(() => adoptLibrary(msg.gameId, msg.library)).catch(() => {});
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
