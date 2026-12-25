/**
 * Decoupled procedural Web Audio synthesizer for Solstice.
 * Zero mandatory external audio dependencies, plus optional user audio track slot.
 */

const CHORD_PROGRESSION: number[][] = [
  // Cmaj9 -> Am9 -> Fmaj7 -> G6add9 (warm glowing winter voicings)
  [261.63, 329.63, 392.0, 493.88, 587.33],
  [220.0, 261.63, 329.63, 392.0, 493.88],
  [174.61, 220.0, 261.63, 329.63, 392.0],
  [196.0, 246.94, 293.66, 329.63, 440.0],
];

const SPARK_SCALE = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51];

// Classic Jingle Bells chorus instrumental (frequency Hz, duration beats)
const JINGLE_BELLS_MELODY: [number, number][] = [
  // E E E - E E E - E G C D E -
  [659.25, 1], [659.25, 1], [659.25, 2],
  [659.25, 1], [659.25, 1], [659.25, 2],
  [659.25, 1], [783.99, 1], [523.25, 1.5], [587.33, 0.5], [659.25, 4],
  // F F F F - F E E E - E D D E D - G -
  [698.46, 1], [698.46, 1], [698.46, 1.5], [698.46, 0.5],
  [698.46, 1], [659.25, 1], [659.25, 1], [659.25, 0.5], [659.25, 0.5],
  [659.25, 1], [587.33, 1], [587.33, 1], [659.25, 1], [587.33, 2], [783.99, 2],
  // E E E - E E E - E G C D E -
  [659.25, 1], [659.25, 1], [659.25, 2],
  [659.25, 1], [659.25, 1], [659.25, 2],
  [659.25, 1], [783.99, 1], [523.25, 1.5], [587.33, 0.5], [659.25, 4],
  // F F F F - F E E E - G G F D C -
  [698.46, 1], [698.46, 1], [698.46, 1.5], [698.46, 0.5],
  [698.46, 1], [659.25, 1], [659.25, 1], [659.25, 0.5], [659.25, 0.5],
  [783.99, 1], [783.99, 1], [698.46, 1], [587.33, 1], [523.25, 4],
];

