'use strict';
const $ = (s) => document.querySelector(s);
const stage = $('#stage'), note = $('#note'), body = document.body;
const { layout } = window.LoopwallLayout;

const HIDE_AFTER = 1600;
const tiles = [];             // videos, animations and pictures; t.video is what shows it
let live = null;          // the one tile you can hear
let over = null;          // the tile under the pointer
let paused = false;
let fullscreen = false;
const VIEWS = {
  fit: { name: 'Balanced', about: 'whole frames, as large as possible' },
  crop: { name: 'Maximize Screen Usage', about: 'no black, edges trimmed' },
  even: { name: 'Maximize Media Size', about: 'whole frames, equal space for each' },
  focus: { name: 'Focus' }, // one larger than the rest; the rest as in Balanced
};
let view = localStorage.getItem('wallType');
if (!view) { // up to 2.6 focus was a setting of its own, on top of one of the others
  view = /dynamic|timed/.test(localStorage.getItem('focus')) ? 'focus' : localStorage.getItem('view') ?? (localStorage.getItem('crop') === '1' ? 'crop' : 'fit');
}
if (!VIEWS[view]) view = 'fit';
let volume = Number(localStorage.getItem('volume') ?? 1);
if (!(volume >= 0 && volume <= 1)) volume = 1;

const ICONS = `
  <button class="sound" aria-label="Hear this video"><svg viewBox="0 0 24 24"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path class="on" d="M15.5 9a4.5 4.5 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/><path class="off" d="m16 10 4.5 4.5M20.5 10 16 14.5"/></svg></button>
  <button class="remove" aria-label="Remove this video"><svg viewBox="0 0 24 24"><path d="m6.5 6.5 11 11M17.5 6.5l-11 11"/></svg></button>`;

// ---------- layout ----------

const SPEEDS = { slow: 1.5, medium: 0.6, fast: 0.25 }; // seconds a move takes
let moveSpeed = localStorage.getItem('moveSpeed');
if (!SPEEDS[moveSpeed]) moveSpeed = 'medium';

