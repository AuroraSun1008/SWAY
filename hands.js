// The camera and the local model are only opened from Hands.start().
import { PoseTracker } from './poses.js';

const stopTracks = (stream) => stream?.getTracks().forEach((track) => track.stop());

export async function createDetector() {
  const { FilesetResolver, HandLandmarker } = await import('./vendor/mediapipe/vision_bundle.mjs');
  const base = new URL('./vendor/mediapipe/', import.meta.url);
  const files = await FilesetResolver.forVisionTasks(new URL('wasm', base).href);
  return HandLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: new URL('hand_landmarker.task', base).href },
    runningMode: 'VIDEO',
    numHands: 2,
    minHandDetectionConfidence: 0.56,
    minHandPresenceConfidence: 0.55,
    minTrackingConfidence: 0.5,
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
    cancel = () => reject(new DOMException('Camera start cancelled.', 'AbortError'));
    timer = setTimeout(() => reject(new Error(failure)), ms);
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
    task.then(resolve, reject);
  }).finally(() => {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
  });
}

export class Hands {
  constructor(
    video,
    onFrame,
    onError = () => {},
    source = (options) => navigator.mediaDevices.getUserMedia(options)
  ) {
    this.source = source;
    this.video = video;
    this.onFrame = onFrame;
    this.onError = onError;
    this.nextId = 0;
  }

  async start() {
    this.stop();
    if (!globalThis.isSecureContext) throw new Error(messages.SecurityError);
    if (!navigator.mediaDevices?.getUserMedia)
      throw new Error('Camera support is unavailable. Try Chrome or Safari.');
    const session = (this.session = new AbortController());
    const { signal } = session;
    const video = this.video;
    const fail = (message) => {
      if (signal.aborted) return;
      this.stop();
      this.onError(new Error(message));
    };
    const lost = () => fail('Camera disconnected. Reconnect it and try again.');
    window.addEventListener('pagehide', () => this.stop(), { signal, once: true });
    try {
      const camera = this.source({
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
      const stream = await pending(camera, signal, 30000, 'Camera timed out. Allow access and retry.');
      signal.throwIfAborted();
      stream.getVideoTracks()[0].addEventListener('ended', lost, { signal, once: true });
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;
      await pending(video.play(), signal, 7000, 'No camera preview. Try another camera.');
      signal.throwIfAborted();
      await pending(this._init(signal), signal, 25000, 'Tracking took too long to load. Please retry.');
      signal.throwIfAborted();
      this._loop(signal, fail);
    } catch (error) {
      if (signal.aborted) throw error;
      this.stop();
      throw new Error(messages[error.name] || error.message || 'Camera failed to start.');
    }
  }

  async _init(signal) {
    // Offload inference so the audio controls and visuals can animate independently.
    if (globalThis.Worker && globalThis.OffscreenCanvas && globalThis.createImageBitmap) {
      try {
        const worker = (this.worker = new Worker(new URL('./vendor/inference.js', import.meta.url)));
        await new Promise((resolve, reject) => {
          worker.onmessage = ({ data }) => (data.ready ? resolve() : reject(new Error(data.error)));
          worker.onerror = reject;
          worker.postMessage({ init: true });
        });
        return;
      } catch {
        if (signal.aborted) return;
        this.worker?.terminate();
        this.worker = null;
      }
    }
    // Some browsers support canvas in the main thread only.
    try {
      const detector = await createDetector();
      if (signal.aborted) detector.close();
      else this.detector = detector;
    } catch {
      throw new Error('Could not load hand tracking. Retry or use the pointer controls.');
    }
  }

  _loop(signal, fail) {
    const { worker, video } = this;
    const poses = new PoseTracker(() => ++this.nextId);
    let lastTime = -1,
      lastSample = -100,
      busy = false,
      watchdog;
    const error = () => fail('Hand tracking stopped. Try turning the camera on again.');
    const accept = (landmarks) => {
      busy = false;
      clearTimeout(watchdog);
      if (signal.aborted) return;
      if (!landmarks) return error();
      lastSample = performance.now();
      this.onFrame(poses.update(landmarks, video.videoWidth / video.videoHeight, lastSample));
    };
    if (worker) {
      worker.onerror = error;
      worker.onmessage = ({ data }) => accept(data.landmarks);
    }
    signal.addEventListener('abort', () => clearTimeout(watchdog), { once: true });
    const tick = (now) => {
      if (signal.aborted) return;
      this.raf = requestAnimationFrame(tick);
      if (
        busy ||
        video.readyState < 2 ||
        !video.videoWidth ||
        !video.videoHeight ||
        video.currentTime === lastTime ||
        now - lastSample < (worker ? 8 : 30)
      )
        return;
      lastTime = video.currentTime;
      if (worker) {
        busy = true;
        watchdog = setTimeout(error, 5000);
        createImageBitmap(video)
          .then((frame) => {
            if (signal.aborted) frame.close();
            else worker.postMessage({ frame, now }, [frame]);
          })
          .catch(error);
      } else {
        try {
          accept(this.detector.detectForVideo(video, now).landmarks);
        } catch {
          error();
        }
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
    this.worker?.terminate();
    this.worker = null;
    try {
      this.detector?.close();
    } catch {
      /* Model may already be closed. */
    }
    this.detector = null;
  }
}
