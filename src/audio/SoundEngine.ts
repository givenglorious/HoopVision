/**
 * Multi-layered procedural Web Audio synthesizer with indoor gymnasium reverb bus.
 * Carefully time-staged so launch/spin SFX fade cleanly BEFORE rim/glass/swish impact,
 * and score/crowd adrenaline swells hit right after the swish without audio clashing.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private echoDelay: DelayNode | null = null;
  private echoSendGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private ambienceGain: GainNode | null = null;
  private ambienceSource: AudioBufferSourceNode | null = null;
  private ambienceActive = false;
  private muted = false;

  private ensureContext(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      this.initAudioGraph(this.ctx);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  /** Pre-allocates a reusable 1s white-noise buffer + lightweight gym slap-back echo (zero per-bounce GC/FFT!). */
  private initAudioGraph(ctx: AudioContext): void {
    try {
      const len = ctx.sampleRate;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = buf;

      // Lightweight dual-tap gym slap-back delay (10x cheaper than ConvolverNode FFT during dribbling)
      const send = ctx.createGain();
      send.gain.value = 0.22;
      const delay = ctx.createDelay(0.2);
      delay.delayTime.value = 0.068;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 1800;
      const fb = ctx.createGain();
      fb.gain.value = 0.26;

      send.connect(delay).connect(lp);
      lp.connect(ctx.destination);
      lp.connect(fb).connect(delay);

      this.echoSendGain = send;
      this.echoDelay = delay;
    } catch {
      this.noiseBuffer = null;
      this.echoSendGain = null;
      this.echoDelay = null;
    }
  }

  private connectOutput(node: AudioNode, ctx: AudioContext, useEcho = true): void {
    node.connect(ctx.destination);
    if (useEcho && this.echoSendGain && this.echoDelay) {
      node.connect(this.echoSendGain);
    }
  }

  /** Creates a zero-allocation noise source backed by our pre-built noiseBuffer. */
  private createNoiseSource(ctx: AudioContext): AudioBufferSourceNode | null {
    if (!this.noiseBuffer) return null;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    return src;
  }

  public unlock(): void {
    this.ensureContext();
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.updateAmbienceGain();
  }

  public isMuted(): boolean {
    return this.muted;
  }

  /** Subtle warm indoor arena crowd murmur & gym air bed while playing */
  public setArenaAmbience(active: boolean): void {
    this.ambienceActive = active;
    if (active && !this.muted) {
      const ctx = this.ensureContext();
      if (ctx && !this.ambienceSource) {
        const dur = 3.0;
        const size = Math.floor(ctx.sampleRate * dur);
        const buf = ctx.createBuffer(2, size, ctx.sampleRate);
        for (let ch = 0; ch < 2; ch++) {
          const data = buf.getChannelData(ch);
          let prev = 0;
          for (let i = 0; i < size; i++) {
            // Soft pink-ish crowd room murmur
            const white = Math.random() * 2 - 1;
            prev = prev * 0.94 + white * 0.06;
            data[i] = prev * 3.5;
          }
        }
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;

        const filt = ctx.createBiquadFilter();
        filt.type = 'bandpass';
        filt.frequency.value = 520;
        filt.Q.value = 0.65;

        const gain = ctx.createGain();
        gain.gain.value = 0.0001;

        src.connect(filt).connect(gain).connect(ctx.destination);
        src.start();
        this.ambienceSource = src;
        this.ambienceGain = gain;
      }
    }
    this.updateAmbienceGain();
  }

  private updateAmbienceGain(): void {
    if (!this.ctx || !this.ambienceGain) return;
    const now = this.ctx.currentTime;
    const target = this.ambienceActive && !this.muted ? 0.032 : 0.0001;
    this.ambienceGain.gain.cancelScheduledValues(now);
    this.ambienceGain.gain.setTargetAtTime(target, now, 0.25);
  }

  /** Subtle tactile leather grip cue when aim reticle locks dead-center on the rim */
  public playAimLock(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(760, now + 0.032);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.032, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.038);

    osc.connect(gain);
    this.connectOutput(gain, ctx, false);
    osc.start(now);
    osc.stop(now + 0.04);
  }

  /**
   * Rich multi-layered basketball shot release (scaled by power):
   * 1. Leather fingertip backspin snap
   * 2. Power-scaled upward air cut
   * 3. Subtle mid-air spin rush that fades cleanly by 0.36s (never clashes with rim/swish!)
   * 4. Faint gym sneaker squeak push-off on energetic jump shots
   */
  public playRelease(powerNormalized = 0.5): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const pwr = Math.max(0.1, Math.min(1, powerNormalized));

    // 1. Crisp fingertip leather snap off pebbled skin
    const popOsc = ctx.createOscillator();
    popOsc.type = 'triangle';
    popOsc.frequency.setValueAtTime(240 + pwr * 70, now);
    popOsc.frequency.exponentialRampToValueAtTime(98, now + 0.048);
    const popGain = ctx.createGain();
    popGain.gain.setValueAtTime(0.08 + pwr * 0.04, now);
    popGain.gain.exponentialRampToValueAtTime(0.001, now + 0.052);
    popOsc.connect(popGain);
    this.connectOutput(popGain, ctx, false);
    popOsc.start(now);
    popOsc.stop(now + 0.055);

    // 2. Power-scaled upward air cut whoosh (finishes cleanly at ~0.18s)
    const whooshDur = 0.16 + pwr * 0.05;
    const wSize = Math.floor(ctx.sampleRate * whooshDur);
    const wBuf = ctx.createBuffer(1, wSize, ctx.sampleRate);
    const wData = wBuf.getChannelData(0);
    for (let i = 0; i < wSize; i++) {
      wData[i] = (Math.random() * 2 - 1) * Math.sin((i / wSize) * Math.PI);
    }
    const whoosh = ctx.createBufferSource();
    whoosh.buffer = wBuf;
    const wFilter = ctx.createBiquadFilter();
    wFilter.type = 'bandpass';
    wFilter.frequency.setValueAtTime(320 + pwr * 140, now);
    wFilter.frequency.exponentialRampToValueAtTime(1050 + pwr * 650, now + whooshDur * 0.85);
    wFilter.Q.value = 1.5;
    const wGain = ctx.createGain();
    wGain.gain.setValueAtTime(0.001, now);
    wGain.gain.linearRampToValueAtTime(0.13 + pwr * 0.09, now + 0.03);
    wGain.gain.exponentialRampToValueAtTime(0.001, now + whooshDur);
    whoosh.connect(wFilter).connect(wGain);
    this.connectOutput(wGain, ctx, false);
    whoosh.start(now);

    // 3. Soft early-flight backspin air whisper (0.09s -> 0.34s; dead silent before hoop arrival!)
    const spinStart = now + 0.08;
    const spinDur = 0.25;
    const sSize = Math.floor(ctx.sampleRate * spinDur);
    const sBuf = ctx.createBuffer(1, sSize, ctx.sampleRate);
    const sData = sBuf.getChannelData(0);
    for (let i = 0; i < sSize; i++) {
      const t = i / sSize;
      // Subtle 14Hz backspin rib flutter
      const flutter = 0.72 + 0.28 * Math.sin(t * Math.PI * 7);
      sData[i] = (Math.random() * 2 - 1) * Math.sin(t * Math.PI) * flutter;
    }
    const spinSrc = ctx.createBufferSource();
    spinSrc.buffer = sBuf;
    const sFilt = ctx.createBiquadFilter();
    sFilt.type = 'bandpass';
    sFilt.frequency.setValueAtTime(680, spinStart);
    sFilt.frequency.exponentialRampToValueAtTime(420, spinStart + spinDur);
    sFilt.Q.value = 2.4;
    const sGain = ctx.createGain();
    sGain.gain.setValueAtTime(0.001, spinStart);
    sGain.gain.linearRampToValueAtTime(0.055, spinStart + 0.06);
    sGain.gain.exponentialRampToValueAtTime(0.001, spinStart + spinDur);
    spinSrc.connect(sFilt).connect(sGain);
    this.connectOutput(sGain, ctx, false);
    spinSrc.start(spinStart);

    // 4. Faint authentic gym sneaker chirp on stronger shots (power > 0.44)
    if (pwr > 0.44) {
      const sq = ctx.createOscillator();
      sq.type = 'sine';
      sq.frequency.setValueAtTime(2450, now);
      sq.frequency.exponentialRampToValueAtTime(3250, now + 0.04);
      sq.frequency.exponentialRampToValueAtTime(2150, now + 0.075);
      const sqGain = ctx.createGain();
      sqGain.gain.setValueAtTime(0.001, now);
      sqGain.gain.linearRampToValueAtTime(0.022, now + 0.015);
      sqGain.gain.exponentialRampToValueAtTime(0.001, now + 0.078);
      sq.connect(sqGain);
      this.connectOutput(sqGain, ctx, true);
      sq.start(now);
      sq.stop(now + 0.082);
    }
  }

  /** Crisp NBA-style emerald "GREEN RELEASE" crystalline chime (finishes cleanly by 0.36s, never clashes with swish!) */
  public playGreenRelease(releaseQuality = 95): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const start = ctx.currentTime + 0.04;
    const isExact100 = releaseQuality >= 99;
    const notes = isExact100 ? [659.25, 987.77, 1318.51] : [659.25, 987.77];

    notes.forEach((freq, idx) => {
      const t0 = start + idx * 0.042;
      const osc = ctx.createOscillator();
      osc.type = idx === notes.length - 1 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(freq, t0);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.linearRampToValueAtTime(isExact100 ? 0.11 : 0.085, t0 + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.24);

      osc.connect(gain);
      this.connectOutput(gain, ctx, true);
      osc.start(t0);
      osc.stop(t0 + 0.26);
    });
  }

  /** Tactile leather ball-catch pat when the ball returns to your hands */
  public playCatch(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(152, now);
    osc.frequency.exponentialRampToValueAtTime(68, now + 0.055);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.085, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);

    osc.connect(gain);
    this.connectOutput(gain, ctx, false);
    osc.start(now);
    osc.stop(now + 0.065);
  }

  /** Ultra-satisfying crisp nylon net swish ("ffft-WHIP!") — plays cleanly once per made basket */
  public playSwish(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const duration = 0.32;
    const bufferSize = Math.floor(ctx.sampleRate * duration);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      const t = i / bufferSize;
      const whip = Math.pow(Math.sin(t * Math.PI), 0.65) * (0.68 + 0.32 * Math.sin(t * Math.PI * 3.2));
      data[i] = (Math.random() * 2 - 1) * whip;
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const highBand = ctx.createBiquadFilter();
    highBand.type = 'bandpass';
    highBand.frequency.setValueAtTime(3800, now);
    highBand.frequency.exponentialRampToValueAtTime(1500, now + duration);
    highBand.Q.value = 1.1;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.4, now + 0.048);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    noise.connect(highBand).connect(gain);
    this.connectOutput(gain, ctx, true);
    noise.start(now);

    // Subtle crisp lower nylon snap whip
    const snapOsc = ctx.createOscillator();
    snapOsc.type = 'triangle';
    snapOsc.frequency.setValueAtTime(320, now + 0.045);
    snapOsc.frequency.exponentialRampToValueAtTime(125, now + 0.13);
    const snapGain = ctx.createGain();
    snapGain.gain.setValueAtTime(0.001, now + 0.045);
    snapGain.gain.linearRampToValueAtTime(0.075, now + 0.06);
    snapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    snapOsc.connect(snapGain);
    this.connectOutput(snapGain, ctx, true);
    snapOsc.start(now + 0.045);
    snapOsc.stop(now + 0.145);
  }

  /** Layered steel breakaway rim clank with metallic ring */
  public playRimClank(impactSpeed: number): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const vol = Math.min(0.36, 0.07 + impactSpeed * 0.052);

    const modes: Array<[number, number, number]> = [
      [335, 0.8, 0.21],
      [618, 0.45, 0.18],
      [1095, 0.3, 0.14],
      [1760, 0.18, 0.09],
    ];

    for (const [freq, weight, decay] of modes) {
      const osc = ctx.createOscillator();
      osc.type = freq < 700 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.94, now + decay);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(vol * weight, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + decay);

      osc.connect(gain);
      this.connectOutput(gain, ctx, true);
      osc.start(now);
      osc.stop(now + decay + 0.01);
    }

    const snapSize = Math.floor(ctx.sampleRate * 0.04);
    const snapBuf = ctx.createBuffer(1, snapSize, ctx.sampleRate);
    const snapData = snapBuf.getChannelData(0);
    for (let i = 0; i < snapSize; i++) {
      snapData[i] = (Math.random() * 2 - 1) * (1 - i / snapSize);
    }
    const snapSrc = ctx.createBufferSource();
    snapSrc.buffer = snapBuf;
    const snapFilter = ctx.createBiquadFilter();
    snapFilter.type = 'highpass';
    snapFilter.frequency.value = 1400;
    const snapGain = ctx.createGain();
    snapGain.gain.setValueAtTime(vol * 0.52, now);
    snapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.04);
    snapSrc.connect(snapFilter).connect(snapGain);
    this.connectOutput(snapGain, ctx, true);
    snapSrc.start(now);
  }

  /** Heavy tempered-glass backboard thud */
  public playBackboardThud(impactSpeed: number): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const vol = Math.min(0.4, 0.085 + impactSpeed * 0.058);

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(165, now);
    osc.frequency.exponentialRampToValueAtTime(64, now + 0.13);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);

    osc.connect(gain);
    this.connectOutput(gain, ctx, true);
    osc.start(now);
    osc.stop(now + 0.15);

    const knock = ctx.createOscillator();
    knock.type = 'triangle';
    knock.frequency.setValueAtTime(420, now);
    knock.frequency.exponentialRampToValueAtTime(240, now + 0.055);
    const kGain = ctx.createGain();
    kGain.gain.setValueAtTime(vol * 0.24, now);
    kGain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    knock.connect(kGain);
    this.connectOutput(kGain, ctx, true);
    knock.start(now);
    knock.stop(now + 0.065);
  }

  /** Realistic hollow basketball bounce on varnished maple hardwood (zero AudioBuffer alloc!) */
  public playFloorBounce(impactSpeed: number, useEcho = true): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const vol = Math.min(0.38, 0.055 + impactSpeed * 0.05);
    const jitter = 0.94 + Math.random() * 0.12;

    const cavity = ctx.createOscillator();
    cavity.type = 'sine';
    cavity.frequency.setValueAtTime(132 * jitter, now);
    cavity.frequency.exponentialRampToValueAtTime(56 * jitter, now + 0.11);

    const cGain = ctx.createGain();
    cGain.gain.setValueAtTime(vol, now);
    cGain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);

    cavity.connect(cGain);
    this.connectOutput(cGain, ctx, useEcho);
    cavity.start(now);
    cavity.stop(now + 0.14);

    const slap = this.createNoiseSource(ctx);
    if (slap) {
      const slapFilter = ctx.createBiquadFilter();
      slapFilter.type = 'bandpass';
      slapFilter.frequency.value = 880 * jitter;
      slapFilter.Q.value = 1.2;
      const slapGain = ctx.createGain();
      slapGain.gain.setValueAtTime(vol * 0.45, now);
      slapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.036);

      slap.connect(slapFilter).connect(slapGain);
      this.connectOutput(slapGain, ctx, useEcho);
      slap.start(now, Math.random() * 0.5, 0.04);
    }
  }

  /** Lightweight rhythmic hardwood dribble bounce + soft leather palm pat */
  public playDribbleBounce(): void {
    this.playFloorBounce(2.15, true);
    const ctx = this.ensureContext();
    if (!ctx) return;
    const patTime = ctx.currentTime + 0.34;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(160, patTime);
    osc.frequency.exponentialRampToValueAtTime(78, patTime + 0.038);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, patTime);
    gain.gain.linearRampToValueAtTime(0.038, patTime + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.001, patTime + 0.044);
    osc.connect(gain);
    this.connectOutput(gain, ctx, false);
    osc.start(patTime);
    osc.stop(patTime + 0.048);
  }

  /** Subtle disappointed arena crowd "oooh..." exhale on close rim-outs */
  public playRimOutSigh(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const start = ctx.currentTime + 0.08;
    const dur = 0.55;
    const size = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, size, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < size; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.sin((i / size) * Math.PI);
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(640, start);
    filt.frequency.exponentialRampToValueAtTime(340, start + dur);
    filt.Q.value = 1.6;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.linearRampToValueAtTime(0.065, start + 0.12);
    gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
    src.connect(filt).connect(gain);
    this.connectOutput(gain, ctx, true);
    src.start(start);
  }

  /**
   * Choreographed adrenaline score celebration — staggered +130ms AFTER the swish
   * so the nylon whip breathes cleanly first, then hits with sub-bass punch, harmonic
   * stinger, and rising arena crowd roar on streaks!
   */
  public playScoreChime(streak = 1): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const startBase = ctx.currentTime + 0.13;

    // 1. Punchy adrenaline sub-bass drop ("BOOM") on every bucket (deeper on streaks!)
    const bass = ctx.createOscillator();
    bass.type = 'sine';
    bass.frequency.setValueAtTime(92, startBase);
    bass.frequency.exponentialRampToValueAtTime(42, startBase + 0.24);
    const bGain = ctx.createGain();
    bGain.gain.setValueAtTime(0.001, startBase);
    bGain.gain.linearRampToValueAtTime(Math.min(0.24, 0.13 + streak * 0.025), startBase + 0.015);
    bGain.gain.exponentialRampToValueAtTime(0.001, startBase + 0.28);
    bass.connect(bGain);
    this.connectOutput(bGain, ctx, true);
    bass.start(startBase);
    bass.stop(startBase + 0.29);

    // 2. Clean rising harmonic broadcast chime
    const pitchBoost = Math.min(streak - 1, 5) * 35;
    const notes = [523.25 + pitchBoost, 659.25 + pitchBoost, 783.99 + pitchBoost];
    notes.forEach((freq, idx) => {
      const start = startBase + idx * 0.055;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.11, start + 0.014);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.24);

      osc.connect(gain);
      this.connectOutput(gain, ctx, true);
      osc.start(start);
      osc.stop(start + 0.25);
    });

    // 3. Arena crowd roar swell (subtle pop on 1x, roaring stadium hype on 2x & 3x+!)
    const cheerDur = streak >= 3 ? 1.1 : streak >= 2 ? 0.85 : 0.55;
    const bufSize = Math.floor(ctx.sampleRate * cheerDur);
    const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < bufSize; i++) {
      const t = i / bufSize;
      data[i] = (Math.random() * 2 - 1) * Math.pow(Math.sin(t * Math.PI), 0.75);
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(950, startBase);
    filt.frequency.linearRampToValueAtTime(1450, startBase + cheerDur * 0.4);
    filt.Q.value = 0.75;
    const cGain = ctx.createGain();
    const peakCheer = Math.min(0.18, 0.045 + streak * 0.032);
    cGain.gain.setValueAtTime(0.001, startBase);
    cGain.gain.linearRampToValueAtTime(peakCheer, startBase + 0.16);
    cGain.gain.exponentialRampToValueAtTime(0.001, startBase + cheerDur);
    src.connect(filt).connect(cGain);
    this.connectOutput(cGain, ctx, true);
    src.start(startBase);
  }

  /** Adrenaline final-10-seconds clutch heartbeat + crisp arena countdown tick */
  public playClutchTick(secondsLeft: number): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const critical = secondsLeft <= 5;

    // Low cinematic heartbeat double-thump
    const beatOffsets = critical ? [0, 0.14] : [0];
    for (const off of beatOffsets) {
      const hb = ctx.createOscillator();
      hb.type = 'sine';
      hb.frequency.setValueAtTime(critical ? 76 : 64, now + off);
      hb.frequency.exponentialRampToValueAtTime(36, now + off + 0.1);
      const hGain = ctx.createGain();
      hGain.gain.setValueAtTime(0.001, now + off);
      hGain.gain.linearRampToValueAtTime(critical ? 0.16 : 0.1, now + off + 0.015);
      hGain.gain.exponentialRampToValueAtTime(0.001, now + off + 0.12);
      hb.connect(hGain);
      this.connectOutput(hGain, ctx, false);
      hb.start(now + off);
      hb.stop(now + off + 0.13);
    }

    // Crisp shot-clock tick
    const tick = ctx.createOscillator();
    tick.type = 'triangle';
    tick.frequency.setValueAtTime(critical ? 1280 : 920, now);
    const tGain = ctx.createGain();
    tGain.gain.setValueAtTime(critical ? 0.07 : 0.04, now);
    tGain.gain.exponentialRampToValueAtTime(0.001, now + 0.038);
    tick.connect(tGain);
    this.connectOutput(tGain, ctx, true);
    tick.start(now);
    tick.stop(now + 0.042);
  }

  /** Classic indoor arena electronic shot-clock buzzer */
  public playBuzzer(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    for (const freq of [136, 204, 272]) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now);

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 680;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.11, now);
      gain.gain.setValueAtTime(0.11, now + 0.7);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.92);

      osc.connect(filter).connect(gain);
      this.connectOutput(gain, ctx, true);
      osc.start(now);
      osc.stop(now + 0.94);
    }
  }
}
