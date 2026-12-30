'use strict';
const $ = (s) => document.querySelector(s);
const stage = $('#stage'), note = $('#note'), body = document.body;
const { layout } = window.LoopwallLayout;

const HIDE_AFTER = 1600;
const tiles = [];
let live = null;          // the one tile you can hear
let over = null;          // the tile under the pointer
let paused = false;
let fullscreen = false;
const VIEWS = {
  fit: { name: 'Balanced', about: 'whole frames, as large as possible' },
  crop: { name: 'Maximize Screen Usage', about: 'no black, edges trimmed' },
  even: { name: 'Maximize Video Size', about: 'whole frames, equal space for each' },
};
let view = localStorage.getItem('view') ?? (localStorage.getItem('crop') === '1' ? 'crop' : 'fit');
if (!VIEWS[view]) view = 'fit';
let volume = Number(localStorage.getItem('volume') ?? 1);
if (!(volume >= 0 && volume <= 1)) volume = 1;

const ICONS = `
  <button class="sound" aria-label="Hear this video"><svg viewBox="0 0 24 24"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path class="on" d="M15.5 9a4.5 4.5 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/><path class="off" d="m16 10 4.5 4.5M20.5 10 16 14.5"/></svg></button>
  <button class="remove" aria-label="Remove this video"><svg viewBox="0 0 24 24"><path d="m6.5 6.5 11 11M17.5 6.5l-11 11"/></svg></button>`;

// ---------- layout ----------

