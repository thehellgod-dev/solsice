import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree, ThreeEvent } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import {
  CAMERA_PRESETS,
  CameraPresetId,
  THEME_PALETTES,
  ThemeId,
  ThemePalette,
} from '../utils/wishState';
import { lakeShoreField, mulberry32, terrainHeight } from './procedural/noise';
import { createProceduralTextures, ProceduralTextureSet } from './procedural/textures';
import {
  buildCozyCabinGeos,
  buildFrozenLakeGeometry,
  buildOrganicPineGeos,
  buildOrganicRockGeometry,
  buildSculptedCrystalGeometry,
  buildSnowTerrainGeometry,
  buildVolumetricShaftGeometry,
} from './procedural/geometries';
import {
  applyBoughSnowShader,
  applyCrystalFresnelShader,
  applySnowGlitterShader,
  applyTrunkWindShader,
  ColorGradeShader,
  FROZEN_LAKE_FRAG,
  FROZEN_LAKE_VERT,
  SharedWindUniforms,
  SKY_AURORA_FRAG,
  SKY_AURORA_VERT,
  SOFT_PARTICLE_FRAG,
  SOFT_PARTICLE_VERT,
  VOLUMETRIC_SHAFT_FRAG,
  VOLUMETRIC_SHAFT_VERT,
} from './shaders/arcticShaders';
import { SleighRig } from './SleighRig';
import { ChristmasVillage } from './ChristmasVillage';

export interface WinterSceneProps {
  theme: ThemeId;
  cameraPreset: CameraPresetId;
  reducedMotion: boolean;
  sparkTriggerKey: number;
  canvasRef: React.MutableRefObject<HTMLCanvasElement | null>;
  onInteractSpark?: () => void;
  onSleighHover?: () => void;
  onSantaFlyby?: () => void;
  onWebGLContextLost?: () => void;
  onLoadStatus?: (status: string) => void;
  onFirstFrame?: () => void;
}

const MOON_POS = new THREE.Vector3(-24, 23, -48);
const MOON_DIR = MOON_POS.clone().normalize();
const FOG_DENSITY = 0.0145;

function detectIsMobile(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.innerWidth < 768 ||
    Boolean(window.matchMedia && window.matchMedia('(pointer: coarse)').matches)
  );
}

/**
 * Temporary geometry verification audit (`?debugGeo=1` or `window.__runSolsticeGeoAudit()`).
 * Logs geometry.type, vertex count, normals presence, flatShading, and asserts ZERO
 * ConeGeometry, ZERO CylinderGeometry, and ZERO flatShading:true across the rendered scene.
 */
function GeometryAuditor() {
  const { scene } = useThree();

  useEffect(() => {
    const runAudit = () => {
      const rows: {
        name: string;
        geometryType: string;
        vertices: number;
        hasNormals: boolean;
        flatShading: boolean;
      }[] = [];
      const violations: string[] = [];

      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          const geo = mesh.geometry;
          const mat = mesh.material as THREE.MeshStandardMaterial | THREE.Material[];
          const flat = Array.isArray(mat)
            ? mat.some((m) => Boolean((m as THREE.MeshStandardMaterial).flatShading))
            : Boolean(mat?.flatShading);

          const type = geo?.type ?? 'Unknown';
          const verts = geo?.attributes?.position?.count ?? 0;
          const hasNormals = Boolean(geo?.attributes?.normal);
          const name = mesh.name || mesh.parent?.name || '(unnamed mesh)';

          rows.push({ name, geometryType: type, vertices: verts, hasNormals, flatShading: flat });

          if (type === 'ConeGeometry') {
            violations.push(`FORBIDDEN ConeGeometry found on "${name}"`);
          }
          if (type === 'CylinderGeometry') {
            violations.push(`FORBIDDEN CylinderGeometry found on "${name}"`);
          }
          if (flat) {
            violations.push(`FORBIDDEN flatShading:true found on "${name}"`);
          }
        }
      });

      const report = {
        totalMeshes: rows.length,
        violations,
        passed: violations.length === 0,
        meshes: rows,
      };
      (window as unknown as { __SOLSTICE_GEO_AUDIT__?: typeof report }).__SOLSTICE_GEO_AUDIT__ =
        report;

      const wantDebug =
        typeof window !== 'undefined' &&
        new URLSearchParams(window.location.search).get('debugGeo') === '1';

      if (wantDebug || violations.length > 0) {
        console.group('[Solstice ?debugGeo=1 Audit]');
        console.table(rows);
        if (violations.length === 0) {
          console.log(
            '%cPASS: 0 ConeGeometry, 0 CylinderGeometry, 0 flatShading:true across all rendered meshes.',
            'color:#4ade80;font-weight:bold'
          );
        } else {
          console.error('FAIL:', violations);
        }
        console.groupEnd();
      }
    };

    (window as unknown as { __runSolsticeGeoAudit__?: () => void }).__runSolsticeGeoAudit__ =
      runAudit;

    const timer = window.setTimeout(runAudit, 350);
    return () => window.clearTimeout(timer);
  }, [scene]);

  return null;
}

/** Procedural HDR environment map via PMREMGenerator + RoomEnvironment */
function EnvironmentIBL() {
  const { gl, scene } = useThree();

  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const room = new RoomEnvironment();
    const envTarget = pmrem.fromScene(room, 0.05);
    const prevEnv = scene.environment;
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.65;
    room.dispose();
    pmrem.dispose();

    return () => {
      scene.environment = prevEnv;
      envTarget.dispose();
    };
  }, [gl, scene]);

  return null;
}

/** Sky dome with atmospheric Mie-scattered haloed lunar disc (NO sphere moon!), stars & 3 aurora curtains */
function SkyDome({ palette, reducedMotion }: { palette: ThemePalette; reducedMotion: boolean }) {
  const matRef = useRef<THREE.ShaderMaterial>(null);

  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uTopColor: { value: new THREE.Color(palette.skyTop) },
      uMidColor: { value: new THREE.Color(palette.bg) },
      uHorizonColor: { value: new THREE.Color(palette.skyHorizon) },
      uAuroraA: { value: new THREE.Color(palette.auroraA) },
      uAuroraB: { value: new THREE.Color(palette.auroraB) },
      uMoonDir: { value: MOON_DIR.clone() },
      uMoonColor: { value: new THREE.Color(palette.moonColor) },
    }),
    []
  );

  useEffect(() => {
    uniforms.uTopColor.value.set(palette.skyTop);
    uniforms.uMidColor.value.set(palette.bg);
    uniforms.uHorizonColor.value.set(palette.skyHorizon);
    uniforms.uAuroraA.value.set(palette.auroraA);
    uniforms.uAuroraB.value.set(palette.auroraB);
    uniforms.uMoonColor.value.set(palette.moonColor);
  }, [palette, uniforms]);

  useFrame((state) => {
    if (matRef.current) {
      matRef.current.uniforms.uTime.value = reducedMotion ? 2.8 : state.clock.elapsedTime;
    }
  });

  return (
    <mesh name="SkyDome" scale={148} frustumCulled={false}>
      <sphereGeometry args={[1, 48, 32]} />
      <shaderMaterial
        ref={matRef}
        side={THREE.BackSide}
        depthWrite={false}
        uniforms={uniforms}
        vertexShader={SKY_AURORA_VERT}
        fragmentShader={SKY_AURORA_FRAG}
      />
    </mesh>
  );
}

