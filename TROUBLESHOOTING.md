# Soundtrack for Craft — troubleshooting

**Audience: Orbit.** This is a reference for walking a player through a
soundtrack problem before it reaches Aaron. Load it when someone reports one;
it does not need to sit in standing context.

## How to use this

**You cannot see their browser.** You cannot read the extension's state, check a
setting, or tell whether the player is on screen. Every fact here has to be
*asked for*. Ask one question at a time and wait — a list of six questions comes
back half-answered.

**Start with the popup's status line.** Clicking the extension's toolbar icon
opens a small panel whose first two lines say what it thinks is happening. That
one line usually names the problem outright, and the decoder table below turns
it into a fix. Getting it costs the player five seconds and saves both of you a
guessing game.

**Do not invent settings.** The controls that exist are listed under "The popup"
below. If a fix would need a control that is not there, it is not a fix.

**Roughly two-thirds of reports are the first two entries in "First moves".**
Try those before diagnosing anything.

---

## First moves

In order. Stop when the music comes back.

1. **Reload the Craft tab** (F5). The extension's in-page half is injected when
   a page loads, so a tab that was already open when the extension was installed
   or updated has no soundtrack code running in it at all. This is the single
   most common cause, and after any extension update it is *expected*.
2. **Check the toolbar icon is there and the dot is not grey.** Green dot =
   sound is actually coming out. Grey = idle or stopped. Red = an error, and the
   panel will name it.
3. **Check "Soundtrack on" is ticked** in the popup.
4. **Check a soundtrack is actually selected in Craft.** The extension plays
   what the Active Soundtrack file points at. If nothing is selected there, there
   is nothing to play and the panel says "No cue detected".
5. **Make sure the game tab is the one in front.** Playback stops when you
   switch tabs, on purpose — see "Working as intended".

---

## The popup

What a player actually has, in the published build. If you suggest something
not on this list, they will not find it.

| Control | What it does |
|---|---|
| **Volume** | The reliable volume control. Use this one. |
| **Player opacity** | How faint the player may go when you aren't hovering it: 100% (the default) keeps it solid, 50% is the lowest. |
| **Soundtrack on** | Master switch. |
| **Next** | Another song for the same moment. Plays for you only. |
| **Pick a song…** | The game's Song list, or a pasted YouTube link. Plays for you only, until the game changes the music. |
| **Keep my pick** | Keeps your pick even when the game changes the music. |
| **Back to the game's music** | Ends your pick. |
| **Music** | All · Big moments only (big scenes, and quiet songs that have the moment to themselves) · Off (ambience only). |
| **Fade between tracks** | Fades instead of cutting. On by default. |
| **Ambience** · **Ambience volume** | The wind, fire, crowd… and how loud. Always softer than the music: at any setting it stays well below it. |
| **Try a sound** | Plays one of the sounds in your game for a minute, under whatever music is on. |
| **No sudden sounds** | Leaves out thunder cracks. |
| **Your own sounds** | Opens a page to add recordings of your own (one replacing a built-in sound, or a new sound a world can ask for), nudge them softer or louder, and save or load sound packs. They stay in this browser. |
| **Add songs to a world** | For a world's maker: opens a page that turns songs (link, moods, size…) into Stored Soundtrack files and loads them into the world's Craft import, where Craft shows a preview before anything is written. |
| *Advanced ▸* **Auto pop-out** | Opens Craft's soundtrack window when a game loads: Pinned files opens invisibly for a fraction of a second, and the side panel is put back as it was. On by default. |
| *Advanced ▸* **Hide Craft's pop-out** | Keeps that pop-out loaded but invisible. On by default. |
| *Advanced ▸* **Diagnostics** | Dumps the state as text. The escalation artifact. |

There is **no** "pause when hidden" control and **no** way to hide the player.
Both are deliberate — see "Working as intended". Pausing when the game tab is not
in front is unconditional, so there is nothing to switch.

---

## Status line decoder

Ask the player to read the second line of the popup verbatim.

| It says | Means | Do this |
|---|---|---|
| **No Craft tab connected** / Reload the Craft page | No game tab is talking to the extension | Reload the Craft tab. If it persists, the extension may be disabled — check the browser's add-ons page. |
| **Site access is off for craftrpgs.com** | Browser is withholding permission | Firefox/Zen: Add-ons → Soundtrack for Craft → Permissions → allow craftrpgs.com. Chrome/Edge/Opera: Extensions → Details → Site access → On specific sites. Then reload the tab. |
| **No cue detected** / Open the Active Soundtrack in Craft | Extension is fine; nothing is selected | Check the Active Soundtrack file has a soundtrack selected. This is a Craft-side problem, not an extension one. |
| **Paused — the game tab is not in front** | Another tab or window is focused | Switch back to the game. Working as intended. |
| **Waiting for a game tab** | No tab on this game is open | Open the game. |
| **Paused by you — press play on the player** | Someone pressed pause on the player itself | Press play on the player. The extension will not override a manual pause — that is deliberate. |
| **Paused — the player is off screen** | Less than half the player is visible | Drag it back into view by its title bar, or restore/enlarge the window. Playback is not allowed to start while it is mostly off screen. |
| **Starting…** or **… — starting…** | Handing off to YouTube | Wait ~5 seconds. If it sticks, go to "Nothing happens at all". |
| **Playing (remembered)** | Playing from a cached cue | Normal. Means the sidebar was closed when the game opened, so the last known cue was reused. |