function relayout(animate) {
  const shown = tiles.filter((t) => t.aspect);
  const boxes = layout(shown.map((t) => t.aspect), innerWidth, innerHeight, { mode: view });
  stage.classList.toggle('glide', !!animate);
  stage.classList.toggle('crop', view === 'crop');
  shown.forEach((t, i) => {
    const b = boxes[i];
    // Snap edges to whole pixels so neighbours meet with no seam.
    const x = Math.round(b.x), y = Math.round(b.y);
    const w = Math.round(b.x + b.w) - x, h = Math.round(b.y + b.h) - y;
    Object.assign(t.el.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' });
    t.el.classList.toggle('small', w < 300);
    t.el.classList.remove('waiting');
    if (t.fresh) { t.fresh = false; requestAnimationFrame(() => requestAnimationFrame(() => t.el.classList.remove('fresh'))); }
  });
}

let layoutTimer = 0, layoutAnimated = false;
function relayoutSoon(animate, delay = 60) {
  layoutAnimated = animate;
  clearTimeout(layoutTimer);
  layoutTimer = setTimeout(() => relayout(layoutAnimated), delay);
}

// ---------- adding and removing ----------

function add(videos) {
  if (!videos || !videos.length) return;
  const first = tiles.length === 0;
  const made = videos.map(makeTile);
  if (first) {
    if (made.length === 1 && !made[0].video.isAnimation) setLive(made[0]); // a lone video plays with sound
    if (!fullscreen) window.app.setFullscreen(true);
  }
  if (paused) togglePause();
  sync();
}

let nextId = 1;
function makeTile({ name, url, image }) {
  const el = document.createElement('div');
  el.className = 'tile waiting fresh';
  el.innerHTML = `<div class="hud"><span class="name"></span><span class="time"></span><span class="acts">${ICONS}</span>
    <input class="seek" type="range" min="0" max="1" step="0.0005" value="0" aria-label="Position"></div>`;
  const video = image ? window.createAnimation() : document.createElement('video');
  if (!image) Object.assign(video, { loop: true, playsInline: true, preload: 'auto', disablePictureInPicture: true, disableRemotePlayback: true });
  el.prepend(video);
  const t = { id: nextId++, url, el, video, name, aspect: 0, fresh: true, seek: el.querySelector('.seek'), time: el.querySelector('.time') };
  el.querySelector('.name').textContent = name;
  video.muted = true;
  video.volume = volume;

  const measure = () => {
    if (!video.videoWidth) return fail(t);
    const a = video.videoWidth / video.videoHeight;
    if (a !== t.aspect) { t.aspect = a; relayoutSoon(true); }
  };
  video.addEventListener('loadedmetadata', measure);
  video.addEventListener('resize', () => video.videoWidth && measure());
  video.addEventListener('error', () => fail(t));

  el.addEventListener('pointerenter', () => { over = t; el.classList.add('over'); paintTime(t); });
  el.addEventListener('pointerleave', () => { if (over === t) over = null; el.classList.remove('over'); });
  video.addEventListener('click', () => toggleSound(t));
  video.addEventListener('dblclick', toggleFullscreen);
  el.querySelector('.sound').addEventListener('click', () => toggleSound(t));
  el.querySelector('.remove').addEventListener('click', () => remove(t));
  t.seek.addEventListener('input', () => {
    if (video.duration) video.currentTime = Math.min(t.seek.value * video.duration, video.duration - 0.05);
    paintTime(t);
  });

  tiles.push(t);
  stage.append(el);
  if (image) window.app.readImage(url).then((b) => video.open(b, image), () => fail(t));
  else {
    video.src = url;
    // A lone video starts with sound; make sure there is some to hear.
    video.addEventListener('playing', () => checkSound(t), { once: true });
  }
  video.play().catch(() => {}); // load failures arrive through 'error'
  return t;
}

// ---------- files the player can't open by itself ----------

const converting = new Map(); // tile -> how far along, 0 to 1
async function convert(t, why) {
  t.converting = true;
  converting.set(t, 0);
  showProgress();
  const r = await window.app.convert(t.id, t.url, why).catch(() => ({ error: 'failed' }));
  t.converting = false;
  converting.delete(t);
  showProgress();
  return r;
}
window.app.onProgress((id, part) => {
  for (const t of converting.keys()) if (t.id === id) converting.set(t, part);
  showProgress();
});
let noteUntil = 0;
function showProgress() {
  if (performance.now() < noteUntil) return;
  const all = [...converting];
  if (!all.length) return note.classList.remove('show');
  const part = all.reduce((s, [, p]) => s + p, 0) / all.length;
  note.textContent = `Converting ${all.length === 1 ? all[0][0].name : all.length + ' videos'}… ${Math.round(part * 100)}%`;
  note.classList.add('show');
}

function swapSource(t, url, at) {
  t.video.src = url;
  if (at) t.video.currentTime = at;
  if (!paused) t.video.play().catch(() => {});
}

// Some files open with picture only because their sound format isn't supported.
// Judge only once enough picture has played for sound to have shown up.
function checkSound(t) {
  if (live !== t || !tiles.includes(t)) return;
  if (t.video.webkitDecodedFrameCount < 10) return void setTimeout(checkSound, 300, t);
  if (t.video.webkitAudioDecodedByteCount === 0) findSound(t);
}
async function findSound(t) {
  if (t.converting) return;
  if (t.soundChecked) return say('This video has no sound');
  t.soundChecked = true;
  const r = await convert(t, 'audio');
  if (!tiles.includes(t)) return;
  if (r.url) { t.how = r.how; swapSource(t, r.url, t.video.currentTime); }
  else if (live === t) say('This video has no sound');
}

const failed = [];
let failTimer = 0;
async function fail(t) {
  if (!tiles.includes(t) || t.converting) return;
  if (!t.video.isAnimation && t.how !== 'soft') {
    const r = await convert(t, { copy: 'again', encode: 'soft' }[t.how] || 'play');
    if (!tiles.includes(t)) return;
    if (r.url) { t.how = r.how; return swapSource(t, r.url, 0); }
  }
  remove(t);
  if (t.video.still) return say(`${t.name} is a still image, not an animation.`, 4000);
  failed.push(t.name);
  clearTimeout(failTimer);
  failTimer = setTimeout(() => {
    const n = failed.length;
    say(n === 1 ? `Can't play ${failed[0]}. Its format isn't supported.` : `Can't play ${n} files: ${failed.slice(0, 3).join(', ')}${n > 3 ? '…' : ''}`, 5000);
    failed.length = 0;
  }, 250);
}

function remove(t) {
  const i = tiles.indexOf(t);
  if (i < 0) return;
  tiles.splice(i, 1);
  if (live === t) live = null;
  if (over === t) over = null;
  if (t.converting) { window.app.cancelConvert(t.id); converting.delete(t); showProgress(); }
  t.video.removeAttribute('src');
  t.video.load(); // frees the decoder now rather than at garbage collection
  t.el.remove();
  sync();
  relayoutSoon(true, 0);
}

// ---------- playback ----------

function setLive(t) {
  live = t;
  for (const q of tiles) {
    q.video.muted = q !== t;
    q.el.classList.toggle('live', q === t);
  }
}

function toggleSound(t) {
  if (live === t) return setLive(null);
  if (t.video.isAnimation) return say('Animated images have no sound');
  setLive(t);
  checkSound(t);
}

function togglePause() {
  paused = !paused;
  for (const t of tiles) paused ? t.video.pause() : t.video.play().catch(() => {});
  sync();
}

function setView(next) {
  if (next === view) return;
  view = next;
  localStorage.setItem('view', view);
  sync();
  relayout(true);
  say(`${VIEWS[view].name}: ${VIEWS[view].about}`, 2200);
}

function nextView() {
  const all = Object.keys(VIEWS);
  setView(all[(all.indexOf(view) + 1) % all.length]);
}

function changeVolume(by) {
  volume = Math.min(1, Math.max(0, Math.round((volume + by) * 20) / 20));
  localStorage.setItem('volume', volume);
  for (const t of tiles) t.video.volume = volume;
  say(live ? `Volume ${Math.round(volume * 100)}%` : `Volume ${Math.round(volume * 100)}%. Click a video to hear it.`);
}

const toggleFullscreen = () => window.app.setFullscreen(!fullscreen);
const browse = async () => add(await window.app.browse());

function sync() {
  body.classList.toggle('has-videos', tiles.length > 0);
  const b = (k) => $(`#bar [data-do=${k}]`);
  b('pause').textContent = paused ? 'Play' : 'Pause';
  for (const el of document.querySelectorAll('#bar [data-view]')) {
    el.classList.toggle('on', el.dataset.view === view);
    el.setAttribute('aria-pressed', el.dataset.view === view);
  }
  b('fullscreen').textContent = fullscreen ? 'Exit full screen' : 'Full screen';
  window.app.setTitle(tiles.length === 1 ? `${tiles[0].name} - Loopwall` : 'Loopwall');
  window.app.setPlaying(tiles.length > 0 && !paused);
  if (!tiles.length) { paused = false; startSketch(); } else stopSketch();
}

// ---------- the hidden interface ----------

let idleTimer = 0, noteTimer = 0;
function wake() {
  body.classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (document.querySelector('.seek:active')) return wake();
    document.activeElement?.blur?.();
    body.classList.add('idle');
  }, HIDE_AFTER);
}
let lastX = -1, lastY = -1;
addEventListener('pointermove', (e) => {
  // Layout changes fire moves with an unmoved pointer; those don't count.
  if (e.clientX === lastX && e.clientY === lastY) return;
  const known = lastX >= 0;
  lastX = e.clientX; lastY = e.clientY;
  if (known) wake();
});
addEventListener('pointerdown', wake);

