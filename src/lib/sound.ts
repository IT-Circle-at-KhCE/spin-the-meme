const TICK_MIN_GAP = 0.016;

export class SoundEngine {
  private context: AudioContext | null = null;
  private output: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private lastTickAt = 0;
  private muted = false;

  setMuted(muted: boolean) {
    this.muted = muted;
    if (this.output && this.context) {
      this.output.gain.setTargetAtTime(
        muted ? 0 : 1,
        this.context.currentTime,
        0.02,
      );
    }
  }

  unlock() {
    this.ensureContext();
  }

  tick(intensity: number) {
    const context = this.readyContext();
    if (!context || !this.output || !this.noise) return;

    const now = context.currentTime;
    if (now - this.lastTickAt < TICK_MIN_GAP) return;
    this.lastTickAt = now;

    const level = 0.22 + 0.28 * Math.min(1, intensity);

    const click = context.createBufferSource();
    click.buffer = this.noise;
    const band = context.createBiquadFilter();
    band.type = "bandpass";
    band.frequency.value = 2300 + Math.random() * 700;
    band.Q.value = 2.8;
    const clickGain = context.createGain();
    clickGain.gain.setValueAtTime(level, now);
    clickGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.03);
    click.connect(band).connect(clickGain).connect(this.output);
    click.start(now, Math.random() * 0.4, 0.04);

    const knock = context.createOscillator();
    knock.type = "triangle";
    knock.frequency.setValueAtTime(1250, now);
    knock.frequency.exponentialRampToValueAtTime(420, now + 0.025);
    const knockGain = context.createGain();
    knockGain.gain.setValueAtTime(level * 0.55, now);
    knockGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.03);
    knock.connect(knockGain).connect(this.output);
    knock.start(now);
    knock.stop(now + 0.035);
  }

  launch() {
    const context = this.readyContext();
    if (!context || !this.output || !this.noise) return;

    const now = context.currentTime;
    const source = context.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    const band = context.createBiquadFilter();
    band.type = "bandpass";
    band.Q.value = 0.9;
    band.frequency.setValueAtTime(380, now);
    band.frequency.exponentialRampToValueAtTime(1600, now + 0.28);
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.16, now + 0.08);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.42);
    source.connect(band).connect(gain).connect(this.output);
    source.start(now);
    source.stop(now + 0.45);
  }

  win() {
    const context = this.readyContext();
    if (!context || !this.output) return;

    const now = context.currentTime;
    [784, 988, 1175, 1568].forEach((frequency, step) => {
      this.bell(context, frequency, now + step * 0.075, 0.13, 0.9);
    });
  }

  reveal() {
    const context = this.readyContext();
    if (!context || !this.output || !this.noise) return;

    const now = context.currentTime;

    const thump = context.createOscillator();
    thump.type = "sine";
    thump.frequency.setValueAtTime(150, now);
    thump.frequency.exponentialRampToValueAtTime(48, now + 0.3);
    const thumpGain = context.createGain();
    thumpGain.gain.setValueAtTime(0.0001, now);
    thumpGain.gain.exponentialRampToValueAtTime(0.5, now + 0.012);
    thumpGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.38);
    thump.connect(thumpGain).connect(this.output);
    thump.start(now);
    thump.stop(now + 0.4);

    [1319, 1760, 2637].forEach((frequency, step) => {
      this.bell(context, frequency, now + 0.05 + step * 0.05, 0.07, 0.7);
    });
  }

  private bell(
    context: AudioContext,
    frequency: number,
    start: number,
    level: number,
    decay: number,
  ) {
    if (!this.output) return;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(level, start + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + decay);
    gain.connect(this.output);

    [
      { ratio: 1, type: "sine" as const, weight: 1 },
      { ratio: 2, type: "triangle" as const, weight: 0.28 },
      { ratio: 3.01, type: "sine" as const, weight: 0.12 },
    ].forEach(({ ratio, type, weight }) => {
      const oscillator = context.createOscillator();
      oscillator.type = type;
      oscillator.frequency.value = frequency * ratio;
      const partial = context.createGain();
      partial.gain.value = weight;
      oscillator.connect(partial).connect(gain);
      oscillator.start(start);
      oscillator.stop(start + decay + 0.05);
    });
  }

  private readyContext(): AudioContext | null {
    if (this.muted) return null;
    const context = this.context;
    return context && context.state === "running" ? context : null;
  }

  private ensureContext() {
    if (typeof window === "undefined") return;
    if (!this.context) {
      const context = new AudioContext();
      const output = context.createGain();
      output.gain.value = this.muted ? 0 : 1;
      const limiter = context.createDynamicsCompressor();
      limiter.threshold.value = -10;
      limiter.ratio.value = 8;
      output.connect(limiter).connect(context.destination);
      this.context = context;
      this.output = output;
      this.noise = createNoiseBuffer(context);
    }
    if (this.context.state === "suspended") void this.context.resume();
  }
}

function createNoiseBuffer(context: AudioContext): AudioBuffer {
  const buffer = context.createBuffer(
    1,
    context.sampleRate,
    context.sampleRate,
  );
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buffer;
}
