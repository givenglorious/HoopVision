import * as THREE from 'three';

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Evaluates a fast hex-staggered round rubber pebble dome height [0..1] in 2D tile coordinates.
 */
function hexPebble(u: number, v: number): number {
  const gx = u * 1.1547; // 2 / sqrt(3)
  const gy = v;
  const row = Math.floor(gy);
  const fx = gx - Math.floor(gx + (row & 1) * 0.5) + (row & 1) * 0.5 - 0.5;
  const fy = gy - row - 0.5;
  const d2 = fx * fx + fy * fy;
  // Crisp raised round leather pebble with tight valley crease
  return d2 < 0.2 ? 1 - d2 * 5.0 : 0;
}

/**
 * Generates photorealistic NBA game-ball PBR textures (map, tangent-space normalMap, roughnessMap)
 * computed directly in 3D spherical coordinates:
 * - Zero UV pole pinching on both leather pebbles and all 8 vulcanized rubber seam channels
 * - True geodesic constant-width NBA channels (equator, meridian, and opposing C-shaped ribs)
 * - Sobel-derived 3D tangent-space normal map so overhead arena lights sparkle on every pebble & seam lip
 * - Embossed HOOPVISION OFFICIAL 29.5" stamp + recessed rubber inflation valve
 * Executes once at startup (~30ms) with zero per-frame GPU overhead.
 */
