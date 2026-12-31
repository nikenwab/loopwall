'use strict';
// How the wall looks: what's behind it, and how neighbours' edges meet.

// ---------- background ----------

const layer = $('#backdrop'), color = $('#look-color');
let look = { kind: 'color', color: '#000000', path: '', image: '', blur: false, blurBy: 20, glowBy: 40 }; // kind: color, image, video or dynamic
try { look = { ...look, ...JSON.parse(localStorage.getItem('background')) }; } catch { /* unreadable: start plain */ }
const saveLook = () => localStorage.setItem('background', JSON.stringify(look));
let scene = null;         // the picture or video behind the wall; the same kind of object as a tile
let restoring = false;    // it comes from last time, so if it's gone, say nothing

function setScene(file) {
  if (scene) { release(scene); layer.replaceChildren(); }
  layer.classList.remove('ready');
  scene = null;
  if (!file) return;
  scene = { id: nextId++, url: file.url, name: file.name, el: layer, video: null, aspect: 0 };
  start(scene, file.image);
}
function sceneReady() {
  layer.classList.add('ready');
  syncLook();
}
function sceneFailed() {
  const { name } = scene;
  setScene(null);
  look.kind = 'color';
  if (!restoring) { saveLook(); say(`Can't open ${name} as the background.`, 5000, true); }
  sync();
}
function restoreScene() {
  if (!/image|video/.test(look.kind) || !look.path) return;
  restoring = true;
  setScene(window.app.known(look.path, look.image));
}

async function chooseBackground(kind) {
  if (kind === 'color') {
    look.kind = 'color';
    saveLook();
    setScene(null);
    sync();
    colorTouched = performance.now();
    color.focus();
    try { color.showPicker(); } catch { /* the swatch can still be clicked */ }
    return;
  }
  if (kind === 'dynamic') {
    look.kind = 'dynamic';
    saveLook();
    setScene(null);
    return sync();
  }
  const [file] = await pick(kind === 'image' ? 'picture' : 'video');
  if (!file) return; // changed their mind: leave it as it was
  restoring = false;
  look = { ...look, kind: file.image ? 'image' : 'video', path: file.path, image: file.image || '' };
  saveLook();
  setScene(file);
  sync();
}

// The color picker is a window of its own, so the pointer seems idle meanwhile.
let colorTouched = 0;
const pickingColor = () => document.activeElement === color && performance.now() - colorTouched < 20000;
color.addEventListener('click', () => { colorTouched = performance.now(); });
color.addEventListener('input', () => { colorTouched = performance.now(); look.color = color.value; syncLook(); });
color.addEventListener('change', () => { saveLook(); color.blur(); wake(); });
color.addEventListener('keydown', (e) => e.stopPropagation());

// ---------- edges ----------

const EDGES = { none: 'Edges: as they are', blur: 'Edges: blurred', rounded: 'Edges: rounded', both: 'Edges: blurred and rounded' };
const older = localStorage.getItem('edges'); // up to 2.5 it was one or the other
const edges = {};
for (const k of ['blur', 'rounded']) edges[k] = (localStorage.getItem('edge-' + k) ?? (older === k ? '1' : '0')) === '1';
const AMOUNT = { // of blur, 30 being slight; of rounding, in pixels
  blur: { least: 5, most: 100, usual: 30 }, rounded: { least: 2, most: 120, usual: 16 },
};
const amount = {};
for (const [k, a] of Object.entries(AMOUNT)) {
  const n = Number(localStorage.getItem('edges-' + k));
  amount[k] = n >= a.least && n <= a.most ? n : a.usual;
}

function setEdges(next) { // { blur, rounded }, or one of them
  Object.assign(edges, next);
  for (const k in edges) localStorage.setItem('edge-' + k, edges[k] ? '1' : '0');
  sync();
  relayout(false);
  say(EDGES[edges.blur ? (edges.rounded ? 'both' : 'blur') : edges.rounded ? 'rounded' : 'none']);
}
// None, Blur, Rounded, both, and around again.
function nextEdges() {
  const n = (edges.blur + 2 * edges.rounded + 1) % 4;
  setEdges({ blur: !!(n & 1), rounded: !!(n & 2) });
}

