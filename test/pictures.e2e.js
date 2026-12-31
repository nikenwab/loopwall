// node test/pictures.e2e.js <pictures> <screenshots> <converter>
// The see-through ones lack the dot. Every sample shows the same scene: a white dot top left, a red box bottom right.
const assert = require('node:assert'), path = require('node:path'), fs = require('node:fs');
const { launch, sleep } = require('./harness.js');
const [dir, shots, converter] = process.argv.slice(2);
(async () => {
  const all = fs.readdirSync(dir).filter((f) => !/^broken/.test(f)), bad = fs.readdirSync(dir).filter((f) => /^broken/.test(f));
  const a = await launch([...all, ...bad].map((f) => path.join(dir, f)), { converter }), { w } = a;
  await sleep(1500);
  for (let i = 0; i < 200 && (await w.evaluate(() => converting.size || tiles.some((t) => !t.aspect))); i++) await sleep(150);
  await sleep(1200);
  const got = await w.evaluate(() => tiles.map((t) => {
    const v = t.video, c = document.createElement('canvas'); c.width = 300; c.height = 200;
    const x = c.getContext('2d'); let px = null;
    try { x.drawImage(v, 0, 0, 300, 200); const at = (p, q) => [...x.getImageData(p, q, 1, 1).data].slice(0, 3); px = { dot: at(40, 40), box: at(255, 160) }; } catch (e) { px = String(e); }
    const r = t.el.getBoundingClientRect();
    return { n: t.name, how: t.how || 'direct', kind: v.tagName, size: `${v.videoWidth}x${v.videoHeight}`, ratio: v.videoWidth / v.videoHeight, w: r.width, h: r.height, px };
  }));
  console.table(got.map(({ n, how, kind, size, px }) => ({ n, how, kind, size, dot: px.dot?.join() ?? px, box: px.box?.join() })));
  const have = got.map((g) => g.n);
  assert.deepEqual([all.filter((n) => !have.includes(n)), have.filter((n) => !all.includes(n))], [[], []], 'all shown, broken ones turned away');
  for (const g of got) {
    assert.ok(Math.abs(g.ratio - 1.5) < 0.02, g.n + ' is upright');
    assert.ok(Math.abs(g.w / g.h - g.ratio) < 0.05, g.n + ' keeps its shape');
    if (/anim/.test(g.n)) assert.equal(g.kind, 'CANVAS'); else assert.equal(g.kind, 'IMG', g.n);
    if (/anim|svg/.test(g.n)) continue; // recoloured, or without the scene
    if (!/alpha|dds|qoi/.test(g.n)) assert.ok(g.px.dot.every((v) => v > 225), `${g.n} dot ${g.px.dot}`);
    assert.ok(g.px.box[0] > 200 && g.px.box[1] < 60 && g.px.box[2] < 60, `${g.n} box ${g.px.box}`);
  }
  await w.screenshot({ path: path.join(shots, 'pictures.png') });
  const W = await w.evaluate(() => innerWidth), H = await w.evaluate(() => innerHeight), boxes = await w.evaluate(() => tiles.map((t) => { const r = t.el.getBoundingClientRect(); return [r.x, r.y, r.right, r.bottom]; }));
  boxes.forEach((b, i) => { assert.ok(b[0] > -1 && b[1] > -1 && b[2] < W + 1 && b[3] < H + 1, 'on screen'); for (const c of boxes.slice(0, i)) assert.ok(Math.min(b[2], c[2]) - Math.max(b[0], c[0]) < 1.5 || Math.min(b[3], c[3]) - Math.max(b[1], c[1]) < 1.5, 'no overlap'); });
  assert.deepEqual(w.errs.filter((e) => !/Failed to load resource|ERR_/.test(e)), []);
  console.log('asked Windows for:', a.pictures.join(', '));
  // the picture's controls: no sound, time or seek bar
  await w.mouse.move(400, 400); await w.mouse.move(410, 410); await sleep(200);
  assert.equal(await w.evaluate(() => [...document.querySelectorAll('.tile.pic .seek, .tile.pic .sound')].filter((e) => getComputedStyle(e).display !== 'none').length), 0);
  await a.close(); console.log('PICTURES PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
