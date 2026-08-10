# Soundtrack for Craft

Contextual background music for [Craft](https://www.craftrpgs.com) sessions. The
GM picks a YouTube cue that fits the scene; it plays for you automatically, and
changes when the scene does.

Works with **any** Craft project that has the soundtrack files set up — nothing
here is specific to one world.

Builds for **Chromium** (Chrome, Edge, Opera, Brave, Vivaldi) and **Firefox**
(including forks such as Zen, LibreWolf and Waterfox) from one source tree.

> Not affiliated with, endorsed by, or connected to Craft or YouTube.

---

## What it needs from Craft

The extension reads **one link** that your Craft project renders. Without it
there is nothing to play, so this part comes first.

Your `active-soundtrack` file type needs a computed field called `playerLink`:

```
load($self.selectedSoundtrack)?.videoId
  ? `[▶ ${load($self.selectedSoundtrack)?.name ?? 'Cue'} — ${$self.status}](https://www.youtube.com/watch?v=${load($self.selectedSoundtrack).videoId}&wocsCue=1&wocsStatus=${$self.status})`
  : null
```

…and your `stored-soundtrack` type needs `videoId`, parsed from the stored URL:

```
$self.youtubeUrl ? $self.youtubeUrl.split('v=').at(-1).split('&').at(0).split('#').at(0).split('?').at(0).split('/').at(-1) : null
```

That chain handles every YouTube URL shape — `watch?v=`, `youtu.be/`, `/embed/`,
extra parameters, timestamps. Do not "simplify" it without re-testing; an
earlier ordering silently returned `30` for `youtu.be/ID?t=30`.

Render `playerLink` through a **Markdown** component on the Active Soundtrack
sheet, and keep that file reachable in the Game Sidebar. The extension opens
Craft's pop-out for it automatically.

---

## Install

**From a release** — download the package from
[Releases](../../releases/latest) and follow [INSTALL.md](INSTALL.md). That is
the path for anyone who is not building this themselves, and it covers the part
that trips people up: a Chromium zip has to be unzipped and loaded as a folder,
because Chrome will not install a packaged extension from outside its store.

**From source** — build it, then:

- **Firefox / Zen**: `about:debugging#/runtime/this-firefox` → *Load Temporary
  Add-on…* → pick `dist/firefox/manifest.json`. Temporary add-ons vanish when
  the browser closes; permanent installation requires a Mozilla-signed build.
- **Chrome / Edge / Opera**: `chrome://extensions` → enable *Developer mode* →
  *Load unpacked* → pick the `dist/chromium` **folder** (not the manifest).

Then open a Craft game. Music starts on its own — there is no button to press.

> Content scripts are not injected into tabs that were already open. If nothing
> happens, reload the Craft tab first; the popup will tell you so.

---

## Build

No dependencies, no bundler. Node 18+.

```bash
node build.mjs              # both engines -> dist/chromium, dist/firefox
node build.mjs --zip        # also package for upload
node build.mjs firefox      # one engine
```

On Windows PowerShell 5.1, chain with `;` rather than `&&`.

Both engines build from the same `src/`. The only file that differs is the
background entry point, because Chromium MV3 backgrounds are service workers and
Firefox MV3 uses event pages — everything else is shared verbatim, so a change to
how Craft is read fixes both at once.

---

## One build, visible by construction

The player is in the page, sized, un-obscured, and pauses when no game tab is in
front. That is not a default that can be switched off — there is no code in this
repository to hide, collapse or shrink it, and no setting that would reach such
code if there were.

That matters because YouTube's Developer Policies §III.I.9 forbid playing from a
player "not displayed in the page, tab, or screen that the user is viewing", and
the Required Minimum Functionality rules set a 200×200 floor and forbid putting
anything in front of a player. The reliable way to honour that is to have no
hiding path at all rather than one that is off by default.

Two places enforce it rather than document it:

- `build.mjs` refuses to copy a `NEVER_SHIP` list into any build, so a stray file
  in a working `src/` cannot end up in a package.
- The opacity slider is floored at 30% in both `popup.html` and `player.js`, so
  editing stored settings by hand cannot fade the player to nothing.

---

## How it works

```
Craft page                          extension
──────────                          ─────────
playerLink anchor ──► content.js ──► background (which tab plays?)
                          │                    │
                          └──► player.js ◄─────┘
                               (in the page)
```

**Reading the cue.** The content script finds
`a[href*="wocsCue=1"]` and reads `v=` and `wocsStatus=` out of the href. It
matches **our sentinel, not Craft's DOM structure** — Craft is in open beta and
its class names will churn; the sentinel will not. It takes the **last** match,
because the transcript accumulates one entry per cue change and the first would
be the oldest.

**The player lives in the page.** This is the single most important design
decision, and it was not the original one. An extension page is not a website,
and everything that follows from that was a problem: no referrer (YouTube error
153), no user activation (Firefox refused audio outright), a service worker with
no DOM to hold an iframe, an event page the browser kept reclaiming. Moving the
player into the Craft page removed all four, plus four permissions.

**Playback is scoped to one game**, identified by the `/games/<id>` segment:

| Situation | Result |
|---|---|
| A tab on that game is in front | **Playing** |
| Still on the game, another tab in front | **Paused** in place — position kept |
| No tab on that game at all | **Silent** — player torn down |

Paused and Silent are different on purpose. Tearing down loses the playback
position, so a tab switch must pause, never destroy. Only leaving the game
destroys.

**Exactly one tab plays.** Two tabs playing the same track a moment apart is
audibly awful, and YouTube allows only one auto-playing player per screen.

**A cue cache** remembers the last track per game, so arriving with Craft's
sidebar collapsed still starts music. It cannot learn about cue *changes* while
the link is unmounted — it fixes "no music", never "wrong music".

---

## Why the player looks the way it does

Every choice below is a rule, not taste. YouTube's Required Minimum
Functionality and Developer Policies §III.I govern any client embedding their
player — which includes a plain iframe, not just the JS API.

| Constraint | Consequence |
|---|---|
| Viewport ≥ 200×200 | frame is 400×225 |
| No autoplay until >half the player is visible | `IntersectionObserver` gates playback |
| Nothing drawn **in front of** the player | header sits *above* the iframe; drag uses pointer capture, not an overlay |
| Controls must not be blocked | no `controls=0`; a user pause is respected, not overridden |
| No playback from a player not displayed | opacity floors at 30%, enforced in CSS *and* clamped in JS |

The opacity slider is a preference; the floor is not. It is enforced in two
places so that editing stored settings cannot get past it either.

**Do not** read "more than half visible" as a rule about opacity — it is about
how much of the player is on screen. There is no sanctioned opacity floor; 30%
is a judgement about where a fade stops being a fade.

---

## Security posture

**One permission: `storage`.** That is the whole list.

- **No host permission on `craftrpgs.com`.** A declared content script reads the
  DOM of pages you already have open. It cannot make network requests to Craft,
  read cookies, or act as you.
- No API calls, no tokens, no credentials, no analytics, no backend.
- The only network destination is YouTube, to play music.

An API-polling design was considered and **rejected**. It would not have needed
to *store* a credential — the browser attaches your session cookie
automatically — but it would have needed standing permission to make
authenticated requests as you, at any time, with no tab open. Too much trust for
a music player. Reading a rendered link is weaker, and the limitations that come
with it are accepted deliberately.

See [PRIVACY.md](PRIVACY.md).

---

## Publishing

```bash
node build.mjs --zip
```

`--zip` writes the archive with Node rather than shelling out. Windows
PowerShell's `Compress-Archive` writes entry paths with **backslashes**, which
the ZIP spec forbids and AMO rejects outright. Building the archive here also
keeps it byte-reproducible regardless of which machine built it.

For Firefox, **"On your own"** (unlisted) at
[addons.mozilla.org](https://addons.mozilla.org) gets the build signed without a
public listing — enough for a permanent install, and you can attach the signed
`.xpi` to a GitHub release. Bump `version` before every re-upload; AMO refuses a
version it has already signed.

Note that unlisted is not a private channel: Mozilla's policies apply
*"regardless of how they are distributed"*. Only the **store** build should ever
be submitted, listed or not.

For Chromium engines, `dist/chromium` is the artifact for all of them — Chrome,
Edge, Brave, Vivaldi and Opera/Opera GX share a package format. **[OPERA.md](OPERA.md)**
covers the Opera GX routes in detail (sideload, Chrome Web Store via Opera's
shim add-on, or a native Opera Add-ons listing) and the acceptance criteria that
differ from Chrome's.

---

## Things worth knowing before you change anything

Hard-won, in the order they cost the most time.

- **CSS hiding never unmounts; collapsing does.** Craft unmounts the cue link
  when the sidebar or its collapsible closes, which is why the extension opens a
  floating pop-out and hides *that* with CSS instead.
- **Craft's pop-out is identified by `react-draggable`**, a functional class from
  the drag library — far more stable than Tailwind utilities. Geometry misleads:
  the sidebar is `position: fixed` while the pop-out is `position: absolute`, so
  a rule keyed on `fixed` hides exactly the wrong thing.
- **Use `offsetWidth`, not `getBoundingClientRect().width`**, when comparing
  against `window.innerWidth`. The rect is the post-transform visual box and a
  mount animation's `scale()` skews it both ways.
- **A reconcile loop needs to know intent.** Re-asserting "should be playing"
  every two seconds also overrode the user's pause button, because a person
  pausing and a browser refusing to start look identical from the outside.
- **`:focus-within` survives a tab switch.** Clicking into the player leaves it
  stuck fully opaque on return, so focus is dropped when the tab leaves.
- **Craft is a single-page app.** Re-read `location.href` on every mutation
  batch; capturing it once at injection misses every navigation.
- **`aria-label` is an accessibility contract** and outlives restyling, which is
  why the pop-out button is found by `"Open … in a popout"` rather than by class.

---

## Layout

```
src/
  browser-api.js               browser/chrome namespace shim
  content.js                   cue reading, game scoping, Craft pop-out handling
  player.js  player.css        the in-page player
  background-core.js           which tab plays — shared
  background-chromium.js       service-worker entry point
  background-firefox.js        event-page entry point
  popup.html  popup.js         controls
manifests/                     one per engine
icons/                         icon.svg + PNGs, make-pngs.html to regenerate
build.mjs                      assembles dist/, writes the zip
test/                          node test/background-restart.test.mjs
```

## License

MIT — see [LICENSE](LICENSE).
