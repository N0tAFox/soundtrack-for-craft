# Soundtrack for Craft

Scene music for [Craft](https://www.craftrpgs.com) sessions, played as YouTube videos in a visible
player on the game page. The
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
sheet, and pin that file (it then appears under the game's **Pinned files**).
The extension opens Craft's window for it automatically when a game loads.

**Optional, 1.1.0+.** A world can add to the same link `&wocsSize=` (how big the moment is: Silence, Underscore,
Spotlight or Score), `&wocsTrack=` (how big the track is, 1.2.0+: Underscore, Spotlight or Score), `&wocsAmb=` (ambience layers, comma-separated), `&wocsMood=` and `&wocsAlt=` (the Next runner-ups: JSON rows
of `[videoId, start, end, name]`, percent-encoded), and may render a **Song list**: links carrying `wocsLib=1`,
`wocsMood=` and `wocsSize=`. A world that sends none of this plays exactly as before.

**Optional, 1.3.0+.** `&wocsAmb=` may also carry a world's own sound names (2 to 12 letters, a to z). A listener
hears one when they have that sound: see "Your own sounds and sound packs" below.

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
- The player is fully solid by default (1.3.2). An idle fade is the user's
  choice, floored at 50% in both `popup.html` and `player.js`, so editing stored
  settings by hand cannot make the player hard to see.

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
| No playback from a player not displayed | solid by default; an opt-in idle fade floors at 50%, enforced in CSS *and* clamped in JS |

The opacity slider is a preference; the floor is not. It is enforced in two
places so that editing stored settings cannot get past it either.

**Do not** read "more than half visible" as a rule about opacity — it is about
how much of the player is on screen. There is no sanctioned opacity floor. Until
1.3.1 the idle fade was on by default at 30%; since 1.3.2 the player is solid
unless the user chooses a fade, and 50% keeps the video and YouTube's branding
plainly legible over any page.

---

## The listener's own say (1.1.0)

All of it is local to the person listening; nothing reaches the game or the GM.

- **Music:** All, Big moments only (Score and Spotlight moments; quieter ones hold back the music) or Off (ambience
  only). A Spotlight moment is a quiet song that has the moment to itself.
- **Fade between tracks:** a change of track fades out and in rather than cutting.
- **Next:** another song for the same moment: the world's own runner-ups when it sends them, else songs of the
  same mood and size from its Song list.
- **Pick a song:** the world's Song list by mood, with search, or a pasted YouTube link. A pick plays until the GM
  changes the music, or for good with **Keep my pick**; **Back to the game's music** ends it. Clicking a song in
  the sheet's own Song list does the same.
- **Ambience:** on or off, its own volume, and **No sudden sounds** (no thunder cracks). **Try a sound** plays one of
  them in the game for a minute, under whatever music is on.

**Ambience** is `ambience.js`: looping recordings mixed in the page with Web Audio, two or three at once, soft, and
always below the music. Each recording is brought to one loudness (-24 LUFS, the unit YouTube levels music by), its
swells and pops are held back, and two or three layers together are as loud as one. Under music the bed is at least
10 dB below what that music is taken to be at the listener's own music volume, about 18 at the default volumes; the
music's loudness is estimated from the track's size, because a cross-origin player cannot be measured.

The recordings are the extension's own files in `ambience/`, listed with their measured numbers in
`ambience/index.json` (`{ "files": { "wind": { "file": "ambience/wind.ogg", "gain": 0.43, "from": 0, "to": 51.4 }, ... } }`),
with their sources and licences in `ambience/CREDITS.md`. An entry may also be just the file's path; it is then
measured, more roughly, while playing. They are not YouTube, so the player rules above do not reach them. A layer
with no file is simply not played.

## Your own sounds and sound packs (1.3.0)

The popup's **Your own sounds** (also the extension's Options page) opens a page where a listener adds recordings of
their own to the ambience:

- **Add a sound:** pick a recording (OGG, MP3, WAV, M4A or FLAC, up to 15 MB) and say what it is: a built-in sound it
  replaces (rain, fire…) or a new name of 2 to 12 letters that a world can ask for. It is measured on the spot with
  the code that measured the bundled recordings (`WocsAmbience.math.analyse`: the most even 78 seconds, brought to
  -24 LUFS), so it sits exactly as softly. A recording longer than four minutes keeps only its loop, as WAV.
- **Preview** plays it on the page with no music; **Try in game** plays it in the game for a minute, under the
  music; **Softer / Louder** moves it −12 to +6 dB from where it was measured; **Delete** brings back the built-in
  sound it replaced.
- **Sound packs:** **Save pack** writes the ticked sounds, their names and credits into one `.zip`; **Load a pack**
  reads one. A pack is an ordinary zip (`pack.json` and the recordings), so a world's maker can build one with any
  zip tool; without `pack.json` each recording comes in under its own file name. This is how a world hands its own
  sounds to its players.

The sounds live in the extension's local storage in that browser (`ownSounds`, with `ownSound:<name>` holding each
file as base64, because extension storage takes no raw bytes in every browser). Nothing is uploaded. A world names
its own sounds in its Soundtrack Signal Map (`ownSounds`: name, words, place words, indoors) and sends them in
`wocsAmb` like the built-in ones; a listener without that sound hears nothing for it.

