import { Mp3Encoder } from '@breezystack/lamejs';
import { MUSICAL_KEYS, SCALE_INTERVALS } from './audioPresets';
import pitchShiftWorkletSource from './pitchShiftWorklet.js?raw';
import type { ScaleMode, StudioProject, StudioTrack, VocalPreset } from '../types/models';

const KS_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KS_MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

export interface PitchTelemetry {
  freq: number;
  midi: number;
  targetMidi: number;
  note: string;
  targetNote: string;
  cents: number;
  ratio: number;
}

export function midiToNoteName(midi: number): string {
  const m = Math.round(midi);
  const name = MUSICAL_KEYS[((m % 12) + 12) % 12];
  return `${name}${Math.floor(m / 12) - 1}`;
}

export function snapMidiToScale(midiFloat: number, keyRoot: string, mode: ScaleMode): number {
  const rootIdx = Math.max(0, MUSICAL_KEYS.indexOf(keyRoot as (typeof MUSICAL_KEYS)[number]));
  const intervals = SCALE_INTERVALS[mode];
  const rounded = Math.round(midiFloat);
  let bestMidi = rounded;
  let bestDist = 99;
  for (let d = -6; d <= 6; d++) {
    const cand = rounded + d;
    const pc = (((cand - rootIdx) % 12) + 12) % 12;
    if ((intervals as readonly number[]).includes(pc) && Math.abs(cand - midiFloat) < bestDist) {
      bestDist = Math.abs(cand - midiFloat);
      bestMidi = cand;
    }
  }
  return bestMidi;
}

export function computeWaveformPeaks(buffer: AudioBuffer, buckets = 160): number[] {
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;
  const blockSize = Math.max(1, Math.floor(ch0.length / buckets));
  const raw: number[] = [];
  let maxPeak = 0.001;
  for (let i = 0; i < buckets; i++) {
    const start = i * blockSize;
    const end = Math.min(ch0.length, start + blockSize);
    const step = Math.max(1, Math.floor((end - start) / 48));
    let peak = 0;
    for (let j = start; j < end; j += step) {
      const v = ch1 ? 0.5 * (Math.abs(ch0[j]) + Math.abs(ch1[j])) : Math.abs(ch0[j]);
      if (v > peak) peak = v;
    }
    raw.push(peak);
    if (peak > maxPeak) maxPeak = peak;
  }
  return raw.map((v) => Number((v / maxPeak).toFixed(3)));
}

export function detectKeyFromSamples(
  samples: Float32Array,
  sampleRate: number
): { key: string; scale: ScaleMode; confidence: number } {
  const targetLen = Math.min(samples.length, sampleRate * 6);
  const startOffset = Math.floor(Math.max(0, (samples.length - targetLen) * 0.25));
  const chroma = new Float64Array(12);
  const frameSize = 4096;
  const frames = Math.max(1, Math.min(10, Math.floor(targetLen / frameSize)));

  const noteFreqs: { pitch: number; coeff: number }[] = [];
  for (let midi = 36; midi <= 83; midi++) {
    const freq = 440 * Math.pow(2, (midi - 69) / 12);
    noteFreqs.push({ pitch: midi % 12, coeff: 2 * Math.cos((2 * Math.PI * freq) / sampleRate) });
  }

  for (let f = 0; f < frames; f++) {
    const offset = startOffset + f * frameSize;
    const avail = Math.min(frameSize, samples.length - offset);
    if (avail < 512) break;
    for (const nf of noteFreqs) {
      let s0 = 0;
      let s1 = 0;
      let s2 = 0;
      for (let i = 0; i < avail; i++) {
        const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / avail);
        s0 = samples[offset + i] * w + nf.coeff * s1 - s2;
        s2 = s1;
        s1 = s0;
      }
      const pwr = s1 * s1 + s2 * s2 - nf.coeff * s1 * s2;
      chroma[nf.pitch] += Math.sqrt(Math.max(0, pwr));
    }
  }

  const cMean = chroma.reduce((a, b) => a + b, 0) / 12;
  const corr = (profile: number[], shift: number) => {
    const pMean = profile.reduce((a, b) => a + b, 0) / 12;
    let num = 0;
    let d1 = 0;
    let d2 = 0;
    for (let i = 0; i < 12; i++) {
      const x = chroma[(i + shift) % 12] - cMean;
      const y = profile[i] - pMean;
      num += x * y;
      d1 += x * x;
      d2 += y * y;
    }
    return num / Math.sqrt(Math.max(1e-9, d1 * d2));
  };

  let best: { key: string; scale: ScaleMode; score: number } = { key: 'C', scale: 'minor', score: -2 };
  for (let shift = 0; shift < 12; shift++) {
    const maj = corr(KS_MAJOR, shift);
    if (maj > best.score) best = { key: MUSICAL_KEYS[shift], scale: 'major', score: maj };
    const min = corr(KS_MINOR, shift);
    if (min > best.score) best = { key: MUSICAL_KEYS[shift], scale: 'minor', score: min };
  }
  return {
    key: best.key,
    scale: best.scale,
    confidence: Math.max(55, Math.min(99, Math.round(68 + best.score * 30))),
  };
}

