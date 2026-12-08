# ChoreoKinematics

ChoreoKinematics is a browser-based rehearsal and movement-study prototype. It combines live single-person pose estimation, geometric measurements, configurable movement comparison, reference authoring, synchronized replay, and stage formation design. It is not a validated biomechanics or motion-capture product.

## Run and validate

Requirements: Node.js 24+ (used for the built-in TypeScript-stripping test runner), npm, and a modern browser. Camera access requires HTTPS or localhost.

```bash
npm install
npm run dev
npm test
npm run build
npm run preview
```

The MediaPipe Tasks Vision WASM runtime and pose model are loaded from their public CDNs on first use. The camera stream and pose inference remain in the browser. An offline deployment must self-host those assets and update the URLs in `pose.ts`.

## Architecture

- `pose.ts` initializes MediaPipe Pose Landmarker and converts each result to a timestamped 33-landmark observation. World estimates are preferred; normalized image landmarks are retained separately for framing checks. `frameData.ts` validates and upgrades imported sequences.
- `kinematics.ts` contains confidence checks, geometric joint-angle calculations, time-aware local-polynomial smoothing, and angular derivatives. Rendering is isolated in `StageView.tsx`.
- `comparison.ts` extracts selected angle, angular-velocity, angular-acceleration, and landmark-coordinate features; normalizes them; computes multivariate DTW; and recovers the optimal frame path and local feature costs. `analysis.worker.ts` runs that computation off the UI/rendering thread.
- `MovementAnalysis.tsx` provides project and movement authoring, segment notes, synchronized playback, tracking-quality indicators, joint-level inspection, and exports.
- `storage.ts` persists projects, movement sequences, and formations in browser `localStorage`; prior name-keyed reference data is migrated when it can be read.
- `dataExport.ts` produces CSV/JSON data files. Existing camera, audio beat-candidate, accessibility, and stage-formation features remain in `App.tsx`, `audio.ts`, and `StageView.tsx`.

All analysis is performed locally; there is no application backend or upload endpoint. Model binaries are fetched from the configured CDN. Project/reference data stays in browser storage until the user exports it.

## Visual identity

The interface uses a centralized Temple/Rehearsal visual system inspired by the restrained geometry and performance-space palette associated with traditional Indian classical dance presentation. The Temple theme combines oxblood, antique gold, parchment, walnut, and ivory; the Rehearsal theme uses charcoal, muted terracotta, crimson, and gold. The visual direction is not a claim about any institution or tradition, and it uses no sacred or religious imagery.

## Multi-agent ensemble coordination

The Ensemble Coordination workspace supports arbitrary performer counts, with repeated benchmarks from 5 through 100 virtual performers. Performer data is kept separate from rendering state: persistent IDs, names, roles, timing, group membership, and tracking confidence live in typed `Performer` records, while Three.js updates instanced matrices without creating a React state object for every frame.

`formations.ts` generates rows, columns, grids, diagonals, circles, concentric circles, arcs, V-formations, symmetric/asymmetric layouts, custom layouts, and multi-group layouts. It clamps legal target positions to stage bounds and rejects impossible positive-spacing inputs. `assignment.ts` uses a square Hungarian/Kuhn-Munkres minimum-cost assignment to pair performers with target positions, preserving optional group assignments where possible. `paths.ts` creates smooth eased trajectories, adds configurable timing offsets and staging arcs, enforces stage bounds, and reports unresolved predicted conflicts rather than hiding them.

`spatial.ts` provides a spatial hash for local-neighborhood collision checks and distinguishes current, static, and predicted conflicts. The stage marks conflicts with red geometric links. Audience visibility is a coarse geometric estimate and is not an optical or line-of-sight rendering simulation. `synchronization.ts` links individual timing offsets to one shared performance timeline.

Three.js uses one reusable instanced cylinder mesh for up to 1,000 performer markers, dynamic instance matrices/colors, and a separate conflict overlay. Large-camera capture remains limited to the capabilities of the installed MediaPipe SDK; the planning engine does not depend on live camera tracking.

### Benchmarks

Run **Ensemble Coordination → Run benchmark** for deterministic formation, assignment, path, and collision measurements at 5, 10, 18, 25, 30, 40, 50, 75, and 100 performers. Results report browser-local elapsed milliseconds, unresolved spatial conflicts, and heap memory when the browser exposes it. Rendered frame rate varies by hardware and browser and is not inferred or represented as a laboratory benchmark.

## Pose estimates and data quality

MediaPipe returns 33 body landmarks. Each saved observation includes an epoch-millisecond timestamp, coordinate convention, landmark coordinates, visibility, and validity. This SDK version exposes landmark visibility but not a separate presence estimate; the stored `presence` field mirrors visibility and must not be interpreted as independent evidence. Missing observations are represented explicitly and low-confidence coordinates are excluded from measurements using a configurable threshold.

