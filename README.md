# HOOPVISION

A first-person 3D basketball arcade game controlled in real time by your hands via webcam and MediaPipe Tasks Vision.

## Features
- **Real-Time Webcam Hand Tracking**: Uses `@mediapipe/tasks-vision` (`HandLandmarker`, 2 hands) to track both real hands at 30+ FPS with smoothing.
- **Privacy-First Design**: Only virtual 3D hands, the basketball, and a 21-point skeleton radar preview are displayed — your real face and body are never rendered on screen.
- **Gesture State Machine**: `HOLDING` → `AIMING` → `SHOOTING` (genuine upward velocity detection) → `COOLDOWN` → `RESET`.
- **Custom 3D Basketball Physics**: Fixed-substep simulation with gravity, aerodynamic drag, backspin rotation, hardwood floor bounce, tempered glass backboard rebounds, exact steel rim torus collisions, and nylon net damping.
- **True Hoop Pass-Through Scoring**: Awards `+2` points only when the ball genuinely crosses downward through the upper rim plane and lower net plane, with strict shot-ID deduplication (`SWISH`, `BANK SHOT`, `BUCKET`, `RIM OUT`, `MISS`).
- **Arcade Experience**: 60-second clock, Best Score persistence, Shooting Power meter, procedural Web Audio SFX, and camera calibration.

## Running Locally

```bash
npm install
npm run dev
```

Open the local URL shown by Vite (e.g. `http://localhost:5173`), allow webcam permission when prompted, click **Calibrate Camera** or **PLAY 60s ARCADE**, hold both hands up, aim left/right/up, and flick smoothly upward to shoot!

## Testing & Verification

```bash
npm test       # Run Vitest suite (CV, gestures, physics, hoop scoring)
npm run build  # TypeScript build check + production Vite bundle
```
