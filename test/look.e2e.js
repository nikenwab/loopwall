// node test/look.e2e.js <samples> <screenshots> <converter> <pictures> <old formats>
const assert = require('node:assert'), path = require('node:path'), fs = require('node:fs'), os = require('node:os');
const { launch, sleep, state } = require('./harness.js');
const [vids, shots, converter, pics, formats] = process.argv.slice(2);
const v = (...n) => n.map((x) => path.join(vids, x));
const idle = (w) => w.evaluate(() => document.body.classList.contains('idle'));
const popup = (w) => w.evaluate(() => { const n = document.querySelector('#note'); return n.classList.contains('show') ? n.textContent : null; });
const nudge = async (w) => { await w.mouse.move(900 + Math.random() * 90, 700); await w.mouse.move(910 + Math.random() * 90, 710); };
const menu = async (w, which) => { await nudge(w); if (!(await w.isVisible(`#${which}-menu`))) await w.click(`#bar [data-do=${which}]`); await sleep(100); };
const back = (w) => w.evaluate(() => { const l = document.querySelector('#backdrop'), m = l.firstElementChild; return { color: getComputedStyle(l).backgroundColor, kind: m?.tagName ?? null, ready: l.classList.contains('ready'), at: m?.currentTime, paused: m?.paused, muted: m?.muted, w: m?.getBoundingClientRect().width, how: scene?.how }; });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'lwlook-'));
(async () => {
  let a = await launch(v('wide1.mp4', 'tall1.mp4', 'silent.mp4', 'square.mp4'), { converter, profile }), { w } = a; await sleep(4300);
  assert.ok(await idle(w));

  // no popups while hidden, whatever happens; what matters waits for the pointer
  for (const k of ['c', 'c', 'c', 'c', 'e', 'e', 'e', 'e', '1', 'm', 'ArrowDown', 'ArrowUp']) { await w.keyboard.press(k); await sleep(60); assert.equal(await popup(w), null, k); }
  await a.addFromOutside(v('broken.mp4')); await sleep(1500); assert.equal(await popup(w), null, 'failure held back');
  await nudge(w); await sleep(100); assert.match(await popup(w), /Can't open broken\.mp4/, 'and told on the next movement');
  await sleep(2200); assert.ok(await idle(w)); assert.equal(await popup(w), null, 'gone along with the controls');
  // focusing a silent video says nothing; its speaker button does
  await w.evaluate(() => setFocus(tiles.find((t) => t.name === 'silent.mp4'))); await nudge(w);
  for (let i = 0; i < 15; i++) { await sleep(150); assert.doesNotMatch((await popup(w)) ?? '', /sound/); }
  await w.evaluate(() => { setLive(null); wake(); toggleSound(focused); }); await sleep(700); assert.equal(await popup(w), 'This video has no sound'); await w.evaluate(() => setFocus(null)); await sleep(500);

  // rearrange speed, for a move caused by focus
  const moving = async () => { // ms until the focused tile stops changing size
    await w.evaluate(() => setFocus(null)); await sleep(1900);
    return w.evaluate(() => new Promise((done) => { const t = tiles.find((q) => q.name === 'tall1.mp4'), t0 = performance.now(); let last = -1, since = t0; setFocus(t); (function look() { const r = t.el.getBoundingClientRect(), s = Math.round(r.x + r.width * 7), now = performance.now(); if (s !== last) { last = s; since = now; } if (now - since > 500) done(since - t0); else requestAnimationFrame(look); })(); }));
  };
  const took = {};
  for (const s of ['slow', 'medium', 'fast']) { await menu(w, 'look'); await w.click(`[data-move=${s}]`); assert.equal(await w.evaluate(() => moveSpeed), s); took[s] = Math.round(await moving()); }
  console.log('move takes', took); assert.ok(took.slow > 2 * took.medium && took.medium > 1.7 * took.fast);
  await w.evaluate(() => setFocus(null)); await sleep(600);

  // solid color
  assert.equal((await back(w)).color, 'rgb(0, 0, 0)'); await menu(w, 'wall'); await w.screenshot({ path: path.join(shots, 'wall-menu.png') }); await menu(w, 'look'); assert.ok(!(await w.isVisible('#wall-menu')) && !(await w.isVisible('#look-blur-row')) && !(await w.isVisible('#edge-blur-row')) && !(await w.isVisible('#edge-rounded-row')), 'only what applies'); await w.click('[data-background=color]'); await sleep(300);
  await w.evaluate(() => { const c = document.querySelector('#look-color'); c.value = '#204060'; c.dispatchEvent(new Event('input')); }); assert.equal((await back(w)).color, 'rgb(32, 64, 96)', 'follows the picker live');
  await w.mouse.move(960, 1000); await sleep(2500); assert.ok(await w.isVisible('#look-menu'), 'menu waits while picking'); await w.evaluate(() => document.querySelector('#look-color').dispatchEvent(new Event('change')));
  await w.screenshot({ path: path.join(shots, 'look-color.png') });
  // image: a cancelled choice changes nothing, then a normal one, then one needing conversion
  await menu(w, 'look'); await w.click('[data-background=image]'); await sleep(200); assert.equal(await w.evaluate(() => look.kind), 'color'); assert.deepEqual(a.asked, ['picture']);
  a.next.push(path.join(pics, 'scene.png')); await menu(w, 'look'); await w.click('[data-background=image]'); await sleep(900); let b = await back(w); assert.ok(b.kind === 'IMG' && b.ready && b.w === await w.evaluate(() => innerWidth));
  a.next.push(path.join(pics, 'phone.heic')); await menu(w, 'look'); await w.click('[data-background=image]'); await sleep(1500); b = await back(w); assert.ok(b.kind === 'IMG' && b.ready && b.how === 'picture', JSON.stringify(b));
  // video: silent, looping, pauses with the rest; an old format is converted
  a.next.push(...v('wide2.mp4')); await menu(w, 'look'); await w.click('[data-background=video]'); await sleep(1200); b = await back(w); assert.ok(b.kind === 'VIDEO' && b.ready && !b.paused && b.muted); assert.equal(a.asked.at(-1), 'video');
  await w.keyboard.press(' '); await sleep(150); assert.ok((await back(w)).paused); await w.keyboard.press(' '); await sleep(150); assert.ok(!(await back(w)).paused);
  a.next.push(path.join(formats, 'a.wmv')); await menu(w, 'look'); await w.click('[data-background=video]'); await sleep(3500); b = await back(w); assert.ok(b.kind === 'VIDEO' && b.ready && b.how, JSON.stringify(b));
  assert.equal((await state(w)).length, 4, 'the background is not on the wall');
  // a broken one goes back to the color and says so
  a.next.push(...v('broken.mp4')); await menu(w, 'look'); await w.click('[data-background=video]'); await sleep(1500); await nudge(w); await sleep(100); assert.match(await popup(w), /as the background/); assert.equal((await back(w)).kind, null); assert.equal(await w.evaluate(() => look.kind), 'color');
  a.next.push(...v('wide2.mp4')); await menu(w, 'look'); await w.click('[data-background=video]'); await sleep(800);

  // dynamic blur: the wall's own media fill whatever is left over
  await menu(w, 'look'); await w.click('[data-background=dynamic]'); await sleep(900);
  const glowing = () => w.evaluate(() => { return { kind: scene, on: layer.classList.contains('ready'), size: [glow.width, glow.height], filter: glow.pen.filter + ' of ' + look.glowBy, covers: (({ x, y, right, bottom }) => x < 0 && y < 0 && right > innerWidth && bottom > innerHeight)(glow.getBoundingClientRect()), shares: shares.length }; });
  let g = await glowing(); assert.ok(g.kind === null && g.on && g.covers && g.shares === 4 && g.filter === 'blur(5px) of 40', JSON.stringify(g)); assert.ok(await w.isVisible('#look-glow-by') && !(await w.isVisible('#look-blur-row')) && !(await w.isVisible('#look-file')));
  await w.screenshot({ path: path.join(shots, 'look-dynamic.png') }); await w.evaluate(() => { const i = document.querySelector('#look-glow-by'); i.value = 80; i.dispatchEvent(new Event('input')); i.dispatchEvent(new Event('change')); }); await sleep(200); assert.equal((await glowing()).filter, 'blur(5px) of 80');
  a.next.push(...v('wide2.mp4')); await menu(w, 'look'); await w.click('[data-background=video]'); await sleep(900); assert.equal(await w.evaluate(() => glow), null); assert.equal((await back(w)).kind, 'VIDEO');

  // edges
  const rings = () => w.evaluate(() => tiles.map((t) => { const s = t.ring; if (!s?.isConnected) return null; const r = s.getBoundingClientRect(), b = t.el.getBoundingClientRect(); return { on: s.previousSibling === t.el, left: b.x - r.x, top: b.y - r.y, right: r.right - b.right, bottom: r.bottom - b.bottom, mask: s.style.mask, blur: s.style.backdropFilter }; }));
  const snug = (q) => q && q.on && [q.top, q.right, q.bottom].every((n) => Math.abs(n - q.left) < 1.1) && q.left > 3 && /blur/.test(q.blur);
  const slide = (id, n, done = true) => w.evaluate(([id, n, done]) => { const i = document.querySelector(id); i.value = n; i.dispatchEvent(new Event('input')); if (done) i.dispatchEvent(new Event('change')); }, [id, n, done]);
  await menu(w, 'look'); await w.click('[data-edge=blur]'); await sleep(900); assert.ok(await w.isVisible('#edge-blur-by') && !(await w.isVisible('#edge-rounded-by')));
  let q = await rings(); assert.ok(q.every(snug), 'a ring around each ' + JSON.stringify(q)); await w.screenshot({ path: path.join(shots, 'look-blur.png') });
  // sharp only along the edge of the screen itself
  assert.ok(await w.evaluate(() => tiles.every((t) => { const b = t.el.getBoundingClientRect(); return (t.ring.style.mask.match(/linear-gradient/g) || []).length === [b.x > 1, b.y > 1, b.right < innerWidth - 1, b.bottom < innerHeight - 1].filter(Boolean).length; })), 'sides');
  // the slider
  const usual = q[0].left; await menu(w, 'look'); await slide('#edge-blur-by', 100); const most = (await rings())[0].left; await w.screenshot({ path: path.join(shots, 'look-blur-most.png') });
  await slide('#edge-blur-by', 5); const least = (await rings())[0].left; assert.ok(most > 2.5 * usual && usual > 2 * least, `${least} ${usual} ${most}`); await slide('#edge-blur-by', 30);
  // they stay on all through a move, each around its own; and controls lie above them
  const track = await w.evaluate(() => new Promise((done) => {
    const log = [], t0 = performance.now(); setFocus(focused === tiles[2] ? tiles[0] : tiles[2]);
    const look = () => setTimeout(() => { // once the page has done its part for this frame
      const all = tiles.map((t) => { const r = t.ring?.getBoundingClientRect(), b = t.el.getBoundingClientRect(); return !!r && Math.abs(b.x - r.x - (r.right - b.right)) < 6 && Math.abs(b.y - r.y - (r.bottom - b.bottom)) < 6; });
      log.push([all.every(Boolean), tiles.reduce((n, t) => n + t.el.getBoundingClientRect().width * 1.7 + t.el.getBoundingClientRect().x, 0)]);
      if (performance.now() - t0 < 900) requestAnimationFrame(look); else done(log);
    });
    requestAnimationFrame(look);
  }));
  console.log('frames while moving', new Set(track.map((x) => Math.round(x[1]))).size, 'of', track.length); assert.ok(new Set(track.map((x) => Math.round(x[1]))).size > 2, 'it moved'); assert.ok(track.every((x) => x[0]), 'blurred in every frame');
  const [mx, my] = await w.evaluate(() => { openMenu(null); const r = tiles[1].el.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height * 0.8]; }); await w.mouse.move(mx - 5, my); await w.mouse.move(mx, my); await sleep(300);
  assert.ok(await w.evaluate(() => { const r = tiles[1].el.querySelector('.remove').getBoundingClientRect(), e = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!e.closest('.remove'); }), 'controls work through the blur'); await w.screenshot({ path: path.join(shots, 'look-hover.png') });
  await menu(w, 'look');
  // background blur
  const soft = () => w.evaluate(() => { const m = document.querySelector('#backdrop > *'), r = m.getBoundingClientRect(); return [getComputedStyle(m).filter, r.x < -20 && r.right > innerWidth + 20 && r.y < -20 && r.bottom > innerHeight + 20]; });
  assert.equal((await soft())[0], 'blur(0px)'); assert.ok(await w.isDisabled('#look-blur-by')); await w.click('#look-blur'); assert.deepEqual(await soft(), ['blur(20px)', true]); await slide('#look-blur-by', 45); assert.deepEqual(await soft(), ['blur(45px)', true]); await sleep(200); await w.screenshot({ path: path.join(shots, 'look-background-blur.png') });
  // blurred and rounded together
  await menu(w, 'look'); await w.click('[data-edge=rounded]'); await sleep(500); assert.ok(await w.isVisible('#edge-blur-by') && await w.isVisible('#edge-rounded-by'), 'a slider for each');
  assert.equal(await w.evaluate(() => getComputedStyle(tiles[1].el).borderRadius), '16px'); await slide('#edge-rounded-by', 60); assert.equal(await w.evaluate(() => getComputedStyle(tiles[1].el).borderRadius), '60px');
  q = await rings(); assert.ok(q.every(snug)); assert.ok(q.every((x) => x.mask.includes(`${60 + Math.round(x.left)}px`)), 'the ring follows the curve'); await w.screenshot({ path: path.join(shots, 'look-both.png') });
  await w.click('[data-edge=blur]'); await sleep(300); assert.ok((await rings()).every((x) => !x)); assert.ok(!(await w.isVisible('#edge-blur-by'))); assert.equal(await w.evaluate(() => getComputedStyle(tiles[1].el).borderRadius), '60px'); await w.screenshot({ path: path.join(shots, 'look-rounded.png') });
  await w.click('[data-edge=rounded]'); await sleep(200); assert.equal(await w.evaluate(() => getComputedStyle(tiles[1].el).borderRadius), '0px'); await w.click('[data-edge=rounded]');
  await w.click('[data-edge=blur]');
  // changing something halfway through a move doesn't leave the blur behind
  await w.evaluate(() => { setView('even'); setEdges({ blur: true }); }); await sleep(1500);
  assert.ok(await w.evaluate(() => wall.length === tiles.length && wall.every((b) => { const r = b.t.el.getBoundingClientRect(); return Math.abs(b.x - r.x) + Math.abs(b.y - r.y) + Math.abs(b.w - r.width) < 1; })), 'where everything ended up'); await w.evaluate(() => setView('fit'));
  // and for any other
  await w.evaluate(() => setFocus(null)); await sleep(1500); const pace = {}; await w.evaluate(() => { setView('fit'); setEdges({ blur: false }); }); await sleep(900);
  for (const k of ['slow', 'medium', 'fast']) {
    await menu(w, 'look'); await w.click(`[data-move=${k}]`); await sleep(100);
    pace[k] = Math.round(await w.evaluate(() => new Promise((done) => { const t0 = performance.now(); let last = '', since = t0; nextView(); (function look() { const s = tiles.map((t) => { const r = t.el.getBoundingClientRect(); return Math.round(r.x) + ',' + Math.round(r.width); }).join(), now = performance.now(); if (s !== last) { last = s; since = now; } if (now - since > 500) done(since - t0); else requestAnimationFrame(look); })(); })));
  }
  console.log('rearranging takes', pace); assert.ok(pace.slow > 1.5 * pace.medium && pace.medium > 1.3 * pace.fast); await w.evaluate(() => setEdges({ blur: true })); await w.evaluate(() => setView('fit'));
  assert.deepEqual(w.errs.filter((e) => !/ERR_|Failed to load/.test(e)), []); await a.close();

  // remembered next time; a background that has gone missing is quietly dropped
  a = await launch(v('wide1.mp4'), { converter, profile }); await sleep(1800); b = await back(a.w); assert.ok(b.kind === 'VIDEO' && b.ready); assert.equal(await a.w.evaluate(() => [edges.blur, edges.rounded, moveSpeed, amount.blur, amount.rounded, look.blur, look.blurBy].join()), 'true,true,fast,30,60,true,45');
  await a.w.evaluate(() => { localStorage.removeItem('edge-blur'); localStorage.removeItem('edge-rounded'); localStorage.setItem('edges', 'blur'); look.path = '/nowhere/gone.mp4'; saveLook(); }); await a.close();
  a = await launch(v('wide1.mp4'), { converter, profile }); await sleep(2500); assert.deepEqual(await a.w.evaluate(() => edges), { blur: true, rounded: false }, 'the choice made in an older version carries over'); await nudge(a.w); await sleep(100); assert.equal((await back(a.w)).kind, null); assert.equal(await popup(a.w), null); assert.equal((await back(a.w)).color, 'rgb(32, 64, 96)');
  await a.w.keyboard.press('Shift+Delete'); await sleep(300); assert.equal(await a.w.evaluate(() => getComputedStyle(document.querySelector('#backdrop')).display), 'none', 'the start screen stays plain'); await a.close();
  fs.rmSync(profile, { recursive: true, force: true }); console.log('LOOK PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