/** Hero twinkling stars with cross-flare peaks triggering subtle selective bloom */
function HeroStars({ reducedMotion }: { reducedMotion: boolean }) {
  const matRef = useRef<THREE.ShaderMaterial>(null);
  const { geo, uniforms } = useMemo(() => {
    const rand = mulberry32(421225);
    const count = 420;
    const positions = new Float32Array(count * 3);
    const phases = new Float32Array(count);
    const sizes = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      const theta = rand() * Math.PI * 2;
      const phi = Math.acos(rand() * 0.78 + 0.18);
      const r = 84 + rand() * 34;
      positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.cos(phi);
      positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
      phases[i] = rand() * Math.PI * 2;
      sizes[i] = 1.6 + Math.pow(rand(), 3.0) * 4.8;
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    g.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    g.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    return { geo: g, uniforms: { uTime: { value: 0 } } };
  }, []);

  useEffect(() => () => geo.dispose(), [geo]);

  useFrame((state) => {
    if (matRef.current) {
      matRef.current.uniforms.uTime.value = reducedMotion ? 1.0 : state.clock.elapsedTime;
    }
  });

  return (
    <points geometry={geo} frustumCulled={false}>
      <shaderMaterial
        ref={matRef}
        transparent
        depthWrite={false}
        blending={THREE.AdditiveBlending}
        toneMapped={false}
        uniforms={uniforms}
        vertexShader={/* glsl */ `
          attribute float aPhase;
          attribute float aSize;
          uniform float uTime;
          varying float vTwinkle;
          void main() {
            vTwinkle = 0.4 + 0.6 * sin(uTime * 1.5 + aPhase);
            vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
            gl_PointSize = aSize * (225.0 / -mvPosition.z);
            gl_Position = projectionMatrix * mvPosition;
          }
        `}
        fragmentShader={/* glsl */ `
          varying float vTwinkle;
          void main() {
            vec2 uv = gl_PointCoord - 0.5;
            float d = length(uv);
            float core = smoothstep(0.5, 0.04, d);
            vec3 col = mix(vec3(0.76, 0.88, 1.0), vec3(1.0, 0.94, 0.82), vTwinkle);
            float intensity = core * (0.75 + vTwinkle * 1.15);
            gl_FragColor = vec4(col * intensity, core);
          }
        `}
      />
    </points>
  );
}

/** 2-tier GPU particle snow system synced to shared uWindDir & uWindStrength */
function TwoTierSnow({
  windUniforms,
  reducedMotion,
  isMobile,
}: {
  windUniforms: SharedWindUniforms;
  reducedMotion: boolean;
  isMobile: boolean;
}) {
  const farMatRef = useRef<THREE.ShaderMaterial>(null);
  const nearMatRef = useRef<THREE.ShaderMaterial>(null);

  const buildLayer = (count: number, spread: number, minScale: number, maxScale: number, seed: number) => {
    const rand = mulberry32(seed);
    const positions = new Float32Array(count * 3);
    const scales = new Float32Array(count);
    const speeds = new Float32Array(count);
    const phases = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (rand() - 0.5) * spread;
      positions[i * 3 + 1] = rand() * 36 - 2;
      positions[i * 3 + 2] = (rand() - 0.5) * spread;
      scales[i] = minScale + rand() * (maxScale - minScale);
      speeds[i] = 0.65 + rand() * 1.45;
      phases[i] = rand() * Math.PI * 2;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    g.setAttribute('aScale', new THREE.BufferAttribute(scales, 1));
    g.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
    g.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    return g;
  };

  const farGeo = useMemo(
    () => buildLayer(isMobile ? 950 : 2200, 86, 1.1, 2.2, 1125),
    [isMobile]
  );
  const nearGeo = useMemo(
    () => buildLayer(isMobile ? 650 : 1500, 34, 2.4, 5.2, 2235),
    [isMobile]
  );

  const farUniforms = useMemo(
    () => ({
      uTime: windUniforms.uTime,
      uWindDir: windUniforms.uWindDir,
      uWindStrength: windUniforms.uWindStrength,
      uIsBokeh: { value: 1.0 },
    }),
    [windUniforms]
  );
  const nearUniforms = useMemo(
    () => ({
      uTime: windUniforms.uTime,
      uWindDir: windUniforms.uWindDir,
      uWindStrength: windUniforms.uWindStrength,
      uIsBokeh: { value: 0.0 },
    }),
    [windUniforms]
  );

  useEffect(() => {
    return () => {
      farGeo.dispose();
      nearGeo.dispose();
    };
  }, [farGeo, nearGeo]);

  useFrame(() => {
    if (reducedMotion) return;
    // Uniform objects are shared directly with SceneContents wind driver
  });

  const snowVert = /* glsl */ `
    attribute float aScale;
    attribute float aSpeed;
    attribute float aPhase;
    uniform float uTime;
    uniform vec2 uWindDir;
    uniform float uWindStrength;
    uniform float uIsBokeh;
    varying float vAlpha;
    void main() {
      vec3 p = position;
      p.y = mod(p.y - uTime * aSpeed * mix(1.55, 0.85, uIsBokeh) + 2.0, 38.0) - 2.0;
      float drift = (uTime * aSpeed * 1.45 * uWindStrength);
      p.x += mod(drift * uWindDir.x + 12.0, 24.0) - 12.0 + sin(uTime * 0.45 + p.y * 0.14 + aPhase) * 1.4;
      p.z += mod(drift * uWindDir.y + 12.0, 24.0) - 12.0 + cos(uTime * 0.36 + p.x * 0.1 + aPhase * 1.3) * 1.1;
      vec4 mv = modelViewMatrix * vec4(p, 1.0);
      float dist = max(1.2, -mv.z);
      gl_PointSize = clamp(aScale * (120.0 / dist), 1.5, mix(18.0, 24.0, uIsBokeh));
      vAlpha = smoothstep(-2.0, 2.2, p.y) * smoothstep(36.0, 29.0, p.y) * mix(0.76, 0.32, uIsBokeh);
      gl_Position = projectionMatrix * mv;
    }
  `;

  const snowFrag = /* glsl */ `
    uniform float uIsBokeh;
    varying float vAlpha;
    void main() {
      float d = length(gl_PointCoord - 0.5);
      if (d > 0.5) discard;
      float soft = smoothstep(0.5, mix(0.12, 0.46, uIsBokeh), d);
      vec3 col = mix(vec3(0.95, 0.98, 1.0), vec3(0.74, 0.89, 1.0), uIsBokeh * 0.55);
      gl_FragColor = vec4(col, soft * vAlpha);
    }
  `;

  return (
    <group name="SnowSystem">
      <points geometry={farGeo} frustumCulled={false}>
        <shaderMaterial
          ref={farMatRef}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          uniforms={farUniforms}
          vertexShader={snowVert}
          fragmentShader={snowFrag}
        />
      </points>
      <points geometry={nearGeo} frustumCulled={false}>
        <shaderMaterial
          ref={nearMatRef}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          uniforms={nearUniforms}
          vertexShader={snowVert}
          fragmentShader={snowFrag}
        />
      </points>
    </group>
  );
}