---

## Symptoms

### Nothing happens at all — no player, no sound

Work down: reload the tab → check "Soundtrack on" → check the status line and
use the decoder above. If the panel says the extension has no Craft tab even
after a reload, have them confirm the extension is enabled in the browser's
add-ons page.

If the player *appears* but never starts, and the status sticks on "starting",
that is usually YouTube refusing the specific video — get the error text (below).

### The player is there but silent

- Is the dot green? Green means the extension believes audio is playing. If it
  is green and they hear nothing, the problem is **volume**: the popup's Volume
  slider, the player's own mute button, or the operating system's mixer (browser
  tabs can be muted individually in the OS volume panel).
- Is the tab muted? Right-click the tab → Unmute.

### It plays, then stops when I do something else

Working as intended. See below.

### The player vanished while I was away (Chrome)

**Ask what version they are on first.** Before 1.0.2 this was a bug: Chrome
retires the extension's background worker after ~30 seconds idle, and it was
taking the player down with it. Anything older than 1.0.2 should update.

On a current build the remaining cause is Chrome's **Memory Saver**, which
discards inactive tabs to reclaim memory. The signature is different — a
discarded tab *reloads* when you return, so the whole Craft page comes back
fresh and the music restarts from the beginning, rather than the player simply
being absent.

Fix: Chrome → Settings → Performance → Memory Saver → **Always keep these sites
active** → add craftrpgs.com.

### The music restarted from the beginning

Switching tabs should *pause* rather than restart. If it genuinely restarts each
time, that is a real bug — collect diagnostics and escalate.

Changing scene legitimately starts a new track from the beginning when the GM
has selected a different one.

### No ambience

The ambience plays only when the world sends it (Winds of Change does from its v18) and the extension has the
recordings. **Try a sound** tells you whether the sound itself works: it needs no word from the world, only an open
game in front. The popup's Ambience line shows what is playing now; a sound marked **(not installed)** there has no
recording in this build, and **No ambience sounds installed in this build yet** means the build has none.

It is meant to be soft. Raise **Ambience volume** if you cannot hear it; it never rises past a set distance below the
music, so a big piece always covers most of it, and it comes forward by itself when the music stops.

A browser starts sound only after the page has had a click or a key press, so the ambience may wait for your first
click in the game.

A sound your world asks for that you don't have shows as **(not installed)**: add a recording under that name on the
**Your own sounds** page, or load the sound pack the world's maker gives out.

### My own sound is too loud, too soft, or wrong

On the **Your own sounds** page, move its **Softer / Louder** slider; a sound that is playing follows at once.
**Delete** removes it, and a built-in sound it replaced comes back. Your own sounds are measured when you add them, to
the same soft loudness as the built-in ones, so a quiet recording is lifted only so far: past that, its hiss would come
up with it.

### Add to my world opened Craft but nothing was loaded

The songs page hands its file to Craft only on that world's **Settings › CDF Import/Export**, once, and within ten
minutes, while you are signed in to Craft. If the page took longer, or the address on the songs page is another
world's, press **Save as a file** and drop the file on that settings page yourself. Either way Craft shows its preview
first; nothing is added until you confirm it there.

### The music didn't change when the scene changed

The extension reads a link in Craft's page. Craft only puts that link on the
page once the soundtrack file has been shown — on its current play screen, once
**Pinned files** has been opened — and until then the extension keeps playing
the last thing it knew about. This is why "Auto pop-out" exists: when a game
loads, it opens Craft's soundtrack window (out of sight) for you.

Fix: make sure Auto pop-out is on, and reload the tab. If they turned Auto
pop-out off, that is the cause. If it is on, the diagnostics' `tabs[].popout`
says how the attempt went (see below).

### The player is too faint / in the way

- **Faint:** raise **Player opacity** to 100%, the default. It cannot go below 50%.
- **In the way:** drag it by its title bar. It remembers where it was put.
- **Wanting it gone entirely:** not possible, and not an oversight. See below.

### The volume slider on the player is fiddly

Known, and not fixable at this size. At the player's dimensions YouTube uses its
compact control layout, where the volume slider drops down across the play and
next buttons — so travelling to it crosses those controls and it collapses.

