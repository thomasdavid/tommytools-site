// Web Audio output for Studio's timed notes. Each note owns its sources so a
// Stop, seek or output change also cancels notes already scheduled in the future.
class BrowserMidi {
  constructor(ctx, bank) {
    this.ctx = ctx;
    this.bank = bank;
    this.voices = new Set();
    this.volume = ctx.createGain();
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -14;
    limiter.ratio.value = 8;
    limiter.attack.value = 0.003;
    this.volume.connect(limiter);
    limiter.connect(ctx.destination);

    this.wave = ctx.createPeriodicWave(new Float32Array(5), new Float32Array([0,1,1,1,1]));
    const noise = () => ctx.createBuffer(1, Math.ceil(ctx.sampleRate / 2), ctx.sampleRate);
    this.noise = {n0: noise(), n1: noise()};
    const white = this.noise.n0.getChannelData(0), metal = this.noise.n1.getChannelData(0);
    let last = 0;
    for (let i = 0; i < white.length; i++) {
      white[i] = Math.random() * 2 - 1;
      metal[i] = (white[i] - last) * 0.7;
      last = white[i];
    }
  }

  setVolume(value) {
    this.volume.gain.setTargetAtTime(value, this.ctx.currentTime, 0.012);
  }

  stop() {
    for (const voice of this.voices) voice.stop();
    this.voices.clear();
  }

  note(pitch, velocity, program, drum, start, duration) {
    const ctx = this.ctx;
    // Approximate extended kit keys with their closest standard drum sounds.
    // Online Sequencer uses these for extras such as shaker and jingle bell.
    if (drum && pitch >= 27 && pitch < 35) pitch = [76,39,73,74,37,75,76,53][pitch - 27];
    if (drum && pitch > 81 && pitch <= 87) pitch = [70,54,81,75,43,41][pitch - 82];
    const patch = drum ? this.bank.drums[pitch - 35] : this.bank.programs[program];
    if (!patch) return;
    if (this.voices.size >= 128) this.voices.values().next().value.stop();
    const layers = [];
    const voice = {stop: () => {
      for (const layer of layers) layer.source.stop();
      this.voices.delete(voice);
    }};
    const fundamental = 440 * 2 ** ((pitch - 69) / 12);
    const length = drum ? (patch[0].a || 0) + (patch[0].h ?? 0.01) + 4 * (patch[0].d ?? 0.01)
                        : Math.max(0.025, duration);
    const release = drum ? 0.012 : Math.min(0.4, Math.max(0.008, patch[0].r ?? 0.05));
    const end = start + length;
    const gate = ctx.createGain();
    gate.gain.value = velocity / 127;
    gate.gain.setTargetAtTime(0, end, release);
    gate.connect(this.volume);

    for (const p of patch) {
      // TinySynth layers can modulate the pitch or amplitude of an earlier layer.
      const target = p.g ? layers[p.g > 10 ? p.g - 11 : p.g - 1] : null;
      const hz = (target ? target.hz : fundamental) * (p.t ?? 1) + (p.f || 0);
      const noise = this.noise[p.w];
      const source = noise ? ctx.createBufferSource() : ctx.createOscillator();
      if (noise) {
        source.buffer = noise;
        source.loop = true;
      } else if (p.w === 'w9999') source.setPeriodicWave(this.wave);
      else source.type = p.w || 'sine';
      const freq = noise ? source.playbackRate : source.frequency;
      const rate = noise ? hz / 440 : hz;
      freq.setValueAtTime(rate, start);
      if (p.p !== undefined) freq.setTargetAtTime(rate * p.p, start, p.q || 1);
      const amp = ctx.createGain();
      const scale = target && p.g <= 10 ? target.rate : 1;
      const peak = (p.v ?? 0.5) * scale * 2 ** ((pitch - 60) * (p.k || 0) / 12);
      const attack = start + (p.a || 0.002);
      amp.gain.setValueAtTime(0, start);
      amp.gain.linearRampToValueAtTime(peak, attack);
      amp.gain.setTargetAtTime(peak * (p.s || 0), attack + (p.h ?? 0.01), p.d ?? 0.01);
      source.connect(amp);
      amp.connect(!target ? gate : p.g > 10 ? target.amp.gain : target.freq);
      layers.push({source, amp, hz, rate, freq});
      source.start(start);
      source.stop(end + release * 6);
    }
    layers[0].source.onended = () => this.voices.delete(voice);
    this.voices.add(voice);
  }
}
