const test = require('node:test');
const assert = require('node:assert');
const { layout } = require('../web/layout.js');

const W = 1920, H = 1080;
const WIDE = 16 / 9, TALL = 9 / 16;
const area = (r) => r.w * r.h;
const coverage = (rs, w = W, h = H) => rs.reduce((s, r) => s + area(r), 0) / (w * h);

function check(rs, aspects, w, h, mode) {
  assert.equal(rs.length, aspects.length);
  rs.forEach((r, i) => {
    assert.ok(r.w > 0 && r.h > 0, 'has size');
    assert.ok(r.x >= -0.01 && r.y >= -0.01 && r.x + r.w <= w + 0.01 && r.y + r.h <= h + 0.01, 'on screen');
    if (mode !== 'crop') assert.ok(Math.abs(r.w / r.h / aspects[i] - 1) < 1e-6, 'keeps its shape');
    for (let j = 0; j < i; j++) {
      const q = rs[j];
      const ox = Math.min(r.x + r.w, q.x + q.w) - Math.max(r.x, q.x);
      const oy = Math.min(r.y + r.h, q.y + q.h) - Math.max(r.y, q.y);
      assert.ok(!(ox > 0.01 && oy > 0.01), `tiles ${i} and ${j} overlap`);
    }
  });
}

test('nothing loaded gives no tiles', () => assert.deepEqual(layout([], W, H), []));

test('one matching video fills the screen exactly', () => {
  const [r] = layout([WIDE], W, H);
  assert.deepEqual([r.x, r.y, r.w, r.h].map(Math.round), [0, 0, W, H]);
});

test('one tall video is full height and centred', () => {
  const [r] = layout([TALL], W, H);
  assert.ok(Math.abs(r.h - H) < 0.01);
  assert.ok(Math.abs(r.x - (W - r.w) / 2) < 0.01);
});

test('three tall videos stand side by side at full height', () => {
  const rs = layout([TALL, TALL, TALL], W, H);
  rs.forEach((r) => assert.ok(Math.abs(r.h - H) < 0.5, `height ${r.h}`));
});

test('wide plus tall beats the obvious shared-height row', () => {
  const rs = layout([WIDE, TALL], W, H);
  assert.ok(coverage(rs) >= WIDE / (WIDE + TALL), `coverage ${coverage(rs)}`);
});

test('four wide videos make a perfect 2x2', () => {
  const rs = layout([WIDE, WIDE, WIDE, WIDE], W, H);
  assert.ok(coverage(rs) > 0.999);
  // load order reads left to right, top to bottom
  assert.ok(rs[0].x < 1 && rs[0].y < 1);
  assert.ok(rs[1].x > 1 && rs[1].y < 1);
  assert.ok(rs[2].x < 1 && rs[2].y > 1);
});

test('three wide videos are equal size, not one big and two tiny', () => {
  const rs = layout([WIDE, WIDE, WIDE], W, H);
  assert.ok(Math.min(...rs.map(area)) / Math.max(...rs.map(area)) > 0.98);
  assert.ok(coverage(rs) > 0.74);
});

test('a portrait monitor stacks wide videos', () => {
  const rs = layout([WIDE, WIDE, WIDE], 1080, 1920);
  rs.forEach((r) => assert.ok(Math.abs(r.w - 1080) < 1));
});

test('crop mode leaves no black at all', () => {
  for (const a of [[WIDE], [TALL], [WIDE, TALL], [WIDE, WIDE, 1], [TALL, 1, 2.39, WIDE, 4 / 3]]) {
    const rs = layout(a, W, H, { mode: 'crop' });
    check(rs, a, W, H, 'crop');
    assert.ok(coverage(rs) > 0.9999, `${a}: ${coverage(rs)}`);
  }
});

test('random mixes: valid, never worse than simple rows or grids, and quick', () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pool = [WIDE, WIDE, TALL, TALL, 1, 4 / 3, 3 / 4, 2.39, 4 / 5];
  const score = (rs) => rs.reduce((s, r) => s + Math.log(area(r)), 0) / rs.length;
  let slowest = 0;
  for (let k = 0; k < 120; k++) {
    const n = 1 + Math.floor(rnd() * 24);
    const a = Array.from({ length: n }, () => pool[Math.floor(rnd() * pool.length)]);
    const [w, h] = [[1920, 1080], [3440, 1440], [1080, 1920], [900, 700]][k % 4];
    const t = performance.now();
    const rs = layout(a, w, h);
    slowest = Math.max(slowest, performance.now() - t);
    check(rs, a, w, h, 'fit');
    // baseline: every plain cols x rows grid
    for (let c = 1; c <= n; c++) {
      const cw = w / c, ch = h / Math.ceil(n / c);
      const grid = a.map((q) => ({ w: Math.min(cw, ch * q), h: Math.min(ch, cw / q) }));
      assert.ok(score(rs) >= score(grid) - 0.02, `n=${n} lost to ${c}-column grid: ${score(rs)} < ${score(grid)}`);
    }
  }
  console.log('slowest layout', slowest.toFixed(0), 'ms');
  assert.ok(slowest < 600);
});

test('even mode: identical videos are identical sizes', () => {
  const rs = layout([WIDE, WIDE, WIDE, WIDE, WIDE], W, H, { mode: 'even' });
  assert.ok(Math.min(...rs.map(area)) / Math.max(...rs.map(area)) > 0.9999);
  assert.ok(coverage(rs) > 0.55); // a 3-across grid is the best there is
});

