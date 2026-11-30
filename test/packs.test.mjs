#!/usr/bin/env node
// Sound packs and song files (1.3.0): src/packs.js (names, zips in and out, pack.json, the WAV cut) and
// src/songs-core.js (YouTube links, times, the Stored Soundtrack file and the import zip for Craft).
//
//   node test/packs.test.mjs

import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { deflateRawSync } from 'node:zlib';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, '..', 'src');
const ctx = { TextEncoder, TextDecoder, Blob, Response, DecompressionStream, atob, btoa, URL, Uint8Array, DataView, ArrayBuffer, Math, JSON, String, Number, Array, Object, Set, Map, Promise, Error };
createContext(ctx);
runInContext(readFileSync(join(SRC, 'packs.js'), 'utf8') + '\n;globalThis.P = WocsPacks;', ctx);
runInContext(readFileSync(join(SRC, 'songs-core.js'), 'utf8') + '\n;globalThis.S = WocsSongs;', ctx);
const { P, S } = ctx;

let pass = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`  ok    ${name}`); return; }
  failures.push(name);
  console.log(`  FAIL  ${name}${detail !== undefined ? `\n          ${JSON.stringify(detail)}` : ''}`);
}
async function throws(fn, pattern) {
  try { await fn(); return false; } catch (e) { return pattern.test(String(e && e.message)); }
}
const bytes = (s) => new TextEncoder().encode(s);
const text = (b) => new TextDecoder().decode(b);

// A zip with deflated entries, the way an ordinary zip tool makes one.
function deflatedZip(entries) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name);
    const packed = deflateRawSync(Buffer.from(e.data));
    const crc = P.crc32(e.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(e.data.length, 22); local.writeUInt16LE(name.length, 26);
    parts.push(local, name, packed);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(20, 4); dir.writeUInt16LE(20, 6); dir.writeUInt16LE(8, 10);
    dir.writeUInt32LE(crc, 16); dir.writeUInt32LE(packed.length, 20); dir.writeUInt32LE(e.data.length, 24); dir.writeUInt16LE(name.length, 28); dir.writeUInt32LE(offset, 42);
    central.push(dir, name);
    offset += 30 + name.length + packed.length;
  }
  const c = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(c.length, 12); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, c, end]));
}

console.log('\n1. sound names');
check('a plain name is a name', P.checkName('cave').ok && P.checkName(' Cave ').name === 'cave');
check('one letter, thirteen letters, digits, spaces and accents are not', ['a', 'thirteenchars', 'cave2', 'war drums', 'café'].every((n) => !P.checkName(n).ok));
check('the words that mean "no ambience" are kept out', ['none', 'silence', 'nothing'].every((n) => !P.checkName(n).ok && /means no ambience/.test(P.checkName(n).why)));
check('a name from a file name', P.nameFromFile('Sounds/Cave Drips (loop).ogg') === 'cavedripsloo' && P.nameFromFile('Rain (1).ogg') === 'rain', P.nameFromFile('Sounds/Cave Drips (loop).ogg'));
check('…and none from a file with no letters in its name', P.nameFromFile('12345.ogg') === null);
check('audio files are told from others', P.isAudio('a/b.OGG') && P.isAudio('x.flac') && !P.isAudio('pack.json') && !P.isAudio('notes.txt'));
check('an extension from the name, else from the type', P.extOf('x.mp3', '') === 'mp3' && P.extOf('noext', 'audio/mpeg') === 'mp3' && P.extOf('', '') === 'ogg');
check('credits lose control characters and keep to 300 characters', P.cleanCredit('a\u0000b\n c'.padEnd(400, 'x')).length === 300 && !/[\u0000\n]/.test(P.cleanCredit('a\u0000b\nc')));

console.log('\n2. base64, zips in and out');
{
  const data = new Uint8Array(70000).map((_, i) => (i * 31) & 255);
  check('base64 there and back, in chunks larger than one call takes', P.fromBase64(P.toBase64(data)).every((v, i) => v === data[i]));
  const z = P.zip([{ name: 'pack.json', data: bytes('{}') }, { name: 'Café.ogg', data }]);
  const back = await P.unzip(z);
  check('a stored zip opens again, names in UTF-8 included', back.length === 2 && back[1].name === 'Café.ogg' && back[1].data.length === data.length && back[1].data.every((v, i) => v === data[i]), back.map((e) => e.name));
  check('the same sounds make the same file (no clock in it)', P.zip([{ name: 'a.ogg', data }]).every((v, i, all) => v === P.zip([{ name: 'a.ogg', data }])[i]));
  const deflated = deflatedZip([{ name: 'Folder/rain.ogg', data }, { name: '__MACOSX/Folder/._rain.ogg', data: bytes('junk') }, { name: 'Folder/', data: new Uint8Array(0) }, { name: '.DS_Store', data: bytes('x') }]);
  const opened = await P.unzip(deflated);
  check('a deflated zip from an ordinary zip tool opens; folders, hidden files and __MACOSX are left out', opened.length === 1 && opened[0].name === 'Folder/rain.ogg' && opened[0].data.every((v, i) => v === data[i]), opened.map((e) => e.name));
  const broken = P.zip([{ name: 'a.ogg', data }]);
  broken[40] ^= 0xff;                    // a byte of the recording
  check('a damaged recording is caught', await throws(() => P.unzip(broken), /damaged/));
  check('a file that is not a zip says so', await throws(() => P.unzip(bytes('hello, this is not a zip at all')), /not a zip/));
}