export function createBasketballTextures(): {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const width = 1024;
  const height = 512;

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = width;
  colorCanvas.height = height;
  const ctx = colorCanvas.getContext('2d')!;

  const normalCanvas = document.createElement('canvas');
  normalCanvas.width = width;
  normalCanvas.height = height;
  const nCtx = normalCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = width;
  roughCanvas.height = height;
  const rCtx = roughCanvas.getContext('2d')!;

  const colImg = ctx.createImageData(width, height);
  const roughImg = rCtx.createImageData(width, height);
  const cData = colImg.data;
  const rData = roughImg.data;
  const heights = new Float32Array(width * height);

  const seamHalfW = 0.019; // Regulation ~2.3mm rubber groove half-width
  const lipOuterW = 0.036; // Soft curved leather bevel into channel
  const pebbleFreq = 58.0;

  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    const theta = v * Math.PI;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);

    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      const phi = u * Math.PI * 2;
      const nx = -Math.cos(phi) * sinT;
      const ny = cosT;
      const nz = Math.sin(phi) * sinT;
      const anx = Math.abs(nx);
      const any = Math.abs(ny);
      const anz = Math.abs(nz);

      // 1. Exact 3D geodesic distances to all 8-panel NBA seams
      const dEquator = any;
      const dMeridian = anx;

      // Opposing symmetrical C-ribs wrapping cleanly around the +/-X hemispheres
      const rx = anx - 1.15;
      const ribDist = Math.hypot(rx, ny);
      const gradDotN = (anx * rx + ny * ny) / Math.max(0.05, ribDist);
      const gradTan = Math.sqrt(Math.max(0.18, 1 - gradDotN * gradDotN));
      const dRib = Math.abs(ribDist - 0.82) / gradTan;

      const dSeam = Math.min(dEquator, dMeridian, dRib);

      // 2. Band-free triplanar hex-pebble micro-relief in 3D space
      const wx = anx * anx * anx * anx;
      const wy = any * any * any * any;
      const wz = anz * anz * anz * anz;
      const wSum = wx + wy + wz + 1e-6;
      const pX = hexPebble(ny * pebbleFreq, nz * pebbleFreq);
      const pY = hexPebble(nx * pebbleFreq, nz * pebbleFreq);
      const pZ = hexPebble(nx * pebbleFreq, ny * pebbleFreq);
      const pebble = (wx * pX + wy * pY + wz * pZ) / wSum;

      // Subtle organic leather mottling + tiny per-panel tone difference so spin reads cleanly
      const mottle =
        Math.sin(nx * 19 + ny * 13) * Math.cos(nz * 17 - nx * 11) * 0.5 +
        Math.sin(ny * 37 + nz * 29) * 0.25;
      const panelTone =
        ((nx > 0 ? 1 : -1) * (ny > 0 ? 1 : -1) * (ribDist < 0.82 ? 1 : -1)) * 4.5;

      // 3. Channel groove vs beveled leather lip vs pebbled composite leather
      const grooveMask = smoothstep(seamHalfW - 0.004, seamHalfW + 0.004, dSeam);
      const lipCurve = smoothstep(seamHalfW, lipOuterW, dSeam);

      // Composite heightfield [0..1]: 0 in rubber groove, rising along lip to pebbled leather domes
      const leatherBaseH = 0.42 + 0.34 * lipCurve;
      const pebbleH = pebble * 0.24 * lipCurve;
      const hVal = grooveMask * (leatherBaseH + pebbleH);
      const idx = y * width + x;
      heights[idx] = hVal;

      // Rich burnt-terracotta composite leather (authentic Spalding/Wilson NBA indoor tone)
      const crestBoost = pebble * 18 - (1 - pebble) * 10;
      const lipShade = 0.72 + 0.28 * lipCurve;
      const lR = Math.max(0, Math.min(255, (206 + crestBoost + mottle * 7 + panelTone) * lipShade));
      const lG = Math.max(0, Math.min(255, (76 + crestBoost * 0.52 + mottle * 4 + panelTone * 0.4) * lipShade));
      const lB = Math.max(0, Math.min(255, (22 + crestBoost * 0.24 + mottle * 2) * lipShade));

      // Matte vulcanized black rubber channel (subtle dark charcoal highlight at center)
      const rub = 20 + (1 - grooveMask) * 6;
      const rOut = rub * (1 - grooveMask) + lR * grooveMask;
      const gOut = rub * (1 - grooveMask) + lG * grooveMask;
      const bOut = (rub + 3) * (1 - grooveMask) + lB * grooveMask;

      const pIdx = idx * 4;
      cData[pIdx] = rOut;
      cData[pIdx + 1] = gOut;
      cData[pIdx + 2] = bOut;
      cData[pIdx + 3] = 255;

      // Roughness: pebble domes satin-grippy (138) to catch arena floods, valleys matte (198), rubber (218)
      const leatherRough = 198 - pebble * 60 + (1 - lipCurve) * 20;
      const roughVal = Math.round(220 * (1 - grooveMask) + leatherRough * grooveMask);
      rData[pIdx] = roughVal;
      rData[pIdx + 1] = roughVal;
      rData[pIdx + 2] = roughVal;
      rData[pIdx + 3] = 255;
    }
  }

  ctx.putImageData(colImg, 0, 0);
  rCtx.putImageData(roughImg, 0, 0);

  // Subtle recessed gold/black pro game-ball stamp on clean upper front & back panels
  ctx.save();
  ctx.textAlign = 'center';
  for (const sx of [width * 0.25, width * 0.75]) {
    ctx.fillStyle = 'rgba(18, 9, 4, 0.78)';
    ctx.font = '900 26px Inter, system-ui, sans-serif';
    ctx.fillText('HOOPVISION', sx, height * 0.34);
    ctx.fillStyle = 'rgba(245, 194, 78, 0.72)';
    ctx.font = '800 11.5px Inter, system-ui, sans-serif';
    ctx.fillText('OFFICIAL GAME BALL • 29.5"', sx, height * 0.382);
  }
  // Authentic recessed black rubber inflation valve on side oval panel
  const vx = width * 0.5;
  const vy = height * 0.5;
  ctx.fillStyle = '#151518';
  ctx.beginPath();
  ctx.arc(vx + width * 0.14, vy - height * 0.08, 6.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#060608';
  ctx.beginPath();
  ctx.arc(vx + width * 0.14, vy - height * 0.08, 2.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 4. Compute tangent-space Normal Map via wrapped Sobel finite differences
  const normImg = nCtx.createImageData(width, height);
  const nData = normImg.data;
  const normalStrength = 3.2;

  for (let y = 0; y < height; y++) {
    const yUp = Math.max(0, y - 1);
    const yDn = Math.min(height - 1, y + 1);
    for (let x = 0; x < width; x++) {
      const xL = (x - 1 + width) % width;
      const xR = (x + 1) % width;

      const hL = heights[y * width + xL];
      const hR = heights[y * width + xR];
      const hU = heights[yUp * width + x];
      const hD = heights[yDn * width + x];

      const dx = (hL - hR) * normalStrength;
      const dy = (hU - hD) * normalStrength;
      const dz = 1.0;
      const invLen = 1 / Math.hypot(dx, dy, dz);

      const pIdx = (y * width + x) * 4;
      nData[pIdx] = Math.round((dx * invLen * 0.5 + 0.5) * 255);
      nData[pIdx + 1] = Math.round((dy * invLen * 0.5 + 0.5) * 255);
      nData[pIdx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      nData[pIdx + 3] = 255;
    }
  }
  nCtx.putImageData(normImg, 0, 0);

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.anisotropy = 4;

  const normalMap = new THREE.CanvasTexture(normalCanvas);
  normalMap.wrapS = THREE.RepeatWrapping;
  normalMap.anisotropy = 4;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.anisotropy = 4;

  return { map, normalMap, roughnessMap };
}

/**
 * Generates high-resolution PBR full-size regulation NBA court floor textures (15.24m x 28.65m court
 * seated inside a 26m x 36m arena floor apron, mapped from z = -6.5 to z = +29.5).
 * Includes warm honey-maple staggered boards, painted key & lane hash marks on BOTH ends,
 * center-court HOOPVISION jump circle, 3-point arcs, sidelines, and matching waxed roughness map.
 */
export function createCourtFloorTextures(): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const width = 1024;
  const height = 2048;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = width;
  roughCanvas.height = height;
  const rCtx = roughCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = width;
  bumpCanvas.height = height;
  const bCtx = bumpCanvas.getContext('2d')!;

  // Base polished Nordic honey-oak maple (warm blonde tone so the orange basketball pops vividly!)
  ctx.fillStyle = '#d4aa72';
  ctx.fillRect(0, 0, width, height);

  // High-gloss waxed polyurethane gym floor base
  rCtx.fillStyle = '#242424';
  rCtx.fillRect(0, 0, width, height);

  // Neutral smooth height base for wood grain & plank bevel bump map
  bCtx.fillStyle = '#c8c8c8';
  bCtx.fillRect(0, 0, width, height);

  const plankRows = 96;
  const rowH = height / plankRows;
  const rand = mulberry32(4242);

  for (let r = 0; r < plankRows; r++) {
    let x = 0;
    while (x < width) {
      const segW = 42 + rand() * 125;
      const tone = (rand() - 0.5) * 28;
      const red = Math.round(218 + tone);
      const green = Math.round(178 + tone * 0.78);
      const blue = Math.round(124 + tone * 0.54);
      ctx.fillStyle = `rgb(${red}, ${green}, ${blue})`;
      ctx.fillRect(x, r * rowH, segW, rowH);

      // Multi-strand organic maple wood grain fibers
      for (let g = 0; g < 3; g++) {
        const gy = r * rowH + rowH * (0.22 + g * 0.28);
        ctx.strokeStyle = `rgba(122, 78, 36, ${0.06 + rand() * 0.09})`;
        ctx.lineWidth = g === 1 ? 1.2 : 0.8;
        ctx.beginPath();
        ctx.moveTo(x, gy);
        ctx.quadraticCurveTo(
          x + segW * 0.5,
          gy + (rand() - 0.5) * 2.2,
          x + segW,
          gy + (rand() - 0.5) * 1.4,
        );
        ctx.stroke();

        // Matching fine wood-fiber micro-relief in bump map
        bCtx.strokeStyle = `rgba(165, 165, 165, ${0.22 + rand() * 0.16})`;
        bCtx.lineWidth = 0.8;
        bCtx.beginPath();
        bCtx.moveTo(x, gy);
        bCtx.lineTo(x + segW, gy);
        bCtx.stroke();
      }

      // Crisp bevel plank seam
      ctx.strokeStyle = 'rgba(84, 52, 22, 0.22)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x, r * rowH, segW, rowH);

      // Tongue-and-groove micro-bevel seam in bumpMap (catches overhead lights on waxed floor!)
      bCtx.fillStyle = `rgb(${196 + Math.round((rand() - 0.5) * 18)}, ${196 + Math.round((rand() - 0.5) * 18)}, ${196 + Math.round((rand() - 0.5) * 18)})`;
      bCtx.fillRect(x + 1, r * rowH + 1, segW - 2, rowH - 2);
      bCtx.strokeStyle = '#5a5a5a';
      bCtx.lineWidth = 1.2;
      bCtx.strokeRect(x, r * rowH, segW, rowH);

      const rv = Math.round(14 + rand() * 20);
      rCtx.fillStyle = `rgb(${rv}, ${rv}, ${rv})`;
      rCtx.fillRect(x, r * rowH, segW, rowH);
      rCtx.strokeStyle = '#686868';
      rCtx.strokeRect(x, r * rowH, segW, rowH);

      x += segW;
    }
  }

  // World mapping for a 26m (X) x 36m (Z) floor plane centered at (0, 0, 11.5):
  // World x in [-13, +13], World z in [-6.5, +29.5]
  const worldW = 26;
  const worldL = 36;
  const worldMinZ = -6.5;
  const worldToCanvasX = (wx: number) => ((wx + worldW * 0.5) / worldW) * width;
  const worldToCanvasY = (wz: number) => ((wz - worldMinZ) / worldL) * height;
  const m2pxX = width / worldW;
  const m2pxY = height / worldL;

  // Regulation NBA full court: width = 15.24m (x in [-7.62, +7.62]), length = 28.65m (z in [-1.22, +27.43])
  const sideL = worldToCanvasX(-7.62);
  const sideR = worldToCanvasX(7.62);
  const baseNear = worldToCanvasY(-1.22); // Shooting end baseline
  const baseFar = worldToCanvasY(27.43); // Opposite end baseline
  const midCourtY = worldToCanvasY(13.105);
  const cx = worldToCanvasX(0);

  // Matte obsidian-charcoal stadium apron surrounding the blonde maple court
  ctx.fillStyle = '#0f1117';
  ctx.fillRect(0, 0, width, baseNear);
  ctx.fillRect(0, baseFar, width, height - baseFar);
  ctx.fillRect(0, 0, sideL, height);
  ctx.fillRect(sideR, 0, width - sideR, height);

  // Refined champagne-gold outer court apron border
  ctx.strokeStyle = 'rgba(212, 162, 89, 0.62)';
  ctx.lineWidth = 4;
  ctx.strokeRect(sideL - 10, baseNear - 10, sideR - sideL + 20, baseFar - baseNear + 20);

  rCtx.fillStyle = '#5c5c5c';
  rCtx.fillRect(0, 0, width, baseNear);
  rCtx.fillRect(0, baseFar, width, height - baseFar);
  rCtx.fillRect(0, 0, sideL, height);
  rCtx.fillRect(sideR, 0, width - sideR, height);

  // Helper to paint a regulation half-court key, free-throw circle, restricted arc & 3pt arc
  const drawHalfCourtEnd = (hoopZ: number, dir: 1 | -1) => {
    const baseZ = hoopZ - dir * 1.22;
    const ftZ = hoopZ + dir * 4.55;
    const baseY = worldToCanvasY(baseZ);
    const ftY = worldToCanvasY(ftZ);
    const hoopY = worldToCanvasY(hoopZ);
    const keyHalfW = 2.44 * m2pxX;
    const topY = Math.min(baseY, ftY);
    const keyH = Math.abs(ftY - baseY);

    // Painted championship obsidian-charcoal key (translucent enough to show subtle maple plank grain!)
    ctx.fillStyle = 'rgba(20, 23, 32, 0.88)';
    ctx.fillRect(cx - keyHalfW, topY, keyHalfW * 2, keyH);

    // Warm champagne-gold inner key accent pinstripe
    ctx.strokeStyle = 'rgba(212, 162, 89, 0.85)';
    ctx.lineWidth = 3.5;
    ctx.strokeRect(cx - keyHalfW + 8, topY + 8, keyHalfW * 2 - 16, keyH - 16);

    rCtx.fillStyle = '#242424';
    rCtx.fillRect(cx - keyHalfW, topY, keyHalfW * 2, keyH);

    // Crisp warm cream-ivory court lines
    ctx.strokeStyle = 'rgba(246, 241, 231, 0.95)';
    ctx.lineWidth = 4.5;
    ctx.strokeRect(cx - keyHalfW, topY, keyHalfW * 2, keyH);

    // Lane rebound hash marks
    for (const d of [0.85, 1.75, 2.65, 3.55]) {
      const hy = worldToCanvasY(hoopZ + dir * d);
      ctx.beginPath();
      ctx.moveTo(cx - keyHalfW - 12, hy);
      ctx.lineTo(cx - keyHalfW, hy);
      ctx.moveTo(cx + keyHalfW, hy);
      ctx.lineTo(cx + keyHalfW + 12, hy);
      ctx.stroke();
    }

    // Free throw circle (solid outer, dashed inner)
    const solidStart = dir === 1 ? 0 : Math.PI;
    const solidEnd = dir === 1 ? Math.PI : Math.PI * 2;
    ctx.beginPath();
    ctx.ellipse(cx, ftY, 1.83 * m2pxX, 1.83 * m2pxY, 0, solidStart, solidEnd);
    ctx.stroke();

    ctx.save();
    ctx.setLineDash([10, 9]);
    ctx.beginPath();
    ctx.ellipse(cx, ftY, 1.83 * m2pxX, 1.83 * m2pxY, 0, solidEnd, solidEnd + Math.PI);
    ctx.stroke();
    ctx.restore();

    // Restricted area arc
    ctx.beginPath();
    ctx.ellipse(cx, hoopY, 1.22 * m2pxX, 1.22 * m2pxY, 0, solidStart, solidEnd);
    ctx.stroke();

    // NBA 3-point line (corner straight lines + 7.24m arc)
    const cornerX = 6.7 * m2pxX;
    const cornerEndZ = hoopZ + dir * 2.95;
    const cornerEndY = worldToCanvasY(cornerEndZ);
    ctx.beginPath();
    ctx.moveTo(cx - cornerX, baseY);
    ctx.lineTo(cx - cornerX, cornerEndY);
    ctx.moveTo(cx + cornerX, baseY);
    ctx.lineTo(cx + cornerX, cornerEndY);
    ctx.stroke();

    const arcAngle = Math.atan2(2.95, 6.7);
    ctx.beginPath();
    if (dir === 1) {
      ctx.ellipse(cx, hoopY, 7.24 * m2pxX, 7.24 * m2pxY, 0, arcAngle, Math.PI - arcAngle);
    } else {
      ctx.ellipse(cx, hoopY, 7.24 * m2pxX, 7.24 * m2pxY, 0, Math.PI + arcAngle, Math.PI * 2 - arcAngle);
    }
    ctx.stroke();
  };

  drawHalfCourtEnd(0, 1);
  drawHalfCourtEnd(26.21, -1);

  // Full court outer warm-ivory boundary & midcourt division line
  ctx.strokeStyle = 'rgba(246, 241, 231, 0.95)';
  ctx.lineWidth = 5;
  ctx.strokeRect(sideL, baseNear, sideR - sideL, baseFar - baseNear);

  ctx.beginPath();
  ctx.moveTo(sideL, midCourtY);
  ctx.lineTo(sideR, midCourtY);
  ctx.stroke();

  // Center-court jump circle + HOOPVISION championship emblem
  ctx.fillStyle = 'rgba(22, 25, 34, 0.95)';
  ctx.beginPath();
  ctx.ellipse(cx, midCourtY, 2.2 * m2pxX, 2.2 * m2pxY, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#d4a259';
  ctx.lineWidth = 6;
  ctx.stroke();

  ctx.strokeStyle = 'rgba(246, 241, 231, 0.9)';
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.ellipse(cx, midCourtY, 0.72 * m2pxX, 0.72 * m2pxY, 0, 0, Math.PI * 2);
  ctx.stroke();

  ctx.save();
  ctx.fillStyle = 'rgba(246, 241, 231, 0.94)';
  ctx.font = '900 32px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('HV', cx, midCourtY);
  ctx.restore();

  // Baseline court lettering in muted warm gold-ivory
  ctx.save();
  ctx.fillStyle = 'rgba(212, 162, 89, 0.42)';
  ctx.font = '900 28px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('HOOPVISION ARENA', cx, baseNear - 28);
  ctx.fillText('HOOPVISION ARENA', cx, baseFar + 46);
  ctx.restore();

  // Subtle warm stadium overhead spotlight sheen across both shooting lanes + court-edge vignette
  for (const spotZ of [2.4, 23.8]) {
    const sy = worldToCanvasY(spotZ);
    const pool = ctx.createRadialGradient(cx, sy, 20, cx, sy, 6.2 * m2pxX);
    pool.addColorStop(0, 'rgba(255, 246, 224, 0.16)');
    pool.addColorStop(0.55, 'rgba(255, 236, 200, 0.05)');
    pool.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = pool;
    ctx.fillRect(sideL, baseNear, sideR - sideL, baseFar - baseNear);
  }

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.anisotropy = 2;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.anisotropy = 2;

  return { map, roughnessMap, bumpMap };
}

/**
 * Generates quilted stitched vinyl wall-padding textures for the arena baseline wall.
 */
export function createWallPaddingTextures(): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const width = 1024;
  const height = 256;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = width;
  bumpCanvas.height = height;
  const bCtx = bumpCanvas.getContext('2d')!;

  const panels = 16;
  const panelW = width / panels;

  for (let i = 0; i < panels; i++) {
    const x = i * panelW;
    // Matte architectural graphite-charcoal leather cushion per pad panel
    const g = ctx.createLinearGradient(x, 0, x + panelW, 0);
    g.addColorStop(0, '#101218');
    g.addColorStop(0.15, '#1b1e28');
    g.addColorStop(0.5, '#242834');
    g.addColorStop(0.85, '#1b1e28');
    g.addColorStop(1, '#0e1015');
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, panelW, height);

    // Subtle vertical lighting falloff top-to-bottom
    const vg = ctx.createLinearGradient(0, 0, 0, height);
    vg.addColorStop(0, 'rgba(255,244,226,0.07)');
    vg.addColorStop(0.6, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.36)');
    ctx.fillStyle = vg;
    ctx.fillRect(x, 0, panelW, height);

    // Bump height map: rounded pillow per panel, deep dark seam between panels
    const bg = bCtx.createLinearGradient(x, 0, x + panelW, 0);
    bg.addColorStop(0, '#181818');
    bg.addColorStop(0.14, '#c8c8c8');
    bg.addColorStop(0.5, '#f0f0f0');
    bg.addColorStop(0.86, '#c8c8c8');
    bg.addColorStop(1, '#181818');
    bCtx.fillStyle = bg;
    bCtx.fillRect(x, 0, panelW, height);
  }

  // Refined burnt-amber + champagne-gold upper trim stripe
  ctx.fillStyle = 'rgba(217, 88, 38, 0.9)';
  ctx.fillRect(0, 0, width, 10);
  ctx.fillStyle = 'rgba(212, 162, 89, 0.55)';
  ctx.fillRect(0, 12, width, 3);
  ctx.fillStyle = 'rgba(246, 241, 231, 0.06)';
  ctx.fillRect(0, height * 0.58, width, 2);

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.anisotropy = 4;

  return { map, bumpMap };
}

