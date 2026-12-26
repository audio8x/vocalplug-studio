/* ==========================================================================
   VocalPlug Studio — Real-Time Auto-Tune & Noise Gate AudioWorkletProcessor
   Performs:
     • RMS Noise Gate (threshold in dB, smooth attack/release envelope)
     • Autocorrelation pitch detection on a 1024-sample rolling ring buffer
     • Scale quantization across all 12 musical keys (major & minor)
     • Dual-window granular pitch shifting with adjustable strength & retune ms
     • Posts live pitch telemetry back to the main thread for UI metering
   ========================================================================== */

const SCALE_INTERVALS = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
};

class PitchShiftProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'enabled', defaultValue: 1, minValue: 0, maxValue: 1 },
      { name: 'strength', defaultValue: 0.85, minValue: 0, maxValue: 1 },
      { name: 'retuneMs', defaultValue: 12, minValue: 0, maxValue: 120 },
      { name: 'keyRoot', defaultValue: 5, minValue: 0, maxValue: 11 },
      { name: 'scaleMode', defaultValue: 1, minValue: 0, maxValue: 1 }, // 0=major, 1=minor
      { name: 'gateThresholdDb', defaultValue: -48, minValue: -80, maxValue: -10 },
      { name: 'formantBias', defaultValue: 0, minValue: -6, maxValue: 6 },
    ];
  }

  constructor() {
    super();
    this.bufSize = 4096;
    this.ring = new Float32Array(this.bufSize);
    this.writeIdx = 0;

    // Analysis buffer
    this.winSize = 1024;
    this.analysis = new Float32Array(this.winSize);
    this.hopCounter = 0;

    // Dual-head delay-line pitch shifter phase
    this.phase = 0;
    this.grainLen = 1024;
    this.currentRatio = 1.0;
    this.targetRatio = 1.0;
    this.gateGain = 1.0;
    this.telemetryCount = 0;
    this.lastDetectedMidi = 0;
    this.lastTargetMidi = 0;
    this.lastCents = 0;
    this.lastFreq = 0;
  }

  detectPitch(buf, sr) {
    let rms = 0;
    for (let i = 0; i < buf.length; i++) rms += buf[i] * buf[i];
    rms = Math.sqrt(rms / buf.length);
    if (rms < 0.012) return { freq: 0, rms };

    const minLag = Math.max(20, Math.floor(sr / 920));
    const maxLag = Math.min(buf.length / 2 - 1, Math.floor(sr / 75));
    let bestLag = -1;
    let bestCorr = 0;

    for (let lag = minLag; lag <= maxLag; lag++) {
      let num = 0;
      let den = 0;
      const len = buf.length >> 1;
      for (let i = 0; i < len; i += 2) {
        const a = buf[i];
        const b = buf[i + lag];
        num += a * b;
        den += a * a + b * b;
      }
      const r = (2 * num) / (den + 1e-9);
      if (r > bestCorr) {
        bestCorr = r;
        bestLag = lag;
      }
    }
    if (bestCorr < 0.62 || bestLag <= 0) return { freq: 0, rms };
    return { freq: sr / bestLag, rms };
  }

  snapToScale(midiFloat, rootIdx, isMinor) {
    const intervals = isMinor ? SCALE_INTERVALS.minor : SCALE_INTERVALS.major;
    const rounded = Math.round(midiFloat);
    let bestMidi = rounded;
    let bestDist = 99;
    for (let d = -6; d <= 6; d++) {
      const cand = rounded + d;
      const pc = (((cand - rootIdx) % 12) + 12) % 12;
      if (intervals.includes(pc) && Math.abs(cand - midiFloat) < bestDist) {
        bestDist = Math.abs(cand - midiFloat);
        bestMidi = cand;
      }
    }
    return bestMidi;
  }

  readInterpolated(delaySamples) {
    let idx = this.writeIdx - delaySamples;
    while (idx < 0) idx += this.bufSize;
    idx %= this.bufSize;
    const i0 = Math.floor(idx);
    const i1 = (i0 + 1) % this.bufSize;
    const frac = idx - i0;
    return this.ring[i0] * (1 - frac) + this.ring[i1] * frac;
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || !input[0] || !output || !output[0]) return true;

    const inCh = input[0];
    const outCh = output[0];
    const outChR = output[1];

    const enabled = parameters.enabled[0] > 0.5;
    const strength = parameters.strength[0];
    const retuneMs = Math.max(0.5, parameters.retuneMs[0]);
    const keyRoot = Math.round(parameters.keyRoot[0]) % 12;
    const isMinor = parameters.scaleMode[0] > 0.5;
    const gateDb = parameters.gateThresholdDb[0];
    const gateLin = Math.pow(10, gateDb / 20);
    const formantBias = parameters.formantBias[0];

    const smoothCoeff = Math.exp(-1 / ((retuneMs / 1000) * sampleRate + 1));

    for (let i = 0; i < inCh.length; i++) {
      const s = inCh[i];

      // RMS-style smooth noise gate
      const absS = Math.abs(s);
      const targetGate = absS >= gateLin ? 1.0 : 0.04;
      const gCoeff = targetGate > this.gateGain ? 0.018 : 0.0012;
      this.gateGain += (targetGate - this.gateGain) * gCoeff;
      const gated = s * this.gateGain;

      // Write into circular ring buffer
      this.ring[this.writeIdx] = gated;
      this.writeIdx = (this.writeIdx + 1) % this.bufSize;

      // Copy into analysis window every 256 samples
      this.hopCounter++;
      if (this.hopCounter >= 256) {
        this.hopCounter = 0;
        for (let k = 0; k < this.winSize; k++) {
          let ri = (this.writeIdx - this.winSize + k + this.bufSize) % this.bufSize;
          this.analysis[k] = this.ring[ri];
        }
        const det = this.detectPitch(this.analysis, sampleRate);
        if (det.freq > 0) {
          const midiFloat = 69 + 12 * Math.log2(det.freq / 440);
          const snappedMidi = this.snapToScale(midiFloat, keyRoot, isMinor);
          const semitoneDiff = (snappedMidi - midiFloat) * strength + formantBias * 0.12;
          const clamped = Math.max(-6, Math.min(6, semitoneDiff));
          this.targetRatio = enabled ? Math.pow(2, clamped / 12) : 1.0;

          this.lastFreq = det.freq;
          this.lastDetectedMidi = midiFloat;
          this.lastTargetMidi = snappedMidi;
          this.lastCents = Math.round((midiFloat - Math.round(midiFloat)) * 100);
        } else {
          this.targetRatio = 1.0;
          this.lastFreq = 0;
        }

        this.telemetryCount++;
        if (this.telemetryCount >= 4) {
          this.telemetryCount = 0;
          this.port.postMessage({
            freq: this.lastFreq,
            midi: this.lastDetectedMidi,
            targetMidi: this.lastTargetMidi,
            cents: this.lastCents,
            ratio: this.currentRatio,
          });
        }
      }

      // Smooth pitch shift ratio using retune speed
      this.currentRatio += (this.targetRatio - this.currentRatio) * (1 - smoothCoeff * 0.96);

      let y = gated;
      if (enabled && Math.abs(this.currentRatio - 1.0) > 0.002) {
        const delta = 1.0 - this.currentRatio;
        this.phase = (this.phase + delta / this.grainLen) % 1.0;
        if (this.phase < 0) this.phase += 1.0;
        const p2 = (this.phase + 0.5) % 1.0;

        // Raised-cosine Hann crossfade between two tap heads
        const w1 = 0.5 - 0.5 * Math.cos(2 * Math.PI * this.phase);
        const w2 = 0.5 - 0.5 * Math.cos(2 * Math.PI * p2);

        const s1 = this.readInterpolated(16 + this.phase * this.grainLen);
        const s2 = this.readInterpolated(16 + p2 * this.grainLen);
        y = s1 * w1 + s2 * w2;
      }

      outCh[i] = y;
      if (outChR) outChR[i] = y;
    }

    return true;
  }
}

registerProcessor('pitch-shift-processor', PitchShiftProcessor);
