import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { terrainHeight, WATER_LEVEL } from './procedural/noise';
import { ProceduralTextureSet } from './procedural/textures';
import { buildOrganicPineGeos } from './procedural/geometries';
import {
  applyBoughSnowShader,
  applyTrunkWindShader,
  SharedWindUniforms,
  SOFT_PARTICLE_FRAG,
  SOFT_PARTICLE_VERT,
} from './shaders/arcticShaders';

interface ChristmasVillageProps {
  textures: ProceduralTextureSet;
  windUniforms: SharedWindUniforms;
  reducedMotion: boolean;
}

interface StreamedCarnivalAssets {
  elf?: THREE.Group;
  snowman?: THREE.Group;
  gingerbread?: THREE.Group;
  gift1?: THREE.Group;
  gift2?: THREE.Group;
  gift3?: THREE.Group;
  starTopper?: THREE.Group;
  atlas?: THREE.Texture | null;
}

/** Samples the lowest terrain height under a structure's footprint so bases never float on slopes */
function getFootprintBaseY(cx: number, cz: number, radius: number): number {
  const samples = [
    terrainHeight(cx, cz),
    terrainHeight(cx - radius, cz),
    terrainHeight(cx + radius, cz),
    terrainHeight(cx, cz - radius),
    terrainHeight(cx, cz + radius),
  ];
  return Math.min(...samples);
}

/** Procedural stained-glass mosaic texture for recessed arched church windows */
function createStainedGlassTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 192;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 192);
  grad.addColorStop(0, '#ffd875');
  grad.addColorStop(0.42, '#ff9d42');
  grad.addColorStop(0.76, '#c83e4d');
  grad.addColorStop(1, '#3c6e9f');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 192);

  ctx.strokeStyle = '#332018';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(64, 58, 34, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = '#fff0a8';
  ctx.beginPath();
  ctx.arc(64, 58, 14, 0, Math.PI * 2);
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(64, 0);
  ctx.lineTo(64, 192);
  ctx.moveTo(0, 96);
  ctx.lineTo(128, 96);
  ctx.moveTo(0, 144);
  ctx.lineTo(128, 144);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Procedural red-and-cream striped fabric awning texture */
function createStripedAwningTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const stripes = 8;
  const sw = c.width / stripes;
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#b91c1c' : '#f7efe3';
    ctx.fillRect(i * sw, 0, sw, c.height);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function normalizeProp(source: THREE.Group, targetHeight: number, atlas: THREE.Texture | null): THREE.Group {
  source.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      const m = o as THREE.Mesh;
      m.castShadow = true;
      m.receiveShadow = true;
      if (m.material instanceof THREE.MeshStandardMaterial) {
        const cloned = m.material.clone();
        if (!cloned.map && atlas) {
          cloned.map = atlas;
          cloned.color.set('#ffffff');
        }
        cloned.roughness = 0.82;
        cloned.metalness = 0.05;
        cloned.envMapIntensity = 0.5;
        m.material = cloned;
      }
    }
  });
  source.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(source);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);
  const s = targetHeight / Math.max(0.01, size.y);
  source.scale.setScalar(s);
  source.position.set(-center.x * s, -box.min.y * s, -center.z * s);
  const wrap = new THREE.Group();
  wrap.add(source);
  return wrap;
}

function disposeGroup(root: THREE.Object3D): void {
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      mats.forEach((mat) => mat?.dispose());
    }
  });
}

/** Shared arched window/door ExtrudeGeometry helper */
function buildArchShape(w: number, h: number): THREE.Shape {
  const s = new THREE.Shape();
  const r = w * 0.5;
  s.moveTo(-r, 0);
  s.lineTo(r, 0);
  s.lineTo(r, Math.max(0.1, h - r));
  s.absarc(0, Math.max(0.1, h - r), r, 0, Math.PI, false);
  s.closePath();
  return s;
}

