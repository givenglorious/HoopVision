<p align="center">
  <img src="./public/banner.jpg" alt="HOOPVISION Banner" width="760" />
</p>

<h1 align="center">HOOPVISION</h1>

<p align="center">
  First-person 3D basketball arcade game controlled in real time by your hands via webcam and MediaPipe Computer Vision.
</p>

<p align="center">
  <a href="https://hoopvision-gules.vercel.app/">
    <img src="https://img.shields.io/badge/Play%20Live-Production-FF5A00?style=for-the-badge&logo=vercel&logoColor=white" alt="Play Live on Vercel Production" />
  </a>
  <a href="https://github.com/givenglorious/HoopVision/releases/tag/v1.0.0-beta">
    <img src="https://img.shields.io/badge/Version-1.0.0--beta-111827?style=for-the-badge" alt="Version 1.0.0-beta" />
  </a>
  <img src="https://img.shields.io/badge/Computer%20Vision-MediaPipe-0097A7?style=for-the-badge" alt="Computer Vision MediaPipe" />
  <img src="https://img.shields.io/badge/3D-Three.js%20%2F%20R3F-000000?style=for-the-badge&logo=threedotjs&logoColor=white" alt="Three.js" />
</p>

<p align="center">
  <strong>Live Production (Vercel):</strong> <a href="https://hoopvision-gules.vercel.app/">https://hoopvision-gules.vercel.app/</a>
</p>

---

## Features

- **Real-Time Hand Tracking (`HandLandmarker`)**: Tracks both hands at 30+ FPS with One-Euro smoothing, dropout persistence, and dominant shooting-hand lock.
- **Dribble-Only Head Gyro (`FaceLandmarker`)**: Natural 6-DOF head look-around while dribbling, shifting to steady camera focus when raising both hands to shoot.
- **Privacy-First Local CV**: Self-hosted MediaPipe WASM & `.task` models run 100% locally in the browser — your real face and body are never rendered or uploaded.
- **Custom 3D Basketball Physics**: Fixed-substep gravity, aerodynamic drag, spin, hardwood bounce, tempered-glass backboard rebounds, steel rim torus collisions, and net damping.
- **True Pass-Through Scoring**: Awards `+2` points only on genuine downward rim + net crossings with shot-ID deduplication (`SWISH`, `BANK SHOT`, `BUCKET`, `RIM OUT`, `MISS`).
- **60-Second Arcade Mode**: Procedural Web Audio SFX (arena ambience, dribbling, swish, crowd reactions, clutch heartbeat), Best Score persistence, camera calibration, and shot tuning.

## Running Locally

```bash
npm install
npm run dev
```

Open the local Vite URL (e.g. `http://localhost:5173`), allow webcam access, tap **PLAY**, raise both hands to grip and aim, then flick smoothly upward to shoot.

## Testing & Build

```bash
npm test       # Vitest suite (CV, gestures, physics, hoop scoring)
npm run build  # TypeScript check + production Vite bundle
```
