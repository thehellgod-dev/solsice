import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  fbm2D,
  lakeDepth,
  lakeShoreField,
  mulberry32,
  noise3D,
  ridgedMultifractal3D,
  terrainHeight,
  WATER_LEVEL,
} from './noise';

/** Normalizes BufferGeometry attributes before merging so normals & UVs stay valid */
function prepForMerge(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  if (!g.attributes.normal) {
    g.computeVertexNormals();
  }
  if (!g.attributes.uv) {
    const count = g.attributes.position.count;
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  return g;
}

function safeMerge(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const prepared = geos.map(prepForMerge);
  const merged = mergeGeometries(prepared, false);
  geos.forEach((g) => g.dispose());
  prepared.forEach((g) => g.dispose());
  if (!merged) {
    throw new Error('Failed to merge procedural geometries');
  }
  merged.computeVertexNormals();
  merged.computeBoundingSphere();
  return merged;
}

/** Smoothly builds a radius-tapered TubeGeometry along a CatmullRomCurve3 */
function buildTaperedTube(
  curve: THREE.CatmullRomCurve3,
  tubularSegments: number,
  radiusStart: number,
  radiusEnd: number,
  radialSegments = 8
): THREE.BufferGeometry {
  const geo = new THREE.TubeGeometry(curve, tubularSegments, 1.0, radialSegments, false);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const center = new THREE.Vector3();
  const v = new THREE.Vector3();
  const ringCount = radialSegments + 1;

  for (let i = 0; i <= tubularSegments; i++) {
    const u = i / tubularSegments;
    curve.getPointAt(u, center);
    const r = THREE.MathUtils.lerp(radiusStart, radiusEnd, Math.pow(u, 0.85));
    for (let j = 0; j < ringCount; j++) {
      const idx = i * ringCount + j;
      v.fromBufferAttribute(pos, idx).sub(center).multiplyScalar(r).add(center);
      pos.setXYZ(idx, v.x, v.y, v.z);
    }
  }
  geo.computeVertexNormals();
  return geo;
}

/** 1. High-resolution 220x220 domain-warped terrain with smooth recomputed normals */
export function buildSnowTerrainGeometry(size = 148, segments = 220): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(size, size, segments, segments);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setY(i, terrainHeight(x, z));
  }
  geo.computeVertexNormals();

  const norm = geo.attributes.normal as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const colDeepBank = new THREE.Color('#193554');
  const colSnowMid = new THREE.Color('#9fb6cf'); // cool slate/indigo shadow snow
  const colSnowCrest = new THREE.Color('#eef4fa'); // soft off-white highlight (never clips)
  const colRock = new THREE.Color('#1b2a3e');
  const tmp = new THREE.Color();

  const cabinAO: [number, number][] = [
    [-10.8, 5.8],
    [12.4, -7.8],
  ];

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const y = pos.getY(i);
    const ny = norm.getY(i);
    const sd = lakeShoreField(x, z);

    const hNorm = THREE.MathUtils.clamp((y + 0.8) / 16.0, 0, 1);
    tmp.lerpColors(colSnowMid, colSnowCrest, Math.pow(hNorm, 0.78));

    // Dark exposed alpine cliff faces on steeper slopes
    const steep = THREE.MathUtils.smoothstep(ny, 0.76, 0.42);
    tmp.lerp(colRock, steep * 0.72);

    // Subtle icy blue-teal undertone inside recessed shoreline basin
    const wetMask = 1 - THREE.MathUtils.smoothstep(sd, -0.6, 1.8);
    tmp.lerp(colDeepBank, wetMask * 0.82);

    // Soft contact-shadow AO darkening under cabin footprints
    let ao = 1.0;
    for (const [cx, cz] of cabinAO) {
      const d = Math.hypot(x - cx, z - cz);
      ao *= THREE.MathUtils.lerp(0.56, 1.0, THREE.MathUtils.smoothstep(d, 1.4, 4.2));
    }
    tmp.multiplyScalar(ao);

    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeBoundingSphere();
  return geo;
}

