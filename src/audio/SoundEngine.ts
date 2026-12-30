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
  private swishCycle = 0;
  private cheerCycle = 0;
  private releaseCycle = 0;
  private rimCycle = 0;
  private floorCycle = 0;
  private missCycle = 0;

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

  /** Crisp NBA referee tip-off whistle chirp when stepping onto the court */
  public playTipOffWhistle(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime + 0.04;
    const dur = 0.24;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(2820, now);
    osc.frequency.linearRampToValueAtTime(2980, now + 0.04);
    osc.frequency.setValueAtTime(2940, now + dur);

    // Classic pea-whistle rapid flutter modulation (~42Hz)
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 42;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 115;
    lfo.connect(lfoGain).connect(osc.frequency);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.055, now + 0.02);
    gain.gain.setValueAtTime(0.052, now + dur - 0.05);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    osc.connect(gain);
    this.connectOutput(gain, ctx, true);
    lfo.start(now);
    osc.start(now);
    lfo.stop(now + dur + 0.02);
    osc.stop(now + dur + 0.02);
  }

  /** Subtle hardwood sneaker pivot squeak when shifting aim across the key */
  public playSneakerSqueak(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const base = 2250 + Math.random() * 520;
    const dur = 0.058 + Math.random() * 0.024;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.exponentialRampToValueAtTime(base * 1.24, now + dur * 0.45);
    osc.frequency.exponentialRampToValueAtTime(base * 0.88, now + dur);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.017, now + 0.014);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    osc.connect(gain);
    this.connectOutput(gain, ctx, true);
    osc.start(now);
    osc.stop(now + dur + 0.01);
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
    const vIdx = this.releaseCycle++ % 3;
    const pitchVar = [0.94, 1.0, 1.07][vIdx] * (0.97 + Math.random() * 0.06);

    // 1. Crisp fingertip leather snap off pebbled skin (organic per-shot pitch & body drift)
    const popOsc = ctx.createOscillator();
    popOsc.type = 'triangle';
    popOsc.frequency.setValueAtTime((235 + pwr * 72) * pitchVar, now);
    popOsc.frequency.exponentialRampToValueAtTime(92 * pitchVar, now + 0.05);
    const popGain = ctx.createGain();
    popGain.gain.setValueAtTime(0.08 + pwr * 0.04, now);
    popGain.gain.exponentialRampToValueAtTime(0.001, now + 0.054);
    popOsc.connect(popGain);
    this.connectOutput(popGain, ctx, false);
    popOsc.start(now);
    popOsc.stop(now + 0.058);

    // 2. Power-scaled upward air cut whoosh (rotates slightly across warm/airy/crisp air sweeps)
    const whooshDur = (0.155 + pwr * 0.055) * (0.94 + vIdx * 0.05);
    const whoosh = this.createNoiseSource(ctx);
    if (whoosh) {
      const wFilter = ctx.createBiquadFilter();
      wFilter.type = 'bandpass';
      wFilter.frequency.setValueAtTime((300 + pwr * 140) * pitchVar, now);
      wFilter.frequency.exponentialRampToValueAtTime((1020 + pwr * 640) * pitchVar, now + whooshDur * 0.85);
      wFilter.Q.value = 1.35 + vIdx * 0.2;
      const wGain = ctx.createGain();
      wGain.gain.setValueAtTime(0.001, now);
      wGain.gain.linearRampToValueAtTime(0.125 + pwr * 0.085, now + 0.032);
      wGain.gain.exponentialRampToValueAtTime(0.001, now + whooshDur);
      whoosh.connect(wFilter).connect(wGain);
      this.connectOutput(wGain, ctx, false);
      whoosh.start(now, Math.random() * 0.5, whooshDur);
    }

    // 3. Soft early-flight backspin air whisper (0.08s -> 0.33s; fades cleanly before hoop arrival!)
    const spinStart = now + 0.08;
    const spinDur = 0.24 + vIdx * 0.02;
    const spinSrc = this.createNoiseSource(ctx);
    if (spinSrc) {
      const sFilt = ctx.createBiquadFilter();
      sFilt.type = 'bandpass';
      sFilt.frequency.setValueAtTime(640 * pitchVar, spinStart);
      sFilt.frequency.exponentialRampToValueAtTime(400 * pitchVar, spinStart + spinDur);
      sFilt.Q.value = 2.2;
      const sGain = ctx.createGain();
      sGain.gain.setValueAtTime(0.001, spinStart);
      sGain.gain.linearRampToValueAtTime(0.052, spinStart + 0.065);
      sGain.gain.exponentialRampToValueAtTime(0.001, spinStart + spinDur);
      spinSrc.connect(sFilt).connect(sGain);
      this.connectOutput(sGain, ctx, false);
      spinSrc.start(spinStart, Math.random() * 0.5, spinDur);
    }

    // 4. Occasional subtle gym sneaker chirp on stronger shots (varied timing/pitch so never repetitive!)
    if (pwr > 0.48 && vIdx !== 1) {
      const sqStart = now + (vIdx === 0 ? 0.0 : 0.022);
      const sq = ctx.createOscillator();
      sq.type = 'sine';
      sq.frequency.setValueAtTime(2380 * pitchVar, sqStart);
      sq.frequency.exponentialRampToValueAtTime(3180 * pitchVar, sqStart + 0.038);
      sq.frequency.exponentialRampToValueAtTime(2080 * pitchVar, sqStart + 0.072);
      const sqGain = ctx.createGain();
      sqGain.gain.setValueAtTime(0.001, sqStart);
      sqGain.gain.linearRampToValueAtTime(0.019, sqStart + 0.016);
      sqGain.gain.exponentialRampToValueAtTime(0.001, sqStart + 0.076);
      sq.connect(sqGain);
      this.connectOutput(sqGain, ctx, true);
      sq.start(sqStart);
      sq.stop(sqStart + 0.08);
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

  /** Tactile pebbled-leather double-palm grip pat when both hands lock onto the ball */
  public playLeatherGrip(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(142, now);
    osc.frequency.exponentialRampToValueAtTime(64, now + 0.048);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.068, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.052);
    osc.connect(gain);
    this.connectOutput(gain, ctx, false);
    osc.start(now);
    osc.stop(now + 0.056);

    const pat = this.createNoiseSource(ctx);
    if (pat) {
      const filt = ctx.createBiquadFilter();
      filt.type = 'bandpass';
      filt.frequency.value = 1150;
      filt.Q.value = 1.4;
      const pGain = ctx.createGain();
      pGain.gain.setValueAtTime(0.042, now);
      pGain.gain.exponentialRampToValueAtTime(0.001, now + 0.032);
      pat.connect(filt).connect(pGain);
      this.connectOutput(pGain, ctx, false);
      pat.start(now, Math.random() * 0.4, 0.036);
    }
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

  /**
   * Authentic 3-layer NBA braided-nylon net SPLASH rotating smoothly across 5 organic personalities
   * (tight crisp whip / deep lush rip / airy high splash / double-braid kiss / heavy spin drag)
   * so consecutive baskets always feel fresh and satisfying (zero "*tuing", zero GC!).
   */
  public playSwish(isPureSwish = true): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const gainScale = isPureSwish ? 1.0 : 0.78;
    const variant = this.swishCycle++ % 5;
    const drift = 0.93 + Math.random() * 0.14;

    const profiles = [
      { e0: 5400, e1: 2550, w0: 3250, w1: 1180, wq: 0.9, wDur: 0.27, tHz: 1580, tDur: 0.26, delay: 0.028 },
      { e0: 4400, e1: 1950, w0: 2550, w1: 940, wq: 0.75, wDur: 0.35, tHz: 1280, tDur: 0.35, delay: 0.022 },
      { e0: 5800, e1: 2700, w0: 3650, w1: 1420, wq: 1.08, wDur: 0.29, tHz: 1750, tDur: 0.28, delay: 0.032 },
      { e0: 4750, e1: 2150, w0: 2950, w1: 1080, wq: 0.85, wDur: 0.31, tHz: 1440, tDur: 0.32, delay: 0.018 },
      { e0: 4100, e1: 1850, w0: 2750, w1: 1020, wq: 0.8, wDur: 0.33, tHz: 1360, tDur: 0.34, delay: 0.026 },
    ] as const;
    const p = profiles[variant];

    // 1. Crisp braided-cord entry kiss
    const entry = this.createNoiseSource(ctx);
    if (entry) {
      const eFilt = ctx.createBiquadFilter();
      eFilt.type = 'bandpass';
      eFilt.frequency.setValueAtTime(p.e0 * drift, now);
      eFilt.frequency.exponentialRampToValueAtTime(p.e1 * drift, now + 0.115);
      eFilt.Q.value = 1.45;

      const eGain = ctx.createGain();
      eGain.gain.setValueAtTime(0.001, now);
      eGain.gain.linearRampToValueAtTime(0.32 * gainScale, now + 0.02);
      eGain.gain.exponentialRampToValueAtTime(0.001, now + 0.125);

      entry.connect(eFilt).connect(eGain);
      this.connectOutput(eGain, ctx, true);
      entry.start(now, Math.random() * 0.5, 0.14);
    }

    // 2. Iconic lush nylon SPLASH whip as the net snaps upward
    const whipStart = now + p.delay;
    const whipDur = isPureSwish ? p.wDur : 0.23;
    const whip = this.createNoiseSource(ctx);
    if (whip) {
      const wFilt = ctx.createBiquadFilter();
      wFilt.type = 'bandpass';
      wFilt.frequency.setValueAtTime((isPureSwish ? p.w0 : p.w0 * 0.8) * drift, whipStart);
      wFilt.frequency.exponentialRampToValueAtTime(p.w1 * drift, whipStart + whipDur);
      wFilt.Q.value = p.wq;

      const wGain = ctx.createGain();
      wGain.gain.setValueAtTime(0.001, whipStart);
      wGain.gain.linearRampToValueAtTime(0.48 * gainScale, whipStart + 0.044);
      wGain.gain.exponentialRampToValueAtTime(0.001, whipStart + whipDur);

      whip.connect(wFilt).connect(wGain);
      this.connectOutput(wGain, ctx, true);
      whip.start(whipStart, Math.random() * 0.5, whipDur + 0.02);
    }

    // 3. Soft lower-hem nylon flutter tail
    const tailStart = now + (variant === 3 ? 0.075 : 0.098);
    const tail = this.createNoiseSource(ctx);
    if (tail) {
      const tFilt = ctx.createBiquadFilter();
      tFilt.type = 'bandpass';
      tFilt.frequency.setValueAtTime(p.tHz * drift, tailStart);
      tFilt.frequency.exponentialRampToValueAtTime(620 * drift, tailStart + p.tDur);
      tFilt.Q.value = 1.05;

      const tGain = ctx.createGain();
      tGain.gain.setValueAtTime(0.001, tailStart);
      tGain.gain.linearRampToValueAtTime((variant === 1 ? 0.2 : 0.16) * gainScale, tailStart + 0.048);
      tGain.gain.exponentialRampToValueAtTime(0.001, tailStart + p.tDur);

      tail.connect(tFilt).connect(tGain);
      this.connectOutput(tGain, ctx, true);
      tail.start(tailStart, Math.random() * 0.5, p.tDur + 0.02);
    }
  }

  /** Dry metallic iron micro-tick while the ball orbits/rattles along the steel rim (no springy pitch-bend!) */
  public playRimRoll(impactSpeed: number): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const vol = Math.min(0.16, 0.032 + impactSpeed * 0.16);
    const jitter = 0.97 + Math.random() * 0.06;

    for (const [freq, weight, decay] of [
      [510, 0.65, 0.045],
      [1280, 0.4, 0.036],
    ] as const) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq * jitter, now);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(vol * weight, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + decay);
      osc.connect(gain);
      this.connectOutput(gain, ctx, true);
      osc.start(now);
      osc.stop(now + decay + 0.008);
    }

    const scrape = this.createNoiseSource(ctx);
    if (scrape) {
      const filt = ctx.createBiquadFilter();
      filt.type = 'highpass';
      filt.frequency.value = 1800;
      const g = ctx.createGain();
      g.gain.setValueAtTime(vol * 0.4, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.024);
      scrape.connect(filt).connect(g);
      this.connectOutput(g, ctx, false);
      scrape.start(now, Math.random() * 0.5, 0.028);
    }
  }

  /** Rigid solid-steel breakaway rim clank rotating across 3 iron resonances (zero "*tuing"!) */
  public playRimClank(impactSpeed: number): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const vol = Math.min(0.36, 0.075 + impactSpeed * 0.052);
    const vIdx = this.rimCycle++ % 3;
    const baseShift = [0.95, 1.0, 1.06][vIdx] * (0.97 + Math.random() * 0.06);

    const modes: Array<[number, number, number]> = [
      [344 * baseShift, 0.72, 0.13 + vIdx * 0.015],
      [718 * baseShift, 0.42, 0.11],
      [1365 * baseShift, 0.28, 0.08],
      [2210 * baseShift, 0.16, 0.05],
    ];

    for (const [freq, weight, decay] of modes) {
      const osc = ctx.createOscillator();
      osc.type = freq < 800 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, now);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(vol * weight, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + decay);

      osc.connect(gain);
      this.connectOutput(gain, ctx, true);
      osc.start(now);
      osc.stop(now + decay + 0.01);
    }

    const snapSrc = this.createNoiseSource(ctx);
    if (snapSrc) {
      const snapFilter = ctx.createBiquadFilter();
      snapFilter.type = 'bandpass';
      snapFilter.frequency.value = [1850, 2150, 2450][vIdx];
      snapFilter.Q.value = 0.9;
      const snapGain = ctx.createGain();
      snapGain.gain.setValueAtTime(vol * 0.62, now);
      snapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.036);
      snapSrc.connect(snapFilter).connect(snapGain);
      this.connectOutput(snapGain, ctx, true);
      snapSrc.start(now, Math.random() * 0.5, 0.042);
    }
  }

  /** Heavy tempered-glass backboard thud with organic pitch/glass variance */
  public playBackboardThud(impactSpeed: number): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const vol = Math.min(0.42, 0.09 + impactSpeed * 0.06);
    const jitter = 0.92 + Math.random() * 0.16;

    // Deep stanchion + tempered glass body thump
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(155 * jitter, now);
    osc.frequency.exponentialRampToValueAtTime(52 * jitter, now + 0.14);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);

    osc.connect(gain);
    this.connectOutput(gain, ctx, true);
    osc.start(now);
    osc.stop(now + 0.16);

    // Crisp acrylic/glass slap harmonic
    const knock = ctx.createOscillator();
    knock.type = 'triangle';
    knock.frequency.setValueAtTime(470 * jitter, now);
    knock.frequency.exponentialRampToValueAtTime(255 * jitter, now + 0.06);
    const kGain = ctx.createGain();
    kGain.gain.setValueAtTime(vol * 0.26, now);
    kGain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    knock.connect(kGain);
    this.connectOutput(kGain, ctx, true);
    knock.start(now);
    knock.stop(now + 0.07);

    const glass = ctx.createOscillator();
    glass.type = 'sine';
    glass.frequency.setValueAtTime(840 * jitter, now);
    glass.frequency.exponentialRampToValueAtTime(670 * jitter, now + 0.045);
    const gGain = ctx.createGain();
    gGain.gain.setValueAtTime(vol * 0.11, now);
    gGain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    glass.connect(gGain);
    this.connectOutput(gGain, ctx, true);
    glass.start(now);
    glass.stop(now + 0.055);
  }

  /** Muffled padded baseline wall thump on wild rebounds */
  public playWallPadThud(impactSpeed: number): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const vol = Math.min(0.28, 0.05 + impactSpeed * 0.045);
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(108, now);
    osc.frequency.exponentialRampToValueAtTime(46, now + 0.1);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    osc.connect(gain);
    this.connectOutput(gain, ctx, true);
    osc.start(now);
    osc.stop(now + 0.12);
  }

  /** Soft hollow court swoosh on clean airball misses (zero silence gap on misses) */
  public playAirballMiss(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const dur = 0.28;
    const src = this.createNoiseSource(ctx);
    if (!src) return;
    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(520, now);
    filt.frequency.exponentialRampToValueAtTime(240, now + dur);
    filt.Q.value = 1.8;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.065, now + 0.06);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    src.connect(filt).connect(gain);
    this.connectOutput(gain, ctx, true);
    src.start(now, Math.random() * 0.4, dur);
  }

  /** Realistic hollow basketball bounce on varnished maple hardwood with varied cavity pitch */
  public playFloorBounce(impactSpeed: number, useEcho = true): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const vol = Math.min(0.38, 0.055 + impactSpeed * 0.05);
    const vShift = [0.94, 1.0, 1.07][this.floorCycle++ % 3];
    const jitter = vShift * (0.96 + Math.random() * 0.08);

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

  /** Varied disappointed arena crowd exhale ("oooh..." / muted groan) on close rim-outs */
  public playRimOutSigh(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const start = ctx.currentTime + 0.08;
    const vIdx = this.missCycle++ % 2;
    const dur = vIdx === 0 ? 0.56 : 0.68;
    const src = this.createNoiseSource(ctx);
    if (!src) return;
    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(vIdx === 0 ? 660 : 560, start);
    filt.frequency.exponentialRampToValueAtTime(vIdx === 0 ? 330 : 280, start + dur);
    filt.Q.value = vIdx === 0 ? 1.6 : 1.35;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.linearRampToValueAtTime(0.072, start + 0.13);
    gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
    src.connect(filt).connect(gain);
    this.connectOutput(gain, ctx, true);
    src.start(start, Math.random() * 0.4, dur + 0.02);
  }

  /**
   * Smoothly evolving arena bucket atmosphere staggered +150ms AFTER the nylon splash:
   * - Rotates cleanly across 4 organic crowd characters (including Bank Shot appreciative "OHHH!")
   * - Smoothly lifts and glides the live arena ambience bed so transitions never feel abrupt
   * - On 2x+ streaks, blooms a silky low-passed stadium organ/pad voicing rotating smoothly up the scale
   */
  public playScoreChime(streak = 1, isBankShot = false): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const startBase = ctx.currentTime + 0.15;
    const cheerVar = this.cheerCycle++ % 4;
    const drift = 0.94 + Math.random() * 0.12;

    // 1. Subtle stadium sub-bass body punch
    const bassRoot = [76, 84, 80, 88][cheerVar];
    const bass = ctx.createOscillator();
    bass.type = 'sine';
    bass.frequency.setValueAtTime(bassRoot, startBase);
    bass.frequency.exponentialRampToValueAtTime(39, startBase + 0.24);
    const bGain = ctx.createGain();
    bGain.gain.setValueAtTime(0.001, startBase);
    bGain.gain.linearRampToValueAtTime(Math.min(0.2, 0.095 + streak * 0.018), startBase + 0.025);
    bGain.gain.exponentialRampToValueAtTime(0.001, startBase + 0.28);
    bass.connect(bGain);
    this.connectOutput(bGain, ctx, true);
    bass.start(startBase);
    bass.stop(startBase + 0.3);

    // 2. Smoothly varied arena crowd swell
    const crowdProfiles = [
      { f0: 820, f1: 1380, q: 0.7, dur: 0.74, atk: 0.18 },
      { f0: 1080, f1: 1650, q: 0.82, dur: 0.66, atk: 0.14 },
      { f0: 740, f1: 1240, q: 0.65, dur: 0.88, atk: 0.22 },
      { f0: 940, f1: 1520, q: 0.76, dur: 0.78, atk: 0.16 },
    ] as const;
    const cp = crowdProfiles[cheerVar];
    const cheerDur = cp.dur + Math.min(streak - 1, 4) * 0.14 + (isBankShot ? 0.12 : 0);
    const src = this.createNoiseSource(ctx);
    if (src) {
      const filt = ctx.createBiquadFilter();
      filt.type = 'bandpass';
      filt.frequency.setValueAtTime((isBankShot ? cp.f0 * 0.9 : cp.f0) * drift, startBase);
      filt.frequency.linearRampToValueAtTime(cp.f1 * drift, startBase + cheerDur * 0.45);
      filt.frequency.exponentialRampToValueAtTime(cp.f0 * 0.84 * drift, startBase + cheerDur);
      filt.Q.value = cp.q;
      const cGain = ctx.createGain();
      const peakCheer = Math.min(0.22, 0.06 + streak * 0.032 + (isBankShot ? 0.025 : 0));
      cGain.gain.setValueAtTime(0.001, startBase);
      cGain.gain.linearRampToValueAtTime(peakCheer, startBase + cp.atk);
      cGain.gain.exponentialRampToValueAtTime(0.001, startBase + cheerDur);
      src.connect(filt).connect(cGain);
      this.connectOutput(cGain, ctx, true);
      src.start(startBase, Math.random() * 0.5, cheerDur + 0.03);
    }

    // 3. Smooth crossfade bump on the live crowd bed so momentum rises & settles seamlessly
    if (this.ambienceGain && this.ambienceActive && !this.muted) {
      const bedBoost = Math.min(0.075, 0.044 + streak * 0.007);
      this.ambienceGain.gain.cancelScheduledValues(startBase);
      this.ambienceGain.gain.setTargetAtTime(bedBoost, startBase, 0.18);
      this.ambienceGain.gain.setTargetAtTime(0.032, startBase + cheerDur * 0.75, 0.65);
    }

    // 4. Warm silky stadium organ/pad swell on 2x+ streaks (gentle rotating harmonic voicings!)
    if (streak >= 2) {
      const voicings: ReadonlyArray<ReadonlyArray<number>> = [
        [261.63, 392.0], // C4 + G4
        [293.66, 440.0], // D4 + A4
        [329.63, 493.88], // E4 + B4
        [349.23, 523.25], // F4 + C5
        [392.0, 587.33], // G4 + D5
      ];
      const chord = voicings[(streak - 2) % voicings.length];
      const padStart = startBase + 0.04;
      const padDur = 0.72;
      for (const freq of chord) {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, padStart);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 820;
        const pGain = ctx.createGain();
        pGain.gain.setValueAtTime(0.001, padStart);
        pGain.gain.linearRampToValueAtTime(0.034, padStart + 0.16);
        pGain.gain.exponentialRampToValueAtTime(0.001, padStart + padDur);
        osc.connect(lp).connect(pGain);
        this.connectOutput(pGain, ctx, true);
        osc.start(padStart);
        osc.stop(padStart + padDur + 0.03);
      }
    }
  }

  /**
   * Final-10-seconds clutch adrenaline soundscape:
   * - Racing chest heartbeat ("lub-DUB" at <= 5s)
   * - Focused player adrenaline breathing (deep inhale on even seconds, sharp intense exhale on odd/final seconds!)
   * - Rising stadium crowd tension + crisp shot-clock countdown pulse
   */
  public playClutchTick(secondsLeft: number): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const critical = secondsLeft <= 5;
    const urgency = Math.max(0, Math.min(1, (11 - secondsLeft) / 10));

    // 1. Chest-thumping heartbeat (single beat 10..6s, rapid double lub-DUB 5..1s!)
    const beatOffsets = critical ? [0, 0.16] : [0];
    for (let i = 0; i < beatOffsets.length; i++) {
      const off = beatOffsets[i];
      const hb = ctx.createOscillator();
      hb.type = 'sine';
      hb.frequency.setValueAtTime(i === 0 ? 72 + urgency * 12 : 58 + urgency * 10, now + off);
      hb.frequency.exponentialRampToValueAtTime(34, now + off + 0.11);
      const hGain = ctx.createGain();
      const peak = (critical ? 0.19 : 0.12) * (i === 0 ? 1 : 0.78);
      hGain.gain.setValueAtTime(0.001, now + off);
      hGain.gain.linearRampToValueAtTime(peak, now + off + 0.016);
      hGain.gain.exponentialRampToValueAtTime(0.001, now + off + 0.13);
      hb.connect(hGain);
      this.connectOutput(hGain, ctx, false);
      hb.start(now + off);
      hb.stop(now + off + 0.14);
    }

    // 2. Adrenaline breathing ("nafas keluar" — alternating focused inhale & tense sharp exhale!)
    const isExhale = critical ? secondsLeft % 2 === 1 || secondsLeft <= 2 : secondsLeft % 2 === 1;
    const breathStart = now + 0.1;
    const breathDur = critical ? 0.52 : 0.62;
    const breath = this.createNoiseSource(ctx);
    if (breath) {
      const bFilt = ctx.createBiquadFilter();
      bFilt.type = 'bandpass';
      if (isExhale) {
        // Audible tense adrenaline exhale ("Hhhhhaaah...")
        bFilt.frequency.setValueAtTime(780 + urgency * 320, breathStart);
        bFilt.frequency.exponentialRampToValueAtTime(310, breathStart + breathDur);
        bFilt.Q.value = 1.65;
      } else {
        // Quiet focused inhale ("shhhh...")
        bFilt.frequency.setValueAtTime(420, breathStart);
        bFilt.frequency.exponentialRampToValueAtTime(920 + urgency * 180, breathStart + breathDur * 0.85);
        bFilt.Q.value = 2.1;
      }

      const bGain = ctx.createGain();
      const bVol = (isExhale ? 0.075 : 0.042) * (0.65 + urgency * 0.65);
      bGain.gain.setValueAtTime(0.001, breathStart);
      bGain.gain.linearRampToValueAtTime(bVol, breathStart + (isExhale ? 0.07 : 0.24));
      bGain.gain.exponentialRampToValueAtTime(0.001, breathStart + breathDur);

      breath.connect(bFilt).connect(bGain);
      this.connectOutput(bGain, ctx, false);
      breath.start(breathStart, Math.random() * 0.5, breathDur + 0.03);
    }

    // 3. Gently swell arena tension bed as countdown nears zero
    if (this.ambienceGain && this.ambienceActive && !this.muted) {
      this.ambienceGain.gain.setTargetAtTime(0.04 + urgency * 0.032, now, 0.2);
    }

    // 4. Subtle crisp shot-clock countdown pulse
    const tick = ctx.createOscillator();
    tick.type = 'triangle';
    tick.frequency.setValueAtTime(critical ? 1240 : 880, now);
    const tGain = ctx.createGain();
    tGain.gain.setValueAtTime(critical ? 0.058 : 0.034, now);
    tGain.gain.exponentialRampToValueAtTime(0.001, now + 0.036);
    tick.connect(tGain);
    this.connectOutput(tGain, ctx, true);
    tick.start(now);
    tick.stop(now + 0.04);
  }

  /** Massive NBA Game-7 BUZZER BEATER stadium eruption + celebratory arena brass chord! */
  public playBuzzerBeater(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const start = ctx.currentTime + 0.1;

    // 1. Deep stadium bass drop impact
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(98, start);
    sub.frequency.exponentialRampToValueAtTime(36, start + 0.45);
    const sGain = ctx.createGain();
    sGain.gain.setValueAtTime(0.001, start);
    sGain.gain.linearRampToValueAtTime(0.28, start + 0.025);
    sGain.gain.exponentialRampToValueAtTime(0.001, start + 0.5);
    sub.connect(sGain);
    this.connectOutput(sGain, ctx, true);
    sub.start(start);
    sub.stop(start + 0.52);

    // 2. Massive crowd eruption roar (dual overlapping bands!)
    for (const [f0, f1, dur, peak] of [
      [780, 1550, 1.85, 0.24],
      [1350, 2100, 1.45, 0.14],
    ] as const) {
      const roar = this.createNoiseSource(ctx);
      if (!roar) continue;
      const filt = ctx.createBiquadFilter();
      filt.type = 'bandpass';
      filt.frequency.setValueAtTime(f0, start);
      filt.frequency.linearRampToValueAtTime(f1, start + dur * 0.32);
      filt.frequency.exponentialRampToValueAtTime(f0 * 0.9, start + dur);
      filt.Q.value = 0.65;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(peak, start + 0.14);
      g.gain.exponentialRampToValueAtTime(0.001, start + dur);
      roar.connect(filt).connect(g);
      this.connectOutput(g, ctx, true);
      roar.start(start, Math.random() * 0.5, dur + 0.04);
    }

    // 3. Warm triumphant stadium brass chord swell (C4 + G4 + C5 + E5, low-passed warm)
    for (const freq of [261.63, 392.0, 523.25, 659.25]) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, start + 0.04);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1100, start + 0.04);
      lp.frequency.exponentialRampToValueAtTime(520, start + 1.15);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, start + 0.04);
      g.gain.linearRampToValueAtTime(0.036, start + 0.16);
      g.gain.exponentialRampToValueAtTime(0.001, start + 1.2);
      osc.connect(lp).connect(g);
      this.connectOutput(g, ctx, true);
      osc.start(start + 0.04);
      osc.stop(start + 1.24);
    }
  }

  /** Classic deep indoor NBA arena electronic horn buzzer */
  public playBuzzer(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    for (const [freq, vol] of [
      [124, 0.11],
      [186, 0.095],
      [248, 0.085],
      [310, 0.05],
    ] as const) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now);

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 640;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(vol, now + 0.025);
      gain.gain.setValueAtTime(vol, now + 0.72);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.98);

      osc.connect(filter).connect(gain);
      this.connectOutput(gain, ctx, true);
      osc.start(now);
      osc.stop(now + 1.0);
    }
  }
}