/** Grounded Village Church: deep stone plinth, beveled nave, recessed arched doors/windows, octagonal steeple & swinging bell */
function VillageChurch({ textures }: { textures: ProceduralTextureSet }) {
  const bellRef = useRef<THREE.Group>(null);
  const glassTex = useMemo(() => createStainedGlassTexture(), []);

  const churchPos = useMemo<[number, number, number]>(() => {
    const x = -14.8;
    const z = -4.2;
    return [x, getFootprintBaseY(x, z, 2.8) + 0.08, z];
  }, []);

  const {
    plinthGeo,
    stepsGeo,
    naveGeo,
    roofGeo,
    towerBaseGeo,
    spireGeo,
    crossGeo,
    doorGeo,
    archWinGeo,
    bellGeo,
    lampPostGeo,
  } = useMemo(() => {
    // Deep grounded stone plinth extending -1.8m down into snowdrift so corners never float
    const pPts = [
      new THREE.Vector2(0.01, -1.8),
      new THREE.Vector2(3.65, -1.8),
      new THREE.Vector2(3.45, 0.18),
      new THREE.Vector2(3.22, 0.35),
      new THREE.Vector2(0.01, 0.35),
    ];
    const plinth = new THREE.LatheGeometry(pPts, 24);
    plinth.scale(0.84, 1.0, 1.18);

    // Beveled stone entrance steps
    const stepShape = new THREE.Shape();
    stepShape.moveTo(-1.45, 0);
    stepShape.lineTo(1.45, 0);
    stepShape.lineTo(1.25, 0.32);
    stepShape.lineTo(-1.25, 0.32);
    stepShape.closePath();
    const steps = new THREE.ExtrudeGeometry(stepShape, {
      depth: 1.25,
      bevelEnabled: true,
      bevelThickness: 0.08,
      bevelSize: 0.06,
      bevelSegments: 3,
    });
    steps.rotateX(Math.PI / 2);
    steps.translate(0, 0.32, 2.85);

    // Beveled timber/plaster nave body
    const naveShape = new THREE.Shape();
    naveShape.moveTo(-2.15, 0);
    naveShape.lineTo(2.15, 0);
    naveShape.lineTo(2.15, 2.55);
    naveShape.quadraticCurveTo(1.15, 3.85, 0, 4.45);
    naveShape.quadraticCurveTo(-1.15, 3.85, -2.15, 2.55);
    naveShape.closePath();
    const nave = new THREE.ExtrudeGeometry(naveShape, {
      depth: 5.4,
      bevelEnabled: true,
      bevelThickness: 0.12,
      bevelSize: 0.09,
      bevelSegments: 4,
    });
    nave.translate(0, 0.25, -2.7);

    // Thick overhanging snow-weighted curved timber roof
    const roofShape = new THREE.Shape();
    roofShape.moveTo(-2.68, 2.28);
    roofShape.quadraticCurveTo(-1.2, 3.92, 0, 4.88);
    roofShape.quadraticCurveTo(1.2, 3.92, 2.68, 2.28);
    roofShape.lineTo(2.38, 2.08);
    roofShape.quadraticCurveTo(1.05, 3.56, 0, 4.35);
    roofShape.quadraticCurveTo(-1.05, 3.56, -2.38, 2.08);
    roofShape.closePath();
    const roof = new THREE.ExtrudeGeometry(roofShape, {
      depth: 5.95,
      bevelEnabled: true,
      bevelThickness: 0.16,
      bevelSize: 0.12,
      bevelSegments: 4,
    });
    roof.translate(0, 0.25, -2.97);

    // Octagonal beveled belfry tower (LatheGeometry, zero box!)
    const tPts = [
      new THREE.Vector2(1.08, 0),
      new THREE.Vector2(1.02, 2.6),
      new THREE.Vector2(1.18, 2.75),
      new THREE.Vector2(0.86, 2.9),
      new THREE.Vector2(0.84, 3.8),
      new THREE.Vector2(1.1, 3.98),
    ];
    const towerBase = new THREE.LatheGeometry(tPts, 8);

    // Graceful curved concave church steeple (LatheGeometry, zero cone!)
    const sPts = [
      new THREE.Vector2(1.12, 0),
      new THREE.Vector2(0.76, 1.15),
      new THREE.Vector2(0.42, 2.55),
      new THREE.Vector2(0.14, 3.95),
      new THREE.Vector2(0.02, 4.75),
    ];
    const spire = new THREE.LatheGeometry(sPts, 8);

    // Beveled golden cross
    const cs = new THREE.Shape();
    cs.moveTo(-0.05, 0);
    cs.lineTo(0.05, 0);
    cs.lineTo(0.05, 0.45);
    cs.lineTo(0.24, 0.45);
    cs.lineTo(0.24, 0.55);
    cs.lineTo(0.05, 0.55);
    cs.lineTo(0.05, 0.82);
    cs.lineTo(-0.05, 0.82);
    cs.lineTo(-0.05, 0.55);
    cs.lineTo(-0.24, 0.55);
    cs.lineTo(-0.24, 0.45);
    cs.lineTo(-0.05, 0.45);
    cs.closePath();
    const cross = new THREE.ExtrudeGeometry(cs, {
      depth: 0.05,
      bevelEnabled: true,
      bevelThickness: 0.015,
      bevelSize: 0.015,
      bevelSegments: 2,
    });
    cross.translate(0, 0, -0.025);

    // Recessed arched doorway
    const door = new THREE.ExtrudeGeometry(buildArchShape(1.18, 1.92), {
      depth: 0.14,
      bevelEnabled: true,
      bevelThickness: 0.04,
      bevelSize: 0.04,
      bevelSegments: 3,
    });

    // Arched stained-glass pane geometry
    const archWin = new THREE.ShapeGeometry(buildArchShape(0.86, 1.42), 16);
    // Normalize UVs to [0..1]
    const wPos = archWin.attributes.position as THREE.BufferAttribute;
    const wUv = archWin.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < wPos.count; i++) {
      wUv.setXY(i, (wPos.getX(i) + 0.43) / 0.86, wPos.getY(i) / 1.42);
    }

    const bellPts = [
      new THREE.Vector2(0.01, 0.34),
      new THREE.Vector2(0.14, 0.3),
      new THREE.Vector2(0.22, 0.1),
      new THREE.Vector2(0.32, -0.18),
      new THREE.Vector2(0.38, -0.26),
      new THREE.Vector2(0.01, -0.2),
    ];
    const bell = new THREE.LatheGeometry(bellPts, 16);

    // Turned curved wrought-iron lamp post via LatheGeometry
    const lpPts = [
      new THREE.Vector2(0.16, -0.45),
      new THREE.Vector2(0.14, 0.08),
      new THREE.Vector2(0.065, 0.28),
      new THREE.Vector2(0.045, 1.5),
      new THREE.Vector2(0.12, 1.66),
      new THREE.Vector2(0.05, 1.72),
    ];
    const lampPost = new THREE.LatheGeometry(lpPts, 12);

    return {
      plinthGeo: plinth,
      stepsGeo: steps,
      naveGeo: nave,
      roofGeo: roof,
      towerBaseGeo: towerBase,
      spireGeo: spire,
      crossGeo: cross,
      doorGeo: door,
      archWinGeo: archWin,
      bellGeo: bell,
      lampPostGeo: lampPost,
    };
  }, []);

  useEffect(() => {
    return () => {
      glassTex.dispose();
      plinthGeo.dispose();
      stepsGeo.dispose();
      naveGeo.dispose();
      roofGeo.dispose();
      towerBaseGeo.dispose();
      spireGeo.dispose();
      crossGeo.dispose();
      doorGeo.dispose();
      archWinGeo.dispose();
      bellGeo.dispose();
      lampPostGeo.dispose();
    };
  }, [glassTex, plinthGeo, stepsGeo, naveGeo, roofGeo, towerBaseGeo, spireGeo, crossGeo, doorGeo, archWinGeo, bellGeo, lampPostGeo]);

  useFrame((state) => {
    if (bellRef.current) {
      bellRef.current.rotation.z = Math.sin(state.clock.elapsedTime * 2.1) * 0.28;
    }
  });

  const lampOffsets: [number, number][] = [
    [-1.4, 3.3],
    [1.4, 3.3],
    [-1.55, 4.7],
    [1.55, 4.7],
  ];

  return (
    <group position={churchPos} rotation={[0, 1.12, 0]} name="VillageChurch">
      {/* Grounded stone plinth & steps */}
      <mesh geometry={plinthGeo} receiveShadow castShadow>
        <meshStandardMaterial color="#46515e" roughness={0.94} />
      </mesh>
      <mesh geometry={stepsGeo} receiveShadow castShadow>
        <meshStandardMaterial color="#586472" roughness={0.9} />
      </mesh>

      {/* Beveled nave walls & thick matte snow roof */}
      <mesh geometry={naveGeo} castShadow receiveShadow>
        <meshStandardMaterial color="#e8dfd0" roughness={0.88} />
      </mesh>
      <mesh geometry={roofGeo} castShadow receiveShadow>
        <meshPhysicalMaterial
          color="#dce6f2"
          roughnessMap={textures.snowRoughnessMap}
          roughness={1.0}
          clearcoat={0}
          specularIntensity={0.2}
        />
      </mesh>

      {/* Octagonal belfry tower, curved steeple & swinging golden bell */}
      <group position={[0, 2.1, 1.85]}>
        <mesh geometry={towerBaseGeo} castShadow receiveShadow>
          <meshStandardMaterial color="#dfd4c2" roughness={0.86} />
        </mesh>
        <group ref={bellRef} position={[0, 3.45, 0]}>
          <mesh geometry={bellGeo}>
            <meshStandardMaterial color="#fbbf24" metalness={0.88} roughness={0.22} />
          </mesh>
        </group>
        <mesh geometry={spireGeo} position={[0, 3.92, 0]} castShadow>
          <meshStandardMaterial color="#2a3d52" roughness={0.78} />
        </mesh>
        <mesh geometry={crossGeo} position={[0, 8.62, 0]}>
          <meshBasicMaterial color={[2.2, 1.75, 0.72]} toneMapped={false} />
        </mesh>
      </group>

      {/* Arched stained-glass windows */}
      {[-1.2, 0.65].map((wz, i) => (
        <group key={i}>
          <mesh geometry={archWinGeo} position={[2.24, 1.12, wz]} rotation={[0, Math.PI / 2, 0]}>
            <meshBasicMaterial map={glassTex} color={[1.65, 1.38, 1.05]} toneMapped={false} />
          </mesh>
          <mesh geometry={archWinGeo} position={[-2.24, 1.12, wz]} rotation={[0, -Math.PI / 2, 0]}>
            <meshBasicMaterial map={glassTex} color={[1.65, 1.38, 1.05]} toneMapped={false} />
          </mesh>
        </group>
      ))}
      <mesh geometry={archWinGeo} position={[0, 2.45, 2.86]} scale={[0.92, 0.92, 1]}>
        <meshBasicMaterial map={glassTex} color={[1.8, 1.45, 1.05]} toneMapped={false} />
      </mesh>
      {/* Arched wooden doorway */}
      <mesh geometry={doorGeo} position={[0, 0.3, 2.74]}>
        <meshStandardMaterial color="#593524" roughness={0.8} />
      </mesh>

      <pointLight position={[0, 2.2, 4.4]} color="#ffbe6b" intensity={46} distance={18} decay={2} />

      {lampOffsets.map(([lx, lz], i) => (
        <group key={i} position={[lx, 0, lz]}>
          <mesh geometry={lampPostGeo}>
            <meshStandardMaterial color="#2b282c" roughness={0.68} metalness={0.45} />
          </mesh>
          <mesh position={[0, 1.85, 0]}>
            <sphereGeometry args={[0.15, 12, 10]} />
            <meshBasicMaterial color={[2.4, 1.72, 0.65]} toneMapped={false} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

/** Grounded Holiday Carousel: deep circular stone plinth (zero brown square slab!), fluted brass column & scalloped striped dome */
function GlowingCarousel({ reducedMotion }: { reducedMotion: boolean }) {
  const spinRef = useRef<THREE.Group>(null);
  const horsesRef = useRef<THREE.Group>(null);
  const stripeTex = useMemo(() => createStripedAwningTexture(), []);

  const pos = useMemo<[number, number, number]>(() => {
    const x = 11.4;
    const z = -6.8;
    return [x, getFootprintBaseY(x, z, 3.0) + 0.1, z];
  }, []);

  const { deckGeo, columnGeo, canopyGeo, poleGeo, steedGeo } = useMemo(() => {
    // Deep circular stepped plinth extending -1.5m into snowdrift (never clips or floats!)
    const dPts = [
      new THREE.Vector2(0.01, -1.5),
      new THREE.Vector2(3.38, -1.5),
      new THREE.Vector2(3.26, 0.14),
      new THREE.Vector2(3.05, 0.28),
      new THREE.Vector2(2.92, 0.42),
      new THREE.Vector2(0.01, 0.42),
    ];
    const deck = new THREE.LatheGeometry(dPts, 32);

    // Fluted ornate brass central column
    const cPts = [
      new THREE.Vector2(0.55, 0.4),
      new THREE.Vector2(0.32, 0.68),
      new THREE.Vector2(0.28, 1.8),
      new THREE.Vector2(0.38, 2.0),
      new THREE.Vector2(0.28, 2.2),
      new THREE.Vector2(0.34, 3.05),
      new THREE.Vector2(0.52, 3.25),
    ];
    const column = new THREE.LatheGeometry(cPts, 20);

    // Curved scalloped dome canopy with valance skirt
    const rPts = [
      new THREE.Vector2(0.01, 2.15),
      new THREE.Vector2(0.95, 1.7),
      new THREE.Vector2(2.15, 0.92),
      new THREE.Vector2(3.05, 0.2),
      new THREE.Vector2(3.12, -0.18),
      new THREE.Vector2(2.98, -0.18),
    ];
    const canopy = new THREE.LatheGeometry(rPts, 32);

    // Slender brass pole via LatheGeometry
    const pPts = [
      new THREE.Vector2(0.028, -0.85),
      new THREE.Vector2(0.022, 1.95),
    ];
    const pole = new THREE.LatheGeometry(pPts, 10);

    // Rounded sculpted steed body (zero box/stick!)
    const sPts = [
      new THREE.Vector2(0.001, -0.45),
      new THREE.Vector2(0.16, -0.34),
      new THREE.Vector2(0.19, 0.0),
      new THREE.Vector2(0.2, 0.34),
      new THREE.Vector2(0.001, 0.48),
    ];
    const steed = new THREE.LatheGeometry(sPts, 14);
    steed.rotateX(Math.PI / 2);

    return { deckGeo: deck, columnGeo: column, canopyGeo: canopy, poleGeo: pole, steedGeo: steed };
  }, []);

  useEffect(() => {
    return () => {
      stripeTex.dispose();
      deckGeo.dispose();
      columnGeo.dispose();
      canopyGeo.dispose();
      poleGeo.dispose();
      steedGeo.dispose();
    };
  }, [stripeTex, deckGeo, columnGeo, canopyGeo, poleGeo, steedGeo]);

  useFrame((state) => {
    if (reducedMotion) return;
    const t = state.clock.elapsedTime;
    if (spinRef.current) spinRef.current.rotation.y = t * 0.42;
    if (horsesRef.current) {
      horsesRef.current.children.forEach((child, idx) => {
        child.position.y = 1.25 + Math.sin(t * 2.2 + idx * 1.05) * 0.22;
      });
    }
  });

  const horseAngles = [0, 1, 2, 3, 4, 5].map((i) => (i / 6) * Math.PI * 2);
  const rimBulbs = Array.from({ length: 16 }, (_, i) => (i / 16) * Math.PI * 2);

  return (
    <group position={pos} name="HolidayCarousel">
      <mesh geometry={deckGeo} receiveShadow castShadow>
        <meshStandardMaterial color="#4e3429" roughness={0.86} />
      </mesh>
      <group ref={spinRef}>
        <mesh geometry={columnGeo} castShadow>
          <meshStandardMaterial color="#e0a92e" metalness={0.84} roughness={0.26} />
        </mesh>
        <mesh geometry={canopyGeo} position={[0, 3.05, 0]} castShadow>
          <meshStandardMaterial map={stripeTex} roughness={0.68} />
        </mesh>
        <mesh position={[0, 5.38, 0]}>
          <octahedronGeometry args={[0.28, 2]} />
          <meshBasicMaterial color={[2.5, 1.85, 0.55]} toneMapped={false} />
        </mesh>

        {rimBulbs.map((ang, i) => (
          <mesh key={i} position={[Math.cos(ang) * 3.08, 2.95, Math.sin(ang) * 3.08]}>
            <sphereGeometry args={[0.09, 10, 8]} />
            <meshBasicMaterial
              color={i % 2 === 0 ? [2.6, 1.85, 0.55] : [2.4, 0.45, 0.35]}
              toneMapped={false}
            />
          </mesh>
        ))}

        <group ref={horsesRef}>
          {horseAngles.map((ang, i) => (
            <group
              key={i}
              position={[Math.cos(ang) * 2.1, 1.25, Math.sin(ang) * 2.1]}
              rotation={[0, -ang, 0]}
            >
              <mesh geometry={poleGeo}>
                <meshStandardMaterial color="#fbbf24" metalness={0.85} roughness={0.22} />
              </mesh>
              <mesh geometry={steedGeo} castShadow>
                <meshStandardMaterial color={i % 2 === 0 ? '#f8f2e8' : '#b91c1c'} roughness={0.52} />
              </mesh>
            </group>
          ))}
        </group>
      </group>
      <pointLight position={[0, 2.4, 0]} color="#ffcb77" intensity={42} distance={16} decay={2} />
    </group>
  );
}

/** Grounded Market Stalls: deep stone/timber skirts, turned posts & curved striped fabric awnings */
function MarketStalls({
  stripeTex,
  gifts,
  elves,
}: {
  stripeTex: THREE.CanvasTexture;
  gifts: THREE.Group[];
  elves: THREE.Group | null;
}) {
  const lanternsRef = useRef<(THREE.PointLight | null)[]>([]);

  // Placed strictly on dry outer village plaza terrace (zero submerged stalls!)
  const stalls = useMemo(
    () => [
      { pos: [10.8, getFootprintBaseY(10.8, -0.8, 1.4) + 0.05, -0.8] as [number, number, number], rotY: -1.48 },
      { pos: [10.2, getFootprintBaseY(10.2, 3.6, 1.4) + 0.05, 3.6] as [number, number, number], rotY: -1.92 },
      { pos: [-9.8, getFootprintBaseY(-9.8, 5.2, 1.4) + 0.05, 5.2] as [number, number, number], rotY: 1.4 },
    ],
    []
  );

  const { counterGeo, postGeo, awningGeo } = useMemo(() => {
    // Deep grounded counter extending -1.2m down into terrain slope
    const cs = new THREE.Shape();
    cs.moveTo(-1.26, -1.2);
    cs.lineTo(1.26, -1.2);
    cs.lineTo(1.26, 1.05);
    cs.lineTo(-1.26, 1.05);
    cs.closePath();
    const counter = new THREE.ExtrudeGeometry(cs, {
      depth: 1.18,
      bevelEnabled: true,
      bevelThickness: 0.08,
      bevelSize: 0.06,
      bevelSegments: 3,
    });
    counter.translate(0, 0, -0.59);

    // Turned timber corner post via LatheGeometry
    const pPts = [
      new THREE.Vector2(0.11, -0.8),
      new THREE.Vector2(0.085, 0.0),
      new THREE.Vector2(0.072, 2.15),
      new THREE.Vector2(0.095, 2.28),
    ];
    const post = new THREE.LatheGeometry(pPts, 10);

    // Clean curved overhanging striped fabric awning (removed white egg blob!)
    const as = new THREE.Shape();
    as.moveTo(-0.85, 2.65);
    as.quadraticCurveTo(0.1, 2.52, 1.05, 1.98);
    as.lineTo(1.02, 1.86);
    as.quadraticCurveTo(0.08, 2.38, -0.85, 2.5);
    as.closePath();
    const awning = new THREE.ExtrudeGeometry(as, {
      depth: 2.76,
      bevelEnabled: true,
      bevelThickness: 0.05,
      bevelSize: 0.04,
      bevelSegments: 2,
    });
    awning.translate(0, 0, -1.38);
    awning.rotateY(Math.PI / 2);

    return { counterGeo: counter, postGeo: post, awningGeo: awning };
  }, []);

  useEffect(() => {
    return () => {
      counterGeo.dispose();
      postGeo.dispose();
      awningGeo.dispose();
    };
  }, [counterGeo, postGeo, awningGeo]);

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    lanternsRef.current.forEach((l, i) => {
      if (l) l.intensity = 18 + Math.sin(t * 7.2 + i * 2.1) * 3.2;
    });
  });

  return (
    <group name="MarketStalls">
      {stalls.map((s, idx) => (
        <group key={idx} position={s.pos} rotation={[0, s.rotY, 0]}>
          <mesh geometry={counterGeo} castShadow receiveShadow>
            <meshStandardMaterial color="#6e4429" roughness={0.86} />
          </mesh>
          {[-1.16, 1.16].map((px) => (
            <mesh key={px} geometry={postGeo} position={[px, 0.2, -0.45]}>
              <meshStandardMaterial color="#4a2c1a" roughness={0.86} />
            </mesh>
          ))}
          <mesh geometry={awningGeo} castShadow>
            <meshStandardMaterial map={stripeTex} roughness={0.76} />
          </mesh>
          <mesh position={[0, 2.15, 0.56]}>
            <sphereGeometry args={[0.14, 12, 10]} />
            <meshBasicMaterial color={[2.5, 1.65, 0.52]} toneMapped={false} />
          </mesh>
          <pointLight
            ref={(el) => {
              lanternsRef.current[idx] = el;
            }}
            position={[0, 1.8, 0.8]}
            color="#ffb35c"
            intensity={18}
            distance={9}
            decay={2}
          />
          {gifts[idx % gifts.length] && (
            <primitive object={gifts[idx % gifts.length].clone(true)} position={[-0.65, 1.12, 0.1]} scale={0.62} />
          )}
          {elves && (
            <primitive object={elves.clone(true)} position={[0.25, 0.08, -0.82]} scale={0.88} />
          )}
        </group>
      ))}
    </group>
  );
}

/** Giant decorated focal Christmas Tree */
function GiantChristmasTree({
  textures,
  windUniforms,
  starTopper,
  gifts,
}: {
  textures: ProceduralTextureSet;
  windUniforms: SharedWindUniforms;
  starTopper: THREE.Group | null;
  gifts: THREE.Group[];
}) {
  const treeGeos = useMemo(() => buildOrganicPineGeos(777), []);
  const pos = useMemo<[number, number, number]>(() => {
    const x = 0.0;
    const z = -12.8;
    return [x, terrainHeight(x, z) - 0.18, z];
  }, []);

  const trunkMat = useMemo(() => {
    const m = new THREE.MeshStandardMaterial({ color: '#3b2822', roughness: 0.92, flatShading: false });
    applyTrunkWindShader(m, windUniforms);
    return m;
  }, [windUniforms]);

  const foliageMat = useMemo(() => {
    const m = new THREE.MeshPhysicalMaterial({
      color: '#11423e',
      roughnessMap: textures.snowRoughnessMap,
      roughness: 1.0,
      clearcoat: 0,
      specularIntensity: 0.2,
      flatShading: false,
    });
    applyBoughSnowShader(m, windUniforms);
    return m;
  }, [textures, windUniforms]);

  const lightsRef = useRef<THREE.Group>(null);
  const starWrapRef = useRef<THREE.Group>(null);
  const lights = useMemo(() => {
    const arr: { pos: [number, number, number]; color: [number, number, number]; phase: number }[] = [];
    const palette: [number, number, number][] = [
      [2.6, 1.85, 0.55],
      [2.5, 0.42, 0.36],
      [0.75, 1.9, 2.5],
      [2.4, 2.1, 1.2],
    ];
    for (let i = 0; i < 42; i++) {
      const t = i / 41;
      const y = 1.6 + t * 7.8;
      const r = (1 - t * 0.78) * 3.15;
      const ang = t * Math.PI * 10.5;
      arr.push({
        pos: [Math.cos(ang) * r, y, Math.sin(ang) * r],
        color: palette[i % palette.length],
        phase: i * 0.42,
      });
    }
    return arr;
  }, []);

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    if (starWrapRef.current) {
      starWrapRef.current.rotation.y = t * 0.55;
      starWrapRef.current.scale.setScalar(1 + Math.sin(t * 2.4) * 0.06);
    }
    if (lightsRef.current) {
      lightsRef.current.children.forEach((child, i) => {
        const wave = 0.78 + Math.sin(t * 3.2 - lights[i].phase) * 0.34;
        child.scale.setScalar(wave);
      });
    }
  });

  useEffect(() => {
    return () => {
      treeGeos.dispose();
      trunkMat.dispose();
      foliageMat.dispose();
    };
  }, [treeGeos, trunkMat, foliageMat]);

  return (
    <group position={pos} name="GiantChristmasTree">
      <mesh geometry={treeGeos.trunkGeo} material={trunkMat} scale={2.15} castShadow receiveShadow />
      <mesh geometry={treeGeos.foliageGeo} material={foliageMat} scale={2.15} castShadow receiveShadow />

      <group ref={starWrapRef} position={[0, 10.55, 0]}>
        {starTopper ? (
          <primitive object={starTopper.clone(true)} scale={1.15} />
        ) : (
          <mesh>
            <octahedronGeometry args={[0.55, 0]} />
            <meshBasicMaterial color={[2.8, 2.1, 0.6]} toneMapped={false} />
          </mesh>
        )}
        <pointLight color="#ffd166" intensity={45} distance={18} decay={2} />
      </group>

      <group ref={lightsRef}>
        {lights.map((l, i) => (
          <mesh key={i} position={l.pos}>
            <sphereGeometry args={[0.13, 8, 8]} />
            <meshBasicMaterial color={l.color} toneMapped={false} />
          </mesh>
        ))}
      </group>

      {gifts.length > 0 &&
        [
          [-1.6, 1.4],
          [1.4, 1.6],
          [-0.5, 2.1],
          [2.0, 0.2],
          [-2.1, -0.4],
        ].map(([gx, gz], idx) => (
          <primitive
            key={idx}
            object={gifts[idx % gifts.length].clone(true)}
            position={[gx, 0.05, gz]}
            rotation={[0, idx * 1.1, 0]}
            scale={0.95}
          />
        ))}
    </group>
  );
}