function relayout(animate) {
  const glide = SPEEDS[moveSpeed];
  const shown = tiles.filter((t) => t.aspect);
  const boxes = layout(shown.map((t) => t.aspect), innerWidth, innerHeight, { mode: view === 'focus' ? 'fit' : view, focus: shown.indexOf(focused) });
  stage.style.setProperty('--glide', glide + 's');
  stage.classList.toggle('glide', !!animate);
  stage.classList.toggle('crop', view === 'crop');
  shown.forEach((t, i) => {
    const b = boxes[i];
    // Snap edges to whole pixels so neighbours meet with no seam.
    const x = Math.round(b.x), y = Math.round(b.y);
    const w = Math.round(b.x + b.w) - x, h = Math.round(b.y + b.h) - y;
    const place = { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' };
    Object.assign(t.el.style, place);
    if (t.ghost) Object.assign(t.ghost.el.style, place);
    t.el.classList.toggle('small', w < 300);
    t.el.classList.remove('waiting');
    if (t.fresh) { t.fresh = false; requestAnimationFrame(() => requestAnimationFrame(() => t.el.classList.remove('fresh'))); }
  });
  followWall(animate ? glide * 1000 + 120 : 0);
}

let layoutTimer = 0, layoutAnimated = false;
function relayoutSoon(animate, delay = 60) {
  layoutAnimated = animate;
  clearTimeout(layoutTimer);
  layoutTimer = setTimeout(() => relayout(layoutAnimated), delay);
}

// ---------- adding and removing ----------

const MOVES = /^image\/(gif|webp|png|avif)$/; // kinds that may be animated

// What the person adds: onto the wall, or into the playlist while that's in charge.
function add(files) {
  if (!files?.length) return;
  if (mode === 'playlist') addToPlaylist(files, true); else put(files);
}
function put(videos) {
  if (!videos.length) return;
  const first = tiles.length === 0;
  const made = videos.map(makeTile);
  if (first) {
    if (made.length === 1 && canSound(made[0])) setLive(made[0]); // a lone video plays with sound
    if (!fullscreen) window.app.setFullscreen(true);
  }
  if (paused) togglePause();
  sync();
}

let nextId = 1;
function makeTile(file) {
  const t = newTile(file);
  tiles.push(t);
  stage.append(t.el);
  start(t, file.image);
  return t;
}
// Loads one out of sight, to take another's place once it can be shown.
function stageTile(file, { ready, failed, silent }) {
  const t = newTile(file);
  t.staged = { ready, failed, silent };
  start(t, file.image);
  return t;
}
function unstage(t) {
  t.staged = null;
  release(t);
}
// Puts a staged tile where `old` is, fading from one to the other.
function swapIn(old, t) {
  const at = tiles.indexOf(old);
  if (at < 0) return unstage(t);
  t.staged = null;
  t.fresh = false;
  t.el.classList.remove('waiting', 'fresh');
  t.el.classList.add('arriving');
  for (const k of ['left', 'top', 'width', 'height']) t.el.style[k] = old.el.style[k];
  tiles[at] = t;
  endGhost(old);
  old.video.muted = true;
  old.el.classList.add('leaving');
  t.ghost = old;
  setTimeout(endGhost, 500, t);
  stage.append(t.el);
  if (over === old) over = null;
  seen.delete(old);
  t.video.currentTime = 0;
  if (!paused) t.video.play().catch(() => {});
  if (focused === old) { focused = null; live = null; setFocus(t); }
  else if (live === old) { live = null; if (canSound(t)) { setLive(t); checkSound(t); } }
  sync();
  relayout(true);
}
function endGhost(t) {
  if (!t.ghost) return;
  t.ghost.el.remove();
  release(t.ghost);
  t.ghost = null;
  t.el.classList.remove('arriving');
}

function newTile(file) {
  const { name, url } = file;
  const el = document.createElement('div');
  el.className = 'tile waiting fresh';
  el.innerHTML = `<div class="hud"><span class="name"></span><span class="time"></span><span class="acts">${ICONS}</span>
    <input class="seek" type="range" min="0" max="1" step="0.0005" value="0" aria-label="Position"></div>`;
  const t = { id: nextId++, file, url, el, video: null, name, aspect: 0, gain: 0, gainTo: 0, fresh: true, seek: el.querySelector('.seek'), time: el.querySelector('.time') };
  el.querySelector('.name').textContent = name;
  el.addEventListener('pointerenter', () => { over = t; el.classList.add('over'); paintTime(t); });
  el.addEventListener('pointerleave', () => { if (over === t) over = null; el.classList.remove('over'); });
  el.querySelector('.sound').addEventListener('click', () => toggleSound(t));
  el.querySelector('.remove').addEventListener('click', () => takeOff(t));
  el.addEventListener('contextmenu', (e) => openTileMenu(t, e));
  t.seek.addEventListener('input', () => {
    const { video } = t;
    if (video.duration) video.currentTime = Math.min(t.seek.value * video.duration, video.duration - 0.05);
    paintTime(t);
  });
  return t;
}

// Also used for the background, which is a tile in all but its place.
function start(t, image) {
  if (!image) {
    const video = show(t, document.createElement('video'));
    Object.assign(video, { loop: true, playsInline: true, preload: 'auto', disablePictureInPicture: true, disableRemotePlayback: true });
    video.src = t.url;
    // A lone video starts with sound; make sure there is some to hear.
    video.addEventListener('playing', () => checkSound(t), { once: true });
  } else if (MOVES.test(image)) {
    const canvas = show(t, window.createAnimation());
    window.app.readImage(t.url).then((b) => canvas.open(b, image), () => fail(t));
  } else show(t, window.createStill()).open(t.url);
  if (!t.staged) t.video.play().catch(() => {}); // load failures arrive through 'error'
}
const inUse = (t) => tiles.includes(t) || t === scene || !!t.staged;

// Puts a <video>, animation or picture in the tile, in place of any earlier one.
function show(t, video) {
  if (t.video) { t.video.load(); t.video.remove(); }
  t.video = video;
  video.muted = true;
  t.el.prepend(video);
  t.el.classList.toggle('pic', !!video.isStill);
  t.el.classList.toggle('anim', !!video.isAnimation);
  const mine = (fn) => () => { if (t.video === video) fn(); };
  const measure = mine(() => {
    if (!video.videoWidth) return fail(t);
    const a = video.videoWidth / video.videoHeight;
    if (a === t.aspect) return;
    t.aspect = a;
    if (t === scene) return sceneReady();
    if (!t.staged) return relayoutSoon(true);
    const ready = mine(() => t.staged?.ready(t)); // once there's a frame to show
    if (video.readyState < 2) video.addEventListener('loadeddata', ready, { once: true }); else ready();
  });
  video.addEventListener('loadedmetadata', measure);
  video.addEventListener('resize', () => video.videoWidth && measure());
  video.addEventListener('error', mine(() => fail(t)));
  if (t === scene) return video;
  video.addEventListener('ended', mine(() => ended(t)));
  video.addEventListener('click', (e) => clicked(t, e));
  video.addEventListener('dblclick', () => { clearTimeout(clickTimer); toggleFullscreen(); });
  return video;
}
const canSound = (t) => !t.video.isAnimation && !t.video.isStill;

// ---------- files the player can't open by itself ----------

const converting = new Map(); // tile -> how far along, 0 to 1
async function convert(t, why) {
  t.converting = true;
  converting.set(t, why === 'picture' ? null : 0); // pictures take a moment, not worth counting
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
  if (quiet()) return note.classList.remove('show');
  if (performance.now() < noteUntil) return;
  const all = [...converting].filter(([t]) => !t.staged?.silent);
  if (!all.length) return note.classList.remove('show');
  const counted = all.filter(([, p]) => p !== null);
  const what = all.length === 1 ? all[0][0].name : `${all.length} ${counted.length === all.length ? 'videos' : 'files'}`;
  note.textContent = counted.length
    ? `Converting ${what}… ${Math.round((counted.reduce((s, [, p]) => s + p, 0) / counted.length) * 100)}%` : `Opening ${what}…`;
  note.classList.add('show');
}

function swapSource(t, url, at) {
  t.video.src = url;
  if (at) t.video.currentTime = at;
  if (!paused && !t.staged) t.video.play().catch(() => {});
}

// Some files open with picture only because their sound format isn't supported.
// Judge only once enough picture has played for sound to have shown up.
// `tell`: the person asked for its sound, so say so if there is none.
function checkSound(t, tell) {
  if (live !== t || !tiles.includes(t)) return;
  if (t.video.webkitDecodedFrameCount < 10) return void setTimeout(checkSound, 300, t, tell);
  if (t.video.webkitAudioDecodedByteCount === 0) findSound(t, tell);
}
async function findSound(t, tell) {
  const none = () => { if (tell && live === t) say('This video has no sound'); };
  if (t.converting) return;
  if (t.soundChecked) return none();
  t.soundChecked = true;
  const r = await convert(t, 'audio');
  if (!tiles.includes(t)) return;
  if (r.url) { t.how = r.how; swapSource(t, r.url, t.video.currentTime); }
  else none();
}

const failed = [];
let failTimer = 0;
async function fail(t) {
  if (!inUse(t) || t.converting) return;
  if (t.video.isAnimation) return void show(t, window.createStill()).open(t.url); // most often just a still picture
  if (t.video.isStill && !t.how) {
    const r = await convert(t, 'picture');
    if (!inUse(t)) return;
    if (r.url) { t.how = 'picture'; return void t.video.open(r.url); }
  } else if (!t.video.isStill && t.how !== 'soft') {
    const r = await convert(t, { copy: 'again', encode: 'soft' }[t.how] || 'play');
    if (!inUse(t)) return;
    if (r.url) { t.how = r.how; return swapSource(t, r.url, 0); }
  }
  if (t === scene) return sceneFailed();
  if (t.staged) { const { failed: tell } = t.staged; unstage(t); tell(); } else { t.file.bad = true; remove(t); fillPlace(); }
  failed.push(t.name);
  clearTimeout(failTimer);
  failTimer = setTimeout(() => {
    const n = failed.length;
    say(n === 1 ? `Can't open ${failed[0]}. Its format isn't supported.` : `Can't open ${n} files: ${failed.slice(0, 3).join(', ')}${n > 3 ? '…' : ''}`, 5000, true);
    failed.length = 0;
  }, 250);
}

function remove(t) {
  const i = tiles.indexOf(t);
  if (i < 0) return;
  tiles.splice(i, 1);
  if (live === t) live = null;
  if (over === t) over = null;
  seen.delete(t);
  if (focused === t) focused = null; // when taking turns, the timer picks the next
  endGhost(t);
  release(t);
  t.el.remove();
  sync();
  relayoutSoon(true, 0);
}
function release(t) {
  if (t.converting) { window.app.cancelConvert(t.id); converting.delete(t); showProgress(); }
  t.video.removeAttribute('src');
  t.video.load(); // frees the decoder now rather than at garbage collection
  window.app.doneWith(t.id);
}

// ---------- playback ----------

function setLive(t) {
  live = t;
  for (const q of tiles) {
    q.gainTo = q === t ? 1 : 0;
    if (q === t) q.video.muted = false;
    q.el.classList.toggle('live', q === t);
  }
  fadeTimer ||= setInterval(fade, 30);
}
// Sound moves from one video to the next over about a third of a second.
let fadeTimer = 0;
function fade() {
  let busy = false;
  for (const t of tiles) {
    if (t.gain !== t.gainTo) {
      t.gain = t.gainTo > t.gain ? Math.min(1, t.gain + 0.1) : Math.max(0, t.gain - 0.1);
      if (Math.abs(t.gain - t.gainTo) < 0.01) t.gain = t.gainTo; else busy = true;
    }
    t.video.volume = volume * t.gain;
    if (!t.gain && !t.gainTo) t.video.muted = true;
  }
  if (!busy) { clearInterval(fadeTimer); fadeTimer = 0; }
}

function toggleSound(t) {
  if (live === t) return setLive(null);
  if (!canSound(t)) return say(t.video.isStill ? 'Pictures have no sound' : 'Animated images have no sound');
  setLive(t);
  checkSound(t, true);
}

// ---------- the Focus wall type: one made larger than the rest ----------

const FOCUS = {
  manual: 'Manual Focus: click one to make it larger',
  dynamic: 'Dynamic Focus: each video plays to its end', timed: 'Timed Focus',
};
const SHORTEST_TURN = 2.75; // seconds; very short clips play again until this has passed (a 3 second one shouldn't)
let focusMode = localStorage.getItem('focus');
if (!FOCUS[focusMode]) focusMode = 'manual';
let focusSeconds = Number(localStorage.getItem('focusSeconds'));
if (!(focusSeconds >= 1 && focusSeconds <= 3600)) focusSeconds = 10;
let focusPictures = localStorage.getItem('focusPictures') === '1';
let focused = null;
let held = 0;             // seconds the focused one has had, not counting pauses
let hushed = false;       // muted by the person: stays so as the focus moves on
const seen = new Set();   // had a turn in this round
const rotating = () => view === 'focus' && focusMode !== 'manual';

// (A video counts as ended only while it isn't set to loop, so look first.)
function loopAgain(t) {
  const over = t.video.ended;
  t.video.loop = true;
  if (over && !paused) t.video.play().catch(() => {});
}

function setFocus(t) {
  if (focused && focused !== t) {
    focused.el.classList.remove('focused');
    loopAgain(focused);
  }
  const moved = focused !== t;
  focused = t;
  held = 0;
  if (t) {
    seen.add(t);
    t.el.classList.add('focused');
    if (rotating() && focusMode === 'dynamic' && !t.video.isStill) { // from the start, and tell us at the end
      t.video.loop = false;
      t.video.currentTime = 0;
      if (!paused) t.video.play().catch(() => {});
    }
    if (canSound(t) && !hushed) { if (live !== t) setLive(t); checkSound(t); } else setLive(null);
  } else setLive(null);
  if (moved) relayout(true);
}

// Whose turn is next: at random among those still waiting in this round.
function nextTurn() {
  const ready = tiles.filter((t) => t.aspect);
  let pool = ready.filter((t) => focusPictures || !t.video.isStill);
  if (!pool.length) pool = ready; // nothing but pictures: they take turns
  if (!pool.length) return setFocus(null);
  let waiting = pool.filter((t) => !seen.has(t));
  if (!waiting.length) { // everyone has had one: a new round, not starting with the last
    seen.clear();
    waiting = pool.length > 1 ? pool.filter((t) => t !== focused) : pool;
  }
  setFocus(waiting[Math.floor(Math.random() * waiting.length)]);
}

function ended(t) {
  if (t === focused && rotating() && focusMode === 'dynamic' && held >= SHORTEST_TURN) return nextTurn();
  if (t.video.ended && !paused) t.video.play().catch(() => {}); // starts over
}

let lastTick = performance.now();
setInterval(() => {
  const now = performance.now(), passed = Math.min(1, (now - lastTick) / 1000);
  lastTick = now;
  if (paused || !rotating() || !tiles.length) return;
  if (!focused) { // begin once everything has found its place
    if (tiles.every((t) => t.aspect || t.converting)) nextTurn();
    return;
  }
  held += passed;
  if (held >= focusSeconds && (focusMode === 'timed' || focused.video.isStill)) nextTurn();
}, 100);

function setFocusMode(mode) { // which also selects Focus itself
  const wasRotating = rotating();
  focusMode = mode;
  localStorage.setItem('focus', mode);
  if (view !== 'focus') return setView('focus');
  beginFocus(wasRotating);
  sync();
  sayFocus();
}
function beginFocus(wasRotating) {
  hushed = false;
  seen.clear();
  if (rotating()) { if (focused) loopAgain(focused); nextTurn(); }
  else if (wasRotating) setFocus(null);
  else if (live && tiles.length > 1) setFocus(live); // hearing one and having it larger go together
}
function sayFocus() { say(focusMode === 'timed' ? `Timed Focus: ${focusSeconds} seconds each` : FOCUS[focusMode], 2200); }
function setFocusSeconds(n) {
  n = Math.round(Number(n));
  if (!(n >= 1)) return sync();
  focusSeconds = Math.min(3600, n);
  localStorage.setItem('focusSeconds', focusSeconds);
  setFocusMode('timed');
}

// A click waits a moment to see whether it's half of a double-click: the
// second half could otherwise land on whatever has just moved under the pointer.
let clickTimer = 0;
function clicked(t, e) {
  if (dismissed) return; // that click was to close the right-click menu
  if (view !== 'focus' || tiles.length === 1) return toggleSound(t); // twice in a double-click, which cancels out
  if (e.detail > 1) return;
  clearTimeout(clickTimer);
  clickTimer = setTimeout(() => {
    if (!tiles.includes(t)) return;
    if (focused !== t) { hushed = false; setFocus(t); }
    else if (rotating()) hush();
    else setFocus(null);
  }, 220);
}
function hush() {
  hushed = !hushed;
  if (hushed) setLive(null); else if (focused && canSound(focused)) { setLive(focused); checkSound(focused); }
  say(hushed ? 'Muted' : 'Sound on');
}

function togglePause() {
  paused = !paused;
  for (const t of tiles) paused ? t.video.pause() : t.video.play().catch(() => {});
  sync(); // which sees to the background
}

function setView(next) {
  if (next === view) return;
  const before = view, heard = live;
  view = next;
  localStorage.setItem('wallType', view);
  if (before === 'focus') { // all alike again, but still hearing the same one
    hushed = false;
    setFocus(null);
    if (heard) setLive(heard);
  } else if (view === 'focus') beginFocus(false);
  sync();
  relayout(true);
  if (view === 'focus') sayFocus(); else say(`${VIEWS[view].name}: ${VIEWS[view].about}`, 2200);
}

function nextView() {
  const all = Object.keys(VIEWS);
  setView(all[(all.indexOf(view) + 1) % all.length]);
}

function changeVolume(by) {
  volume = Math.min(1, Math.max(0, Math.round((volume + by) * 20) / 20));
  localStorage.setItem('volume', volume);
  for (const t of tiles) t.video.volume = volume * t.gain;
  say(live ? `Volume ${Math.round(volume * 100)}%` : `Volume ${Math.round(volume * 100)}%${focused || rotating() ? '' : '. Click a video to hear it.'}`);
}

const toggleFullscreen = () => window.app.setFullscreen(!fullscreen);
let picking = false;      // a file dialog is open, so the pointer only seems idle
async function pick(kind) {
  picking = true;
  try { return await window.app.browse(kind); } finally { picking = false; wake(); }
}
const browse = async () => add(await pick());

// ---------- right-click menu ----------

const tileMenu = $('#tile-menu');
let menuFor = null, dismissed = false;
function openTileMenu(t, { clientX: x, clientY: y }) {
  openMenu(null);
  menuFor = t;
  tileMenu.hidden = false;
  const { width, height } = tileMenu.getBoundingClientRect();
  Object.assign(tileMenu.style, { left: Math.max(4, Math.min(x, innerWidth - width - 4)) + 'px', top: Math.max(4, Math.min(y, innerHeight - height - 4)) + 'px' });
  wake();
}
function closeTileMenu() { tileMenu.hidden = true; menuFor = null; }
tileMenu.addEventListener('click', (e) => {
  const t = menuFor, act = e.target.closest('button')?.dataset.act;
  if (!act) return;
  closeTileMenu();
  if (!tiles.includes(t)) return;
  if (act === 'replace') replace(t); else takeOff(t);
});
addEventListener('contextmenu', (e) => e.preventDefault());
addEventListener('pointerdown', (e) => {
  dismissed = !tileMenu.hidden && !e.target.closest('#tile-menu');
  if (dismissed) closeTileMenu();
}, true);

async function replace(t) {
  const [file] = await pick('one');
  if (!file || !tiles.includes(t)) return;
  const item = replacement(t, file); // the playlist may want a say
  if (!item) return;
  t.replacing = true; // so its turn doesn't end meanwhile
  stageTile(item, {
    ready: (n) => { replaced(t, item); swapIn(t, n); },
    failed: () => { t.replacing = false; },
  });
}

function sync() {
  body.classList.toggle('has-videos', tiles.length > 0);
  body.classList.toggle('no-videos', !tiles.length);
  const b = (k) => $(`#bar [data-do=${k}]`);
  b('pause').textContent = paused ? 'Play' : 'Pause';
  for (const el of document.querySelectorAll('#wall-menu [data-view]')) {
    el.classList.toggle('on', el.dataset.view === view);
    el.setAttribute('aria-pressed', el.dataset.view === view);
  }
  $('#focus-options').hidden = view !== 'focus';
  for (const el of menu.querySelectorAll('[data-focus]')) { el.classList.toggle('on', el.dataset.focus === focusMode); el.setAttribute('aria-pressed', el.dataset.focus === focusMode); }
  let preset = false;
  for (const el of menu.querySelectorAll('[data-seconds]')) { const on = Number(el.dataset.seconds) === focusSeconds; preset ||= on; el.classList.toggle('on', on); }
  $('#focus-times').hidden = focusMode !== 'timed';
  $('#focus-pictures').hidden = !rotating();
  $('#focus-pictures input').checked = focusPictures;
  custom.classList.toggle('on', !preset);
  if (document.activeElement !== custom) custom.value = preset ? '' : focusSeconds;
  b('fullscreen').textContent = fullscreen ? 'Exit full screen' : 'Full screen';
  window.app.setTitle(tiles.length === 1 ? `${tiles[0].name} - Loopwall` : 'Loopwall');
  window.app.setPlaying(tiles.length > 0 && !paused);
  if (!tiles.length) { paused = false; startSketch(); } else stopSketch();
  syncLook();
  syncPlaylist();
}

// ---------- the hidden interface ----------

const menu = $('#wall-menu'), custom = $('#focus-custom');
const openedMenu = () => document.querySelector('.menu:not([hidden])');
function openMenu(which) { // 'wall', 'look', 'playlist' or nothing
  closeTileMenu();
  for (const m of document.querySelectorAll('.menu')) {
    const on = m.id === which + '-menu';
    m.hidden = !on;
    $(`#bar [data-do=${m.id.replace('-menu', '')}]`).setAttribute('aria-expanded', on);
    if (!on && m.contains(document.activeElement)) document.activeElement.blur();
  }
  if (which) { sync(); wake(); }
}
const toggleMenu = (which) => openMenu(openedMenu()?.id === which + '-menu' ? null : which);

let idleTimer = 0, noteTimer = 0;
let unsaid = null; // something worth knowing that came up while hidden
function wake() {
  if (body.classList.contains('idle')) {
    body.classList.remove('idle');
    if (unsaid) say(...unsaid); else showProgress();
  }
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    // An open menu stays while it's being read, typed in, or picking a color.
    if (document.querySelector('.seek:active, .menu:hover, #tile-menu:hover, .menu input:active, .menu input[type=number]:focus') || picking || pickingColor()) return wake();
    openMenu(null);
    document.activeElement?.blur?.();
    body.classList.add('idle');
    if (quiet()) {
      if (keep && performance.now() < noteUntil) unsaid = [note.textContent, 5000, true];
      noteUntil = 0;
      note.classList.remove('show');
    }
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

// Nothing pops up over the wall while the controls are hidden. (Before anything
// is on it, messages still show: otherwise there'd be only a black screen.)
const quiet = () => body.classList.contains('idle') && tiles.some((t) => t.aspect);
let keep = false;
function say(text, ms = 1500, important = false) {
  if (quiet()) { if (important) unsaid = [text, ms, true]; return; }
  unsaid = null;
  keep = important;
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
  wall: () => toggleMenu('wall'), look: () => toggleMenu('look'), playlist: () => toggleMenu('playlist'),
  add: browse, pause: togglePause, fullscreen: toggleFullscreen,
  help: () => { $('#help').hidden = !$('#help').hidden; }, quit: () => window.app.quit(),
};
$('#bar').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b) actions[b.dataset.do]();
});
menu.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b?.dataset.view) setView(b.dataset.view);
  else if (b?.dataset.focus) setFocusMode(b.dataset.focus);
  else if (b) setFocusSeconds(b.dataset.seconds);
});
custom.addEventListener('keydown', (e) => {
  e.stopPropagation(); // the digits are also shortcuts
  if (e.key === 'Enter') { setFocusSeconds(custom.value); custom.blur(); }
  else if (e.key === 'Escape') openMenu(null);
});
custom.addEventListener('change', () => { if (custom.value) setFocusSeconds(custom.value); });
$('#focus-pictures input').addEventListener('change', (e) => { focusPictures = e.target.checked; localStorage.setItem('focusPictures', focusPictures ? '1' : '0'); });
addEventListener('pointerdown', (e) => { if (openedMenu() && !e.target.closest('#top')) openMenu(null); });
// A mouse click shouldn't leave a button focused, or Space would press it again.
addEventListener('click', (e) => { if (e.detail && !document.activeElement?.matches?.('.menu input[type=number], #look-color')) document.activeElement?.blur?.(); });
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
    case 'm':
      if (!once || !tiles.length) break;
      if (rotating()) hush(); else if (live) setLive(null); else if (focused || target) toggleSound(focused || target);
      break;
    case '1': case '2': case '3': if (once && tiles.length) setFocusMode(Object.keys(FOCUS)[k - 1]); break;
    case 'e': if (once && tiles.length) nextEdges(); break;
    case 'n': if (once && rotating() && tiles.length) nextTurn(); break;
    case 'r': if (once) for (const t of tiles) t.video.currentTime = 0; break;
    case '?': case 'h': case 'F1': if (once) actions.help(); break;
    case 'Escape': if (!tileMenu.hidden) closeTileMenu(); else if (openedMenu()) openMenu(null); else if (!$('#help').hidden) actions.help(); else if (fullscreen) window.app.setFullscreen(false); break;
    case 'Delete': if (once) { if (e.shiftKey) [...tiles].forEach(takeOff); else if (target) takeOff(target); } break;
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
  const videos = await window.app.resolveDropped([...e.dataTransfer.files], mode === 'playlist' ? 2000 : 40);
  if (videos.length) add(videos); else say('Nothing to show in there');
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
addEventListener('DOMContentLoaded', async () => { // once look.js is in too
  const { videos, fullscreen: on } = await window.app.ready();
  fullscreen = on;
  restoreScene();
  await startPlaylist(videos);
  sync();
});