/** 148x148 domain-warped terrain (smooth normals) + recessed contoured frozen lake */
function TerrainAndFrozenLake({
  palette,
  textures,
  windUniforms,
  reducedMotion,
  isMobile,
}: {
  palette: ThemePalette;
  textures: ProceduralTextureSet;
  windUniforms: SharedWindUniforms;
  reducedMotion: boolean;
  isMobile: boolean;
}) {
  const lakeMatRef = useRef<THREE.ShaderMaterial>(null);

  const terrainGeo = useMemo(
    () => buildSnowTerrainGeometry(144, isMobile ? 108 : 148),
    [isMobile]
  );
  const lakeGeo = useMemo(
    () => buildFrozenLakeGeometry(isMobile ? 22 : 30, isMobile ? 56 : 76),
    [isMobile]
  );

  const snowMat = useMemo(() => {
    const mat = new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      normalMap: textures.snowNormalMap,
      normalScale: new THREE.Vector2(0.75, 0.75),
      roughnessMap: textures.snowRoughnessMap,
      roughness: 1.0, // roughnessMap enforces matte powdery 0.90-0.98
      metalness: 0.0,
      clearcoat: 0.0,
      specularIntensity: 0.22,
      sheen: 0.26,
      sheenColor: new THREE.Color('#9fb6cf'),
      sheenRoughness: 0.92,
      flatShading: false,
    });
    applySnowGlitterShader(mat, windUniforms);
    return mat;
  }, [textures, windUniforms]);

  const lakeUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uShallowTeal: { value: new THREE.Color('#2d8ca8') },
      uDeepMidnight: { value: new THREE.Color('#071a33') },
      uSkyReflect: { value: new THREE.Color(palette.skyHorizon) },
      uAuroraReflect: { value: new THREE.Color(palette.auroraA) },
      uMoonDir: { value: MOON_DIR.clone() },
      uMoonColor: { value: new THREE.Color(palette.moonColor) },
      uFogColor: { value: new THREE.Color(palette.skyHorizon) },
      uFogDensity: { value: FOG_DENSITY },
      uFrostNoise: { value: textures.frostNoiseMap },
    }),
    [textures]
  );

  useEffect(() => {
    lakeUniforms.uSkyReflect.value.set(palette.skyHorizon);
    lakeUniforms.uAuroraReflect.value.set(palette.auroraA);
    lakeUniforms.uMoonColor.value.set(palette.moonColor);
    lakeUniforms.uFogColor.value.set(palette.skyHorizon);
  }, [palette, lakeUniforms]);

  useEffect(() => {
    return () => {
      terrainGeo.dispose();
      lakeGeo.dispose();
      snowMat.dispose();
    };
  }, [terrainGeo, lakeGeo, snowMat]);

  useFrame((state) => {
    const t = reducedMotion ? 1.5 : state.clock.elapsedTime;
    if (lakeMatRef.current) {
      lakeMatRef.current.uniforms.uTime.value = t;
    }
  });

  return (
    <group name="Landscape">
      <mesh name="SnowTerrain220" geometry={terrainGeo} material={snowMat} receiveShadow />
      <mesh name="FrozenLakeRecessed" geometry={lakeGeo} receiveShadow>
        <shaderMaterial
          ref={lakeMatRef}
          transparent
          uniforms={lakeUniforms}
          vertexShader={FROZEN_LAKE_VERT}
          fragmentShader={FROZEN_LAKE_FRAG}
        />
      </mesh>
    </group>
  );
}