// ---------- following the wall ----------

// Where everything is at this moment, also halfway through a move.
let wall = [], wallVersion = 0;
let movingUntil = 0, following = 0;
function followWall(ms) {
  movingUntil = Math.max(movingUntil, performance.now() + ms); // a move already under way goes on
  cancelAnimationFrame(following);
  lookAtWall();
}
function lookAtWall() {
  following = 0;
  wall = tiles.filter((t) => t.aspect && !t.el.classList.contains('waiting')).map((t) => {
    const { x, y, width: w, height: h } = t.el.getBoundingClientRect();
    return { t, x, y, w, h, z: t === focused ? Infinity : t.id, r: edges.rounded ? Math.min(amount.rounded, w / 2, h / 2) : 0 }; // z: what's painted over what; r: rounding
  });
  wallVersion++;
  placeRings();
  if (performance.now() < movingUntil) following = requestAnimationFrame(lookAtWall);
}

// Blurred edges are rings: each tile has one lying right on top of it, reaching a
// little to both sides of its edge, that blurs what's beneath and fades out. Being
// between its own tile and the next, it blurs what the tile lies on but never
// what lies on the tile. In a move the rings are fitted anew for every frame.
const HAIRLINE = 12;      // neighbours this close count as touching
function placeRings() {
  const k = amount.blur / AMOUNT.blur.usual, used = new Set();
  if (edges.blur) for (const b of wall) {
    // How far it reaches goes by the smaller of the tile and those it touches.
    let least = Math.min(b.w, b.h);
    for (const o of wall) if (o.x < b.x + b.w + HAIRLINE && b.x < o.x + o.w + HAIRLINE && o.y < b.y + b.h + HAIRLINE && b.y < o.y + o.h + HAIRLINE) least = Math.min(least, o.w, o.h);
    const reach = Math.max(4, Math.min(26 * k, Math.max(7, least * 0.07 * k), least * 0.4)), { t } = b;
    const s = (t.ring ??= Object.assign(document.createElement('div'), { className: 'ring' })), moving = performance.now() < movingUntil;
    s.reach = !s.reach || !moving ? reach : s.reach + (reach - s.reach) * 0.25; // changes gently on the way
    const half = Math.round(s.reach);
    used.add(s);
    if (s.previousSibling !== t.el) t.el.after(s);
    s.classList.toggle('front', t === focused);
    Object.assign(s.style, { left: b.x - half + 'px', top: b.y - half + 'px', width: b.w + 2 * half + 'px', height: b.h + 2 * half + 'px' });
    // Square ones stay sharp along the edge of the screen itself.
    const sides = b.r ? [1, 1, 1, 1] : [b.y > 1, b.y + b.h < innerHeight - 1, b.x > 1, b.x + b.w < innerWidth - 1].map(Number);
    const kind = [half, Math.round(b.r), ...sides].join();
    if (s.kind === kind) continue;
    s.kind = kind;
    s.style.backdropFilter = `blur(${(half * 0.35).toFixed(1)}px)`;
    s.style.mask = ringMask(half, Math.round(b.r), sides);
  }
  for (const s of stage.querySelectorAll('.ring')) if (!used.has(s)) s.remove();
}
function ringMask(half, r, [top, bottom, left, right]) {
  const c = half + r, band = 'transparent, #000 35%, #000 65%, transparent', rest = `calc(100% - ${2 * c}px)`;
  const curve = (at, place) => `radial-gradient(circle at ${at}, transparent ${r - half}px, #000 ${r - half * 0.3}px, #000 ${r + half * 0.3}px, transparent ${c}px) ${place} / ${c}px ${c}px no-repeat`;
  return [
    curve('100% 100%', '0 0'), curve('0 100%', '100% 0'), curve('100% 0', '0 100%'), curve('0 0', '100% 100%'),
    top && `linear-gradient(to bottom, ${band}) ${c}px 0 / ${rest} ${2 * half}px no-repeat`,
    bottom && `linear-gradient(to bottom, ${band}) ${c}px 100% / ${rest} ${2 * half}px no-repeat`,
    left && `linear-gradient(to right, ${band}) 0 ${c}px / ${2 * half}px ${rest} no-repeat`,
    right && `linear-gradient(to right, ${band}) 100% ${c}px / ${2 * half}px ${rest} no-repeat`,
  ].filter(Boolean).join(', ');
}