test('even mode: any mix gets equal areas, uncropped, at least as big as any grid', () => {
  let seed = 11, slowest = 0;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pool = [WIDE, TALL, 1, 4 / 3, 3 / 4, 2.39, 4 / 5];
  for (let k = 0; k < 120; k++) {
    const n = 1 + Math.floor(rnd() * 24);
    const a = Array.from({ length: n }, () => pool[Math.floor(rnd() * pool.length)]);
    const [w, h] = [[1920, 1080], [3440, 1440], [1080, 1920], [900, 700]][k % 4];
    const t = performance.now();
    const rs = layout(a, w, h, { mode: 'even' });
    slowest = Math.max(slowest, performance.now() - t);
    check(rs, a, w, h, 'even');
    const smallest = Math.min(...rs.map(area));
    assert.ok(smallest / Math.max(...rs.map(area)) > 0.9999, 'equal areas');
    // never smaller than the smallest video in the balanced view or in any plain grid
    if (n <= 7) assert.ok(smallest >= Math.min(...layout(a, w, h).map(area)) * 0.98, `n=${n} balanced was better`);
    for (let c = 1; c <= n; c++) {
      const cw = w / c, ch = h / Math.ceil(n / c);
      const g = Math.min(...a.map((q) => Math.min(cw, ch * q) * Math.min(ch, cw / q)));
      assert.ok(smallest >= g * 0.97, `n=${n} lost to ${c}-column grid`);
    }
  }
  console.log('slowest even layout', slowest.toFixed(0), 'ms');
  assert.ok(slowest < 600);
});

test('40 videos still lay out', () => {
  const a = Array.from({ length: 40 }, (_, i) => [WIDE, TALL, 1][i % 3]);
  const t = performance.now();
  check(layout(a, W, H), a, W, H, 'fit');
  check(layout(a, W, H, { mode: 'even' }), a, W, H, 'even');
  console.log('40 videos, both modes', (performance.now() - t).toFixed(0), 'ms');
});

test('focus: the chosen one is clearly the largest, in every view', () => {
  let seed = 5, slowest = 0;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pool = [WIDE, WIDE, TALL, 1, 4 / 3, 3 / 4, 2.39];
  const sets = [[WIDE, WIDE], [WIDE, TALL], [WIDE, WIDE, WIDE], [TALL, TALL, TALL], [WIDE, WIDE, WIDE, WIDE]];
  for (let k = 0; k < 60; k++) sets.push(Array.from({ length: 2 + Math.floor(rnd() * 18) }, () => pool[Math.floor(rnd() * pool.length)]));
  for (const a of sets) for (const mode of ['fit', 'crop', 'even']) {
    const focus = Math.floor(rnd() * a.length), t = performance.now();
    const rs = layout(a, W, H, { mode, focus });
    slowest = Math.max(slowest, performance.now() - t);
    check(rs, a, W, H, mode);
    const others = Math.max(...rs.filter((_, i) => i !== focus).map(area));
    assert.ok(area(rs[focus]) > others * 1.25, `${mode} focus ${focus} of ${a.map((x) => x.toFixed(2))}: ${area(rs[focus]) / others}`);
    const before = layout(a, W, H, { mode });
    assert.ok(area(rs[focus]) >= area(before[focus]) * 0.999, `${mode}: focusing never makes it smaller`);
  }
  console.log('slowest focused layout', slowest.toFixed(0), 'ms');
});

test('any number of videos is laid out, whole and quickly', () => {
  let slowest = 0;
  for (const mix of [(i) => [1.5, 1.4988][+(i % 7 === 3)], (i) => [WIDE, TALL, 1, 2.39, 4 / 3][i % 5], () => TALL])
    for (const n of [30, 36, 38, 39, 40, 41, 45, 48, 49, 60, 100, 200, 400]) for (const mode of ['fit', 'crop', 'even']) for (const focus of [-1, 3]) {
      const a = Array.from({ length: n }, (_, i) => mix(i)), t = performance.now(), rs = layout(a, W, H, { mode, focus });
      slowest = Math.max(slowest, performance.now() - t);
      if (n <= 60) check(rs, a, W, H, mode); else rs.forEach((r, i) => assert.ok(r.w > 0 && r.h > 0 && r.x > -0.01 && r.y > -0.01 && r.x + r.w < W + 0.01 && r.y + r.h < H + 0.01, `${n} ${mode} ${i}`));
      assert.ok(coverage(rs) > (mode === 'crop' ? 0.999 : 0.3), `${n} ${mode} covers ${coverage(rs)}`);
      if (focus >= 0) assert.ok(area(rs[3]) > 1.25 * Math.max(...rs.filter((_, i) => i !== 3).map(area)), `${n} ${mode} focus`);
    }
  // many of one shape: as good as the best plain grid
  for (const n of [27, 39, 40, 47]) for (const mode of ['fit', 'even']) {
    const rs = layout(Array(n).fill(1.5), W, H, { mode });
    let best = 0;
    for (let c = 1; c <= n; c++) best = Math.max(best, Math.min(W / c, (H / Math.ceil(n / c)) * 1.5) ** 2 / 1.5);
    assert.ok(coverage(rs) >= (best * n) / (W * H) * 0.995, `${n} ${mode}: ${coverage(rs)} of ${(best * n) / (W * H)}`);
  }
  console.log('slowest large layout', slowest.toFixed(0), 'ms');
});