## Adding songs to a world (1.3.0)

For a world's maker. The popup's **Add songs to a world** opens a page where each song is filled in (the YouTube
link, a name, moods, kinds of scene, size, how strong, whether the GM keeps it for naming or it opens or closes an
era, start and end, notes for the GM) and kept in a list. **Add to my world** turns the list into one zip of Stored
Soundtrack files (`<Name>.stored-soundtrack.json`, in the folder chosen) and opens the world's **Settings › CDF
Import/Export** in Craft; there `songs-import.js` hands the zip to Craft's own import box. Craft shows its full
preview and writes nothing until the maker confirms it. **Save as a file** saves the same zip to drop there by hand,
and **Copy JSON** copies one song's fields.

The moods and kinds of scene offered are the Soundtrack for Craft package's own; a world with other words sets them
on the page. A world whose soundtrack script keeps its own index of songs (Winds of Change's does) picks a new song
by itself only after that index is rebuilt; its GM can name it at once.

## For builders: adding a built-in sound

```bash
node tools/add-sound.mjs path/to/recording.ogg --name cave --credit '"Cave drips" by …, CC0, <https://…>'
node tools/add-sound.mjs --measure        # measure every listed recording again
node tools/add-sound.mjs --remove cave
```

`add-sound` copies the recording into `src/ambience/`, lists it in `index.json`, credits it in `CREDITS.md` and
measures it with the extension's own code in a headless Edge or Chrome (offline, a throwaway profile; `--browser`
picks one). A built-in name replaces that sound, and a sound that plays another's recording follows it (the storm
plays the rain's: `"same": "rain"`). Only recordings you may share belong here: public domain or CC0, or a licence
whose terms the credit line meets.

## Security posture

**Two permissions: `storage`, and `unlimitedStorage` (1.3.0) because a listener's own recordings can be several
megabytes each.** That is the whole list.

- **`songs-import.js` runs on Craft pages but does nothing** unless the Add songs page has just asked (a request in
  extension storage, for that world, under ten minutes old, used once) and that world's Settings › CDF Import/Export
  is open. Then it puts the prepared zip into Craft's own import box, as dropping the file there would; Craft's
  preview and the maker's confirmation decide the rest. It makes no request of its own.

- **`ambience/` is web-accessible** so the page can play the recordings. That exposes the recordings and nothing
  else, though a page could tell from them that the extension is installed.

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
  why the pop-out button is found by `"Open … in a window"` (`"… in a popout"`
  before Craft's November 2026 play screen; both match) rather than by class.
  Contracts can still be reworded: when the wording changed, auto pop-out
  silently did nothing for weeks. The attempt now reports how it went in the
  diagnostics (`tabs[].popout`).
- **Craft builds the Pinned files panel the first time it is opened** (its
  November 2026 play screen), and the window button lives there: on a fresh load
  there is no button, hidden or otherwise. So once per game load the extension
  sets `data-wocs-opening` on `<html>` (player.css then keeps the panel and any
  opening window invisible and click-through), opens Pinned files, clicks the
  button and shuts the panel — re-opening whichever panel was open and touching
  nothing else. Craft commits the window on the click, so the panel can shut at
  once; in testing the whole thing took about a fifth of a second. A reload
  resets Craft's layout (every panel and window closes), which is why acting
  right after load disturbs nothing of the user's.
- **Craft's panels animate in with `requestAnimationFrame`**, which a hidden or
  background tab does not run: a panel opened there stays `visibility: hidden`,
  and `innerText` is empty for anything hidden that way. Identify rows by leaf
  `textContent` and labels, never by `innerText` alone.

---

## Layout

```
src/
  browser-api.js               browser/chrome namespace shim
  content.js                   cue reading, game scoping, Craft pop-out handling, the Song list
  ambience.js                  the ambience bed under the music (Web Audio), and how a recording is measured
  ambience/                    the ambience recordings, index.json and CREDITS.md
  sounds.html  sounds.js       Your own sounds: the listener's recordings and sound packs (1.3.0)
  packs.js                     sound packs: names, zips in and out, pack.json
  songs.html  songs.js         Add songs to a world (1.3.0)
  songs-core.js                a song as a Stored Soundtrack file, and the import zip
  songs-import.js              on a world's import page, hands Craft the zip the songs page prepared
  pages.css                    the look of both pages
  player.js  player.css        the in-page player
  background-core.js           which tab plays — shared
  background-chromium.js       service-worker entry point
  background-firefox.js        event-page entry point
  popup.html  popup.js         controls
manifests/                     one per engine
icons/                         icon.svg + PNGs, make-pngs.html to regenerate
build.mjs                      assembles dist/, writes the zip
tools/add-sound.mjs            adds, measures or removes a built-in sound
test/                          npm test (background, controls, page parsing, ambience, packs and songs)
```

## License

MIT — see [LICENSE](LICENSE).