**Use the popup's Volume slider instead.** It does the same job and is not
affected. Do not escalate this one.

### Craft's soundtrack pop-out window is invisible

Working as intended — "Hide Craft's pop-out" is on by default. The window has to
stay open for the extension to see cue changes, so it is kept loaded but hidden
rather than closed. If a player wants to see it, untick that setting.

### Two tabs, two soundtracks

Should not happen — exactly one tab plays. If they genuinely hear doubled or
echoing audio, collect diagnostics and escalate.

---

## Error messages

If the panel shows a red error line, the wording maps to a cause:

| Message | What it means | Who fixes it |
|---|---|---|
| Video removed or private | The cue points at a video that no longer plays | **GM** — pick a different track |
| The uploader disabled embedding. Replace this cue. | That video cannot be embedded anywhere, by the uploader's choice | **GM** — pick a different track |
| YouTube rejected the video id | The stored link is malformed | **GM** — re-enter the YouTube URL |
| The HTML5 player could not play this video | Usually transient | Reload the tab; if it persists, change the track |
| YouTube could not identify the embedder | Should not occur in this build | **Escalate** |

The first three are **content problems, not extension problems** — the fix is in
Craft, by whoever set the cue. Say so plainly; sending someone to the developer
for a private video wastes both their time.

---

## Working as intended

Do not escalate these, and say clearly that they are deliberate.

- **Playback pauses when the game tab is not in front.** YouTube's terms do not
  allow playing from a player the viewer cannot see. It pauses in place and
  resumes where it left off; it is not restarting or losing anything. There is
  no setting for this, on purpose.
- **The player cannot be hidden or collapsed.** Same rule. A visible player is
  the condition of being allowed to embed one at all.
- **The player fades when not hovered** only if you chose a fade under **Player
  opacity**, and never below 50%. Hovering or focusing it makes it solid
  instantly. By default it stays solid.
- **A manual pause is respected.** Pressing pause on the player keeps it paused
  until play is pressed. The extension will not restart it.
- **Playback will not start while the player is mostly off screen.**
- **Craft's soundtrack pop-out is invisible by default.**
- **The player's own volume slider is awkward.** Use the popup's.

---

## Diagnostics

Popup → **Advanced** → **Diagnostics**. It prints a block of text; ask them to
copy all of it. Useful fields:

| Field | Reading it |
|---|---|
| `cue` | What it thinks should be playing. `null` = nothing selected in Craft. |
| `cueSource` | `dom` = read live. `cache` = replayed from memory, so the sidebar is closed. |
| `enabled` | The "Soundtrack on" switch. |
| `lastError` | The error code, if any. |
| `owner` | Which tab is playing. `null` = nobody, and the tab list says why. |
| `tabs[].ambience` | The ambience on that tab: `available` (recordings in this build), `wanted`, `live`, and the audio clock's state. |
| `tabs[]` | One per Craft tab: `visible` is whether it is in front, `isOwner` whether it plays. |
| `tabs[].popout` | How opening Craft's soundtrack window went on that tab: `opened`, `already-open`, `no-soundtrack` (this game's Pinned files hold no soundtrack — remembered, never tried again for it), `no-pinned-files`, `no-rows` (Craft was too slow; one retry follows), `window-did-not-open`. `… (side panel not restored)` means the side panel may not be as the user left it — escalate. `null` = not tried (Auto pop-out off, or no game). |
| `player.iframeMounted` | Whether the YouTube player was actually built. |
| `player.reported` | What YouTube itself says — `playerState` 1 is playing, 2 paused. **Trust this over everything else**; the other fields are intent, this is observation. |
| `player.halfVisible` | `false` = player is off screen, playback blocked. |
| `player.userPaused` | `true` = a person pressed pause. |
| `player.mountCount` | Climbing steadily without track changes means it is rebuilding in a loop — a real bug. |
| `grantedOrigins` | Should include craftrpgs.com. If empty, it is a permissions problem. |

Quick reads:

- `cue` set, `owner` null, every tab `visible: false` → nothing is in front. Not a bug.
- `cue` set, `owner` set, `iframeMounted` false → the player never built. Escalate.
- `reported.playerState` 1 but no sound → volume or mute, not the extension.
- `mountCount` in the dozens → escalate with the full dump.

---

## Escalating to Aaron

Escalate when: the diagnostics show a state this guide does not explain;
`mountCount` climbs on its own; audio doubles; a reload plus the first moves
changed nothing; or the error is "YouTube could not identify the embedder".

Do **not** escalate: a private or embedding-disabled video, playback pausing on
tab switch, the player being unhideable, the fiddly in-player volume slider, or
anything fixed by reloading the tab.

Collect before handing over — a report without these turns into a round-trip:

1. Browser and version.
2. The exact status line from the popup.
3. The full Diagnostics text.
4. What they were doing when it happened.
5. Whether reloading the tab changed anything.
