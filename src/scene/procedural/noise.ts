/**
 * Seeded deterministic PRNG, 2D/3D value noise, domain-warped fBM,
 * ridged multifractal noise, and shared alpine terrain/lake basin field.
 */

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(ix: number, iz: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function hash3(ix: number, iy: number, iz: number): number {
  let n =
    Math.imul(ix, 374761393) +
    Math.imul(iy, 668265263) +
    Math.imul(iz, 2147483647);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function noise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = fade(x - ix);
  const fz = fade(z - iz);

  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);

  return lerp(lerp(a, b, fx), lerp(c, d, fx), fz) * 2 - 1;
}

export function noise3D(x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = fade(x - ix);
  const fy = fade(y - iy);
  const fz = fade(z - iz);

  const n000 = hash3(ix, iy, iz);
  const n100 = hash3(ix + 1, iy, iz);
  const n010 = hash3(ix, iy + 1, iz);
  const n110 = hash3(ix + 1, iy + 1, iz);
  const n001 = hash3(ix, iy, iz + 1);
  const n101 = hash3(ix + 1, iy, iz + 1);
  const n011 = hash3(ix, iy + 1, iz + 1);
  const n111 = hash3(ix + 1, iy + 1, iz + 1);

  const nx00 = lerp(n000, n100, fx);
  const nx10 = lerp(n010, n110, fx);
  const nx01 = lerp(n001, n101, fx);
  const nx11 = lerp(n011, n111, fx);

  return lerp(lerp(nx00, nx10, fy), lerp(nx01, nx11, fy), fz) * 2 - 1;
}

export function fbm2D(x: number, z: number, octaves = 5): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const rx = x * freq * 0.8 - z * freq * 0.6;
    const rz = x * freq * 0.6 + z * freq * 0.8;
    value += noise2D(rx + i * 17.3, rz - i * 11.7) * amp;
    norm += amp;
    amp *= 0.48;
    freq *= 2.08;
  }
  return value / norm;
}

/** Domain-warped multi-octave fBM for organic wind-sculpted snowdrifts */
export function warpedFbm2D(x: number, z: number, octaves = 5): number {
  const wx = fbm2D(x + 1.7, z + 9.2, 3) * 1.45;
  const wz = fbm2D(x + 8.3, z + 2.8, 3) * 1.45;
  return fbm2D(x + wx, z + wz, octaves);
}

/** Ridged multifractal 3D noise for sculpted ice crystals & alpine peaks */
export function ridgedMultifractal3D(x: number, y: number, z: number, octaves = 4): number {
  let sum = 0;
  let freq = 1;
  let amp = 0.5;
  let weight = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    let signal = 1 - Math.abs(noise3D(x * freq + i * 5.7, y * freq - i * 3.1, z * freq + i * 7.9));
    signal *= signal * weight;
    weight = Math.max(0.15, Math.min(1, signal * 1.65));
    sum += signal * amp;
    norm += amp;
    freq *= 2.07;
    amp *= 0.5;
  }
  return sum / norm;
}

export function ridgedFbm2D(x: number, z: number, octaves = 4): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(noise2D(x * freq + i * 9.1, z * freq - i * 13.7));
    value += n * n * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.05;
  }
  return value / norm;
}

export const WATER_LEVEL = -0.68;

/** Organic lake basin signed radius (gentle rounded cove shape, zero awkward pinches) */
export function lakeShoreField(x: number, z: number): number {
  const cx = x + 0.5;
  const cz = z + 1.8;
  const warp = fbm2D(cx * 0.12 + 3.2, cz * 0.12 - 1.9, 2) * 1.15;
  const angle = Math.atan2(cz, cx);
  const lobe = Math.sin(angle * 3.0 + 0.6) * 0.72 + Math.cos(angle * 2.0 - 0.5) * 0.65;
  const dist = Math.hypot(cx * 0.94, cz * 1.06);
  return dist - (7.6 + lobe + warp);
}

/** 1.0 inside deep basin center, smoothly tapering to 0.0 beyond shoreline */
export function waterMask(x: number, z: number): number {
  return 1 - smoothstep(-1.2, 1.8, lakeShoreField(x, z));
}

/** Approximate lake water depth in world units for Beer-Lambert absorption */
export function lakeDepth(x: number, z: number): number {
  const sd = lakeShoreField(x, z);
  if (sd >= 0.4) return 0;
  return smoothstep(0.4, -6.5, sd) * 3.0;
}

/** Master sculpted terrain height: smooth basin -> calm village plaza terrace -> rolling foothills */
export function terrainHeight(x: number, z: number): number {
  const r = Math.hypot(x, z + 1.8);
  const sd = lakeShoreField(x, z);

  // Domain-warped rolling snowdrifts + soft wind ripples
  const drifts = warpedFbm2D(x * 0.044, z * 0.044, 4) * 2.6;
  const ripples = Math.sin(x * 0.3 + z * 0.14 + fbm2D(x * 0.1, z * 0.1, 2) * 2.2) * 0.09;
  const micro = fbm2D(x * 0.24, z * 0.24, 2) * 0.14;

  // Flat-ish cozy village plaza ring (sd 1.2 -> 10.5) so stalls, church, carousel & elves never drown or clip!
  const outerHillsMask = smoothstep(10.5, 22.0, sd);
  const plazaY = 0.22 + fbm2D(x * 0.06, z * 0.06, 2) * 0.32 + ripples * 0.4;

  // Sculpted smooth horizon mountain amphitheater
  const ridgeMask = smoothstep(26.0, 66.0, r);
  const smoothPeaks =
    (ridgedFbm2D(x * 0.026 + 2.1, z * 0.026 - 1.4, 3) * 0.62 +
      (warpedFbm2D(x * 0.032, z * 0.032, 4) * 0.5 + 0.5) * 0.38) *
    15.5;
  const vistaOpen =
    1 -
    0.58 *
      smoothstep(0.28, 1.0, z / Math.max(1, r)) *
      smoothstep(-0.32, 0.72, x / Math.max(1, r));

  // Gentle soft snowbank rim easing smoothly into recessed lake water
  const shoreLip = Math.exp(-Math.pow((sd - 1.15) / 1.5, 2)) * 0.22;
  const landHeight =
    plazaY + outerHillsMask * (1.25 + drifts) + micro + shoreLip + ridgeMask * smoothPeaks * vistaOpen;

  if (sd < 1.0) {
    const depth = lakeDepth(x, z);
    const basinY = WATER_LEVEL - 0.18 - depth;
    return lerp(basinY, landHeight, smoothstep(-1.1, 1.0, sd));
  }
  return landHeight;
}
