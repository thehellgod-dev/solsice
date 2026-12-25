import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Check,
  Copy,
  Download,
  Music,
  Pause,
  PenLine,
  Play,
  Search,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { AudioEngine, AudioState } from '../audio/AudioEngine';
import {
  HolidayTrack,
  SONG_PRESET_QUERIES,
  searchChristmasSongs,
} from '../utils/musicApi';
import {
  CAMERA_PRESETS,
  CameraPresetId,
  THEME_PALETTES,
  ThemeId,
  WISH_STARTERS,
  WishData,
  buildWishUrl,
  copyTextToClipboard,
  exportGreetingCard,
} from '../utils/wishState';

type DrawerTab = 'write' | 'preview' | 'share';

export interface WishOverlayProps {
  wish: WishData;
  onWishChange: (next: WishData) => void;
  audioEngine: AudioEngine;
  canvasRef: React.MutableRefObject<HTMLCanvasElement | null>;
  reducedMotion: boolean;
  onToggleReducedMotion: () => void;
  onTriggerSpark: () => void;
  onNotify: (msg: string) => void;
  isFallback?: boolean;
}

const CAMERA_ORDER: CameraPresetId[] = ['vantage', 'ridge', 'skyward', 'follow'];
const THEME_ORDER: ThemeId[] = ['aurora', 'hearth', 'solstice'];

function MiniWaveform({ audioEngine, active }: { audioEngine: AudioEngine; active: boolean }) {
  const [levels, setLevels] = useState<number[]>([0.2, 0.35, 0.25, 0.4, 0.2]);

  useEffect(() => {
    let raf = 0;
    let last = 0;
    const tick = (now: number) => {
      if (now - last > 65) {
        last = now;
        setLevels(audioEngine.getLevels(5));
      }
      raf = requestAnimationFrame(tick);
    };
    if (active) {
      raf = requestAnimationFrame(tick);
    } else {
      setLevels([0.16, 0.16, 0.16, 0.16, 0.16]);
    }
    return () => cancelAnimationFrame(raf);
  }, [audioEngine, active]);

  return (
    <span
      aria-hidden="true"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '2.5px',
        height: '14px',
      }}
    >
      {levels.map((lv, i) => (
        <span
          key={i}
          style={{
            width: '2.5px',
            height: `${Math.round(4 + lv * 10)}px`,
            borderRadius: '999px',
            backgroundColor: active ? 'var(--hearth-gold)' : 'var(--text-muted)',
            transition: 'height 80ms linear',
          }}
        />
      ))}
    </span>
  );
}

