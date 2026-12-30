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
  // "path<tab>image type, if it is a picture"
  const toVideos = (lines) => lines.filter(Boolean).map((l) => {
    const [path, image] = l.split('\t');
    return { name: path.split(/[\\/]/).pop(), url: toUrl(path), image: image || null };
  });

  wv.addEventListener('message', ({ data }) => {
    const [kind, id, ...rest] = data.split('\n');
    if (kind === 'files') {
      if (id === '0') return onAdd(toVideos(rest));
      waiting.get(+id)?.(toVideos(rest)); waiting.delete(+id);
    } else if (kind === 'hello') {
      temp = rest[1];
      waiting.get(+id)?.({ fullscreen: rest[0] === '1', videos: toVideos(rest.slice(2)) }); waiting.delete(+id);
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

  async function convert(id, url, why) {
    const job = { process: 0, cancelled: false };
    jobs.set(id, job);
    if (busy >= MAX_AT_ONCE) await new Promise((go) => queue.push(go));
    busy++;
    try { return job.cancelled ? { error: 'cancelled' } : await work(id, job, paths.get(url), why); }
    finally { busy--; jobs.delete(id); queue.shift()?.(); }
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
    browse: () => ask('browse'),
    resolveDropped: (files) => new Promise((r) => { waiting.set(++last, r); wv.postMessageWithAdditionalObjects(`drop\n${last}`, files); }),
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
