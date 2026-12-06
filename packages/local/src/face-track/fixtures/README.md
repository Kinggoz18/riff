# Tracking fixtures

`synthetic-face.png` is rendered from `synthetic-face.svg`, an invented face with no photographic inputs. The detector must find its face near the middle of the frame.

## Face Landmarker bundle

`models/face_landmarker.task` is the unmodified MediaPipe Face Landmarker float16 version 1 bundle provided by Google. It is retained for offline detector tests; setup uses the same pinned bytes.

- Source: [version 1 model bundle](https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task).
- SHA-256: `64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff`.
- License: **Apache License, Version 2.0**; the complete terms are in [models/LICENSE](models/LICENSE).
- Upstream documentation: [Face Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker).

The upstream model cards identify the component authors and Apache-2.0 license:

- [BlazeFace detector](https://storage.googleapis.com/mediapipe-assets/MediaPipe%20BlazeFace%20Model%20Card%20%28Short%20Range%29.pdf): Valentin Bazarevsky, Google.
- [Face Mesh V2](https://storage.googleapis.com/mediapipe-assets/Model%20Card%20MediaPipe%20Face%20Mesh%20V2.pdf): Geng Yan and Ivan Grishchenko, Google.
- [Blendshape V2](https://storage.googleapis.com/mediapipe-assets/Model%20Card%20Blendshape%20V2.pdf): Ivan Grishchenko, Geng Yan, Andrei Zanfir and Eduard Gabriel Bazavan, Google.

The model loader checks the bundle hash before inference. These model terms apply to the bundle independently of the surrounding project license.