/** Instanced organic multi-tier conifers with locked-root wind sway + camera exclusion clearance */
function OrganicForestAndRocks({
  textures,
  windUniforms,
  isMobile,
}: {
  textures: ProceduralTextureSet;
  windUniforms: SharedWindUniforms;
  isMobile: boolean;
}) {
  const treeGeos = useMemo(() => buildOrganicPineGeos(2026), []);
  const rockGeo = useMemo(() => buildOrganicRockGeometry(808), []);

  const trunkRef = useRef<THREE.InstancedMesh>(null);
  const foliageRef = useRef<THREE.InstancedMesh>(null);
  const rockRef = useRef<THREE.InstancedMesh>(null);

  const treeCount = isMobile ? 96 : 185;
  const rockCount = isMobile ? 36 : 64;

  // Trunk & foliage share wind uniforms so root-locked trunks + boughs sway identically
  const trunkMat = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      color: '#3c2b26',
      roughness: 0.92,
      flatShading: false,
    });
    applyTrunkWindShader(mat, windUniforms);
    return mat;
  }, [windUniforms]);

  const foliageMat = useMemo(() => {
    const mat = new THREE.MeshPhysicalMaterial({
      roughnessMap: textures.snowRoughnessMap,
      roughness: 1.0, // matte powdery 0.90-0.98
      metalness: 0.0,
      clearcoat: 0.0,
      specularIntensity: 0.2,
      sheen: 0.18,
      sheenColor: new THREE.Color('#9fb6cf'),
      sheenRoughness: 0.95,
      flatShading: false,
    });
    applyBoughSnowShader(mat, windUniforms);
    return mat;
  }, [textures, windUniforms]);

  const { treeData, rockData, phaseAttrTrunk, phaseAttrFoliage } = useMemo(() => {
    const rand = mulberry32(20261225);
    const sprucePalette = ['#0f2d36', '#153a46', '#1b4754', '#133540', '#205162'];
    const trees: {
      x: number;
      y: number;
      z: number;
      sx: number;
      sy: number;
      rx: number;
      rz: number;
      ry: number;
      phase: number;
      color: THREE.Color;
    }[] = [];

    const cameraPositions = Object.values(CAMERA_PRESETS).map((p) => p.position);
    const isNearCameraOrForeground = (x: number, z: number, pad: number) => {
      for (const cp of cameraPositions) {
        if (Math.hypot(x - cp[0], z - cp[2]) < pad) return true;
      }
      // Keep right/bottom foreground vista wide open so un-culled boughs never clip camera
      if (z > 6.5 && x > 1.5 && x < 26) return true;
      return false;
    };

    let tries = 0;
    while (trees.length < treeCount && tries < 2600) {
      tries++;
      const angle = rand() * Math.PI * 2;
      const radius = 12.2 + Math.pow(rand(), 0.72) * 38;
      const x = Math.cos(angle) * radius;
      const z = Math.sin(angle) * radius - 1.8;

      if (lakeShoreField(x, z) < 2.1) continue;
      if (isNearCameraOrForeground(x, z, 9.5)) continue;
      if (Math.hypot(x + 9.8, z - 5.2) < 4.2 || Math.hypot(x - 11.2, z + 6.8) < 4.2) continue;

      const y = terrainHeight(x, z);
      const sx = 0.72 + rand() * 0.85;
      const sy = sx * (0.86 + rand() * 0.42);
      trees.push({
        x,
        y: y - 0.14,
        z,
        sx,
        sy,
        rx: (rand() - 0.5) * 0.055,
        rz: (rand() - 0.5) * 0.055,
        ry: rand() * Math.PI * 2,
        phase: rand() * Math.PI * 2,
        color: new THREE.Color(
          sprucePalette[Math.floor(rand() * sprucePalette.length)]
        ).offsetHSL((rand() - 0.5) * 0.04, (rand() - 0.5) * 0.08, (rand() - 0.5) * 0.09),
      });
    }

    const phases = new Float32Array(treeCount);
    trees.forEach((t, i) => {
      phases[i] = t.phase;
    });

    const rocks: {
      x: number;
      y: number;
      z: number;
      sx: number;
      sy: number;
      sz: number;
      ry: number;
    }[] = [];
    for (let i = 0; i < rockCount; i++) {
      const a = rand() * Math.PI * 2;
      const r = 9.0 + rand() * 30;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r - 1.8;
      if (lakeShoreField(x, z) < -0.5) continue;
      if (isNearCameraOrForeground(x, z, 6.5)) continue;
      rocks.push({
        x,
        y: terrainHeight(x, z) - 0.1,
        z,
        sx: 0.55 + rand() * 1.35,
        sy: 0.38 + rand() * 0.8,
        sz: 0.55 + rand() * 1.15,
        ry: rand() * Math.PI * 2,
      });
    }

    return {
      treeData: trees,
      rockData: rocks,
      phaseAttrTrunk: new THREE.InstancedBufferAttribute(phases.slice(), 1),
      phaseAttrFoliage: new THREE.InstancedBufferAttribute(phases.slice(), 1),
    };
  }, [treeCount, rockCount]);

  useEffect(() => {
    treeGeos.trunkGeo.setAttribute('aPhase', phaseAttrTrunk);
    treeGeos.foliageGeo.setAttribute('aPhase', phaseAttrFoliage);

    const dummy = new THREE.Object3D();
    treeData.forEach((t, i) => {
      dummy.position.set(t.x, t.y, t.z);
      dummy.rotation.set(t.rx, t.ry, t.rz);
      dummy.scale.set(t.sx, t.sy, t.sx);
      dummy.updateMatrix();
      trunkRef.current?.setMatrixAt(i, dummy.matrix);
      foliageRef.current?.setMatrixAt(i, dummy.matrix);
      foliageRef.current?.setColorAt(i, t.color);
    });
    if (trunkRef.current) {
      trunkRef.current.count = treeData.length;
      trunkRef.current.instanceMatrix.needsUpdate = true;
      trunkRef.current.computeBoundingSphere();
    }
    if (foliageRef.current) {
      foliageRef.current.count = treeData.length;
      foliageRef.current.instanceMatrix.needsUpdate = true;
      if (foliageRef.current.instanceColor) foliageRef.current.instanceColor.needsUpdate = true;
      foliageRef.current.computeBoundingSphere();
    }

    rockData.forEach((m, i) => {
      dummy.position.set(m.x, m.y, m.z);
      dummy.rotation.set(0, m.ry, 0);
      dummy.scale.set(m.sx, m.sy, m.sz);
      dummy.updateMatrix();
      rockRef.current?.setMatrixAt(i, dummy.matrix);
    });
    if (rockRef.current) {
      rockRef.current.count = rockData.length;
      rockRef.current.instanceMatrix.needsUpdate = true;
      rockRef.current.computeBoundingSphere();
    }
  }, [treeData, rockData, treeGeos, phaseAttrTrunk, phaseAttrFoliage]);

  useEffect(() => {
    return () => {
      treeGeos.dispose();
      rockGeo.dispose();
      trunkMat.dispose();
      foliageMat.dispose();
    };
  }, [treeGeos, rockGeo, trunkMat, foliageMat]);

  return (
    <group name="OrganicForestAndRocks">
      <instancedMesh
        ref={trunkRef}
        name="PineTrunks_Tube"
        args={[treeGeos.trunkGeo, trunkMat, treeCount]}
        castShadow
        receiveShadow
      />
      <instancedMesh
        ref={foliageRef}
        name="PineBoughs_IcoShaderSnow"
        args={[treeGeos.foliageGeo, foliageMat, treeCount]}
        castShadow
        receiveShadow
      />
      <instancedMesh
        ref={rockRef}
        name="FramingRocks_Ico"
        args={[rockGeo, undefined, rockCount]}
        castShadow
        receiveShadow
      >
        <meshPhysicalMaterial
          color="#b8cce0"
          normalMap={textures.snowNormalMap}
          normalScale={new THREE.Vector2(0.55, 0.55)}
          roughnessMap={textures.snowRoughnessMap}
          roughness={1.0}
          metalness={0.0}
          clearcoat={0.0}
          specularIntensity={0.2}
          sheen={0.22}
          sheenColor="#9fb6cf"
          sheenRoughness={0.94}
          flatShading={false}
        />
      </instancedMesh>
    </group>
  );
}

/** Organic sculpted ice crystals using fast clearcoat + env reflections + Fresnel rim (NO heavy transmission pass!) */
function SculptedCrystalClusters({ palette }: { palette: ThemePalette }) {
  const spireGeoA = useMemo(() => buildSculptedCrystalGeometry(101), []);
  const spireGeoB = useMemo(() => buildSculptedCrystalGeometry(207), []);

  const iceMat = useMemo(() => {
    const mat = new THREE.MeshPhysicalMaterial({
      color: '#bfeafa',
      emissive: palette.iceEmissive,
      emissiveIntensity: 0.14,
      roughness: 0.06,
      metalness: 0.08,
      transparent: true,
      opacity: 0.8,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      iridescence: 0.48,
      iridescenceIOR: 1.35,
      envMapIntensity: 1.4,
      flatShading: false,
    });
    applyCrystalFresnelShader(mat, palette.auroraA);
    return mat;
  }, [palette.iceEmissive, palette.auroraA]);

  useEffect(() => {
    return () => {
      spireGeoA.dispose();
      spireGeoB.dispose();
    };
  }, [spireGeoA, spireGeoB]);

  useEffect(() => () => iceMat.dispose(), [iceMat]);

  const clusters = useMemo(
    () => [
      // Positioned cleanly on dry scenic shore outcrops outside the frozen lake basin (zero submerged shards!)
      { pos: [-11.8, terrainHeight(-11.8, 2.2) - 0.25, 2.2] as [number, number, number], s: [0.82, 1.05, 0.8] as [number, number, number], rot: [0.1, 0.85, -0.14] as [number, number, number], b: false },
      { pos: [-10.9, terrainHeight(-10.9, 2.9) - 0.28, 2.9] as [number, number, number], s: [0.54, 0.68, 0.52] as [number, number, number], rot: [-0.14, 0.2, 0.2] as [number, number, number], b: true },
      { pos: [11.6, terrainHeight(11.6, 5.2) - 0.24, 5.2] as [number, number, number], s: [0.8, 0.96, 0.78] as [number, number, number], rot: [0.14, -0.45, 0.14] as [number, number, number], b: true },
      { pos: [1.8, terrainHeight(1.8, -10.8) - 0.24, -10.8] as [number, number, number], s: [0.95, 1.25, 0.9] as [number, number, number], rot: [0.08, 0.3, 0.1] as [number, number, number], b: false },
      { pos: [-2.8, terrainHeight(-2.8, -11.2) - 0.26, -11.2] as [number, number, number], s: [0.72, 0.88, 0.68] as [number, number, number], rot: [-0.12, 0.75, -0.16] as [number, number, number], b: true },
    ],
    []
  );

  return (
    <group name="SculptedCrystalClusters">
      {clusters.map((sp, i) => (
        <mesh
          key={i}
          name={`IceCrystal_${i}`}
          geometry={sp.b ? spireGeoB : spireGeoA}
          material={iceMat}
          position={sp.pos}
          scale={sp.s}
          rotation={sp.rot}
          castShadow
        />
      ))}
    </group>
  );
}

