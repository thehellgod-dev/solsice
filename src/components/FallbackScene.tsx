import { useEffect, useRef } from 'react';
import { THEME_PALETTES, ThemeId } from '../utils/wishState';

interface FallbackSceneProps {
  theme: ThemeId;
  reducedMotion: boolean;
  canvasRef?: React.MutableRefObject<HTMLCanvasElement | null>;
}

interface Flake {
  x: number;
  y: number;
  r: number;
  vy: number;
  vx: number;
  alpha: number;
  phase: number;
}

/** Graceful 2D Canvas + CSS fallback when WebGL context creation fails or is lost. */
export function FallbackScene({ theme, reducedMotion, canvasRef }: FallbackSceneProps) {
  const localRef = useRef<HTMLCanvasElement | null>(null);
  const activeRef = canvasRef ?? localRef;

  useEffect(() => {
    const canvas = activeRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const palette = THEME_PALETTES[theme];
    let raf = 0;
    let width = 0;
    let height = 0;
    let flakes: Flake[] = [];
    let stars: { x: number; y: number; r: number; p: number }[] = [];

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      flakes = Array.from({ length: 110 }, () => ({
        x: Math.random() * width,
        y: Math.random() * height,
        r: 1 + Math.random() * 2.8,
        vy: 18 + Math.random() * 44,
        vx: -10 + Math.random() * 24,
        alpha: 0.25 + Math.random() * 0.65,
        phase: Math.random() * Math.PI * 2,
      }));

      stars = Array.from({ length: 90 }, () => ({
        x: Math.random() * width,
        y: Math.random() * height * 0.65,
        r: 0.6 + Math.random() * 1.4,
        p: Math.random() * Math.PI * 2,
      }));
    };

    resize();
    window.addEventListener('resize', resize);

    let last = performance.now();
    let elapsed = 0;

    const render = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      if (!reducedMotion) elapsed += dt;

      // Sky gradient
      const grad = ctx.createLinearGradient(0, 0, 0, height);
      grad.addColorStop(0, palette.skyTop);
      grad.addColorStop(0.62, palette.skyHorizon);
      grad.addColorStop(1, palette.bg);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);

      // Subtle aurora band
      const auroraGrad = ctx.createLinearGradient(0, height * 0.14, width, height * 0.42);
      auroraGrad.addColorStop(0, 'rgba(0,0,0,0)');
      auroraGrad.addColorStop(0.38, `${palette.auroraA}26`);
      auroraGrad.addColorStop(0.64, `${palette.auroraB}22`);
      auroraGrad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = auroraGrad;
      ctx.beginPath();
      ctx.moveTo(0, height * 0.28);
      for (let x = 0; x <= width; x += 40) {
        const y = height * 0.22 + Math.sin(x * 0.004 + elapsed * 0.35) * 28;
        ctx.lineTo(x, y);
      }
      ctx.lineTo(width, height * 0.46);
      ctx.lineTo(0, height * 0.46);
      ctx.closePath();
      ctx.fill();

      // Twinkling stars
      for (const s of stars) {
        const twinkle = 0.45 + 0.55 * Math.sin(elapsed * 1.4 + s.p);
        ctx.fillStyle = `rgba(248, 250, 252, ${twinkle * 0.85})`;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Moon + halo
      const mx = width * 0.72;
      const my = height * 0.22;
      const halo = ctx.createRadialGradient(mx, my, 18, mx, my, 150);
      halo.addColorStop(0, `${palette.moonColor}66`);
      halo.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(mx, my, 150, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = palette.moonColor;
      ctx.beginPath();
      ctx.arc(mx, my, 42, 0, Math.PI * 2);
      ctx.fill();

      // Sleigh arc trail
      const progress = reducedMotion ? 0.58 : (elapsed * 0.08) % 1;
      const sx = width * (0.12 + progress * 0.76);
      const sy = height * (0.38 - Math.sin(progress * Math.PI) * 0.14);

      const trail = ctx.createLinearGradient(sx - 240, sy + 20, sx, sy);
      trail.addColorStop(0, 'rgba(251, 191, 36, 0)');
      trail.addColorStop(1, `${palette.accent}cc`);
      ctx.strokeStyle = trail;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(sx - 240, sy + 26);
      ctx.quadraticCurveTo(sx - 120, sy + 18, sx, sy);
      ctx.stroke();

      // Stylized sleigh dot
      ctx.fillStyle = palette.accent;
      ctx.beginPath();
      ctx.arc(sx, sy, 5, 0, Math.PI * 2);
      ctx.fill();

      // Snow ridge silhouettes
      ctx.fillStyle = '#0d223d';
      ctx.beginPath();
      ctx.moveTo(0, height);
      ctx.lineTo(0, height * 0.74);
      ctx.quadraticCurveTo(width * 0.28, height * 0.63, width * 0.58, height * 0.76);
      ctx.quadraticCurveTo(width * 0.82, height * 0.66, width, height * 0.75);
      ctx.lineTo(width, height);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#e2eef818';
      ctx.beginPath();
      ctx.moveTo(0, height);
      ctx.lineTo(0, height * 0.82);
      ctx.quadraticCurveTo(width * 0.35, height * 0.72, width * 0.68, height * 0.84);
      ctx.quadraticCurveTo(width * 0.88, height * 0.78, width, height * 0.85);
      ctx.lineTo(width, height);
      ctx.closePath();
      ctx.fill();

      // Falling snow
      for (const f of flakes) {
        if (!reducedMotion) {
          f.y += f.vy * dt;
          f.x += (f.vx + Math.sin(elapsed + f.phase) * 14) * dt;
          if (f.y > height + 8) {
            f.y = -8;
            f.x = Math.random() * width;
          }
          if (f.x < -8) f.x = width + 8;
          if (f.x > width + 8) f.x = -8;
        }
        ctx.fillStyle = `rgba(248, 250, 252, ${f.alpha})`;
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      }

      if (!reducedMotion) {
        raf = requestAnimationFrame(render);
      }
    };

    raf = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
    };
  }, [theme, reducedMotion, activeRef]);

  return (
    <div className="fallback-scene" aria-label="Winter night fallback scene">
      <canvas ref={activeRef} className="fallback-canvas" />
    </div>
  );
}