/** Graceful animated ice skaters kicking up soft SDF sparkle/snow puffs along looping pond paths */
function IceSkaters({ reducedMotion }: { reducedMotion: boolean }) {
  const skatersRef = useRef<THREE.Group>(null);
  const sprayGeoRef = useRef<THREE.BufferGeometry>(null);
  const coatGeo = useMemo(() => {
    const pts = [
      new THREE.Vector2(0.001, 0.0),
      new THREE.Vector2(0.28, 0.04),
      new THREE.Vector2(0.22, 0.42),
      new THREE.Vector2(0.16, 0.78),
      new THREE.Vector2(0.001, 0.88),
    ];
    return new THREE.LatheGeometry(pts, 16);
  }, []);

  const skaters = useMemo(
    () => [
      { rx: 3.6, rz: 2.8, speed: 0.55, phase: 0.0, coat: '#b91c1c' },
      { rx: 4.5, rz: 3.4, speed: -0.42, phase: 1.9, coat: '#0284c7' },
      { rx: 2.4, rz: 2.1, speed: 0.68, phase: 3.6, coat: '#d97706' },
      { rx: 5.1, rz: 3.8, speed: 0.36, phase: 5.1, coat: '#0f766e' },
    ],
    []
  );

  const sprayCount = 48;
  const sprayData = useMemo(() => {
    const pos = new Float32Array(sprayCount * 3);
    const vel = new Float32Array(sprayCount * 3);
    const life = new Float32Array(sprayCount);
    for (let i = 0; i < sprayCount; i++) pos[i * 3 + 1] = -999;
    return { pos, vel, life, cursor: 0, frameAccum: 0 };
  }, []);

  const sprayUniforms = useMemo(
    () => ({
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 1.5) },
      uDefaultSize: { value: 0.32 },
      uUseVertexColor: { value: 0.0 },
      uTint: { value: new THREE.Color('#d8eeff') },
      uOpacity: { value: 0.62 },
    }),
    []
  );

  useEffect(() => () => coatGeo.dispose(), [coatGeo]);

  useFrame((state, rawDelta) => {
    if (!skatersRef.current || reducedMotion) return;
    const dt = Math.min(rawDelta, 0.05);
    const t = state.clock.elapsedTime;
    sprayData.frameAccum += dt;
    const emit = sprayData.frameAccum > 0.09;
    if (emit) sprayData.frameAccum = 0;

    skatersRef.current.children.forEach((child, idx) => {
      const s = skaters[idx];
      const ang = t * s.speed + s.phase;
      const x = -0.5 + Math.cos(ang) * s.rx;
      const z = -1.8 + Math.sin(ang) * s.rz;
      const nx = -0.5 + Math.cos(ang + 0.06 * Math.sign(s.speed)) * s.rx;
      const nz = -1.8 + Math.sin(ang + 0.06 * Math.sign(s.speed)) * s.rz;
      child.position.set(x, WATER_LEVEL + 0.04 + Math.abs(Math.sin(t * 4.2 + s.phase)) * 0.05, z);
      child.lookAt(nx, WATER_LEVEL + 0.04, nz);
      child.rotation.z = Math.sin(ang) * 0.14;

      if (emit) {
        const pi = sprayData.cursor % sprayCount;
        sprayData.cursor += 1;
        sprayData.pos[pi * 3] = x + (Math.random() - 0.5) * 0.18;
        sprayData.pos[pi * 3 + 1] = WATER_LEVEL + 0.1;
        sprayData.pos[pi * 3 + 2] = z + (Math.random() - 0.5) * 0.18;
        sprayData.vel[pi * 3] = (Math.random() - 0.5) * 0.45;
        sprayData.vel[pi * 3 + 1] = 0.55 + Math.random() * 0.4;
        sprayData.vel[pi * 3 + 2] = (Math.random() - 0.5) * 0.45;
        sprayData.life[pi] = 0.55 + Math.random() * 0.35;
      }
    });

    if (sprayGeoRef.current) {
      for (let i = 0; i < sprayCount; i++) {
        if (sprayData.life[i] > 0) {
          sprayData.life[i] -= dt;
          sprayData.pos[i * 3] += sprayData.vel[i * 3] * dt;
          sprayData.pos[i * 3 + 1] += sprayData.vel[i * 3 + 1] * dt;
          sprayData.pos[i * 3 + 2] += sprayData.vel[i * 3 + 2] * dt;
          sprayData.vel[i * 3 + 1] -= 1.2 * dt;
          if (sprayData.life[i] <= 0) sprayData.pos[i * 3 + 1] = -999;
        }
      }
      sprayGeoRef.current.attributes.position.needsUpdate = true;
    }
  });

  return (
    <group name="IceSkatersRoot">
      <group ref={skatersRef} name="IceSkaters">
        {skaters.map((s, i) => (
          <group key={i}>
            <mesh geometry={coatGeo} position={[0, 0.08, 0]} castShadow>
              <meshStandardMaterial color={s.coat} roughness={0.72} />
            </mesh>
            <mesh position={[0, 1.04, 0]} castShadow>
              <sphereGeometry args={[0.14, 12, 10]} />
              <meshStandardMaterial color="#f5d0b5" roughness={0.74} />
            </mesh>
            <mesh position={[0, 1.15, 0]}>
              <sphereGeometry args={[0.135, 10, 8]} />
              <meshStandardMaterial color="#eef4fa" roughness={0.94} />
            </mesh>
          </group>
        ))}
      </group>
      <points frustumCulled={false}>
        <bufferGeometry ref={sprayGeoRef}>
          <bufferAttribute attach="attributes-position" count={sprayCount} array={sprayData.pos} itemSize={3} />
        </bufferGeometry>
        <shaderMaterial
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          uniforms={sprayUniforms}
          vertexShader={SOFT_PARTICLE_VERT}
          fragmentShader={SOFT_PARTICLE_FRAG}
        />
      </points>
    </group>
  );
}

