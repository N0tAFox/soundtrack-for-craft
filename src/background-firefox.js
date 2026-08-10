// Firefox entry point. Now identical in substance to Chromium's — the engine
// difference that forced them apart (offscreen document vs event page hosting
// the player) disappeared when the player moved into the Craft page.
//
// Also gone: the Alt+Shift+M command. It existed only to hand the background
// page user activation, which a page that the user has clicked in already has.

/* global WocsCore */
WocsCore.install();