/** 2. Organic recessed frozen lake shoreline mesh with Beer-Lambert depth attribute & rim fracture */
export function buildFrozenLakeGeometry(radialRings = 34, angularSegs = 88): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const depths: number[] = [];
  const shoreRims: number[] = [];
  const indices: number[] = [];

  // Center vertex
  positions.push(-0.5, WATER_LEVEL, -1.8);
  uvs.push(0.5, 0.5);
  depths.push(lakeDepth(-0.5, -1.8));
  shoreRims.push(0);

  for (let r = 1; r <= radialRings; r++) {
    const t = r / radialRings;
    for (let a = 0; a <= angularSegs; a++) {
      const ang = (a / angularSegs) * Math.PI * 2;
      const dx = Math.cos(ang);
      const dz = Math.sin(ang);

      // Binary search organic shoreline contour where lakeShoreField == 0.45
      let lo = 1.0;
      let hi = 17.5;
      for (let it = 0; it < 10; it++) {
        const mid = (lo + hi) * 0.5;
        if (lakeShoreField(-0.5 + dx * mid, -1.8 + dz * mid) < 0.45) {
          lo = mid;
        } else {
          hi = mid;
        }
      }
      const radius = lo * t;
      const wx = -0.5 + dx * radius;
      const wz = -1.8 + dz * radius;

      // Subtle ice rim fracture displacement near shoreline edge
      const rimMask = THREE.MathUtils.smoothstep(t, 0.8, 1.0);
      const fracture = fbm2D(wx * 0.72, wz * 0.72, 3) * 0.14 * rimMask;

      positions.push(wx, WATER_LEVEL + fracture, wz);
      uvs.push(0.5 + dx * t * 0.5, 0.5 + dz * t * 0.5);
      depths.push(lakeDepth(wx, wz));
      shoreRims.push(rimMask);
    }
  }

  const stride = angularSegs + 1;
  // Center fan
  for (let a = 0; a < angularSegs; a++) {
    indices.push(0, 1 + a + 1, 1 + a);
  }
  // Concentric organic rings
  for (let r = 1; r < radialRings; r++) {
    const row0 = 1 + (r - 1) * stride;
    const row1 = 1 + r * stride;
    for (let a = 0; a < angularSegs; a++) {
      const p00 = row0 + a;
      const p01 = row0 + a + 1;
      const p10 = row1 + a;
      const p11 = row1 + a + 1;
      indices.push(p00, p01, p11);
      indices.push(p00, p11, p10);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aDepth', new THREE.Float32BufferAttribute(depths, 1));
  geo.setAttribute('aShoreRim', new THREE.Float32BufferAttribute(shoreRims, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * 3. Multi-tier organic conifer builder (ZERO ConeGeometry, ZERO CylinderGeometry, ZERO flatShading!)
 *    - Curved central trunk: CatmullRomCurve3 + tapered TubeGeometry.
 *    - 6 staggered whorls of drooping bough fronds sculpted from displaced IcosahedronGeometry.
 *    - Snow accumulation conforms via normal.y > 0.45 inside the foliage material shader!
 */
export interface OrganicTreeGeos {
  trunkGeo: THREE.BufferGeometry;
  foliageGeo: THREE.BufferGeometry;
  dispose: () => void;
}

function createBoughFrond(
  length: number,
  width: number,
  thickness: number,
  seed: number
): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1, 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);

    // Map z [-1..1] along branch reach [0..length]
    const reach = (z + 1) * 0.5;
    // Wide feathered bough shoulders tapering organically toward drooping needle tip
    const envelope = Math.sin(Math.pow(reach, 0.72) * Math.PI * 0.96);
    const needleWave = 1 + Math.sin(reach * 18.0 + seed) * 0.14;
    const jitter = noise3D(x * 2.3 + seed, y * 2.1, z * 2.7 - seed) * 0.18;

    const px = x * width * (0.28 + envelope * 0.78) * needleWave + jitter * 0.22;
    const droop = -Math.pow(reach, 1.85) * length * 0.34 + Math.sin(reach * Math.PI) * thickness * 0.35;
    const py = y * thickness * (0.45 + envelope * 0.55) + droop + jitter * 0.14;
    const pz = reach * length;

    pos.setXYZ(i, px, py, pz);
  }

  geo.computeVertexNormals();
  return geo;
}

export function buildOrganicPineGeos(seed = 2026): OrganicTreeGeos {
  const rand = mulberry32(seed);

  // Curved organically tapering trunk (CatmullRomCurve3 + TubeGeometry)
  const trunkCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, -0.3, 0),
    new THREE.Vector3(0.05, 0.95, -0.03),
    new THREE.Vector3(-0.04, 2.35, 0.04),
    new THREE.Vector3(0.03, 3.65, -0.02),
    new THREE.Vector3(0.0, 4.75, 0.0),
  ]);
  const trunkGeo = buildTaperedTube(trunkCurve, 16, 0.2, 0.03, 8);

  // 6 staggered whorls of organic drooping bough clusters
  const fronds: THREE.BufferGeometry[] = [];
  const whorls = [
    { y: 1.05, count: 7, len: 1.65, w: 0.56, thick: 0.24, pitch: 0.12 },
    { y: 1.72, count: 6, len: 1.44, w: 0.5, thick: 0.22, pitch: 0.1 },
    { y: 2.36, count: 6, len: 1.22, w: 0.44, thick: 0.2, pitch: 0.06 },
    { y: 2.98, count: 5, len: 0.98, w: 0.36, thick: 0.18, pitch: 0.02 },
    { y: 3.56, count: 5, len: 0.74, w: 0.3, thick: 0.16, pitch: -0.05 },
    { y: 4.12, count: 4, len: 0.48, w: 0.22, thick: 0.14, pitch: -0.14 },
  ];

  whorls.forEach((whorl, wi) => {
    const yawOffset = wi * 0.58 + rand() * 0.35;
    for (let i = 0; i < whorl.count; i++) {
      const yaw = yawOffset + (i / whorl.count) * Math.PI * 2 + (rand() - 0.5) * 0.24;
      const frond = createBoughFrond(
        whorl.len * (0.9 + rand() * 0.22),
        whorl.w * (0.9 + rand() * 0.2),
        whorl.thick,
        seed + wi * 31 + i * 17
      );
      frond.rotateX(whorl.pitch + (rand() - 0.5) * 0.08);
      frond.rotateY(yaw);
      frond.translate(0, whorl.y + (rand() - 0.5) * 0.1, 0);
      fronds.push(frond);
    }
  });

  // Sculpted organic leader crown tuft
  const crown = new THREE.IcosahedronGeometry(0.24, 2);
  crown.scale(0.68, 1.85, 0.68);
  crown.translate(0, 4.66, 0);
  fronds.push(crown);

  const foliageGeo = safeMerge(fronds);

  return {
    trunkGeo,
    foliageGeo,
    dispose: () => {
      trunkGeo.dispose();
      foliageGeo.dispose();
    },
  };
}

