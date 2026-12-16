# MediaPipe dependencies

The JavaScript ES module and WebAssembly runtimes under `mediapipe/` are unmodified files from [@mediapipe/tasks-vision 0.10.21](https://www.npmjs.com/package/@mediapipe/tasks-vision/v/0.10.21) by the MediaPipe authors. The browser loads one runtime, selected according to SIMD support.

The included [Hand Landmarker model, float16 v1](https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task) is Google's unmodified task bundle. Its SHA-256 matches the [LiteRT model card and files](https://huggingface.co/litert-community/MediaPipe-HandLandmarker-Full) at `fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1`.

Both use the [Apache License 2.0](mediapipe/LICENSE). See the [Google AI Edge hand tracking guide](https://developers.google.com/edge/mediapipe/solutions/vision/hand_landmarker?tab=Web) for the API.

`inference.js` is SWAY's worker adapter.