/** Cozy fire pits with soft-disc SDF glowing embers (ZERO square quads!) */
function FirePitsAndSmoke({ reducedMotion }: { reducedMotion: boolean }) {
  const embersGeoRef = useRef<THREE.BufferGeometry>(null);
  const smokeGeoRef = useRef<THREE.BufferGeometry>(null);
  const flamesRef = useRef<(THREE.Mesh | null)[]>([]);
  const fireLightsRef = useRef<(THREE.PointLight | null)[]>([]);
  const pits = useMemo<[number, number, number][]>(
    () => [
      [10.2, terrainHeight(10.2, 1.4), 1.4],
      [-10.2, terrainHeight(-10.2, 2.2), 2.2],
    ],
    []
  );

  // Billowing soft smoke rising from alpine cottage chimneys & dry plaza fire pits
  const smokeCount = 54;
  const smokeOrigins = useMemo<[number, number, number][]>(
    () => [
      [-10.2, terrainHeight(-10.8, 5.8) + 3.0, 5.4],
      [12.8, terrainHeight(12.4, -7.8) + 2.6, -7.4],
      [10.2, terrainHeight(10.2, 1.4) + 0.85, 1.4],
      [-10.2, terrainHeight(-10.2, 2.2) + 0.85, 2.2],
    ],
    []
  );
  const smokeData = useMemo(() => {
    const p = new Float32Array(smokeCount * 3);
    const sp = new Float32Array(smokeCount);
    for (let i = 0; i < smokeCount; i++) {
      const o = smokeOrigins[i % smokeOrigins.length];
      p[i * 3] = o[0] + (Math.random() - 0.5) * 0.35;
      p[i * 3 + 1] = o[1] + Math.random() * 4.5;
      p[i * 3 + 2] = o[2] + (Math.random() - 0.5) * 0.35;
      sp[i] = 0.55 + Math.random() * 0.65;
    }
    return { pos: p, speed: sp };
  }, [smokeOrigins]);

  const smokeUniforms = useMemo(
    () => ({
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 1.5) },
      uDefaultSize: { value: 1.45 },
      uUseVertexColor: { value: 0.0 },
      uTint: { value: new THREE.Color('#c9d9eb') },
      uOpacity: { value: 0.22 },
    }),
    []
  );

  const count = 90;
  const { pos, base, speed } = useMemo(() => {
    const p = new Float32Array(count * 3);
    const b = new Float32Array(count * 3);
    const sp = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const pit = pits[i % pits.length];
      b[i * 3] = pit[0] + (Math.random() - 0.5) * 0.45;
      b[i * 3 + 1] = pit[1] + 0.35;
      b[i * 3 + 2] = pit[2] + (Math.random() - 0.5) * 0.45;
      p[i * 3] = b[i * 3];
      p[i * 3 + 1] = b[i * 3 + 1] + Math.random() * 2.8;
      p[i * 3 + 2] = b[i * 3 + 2];
      sp[i] = 0.5 + Math.random() * 0.9;
    }
    return { pos: p, base: b, speed: sp };
  }, [pits]);

  const emberUniforms = useMemo(
    () => ({
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 1.5) },
      uDefaultSize: { value: 0.24 },
      uUseVertexColor: { value: 0.0 },
      uTint: { value: new THREE.Color('#ffb74d').multiplyScalar(1.8) },
      uOpacity: { value: 0.92 },
    }),
    []
  );

  useFrame((state, rawDelta) => {
    if (reducedMotion) return;
    const dt = Math.min(rawDelta, 0.05);
    const t = state.clock.elapsedTime;

    // Animate organic flickering flames & warm firelight
    flamesRef.current.forEach((mesh, idx) => {
      if (mesh) {
        const flick = 0.88 + Math.sin(t * 9.5 + idx * 2.4) * 0.14 + Math.cos(t * 14.2 + idx) * 0.08;
        mesh.scale.set(1 / Math.sqrt(flick), flick, 1 / Math.sqrt(flick));
      }
    });
    fireLightsRef.current.forEach((l, idx) => {
      if (l) {
        l.intensity = 24 + Math.sin(t * 8.4 + idx * 1.9) * 5.2 + Math.cos(t * 13.7 + idx) * 2.8;
      }
    });

    if (embersGeoRef.current) {
      for (let i = 0; i < count; i++) {
        pos[i * 3 + 1] += speed[i] * dt * 1.4;
        pos[i * 3] += Math.sin(t * 2.2 + i) * 0.008;
        if (pos[i * 3 + 1] > base[i * 3 + 1] + 3.2) {
          pos[i * 3] = base[i * 3];
          pos[i * 3 + 1] = base[i * 3 + 1];
          pos[i * 3 + 2] = base[i * 3 + 2];
        }
      }
      embersGeoRef.current.attributes.position.needsUpdate = true;
    }

    if (smokeGeoRef.current) {
      for (let i = 0; i < smokeCount; i++) {
        const o = smokeOrigins[i % smokeOrigins.length];
        smokeData.pos[i * 3 + 1] += smokeData.speed[i] * dt * 0.9;
        smokeData.pos[i * 3] += (0.28 + Math.sin(t * 0.8 + i) * 0.18) * dt;
        smokeData.pos[i * 3 + 2] += (0.18 + Math.cos(t * 0.7 + i) * 0.14) * dt;
        if (smokeData.pos[i * 3 + 1] > o[1] + 5.2) {
          smokeData.pos[i * 3] = o[0] + (Math.random() - 0.5) * 0.28;
          smokeData.pos[i * 3 + 1] = o[1];
          smokeData.pos[i * 3 + 2] = o[2] + (Math.random() - 0.5) * 0.28;
        }
      }
      smokeGeoRef.current.attributes.position.needsUpdate = true;
    }
  });

  return (
    <group name="FirePits">
      {pits.map((p, i) => (
        <group key={i} position={p}>
          <mesh position={[0, 0.16, 0]} receiveShadow>
            <torusGeometry args={[0.52, 0.16, 10, 20]} />
            <meshStandardMaterial color="#3c4654" roughness={0.94} />
          </mesh>
          <mesh
            ref={(el) => {
              flamesRef.current[i] = el;
            }}
            position={[0, 0.28, 0]}
          >
            <sphereGeometry args={[0.32, 12, 10]} />
            <meshBasicMaterial color={[2.8, 1.15, 0.25]} toneMapped={false} />
          </mesh>
          <pointLight
            ref={(el) => {
              fireLightsRef.current[i] = el;
            }}
            position={[0, 0.75, 0]}
            color="#ff9234"
            intensity={24}
            distance={10}
            decay={2}
          />
        </group>
      ))}
      <points frustumCulled={false}>
        <bufferGeometry ref={embersGeoRef}>
          <bufferAttribute attach="attributes-position" count={count} array={pos} itemSize={3} />
        </bufferGeometry>
        <shaderMaterial
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
          uniforms={emberUniforms}
          vertexShader={SOFT_PARTICLE_VERT}
          fragmentShader={SOFT_PARTICLE_FRAG}
        />
      </points>
      <points frustumCulled={false}>
        <bufferGeometry ref={smokeGeoRef}>
          <bufferAttribute attach="attributes-position" count={smokeCount} array={smokeData.pos} itemSize={3} />
        </bufferGeometry>
        <shaderMaterial
          transparent
          depthWrite={false}
          uniforms={smokeUniforms}
          vertexShader={SOFT_PARTICLE_VERT}
          fragmentShader={SOFT_PARTICLE_FRAG}
        />
      </points>
    </group>
  );
}

