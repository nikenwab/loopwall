// Runs the built page in Chrome with a stand-in for host/loopwall.cpp that
// speaks the same messages, using a Linux build of the same trimmed converter.
const { chromium } = require('playwright-core');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const PAGE = path.join(__dirname, '..', 'out', 'app.html');

// The same list the program uses.
const PICTURES = [...fs.readFileSync(path.join(__dirname, '..', 'host', 'loopwall.cpp'), 'utf8').match(/PICTURES\[\] =([^;]*);/)[1].matchAll(/L"([^"]*)"/g)].map((m) => m[1]).join('');

function imageType(p) {
  const b = Buffer.alloc(16), f = fs.openSync(p); fs.readSync(f, b, 0, 16, 0); fs.closeSync(f);
  const s = b.toString('latin1');
  return s.startsWith('GIF8') ? 'image/gif' : s.startsWith('RIFF') && s.slice(8, 12) === 'WEBP' ? 'image/webp' : s.startsWith('\x89PNG') ? 'image/png' : s.startsWith('\xff\xd8\xff') ? 'image/jpeg' : /^ftypavi[fs]/.test(s.slice(4)) ? 'image/avif' : /^ftyp(hei[cxms]|mif1)/.test(s.slice(4)) ? 'image' : !path.extname(p) || /\.(jpe?g?|jfif|a?png|gif|webp|avif)$/i.test(p) ? '' : PICTURES.includes(path.extname(p).toLowerCase() + '.') ? 'image' : '';
}
const list = (paths) => paths.map((p) => `\n${p}\t${imageType(p)}\t${fs.statSync(p).size}`).join('');

exports.launch = async function (files, { converter, dropFrom = '', profile, folder = '/nowhere' } = {}) {
  const user = profile || fs.mkdtempSync(path.join(os.tmpdir(), 'lwprofile-')), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lwconv-')) + '/';
  const context = await chromium.launchPersistentContext(user, {
    executablePath: '/usr/bin/google-chrome', headless: false, viewport: null, ignoreDefaultArgs: ['--mute-audio', '--hide-scrollbars'],
    args: ['--no-sandbox', '--window-size=1920,1080', '--window-position=0,0', '--kiosk', '--autoplay-policy=no-user-gesture-required', '--allow-file-access-from-files'],
  });
  const w = context.pages()[0] || await context.newPage();
  const log = [], pictures = [], asked = [], next = [], jobs = new Map(); let full = files.length > 0, starting = files;
  w.errs = []; w.on('pageerror', (e) => w.errs.push(e.message)); w.on('console', (m) => m.type() === 'error' && w.errs.push(m.text()));
  const send = (s) => w.evaluate((d) => window.__fromHost(d), s).catch(() => {});
  await w.exposeBinding('__toHost', async (_s, text) => {
    const [cmd, ...f] = text.split('\n'); log.push(text);
    if (cmd === 'ready') { send(`hello\n${f[0]}\n${full ? 1 : 0}\n${temp}${list(starting)}`); starting = []; }
    else if (cmd === 'browse') { asked.push(f[1]); send(`files\n${f[0]}${list(next.splice(0))}`); }
    else if (cmd === 'drop') send(`files\n${f[0]}${list(f.slice(2))}`);
    else if (cmd === 'check') send(`files\n${f[0]}${list(f.slice(1).filter((p) => fs.existsSync(p)))}`);
    else if (cmd === 'folder') send(`folder\n${f[0]}\n${folder}/${list(fs.existsSync(folder) ? fs.readdirSync(folder).sort().map((n) => path.join(folder, n)) : [])}`);
    else if (cmd === 'full') { const on = f[0] === '1'; if (on !== full) { full = on; send(`full\n${f[0]}`); } }
    else if (cmd === 'del') { if (!f[0].startsWith(temp)) throw new Error('del outside temp'); fs.rmSync(f[0], { force: true }); }
    else if (cmd === 'run') {
      const [id, ...args] = f, c = spawn(converter, args, { stdio: ['ignore', 'pipe', 'pipe'] }); jobs.set(id, c);
      let err = '', rest = '';
      c.stderr.on('data', (d) => { err = (err + d).slice(-20000); });
      c.stdout.on('data', (d) => { const l = (rest + d).split('\n'); rest = l.pop(); l.filter((x) => x.startsWith('out_time_us=')).forEach((x) => send(`out\n${id}\n${x}`)); });
      c.on('close', (code) => { jobs.delete(id); send(`done\n${id}\n${code ?? -1}\n${err}`); });
    } else if (cmd === 'picture') { pictures.push(path.basename(f[1])); send(`done\n${f[0]}\n1\n`); } // Windows' own reader: not here
    else if (cmd === 'kill') jobs.get(f[0])?.kill();
  });
  await w.addInitScript((dir) => {
    const fns = [];
    window.chrome = window.chrome || {};
    window.chrome.webview = {
      addEventListener: (_t, fn) => fns.push(fn),
      postMessage: (s) => { window.__toHost(s); },
      postMessageWithAdditionalObjects: (s, files) => { window.__toHost([s, ...[...files].map((x) => `${dir}/${x.name}`)].join('\n')); },
    };
    window.__fromHost = (data) => fns.forEach((fn) => fn({ data }));
  }, dropFrom);
  await w.goto('file://' + PAGE);
  return { w, log, pictures, asked, next, jobs, temp, addFromOutside: (p) => send(`files\n0${list(p)}`), isFull: () => full, close: async () => { await context.close(); fs.rmSync(temp, { recursive: true, force: true }); if (!profile) fs.rmSync(user, { recursive: true, force: true }); } };
};
exports.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
exports.state = (w) => w.evaluate(() => tiles.map((t) => { const r = t.el.getBoundingClientRect(), v = t.video; return { n: t.name, how: t.how || 'direct', ok: !!t.aspect, vw: v.videoWidth, vh: v.videoHeight, at: v.currentTime, paused: v.paused, muted: v.muted, loop: v.loop, x: r.x, y: r.y, w: r.width, h: r.height, bytes: v.webkitAudioDecodedByteCount }; }));
