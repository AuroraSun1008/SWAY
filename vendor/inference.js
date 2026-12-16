// MediaPipe 0.10 uses importScripts to load its WASM bootstrap, requiring a classic worker.
let detector;
self.onmessage = async ({ data }) => {
  try {
    if (data.init) {
      const { createDetector } = await import('../hands.js');
      detector = await createDetector();
      self.postMessage({ ready: true });
    } else {
      const frame = data.frame ?? new ImageData(data.pixels, data.width, data.height);
      const result = detector.detectForVideo(frame, data.now);
      self.postMessage({ landmarks: result.landmarks });
    }
  } catch (error) {
    self.postMessage({ error: error.message || 'Hand detection failed' });
  } finally {
    data.frame?.close();
  }
};
