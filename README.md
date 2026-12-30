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

- **1-Motion Hand Tracking (`HandLandmarker`)**: Tracks both hands at 22–30 FPS with One-Euro smoothing, dominant shooting-hand lock, end-of-flick gooseneck release detection, and automatic built-in laptop webcam selection (skipping Phone Link / virtual mobile cameras).
- **Focus-Shift Head Gyro (`FaceLandmarker`)**: Natural 6-DOF head look-around between shots that shifts smoothly into steady focus the moment both hands grip the ball.
- **Privacy-First Local CV**: Self-hosted MediaPipe WASM & `.task` models run 100% locally in the browser — your real face and body are never rendered or uploaded.
- **Easy / Medium / Hard Presets**: Selectable directly from the Main Menu or Shot Tuning drawer, adjusting sweet-spot windows and aim forgiveness alongside Natural Flick or Rhythm Meter power modes.
- **Custom 3D Basketball Physics & Dynamic Net**: 8-substep hollow-sphere rigid-body physics (I = 2/3 mR²) with Coulomb rim friction for authentic rim circling, shooter's roll, lip-outs, tempered-glass rebounds, and a per-vertex traveling-wave 3D nylon net.
- **Green Lightsaber Release**: Real-time release quality (`0–100%`) with a solid razor-slim emerald lightsaber flight trail, plasma wake halo, spiraling energy sparks, crystalline chime, and HUD feedback on Green Releases (`88–100%`).
- **Championship Glossy Arena**: Honey-oak maple hardwood with wood-grain bump map and `clearcoat` polish, obsidian-charcoal apron, metallic breakaway rim with chrome springs, and red-glowing buzzer backboard frame.
- **True Pass-Through Scoring & Real NBA Buzzer Beater**: Awards `+2` points only on genuine downward rim + net crossings (`SWISH`, `BANK SHOT`, `BUCKET`, `RIM OUT`, `MISS`), with shots released before `0:00` staying live in flight for a **`BUZZER BEATER! +2`** finish.
- **Organic Multi-Variant Arena Audio**: Procedural Web Audio SFX with rotating nylon splash variants, crowd reactions, rim clanks, sneaker squeaks, tip-off whistle, and final-10s clutch adrenaline breathing + heartbeat.
- **Live Global Leaderboard**: Pre-game player check-in (name + optional location) synced to Vercel Blob, ranking Top Shooters (`Best Pts` / `Most Made`) and Recent Activity.

## Running Locally

```bash
npm install
npm run dev
```

Open the local Vite URL (e.g. `http://localhost:5173`), enter your name, pick **Easy / Medium / Hard**, click **STEP ON COURT**, allow webcam access, raise both hands to grip and aim, then flick smoothly upward in one motion to shoot.

## Testing & Build

```bash
npm test       # 129 Vitest tests (CV, 100-scenario gesture stress, physics, hoop scoring)
npm run build  # TypeScript check + production Vite bundle
```
