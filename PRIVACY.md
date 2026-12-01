# Privacy Policy — Soundtrack for Craft

**Last updated: 1 December 2026**

## The short version

This extension sends nothing anywhere. There is no analytics, no telemetry, no
crash reporting, no account, and no server belonging to this project. Nothing
you do in the extension reaches the developer.

To work, it reads the soundtrack links on the Craft page in front of you, and
keeps some of that in your own browser (the last track for each game, and each
game's song list), along with your settings. Everything it keeps is listed
below, and none of it leaves your browser. Chrome's privacy form counts reading
a page this way as handling "website content", even when it stays on your
computer, so the Chrome Web Store listing shows that label.

The Firefox build also declares it in its manifest:
`data_collection_permissions: { required: ["none"] }` is Mozilla's
machine-readable statement that an add-on collects and transmits no personal
data, and Firefox shows it to you at install time.

## What it reads

On pages under `craftrpgs.com`, it reads **one link**: the cue anchor that
Craft renders on your Active Soundtrack record, marked with `wocsCue=1`. From
that link it takes the YouTube video id, the playback status, the track's
display name, the moment's size, mood and ambience, and the game id from the
page's URL. Since 1.1.0 it also reads the game's Song list (links marked
`wocsLib=1`), so you can pick a song yourself.

It reads those links from the page you already have open. It has **no permission
to make requests to Craft**, cannot read your cookies, cannot sign in as you,
and cannot see any part of your account beyond what is rendered on a page in
front of you.

Since 1.3.0, on a world's **Settings › CDF Import/Export** page and only right
after you press **Add to my world** on the extension's Add songs page, it finds
Craft's import box and puts the songs file you prepared into it, as if you had
dropped the file there. It reads nothing on that page, and Craft adds nothing
until you confirm Craft's own preview.

## What it stores, and where

Everything is stored **locally in your own browser**, using the extension
storage API. None of it is transmitted anywhere.

| Stored | Purpose | Cleared when |
|---|---|---|
| Volume, on/off, and the option toggles | Remembering your settings | You uninstall or clear extension data |
| The last cue seen per game (YouTube video id, track name, status, and the scene's size, mood and ambience) | Starting music when the sidebar is collapsed. Capped at 20 games | You uninstall or clear extension data |
| Games found to have no soundtrack (game ids only) | Not opening Craft's Active Soundtrack window again in those games. Capped at 100 games | You uninstall or clear extension data |
| Your listening choices (how much music, fades, ambience and its volume, no sudden sounds, keep my pick), the song you picked, and each game's Song list (track names and YouTube video ids) | The popup's controls and song picker. Song lists are capped at 10 games | You uninstall or clear extension data |
| Your own sounds (1.3.0): the recordings you add, their names, credits and loudness numbers | Playing them in the ambience | You delete them on the Your own sounds page, uninstall, or clear extension data |
| Songs you are preparing for a world (1.3.0), with the world's address and folder | The Add songs to a world page | You clear the list, uninstall, or clear extension data |

The cue cache holds YouTube video ids, track names and the scene's music
settings (size, mood, ambience): the music your game chose. It holds no
personal information, and none of your world's text, your characters, or your
story.

## What it contacts

**YouTube only, and only to play music.** The player loads
`https://www.youtube-nocookie.com`, the privacy-enhanced YouTube host, which
sets fewer cookies than the standard domain. Playing a video means YouTube
receives a request from your browser, exactly as it would if you opened the
video in a tab. That request is governed by
[Google's Privacy Policy](https://policies.google.com/privacy), not this one.

There is no other network destination. The extension has no backend. The
ambience recordings ship inside the extension and play from your computer;
your own sounds play from your browser's storage. Sound packs and song files
are saved to, and opened from, your own disk. Songs reach Craft only through
Craft's own import, when you confirm it there.

## Permissions, and why each exists

| Permission | Why |
|---|---|
| `storage` | Saving your settings, the cue cache, your own sounds and your song list locally |
| `unlimitedStorage` | Your own sound recordings can be several megabytes each; without it the browser caps extension storage at a few megabytes |
| Content script on `craftrpgs.com` | Reading the cue link and the Song list, playing the music and the ambience in the page, and (only when you ask) putting your songs file into Craft's import box. **This is not host access** — it cannot make requests to Craft |

An earlier design polled Craft's API for the current cue. It was rejected
deliberately: it would have required standing permission to make authenticated
requests as you, at any time, with no tab open. That is more trust than a music
player should ask for, so the extension reads a rendered link instead and
accepts the limitations that come with it.

## Children

The extension is a music player for a tabletop RPG tool. It sends no data
anywhere, from anyone of any age.

## Changes

Any change to this policy will appear in the repository's commit history, which
is public. The "last updated" date above will change with it.

## Contact

Open an issue on the project's repository.
