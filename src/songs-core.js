// Songs for a world's soundtrack library (1.3.0): what the "Add songs to a world" page writes. Each song becomes one
// Stored Soundtrack file (the Soundtrack for Craft package's file type, `<Name>.stored-soundtrack.json`), and a batch of
// them one zip that Craft's own Settings › CDF Import/Export takes: Craft shows the world's maker a full preview and
// writes nothing until they confirm it. The extension never sends anything to Craft itself.
// Pure functions only, so the page and the tests share them.
// eslint-disable-next-line no-unused-vars
const WocsSongs = (() => {
  // The Soundtrack for Craft package's own words, as its Signal Map ships them. A world with words of its own sets them
  // on the page; matching in the world is by meaning and ignores case.
  const MOODS = ['Tense', 'Peaceful', 'Chaotic', 'Melancholic', 'Mysterious', 'Desperate', 'Hopeful', 'Eerie', 'Grief', 'Dread', 'Awe', 'Resolve', 'Tender', 'Triumph'];
  const MODES = ['Downtime', 'Adventure', 'Conversation', 'Travel', 'Combat', 'Investigation', 'Multi-scene', 'Somewhere Else', 'Player Control Loss', 'Maturity Link'];
  const INTENSITIES = ['Low', 'Moderate', 'High', 'Extreme'];
  const SIZES = ['Underscore', 'Spotlight', 'Score'];
  // What a song is kept for, as the package's context tags say it: a reserved cue is played only when the GM names it,
  // an opener or closer bookends an era or an episode.
  const KEPT = { any: null, reserve: 'reserve', opener: 'opener', closer: 'closer' };
  const TYPE_SLUG = 'stored-soundtrack';
  const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

  // A single video's id from any YouTube link (watch, youtu.be, embed, shorts, live, music), or null.
  function videoIdOf(link) {
    let url;
    try { url = new URL(String(link || '').trim()); } catch { return null; }
    const host = url.hostname.replace(/^(www|m|music)\./, '');
    let id = null;
    if (host === 'youtu.be') id = url.pathname.split('/')[1];
    else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      id = url.searchParams.get('v');
      const m = /^\/(embed|shorts|live|v)\/([^/?#]+)/.exec(url.pathname);
      if (!id && m) id = m[2];
    }
    return id && VIDEO_ID.test(id) ? id : null;
  }

  // "83", "1:23", "01:01:23", "1m23s", "83s" -> seconds; "" -> 0; anything else -> NaN.
  function parseTime(text) {
    const t = String(text == null ? '' : text).trim().toLowerCase();
    if (!t) return 0;
    if (/^\d+(\.\d+)?s?$/.test(t)) return Math.round(parseFloat(t));
    if (/^\d+(:\d{1,2}){1,2}$/.test(t)) return t.split(':').reduce((n, part) => n * 60 + Number(part), 0);
    const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(t);
    if (m && (m[1] || m[2] || m[3])) return (Number(m[1] || 0) * 3600) + (Number(m[2] || 0) * 60) + Number(m[3] || 0);
    return NaN;
  }

  function timeText(seconds) {
    const s = Math.max(0, Math.round(Number(seconds) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = String(s % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
  }

  // A YouTube link's own start time (t=83, t=1m23s), if it has one.
  function startOf(link) {
    try {
      const t = new URL(String(link || '').trim()).searchParams.get('t') || new URL(String(link || '').trim()).searchParams.get('start');
      const s = parseTime(t || '');
      return Number.isFinite(s) ? s : 0;
    } catch { return 0; }
  }

  // "a, b\nc" -> ['a', 'b', 'c']: trimmed, no empties, no repeats (ignoring case), 40 characters each at most.
  function words(text) {
    const out = [];
    for (const w of String(text || '').split(/[,\n;]+/)) {
      const v = w.trim().replace(/\s+/g, ' ').slice(0, 40);
      if (v && !out.some((x) => x.toLowerCase() === v.toLowerCase())) out.push(v);
    }
    return out;
  }

  const clean = (text, max) => String(text == null ? '' : text).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+/g, '').trim().slice(0, max);

  // Everything wrong with a song, in plain words; an empty list means it can be added.
  function problems(song) {
    const out = [];
    if (!clean(song.name, 200)) out.push('It needs a name.');
    if (!videoIdOf(song.link)) out.push("The link isn't a single YouTube video.");
    if (!Array.isArray(song.moods) || !song.moods.length) out.push('Pick at least one mood.');
    if (!INTENSITIES.includes(song.intensity)) out.push('Pick how strong it is.');
    if (song.size && !SIZES.includes(song.size)) out.push('Pick a size.');
    const start = parseTime(song.start);
    const end = parseTime(song.end);
    if (!Number.isFinite(start)) out.push("The start time isn't a time (use 1:23 or 83).");
    if (!Number.isFinite(end)) out.push("The end time isn't a time (use 2:45 or 165).");
    if (Number.isFinite(start) && Number.isFinite(end) && end > 0 && end <= start) out.push('The end has to come after the start.');
    return out;
  }

  // The Stored Soundtrack file's fields, in the order the world's own files keep them. Empty optional fields are left
  // out; videoId is Craft's to work out from the link, and playerPickable is the world's own index tool's to write.
  function songFile(song) {
    const file = {
      name: clean(song.name, 200),
      enabled: song.enabled !== false,
      intensity: song.intensity,
      youtubeUrl: String(song.link || '').trim()
    };
    if (song.size) file.size = song.size;
    file.emotionTags = [...song.moods];
    if (Array.isArray(song.modes) && song.modes.length) file.scenePhases = [...song.modes];
    const tags = [...(Array.isArray(song.tags) ? song.tags : [])];
    const kept = KEPT[song.kept];
    if (kept && !tags.some((t) => t.toLowerCase() === kept)) tags.push(kept);
    if (tags.length) file.contextTags = tags;
    const start = parseTime(song.start);
    const end = parseTime(song.end);
    if (start > 0) file.startSeconds = start;
    if (end > 0) file.endSeconds = end;
    for (const [key, max] of [['description', 2000], ['selectionNotes', 2000], ['avoidWhen', 2000]]) {
      const v = clean(song[key], max);
      if (v) file[key] = v;
    }
    return file;
  }

  // A name as a file name inside the zip: no path characters, no trailing dots.
  function fileName(name) {
    const base = clean(name, 120).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').replace(/[. ]+$/, '').trim() || 'Song';
    return `${base}.${TYPE_SLUG}.json`;
  }

  // "GM Brain / Soundtrack//Songs/" -> "GM Brain/Soundtrack/Songs"; no "..", nothing hidden.
  function folderPath(text) {
    return String(text || '').split(/[\\/]+/).map((p) => clean(p, 80).replace(/[:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim())
      .filter((p) => p && p !== '.' && p !== '..' && !p.startsWith('.')).join('/');
  }

  // The zip's entries for a batch: one file per song in the chosen folder (two songs with one name get "(2)").
  function importEntries(songs, folder) {
    const dir = folderPath(folder);
    const used = new Set();
    const encoder = new TextEncoder();
    return songs.map((song) => {
      let name = fileName(song.name);
      for (let n = 2; used.has(name.toLowerCase()); n++) name = fileName(`${clean(song.name, 110)} (${n})`);
      used.add(name.toLowerCase());
      return { name: dir ? `${dir}/${name}` : name, data: encoder.encode(JSON.stringify(songFile(song), null, 2) + '\n') };
    });
  }

  // A world's address -> { id, origin } for opening its import page, or null when it isn't a Craft world's address.
  function worldOf(address) {
    let url;
    try { url = new URL(String(address || '').trim()); } catch { return null; }
    if (url.protocol !== 'https:' || !/(^|\.)craftrpgs\.com$/.test(url.hostname)) return null;
    const m = /\/projects\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(url.pathname);
    return m ? { id: m[1].toLowerCase(), origin: url.origin } : null;
  }

  function importPage(world) {
    return `${world.origin}/projects/${world.id}?place=settings&sect=workspace-import`;
  }

  return { MOODS, MODES, INTENSITIES, SIZES, KEPT, TYPE_SLUG, videoIdOf, parseTime, timeText, startOf, words, problems, songFile, fileName, folderPath, importEntries, worldOf, importPage };
})();
