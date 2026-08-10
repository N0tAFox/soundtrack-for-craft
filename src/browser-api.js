// One namespace for both engines.
//
// Firefox exposes a promise-based `browser.*` (and a callback-based `chrome.*`,
// which we deliberately avoid). Chromium MV3 exposes a promise-based `chrome.*`
// and no `browser`. Preferring `browser` therefore lands on the promise API
// everywhere, with no polyfill and no build step.
// eslint-disable-next-line no-unused-vars
const api = globalThis.browser ?? globalThis.chrome;

// Chromium-only capabilities, feature-detected rather than UA-sniffed.
// eslint-disable-next-line no-unused-vars
const HAS_OFFSCREEN = typeof api?.offscreen?.createDocument === 'function';
