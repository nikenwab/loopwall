// node test/focus.e2e.js <samples> <screenshots> <converter> <pictures>
const assert = require('node:assert'), path = require('node:path');
const { launch, sleep, state } = require('./harness.js');
const [vids, shots, converter, pics] = process.argv.slice(2);
const v = (...n) => n.map((x) => path.join(vids, x));
const focus = (w) => w.evaluate(() => focused?.name ?? null);
const size = (w) => w.evaluate(() => Object.fromEntries(tiles.map((t) => { const r = t.el.getBoundingClientRect(); return [t.name, r.width * r.height]; })));
const loud = async (w) => (await state(w)).filter((q) => !q.muted).map((q) => q.n);
const mid = (w, n) => w.evaluate((n) => { const r = tiles.find((t) => t.name === n).el.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 3]; }, n);
const largest = (s, n) => Object.entries(s).every(([k, a]) => k === n || a * 1.25 < s[n]);
// Records whose turn it is, and for how long, until `n` turns have finished.
async function turns(w, n, most) {
  const out = []; let now = await focus(w), since = Date.now(); const end = Date.now() + most;
  while (out.length < n && Date.now() < end) { await sleep(40); const f = await focus(w); if (f !== now) { if (now) out.push([now, (Date.now() - since) / 1000]); now = f; since = Date.now(); } }
  return out;
}
(async () => {
  const names = ['wide1.mp4', 'tall1.mp4', 'square.mp4', 'cinema.webm', 'wide2.mp4'];
  const a = await launch(v(...names), { converter }), { w } = a; await sleep(2500);
  // in the other wall types a click is about sound only
  assert.equal(await w.evaluate(() => view), 'fit'); await w.mouse.click(...await mid(w, 'square.mp4')); await sleep(600); assert.equal(await focus(w), null); assert.deepEqual(await loud(w), ['square.mp4']);
  // selecting Focus shows its modes; the one being heard becomes the larger one
  const open = async () => { await w.mouse.move(700, 900); await w.mouse.move(720, 920); if (!(await w.isVisible('#wall-menu'))) await w.click('#bar [data-do=wall]'); await sleep(150); };
  await open(); assert.ok(!(await w.isVisible('#focus-options'))); assert.equal(await w.$('#bar [data-do=focus]'), null); await w.click('[data-view=focus]'); await sleep(1300);
  assert.ok(await w.isVisible('[data-focus=manual].on') && await w.isVisible('[data-focus=dynamic]') && await w.isVisible('[data-focus=timed]')); assert.ok(!(await w.isVisible('#focus-times')) && !(await w.isVisible('#focus-pictures')));
  assert.equal(await focus(w), 'square.mp4'); assert.ok(largest(await size(w), 'square.mp4')); await w.screenshot({ path: path.join(shots, 'focus-wall-type.png') });
  // and leaving it makes all alike again, still hearing the same one
  await w.click('[data-view=even]'); await sleep(1000); assert.ok(!(await w.isVisible('#focus-options'))); assert.equal(await focus(w), null); assert.deepEqual(await loud(w), ['square.mp4']); await w.click('[data-view=focus]'); await sleep(900); await w.keyboard.press('Escape');
  await w.mouse.click(...await mid(w, 'square.mp4')); await sleep(1300); // undone
  // manual, the starting mode
  assert.equal(await focus(w), null); const before = await size(w);
  await w.mouse.click(...await mid(w, 'square.mp4')); await sleep(1300);
  assert.equal(await focus(w), 'square.mp4'); assert.deepEqual(await loud(w), ['square.mp4']);
  let s = await size(w); assert.ok(largest(s, 'square.mp4') && s['square.mp4'] > before['square.mp4'] * 1.4, 'made larger');
  await w.screenshot({ path: path.join(shots, 'focus-manual.png') });
  await w.mouse.click(...await mid(w, 'tall1.mp4')); await sleep(1300);
  assert.equal(await focus(w), 'tall1.mp4'); assert.deepEqual(await loud(w), ['tall1.mp4'], 'sound follows'); assert.ok(largest(await size(w), 'tall1.mp4'));
  for (const view of ['fit', 'crop', 'even', 'focus']) { await w.keyboard.press('c'); await sleep(900); assert.equal(await w.evaluate(() => view), view); assert.equal(await focus(w), view === 'focus' ? 'tall1.mp4' : null, view); }
  await w.mouse.click(...await mid(w, 'tall1.mp4')); await sleep(1300);
  assert.equal(await focus(w), null, 'click again undoes'); assert.deepEqual(await loud(w), []); assert.deepEqual(Object.values(await size(w)), Object.values(before));
  const full = a.isFull(); await w.mouse.dblclick(...await mid(w, 'wide1.mp4')); await sleep(600);
  assert.equal(await focus(w), null, 'double-click only changes full screen'); assert.notEqual(a.isFull(), full); await w.keyboard.press('f');

  // timed, through the menu, with a custom time
  await w.mouse.move(700, 500); await w.mouse.move(720, 520); await open(); await w.click('[data-focus=timed]'); await sleep(200); assert.match(await w.textContent('#focus-times'), /Focus Time/);
  await w.click('#focus-custom'); await w.keyboard.type('2'); await sleep(100); await w.screenshot({ path: path.join(shots, 'focus-menu.png') });
  await w.keyboard.press('Enter'); await sleep(100);
  assert.equal(await w.evaluate(() => focusMode + focusSeconds), 'timed2'); await w.keyboard.press('Escape'); assert.ok(!(await w.isVisible('#wall-menu')));
  await w.evaluate(() => { seen.clear(); setFocus(null); }); await sleep(200);
  let t = await turns(w, 11, 30000); console.log('timed', t.map(([n, d]) => `${n} ${d.toFixed(1)}s`).join(', '));
  assert.equal(t.length, 11); assert.ok(t.slice(1).every(([, d]) => Math.abs(d - 2) < 0.35), 'two seconds each');
  for (const k of [0, 5]) assert.equal(new Set(t.slice(k, k + 5).map((x) => x[0])).size, 5, 'all five before any repeats');
  for (let i = 1; i < t.length; i++) assert.notEqual(t[i][0], t[i - 1][0]);
  await sleep(700); const f = await focus(w); if (f === await focus(w)) assert.deepEqual(await loud(w), [await focus(w)]);
  // pausing stops the clock
  await w.keyboard.press(' '); const p = await focus(w); await sleep(3000); assert.equal(await focus(w), p, 'waits while paused'); await w.keyboard.press(' ');
  // N moves on; M mutes and stays muted
  const n0 = await focus(w); await w.keyboard.press('n'); await sleep(50); assert.notEqual(await focus(w), n0);
  await w.keyboard.press('m'); await sleep(2600); assert.deepEqual(await loud(w), [], 'stays muted as it moves on'); await w.keyboard.press('m'); await sleep(500); assert.equal((await loud(w)).length, 1);

  // dynamic: each to its own end (wide1 3s, tall1 and square 2s but shown twice, cinema 3s, wide2 4s)
  await w.keyboard.press('2'); await w.evaluate(() => { seen.clear(); setFocus(null); }); await sleep(150);
  t = await turns(w, 6, 40000); console.log('dynamic', t.map(([n, d]) => `${n} ${d.toFixed(1)}s`).join(', '));
  assert.equal(new Set(t.slice(0, 5).map((x) => x[0])).size, 5);
  const want = { 'wide1.mp4': 3, 'cinema.webm': 3, 'wide2.mp4': 4, 'tall1.mp4': 4, 'square.mp4': 4 };
  for (const [n, d] of t.slice(0, 5)) assert.ok(Math.abs(d - want[n]) < 0.6, `${n} had ${d}s`);
  for (let i = 0; i < 25; i++) { // over several turns, nothing is left standing still
    await sleep(200); const still = (await state(w)).filter((q) => q.paused || (!q.loop && q.n !== null)).map((q) => [q.n, q.paused, q.loop, q.at]); const now = await focus(w);
    if (still.some(([n, stopped]) => n !== now || stopped)) { console.log('stopped:', still, 'focus:', now, await w.evaluate(() => tiles.map((t) => [t.name, t.video.ended, t.video.readyState, held]))); await sleep(100); const again = (await state(w)).filter((q) => q.paused); assert.deepEqual(again, []); }
  }
  // removing the focused one moves on; the rest loop again afterwards
  const gone = await focus(w); await w.evaluate(() => remove(focused)); await sleep(500); assert.ok(await focus(w)); assert.notEqual(await focus(w), gone);
  await w.keyboard.press('1'); await sleep(700); assert.equal(await focus(w), null); assert.ok((await state(w)).every((q) => q.loop && !q.paused));

  // pictures: left out unless asked for
  await a.addFromOutside([path.join(pics, 'jpeg.jpg'), path.join(pics, 'anim.gif')]); await sleep(1200);
  await w.mouse.click(...await mid(w, 'jpeg.jpg')); await sleep(900); assert.equal(await focus(w), 'jpeg.jpg'); assert.ok(largest(await size(w), 'jpeg.jpg'), 'a picture can be focused'); assert.deepEqual(await loud(w), []);
  await w.evaluate(() => setFocusSeconds(1)); t = await turns(w, 12, 20000);
  assert.ok(t.slice(1).every((x) => x[0] !== 'jpeg.jpg') && t.some((x) => x[0] === 'anim.gif'), 'videos and animations only');
  await w.evaluate(() => $('#focus-pictures input').click()); t = await turns(w, 14, 20000); assert.ok(t.some((x) => x[0] === 'jpeg.jpg'), 'pictures too, once ticked');
  await w.keyboard.press('Shift+Delete'); await sleep(400); assert.equal((await state(w)).length, 0); assert.equal(await focus(w), null);
  assert.deepEqual(w.errs, []); await a.close();
  // one video, and nothing but pictures
  const b = await launch(v('wide1.mp4'), { converter }); await sleep(1500); await b.w.keyboard.press('2'); await sleep(4000); assert.equal(await focus(b.w), 'wide1.mp4'); const q = (await state(b.w))[0]; assert.ok(!q.paused && !q.muted && q.at < 3); assert.deepEqual(b.w.errs, []); await b.close();
  const c = await launch(['jpeg.jpg', 'scene.png', 'svg.svg'].map((x) => path.join(pics, x)), { converter }); await sleep(1200); await c.w.evaluate(() => setFocusSeconds(1)); t = await turns(c.w, 4, 8000); assert.equal(new Set(t.slice(0, 3).map((x) => x[0])).size, 3, 'a slideshow'); assert.deepEqual(c.w.errs, []); await c.close();
  // what was set in an older version carries over
  const fs = require('node:fs'), profile = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'lwfocus-'));
  for (const [old, want] of [[{ view: 'crop', focus: 'timed' }, 'focus timed'], [{ view: 'crop', focus: 'manual' }, 'crop manual'], [{ view: 'even', focus: 'off' }, 'even manual'], [{}, 'fit manual'], [{ view: 'fit', focus: 'dynamic', wallType: 'even' }, 'even dynamic']]) {
    let d = await launch(v('wide1.mp4', 'tall1.mp4'), { converter, profile }); await d.w.evaluate((old) => { localStorage.clear(); for (const k in old) localStorage.setItem(k, old[k]); }, old); await sleep(300); await d.close();
    d = await launch(v('wide1.mp4', 'tall1.mp4'), { converter, profile }); await sleep(900); assert.equal(await d.w.evaluate(() => view + ' ' + focusMode), want); assert.deepEqual(d.w.errs, []); await d.close();
  }
  fs.rmSync(profile, { recursive: true, force: true });
  console.log('FOCUS PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
