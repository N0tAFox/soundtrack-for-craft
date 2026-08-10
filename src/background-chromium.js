// Chromium entry point. Now trivial: the service worker only coordinates tabs.
// It used to create and feed an offscreen document, because a service worker
// has no DOM and could not hold the player. The player lives in the Craft page
// now, so none of that is needed — and neither is the `offscreen` permission.

importScripts('browser-api.js', 'background-core.js');

/* global WocsCore */
WocsCore.install();
