import * as THREE from 'three';

/**
 * Custom GLSL shaders:
 * 1. Sky dome with atmospheric Mie-scattered haloed lunar disc (NO sphere moon!),
 *    twinkling starfield, and 3 sweeping ray-modulated aurora curtains.
 * 2. Frozen lake with Beer-Lambert depth tint (icy teal -> deep midnight),
 *    animated GLSL normal ripples, Fresnel sky reflection & shoreline rim frost.
 * 3. Bough foliage snow accumulation shader (`normal.y > 0.45` masking).
 * 4. Snow micro-glitter PBR shader extension.
 * 5. Volumetric additive light shafts & glowing golden ribbon trail shader.
 * 6. Cinematic split-tone color grading & subtle vignette pass.
 */

export const SKY_AURORA_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const SKY_AURORA_FRAG = /* glsl */ `
  uniform float uTime;
  uniform vec3 uTopColor;
  uniform vec3 uMidColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uAuroraA;
  uniform vec3 uAuroraB;
  uniform vec3 uMoonDir;
  uniform vec3 uMoonColor;
  varying vec3 vDir;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p = rot * p * 2.04 + vec2(1.7, 9.2);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 dir = normalize(vDir);
    vec3 mDir = normalize(uMoonDir);
    float elev = clamp(dir.y, -0.2, 1.0);

    // Rich vertical arctic twilight gradient
    vec3 sky = mix(uHorizonColor, uMidColor, smoothstep(-0.02, 0.26, elev));
    sky = mix(sky, uTopColor, smoothstep(0.24, 0.88, elev));

    // Haloed lunar disc + atmospheric Mie scattering falloff (no sphere mesh!)
    float mu = dot(dir, mDir);
    float cosTheta = clamp(mu, 0.0, 1.0);
    // Henyey-Greenstein-inspired Mie forward scatter glow
    float g = 0.78;
    float mie = (1.0 - g * g) / (4.0 * 3.14159 * pow(max(0.04, 1.0 + g * g - 2.0 * g * cosTheta), 1.5));
    sky += uMoonColor * mie * 0.055;
    sky += uMoonColor * pow(cosTheta, 18.0) * 0.16;

    // Soft lunar corona ring + crisp glowing lunar disc with subtle maria shading
    float angDist = acos(clamp(mu, -1.0, 1.0));
    float moonRadius = 0.068;
    float discMask = 1.0 - smoothstep(moonRadius * 0.9, moonRadius * 1.04, angDist);
    float corona = exp(-pow((angDist - moonRadius) * 8.5, 2.0)) * 0.42;
    if (angDist < moonRadius * 1.1) {
      vec3 moonUp = normalize(vec3(0.0, 1.0, 0.0) - mDir * mDir.y);
      vec3 moonRight = normalize(cross(moonUp, mDir));
      vec2 mUv = vec2(dot(dir - mDir, moonRight), dot(dir - mDir, moonUp)) / moonRadius;
      float maria = fbm(mUv * 2.4 + vec2(3.1, 1.7));
      float limbDark = sqrt(max(0.0, 1.0 - dot(mUv, mUv)));
      vec3 moonSurf = uMoonColor * (0.9 + maria * 0.35) * (0.68 + 0.52 * limbDark) * 1.55;
      sky = mix(sky, moonSurf, discMask);
    }
    sky += uMoonColor * corona;

    // Subtle horizon atmospheric mist glow
    float horizonGlow = exp(-pow(abs(elev - 0.01) * 7.0, 2.0));
    sky += mix(uHorizonColor, uAuroraA, 0.22) * horizonGlow * 0.22;

    // 3 sweeping, semi-transparent GLSL aurora curtains with lively vertical ray modulation
    if (dir.y > 0.04) {
      vec2 proj = dir.xz / (dir.y + 0.26);
      float drift = uTime * 0.088;

      float w1 = fbm(proj * 0.78 + vec2(drift, -drift * 0.55));
      float c1 = smoothstep(0.42, 0.94, sin(proj.x * 1.35 + proj.y * 0.8 + w1 * 3.8 + uTime * 0.24) * 0.5 + 0.5);

      float w2 = fbm(proj * 1.25 - vec2(drift * 1.15, drift * 0.45));
      float c2 = smoothstep(0.48, 0.96, sin(proj.x * 1.9 - proj.y * 1.05 + w2 * 3.4 - uTime * 0.19) * 0.5 + 0.5);

      float w3 = fbm(proj * 1.75 + vec2(-drift * 0.9, drift * 0.95));
      float c3 = smoothstep(0.54, 0.98, sin(proj.x * 2.45 + proj.y * 1.35 + w3 * 3.0 + uTime * 0.28) * 0.5 + 0.5);

      float rayMod = 0.5 + 0.5 * fbm(vec2(proj.x * 8.5 + w1 * 2.2, dir.y * 2.6 - uTime * 0.26));
      float altFade = smoothstep(0.05, 0.2, dir.y) * smoothstep(0.84, 0.3, dir.y);
      float northFade = smoothstep(-0.62, 0.36, -dir.z + 0.12);

      vec3 col1 = mix(uAuroraA, uAuroraB, clamp(w1 * 1.1, 0.0, 1.0));
      vec3 col2 = mix(uAuroraB, vec3(0.42, 0.65, 1.0), clamp(dir.y * 1.4, 0.0, 1.0));
      vec3 col3 = mix(uAuroraA, vec3(0.55, 0.96, 0.82), clamp(w3, 0.0, 1.0));

      vec3 aurora = (col1 * c1 * 0.54 + col2 * c2 * 0.38 + col3 * c3 * 0.26) * rayMod * altFade * northFade;
      sky += aurora;
    }

    // Subtle procedural pinpoint stars across sky dome
    if (dir.y > 0.06) {
      vec2 suv = floor(dir.xz / (dir.y + 0.35) * 145.0);
      float sRand = hash(suv);
      if (sRand > 0.991) {
        float tw = 0.55 + 0.45 * sin(uTime * 1.9 + sRand * 420.0);
        vec3 sCol = mix(vec3(0.75, 0.87, 1.0), vec3(1.0, 0.93, 0.82), fract(sRand * 17.3));
        sky += sCol * tw * smoothstep(0.06, 0.24, dir.y) * 0.72 * (1.0 - discMask);
      }
    }

    gl_FragColor = vec4(sky, 1.0);
  }
`;