export function detectBPMFromBuffer(buffer: AudioBuffer): number {
  const sr = buffer.sampleRate;
  const data = buffer.getChannelData(0);
  const hop = 512;
  const maxLen = Math.min(data.length, sr * 18);
  const frames = Math.floor(maxLen / hop);
  if (frames < 16) return 120;
  const env = new Float32Array(frames);
  let prev = 0;
  for (let f = 0; f < frames; f++) {
    let e = 0;
    const start = f * hop;
    for (let i = 0; i < hop; i += 4) e += data[start + i] * data[start + i];
    e = Math.sqrt(e / (hop / 4));
    env[f] = Math.max(0, e - prev);
    prev = e * 0.85;
  }
  let bestBpm = 120;
  let bestScore = -1;
  for (let bpm = 78; bpm <= 172; bpm++) {
    const ilag = Math.round((60 / bpm) * (sr / hop));
    let score = 0;
    for (let i = 0; i < frames - ilag; i++) score += env[i] * env[i + ilag];
    if (score > bestScore) {
      bestScore = score;
      bestBpm = bpm;
    }
  }
  return bestBpm;
}

export function createDistortionCurve(amount: number): Float32Array<ArrayBuffer> {
  const k = Math.max(0, amount) * 1.4;
  const n = 1024;
  const curve = new Float32Array(n) as Float32Array<ArrayBuffer>;
  if (k < 0.01) {
    for (let i = 0; i < n; i++) curve[i] = (i * 2) / n - 1;
    return curve;
  }
  const deg = Math.PI / 180;
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = ((3 + k) * x * 20 * deg) / (Math.PI + k * Math.abs(x));
  }
  return curve;
}

export function createLimiterCurve(ceilingDb: number): Float32Array<ArrayBuffer> {
  const ceiling = Math.pow(10, ceilingDb / 20);
  const n = 2048;
  const curve = new Float32Array(n) as Float32Array<ArrayBuffer>;
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    const ax = Math.abs(x);
    if (ax <= ceiling * 0.85) curve[i] = x;
    else {
      const sign = x < 0 ? -1 : 1;
      const over = (ax - ceiling * 0.85) / (1 - ceiling * 0.85 + 1e-6);
      curve[i] = sign * (ceiling * 0.85 + Math.tanh(over * 2.2) * (ceiling * 0.15));
    }
  }
  return curve;
}

function generateReverbImpulse(ctx: BaseAudioContext, duration = 1.9, decay = 2.6): AudioBuffer {
  const rate = ctx.sampleRate;
  const length = Math.floor(rate * duration);
  const impulse = ctx.createBuffer(2, length, rate);
  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, decay) * 0.65;
    }
  }
  return impulse;
}

