'use strict';
/*
 * Swapping through more than fits on the wall. One item at a time is the "Next
 * Swap": when its turn is up, another from the list takes its place, and the
 * one that has been on the wall longest becomes the Next Swap.
 */
const MODES = { default: 'Default', playlist: 'Playlist', folder: 'All in folder' };
const START_WITH = 4; // ticked by themselves, so that there's something to see and something to swap in
let mode = 'default';
const saved = (key, usual, least, most) => { const n = Number(localStorage.getItem(key)); return n >= least && n <= most ? n : usual; };
let swapEvery = saved('swapEvery', 30, 1, 86400), folderCount = saved('folderCount', 4, 1, 100);
let letFinish = localStorage.getItem('swapFinish') === '1', normalize = localStorage.getItem('swapNormal') === '1';

let playlist = [];        // files, with: on (ticked), runtime, gone (not found), bad (can't be opened)
let folder = { path: '', files: [] };
let before = null;        // what Default had on the wall
let staged = null;        // the one waiting in the wings: { tile, ready }
let turn = { t: null, held: 0, now: false }; // the Next Swap, and for how long it has been
const lastShown = new Map(); // file -> when, as a count
let shows = 0, picks = 0;

const list = () => (mode === 'playlist' ? playlist : mode === 'folder' ? folder.files : []);
const tileOf = (file) => tiles.find((t) => t.file === file);
const usable = (f) => !f.bad && !f.gone;
const ticked = () => playlist.filter((f) => f.on);
const save = () => localStorage.setItem('playlist', JSON.stringify(playlist.map(({ path, image, size, on, runtime }) => ({ path, image, size, on, runtime }))));

// ---------- what's next ----------

// Whatever has been off the wall longest; those never shown come first, in the
// order of the list. So everything gets its turn before anything comes back.
function nextIn() {
  for (const t of [...tiles].sort((p, q) => p.id - q.id)) lastShown.set(t.file, ++shows);
  const at = (f) => lastShown.get(f) ?? 0;
  const next = list().filter((f) => usable(f) && !tileOf(f)).reduce((p, f) => (p && at(p) <= at(f) ? p : f), undefined);
  if (mode === 'folder' && ++picks >= folder.files.length) readFolder(); // once around: it may have changed
  return next;
}
// Whichever has its turn now, else the one that has been on the wall longest.
function nextOut() {
  if (tiles.includes(turn.t)) return turn.t;
  return [...tiles].sort((a, b) => !a.aspect - !b.aspect || a.id - b.id)[0] ?? null;
}
function stageNext() {
  const file = nextIn();
  if (!file) return;
  const mine = (staged = { ready: false });
  mine.tile = stageTile(file, {
    silent: true,
    ready: () => { mine.ready = true; },
    failed: () => { file.bad = true; if (staged === mine) staged = null; syncPlaylist(); },
  });
}
// One on the wall couldn't be opened: another gets its place.
function fillPlace() {
  const file = nextIn();
  if (!file) return;
  if (staged?.tile.file === file) clearStage();
  put([file]);
}
function clearStage() {
  if (staged) unstage(staged.tile);
  staged = null;
}

// Videos shorter than the timer: normalized, they loop until it's up and then
// finish that loop; else "let videos finish" means they play once.
function due({ t, held, now }) {
  if (t.replacing) return false;
  if (now) return true;
  const d = t.video.isStill ? 0 : t.video.duration;
  if (!(d > 0 && d < Infinity)) return held >= swapEvery;
  const short = d < swapEvery;
  if (short ? !normalize && !letFinish : !letFinish) return held >= swapEvery;
  return held >= (short && !normalize ? d : swapEvery) - 0.3 && d - t.video.currentTime < 0.12;
}