/** 4. High-detail sculpted ice crystal spire (Icosahedron detail: 4 + ridged multifractal noise) */
export function buildSculptedCrystalGeometry(seed = 314): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1, 4);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    // Stretch vertically along Y, asymmetric taper to organic quartz spire tip
    const baseY = v.y;
    v.y *= 2.5;
    if (baseY > 0) {
      const tip = Math.min(1, baseY);
      const taper = 1 - Math.pow(tip, 1.25) * 0.78;
      v.x *= taper * 0.78;
      v.z *= taper * 0.64;
    } else {
      v.y *= 0.62;
      v.x *= 0.88;
      v.z *= 0.74;
    }

    // Displace with ridged multifractal 3D noise for smooth organic crystalline ridges
    const ridge = ridgedMultifractal3D(v.x * 1.45 + seed * 0.13, v.y * 0.95, v.z * 1.45, 4);
    const disp = 0.72 + ridge * 0.52;
    v.x *= disp;
    v.z *= disp;
    v.y += (ridge - 0.5) * 0.24 + 0.55;

    pos.setXYZ(i, v.x, v.y, v.z);
  }

  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/** Smooth wind-sculpted glacial framing rock / snow boulder */
export function buildOrganicRockGeometry(seed = 808): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1, 3);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const r = ridgedMultifractal3D(v.x * 1.2 + seed * 0.07, v.y * 1.4, v.z * 1.2, 3);
    v.multiplyScalar(0.76 + r * 0.48);
    v.y = v.y < 0 ? v.y * 0.34 : v.y * 0.62;
    pos.setXYZ(i, v.x * 1.25, v.y, v.z * 0.98);
  }

  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/** 5. Sculpted volumetric light shaft shell via LatheGeometry (ZERO ConeGeometry!) */