/** Cozy alpine timber cottages with glowing arched windows for warm-vs-cool contrast */
function CozyCabins({ textures }: { textures: ProceduralTextureSet }) {
  const cabinGeos = useMemo(() => buildCozyCabinGeos(), []);
  useEffect(() => () => cabinGeos.dispose(), [cabinGeos]);

  const placements = useMemo(
    () => [
      { pos: [-10.8, terrainHeight(-10.8, 5.8), 5.8] as [number, number, number], rotY: 0.92, scale: 1.05 },
      { pos: [12.4, terrainHeight(12.4, -7.8), -7.8] as [number, number, number], rotY: -2.15, scale: 0.9 },
    ],
    []
  );

  return (
    <group name="AlpineCabins">
      {placements.map((c, idx) => (
        <group key={idx} position={c.pos} rotation={[0, c.rotY, 0]} scale={c.scale}>
          <mesh name={`CabinWood_${idx}`} geometry={cabinGeos.woodGeo} castShadow receiveShadow>
            <meshStandardMaterial color="#4a3022" roughness={0.88} metalness={0.02} />
          </mesh>
          <mesh name={`CabinStone_${idx}`} geometry={cabinGeos.stoneGeo} castShadow receiveShadow>
            <meshStandardMaterial color="#3c4654" roughness={0.94} metalness={0.02} />
          </mesh>
          <mesh name={`CabinRoofSnow_${idx}`} geometry={cabinGeos.roofSnowGeo} castShadow receiveShadow>
            <meshPhysicalMaterial
              color="#dce6f2"
              roughnessMap={textures.snowRoughnessMap}
              roughness={1.0}
              metalness={0.0}
              clearcoat={0.0}
              specularIntensity={0.2}
              sheen={0.22}
              sheenColor="#9fb6cf"
              sheenRoughness={0.94}
            />
          </mesh>
          <mesh name={`CabinWindows_${idx}`} geometry={cabinGeos.glowWindowGeo}>
            <meshBasicMaterial color={[2.3, 1.38, 0.45]} toneMapped={false} />
          </mesh>
          <pointLight position={[0, 1.1, 2.2]} color="#ffb55c" intensity={34} distance={15} decay={2} />
        </group>
      ))}
    </group>
  );
}

/** Soft low-opacity volumetric god-ray shafts via LatheGeometry shells (ZERO ConeGeometry!) */
function MoonbeamShafts({
  palette,
  reducedMotion,
}: {
  palette: ThemePalette;
  reducedMotion: boolean;
}) {
  const shaftARef = useRef<THREE.Mesh>(null);
  const shaftBRef = useRef<THREE.Mesh>(null);
  const matARef = useRef<THREE.ShaderMaterial>(null);
  const matBRef = useRef<THREE.ShaderMaterial>(null);

  const shaftGeoA = useMemo(() => buildVolumetricShaftGeometry(0.45, 11.2, 38, 36), []);
  const shaftGeoB = useMemo(() => buildVolumetricShaftGeometry(0.35, 8.8, 34, 32), []);

  const uniformsA = useMemo(
    () => ({
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(palette.moonColor) },
      uOpacity: { value: 0.062 },
    }),
    []
  );

  const uniformsB = useMemo(
    () => ({
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(palette.auroraA) },
      uOpacity: { value: 0.042 },
    }),
    []
  );

  useEffect(() => {
    uniformsA.uColor.value.set(palette.moonColor);
    uniformsB.uColor.value.set(palette.auroraA);
  }, [palette, uniformsA, uniformsB]);

  useEffect(() => {
    return () => {
      shaftGeoA.dispose();
      shaftGeoB.dispose();
    };
  }, [shaftGeoA, shaftGeoB]);

  useFrame((state) => {
    const t = reducedMotion ? 1.0 : state.clock.elapsedTime;
    if (matARef.current) matARef.current.uniforms.uTime.value = t;
    if (matBRef.current) matBRef.current.uniforms.uTime.value = t;
    if (!reducedMotion) {
      if (shaftARef.current) {
        shaftARef.current.rotation.z = -0.44 + Math.sin(t * 0.28) * 0.08;
        shaftARef.current.rotation.x = 0.52 + Math.cos(t * 0.21) * 0.04;
      }
      if (shaftBRef.current) {
        shaftBRef.current.rotation.z = 0.34 + Math.cos(t * 0.24) * 0.09;
        shaftBRef.current.rotation.x = 0.42 + Math.sin(t * 0.19) * 0.05;
      }
    }
  });

  return (
    <group name="VolumetricShafts">
      <mesh
        ref={shaftARef}
        name="MoonShaft_Lathe"
        geometry={shaftGeoA}
        position={[-8.5, 11.5, -18]}
        rotation={[0.52, -0.34, -0.44]}
      >
        <shaderMaterial
          ref={matARef}
          transparent
          depthWrite={false}
          side={THREE.DoubleSide}
          blending={THREE.AdditiveBlending}
          uniforms={uniformsA}
          vertexShader={VOLUMETRIC_SHAFT_VERT}
          fragmentShader={VOLUMETRIC_SHAFT_FRAG}
        />
      </mesh>
      <mesh
        ref={shaftBRef}
        name="AuroraShaft_Lathe"
        geometry={shaftGeoB}
        position={[9.5, 13.5, -24]}
        rotation={[0.42, 0.25, 0.34]}
      >
        <shaderMaterial
          ref={matBRef}
          transparent
          depthWrite={false}
          side={THREE.DoubleSide}
          blending={THREE.AdditiveBlending}
          uniforms={uniformsB}
          vertexShader={VOLUMETRIC_SHAFT_VERT}
          fragmentShader={VOLUMETRIC_SHAFT_FRAG}
        />
      </mesh>
    </group>
  );
}

