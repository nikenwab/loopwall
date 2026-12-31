// node test/formats.e2e.js <samples> <screenshots> <converter> [long file for the cancel test]
const assert = require('node:assert'), path = require('node:path'), fs = require('node:fs');
const { launch, sleep, state } = require('./harness.js');
const [dir, shots, converter, long] = process.argv.slice(2);
const STILL = ['l-still.png', 'o.jpg'], NOT = ['n.txt'];
(async () => {
  const all = fs.readdirSync(dir).map((f) => path.join(dir, f));
  let a = await launch(all, { converter }), { w } = a; const t0 = Date.now();
  do await sleep(200); while (Date.now() - t0 < 90000 && (Date.now() - t0 < 2500 || await w.evaluate(() => converting.size)));
  console.log('settled in', Date.now() - t0, 'ms'); await sleep(1500);
  let s = await state(w); for (const n of STILL) assert.ok(s.some((q) => q.n === n && q.ok), n); s = s.filter((q) => !STILL.includes(q.n)); console.table(s.map(({ n, how, ok, vw, vh, bytes }) => ({ n, how, ok, vw, vh, bytes })));
  const names = s.map((q) => q.n).sort(); assert.deepEqual(names, all.map((p) => path.basename(p)).filter((n) => ![...STILL, ...NOT].includes(n)).sort());
  assert.ok(s.every((q) => q.ok && !q.paused && q.loop && q.w > 0 && Math.abs(q.w / q.h - q.vw / q.vh) < 0.02));
  const x = s.find((q) => q.n === 'h-xvid.avi'); assert.ok(Math.abs(x.vw / x.vh - 16 / 9) < 0.002, 'non-square pixels');
  const prev = {}, wraps = {};
  for (let i = 0; i < 40; i++) { for (const q of await state(w)) { if (STILL.includes(q.n)) continue; if (q.at < (prev[q.n] ?? 0)) wraps[q.n] = 1; prev[q.n] = q.at; } await sleep(150); }
  assert.deepEqual(names.filter((n) => !wraps[n]), [], 'all loop'); await w.screenshot({ path: path.join(shots, 'formats.png') });
  await w.keyboard.press(' '); await sleep(200); const p = await state(w); await sleep(400); assert.deepEqual((await state(w)).map((q) => q.at), p.map((q) => q.at), 'pause'); await w.keyboard.press(' ');
  await w.evaluate(() => toggleSound(tiles.find((t) => t.name === 'g-ac3.mkv'))); await sleep(3000);
  assert.ok((await state(w)).find((q) => q.n === 'g-ac3.mkv').bytes > 0, 'AC3 sound repaired');
  console.log('page messages:', w.errs.filter((e) => !/Failed to load resource|ERR_/.test(e))); await a.close();
  a = await launch([path.join(dir, 'g-ac3.mkv')], { converter }); await sleep(4000); assert.ok((await state(a.w))[0].bytes > 0, 'alone too'); await a.close();
  if (long) { a = await launch([long], { converter }); await sleep(3000); assert.equal(a.jobs.size, 1); await a.w.keyboard.press('Shift+Delete'); await sleep(600); assert.equal(a.jobs.size, 0, 'cancelled'); assert.equal(fs.readdirSync(a.temp).length, 0, 'partial file removed'); await a.close(); }
  console.log('FORMATS PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