export function buildVolumetricShaftGeometry(
  topRadius = 0.25,
  bottomRadius = 9.0,
  height = 36,
  radialSegments = 36
): THREE.BufferGeometry {
  const pts = [
    new THREE.Vector2(topRadius, height * 0.5),
    new THREE.Vector2(THREE.MathUtils.lerp(topRadius, bottomRadius, 0.33), height * 0.16),
    new THREE.Vector2(THREE.MathUtils.lerp(topRadius, bottomRadius, 0.66), -height * 0.16),
    new THREE.Vector2(bottomRadius, -height * 0.5),
  ];
  const geo = new THREE.LatheGeometry(pts, radialSegments);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/** 6. Storybook alpine cottage (ZERO ConeGeometry / ZERO CylinderGeometry) */
export interface CabinGeos {
  woodGeo: THREE.BufferGeometry;
  roofSnowGeo: THREE.BufferGeometry;
  stoneGeo: THREE.BufferGeometry;
  glowWindowGeo: THREE.BufferGeometry;
  dispose: () => void;
}

export function buildCozyCabinGeos(): CabinGeos {
  const woodParts: THREE.BufferGeometry[] = [];
  const snowParts: THREE.BufferGeometry[] = [];
  const stoneParts: THREE.BufferGeometry[] = [];
  const winParts: THREE.BufferGeometry[] = [];

  const gable = new THREE.Shape();
  gable.moveTo(-1.15, 0);
  gable.lineTo(1.15, 0);
  gable.lineTo(1.15, 1.15);
  gable.quadraticCurveTo(0.65, 1.85, 0, 2.28);
  gable.quadraticCurveTo(-0.65, 1.85, -1.15, 1.15);
  gable.closePath();

  const body = new THREE.ExtrudeGeometry(gable, {
    depth: 2.2,
    bevelEnabled: true,
    bevelThickness: 0.1,
    bevelSize: 0.08,
    bevelSegments: 4,
  });
  body.translate(0, -0.05, -1.1);
  woodParts.push(body);

  const roofShape = new THREE.Shape();
  roofShape.moveTo(-1.6, 0.96);
  roofShape.quadraticCurveTo(-0.85, 1.88, 0, 2.52);
  roofShape.quadraticCurveTo(0.85, 1.88, 1.6, 0.96);
  roofShape.lineTo(1.42, 0.84);
  roofShape.quadraticCurveTo(0.75, 1.68, 0, 2.22);
  roofShape.quadraticCurveTo(-0.75, 1.68, -1.42, 0.84);
  roofShape.closePath();

  const roof = new THREE.ExtrudeGeometry(roofShape, {
    depth: 2.72,
    bevelEnabled: true,
    bevelThickness: 0.16,
    bevelSize: 0.12,
    bevelSegments: 4,
  });
  roof.translate(0, 0, -1.36);
  const rPos = roof.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < rPos.count; i++) {
    const x = rPos.getX(i);
    const y = rPos.getY(i);
    const z = rPos.getZ(i);
    rPos.setY(i, y + fbm2D(x * 1.4, z * 1.4, 2) * 0.09);
  }
  snowParts.push(roof);

  // Sculpted stone mound base via LatheGeometry (no CylinderGeometry!)
  const basePts = [
    new THREE.Vector2(0.01, -0.35),
    new THREE.Vector2(1.82, -0.3),
    new THREE.Vector2(1.62, 0.05),
    new THREE.Vector2(1.42, 0.24),
    new THREE.Vector2(0.01, 0.25),
  ];
  const foundation = new THREE.LatheGeometry(basePts, 18);
  foundation.scale(1.02, 1.0, 1.08);
  stoneParts.push(foundation);

  // Tapered stone chimney via LatheGeometry
  const chimPts = [
    new THREE.Vector2(0.36, 1.45),
    new THREE.Vector2(0.3, 2.15),
    new THREE.Vector2(0.24, 2.7),
    new THREE.Vector2(0.32, 2.78),
    new THREE.Vector2(0.18, 2.78),
  ];
  const chimney = new THREE.LatheGeometry(chimPts, 12);
  chimney.translate(0.68, 0, -0.45);
  stoneParts.push(chimney);

  const chimneySnow = new THREE.IcosahedronGeometry(0.29, 2);
  chimneySnow.scale(1.18, 0.46, 1.18);
  chimneySnow.translate(0.68, 2.84, -0.45);
  snowParts.push(chimneySnow);

  const addWindow = (x: number, y: number, z: number, ry: number, scale = 1) => {
    const ws = new THREE.Shape();
    ws.moveTo(-0.24 * scale, -0.26 * scale);
    ws.lineTo(0.24 * scale, -0.26 * scale);
    ws.lineTo(0.24 * scale, 0.14 * scale);
    ws.absarc(0, 0.14 * scale, 0.24 * scale, 0, Math.PI, false);
    ws.closePath();
    const wg = new THREE.ExtrudeGeometry(ws, { depth: 0.06, bevelEnabled: false });
    wg.rotateY(ry);
    wg.translate(x, y, z);
    winParts.push(wg);
  };

  addWindow(-0.46, 0.72, 1.19, 0, 0.92);
  addWindow(0.46, 0.72, 1.19, 0, 0.92);
  addWindow(0, 1.48, 1.19, 0, 0.75);
  addWindow(1.24, 0.72, 0.15, Math.PI / 2, 0.95);
  addWindow(-1.24, 0.72, -0.15, -Math.PI / 2, 0.95);

  const woodGeo = safeMerge(woodParts);
  const roofSnowGeo = safeMerge(snowParts);
  const stoneGeo = safeMerge(stoneParts);
  const glowWindowGeo = safeMerge(winParts);

  return {
    woodGeo,
    roofSnowGeo,
    stoneGeo,
    glowWindowGeo,
    dispose: () => {
      woodGeo.dispose();
      roofSnowGeo.dispose();
      stoneGeo.dispose();
      glowWindowGeo.dispose();
    },
  };
}

