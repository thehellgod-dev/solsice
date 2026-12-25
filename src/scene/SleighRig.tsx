import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import {
  buildReindeerGeos,
  buildSantaGeos,
  buildSleighGeos,
  buildVolumetricShaftGeometry,
  ReindeerGeos,
  SantaGeos,
  SleighGeos,
} from './procedural/geometries';
import { ProceduralTextureSet } from './procedural/textures';
import {
  RIBBON_TRAIL_FRAG,
  RIBBON_TRAIL_VERT,
  SharedWindUniforms,
  SOFT_PARTICLE_FRAG,
  SOFT_PARTICLE_VERT,
  VOLUMETRIC_SHAFT_FRAG,
  VOLUMETRIC_SHAFT_VERT,
} from './shaders/arcticShaders';

export interface SleighRigProps {
  textures: ProceduralTextureSet;
  windUniforms: SharedWindUniforms;
  modelUrl?: string;
  /** Optional [pitch, yaw, roll] offset in radians for facing orientation tuning */
  rotationOffset?: [number, number, number];
  reducedMotion?: boolean;
  accentColor?: string;
  onSleighTransform?: (pos: THREE.Vector3, forward: THREE.Vector3) => void;
  onSleighClick?: (worldPos: THREE.Vector3) => void;
  onSleighHover?: () => void;
  onSantaFlyby?: (worldPos: THREE.Vector3) => void;
  onModelStatus?: (status: string | null) => void;
}

interface NormalizedModelResult {
  root: THREE.Group;
  mixer: THREE.AnimationMixer | null;
  meshNames: string[];
  animationCount: number;
}

interface ModularGlbRig {
  sleigh: THREE.Group;
  santa: THREE.Group;
  sack: THREE.Group;
  reindeerUnits: { group: THREE.Group; phase: number; isLead: boolean }[];
  mixers: THREE.AnimationMixer[];
  atlasTexture: THREE.Texture | null;
  disposables: (THREE.Object3D | THREE.Material | THREE.BufferGeometry | THREE.Texture)[];
}

const TRAIL_SEGMENTS = 84;
const TRAIL_SPAN = 2.35;

/** Smooth closed CatmullRomCurve3 flight path sweeping cleanly above village & pond */
const FLIGHT_CURVE = new THREE.CatmullRomCurve3(
  [
    new THREE.Vector3(14.5, 9.2, 6.2),
    new THREE.Vector3(4.5, 10.6, 11.4),
    new THREE.Vector3(-8.8, 9.4, 8.2),
    new THREE.Vector3(-14.2, 8.6, -2.5),
    new THREE.Vector3(-6.5, 10.8, -11.5),
    new THREE.Vector3(7.5, 9.8, -10.8),
    new THREE.Vector3(15.2, 8.9, -2.0),
  ],
  true,
  'catmullrom',
  0.5
);

function sampleFlightPath(t: number, out: THREE.Vector3): THREE.Vector3 {
  const u = ((t * 0.036) % 1 + 1) % 1;
  return FLIGHT_CURVE.getPointAt(u, out);
}

/** Configure GLTFLoader with both DRACO and Meshopt decoders */
function createConfiguredGltfLoader(): { loader: GLTFLoader; draco: DRACOLoader } {
  const draco = new DRACOLoader();
  draco.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.7/');
  const loader = new GLTFLoader();
  loader.setDRACOLoader(draco);
  loader.setMeshoptDecoder(MeshoptDecoder);
  return { loader, draco };
}

/** Apply FBX-to-GLB material fixes: bind missing atlas map, keep matte roughness, preserve vertexColors, clamp emissive */
function sanitizeLoadedMaterial(
  mat: THREE.Material,
  atlasTex: THREE.Texture | null,
  hasVertexColors: boolean
): THREE.Material {
  if (
    mat instanceof THREE.MeshStandardMaterial ||
    mat instanceof THREE.MeshPhysicalMaterial
  ) {
    const m = mat.clone();
    if (!m.map && atlasTex) {
      m.map = atlasTex;
      m.color.set('#ffffff');
    }
    if (hasVertexColors) {
      m.vertexColors = true;
    }
    // Prevent accidental mirror/glass reflections common in FBX->GLB conversions
    m.roughness = Math.max(0.68, Math.min(0.95, Number.isFinite(m.roughness) ? m.roughness : 0.78));
    m.metalness = Math.min(0.18, Number.isFinite(m.metalness) ? m.metalness : 0.06);
    m.envMapIntensity = 0.58;
    if (m instanceof THREE.MeshPhysicalMaterial) {
      m.clearcoat = Math.min(m.clearcoat || 0, 0.12);
    }
    // Clamp emissive intensity so bloom stays strictly selective
    if (m.emissiveIntensity > 1.2) {
      m.emissiveIntensity = 1.2;
    }
    m.needsUpdate = true;
    return m;
  }
  return mat;
}

/**
 * Compute Box3 bounds, center X/Z on pivot, ground min.y = 0, normalize scale to targetSize,
 * enable shadows, sanitize FBX materials, and collect mesh names.
 */