When available, the app uses MediaPipe world landmarks (model-estimated coordinates, conventionally meters), while preserving normalized image landmarks for framing checks. Otherwise it labels the primary coordinates as normalized-image data. Legacy exports without a coordinate declaration are marked `legacy-unknown`; they cannot be compared against a differently declared convention. The 3D view visualizes estimates and does not add depth information.

The framing panel reports landmark coverage, missing body points, proximity to image boundaries, and a coarse “body too small in frame” warning when image-space observations are available. These are capture-quality prompts, not camera calibration or measurement validation.

## Kinematics

`calculateJointAngles` calculates 3-point geometric angles for the shoulders, elbows, hips, knees, and ankles. Angles are in degrees. Measurements are omitted when any defining landmark is invalid or below the selected visibility threshold. The live lab also shows shoulder/hip line tilt, wrist-to-hip vertical offsets, and a weighted landmark balance proxy. That proxy is not a measured center of mass; it is not shown as meters for normalized-image observations.

Optional smoothing is a local quadratic least-squares fit over a configurable odd-sized sample window. It smooths reliable coordinates without filling missing observations. Angular velocity is a timestamp-based first difference (degrees/second); angular acceleration is a difference of adjacent valid velocities (degrees/second²), so it requires at least three reliable, time-ordered samples. Raw data can be compared by setting the smoothing window to Off.

## Multivariate movement comparison

The comparison feature selector supports individual joint angles, angular velocity and acceleration for selected joints, and x/y/z trajectories for chosen landmarks. Reference and performer sequences must have matching coordinate conventions and strictly increasing timestamps. Each selected feature is standardized using its pooled mean and standard deviation across the two sequences; constant features use a scale of one.

At each frame pair, local cost is the mean absolute standardized difference. If a selected feature is unavailable on either side, it is not treated as an observed value: an explicit configurable missing-feature penalty (default 1 standardized unit) is used for that feature, and coverage reports the proportion of aligned feature pairs with reliable observations. The standard dynamic-programming recurrence permits diagonal, horizontal, and vertical steps, and the recovered path exposes frame indices, local costs, missing-feature counts, and the largest feature contributors.

The displayed summary is **mean normalized local cost along this selected DTW path**. It is sensitive to feature choice, confidence threshold, smoothing, data quality, coordinate convention, and the two sequences being compared. It describes feature differences under an unconstrained temporal alignment; it is not a universal score of dance quality, technical correctness, or performer ability.

## Reference authoring and replay

Create choreography projects and named movement sequences, optionally capture a reference from the current session or import a movement JSON, and add custom movement labels, descriptions, rehearsal notes, and timestamped segments. Terminology is user-defined; no dance tradition is treated as a universal vocabulary. Timed segment boundaries use seconds relative to the reference’s first frame.

The movement workspace displays reference and performer skeletons, a scrub/play timeline, segment jumps, the corresponding DTW frames, measured joint angles, local path costs, feature contributors, and tracking warnings. A user-triggered comparison snapshots its inputs and runs in a Web Worker; it does not rerun on every camera frame.

## Export formats

- **Joint-angle CSV:** timestamp in Unix-epoch milliseconds, coordinate-space label, angle columns in degrees, confidence threshold, and smoothing window.
- **Landmark CSV:** primary and image landmarks, coordinates, visibility/presence fields, validity, timestamp, coordinate-space label, units/convention, confidence threshold, and smoothing window.
- **Movement JSON:** metadata plus a saved sequence, segments, descriptions, notes, timestamps, and landmarks.
- **Comparison JSON:** selected features and parameters, feature scales, alignment path, local costs and contributors, comparison inputs, and result metrics.

Exports contain numerical pose data and movement metadata, not webcam video or loaded audio. Sequence labels and notes are user-entered and may identify people; review them before sharing.

## Current limitations and planned work

Implemented: live single-person camera capture; 33-landmark recording; geometric angle and derivative estimates; configurable smoothing and confidence filtering; multivariate DTW with local alignment output; local project/reference authoring; segment notes; synchronized replay; image-space framing prompts; CSV/JSON export; and the existing audio, formation, and accessibility tools.

Not implemented: pose extraction from uploaded video, multi-person capture, camera calibration, a validated anatomical model, multi-camera reconstruction, quality or correctness scoring, researcher-defined statistical inference, true center-of-mass estimation, injury-risk assessment, or external synchronization calibration. No external validation or research outcomes are claimed. Local browser storage has no account synchronization or project backup beyond explicit export. A frame-rate/latency calibration flow, more efficient indexed storage for long sessions, and additional trajectory/statistical tools remain future work.

## Privacy and consent

Camera frames are passed to MediaPipe locally and are not uploaded by this application. Reference sequences and formations are stored in browser `localStorage`. Video and audio are not embedded in pose exports; audio decoding and beat-candidate estimation also happen locally. The model/WASM CDN requests do reveal ordinary network requests to the configured content hosts. Obtain consent before recording another person, and clear locally stored data on shared devices.

## License

MIT. See `LICENSE`.