/** Walking villagers, carolers by church, and bouncing elves/snowmen/gingerbread crowd */
function AnimatedCrowd({
  assets,
  reducedMotion,
}: {
  assets: StreamedCarnivalAssets;
  reducedMotion: boolean;
}) {
  const walkersRef = useRef<THREE.Group>(null);
  const carolersRef = useRef<THREE.Group>(null);

  useFrame((state) => {
    if (reducedMotion) return;
    const t = state.clock.elapsedTime;
    if (walkersRef.current) {
      walkersRef.current.children.forEach((child, idx) => {
        // Wide dry plaza patrol ring strictly outside the frozen lake shore
        const ang = t * (0.16 + idx * 0.03) + idx * 2.1;
        const x = -0.5 + Math.cos(ang) * 10.6;
        const z = -1.8 + Math.sin(ang) * 9.8;
        const nx = -0.5 + Math.cos(ang + 0.08) * 10.6;
        const nz = -1.8 + Math.sin(ang + 0.08) * 9.8;
        child.position.set(x, terrainHeight(x, z) + Math.abs(Math.sin(t * 5.4 + idx)) * 0.14, z);
        child.lookAt(nx, terrainHeight(nx, nz), nz);
      });
    }
    if (carolersRef.current) {
      carolersRef.current.children.forEach((child, idx) => {
        child.rotation.z = Math.sin(t * 2.4 + idx * 0.8) * 0.08;
      });
    }
  });

  const churchDoor = useMemo(() => {
    const cx = -11.4;
    const cz = -2.2;
    return [
      [cx, terrainHeight(cx, cz), cz],
      [cx + 0.9, terrainHeight(cx + 0.9, cz - 0.8), cz - 0.8],
      [cx - 0.6, terrainHeight(cx - 0.6, cz + 0.9), cz + 0.9],
    ] as [number, number, number][];
  }, []);

  return (
    <group name="FestiveCrowd">
      <group ref={walkersRef}>
        {[0, 1, 2].map((i) => (
          <group key={i}>
            {assets.elf && <primitive object={assets.elf.clone(true)} scale={0.95} />}
          </group>
        ))}
      </group>

      <group ref={carolersRef}>
        {churchDoor.map((p, i) => (
          <group key={i} position={p} rotation={[0, 1.1, 0]}>
            {i === 0 && assets.snowman && <primitive object={assets.snowman.clone(true)} scale={0.92} />}
            {i === 1 && assets.gingerbread && <primitive object={assets.gingerbread.clone(true)} scale={0.95} />}
            {i === 2 && assets.elf && <primitive object={assets.elf.clone(true)} scale={0.92} />}
          </group>
        ))}
      </group>
    </group>
  );
}