let swapTick = performance.now(), swapShown = 0;
setInterval(() => {
  const now = performance.now(), passed = Math.min(1, (now - swapTick) / 1000);
  swapTick = now;
  if (mode === 'default' || !tiles.length) return;
  if (!tiles.includes(turn.t)) {
    turn = { t: nextOut(), held: 0, now: false };
    if (!turn.t) return;
  } else if (!paused) turn.held += passed;
  if (!staged) stageNext();
  if (!staged) turn.held = 0; // nothing to swap it for
  else if (!paused && staged.ready && due(turn)) {
    const { tile } = staged, old = turn.t;
    staged = null;
    swapIn(old, tile);
  }
  if (now - swapShown > 200) { swapShown = now; showTurn(); }
}, 40);

// ---------- the wall ----------

// Makes the wall show these, leaving alone what is already up.
function showWall(files) {
  const spare = [...tiles], missing = [];
  for (const f of files) {
    const i = spare.findIndex((t) => t.file.path === f.path);
    if (i < 0) missing.push(f); else spare.splice(i, 1)[0].file = f;
  }
  put(missing);
  spare.forEach(remove);
}
async function readFolder() {
  const { folder: path, files } = await window.app.folder();
  const known = new Map(folder.files.map((f) => [f.path, f]));
  picks = 0;
  folder = { path, files: files.map((f) => known.get(f.path) ?? f) };
  syncPlaylist();
}

async function setMode(next) {
  if (next === mode && tiles.length) return;
  if (next === 'folder') {
    await readFolder();
    if (!folder.files.length) return say(`No videos or pictures in ${folder.path}`, 5000, true);
  }
  if (mode === 'default' && next !== mode) before = tiles.map((t) => t.file);
  clearStage();
  turn = { t: null, held: 0, now: false };
  lastShown.clear();
  mode = next;
  localStorage.setItem('playlistMode', mode);
  if (mode === 'default') { if (before?.length) showWall(before); }
  else if (mode === 'folder') showWall(folder.files.filter(usable).slice(0, folderCount));
  else if (playlist.length) showWall(ticked().filter(usable));
  else { // begin with what's there
    for (const t of tiles) if (!playlist.some((f) => f.path === t.file.path)) playlist.push(Object.assign(t.file, { on: true }));
    save();
    learnRuntimes();
  }
  sync();
}

async function startPlaylist(files) { // files: given to the program as it started
  const last = localStorage.getItem('playlistMode');
  if (MODES[last]) mode = last;
  try { playlist = JSON.parse(localStorage.getItem('playlist')) || []; } catch { /* unreadable: start anew */ }
  if (playlist.length) {
    const there = new Map((await window.app.check(playlist.map((f) => f.path))).map((f) => [f.path, f]));
    playlist = playlist.map((f) => ({ ...window.app.known(f.path, f.image || ''), ...f, ...there.get(f.path), gone: !there.has(f.path) }));
  }
  if (mode === 'folder') { await readFolder(); put([...files, ...folder.files.slice(0, Math.max(0, folderCount - files.length))]); }
  else {
    if (mode === 'playlist') { put(ticked().filter(usable)); learnRuntimes(); }
    add(files);
  }
}

// ---------- changes by the person ----------