/** Recessed Frozen Lake shader: Beer-Lambert depth tint + animated GLSL ripples + Fresnel reflection */
export const FROZEN_LAKE_VERT = /* glsl */ `
  attribute float aDepth;
  attribute float aShoreRim;
  varying vec3 vWorldPos;
  varying float vDepth;
  varying float vShoreRim;
  void main() {
    vDepth = aDepth;
    vShoreRim = aShoreRim;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

export const FROZEN_LAKE_FRAG = /* glsl */ `
  uniform float uTime;
  uniform vec3 uShallowTeal;
  uniform vec3 uDeepMidnight;
  uniform vec3 uSkyReflect;
  uniform vec3 uAuroraReflect;
  uniform vec3 uMoonDir;
  uniform vec3 uMoonColor;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform sampler2D uFrostNoise;
  varying vec3 vWorldPos;
  varying float vDepth;
  varying float vShoreRim;

  float lakeRipple(vec2 p, float t) {
    float w1 = sin(p.x * 2.1 + p.y * 0.85 + t * 1.25);
    float w2 = sin(p.x * 3.2 - p.y * 2.3 - t * 0.95) * 0.52;
    float w3 = sin((p.x - p.y) * 5.0 + t * 1.45) * 0.26;
    return (w1 + w2 + w3) * 0.085;
  }

  void main() {
    vec2 p = vWorldPos.xz;
    float eps = 0.22;
    float h0 = lakeRipple(p, uTime);
    float hx = lakeRipple(p + vec2(eps, 0.0), uTime);
    float hz = lakeRipple(p + vec2(0.0, eps), uTime);
    vec3 rippleNormal = normalize(vec3((h0 - hx) * 1.9, 1.0, (h0 - hz) * 1.9));

    // Subtle fine crystalline ice frost shimmer (eliminates opaque grey paint-splatter blotches!)
    float frost1 = texture2D(uFrostNoise, p * 0.09).r;
    float frost2 = texture2D(uFrostNoise, p * 0.24 + vec2(0.37, 0.19)).r;
    float fineVeins = smoothstep(0.84, 0.96, 1.0 - abs(frost1 - frost2) * 3.8);

    vec3 viewDir = normalize(cameraPosition - vWorldPos);
    vec3 N = normalize(mix(rippleNormal, vec3(0.0, 1.0, 0.0), 0.32 + vShoreRim * 0.35));
    float fresnel = pow(1.0 - max(dot(viewDir, N), 0.0), 3.6);

    // Beer-Lambert exponential depth absorption: icy teal edges -> deep arctic midnight center
    vec3 extinction = vec3(0.88, 0.48, 0.36);
    vec3 transmit = exp(-max(0.0, vDepth) * extinction);
    vec3 waterCol = mix(uDeepMidnight, uShallowTeal, clamp(transmit.g * 0.88 + transmit.b * 0.24, 0.0, 1.0));

    // Fresnel sky & drifting aurora reflection
    float auroraShimmer = sin(p.x * 0.26 + uTime * 0.28 + frost1 * 2.4) * 0.5 + 0.5;
    vec3 refl = mix(uSkyReflect, uAuroraReflect, auroraShimmer * 0.52);
    vec3 col = mix(waterCol, refl, clamp(0.14 + fresnel * 0.72, 0.0, 0.9));

    // Delicate icy rim edge & hair-thin internal frost lines only (no blotches!)
    float rimFrost = smoothstep(0.68, 0.99, vShoreRim) * (0.55 + frost2 * 0.4);
    col = mix(col, vec3(0.76, 0.9, 1.0), clamp(fineVeins * 0.14 + rimFrost * 0.48, 0.0, 0.65));

    // Specular moonlight reflection streak across ripples
    vec3 halfVec = normalize(normalize(uMoonDir) + viewDir);
    float specTight = pow(max(dot(N, halfVec), 0.0), 160.0);
    float specWide = pow(max(dot(N, halfVec), 0.0), 22.0);
    col += uMoonColor * (specTight * 1.4 + specWide * 0.22);

    // Seamless exponential horizon fog
    float viewDist = length(cameraPosition - vWorldPos);
    float fogFactor = 1.0 - exp(-pow(viewDist * uFogDensity, 2.0));
    col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

    gl_FragColor = vec4(col, 0.96);
  }
