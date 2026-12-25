import * as THREE from 'three';
import { fbm2D, mulberry32 } from './noise';

export interface ProceduralTextureSet {
  snowNormalMap: THREE.CanvasTexture;
  snowRoughnessMap: THREE.CanvasTexture;
  woodAlbedoMap: THREE.CanvasTexture;
  woodBumpMap: THREE.CanvasTexture;
  frostNoiseMap: THREE.CanvasTexture;
  dispose: () => void;
}

/** Seamless tileable helper via periodic 4-corner domain blend */
function tileableFbm(u: number, v: number, scale: number, octaves = 4): number {
  const x = u * scale;
  const y = v * scale;
  const w = scale;
  const n00 = fbm2D(x, y, octaves);
  const n10 = fbm2D(x - w, y, octaves);
  const n01 = fbm2D(x, y - w, octaves);
  const n11 = fbm2D(x - w, y - w, octaves);
  const nx0 = n00 * (1 - u) + n10 * u;
  const nx1 = n01 * (1 - u) + n11 * u;
  return nx0 * (1 - v) + nx1 * v;
}

/** Generates procedural PBR maps offscreen with zero external image dependencies */
export function createProceduralTextures(): ProceduralTextureSet {
  // 1. Snow micro-bump / normal map (512x512 wind ripples + crystalline sparkle facets)
  const snowSize = 512;
  const heightField = new Float32Array(snowSize * snowSize);
  const rand = mulberry32(773125);

  for (let y = 0; y < snowSize; y++) {
    const v = y / snowSize;
    for (let x = 0; x < snowSize; x++) {
      const u = x / snowSize;
      const drift = tileableFbm(u, v, 6.0, 4) * 0.55;
      const ripple = Math.sin((u * 8 + v * 2.0) * Math.PI * 2 + drift * 3.0) * 0.16;
      const grit = (rand() - 0.5) * 0.08;
      // Rare tilted micro-crystal facets so moonlight glints crisply
      const facet = rand() > 0.992 ? (rand() * 0.65 - 0.32) : 0;
      heightField[y * snowSize + x] = drift + ripple + grit + facet;
    }
  }

  const normalCanvas = document.createElement('canvas');
  normalCanvas.width = snowSize;
  normalCanvas.height = snowSize;
  const nCtx = normalCanvas.getContext('2d')!;
  const nImg = nCtx.createImageData(snowSize, snowSize);
  const strength = 2.8;

  for (let y = 0; y < snowSize; y++) {
    const ym = (y - 1 + snowSize) % snowSize;
    const yp = (y + 1) % snowSize;
    for (let x = 0; x < snowSize; x++) {
      const xm = (x - 1 + snowSize) % snowSize;
      const xp = (x + 1) % snowSize;
      const dx = (heightField[y * snowSize + xp] - heightField[y * snowSize + xm]) * strength;
      const dy = (heightField[yp * snowSize + x] - heightField[ym * snowSize + x]) * strength;
      const dz = 1.0;
      const invLen = 1 / Math.hypot(dx, dy, dz);
      const idx = (y * snowSize + x) * 4;
      nImg.data[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      nImg.data[idx + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      nImg.data[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      nImg.data[idx + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);

  const snowNormalMap = new THREE.CanvasTexture(normalCanvas);
  snowNormalMap.wrapS = snowNormalMap.wrapT = THREE.RepeatWrapping;
  snowNormalMap.repeat.set(16, 16);

  // 2. Matte powdery snow roughness map (0.90 to 0.98 variation, zero glossy glass patches)
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = 256;
  roughCanvas.height = 256;
  const rCtx = roughCanvas.getContext('2d')!;
  const rImg = rCtx.createImageData(256, 256);

  for (let y = 0; y < 256; y++) {
    const v = y / 256;
    for (let x = 0; x < 256; x++) {
      const u = x / 256;
      const n = tileableFbm(u, v, 6.0, 4) * 0.5 + 0.5;
      const grain = (rand() - 0.5) * 0.03;
      // Map cleanly into matte powdery range [0.90..0.98]
      const clamped = Math.max(0.9, Math.min(0.98, 0.9 + n * 0.08 + grain));
      const val = Math.round(clamped * 255);
      const idx = (y * 256 + x) * 4;
      rImg.data[idx] = val;
      rImg.data[idx + 1] = val;
      rImg.data[idx + 2] = val;
      rImg.data[idx + 3] = 255;
    }
  }
  rCtx.putImageData(rImg, 0, 0);

  const snowRoughnessMap = new THREE.CanvasTexture(roughCanvas);
  snowRoughnessMap.wrapS = snowRoughnessMap.wrapT = THREE.RepeatWrapping;
  snowRoughnessMap.repeat.set(14, 14);

  // 3. Varnished crimson wood grain (sleigh hull)
  const woodCanvas = document.createElement('canvas');
  woodCanvas.width = 256;
  woodCanvas.height = 256;
  const wCtx = woodCanvas.getContext('2d')!;
  const wImg = wCtx.createImageData(256, 256);

  const woodBumpCanvas = document.createElement('canvas');
  woodBumpCanvas.width = 256;
  woodBumpCanvas.height = 256;
  const wbCtx = woodBumpCanvas.getContext('2d')!;
  const wbImg = wbCtx.createImageData(256, 256);

  for (let y = 0; y < 256; y++) {
    const v = y / 256;
    for (let x = 0; x < 256; x++) {
      const u = x / 256;
      const warp = fbm2D(u * 3.0, v * 8.0, 3) * 0.25;
      const rings = Math.sin((u * 14 + warp * 8) * Math.PI) * 0.5 + 0.5;
      const fine = fbm2D(u * 24.0, v * 4.0, 2) * 0.14;
      const grain = Math.max(0, Math.min(1, rings * 0.75 + 0.25 + fine));

      const idx = (y * 256 + x) * 4;
      // Rich crimson lacquered mahogany tone
      wImg.data[idx] = Math.round(135 + grain * 62);
      wImg.data[idx + 1] = Math.round(16 + grain * 20);
      wImg.data[idx + 2] = Math.round(22 + grain * 22);
      wImg.data[idx + 3] = 255;

      const bv = Math.round(grain * 255);
      wbImg.data[idx] = bv;
      wbImg.data[idx + 1] = bv;
      wbImg.data[idx + 2] = bv;
      wbImg.data[idx + 3] = 255;
    }
  }
  wCtx.putImageData(wImg, 0, 0);
  wbCtx.putImageData(wbImg, 0, 0);

  const woodAlbedoMap = new THREE.CanvasTexture(woodCanvas);
  woodAlbedoMap.colorSpace = THREE.SRGBColorSpace;
  woodAlbedoMap.wrapS = woodAlbedoMap.wrapT = THREE.RepeatWrapping;

  const woodBumpMap = new THREE.CanvasTexture(woodBumpCanvas);
  woodBumpMap.wrapS = woodBumpMap.wrapT = THREE.RepeatWrapping;

  // 4. Soft frost / crystalline noise texture for ice veins & volumetric shimmer
  const frostCanvas = document.createElement('canvas');
  frostCanvas.width = 256;
  frostCanvas.height = 256;
  const fCtx = frostCanvas.getContext('2d')!;
  const fImg = fCtx.createImageData(256, 256);

  for (let y = 0; y < 256; y++) {
    const v = y / 256;
    for (let x = 0; x < 256; x++) {
      const u = x / 256;
      const n = tileableFbm(u, v, 8.0, 4) * 0.5 + 0.5;
      const val = Math.round(Math.pow(n, 1.35) * 255);
      const idx = (y * 256 + x) * 4;
      fImg.data[idx] = val;
      fImg.data[idx + 1] = val;
      fImg.data[idx + 2] = val;
      fImg.data[idx + 3] = 255;
    }
  }
  fCtx.putImageData(fImg, 0, 0);

  const frostNoiseMap = new THREE.CanvasTexture(frostCanvas);
  frostNoiseMap.wrapS = frostNoiseMap.wrapT = THREE.RepeatWrapping;

  return {
    snowNormalMap,
    snowRoughnessMap,
    woodAlbedoMap,
    woodBumpMap,
    frostNoiseMap,
    dispose: () => {
      snowNormalMap.dispose();
      snowRoughnessMap.dispose();
      woodAlbedoMap.dispose();
      woodBumpMap.dispose();
      frostNoiseMap.dispose();
    },
  };
}
