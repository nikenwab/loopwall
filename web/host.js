'use strict';
/*
 * The page's side of the conversation with the Windows program around it.
 * Messages are plain text, one field per line (Windows paths can't hold a
 * line break). Provides window.app, which player.js uses.
 */
(function () {
  const wv = window.chrome.webview;
  const waiting = new Map(); // request number -> resolve
  const running = new Map(); // conversion process number -> { done, line }
  let last = 0, temp = '', onAdd = () => {}, onFullscreen = () => {}, onProgress = () => {};
  const post = (...f) => wv.postMessage(f.join('\n'));
  const ask = (cmd, ...f) => new Promise((r) => { waiting.set(++last, r); post(cmd, last, ...f); });

  const paths = new Map(); // url -> path
  function toUrl(path) {
    const p = path.replace(/\\/g, '/').split('/').map((s, i) => (i === 0 && /^[a-z]:$/i.test(s) ? s : encodeURIComponent(s))).join('/');
    const url = p.startsWith('//') ? 'file:' + p : p.startsWith('/') ? 'file://' + p : 'file:///' + p;
    paths.set(url, path);
    return url;
  }
  // "path<tab>image type, if it is a picture<tab>size in bytes"
  const toVideos = (lines) => lines.filter(Boolean).map((l) => {
    const [path, image, size] = l.split('\t');
    return { name: path.split(/[\\/]/).pop(), url: toUrl(path), path, image: image || null, size: Number(size) || 0 };
  });

  wv.addEventListener('message', ({ data }) => {
    const [kind, id, ...rest] = data.split('\n');
    if (kind === 'files') {
      if (id === '0') return onAdd(toVideos(rest));
      waiting.get(+id)?.(toVideos(rest)); waiting.delete(+id);
    } else if (kind === 'hello') {
      temp = rest[1];
      waiting.get(+id)?.({ fullscreen: rest[0] === '1', videos: toVideos(rest.slice(2)) }); waiting.delete(+id);
    } else if (kind === 'folder') {
      waiting.get(+id)?.({ folder: rest[0], files: toVideos(rest.slice(1)) }); waiting.delete(+id);
    } else if (kind === 'full') onFullscreen(id === '1');
    else if (kind === 'out') running.get(+id)?.line?.(rest[0]);
    else if (kind === 'done') { running.get(+id)?.done({ code: +rest[0], err: rest.slice(1).join('\n') }); running.delete(+id); }
  });

  // ---- converting what the browser engine can't play ----
  // First choice: repackage the same picture data (seconds, no quality loss).
  // Otherwise re-encode: to H.264 on the graphics chip when there is one, else
  // to VP8, which is free of patent fees and needs no help from Windows.

  const PLAYER_VIDEO = new Set(['h264', 'hevc', 'vp8', 'vp9', 'av1']);
  const PLAYER_AUDIO = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac']);
  const PLAYER_FORMATS = /\b(mov|mp4|matroska|webm|ogg)\b/;
  const MAX_AT_ONCE = 2;
  const jobs = new Map(); // tile id -> { process, cancelled }
  const queue = [];
  let busy = 0, count = 0;

  function run(job, args, line) {
    if (job.cancelled) return Promise.resolve({ code: -1, err: '' });
    return new Promise((done) => {
      job.process = ++last;
      running.set(last, { done, line });
      post('run', last, ...args);
    }).finally(() => { job.process = 0; });
  }

  async function probe(job, file) {
    // With no output given the converter prints what it found and stops.
    const { err } = await run(job, ['-hide_banner', '-protocol_whitelist', 'file,crypto,data', '-i', file]);
    const lines = err.split(/\r?\n/);
    const v = lines.find((l) => /Stream #0.*: Video: /.test(l) && !/attached pic/.test(l));
    if (!v) return null;
    const a = lines.find((l) => /Stream #0.*: Audio: /.test(l));
    const d = /Duration: (\d+):(\d+):([\d.]+)/.exec(err);
    const size = /, (\d{2,5})x(\d{2,5})/.exec(v);
    return {
      format: /^Input #0, (.+?), from /m.exec(err)?.[1] || '',
      video: /Video: (\w+)/.exec(v)[1],
      eightBit420: /yuvj?420p[(,\s]/.test(v),
      audio: a ? /Audio: (\w+)/.exec(a)[1] : null,
      pixels: size ? size[1] * size[2] : 1920 * 1080,
      fps: Math.min(60, Math.max(10, Number(/([\d.]+) fps/.exec(v)?.[1]) || 30)),
      seconds: d ? d[1] * 3600 + d[2] * 60 + Number(d[3]) : 0,
    };
  }

  // why: 'play'  won't open            'again' the repackaged copy won't either
  //      'soft'  neither will the graphics chip's version
  //      'audio' the picture is fine but its sound format isn't
  async function work(id, job, file, why) {
    const info = await probe(job, file);
    if (!info) return { error: 'not a video' };
    if (why === 'audio' && !info.audio) return { silent: true };

    const base = `${temp}${++count}`;
    const input = ['-hide_banner', '-nostdin', '-y', '-protocol_whitelist', 'file,crypto,data', '-fflags', '+genpts', '-i', file, '-map', '0:V:0', '-map', '0:a:0?'];
    const audio = PLAYER_AUDIO.has(info.audio) ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '192k', '-ac', '2'];
    const attempt = async (args, out) => {
      const { code } = await run(job, [...input, ...args, '-progress', 'pipe:1', '-nostats', out], (l) => {
        const us = /^out_time_us=(\d+)/.exec(l)?.[1];
        if (us && info.seconds) onProgress(id, Math.min(0.99, us / 1e6 / info.seconds));
      });
      if (code === 0) return true;
      post('del', out);
      return false;
    };

    const goodPicture = PLAYER_VIDEO.has(info.video) && (info.video !== 'h264' || info.eightBit420);
    // Repackaging only helps when the wrapper, not the picture, was the problem.
    if (goodPicture && (why === 'audio' || (why === 'play' && !PLAYER_FORMATS.test(info.format)))) {
      const out = base + (info.video === 'vp8' ? '.mkv' : '.mp4');
      if (await attempt(['-c:v', 'copy', ...(info.video === 'hevc' ? ['-tag:v', 'hvc1'] : []), ...audio], out)) return { url: toUrl(out), how: 'copy' };
    }

    const rate = Math.round(Math.min(50e6, Math.max(4e6, info.pixels * info.fps * 0.14)));
    const picture = (format) => `bwdif=deint=interlaced,scale=round(iw*sar/2)*2:round(ih/2)*2,setsar=1,format=${format}`;
    const encoders = [
      ['yuv420p', 'h264_nvenc', '-preset', 'p4', '-rc', 'vbr', '-cq', '20', '-b:v', '0'],
      ['nv12', 'h264_mf', '-hw_encoding', '1', '-b:v', rate],
      ['yuv420p', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8', '-threads', '8', '-qmin', '4', '-qmax', '40', '-b:v', rate],
    ];
    for (const [format, name, ...rest] of why === 'soft' ? encoders.slice(-1) : encoders) {
      if (job.cancelled) break;
      const out = `${base}-${name}.${name === 'libvpx' ? 'mkv' : 'mp4'}`;
      if (await attempt(['-vf', picture(format), '-c:v', name, ...rest, ...audio], out)) return { url: toUrl(out), how: name === 'libvpx' ? 'soft' : 'encode' };
    }
    return { error: job.cancelled ? 'cancelled' : 'could not convert' };
  }

  // why: as in work(), or 'picture'
  // Results are kept a while, since a playlist comes back to the same files.
  const made = new Map(); // address and reason -> { url, how, users: ids of tiles }, least recently used first
  const KEEP = 12; // unused ones
  async function convert(id, url, why) {
    const key = url + '\n' + why, old = made.get(key);
    if (old) {
      made.delete(key);
      made.set(key, old);
      old.users.add(id);
      return { url: old.url, how: old.how };
    }
    const r = await convertNow(id, url, why);
    if (r.url && !r.url.startsWith('blob:')) made.set(key, { ...r, users: new Set([id]) });
    return r;
  }
  function doneWith(id) {
    let any = false;
    for (const m of made.values()) any = m.users.delete(id) || any;
    if (any) setTimeout(() => { // by when the file has been let go
      const idle = [...made].filter(([, m]) => !m.users.size);
      for (const [key, m] of idle.slice(0, Math.max(0, idle.length - KEEP))) { made.delete(key); post('del', paths.get(m.url)); }
    }, 3000);
  }
  async function convertNow(id, url, why) {
    const job = { process: 0, cancelled: false };
    jobs.set(id, job);
    if (busy >= MAX_AT_ONCE) await new Promise((go) => queue.push(go));
    busy++;
    try { return job.cancelled ? { error: 'cancelled' } : await (why === 'picture' ? workPicture(job, url) : work(id, job, paths.get(url), why)); }
    finally { busy--; jobs.delete(id); queue.shift()?.(); }
  }

  // How long a video lasts, in seconds; 0 if there's no telling.
  let asking = Promise.resolve();
  const runtime = (url) => (asking = asking.then(async () => {
    const v = document.createElement('video');
    const d = await new Promise((done) => {
      v.preload = 'metadata';
      v.onloadedmetadata = () => done(v.duration);
      v.onerror = () => done(0);
      setTimeout(done, 10000, 0);
      v.src = url;
    });
    v.removeAttribute('src');
    v.load();
    if (d > 0 && d < Infinity) return d;
    return (await probe({ process: 0, cancelled: false }, paths.get(url)))?.seconds || 0;
  }).catch(() => 0));

  // ---- pictures the browser engine can't show ----

  const RAW = /\.(3fr|arw|cr2|cr3|dcr|dng|erf|gpr|iiq|kdc|mrw|nef|nrw|orf|pef|raf|raw|rw2|rwl|sr2|srf|srw|x3f)$/i;
  const PHOTO = /\.(heic|heif|hif|avci)$/i; // never see-through, so JPEG will do
  const LINEAR = /\.(exr|hdr)$/i; // stores light, not screen brightness
  const MAX_SIDE = 7680;

  // Orientation (1 to 8) from TIFF-style data starting at `at`, 0 if it has none.
  function orientation(b, at) {
    const v = new DataView(b.buffer, b.byteOffset, b.length);
    try {
      const le = v.getUint16(at) === 0x4949, ifd = at + v.getUint32(at + 4, le);
      if (!le && v.getUint16(at) !== 0x4d4d) return 0;
      for (let i = 0, n = Math.min(500, v.getUint16(ifd, le)); i < n; i++)
        if (v.getUint16(ifd + 2 + i * 12, le) === 274) return v.getUint16(ifd + 10 + i * 12, le);
    } catch { /* runs past the end: not TIFF data */ }
    return 0;
  }

  // Follows a JPEG from its first byte to its last. Null if it isn't a whole,
  // ordinary one (camera files also hold lossless kinds no browser can show).
  function measureJpeg(b, start) {
    let i = start + 2, w = 0, h = 0, turn = 0;
    while (i + 4 < b.length && b[i] === 0xff) {
      const m = b[i + 1], len = (b[i + 2] << 8) | b[i + 3];
      if (m === 0xd9) return w ? { start, end: i + 2, w, h, turn } : null;
      if (m === 0xff) { i++; continue; }
      if (m < 0xc0 || len < 2) return null;
      if (m === 0xc0 || m === 0xc1 || m === 0xc2) { h = (b[i + 5] << 8) | b[i + 6]; w = (b[i + 7] << 8) | b[i + 8]; }
      else if (m >= 0xc3 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return null;
      else if (m === 0xe1 && b[i + 4] === 0x45 && b[i + 5] === 0x78) turn = orientation(b, i + 10); // "Ex"if
      i += 2 + len;
      if (m === 0xda) { // picture data: runs to the next real marker
        for (;;) {
          i = b.indexOf(0xff, i);
          if (i < 0 || i + 1 >= b.length) return null;
          if (b[i + 1] === 0 || (b[i + 1] >= 0xd0 && b[i + 1] <= 0xd7)) i += 2; else break;
        }
      }
    }
    return null;
  }

  // Camera RAW files carry a finished JPEG of the photo. Using it is quicker
  // than developing the RAW data and looks as the camera intended.
  async function rawPreview(url) {
    const b = new Uint8Array(await readImage(url));
    let best = null;
    for (let i = b.indexOf(0xff); i >= 0; i = b.indexOf(0xff, i)) {
      const j = b[i + 1] === 0xd8 && b[i + 2] === 0xff ? measureJpeg(b, i) : null;
      if (j && (!best || j.w * j.h > best.w * best.h)) best = j;
      i = j ? j.end : i + 1;
    }
    if (!best) return null;
    let blob = new Blob([b.subarray(best.start, best.end)], { type: 'image/jpeg' });
    if (!best.turn) { // the preview doesn't say which way is up; the RAW file does
      let turn = orientation(b, 0);
      for (let i = 0; !turn && i < Math.min(b.length, 65536); i++) // "CMT1", in Canon CR3
        if (b[i] === 0x43 && b[i + 1] === 0x4d && b[i + 2] === 0x54 && b[i + 3] === 0x31) turn = orientation(b, i + 4);
      const quarters = { 3: 2, 6: 1, 8: 3 }[turn];
      if (quarters) blob = await turned(blob, quarters);
    }
    return { url: URL.createObjectURL(blob), side: Math.max(best.w, best.h) };
  }
  async function turned(blob, quarters) {
    const p = await createImageBitmap(blob), c = document.createElement('canvas'), x = c.getContext('2d');
    [c.width, c.height] = quarters === 2 ? [p.width, p.height] : [p.height, p.width];
    x.translate(c.width / 2, c.height / 2);
    x.rotate((quarters * Math.PI) / 2);
    x.drawImage(p, -p.width / 2, -p.height / 2);
    p.close();
    return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.95));
  }

  async function workPicture(job, url) {
    const file = paths.get(url), base = `${temp}${++count}`;
    // Windows' own picture reader. What it knows depends on the PC.
    const byWindows = async () => {
      const out = `${base}-w.png`;
      const { code } = await new Promise((done) => { running.set(++last, { done }); post('picture', last, file, out); });
      if (code === 0) return { url: toUrl(out) };
      post('del', out);
      return null;
    };
    const byConverter = async () => {
      const make = async (out, ...how) => {
        const { code } = await run(job, ['-hide_banner', '-nostdin', '-y', '-protocol_whitelist', 'file,crypto,data', '-i', file, '-frames:v', '1', '-update', '1', '-an', ...how, out]);
        if (code === 0) return { url: toUrl(out) };
        post('del', out);
        return null;
      };
      const light = LINEAR.test(file) ? 'in_transfer=linear:out_transfer=iec61966-2-1:' : '';
      // Phones store photos in tiles, which can't be joined and scaled in one go, so those stay as they are.
      return (!PHOTO.test(file) && (await make(`${base}.png`, '-vf', `scale=${light}w='min(${MAX_SIDE},iw)':h='min(${MAX_SIDE},ih)':force_original_aspect_ratio=decrease`, '-compression_level', '1')))
        || make(`${base}.jpg`, '-q:v', '2');
    };
    if (RAW.test(file)) {
      const small = await rawPreview(url).catch(() => null);
      if (small?.side >= 1000) return small;
      return (await byWindows()) || small || (await byConverter()) || { error: 'could not open' };
    }
    // Windows reads more kinds of TIFF; for the rest the converter is the surer one.
    const ways = /\.tiff?$/i.test(file) ? [byWindows, byConverter] : [byConverter, byWindows];
    for (const way of ways) { const r = job.cancelled ? null : await way(); if (r) return r; }
    return { error: 'could not open' };
  }

  function readImage(url) {
    return new Promise((ok, no) => {
      const x = new XMLHttpRequest();
      x.open('GET', url);
      x.responseType = 'arraybuffer';
      x.onload = () => (x.response?.byteLength ? ok(x.response) : no());
      x.onerror = no;
      x.send();
    });
  }

  window.app = {
    ready: () => ask('ready'),
    browse: (kind = '') => ask('browse', kind), // any number, or just 'one', or one 'picture' or 'video'
    check: (list) => ask('check', ...list), // which of these paths are still there
    folder: () => ask('folder'), // everything beside the program
    runtime,
    doneWith,
    known: (path, image) => toVideos([`${path}\t${image}`])[0], // a file from an earlier time
    resolveDropped: (files, most) => new Promise((r) => { waiting.set(++last, r); wv.postMessageWithAdditionalObjects(`drop\n${last}\n${most}`, files); }), // most: files from one folder
    readImage,
    convert,
    cancelConvert: (id) => { const j = jobs.get(id); if (j) { j.cancelled = true; if (j.process) post('kill', j.process); } },
    setFullscreen: (on) => post('full', on ? 1 : 0),
    setPlaying: (on) => post('play', on ? 1 : 0),
    setTitle: (t) => post('title', t),
    quit: () => post('quit'),
    onAdd: (fn) => { onAdd = fn; },
    onFullscreen: (fn) => { onFullscreen = fn; },
    onProgress: (fn) => { onProgress = fn; },
  };
})();
