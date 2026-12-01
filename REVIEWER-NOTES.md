# Notes for reviewers

*(The long form of what goes into a store's notes for reviewers. Firefox Add-ons
allows 3,000 characters there, so the submission carries a shortened version of
this, with the test account filled in.)*

---

Thank you for reviewing this.

## What it is for

Craft (craftrpgs.com) is an AI-driven tabletop RPG platform. A world's maker
stores YouTube links as scene music, and the game's AI game master picks the one
that suits the current scene. This extension plays that pick: the YouTube video,
in a visible YouTube player embedded in the Craft game page, so the player does
not have to alt-tab to YouTube and swap videos by hand every time the scene
turns. It is the same thing as opening the video in a tab beside the game, done
for them.

It is **not** a background player, an audio-only player, a downloader, or a way
around YouTube's own apps or YouTube Premium. It plays only links that a world's
maker entered into their own Craft world, and only while the video is on screen
in front of the user.

## Where this could be misread, and why it is within the rules

I would rather name these myself than have you find them:

1. **It is used for music.** The videos people pick are mostly soundtracks, and
   the extension is named for that. Using a YouTube embed for music is fine; what
   YouTube's Developer Policies forbid is separating the audio from the video and
   playing from a player the user cannot see. This extension does neither: the
   video always plays in the embedded player at 400×225 (twice the 200×200
   minimum), it starts only when more than half of the player is in view, it
   pauses when the tab is hidden or the player is scrolled out of view, it never
   overrides a pause the user made, and only one tab plays. There is no hidden,
   collapsed or audio-only mode in this build: there is no code for one in the
   package.
2. **The player can fade while idle.** Until 1.3.1 it faded to 30% opacity by
   default when the mouse was not over it. Since 1.3.2 it is fully solid by
   default; a user may choose to let it fade while idle, never below 50%, which
   is enforced in the CSS and clamped again in the JavaScript, so no stored
   setting can go lower. Hovering or focusing it brings it to 100% at once, and
   nothing is ever drawn over the player.
3. **It clicks parts of Craft's interface.** Craft renders the link this
   extension reads only inside a pinned file's window. So once per game load the
   extension opens that "Active Soundtrack" window (invisibly, for a fraction of
   a second) and puts the side panel back as the user had it; it changes no data.
   Separately, and only after the user presses "Add to my world" on the
   extension's own page, it puts the songs file the user prepared into that
   world's Craft import box, exactly as dropping the file there would. Craft then
   shows its own preview and writes nothing unless the user confirms. The
   extension makes no network request to Craft in either case.
4. **It plays sound of its own.** The ambience under the music (rain, a crowd,
   a fire) is the extension's own bundled recordings, all public domain or CC0
   and credited in `ambience/CREDITS.md`, or recordings the user adds from their
   own disk. It plays through Web Audio in the page, always well below the music,
   and it is not YouTube content.
5. **It asks for `unlimitedStorage`.** Only for those user-added recordings,
   which can be several megabytes each. They stay in local extension storage and
   are never transmitted.

## How it works, in one paragraph

The user's Craft world renders a link containing the marker `wocsCue=1`. The
content script reads the video id and playback status out of that link's `href`
and nothing else. It matches on that marker rather than on Craft's page
structure. The player is a standard YouTube `/embed/` iframe
(`youtube-nocookie.com`) injected into the Craft page itself.

## Permissions

**`storage` and `unlimitedStorage` are the only permissions requested.**
`storage` keeps the user's volume, their display preferences, the last cue seen
per game so that music can resume, and their own ambience recordings and the
songs they are preparing. `unlimitedStorage` exists for those recordings. All of
it stays in local browser storage.

There is deliberately **no host permission for craftrpgs.com**. A declared
content script can read the DOM of a page the user already has open; it cannot
make requests to Craft, read cookies, or act as the user. An earlier design
polled Craft's API and was abandoned specifically because it would have required
standing authenticated access: more trust than this extension should ask for.

## What 1.3 adds

- **Your own sounds** (an extension page, also the Options page): the user adds
  audio files from their own disk for the ambience bed under the music. Each is
  decoded and measured in the page with Web Audio and kept in `storage.local`.
  **Sound packs** are ordinary zip files the user saves to and opens from their
  own disk, to share sounds. No network.