// ---------- Dynamic Blur: the wall's own media, larger and blurred, behind it ----------

// The space around the wall is shared out: every spot belongs to whichever item
// is nearest. Each item is then drawn behind itself, enlarged from its middle
// until it fills its share. Drawn and blurred small and only then enlarged, which
// looks the same and spares the graphics chip nearly all of the work.
const draft = document.createElement('canvas');
let glow = null, glowFrame = 0, glowAt = 0, glowSeen = '', shares = [];
function runGlow() {
  const on = look.kind === 'dynamic' && tiles.length > 0;
  if (!on) {
    cancelAnimationFrame(glowFrame);
    glowFrame = 0;
    if (glow) { glow.remove(); glow = null; layer.classList.remove('ready'); }
    return;
  }
  if (!glow) {
    glow = document.createElement('canvas');
    glow.className = 'glow';
    glow.pen = glow.getContext('2d', { alpha: false });
    draft.pen ??= draft.getContext('2d', { alpha: false });
    glowSeen = '';
    layer.replaceChildren(glow);
  }
  glowFrame ||= requestAnimationFrame(paintGlow);
}
function shareOut(m, s) {
  const G = 24, cols = Math.ceil((innerWidth + 2 * m) / G), rows = Math.ceil((innerHeight + 2 * m) / G);
  shares = wall.map((b) => ({ b, path: new Path2D(), left: b.x, top: b.y, right: b.x + b.w, bottom: b.y + b.h }));
  if (!shares.length) return;
  for (let r = 0; r < rows; r++) {
    const y = r * G - m, cy = y + G / 2;
    let run = null, from = 0;
    for (let c = 0; c <= cols; c++) {
      let best = null, least = Infinity;
      if (c < cols) {
        const cx = c * G - m + G / 2;
        for (const q of shares) {
          const { b } = q, dx = Math.max(b.x - cx, 0, cx - b.x - b.w), dy = Math.max(b.y - cy, 0, cy - b.y - b.h), d = dx * dx + dy * dy;
          if (d < least || (d === least && b.z > best.b.z)) { least = d; best = q; }
        }
      }
      if (best === run) continue;
      if (run) {
        const x = from * G - m, x2 = c * G - m;
        run.path.rect((x + m) / s, (y + m) / s, (x2 - x) / s + 1, G / s + 1);
        run.left = Math.min(run.left, x); run.right = Math.max(run.right, x2); run.top = Math.min(run.top, y); run.bottom = Math.max(run.bottom, y + G);
      }
      run = best; from = c;
    }
  }
}
function paintGlow(now) {
  glowFrame = requestAnimationFrame(paintGlow);
  if (now - glowAt < (tiles.length > 9 ? 60 : 30) || !wall.length) return;
  const moving = now < movingUntil;
  // Nothing to see behind a full wall; nothing new behind one that stands still.
  if (!moving && glowSeen && !edges.rounded && wall.reduce((n, b) => n + b.w * b.h, 0) > innerWidth * innerHeight * 0.999) return;
  if (!moving && now - glowMoved > 1500 && (paused || tiles.every((t) => t.video.isStill))) return;
  glowAt = now;
  const m = Math.ceil(look.glowBy * 2.5), s = Math.max(2, look.glowBy / 5);
  const w = Math.ceil((innerWidth + 2 * m) / s), h = Math.ceil((innerHeight + 2 * m) / s), { pen } = draft;
  const first = glow.width !== w || glow.height !== h || !glowSeen;
  if (first) { glow.width = draft.width = w; glow.height = draft.height = h; }
  const what = [w, h, wallVersion].join();
  if (what !== glowSeen) { glowSeen = what; glowMoved = now; shareOut(m, s); }
  pen.globalAlpha = first ? 1 : 0.35; // eases in whatever changes
  pen.fillStyle = look.color;
  pen.fillRect(0, 0, w, h);
  for (const { b, path, left, top, right, bottom } of shares) {
    const { videoWidth: vw, videoHeight: vh } = b.t.video, x = b.x + b.w / 2, y = b.y + b.h / 2;
    if (!vw) continue;
    const by = Math.max(b.w / vw, b.h / vh) * Math.max((x - left) / b.w, (right - x) / b.w, (y - top) / b.h, (bottom - y) / b.h) * 2;
    pen.save();
    pen.clip(path);
    try { pen.drawImage(b.t.video, (x + m - (vw * by) / 2) / s, (y + m - (vh * by) / 2) / s, (vw * by) / s, (vh * by) / s); } catch { /* not ready yet */ }
    pen.restore();
  }
  glow.pen.filter = `blur(${look.glowBy / s}px)`;
  glow.pen.drawImage(draft, 0, 0);
  layer.classList.add('ready');
}
let glowMoved = 0;