export function ChristmasVillage({ textures, windUniforms, reducedMotion }: ChristmasVillageProps) {
  const [assets, setAssets] = useState<StreamedCarnivalAssets>({});
  const stripeTex = useMemo(() => createStripedAwningTexture(), []);

  useEffect(() => () => stripeTex.dispose(), [stripeTex]);

  useEffect(() => {
    let cancelled = false;
    const draco = new DRACOLoader();
    draco.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.7/');
    const loader = new GLTFLoader();
    loader.setDRACOLoader(draco);
    loader.setMeshoptDecoder(MeshoptDecoder);
    const texLoader = new THREE.TextureLoader();

    const streamProps = async () => {
      let atlas: THREE.Texture | null = null;
      try {
        atlas = await texLoader.loadAsync('/models/WBA_GradientAtlas_Christmas_v1.png');
        atlas.colorSpace = THREE.SRGBColorSpace;
        atlas.flipY = false;
      } catch {
        atlas = null;
      }

      const urls = [
        '/models/WBA_Character_Elf.glb',
        '/models/WBA_Character_Snowman.glb',
        '/models/WBA_Character_Gingerbread.glb',
        '/models/WBA_Prop_GiftBox_01.glb',
        '/models/WBA_Prop_GiftBox_02.glb',
        '/models/WBA_Prop_GiftBox_03.glb',
        '/models/WBA_Decoration_StarTopper.glb',
      ];

      const results = await Promise.allSettled(urls.map((u) => loader.loadAsync(u)));
      if (cancelled) {
        results.forEach((r) => {
          if (r.status === 'fulfilled') disposeGroup(r.value.scene);
        });
        atlas?.dispose();
        return;
      }

      const pick = (idx: number, height: number) => {
        const res = results[idx];
        return res.status === 'fulfilled' ? normalizeProp(res.value.scene, height, atlas) : undefined;
      };

      setAssets({
        elf: pick(0, 1.3),
        snowman: pick(1, 1.35),
        gingerbread: pick(2, 1.15),
        gift1: pick(3, 0.7),
        gift2: pick(4, 0.8),
        gift3: pick(5, 0.65),
        starTopper: pick(6, 1.25),
        atlas,
      });
    };

    void streamProps().finally(() => draco.dispose());
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (assets.elf) disposeGroup(assets.elf);
      if (assets.snowman) disposeGroup(assets.snowman);
      if (assets.gingerbread) disposeGroup(assets.gingerbread);
      if (assets.gift1) disposeGroup(assets.gift1);
      if (assets.gift2) disposeGroup(assets.gift2);
      if (assets.gift3) disposeGroup(assets.gift3);
      if (assets.starTopper) disposeGroup(assets.starTopper);
      assets.atlas?.dispose();
    };
  }, [assets]);

  const gifts = useMemo(
    () => [assets.gift1, assets.gift2, assets.gift3].filter((g): g is THREE.Group => Boolean(g)),
    [assets.gift1, assets.gift2, assets.gift3]
  );

  return (
    <group name="ChristmasVillageCarnival">
      <VillageChurch textures={textures} />
      <GlowingCarousel reducedMotion={reducedMotion} />
      <MarketStalls stripeTex={stripeTex} gifts={gifts} elves={assets.elf ?? null} />
      <GiantChristmasTree
        textures={textures}
        windUniforms={windUniforms}
        starTopper={assets.starTopper ?? null}
        gifts={gifts}
      />
      <IceSkaters reducedMotion={reducedMotion} />
      <FirePitsAndSmoke reducedMotion={reducedMotion} />
      <AnimatedCrowd assets={assets} reducedMotion={reducedMotion} />
    </group>
  );
}
