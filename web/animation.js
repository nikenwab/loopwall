'use strict';
/*
 * Plays GIF, animated WebP, APNG and AVIF on a canvas that answers to the same
 * names as a <video> (play, pause, currentTime, duration, ...), so the rest of
 * the player treats both alike. createStill, below, does so for still pictures.
 */
window.createAnimation = function () {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  let decoder = null, ends = [], total = 0, width = 0, height = 0;
  let paused = true, at = 0, since = 0, raf = 0, shown = -1, busy = false, dead = false;

  const now = () => (paused || !total ? at : (at + (performance.now() - since) / 1000) % total);
  const frameAt = (t) => {
    let lo = 0, hi = ends.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (ends[m] > t) hi = m; else lo = m + 1; }
    return lo;
  };
  async function draw() {
    const i = frameAt(now());
    if (busy || dead || i === shown || !total) return;
    busy = true;
    try {
      const { image } = await decoder.decode({ frameIndex: i });
      if (!dead) { ctx.clearRect(0, 0, width, height); ctx.drawImage(image, 0, 0, width, height); shown = i; }
      image.close();
    } catch { /* damaged frame: keep the last good one */ shown = i; }
    busy = false;
    if (paused && !dead && frameAt(now()) !== shown) draw(); // skipped while decoding
  }
  const tick = () => {
    const t = at + (performance.now() - since) / 1000;
    if (total && t >= total) { // a <video> only says 'ended' when it isn't looping; this always does
      at = t % total;
      since = performance.now();
      canvas.dispatchEvent(new Event('ended'));
    }
    draw();
    raf = paused || dead ? 0 : requestAnimationFrame(tick);
  };

  Object.defineProperties(canvas, {
    videoWidth: { get: () => width },
    videoHeight: { get: () => height },
    duration: { get: () => total },
    paused: { get: () => paused },
    currentTime: { get: now, set: (t) => { at = Math.min(Math.max(0, t), Math.max(0, total - 0.001)); since = performance.now(); draw(); } },
  });
  Object.assign(canvas, {
    isAnimation: true, muted: true, volume: 1, loop: true, webkitAudioDecodedByteCount: 0,
    play() { if (paused) { paused = false; since = performance.now(); if (!raf) raf = requestAnimationFrame(tick); } return Promise.resolve(); },
    pause() { at = now(); paused = true; cancelAnimationFrame(raf); raf = 0; },
    load() { dead = true; cancelAnimationFrame(raf); decoder?.close(); decoder = null; },
    async open(bytes, type) {
      try {
        decoder = new ImageDecoder({ data: bytes, type, preferAnimation: true });
        await decoder.tracks.ready;
        await decoder.completed;
        const n = decoder.tracks.selectedTrack.frameCount;
        if (n < 2) { canvas.still = true; throw new Error('one frame'); }
        // One pass over the frames to learn the timing, which allows skipping.
        let t = 0;
        for (let i = 0; i < n && !dead; i++) {
          const { image } = await decoder.decode({ frameIndex: i });
          if (!i) { width = canvas.width = image.displayWidth; height = canvas.height = image.displayHeight; ctx.drawImage(image, 0, 0); }
          const d = (image.duration || 0) / 1e6;
          ends.push((t += d <= 0.0105 ? 0.1 : d)); // same rule as browsers for "no delay"
          image.close();
        }
        if (dead) return;
        total = t;
        since = performance.now();
        canvas.dispatchEvent(new Event('loadedmetadata'));
      } catch { if (!dead) canvas.dispatchEvent(new Event('error')); }
    },
  });
  return canvas;
};

window.createStill = function () {
  const img = new Image();
  img.draggable = false;
  img.decoding = 'async';
  Object.defineProperties(img, {
    videoWidth: { get: () => img.naturalWidth },
    videoHeight: { get: () => img.naturalHeight },
    duration: { get: () => 0 },
    paused: { get: () => false },
    currentTime: { get: () => 0, set: () => {} },
  });
  const forget = () => { if (img.src.startsWith('blob:')) URL.revokeObjectURL(img.src); };
  Object.assign(img, {
    isStill: true, muted: true, volume: 1, loop: true, webkitAudioDecodedByteCount: 0,
    play: () => Promise.resolve(), pause() {}, load() {},
    open(url) { img.src = url; },
  });
  img.addEventListener('load', () => { forget(); img.dispatchEvent(new Event('loadedmetadata')); });
  return img;
};