- **Add songs to a world** (an extension page): a world's maker fills in songs
  (YouTube link, name, moods, size). The page builds a zip of Craft "Stored
  Soundtrack" files. **Add to my world** opens that world's own Settings › CDF
  Import/Export page on craftrpgs.com (a normal tab, via `tabs.create`, which
  needs no permission), and `songs-import.js`, a content script, hands the zip
  to Craft's own file input there. It acts only when the user has just asked (a
  request in extension storage, for that world, used once, expiring after ten
  minutes). **Save as a file** offers the same zip for the user to drop by hand.
- **1.3.2:** the player is fully solid by default, and an idle fade, if the user
  chooses one, stops at 50%.

## Data collection

Nothing is transmitted. The Firefox manifest declares
`data_collection_permissions: { required: ["none"] }`, since Mozilla counts
only data that leaves the device. Chrome's privacy form also counts data handled
on the device, so the Chrome listing discloses "Website content": the
soundtrack links the extension reads from the Craft page and keeps in local
extension storage (see PRIVACY.md for the full list).

There is no analytics, telemetry, crash reporting, account, or server belonging
to this project. The only network destination is YouTube, to play the video.
Nothing is transmitted anywhere else.

## YouTube Terms of Service

I have tried to follow YouTube's Developer Policies and Required Minimum
Functionality carefully rather than incidentally, and several design decisions
exist only because of them:

| Requirement | What the extension does |
|---|---|
| Embedded player viewport ≥ 200×200 | The frame is 400×225. The size is fixed in both CSS and JS and cannot be reduced by any setting. |
| No autoplay until more than half the player is visible | An `IntersectionObserver` gates playback and pauses if the player is scrolled out of view. |
| Nothing displayed in front of the player, controls included | The title bar sits *above* the iframe, never over it. Dragging uses pointer capture rather than the usual transparent drag shield, precisely so nothing is ever laid over the player. |
| Player functionality must not be blocked | `controls` are left at their default; I do not pass `controls=0`. If the user presses pause, the extension detects that it did not issue the pause and leaves the video paused rather than resuming it. |
| No playback from a player not displayed where the user is looking | The player is always visible in the page and fully solid by default. A user may choose an idle fade, floored at 50% (CSS and JavaScript both enforce it), and hover or keyboard focus restores 100%. Playback pauses when the tab is not in front, and stops entirely when the user leaves the game. |
| One auto-playing player per page | Exactly one browser tab plays at a time, even with several Craft tabs open. |

## If anything here is wrong

I have done my best to read these requirements correctly, but I am a hobbyist
developer and I may well have misread something. **If any part of this does not
meet YouTube's terms or the store's policies, I would genuinely rather fix it
than argue about it.** Please tell me what is wrong and I will submit a revision
promptly, including removing or redesigning the player if that is what is
needed.

## Testing

The extension is inert except on `craftrpgs.com` game pages, and it needs a
Craft world with the soundtrack set up, so it cannot be tested against an
arbitrary page. The store submission gives a test account (Craft signs in with
a code sent by email, so the account comes with its mailbox) and a game in the
world "Soundtrack for Craft — Showcase", a small world made to demonstrate the
extension, where a song is already chosen.

Expected behaviour once on the game page:

1. The extension opens the game's pinned "Active Soundtrack" window
   automatically: it opens Craft's Pinned files panel invisibly for a fraction
   of a second, clicks the window button and puts the panel back as it was.
2. A YouTube player appears in the lower-right of the page, fully visible,
   showing the current track. It can be dragged anywhere.
3. Music plays, with a quiet ambience under it (sea and wind at the harbor).
4. Switching browser tabs pauses it; returning resumes from the same position.
5. Navigating away from the game stops it entirely.
6. Pressing pause on the player leaves it paused.

If no cue has been set in the world, the extension's popup says so rather than
doing anything.

The 1.3 pages can be tried without Craft:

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
manifest) but performs no transformation that affects readability. The full
source is public at https://github.com/N0tAFox/soundtrack-for-craft; it has no
dependencies and builds with a single `node build.mjs`.
