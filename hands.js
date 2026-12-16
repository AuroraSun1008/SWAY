// The camera and the local model are only opened from Hands.start().
import { PoseTracker } from './poses.js';

const stopTracks = (stream) => stream?.getTracks().forEach((track) => track.stop());
const cancelled = () => new DOMException('Camera start cancelled.', 'AbortError');
const camera = (options) => navigator.mediaDevices.getUserMedia(options);

export async function createDetector() {
  const { FilesetResolver, HandLandmarker } = await import('./vendor/mediapipe/vision_bundle.mjs');
  const base = new URL('./vendor/mediapipe/', import.meta.url);
  const files = await FilesetResolver.forVisionTasks(new URL('wasm', base).href);
  return HandLandmarker.createFromOptions(files, {
    // A failed worker can mean OffscreenCanvas exists but has no WebGL.
    // Explicitly use a DOM canvas for the main-thread fallback in that case.
    canvas: globalThis.document?.createElement('canvas'),
    baseOptions: { modelAssetPath: new URL('hand_landmarker.task', base).href },
    runningMode: 'VIDEO',
    numHands: 2,
    minHandDetectionConfidence: 0.45,
    minHandPresenceConfidence: 0.45,
    minTrackingConfidence: 0.45,
  });
}

const messages = {
  NotAllowedError: 'Camera permission is off. Allow access in your browser and try again.',
  SecurityError: 'Open SWAY directly over HTTPS or localhost to use your camera.',
  NotReadableError: 'Camera unavailable. Close other camera apps and try again.',
  NotFoundError: 'No camera found. Connect a camera or use the pointer controls.',
  OverconstrainedError: 'No compatible camera found. Try another camera.',
};

// Cancel immediately on stop, even if the permission prompt hasn't been answered.
function pending(task, signal, ms, failure) {
  let cancel, timer;
  return new Promise((resolve, reject) => {
    cancel = () => reject(cancelled());
    timer = setTimeout(() => reject(new Error(failure)), ms);
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
    Promise.resolve(task).then(resolve, reject);
  }).finally(() => {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
  });
}

// drawImage uses the same upright, uncropped source as the preview. Never
// mirror here. PoseTracker mirrors coordinates exactly once, after detection.
function capture(video) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  return (w, h, worker) => {
    const scale = Math.min(1, 640 / Math.max(w, h));
    const width = Math.round(w * scale),
      height = Math.round(h * scale);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    // WebKit can invalidate its current video buffer briefly on rotation
    // even while readyState still reports HAVE_CURRENT_DATA.
    try {
      ctx.drawImage(video, 0, 0, width, height);
    } catch (error) {
      if (error.name === 'InvalidStateError') return null;
      throw error;
    }
    return worker ? ctx.getImageData(0, 0, width, height) : canvas;
  };
}

export class Hands {
  constructor(video, onFrame, onError = () => {}, source = camera) {
    this.source = source;
    this.video = video;
    this.onFrame = onFrame;
    this.onError = onError;
    this.nextId = 0;
  }

  async start() {
    this.stop();
    if (!globalThis.isSecureContext) throw new Error(messages.SecurityError);
    if (this.source === camera && !navigator.mediaDevices?.getUserMedia)
      throw new Error('Camera support is unavailable. Try Chrome or Safari.');
    const { signal } = (this.session = new AbortController());
    const video = this.video;
    const fail = (message) => {
      if (signal.aborted) return;
      this.stop();
      this.onError(new Error(message));
    };
    const lost = () => fail('Camera disconnected. Reconnect it and try again.');
    window.addEventListener(
      'pagehide',
      () => {
        if (!signal.aborted) this.stop();
      },
      { signal, once: true }
    );
    try {
      const opening = this.source({
        audio: false,
        video: {
          facingMode: 'user',
          width: { ideal: 640 },
          height: { ideal: 480 },
          frameRate: { ideal: 30 },
        },
      }).then((stream) => {
        if (signal.aborted) stopTracks(stream);
        else this.stream = stream;
        return stream;
      });
      const stream = await pending(opening, signal, 30000, 'Camera timed out. Allow access and retry.');
      if (signal.aborted) throw cancelled();
      const track = stream.getVideoTracks()[0];
      if (!track || track.readyState === 'ended') throw new Error(messages.NotFoundError);
      track.addEventListener('ended', lost, { signal, once: true });
      video.muted = video.defaultMuted = video.autoplay = video.playsInline = true;
      video.setAttribute?.('webkit-playsinline', '');
      video.srcObject = stream;
      await pending(video.play(), signal, 7000, 'No camera preview. Try another camera.');
      if (signal.aborted) throw cancelled();
      await this._init(signal);
      if (signal.aborted) throw cancelled();
      this._loop(signal, fail, track);
    } catch (error) {
      if (signal.aborted) throw cancelled();
      this.stop();
      throw new Error(messages[error.name] || error.message || 'Camera failed to start.');
    }
  }

  async _init(signal) {
    // Offload inference so the audio controls and visuals can animate independently.
    if (globalThis.Worker && globalThis.OffscreenCanvas) {
      try {
        const worker = (this.worker = new Worker(new URL('./vendor/inference.js', import.meta.url)));
        const ready = new Promise((resolve, reject) => {
          worker.onmessage = ({ data }) => (data?.ready ? resolve() : reject());
          worker.onerror = worker.onmessageerror = reject;
          worker.postMessage({ init: true });
        });
        await pending(ready, signal, 12000, 'Worker startup timed out.');
        return;
      } catch {
        if (signal.aborted) throw cancelled();
        this._endWorker();
      }
    }
    await this._local(signal);
  }

