# Installing without a store

Every release attaches a built package. This page covers installing from those
files directly, which is the route to take when you do not want to go through the
Chrome Web Store or Firefox Add-ons.

Downloads are on the [Releases page](../../releases/latest).

---

## Chrome, Edge, Brave, Opera

**Download `soundtrack-for-craft-<version>-chromium.zip`, then unzip it.**

You install the *folder*, not the zip. Chrome removed the ability to install a
packaged `.crx` from outside the Web Store — dragging one onto the extensions
page fails with *"Extensions can only be added from the Chrome Web Store"*, and
there is no flag or signature that changes that. Loading an unpacked folder is
the supported route and works on every Chromium browser.

1. Unzip to somewhere permanent — `Documents\soundtrack-for-craft`, not your
   Downloads folder. **The extension is loaded from this folder every time the
   browser starts.** Move or delete it and the extension disappears.
2. Open `chrome://extensions` (Edge: `edge://extensions`, Opera:
   `opera:extensions`, Brave: `brave://extensions`).
3. Turn on **Developer mode** — top right on Chrome, Brave and Opera; left
   sidebar on Edge.
4. Click **Load unpacked** and select the unzipped folder.

The folder you pick must be the one containing `manifest.json` directly. If your
unzip tool created a wrapper folder, go one level in.

**Two things to expect.** Chrome shows a *"Disable developer mode extensions"*
warning on some startups — dismissing it is safe, and the extension keeps
working. And updates are manual: to move to a new version, download the new zip,
replace the folder's contents, then press **Reload** on the extension's card.

---

## Firefox

> A signed build is not attached to this release yet. Until it is, the temporary
> install below works but does not survive a browser restart.

Firefox refuses to permanently install an add-on that Mozilla has not signed, and
that applies to release builds and forks like Zen and LibreWolf too. It is not a
setting you can turn off.

**Temporary install** — lasts until you close Firefox:

1. Download `soundtrack-for-craft-<version>-firefox.zip`. Do not unzip it.
2. Open `about:debugging#/runtime/this-firefox`.
3. Click **Load Temporary Add-on** and select the zip.

When a signed `.xpi` is attached to a release, install it instead by opening
`about:addons`, clicking the gear icon, choosing **Install Add-on From File**,
and selecting the `.xpi`. That one persists.

---

## After installing

**The extension does nothing on its own.** It plays whatever track a Craft
project has selected, so a project has to have the soundtrack system installed
and a cue chosen. Nothing will happen on an arbitrary page — that is correct
behaviour, not a broken install.

**Reload any Craft tab you already had open.** Browsers do not inject content
scripts into tabs that were open before the extension was installed. This is the
single most common reason a fresh install looks dead.

**The Active Soundtrack file must be on the Game Sidebar.** The extension reads
the cue from the page, so the file carrying it has to actually be rendered. Add
it at the **project** level rather than per-game, so it is present for everyone
who plays.

Click the toolbar icon at any point — the popup states exactly what it can and
cannot see, which is faster than guessing.

For anything that misbehaves, see [TROUBLESHOOTING.md](TROUBLESHOOTING.md).
