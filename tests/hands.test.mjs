import { strict as assert } from 'node:assert';
import test from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';
import { Hands } from '../hands.js';

// Simulate stream, display and worker clocks independently. No camera or model.
const hand = Array.from({ length: 21 }, (_, i) => ({ x: 0.7, y: i ? 0.4 : 0.6 }));
function rig(t, { worker = true, ready = true, mobile = true, bitmap } = {}) {
  let now = 0,
    draw,
    decoded;
  const frames = [],
    errors = [],
    requests = [],
    workers = [],
    sources = [];
  class Worker {
    constructor() {
      workers.push(this);
    }
    postMessage(data, transfer) {
      if (data.init) {
        if (ready) queueMicrotask(() => this.reply({ ready: true }));
      } else requests.push({ data, transfer });
    }
    reply(data) {
      this.onmessage?.({ data });
    }
    terminate() {
      this.stopped = true;
    }
  }
  const ctx = {
    drawImage: (...args) => sources.push(args),
    getImageData: (x, y, width, height) => ({
      width,
      height,
      data: new Uint8ClampedArray(width * height * 4),
    }),
  };
  const globals = {
    window: new EventTarget(),
    document: { createElement: () => ({ getContext: () => ctx }) },
    performance: { now: () => now },
    isSecureContext: true,
    navigator: { maxTouchPoints: mobile ? 5 : 0 },
    OffscreenCanvas: class {},
    Worker: worker ? Worker : undefined,
    createImageBitmap: bitmap,
    requestAnimationFrame: (fn) => (draw = fn),
    cancelAnimationFrame: () => {
      draw = null;
    },
  };
  t.after(() => tracker.stop());
  for (const [name, value] of Object.entries(globals)) {
    const before = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (before) Object.defineProperty(globalThis, name, before);
      else delete globalThis[name];
    });
  }
  const video = {
    readyState: 2,
    videoWidth: 1080,
    videoHeight: 1920,
    currentTime: 0,
    plays: 0,
    setAttribute() {},
    play() {
      this.paused = false;
      this.plays++;
      return Promise.resolve();
    },
    pause() {
      this.paused = true;
    },
    requestVideoFrameCallback(cb) {
      decoded = cb;
      return 1;
    },
    cancelVideoFrameCallback() {
      decoded = null;
    },
  };
  const track = Object.assign(new EventTarget(), {
    stop() {
      this.stopped = true;
    },
  });
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] };
  const model = {
    detectForVideo(canvas) {
      this.canvas = canvas;
      return { landmarks: [hand] };
    },
    close() {
      this.closed = true;
    },
  };
  const tracker = new Hands(
    video,
    (frame) => frames.push(frame),
    (e) => errors.push(e),
    async () => stream
  );
  tracker._createDetector = async () => model;
  const tick = (dt = 40, fresh = true) => {
    now += dt;
    if (fresh) decoded?.();
    draw?.(now);
  };
  return { tracker, track, video, workers, requests, frames, errors, model, tick, sources, ctx };
}

test('Portrait capture keeps display orientation and aspect, even with no ImageBitmap and frozen currentTime', async (t) => {
  const { tracker, tick, video, sources, workers, requests, frames } = rig(t);
  await tracker.start();
  assert.ok(video.playsInline && video.autoplay && video.muted);
  tick();
  const { data, transfer } = requests[0];
  assert.deepEqual([data.width, data.height], [360, 640]);
  assert.deepEqual(sources[0], [video, 0, 0, 360, 640]);
  assert.equal(transfer[0], data.pixels.buffer);
  workers[0].reply({ landmarks: [hand] });
  assert.equal(frames[0][0].side, 'left');
  assert.ok(Math.abs(frames[0][0].palmX - 0.3) < 0.001);
  tick(40, false);
  assert.equal(requests.length, 1, 'do not replay stale frames');
  tick();
  tick();
  assert.equal(requests.length, 2, 'at most one in-flight frame');
  workers[0].reply({ landmarks: [] });
  assert.deepEqual(frames[1], []);
  tick();
  video.videoWidth = 1920;
  video.videoHeight = 1080;
  workers[0].reply({ landmarks: [hand] });
  assert.equal(frames.length, 2, 'old orientation dropped');
  tick();
  assert.deepEqual(sources.at(-1).slice(1), [0, 0, 640, 360]);
});

test('Skip a transient video buffer failure and drop excessively late predictions', async (t) => {
  const { tracker, tick, workers, ctx, errors, frames, requests } = rig(t);
  await tracker.start();
  const draw = ctx.drawImage;
  ctx.drawImage = () => {
    throw new DOMException('No decoded frame', 'InvalidStateError');
  };
  tick();
  assert.equal(requests.length, 0);
  ctx.drawImage = draw;
  tick();
  tick(600);
  workers[0].reply({ landmarks: [hand] });
  assert.equal(frames.length, 0);
  tick();
  workers[0].reply({ landmarks: [hand] });
  assert.equal(frames.length, 1);
  assert.deepEqual(errors, []);
});