  _createDetector() {
    return createDetector();
  }

  async _local(signal) {
    const loading = this._createDetector().then((detector) => {
      if (signal.aborted) detector.close();
      else this.detector = detector;
    });
    try {
      await pending(loading, signal, 25000, 'Tracking took too long to load. Please retry.');
    } catch {
      throw new Error('Could not load hand tracking. Retry or use the pointer controls.');
    }
  }

  _endWorker() {
    if (!this.worker) return;
    this.worker.onmessage = this.worker.onerror = this.worker.onmessageerror = null;
    this.worker.terminate();
    this.worker = null;
  }

  _loop(signal, fail, track) {
    const { video } = this;
    const mobile = navigator.maxTouchPoints > 0 || globalThis.matchMedia?.('(pointer: coarse)').matches;
    let read,
      poses,
      width,
      height,
      watchdog,
      callback,
      busy = false;
    let serial = 0,
      lastSerial = 0,
      decodedAt = -Infinity,
      lastTime = -1,
      sampled = -Infinity,
      stale = 0,
      active = performance.now(),
      resumed = -Infinity;
    const error = () => fail('Hand tracking stopped. Try turning the camera on again.');
    // Some mobile browsers round currentTime, even with new decoded frames.
    const decoded = () => {
      if (signal.aborted) return;
      serial++;
      decodedAt = performance.now();
      callback = video.requestVideoFrameCallback(decoded);
    };
    callback = video.requestVideoFrameCallback?.(decoded);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(watchdog);
        if (callback != null) video.cancelVideoFrameCallback?.(callback);
      },
      { once: true }
    );

    const accept = (landmarks) => {
      clearTimeout(watchdog);
      busy = false;
      // Drop a result captured before a phone rotation or long worker stall.
      const now = performance.now();
      if (signal.aborted || width !== video.videoWidth || height !== video.videoHeight) return;
      if (now - sampled > 400) {
        if (++stale === 3) fallback();
        return;
      }
      stale = 0;
      // Gesture speed follows the camera, not fluctuating inference latency.
      this.onFrame(poses.update(landmarks, width / height, sampled), sampled);
    };
    // An accepted worker startup doesn't guarantee frame transfer or inference
    // works. Keep the stream, switch once, never open a second camera.
    const fallback = async () => {
      if (signal.aborted || !this.worker) return;
      clearTimeout(watchdog);
      this._endWorker();
      busy = true;
      try {
        await this._local(signal);
        busy = false;
        active = performance.now();
        lastTime = -1;
      } catch {
        error();
      }
    };
    if (this.worker) {
      const worker = this.worker;
      worker.onerror = worker.onmessageerror = fallback;
      worker.onmessage = ({ data }) => {
        if (signal.aborted || this.worker !== worker) return;
        if (!Array.isArray(data?.landmarks)) return fallback();
        accept(data.landmarks);
      };
    }

    const tick = () => {
      if (signal.aborted) return;
      this.raf = requestAnimationFrame(tick);
      // The renderer may have spent most of the RAF interval drawing already.
      const now = performance.now();
      if (busy || now - sampled < (this.worker ? 25 : 32)) return;
      const w = video.videoWidth,
        h = video.videoHeight;
      // A live video clock can advance even while the same image is on
      // screen. Prefer decoded frames and allow a clock fallback if the
      // browser stops sending video callbacks.
      const stalled = serial === lastSerial && (now - decodedAt < 220 || video.currentTime === lastTime);
      if (video.paused || track.muted || video.readyState < 2 || !w || !h || stalled) {
        if (now - active > 6000) return fail('Camera preview stopped. Reopen the camera and try again.');
        if ((video.paused || now - active > 900) && now - resumed > 1000) {
          resumed = now;
          Promise.resolve(video.play()).catch(() => {});
        }
        return;
      }
      if (width !== w || height !== h) {
        width = w;
        height = h;
        poses = new PoseTracker(() => ++this.nextId);
      }
      sampled = now;
      lastTime = video.currentTime;
      lastSerial = serial;
      const worker = this.worker;
      try {
        // Avoid video ImageBitmap rotation bugs on phones. A bounded RGBA
        // buffer also works on engines that can't create/transfer bitmaps.
        const bitmap = worker && !mobile && w >= h && w <= 640 && globalThis.createImageBitmap;
        let frame;
        if (!bitmap) {
          read ||= capture(video);
          frame = read(w, h, worker);
          if (!frame) {
            if (now - active > 6000) error();
            return;
          }
        }
        active = now;
        if (worker) {
          busy = true;
          watchdog = setTimeout(fallback, 4000);
        }
        if (bitmap) {
          createImageBitmap(video)
            .then((frame) => {
              if (signal.aborted || this.worker !== worker) return frame.close();
              try {
                worker.postMessage({ frame, now }, [frame]);
              } catch (error) {
                frame.close();
                throw error;
              }
            })
            .catch(fallback);
        } else if (worker) {
          worker.postMessage({ pixels: frame.data, width: frame.width, height: frame.height, now }, [
            frame.data.buffer,
          ]);
        } else accept(this.detector.detectForVideo(frame, now).landmarks);
      } catch {
        if (worker) fallback();
        else error();
      }
    };
    this.raf = requestAnimationFrame(tick);
  }

  stop() {
    if (!this.session) return;
    this.session.abort();
    this.session = null;
    cancelAnimationFrame(this.raf);
    stopTracks(this.stream);
    this.stream = null;
    this.video.pause();
    this.video.srcObject = null;
    this._endWorker();
    try {
      this.detector?.close();
    } catch {
      /* Model may already be closed. */
    }
    this.detector = null;
  }
}