/** Interactive golden spark burst pool */
const SPARK_COUNT = 260;

function SparkBurstPool({
  burstSignal,
  originRef,
  queueRef,
}: {
  burstSignal: number;
  originRef: React.MutableRefObject<THREE.Vector3 | null>;
  queueRef: React.MutableRefObject<THREE.Vector3[]>;
}) {
  const geoRef = useRef<THREE.BufferGeometry>(null);

  const state = useMemo(() => {
    const pos = new Float32Array(SPARK_COUNT * 3);
    const vel = new Float32Array(SPARK_COUNT * 3);
    const life = new Float32Array(SPARK_COUNT);
    const col = new Float32Array(SPARK_COUNT * 3);
    for (let i = 0; i < SPARK_COUNT; i++) {
      pos[i * 3 + 1] = -999;
      life[i] = 0;
    }
    return { pos, vel, life, col, cursor: 0 };
  }, []);

  const spawnBurst = (origin: THREE.Vector3, count = 44) => {
    const gold = new THREE.Color('#fbbf24');
    const cyan = new THREE.Color('#7dd3fc');
    const tmp = new THREE.Color();

    for (let i = 0; i < count; i++) {
      const idx = state.cursor % SPARK_COUNT;
      state.cursor += 1;

      const theta = Math.random() * Math.PI * 2;
      const phi = Math.random() * Math.PI;
      const speed = 1.8 + Math.random() * 5.2;

      state.pos[idx * 3] = origin.x;
      state.pos[idx * 3 + 1] = origin.y;
      state.pos[idx * 3 + 2] = origin.z;

      state.vel[idx * 3] = Math.sin(phi) * Math.cos(theta) * speed;
      state.vel[idx * 3 + 1] = Math.abs(Math.cos(phi)) * speed * 0.9 + 1.2;
      state.vel[idx * 3 + 2] = Math.sin(phi) * Math.sin(theta) * speed;

      state.life[idx] = 0.95 + Math.random() * 0.85;
      tmp.copy(i % 4 === 0 ? cyan : gold).multiplyScalar(2.4);
      state.col[idx * 3] = tmp.r;
      state.col[idx * 3 + 1] = tmp.g;
      state.col[idx * 3 + 2] = tmp.b;
    }
  };

  useEffect(() => {
    if (burstSignal > 0 && originRef.current) {
      spawnBurst(originRef.current, 48);
    }
  }, [burstSignal]);

  useFrame((_, rawDelta) => {
    let dirty = false;
    while (queueRef.current.length > 0) {
      const pt = queueRef.current.pop();
      if (pt) {
        spawnBurst(pt, 44);
        dirty = true;
      }
    }
    const delta = Math.min(rawDelta, 0.05);

    for (let i = 0; i < SPARK_COUNT; i++) {
      if (state.life[i] > 0) {
        dirty = true;
        state.life[i] -= delta;
        const pIdx = i * 3;
        state.vel[pIdx + 1] -= 4.2 * delta;
        state.vel[pIdx] *= 0.985;
        state.vel[pIdx + 2] *= 0.985;
        state.pos[pIdx] += state.vel[pIdx] * delta;
        state.pos[pIdx + 1] += state.vel[pIdx + 1] * delta;
        state.pos[pIdx + 2] += state.vel[pIdx + 2] * delta;

        const fade = Math.max(0, state.life[i]);
        state.col[pIdx] *= 0.965 + 0.02 * fade;
        state.col[pIdx + 1] *= 0.962 + 0.02 * fade;
        state.col[pIdx + 2] *= 0.958 + 0.02 * fade;
        if (state.life[i] <= 0) state.pos[pIdx + 1] = -999;
      }
    }

    if (dirty && geoRef.current) {
      geoRef.current.attributes.position.needsUpdate = true;
      geoRef.current.attributes.aColor.needsUpdate = true;
    }
  });

  const sparkUniforms = useMemo(
    () => ({
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 1.5) },
      uDefaultSize: { value: 0.44 },
      uUseVertexColor: { value: 1.0 },
      uTint: { value: new THREE.Color('#ffffff') },
      uOpacity: { value: 0.96 },
    }),
    []
  );

  return (
    <points frustumCulled={false}>
      <bufferGeometry ref={geoRef}>
        <bufferAttribute attach="attributes-position" count={SPARK_COUNT} array={state.pos} itemSize={3} />
        <bufferAttribute attach="attributes-aColor" count={SPARK_COUNT} array={state.col} itemSize={3} />
      </bufferGeometry>
      <shaderMaterial
        transparent
        depthWrite={false}
        blending={THREE.AdditiveBlending}
        toneMapped={false}
        uniforms={sparkUniforms}
        vertexShader={SOFT_PARTICLE_VERT}
        fragmentShader={SOFT_PARTICLE_FRAG}
      />
    </points>
  );
}

/** Post-processing: Selective Bloom (threshold >= 1.25) + Theme-Synced Color Grade + ACES OutputPass */
function CinematicComposer({ palette }: { palette: ThemePalette }) {
  const { gl, scene, camera, size } = useThree();

  const { composer, gradePass } = useMemo(() => {
    const comp = new EffectComposer(gl);
    comp.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    comp.addPass(new RenderPass(scene, camera));

    const bloom = new UnrealBloomPass(
      new THREE.Vector2(size.width, size.height),
      0.38, // warm cinematic glow on lights, flames, stars, sparks & Rudolph
      0.56,
      1.28  // >= 1.25 so snow stays matte and never blows out
    );
    comp.addPass(bloom);

    const grade = new ShaderPass(ColorGradeShader);
    comp.addPass(grade);

    comp.addPass(new OutputPass());
    return { composer: comp, gradePass: grade };
  }, [gl, scene, camera]);

  useEffect(() => {
    gradePass.uniforms.uShadowTint.value.set(palette.bg).multiplyScalar(1.35);
    gradePass.uniforms.uHighlightTint.value.set(palette.accent).lerp(new THREE.Color('#fff5e1'), 0.62);
  }, [palette, gradePass]);

  useEffect(() => {
    composer.setSize(size.width, size.height);
    composer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  }, [composer, size.width, size.height]);

  useEffect(() => {
    return () => {
      composer.passes.forEach((p) => {
        if (typeof (p as { dispose?: () => void }).dispose === 'function') {
          (p as { dispose: () => void }).dispose();
        }
      });
      composer.renderTarget1.dispose();
      composer.renderTarget2.dispose();
    };
  }, [composer]);

  useFrame(() => {
    composer.render();
  }, 1);

  return null;
}