test('Worker fails after startup: infer locally without reopening camera and ignore stale replies', async (t) => {
  const { tracker, tick, track, workers, frames, errors, model } = rig(t);
  await tracker.start();
  tick();
  const stale = workers[0].onmessage;
  workers[0].reply({ error: 'No worker WebGL' });
  await flush();
  assert.ok(workers[0].stopped && !track.stopped);
  stale({ data: { landmarks: [] } });
  tick();
  assert.equal(frames.length, 1);
  assert.equal(frames[0][0].side, 'left');
  assert.equal(model.canvas.height, 640);
  assert.deepEqual(errors, []);
  tracker.stop();
  assert.ok(track.stopped && model.closed);
});

test('A rejected bitmap also recovers on the local canvas', async (t) => {
  const { tracker, tick, video, workers, frames } = rig(t, {
    mobile: false,
    bitmap: async () => {
      throw new Error('unsupported video');
    },
  });
  video.videoWidth = 640;
  video.videoHeight = 480;
  await tracker.start();
  tick();
  await flush();
  tick();
  assert.ok(workers[0].stopped);
  assert.equal(frames.length, 1);
});

test('A late bitmap from before stop never reaches the next worker', async (t) => {
  const pending = Promise.withResolvers();
  const { tracker, video, tick, requests, workers } = rig(t, {
    mobile: false,
    bitmap: () => pending.promise,
  });
  video.videoWidth = 640;
  video.videoHeight = 480;
  await tracker.start();
  tick();
  tracker.stop();
  await tracker.start();
  let closed = false;
  pending.resolve({
    close() {
      closed = true;
    },
  });
  await flush();
  assert.ok(closed && workers[0].stopped && !workers[1].stopped);
  assert.equal(requests.length, 0);
});

test('Recover both blocked worker startup and silent frame timeout', async (t) => {
  for (const ready of [false, true]) {
    await t.test(ready ? 'inference' : 'startup', async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const { tracker, workers, tick, frames, errors } = rig(t, { ready });
      const starting = tracker.start();
      await flush();
      if (ready) tick();
      t.mock.timers.tick(13000);
      await flush();
      await starting;
      assert.ok(workers[0].stopped);
      tick();
      assert.equal(frames.length, 1);
      assert.deepEqual(errors, []);
    });
  }
});

test('No worker: resume a paused video, use currentTime without frame callbacks and fail on a genuine freeze', async (t) => {
  const { tracker, tick, video, track, frames, errors } = rig(t, { worker: false });
  delete video.requestVideoFrameCallback;
  await tracker.start();
  tick();
  video.pause();
  tick();
  assert.equal(video.plays, 2);
  video.currentTime += 0.04;
  tick();
  assert.equal(frames.length, 2);
  tick(6100);
  assert.ok(track.stopped);
  assert.match(errors[0].message, /preview stopped/);
});

test('A late model load after stop is released and cannot replace a new session', async (t) => {
  const { tracker, workers, tick, frames, errors } = rig(t);
  await tracker.start();
  const loading = Promise.withResolvers();
  tracker._createDetector = () => loading.promise;
  tick();
  workers[0].onmessageerror();
  tracker.stop();
  await tracker.start();
  let closed = false;
  loading.resolve({
    close() {
      closed = true;
    },
  });
  await flush();
  tick();
  workers[1].reply({ landmarks: [hand] });
  assert.ok(closed && !tracker.detector);
  assert.equal(frames.length, 1);
  assert.deepEqual(errors, []);
});

test('Stopping during a permission prompt releases any late stream', async (t) => {
  const { tracker, video, workers } = rig(t);
  const permission = Promise.withResolvers();
  tracker.source = () => permission.promise;
  const start = tracker.start();
  tracker.stop();
  await assert.rejects(start, { name: 'AbortError' });
  let stopped = false;
  permission.resolve({
    getTracks: () => [
      {
        stop() {
          stopped = true;
        },
      },
    ],
  });
  await flush();
  assert.ok(stopped && !video.srcObject && !workers.length);
});

test('mobile motion uses capture intervals even with uneven worker delays', async (t) => {
  const { tracker, tick, workers } = rig(t);
  const times = [];
  tracker.onFrame = (_, time) => times.push(time);
  await tracker.start();
  tick(40);
  tick(80);
  workers[0].reply({ landmarks: [hand] });
  tick(20);
  tick(10);
  workers[0].reply({ landmarks: [hand] });
  assert.deepEqual(times, [40, 140]);
});

test('repeatedly stale worker results switch to local detection on the same phone stream', async (t) => {
  const { tracker, tick, workers, frames } = rig(t);
  await tracker.start();
  for (let i = 0; i < 3; i++) {
    tick(40);
    tick(420);
    workers[0].reply({ landmarks: [hand] });
  }
  await flush();
  assert.equal(frames.length, 0);
  assert.ok(workers[0].stopped);
  tick(50);
  assert.equal(frames[0][0].side, 'left');
});

test('a 10 fps camera does not repeat frames just because the mobile video clock advances', async (t) => {
  const { tracker, video, tick, workers, requests } = rig(t);
  await tracker.start();
  for (let i = 0; i < 15; i++) {
    video.currentTime += .05;
    tick(50, i % 2 === 0);
    assert.equal(requests.length, 1 + Math.floor(i/2));
    if (i % 2 === 0) workers[0].reply({landmarks: [hand]});
  }
  // A camera whose frame callbacks stop entirely can still track by time.
  video.currentTime += .25;
  tick(250,false);
  assert.equal(requests.length, 9);
});
