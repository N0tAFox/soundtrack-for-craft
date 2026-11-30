# Notes for reviewers

*(Paste the body of this into AMO's "Notes for reviewers" field. Fill in the
TESTING section first — see the bracketed placeholder.)*

---

Thank you for reviewing this.

## What it does

Craft (craftrpgs.com) is an AI-driven tabletop RPG platform. A user stores
YouTube links they have chosen as scene music, and the in-game AI game master
selects which one suits the current scene. This extension reads that selection
and plays it in a YouTube player embedded in the Craft page, so the user does
not have to alt-tab to YouTube between scenes.

It plays only links the user has entered into their own Craft project. It does
not search, suggest, download, cache, or re-host any media.

## How it works, in one paragraph

The user's Craft project renders a link containing the marker `wocsCue=1`. The
content script reads the video id and playback status out of that link's `href`
and nothing else. It matches on that marker rather than on Craft's page
structure. The player is a standard YouTube `/embed/` iframe injected into the
Craft page itself.

## Permissions

**`storage` and `unlimitedStorage` are the only permissions requested.**
`storage` keeps the user's volume, their display preferences, the last cue seen
per game so that music can resume, and (1.3.0) their own ambience recordings and
the songs they are preparing. `unlimitedStorage` exists for those recordings,
which can be several megabytes each. All of it stays in local browser storage.

## What 1.3.0 adds

- **Your own sounds** (an extension page, also the Options page): the user adds
  audio files from their own disk for the ambience bed under the music. Each is
  decoded and measured in the page with Web Audio and kept in
  `storage.local`. **Sound packs** are ordinary zip files the user saves to and
  opens from their own disk, to share sounds. No network.
- **Add songs to a world** (an extension page): a world's maker fills in songs
  (YouTube link, name, moods, size). The page builds a zip of Craft "Stored
  Soundtrack" files. **Add to my world** opens that world's own Settings › CDF
  Import/Export page on craftrpgs.com (a normal tab, via `tabs.create`, which
  needs no permission), and `songs-import.js`, a content script, hands the zip
  to Craft's own file input there, exactly as if the user had dropped the file.
  It acts only when the user has just asked (a request in extension storage, for
  that world, used once, expiring after ten minutes). Craft then shows its own
  preview, and nothing is written until the user confirms it in Craft. The
  extension sends nothing itself. **Save as a file** offers the same zip for the
  user to drop by hand.

There is deliberately **no host permission for craftrpgs.com**. A declared
content script can read the DOM of a page the user already has open; it cannot
make requests to Craft, read cookies, or act as the user. An earlier design
polled Craft's API and was abandoned specifically because it would have required
standing authenticated access — more trust than a music player should ask for.

## Data collection

None. The manifest declares
`data_collection_permissions: { required: ["none"] }`.

There is no analytics, telemetry, crash reporting, account, or server belonging
to this project. The only network destination is YouTube, to play the video.
Nothing is transmitted anywhere else. The ambience recordings are bundled
public-domain / CC0 files (sources in `ambience/CREDITS.md`).

## YouTube Terms of Service

I have tried to follow YouTube's Developer Policies and Required Minimum
Functionality carefully rather than incidentally, and several design decisions
exist only because of them:

| Requirement | What the extension does |
|---|---|
| Embedded player viewport ≥ 200×200 | The frame is 400×225. The size is fixed in both CSS and JS and cannot be reduced by any setting. |
| No autoplay until more than half the player is visible | An `IntersectionObserver` gates playback and pauses if the player is scrolled out of view. |
| Nothing displayed in front of the player, controls included | The title bar sits *above* the iframe, never over it. Dragging uses pointer capture rather than the usual transparent drag shield, precisely so nothing is ever laid over the player. |
| Player functionality must not be blocked | `controls` are left at their default — I do not pass `controls=0`. If the user presses pause, the extension detects that it did not issue the pause and leaves the video paused rather than resuming it. |
| No playback from a player not displayed where the user is looking | The player is always visible in the page. It fades while idle and becomes fully opaque on hover or keyboard focus; the idle opacity is user-adjustable but floored at 30%, enforced both in CSS and clamped in JavaScript so that a stored setting cannot push it lower. Playback pauses when the tab is not in front, and stops entirely when the user leaves the game. |
| One auto-playing player per page | Exactly one browser tab plays at a time, even with several Craft tabs open. |

I am aware that a hidden or audio-only player would not be acceptable, and this
build has no capability to hide the player — there is no such code in the
package.

## If anything here is wrong

I have done my best to read these requirements correctly, but I am a hobbyist
developer and I may well have misread something. **If any part of this does not
meet YouTube's terms or Mozilla's policies, I would genuinely rather fix it than
argue about it.** Please tell me what is wrong and I will submit a revision
promptly — including removing or redesigning the player if that is what is
needed.

## Testing

The extension is inert except on `craftrpgs.com` game pages, and it needs a
Craft project that has the soundtrack fields configured, so it cannot be tested
against an arbitrary page.

[ FILL IN ONE OF THE FOLLOWING:
  - A test account: username / password
  - Or an Unlisted published Craft project link that reviewers can open
  Plus: which game to open, and confirmation that a track is set as the
  active cue. ]

Expected behaviour once on a game page:

1. The extension opens the project's "Active Soundtrack" pop-out automatically.
   On Craft's current play screen that button sits in the Pinned files side
   panel, so the extension opens that panel invisibly for a fraction of a
   second, clicks the button and puts the panel back as it was.
2. A YouTube player appears in the lower-right of the page, faded, showing the
   current track. It can be dragged anywhere.
3. Music plays. Hovering the player makes it fully opaque.
4. Switching browser tabs pauses it; returning resumes from the same position.
5. Navigating away from the game stops it entirely.
6. Pressing pause on the player leaves it paused.

If no cue has been set in the project, the extension's popup will say so rather
than doing anything.

The 1.3.0 pages can be tried without Craft:

7. Popup › **Your own sounds**: add any audio file of a few seconds or more under
   a new name; **Preview** plays it. **Save pack** downloads a zip with it;
   **Load a pack** reads that zip back.
8. Popup › **Add songs to a world**: paste any `https://www.craftrpgs.com/projects/<id>`
   address, add a song (a YouTube link, a name, one mood), then **Save as a
   file**: a zip of `.stored-soundtrack.json` files. With a world of your own on
   Craft, **Add to my world** opens its Settings › CDF Import/Export with the file
   loaded and Craft's preview showing; nothing is written unless you confirm it.

## Source

No minifiers, bundlers, transpilers or template engines are used. Every
JavaScript and CSS file in the package is byte-identical to its source. A build
script assembles the package (copying files, adding icon entries to the
manifest) but performs no transformation that affects readability. I am happy to
supply the full source repository and build instructions on request — it has no
dependencies and builds with a single `node build.mjs`.
