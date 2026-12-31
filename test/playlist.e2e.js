// node test/playlist.e2e.js <samples> <screenshots> <converter> <pictures> <old formats>
const assert = require('node:assert'), path = require('node:path'), fs = require('node:fs'), os = require('node:os');
const { launch, sleep } = require('./harness.js');
const [vids, shots, converter, pics, formats] = process.argv.slice(2);
const v = (...n) => n.map((x) => path.join(vids, x));
const nudge = async (w) => { await w.mouse.move(900 + Math.random() * 90, 900); await w.mouse.move(910 + Math.random() * 90, 910); };
const menu = async (w) => { await nudge(w); if (!(await w.isVisible('#playlist-menu'))) await w.click('#bar [data-do=playlist]'); await sleep(100); };
const wall = (w) => w.evaluate(() => tiles.map((t) => t.name));
const rows = (w) => w.evaluate(() => [...document.querySelectorAll('#list > div')].map((r) => [r.firstChild.checked, ...['title', 'path', 'type', 'time', 'size'].map((k) => r.querySelector('.' + k).textContent), r.className]));
const set = (w, id, val) => w.evaluate(([id, val]) => { const i = document.querySelector(id); if (typeof val === 'boolean') i.checked = val; else i.value = val; i.dispatchEvent(new Event('change')); }, [id, val]);
const until = async (w, fn, what, ms = 12000) => { const t0 = Date.now(); while (!(await w.evaluate(fn))) { if (Date.now() - t0 > ms) throw new Error('waited in vain: ' + what); await sleep(60); } return Date.now() - t0; };
const watch = async (w, ms) => { const log = []; let last = ''; const t0 = Date.now(); while (Date.now() - t0 < ms) { const s = await w.evaluate(() => tiles.map((t) => t.name).join()); if (s !== last) { log.push([Date.now() - t0, s.split(',')]); last = s; } await sleep(40); } return log; };
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'lwlist-')), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lwdir-'));
const errs = (w) => assert.deepEqual(w.errs.filter((e) => !/ERR_|Failed to load/.test(e)), []);
(async () => {
  let a = await launch(v('wide1.mp4', 'tall1.mp4', 'square.mp4'), { converter, profile }), { w } = a; await sleep(1800);

  // right-click: remove, replace (also with one that must be converted first), and what doesn't work out
  const right = async (i) => { const [x, y] = await w.evaluate((i) => { const r = tiles[i].el.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, i); await w.mouse.move(x - 9, y); await w.mouse.click(x, y, { button: 'right' }); await sleep(100); };
  await right(1); assert.ok(await w.isVisible('#tile-menu')); assert.deepEqual(await w.$$eval('#tile-menu button', (b) => b.map((q) => q.textContent)), ['Replace', 'Remove']); await w.screenshot({ path: path.join(shots, 'right-click.png') });
  await w.mouse.click(40, 600); await sleep(400); assert.ok(!(await w.isVisible('#tile-menu'))); assert.equal(await w.evaluate(() => focused), null, 'that click only closed the menu');
  await right(1); await w.keyboard.press('Escape'); assert.ok(!(await w.isVisible('#tile-menu'))); assert.ok(a.isFull());
  a.next.push(...v('cinema.webm')); await right(1); await w.click('[data-act=replace]'); await until(w, () => tiles[1].name === 'cinema.webm', 'replaced'); assert.deepEqual(a.asked, ['one']); assert.deepEqual(await wall(w), ['wide1.mp4', 'cinema.webm', 'square.mp4']); await sleep(800); assert.equal(await w.evaluate(() => document.querySelectorAll('.tile').length), 3); assert.ok(await w.evaluate(() => !tiles[1].video.paused && tiles[1].video.currentTime > 0));
  a.next.push(path.join(formats, 'a.wmv')); await right(1); await w.click('[data-act=replace]'); await sleep(60); assert.deepEqual(await wall(w), ['wide1.mp4', 'cinema.webm', 'square.mp4'], 'the old one stays until the new one is ready'); await until(w, () => tiles[1].name === 'a.wmv', 'converted and replaced');
  a.next.push(...v('broken.mp4')); await right(1); await w.click('[data-act=replace]'); await sleep(1500); assert.deepEqual(await wall(w), ['wide1.mp4', 'a.wmv', 'square.mp4'], 'a broken one leaves things as they are');
  await right(1); await w.click('[data-act=replace]'); await sleep(300); assert.equal((await wall(w)).length, 3, 'cancelled');
  await w.evaluate(() => setFocus(tiles[1])); await sleep(700); a.next.push(path.join(pics, 'scene.png')); await right(1); await w.click('[data-act=replace]'); await until(w, () => tiles[1].name === 'scene.png', 'picture'); assert.ok(await w.evaluate(() => focused === tiles[1]), 'focus is handed over'); await w.evaluate(() => setFocus(null));
  await right(1); await w.click('[data-act=remove]'); await sleep(300); assert.deepEqual(await wall(w), ['wide1.mp4', 'square.mp4']);

  // playlist: starts with what's there
  await menu(w); assert.ok(!(await w.isVisible('#swap'))); await w.click('[data-mode=playlist]'); await sleep(900);
  let r = await rows(w); assert.deepEqual(r.map((q) => [q[0], q[1], q[3]]), [[true, 'wide1.mp4', 'MP4'], [true, 'square.mp4', 'MP4']]); assert.equal(r[0][2], vids); assert.equal(r[0][4], '0:03'); assert.match(r[0][5], /^[\d.]+ (KB|MB)$/);
  assert.match(await w.textContent('#swap-next'), /nothing to swap in/);
  a.next.push(...v('tall1.mp4', 'cinema.webm', 'wide1.mp4'), path.join(formats, 'h-xvid.avi'), path.join(pics, 'scene.png'), ...v('broken.mp4')); await w.click('#list-add'); await sleep(2500);
  r = await rows(w); assert.equal(r.length, 7, 'no doubles'); assert.deepEqual(r.map((q) => q[0]), [true, true, true, true, false, false, false], 'four to begin with'); assert.equal((await wall(w)).length, 4); assert.deepEqual(r[4].slice(3, 5), ['AVI', '0:02']); assert.equal(r[5][4], '–');
  // ticks decide what's on the wall and how many
  const box = (i) => w.click(`#list > div:nth-child(${i + 1}) input`);
  await nudge(w); await box(2); await sleep(200); await box(3); await sleep(500); assert.deepEqual(await wall(w), ['wide1.mp4', 'square.mp4']);

  // timer alone: one at a time, the one longest there, each once before any twice
  await set(w, '#swap-every', 2); await sleep(100); await w.screenshot({ path: path.join(shots, 'playlist.png') }); let log = await watch(w, 13500);
  console.log(log.map(([t, s]) => `${(t / 1000).toFixed(1)}s ${s.join(' + ')}`).join('\n'));
  for (let i = 1; i < log.length; i++) assert.equal(log[i][1].filter((n, k) => n !== log[i - 1][1][k]).length, 1, 'one place at a time');
  const came = log.slice(1).map(([, s], i) => s.find((n, k) => n !== log[i][1][k])); for (let i = 0; i < came.length; i++) assert.ok(!came.slice(Math.max(0, i - 3), i).includes(came[i]), 'everything gets its turn before one comes back: ' + came); assert.equal(new Set(came).size, 6); assert.ok(!came.includes('broken.mp4'));
  for (let i = 3; i < log.length - 1; i++) assert.ok(log[i + 1][0] - log[i][0] > 1900 && log[i + 1][0] - log[i][0] < 2700, 'on time ' + (log[i + 1][0] - log[i][0]));
  await menu(w); r = await rows(w); assert.equal(r.at(-1).at(-1), 'bad'); assert.equal(r.filter((q) => /next/.test(q.at(-1))).length, 1); assert.match(await w.textContent('#swap-next'), /^Next Swap: .+, in 0:0\d$/);
  assert.equal(await w.evaluate(() => document.querySelectorAll('.tile').length - tiles.length <= 1), true);
  assert.equal(a.log.filter((l) => l.startsWith('run\n') && l.includes('h-xvid.avi') && l.includes('libvpx')).length <= 1, true, 'converted only once');

  // the rules about finishing, straight from the horse's mouth
  const due_ = (d, held, at, o) => w.evaluate(([d, held, at, o]) => { const keep = [swapEvery, letFinish, normalize]; [swapEvery, letFinish, normalize] = [10, !!o.f, !!o.n]; const x = due({ held, t: { video: { duration: d, currentTime: at, isStill: !d } } }); [swapEvery, letFinish, normalize] = keep; return x; }, [d, held, at, o]);
  const rules = [[60, 10, 10, {}, true], [60, 10, 10, { f: 1 }, false], [60, 59.95, 59.95, { f: 1 }, true], [60, 5, 59.95, { f: 1 }, false], [3, 10, 1, {}, true], [3, 3, 2.95, { f: 1 }, true], [3, 1, 2.95, { f: 1 }, false],
    [3, 9, 2.95, { f: 1, n: 1 }, false], [3, 10, 1, { f: 1, n: 1 }, false], [3, 11.95, 2.95, { f: 1, n: 1 }, true], [3, 11.95, 2.95, { n: 1 }, true], [3, 10, 1, { n: 1 }, false], [60, 10, 10, { n: 1 }, true], [0, 9, 0, { f: 1, n: 1 }, false], [0, 10, 0, { f: 1, n: 1 }, true]];
  for (const [d, held, at, o, want] of rules) assert.equal(await due_(d, held, at, o), want, JSON.stringify([d, held, at, o]));
  // and for real: a 2 s video alone, timer 3 s, normalized: two loops
  await w.evaluate(() => { for (const f of playlist) if (f.on) tick(f, false); }); await sleep(300); assert.equal((await wall(w)).length, 0); assert.ok(await w.isVisible('#bar [data-do=playlist]'), 'still reachable with an empty wall'); await w.screenshot({ path: path.join(shots, 'playlist-empty.png') });
  await set(w, '#swap-every', 3); await set(w, '#swap-finish', true); await set(w, '#swap-normal', true); await w.evaluate(() => tick(playlist.find((f) => f.name === 'tall1.mp4'), true)); await until(w, () => tiles[0]?.video.currentTime > 0, 'plays'); let ms = await until(w, () => tiles[0].name !== 'tall1.mp4', 'swapped'); console.log('normalized', ms); assert.ok(ms > 3500 && ms < 4600, 'two whole loops ' + ms);
  await w.evaluate(() => { clearStage(); tick(playlist.find((f) => f.on), false); tiles.forEach(remove); }); await set(w, '#swap-normal', false); await w.evaluate(() => tick(playlist.find((f) => f.name === 'tall1.mp4'), true)); await until(w, () => tiles[0]?.video.currentTime > 0, 'plays'); ms = await until(w, () => tiles[0].name !== 'tall1.mp4', 'swapped'); console.log('played once', ms); assert.ok(ms > 1600 && ms < 2500, 'one whole loop ' + ms);

  // X takes it off the list and the wall; pausing holds the timer
  await set(w, '#swap-every', 30); await menu(w); const n = (await rows(w)).length, gone = await w.evaluate(() => tiles[0].name); await w.evaluate(() => rows.get(tiles[0].file).querySelector('.drop').click()); await until(w, `tiles.length === 1 && tiles[0].name !== ${JSON.stringify(gone)}`, 'its place is filled'); assert.equal((await rows(w)).length, n - 1);
  await w.evaluate(() => togglePause()); const h = await w.evaluate(() => turn.held); await sleep(600); assert.ok(await w.evaluate((h) => turn.held - h < 0.1, h)); await w.evaluate(() => togglePause());
  // dropped while the playlist is in charge: joins it and shows
  await a.addFromOutside(v('wide2.mp4')); await sleep(900); assert.ok((await wall(w)).includes('wide2.mp4')); assert.deepEqual(await w.evaluate(() => playlist.at(-1).name + playlist.at(-1).on), 'wide2.mp4true');
  // replacing hands the tick over
  await sleep(1500); const at = (await wall(w)).indexOf('wide2.mp4'); a.next.push(...v('silent.mp4')); await w.evaluate(() => openMenu(null)); await right(at); await w.click('[data-act=replace]'); await until(w, `tiles[${at}].name === 'silent.mp4'`, 'replaced'); assert.deepEqual(await w.evaluate(() => playlist.slice(-2).map((f) => f.name + f.on)), ['wide2.mp4false', 'silent.mp4true']);
  // back to Default: what was there before
  await menu(w); await w.click('[data-mode=default]'); await sleep(700); assert.deepEqual((await wall(w)).sort(), ['square.mp4', 'wide1.mp4']); await sleep(400); errs(w);
  await menu(w); await w.click('[data-mode=playlist]'); await sleep(300); const ticks = await w.evaluate(() => playlist.filter((f) => f.on).map((f) => f.name)); assert.deepEqual((await wall(w)).sort(), [...ticks].sort());
  await w.evaluate(() => { playlist.push({ path: '/nowhere/lost.mp4', name: 'lost.mp4', on: true, image: null }); save(); }); await a.close();

  // next time: the ticked ones, the settings, and a file that has gone missing
  a = await launch([], { converter, profile }); w = a.w; await until(w, () => tiles.length > 0, 'comes back'); /* before the first swap */ assert.deepEqual((await wall(w)).sort(), [...ticks].sort()); await sleep(300); assert.ok(a.isFull()); assert.deepEqual(await w.evaluate(() => [mode, swapEvery, letFinish, normalize]), ['playlist', 30, true, false]);
  await menu(w); r = await rows(w); assert.equal(r.at(-1).at(-1), 'gone'); await a.close();

  // everything in the program's folder
  for (const f of ['wide1.mp4', 'tall1.mp4', 'square.mp4', 'cinema.webm', 'silent.mp4', 'wide2.mp4']) fs.copyFileSync(path.join(vids, f), path.join(dir, f)); fs.copyFileSync(path.join(pics, 'jpeg.jpg'), path.join(dir, 'aa.jpg'));
  a = await launch(v('odd name #1 100%.mkv'), { converter, folder: dir }); w = a.w; await sleep(1200); await menu(w); await w.click('[data-mode=folder]'); await sleep(1200);
  assert.deepEqual(await wall(w), ['aa.jpg', 'cinema.webm', 'silent.mp4', 'square.mp4']); await set(w, '#swap-count', 2); await sleep(500); assert.equal((await wall(w)).length, 2); await set(w, '#swap-count', 3); await sleep(500); assert.equal((await wall(w)).length, 3); await w.screenshot({ path: path.join(shots, 'folder.png') });
  await set(w, '#swap-every', 1); fs.copyFileSync(path.join(vids, 'tall2.mp4'), path.join(dir, 'zz.mp4')); log = await watch(w, 13000); assert.equal(new Set(log.flatMap((q) => q[1])).size, 8, 'all of them, also the one put there later: ' + [...new Set(log.flatMap((q) => q[1]))]); errs(w); await a.close();
  a = await launch(v('wide1.mp4'), { converter, folder: '/nowhere' }); w = a.w; await sleep(1000); await menu(w); await w.click('[data-mode=folder]'); await sleep(200); assert.match(await w.textContent('#note'), /No videos or pictures in/); assert.deepEqual(await wall(w), ['wide1.mp4'], 'an empty folder changes nothing'); errs(w); await a.close();
  fs.rmSync(profile, { recursive: true, force: true }); fs.rmSync(dir, { recursive: true, force: true }); console.log('PLAYLIST PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