/** 7. Sculpted sleigh hull with generous bevels (bevelSegments: 6), runners, brass rails & lantern hood */
export interface SleighGeos {
  hullGeo: THREE.BufferGeometry;
  runnerGeo: THREE.BufferGeometry;
  railGeo: THREE.BufferGeometry;
  crossbarGeo: THREE.BufferGeometry;
  seatGeo: THREE.BufferGeometry;
  sackGeo: THREE.BufferGeometry;
  lanternBodyGeo: THREE.BufferGeometry;
  dispose: () => void;
}

export function buildSleighGeos(): SleighGeos {
  const wallShape = new THREE.Shape();
  wallShape.moveTo(-1.38, -0.12);
  wallShape.bezierCurveTo(-1.72, 0.36, -1.6, 1.08, -0.98, 1.2);
  wallShape.bezierCurveTo(-0.56, 1.26, -0.45, 0.54, 0.08, 0.44);
  wallShape.bezierCurveTo(0.62, 0.35, 1.08, 0.8, 1.4, 0.9);
  wallShape.bezierCurveTo(1.62, 0.96, 1.68, 0.56, 1.46, 0.24);
  wallShape.bezierCurveTo(1.26, -0.02, 1.1, -0.18, 0.86, -0.2);
  wallShape.lineTo(-1.14, -0.2);
  wallShape.closePath();

  const hull = new THREE.ExtrudeGeometry(wallShape, {
    depth: 1.14,
    bevelEnabled: true,
    bevelThickness: 0.13,
    bevelSize: 0.09,
    bevelSegments: 6,
    curveSegments: 28,
  });
  hull.center();
  hull.rotateY(-Math.PI / 2);

  const hPos = hull.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < hPos.count; i++) {
    const x = hPos.getX(i);
    const y = hPos.getY(i);
    const z = hPos.getZ(i);
    const belly = 1 + Math.sin(THREE.MathUtils.clamp((y + 0.6) / 1.4, 0, 1) * Math.PI) * 0.12;
    const taperFront = z > 0.6 ? 1 - (z - 0.6) * 0.16 : 1;
    hPos.setX(i, x * belly * taperFront);
  }
  hull.computeVertexNormals();

  const runnerCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, -0.42, -1.56),
    new THREE.Vector3(0, -0.59, -0.94),
    new THREE.Vector3(0, -0.6, 0.56),
    new THREE.Vector3(0, -0.48, 1.3),
    new THREE.Vector3(0, -0.12, 1.72),
    new THREE.Vector3(0, 0.28, 1.56),
    new THREE.Vector3(0, 0.35, 1.28),
  ]);
  const rProfile = new THREE.Shape();
  rProfile.moveTo(-0.048, -0.028);
  rProfile.lineTo(0.048, -0.028);
  rProfile.lineTo(0.036, 0.028);
  rProfile.lineTo(-0.036, 0.028);
  rProfile.closePath();
  const runnerGeo = new THREE.ExtrudeGeometry(rProfile, {
    steps: 48,
    bevelEnabled: false,
    extrudePath: runnerCurve,
  });

  const makeRailCurve = (side: number) =>
    new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.64, 0.5, -1.18),
      new THREE.Vector3(side * 0.66, 0.7, -0.68),
      new THREE.Vector3(side * 0.64, 0.18, 0.06),
      new THREE.Vector3(side * 0.58, 0.44, 0.98),
      new THREE.Vector3(side * 0.48, 0.54, 1.34),
    ]);
  const railGeo = safeMerge([
    new THREE.TubeGeometry(makeRailCurve(1), 30, 0.034, 10, false),
    new THREE.TubeGeometry(makeRailCurve(-1), 30, 0.034, 10, false),
  ]);

  // Curved brass crossbars via TubeGeometry (zero CylinderGeometry!)
  const makeBar = (z: number) =>
    new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(-0.62, -0.56, z),
        new THREE.Vector3(0, -0.52, z),
        new THREE.Vector3(0.62, -0.56, z),
      ]),
      10,
      0.03,
      8,
      false
    );
  const crossbarGeo = safeMerge([makeBar(-0.7), makeBar(0.54)]);

  // Sculpted brass lantern mount + curved cupola cap via LatheGeometry (zero Cone/Cylinder!)
  const lanternPts = [
    new THREE.Vector2(0.032, -0.22),
    new THREE.Vector2(0.028, -0.08),
    new THREE.Vector2(0.09, -0.07),
    new THREE.Vector2(0.115, -0.04),
    new THREE.Vector2(0.12, 0.09),
    new THREE.Vector2(0.145, 0.11),
    new THREE.Vector2(0.07, 0.2),
    new THREE.Vector2(0.022, 0.24),
  ];
  const lanternBodyGeo = new THREE.LatheGeometry(lanternPts, 18);

  const seatPts = [
    new THREE.Vector2(0.001, -0.14),
    new THREE.Vector2(0.42, -0.12),
    new THREE.Vector2(0.52, 0.0),
    new THREE.Vector2(0.45, 0.13),
    new THREE.Vector2(0.001, 0.15),
  ];
  const seatGeo = new THREE.LatheGeometry(seatPts, 20);
  seatGeo.scale(1.06, 1.0, 0.68);
  seatGeo.computeVertexNormals();

  const sackPts = [
    new THREE.Vector2(0.001, 0.0),
    new THREE.Vector2(0.42, 0.04),
    new THREE.Vector2(0.58, 0.24),
    new THREE.Vector2(0.52, 0.58),
    new THREE.Vector2(0.32, 0.84),
    new THREE.Vector2(0.22, 0.96),
    new THREE.Vector2(0.34, 1.12),
    new THREE.Vector2(0.001, 1.1),
  ];
  const sackGeo = new THREE.LatheGeometry(sackPts, 24);
  const sPos = sackGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < sPos.count; i++) {
    const x = sPos.getX(i);
    const y = sPos.getY(i);
    const z = sPos.getZ(i);
    const ang = Math.atan2(z, x);
    const fold = 1 + Math.sin(ang * 5 + y * 4) * 0.08 + noise3D(x * 3, y * 3, z * 3) * 0.06;
    sPos.setX(i, x * fold);
    sPos.setZ(i, z * fold);
  }
  sackGeo.computeVertexNormals();

  return {
    hullGeo: hull,
    runnerGeo,
    railGeo,
    crossbarGeo,
    seatGeo,
    sackGeo,
    lanternBodyGeo,
    dispose: () => {
      hull.dispose();
      runnerGeo.dispose();
      railGeo.dispose();
      crossbarGeo.dispose();
      seatGeo.dispose();
      sackGeo.dispose();
      lanternBodyGeo.dispose();
    },
  };
}

