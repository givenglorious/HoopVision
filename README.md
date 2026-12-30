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
  <a href="https://github.com/givenglorious/HoopVision/releases/tag/v1.02-beta">
    <img src="https://img.shields.io/badge/Version-v1.02--beta-111827?style=for-the-badge" alt="Version v1.02-beta" />
  </a>
  <img src="https://img.shields.io/badge/Computer%20Vision-MediaPipe-0097A7?style=for-the-badge" alt="Computer Vision MediaPipe" />
  <img src="https://img.shields.io/badge/3D-Three.js%20%2F%20R3F-000000?style=for-the-badge&logo=threedotjs&logoColor=white" alt="Three.js" />
</p>

<p align="center">
  <strong>Live Production (Vercel):</strong> <a href="https://hoopvision-gules.vercel.app/">https://hoopvision-gules.vercel.app/</a>
</p>

> **Shooting Form & Feel:** Built to help practice a clean, repeatable basketball shooting form — one-motion upward lift into a crisp gooseneck wrist follow-through. Default shooting is intentionally tuned to feel forgiving and easy to sink, designed purely for satisfaction and rhythm (with **Easy**, **Medium**, and **Hard** modes ready whenever you want a tighter challenge).

---

## Features

- **Real-Time Hand Tracking (`HandLandmarker`)**: Tracks both hands at 30+ FPS with One-Euro smoothing, dropout persistence, and dominant shooting-hand lock.
- **Dribble-Only Head Gyro (`FaceLandmarker`)**: Natural 6-DOF head look-around while dribbling, shifting to steady camera focus when raising both hands to shoot.
- **Privacy-First Local CV**: Self-hosted MediaPipe WASM & `.task` models run 100% locally in the browser — your real face and body are never rendered or uploaded.
- **Custom 3D Basketball Physics & Rim-Roll**: 8-substep hollow-sphere rigid-body physics (I = 2/3 mR²) with Coulomb rim friction for authentic rim circling, shooter's roll, lip-outs, tempered-glass rebounds, and net damping.
- **Green Release Shooting**: Real-time release quality (`0–100%`) with emerald 3D shockwave, arc trail, crystalline chime, and HUD feedback on perfect/near-perfect releases.
- **True Pass-Through Scoring**: Awards `+2` points only on genuine downward rim + net crossings with shot-ID deduplication (`SWISH`, `BANK SHOT`, `BUCKET`, `RIM OUT`, `MISS`).
- **Live Global Leaderboard**: Pre-game player check-in (name + optional location) synced to Vercel Blob, ranking Top Shooters (Best Pts & Most Made) and Recent Activity.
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