`;

export interface SharedWindUniforms {
  uTime: { value: number };
  uWindDir: { value: THREE.Vector2 };
  uWindStrength: { value: number };
}

/**
 * Shared vertex wind sway for instanced pine trunks & boughs.
 * Anchors roots strictly at y <= 0, applies height-squared bend along uWindDir,
 * and offsets each instance smoothly using aPhase InstancedBufferAttribute.
 */
export function applyTrunkWindShader(
  material: THREE.MeshStandardMaterial,
  wind: SharedWindUniforms
): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = wind.uTime;
    shader.uniforms.uWindDir = wind.uWindDir;
    shader.uniforms.uWindStrength = wind.uWindStrength;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         attribute float aPhase;
         uniform float uWindTime;
         uniform vec2 uWindDir;
         uniform float uWindStrength;
         varying float vTrunkHeight;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vTrunkHeight = max(transformed.y, 0.0);
         float hAnchor = vTrunkHeight;
         float bend = hAnchor * hAnchor * 0.018;
         float gust = sin(uWindTime * 1.15 + aPhase) * 0.65 + sin(uWindTime * 2.35 + aPhase * 1.7 + hAnchor * 0.5) * 0.35;
         transformed.x += uWindDir.x * bend * gust * uWindStrength;
         transformed.z += uWindDir.y * bend * gust * uWindStrength;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         varying float vTrunkHeight;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         // Soft ambient-occlusion darkening where trunk meets snow terrain
         float baseAO = smoothstep(0.0, 1.05, vTrunkHeight);
         diffuseColor.rgb *= mix(0.42, 1.0, baseAO);`
      );
  };
  material.customProgramCacheKey = () => 'solstice-trunk-wind-ao-v2';
}