/** 8. Sculpted reindeer (LatheGeometry torso/head, tapered TubeGeometry neck/legs & branching antlers) */
export interface ReindeerGeos {
  torsoGeo: THREE.BufferGeometry;
  neckHeadGeo: THREE.BufferGeometry;
  legGeo: THREE.BufferGeometry;
  antlerPairGeo: THREE.BufferGeometry;
  tailGeo: THREE.BufferGeometry;
  dispose: () => void;
}

export function buildReindeerGeos(): ReindeerGeos {
  const torsoPts = [
    new THREE.Vector2(0.001, -0.62),
    new THREE.Vector2(0.18, -0.52),
    new THREE.Vector2(0.26, -0.26),
    new THREE.Vector2(0.21, 0.08),
    new THREE.Vector2(0.28, 0.38),
    new THREE.Vector2(0.22, 0.58),
    new THREE.Vector2(0.001, 0.65),
  ];
  const torsoGeo = new THREE.LatheGeometry(torsoPts, 20);
  torsoGeo.rotateX(Math.PI / 2);
  torsoGeo.scale(0.86, 1.06, 1.0);
  torsoGeo.computeVertexNormals();

  const neckCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, 0.28, 0.08),
    new THREE.Vector3(0, 0.54, 0.2),
  ]);
  const neck = buildTaperedTube(neckCurve, 12, 0.17, 0.105, 10);

  const headPts = [
    new THREE.Vector2(0.001, -0.18),
    new THREE.Vector2(0.14, -0.12),
    new THREE.Vector2(0.155, 0.02),
    new THREE.Vector2(0.11, 0.18),
    new THREE.Vector2(0.068, 0.34),
    new THREE.Vector2(0.001, 0.38),
  ];
  const head = new THREE.LatheGeometry(headPts, 16);
  head.rotateX(Math.PI / 2 + 0.18);
  head.scale(0.85, 0.94, 1.0);
  head.translate(0, 0.58, 0.28);

  const makeEar = (side: number) => {
    const ear = new THREE.SphereGeometry(0.06, 10, 8);
    ear.scale(0.45, 1.55, 0.72);
    ear.rotateZ(-side * 0.62);
    ear.rotateX(-0.22);
    ear.translate(side * 0.14, 0.72, 0.14);
    return ear;
  };
  const neckHeadGeo = safeMerge([neck, head, makeEar(-1), makeEar(1)]);

  const legCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, -0.22, -0.04),
    new THREE.Vector3(0, -0.46, 0.02),
    new THREE.Vector3(0, -0.54, 0.05),
  ]);
  const legGeo = buildTaperedTube(legCurve, 10, 0.058, 0.032, 8);

  const buildSingleAntler = (side: number): THREE.BufferGeometry[] => {
    const main = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.07, 0.0, 0.0),
      new THREE.Vector3(side * 0.16, 0.18, -0.06),
      new THREE.Vector3(side * 0.28, 0.36, -0.04),
      new THREE.Vector3(side * 0.34, 0.52, 0.08),
    ]);
    const tine1 = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.15, 0.16, -0.04),
      new THREE.Vector3(side * 0.18, 0.28, 0.14),
      new THREE.Vector3(side * 0.22, 0.38, 0.24),
    ]);
    const tine2 = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.24, 0.32, -0.04),
      new THREE.Vector3(side * 0.16, 0.48, -0.14),
      new THREE.Vector3(side * 0.14, 0.56, -0.12),
    ]);
    const tine3 = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.28, 0.38, 0.0),
      new THREE.Vector3(side * 0.42, 0.48, 0.02),
    ]);
    return [
      buildTaperedTube(main, 12, 0.025, 0.01, 6),
      buildTaperedTube(tine1, 8, 0.016, 0.008, 5),
      buildTaperedTube(tine2, 8, 0.015, 0.008, 5),
      buildTaperedTube(tine3, 6, 0.013, 0.007, 5),
    ];
  };
  const antlerPairGeo = safeMerge([...buildSingleAntler(-1), ...buildSingleAntler(1)]);

  const tailGeo = new THREE.SphereGeometry(0.085, 10, 8);
  tailGeo.scale(0.85, 1.4, 0.72);

  return {
    torsoGeo,
    neckHeadGeo,
    legGeo,
    antlerPairGeo,
    tailGeo,
    dispose: () => {
      torsoGeo.dispose();
      neckHeadGeo.dispose();
      legGeo.dispose();
      antlerPairGeo.dispose();
      tailGeo.dispose();
    },
  };
}

