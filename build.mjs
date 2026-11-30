#!/usr/bin/env node
// Assembles per-engine builds from src/ + manifests/. No bundler, no deps.
//
//   node build.mjs                 build both      -> dist/chromium, dist/firefox
//   node build.mjs --zip           package them for upload
//   node build.mjs firefox         one engine
//
// There is one build, and it is the one that gets uploaded: an in-page player
// that is visible, sized, un-obscured, and pauses when the tab is not in front.
//
// It does not merely DEFAULT to that presentation — it does not contain the code
// to do anything else. YouTube's Developer Policies §III.I.9 forbid playing from
// a player "not displayed in the page, tab, or screen that the user is viewing",
// and the reliable way to honour that is to have no hiding path in the package
// at all. NEVER_SHIP below is what enforces it.

import { cp, mkdir, rm, readFile, writeFile, readdir } from 'node:fs/promises';
import { deflateRawSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = dirname(fileURLToPath(import.meta.url));
const SRC = join(ROOT, 'src');
const DIST = join(ROOT, 'dist');
const ICONS = join(ROOT, 'icons');

// Names that must never reach a build, checked by presence rather than absence.
// A clean checkout does not contain any of them, so this list normally matches
// nothing — it exists because a development machine may have local variants
// sitting in src/, and "the file wasn't there" is not a guarantee worth relying
// on when the consequence is shipping a hidden player.
const NEVER_SHIP = [
  'ghost.js', 'ghost.css',                                   // hide / collapse
  'player-legacy.js', 'offscreen.html', 'offscreen-legacy.js',
  'rules.json', 'legacy-referer.js',                         // extension-hosted player
  'background-legacy-chromium.js', 'background-legacy-firefox.js',
  'popup-personal.html'
];

const TARGETS = {
  chromium: { manifest: 'chromium.json', engineExclude: ['background-firefox.js'] },
  firefox: { manifest: 'firefox.json', engineExclude: ['background-chromium.js'] }
};

async function iconsFor(name) {
  const present = await readdir(ICONS).catch(() => []);
  if (name === 'firefox' && present.includes('icon.svg')) {
    return { 48: 'icons/icon.svg', 96: 'icons/icon.svg' };
  }
  const wanted = name === 'firefox' ? [48, 96] : [16, 32, 48, 128];
  const found = {};
  for (const size of wanted) {
    if (present.includes(`icon-${size}.png`)) found[size] = `icons/icon-${size}.png`;
  }
  return Object.keys(found).length ? found : null;
}

async function build(name) {
  const target = TARGETS[name];
  const out = join(DIST, name);

  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });

  const exclude = [...target.engineExclude, ...NEVER_SHIP];
  const files = await readdir(SRC);
  const shipped = files.filter((f) => !exclude.includes(f));
  for (const file of shipped) await cp(join(SRC, file), join(out, file), { recursive: true }); // ambience/ is a folder

  const iconFiles = (await readdir(ICONS).catch(() => []))
    .filter((f) => /\.(png|svg)$/i.test(f));
  if (iconFiles.length) {
    await mkdir(join(out, 'icons'), { recursive: true });
    for (const f of iconFiles) await cp(join(ICONS, f), join(out, 'icons', f));
  }

  const manifest = JSON.parse(
    await readFile(join(ROOT, 'manifests', target.manifest), 'utf8')
  );

  const icons = await iconsFor(name);
  if (icons) {
    manifest.icons = icons;
    manifest.action.default_icon = icons;
  }
  await writeFile(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

  // Last line of defence: the manifest is hand-written, so a stale reference to
  // a file the build refuses to copy would produce a package that does not load.
  const referenced = [
    ...(manifest.content_scripts?.flatMap((c) => [...(c.js || []), ...(c.css || [])]) || []),
    ...(manifest.background?.scripts || []),
    manifest.background?.service_worker
  ].filter(Boolean);
  const missing = referenced.filter((f) => !shipped.includes(f));
  if (missing.length) throw new Error(`${name}: manifest references missing ${missing.join(', ')}`);

  console.log(`  ${name.padEnd(10)} ${shipped.length} files`);
  return out;
}

// A minimal ZIP writer, because the platform tools get this wrong.
//
// Windows PowerShell 5.1's Compress-Archive writes entry paths with BACKSLASHES
// (`icons\icon-16.png`). The ZIP spec requires forward slashes, and AMO rejects
// the upload outright with "Invalid file name in archive". Shelling out to a
// different tool per platform also makes the artifact depend on whichever
// machine built it, which is a bad property for something you upload.
//
// So: written here, with explicit forward-slash names and a fixed timestamp, so
// the same source always produces the same archive on any OS.

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

// Fixed DOS timestamp (1980-01-01) keeps builds byte-reproducible.
const DOS_TIME = 0;
const DOS_DATE = 0x0021;

async function collect(dir, base = '') {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    // Always '/', never the platform separator — this is the whole point.
    const rel = base ? `${base}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...await collect(join(dir, entry.name), rel));
    else out.push({ name: rel, data: await readFile(join(dir, entry.name)) });
  }
  return out;
}

async function zip(name, dir) {
  const archive = join(DIST, `${name}.zip`);
  await rm(archive, { force: true });

  const files = await collect(dir);
  const locals = [];
  const central = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, 'utf8');
    const compressed = deflateRawSync(file.data, { level: 9 });
    const crc = crc32(file.data);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);            // version needed
    local.writeUInt16LE(0, 6);             // flags
    local.writeUInt16LE(8, 8);             // method: deflate
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(file.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);            // extra length
    nameBuf.copy(local, 30);

    const dir_ = Buffer.alloc(46 + nameBuf.length);
    dir_.writeUInt32LE(0x02014b50, 0);
    dir_.writeUInt16LE(20, 4);             // version made by
    dir_.writeUInt16LE(20, 6);             // version needed
    dir_.writeUInt16LE(0, 8);
    dir_.writeUInt16LE(8, 10);
    dir_.writeUInt16LE(DOS_TIME, 12);
    dir_.writeUInt16LE(DOS_DATE, 14);
    dir_.writeUInt32LE(crc, 16);
    dir_.writeUInt32LE(compressed.length, 20);
    dir_.writeUInt32LE(file.data.length, 24);
    dir_.writeUInt16LE(nameBuf.length, 28);
    dir_.writeUInt16LE(0, 30);             // extra
    dir_.writeUInt16LE(0, 32);             // comment
    dir_.writeUInt16LE(0, 34);             // disk
    dir_.writeUInt16LE(0, 36);             // internal attrs
    dir_.writeUInt32LE(0, 38);             // external attrs
    dir_.writeUInt32LE(offset, 42);
    nameBuf.copy(dir_, 46);

    locals.push(local, compressed);
    central.push(dir_);
    offset += local.length + compressed.length;
  }

  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  await writeFile(archive, Buffer.concat([...locals, centralBuf, end]));
  console.log(`  packaged  dist/${name}.zip  (${files.length} entries)`);
}

const args = process.argv.slice(2);
const wantZip = args.includes('--zip');
const named = args.filter((a) => !a.startsWith('--'));
const targets = named.length ? named : Object.keys(TARGETS);

for (const name of targets) {
  if (!TARGETS[name]) {
    console.error(`unknown target "${name}" — expected: ${Object.keys(TARGETS).join(', ')}`);
    process.exit(2);
  }
}

console.log('building:');
for (const name of targets) {
  const dir = await build(name);
  if (wantZip) await zip(name, dir);
}
console.log('done.');