/** Camera opening glide, preset interpolation & gentle idle parallax */
function CameraDirector({
  preset,
  windUniforms,
  reducedMotion,
  sleighPosRef,
  sleighForwardRef,
}: {
  preset: CameraPresetId;
  windUniforms: SharedWindUniforms;
  reducedMotion: boolean;
  sleighPosRef: React.MutableRefObject<THREE.Vector3>;
  sleighForwardRef: React.MutableRefObject<THREE.Vector3>;
}) {
  const controlsRef = useRef<OrbitControlsImpl>(null);
  const { camera, size } = useThree();

  // Adapt FOV smoothly across portrait phones, tablets, laptops & ultrawides
  useEffect(() => {
    if (!(camera instanceof THREE.PerspectiveCamera)) return;
    const aspect = size.width / Math.max(1, size.height);
    const targetFov = aspect < 0.72 ? 62 : aspect < 0.95 ? 54 : aspect < 1.25 ? 48 : 44;
    if (Math.abs(camera.fov - targetFov) > 0.1) {
      camera.fov = targetFov;
      camera.updateProjectionMatrix();
    }
  }, [camera, size.width, size.height]);

  const isIntroRef = useRef(!reducedMotion);
  const introProgressRef = useRef(0);
  const transitionActiveRef = useRef(false);
  const isDraggingRef = useRef(false);
  const lastPresetRef = useRef<CameraPresetId>(preset);

  const desiredPos = useMemo(() => new THREE.Vector3(), []);
  const desiredTarget = useMemo(() => new THREE.Vector3(), []);
  const introStart = useMemo(() => new THREE.Vector3(14.2, 4.6, 30.0), []);
  const parallaxOffset = useMemo(() => new THREE.Vector3(), []);
  const rightVec = useMemo(() => new THREE.Vector3(), []);
  const worldUp = useMemo(() => new THREE.Vector3(0, 1, 0), []);

  useEffect(() => {
    if (reducedMotion) {
      isIntroRef.current = false;
      const spec = CAMERA_PRESETS[preset];
      camera.position.set(...spec.position);
      if (controlsRef.current) {
        controlsRef.current.target.set(...spec.target);
        controlsRef.current.update();
      }
      return;
    }

    if (preset !== lastPresetRef.current) {
      lastPresetRef.current = preset;
      isIntroRef.current = false;
      transitionActiveRef.current = true;
    }
  }, [preset, reducedMotion, camera]);

  useFrame((state, rawDelta) => {
    const delta = Math.min(rawDelta, 0.05);
    const controls = controlsRef.current;
    if (!controls) return;

    const spec = CAMERA_PRESETS[preset];

    if (isIntroRef.current) {
      introProgressRef.current = Math.min(1, introProgressRef.current + delta * 0.42);
      const t = introProgressRef.current;
      const ease = 1 - Math.pow(1 - t, 3);
      desiredPos.set(...spec.position);
      camera.position.lerpVectors(introStart, desiredPos, ease);
      desiredTarget.set(...spec.target);
      controls.target.lerp(desiredTarget, 0.09);
      controls.update();
      if (t >= 1) isIntroRef.current = false;
      return;
    }

    if (preset === 'follow') {
      // Dramatic 3/4 side-front elevated hero angle showing sleigh, Santa, harness & reindeer silhouette clearly
      const sp = sleighPosRef.current;
      const fwd = sleighForwardRef.current;
      rightVec.crossVectors(fwd, worldUp).normalize();

      desiredTarget.copy(sp).addScaledVector(fwd, 2.75).addScaledVector(worldUp, 0.35);
      desiredPos
        .copy(sp)
        .addScaledVector(fwd, 8.6)
        .addScaledVector(rightVec, 11.8)
        .addScaledVector(worldUp, 3.2);

      // Enforce safe vertical clearance above terrain & cabin roofs
      const minClearY = terrainHeight(desiredPos.x, desiredPos.z) + 4.0;
      if (desiredPos.y < minClearY) desiredPos.y = minClearY;

      camera.position.lerp(desiredPos, 1 - Math.exp(-3.0 * delta));
      controls.target.lerp(desiredTarget, 1 - Math.exp(-3.8 * delta));
      controls.update();
      return;
    }

    if (transitionActiveRef.current) {
      desiredPos.set(...spec.position);
      desiredTarget.set(...spec.target);
      const factor = 1 - Math.exp(-3.4 * delta);
      camera.position.lerp(desiredPos, factor);
      controls.target.lerp(desiredTarget, factor);
      controls.update();
      if (camera.position.distanceTo(desiredPos) < 0.08) {
        transitionActiveRef.current = false;
      }
      return;
    }

    if (!reducedMotion && !isDraggingRef.current) {
      const breeze = Math.sin(windUniforms.uTime.value * 0.45) * 0.14 * windUniforms.uWindStrength.value;
      parallaxOffset.set(
        state.pointer.x * 0.48 + windUniforms.uWindDir.value.x * breeze,
        state.pointer.y * 0.28 + Math.cos(windUniforms.uTime.value * 0.38) * 0.05,
        windUniforms.uWindDir.value.y * breeze
      );
      controls.target.set(
        THREE.MathUtils.lerp(controls.target.x, spec.target[0] + parallaxOffset.x, delta * 1.4),
        THREE.MathUtils.lerp(controls.target.y, spec.target[1] + parallaxOffset.y, delta * 1.4),
        THREE.MathUtils.lerp(controls.target.z, spec.target[2] + parallaxOffset.z, delta * 1.4)
      );
      controls.update();
    }
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enableDamping
      dampingFactor={0.06}
      enablePan={false}
      minDistance={10}
      maxDistance={40}
      minPolarAngle={Math.PI * 0.14}
      maxPolarAngle={Math.PI * 0.48}
      onStart={() => {
        isDraggingRef.current = true;
        isIntroRef.current = false;
        transitionActiveRef.current = false;
      }}
      onEnd={() => {
        isDraggingRef.current = false;
      }}
    />
  );
}

function SceneContents({
  theme,
  cameraPreset,
  reducedMotion,
  sparkTriggerKey,
  onInteractSpark,
  onSleighHover,
  onSantaFlyby,
  onLoadStatus,
  onFirstFrame,
}: Omit<WinterSceneProps, 'canvasRef' | 'onWebGLContextLost'>) {
  const palette = THEME_PALETTES[theme];
  const isMobile = useMemo(() => detectIsMobile(), []);
  const textures = useMemo(() => {
    onLoadStatus?.('Sculpting terrain...');
    return createProceduralTextures();
  }, []);

  // Single shared wind vector & gust strength synced across trees, terrain, snow, sleigh & camera
  const windUniforms = useMemo<SharedWindUniforms>(
    () => ({
      uTime: { value: 0 },
      uWindDir: { value: new THREE.Vector2(0.84, 0.54).normalize() },
      uWindStrength: { value: 0.72 },
    }),
    []
  );

  // Defer heavy post-processing & snow particle shader setup until after first painted frame
  const readyOnceRef = useRef(false);
  const deferredFrameCountRef = useRef(0);
  const composerRef = useRef(false);
  const [deferredReady, setDeferredReady] = useState(false);

  const sleighPosRef = useRef(new THREE.Vector3(0, 8.6, -1.8));
  const sleighForwardRef = useRef(new THREE.Vector3(0, 0, 1));
  const sparkOriginRef = useRef<THREE.Vector3 | null>(new THREE.Vector3(0, 8.6, -1.8));
  const burstQueueRef = useRef<THREE.Vector3[]>([]);
  const { gl } = useThree();

  useEffect(() => {
    gl.toneMapping = THREE.ACESFilmicToneMapping;
    gl.toneMappingExposure = 1.06;
    gl.shadowMap.enabled = true;
    gl.shadowMap.type = THREE.PCFSoftShadowMap;
    onLoadStatus?.('Compiling shaders...');
  }, [gl]);

  useFrame((state) => {
    const t = reducedMotion ? 0 : state.clock.elapsedTime;
    windUniforms.uTime.value = t;
    windUniforms.uWindStrength.value = reducedMotion
      ? 0.0
      : 0.65 + Math.sin(t * 0.34) * 0.24 + Math.cos(t * 0.78) * 0.1;

    if (!readyOnceRef.current) {
      deferredFrameCountRef.current += 1;
      if (deferredFrameCountRef.current === 2) {
        readyOnceRef.current = true;
        onFirstFrame?.();
        if (!composerRef.current) {
          composerRef.current = true;
          setDeferredReady(true);
        }
      }
    }
  });

  useEffect(() => {
    return () => {
      textures.dispose();
    };
  }, [textures]);

  useEffect(() => {
    if (sparkTriggerKey > 0) {
      sparkOriginRef.current = sleighPosRef.current.clone();
    }
  }, [sparkTriggerKey]);

  const handleBackgroundClick = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 6) return;
    burstQueueRef.current.push(e.point.clone());
    onInteractSpark?.();
  };

  return (
    <>
      <color attach="background" args={[palette.bg]} />
      {/* Match exponential fog to twilight horizon for natural atmospheric recession */}
      <fogExp2 attach="fog" args={[palette.skyHorizon, FOG_DENSITY]} />

      <EnvironmentIBL />
      <SkyDome palette={palette} reducedMotion={reducedMotion} />
      <HeroStars reducedMotion={reducedMotion} />

      <hemisphereLight args={['#1e3a5f', '#0b1628', 0.94]} />
      <directionalLight
        position={[MOON_POS.x, MOON_POS.y, MOON_POS.z]}
        color="#bfd8ff"
        intensity={2.7}
        castShadow
        shadow-mapSize={isMobile ? [1024, 1024] : [2048, 2048]}
        shadow-camera-left={-32}
        shadow-camera-right={32}
        shadow-camera-top={32}
        shadow-camera-bottom={-32}
        shadow-camera-near={6}
        shadow-camera-far={96}
        shadow-bias={-0.00025}
        shadow-normalBias={0.035}
      />
      <directionalLight position={[18, 12, 22]} color={palette.auroraA} intensity={0.48} />

      {/* Invisible raycastable plane for spark clicks */}
      <mesh
        name="SparkRaycastPlane"
        position={[0, 4.5, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        onClick={handleBackgroundClick}
      >
        <planeGeometry args={[104, 104]} />
        <meshBasicMaterial colorWrite={false} depthWrite={false} side={THREE.DoubleSide} />
      </mesh>

      <TerrainAndFrozenLake
        palette={palette}
        textures={textures}
        windUniforms={windUniforms}
        reducedMotion={reducedMotion}
        isMobile={isMobile}
      />
      <OrganicForestAndRocks
        textures={textures}
        windUniforms={windUniforms}
        isMobile={isMobile}
      />
      <SculptedCrystalClusters palette={palette} />
      <CozyCabins textures={textures} />
      <ChristmasVillage
        textures={textures}
        windUniforms={windUniforms}
        reducedMotion={reducedMotion}
      />
      <MoonbeamShafts palette={palette} reducedMotion={reducedMotion} />

      <SleighRig
        textures={textures}
        windUniforms={windUniforms}
        reducedMotion={reducedMotion}
        accentColor={palette.accent}
        onSleighTransform={(pos, forward) => {
          sleighPosRef.current.copy(pos);
          sleighForwardRef.current.copy(forward);
        }}
        onSleighClick={(worldPos) => {
          burstQueueRef.current.push(worldPos);
          onInteractSpark?.();
        }}
        onSantaFlyby={(worldPos) => {
          burstQueueRef.current.push(worldPos);
          onSantaFlyby?.();
        }}
        onSleighHover={onSleighHover}
        onModelStatus={(status) => {
          if (status) onLoadStatus?.(status);
        }}
      />

      <SparkBurstPool
        burstSignal={sparkTriggerKey}
        originRef={sparkOriginRef}
        queueRef={burstQueueRef}
      />

      {deferredReady && (
        <TwoTierSnow
          windUniforms={windUniforms}
          reducedMotion={reducedMotion}
          isMobile={isMobile}
        />
      )}

      <CameraDirector
        preset={cameraPreset}
        windUniforms={windUniforms}
        reducedMotion={reducedMotion}
        sleighPosRef={sleighPosRef}
        sleighForwardRef={sleighForwardRef}
      />

      <GeometryAuditor />
      {deferredReady && <CinematicComposer palette={palette} />}
    </>
  );
}

export function WinterScene({
  theme,
  cameraPreset,
  reducedMotion,
  sparkTriggerKey,
  canvasRef,
  onInteractSpark,
  onSleighHover,
  onSantaFlyby,
  onWebGLContextLost,
  onLoadStatus,
  onFirstFrame,
}: WinterSceneProps) {
  return (
    <div className="canvas-layer" role="region" aria-label="Interactive 3D winter sleigh scene">
      <Canvas
        shadows
        dpr={[1, 1.5]}
        camera={{
          position: reducedMotion ? CAMERA_PRESETS[cameraPreset].position : [14.2, 4.6, 30.0],
          fov: 44,
          near: 0.4,
          far: 240,
        }}
        gl={{
          antialias: true,
          alpha: false,
          preserveDrawingBuffer: true,
          powerPreference: 'high-performance',
        }}
        onCreated={({ gl }) => {
          canvasRef.current = gl.domElement;
          gl.shadowMap.enabled = true;
          gl.shadowMap.type = THREE.PCFSoftShadowMap;
          const onLost = (event: Event) => {
            event.preventDefault();
            onWebGLContextLost?.();
          };
          gl.domElement.addEventListener('webglcontextlost', onLost, { once: true });
        }}
      >
        <SceneContents
          theme={theme}
          cameraPreset={cameraPreset}
          reducedMotion={reducedMotion}
          sparkTriggerKey={sparkTriggerKey}
          onInteractSpark={onInteractSpark}
          onSleighHover={onSleighHover}
          onSantaFlyby={onSantaFlyby}
          onLoadStatus={onLoadStatus}
          onFirstFrame={onFirstFrame}
        />
      </Canvas>
    </div>
  );
}