export function encodeWavBlob(
  channels: Float32Array[],
  sampleRate: number,
  bitDepth: 16 | 24 = 24
): Blob {
  const numChannels = Math.min(2, channels.length);
  const length = channels[0].length;
  const bytesPerSample = bitDepth / 8;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = length * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeStr = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  if (bitDepth === 16) {
    for (let i = 0; i < length; i++) {
      for (let c = 0; c < numChannels; c++) {
        const s = Math.max(-1, Math.min(1, channels[c][i]));
        view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
        offset += 2;
      }
    }
  } else {
    for (let i = 0; i < length; i++) {
      for (let c = 0; c < numChannels; c++) {
        const s = Math.max(-1, Math.min(1, channels[c][i]));
        const val = Math.round(s * 0x7fffff);
        view.setUint8(offset, val & 0xff);
        view.setUint8(offset + 1, (val >> 8) & 0xff);
        view.setUint8(offset + 2, (val >> 16) & 0xff);
        offset += 3;
      }
    }
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

export function encodeMp3Blob(buffer: AudioBuffer, kbps = 192): Blob {
  const numChannels = Math.min(2, buffer.numberOfChannels);
  const encoder = new Mp3Encoder(numChannels, buffer.sampleRate, kbps);
  const left = buffer.getChannelData(0);
  const right = numChannels > 1 ? buffer.getChannelData(1) : left;
  const toInt16 = (arr: Float32Array) => {
    const out = new Int16Array(arr.length);
    for (let i = 0; i < arr.length; i++) {
      const s = Math.max(-1, Math.min(1, arr[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  };
  const l16 = toInt16(left);
  const r16 = toInt16(right);
  const blockSize = 1152;
  const chunks: Uint8Array[] = [];
  for (let i = 0; i < l16.length; i += blockSize) {
    const lChunk = l16.subarray(i, i + blockSize);
    const mp3buf = numChannels === 2 ? encoder.encodeBuffer(lChunk, r16.subarray(i, i + blockSize)) : encoder.encodeBuffer(lChunk);
    if (mp3buf.length > 0) chunks.push(new Uint8Array(mp3buf));
  }
  const flush = encoder.flush();
  if (flush.length > 0) chunks.push(new Uint8Array(flush));
  return new Blob(chunks as BlobPart[], { type: 'audio/mpeg' });
}

/**
 * Generates a real stereo 4-bar 808 trap beat loop buffer matched to the
 * project's BPM and musical key/scale (kick, 808 sub bass, snare/clap,
 * 16th-note hi-hats, and atmospheric minor/major pad chord).
 */
export function synthesizeBeatLoop(
  bpm: number,
  musicalKey: string,
  scale: ScaleMode,
  sampleRate = 44100
): { channels: [Float32Array, Float32Array]; durationSec: number; wavBlob: Blob; peaks: number[] } {
  const safeBpm = Math.max(70, Math.min(200, bpm || 140));
  const beatSec = 60 / safeBpm;
  const totalBeats = 16; // 4 bars in 4/4
  const durationSec = totalBeats * beatSec;
  const totalSamples = Math.floor(durationSec * sampleRate);
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);

  const rootIdx = Math.max(0, MUSICAL_KEYS.indexOf(musicalKey as (typeof MUSICAL_KEYS)[number]));
  const rootMidi = 36 + rootIdx; // C2..B2 range for 808 sub
  const intervals = SCALE_INTERVALS[scale];
  const midiToHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
  const bassNotes = [rootMidi, rootMidi, rootMidi + intervals[5] - 12, rootMidi + intervals[4] - 12];
  const chordMidis = [rootMidi + 24, rootMidi + 24 + intervals[2], rootMidi + 24 + intervals[4]];

  // Subtle deterministic PRNG for hi-hat & snare noise
  let seed = 1337 + rootIdx * 97 + safeBpm;
  const noise = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  // Pad chord bed
  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    const barPos = (t / (beatSec * 4)) % 1;
    const env = Math.sin(Math.PI * barPos) * 0.11;
    let padL = 0;
    let padR = 0;
    for (let c = 0; c < chordMidis.length; c++) {
      const hz = midiToHz(chordMidis[c]);
      padL += Math.sin(2 * Math.PI * hz * t) * env;
      padR += Math.sin(2 * Math.PI * (hz * 1.003) * t + 0.6) * env;
    }
    left[i] += padL * 0.45;
    right[i] += padR * 0.45;
  }

  // Trigger 808 kicks + sub bass on trap pattern (beats 0, 1.5, 2.5, 4, 6.5, 8, 9.5, 10.5, 12, 14.5)
  const kickBeats = [0, 1.5, 2.5, 4, 6.5, 8, 9.5, 10.5, 12, 14.5];
  kickBeats.forEach((b) => {
    const start = Math.floor(b * beatSec * sampleRate);
    const barIdx = Math.floor(b / 4) % bassNotes.length;
    const subHz = midiToHz(bassNotes[barIdx]);
    const len = Math.floor(Math.min(0.55 * sampleRate, totalSamples - start));
    let phase = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sampleRate;
      const pitchEnv = 1 + 2.8 * Math.exp(-t * 36);
      phase += (2 * Math.PI * subHz * pitchEnv) / sampleRate;
      const amp = Math.exp(-t * 5.2) * 0.56;
      const s = Math.tanh(Math.sin(phase) * 1.5) * amp;
      left[start + i] += s;
      right[start + i] += s;
    }
  });

  // Snares / claps on beats 2, 6, 10, 14 (half-time trap backbeat)
  [2, 6, 10, 14].forEach((b) => {
    const start = Math.floor(b * beatSec * sampleRate);
    const len = Math.floor(Math.min(0.22 * sampleRate, totalSamples - start));
    for (let i = 0; i < len; i++) {
      const t = i / sampleRate;
      const env = Math.exp(-t * 22);
      const tone = Math.sin(2 * Math.PI * 190 * t) * Math.exp(-t * 35) * 0.25;
      const n = noise() * env * 0.34;
      left[start + i] += n + tone;
      right[start + i] += n * 0.92 + tone;
    }
  });

  // Crisp 8th + trap roll hi-hats
  for (let step = 0; step < totalBeats * 2; step++) {
    const start = Math.floor((step * 0.5) * beatSec * sampleRate);
    const len = Math.floor(Math.min(0.055 * sampleRate, totalSamples - start));
    const accent = step % 2 === 0 ? 0.16 : 0.09;
    let prev = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sampleRate;
      const raw = noise();
      const hp = raw - prev * 0.88;
      prev = raw;
      const hat = hp * Math.exp(-t * 68) * accent;
      left[start + i] += hat * (step % 2 === 0 ? 0.85 : 1.1);
      right[start + i] += hat * (step % 2 === 0 ? 1.1 : 0.85);
    }
  }

  // Soft-clip master & compute 160 peaks
  for (let i = 0; i < totalSamples; i++) {
    left[i] = Math.tanh(left[i]);
    right[i] = Math.tanh(right[i]);
  }
  const buckets = 160;
  const blockSize = Math.max(1, Math.floor(totalSamples / buckets));
  const peaks: number[] = [];
  let maxP = 0.001;
  for (let i = 0; i < buckets; i++) {
    let p = 0;
    const s0 = i * blockSize;
    const s1 = Math.min(totalSamples, s0 + blockSize);
    for (let j = s0; j < s1; j += Math.max(1, Math.floor((s1 - s0) / 32))) {
      const v = Math.abs(left[j]);
      if (v > p) p = v;
    }
    peaks.push(p);
    if (p > maxP) maxP = p;
  }
  const normPeaks = peaks.map((v) => Number((v / maxP).toFixed(3)));
  const wavBlob = encodeWavBlob([left, right], sampleRate, 16);
  return { channels: [left, right], durationSec, wavBlob, peaks: normPeaks };
}

export class StudioAudioEngine {
  public ctx: AudioContext | null = null;
  public workletReady = false;
  private reverbBuffer: AudioBuffer | null = null;
  private masterBus: GainNode | null = null;
  private analyserL: AnalyserNode | null = null;
  private analyserR: AnalyserNode | null = null;
  private activeSources: AudioBufferSourceNode[] = [];
  private trackBuffers = new Map<string, AudioBuffer>();
  private mediaStream: MediaStream | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private recChunks: BlobPart[] = [];
  private monitorWorklet: AudioWorkletNode | null = null;
  private monitorGain: GainNode | null = null;
  public isPlaying = false;
  public isRecording = false;
  public loopEnabled = true;
  public playStartTime = 0;
  public pauseOffset = 0;
  public duration = 12;
  public onPitch?: (p: PitchTelemetry) => void;

  async ensureContext(): Promise<AudioContext> {
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AC({ latencyHint: 'interactive' });
      this.masterBus = this.ctx.createGain();
      const splitter = this.ctx.createChannelSplitter(2);
      this.analyserL = this.ctx.createAnalyser();
      this.analyserR = this.ctx.createAnalyser();
      this.analyserL.fftSize = 256;
      this.analyserR.fftSize = 256;
      this.masterBus.connect(splitter);
      splitter.connect(this.analyserL, 0);
      splitter.connect(this.analyserR, 1);
      this.masterBus.connect(this.ctx.destination);
      this.reverbBuffer = generateReverbImpulse(this.ctx);
      if (this.ctx.audioWorklet) {
        let blobUrl: string | null = null;
        try {
          blobUrl = URL.createObjectURL(
            new Blob([pitchShiftWorkletSource], { type: 'application/javascript' })
          );
          await this.ctx.audioWorklet.addModule(blobUrl);
          this.workletReady = true;
        } catch {
          this.workletReady = false;
        } finally {
          if (blobUrl) URL.revokeObjectURL(blobUrl);
        }
      }
    }
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    return this.ctx;
  }

  setTrackBuffer(trackId: string, buf: AudioBuffer) {
    this.trackBuffers.set(trackId, buf);
  }

  getTrackBuffer(trackId: string): AudioBuffer | undefined {
    return this.trackBuffers.get(trackId);
  }

  async decodeBlob(blob: Blob): Promise<AudioBuffer> {
    const ctx = await this.ensureContext();
    const arr = await blob.arrayBuffer();
    return ctx.decodeAudioData(arr);
  }

  private buildVocalChain(
    ctx: BaseAudioContext,
    preset: VocalPreset,
    project: StudioProject,
    trackVol: number,
    panVal: number,
    destination: AudioNode,
    reverbBuf: AudioBuffer
  ): { input: AudioNode; worklet?: AudioWorkletNode } {
    const input = ctx.createGain();
    let chainHead: AudioNode = input;
    let worklet: AudioWorkletNode | undefined;

    if (ctx === this.ctx && this.workletReady) {
      try {
        worklet = new AudioWorkletNode(ctx, 'pitch-shift-processor');
        this.applyWorkletParams(worklet, project, preset);
        worklet.port.onmessage = (e) => {
          const d = e.data;
          if (d && d.freq > 0 && this.onPitch) {
            this.onPitch({
              freq: d.freq,
              midi: d.midi,
              targetMidi: d.targetMidi,
              note: midiToNoteName(d.midi),
              targetNote: midiToNoteName(d.targetMidi),
              cents: d.cents,
              ratio: d.ratio,
            });
          }
        };
        chainHead.connect(worklet);
        chainHead = worklet;
      } catch {
        // Fallback smoothly without worklet
      }
    }

    const hpf = ctx.createBiquadFilter();
    hpf.type = 'highpass';
    hpf.frequency.value = preset.hpfHz;

    const low = ctx.createBiquadFilter();
    low.type = 'lowshelf';
    low.frequency.value = 180;
    low.gain.value = preset.lowGain;

    const mid = ctx.createBiquadFilter();
    mid.type = 'peaking';
    mid.frequency.value = 2600;
    mid.Q.value = 1.2;
    mid.gain.value = preset.midGain;

    const deEss = ctx.createBiquadFilter();
    deEss.type = 'peaking';
    deEss.frequency.value = 6500;
    deEss.Q.value = 4.2;
    deEss.gain.value = preset.deEssDb;

    const air = ctx.createBiquadFilter();
    air.type = 'highshelf';
    air.frequency.value = 9500;
    air.gain.value = preset.airGain;

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = preset.compThreshold;
    comp.ratio.value = preset.compRatio;
    comp.attack.value = 0.008;
    comp.release.value = 0.11;

    const sat = ctx.createWaveShaper();
    sat.curve = createDistortionCurve(preset.drive);

    const out = ctx.createGain();
    out.gain.value = trackVol;

    const pan = ctx.createStereoPanner();
    pan.pan.value = panVal;

    chainHead.connect(hpf).connect(low).connect(mid).connect(deEss).connect(air).connect(comp).connect(sat);
    sat.connect(out);

    // Stereo Delay
    const delay = ctx.createDelay(1.0);
    delay.delayTime.value = 0.27;
    const fb = ctx.createGain();
    fb.gain.value = 0.34;
    const dlp = ctx.createBiquadFilter();
    dlp.type = 'lowpass';
    dlp.frequency.value = 3400;
    const dWet = ctx.createGain();
    dWet.gain.value = preset.delayMix;
    sat.connect(delay).connect(dlp).connect(dWet).connect(out);
    dlp.connect(fb).connect(delay);

    // Algorithmic Reverb
    const verb = ctx.createConvolver();
    verb.buffer = reverbBuf;
    const vWet = ctx.createGain();
    vWet.gain.value = preset.reverbMix;
    sat.connect(verb).connect(vWet).connect(out);

    out.connect(pan).connect(destination);
    return { input, worklet };
  }

  applyWorkletParams(node: AudioWorkletNode | null, project: StudioProject, preset: VocalPreset) {
    if (!node || !this.ctx) return;
    const t = this.ctx.currentTime;
    const keyIdx = Math.max(0, MUSICAL_KEYS.indexOf(project.musicalKey as (typeof MUSICAL_KEYS)[number]));
    node.parameters.get('enabled')?.setValueAtTime(project.autotuneEnabled ? 1 : 0, t);
    node.parameters.get('strength')?.setValueAtTime(project.autotuneStrength / 100, t);
    node.parameters.get('retuneMs')?.setValueAtTime(project.autotuneRetuneMs, t);
    node.parameters.get('keyRoot')?.setValueAtTime(keyIdx, t);
    node.parameters.get('scaleMode')?.setValueAtTime(project.musicalScale === 'minor' ? 1 : 0, t);
    node.parameters.get('gateThresholdDb')?.setValueAtTime(project.gateThresholdDb ?? preset.gateThresholdDb, t);
    node.parameters.get('formantBias')?.setValueAtTime(project.formantBias ?? preset.formantBias, t);
  }

  getCurrentTime(): number {
    if (!this.isPlaying || !this.ctx) return this.pauseOffset;
    const pos = this.pauseOffset + (this.ctx.currentTime - this.playStartTime);
    return this.loopEnabled && this.duration > 0 ? pos % this.duration : Math.min(pos, this.duration);
  }

  async playProject(project: StudioProject, preset: VocalPreset, offset?: number) {
    const ctx = await this.ensureContext();
    this.stopSources();
    if (offset !== undefined) this.pauseOffset = Math.max(0, offset);

    const activeTracks = project.tracks.filter((t) => this.trackBuffers.has(t.id));
    if (activeTracks.length === 0) return;

    this.duration = Math.max(
      ...activeTracks.map((t) => {
        const b = this.trackBuffers.get(t.id)!;
        return Math.max(0.5, b.duration * (t.trimEnd - t.trimStart || 1));
      }),
      2
    );
    if (this.pauseOffset >= this.duration) this.pauseOffset = 0;

    const anySolo = project.tracks.some((t) => t.solo);
    this.playStartTime = ctx.currentTime;
    this.isPlaying = true;

    activeTracks.forEach((track) => {
      const buf = this.trackBuffers.get(track.id)!;
      const muted = track.muted || (anySolo && !track.solo);
      const busVol = track.kind === 'beat' ? project.beatVolume : project.vocalVolume;
      const finalVol = muted ? 0 : track.volume * busVol;
      const startSec = buf.duration * (track.trimStart || 0);
      const endSec = buf.duration * (track.trimEnd || 1);
      const segDur = Math.max(0.1, endSec - startSec);
      const playOff = startSec + (this.pauseOffset % segDur);

      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = this.loopEnabled;
      src.loopStart = startSec;
      src.loopEnd = endSec;

      if (track.kind === 'beat') {
        const g = ctx.createGain();
        g.gain.value = finalVol;
        const pan = ctx.createStereoPanner();
        pan.pan.value = track.pan || 0;
        src.connect(g).connect(pan).connect(this.masterBus!);
      } else {
        const chain = this.buildVocalChain(ctx, preset, project, finalVol, track.pan || 0, this.masterBus!, this.reverbBuffer!);
        src.connect(chain.input);
      }
      src.start(0, playOff);
      this.activeSources.push(src);
    });
  }

  private stopSources() {
    this.activeSources.forEach((s) => {
      try { s.stop(); } catch { /* ignore */ }
      try { s.disconnect(); } catch { /* ignore */ }
    });
    this.activeSources = [];
  }

  pause() {
    if (!this.isPlaying) return;
    this.pauseOffset = this.getCurrentTime();
    this.isPlaying = false;
    this.stopSources();
  }

  stop() {
    this.isPlaying = false;
    this.pauseOffset = 0;
    this.stopSources();
  }

  getStereoLevels(): { l: number; r: number } {
    if (!this.analyserL || !this.analyserR) return { l: 0, r: 0 };
    const dl = new Float32Array(this.analyserL.fftSize);
    const dr = new Float32Array(this.analyserR.fftSize);
    this.analyserL.getFloatTimeDomainData(dl);
    this.analyserR.getFloatTimeDomainData(dr);
    let sl = 0;
    let sr = 0;
    for (let i = 0; i < dl.length; i++) {
      sl += dl[i] * dl[i];
      sr += dr[i] * dr[i];
    }
    return {
      l: Math.min(1, Math.sqrt(sl / dl.length) * 2.8),
      r: Math.min(1, Math.sqrt(sr / dr.length) * 2.8),
    };
  }

  async startRecording(project: StudioProject, preset: VocalPreset) {
    const ctx = await this.ensureContext();
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone recording requires HTTPS or localhost.');
    }
    this.mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: project.headphoneMode
        ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
        : true,
    });

    // Optional live low-latency headphone monitoring through AudioWorklet
    if (project.lowLatencyMonitor && this.workletReady) {
      try {
        const micSrc = ctx.createMediaStreamSource(this.mediaStream);
        this.monitorWorklet = new AudioWorkletNode(ctx, 'pitch-shift-processor');
        this.applyWorkletParams(this.monitorWorklet, project, preset);
        this.monitorWorklet.port.onmessage = (e) => {
          const d = e.data;
          if (d && d.freq > 0 && this.onPitch) {
            this.onPitch({
              freq: d.freq, midi: d.midi, targetMidi: d.targetMidi,
              note: midiToNoteName(d.midi), targetNote: midiToNoteName(d.targetMidi),
              cents: d.cents, ratio: d.ratio,
            });
          }
        };
        this.monitorGain = ctx.createGain();
        this.monitorGain.gain.value = 0.65;
        micSrc.connect(this.monitorWorklet).connect(this.monitorGain).connect(ctx.destination);
      } catch { /* ignore monitor error */ }
    }

    this.recChunks = [];
    const preferredTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/aac'];
    const supportedMime =
      typeof MediaRecorder.isTypeSupported === 'function'
        ? preferredTypes.find((t) => MediaRecorder.isTypeSupported(t))
        : undefined;
    this.mediaRecorder = supportedMime
      ? new MediaRecorder(this.mediaStream, { mimeType: supportedMime })
      : new MediaRecorder(this.mediaStream);
    this.mediaRecorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) this.recChunks.push(ev.data);
    };
    this.mediaRecorder.start(250);
    this.isRecording = true;
    await this.playProject(project, preset, this.pauseOffset);
  }

  async stopRecording(): Promise<{ blob: Blob; buffer: AudioBuffer; peaks: number[] } | null> {
    if (!this.isRecording || !this.mediaRecorder) return null;
    return new Promise((resolve, reject) => {
      const mr = this.mediaRecorder!;
      mr.onstop = async () => {
        this.isRecording = false;
        this.stop();
        try { this.monitorWorklet?.disconnect(); this.monitorGain?.disconnect(); } catch { /* ignore */ }
        this.monitorWorklet = null;
        this.monitorGain = null;
        this.mediaStream?.getTracks().forEach((t) => t.stop());
        this.mediaStream = null;
        try {
          const blob = new Blob(this.recChunks, { type: mr.mimeType || 'audio/mp4' });
          const buffer = await this.decodeBlob(blob);
          resolve({ blob, buffer, peaks: computeWaveformPeaks(buffer, 160) });
        } catch (err) {
          reject(err);
        }
      };
      mr.stop();
    });
  }

  async exportProject(
    project: StudioProject,
    preset: VocalPreset,
    format: 'wav' | 'mp3',
    bitDepth: 16 | 24 = 24
  ): Promise<Blob> {
    const valid = project.tracks.filter((t) => !t.muted && this.trackBuffers.has(t.id));
    if (valid.length === 0) throw new Error('No unmuted audio tracks to export.');
    const sr = 44100;
    const totalDur = Math.max(
      ...valid.map((t) => {
        const b = this.trackBuffers.get(t.id)!;
        return Math.max(0.5, b.duration * ((t.trimEnd || 1) - (t.trimStart || 0)));
      })
    );
    const offline = new OfflineAudioContext(2, Math.ceil(totalDur * sr), sr);
    const reverbBuf = generateReverbImpulse(offline);

    const masterComp = offline.createDynamicsCompressor();
    masterComp.threshold.value = -14;
    masterComp.ratio.value = 2.8;
    const limiter = offline.createWaveShaper();
    limiter.curve = createLimiterCurve(preset.masterCeilingDb);
    masterComp.connect(limiter).connect(offline.destination);

    valid.forEach((t: StudioTrack) => {
      const buf = this.trackBuffers.get(t.id)!;
      const src = offline.createBufferSource();
      src.buffer = buf;
      const startSec = buf.duration * (t.trimStart || 0);
      const segDur = Math.max(0.1, buf.duration * ((t.trimEnd || 1) - (t.trimStart || 0)));
      const vol = t.volume * (t.kind === 'beat' ? project.beatVolume : project.vocalVolume);

      if (t.kind === 'beat') {
        const g = offline.createGain();
        g.gain.value = vol;
        src.connect(g).connect(masterComp);
      } else {
        const chain = this.buildVocalChain(offline, preset, project, vol, t.pan || 0, masterComp, reverbBuf);
        src.connect(chain.input);
      }
      src.start(0, startSec, segDur);
    });

    const rendered = await offline.startRendering();
    if (format === 'mp3') return encodeMp3Blob(rendered, 192);
    return encodeWavBlob([rendered.getChannelData(0), rendered.getChannelData(1)], rendered.sampleRate, bitDepth);
  }
}