/** Foliage shader: locked-root wind sway + matte powdery snow crevices (cool slate shadow -> soft off-white) */
export function applyBoughSnowShader(
  material: THREE.MeshPhysicalMaterial,
  wind: SharedWindUniforms
): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = wind.uTime;
    shader.uniforms.uWindDir = wind.uWindDir;
    shader.uniforms.uWindStrength = wind.uWindStrength;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         attribute float aPhase;
         uniform float uWindTime;
         uniform vec2 uWindDir;
         uniform float uWindStrength;
         varying vec3 vBoughWorldNormal;
         varying vec3 vBoughWorldPos;
         varying float vBoughLocalY;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vBoughLocalY = transformed.y;
         float hAnchor = max(transformed.y, 0.0);
         float bend = hAnchor * hAnchor * 0.018;
         float gust = sin(uWindTime * 1.15 + aPhase) * 0.65 + sin(uWindTime * 2.35 + aPhase * 1.7 + hAnchor * 0.5) * 0.35;
         float tipFlutter = sin(uWindTime * 3.1 + aPhase * 2.4 + transformed.x * 1.8 + transformed.z * 1.6) * 0.028 * clamp(hAnchor * 0.4, 0.0, 1.0);
         transformed.x += (uWindDir.x * bend * gust + uWindDir.x * tipFlutter) * uWindStrength;
         transformed.z += (uWindDir.y * bend * gust + uWindDir.y * tipFlutter) * uWindStrength;
         transformed.y += tipFlutter * 0.35 * uWindStrength;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
         vec4 boughLocalPos = vec4(transformed, 1.0);
         vec3 boughLocalNormal = objectNormal;
         #ifdef USE_INSTANCING
           boughLocalPos = instanceMatrix * boughLocalPos;
           boughLocalNormal = mat3(instanceMatrix) * boughLocalNormal;
         #endif
         vec4 boughWp = modelMatrix * boughLocalPos;
         vBoughWorldPos = boughWp.xyz;
         vBoughWorldNormal = normalize(mat3(modelMatrix) * boughLocalNormal);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vBoughWorldNormal;
         varying vec3 vBoughWorldPos;
         varying float vBoughLocalY;
         float boughHash(vec3 p) {
           p = fract(p * 0.3183099 + 0.1);
           p *= 17.0;
           return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
         }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         // Clean stylized Pixar snow-capped foliage (smooth organic sine falloff, ZERO blocky dither!)
         float smoothDrift = sin(vBoughWorldPos.x * 1.45 + vBoughWorldPos.z * 1.15) * 0.09
                           + cos(vBoughWorldPos.x * 2.6 - vBoughWorldPos.z * 2.2) * 0.05;
         float snowMask = smoothstep(0.46, 0.72, vBoughWorldNormal.y + smoothDrift);

         // Cool slate/indigo shadow snow (#9fb6cf) -> creamy soft off-white highlight (#eef4fa)
         vec3 snowShadow = vec3(0.42, 0.54, 0.70);
         vec3 snowHighlight = vec3(0.86, 0.91, 0.96);
         float skyFacing = smoothstep(0.42, 0.96, vBoughWorldNormal.y);
         vec3 powderySnow = mix(snowShadow, snowHighlight, skyFacing);

         // Soft vertical ambient occlusion keeping deep spruce crevices rich underneath
         float verticalAO = mix(0.60, 1.0, smoothstep(0.55, 2.35, vBoughLocalY));
         diffuseColor.rgb = mix(diffuseColor.rgb * 0.85, powderySnow, snowMask * 0.9) * verticalAO;`
      );
  };
  material.customProgramCacheKey = () => 'solstice-bough-matte-snow-v3';
}

/** Fast Fresnel/rim ice crystal shader (replaces expensive per-mesh transmission pass!) */
export function applyCrystalFresnelShader(
  material: THREE.MeshPhysicalMaterial,
  rimColorHex: string
): void {
  const rimCol = new THREE.Color(rimColorHex);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uIceRimColor = { value: rimCol };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vIceWorldPos;
         varying vec3 vIceWorldNormal;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
         vec4 iceWp = modelMatrix * vec4(transformed, 1.0);
         vIceWorldPos = iceWp.xyz;
         vIceWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform vec3 uIceRimColor;
         varying vec3 vIceWorldPos;
         varying vec3 vIceWorldNormal;`
      )
      .replace(
        '#include <dithering_fragment>',
        `
         vec3 iceV = normalize(cameraPosition - vIceWorldPos);
         vec3 iceN = normalize(vIceWorldNormal);
    float fres = pow(1.0 - abs(dot(iceN, iceV)), 2.4);
    float internalGlow = smoothstep(-0.4, 0.9, iceN.y) * 0.16;
    gl_FragColor.rgb += uIceRimColor * (fres * 0.55 + internalGlow);
         #include <dithering_fragment>`
      );
  };
  material.customProgramCacheKey = () => `solstice-ice-fresnel-${rimColorHex}`;
}