export type AudioState = 'locked' | 'playing' | 'muted' | 'error';

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private ambientGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private freqData: Uint8Array | null = null;

  private windSource: AudioBufferSourceNode | null = null;
  private windLfo: OscillatorNode | null = null;
  private chordTimer: number | null = null;
  private jingleTimer: number | null = null;
  private melodyTimer: number | null = null;
  private melodyStep = 0;
  private chordIndex = 0;

  private pendingAttachedSongUrl: string | null = null;

  private customAudioEl: HTMLAudioElement | null = null;
  private customAudioUrl: string | null = null;
  private customSourceNode: MediaElementAudioSourceNode | null = null;

  private attachedSongEl: HTMLAudioElement | null = null;
  private attachedSongUrl: string | null = null;
  private attachedSongPlaying = false;
  private santaVoiceBuffer: AudioBuffer | null = null;
  private santaVoiceChecked = false;
  private onSongStateChange?: (playing: boolean, url: string | null) => void;
  private onStateChange?: (state: AudioState, errorMsg?: string) => void;

  private state: AudioState = 'locked';
  private lastError: string | null = null;
  private unlocked = false;
  private muted = false;
  private volume = 0.65;
  private lastHoverTime = 0;
  private lastHoHoHoTime = 0;
  private disposed = false;

  public setStateListener(cb: (state: AudioState, errorMsg?: string) => void): void {
    this.onStateChange = cb;
  }

  public getState(): AudioState {
    return this.state;
  }

  public getLastError(): string | null {
    return this.lastError;
  }

  private emitState(next: AudioState, errorMsg?: string): void {
    this.state = next;
    if (errorMsg) this.lastError = errorMsg;
    this.onStateChange?.(next, errorMsg);
  }

  public setSongStateListener(cb: (playing: boolean, url: string | null) => void): void {
    this.onSongStateChange = cb;
  }

  public isAttachedSongPlaying(): boolean {
    return this.attachedSongPlaying;
  }

  public getAttachedSongUrl(): string | null {
    return this.attachedSongUrl;
  }

  public isUnlocked(): boolean {
    return this.unlocked;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public getVolume(): number {
    return this.volume;
  }

  public hasCustomTrack(): boolean {
    return Boolean(this.customAudioUrl);
  }

  public revive(): void {
    // Supports React 18 StrictMode double-mount cleanup/remount cleanly
    this.disposed = false;
  }

  public async unlock(): Promise<boolean> {
    if (this.disposed) return false;

    if (!this.ctx) {
      const AudioCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) {
        this.emitState('error', 'Web Audio API is not supported in this browser.');
        return false;
      }

      try {
        const ctx = new AudioCtor();
        this.ctx = ctx;

        const master = ctx.createGain();
        master.gain.value = this.muted ? 0 : this.volume;

        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.value = -16;
        compressor.knee.value = 18;
        compressor.ratio.value = 3;
        compressor.attack.value = 0.02;
        compressor.release.value = 0.25;

        const analyser = ctx.createAnalyser();
        analyser.fftSize = 64;
        analyser.smoothingTimeConstant = 0.82;

        const ambient = ctx.createGain();
        ambient.gain.value = 0.56;

        const sfx = ctx.createGain();
        sfx.gain.value = 0.88;

        ambient.connect(master);
        sfx.connect(master);
        master.connect(compressor);
        compressor.connect(analyser);
        analyser.connect(ctx.destination);

        this.masterGain = master;
        this.ambientGain = ambient;
        this.sfxGain = sfx;
        this.analyser = analyser;
        this.freqData = new Uint8Array(analyser.frequencyBinCount);

        this.startWindBed();
        this.startPadProgression();
        this.startAmbientSleighBells();
        this.startJingleBellsMelody();
        void this.preloadSantaVoice();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to initialize audio context.';
        this.emitState('error', msg);
        return false;
      }
    }

    if (this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Audio autoplay blocked by browser.';
        this.emitState('error', msg);
        return false;
      }
    }

    if (this.ctx.state === 'running') {
      this.unlocked = true;
      this.lastError = null;
      this.emitState(this.muted ? 'muted' : 'playing');
      // If recipient opened a wish link with an attached song, start it immediately on unlock!
      if (this.pendingAttachedSongUrl && !this.attachedSongPlaying && !this.muted) {
        const pending = this.pendingAttachedSongUrl;
        void this.toggleAttachedSong(pending);
      }
      return true;
    }

    this.emitState('locked');
    return false;
  }

  public setMuted(mute: boolean): void {
    this.muted = mute;
    if (!this.ctx || !this.masterGain) {
      if (this.state !== 'error') {
        this.emitState(mute ? 'muted' : 'locked');
      }
      return;
    }
    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setTargetAtTime(mute ? 0 : this.volume, now, 0.05);
    if (this.customAudioEl) {
      if (mute) {
        this.customAudioEl.pause();
      } else if (this.unlocked) {
        void this.customAudioEl.play().catch(() => { });
      }
    }
    if (this.attachedSongEl) {
      this.attachedSongEl.muted = mute;
    }
    this.emitState(mute ? 'muted' : this.unlocked ? 'playing' : 'locked');
  }

  public async toggleMute(): Promise<AudioState> {
    if (!this.unlocked || this.state === 'locked' || this.state === 'error') {
      this.muted = false;
      const ok = await this.unlock();
      if (ok) {
        this.setMuted(false);
        return 'playing';
      }
      return this.state;
    }
    const nextMuted = !this.muted;
    this.setMuted(nextMuted);
    return this.state;
  }

  public setVolume(value: number): void {
    this.volume = Math.max(0, Math.min(1, value));
    if (!this.ctx || !this.masterGain) return;
    if (!this.muted) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(this.volume, now, 0.05);
    }
    if (this.attachedSongEl) {
      this.attachedSongEl.volume = Math.max(0.05, this.volume);
    }
  }

  private duckAmbience(ducked: boolean): void {
    if (!this.ctx || !this.ambientGain) return;
    const now = this.ctx.currentTime;
    this.ambientGain.gain.cancelScheduledValues(now);
    this.ambientGain.gain.setTargetAtTime(ducked ? 0.14 : 0.52, now, 0.25);
  }

  /** Registers an attached wish song to autoplay as soon as allowed (immediately or on first gesture) */
  public setDefaultAttachedSong(url: string | undefined): void {
    this.pendingAttachedSongUrl = url || null;
    if (url && this.unlocked && !this.muted && this.attachedSongUrl !== url) {
      void this.toggleAttachedSong(url);
    }
  }

  /** Play or pause an attached Christmas preview stream (iTunes AAC/MP3) with automatic ambience ducking */
  public async toggleAttachedSong(url: string): Promise<boolean> {
    this.unlock();

    if (this.attachedSongUrl === url && this.attachedSongEl) {
      if (this.attachedSongPlaying) {
        this.attachedSongEl.pause();
        this.attachedSongPlaying = false;
        this.duckAmbience(false);
        this.onSongStateChange?.(false, url);
        return false;
      }
      this.attachedSongEl.muted = this.muted;
      this.attachedSongEl.volume = Math.max(0.05, this.volume);
      try {
        await this.attachedSongEl.play();
        this.attachedSongPlaying = true;
        this.duckAmbience(true);
        this.onSongStateChange?.(true, url);
        return true;
      } catch {
        return false;
      }
    }

    this.stopAttachedSong();

    const el = new Audio(url);
    el.crossOrigin = 'anonymous';
    el.loop = true;
    el.volume = Math.max(0.05, this.volume);
    el.muted = this.muted;
    el.addEventListener('ended', () => {
      this.attachedSongPlaying = false;
      this.duckAmbience(false);
      this.onSongStateChange?.(false, url);
    });

    this.attachedSongEl = el;
    this.attachedSongUrl = url;

    try {
      await el.play();
      this.attachedSongPlaying = true;
      this.duckAmbience(true);
      this.onSongStateChange?.(true, url);
      return true;
    } catch {
      this.attachedSongPlaying = false;
      this.duckAmbience(false);
      this.onSongStateChange?.(false, url);
      return false;
    }
  }

  public stopAttachedSong(): void {
    if (this.attachedSongEl) {
      this.attachedSongEl.pause();
      this.attachedSongEl.src = '';
      this.attachedSongEl = null;
    }
    this.attachedSongUrl = null;
    this.attachedSongPlaying = false;
    this.duckAmbience(false);
    this.onSongStateChange?.(false, null);
  }

  public getLevels(barCount = 5): number[] {
    if (!this.analyser || !this.freqData || this.muted || !this.unlocked) {
      return Array.from({ length: barCount }, () => 0.14);
    }
    this.analyser.getByteFrequencyData(this.freqData);
    const levels: number[] = [];
    const usable = Math.max(1, Math.floor(this.freqData.length * 0.72));
    for (let i = 0; i < barCount; i++) {
      const start = Math.floor((i / barCount) * usable);
      const end = Math.max(start + 1, Math.floor(((i + 1) / barCount) * usable));
      let sum = 0;
      for (let j = start; j < end; j++) {
        sum += this.freqData[j] ?? 0;
      }
      const norm = sum / ((end - start) * 255);
      levels.push(Math.max(0.16, Math.min(1, norm * 1.65)));
    }
    return levels;
  }

  public loadCustomTrack(file: File): void {
    this.unlock();
    if (!this.ctx || !this.ambientGain) return;

    this.clearCustomTrack();

    const url = URL.createObjectURL(file);
    this.customAudioUrl = url;

    const audioEl = new Audio(url);
    audioEl.loop = true;
    audioEl.crossOrigin = 'anonymous';
    this.customAudioEl = audioEl;

    const src = this.ctx.createMediaElementSource(audioEl);
    src.connect(this.ambientGain);
    this.customSourceNode = src;

    if (!this.muted) {
      void audioEl.play().catch(() => { });
    }
  }

  public clearCustomTrack(): void {
    if (this.customAudioEl) {
      this.customAudioEl.pause();
      this.customAudioEl.src = '';
      this.customAudioEl = null;
    }
    if (this.customSourceNode) {
      try {
        this.customSourceNode.disconnect();
      } catch {
        // Ignore already disconnected
      }
      this.customSourceNode = null;
    }
    if (this.customAudioUrl) {
      URL.revokeObjectURL(this.customAudioUrl);
      this.customAudioUrl = null;
    }
  }

  /** Delicate crystalline bell ping for hover cues */
  public playHoverChime(): void {
    if (!this.ctx || !this.sfxGain || this.muted || !this.unlocked) return;
    const now = performance.now();
    if (now - this.lastHoverTime < 140) return;
    this.lastHoverTime = now;

    const t = this.ctx.currentTime;
    const freq = SPARK_SCALE[Math.floor(Math.random() * SPARK_SCALE.length)] * 1.5;

    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t);

    const overtone = this.ctx.createOscillator();
    overtone.type = 'triangle';
    overtone.frequency.setValueAtTime(freq * 2.003, t);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(0.045, t + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.72);

    const overGain = this.ctx.createGain();
    overGain.gain.setValueAtTime(0.018, t);

    osc.connect(gain);
    overtone.connect(overGain);
    overGain.connect(gain);
    gain.connect(this.sfxGain);

    osc.start(t);
    overtone.start(t);
    osc.stop(t + 0.78);
    overtone.stop(t + 0.78);
  }

  /** Golden spark burst chord on canvas click/tap */
  public playSparkBurst(intensity = 1): void {
    if (!this.ctx || !this.sfxGain || this.muted || !this.unlocked) return;
    const baseTime = this.ctx.currentTime;
    const baseIndex = Math.floor(Math.random() * (SPARK_SCALE.length - 3));
    const notes = [SPARK_SCALE[baseIndex], SPARK_SCALE[baseIndex + 2], SPARK_SCALE[baseIndex + 3]];

    notes.forEach((freq, i) => {
      if (!this.ctx || !this.sfxGain) return;
      const t = baseTime + i * 0.055;

      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);

      const shimmer = this.ctx.createOscillator();
      shimmer.type = 'triangle';
      shimmer.frequency.setValueAtTime(freq * 3.01, t);

      const env = this.ctx.createGain();
      const peak = 0.09 * intensity * (1 - i * 0.14);
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(peak, t + 0.01);
      env.gain.exponentialRampToValueAtTime(0.0001, t + 1.35);

      const shimGain = this.ctx.createGain();
      shimGain.gain.setValueAtTime(0.025 * intensity, t);
      shimGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.55);

      osc.connect(env);
      shimmer.connect(shimGain);
      shimGain.connect(env);
      env.connect(this.sfxGain);

      osc.start(t);
      shimmer.start(t);
      osc.stop(t + 1.4);
      shimmer.stop(t + 0.6);
    });
  }

  /** Sleigh-bell-like FM + metallic shimmer burst on wish send or link copy */
  public playSleighBells(): void {
    if (!this.ctx || !this.sfxGain || this.muted || !this.unlocked) return;
    const baseTime = this.ctx.currentTime;
    const hits = [0, 0.085, 0.17, 0.28];

    hits.forEach((offset, idx) => {
      if (!this.ctx || !this.sfxGain) return;
      const t = baseTime + offset;

      // Metallic FM bell cluster
      const carrierFreqs = [2780 + idx * 140, 3920 + idx * 90, 5210];
      carrierFreqs.forEach((cf) => {
        if (!this.ctx || !this.sfxGain) return;
        const carrier = this.ctx.createOscillator();
        const mod = this.ctx.createOscillator();
        const modGain = this.ctx.createGain();
        const env = this.ctx.createGain();

        carrier.type = 'sine';
        carrier.frequency.setValueAtTime(cf, t);

        mod.type = 'square';
        mod.frequency.setValueAtTime(cf * 1.41, t);
        modGain.gain.setValueAtTime(cf * 0.35, t);
        modGain.gain.exponentialRampToValueAtTime(10, t + 0.18);

        env.gain.setValueAtTime(0.0001, t);
        env.gain.linearRampToValueAtTime(0.026, t + 0.006);
        env.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);

        mod.connect(modGain);
        modGain.connect(carrier.frequency);
        carrier.connect(env);
        env.connect(this.sfxGain);

        carrier.start(t);
        mod.start(t);
        carrier.stop(t + 0.46);
        mod.stop(t + 0.22);
      });

      // Tiny filtered noise jingle transient
      const bufLen = Math.floor(this.ctx.sampleRate * 0.08);
      const buf = this.ctx.createBuffer(1, bufLen, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < bufLen; i++) {
        data[i] = (Math.random() * 2 - 1) * (1 - i / bufLen);
      }

      const noise = this.ctx.createBufferSource();
      noise.buffer = buf;

      const hp = this.ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.setValueAtTime(6400, t);
      hp.Q.value = 1.8;

      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.055, t);
      nGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);

      noise.connect(hp);
      hp.connect(nGain);
      nGain.connect(this.sfxGain);
      noise.start(t);
      noise.stop(t + 0.09);
    });
  }

  /** Gentle swept air whoosh for camera preset transitions */
  public playWhoosh(): void {
    if (!this.ctx || !this.sfxGain || this.muted || !this.unlocked) return;
    const t = this.ctx.currentTime;
    const dur = 0.65;

    const len = Math.floor(this.ctx.sampleRate * dur);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    const src = this.ctx.createBufferSource();
    src.buffer = buf;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 1.6;
    filter.frequency.setValueAtTime(220, t);
    filter.frequency.exponentialRampToValueAtTime(1180, t + dur * 0.45);
    filter.frequency.exponentialRampToValueAtTime(260, t + dur);

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(0.09, t + dur * 0.35);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    src.connect(filter);
    filter.connect(env);
    env.connect(this.sfxGain);

    src.start(t);
    src.stop(t + dur + 0.02);
  }

  private startWindBed(): void {
    if (!this.ctx || !this.ambientGain) return;
    const ctx = this.ctx;
    const len = ctx.sampleRate * 4;
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);

    // Soft pink-ish snow wind noise per stereo channel
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.969 * b2 + white * 0.153852;
        b3 = 0.8665 * b3 + white * 0.3104856;
        b4 = 0.55 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.016898;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.06;
        b6 = white * 0.115926;
      }
    }

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 340;
    filter.Q.value = 1.2;

    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 0.085;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 175;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);

    const windGain = ctx.createGain();
    windGain.gain.value = 0.42;

    src.connect(filter);
    filter.connect(windGain);
    windGain.connect(this.ambientGain);

    src.start();
    lfo.start();
    this.windSource = src;
    this.windLfo = lfo;
  }

  private startPadProgression(): void {
    const triggerChord = () => {
      if (this.disposed || !this.ctx || !this.ambientGain) return;
      if (this.customAudioEl) return; // Let user track own the music bed

      const ctx = this.ctx;
      const t = ctx.currentTime;
      const chord = CHORD_PROGRESSION[this.chordIndex % CHORD_PROGRESSION.length];
      this.chordIndex += 1;
      const dur = 8.4;

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(620, t);
      filter.frequency.linearRampToValueAtTime(1180, t + 3.2);
      filter.frequency.linearRampToValueAtTime(520, t + dur);

      const chordGain = ctx.createGain();
      chordGain.gain.setValueAtTime(0.0001, t);
      chordGain.gain.linearRampToValueAtTime(0.11, t + 2.4);
      chordGain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

      filter.connect(chordGain);
      chordGain.connect(this.ambientGain);

      chord.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        osc.type = i === 0 ? 'sine' : 'triangle';
        osc.frequency.setValueAtTime(freq * 0.5, t);
        osc.detune.value = (i - 2) * 3.5;

        const voiceGain = ctx.createGain();
        voiceGain.gain.value = i === 0 ? 0.34 : 0.16;

        osc.connect(voiceGain);
        voiceGain.connect(filter);
        osc.start(t);
        osc.stop(t + dur + 0.2);
      });
    };

    triggerChord();
    this.chordTimer = window.setInterval(triggerChord, 6800);
  }

  /** Loads Google AI Studio generated /audio/santa-hohoho.wav if present */
  private async preloadSantaVoice(): Promise<void> {
    if (this.santaVoiceChecked || !this.ctx) return;
    this.santaVoiceChecked = true;
    try {
      const res = await fetch('/audio/santa-hohoho.wav');
      const ct = res.headers.get('content-type') || '';
      if (!res.ok || ct.includes('text/html')) return;
      const arr = await res.arrayBuffer();
      if (!this.ctx || this.disposed) return;
      this.santaVoiceBuffer = await this.ctx.decodeAudioData(arr);
      console.info('[Solstice Audio] Loaded Google AI Studio Santa voice clip.');
    } catch {
      // Falls back seamlessly to procedural baritone laugh
    }
  }

  /** Plays /audio/santa-hohoho.wav (Google AI Studio TTS) if loaded, else procedural baritone laugh */
  public playSantaHoHoHo(): void {
    if (!this.ctx || !this.sfxGain || this.muted || !this.unlocked) return;
    const nowMs = performance.now();
    if (nowMs - this.lastHoHoHoTime < 12000) return;
    this.lastHoHoHoTime = nowMs;

    if (this.santaVoiceBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.santaVoiceBuffer;
      const gain = this.ctx.createGain();
      gain.gain.value = 0.95;
      src.connect(gain);
      gain.connect(this.sfxGain);
      src.start();
      window.setTimeout(() => this.playSleighBells(), 180);
      return;
    }

    const ctx = this.ctx;
    const baseTime = ctx.currentTime;
    const syllables = [
      { offset: 0.0, pitch: 138, dur: 0.3 },
      { offset: 0.36, pitch: 126, dur: 0.3 },
      { offset: 0.72, pitch: 112, dur: 0.44 },
    ];

    syllables.forEach((s) => {
      const t = baseTime + s.offset;

      // Warm glottal sawtooth + sub chest body
      const voice = ctx.createOscillator();
      voice.type = 'sawtooth';
      voice.frequency.setValueAtTime(s.pitch * 1.08, t);
      voice.frequency.exponentialRampToValueAtTime(s.pitch * 0.86, t + s.dur);

      const chest = ctx.createOscillator();
      chest.type = 'triangle';
      chest.frequency.setValueAtTime(s.pitch * 0.5, t);

      // Dual formant filters tuned to warm rounded "/o/" vowel
      const f1 = ctx.createBiquadFilter();
      f1.type = 'bandpass';
      f1.frequency.setValueAtTime(420, t);
      f1.Q.value = 3.2;

      const f2 = ctx.createBiquadFilter();
      f2.type = 'bandpass';
      f2.frequency.setValueAtTime(860, t);
      f2.Q.value = 4.0;

      // Breathy "H" onset puff
      const noiseLen = Math.floor(ctx.sampleRate * 0.09);
      const nBuf = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
      const nData = nBuf.getChannelData(0);
      for (let i = 0; i < noiseLen; i++) {
        nData[i] = (Math.random() * 2 - 1) * (1 - i / noiseLen);
      }
      const breath = ctx.createBufferSource();
      breath.buffer = nBuf;
      const bFilter = ctx.createBiquadFilter();
      bFilter.type = 'bandpass';
      bFilter.frequency.setValueAtTime(1150, t);
      bFilter.Q.value = 1.4;
      const bGain = ctx.createGain();
      bGain.gain.setValueAtTime(0.11, t);
      bGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(0.26, t + 0.06);
      env.gain.exponentialRampToValueAtTime(0.0001, t + s.dur + 0.04);

      const sum = ctx.createGain();
      sum.gain.value = 0.85;

      voice.connect(f1);
      voice.connect(f2);
      chest.connect(sum);
      f1.connect(sum);
      f2.connect(sum);
      sum.connect(env);
      env.connect(this.sfxGain!);

      breath.connect(bFilter);
      bFilter.connect(bGain);
      bGain.connect(this.sfxGain!);

      voice.start(t);
      chest.start(t);
      breath.start(t);
      voice.stop(t + s.dur + 0.06);
      chest.stop(t + s.dur + 0.06);
      breath.stop(t + 0.1);
    });

    // Subtle festive jingle accent trailing the laugh
    window.setTimeout(() => this.playSleighBells(), 180);
  }

  /** Soft gentle looping background sleigh-bell jingle cadence */
  private startAmbientSleighBells(): void {
    const triggerSoftJingle = () => {
      if (this.disposed || !this.ctx || !this.ambientGain || this.muted || !this.unlocked) return;
      if (this.attachedSongPlaying) return; // Duck cleanly while a letter song plays

      const t = this.ctx.currentTime;
      const bells = [0, 0.24];
      bells.forEach((off, idx) => {
        if (!this.ctx || !this.ambientGain) return;
        const bt = t + off;
        const freq = 3420 + idx * 380 + Math.random() * 180;
        const osc = this.ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, bt);

        const mod = this.ctx.createOscillator();
        mod.type = 'triangle';
        mod.frequency.setValueAtTime(freq * 1.43, bt);
        const modG = this.ctx.createGain();
        modG.gain.setValueAtTime(freq * 0.22, bt);
        modG.gain.exponentialRampToValueAtTime(5, bt + 0.12);

        const env = this.ctx.createGain();
        env.gain.setValueAtTime(0.0001, bt);
        env.gain.linearRampToValueAtTime(0.014, bt + 0.008);
        env.gain.exponentialRampToValueAtTime(0.0001, bt + 0.34);

        mod.connect(modG);
        modG.connect(osc.frequency);
        osc.connect(env);
        env.connect(this.ambientGain);
        osc.start(bt);
        mod.start(bt);
        osc.stop(bt + 0.38);
        mod.stop(bt + 0.16);
      });
    };

    this.jingleTimer = window.setInterval(triggerSoftJingle, 2600);
  }

  /** Gentle celesta/glockenspiel Jingle Bells instrumental when no external song is playing */
  private startJingleBellsMelody(): void {
    const playNext = () => {
      if (this.disposed) return;
      const [freq, beats] = JINGLE_BELLS_MELODY[this.melodyStep % JINGLE_BELLS_MELODY.length];
      this.melodyStep += 1;
      const beatMs = 460;
      const durSec = Math.max(0.28, (beats * beatMs) / 1000);

      if (
        this.ctx &&
        this.ambientGain &&
        this.unlocked &&
        !this.muted &&
        !this.attachedSongPlaying &&
        !this.customAudioEl
      ) {
        const t = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, t);

        const chime = this.ctx.createOscillator();
        chime.type = 'triangle';
        chime.frequency.setValueAtTime(freq * 2.0, t);

        const env = this.ctx.createGain();
        env.gain.setValueAtTime(0.0001, t);
        env.gain.linearRampToValueAtTime(0.082, t + 0.018);
        env.gain.exponentialRampToValueAtTime(0.0001, t + durSec * 1.15);

        const chimeGain = this.ctx.createGain();
        chimeGain.gain.setValueAtTime(0.022, t);
        chimeGain.gain.exponentialRampToValueAtTime(0.0001, t + durSec * 0.6);

        osc.connect(env);
        chime.connect(chimeGain);
        chimeGain.connect(env);
        env.connect(this.ambientGain);

        osc.start(t);
        chime.start(t);
        osc.stop(t + durSec * 1.2);
        chime.stop(t + durSec * 0.7);
      }

      this.melodyTimer = window.setTimeout(playNext, beats * beatMs);
    };

    this.melodyTimer = window.setTimeout(playNext, 700);
  }

  public dispose(): void {
    this.disposed = true;
    if (this.chordTimer !== null) {
      window.clearInterval(this.chordTimer);
      this.chordTimer = null;
    }
    if (this.jingleTimer !== null) {
      window.clearInterval(this.jingleTimer);
      this.jingleTimer = null;
    }
    if (this.melodyTimer !== null) {
      window.clearTimeout(this.melodyTimer);
      this.melodyTimer = null;
    }
    this.stopAttachedSong();
    this.clearCustomTrack();

    try {
      this.windSource?.stop();
      this.windSource?.disconnect();
    } catch {
      // Ignore
    }
    try {
      this.windLfo?.stop();
      this.windLfo?.disconnect();
    } catch {
      // Ignore
    }

    if (this.ctx) {
      void this.ctx.close().catch(() => { });
      this.ctx = null;
    }
    this.masterGain = null;
    this.ambientGain = null;
    this.sfxGain = null;
    this.analyser = null;
    this.freqData = null;
    this.unlocked = false;
    this.state = 'locked';
  }
}