// direct: dropped on the wall or opened, rather than added to the list.
function addToPlaylist(files, direct) {
  const show = [], few = direct && files.length <= START_WITH;
  for (const f of files) {
    let item = playlist.find((q) => q.path === f.path);
    if (!item) playlist.push((item = Object.assign(f, { on: false })));
    else if (!few) continue;
    if (!item.on && (few || ticked().length < START_WITH)) { item.on = true; if (!tileOf(item)) show.push(item); }
  }
  save();
  if (show.some((f) => f === staged?.tile.file)) clearStage();
  put(show);
  sync();
  learnRuntimes();
}
function tick(file, on) {
  file.on = on;
  save();
  if (on) {
    if (staged?.tile.file === file) clearStage();
    const bring = tileOf(file) || !usable(file) ? nextIn() : file;
    if (bring) { if (staged?.tile.file === bring) clearStage(); put([bring]); }
  } else {
    const t = tileOf(file) ?? (tiles.length > ticked().length ? nextOut() : null);
    if (t) remove(t);
  }
  sync();
}
function removeFromPlaylist(file) {
  playlist.splice(playlist.indexOf(file), 1);
  save();
  if (staged?.tile.file === file) clearStage();
  const t = tileOf(file);
  if (t) { if (file.on || !(staged || nextIn())) remove(t); else turn = { t, held: 0, now: true }; } // its place on the wall stays
  sync();
}
// Off the wall. It stays in the playlist, but won't be there at the start.
function takeOff(t) {
  if (mode === 'playlist' && t.file.on) { t.file.on = false; save(); }
  remove(t);
}
function replacement(t, file) { // what to put there instead, or nothing
  if (mode !== 'playlist') return file;
  const item = playlist.find((f) => f.path === file.path);
  if (item && tileOf(item)) return void say(`${item.name} is already on the wall`, 2500);
  if (item && staged?.tile.file === item) clearStage();
  return item ?? file;
}
function replaced(t, file) { // the old one stays in the list and hands over its tick
  t.replacing = false;
  if (mode !== 'playlist') return;
  if (!playlist.includes(file)) playlist.splice(playlist.indexOf(t.file) + 1, 0, Object.assign(file, { on: false }));
  if (t.file.on) { t.file.on = false; file.on = true; }
  save();
  learnRuntimes();
}
function setFolderCount(n) {
  n = Math.round(Number(n));
  if (!(n >= 1)) return sync();
  folderCount = Math.min(100, n);
  localStorage.setItem('folderCount', folderCount);
  clearStage();
  while (tiles.length > folderCount) remove(nextOut());
  for (let f; tiles.length < folderCount && (f = nextIn());) put([f]);
  sync();
}

// ---------- the menu ----------

const listBox = $('#list'), every = $('#swap-every'), countBox = $('#swap-count');
const rows = new Map(); // file -> its row
const units = (n) => { let u = 0; while (n >= 1000 && u < 4) { n /= 1024; u++; } return `${u && n < 10 ? n.toFixed(1) : Math.round(n)} ${['B', 'KB', 'MB', 'GB', 'TB'][u]}`; };