/** Extends terrain MeshPhysicalMaterial with micro-facet diamond snow glints & wind spindrift sheen */
export function applySnowGlitterShader(
  material: THREE.MeshPhysicalMaterial,
  wind: SharedWindUniforms
): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSnowTime = wind.uTime;
    shader.uniforms.uWindDir = wind.uWindDir;
    shader.uniforms.uWindStrength = wind.uWindStrength;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vSnowWorldPos;
         varying vec3 vSnowWorldNormal;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
         vec4 snowWp = modelMatrix * vec4(transformed, 1.0);
         vSnowWorldPos = snowWp.xyz;
         vSnowWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform float uSnowTime;
         uniform vec2 uWindDir;
         uniform float uWindStrength;
         varying vec3 vSnowWorldPos;
         varying vec3 vSnowWorldNormal;

         float snowHash(vec3 p) {
           p = fract(p * 0.3183099 + 0.1);
           p *= 17.0;
           return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
         }`
      )
      .replace(
        '#include <dithering_fragment>',
        `
         vec3 snowV = normalize(cameraPosition - vSnowWorldPos);
         float upMask = smoothstep(0.38, 0.92, vSnowWorldNormal.y);
         float rim = pow(1.0 - max(dot(normalize(vSnowWorldNormal), snowV), 0.0), 3.0);
         gl_FragColor.rgb += vec3(0.11, 0.22, 0.36) * rim * (0.28 + upMask * 0.38);

         // Lively wind-swept spindrift shimmer drifting across ridges along uWindDir
         float driftCoord = dot(vSnowWorldPos.xz, uWindDir) * 0.22 - uSnowTime * (1.35 + uWindStrength * 0.85);
         float spindrift = pow(max(0.0, sin(driftCoord) * 0.5 + 0.5), 5.0) * 0.055 * upMask * uWindStrength;
         gl_FragColor.rgb += vec3(0.58, 0.76, 0.96) * spindrift;

         // Restrained matte snow crystal sparkle (never clips snow to white or blooms)
         vec3 cell = floor(vSnowWorldPos * 12.0);
         float rnd = snowHash(cell);
         if (rnd > 0.92) {
           vec3 facetDir = normalize(vec3(
             snowHash(cell + 1.3) - 0.5,
             0.75 + snowHash(cell + 2.7) * 0.35,
             snowHash(cell + 4.1) - 0.5
           ));
           float glint = pow(max(dot(facetDir, snowV), 0.0), 32.0);
           float twinkle = 0.5 + 0.5 * sin(uSnowTime * 2.0 + rnd * 60.0);
           float distFade = smoothstep(38.0, 6.0, length(cameraPosition - vSnowWorldPos));
           gl_FragColor.rgb += vec3(0.75, 0.84, 0.95) * glint * twinkle * upMask * distFade * 0.38;
         }
         #include <dithering_fragment>`
      );
  };
  material.customProgramCacheKey = () => 'solstice-snow-glitter-wind-v3';
}

/** Volumetric god-ray shaft shader with Fresnel edge fade & height attenuation */
export const VOLUMETRIC_SHAFT_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalWorld;
  varying vec3 vWorldPos;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vNormalWorld = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

