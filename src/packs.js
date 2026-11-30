// Sound packs (1.3.0): one .zip file holding sounds, their names and their credits, for handing a world's own sounds to
// its players, or a listener's to a friend. Nothing here touches the network; the "Your own sounds" page reads a pack
// the listener picked from their own disk and writes one they save there.
//
// A pack is an ordinary zip, so a world's maker can build one with any zip tool:
//   pack.json          { "format": "soundtrack-for-craft-sounds", "version": 1, "name": "…", "by": "…",
//                        "sounds": [ { "name": "bells", "file": "bells.ogg", "credit": "…", "nudge": 0 } ] }
//   bells.ogg          the recordings (OGG, MP3, WAV, M4A, FLAC, Opus or WebM audio)
// Without pack.json every recording in the zip comes in under its own file name ("Cave Drips.ogg" is "cavedrips").
//
// The zip code is small on purpose: stored and deflated entries, no encryption, no zip64. Saving writes stored
// entries (recordings are compressed already); reading inflates with the browser's own DecompressionStream.
// eslint-disable-next-line no-unused-vars
const WocsPacks = (() => {
  const FORMAT = 'soundtrack-for-craft-sounds';
  const NAME = /^[a-z]{2,12}$/;                      // the names a world's cue link can carry
  const RESERVED = new Set(['none', 'silence', 'nothing', 'off']);   // words setSoundtrack reads as "no ambience"
  const AUDIO = /\.(ogg|oga|opus|mp3|wav|wave|m4a|aac|flac|webm)$/i;
  const MAX_SOUND_BYTES = 15 * 1024 * 1024;          // one recording
  const MAX_PACK_BYTES = 200 * 1024 * 1024;          // a whole pack, unpacked
  const MAX_ENTRIES = 100;
  const MAX_CREDIT = 300;

  const TYPES = { ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', mp3: 'audio/mpeg', wav: 'audio/wav', wave: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', webm: 'audio/webm' };
  const EXT_OF_TYPE = { 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/flac': 'flac', 'audio/x-flac': 'flac', 'audio/webm': 'webm', 'application/ogg': 'ogg' };

  // ---- names

  // A sound's name as the cue link carries it, or why it can't be one.
  function checkName(raw) {
    const name = String(raw == null ? '' : raw).trim().toLowerCase();
    if (!NAME.test(name)) return { ok: false, name, why: 'Use 2 to 12 letters, a to z, no spaces or numbers.' };
    if (RESERVED.has(name)) return { ok: false, name, why: `"${name}" means no ambience to the soundtrack; pick another name.` };
    return { ok: true, name };
  }

  // A name from a file name: "Cave Drips (loop).ogg" is "cavedripsloo" (letters only, at most 12).
  function nameFromFile(fileName) {
    const base = baseName(fileName).replace(/\.[^.]*$/, '');
    const name = base.toLowerCase().normalize('NFKD').replace(/[^a-z]/g, '').slice(0, 12);
    return checkName(name).ok ? name : null;
  }

  function baseName(path) {
    return String(path || '').split(/[\\/]/).pop();
  }

  function extOf(fileName, type) {
    const m = /\.([a-z0-9]+)$/i.exec(baseName(fileName));
    if (m && TYPES[m[1].toLowerCase()]) return m[1].toLowerCase();
    return EXT_OF_TYPE[String(type || '').toLowerCase()] || 'ogg';
  }

  function typeOf(fileName, type) {
    if (type && /^audio\//.test(type)) return type;
    return TYPES[extOf(fileName, type)] || 'audio/ogg';
  }

  function isAudio(fileName) {
    return AUDIO.test(baseName(fileName));
  }

  function cleanCredit(text) {
    return String(text == null ? '' : text).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_CREDIT);
  }

  // ---- base64 (storage keeps strings; extension storage cannot hold raw bytes in every browser)

  function toBase64(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }

  function fromBase64(text) {
    const bin = atob(text);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  // ---- zip

  const CRC_TABLE = (() => {
    const table = new Int32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[i] = c;
    }
    return table;
  })();

  function crc32(bytes) {
    let c = -1;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ -1) >>> 0;
  }

  const utf8 = (s) => new TextEncoder().encode(s);

  // entries: [{ name, data: Uint8Array }] -> Uint8Array of a zip with stored entries (names in UTF-8, flag bit 11).
  function zip(entries) {
    const parts = [];
    const central = [];
    let offset = 0;
    for (const entry of entries) {
      const name = utf8(entry.name);
      const data = entry.data;
      const crc = crc32(data);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);              // version needed
      local.setUint16(6, 0x0800, true);          // names are UTF-8
      local.setUint16(8, 0, true);               // stored
      local.setUint16(10, 0, true);              // time
      local.setUint16(12, 0x0021, true);         // date: 1980-01-01, so the same sounds make the same file
      local.setUint32(14, crc, true);
      local.setUint32(18, data.length, true);
      local.setUint32(22, data.length, true);
      local.setUint16(26, name.length, true);
      local.setUint16(28, 0, true);
      parts.push(new Uint8Array(local.buffer), name, data);

      const dir = new DataView(new ArrayBuffer(46));
      dir.setUint32(0, 0x02014b50, true);
      dir.setUint16(4, 20, true);
      dir.setUint16(6, 20, true);
      dir.setUint16(8, 0x0800, true);
      dir.setUint16(10, 0, true);
      dir.setUint16(12, 0, true);
      dir.setUint16(14, 0x0021, true);
      dir.setUint32(16, crc, true);
      dir.setUint32(20, data.length, true);
      dir.setUint32(24, data.length, true);
      dir.setUint16(28, name.length, true);
      dir.setUint32(42, offset, true);
      central.push(new Uint8Array(dir.buffer), name);
      offset += 30 + name.length + data.length;
    }
    const size = central.reduce((n, p) => n + p.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, entries.length, true);
    end.setUint16(10, entries.length, true);
    end.setUint32(12, size, true);
    end.setUint32(16, offset, true);
    const all = [...parts, ...central, new Uint8Array(end.buffer)];
    const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of all) { out.set(p, at); at += p.length; }
    return out;
  }

  async function inflate(data) {
    if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot open compressed zips. Zip the pack again with no compression ("store").');
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  // Uint8Array of a zip -> [{ name, data }]. Folders, hidden files and macOS's __MACOSX copies are left out.
  async function unzip(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let end = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
      if (view.getUint32(i, true) === 0x06054b50) { end = i; break; }
    }
    if (end < 0) throw new Error('This is not a zip file.');
    const count = view.getUint16(end + 10, true);
    let at = view.getUint32(end + 16, true);
    if (count > MAX_ENTRIES) throw new Error(`This pack has ${count} files; a pack holds at most ${MAX_ENTRIES}.`);
    const out = [];
    let total = 0;
    for (let n = 0; n < count; n++) {
      if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50) throw new Error('This zip file is damaged.');
      const flags = view.getUint16(at + 8, true);
      const method = view.getUint16(at + 10, true);
      const crc = view.getUint32(at + 16, true);
      const packed = view.getUint32(at + 20, true);
      const size = view.getUint32(at + 24, true);
      const nameLen = view.getUint16(at + 28, true);
      const extraLen = view.getUint16(at + 30, true);
      const commentLen = view.getUint16(at + 32, true);
      const localAt = view.getUint32(at + 42, true);
      const nameBytes = bytes.subarray(at + 46, at + 46 + nameLen);
      const name = (flags & 0x0800) ? new TextDecoder().decode(nameBytes) : String.fromCharCode(...nameBytes);
      at += 46 + nameLen + extraLen + commentLen;
      const base = baseName(name);
      if (name.endsWith('/') || !base || base.startsWith('.') || /(^|\/)__MACOSX\//.test(name)) continue;
      if (flags & 0x0001) throw new Error(`"${base}" is password-protected; packs can't be.`);
      if (packed === 0xffffffff || size === 0xffffffff) throw new Error('This zip is too large to be a pack.');
      if (size > MAX_SOUND_BYTES && name !== 'pack.json') throw new Error(`"${base}" is over ${MAX_SOUND_BYTES / 1048576} MB.`);
      total += size;
      if (total > MAX_PACK_BYTES) throw new Error(`This pack unpacks to more than ${MAX_PACK_BYTES / 1048576} MB.`);
      if (localAt + 30 > bytes.length || view.getUint32(localAt, true) !== 0x04034b50) throw new Error('This zip file is damaged.');
      const dataAt = localAt + 30 + view.getUint16(localAt + 26, true) + view.getUint16(localAt + 28, true);
      const raw = bytes.subarray(dataAt, dataAt + packed);
      if (raw.length !== packed) throw new Error('This zip file is cut short.');
      let data;
      if (method === 0) data = raw.slice();
      else if (method === 8) data = await inflate(raw);
      else throw new Error(`"${base}" is compressed in a way packs don't use. Zip the pack again with ordinary compression.`);
      if (data.length !== size || crc32(data) !== crc) throw new Error(`"${base}" is damaged inside the zip.`);
      out.push({ name, data });
    }
    return out;
  }

  // ---- keeping only the used part of a long recording

  // Channels (Float32Arrays) at `rate` as a 16-bit WAV file. A recording of many minutes is cut to the part the loop
  // uses before it is stored, so a game tab never has to decode the whole of it.
  function wav(channels, rate) {
    const n = channels[0].length;
    const ch = channels.length;
    const bytes = new Uint8Array(44 + n * ch * 2);
    const v = new DataView(bytes.buffer);
    const str = (at, s) => { for (let i = 0; i < s.length; i++) bytes[at + i] = s.charCodeAt(i); };
    str(0, 'RIFF'); v.setUint32(4, 36 + n * ch * 2, true); str(8, 'WAVE');
    str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * ch * 2, true); v.setUint16(32, ch * 2, true); v.setUint16(34, 16, true);
    str(36, 'data'); v.setUint32(40, n * ch * 2, true);
    let at = 44;
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < ch; c++) {
        const s = Math.max(-1, Math.min(1, channels[c][i]));
        v.setInt16(at, s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), true);
        at += 2;
      }
    }
    return bytes;
  }

  // ---- pack.json

  // What a pack holds, from its entries: the sounds with their names, credits and nudges, and what was left out and why.
  function readPack(entries) {
    const byName = new Map(entries.map((e) => [baseName(e.name).toLowerCase(), e]));
    const manifestEntry = entries.find((e) => baseName(e.name).toLowerCase() === 'pack.json');
    const sounds = [];
    const skipped = [];
    let meta = { name: '', by: '' };
    if (manifestEntry) {
      let json;
      try { json = JSON.parse(new TextDecoder().decode(manifestEntry.data)); } catch { throw new Error("The pack's pack.json is not valid JSON."); }
      if (!json || typeof json !== 'object' || !Array.isArray(json.sounds)) throw new Error("The pack's pack.json has no list of sounds.");
      if (json.format && json.format !== FORMAT) throw new Error("This zip's pack.json belongs to something else, not to Soundtrack for Craft.");
      meta = { name: cleanCredit(json.name).slice(0, 80), by: cleanCredit(json.by).slice(0, 80) };
      for (const s of json.sounds) {
        if (!s || typeof s !== 'object') continue;
        const check = checkName(s.name);
        const file = byName.get(baseName(s.file).toLowerCase());
        if (!check.ok) { skipped.push({ name: String(s.name || ''), why: check.why }); continue; }
        if (!file || !isAudio(file.name)) { skipped.push({ name: check.name, why: `its recording "${baseName(s.file)}" is not in the pack` }); continue; }
        if (sounds.some((x) => x.name === check.name)) { skipped.push({ name: check.name, why: 'the pack names it twice' }); continue; }
        sounds.push({ name: check.name, file: baseName(file.name), data: file.data, credit: cleanCredit(s.credit), nudge: Math.max(-12, Math.min(6, Math.round(Number(s.nudge) || 0))) });
      }
    } else {
      for (const e of entries) {
        if (!isAudio(e.name)) continue;
        const name = nameFromFile(e.name);
        if (!name) { skipped.push({ name: baseName(e.name), why: 'its file name has no letters to name it by' }); continue; }
        if (sounds.some((x) => x.name === name)) { skipped.push({ name: baseName(e.name), why: `another file is also called "${name}"` }); continue; }
        sounds.push({ name, file: baseName(e.name), data: e.data, credit: '', nudge: 0 });
      }
    }
    return { ...meta, sounds, skipped };
  }

  // sounds: [{ name, file, type, data: Uint8Array, credit, nudge }] -> the pack's zip.
  function makePack(meta, sounds) {
    const listed = sounds.map((s) => ({ name: s.name, file: `${s.name}.${extOf(s.file, s.type)}`, credit: cleanCredit(s.credit), nudge: s.nudge || 0 }));
    const manifest = { format: FORMAT, version: 1, name: cleanCredit(meta.name).slice(0, 80), by: cleanCredit(meta.by).slice(0, 80), sounds: listed };
    const entries = [{ name: 'pack.json', data: utf8(JSON.stringify(manifest, null, 2) + '\n') }];
    sounds.forEach((s, i) => entries.push({ name: listed[i].file, data: s.data }));
    return zip(entries);
  }

  return { FORMAT, MAX_SOUND_BYTES, MAX_PACK_BYTES, checkName, nameFromFile, baseName, extOf, typeOf, isAudio, cleanCredit, toBase64, fromBase64, crc32, zip, unzip, wav, readPack, makePack };
})();