let learning = false;
async function learnRuntimes() {
  if (learning) return;
  learning = true;
  for (let f; (f = playlist.find((q) => !q.image && usable(q) && q.runtime === undefined));) {
    f.runtime = await window.app.runtime(f.url);
    paintRow(f);
  }
  learning = false;
  save();
}
function makeRow(f) {
  const row = document.createElement('div');
  row.innerHTML = `<input type="checkbox"><span class="what"><span class="title"></span><span class="path"></span></span><span class="type"></span><span class="num time"></span><span class="num size"></span><button class="drop"><svg viewBox="0 0 24 24"><path d="m6.5 6.5 11 11M17.5 6.5l-11 11"/></svg></button>`;
  const [box, what] = row.children, drop = row.lastChild;
  row.querySelector('.title').textContent = f.name;
  row.querySelector('.path').textContent = f.path.slice(0, -f.name.length - 1);
  what.title = f.path;
  row.querySelector('.type').textContent = /\.([^.]{1,8})$/.exec(f.name)?.[1].toUpperCase() ?? '';
  row.querySelector('.size').textContent = f.size ? units(f.size) : '–';
  box.setAttribute('aria-label', `Start with ${f.name}`);
  drop.setAttribute('aria-label', drop.title = 'Remove from the playlist');
  drop.setAttribute('aria-label', `Remove ${f.name} from the playlist`);
  box.addEventListener('change', () => tick(f, box.checked));
  drop.addEventListener('click', () => removeFromPlaylist(f));
  return row;
}
function paintRow(f) {
  const row = rows.get(f), t = tileOf(f);
  if (!row) return;
  row.firstChild.checked = f.on;
  row.className = f.gone ? 'gone' : f.bad ? 'bad' : t ? (t === turn.t && staged ? 'up next' : 'up') : '';
  const d = f.runtime || (f.image && t?.video.duration) || 0; // animated pictures tell once they're up
  if (d && f.image) f.runtime = d;
  row.querySelector('.time').textContent = d ? clock(Math.max(1, Math.round(d))) : f.runtime === undefined && !f.image && usable(f) ? '…' : '–';
}
function showTurn() {
  if ($('#playlist-menu').hidden) return;
  for (const f of rows.keys()) paintRow(f);
  const line = $('#swap-next'), { t, held } = turn;
  if (mode === 'default') return;
  const n = list().filter(usable).length;
  if (!t || !tiles.includes(t)) return void (line.textContent = mode === 'playlist' ? (n ? 'Tick at least one to start with.' : 'Add some media to begin.') : '');
  if (!staged) return void (line.textContent = mode === 'playlist' ? "Everything is on the wall, so there's nothing to swap in. Add more, or untick some." : `All ${n} in the folder are on the wall, so there's nothing to swap in.`);
  const d = t.video.isStill ? 0 : t.video.duration || 0, left = Math.ceil(swapEvery - held), once = letFinish && !normalize && d && d < swapEvery;
  const when = once || left <= 0 ? (!staged.ready ? `once ${staged.tile.name} is ready` : 'when it finishes') : `in ${clock(left)}`;
  const name = document.createElement('b');
  name.textContent = 'Next Swap';
  line.replaceChildren(name, `: ${t.name}, ${when}`);
}
function syncPlaylist() {
  const b = $('#bar [data-do=playlist]');
  b.classList.toggle('on', mode !== 'default');
  for (const el of document.querySelectorAll('#playlist-menu [data-mode]')) { el.classList.toggle('on', el.dataset.mode === mode); el.setAttribute('aria-pressed', el.dataset.mode === mode); }
  const nothing = mode === 'folder' && !folder.files.length;
  $('#browse strong').textContent = nothing ? 'Nothing to play in this folder' : 'Drop videos and pictures here';
  $('#browse span').textContent = nothing ? folder.path : 'or click to choose them';
  if ($('#playlist-menu').hidden) return;
  $('#swap').hidden = mode === 'default';
  $('#swap-count-row').hidden = mode !== 'folder';
  $('#swap-of').textContent = `of ${folder.files.length}`;
  $('#swap-of').title = folder.path;
  $('#list-box').hidden = mode !== 'playlist';
  if (document.activeElement !== every) every.value = swapEvery;
  if (document.activeElement !== countBox) countBox.value = folderCount;
  $('#swap-finish').checked = letFinish;
  $('#swap-normal').checked = normalize;
  for (const f of rows.keys()) if (!playlist.includes(f)) { rows.get(f).remove(); rows.delete(f); }
  playlist.forEach((f, i) => {
    if (!rows.has(f)) rows.set(f, makeRow(f));
    if (listBox.children[i] !== rows.get(f)) listBox.insertBefore(rows.get(f), listBox.children[i] ?? null);
  });
  $('#list-head').hidden = !playlist.length;
  $('#list-sum').textContent = playlist.length ? `${playlist.length} in the list, ${ticked().length} at the start` : '';
  showTurn();
}

$('#playlist-menu').addEventListener('click', (e) => { const b = e.target.closest('[data-mode]'); if (b) setMode(b.dataset.mode); });
$('#list-add').addEventListener('click', async () => { const files = await pick(); if (files.length) addToPlaylist(files, false); });
$('#swap-finish').addEventListener('change', (e) => { letFinish = e.target.checked; localStorage.setItem('swapFinish', letFinish ? '1' : '0'); showTurn(); });
$('#swap-normal').addEventListener('change', (e) => { normalize = e.target.checked; localStorage.setItem('swapNormal', normalize ? '1' : '0'); showTurn(); });
every.addEventListener('change', () => {
  const n = Math.round(Number(every.value));
  if (n >= 1) { swapEvery = Math.min(86400, n); localStorage.setItem('swapEvery', swapEvery); }
  every.value = swapEvery;
  showTurn();
});
countBox.addEventListener('change', () => { setFolderCount(countBox.value); countBox.value = folderCount; });
for (const box of [every, countBox]) box.addEventListener('keydown', (e) => {
  e.stopPropagation(); // the digits are also shortcuts
  if (e.key === 'Enter') box.blur(); else if (e.key === 'Escape') { box.blur(); openMenu(null); }
});