function normalizeGltfScene(
  source: THREE.Group,
  targetSize: number,
  axis: 'max' | 'y' | 'z',
  atlasTex: THREE.Texture | null
): { wrapper: THREE.Group; meshNames: string[] } {
  const meshNames: string[] = [];
  const inner = source;

  inner.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      meshNames.push(mesh.name || '(unnamed GLB mesh)');

      const hasVCol = Boolean(mesh.geometry?.attributes?.color);
      if (Array.isArray(mesh.material)) {
        mesh.material = mesh.material.map((m) => sanitizeLoadedMaterial(m, atlasTex, hasVCol));
      } else if (mesh.material) {
        mesh.material = sanitizeLoadedMaterial(mesh.material, atlasTex, hasVCol);
      }
    }
  });

  // First update world matrices and measure Box3 accurately
  inner.updateMatrixWorld(true);
  const rawBox = new THREE.Box3().setFromObject(inner);
  const rawSize = new THREE.Vector3();
  const rawCenter = new THREE.Vector3();
  rawBox.getSize(rawSize);
  rawBox.getCenter(rawCenter);

  const refDim =
    axis === 'y'
      ? Math.max(0.001, rawSize.y)
      : axis === 'z'
        ? Math.max(0.001, rawSize.z)
        : Math.max(0.001, rawSize.x, rawSize.y, rawSize.z);
  const scale = targetSize / refDim;

  // Center X/Z at pivot origin and ground bottom at Y=0
  inner.scale.setScalar(scale);
  inner.position.set(
    -rawCenter.x * scale,
    -rawBox.min.y * scale,
    -rawCenter.z * scale
  );

  const wrapper = new THREE.Group();
  wrapper.add(inner);
  return { wrapper, meshNames };
}

function disposeObjectTree(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const m = obj as THREE.Mesh;
      m.geometry?.dispose();
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      mats.forEach((mat) => {
        if (!mat) return;
        mat.dispose();
      });
    }
  });
}

