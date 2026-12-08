/**
 * Generated ambient sound: moving air, leaf rustle in gusts, drips and the
 * buzz of a fly seen close up. Everything is synthesised with Web Audio — no
 * sound files. It only starts from a user gesture (the Sound toggle).
 */
export class AmbientAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private air: GainNode | null = null;
  private airFilter: BiquadFilterNode | null = null;
  private rustle: GainNode | null = null;
  private buzz: GainNode | null = null;
  private sources: AudioScheduledSourceNode[] = [];

  get running(): boolean {
    return this.ctx !== null;
  }

  start(): void {
    if (this.ctx) return;
    const Ctor: typeof AudioContext | undefined = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    this.ctx = ctx;
    const master = ctx.createGain();
    master.gain.value = 0;
    master.gain.linearRampToValueAtTime(0.7, ctx.currentTime + 1.5);
    master.connect(ctx.destination);
    this.master = master;

    // two seconds of noise, looped, feeds both the air and the rustle
    const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < data.length; i++) {
      // slightly pink: smoother than white noise
      last = last * 0.82 + (Math.random() * 2 - 1) * 0.18;
      data[i] = last * 3;
    }
    const noise = (): AudioBufferSourceNode => {
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      src.start(0, Math.random() * 2);
      this.sources.push(src);
      return src;
    };
    this.airFilter = ctx.createBiquadFilter();
    this.airFilter.type = 'lowpass';
    this.airFilter.frequency.value = 420;
    this.air = ctx.createGain();
    this.air.gain.value = 0.03;
    noise().connect(this.airFilter).connect(this.air).connect(master);

    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 3200;
    band.Q.value = 0.6;
    this.rustle = ctx.createGain();
    this.rustle.gain.value = 0;
    noise().connect(band).connect(this.rustle).connect(master);

    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = 186;
    const wobble = ctx.createOscillator();
    wobble.frequency.value = 23;
    const depth = ctx.createGain();
    depth.gain.value = 14;
    wobble.connect(depth).connect(osc.frequency);
    const tone = ctx.createBiquadFilter();
    tone.type = 'bandpass';
    tone.frequency.value = 520;
    tone.Q.value = 1.2;
    this.buzz = ctx.createGain();
    this.buzz.gain.value = 0;
    osc.connect(tone).connect(this.buzz).connect(master);
    osc.start();
    wobble.start();
    this.sources.push(osc, wobble);
  }

  stop(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    this.ctx = null;
    for (const s of this.sources) {
      try {
        s.stop();
      } catch {
        /* already stopped */
      }
    }
    this.sources = [];
    void ctx.close();
  }

  /** `gust` 0..1 is how hard the wind is blowing right now; `wind` is the look setting. */
  setWind(gust: number, wind: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.air || !this.airFilter || !this.rustle) return;
    const level = Math.min(1.5, wind) * (0.35 + 0.65 * gust);
    const now = ctx.currentTime;
    this.air.gain.setTargetAtTime(0.012 + 0.05 * level, now, 0.4);
    this.airFilter.frequency.setTargetAtTime(300 + 520 * level, now, 0.4);
    this.rustle.gain.setTargetAtTime(0.014 * level * level, now, 0.5);
  }

  /** 0..1: how close and how large on screen the nearest fly is. */
  setBuzz(level: number): void {
    if (!this.ctx || !this.buzz) return;
    this.buzz.gain.setTargetAtTime(0.03 * Math.max(0, Math.min(1, level)), this.ctx.currentTime, 0.12);
  }

  /** A drop landing. `pan` -1..1 across the view, `strength` 0..1. */
  drip(pan: number, strength: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const now = ctx.currentTime;
    const out = ctx.createStereoPanner();
    out.pan.value = Math.max(-1, Math.min(1, pan));
    out.connect(this.master);
    const blip = (at: number, f0: number, f1: number, gain: number): void => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f0, at);
      osc.frequency.exponentialRampToValueAtTime(f1, at + 0.08);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(gain, at + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.16);
      osc.connect(g).connect(out);
      osc.start(at);
      osc.stop(at + 0.2);
    };
    const pitch = 0.85 + Math.random() * 0.4;
    blip(now, 1500 * pitch, 620 * pitch, 0.1 * strength);
    blip(now + 0.055, 900 * pitch, 1500 * pitch, 0.045 * strength);
  }
}