export function WishOverlay({
  wish,
  onWishChange,
  audioEngine,
  canvasRef,
  reducedMotion,
  onToggleReducedMotion,
  onTriggerSpark,
  onNotify,
  isFallback = false,
}: WishOverlayProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<DrawerTab>('write');
  const [copied, setCopied] = useState(false);

  const [audioState, setAudioState] = useState<AudioState>(() => audioEngine.getState());
  const [volume, setVolume] = useState(audioEngine.getVolume());
  const [audioMenuOpen, setAudioMenuOpen] = useState(false);
  const [customTrackName, setCustomTrackName] = useState<string | null>(null);
  const audioWrapRef = useRef<HTMLDivElement>(null);

  // Attached song & iTunes Search API state
  const [songQuery, setSongQuery] = useState('christmas carol');
  const [songResults, setSongResults] = useState<HolidayTrack[]>([]);
  const [songLoading, setSongLoading] = useState(false);
  const [playingSongUrl, setPlayingSongUrl] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    audioEngine.setSongStateListener((playing, url) => {
      setPlayingSongUrl(playing ? url : null);
    });
    audioEngine.setStateListener((nextState, errMsg) => {
      setAudioState(nextState);
      if (nextState === 'error' && errMsg) {
        onNotify(`Audio error: ${errMsg}`);
      }
    });
  }, [audioEngine, onNotify]);

  // Close settings popover cleanly on outside click or Escape key
  useEffect(() => {
    if (!audioMenuOpen) return;
    const onOutside = (e: PointerEvent) => {
      if (audioWrapRef.current && !audioWrapRef.current.contains(e.target as Node)) {
        setAudioMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAudioMenuOpen(false);
    };
    window.addEventListener('pointerdown', onOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [audioMenuOpen]);

  const handleSearchSongs = async (q: string) => {
    setSongQuery(q);
    setSongLoading(true);
    const results = await searchChristmasSongs(q);
    setSongResults(results);
    setSongLoading(false);
  };

  useEffect(() => {
    if (drawerOpen && activeTab === 'write' && songResults.length === 0 && !songLoading) {
      void handleSearchSongs('christmas carol');
    }
  }, [drawerOpen, activeTab]);

  const handleToggleAudio = async () => {
    const nextState = await audioEngine.toggleMute();
    setAudioState(nextState);
    if (import.meta.env.DEV) {
      console.info(`[Solstice Audio] toggle -> ${nextState}`);
    }
    if (nextState === 'playing') {
      audioEngine.playHoverChime();
      onNotify('Sound enabled');
    } else if (nextState === 'muted') {
      onNotify('Sound muted');
    } else if (nextState === 'error') {
      onNotify(audioEngine.getLastError() || 'Audio unavailable');
    }
  };

  const handleVolumeChange = (val: number) => {
    setVolume(val);
    audioEngine.setVolume(val);
    if (val > 0 && audioState === 'muted') {
      audioEngine.setMuted(false);
    }
  };

  const handleUploadTrack = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    audioEngine.loadCustomTrack(file);
    setCustomTrackName(file.name);
    onNotify('Loaded custom soundtrack');
  };

  const handleCameraPreset = (presetId: CameraPresetId) => {
    if (presetId === wish.cam) return;
    audioEngine.unlock();
    audioEngine.playWhoosh();
    onWishChange({ ...wish, cam: presetId });
  };

  const handleThemeChange = (themeId: ThemeId) => {
    if (themeId === wish.theme) return;
    audioEngine.unlock();
    audioEngine.playHoverChime();
    onWishChange({ ...wish, theme: themeId });
  };

  const handleCopyLink = async () => {
    audioEngine.unlock();
    audioEngine.playSleighBells();
    onTriggerSpark();
    const url = buildWishUrl(wish);
    const ok = await copyTextToClipboard(url);
    if (ok) {
      setCopied(true);
      onNotify('Wish link copied');
      window.setTimeout(() => setCopied(false), 2200);
    } else {
      onNotify('Could not copy automatically');
    }
  };

  const handleDownloadCard = () => {
    audioEngine.unlock();
    audioEngine.playSparkBurst(1);
    onTriggerSpark();
    const ok = exportGreetingCard(canvasRef.current, wish);
    if (ok) {
      onNotify('Saved holiday card image');
    } else {
      onNotify('Unable to export snapshot');
    }
  };

  const shareUrl = buildWishUrl(wish);
  const soundActive = audioState === 'playing';

  const revealEase = [0.22, 1, 0.36, 1] as const;

  return (
    <div className="overlay-layer">
      {/* Top Bar */}
      <header className="top-bar">
        <div className="brand-cluster">
          <div className="brand-mark glass-panel interactive">
            <span className="brand-dot" aria-hidden="true" />
            <span className="brand-title">Solstice</span>
            {isFallback && (
              <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>2D Mode</span>
            )}
          </div>

          <div className="theme-pills glass-panel interactive" aria-label="Color mood">
            {THEME_ORDER.map((tid) => (
              <button
                key={tid}
                type="button"
                className={`theme-swatch ${wish.theme === tid ? 'active' : ''}`}
                style={{ background: THEME_PALETTES[tid].swatch }}
                title={`${THEME_PALETTES[tid].label} palette`}
                aria-label={`Switch to ${THEME_PALETTES[tid].label} palette`}
                onClick={() => handleThemeChange(tid)}
                onMouseEnter={() => audioEngine.playHoverChime()}
              />
            ))}
          </div>
        </div>

        {/* Audio Pill & Popover */}
        <div ref={audioWrapRef} className="audio-wrapper interactive">
          <button
            type="button"
            className="audio-pill glass-panel"
            onClick={() => void handleToggleAudio()}
            aria-pressed={soundActive}
            aria-label={
              audioState === 'playing'
                ? 'Mute audio'
                : audioState === 'error'
                  ? 'Retry audio playback'
                  : 'Enable sound'
            }
          >
            {soundActive ? <Volume2 size={15} /> : <VolumeX size={15} />}
            <MiniWaveform audioEngine={audioEngine} active={soundActive} />
            <span className="audio-label">
              {audioState === 'locked'
                ? 'Enable sound'
                : audioState === 'playing'
                  ? 'Sound on'
                  : audioState === 'muted'
                    ? 'Muted'
                    : 'Audio error'}
            </span>
          </button>

          <button
            type="button"
            className="btn-secondary btn-icon"
            style={{ width: 34, height: 34 }}
            aria-label="Audio and motion settings"
            aria-expanded={audioMenuOpen}
            onClick={() => {
              setAudioMenuOpen((o) => {
                const next = !o;
                if (import.meta.env.DEV) {
                  console.info(`[Solstice HUD] settings popover -> ${next ? 'open' : 'closed'}`);
                }
                return next;
              });
            }}
          >
            <SlidersHorizontal size={14} />
          </button>

          <AnimatePresence>
            {audioMenuOpen && (
              <motion.div
                className="audio-popover glass-panel-strong"
                initial={{ opacity: 0, y: -8, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -6, scale: 0.97 }}
                transition={{ duration: 0.2, ease: revealEase }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span className="field-label">Master volume</span>
                  <span className="field-count">{Math.round(volume * 100)}%</span>
                </div>
                <input
                  type="range"
                  className="studio-slider"
                  min={0}
                  max={1}
                  step={0.01}
                  value={volume}
                  aria-label="Master volume"
                  onChange={(e) => handleVolumeChange(parseFloat(e.target.value))}
                />

                <div style={{ borderTop: '1px solid rgba(248,250,252,0.1)', paddingTop: 10 }}>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="audio/*"
                    style={{ display: 'none' }}
                    onChange={handleUploadTrack}
                  />
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ width: '100%', padding: '7px 12px', fontSize: '0.78rem' }}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Upload size={13} />
                    {customTrackName ? 'Replace soundtrack' : 'Use custom audio'}
                  </button>
                  {customTrackName && (
                    <button
                      type="button"
                      className="preset-btn"
                      style={{ width: '100%', marginTop: 4, fontSize: '0.72rem' }}
                      onClick={() => {
                        audioEngine.clearCustomTrack();
                        setCustomTrackName(null);
                        onNotify('Switched to ambient synth');
                      }}
                    >
                      Return to synth bed
                    </button>
                  )}
                </div>

                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    fontSize: '0.78rem',
                    color: 'var(--text-secondary)',
                    borderTop: '1px solid rgba(248,250,252,0.1)',
                    paddingTop: 10,
                    cursor: 'pointer',
                  }}
                >
                  <span>Reduced motion</span>
                  <input
                    type="checkbox"
                    checked={reducedMotion}
                    onChange={onToggleReducedMotion}
                    style={{ accentColor: 'var(--hearth-gold)' }}
                  />
                </label>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </header>

      {/* Bottom Composition: Left Wish Card + Right Controls */}
      <footer className="bottom-row">
        <motion.article
          className="wish-card glass-panel interactive"
          initial={reducedMotion ? false : { opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.72, delay: 0.35, ease: revealEase }}
          aria-live="polite"
        >
          <div style={{ overflow: 'hidden' }}>
            <motion.h1
              className="wish-recipient"
              key={wish.to}
              initial={reducedMotion ? false : { y: '100%', opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              transition={{ duration: 0.6, delay: 0.45, ease: revealEase }}
            >
              For {wish.to}
            </motion.h1>
          </div>
          <div style={{ overflow: 'hidden' }}>
            <motion.p
              className="wish-message"
              key={wish.msg}
              initial={reducedMotion ? false : { y: '14%', opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              transition={{ duration: 0.55, delay: 0.56, ease: revealEase }}
            >
              {wish.msg}
            </motion.p>
          </div>
          <div className="wish-footer">
            <span className="wish-sender">From {wish.from}</span>
            {wish.songUrl ? (
              <button
                type="button"
                className="btn-secondary"
                style={{ padding: '4px 10px', fontSize: '0.73rem', gap: 6 }}
                onClick={() => {
                  void audioEngine.toggleAttachedSong(wish.songUrl!);
                }}
              >
                {playingSongUrl === wish.songUrl ? <Pause size={12} /> : <Play size={12} />}
                <span style={{ maxWidth: 130, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {wish.songTitle || 'Play Song'}
                </span>
              </button>
            ) : (
              <span className="wish-hint">Tap sky for sparks</span>
            )}
          </div>
        </motion.article>

        <div className="controls-stack interactive">
          {!isFallback && (
            <nav className="preset-strip glass-panel" aria-label="Camera views">
              {CAMERA_ORDER.map((id) => (
                <button
                  key={id}
                  type="button"
                  className={`preset-btn ${wish.cam === id ? 'active' : ''}`}
                  onClick={() => handleCameraPreset(id)}
                  onMouseEnter={() => audioEngine.playHoverChime()}
                >
                  {CAMERA_PRESETS[id].label}
                </button>
              ))}
            </nav>
          )}

          <div className="cta-row">
            <button
              type="button"
              className="btn-secondary btn-icon"
              title="Copy wish link"
              aria-label="Copy wish link"
              onClick={() => void handleCopyLink()}
              onMouseEnter={() => audioEngine.playHoverChime()}
            >
              {copied ? <Check size={16} color="#fbbf24" /> : <Share2 size={16} />}
            </button>

            <button
              type="button"
              className="btn-secondary btn-icon"
              title="Download greeting card"
              aria-label="Download greeting card"
              onClick={handleDownloadCard}
              onMouseEnter={() => audioEngine.playHoverChime()}
            >
              <Download size={16} />
            </button>

            <button
              type="button"
              className="btn-primary"
              onClick={() => {
                audioEngine.unlock();
                audioEngine.playHoverChime();
                setDrawerOpen(true);
              }}
              onMouseEnter={() => audioEngine.playHoverChime()}
            >
              <PenLine size={15} />
              Write a Wish
            </button>
          </div>
        </div>
      </footer>

      {/* Floating Glassmorphism Wish Composer Drawer */}
      <AnimatePresence>
        {drawerOpen && (
          <motion.aside
            className="drawer-shell glass-panel-strong"
            role="dialog"
            aria-modal="false"
            aria-label="Wish composer"
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, x: 36, scale: 0.98 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, x: 36, scale: 0.98 }}
            transition={{ duration: 0.28, ease: revealEase }}
          >
            <div className="drawer-header">
              <h2 className="drawer-title">Compose a Wish</h2>
              <button
                type="button"
                className="btn-secondary btn-icon"
                style={{ width: 32, height: 32 }}
                aria-label="Close composer"
                onClick={() => setDrawerOpen(false)}
              >
                <X size={15} />
              </button>
            </div>

            <div className="drawer-tabs" role="tablist">
              {(
                [
                  { id: 'write', label: 'Write a Wish' },
                  { id: 'preview', label: 'Preview' },
                  { id: 'share', label: 'Share Link' },
                ] as { id: DrawerTab; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  role="tab"
                  aria-selected={activeTab === tab.id}
                  type="button"
                  className={`drawer-tab ${activeTab === tab.id ? 'active' : ''}`}
                  onClick={() => {
                    audioEngine.playHoverChime();
                    setActiveTab(tab.id);
                  }}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="drawer-body drawer-scroll">
              {activeTab === 'write' && (
                <>
                  <div className="field-group">
                    <div className="field-label-row">
                      <label htmlFor="wish-to" className="field-label">Recipient</label>
                      <span className="field-count">{wish.to.length}/42</span>
                    </div>
                    <input
                      id="wish-to"
                      type="text"
                      maxLength={42}
                      className="field-input"
                      placeholder="Who is this wish for?"
                      value={wish.to}
                      onChange={(e) => onWishChange({ ...wish, to: e.target.value })}
                    />
                  </div>

                  <div className="field-group">
                    <div className="field-label-row">
                      <label htmlFor="wish-from" className="field-label">From</label>
                      <span className="field-count">{wish.from.length}/42</span>
                    </div>
                    <input
                      id="wish-from"
                      type="text"
                      maxLength={42}
                      className="field-input"
                      placeholder="Your name"
                      value={wish.from}
                      onChange={(e) => onWishChange({ ...wish, from: e.target.value })}
                    />
                  </div>

                  <div className="field-group">
                    <div className="field-label-row">
                      <label htmlFor="wish-msg" className="field-label">Message</label>
                      <span className="field-count">{wish.msg.length}/190</span>
                    </div>
                    <textarea
                      id="wish-msg"
                      maxLength={190}
                      className="field-textarea"
                      placeholder="Write a warm holiday wish..."
                      value={wish.msg}
                      onChange={(e) => onWishChange({ ...wish, msg: e.target.value })}
                    />
                    <div className="starter-chips">
                      {WISH_STARTERS.map((starter, idx) => (
                        <button
                          key={idx}
                          type="button"
                          className="starter-chip"
                          onClick={() => {
                            audioEngine.playHoverChime();
                            onWishChange({ ...wish, msg: starter });
                          }}
                        >
                          Note {idx + 1}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="field-group">
                    <span className="field-label">Scene palette</span>
                    <div className="theme-grid">
                      {THEME_ORDER.map((tid) => (
                        <button
                          key={tid}
                          type="button"
                          className={`theme-card ${wish.theme === tid ? 'active' : ''}`}
                          onClick={() => handleThemeChange(tid)}
                        >
                          <span
                            className="theme-preview-bar"
                            style={{ background: THEME_PALETTES[tid].swatch }}
                          />
                          <span className="theme-card-name">{THEME_PALETTES[tid].label}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Attach a Song (Public iTunes Preview API) */}
                  <div className="field-group">
                    <div className="field-label-row">
                      <span className="field-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <Music size={13} />
                        Attach a Song
                      </span>
                      {wish.songUrl && (
                        <button
                          type="button"
                          className="preset-btn"
                          style={{ padding: '2px 8px', fontSize: '0.72rem' }}
                          onClick={() => {
                            if (playingSongUrl === wish.songUrl) audioEngine.stopAttachedSong();
                            onWishChange({ ...wish, songUrl: undefined, songTitle: undefined, songArtist: undefined });
                          }}
                        >
                          Remove
                        </button>
                      )}
                    </div>

                    {wish.songUrl && (
                      <div className="share-box" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <div style={{ overflow: 'hidden' }}>
                          <div style={{ color: 'var(--frosted-snow)', fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {wish.songTitle}
                          </div>
                          {wish.songArtist && (
                            <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>{wish.songArtist}</div>
                          )}
                        </div>
                        <button
                          type="button"
                          className="btn-secondary btn-icon"
                          style={{ width: 28, height: 28, flexShrink: 0 }}
                          aria-label={playingSongUrl === wish.songUrl ? 'Pause attached song' : 'Play attached song'}
                          onClick={() => void audioEngine.toggleAttachedSong(wish.songUrl!)}
                        >
                          {playingSongUrl === wish.songUrl ? <Pause size={12} /> : <Play size={12} />}
                        </button>
                      </div>
                    )}

                    <div style={{ display: 'flex', gap: 6 }}>
                      <input
                        type="text"
                        className="field-input"
                        style={{ padding: '7px 10px', fontSize: '0.8rem' }}
                        placeholder="Search Christmas songs..."
                        value={songQuery}
                        onChange={(e) => setSongQuery(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void handleSearchSongs(songQuery);
                        }}
                      />
                      <button
                        type="button"
                        className="btn-secondary btn-icon"
                        style={{ width: 34, height: 34, flexShrink: 0 }}
                        aria-label="Search songs"
                        onClick={() => void handleSearchSongs(songQuery)}
                      >
                        <Search size={14} />
                      </button>
                    </div>

                    <div className="starter-chips">
                      {SONG_PRESET_QUERIES.map((p) => (
                        <button
                          key={p.label}
                          type="button"
                          className="starter-chip"
                          onClick={() => void handleSearchSongs(p.query)}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 150, overflowY: 'auto' }}>
                      {songLoading && (
                        <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>Searching previews...</span>
                      )}
                      {!songLoading && songResults.length === 0 && (
                        <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                          No previews found (check connection or try another term).
                        </span>
                      )}
                      {!songLoading &&
                        songResults.slice(0, 6).map((tr) => {
                          const selected = wish.songUrl === tr.previewUrl;
                          const isPlaying = playingSongUrl === tr.previewUrl;
                          return (
                            <div
                              key={tr.id}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 8,
                                padding: '6px 8px',
                                borderRadius: 10,
                                background: selected ? 'rgba(251, 191, 36, 0.14)' : 'rgba(248, 250, 252, 0.04)',
                                border: selected ? '1px solid rgba(251, 191, 36, 0.45)' : '1px solid rgba(248, 250, 252, 0.08)',
                              }}
                            >
                              <button
                                type="button"
                                className="btn-secondary btn-icon"
                                style={{ width: 26, height: 26, flexShrink: 0 }}
                                aria-label={isPlaying ? `Pause ${tr.title}` : `Preview ${tr.title}`}
                                onClick={() => void audioEngine.toggleAttachedSong(tr.previewUrl)}
                              >
                                {isPlaying ? <Pause size={11} /> : <Play size={11} />}
                              </button>
                              <div style={{ flex: 1, minWidth: 0 }}>
                                <div style={{ fontSize: '0.76rem', color: 'var(--frosted-snow)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                  {tr.title}
                                </div>
                                <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                  {tr.artist}
                                </div>
                              </div>
                              <button
                                type="button"
                                className="starter-chip"
                                style={{ flexShrink: 0 }}
                                onClick={() => {
                                  audioEngine.playHoverChime();
                                  onWishChange({
                                    ...wish,
                                    songUrl: tr.previewUrl,
                                    songTitle: tr.title,
                                    songArtist: tr.artist,
                                  });
                                }}
                              >
                                {selected ? 'Added' : 'Attach'}
                              </button>
                            </div>
                          );
                        })}
                    </div>
                  </div>
                </>
              )}

              {activeTab === 'preview' && (
                <>
                  <div className="preview-card">
                    <h3 className="wish-recipient" style={{ fontSize: '1.9rem', marginBottom: 4 }}>
                      For {wish.to || 'Friend'}
                    </h3>
                    <p className="wish-message" style={{ marginBottom: 8 }}>
                      {wish.msg || WISH_STARTERS[0]}
                    </p>
                    <span className="wish-sender">From {wish.from || 'Someone warm'}</span>
                  </div>
                  <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', lineHeight: 1.55, margin: 0 }}>
                    Your current 3D angle ({CAMERA_PRESETS[wish.cam].label}) and{' '}
                    {THEME_PALETTES[wish.theme].label} lighting are saved directly inside the shared
                    link and exported greeting card.
                  </p>
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ width: '100%' }}
                    onClick={() => {
                      audioEngine.unlock();
                      audioEngine.playSleighBells();
                      onTriggerSpark();
                    }}
                  >
                    <Sparkles size={15} />
                    Trigger sleigh sparkle burst
                  </button>
                </>
              )}

              {activeTab === 'share' && (
                <>
                  <div className="field-group">
                    <span className="field-label">Shareable wish URL</span>
                    <div className="share-box">{shareUrl}</div>
                  </div>
                  <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', lineHeight: 1.5, margin: 0 }}>
                    Opening this link restores the recipient, sender, message, lighting theme, and
                    selected camera view automatically.
                  </p>
                </>
              )}
            </div>

            <div className="drawer-footer">
              <button
                type="button"
                className="btn-primary"
                style={{ width: '100%', justifyContent: 'center' }}
                onClick={() => void handleCopyLink()}
              >
                {copied ? <Check size={15} /> : <Copy size={15} />}
                {copied ? 'Wish Link Copied' : 'Copy Wish Link'}
              </button>
              <button
                type="button"
                className="btn-secondary"
                style={{ width: '100%' }}
                onClick={handleDownloadCard}
              >
                <Download size={15} />
                Download Card
              </button>
            </div>
          </motion.aside>
        )}
      </AnimatePresence>
    </div>
  );
}