// ---------- both ----------

function syncLook() {
  layer.style.backgroundColor = look.color;
  color.value = look.color;
  stage.classList.toggle('rounded', edges.rounded);
  stage.style.setProperty('--round', amount.rounded + 'px');
  const file = $('#look-file'), dynamic = look.kind === 'dynamic', media = !dynamic && look.kind !== 'color';
  layer.style.setProperty('--blur', (dynamic ? look.glowBy : media && look.blur ? look.blurBy : 0) + 'px');
  runGlow();
  if (scene?.video) { if (tiles.length && !paused) scene.video.play().catch(() => {}); else scene.video.pause(); }
  for (const el of $('#look-menu').querySelectorAll('button')) {
    const on = el.dataset.background ? el.dataset.background === look.kind : el.dataset.move === moveSpeed;
    el.classList.toggle('on', on);
    el.setAttribute('aria-pressed', on);
  }
  $('#look-color-row').hidden = look.kind !== 'color';
  file.hidden = !media;
  file.textContent = scene ? scene.name : '';
  $('#look-blur-row').hidden = !media;
  $('#look-glow-row').hidden = !dynamic;
  $('#look-glow-by').value = look.glowBy;
  $('#look-blur').checked = look.blur;
  $('#look-blur-by').value = look.blurBy;
  $('#look-blur-by').disabled = !look.blur;
  for (const k in edges) {
    $(`[data-edge=${k}]`).checked = edges[k];
    $(`#edge-${k}-row`).hidden = !edges[k];
    $(`#edge-${k}-by`).value = amount[k];
  }
}
$('#look-blur').addEventListener('change', (e) => { look.blur = e.target.checked; saveLook(); syncLook(); });
$('#look-blur-by').addEventListener('input', (e) => { look.blurBy = Number(e.target.value); syncLook(); });
$('#look-blur-by').addEventListener('change', saveLook);
$('#look-glow-by').addEventListener('input', (e) => { look.glowBy = Number(e.target.value); syncLook(); });
$('#look-glow-by').addEventListener('change', saveLook);
for (const k in edges) {
  const by = $(`#edge-${k}-by`);
  Object.assign(by, { min: AMOUNT[k].least, max: AMOUNT[k].most });
  $(`[data-edge=${k}]`).addEventListener('change', (e) => setEdges({ [k]: e.target.checked }));
  by.addEventListener('input', () => { amount[k] = Number(by.value); syncLook(); followWall(0); }); // at once, to follow the slider
  by.addEventListener('change', () => localStorage.setItem('edges-' + k, amount[k]));
}
for (const s of document.querySelectorAll('.menu input[type=range]')) s.addEventListener('keydown', (e) => { if (/^Arrow|Home|End|Page/.test(e.key)) e.stopPropagation(); });
$('#look-menu').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b?.dataset.background) chooseBackground(b.dataset.background);
  else if (b) { moveSpeed = b.dataset.move; localStorage.setItem('moveSpeed', moveSpeed); sync(); }
});