export const VOLUMETRIC_SHAFT_FRAG = /* glsl */ `
  uniform float uTime;
  uniform vec3 uColor;
  uniform float uOpacity;
  varying vec2 vUv;
  varying vec3 vNormalWorld;
  varying vec3 vWorldPos;

  void main() {
    vec3 viewDir = normalize(cameraPosition - vWorldPos);
    float edgeFade = pow(abs(dot(normalize(vNormalWorld), viewDir)), 2.2);
    float axial = smoothstep(0.0, 0.32, vUv.y) * smoothstep(1.0, 0.08, vUv.y);
    float shimmer = 0.86 + 0.14 * sin(vUv.x * 16.0 + uTime * 0.5) * cos(vUv.y * 7.0 - uTime * 0.32);

    float alpha = edgeFade * axial * shimmer * uOpacity;
    gl_FragColor = vec4(uColor * alpha, alpha);
  }
`;

/** Volumetric golden ribbon trail shader arcing behind sleigh */
export const RIBBON_TRAIL_VERT = /* glsl */ `
  attribute float aProgress;
  varying float vProgress;
  varying vec2 vUv;
  void main() {
    vProgress = aProgress;
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const RIBBON_TRAIL_FRAG = /* glsl */ `
  uniform float uTime;
  uniform vec3 uGoldColor;
  uniform vec3 uCyanColor;
  varying float vProgress;
  varying vec2 vUv;

  void main() {
    float across = 1.0 - abs(vUv.y * 2.0 - 1.0);
    float core = pow(max(across, 0.0), 2.1);
    float fadeTail = pow(max(1.0 - vProgress, 0.0), 1.45);
    float pulse = 0.78 + 0.22 * sin(vProgress * 22.0 - uTime * 5.2);
    vec3 col = mix(uGoldColor, uCyanColor, smoothstep(0.28, 0.92, vProgress));
    float alpha = core * fadeTail * pulse * 0.88;
    gl_FragColor = vec4(col * (1.28 * pulse), alpha);
  }
`;

/** Radial soft-disc SDF particle shader (eliminates square quads across sparks, embers & stardust) */
export const SOFT_PARTICLE_VERT = /* glsl */ `
  attribute float aSize;
  attribute vec3 aColor;
  uniform float uPixelRatio;
  uniform float uDefaultSize;
  uniform float uUseVertexColor;
  varying vec3 vColor;
  void main() {
    vColor = uUseVertexColor > 0.5 ? aColor : vec3(1.0);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    float dist = max(1.0, -mv.z);
    float sz = aSize > 0.0 ? aSize : uDefaultSize;
    gl_PointSize = clamp(sz * uPixelRatio * (185.0 / dist), 2.0, 46.0);
    gl_Position = projectionMatrix * mv;
  }
`;

export const SOFT_PARTICLE_FRAG = /* glsl */ `
  uniform vec3 uTint;
  uniform float uOpacity;
  varying vec3 vColor;
  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;
    float core = smoothstep(0.5, 0.04, d);
    float halo = pow(max(0.0, 1.0 - d * 2.0), 2.2);
    vec3 col = vColor * uTint * (0.7 + halo * 0.9);
    gl_FragColor = vec4(col, core * uOpacity);
  }
`;

/** Split-tone cool-arctic / warm-highlight color grade + subtle vignette pass */
export const ColorGradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uShadowTint: { value: new THREE.Color('#0c2040') },
    uHighlightTint: { value: new THREE.Color('#ffe2b0') },
    uVignette: { value: 0.32 },
    uContrast: { value: 1.05 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec3 uShadowTint;
    uniform vec3 uHighlightTint;
    uniform float uVignette;
    uniform float uContrast;
    varying vec2 vUv;

    void main() {
      vec4 tex = texture2D(tDiffuse, vUv);
      vec3 col = max(tex.rgb, vec3(0.0));

      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      float shadowWeight = (1.0 - smoothstep(0.0, 0.42, lum)) * 0.14;
      float highWeight = smoothstep(0.55, 1.25, lum) * 0.10;
      col = mix(col, col + uShadowTint * 0.38, shadowWeight);
      col = mix(col, col * mix(vec3(1.0), uHighlightTint, 0.42), highWeight);

      col = pow(max(col, vec3(0.0)), vec3(uContrast));

      vec2 centered = (vUv - 0.5) * vec2(1.12, 1.0);
      float vig = smoothstep(0.46, 0.98, length(centered));
      col *= 1.0 - vig * uVignette;

      gl_FragColor = vec4(col, tex.a);
    }
  `,
};
