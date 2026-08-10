# Shipping to Opera GX

**Short version: `dist/chromium` already works.** Opera GX is Chromium with
Opera's extension layer on top, and it uses the *same* catalogue and the same
package format as regular Opera. There is no GX-specific build, no GX-specific
manifest key, and no separate GX store — "GX Mods" are themes, soundpacks and
shaders, a different system entirely that has nothing to do with extensions.

So this is a **distribution** question, not a porting one. Nothing in `src/`
needs to change.

---

## Which route

Three ways in, cheapest first. They are not exclusive — you can sideload today
and list later.

| Route | Effort | Who can install it | Survives restart |
|---|---|---|---|
| **Load unpacked** | minutes | you | yes, until you delete the folder |
| **Chrome Web Store** | CWS review | anyone, via a shim add-on | yes |
| **Opera Add-ons** | Opera review | anyone, natively | yes |

### 1. Load unpacked — for your own machine

Opera GX keeps developer mode in the same place Chrome does.

1. `node build.mjs`.
2. Go to `opera:extensions`.
3. Turn on **Developer mode**, top right.
4. **Load unpacked** → pick `dist/chromium`.

Unlike Firefox's `about:debugging`, this *persists* across restarts — Chromium
sideloads do not need signing. It will nag about developer-mode extensions on
each launch, which is the only real cost. The folder also has to stay where it
is, so this suits one machine rather than a group.

### 2. Chrome Web Store — the widest reach for the least Opera-specific work

Opera can install CWS extensions through Opera's own
[Install Chrome Extensions](https://addons.opera.com/en/extensions/details/install-chrome-extensions/)
add-on, which users install once and then use the CWS normally. A CWS listing
therefore covers Chrome, Edge, Brave, Vivaldi *and* Opera/Opera GX in one
review.

The catch is that it is a Chrome review, so `REVIEWER-NOTES.md` and the whole
YouTube posture apply unchanged — and Chrome's Developer Agreement §4.4.1 has
the third-party-ToS clause that makes the embedding question unavoidable.

### 3. Opera Add-ons — a native listing

Worth it only if you want GX users to find it by searching Opera's own
catalogue. Walkthrough below.

---

## Submitting to Opera Add-ons

### Manifest V3 status — check this first

Opera was late to MV3 and the rollout was bumpy. As of the most recent
information: **MV3 uploads are supported, and new MV2 uploads are refused.**
Existing MV2 extensions keep working — Opera committed publicly to that, which
is the opposite of Chrome's position and the reason the forum threads are
confusing to read.

This project is MV3 with a `service_worker` background, which is the shape Opera
now expects. If the upload form rejects the package, that is the thing to
re-check before anything else.

### The package

```bash
node build.mjs --zip
```

`dist/chromium.zip` is what you upload — the same artifact as Chrome, unchanged.

### Steps

1. Sign in at **<https://addons.opera.com/developer/>**.
2. Upload at **<https://addons.opera.com/developer/upload/>**.
3. Open the **Versions** tab, click the version, and fill in **General**,
   **Media** and **Translations**.
4. Submit for moderation. Opera's moderators test it by hand and either publish
   or bounce it back with reasons; a rejection is a revise-and-resubmit, not a
   ban.

### What you need ready

| Field | Requirement |
|---|---|
| **Version** | One to four dot-separated integers — `1.0.0` is fine |
| **Summary** | One sentence, shown in the catalogue and the extensions manager |
| **Description** | What it looks like, what it does, how to use it |
| **Category** | One, from Opera's 14 |
| **Screenshots** | **612×408 preferred**, 800×600 max, **white background**, other extensions disabled |
| **Icon** | Consistent style across sizes, anti-aliased PNG, transparent background |
| **License** | Pick one, or it defaults to CC BY-NC-ND 4.0 — this repo is **MIT**, so set it explicitly |

The license default is the trap in that table. Leave it blank and Opera licenses
your work to end users under a non-commercial no-derivatives licence that
contradicts the MIT `LICENSE` in this repo.

---

## Acceptance criteria that actually bite this extension

Opera's list is longer than Chrome's and enforced by a human. The ones that
matter here:

- **"No external JavaScript is allowed. All JavaScript code must be contained in
  the extension."** This extension passes — there is no CDN, no remote script,
  no `eval`. But it *does* embed a YouTube iframe, and a moderator skimming for
  remote code may flag it. The distinction to make in the notes: the iframe is
  third-party **content in the page**, sandboxed at its own origin, and no
  YouTube script ever runs in the extension's context. `REVIEWER-NOTES.md`
  already makes this argument; reuse it.
- **One clearly stated purpose.** Fine — it plays the session soundtrack.
- **No redundant permissions.** The build requests `storage` and nothing else,
  which is about as clean as this gets.
- **No unused files.** Worth a glance at `dist/chromium` before upload — it
  should be eight files plus `icons/` and `manifest.json`.
- **Third-party libraries must be genuine and unmodified.** None are used.
- **Pop-up must fit without excessive scrolling.** Check `popup.html` at Opera's
  default popup width before submitting.
- **No unlicensed third-party content.** The icons are yours.
- **"Opera" must not appear in the title.** It does not.

---

## The part that is not a checklist

Opera's criteria say nothing about YouTube, but that is not the same as Opera
not caring — the third-party-ToS problem travels with the extension to every
store. The open question from the handoff is unchanged here:

> The YouTube position is the open question for a public listing.

Nothing about Opera makes that easier or harder than Chrome. If you are not
ready to make that argument to Chrome's reviewers, you are not ready to make it
to Opera's either, and **route 1 (load unpacked)** is the honest place to leave
it for now. It costs nothing and forecloses nothing.

---

## Testing in Opera GX before you submit

Worth doing even if you only ever sideload, because GX ships some defaults
regular Opera does not:

1. Load the unpacked `dist/chromium` build.
2. Open a Craft game and confirm the player mounts and plays.
3. **Turn GX's ad blocker and tracker blocker on**, then reload. GX blocks more
   aggressively than Opera by default and youtube-nocookie is a plausible
   casualty; you want to know before a user reports it.
4. Check the player against **GX Corner's dark theme** — the shell is a fixed
   `#0d0f13` and GX's accent colours are user-configurable, so contrast is worth
   an eyeball.
5. Confirm fullscreen and the volume slider work — both were broken until the
   fixes in `player.js` / `player.css`, and both are §III.I.6 surface.