console.log('\n3. pack.json');
{
  const rec = new Uint8Array([1, 2, 3, 4]);
  const json = { format: P.FORMAT, version: 1, name: 'Winds sounds', by: 'Someone', sounds: [
    { name: 'Bells', file: 'audio/bells.ogg', credit: 'Bells, public domain', nudge: -3 },
    { name: 'cave', file: 'cave.mp3', nudge: 99 },
    { name: 'bad name', file: 'x.ogg' },
    { name: 'gone', file: 'missing.ogg' },
    { name: 'bells', file: 'cave.mp3' }
  ] };
  const pack = P.readPack([{ name: 'pack.json', data: bytes(JSON.stringify(json)) }, { name: 'sub/bells.ogg', data: rec }, { name: 'cave.mp3', data: rec }, { name: 'x.ogg', data: rec }]);
  check('its sounds come in with their names, credits and nudges', pack.name === 'Winds sounds' && pack.by === 'Someone' && pack.sounds.map((s) => s.name).join(',') === 'bells,cave' && pack.sounds[0].credit === 'Bells, public domain' && pack.sounds[0].nudge === -3, pack);
  check('a nudge is held to its range', pack.sounds[1].nudge === 6);
  check('a bad name, a missing recording and a name used twice are left out, each with a reason', pack.skipped.length === 3 && pack.skipped.every((s) => s.why), pack.skipped);
  const loose = P.readPack([{ name: 'Rain (1).ogg', data: rec }, { name: 'readme.txt', data: bytes('hi') }, { name: 'Rain.mp3', data: rec }]);
  check('with no pack.json, recordings come in under their file names', loose.sounds.map((s) => s.name).join(',') === 'rain' && loose.skipped.length === 1, loose);
  check("another program's pack.json is refused", await throws(() => P.readPack([{ name: 'pack.json', data: bytes('{"format":"other","sounds":[]}') }]), /something else/));
  const made = P.makePack({ name: 'My sounds', by: '' }, [{ name: 'cave', file: 'Cave Drips.mp3', type: 'audio/mpeg', data: rec, credit: 'mine', nudge: 2 }, { name: 'bells', file: 'b', type: 'audio/ogg', data: rec, credit: '', nudge: 0 }]);
  const again = P.readPack(await P.unzip(made));
  check('a saved pack loads back the same', again.name === 'My sounds' && again.sounds.map((s) => `${s.name}:${s.file}:${s.credit}:${s.nudge}`).join(',') === 'cave:cave.mp3:mine:2,bells:bells.ogg::0', again.sounds.map((s) => `${s.name}:${s.file}:${s.credit}:${s.nudge}`));
}

console.log('\n4. the WAV cut of a long recording');
{
  const left = new Float32Array([0, 0.5, -0.5, 1, -1]);
  const right = new Float32Array([0, 0.25, -0.25, 2, -2]);
  const w = P.wav([left, right], 32000);
  const v = new DataView(w.buffer);
  check('a 16-bit WAV header for the channels and rate', text(w.subarray(0, 4)) === 'RIFF' && text(w.subarray(8, 12)) === 'WAVE' && v.getUint16(22, true) === 2 && v.getUint32(24, true) === 32000 && v.getUint16(34, true) === 16 && v.getUint32(40, true) === 20 && w.length === 64);
  check('samples interleaved, and clipped at full scale', v.getInt16(44 + 4, true) === 16384 && v.getInt16(44 + 6, true) === 8192 && v.getInt16(44 + 16, true) === -32768 && v.getInt16(44 + 18, true) === -32768);
}