function say(text, ms = 1500) {
  note.textContent = text;
  note.classList.add('show');
  clearTimeout(noteTimer);
  noteUntil = performance.now() + ms;
  noteTimer = setTimeout(() => { noteUntil = 0; showProgress(); }, ms);
}

const clock = (s) => {
  s = Math.floor(s || 0);
  const m = Math.floor(s / 60) % 60, h = Math.floor(s / 3600), ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
};
function paintTime(t) {
  const { currentTime: c, duration: d } = t.video;
  const at = d ? c / d : 0;
  if (document.activeElement !== t.seek || !t.seek.matches(':active')) t.seek.value = at;
  t.seek.style.setProperty('--at', at * 100 + '%');
  t.time.textContent = `${clock(c)} / ${clock(d)}`;
}
setInterval(() => { if (over && !body.classList.contains('idle')) paintTime(over); }, 100);

// ---------- input ----------

const actions = {
  add: browse, pause: togglePause, fullscreen: toggleFullscreen,
  help: () => { $('#help').hidden = !$('#help').hidden; }, quit: () => window.app.quit(),
};
$('#bar').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b?.dataset.view) setView(b.dataset.view);
  else if (b) actions[b.dataset.do]();
});
// A mouse click shouldn't leave a button focused, or Space would press it again.
addEventListener('click', (e) => { if (e.detail) document.activeElement?.blur?.(); });
$('#help').addEventListener('click', actions.help);
$('#browse').addEventListener('click', browse);