/**
 * Architectural acoustic ribbed wall texture for the upper indoor arena bowl.
 */
export function createArenaWallTexture(): THREE.CanvasTexture {
  const width = 1024;
  const height = 512;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, height);
  grad.addColorStop(0, '#090a0f');
  grad.addColorStop(0.45, '#151720');
  grad.addColorStop(1, '#0e1017');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Subtle vertical acoustic ribs & architectural beams
  for (let x = 0; x < width; x += 24) {
    ctx.fillStyle = x % 96 === 0 ? 'rgba(255,244,226,0.045)' : 'rgba(255,244,226,0.015)';
    ctx.fillRect(x, 0, 2, height);
    ctx.fillStyle = 'rgba(0,0,0,0.24)';
    ctx.fillRect(x + 2, 0, 2, height);
  }

  // Horizontal structural stringers
  for (const y of [110, 250, 390]) {
    ctx.fillStyle = 'rgba(212,162,89,0.04)';
    ctx.fillRect(0, y, width, 4);
    ctx.fillStyle = 'rgba(0,0,0,0.38)';
    ctx.fillRect(0, y + 4, width, 5);
  }

  // Warm golden-amber spotlight pool glow behind the hoop
  const glow = ctx.createRadialGradient(width * 0.5, height * 0.35, 30, width * 0.5, height * 0.45, width * 0.44);
  glow.addColorStop(0, 'rgba(232, 165, 86, 0.14)');
  glow.addColorStop(0.55, 'rgba(217, 88, 38, 0.05)');
  glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Creates a crisp rafters banner texture hanging from the indoor arena ceiling.
 */