console.log('\n5. songs: links and times');
check('a watch link, youtu.be, shorts, embed and music links give the video', ['https://www.youtube.com/watch?v=9HaB4cVSNnw&list=x', 'https://youtu.be/9HaB4cVSNnw?t=5', 'https://youtube.com/shorts/9HaB4cVSNnw', 'https://www.youtube-nocookie.com/embed/9HaB4cVSNnw', 'https://music.youtube.com/watch?v=9HaB4cVSNnw'].every((l) => S.videoIdOf(l) === '9HaB4cVSNnw'));
check('a playlist alone, another site or a bad id give none', [ 'https://www.youtube.com/playlist?list=PL123', 'https://vimeo.com/123', 'https://www.youtube.com/watch?v=short', 'not a link'].every((l) => S.videoIdOf(l) === null));
check('times as people write them', S.parseTime('83') === 83 && S.parseTime('1:23') === 83 && S.parseTime('1:01:23') === 3683 && S.parseTime('1m23s') === 83 && S.parseTime('') === 0 && Number.isNaN(S.parseTime('soon')));
check('a link\'s own start time', S.startOf('https://youtu.be/9HaB4cVSNnw?t=1m5s') === 65 && S.startOf('https://www.youtube.com/watch?v=9HaB4cVSNnw') === 0);
check('times written back', S.timeText(83) === '1:23' && S.timeText(3683) === '1:01:23');
check('words from a list: trimmed, no repeats', S.words(' pursuit, Aftermath\naftermath,, x ').join('|') === 'pursuit|Aftermath|x');

console.log('\n6. songs: the Stored Soundtrack file');
{
  const song = { name: 'Apple Seed', link: 'https://www.youtube.com/watch?v=9HaB4cVSNnw', moods: ['Dread', 'Awe'], modes: ['Combat'], size: 'Score', intensity: 'High', kept: 'reserve', tags: ['revelation'], start: '0:30', end: '', selectionNotes: 'For the reveal.', avoidWhen: '', description: '', enabled: true };
  check('a complete song has no problems', S.problems(song).length === 0, S.problems(song));
  const bad = S.problems({ name: '', link: 'https://example.com', moods: [], intensity: 'Loud', start: '2:00', end: '1:00' });
  check('everything wrong is said, in plain words', bad.length === 5, bad);
  const file = S.songFile(song);
  const SCHEMA = ['name', 'size', 'enabled', 'avoidWhen', 'intensity', 'endSeconds', 'youtubeUrl', 'contextTags', 'description', 'emotionTags', 'scenePhases', 'startSeconds', 'selectionNotes'];
  check('the file holds only fields the Stored Soundtrack type has', Object.keys(file).every((k) => SCHEMA.includes(k)), Object.keys(file));
  check('…and the ones it requires', ['name', 'youtubeUrl', 'emotionTags', 'intensity', 'enabled'].every((k) => k in file));
  check('the link is kept as given, the start in seconds, empty fields left out', file.youtubeUrl === song.link && file.startSeconds === 30 && !('endSeconds' in file) && !('avoidWhen' in file) && file.selectionNotes === 'For the reveal.');
  check('"only when the GM names it" is the package\'s reserve tag', file.contextTags.join(',') === 'revelation,reserve');
  check('an opening song is an opener', S.songFile({ ...song, kept: 'opener', tags: [] }).contextTags.join(',') === 'opener');
  check('a file name a zip can hold', S.fileName('A/B: "C"?') === 'A B C.stored-soundtrack.json' && S.fileName('...') === 'Song.stored-soundtrack.json', S.fileName('A/B: "C"?'));
  check('a folder path, cleaned', S.folderPath(' GM Brain / Soundtrack//../Songs/.hidden ') === 'GM Brain/Soundtrack/Songs', S.folderPath(' GM Brain / Soundtrack//../Songs/.hidden '));
  const entries = S.importEntries([song, { ...song }, { ...song, name: 'Other' }], 'Music/Picks');
  check('the import zip: one file per song in the folder, a repeated name numbered', entries.map((e) => e.name).join('|') === 'Music/Picks/Apple Seed.stored-soundtrack.json|Music/Picks/Apple Seed (2).stored-soundtrack.json|Music/Picks/Other.stored-soundtrack.json', entries.map((e) => e.name));
  check('…each one the song\'s fields as JSON', JSON.parse(text(entries[2].data)).name === 'Other' && JSON.parse(text(entries[0].data)).intensity === 'High');
  const opened = await P.unzip(P.zip(entries));
  check('…and the zip opens with the same files', opened.length === 3 && opened[0].name === entries[0].name);
}

console.log('\n7. songs: the world');
{
  const w = S.worldOf('https://www.craftrpgs.com/projects/01A011D3-2e31-7340-97fc-2b5ac6c738cf?items=fst&place=files');
  check('a world\'s address gives its id and site', w && w.id === '01a011d3-2e31-7340-97fc-2b5ac6c738cf' && w.origin === 'https://www.craftrpgs.com', w);
  check('its import page', S.importPage(w) === 'https://www.craftrpgs.com/projects/01a011d3-2e31-7340-97fc-2b5ac6c738cf?place=settings&sect=workspace-import');
  check('anything else is not a world', [ 'https://evil.example/projects/01a011d3-2e31-7340-97fc-2b5ac6c738cf', 'http://www.craftrpgs.com/projects/01a011d3-2e31-7340-97fc-2b5ac6c738cf', 'https://www.craftrpgs.com/games/01a011d3-2e31-7340-97fc-2b5ac6c738cf', 'craftrpgs.com'].every((a) => S.worldOf(a) === null));
}

console.log(`\n${pass} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
