# HOOPVISION Architecture

HOOPVISION is a modular first-person 3D basketball arcade game controlled in real time by webcam hand tracking via MediaPipe Tasks Vision.

## Module Boundaries

1. **Computer Vision Layer (`src/cv/`)**
   - `types.ts`: Normalized landmark types, tracked hand structures, calibration profiles, and gesture state definitions.
   - `WebcamService.ts`: Manages `navigator.mediaDevices.getUserMedia`, stream lifecycle, and actionable permission/hardware error mapping.
   - `HandTracker.ts`: Wraps `@mediapipe/tasks-vision` `HandLandmarker` (`numHands: 2`, `VIDEO` mode), mirrors coordinates for natural first-person mapping, computes palm centroids, hand scale (depth proxy), openness, and applies EMA smoothing.
   - `CalibrationManager.ts`: Captures and applies the player's neutral two-hand holding origin (`centerX`, `centerY`, `baselineSpan`, `baselineScale`).
   - `GestureRecognizer.ts`: Pure deterministic state machine (`WAITING_FOR_HANDS` → `HOLDING` → `AIMING` → `SHOOTING` → `COOLDOWN` → `RESET`) using a rolling hand-velocity buffer to detect genuine upward shooting strokes and compute launch speed, yaw, pitch, and backspin.

2. **Physics & Scoring Layer (`src/physics/`)**
   - `constants.ts`: Regulation-scaled court, hoop, rim, backboard, and basketball physical constants in meters.
   - `BasketballPhysics.ts`: Fixed-substep 3D rigid-body simulation (gravity, aerodynamic drag, spin integration, floor bounce, bounded backboard AABB collision with bank-shot spin response, exact rim torus-sphere collision, bracket collision, and net damping).
   - `HoopScoring.ts`: Per-shot pass-through detector requiring downward crossing of both the upper rim plane and lower net plane, with strict shot-ID deduplication (`+2` points max once per shot) and shot classification (`SWISH`, `BANK SHOT`, `BUCKET`, `MISS`).

3. **Game State & Audio Layer (`src/game/`, `src/audio/`)**
   - `GameEngine.ts`: Coordinates the 60-second arcade round, score, best score persistence (`localStorage`), shot stats, shot notifications, and bridges CV gestures to physics impulses.
   - `SoundEngine.ts`: Procedural Web Audio synthesizer for release whoosh, swish, rim clank, backboard thud, court bounce, score chime, and round buzzer.

4. **3D Scene Layer (`src/scene/`)**
   - `textures.ts`: Procedural canvas textures for the maple hardwood court (with painted key, free-throw line, 3-point arc) and pebbled leather basketball with crisp black seams.
   - `CourtScene.tsx`: Indoor gymnasium arena, hardwood court, stadium trusses, lighting, and shadows.
   - `BasketballHoop.tsx`: Tempered glass backboard with shooter's square, stanchion, spring rim torus, and dynamically swaying multi-ring nylon net.
   - `BasketballMesh.tsx`: Textured 3D basketball synced to the physics rigid body.
   - `VirtualHands.tsx`: Articulated left & right 3D hands driven by live MediaPipe landmarks with holding grip, follow-through gooseneck animation, and smooth reset.
   - `HoopVisionCanvas.tsx`: First-person R3F `<Canvas>` orchestrating the 60fps simulation and rendering loop.

5. **UI & HUD Layer (`src/components/`)**
   - `HandTrackerPreview.tsx`: Privacy-first webcam tracking preview canvas showing real-time 21-point hand skeletons, palm centroids, aim reticle, calibration zone, and velocity vector (never displaying the player's face or body).
   - `CalibrationModal.tsx`: Interactive two-hand camera calibration flow with live lock-in indicators.
   - `MainMenu.tsx`: Modern arcade launch screen with Play, Calibrate Camera, Best Score, and gesture guide.
   - `GameHUD.tsx`: Live score, 60-second timer, best score, hand tracking status badge, shooting power meter, shot result notifications, and end-of-round summary.
   - `CameraErrorBanner.tsx`: Clear recovery UI for camera permission or hardware errors.
