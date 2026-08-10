# Privacy Policy — Soundtrack for Craft

**Last updated: 8 August 2026**

## The short version

This extension collects nothing, sends nothing, and stores nothing about you.
There is no analytics, no telemetry, no crash reporting, no account, and no
server belonging to this project. Nothing you do in the extension reaches the
developer.

That is declared in the extension itself, not just here: the Firefox manifest
carries `data_collection_permissions: { required: ["none"] }`, Mozilla's
machine-readable statement that an add-on collects and transmits no personal
data. Your browser will show you the same thing at install time.

## What it reads

On pages under `craftrpgs.com`, it reads **one link**: the cue anchor that
Craft renders on your Active Soundtrack record, marked with `wocsCue=1`. From
that link it takes the YouTube video id, the playback status, the track's
display name, and the game id from the page's URL.

It reads that link from the page you already have open. It has **no permission
to make requests to Craft**, cannot read your cookies, cannot sign in as you,
and cannot see any part of your account beyond what is rendered on a page in
front of you.

## What it stores, and where

Everything is stored **locally in your own browser**, using the extension
storage API. None of it is transmitted anywhere.

| Stored | Purpose | Cleared when |
|---|---|---|
| Volume, on/off, and the option toggles | Remembering your settings | You uninstall or clear extension data |
| The last cue seen per game (id, name, status) | Starting music when the sidebar is collapsed. Capped at 20 games | You uninstall or clear extension data |
| The current cue and whether audio was unlocked | Surviving the browser suspending the extension | You close the browser |

The cue cache holds YouTube video ids and track names — the music you chose.
It holds no personal information, and no part of your world, characters, or
play session.

## What it contacts

**YouTube only, and only to play music.** The player loads
`https://www.youtube-nocookie.com`, the privacy-enhanced YouTube host, which
sets fewer cookies than the standard domain. Playing a video means YouTube
receives a request from your browser, exactly as it would if you opened the
video in a tab. That request is governed by
[Google's Privacy Policy](https://policies.google.com/privacy), not this one.

There is no other network destination. The extension has no backend.

## The optional referrer setting

The **Referrer fix** setting, off by default, works around YouTube error 153 by
setting the `Referer` header on the extension's own YouTube player requests. It
is scoped to requests this extension initiates.

If that scoping is not supported by your browser, the extension widens the rule
and **tells you so in its own interface**, because a wider rule would also
affect YouTube embeds on other sites you visit. You can turn the setting off at
any time. It sends no data anywhere in either mode.

## Permissions, and why each exists

| Permission | Why |
|---|---|
| `storage` | Saving your settings and the cue cache locally |
| `alarms` | A periodic check that the player is still running |
| `offscreen` (Chromium) | Somewhere for the audio player to live, since a service worker cannot hold one |
| `declarativeNetRequestWithHostAccess` | The optional referrer setting above |
| Access to `youtube.com` / `youtube-nocookie.com` | Playing the music |
| Content script on `craftrpgs.com` | Reading the cue link. **This is not host access** — it cannot make requests to Craft |

An earlier design polled Craft's API for the current cue. It was rejected
deliberately: it would have required standing permission to make authenticated
requests as you, at any time, with no tab open. That is more trust than a music
player should ask for, so the extension reads a rendered link instead and
accepts the limitations that come with it.

## Children

The extension is a music player for a tabletop RPG tool. It collects no data
from anyone, of any age.

## Changes

Any change to this policy will appear in the repository's commit history, which
is public. The "last updated" date above will change with it.

## Contact

Open an issue on the project's repository.
