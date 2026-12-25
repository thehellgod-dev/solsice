import { Component, ErrorInfo, ReactNode, Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { Sparkles } from 'lucide-react';
import { AudioEngine } from './audio/AudioEngine';
import { FallbackScene } from './components/FallbackScene';
import { WishOverlay } from './components/WishOverlay';
import { WishData, parseWishFromUrl, syncWishToUrl } from './utils/wishState';

const LazyWinterScene = lazy(() =>
  import('./scene/WinterScene').then((m) => ({ default: m.WinterScene }))
);

interface ErrorBoundaryState {
  hasError: boolean;
}

class SceneErrorBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  ErrorBoundaryState
> {
  public state: ErrorBoundaryState = { hasError: false };

  public static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  public componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Gracefully switches to the 2D winter fallback without crashing UI
  }

  public render() {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

function detectWebGLSupport(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl =
      canvas.getContext('webgl2') ||
      canvas.getContext('webgl') ||
      canvas.getContext('experimental-webgl');
    return Boolean(gl);
  } catch {
    return false;
  }
}

function usePrefersReducedMotion(): boolean {
  const [prefers, setPrefers] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false
  );

  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setPrefers(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return prefers;
}

export default function App() {
  const [wish, setWish] = useState<WishData>(() => parseWishFromUrl());
  const [webglOk, setWebglOk] = useState<boolean>(() => detectWebGLSupport());
  const [sceneReady, setSceneReady] = useState(false);
  const [loadStatus, setLoadStatus] = useState('Sculpting terrain...');
  const [sparkTriggerKey, setSparkTriggerKey] = useState(0);
  const [toast, setToast] = useState<string | null>(null);

  const systemReduced = usePrefersReducedMotion();
  const [reducedOverride, setReducedOverride] = useState<boolean | null>(null);
  const reducedMotion = reducedOverride ?? systemReduced;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // Single decoupled AudioEngine instance cleanly disposed on unmount
  const audioEngine = useMemo(() => new AudioEngine(), []);

  useEffect(() => {
    // React 18 StrictMode mounts -> cleans up -> remounts reusing useMemo; revive cleanly!
    audioEngine.revive();

    const unlockFromCanvas = (e: PointerEvent) => {
      // NEVER steal the click from HUD buttons (avoids locked -> pointerdown unlock -> click mute race!)
      const target = e.target as HTMLElement | null;
      if (target && target.closest('.interactive, button, input, textarea, [role="dialog"]')) {
        return;
      }
      void audioEngine.unlock();
    };
    window.addEventListener('pointerdown', unlockFromCanvas, { once: true, passive: true });

    return () => {
      window.removeEventListener('pointerdown', unlockFromCanvas);
      audioEngine.dispose();
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, [audioEngine]);

  // Keep browser URL query synced with active wish state
  useEffect(() => {
    syncWishToUrl(wish);
  }, [wish]);

  // Register attached wish song so it autoplays when recipient opens link (immediately or on first tap)
  useEffect(() => {
    audioEngine.setDefaultAttachedSong(wish.songUrl);
  }, [audioEngine, wish.songUrl]);

  // Attempt polite autoplay for shared links with an attached song right on mount
  useEffect(() => {
    if (!wish.songUrl) return;
    void audioEngine.unlock();
  }, [audioEngine]);

  const showToast = (message: string) => {
    setToast(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2400);
  };

  const handleInteractSpark = () => {
    void audioEngine.unlock().then((ok) => {
      if (ok) audioEngine.playSparkBurst(0.95);
    });
  };

  const handleSleighHover = () => {
    audioEngine.playHoverChime();
  };

  const handleSantaFlyby = () => {
    if (audioEngine.isUnlocked() && !audioEngine.isMuted()) {
      audioEngine.playSantaHoHoHo();
      showToast('Ho! Ho! Ho! Santa flies overhead');
    }
  };

  const themeClass =
    wish.theme === 'hearth'
      ? 'theme-hearth'
      : wish.theme === 'solstice'
        ? 'theme-solstice'
        : '';

  const fallbackNode = (
    <FallbackScene
      theme={wish.theme}
      reducedMotion={reducedMotion}
      canvasRef={canvasRef}
    />
  );

  return (
    <MotionConfig reducedMotion={reducedMotion ? 'always' : 'user'}>
      <main className={`app-root ${themeClass}`}>
        {webglOk ? (
          <SceneErrorBoundary fallback={fallbackNode}>
            <Suspense fallback={null}>
              <LazyWinterScene
                theme={wish.theme}
                cameraPreset={wish.cam}
                reducedMotion={reducedMotion}
                sparkTriggerKey={sparkTriggerKey}
                canvasRef={canvasRef}
                onInteractSpark={handleInteractSpark}
                onSleighHover={handleSleighHover}
                onSantaFlyby={handleSantaFlyby}
                onWebGLContextLost={() => {
                  setWebglOk(false);
                  setSceneReady(true);
                }}
                onLoadStatus={setLoadStatus}
                onFirstFrame={() => setSceneReady(true)}
              />
            </Suspense>
          </SceneErrorBoundary>
        ) : (
          fallbackNode
        )}

        {/* Lightweight instant CSS/glass skeleton loader (eliminates localhost blackout) */}
        {webglOk && (
          <div
            className={`scene-skeleton ${sceneReady ? 'hidden' : ''}`}
            aria-hidden={sceneReady}
          >
            <div className="skeleton-aurora" />
            <div className="skeleton-status glass-panel">
              <span className="skeleton-spinner" aria-hidden="true" />
              <span>{loadStatus}</span>
            </div>
          </div>
        )}

        <WishOverlay
          wish={wish}
          onWishChange={setWish}
          audioEngine={audioEngine}
          canvasRef={canvasRef}
          reducedMotion={reducedMotion}
          onToggleReducedMotion={() => setReducedOverride((prev) => !(prev ?? systemReduced))}
          onTriggerSpark={() => setSparkTriggerKey((k) => k + 1)}
          onNotify={showToast}
          isFallback={!webglOk}
        />

        <AnimatePresence>
          {toast && (
            <motion.div
              className="toast-banner glass-panel-strong"
              initial={{ opacity: 0, y: -12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.2 }}
              role="status"
            >
              <Sparkles size={14} color="#fbbf24" />
              <span>{toast}</span>
            </motion.div>
          )}
        </AnimatePresence>
      </main>
    </MotionConfig>
  );
}