/** Builds a smooth dynamic ribbon strip BufferGeometry */
function createRibbonGeometry(segments: number): THREE.BufferGeometry {
  const positions = new Float32Array(segments * 2 * 3);
  const uvs = new Float32Array(segments * 2 * 2);
  const progress = new Float32Array(segments * 2);
  const indices: number[] = [];

  for (let i = 0; i < segments; i++) {
    const u = i / (segments - 1);
    uvs[i * 4] = u;
    uvs[i * 4 + 1] = 0;
    uvs[i * 4 + 2] = u;
    uvs[i * 4 + 3] = 1;
    progress[i * 2] = u;
    progress[i * 2 + 1] = u;
    if (i < segments - 1) {
      const a = i * 2;
      indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('aProgress', new THREE.BufferAttribute(progress, 1));
  geo.setIndex(indices);
  return geo;
}

/** Procedural fallback reindeer (only mounted if GLB assets fail to load) */
function FallbackReindeer({
  geos,
  furMat,
  chestMat,
  antlerMat,
  collarMat,
  goldMat,
  position,
  phase,
  isLead = false,
  reducedMotion,
}: {
  geos: ReindeerGeos;
  furMat: THREE.MeshPhysicalMaterial;
  chestMat: THREE.MeshStandardMaterial;
  antlerMat: THREE.MeshStandardMaterial;
  collarMat: THREE.MeshPhysicalMaterial;
  goldMat: THREE.MeshStandardMaterial;
  position: [number, number, number];
  phase: number;
  isLead?: boolean;
  reducedMotion: boolean;
}) {
  const bodyRef = useRef<THREE.Group>(null);
  const headRef = useRef<THREE.Group>(null);
  const flLegRef = useRef<THREE.Group>(null);
  const frLegRef = useRef<THREE.Group>(null);
  const blLegRef = useRef<THREE.Group>(null);
  const brLegRef = useRef<THREE.Group>(null);

  useFrame((state) => {
    const t = reducedMotion ? phase : state.clock.elapsedTime * 4.8 + phase;
    const gallop = Math.sin(t);
    if (bodyRef.current) {
      bodyRef.current.position.y = Math.sin(t - 0.55) * 0.12;
      bodyRef.current.rotation.x = Math.cos(t - 0.3) * 0.1;
    }
    if (headRef.current) headRef.current.rotation.x = -0.14 + Math.sin(t - 0.9) * 0.08;
    if (flLegRef.current && frLegRef.current) {
      flLegRef.current.rotation.x = -0.42 + gallop * 0.62;
      frLegRef.current.rotation.x = -0.42 + Math.sin(t + 0.52) * 0.62;
    }
    if (blLegRef.current && brLegRef.current) {
      blLegRef.current.rotation.x = 0.38 - gallop * 0.66;
      brLegRef.current.rotation.x = 0.38 - Math.sin(t + 0.52) * 0.66;
    }
  });

  return (
    <group position={position}>
      <group ref={bodyRef}>
        <mesh geometry={geos.torsoGeo} material={furMat} castShadow receiveShadow />
        <mesh material={collarMat} position={[0, 0.14, 0.46]} rotation={[0.95, 0, 0]}>
          <torusGeometry args={[0.195, 0.032, 10, 20]} />
        </mesh>
        <mesh material={goldMat} position={[0, -0.05, 0.61]}>
          <sphereGeometry args={[0.044, 12, 10]} />
        </mesh>
        <mesh geometry={geos.tailGeo} material={chestMat} position={[0, 0.13, -0.61]} rotation={[-0.45, 0, 0]} />
        <group ref={headRef} position={[0, 0.22, 0.46]}>
          <mesh geometry={geos.neckHeadGeo} material={furMat} castShadow receiveShadow />
          <mesh geometry={geos.antlerPairGeo} material={antlerMat} position={[0, 0.68, 0.16]} rotation={[-0.14, 0, 0]} castShadow />
          {isLead && (
            <group position={[0, 0.52, 0.64]}>
              <mesh>
                <sphereGeometry args={[0.056, 14, 12]} />
                <meshBasicMaterial color={[2.1, 0.28, 0.2]} toneMapped={false} />
              </mesh>
              <pointLight color="#ff4a36" intensity={10} distance={5.5} decay={2} />
            </group>
          )}
        </group>
        <group ref={flLegRef} position={[-0.14, -0.08, 0.34]}><mesh geometry={geos.legGeo} material={furMat} castShadow /></group>
        <group ref={frLegRef} position={[0.14, -0.08, 0.34]}><mesh geometry={geos.legGeo} material={furMat} castShadow /></group>
        <group ref={blLegRef} position={[-0.14, -0.08, -0.34]}><mesh geometry={geos.legGeo} material={furMat} castShadow /></group>
        <group ref={brLegRef} position={[0.14, -0.08, -0.34]}><mesh geometry={geos.legGeo} material={furMat} castShadow /></group>
      </group>
    </group>
  );
}

export function SleighRig({
  textures,
  windUniforms,
  modelUrl = '/models/sleigh-rig.glb',
  rotationOffset = [0, 0, 0],
  reducedMotion = false,
  accentColor = '#fbbf24',
  onSleighTransform,
  onSleighClick,
  onSleighHover,
  onSantaFlyby,
  onModelStatus,
}: SleighRigProps) {
  const rigRef = useRef<THREE.Group>(null);
  const hatPomRef = useRef<THREE.Mesh>(null);
  const beamMatRef = useRef<THREE.ShaderMaterial>(null);
  const ribbonMatRef = useRef<THREE.ShaderMaterial>(null);
  const sparkPointsGeo = useRef<THREE.BufferGeometry>(null);
  const santaWaveRef = useRef(0);
  const lastFlybyRef = useRef(-999);
  const camFwdVec = useMemo(() => new THREE.Vector3(), []);
  const toSleighVec = useMemo(() => new THREE.Vector3(), []);

  const [singleGlb, setSingleGlb] = useState<NormalizedModelResult | null>(null);
  const [modularGlb, setModularGlb] = useState<ModularGlbRig | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  const posNow = useMemo(() => new THREE.Vector3(), []);
  const posAhead = useMemo(() => new THREE.Vector3(), []);
  const posSample = useMemo(() => new THREE.Vector3(), []);
  const posNext = useMemo(() => new THREE.Vector3(), []);
  const tangent = useMemo(() => new THREE.Vector3(), []);
  const rightVec = useMemo(() => new THREE.Vector3(), []);
  const upVec = useMemo(() => new THREE.Vector3(0, 1, 0), []);
  const lookMat = useMemo(() => new THREE.Matrix4(), []);

  // Load external combined GLB if present; otherwise compose the real WillowBoxArt GLB pack!
  useEffect(() => {
    let cancelled = false;
    const { loader, draco } = createConfiguredGltfLoader();
    const texLoader = new THREE.TextureLoader();

    const loadAtlas = async (): Promise<THREE.Texture | null> => {
      try {
        const tex = await texLoader.loadAsync('/models/WBA_GradientAtlas_Christmas_v1.png');
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.flipY = false; // glTF UV origin convention
        tex.anisotropy = 4;
        tex.needsUpdate = true;
        return tex;
      } catch {
        return null;
      }
    };

    const loadAll = async () => {
      onModelStatus?.('Loading sleigh GLB assets...');
      const atlasTex = await loadAtlas();
      const targetUrl = (import.meta.env.VITE_SLEIGH_GLB_URL as string | undefined) || modelUrl;

      // 1. Check for a combined single /models/sleigh-rig.glb (or VITE_SLEIGH_GLB_URL)
      try {
        const probe = await fetch(targetUrl, { method: 'HEAD' });
        const ct = probe.headers.get('content-type') || '';
        if (probe.ok && !ct.includes('text/html')) {
          const gltf = await loader.loadAsync(targetUrl);
          if (cancelled) {
            disposeObjectTree(gltf.scene);
            atlasTex?.dispose();
            return;
          }
          const { wrapper, meshNames } = normalizeGltfScene(gltf.scene, 8.6, 'max', atlasTex);
          let mixer: THREE.AnimationMixer | null = null;
          if (gltf.animations.length > 0) {
            mixer = new THREE.AnimationMixer(gltf.scene);
            gltf.animations.forEach((clip) => mixer!.clipAction(clip).play());
          }
          console.info(
            `%c[Solstice] RIG: GLB (${targetUrl})`,
            'color:#4ade80;font-weight:bold',
            { meshes: meshNames, animations: gltf.animations.length }
          );
          setSingleGlb({ root: wrapper, mixer, meshNames, animationCount: gltf.animations.length });
          onModelStatus?.(null);
          return;
        }
      } catch {
        // Proceed to modular WillowBoxArt GLB pack
      }

      // 2. Load the converted WillowBoxArt GLB pack assets from /models/
      try {
        const [sleighGltf, santaGltf, sackGltf, deerGltf] = await Promise.all([
          loader.loadAsync('/models/WBA_Vehicle_SantaSleigh.glb'),
          loader.loadAsync('/models/WBA_Character_Santa.glb'),
          loader.loadAsync('/models/WBA_Prop_GiftSack.glb'),
          loader.loadAsync('/models/WBA_Character_Reindeer.glb'),
        ]);

        if (cancelled) {
          [sleighGltf, santaGltf, sackGltf, deerGltf].forEach((g) => disposeObjectTree(g.scene));
          atlasTex?.dispose();
          return;
        }

        const sleighNorm = normalizeGltfScene(sleighGltf.scene, 3.6, 'z', atlasTex);
        const santaNorm = normalizeGltfScene(santaGltf.scene, 1.48, 'y', atlasTex);
        const sackNorm = normalizeGltfScene(sackGltf.scene, 1.05, 'y', atlasTex);
        const deerNorm = normalizeGltfScene(deerGltf.scene, 1.72, 'y', atlasTex);

        // Position Santa & gift sack cleanly inside sleigh cockpit
        santaNorm.wrapper.position.set(0, 0.34, 0.14);
        sackNorm.wrapper.position.set(0, 0.24, -0.82);

        // Assemble 5-reindeer flying team (2x2 + lead Rudolph) sharing sanitized geometry/materials
        const formation: { pos: [number, number, number]; phase: number; isLead: boolean }[] = [
          { pos: [-0.82, 0.08, 3.25], phase: 0.0, isLead: false },
          { pos: [0.82, 0.08, 3.25], phase: 1.65, isLead: false },
          { pos: [-0.66, 0.16, 5.4], phase: 0.85, isLead: false },
          { pos: [0.66, 0.16, 5.4], phase: 2.5, isLead: false },
          { pos: [0.0, 0.24, 7.35], phase: 3.15, isLead: true },
        ];

        const reindeerUnits = formation.map((f, idx) => {
          const clone = idx === 0 ? deerNorm.wrapper : deerNorm.wrapper.clone(true);
          clone.position.set(...f.pos);
          return { group: clone, phase: f.phase, isLead: f.isLead };
        });

        const mixers: THREE.AnimationMixer[] = [];
        [sleighGltf, santaGltf, sackGltf, deerGltf].forEach((g) => {
          if (g.animations.length > 0) {
            const mixer = new THREE.AnimationMixer(g.scene);
            g.animations.forEach((clip) => mixer.clipAction(clip).play());
            mixers.push(mixer);
          }
        });

        const totalMeshes = [
          ...sleighNorm.meshNames,
          ...santaNorm.meshNames,
          ...sackNorm.meshNames,
          ...deerNorm.meshNames.map((n) => `${n} (x5)`),
        ];
        const totalAnims =
          sleighGltf.animations.length +
          santaGltf.animations.length +
          sackGltf.animations.length +
          deerGltf.animations.length;

        console.info(
          '%c[Solstice] RIG: GLB (WillowBoxArt Modular Pack)',
          'color:#4ade80;font-weight:bold',
          { meshes: totalMeshes, animations: totalAnims, atlasLoaded: Boolean(atlasTex) }
        );

        setModularGlb({
          sleigh: sleighNorm.wrapper,
          santa: santaNorm.wrapper,
          sack: sackNorm.wrapper,
          reindeerUnits,
          mixers,
          atlasTexture: atlasTex,
          disposables: [
            sleighNorm.wrapper,
            santaNorm.wrapper,
            sackNorm.wrapper,
            deerNorm.wrapper,
            ...(atlasTex ? [atlasTex] : []),
          ],
        });
        onModelStatus?.(null);
      } catch (err) {
        atlasTex?.dispose();
        if (!cancelled) {
          console.warn('[Solstice] RIG: FALLBACK (GLB failed to load)', err);
          setLoadFailed(true);
          onModelStatus?.(null);
        }
      }
    };

    void loadAll().finally(() => draco.dispose());

    return () => {
      cancelled = true;
    };
  }, [modelUrl, onModelStatus]);

  // Clean unmount disposal for loaded GLB scenes & mixers
  useEffect(() => {
    return () => {
      if (singleGlb) {
        singleGlb.mixer?.stopAllAction();
        disposeObjectTree(singleGlb.root);
      }
    };
  }, [singleGlb]);

  useEffect(() => {
    return () => {
      if (modularGlb) {
        modularGlb.mixers.forEach((m) => m.stopAllAction());
        modularGlb.disposables.forEach((d) => {
          if (d instanceof THREE.Texture || d instanceof THREE.Material || d instanceof THREE.BufferGeometry) {
            d.dispose();
          } else if (d instanceof THREE.Object3D) {
            disposeObjectTree(d);
          }
        });
      }
    };
  }, [modularGlb]);

  // Procedural fallback geometries only created if GLB load actually failed
  const fallbackGeos = useMemo(() => {
    if (!loadFailed) return null;
    return {
      sleigh: buildSleighGeos(),
      reindeer: buildReindeerGeos(),
      santa: buildSantaGeos(),
    } as { sleigh: SleighGeos; reindeer: ReindeerGeos; santa: SantaGeos };
  }, [loadFailed]);

  const headlampShaftGeo = useMemo(() => buildVolumetricShaftGeometry(0.14, 1.55, 7.6, 28), []);
  const ribbonGeoA = useMemo(() => createRibbonGeometry(TRAIL_SEGMENTS), []);
  const ribbonGeoB = useMemo(() => createRibbonGeometry(TRAIL_SEGMENTS), []);

  const { sparkPosArray, sparkColorArray } = useMemo(() => {
    const sp = new Float32Array(TRAIL_SEGMENTS * 3);
    const sc = new Float32Array(TRAIL_SEGMENTS * 3);
    const cGold = new THREE.Color('#fbbf24');
    const cCyan = new THREE.Color('#7dd3fc');
    const mix = new THREE.Color();
    for (let i = 0; i < TRAIL_SEGMENTS; i++) {
      const fade = Math.pow(1 - i / (TRAIL_SEGMENTS - 1), 1.35);
      mix.copy(i % 2 === 0 ? cGold : cCyan).multiplyScalar(fade * 1.9);
      sc[i * 3] = mix.r;
      sc[i * 3 + 1] = mix.g;
      sc[i * 3 + 2] = mix.b;
    }
    return { sparkPosArray: sp, sparkColorArray: sc };
  }, []);

  const reinGeos = useMemo(() => {
    const harnessTargets: [number, number, number][] = [
      [-0.82, 0.88, 3.25],
      [0.82, 0.88, 3.25],
      [-0.66, 0.94, 5.4],
      [0.66, 0.94, 5.4],
      [0.0, 1.0, 7.35],
    ];
    return harnessTargets.map((tgt) => {
      const startX = tgt[0] === 0 ? 0 : Math.sign(tgt[0]) * 0.56;
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(startX, 0.82, 1.2),
        new THREE.Vector3(tgt[0] * 0.65, 0.55, tgt[2] * 0.56),
        new THREE.Vector3(tgt[0], tgt[1], tgt[2]),
      ]);
      return new THREE.TubeGeometry(curve, 18, 0.014, 6, false);
    });
  }, []);

  const mats = useMemo(() => {
    const crimsonWood = new THREE.MeshPhysicalMaterial({
      color: '#c42222',
      map: textures.woodAlbedoMap,
      bumpMap: textures.woodBumpMap,
      bumpScale: 0.032,
      metalness: 0.1,
      roughness: 0.28,
      clearcoat: 0.85,
      clearcoatRoughness: 0.14,
    });
    const santaCoat = new THREE.MeshPhysicalMaterial({ color: '#b91c1c', roughness: 0.72, metalness: 0.02, sheen: 0.6, sheenColor: new THREE.Color('#ff8a8a') });
    const brushedGold = new THREE.MeshStandardMaterial({ color: '#fbbf24', metalness: 0.92, roughness: 0.22 });
    const furTrim = new THREE.MeshPhysicalMaterial({ color: '#eef4fa', roughness: 0.94, metalness: 0.0 });
    const deerFur = new THREE.MeshPhysicalMaterial({ color: '#7a4a2e', roughness: 0.8, metalness: 0.02 });
    const deerChest = new THREE.MeshStandardMaterial({ color: '#eadbc8', roughness: 0.9 });
    const antler = new THREE.MeshStandardMaterial({ color: '#d4b48c', roughness: 0.55, metalness: 0.1 });
    const sackMat = new THREE.MeshPhysicalMaterial({ color: '#7f1d1d', roughness: 0.84 });
    const glowGold = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 1.82, 0.52), toneMapped: false });
    const reinGlow = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.48, 1.18, 0.42), toneMapped: false, transparent: true, opacity: 0.86 });
    return { crimsonWood, santaCoat, brushedGold, furTrim, deerFur, deerChest, antler, sackMat, glowGold, reinGlow };
  }, [textures]);

  const stardustUniforms = useMemo(
    () => ({
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 1.5) },
      uDefaultSize: { value: 0.36 },
      uUseVertexColor: { value: 1.0 },
      uTint: { value: new THREE.Color('#ffffff') },
      uOpacity: { value: 0.94 },
    }),
    []
  );

  const beamUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uColor: { value: new THREE.Color('#ffe09e') },
      uOpacity: { value: 0.14 },
    }),
    []
  );

  const ribbonUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uGoldColor: { value: new THREE.Color(accentColor) },
      uCyanColor: { value: new THREE.Color('#7dd3fc') },
    }),
    []
  );

  useEffect(() => {
    ribbonUniforms.uGoldColor.value.set(accentColor);
    beamUniforms.uColor.value.set(accentColor).lerp(new THREE.Color('#fff5d6'), 0.45);
  }, [accentColor, beamUniforms, ribbonUniforms]);

  useEffect(() => {
    return () => {
      document.body.style.cursor = '';
      if (fallbackGeos) {
        fallbackGeos.sleigh.dispose();
        fallbackGeos.reindeer.dispose();
        fallbackGeos.santa.dispose();
      }
      headlampShaftGeo.dispose();
      ribbonGeoA.dispose();
      ribbonGeoB.dispose();
      reinGeos.forEach((g) => g.dispose());
      Object.values(mats).forEach((m) => m.dispose());
    };
  }, [fallbackGeos, headlampShaftGeo, ribbonGeoA, ribbonGeoB, reinGeos, mats]);

  useFrame((state, rawDelta) => {
    const delta = Math.min(rawDelta, 0.05);
    const elapsed = reducedMotion ? 1.15 : state.clock.elapsedTime;
    const t = elapsed;

    if (!reducedMotion) {
      singleGlb?.mixer?.update(delta);
      modularGlb?.mixers.forEach((m) => m.update(delta));
    }

    if (beamMatRef.current) beamMatRef.current.uniforms.uTime.value = elapsed;
    if (ribbonMatRef.current) ribbonMatRef.current.uniforms.uTime.value = elapsed;

    sampleFlightPath(t, posNow);
    sampleFlightPath(t + 0.08, posAhead);

    if (rigRef.current) {
      rigRef.current.position.copy(posNow);
      tangent.subVectors(posAhead, posNow).normalize();
      lookMat.lookAt(posAhead, posNow, upVec);
      rigRef.current.quaternion.setFromRotationMatrix(lookMat);
      rigRef.current.rotateZ(0.18 + Math.sin(t * 0.44) * 0.05);
      rigRef.current.rotateX(Math.cos(t * 0.44) * 0.04);
      onSleighTransform?.(posNow, tangent);

      // Detect front/center flyby relative to active camera for celebratory "Ho! Ho! Ho!" + wave
      state.camera.getWorldDirection(camFwdVec);
      toSleighVec.subVectors(posNow, state.camera.position).normalize();
      const align = camFwdVec.dot(toSleighVec);
      if (!reducedMotion && align > 0.89 && elapsed - lastFlybyRef.current > 14.0 && elapsed > 3.5) {
        lastFlybyRef.current = elapsed;
        santaWaveRef.current = 2.6;
        onSantaFlyby?.(posNow.clone());
      }
    }

    // Celebratory joyful Santa lean, wave & belly-shake bounce when flying overhead
    if (santaWaveRef.current > 0) {
      santaWaveRef.current = Math.max(0, santaWaveRef.current - delta);
      const bounce = Math.abs(Math.sin(elapsed * 9.5)) * 0.14;
      const sway = Math.sin(elapsed * 6.8) * 0.12;
      if (modularGlb) {
        modularGlb.santa.position.y = 0.34 + bounce;
        modularGlb.santa.rotation.z = sway;
      }
    } else if (modularGlb) {
      modularGlb.santa.position.y = THREE.MathUtils.lerp(modularGlb.santa.position.y, 0.34, delta * 5);
      modularGlb.santa.rotation.z = THREE.MathUtils.lerp(modularGlb.santa.rotation.z, 0, delta * 5);
    }

    // Subtle organic galloping heave & pitch on each modular GLB reindeer
    if (modularGlb && !reducedMotion) {
      modularGlb.reindeerUnits.forEach((u, idx) => {
        const gt = elapsed * 4.8 + u.phase;
        const baseY = idx < 2 ? 0.08 : idx < 4 ? 0.16 : 0.24;
        u.group.position.y = baseY + Math.sin(gt) * 0.16;
        u.group.rotation.x = Math.cos(gt - 0.3) * 0.12;
        u.group.rotation.z = Math.sin(gt * 0.5) * 0.04;
      });
    }

    if (hatPomRef.current && !reducedMotion) {
      hatPomRef.current.position.x = 0.09 + Math.sin(elapsed * 6.5) * 0.045;
      hatPomRef.current.position.y = 1.11 + Math.cos(elapsed * 5.2) * 0.025;
    }

    // Update dual volumetric golden ribbon strip meshes & wind-shifted stardust motes
    const posAttrA = ribbonGeoA.attributes.position as THREE.BufferAttribute;
    const posAttrB = ribbonGeoB.attributes.position as THREE.BufferAttribute;

    for (let i = 0; i < TRAIL_SEGMENTS; i++) {
      const u = i / (TRAIL_SEGMENTS - 1);
      const ts = t - u * TRAIL_SPAN - 0.16;
      sampleFlightPath(ts, posSample);
      sampleFlightPath(ts + 0.05, posNext);
      tangent.subVectors(posNext, posSample).normalize();
      rightVec.crossVectors(tangent, upVec).normalize();

      const offset = 0.72 + u * 0.34;
      const halfW = THREE.MathUtils.lerp(0.18, 0.56, u);
      const waveY = 0.1 + Math.sin(u * Math.PI * 3.0 - elapsed * 2.5) * 0.12;

      const cxA = posSample.x - rightVec.x * offset;
      const cyA = posSample.y + waveY;
      const czA = posSample.z - rightVec.z * offset;
      posAttrA.setXYZ(i * 2, cxA, cyA - halfW, czA);
      posAttrA.setXYZ(i * 2 + 1, cxA, cyA + halfW, czA);

      const cxB = posSample.x + rightVec.x * offset;
      const cyB = posSample.y + waveY;
      const czB = posSample.z + rightVec.z * offset;
      posAttrB.setXYZ(i * 2, cxB, cyB - halfW, czB);
      posAttrB.setXYZ(i * 2 + 1, cxB, cyB + halfW, czB);

      const windX = windUniforms.uWindDir.value.x * windUniforms.uWindStrength.value;
      const windZ = windUniforms.uWindDir.value.y * windUniforms.uWindStrength.value;
      const jitter = Math.sin(i * 12.7 + elapsed * 1.4) * (0.28 + u * 1.15);
      const vJitter = Math.cos(i * 7.3 + elapsed * 1.8) * (0.22 + u * 0.72);
      sparkPosArray[i * 3] = posSample.x + rightVec.x * jitter + windX * u * 1.1;
      sparkPosArray[i * 3 + 1] = posSample.y + waveY + vJitter;
      sparkPosArray[i * 3 + 2] = posSample.z + rightVec.z * jitter + windZ * u * 1.1;
    }

    posAttrA.needsUpdate = true;
    posAttrB.needsUpdate = true;
    if (sparkPointsGeo.current) sparkPointsGeo.current.attributes.position.needsUpdate = true;
  });

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (e.delta > 6) return;
    onSleighClick?.(e.point.clone());
  };

  const handlePointerOver = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    document.body.style.cursor = 'pointer';
    onSleighHover?.();
  };

  const handlePointerOut = () => {
    document.body.style.cursor = '';
  };

  return (
    <group name="SleighAndTrailRoot">
      {/* Volumetric golden ribbon motion trails */}
      <mesh geometry={ribbonGeoA} frustumCulled={false}>
        <shaderMaterial
          ref={ribbonMatRef}
          transparent
          depthWrite={false}
          side={THREE.DoubleSide}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
          uniforms={ribbonUniforms}
          vertexShader={RIBBON_TRAIL_VERT}
          fragmentShader={RIBBON_TRAIL_FRAG}
        />
      </mesh>
      <mesh geometry={ribbonGeoB} frustumCulled={false}>
        <shaderMaterial
          transparent
          depthWrite={false}
          side={THREE.DoubleSide}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
          uniforms={ribbonUniforms}
          vertexShader={RIBBON_TRAIL_VERT}
          fragmentShader={RIBBON_TRAIL_FRAG}
        />
      </mesh>

      <points frustumCulled={false}>
        <bufferGeometry ref={sparkPointsGeo}>
          <bufferAttribute attach="attributes-position" count={TRAIL_SEGMENTS} array={sparkPosArray} itemSize={3} />
          <bufferAttribute attach="attributes-aColor" count={TRAIL_SEGMENTS} array={sparkColorArray} itemSize={3} />
        </bufferGeometry>
        <shaderMaterial
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
          uniforms={stardustUniforms}
          vertexShader={SOFT_PARTICLE_VERT}
          fragmentShader={SOFT_PARTICLE_FRAG}
        />
      </points>

      <group
        ref={rigRef}
        name="SantaSleighRig"
        onClick={handleClick}
        onPointerOver={handlePointerOver}
        onPointerOut={handlePointerOut}
      >
        {/* Clean pitch/yaw/roll offset wrapper for FBX orientation adjustment */}
        <group rotation={rotationOffset}>
          {/* Bow lantern light & soft volumetric headlamp */}
          <group position={[0, 1.15, 1.7]} name="SleighLantern">
            <mesh material={mats.glowGold}>
              <sphereGeometry args={[0.09, 14, 12]} />
            </mesh>
            <pointLight
              color="#ffd180"
              intensity={32}
              distance={18}
              decay={2}
              castShadow
              shadow-mapSize={[512, 512]}
              shadow-bias={-0.002}
            />
            <mesh geometry={headlampShaftGeo} position={[0, -0.18, 3.85]} rotation={[Math.PI / 2 - 0.06, 0, 0]}>
              <shaderMaterial
                ref={beamMatRef}
                transparent
                depthWrite={false}
                side={THREE.DoubleSide}
                blending={THREE.AdditiveBlending}
                uniforms={beamUniforms}
                vertexShader={VOLUMETRIC_SHAFT_VERT}
                fragmentShader={VOLUMETRIC_SHAFT_FRAG}
              />
            </mesh>
          </group>

          {/* 1. Single combined GLB rig if provided */}
          {singleGlb && <primitive object={singleGlb.root} />}

          {/* 2. Modular WillowBoxArt GLB Pack (real converted FBX->GLB assets!) */}
          {!singleGlb && modularGlb && (
            <group name="WillowBoxArt_GLB_Assembly">
              <primitive object={modularGlb.sleigh} />
              <primitive object={modularGlb.santa} />
              <primitive object={modularGlb.sack} />

              {reinGeos.map((geo, idx) => (
                <mesh key={idx} geometry={geo} material={mats.reinGlow} />
              ))}

              {modularGlb.reindeerUnits.map((unit, idx) => (
                <group key={idx}>
                  <primitive object={unit.group} />
                  {unit.isLead && (
                    <group position={[0, 1.32, 7.98]}>
                      <mesh>
                        <sphereGeometry args={[0.06, 12, 10]} />
                        <meshBasicMaterial color={[2.2, 0.28, 0.2]} toneMapped={false} />
                      </mesh>
                      <pointLight color="#ff4a36" intensity={10} distance={5.5} decay={2} />
                    </group>
                  )}
                </group>
              ))}
            </group>
          )}

          {/* 3. Procedural fallback ONLY if GLB loading actually failed */}
          {!singleGlb && !modularGlb && fallbackGeos && (
            <group name="ProceduralFallbackRig">
              <mesh geometry={fallbackGeos.sleigh.hullGeo} material={mats.crimsonWood} castShadow receiveShadow />
              <mesh geometry={fallbackGeos.sleigh.runnerGeo} material={mats.brushedGold} position={[-0.6, 0, 0]} castShadow />
              <mesh geometry={fallbackGeos.sleigh.runnerGeo} material={mats.brushedGold} position={[0.6, 0, 0]} castShadow />
              <mesh geometry={fallbackGeos.sleigh.railGeo} material={mats.brushedGold} castShadow />
              <mesh geometry={fallbackGeos.sleigh.crossbarGeo} material={mats.brushedGold} />
              <mesh geometry={fallbackGeos.sleigh.seatGeo} material={mats.furTrim} position={[0, 0.14, 0.08]} receiveShadow />
              <mesh geometry={fallbackGeos.sleigh.sackGeo} material={mats.sackMat} position={[0, 0.06, -0.78]} scale={0.92} castShadow />
              <group position={[0, 0.22, 0.06]}>
                <mesh geometry={fallbackGeos.santa.coatGeo} material={mats.santaCoat} castShadow />
                <mesh geometry={fallbackGeos.santa.furGeo} material={mats.furTrim} />
                <mesh position={[0, 0.84, 0.02]} castShadow><sphereGeometry args={[0.195, 18, 16]} /><meshStandardMaterial color="#f5cba7" roughness={0.68} /></mesh>
                <mesh geometry={fallbackGeos.santa.beardGeo} material={mats.furTrim} />
                <mesh geometry={fallbackGeos.santa.hatGeo} material={mats.santaCoat} castShadow />
                <mesh ref={hatPomRef} material={mats.furTrim} position={[0.09, 1.11, -0.44]}><sphereGeometry args={[0.072, 12, 12]} /></mesh>
              </group>
              {reinGeos.map((geo, idx) => (
                <mesh key={idx} geometry={geo} material={mats.reinGlow} />
              ))}
              <FallbackReindeer geos={fallbackGeos.reindeer} furMat={mats.deerFur} chestMat={mats.deerChest} antlerMat={mats.antler} collarMat={mats.santaCoat} goldMat={mats.brushedGold} position={[-0.72, 0.1, 3.1]} phase={0.0} reducedMotion={reducedMotion} />
              <FallbackReindeer geos={fallbackGeos.reindeer} furMat={mats.deerFur} chestMat={mats.deerChest} antlerMat={mats.antler} collarMat={mats.santaCoat} goldMat={mats.brushedGold} position={[0.72, 0.1, 3.1]} phase={1.7} reducedMotion={reducedMotion} />
              <FallbackReindeer geos={fallbackGeos.reindeer} furMat={mats.deerFur} chestMat={mats.deerChest} antlerMat={mats.antler} collarMat={mats.santaCoat} goldMat={mats.brushedGold} position={[-0.56, 0.18, 5.35]} phase={0.9} reducedMotion={reducedMotion} />
              <FallbackReindeer geos={fallbackGeos.reindeer} furMat={mats.deerFur} chestMat={mats.deerChest} antlerMat={mats.antler} collarMat={mats.santaCoat} goldMat={mats.brushedGold} position={[0.56, 0.18, 5.35]} phase={2.5} reducedMotion={reducedMotion} />
              <FallbackReindeer geos={fallbackGeos.reindeer} furMat={mats.deerFur} chestMat={mats.deerChest} antlerMat={mats.antler} collarMat={mats.santaCoat} goldMat={mats.brushedGold} position={[0.0, 0.24, 7.25]} phase={3.2} isLead reducedMotion={reducedMotion} />
            </group>
          )}
        </group>
      </group>
    </group>
  );
}