addEventListener('keydown', (e) => {
  const k = e.key;
  if (e.ctrlKey || e.metaKey) {
    if (k.toLowerCase() === 'q' || k.toLowerCase() === 'w') window.app.quit();
    if (k.toLowerCase() === 'o') browse();
    return;
  }
  if (e.altKey) return;
  const once = !e.repeat;
  // Without a pointer over a video, a lone video is the obvious target.
  const target = over || (tiles.length === 1 ? tiles[0] : null);
  const focusedButton = document.activeElement?.matches?.('button:focus-visible');
  switch (k.length === 1 ? k.toLowerCase() : k) {
    case ' ': if (focusedButton) return; if (once && tiles.length) togglePause(); break;
    case 'o': case 'a': if (once) browse(); break;
    case 'c': if (once && tiles.length) nextView(); break;
    case 'f': case 'F11': if (once) toggleFullscreen(); break;
    case 'm': if (once && tiles.length) { if (live) setLive(null); else if (target) toggleSound(target); } break;
    case 'r': if (once) for (const t of tiles) t.video.currentTime = 0; break;
    case '?': case 'h': case 'F1': if (once) actions.help(); break;
    case 'Escape': if (!$('#help').hidden) actions.help(); else if (fullscreen) window.app.setFullscreen(false); break;
    case 'Delete': if (once) { if (e.shiftKey) [...tiles].forEach(remove); else if (target) remove(target); } break;
    case 'ArrowLeft': case 'ArrowRight':
      if (target && target.video.duration) {
        const d = target.video.duration;
        target.video.currentTime = (((target.video.currentTime + (k === 'ArrowLeft' ? -5 : 5)) % d) + d) % d;
      }
      break;
    case 'ArrowUp': changeVolume(0.05); break;
    case 'ArrowDown': changeVolume(-0.05); break;
    default: return;
  }
  e.preventDefault();
});

let dragDepth = 0;
const dragging = (on) => { if (!on) dragDepth = 0; body.classList.toggle('dropping', on); };
addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; dragging(true); });
addEventListener('dragleave', () => { if (--dragDepth <= 0) dragging(false); });
addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
addEventListener('drop', async (e) => {
  e.preventDefault();
  dragging(false);
  const videos = await window.app.resolveDropped([...e.dataTransfer.files]);
  if (videos.length) add(videos); else say('No videos in there');
});

addEventListener('resize', () => { relayoutSoon(false, 30); drawSketch(); });
window.app.onFullscreen((on) => { fullscreen = on; sync(); });
window.app.onAdd(add);

// ---------- empty screen: the layout engine arranging empty frames ----------

const SHAPES = { '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1, '4:3': 4 / 3, '4:5': 4 / 5, '21:9': 21 / 9 };
const SETS = [['16:9', '9:16', '1:1', '4:3'], ['9:16', '9:16', '16:9', '4:5'], ['21:9', '1:1', '16:9', '9:16'], ['4:3', '4:5', '9:16', '16:9']];
let sketchTimer = 0, sketchAt = 0;
function drawSketch() {
  if (!sketchTimer) return;
  const box = $('#sketch'), set = SETS[sketchAt % SETS.length];
  while (box.children.length < set.length) box.append(document.createElement('div'));
  layout(set.map((s) => SHAPES[s]), innerWidth - 32, innerHeight - 32).forEach((r, i) => {
    const d = box.children[i];
    d.dataset.shape = set[i];
    Object.assign(d.style, { left: r.x + 19 + 'px', top: r.y + 19 + 'px', width: r.w - 6 + 'px', height: r.h - 6 + 'px' });
  });
}
function startSketch() {
  if (sketchTimer) return;
  sketchTimer = setInterval(() => { sketchAt++; drawSketch(); }, 3200);
  drawSketch();
}
function stopSketch() { clearInterval(sketchTimer); sketchTimer = 0; }

// ---------- go ----------

body.classList.add('idle');
window.app.ready().then(({ videos, fullscreen: on }) => {
  fullscreen = on;
  sync();
  add(videos);
});
