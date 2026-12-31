/*
 * Layout engine: given each video's aspect ratio and the screen size, find the
 * arrangement that makes every video as large as possible.
 *
 * The screen is cut in two, then each piece is cut in two again, until every
 * video has its own piece. A search over all such cuts (on a coarse grid)
 * finds the best arrangement; the cut positions are then fine-tuned exactly.
 *
 * "Best" is the largest average of log(area). Doubling a small video counts
 * the same as doubling a big one, so none is sacrificed to enlarge another.
 *
 * mode 'fit'  - whole frame always visible, black where shapes don't meet
 * mode 'crop' - no black at all, trimming as little of each video as possible
 * mode 'even' - whole frame always visible, every video exactly the same area,
 *               and that area as large as will fit (see evenLayout)
 *
 * `focus` names one video that should get about FOCUS_SHARE of the picture
 * area, in any mode. Its size then counts for more in the score than the rest.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LoopwallLayout = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const CROP_PENALTY = 2;
  const FOCUS_SHARE = 0.62;
  const FOCUS_LEAD = 1.8; // the rest gain nothing from growing past 1/1.8 of it
  const ALL_SUBSETS_MAX = 7; // up to here every grouping is tried
  const SEARCH_MAX = 48;     // beyond this, plain rows: the search would take too long

  // What a cell of this size is worth to video i. asp.weight says how much each
  // video's size counts (1 for all but the focused one), asp.cap the area past
  // which more is worth nothing (only set for the others, while one is focused).
  function valueOf(asp, i, w, h, mode) {
    if (w <= 0 || h <= 0) return -Infinity;
    const c = w / h, visible = c > asp[i] ? asp[i] / c : c / asp[i];
    const area = mode === 'crop' ? w * h : w * h * visible;
    return asp.weight[i] * Math.log(Math.min(area, asp.cap[i])) + (mode === 'crop' ? CROP_PENALTY * Math.log(visible) : 0);
  }

  // ---- trees: { i } is a video, { dir:'row'|'col', r, a, b } is a cut ----

  function evalTree(t, w, h, asp, mode) {
    if (t.i !== undefined) return valueOf(asp, t.i, w, h, mode);
    return t.dir === 'row'
      ? evalTree(t.a, w * t.r, h, asp, mode) + evalTree(t.b, w * (1 - t.r), h, asp, mode)
      : evalTree(t.a, w, h * t.r, asp, mode) + evalTree(t.b, w, h * (1 - t.r), asp, mode);
  }

  const cloneTree = (t) =>
    t.i !== undefined ? { i: t.i } : { dir: t.dir, r: t.r, a: cloneTree(t.a), b: cloneTree(t.b) };

  function cuts(t, out = []) {
    if (t.i === undefined) { out.push(t); cuts(t.a, out); cuts(t.b, out); }
    return out;
  }

  // Set cuts so that neighbours meet with no gap; returns the group's aspect.
  function tighten(t, asp) {
    if (t.i !== undefined) return asp[t.i];
    const p = tighten(t.a, asp), q = tighten(t.b, asp);
    if (t.dir === 'row') { t.r = p / (p + q); return p + q; }
    t.r = q / (p + q);
    return (p * q) / (p + q);
  }

  // Nudge the cuts in random directions, keeping what helps. The score has no
  // false peaks for a given tree in fit mode, so this homes in on the optimum.
  function polish(t, w, h, asp, mode, rounds, rnd) {
    const nodes = cuts(t), n = nodes.length;
    let best = evalTree(t, w, h, asp, mode);
    let step = 0.04;
    const old = new Float64Array(n);
    for (let k = 0; k < rounds; k++) {
      let improved = false;
      for (let d = 0; d < 2 * n + 4; d++) {
        for (let i = 0; i < n; i++) old[i] = nodes[i].r;
        for (let i = 0; i < n; i++) {
          const move = d < 2 * n ? (i === d >> 1 ? (d & 1 ? 1 : -1) : 0) : rnd() * 2 - 1;
          nodes[i].r = Math.min(0.995, Math.max(0.005, old[i] + move * step));
        }
        const v = evalTree(t, w, h, asp, mode);
        if (v > best + 1e-12 * Math.abs(best)) { best = v; improved = true; }
        else for (let i = 0; i < n; i++) nodes[i].r = old[i];
      }
      if (!improved) { step *= 0.5; if (step < 1e-6) break; }
    }
    return best;
  }

  // ---- search ----

  function bestCut(A, B, G, w, h) {
    let v = -Infinity, dir = 'row', k = 1;
    for (let c = 1; c < w; c++) {
      const s = A[(c - 1) * G + h - 1] + B[(w - c - 1) * G + h - 1];
      if (s > v) { v = s; dir = 'row'; k = c; }
    }
    for (let c = 1; c < h; c++) {
      const s = A[(w - 1) * G + c - 1] + B[(w - 1) * G + h - c - 1];
      if (s > v) { v = s; dir = 'col'; k = c; }
    }
    return { v, dir, k };
  }

  // `splits(set)` lists the ways to divide a group; `leaf(set)` its lone video.
  function search(groups, whole, splits, leaf, asp, W, H, mode, G, keep) {
    const V = new Map();
    for (const s of groups) {
      const T = new Float64Array(G * G).fill(-Infinity);
      const i = leaf(s);
      if (i >= 0) {
        for (let w = 1; w <= G; w++)
          for (let h = 1; h <= G; h++)
            T[(w - 1) * G + h - 1] = valueOf(asp, i, (w / G) * W, (h / G) * H, mode);
      } else if (s !== whole) {
        for (const [p, q] of splits(s)) {
          const A = V.get(p), B = V.get(q);
          for (let w = 1; w <= G; w++) {
            const row = (w - 1) * G;
            for (let h = 1; h <= G; h++) {
              let v = T[row + h - 1];
              for (let c = 1; c < w; c++) {
                const x = A[(c - 1) * G + h - 1] + B[(w - c - 1) * G + h - 1];
                if (x > v) v = x;
              }
              for (let c = 1; c < h; c++) {
                const x = A[row + c - 1] + B[row + h - c - 1];
                if (x > v) v = x;
              }
              T[row + h - 1] = v;
            }
          }
        }
      }
      V.set(s, T);
    }

    function build(s, w, h) {
      const i = leaf(s);
      if (i >= 0) return { i };
      let best = null;
      for (const [p, q] of splits(s)) {
        const c = bestCut(V.get(p), V.get(q), G, w, h);
        if (c.v === -Infinity) continue; // too many videos for this little space
        if (!best || c.v > best.v + 1e-9 * Math.abs(best.v)) best = { ...c, p, q };
      }
      return fromCut(best, w, h);
    }
    function fromCut(c, w, h) {
      return c.dir === 'row'
        ? { dir: 'row', r: c.k / w, a: build(c.p, c.k, h), b: build(c.q, w - c.k, h) }
        : { dir: 'col', r: c.k / h, a: build(c.p, w, c.k), b: build(c.q, w, h - c.k) };
    }

    if (leaf(whole) >= 0) return [{ i: leaf(whole) }];
    return splits(whole)
      .map(([p, q]) => ({ ...bestCut(V.get(p), V.get(q), G, G, G), p, q }))
      .filter((c) => c.v > -Infinity)
      .sort((x, y) => y.v - x.v)
      .slice(0, keep)
      .map((c) => fromCut(c, G, G));
  }

  function searchSubsets(asp, W, H, mode, G) {
    const n = asp.length, whole = (1 << n) - 1;
    const groups = [];
    for (let s = 1; s <= whole; s++) groups.push(s);
    const leaf = (s) => (s & (s - 1) ? -1 : 31 - Math.clz32(s));
    const memo = new Map();
    const splits = (s) => {
      if (memo.has(s)) return memo.get(s);
      const low = s & -s, out = [];
      for (let p = (s - 1) & s; p; p = (p - 1) & s) if (p & low) out.push([p, s ^ p]);
      memo.set(s, out);
      return out;
    };
    return search(groups, whole, splits, leaf, asp, W, H, mode, G, 10);
  }

  // Many videos: keep them in a fixed order and only try contiguous groups.
  function searchOrdered(order, asp, W, H, mode, G) {
    const n = order.length, id = (i, j) => i * 256 + j;
    const groups = [];
    for (let len = 1; len <= n; len++) for (let i = 0; i + len <= n; i++) groups.push(id(i, i + len));
    const leaf = (s) => ((s & 255) - (s >> 8) === 1 ? order[s >> 8] : -1);
    const splits = (s) => {
      const i = s >> 8, j = s & 255, out = [];
      for (let m = i + 1; m < j; m++) out.push([id(i, m), id(m, j)]);
      return out;
    };
    return search(groups, id(0, n), splits, leaf, asp, W, H, mode, G, 4);
  }

  // ---- turning a tree into rectangles ----

  // Fit mode: pull neighbours together so black collects at the screen edges.
  function pack(t, w, h, asp) {
    if (t.i !== undefined) {
      const a = asp[t.i], pw = Math.min(w, h * a, Math.sqrt(asp.cap[t.i] * a));
      return { w: pw, h: pw / a, items: [{ i: t.i, x: 0, y: 0, w: pw, h: pw / a }] };
    }
    const row = t.dir === 'row';
    const A = pack(t.a, row ? w * t.r : w, row ? h : h * t.r, asp);
    const B = pack(t.b, row ? w * (1 - t.r) : w, row ? h : h * (1 - t.r), asp);
    const W = row ? A.w + B.w : Math.max(A.w, B.w);
    const H = row ? Math.max(A.h, B.h) : A.h + B.h;
    const put = (p, x, y) => p.items.map((q) => ({ ...q, x: q.x + x, y: q.y + y }));
    return {
      w: W, h: H,
      items: row
        ? [...put(A, 0, (H - A.h) / 2), ...put(B, A.w, (H - B.h) / 2)]
        : [...put(A, (W - A.w) / 2, 0), ...put(B, (W - B.w) / 2, A.h)],
    };
  }

  function cells(t, x, y, w, h, out) {
    if (t.i !== undefined) out.push({ i: t.i, x, y, w, h });
    else if (t.dir === 'row') { cells(t.a, x, y, w * t.r, h, out); cells(t.b, x + w * t.r, y, w * (1 - t.r), h, out); }
    else { cells(t.a, x, y, w, h * t.r, out); cells(t.b, x, y + h * t.r, w, h * (1 - t.r), out); }
    return out;
  }

  // Same-shaped videos are interchangeable: seat them in the order they loaded.
  function restoreOrder(items, asp) {
    const byShape = new Map();
    for (const it of items) {
      if (asp.weight[it.i] !== 1) continue; // the focused one has its own place
      const key = asp[it.i].toFixed(3);
      if (!byShape.has(key)) byShape.set(key, []);
      byShape.get(key).push(it);
    }
    for (const g of byShape.values()) {
      const ids = g.map((q) => q.i).sort((a, b) => a - b);
      g.sort((p, q) => (Math.abs(p.y - q.y) > 0.005 ? p.y - q.y : p.x - q.x)).forEach((q, k) => { q.i = ids[k]; });
    }
  }

  // Orders worth trying: as loaded and by shape. With a focused video, by shape
  // with that one at the end (beside the rest) and in the middle (among them).
  function orders(asp) {
    const ids = asp.map((_, i) => i), byShape = [...ids].sort((p, q) => asp[p] - asp[q] || p - q);
    const f = asp.weight.findIndex((x) => x !== 1);
    if (f < 0) return [ids, byShape];
    const rest = byShape.filter((i) => i !== f), half = rest.length >> 1;
    return [[f, ...rest], [...rest.slice(0, half), f, ...rest.slice(half)]];
  }

  // Plain grids, each as rows of item numbers. The search works on a coarse
  // raster and can miss these once there are many videos.
  function grids(asp) {
    const out = [];
    for (const o of orders(asp))
      for (let c = 1; c <= o.length; c++)
        out.push(Array.from({ length: Math.ceil(o.length / c) }, (_, r) => o.slice(r * c, (r + 1) * c)));
    return out;
  }
  function gridTree(rows) {
    const chain = (list, dir, room) => list.length === 1 ? list[0] : { dir, r: 1 / room, a: list[0], b: chain(list.slice(1), dir, room - 1) };
    return chain(rows.map((r) => chain(r.map((i) => ({ i })), 'row', r.length)), 'col', rows.length);
  }

  function searchLayout(asp, W, H, mode) {
    const n = asp.length;
    let trees;
    if (n <= ALL_SUBSETS_MAX) trees = searchSubsets(asp, W, H, mode, n <= 5 ? 24 : 18);
    else {
      const G = n <= 14 ? 24 : n <= 26 ? 18 : 12;
      trees = orders(asp).flatMap((o) => searchOrdered(o, asp, W, H, mode, G));
      const plain = grids(asp).map(gridTree).map((t) => ({ t, v: evalTree(t, W, H, asp, mode) }));
      trees.push(...plain.sort((p, q) => q.v - p.v).slice(0, 3).map((p) => p.t));
    }

    let seed = 1;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    let best = null, bestV = -Infinity;
    const rounds = n <= 8 ? 120 : 60;
    for (const t of trees) {
      const tight = cloneTree(t);
      tighten(tight, asp);
      for (const c of [t, tight]) {
        const v = polish(c, W, H, asp, mode, rounds, rnd);
        if (best === null || v > bestV + 1e-7 * Math.abs(bestV)) { bestV = v; best = c; }
      }
    }

    let items;
    if (mode === 'crop') items = cells(best, 0, 0, W, H, []);
    else {
      const p = pack(best, W, H, asp);
      const s = Math.min(W / p.w, H / p.h);
      const ox = (W - p.w * s) / 2, oy = (H - p.h * s) / 2;
      items = p.items.map((q) => ({ i: q.i, x: ox + q.x * s, y: oy + q.y * s, w: q.w * s, h: q.h * s }));
    }
    return items;
  }

  // ---- mode 'even' ----

  // With equal areas every video's proportions are fixed, so this is a packing
  // problem: join the frames side by side or stacked, keep only the compact
  // outcomes for each group, and take the one that scales up the most.

  function compact(list, limit) {
    list.sort((p, q) => p.w - q.w || p.h - q.h);
    const out = [];
    for (const s of list) if (!out.length || s.h < out[out.length - 1].h - 1e-9) out.push(s);
    if (out.length <= limit) return out;
    return Array.from({ length: limit }, (_, k) => out[Math.round((k * (out.length - 1)) / (limit - 1))]);
  }

  function evenLayout(asp, W, H) {
    const n = asp.length;
    const leafShape = (i) => { const k = Math.sqrt(asp.weight[i]); return { i, w: k * Math.sqrt(asp[i]), h: k / Math.sqrt(asp[i]) }; };
    const join = (A, B, out) => {
      for (const a of A) for (const b of B) {
        out.push({ dir: 'row', a, b, w: a.w + b.w, h: Math.max(a.h, b.h) });
        out.push({ dir: 'col', a, b, w: Math.max(a.w, b.w), h: a.h + b.h });
      }
    };
    let finals = [];

    if (n <= ALL_SUBSETS_MAX) {
      const S = [null];
      for (let s = 1; s < 1 << n; s++) {
        if (!(s & (s - 1))) { S.push([leafShape(31 - Math.clz32(s))]); continue; }
        const list = [], low = s & -s;
        for (let p = (s - 1) & s; p; p = (p - 1) & s) if (p & low) join(S[p], S[s ^ p], list);
        S.push(compact(list, 48));
      }
      finals = S[(1 << n) - 1];
    } else {
      const limit = n <= 14 ? 32 : n <= 24 ? 16 : n <= 34 ? 8 : 5;
      for (const order of orders(asp)) {
        const S = order.map((i) => { const row = []; row[1] = [leafShape(i)]; return row; });
        for (let len = 2; len <= n; len++)
          for (let i = 0; i + len <= n; i++) {
            const list = [];
            for (let m = 1; m < len; m++) join(S[i][m], S[i + m][len - m], list);
            S[i][len] = compact(list, limit);
          }
        finals.push(...S[0][n]);
      }
      const chain = (list, dir) => list.reduce((a, b) => dir === 'row'
        ? { dir, a, b, w: a.w + b.w, h: Math.max(a.h, b.h) } : { dir, a, b, w: Math.max(a.w, b.w), h: a.h + b.h });
      finals.push(...grids(asp).map((rows) => chain(rows.map((r) => chain(r.map(leafShape), 'row')), 'col')));
    }

    const scale = (s) => Math.min(W / s.w, H / s.h);
    const best = finals.reduce((p, q) => {
      const d = scale(q) - scale(p);
      return d > 1e-9 || (d > -1e-9 && q.w * q.h < p.w * p.h) ? q : p;
    });
    const k = scale(best), items = [];
    (function place(s, x, y) {
      if (s.i !== undefined) items.push({ i: s.i, x, y, w: s.w * k, h: s.h * k });
      else if (s.dir === 'row') {
        place(s.a, x, y + ((s.h - s.a.h) * k) / 2);
        place(s.b, x + s.a.w * k, y + ((s.h - s.b.h) * k) / 2);
      } else {
        place(s.a, x + ((s.w - s.a.w) * k) / 2, y);
        place(s.b, x + ((s.w - s.b.w) * k) / 2, y + s.a.h * k);
      }
    })(best, (W - best.w * k) / 2, (H - best.h * k) / 2);
    return items;
  }

  // ---- very many videos ----

  // Fill rows with neighbours in shape, trying every number of rows. A focused
  // one takes the left side and the rest share what remains.
  function rowsLayout(asp, W, H, mode, focus) {
    const items = [];
    let left = 0;
    if (focus >= 0) {
      const w = Math.min(H * asp[focus], FOCUS_SHARE * W), h = mode === 'crop' ? H : w / asp[focus];
      items.push({ i: focus, x: 0, y: (H - h) / 2, w, h });
      left = w;
    }
    const ids = asp.map((_, i) => i).filter((i) => i !== focus).sort((p, q) => asp[p] - asp[q] || p - q);
    const total = ids.reduce((s, i) => s + asp[i], 0), room = W - left;
    let best = null;
    for (let n = 1; n <= ids.length; n++) {
      const rows = Array.from({ length: n }, () => ({ ids: [], sum: 0 }));
      let sum = 0;
      for (const i of ids) {
        const r = rows[Math.min(n - 1, Math.floor(((sum + asp[i] / 2) / total) * n))];
        r.ids.push(i); r.sum += asp[i]; sum += asp[i];
      }
      const used = rows.filter((r) => r.ids.length);
      const tall = used.reduce((s, r) => s + room / r.sum, 0); // height if every row spans the width
      const share = tall > H ? H / tall : tall / H;
      if (!best || share > best.share) best = { used, tall, share };
    }
    const k = Math.min(1, H / best.tall);
    let y = mode === 'crop' ? 0 : (H - best.tall * k) / 2;
    for (const r of best.used) {
      const h = (room / r.sum) * (mode === 'crop' ? H / best.tall : k), wide = mode === 'crop' ? room / r.sum : h;
      let x = left + (room - r.sum * wide) / 2;
      for (const i of r.ids) { items.push({ i, x, y, w: asp[i] * wide, h }); x += asp[i] * wide; }
      y += h;
    }
    if (mode !== 'even') return items;
    // Equal areas: shrink each, in its place, to the size of the smallest.
    const least = Math.min(...items.filter((q) => q.i !== focus).map((q) => q.w * q.h));
    return items.map((q) => { const s = q.i === focus ? 1 : Math.sqrt(least / (q.w * q.h)); return { i: q.i, x: q.x + (q.w * (1 - s)) / 2, y: q.y + (q.h * (1 - s)) / 2, w: q.w * s, h: q.h * s }; });
  }

  function layout(aspects, width, height, opts = {}) {
    const mode = opts.mode === 'crop' || opts.mode === 'even' ? opts.mode : 'fit';
    const n = aspects.length;
    if (!n || !(width > 0) || !(height > 0)) return [];
    const asp = aspects.map((a) => (a > 0 && isFinite(a) ? a : 16 / 9));

    // Work in units where an equal share of the screen has area 1.
    const unit = Math.sqrt((width * height) / n), W = width / unit, H = height / unit;

    const focus = n > 1 && opts.focus >= 0 && opts.focus < n ? opts.focus : -1;
    asp.weight = asp.map((_, i) => (i === focus ? (FOCUS_SHARE / (1 - FOCUS_SHARE)) * (n - 1) : 1));
    asp.cap = asp.map(() => Infinity);
    if (focus >= 0) {
      const alone = mode === 'crop' ? W * H : Math.min(W, H * asp[focus]) ** 2 / asp[focus];
      const cap = Math.min(alone, FOCUS_SHARE * W * H) / FOCUS_LEAD;
      asp.cap = asp.map((_, i) => (i === focus ? Infinity : cap));
    }

    let items = n > SEARCH_MAX ? rowsLayout(asp, W, H, mode, focus) : mode === 'even' ? evenLayout(asp, W, H) : searchLayout(asp, W, H, mode);
    // Crop mode can't leave black, so a neighbour may still fill too much. Then
    // let the focused one count for more, at the price of trimming it further.
    for (let tries = 0; mode === 'crop' && focus >= 0 && n <= SEARCH_MAX && tries < 5; tries++) {
      const size = (it) => it.w * it.h;
      if (size(items.find((it) => it.i === focus)) > 1.4 * Math.max(...items.filter((it) => it.i !== focus).map(size))) break;
      asp.weight[focus] *= 1.6;
      items = searchLayout(asp, W, H, mode);
    }
    restoreOrder(items, asp);
    const out = new Array(n);
    for (const { i, x, y, w, h } of items) out[i] = { x: x * unit, y: y * unit, w: w * unit, h: h * unit };
    return out;
  }

  return { layout };
});
