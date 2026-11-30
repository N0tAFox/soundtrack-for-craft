// Runs on craftrpgs.com (1.3.0). When the "Add songs to a world" page has just asked for it, this hands the songs file
// it prepared to Craft's own import box on that world's Settings › CDF Import/Export, the same as dropping the file
// there by hand. Craft then shows its full preview, and nothing is written until the world's maker confirms it. Nothing
// is sent by the extension; on any other page, or with no fresh request, this does nothing at all.
/* global api */
(() => {
  if (window !== window.top) return;
  const KEY = 'songImport';
  const FRESH_MS = 10 * 60 * 1000;     // a request older than this is left alone
  const WAIT_MS = 20000;               // how long Craft's import box may take to appear
  let working = false;

  const onImportPage = () => /[?&]sect=workspace-import(&|$)/.test(location.search);
  const projectHere = () => {
    const m = /\/projects\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(location.pathname);
    return m ? m[1].toLowerCase() : null;
  };

  function importBox() {
    return [...document.querySelectorAll('input[type=file]')].find((i) => /\.zip/i.test(i.accept || '')) || null;
  }

  function notice(text, bad) {
    const box = document.createElement('div');
    box.setAttribute('role', 'status');
    box.textContent = text;
    box.style.cssText = 'position:fixed;z-index:2147483647;left:50%;bottom:24px;transform:translateX(-50%);max-width:560px;' +
      'padding:10px 16px;border-radius:10px;font:13px/1.45 system-ui,sans-serif;box-shadow:0 8px 28px rgba(0,0,0,.45);' +
      `background:${bad ? '#3a1d20' : '#1f222a'};color:#fff;border:1px solid ${bad ? '#df343d' : '#3d4354'}`;
    document.body.append(box);
    setTimeout(() => box.remove(), 12000);
  }

  function fromBase64(text) {
    const bin = atob(text);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function check() {
    if (working || !onImportPage()) return;
    const project = projectHere();
    if (!project) return;
    let job;
    try { job = (await api.storage.local.get(KEY))[KEY]; } catch { return; }
    if (!job || job.project !== project || !(Date.now() - job.at < FRESH_MS) || typeof job.b64 !== 'string') return;
    working = true;
    try {
      const until = Date.now() + WAIT_MS;
      let input = importBox();
      while (!input && Date.now() < until) {
        await new Promise((r) => setTimeout(r, 250));
        input = importBox();
      }
      if (!input) {
        notice("Soundtrack for Craft couldn't find Craft's import box on this page. On the Add songs page, use Save as a file and drop the file here.", true);
        return;
      }
      await api.storage.local.remove(KEY);   // once only, even if this page is opened again
      const file = new File([fromBase64(job.b64)], job.fileName || 'soundtrack-songs.zip', { type: 'application/zip' });
      const transfer = new DataTransfer();
      transfer.items.add(file);
      input.files = transfer.files;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      notice(`Soundtrack for Craft loaded ${job.count} song${job.count === 1 ? '' : 's'} into Craft's import. Check Craft's preview, then confirm it.`);
    } catch {
      notice("Soundtrack for Craft couldn't load the songs here. On the Add songs page, use Save as a file and drop the file here.", true);
    } finally {
      working = false;
    }
  }

  // Craft is a single-page app: the settings section can open without a page load, so look once a second. The check is
  // a test of the address and nothing more until the right page is open.
  check();
  setInterval(check, 1000);
})();
