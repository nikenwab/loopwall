// node test/player.e2e.js <samples> <screenshots> <converter>
const assert = require('node:assert'), path = require('node:path'), fs = require('node:fs');
const { launch, sleep, state } = require('./harness.js');
const [vids, shots, converter] = process.argv.slice(2);
const v = (...n) => n.map((x) => path.join(vids, x));
const idle = (w) => w.evaluate(() => document.body.classList.contains('idle'));
(async () => {
  // empty start, then a drop
  let a = await launch([], { converter, dropFrom: vids }), { w } = a;
  await sleep(800); await w.screenshot({ path: path.join(shots, '0-empty.png') });
  await w.evaluate(() => { const i = document.createElement('input'); i.type = 'file'; i.id = 'probe'; document.body.append(i); });
  await w.setInputFiles('#probe', v('wide1.mp4'));
  await w.evaluate(() => { const dt = new DataTransfer(); for (const f of document.querySelector('#probe').files) dt.items.add(f); dispatchEvent(new DragEvent('drop', { dataTransfer: dt, cancelable: true })); });
  await sleep(1800);
  let s = await state(w); assert.equal(s.length, 1, 'drop'); assert.equal(s[0].muted, false, 'lone video has sound'); assert.ok(a.isFull(), 'went full screen');
  assert.ok(a.log.includes('play\n1') && a.log.includes('title\nwide1.mp4 - Loopwall')); assert.deepEqual(w.errs, []); await a.close();

  a = await launch(v('wide1.mp4', 'tall1.mp4', 'square.mp4', 'cinema.webm', 'odd name #1 100%.mkv', 'broken.mp4'), { converter }); w = a.w;
  await sleep(2500); await w.screenshot({ path: path.join(shots, '1-five.png') });
  s = await state(w); assert.equal(s.length, 5, 'broken one rejected');
  assert.ok(s.every((q) => q.muted && q.loop && !q.paused && Math.abs(q.w / q.h - q.vw / q.vh) < 0.01));
  const wraps = {}, prev = {};
  for (let i = 0; i < 25; i++) { for (const q of await state(w)) { if (q.at < (prev[q.n] ?? 0)) wraps[q.n] = 1; prev[q.n] = q.at; } await sleep(200); }
  assert.equal(Object.keys(wraps).length, 5, 'all loop'); assert.ok(await idle(w), 'hidden');
  await w.mouse.move(300, 300); await w.mouse.move(320, 330); await sleep(300); assert.ok(!(await idle(w)), 'shows on move'); await w.screenshot({ path: path.join(shots, '2-hover.png') });
  await w.mouse.click(320, 330); await sleep(900); assert.equal((await state(w)).filter((q) => !q.muted).length, 1); await sleep(1500); assert.ok(await idle(w), 'hides again');
  await w.keyboard.press('c'); await sleep(700); s = await state(w);
  assert.ok(Math.abs(s.reduce((t, q) => t + q.w * q.h, 0) / (await w.evaluate(() => innerWidth * innerHeight)) - 1) < 0.001, 'crop covers screen');
  await w.keyboard.press('c'); await sleep(700); s = await state(w); const ar = s.map((q) => q.w * q.h); assert.ok(Math.min(...ar) / Math.max(...ar) > 0.985, 'equal');
  await w.mouse.move(400, 400); await w.mouse.move(420, 430); await sleep(200); await w.click('#bar [data-do=wall]'); await w.click('#wall-menu [data-view=fit]'); assert.equal(await w.evaluate(() => document.querySelector('#wall-menu .on').textContent.slice(0, 8)), 'Balanced'); await w.keyboard.press('Escape'); await sleep(2000); assert.ok(await idle(w));
  await w.mouse.move(300, 700);
  await a.addFromOutside(v('tall2.mp4', 'silent.mp4')); await sleep(1500); assert.equal((await state(w)).length, 7, 'second copy hands over');
  await w.keyboard.press(' '); await sleep(100); assert.ok((await state(w)).every((q) => q.paused)); assert.equal(a.log.filter((l) => l.startsWith('play')).pop(), 'play\n0'); await w.keyboard.press(' ');
  await w.keyboard.press('Delete'); await sleep(500); assert.equal((await state(w)).length, 6);
  await w.keyboard.press('?'); await sleep(100); assert.ok(await w.isVisible('#help')); await w.keyboard.press('Escape');
  await w.keyboard.press('Escape'); await sleep(200); assert.ok(!a.isFull(), 'Esc leaves full screen'); await w.keyboard.press('f'); await sleep(200); assert.ok(a.isFull());
  await w.keyboard.press('Shift+Delete'); await sleep(300); assert.equal((await state(w)).length, 0); await w.keyboard.press('Control+q'); await sleep(100); assert.ok(a.log.includes('quit'));
  assert.deepEqual(w.errs.filter((e) => !/broken/.test(e)), []); await a.close(); console.log('PLAYER PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
