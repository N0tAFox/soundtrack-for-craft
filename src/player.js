// The YouTube player, mounted INSIDE the Craft page.
//
// It used to live in an extension page (a Chromium offscreen document / a
// Firefox background page). Moving it into the page removed four problems at
// once, all of which existed only because an extension origin is not a website:
//
//   * Error 153 -- the page is craftrpgs.com, so YouTube gets a real referrer.
//     No header rewriting, and no need to claim an identity that is not ours.
//   * Firefox refusing audio -- the page already has user activation, so no
//     keyboard shortcut is needed to unlock sound.
//   * The offscreen document, and the Firefox event page dying at 30s.
//   * Two host permissions and declarativeNetRequestWithHostAccess.
//
// PRESENTATION IS A COMPLIANCE SURFACE, not decoration. YouTube's Required
// Minimum Functionality and Developer Policies §III.I between them require:
//   - a viewport of at least 200x200 (16:9 at 400 wide gives 225 high)
//   - no autoplay until the player is visible and MORE THAN HALF visible
//   - nothing drawn in front of any part of the player, controls included
//   - player controls left intact (so no controls=0)
//   - no playback from a player not displayed where the user is looking
// Read those before changing any geometry here.

/* exported WocsPlayer */
const WocsPlayer = (() => {
  const YT_ORIGIN = 'https://www.youtube-nocookie.com';
  const CORRECTION_INTERVAL_MS = 2000;

  // 400x225 clears the 200x200 floor on both axes at 16:9. YouTube recommends
  // 480x270 for 16:9; this is the smaller end of reasonable, not the minimum.
  //
  // At this size YouTube serves its COMPACT control layout, not the desktop
  // bottom bar: mute sits top-right, and hovering it drops a VERTICAL volume
  // slider straight down across the centre transport buttons. Travelling to the
  // slider therefore crosses play/next, YouTube reads that as a hover on those,
  // and the slider collapses before it can be dragged.
  //
  // That is YouTube's own layout at a size that clears RMF, not something this
  // extension blocks or draws over — nothing here sets controls=0 or overlays
  // the frame. Widening past roughly 480 switches YouTube back to the desktop
  // bar and a horizontal slider that overlaps nothing, so the two are linked:
  // the compact layout is the price of the small frame. Kept small deliberately.
  // The popup's own volume slider is the reliable control either way.
  const FRAME_W = 400;
  const FRAME_H = 225;

  const UNSTARTED = -1, ENDED = 0, PLAYING = 1, PAUSED = 2, BUFFERING = 3;

  let shell = null;
  let iframe = null;

  // Has the frame actually NAVIGATED to YouTube yet?
  //
  // `iframe.contentWindow` is truthy the instant the element exists — but until
  // the load completes it is the initial about:blank, which inherits the
  // EMBEDDER's origin. Posting to it with a targetOrigin of youtube-nocookie.com
  // then fails the origin check and Chrome logs "target origin ... does not
  // match the recipient window's origin (https://www.craftrpgs.com)". The
  // reconcile interval fires every 2s, so it hit that window routinely on mount.
  //
  // Truthiness of contentWindow is therefore not a readiness test. The load
  // event is. Set before src is assigned and cleared on teardown.
  let frameReady = false;

  let currentVideoId = null;
  let volume = 55;
  let onError = () => {};

  const desired = { status: 'Playing', label: '' };
  // Segment loop bounds from the cue (0 = unset). The embed's native
  // loop/playlist trick always restarts at 0:00, so segments are enforced
  // here: seek to start on ready, and whenever playback leaves the segment
  // (past end, or reset to the top by the native loop), seek back to start.
  const segment = { start: 0, end: 0 };
  const reported = { playerState: null, muted: null, volume: null, currentTime: null };

  // RMF's autoplay gate is about VISIBILITY, so it has to be measured rather
  // than assumed -- a fixed-position element can still be off-screen.
  let halfVisible = false;
  let visibilityObserver = null;

  // Who paused matters. The reconcile loop cannot tell a user pressing pause
  // from a browser refusing to start -- both just read as "not playing" -- so
  // it used to re-issue playVideo two seconds later and override the person.
  // That defeats the pause control, which §III.I.6 forbids blocking, and is
  // obnoxious besides.
  //
  // `expectPause` marks a pause WE asked for (tab hidden, player scrolled off,
  // GM set Paused). A PAUSED state arriving without it was the user, and is
  // respected until they press play again or the track changes.
  let userPaused = false;
  let expectPause = false;

  let messagesFromPlayer = 0;
  let lastPlayerEvent = null;
  let mountCount = 0;
  let lastCorrection = 0;
  let corrections = 0;

  // Fading between tracks (1.1.0+). The embed's own volume is the only lever, so a fade is a run of setVolume
  // commands. A change of track while one plays fades it out, mounts the next silent, then fades that in; a stop
  // fades out before the teardown. A newer cue arriving mid-fade simply becomes the one mounted at the end.
  const FADE_MS = 1500;
  const FADE_STEPS = 15;
  let fadeWanted = true;
  let fadeTimer = null;
  let fadeInNext = false;
  let pendingVideo = null;
  let stopping = false;

  function ensureShell() {
    if (shell && document.body.contains(shell)) return shell;

    shell = document.getElementById('wocs-player');
    if (shell) return shell;

    shell = document.createElement('div');
    shell.id = 'wocs-player';
    shell.setAttribute('data-wocs', 'player');

    // The header sits ABOVE the iframe, never over it. RMF forbids overlays in
    // front of any part of the player, which rules out the obvious designs:
    // a close button in the corner, a drag handle across the top, a scrim.
    const header = document.createElement('div');
    header.id = 'wocs-player-header';

    const title = document.createElement('span');
    title.id = 'wocs-player-title';
    title.textContent = 'Soundtrack';
    header.appendChild(title);

    shell.appendChild(header);
    document.body.appendChild(shell);

    makeDraggable(header, shell);
    applyStoredPosition(shell);
    watchIdleOpacity(shell);
    applyTheme(shell);
    // Craft's pop-out frequently opens a moment AFTER the player does, and it is
    // the reference for the surface colours. Two bounded retries rather than a
    // poll — getComputedStyle forces a style recalc, so this is not free.
    setTimeout(() => applyTheme(shell), 1500);
    setTimeout(() => applyTheme(shell), 5000);
    return shell;
  }

  // ---------------------------------------------------------------------
  // Wearing the host project's theme.
  //
  // Craft themes are PER PROJECT — this one is dark olive with a serif face —
  // and a fixed blue-grey widget dropped onto it looks like something that
  // wandered in from another site. The player lives in the page, so it can read
  // what the page is already using. That is the one advantage of the in-page
  // design that is purely cosmetic.
  //
  // THREE THINGS THAT LOOK RIGHT AND ARE NOT, each checked on a live game page
  // before landing on the one below. Do not re-try them:
  //
  //   1. Theme TOKENS on the root. The theme is stored shadcn-shaped in
  //      project.json (`card`, `border`, `secondary`, `fonts.body`), so root
  //      custom properties are the obvious source. `--card`,
  //      `--card-foreground`, `--secondary`, `--muted` and `--border` all
  //      resolve to EMPTY on <html>. Only `--radius` exists, at `1rem` against
  //      this project's own `0.25rem` — a global default, not the theme.
  //
  //   2. Sampling <body>. Body carries Craft's APP chrome — rgb(13,15,19),
  //      white, Outfit — which is almost exactly the palette this widget was
  //      already hardcoded to. Reading it "works" and changes nothing, which is
  //      the worst kind of wrong.
  //
  //   3. Hit-testing the middle of the viewport. Lands on whatever panel
  //      happens to be centred — with file items open that is a file view, also
  //      app chrome. Returned Outfit and rgb(13,15,19) again.
  //
  // WHERE IT ACTUALLY LIVES. Craft wraps the themed surface in
  // `.themed-container` — a real semantic class, not a Tailwind utility, so it
  // is far more stable than anything cosmetic. It carries the project's `color`
  // and `font-family`, and both INHERIT, so reading them off that element is
  // exact rather than sampled. It is `display: contents` and paints nothing, so
  // it has no background of its own.
  //
  // For the surface, mirror Craft's own floating window: `.floating-window-drag-
  // handle` is the same affordance as this player's header, sitting on a frame
  // that carries the card colour, the border and the radius. Matching it means
  // the player reads as another Craft window rather than an approximation — and
  // the extension's own auto-popout usually guarantees one is present. Hiding
  // Craft's pop-out does not remove it: `data-wocs-ghost` only sets opacity, so
  // its computed colours stay readable. Where no window is open the header and
  // border are derived from surface and ink instead.
  //
  // Everything degrades to the old hardcoded values, so a page with none of this
  // renders exactly as it used to. This is the extension's own chrome; no
  // YouTube presentation rule reaches it and the frame's geometry is untouched.
  // ---------------------------------------------------------------------
  const THEME_ROOT = '.themed-container';
  const CRAFT_HANDLE = '.floating-window-drag-handle';
  let themed = false;

  // Computed colours come back as rgb()/rgba() in every engine this ships to.
  // Anything else (a wide-gamut oklab(), say) simply fails to parse and the
  // hardcoded fallbacks stand — worth preferring to a half-applied theme.
  function rgbParts(color) {
    const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(color || '');
    return m ? [+m[1], +m[2], +m[3]] : null;
  }

  // Only a FOURTH component is alpha. An earlier version matched the last comma
  // group of any rgb(), which read plain `rgb(20, 19, 13)` as alpha 13.
  function alphaOf(color) {
    const c = color || '';
    const legacy = /^rgba?\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*,\s*([\d.]+%?)\s*\)$/i.exec(c);
    const slash = /^rgba?\(\s*[\d.]+\s+[\d.]+\s+[\d.]+\s*\/\s*([\d.]+%?)\s*\)$/i.exec(c);
    const raw = (legacy || slash)?.[1];
    if (raw === undefined) return 1;                       // no alpha → opaque
    return raw.endsWith('%') ? parseFloat(raw) / 100 : +raw;
  }

  function blend(from, to, t) {
    const a = rgbParts(from);
    const b = rgbParts(to);
    if (!a || !b) return null;
    return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(', ')})`;
  }

  // Craft's own floating window: the drag handle plus the frame it sits on.
  // Walking UP from the handle to the first thing that both paints and rounds
  // finds the frame without depending on any utility class.
  function craftWindow() {
    for (const handle of document.querySelectorAll(CRAFT_HANDLE)) {
      if (handle === shell || shell?.contains(handle)) continue;
      for (let node = handle.parentElement; node; node = node.parentElement) {
        const cs = getComputedStyle(node);
        if (alphaOf(cs.backgroundColor) > 0.7 && parseFloat(cs.borderTopLeftRadius) > 0) {
          return { handle, frameStyle: cs };
        }
      }
    }
    return null;
  }

  // A colour only counts as a border if it is actually drawn.
  function visibleBorder(style) {
    if (!style || parseFloat(style.borderTopWidth) <= 0) return null;
    const c = style.borderTopColor;
    return rgbParts(c) && alphaOf(c) > 0.4 ? c : null;
  }

  function applyTheme(target) {
    if (!target) return;
    const set = (k, v) => (v ? target.style.setProperty(k, v) : target.style.removeProperty(k));
    const clear = (...keys) => keys.forEach((k) => target.style.removeProperty(k));

    let surface = null, ink = null, font = null, header = null, line = null;
    let radius = NaN;

    try {
      // color and font-family inherit, so these are exact rather than sampled.
      const themeRoot = document.querySelector(THEME_ROOT);
      if (themeRoot) {
        const cs = getComputedStyle(themeRoot);
        ink = cs.color;
        font = (cs.fontFamily || '').trim() || null;
      }

      // Mirror Craft's own floating window where one is open.
      const win = craftWindow();
      if (win) {
        const frameBg = win.frameStyle.backgroundColor;
        if (alphaOf(frameBg) > 0.7) surface = frameBg;
        radius = parseFloat(win.frameStyle.borderTopLeftRadius);
        line = visibleBorder(win.frameStyle);

        const handleBg = getComputedStyle(win.handle).backgroundColor;
        if (alphaOf(handleBg) > 0.7) header = handleBg;
      }
    } catch { /* every default below stands */ }

    // Surface and ink are taken as a PAIR. Adopting a dark card while keeping a
    // hardcoded light title — or the reverse — is how a theme half-applies into
    // unreadable text, so it is both or neither.
    themed = !!(surface && rgbParts(ink));
    if (themed) {
      set('--wocs-surface', surface);
      set('--wocs-ink', ink);
      // Craft's own handle is the same colour as its frame, divided by a border
      // rather than a step in tone. Match that when it is there; derive a step
      // only when there is no window to copy.
      set('--wocs-header', header || blend(surface, ink, 0.10));
      set('--wocs-line', line || blend(surface, ink, 0.18));
    } else {
      clear('--wocs-surface', '--wocs-ink', '--wocs-header', '--wocs-line');
    }

    // The radius Craft's own window renders. Clamped: this widget is small and a
    // theme built for big cards would round its header into a pill.
    set('--wocs-radius', Number.isFinite(radius) && radius > 0 ? `${Math.min(radius, 14)}px` : null);

    // The font follows the project even when the colours could not be read.
    set('--wocs-font', font);
  }

  // Theme switches surface as an attribute change on the root element: a class,
  // a data-theme, or a rewritten inline custom-property block. Registered once
  // for the page's lifetime and reading whatever `shell` currently is — a
  // per-shell observer would leak one dead copy per Silent/Playing cycle.
  new MutationObserver(() => applyTheme(shell)).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['class', 'style', 'data-theme']
  });

  // The fade is governed by :hover and :focus-within alone — see player.css.
  //
  // A grace period and a 90px proximity signal lived here briefly and were
  // removed. Both were aimed at the volume slider, and the volume slider was
  // never a hover problem: YouTube's compact layout drops it vertically across
  // its own centre transport buttons (see the frame-size note above), so the
  // pointer never leaves the player at all. Keeping the shell solid for longer
  // could not have helped, and a delayed fade is a real cost — it leaves the
  // player sitting opaque over the page after you have moved on.
  //
  // Do not reintroduce a timed fade to fix a control-collision bug.

  // Drag by the HEADER, never by an element over the player: RMF forbids
  // drawing anything in front of the embed, which rules out the usual
  // transparent drag shield.
  //
  // Pointer capture is what makes that possible. Without it the iframe swallows
  // pointermove the instant the cursor crosses it and the drag dies; with it,
  // every event is routed to the header until release, so nothing needs to be
  // laid over the player and the player is never made inert.
  function makeDraggable(header, target) {
    let dragging = false;
    let startX = 0, startY = 0, originX = 0, originY = 0;

    header.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      // Let the personal build's collapse/hide buttons work normally.
      if (event.target.closest('button')) return;

      const rect = target.getBoundingClientRect();
      dragging = true;
      startX = event.clientX;
      startY = event.clientY;
      originX = rect.left;
      originY = rect.top;

      // Switch from the right/bottom anchoring to explicit coordinates, so the
      // player stops tracking the viewport corner once the user has placed it.
      target.style.left = `${originX}px`;
      target.style.top = `${originY}px`;
      target.style.right = 'auto';
      target.style.bottom = 'auto';

      header.setPointerCapture(event.pointerId);
      event.preventDefault();
    });

    header.addEventListener('pointermove', (event) => {
      if (!dragging) return;
      const rect = target.getBoundingClientRect();
      // Clamped so it can never be dragged off-screen and lost — which would
      // also mean a player that is playing but not displayed.
      const x = clamp(originX + (event.clientX - startX), 0, window.innerWidth - rect.width);
      const y = clamp(originY + (event.clientY - startY), 0, window.innerHeight - rect.height);
      target.style.left = `${x}px`;
      target.style.top = `${y}px`;
    });

    const end = (event) => {
      if (!dragging) return;
      dragging = false;
      try { header.releasePointerCapture(event.pointerId); } catch {}
      const rect = target.getBoundingClientRect();
      api.storage.local.set({ playerPos: { x: rect.left, y: rect.top } }).catch(() => {});
    };
    header.addEventListener('pointerup', end);
    header.addEventListener('pointercancel', end);
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  // Idle opacity, adjustable from the popup. Fully solid unless the listener
  // chooses a fade (1.3.2; until 1.3.1 the default was 30%). The floor is
  // enforced HERE as well as on the slider: a stored value is user-editable, and
  // the point of the floor is that no setting can make the player hard to see.
  // A value stored under an older, lower floor comes up to this one.
  const MIN_IDLE_OPACITY = 0.5;
  const DEFAULT_IDLE_PERCENT = 100;

  function applyIdleOpacity(target, percent) {
    const value = clamp(Number(percent) / 100 || 1, MIN_IDLE_OPACITY, 1);
    target.style.setProperty('--wocs-idle-opacity', String(value));
  }

  function watchIdleOpacity(target) {
    api.storage.local.get('playerOpacity')
      .then(({ playerOpacity }) => applyIdleOpacity(target, playerOpacity ?? DEFAULT_IDLE_PERCENT))
      .catch(() => {});

    api.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && 'playerOpacity' in changes) {
        applyIdleOpacity(target, changes.playerOpacity.newValue ?? DEFAULT_IDLE_PERCENT);
      }
    });
  }

  function applyStoredPosition(target) {
    api.storage.local.get('playerPos').then(({ playerPos }) => {
      if (!playerPos) return;
      // Re-clamp on restore: the window may be smaller than when it was saved.
      const rect = target.getBoundingClientRect();
      target.style.left = `${clamp(playerPos.x, 0, window.innerWidth - rect.width)}px`;
      target.style.top = `${clamp(playerPos.y, 0, window.innerHeight - rect.height)}px`;
      target.style.right = 'auto';
      target.style.bottom = 'auto';
    }).catch(() => {});
  }

  function command(func, args = []) {
    if (!frameReady || !iframe?.contentWindow) return;
    iframe.contentWindow.postMessage(
      JSON.stringify({ event: 'command', func, args, id: 1, channel: 'widget' }),
      YT_ORIGIN
    );
  }

  function startListening() {
    if (!frameReady || !iframe?.contentWindow) return;
    iframe.contentWindow.postMessage(
      JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }),
      YT_ORIGIN
    );
  }

  function fadeVolume(from, to, done) {
    clearInterval(fadeTimer);
    let step = 0;
    fadeTimer = setInterval(() => {
      step += 1;
      const v = Math.max(0, Math.min(100, Math.round(from + (to - from) * (step / FADE_STEPS))));
      command('setVolume', [v]);
      sentVolume = v;
      if (step >= FADE_STEPS) {
        clearInterval(fadeTimer);
        fadeTimer = null;
        if (done) done();
      }
    }, FADE_MS / FADE_STEPS);
  }

  function playingNow() {
    return !!iframe && frameReady && reported.playerState === PLAYING && halfVisible && !userPaused;
  }

  function teardown() {
    clearInterval(fadeTimer);
    fadeTimer = null;
    pendingVideo = null;
    stopping = false;
    visibilityObserver?.disconnect();
    visibilityObserver = null;
    if (iframe) iframe.remove();
    iframe = null;
    frameReady = false;
    sentVolume = null;      // a new frame has heard nothing yet
    currentVideoId = null;
    halfVisible = false;
    reported.playerState = null;
    reported.muted = null;
    reported.volume = null;
  }

  function watchVisibility() {
    if (!iframe || typeof IntersectionObserver === 'undefined') {
      halfVisible = true;   // cannot measure; do not deadlock playback
      return;
    }
    visibilityObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) halfVisible = entry.intersectionRatio > 0.5;
      lastCorrection = 0;
      reconcile();
    }, { threshold: [0, 0.25, 0.5, 0.51, 0.75, 1] });
    visibilityObserver.observe(iframe);
  }

  // IntersectionObserver callbacks can be throttled or withheld while a tab is
  // in the background, which would leave halfVisible stuck at false after the
  // user returns — and a player that never resumes looks exactly like a bug.
  // Measuring directly on visibilitychange is the backstop.
  function measureVisible() {
    if (!iframe) return;
    const r = iframe.getBoundingClientRect();
    const vw = window.innerWidth || document.documentElement.clientWidth;
    const vh = window.innerHeight || document.documentElement.clientHeight;
    const shownW = Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0));
    const shownH = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
    const area = r.width * r.height;
    halfVisible = area > 0 && (shownW * shownH) / area > 0.5;
    lastCorrection = 0;
    reconcile();
  }

  // Fullscreen promotes the iframe to the top layer, but it stays a DESCENDANT
  // of the shell — so the shell's idle opacity still paints over it, and a
  // fullscreen video at .3 alpha looks like a broken player rather than a faded
  // widget. Marking the shell lets the stylesheet opt out of the fade (and out
  // of the fixed 400x225) for as long as it lasts.
  function syncFullscreen() {
    const fs = !!document.fullscreenElement && document.fullscreenElement === iframe;
    shell?.toggleAttribute('data-wocs-fullscreen', fs);
    // The frame's box changes shape; re-measure rather than let the observer's
    // stale ratio gate playback.
    if (iframe) measureVisible();
  }
  document.addEventListener('fullscreenchange', syncFullscreen);
  document.addEventListener('webkitfullscreenchange', syncFullscreen);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { measureVisible(); return; }

    // Focus INSIDE the player survives a tab switch. Clicking pause puts focus
    // in the iframe, :focus-within keeps matching while the tab is away, and on
    // return the player is stuck fully solid and never fades again. Dropping
    // focus as the tab leaves fixes that without giving up :focus-within, which
    // a keyboard user tabbing into the controls genuinely needs.
    if (iframe && document.activeElement === iframe) iframe.blur();
  });

  function mount(videoId) {
    teardown();
    const host = ensureShell();

    const params = new URLSearchParams({
      enablejsapi: '1',
      autoplay: '1',
      loop: '1',
      playlist: videoId,          // required -- loop=1 alone does nothing
      playsinline: '1',
      rel: '0',
      origin: location.origin
      // Deliberately NOT setting controls=0: Developer Policies §III.I.6
      // forbids blocking any portion or functionality of the player, and a
      // documented parameter is not the same as a permitted one.
    });

    iframe = document.createElement('iframe');
    iframe.id = 'wocs-player-frame';
    iframe.width = String(FRAME_W);
    iframe.height = String(FRAME_H);
    iframe.title = 'Session soundtrack';
    // Fullscreen and PiP are PLAYER FUNCTIONALITY, and §III.I.6 forbids blocking
    // any of it. A cross-origin iframe cannot enter fullscreen unless the
    // embedder delegates the permission, so omitting this does not leave the
    // button "mostly working" — it leaves a control that visibly does nothing.
    //
    // `allow` ALONE. The legacy `allowfullscreen` attribute was set here too and
    // Chrome warned about it: where both are present the Permissions Policy wins
    // outright, so the attribute is dead weight that only produces a console
    // warning. Every engine this ships to honours `allow` — Chromium does, and
    // the Firefox floor is 128. Do not add it back "for safety".
    iframe.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture';
    iframe.referrerPolicy = 'strict-origin-when-cross-origin';
    // src is assigned BEFORE the element is inserted, so the one load event that
    // follows is YouTube's document — not an initial about:blank.
    frameReady = false;
    iframe.src = `${YT_ORIGIN}/embed/${encodeURIComponent(videoId)}?${params}`;
    const fadeIn = fadeInNext;
    fadeInNext = false;
    iframe.addEventListener('load', () => {
      frameReady = true;                 // must precede any postMessage
      startListening();
      if (fadeIn) {
        // Start silent, then rise once playback has had a moment to begin.
        command('setVolume', [0]);
        sentVolume = 0;
        setTimeout(() => { if (frameReady) fadeVolume(0, volume); }, 700);
      } else {
        setTimeout(pushVolume, 400);     // routed through pushVolume so
      }
      lastCorrection = 0;                // sentVolume tracks what the frame knows
      reconcile();                       // reconcile was held off; let it run now
    });

    host.appendChild(iframe);
    watchVisibility();
    currentVideoId = videoId;
    mountCount++;
    userPaused = false;   // a new track is a fresh decision
    expectPause = false;
  }

  // Re-assert the desired state whenever the player tells us where it actually
  // is. Commands issued right after mount are dropped -- contentWindow is not
  // listening yet -- so firing once and hoping does not work.
  function reconcile() {
    // Not merely "no frame" — a frame that has not finished navigating cannot be
    // commanded, and acting here would spend a correction interval on a
    // postMessage the browser rejects. The load handler re-runs this.
    if (!iframe || !frameReady) return;

    const now = performance.now();
    if (now - lastCorrection < CORRECTION_INTERVAL_MS) return;

    let acted = false;
    const state = reported.playerState;

    // The visibility gate is a requirement, not an optimisation: playback must
    // not be initiated while less than half the player is on screen.
    // `userPaused` is the other guard: never argue with the pause button.
    if (desired.status === 'Playing' && halfVisible && !userPaused &&
        state !== PLAYING && state !== BUFFERING) {
      command('playVideo');
      acted = true;
    } else if ((desired.status === 'Paused' || !halfVisible) && state === PLAYING) {
      expectPause = true;         // ours, so the state change is not read as a user pause
      command('pauseVideo');
      acted = true;
    }

    if (acted) { lastCorrection = now; corrections++; }
  }

  function setLabel(text) {
    const title = document.getElementById('wocs-player-title');
    if (title) title.textContent = text || 'Soundtrack';
  }

  function render({ cue, enabled, volume: vol, force, fade }) {
    if (typeof vol === 'number') volume = vol;
    if (typeof fade === 'boolean') fadeWanted = fade;

    // No music: no cue, a Silent one (a quiet moment, or music the listener held back), or a cue that is ambience
    // alone. With fading on, a playing track fades out before the player goes.
    if (!enabled || !cue || cue.status === 'Silent' || !cue.videoId) {
      if (fadeWanted && enabled && playingNow() && !force) {
        if (!stopping) {
          stopping = true;
          pendingVideo = null;
          fadeVolume(sentVolume ?? volume, 0, () => { teardown(); shell?.remove(); shell = null; });
        }
        return;
      }
      teardown();
      shell?.remove();
      shell = null;
      return;
    }
    if (stopping) {
      // Music came back before the fade-out finished: keep this player, let the volume return.
      clearInterval(fadeTimer);
      fadeTimer = null;
      stopping = false;
      sentVolume = null;
    }

    desired.status = cue.status;
    desired.label = cue.label || '';

    const segChanged = (cue.start || 0) !== segment.start || (cue.end || 0) !== segment.end;
    segment.start = cue.start || 0;
    segment.end = cue.end || 0;

    if (force) teardown();

    if (cue.videoId !== currentVideoId) {
      // Never mount just to pause. Every Craft tab receives the cue so that the
      // one in front can play it; without this, the others would each build a
      // paused YouTube player nobody asked for.
      if (desired.status === 'Paused' && !iframe) return;
      if (fadeWanted && playingNow() && desired.status === 'Playing') {
        // Fade the playing track out, then mount whichever cue is newest by then.
        const already = pendingVideo !== null;
        pendingVideo = cue.videoId;
        setLabel(desired.label);
        if (!already) {
          fadeVolume(sentVolume ?? volume, 0, () => {
            const next = pendingVideo;
            pendingVideo = null;
            if (next) { fadeInNext = true; mount(next); }
          });
        }
        return;
      }
      fadeInNext = fadeWanted && desired.status === 'Playing';
      mount(cue.videoId);          // a real track change; onReady seeks to segment.start
    } else if (pendingVideo && pendingVideo !== cue.videoId) {
      // The cue went back to the track still playing before the fade-out finished: stay on it.
      pendingVideo = null;
      clearInterval(fadeTimer);
      fadeTimer = null;
      sentVolume = null;
      lastCorrection = 0;
      reconcile();
    } else if (segChanged && iframe) {
      // Same video, different segment: two cues can share one upload (a
      // two-in-one track split into halves). That is a real cue change, but
      // never worth a rebuild — one seek moves between the halves.
      command('seekTo', [segment.start, true]);
      lastCorrection = 0;
      reconcile();
    } else {
      lastCorrection = 0;
      reconcile();                 // same track: never rebuild, just re-assert
    }
    pushVolume();                  // the popup's slider arrives through here
    setLabel(desired.label);
  }

  // Getting the slider's value to the actual player.
  //
  // `render` stored the incoming number in `volume` and stopped there, so a
  // change only ever reached YouTube on the next mount, via the load handler's
  // setVolume. Dragging the slider therefore did nothing until the track
  // changed. WocsPlayer.setVolume exists and does issue the command, but nothing
  // in the in-page build calls it — only the legacy variant's offscreen host
  // does, which is why the gap survived.
  //
  // `sentVolume` is what the FRAME was last told, as distinct from what the user
  // has chosen. It dedupes the stream of input events a drag produces, and
  // resets on mount so a fresh frame is always told once.
  let sentVolume = null;

  function pushVolume() {
    if (!frameReady || sentVolume === volume || fadeTimer) return;   // a fade owns the volume while it runs
    sentVolume = volume;
    command('setVolume', [volume]);
  }

  function setVolume(next) {
    volume = next;
    pushVolume();
  }

  function snapshot() {
    return {
      iframeMounted: !!iframe,
      frameReady,
      themed,          // did the host's colour tokens resolve? first thing to
      currentVideoId,  // check when the player does not match the project
      desired: { ...desired },
      reported: { ...reported },
      halfVisible,
      userPaused,
      volume,          // what the user has chosen
      sentVolume,      // what the frame was last actually told; a lasting gap
                       // between the two means the command is not landing
      mountCount,
      corrections,
      messagesFromPlayer,
      lastPlayerEvent,
      frame: `${FRAME_W}x${FRAME_H}`
    };
  }

  window.addEventListener('message', (event) => {
    if (event.origin !== YT_ORIGIN) return;
    messagesFromPlayer++;
    if (!iframe || event.source !== iframe.contentWindow) return;

    let data;
    try {
      data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
    } catch { return; }
    lastPlayerEvent = data?.event ?? null;

    const info = data?.info;
    const prevState = reported.playerState;
    if (info && typeof info === 'object') {
      if (typeof info.playerState === 'number') reported.playerState = info.playerState;
      if (typeof info.muted === 'boolean') reported.muted = info.muted;
      if (typeof info.volume === 'number') reported.volume = info.volume;
      if (typeof info.currentTime === 'number') reported.currentTime = info.currentTime;
    }

    // Segment loop enforcement, from the player's own readout (never intent).
    // Past the end boundary: back to start. Reset to the top of the video
    // (the native loop/playlist trick always restarts at 0:00, and a natural
    // ENDED can slip through the same way): forward to start. The <1.5s test
    // deliberately ignores a person scrubbing anywhere else in the video —
    // §III.I.6 means the seek bar stays theirs; only the automatic restart
    // gets corrected.
    if (reported.playerState === PLAYING && typeof reported.currentTime === 'number') {
      if (segment.end > 0 && reported.currentTime >= segment.end) {
        command('seekTo', [segment.start, true]);
      } else if (segment.start > 0 && reported.currentTime < 1.5) {
        command('seekTo', [segment.start, true]);
      }
    }

    // Attribute the pause. A PAUSED we did not ask for is the person at the
    // keyboard, and it stands until they press play or the track changes.
    if (reported.playerState === PAUSED && prevState !== PAUSED) {
      if (expectPause) expectPause = false;
      else if (desired.status === 'Playing') userPaused = true;
    }
    if (reported.playerState === PLAYING) { userPaused = false; expectPause = false; }

    if (data?.event === 'onReady') { lastCorrection = 0; if (segment.start > 0) command('seekTo', [segment.start, true]); }

    if (data?.event === 'onError' || info?.errorCode) {
      const code = Number(info?.errorCode ?? info);
      onError(Number.isFinite(code) && code !== 0 ? code : 'unknown');
      return;
    }
    reconcile();
  });

  setInterval(reconcile, CORRECTION_INTERVAL_MS);

  return {
    render,
    setVolume,
    teardown,
    snapshot,
    get shellElement() { return shell; },
    set errorHandler(fn) { onError = fn; }
  };
})();