export function createBannerTexture(
  title: string,
  subtitle: string,
  accent: string,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, 256, 512);

  ctx.strokeStyle = accent;
  ctx.lineWidth = 10;
  ctx.strokeRect(14, 14, 228, 484);

  ctx.fillStyle = accent;
  ctx.fillRect(28, 36, 200, 12);
  ctx.fillRect(28, 464, 200, 12);

  ctx.fillStyle = '#f8fafc';
  ctx.font = '900 34px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(title, 128, 225);

  ctx.fillStyle = accent;
  ctx.font = '700 22px Inter, system-ui, sans-serif';
  ctx.fillText(subtitle, 128, 275);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Generates a high-detail 10-row arena seating bowl texture (rendered on a single sloped mesh
 * per side — replacing 46 separate tier draw calls while looking dramatically more realistic):
 * molded seats, glowing stair aisle markers, concrete tunnel portals (vomitories), and dim crowd.
 */
export function createBleacherTexture(): THREE.CanvasTexture {
  const width = 1024;
  const height = 512;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  const bg = ctx.createLinearGradient(0, 0, 0, height);
  bg.addColorStop(0, '#090a0e');
  bg.addColorStop(0.45, '#13151d');
  bg.addColorStop(1, '#0d0f15');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  const rand = mulberry32(9001);
  const rows = 9;
  const rowH = height / rows;
  const seatsPerRow = 44;
  const seatW = width / seatsPerRow;

  for (let r = 0; r < rows; r++) {
    const y0 = r * rowH;
    // Upper rows recede subtly into warm-dark stadium haze
    const depthAlpha = 0.42 + (r / rows) * 0.58;

    // Concrete riser step line
    ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.fillRect(0, y0 + rowH - 5, width, 5);
    ctx.fillStyle = `rgba(212, 162, 89, ${0.07 * depthAlpha})`;
    ctx.fillRect(0, y0, width, 2);

    for (let i = 0; i < seatsPerRow; i++) {
      // Stair aisle every 11 seats with warm amber-gold LED step markers
      if (i % 11 === 5) {
        ctx.fillStyle = '#0a0b10';
        ctx.fillRect(i * seatW, y0, seatW, rowH);
        ctx.fillStyle = `rgba(212, 162, 89, ${0.65 * depthAlpha})`;
        ctx.fillRect(i * seatW + 3, y0 + rowH - 8, seatW - 6, 3);
        continue;
      }

      const x = i * seatW + 1.5;
      const w = seatW - 3;
      const shade = Math.floor((rand() - 0.5) * 14);
      // Warm matte charcoal arena seats (cohesive editorial backdrop!)
      ctx.fillStyle = `rgba(${28 + shade}, ${31 + shade}, ${40 + shade}, ${depthAlpha})`;
      ctx.fillRect(x, y0 + 8, w, rowH - 14);
      ctx.fillStyle = `rgba(246, 241, 231, ${0.09 * depthAlpha})`;
      ctx.fillRect(x + 1, y0 + 8, w - 2, 2);

      // Tasteful muted prime-time arena crowd silhouettes (charcoal, ivory, burgundy, muted gold)
      if (rand() < 0.35 + (r / rows) * 0.3) {
        const roll = rand();
        const [sr, sg, sb] =
          roll > 0.82
            ? [142, 62, 34] // muted burnt-amber jersey
            : roll > 0.65
              ? [136, 118, 92] // warm cream/tan jacket
              : [36 + Math.floor(rand() * 24), 39 + Math.floor(rand() * 24), 48 + Math.floor(rand() * 26)];
        ctx.fillStyle = `rgba(${sr}, ${sg}, ${sb}, ${0.56 * depthAlpha})`;
        ctx.beginPath();
        ctx.ellipse(x + w * 0.5, y0 + rowH * 0.64, w * 0.44, rowH * 0.3, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = `rgba(16, 17, 22, ${0.8 * depthAlpha})`;
        ctx.beginPath();
        ctx.arc(x + w * 0.5, y0 + rowH * 0.32, w * 0.24, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Two recessed arena tunnel entrances (vomitories) in the upper-mid seating bowl
  for (const tx of [width * 0.25, width * 0.75]) {
    ctx.fillStyle = '#06070a';
    ctx.fillRect(tx - 38, height * 0.14, 76, height * 0.34);
    ctx.strokeStyle = 'rgba(212, 162, 89, 0.28)';
    ctx.lineWidth = 3;
    ctx.strokeRect(tx - 38, height * 0.14, 76, height * 0.34);
    ctx.fillStyle = 'rgba(217, 88, 38, 0.55)';
    ctx.fillRect(tx - 34, height * 0.14 + 4, 68, 4);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.repeat.set(2, 1);
  tex.anisotropy = 4;
  return tex;
}

/**
 * Generates crisp LED courtside scorer's table ribbon graphic texture.
 */
export function createScorerTableTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#080c14';
  ctx.fillRect(0, 0, 1024, 128);
  ctx.fillStyle = '#ff5c16';
  ctx.fillRect(0, 0, 1024, 10);
  ctx.fillRect(0, 118, 1024, 10);

  ctx.fillStyle = '#f8fafc';
  ctx.font = '900 44px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('HOOPVISION  •  PRO COURT  •  LIVE ARENA', 512, 66);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Generates brushed architectural steel / dark concrete bump texture for trusses & stanchion.
 */
export function createBrushedMetalTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#242c3c';
  ctx.fillRect(0, 0, 256, 256);
  const rand = mulberry32(7711);
  for (let y = 0; y < 256; y += 2) {
    const v = Math.floor(28 + rand() * 26);
    ctx.fillStyle = `rgb(${v}, ${v + 6}, ${v + 16})`;
    ctx.fillRect(0, y, 256, 2);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}
