# Solstice — Interactive 3D Christmas Wish

An interactive, single-page 3D winter greeting web app built with **React**, **TypeScript**, **Vite**, **Three.js** (`@react-three/fiber` + `@react-three/drei`), **Framer Motion**, and **Web Audio API**. Send and open personalized holiday wishes inside a lively animated winter village beneath sweeping aurora ribbons, a glowing sleigh flyby, and soft procedural holiday soundscapes.

---

## Features

- **Lively 3D Winter Village & Carnival**
  - **Santa's Sleigh & Reindeer Team:** Converted WillowBoxArt `.glb` sleigh, Santa, gift sack, and 5 galloping reindeer (`DRACOLoader` + `MeshoptDecoder` + `Box3` pivot normalization & shared atlas texture), flying along a closed `CatmullRomCurve3` sky path with volumetric golden ribbon trails and a shadow-casting bow lantern.
  - **Village Church & Carnival Plaza:** Grounded snow-covered church with stained-glass mosaic windows, swinging belfry bell, lamp-lit walkway, rotating striped **Holiday Carousel**, wooden market stalls, giant decorated Christmas tree with twinkling spiral lights & star topper, cozy fire pits with rising SDF embers, and billowing chimney smoke.
  - **Living Frozen Pond:** Recessed organic basin with animated GLSL normal ripples, Fresnel reflections, Beer-Lambert depth tint (`icy teal → deep midnight`), and gliding ice skaters kicking up soft snow-spray puffs.
- **Shaders, Lighting & Post-Processing**
  - Domain-warped fBM snow terrain (`148×148` desktop / `108×108` mobile) with matte powdery roughness maps (`0.90–0.98`) and radial contact-shadow AO.
  - Instanced organic drooping pine trees with root-locked vertex wind sway (`aPhase` per instance) and smooth snow-capped boughs.
  - Custom GLSL twilight sky dome with Mie-scattered lunar disc, twinkling stars, and 3 animated aurora curtains.
  - Soft-disc SDF particle systems (zero square quads) for 2-tier wind-drifted snow, fire embers, smoke, spark bursts, and skate spray.
  - `PCFSoftShadowMap`, swaying volumetric moonbeam/aurora light shafts, selective HDR `UnrealBloomPass` (`threshold: 1.28`), theme-synced split-tone `ColorGradeShader`, and `ACESFilmicToneMapping`.
- **Spatial & Procedural Audio**
  - Decoupled `AudioEngine` state machine (`locked` → `playing` → `muted` → `error`) with ambient wind/sledge bed, looping sleigh-bell jingles, warm pad chords, hover chimes, spark chords, and camera whoosh cues.
  - **Santa Flyby Voice:** Plays `public/audio/santa-hohoho.wav` (generated via Google AI Studio Gemini TTS) with a celebratory wave & sparkle burst whenever Santa sweeps overhead, falling back gracefully to a procedural laugh if the WAV is absent.
  - **Attach a Song:** Integrated CORS-friendly iTunes Search API inside the **Write a Wish** drawer to preview and attach 30-second Christmas song previews directly to a wish card (automatically ducks ambient sleigh bells while playing).
- **Sharing & Fallbacks**
  - Full URL query serialization (`?to=&from=&msg=&theme=&cam=&songUrl=&songTitle=&songArtist=`).
  - One-click **Copy Wish Link** and **Download Card** (offscreen 2D-canvas PNG greeting card snapshot).
  - Instant CSS/glass skeleton loader with lazy-loaded 3D bundle, `prefers-reduced-motion` support, DPR clamping (`1–1.5`), WebGL error boundary, and a 2D canvas winter fallback.

---

## Tech Stack

- **Frontend:** React 18, TypeScript, Vite 5
- **3D & Shaders:** Three.js (`0.169`), `@react-three/fiber`, `@react-three/drei`, custom GLSL shaders, `EffectComposer`
- **Motion & Icons:** Framer Motion, Lucide React
- **Audio:** Web Audio API procedural synth + optional Google AI Studio Gemini TTS (`gemini-2.5-flash-preview-tts`) + iTunes Search API previews

---

## Quick Start

```bash
npm install
npm run dev
```

Open `http://localhost:5173/` in your browser.

### Production Build

```bash
npm run build
npm run preview
```

### Generate Santa Voice Clip (Optional)

A generated clip is already bundled at `public/audio/santa-hohoho.wav`. To regenerate it with your own [Google AI Studio API key](https://aistudio.google.com/apikey):

```powershell
$env:GEMINI_API_KEY = "YOUR_API_KEY"
node scripts/generate-santa-voice.mjs
```

### Custom Sleigh GLB (Optional)

Drop a combined rigged sleigh model at `public/models/sleigh-rig.glb` or set `VITE_SLEIGH_GLB_URL` in `.env` — the loader automatically uses it via `GLTFLoader` + `DRACOLoader` + `MeshoptDecoder`.

---

## Project Structure

```text
├── public/
│   ├── audio/santa-hohoho.wav          # Google AI Studio Santa voice clip
│   └── models/                         # Converted WillowBoxArt GLBs + gradient atlas
├── scripts/
│   └── generate-santa-voice.mjs        # Gemini TTS WAV generator script
└── src/
    ├── audio/AudioEngine.ts            # State machine, synth bed, Santa voice, song ducking
    ├── components/
    │   ├── FallbackScene.tsx           # 2D canvas fallback when WebGL is unavailable
    │   └── WishOverlay.tsx             # Glass HUD, audio pill, composer & song picker
    ├── scene/
    │   ├── ChristmasVillage.tsx        # Church, carousel, stalls, giant tree, skaters, smoke
    │   ├── SleighRig.tsx               # GLB loader, normalization, flight curve & ribbon trail
    │   ├── WinterScene.tsx             # Terrain, lake, instanced pines, shafts, composer
    │   ├── procedural/
    │   │   ├── geometries.ts           # Sculpted procedural meshes (zero raw box/cone/cylinder)
    │   │   ├── noise.ts                # Seeded value/fBM/ridged noise & terrain/lake field
    │   │   └── textures.ts             # Offscreen PBR snow, wood & frost canvas maps
    │   └── shaders/arcticShaders.ts    # Sky/aurora, frozen lake, SDF particles, wind & grading
    ├── utils/
    │   ├── musicApi.ts                 # iTunes Christmas music preview client
    │   └── wishState.ts                # URL serialization & PNG card exporter
    ├── App.tsx                         # Error boundary, skeleton loader & app wiring
    └── index.css                       # Palette tokens, glassmorphism & responsive layout
```

---

## Debugging

- Append `?debugGeo=1` to the URL (or run `window.__runSolsticeGeoAudit()` in DevTools) to log a full mesh table verifying `geometry.type`, vertex counts, normals, and zero `ConeGeometry` / `CylinderGeometry` / `flatShading: true`.
- 3D asset source credit: WillowBoxArt Free Christmas Pack (converted to GLB in `public/models/`).