/** 9. Sculpted rounded Santa figure (LatheGeometry coat/beard + tapered TubeGeometry droopy hat) */
export interface SantaGeos {
  coatGeo: THREE.BufferGeometry;
  furGeo: THREE.BufferGeometry;
  beardGeo: THREE.BufferGeometry;
  hatGeo: THREE.BufferGeometry;
  dispose: () => void;
}

export function buildSantaGeos(): SantaGeos {
  const coatPts = [
    new THREE.Vector2(0.001, 0.0),
    new THREE.Vector2(0.36, 0.02),
    new THREE.Vector2(0.38, 0.24),
    new THREE.Vector2(0.33, 0.46),
    new THREE.Vector2(0.26, 0.62),
    new THREE.Vector2(0.14, 0.68),
    new THREE.Vector2(0.001, 0.69),
  ];
  const coatGeo = new THREE.LatheGeometry(coatPts, 22);

  const mantle = new THREE.TorusGeometry(0.23, 0.075, 10, 22);
  mantle.rotateX(Math.PI / 2);
  mantle.translate(0, 0.62, 0);

  const hatBrim = new THREE.TorusGeometry(0.195, 0.06, 10, 22);
  hatBrim.rotateX(Math.PI / 2 - 0.14);
  hatBrim.translate(0, 0.96, 0.02);
  const furGeo = safeMerge([mantle, hatBrim]);

  const beardPts = [
    new THREE.Vector2(0.001, -0.24),
    new THREE.Vector2(0.11, -0.16),
    new THREE.Vector2(0.19, -0.02),
    new THREE.Vector2(0.18, 0.1),
    new THREE.Vector2(0.001, 0.12),
  ];
  const beardGeo = new THREE.LatheGeometry(beardPts, 18);
  beardGeo.scale(1.0, 1.0, 0.72);
  beardGeo.translate(0, 0.74, 0.13);

  const hatCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.96, 0.0),
    new THREE.Vector3(0.02, 1.18, -0.08),
    new THREE.Vector3(0.06, 1.24, -0.28),
    new THREE.Vector3(0.09, 1.12, -0.44),
  ]);
  const hatGeo = buildTaperedTube(hatCurve, 14, 0.18, 0.04, 12);

  return {
    coatGeo,
    furGeo,
    beardGeo,
    hatGeo,
    dispose: () => {
      coatGeo.dispose();
      furGeo.dispose();
      beardGeo.dispose();
      hatGeo.dispose();
    },
  };
}
