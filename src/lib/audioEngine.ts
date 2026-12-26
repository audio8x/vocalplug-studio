import { Mp3Encoder } from '@breezystack/lamejs';
import { MPEGDecoder } from 'mpg123-decoder';
import { BUILTIN_VOCAL_PRESETS, MUSICAL_KEYS, SCALE_INTERVALS } from './audioPresets';
import pcmRecorderWorkletSource from './pcmRecorderWorklet.js?raw';
import pitchShiftWorkletSource from './pitchShiftWorklet.js?raw';
import type { AudioClip, ScaleMode, StudioProject, StudioTrack, VocalPreset } from '../types/models';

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

export interface DecodeResult {
  buffer: AudioBuffer;
  method: 'native' | 'wav-js' | 'mp3-stripped-native' | 'mp3-wasm';
  container: string;
  durationSec: number;
  sampleRate: number;
  channels: number;
}

export interface AudioInputDeviceInfo {
  deviceId: string;
  label: string;
  isLikelyHeadset: boolean;
}

export interface RecordingResult {
  blob: Blob;
  buffer: AudioBuffer;
  peaks: number[];
  startSec: number;
  durationSec: number;
  latencyAppliedMs: number;
  captureMethod: 'worklet-pcm' | 'script-pcm';
}

export interface AudioDiagnosticsReport {
  userAgent: string;
  isIOS: boolean;
  isSafari: boolean;
  isSecureContext: boolean;
  audioContextState: string;
  sampleRate: number;
  baseLatencyMs: number;
  outputLatencyMs: number;
  autoLatencyMs: number;
  pitchWorkletReady: boolean;
  recorderWorkletReady: boolean;
  mediaDevicesSupported: boolean;
  supportedRecorderMimes: string[];
  preferredRecorderMime: string;
  wasmMp3Ready: boolean;
  wavDecodeOk: boolean;
  inputDevices: AudioInputDeviceInfo[];
}

export function formatAudioError(err: unknown, fallback = 'Unknown audio error'): string {
  if (err == null) return `${fallback} (browser returned null — common in Safari when decoding unsupported or malformed audio headers)`;
  if (typeof err === 'string') return err.trim() || fallback;
  if (err instanceof DOMException) return `${err.name}: ${err.message || fallback}`;
  if (err instanceof Error) return err.message || err.name || fallback;
  try {
    const s = JSON.stringify(err);
    return s && s !== '{}' ? s : fallback;
  } catch {
    return fallback;
  }
}

export function detectAudioContainer(bytes: Uint8Array): string {
  if (bytes.length < 4) return 'Empty/Truncated';
  const ascii = (start: number, len: number) =>
    String.fromCharCode(...bytes.subarray(start, Math.min(bytes.length, start + len)));

  if (ascii(0, 4) === 'RIFF' && bytes.length >= 12 && ascii(8, 4) === 'WAVE') return 'WAV (RIFF)';
  if (ascii(0, 3) === 'ID3') return 'MP3 (ID3v2)';
  if (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) {
    // ADTS AAC has layer bits === 00 ((bytes[1] & 0x06) === 0)
    return (bytes[1] & 0x06) === 0 ? 'AAC (ADTS)' : 'MP3 (MPEG frame)';
  }
  if (bytes.length >= 12 && ascii(4, 4) === 'ftyp') return `M4A/MP4 (${ascii(8, 4).trim()})`;
  if (ascii(0, 4) === 'OggS') return 'OGG';
  if (ascii(0, 4) === 'fLaC') return 'FLAC';
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'WebM/Matroska';
  const headText = ascii(0, Math.min(32, bytes.length)).trimStart().toLowerCase();
  if (headText.startsWith('<!doctype') || headText.startsWith('<html') || headText.startsWith('{')) {
    return 'HTML/JSON (not audio)';
  }
  return 'Unknown binary';
}

export function stripId3AndFindMpegSync(bytes: Uint8Array): Uint8Array | null {
  let offset = 0;
  // Skip ID3v2 header if present
  if (bytes.length > 10 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    const size =
      ((bytes[6] & 0x7f) << 21) |
      ((bytes[7] & 0x7f) << 14) |
      ((bytes[8] & 0x7f) << 7) |
      (bytes[9] & 0x7f);
    const hasFooter = (bytes[5] & 0x10) !== 0;
    offset = Math.min(bytes.length, 10 + size + (hasFooter ? 10 : 0));
  }

  // Scan up to 128 KB forward for a valid MPEG Audio frame header
  const scanLimit = Math.min(bytes.length - 4, offset + 131072);
  for (let i = offset; i < scanLimit; i++) {
    if (bytes[i] === 0xff && (bytes[i + 1] & 0xe0) === 0xe0) {
      const version = (bytes[i + 1] >> 3) & 0x03;
      const layer = (bytes[i + 1] >> 1) & 0x03;
      const bitrateIdx = (bytes[i + 2] >> 4) & 0x0f;
      const sampleRateIdx = (bytes[i + 2] >> 2) & 0x03;
      if (version !== 1 && layer !== 0 && bitrateIdx !== 0 && bitrateIdx !== 15 && sampleRateIdx !== 3) {
        return i > 0 ? bytes.subarray(i) : bytes;
      }
    }
  }
  return offset > 0 && offset < bytes.length ? bytes.subarray(offset) : null;
}

/**
 * Pure-JS RIFF WAVE PCM / IEEE-float decoder (8, 16, 24, 32-bit).
 * Avoids iPhone Safari decodeAudioData failures on unusual WAV headers/chunks.
 */
export function decodeWavArrayBuffer(
  arrayBuffer: ArrayBuffer
): { channels: Float32Array[]; sampleRate: number } | null {
  if (arrayBuffer.byteLength < 44) return null;
  const view = new DataView(arrayBuffer);
  const str = (off: number, len: number) => {
    let out = '';
    for (let i = 0; i < len; i++) out += String.fromCharCode(view.getUint8(off + i));
    return out;
  };
  if (str(0, 4) !== 'RIFF' || str(8, 4) !== 'WAVE') return null;

  let audioFormat = 0;
  let numChannels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataSize = 0;

  let offset = 12;
  while (offset + 8 <= arrayBuffer.byteLength) {
    const chunkId = str(offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const bodyStart = offset + 8;

    if (chunkId === 'fmt ' && bodyStart + 16 <= arrayBuffer.byteLength) {
      audioFormat = view.getUint16(bodyStart, true);
      numChannels = view.getUint16(bodyStart + 2, true);
      sampleRate = view.getUint32(bodyStart + 4, true);
      bitsPerSample = view.getUint16(bodyStart + 14, true);
      if (audioFormat === 0xfffe && chunkSize >= 40 && bodyStart + 26 <= arrayBuffer.byteLength) {
        audioFormat = view.getUint16(bodyStart + 24, true);
      }
    } else if (chunkId === 'data') {
      dataOffset = bodyStart;
      dataSize = Math.min(chunkSize, arrayBuffer.byteLength - bodyStart);
      break;
    }

    offset = bodyStart + chunkSize + (chunkSize % 2);
  }

  if (dataOffset < 0 || numChannels < 1 || numChannels > 8 || sampleRate < 8000) return null;
  if (audioFormat !== 1 && audioFormat !== 3) return null; // PCM (1) or IEEE Float (3)

  const bytesPerSample = bitsPerSample / 8;
  if (![1, 2, 3, 4].includes(bytesPerSample)) return null;

  const frameCount = Math.floor(dataSize / (numChannels * bytesPerSample));
  if (frameCount <= 0) return null;

  const outChannels = Math.min(2, numChannels);
  const channels = Array.from({ length: outChannels }, () => new Float32Array(frameCount));

  let pos = dataOffset;
  for (let i = 0; i < frameCount; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      let sample = 0;
      if (audioFormat === 3 && bitsPerSample === 32) {
        sample = view.getFloat32(pos, true);
      } else if (bitsPerSample === 8) {
        sample = (view.getUint8(pos) - 128) / 128;
      } else if (bitsPerSample === 16) {
        sample = view.getInt16(pos, true) / 32768;
      } else if (bitsPerSample === 24) {
        const b0 = view.getUint8(pos);
        const b1 = view.getUint8(pos + 1);
        const b2 = view.getUint8(pos + 2);
        let val = b0 | (b1 << 8) | (b2 << 16);
        if (val & 0x800000) val |= ~0xffffff;
        sample = val / 8388608;
      } else if (bitsPerSample === 32) {
        sample = view.getInt32(pos, true) / 2147483648;
      }
      pos += bytesPerSample;
      if (ch < outChannels) {
        channels[ch][i] = Math.max(-1, Math.min(1, sample));
      }
    }
  }
  return { channels, sampleRate };
}

export function getSupportedRecorderMimeTypes(): string[] {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return [];
  }
  const candidates = [
    'audio/mp4',
    'audio/mp4;codecs=mp4a.40.2',
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/aac',
  ];
  return candidates.filter((m) => {
    try {
      return MediaRecorder.isTypeSupported(m);
    } catch {
      return false;
    }
  });
}

export function getTrackClips(track: StudioTrack): AudioClip[] {
  if (track.clips && track.clips.length > 0) return track.clips;
  if (track.durationSec > 0 || track.mediaKey || track.remoteUrl || track.peaks.length > 0) {
    const startFrac = Math.max(0, Math.min(0.95, track.trimStart || 0));
    const endFrac = track.trimEnd && track.trimEnd > startFrac ? Math.min(1, track.trimEnd) : 1;
    const srcDur = Math.max(0.1, track.durationSec || 0.1);
    const offsetSec = srcDur * startFrac;
    const durSec = Math.max(0.05, srcDur * (endFrac - startFrac));
    return [
      {
        id: track.id,
        name: track.name,
        mediaKey: track.mediaKey,
        remoteUrl: track.remoteUrl,
        startSec: 0,
        offsetSec,
        durationSec: durSec,
        sourceDurationSec: srcDur,
        peaks: track.peaks,
        createdAt: track.createdAt,
      },
    ];
  }
  return [];
}

export function getProjectDuration(project: StudioProject): number {
  let maxEnd = 16;
  for (const t of project.tracks) {
    for (const c of getTrackClips(t)) {
      const end = c.startSec + c.durationSec;
      if (end > maxEnd) maxEnd = end;
    }
  }
  if (project.loopEnabled && project.loopEndSec && project.loopEndSec > maxEnd) {
    maxEnd = project.loopEndSec;
  }
  return maxEnd;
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

export function computeWaveformPeaks(buffer: AudioBuffer, buckets = 180): number[] {
  return computeClipWaveformPeaks(buffer, 0, buffer.duration, buckets);
}

export function computeClipWaveformPeaks(
  buffer: AudioBuffer,
  offsetSec = 0,
  durationSec = buffer.duration,
  buckets = 180
): number[] {
  const sr = buffer.sampleRate;
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;
  const startSample = Math.max(0, Math.min(ch0.length - 1, Math.floor(offsetSec * sr)));
  const spanSamples = Math.max(1, Math.min(ch0.length - startSample, Math.floor(durationSec * sr)));
  const count = Math.max(16, Math.min(buckets, spanSamples));
  const blockSize = Math.max(1, Math.floor(spanSamples / count));
  const raw: number[] = [];
  let maxPeak = 0.001;

  for (let i = 0; i < count; i++) {
    const s0 = startSample + i * blockSize;
    const s1 = Math.min(startSample + spanSamples, s0 + blockSize);
    const step = Math.max(1, Math.floor((s1 - s0) / 48));
    let peak = 0;
    for (let j = s0; j < s1; j += step) {
      const v = ch1 ? 0.5 * (Math.abs(ch0[j]) + Math.abs(ch1[j])) : Math.abs(ch0[j]);
      if (v > peak) peak = v;
    }
    raw.push(peak);
    if (peak > maxPeak) maxPeak = peak;
  }
  // Preserve quiet dynamics while ensuring clear readability
  const norm = Math.max(maxPeak, 0.08);
  return raw.map((v) => Number(Math.min(1, v / norm).toFixed(3)));
}

/**
 * Real synchronous Pitch Correction & Noise Gate DSP for vocal PCM channels.
 * Guarantees Auto-Tune actually processes recorded vocals on iPhone Safari,
 * Android Chrome, desktop playback, AND 24-bit WAV / 192 kbps MP3 exports.
 */
export function processPitchCorrectionSamples(
  input: Float32Array,
  sampleRate: number,
  opts: {
    enabled: boolean;
    keyRoot: string;
    scaleMode: ScaleMode;
    strength: number; // 0..100
    retuneMs: number; // 0..120
    formantBias: number; // -6..6
    gateThresholdDb: number; // -80..-10
  }
): Float32Array {
  const out = new Float32Array(input.length);
  const gateLin = Math.pow(10, (opts.gateThresholdDb ?? -48) / 20);
  const strength = Math.max(0, Math.min(1, (opts.strength ?? 85) / 100));
  const retuneMs = Math.max(0.5, opts.retuneMs ?? 12);
  const formantBias = opts.formantBias ?? 0;

  if (!opts.enabled || (strength < 0.01 && Math.abs(formantBias) < 0.1)) {
    // Still apply smooth noise gate cleanly
    let gateGain = 1.0;
    for (let i = 0; i < input.length; i++) {
      const s = input[i];
      const target = Math.abs(s) >= gateLin ? 1.0 : 0.05;
      gateGain += (target - gateGain) * (target > gateGain ? 0.02 : 0.0015);
      out[i] = s * gateGain;
    }
    return out;
  }

  const bufSize = 4096;
  const ring = new Float32Array(bufSize);
  let writeIdx = 0;
  const winSize = 1024;
  const analysis = new Float32Array(winSize);
  const grainLen = 1024;
  let hopCounter = 0;
  let phase = 0;
  let currentRatio = 1.0;
  let targetRatio = 1.0;
  let gateGain = 1.0;

  const smoothCoeff = Math.exp(-1 / ((retuneMs / 1000) * sampleRate + 1));
  const minLag = Math.max(20, Math.floor(sampleRate / 920));
  const maxLag = Math.min((winSize >> 1) - 1, Math.floor(sampleRate / 75));

  const readInterp = (delaySamples: number) => {
    let idx = writeIdx - delaySamples;
    while (idx < 0) idx += bufSize;
    idx %= bufSize;
    const i0 = Math.floor(idx);
    const i1 = (i0 + 1) % bufSize;
    const frac = idx - i0;
    return ring[i0] * (1 - frac) + ring[i1] * frac;
  };

  for (let i = 0; i < input.length; i++) {
    const s = input[i];
    const targetGate = Math.abs(s) >= gateLin ? 1.0 : 0.04;
    gateGain += (targetGate - gateGain) * (targetGate > gateGain ? 0.018 : 0.0012);
    const gated = s * gateGain;

    ring[writeIdx] = gated;
    writeIdx = (writeIdx + 1) % bufSize;

    hopCounter++;
    if (hopCounter >= 256) {
      hopCounter = 0;
      let rms = 0;
      for (let k = 0; k < winSize; k++) {
        const ri = (writeIdx - winSize + k + bufSize) % bufSize;
        const v = ring[ri];
        analysis[k] = v;
        rms += v * v;
      }
      rms = Math.sqrt(rms / winSize);

      if (rms >= 0.012) {
        let bestLag = -1;
        let bestCorr = 0;
        const halfLen = winSize >> 1;
        for (let lag = minLag; lag <= maxLag; lag++) {
          let num = 0;
          let den = 0;
          for (let j = 0; j < halfLen; j += 2) {
            const a = analysis[j];
            const b = analysis[j + lag];
            num += a * b;
            den += a * a + b * b;
          }
          const r = (2 * num) / (den + 1e-9);
          if (r > bestCorr) {
            bestCorr = r;
            bestLag = lag;
          }
        }

        if (bestCorr >= 0.62 && bestLag > 0) {
          const freq = sampleRate / bestLag;
          const midiFloat = 69 + 12 * Math.log2(freq / 440);
          const snappedMidi = snapMidiToScale(midiFloat, opts.keyRoot, opts.scaleMode);
          const semitoneDiff = (snappedMidi - midiFloat) * strength + formantBias * 0.12;
          const clamped = Math.max(-6, Math.min(6, semitoneDiff));
          targetRatio = Math.pow(2, clamped / 12);
        } else {
          targetRatio = 1.0;
        }
      } else {
        targetRatio = 1.0;
      }
    }

    currentRatio += (targetRatio - currentRatio) * (1 - smoothCoeff * 0.96);

    let y = gated;
    if (Math.abs(currentRatio - 1.0) > 0.002) {
      const delta = 1.0 - currentRatio;
      phase = (phase + delta / grainLen) % 1.0;
      if (phase < 0) phase += 1.0;
      const p2 = (phase + 0.5) % 1.0;
      const w1 = 0.5 - 0.5 * Math.cos(2 * Math.PI * phase);
      const w2 = 0.5 - 0.5 * Math.cos(2 * Math.PI * p2);
      const s1 = readInterp(16 + phase * grainLen);
      const s2 = readInterp(16 + p2 * grainLen);
      y = s1 * w1 + s2 * w2;
    }

    out[i] = y;
  }

  return out;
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
    const mp3buf =
      numChannels === 2
        ? encoder.encodeBuffer(lChunk, r16.subarray(i, i + blockSize))
        : encoder.encodeBuffer(lChunk);
    if (mp3buf.length > 0) chunks.push(new Uint8Array(mp3buf));
  }
  const flush = encoder.flush();
  if (flush.length > 0) chunks.push(new Uint8Array(flush));
  return new Blob(chunks as BlobPart[], { type: 'audio/mpeg' });
}

/**
 * Generates a real stereo 4-bar 808 trap beat loop matched to BPM and musical key/scale.
 */
export function synthesizeBeatLoop(
  bpm: number,
  musicalKey: string,
  scale: ScaleMode,
  sampleRate = 44100
): { channels: [Float32Array, Float32Array]; durationSec: number; wavBlob: Blob; peaks: number[] } {
  const safeBpm = Math.max(70, Math.min(200, bpm || 140));
  const beatSec = 60 / safeBpm;
  const totalBeats = 16;
  const durationSec = totalBeats * beatSec;
  const totalSamples = Math.floor(durationSec * sampleRate);
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);

  const rootIdx = Math.max(0, MUSICAL_KEYS.indexOf(musicalKey as (typeof MUSICAL_KEYS)[number]));
  const rootMidi = 36 + rootIdx;
  const intervals = SCALE_INTERVALS[scale];
  const midiToHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
  const bassNotes = [rootMidi, rootMidi, rootMidi + intervals[5] - 12, rootMidi + intervals[4] - 12];
  const chordMidis = [rootMidi + 24, rootMidi + 24 + intervals[2], rootMidi + 24 + intervals[4]];

  let seed = 1337 + rootIdx * 97 + safeBpm;
  const noise = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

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

  for (let step = 0; step < totalBeats * 2; step++) {
    const start = Math.floor(step * 0.5 * beatSec * sampleRate);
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

  for (let i = 0; i < totalSamples; i++) {
    left[i] = Math.tanh(left[i]);
    right[i] = Math.tanh(right[i]);
  }
  const buckets = 180;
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

function resolveTrackFX(
  track: StudioTrack,
  project: StudioProject,
  allPresets: VocalPreset[]
): {
  preset: VocalPreset;
  autotuneEnabled: boolean;
  autotuneStrength: number;
  autotuneRetuneMs: number;
  formantBias: number;
  gateThresholdDb: number;
} {
  const presetId = track.presetId || project.activePresetId;
  const preset =
    allPresets.find((p) => p.id === presetId) ||
    BUILTIN_VOCAL_PRESETS.find((p) => p.id === presetId) ||
    allPresets[0] ||
    BUILTIN_VOCAL_PRESETS[0];

  return {
    preset,
    autotuneEnabled: track.autotuneEnabled ?? project.autotuneEnabled,
    autotuneStrength: track.autotuneStrength ?? project.autotuneStrength,
    autotuneRetuneMs: track.autotuneRetuneMs ?? project.autotuneRetuneMs,
    formantBias: track.formantBias ?? project.formantBias,
    gateThresholdDb: track.gateThresholdDb ?? project.gateThresholdDb,
  };
}

export class StudioAudioEngine {
  public ctx: AudioContext | null = null;
  public workletReady = false;
  public recorderWorkletReady = false;
  private reverbBuffer: AudioBuffer | null = null;
  private masterBus: GainNode | null = null;
  private analyserL: AnalyserNode | null = null;
  private analyserR: AnalyserNode | null = null;
  private activeSources: AudioScheduledSourceNode[] = [];
  private trackBuffers = new Map<string, AudioBuffer>();
  private processedVocalCache = new Map<string, AudioBuffer>();

  // Microphone PCM capture state
  private mediaStream: MediaStream | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private recorderWorklet: AudioWorkletNode | null = null;
  private recorderScript: ScriptProcessorNode | null = null;
  private recorderSilentGain: GainNode | null = null;
  private monitorWorklet: AudioWorkletNode | null = null;
  private monitorGain: GainNode | null = null;
  private pcmChunks: Float32Array[] = [];
  private recSampleRate = 44100;
  private recStartTimelineSec = 0;
  private recStartCtxTime = 0;
  private recCaptureMethod: 'worklet-pcm' | 'script-pcm' = 'worklet-pcm';
  private recLatencyMs = 0;
  private metronomeTimer: ReturnType<typeof setInterval> | null = null;
  private nextMetroBeat = 0;
  private loopTimer: ReturnType<typeof setInterval> | null = null;

  public isPlaying = false;
  public isRecording = false;
  public loopEnabled = false;
  public loopStartSec = 0;
  public loopEndSec = 8;
  public playStartTime = 0;
  public pauseOffset = 0;
  public duration = 16;
  public onPitch?: (p: PitchTelemetry) => void;
  public onLivePeak?: (peak: number, elapsedSec: number) => void;
  public onPlaybackEnded?: () => void;

  /**
   * Must be called synchronously inside a click/tap/change user gesture on iOS Safari.
   * Creates AudioContext, plays a 1-sample silent unlock pulse, and loads bundled AudioWorklets.
   */
  async ensureContext(): Promise<AudioContext> {
    if (!this.ctx) {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) {
        throw new Error('Web Audio API is not supported in this browser.');
      }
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

      // Load bundled AudioWorklets via Blob URL (zero GitHub Pages 403/404 path failures)
      if (this.ctx.audioWorklet) {
        this.workletReady = await this.loadWorkletFromSource(this.ctx, pitchShiftWorkletSource);
        this.recorderWorkletReady = await this.loadWorkletFromSource(this.ctx, pcmRecorderWorkletSource);
      }
    }

    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    // Play a 1-sample silent buffer to unlock iOS Safari audio output cleanly
    try {
      const silent = this.ctx.createBuffer(1, 1, this.ctx.sampleRate);
      const src = this.ctx.createBufferSource();
      src.buffer = silent;
      src.connect(this.ctx.destination);
      src.start(0);
    } catch {
      /* ignore unlock error */
    }

    return this.ctx;
  }

  private async loadWorkletFromSource(ctx: AudioContext, sourceCode: string): Promise<boolean> {
    let blobUrl: string | null = null;
    try {
      blobUrl = URL.createObjectURL(new Blob([sourceCode], { type: 'application/javascript' }));
      await ctx.audioWorklet.addModule(blobUrl);
      return true;
    } catch {
      return false;
    } finally {
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    }
  }

  getAutoLatencyMs(): number {
    if (!this.ctx) return 35;
    const base = Number.isFinite(this.ctx.baseLatency) ? this.ctx.baseLatency : 0;
    const out = Number.isFinite((this.ctx as AudioContext & { outputLatency?: number }).outputLatency)
      ? ((this.ctx as AudioContext & { outputLatency?: number }).outputLatency || 0)
      : 0;
    const measured = Math.round((base + out) * 1000);
    // iOS Safari often reports 0 for outputLatency even when hardware round-trip is ~35-55ms
    return measured > 5 ? Math.min(250, measured + 12) : 38;
  }

  setBuffer(key: string, buf: AudioBuffer) {
    this.trackBuffers.set(key, buf);
  }

  getBuffer(key: string): AudioBuffer | undefined {
    return this.trackBuffers.get(key);
  }

  // Backward-compatible aliases
  setTrackBuffer(id: string, buf: AudioBuffer) {
    this.setBuffer(id, buf);
  }

  getTrackBuffer(id: string): AudioBuffer | undefined {
    return this.getBuffer(id);
  }

  private decodeNativeSafe(ctx: AudioContext, arrayBuffer: ArrayBuffer): Promise<AudioBuffer> {
    const copy = arrayBuffer.slice(0);
    return new Promise((resolve, reject) => {
      let settled = false;
      const ok = (buf: AudioBuffer) => {
        if (!settled) {
          settled = true;
          resolve(buf);
        }
      };
      const fail = (err: unknown) => {
        if (!settled) {
          settled = true;
          reject(new Error(formatAudioError(err, 'WebKit/Browser decodeAudioData failed')));
        }
      };
      try {
        const maybePromise = ctx.decodeAudioData(copy, ok, fail);
        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then(ok, fail);
        }
      } catch (err) {
        fail(err);
      }
    });
  }

  private channelsToAudioBuffer(ctx: BaseAudioContext, channels: Float32Array[], sampleRate: number): AudioBuffer {
    const chCount = Math.max(1, Math.min(2, channels.length));
    const len = channels[0].length;
    const buf = ctx.createBuffer(chCount, len, sampleRate);
    for (let c = 0; c < chCount; c++) {
      buf.copyToChannel(new Float32Array(channels[c]), c);
    }
    return buf;
  }

  /**
   * Safari- and Android-Chrome-safe multi-stage audio decoder.
   * Accepts File, Blob, or raw ArrayBuffer (prefer passing ArrayBuffer read
   * immediately via `await file.arrayBuffer()` inside the file picker event).
   */
  async decodeAudioInput(
    input: File | Blob | ArrayBuffer,
    fileName = 'audio'
  ): Promise<DecodeResult> {
    const ctx = await this.ensureContext();
    let rawBuffer: ArrayBuffer;
    try {
      rawBuffer = input instanceof ArrayBuffer ? input : await input.arrayBuffer();
    } catch (err) {
      throw new Error(`Could not read "${fileName}" into memory: ${formatAudioError(err)}`);
    }

    if (!rawBuffer || rawBuffer.byteLength < 16) {
      throw new Error(`"${fileName}" is empty (${rawBuffer?.byteLength ?? 0} bytes). If stored in iCloud Drive, wait for it to finish downloading and try again.`);
    }

    const bytes = new Uint8Array(rawBuffer);
    const container = detectAudioContainer(bytes);
    if (container === 'HTML/JSON (not audio)') {
      throw new Error(`"${fileName}" contains HTML/text instead of audio data. Re-download the actual MP3/WAV/M4A file.`);
    }

    const errors: string[] = [];

    // Stage 1: Pure-JS RIFF WAV decoder (zero WebKit bugs on 8/16/24/32-bit WAV)
    if (container === 'WAV (RIFF)') {
      try {
        const wav = decodeWavArrayBuffer(rawBuffer);
        if (wav && wav.channels[0].length > 0) {
          const buf = this.channelsToAudioBuffer(ctx, wav.channels, wav.sampleRate);
          return {
            buffer: buf,
            method: 'wav-js',
            container,
            durationSec: buf.duration,
            sampleRate: buf.sampleRate,
            channels: buf.numberOfChannels,
          };
        }
      } catch (e) {
        errors.push(`WAV parser: ${formatAudioError(e)}`);
      }
    }

    // Stage 2: Native AudioContext.decodeAudioData (handles WAV, M4A/AAC, MP3, OGG, FLAC)
    try {
      const buf = await this.decodeNativeSafe(ctx, rawBuffer);
      return {
        buffer: buf,
        method: 'native',
        container,
        durationSec: buf.duration,
        sampleRate: buf.sampleRate,
        channels: buf.numberOfChannels,
      };
    } catch (e) {
      errors.push(`Native decode: ${formatAudioError(e)}`);
    }

    // Stage 3: For MP3s with malformed/oversized ID3v2 headers or junk preamble,
    // strip ID3v2 / seek to first valid MPEG frame sync and retry native decode.
    const looksLikeMp3 =
      container.startsWith('MP3') ||
      /\.mp3$/i.test(fileName) ||
      (input instanceof Blob && /mpeg|mp3/i.test(input.type));

    const stripped = looksLikeMp3 ? stripId3AndFindMpegSync(bytes) : null;
    if (stripped && stripped.byteLength > 128 && stripped.byteOffset > 0) {
      try {
        const strippedBuf = stripped.slice().buffer;
        const buf = await this.decodeNativeSafe(ctx, strippedBuf);
        return {
          buffer: buf,
          method: 'mp3-stripped-native',
          container,
          durationSec: buf.duration,
          sampleRate: buf.sampleRate,
          channels: buf.numberOfChannels,
        };
      } catch (e) {
        errors.push(`Stripped MP3 native decode: ${formatAudioError(e)}`);
      }
    }

    // Stage 4: In-browser WASM MP3 decoder fallback (mpg123-decoder, inline WASM)
    if (looksLikeMp3 || stripped) {
      try {
        const decoder = new MPEGDecoder();
        await decoder.ready;
        try {
          const targetBytes = stripped && stripped.byteLength > 128 ? stripped : bytes;
          const decoded = decoder.decode(targetBytes);
          if (decoded.samplesDecoded > 0 && decoded.channelData.length > 0) {
            const buf = this.channelsToAudioBuffer(ctx, decoded.channelData, decoded.sampleRate);
            return {
              buffer: buf,
              method: 'mp3-wasm',
              container,
              durationSec: buf.duration,
              sampleRate: buf.sampleRate,
              channels: buf.numberOfChannels,
            };
          }
          errors.push('WASM MP3 decoder returned 0 samples');
        } finally {
          decoder.free();
        }
      } catch (e) {
        errors.push(`WASM MP3 fallback: ${formatAudioError(e)}`);
      }
    }

    const sizeMb = (rawBuffer.byteLength / (1024 * 1024)).toFixed(2);
    throw new Error(
      `Could not decode "${fileName}" (${sizeMb} MB, detected: ${container}). ${errors.join(' | ')}. Try exporting or converting to standard MP3 (44.1 kHz), M4A (AAC), or WAV.`
    );
  }

  async decodeBlob(blob: Blob, name = 'audio'): Promise<AudioBuffer> {
    const res = await this.decodeAudioInput(blob, name);
    return res.buffer;
  }

  private getProcessedVocalBuffer(
    ctx: BaseAudioContext,
    cacheKey: string,
    rawBuf: AudioBuffer,
    track: StudioTrack,
    project: StudioProject,
    fx: ReturnType<typeof resolveTrackFX>
  ): AudioBuffer {
    const key = [
      cacheKey,
      project.musicalKey,
      project.musicalScale,
      fx.autotuneEnabled ? 1 : 0,
      fx.autotuneStrength,
      fx.autotuneRetuneMs,
      fx.formantBias,
      fx.gateThresholdDb,
      track.kind,
    ].join(':');

    const cached = this.processedVocalCache.get(key);
    if (cached && cached.sampleRate === rawBuf.sampleRate) return cached;

    const mono = rawBuf.getChannelData(0);
    const processed = processPitchCorrectionSamples(mono, rawBuf.sampleRate, {
      enabled: fx.autotuneEnabled,
      keyRoot: project.musicalKey,
      scaleMode: project.musicalScale,
      strength: fx.autotuneStrength,
      retuneMs: fx.autotuneRetuneMs,
      formantBias: fx.formantBias,
      gateThresholdDb: fx.gateThresholdDb,
    });

    const outBuf = ctx.createBuffer(1, processed.length, rawBuf.sampleRate);
    outBuf.copyToChannel(new Float32Array(processed), 0);

    // Keep cache bounded
    if (this.processedVocalCache.size > 48) {
      const firstKey = this.processedVocalCache.keys().next().value;
      if (firstKey) this.processedVocalCache.delete(firstKey);
    }
    this.processedVocalCache.set(key, outBuf);
    return outBuf;
  }

  private buildVocalChain(
    ctx: BaseAudioContext,
    preset: VocalPreset,
    trackVol: number,
    panVal: number,
    destination: AudioNode,
    reverbBuf: AudioBuffer
  ): { input: AudioNode } {
    const input = ctx.createGain();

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
    pan.pan.value = Math.max(-1, Math.min(1, panVal || 0));

    input.connect(hpf).connect(low).connect(mid).connect(deEss).connect(air).connect(comp).connect(sat);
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
    return { input };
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
    const elapsed = this.ctx.currentTime - this.playStartTime;
    const pos = this.pauseOffset + Math.max(0, elapsed);
    if (this.loopEnabled && this.loopEndSec > this.loopStartSec + 0.25) {
      const span = this.loopEndSec - this.loopStartSec;
      if (pos >= this.loopEndSec) {
        return this.loopStartSec + ((pos - this.loopStartSec) % span);
      }
    }
    return Math.min(pos, this.duration);
  }

  private scheduleMetronomeClick(ctx: AudioContext, atTime: number, isAccent: boolean) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(isAccent ? 1320 : 880, atTime);
    gain.gain.setValueAtTime(0.001, atTime);
    gain.gain.exponentialRampToValueAtTime(isAccent ? 0.22 : 0.13, atTime + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, atTime + 0.055);
    osc.connect(gain).connect(this.masterBus!);
    osc.start(atTime);
    osc.stop(atTime + 0.06);
    this.activeSources.push(osc);
  }

  private startMetronome(ctx: AudioContext, bpm: number, startTimelineSec: number) {
    this.stopMetronome();
    const beatSec = 60 / Math.max(50, Math.min(240, bpm || 140));
    this.nextMetroBeat = Math.ceil(startTimelineSec / beatSec);
    const lookahead = () => {
      if (!this.isPlaying || !this.ctx) return;
      const curPos = this.getCurrentTime();
      const horizonSec = curPos + 0.22;
      while (this.nextMetroBeat * beatSec <= horizonSec) {
        const beatPos = this.nextMetroBeat * beatSec;
        const delta = beatPos - curPos;
        if (delta >= -0.01) {
          this.scheduleMetronomeClick(ctx, ctx.currentTime + Math.max(0, delta), this.nextMetroBeat % 4 === 0);
        }
        this.nextMetroBeat++;
      }
    };
    lookahead();
    this.metronomeTimer = setInterval(lookahead, 60);
  }

  private stopMetronome() {
    if (this.metronomeTimer) {
      clearInterval(this.metronomeTimer);
      this.metronomeTimer = null;
    }
  }

  private stopLoopWatcher() {
    if (this.loopTimer) {
      clearInterval(this.loopTimer);
      this.loopTimer = null;
    }
  }

  /**
   * Plays all unmuted tracks & clips synchronized from `offset` seconds,
   * applying individual track volume/pan/mute/solo AND per-track vocal presets & Auto-Tune.
   */
  async playProject(
    project: StudioProject,
    allPresets: VocalPreset[],
    offset?: number,
    options?: { allowEmptyForRecording?: boolean; onLoopCycle?: () => void }
  ): Promise<boolean> {
    const ctx = await this.ensureContext();
    this.stopSources();
    this.stopMetronome();
    this.stopLoopWatcher();

    this.duration = Math.max(16, getProjectDuration(project));
    this.loopEnabled = Boolean(project.loopEnabled);
    this.loopStartSec = Math.max(0, project.loopStartSec ?? 0);
    this.loopEndSec = Math.max(this.loopStartSec + 1, project.loopEndSec ?? Math.min(this.duration, 16));

    if (offset !== undefined) this.pauseOffset = Math.max(0, Math.min(offset, this.duration));
    if (this.pauseOffset >= this.duration - 0.05) this.pauseOffset = this.loopEnabled ? this.loopStartSec : 0;

    let scheduledAny = false;
    const anySolo = project.tracks.some((t) => t.solo);
    const startAt = ctx.currentTime + 0.025;
    this.playStartTime = startAt;
    this.isPlaying = true;

    for (const track of project.tracks) {
      const muted = track.muted || (anySolo && !track.solo);
      if (muted) continue;

      const clips = getTrackClips(track);
      const busVol = track.kind === 'beat' ? project.beatVolume : project.vocalVolume;
      const finalVol = Math.max(0, track.volume * busVol);
      const fx = resolveTrackFX(track, project, allPresets);

      for (const clip of clips) {
        const rawBuf = this.getBuffer(clip.mediaKey || clip.id) || this.getBuffer(clip.id) || this.getBuffer(track.id);
        if (!rawBuf) continue;

        const clipStart = clip.startSec;
        const clipEnd = clip.startSec + clip.durationSec;
        if (clipEnd <= this.pauseOffset) continue;

        const delayFromPlayhead = Math.max(0, clipStart - this.pauseOffset);
        const trimIntoClip = Math.max(0, this.pauseOffset - clipStart);
        const bufOffset = Math.min(rawBuf.duration - 0.01, Math.max(0, clip.offsetSec + trimIntoClip));
        const playDur = Math.max(0.02, Math.min(clip.durationSec - trimIntoClip, rawBuf.duration - bufOffset));
        if (playDur <= 0.02) continue;

        const bufToPlay =
          track.kind === 'beat'
            ? rawBuf
            : this.getProcessedVocalBuffer(ctx, clip.mediaKey || clip.id, rawBuf, track, project, fx);

        const src = ctx.createBufferSource();
        src.buffer = bufToPlay;

        if (track.kind === 'beat') {
          const g = ctx.createGain();
          g.gain.value = finalVol;
          const pan = ctx.createStereoPanner();
          pan.pan.value = Math.max(-1, Math.min(1, track.pan || 0));
          src.connect(g).connect(pan).connect(this.masterBus!);
        } else {
          const chain = this.buildVocalChain(ctx, fx.preset, finalVol, track.pan || 0, this.masterBus!, this.reverbBuffer!);
          src.connect(chain.input);
        }

        src.start(startAt + delayFromPlayhead, bufOffset, playDur);
        this.activeSources.push(src);
        scheduledAny = true;
      }
    }

    if (!scheduledAny && !project.metronomeEnabled && !options?.allowEmptyForRecording) {
      this.isPlaying = false;
      return false;
    }

    if (project.metronomeEnabled) {
      this.startMetronome(ctx, project.bpm, this.pauseOffset);
    }

    // Watch for loop end or end-of-project
    this.loopTimer = setInterval(() => {
      if (!this.isPlaying || !this.ctx) return;
      const elapsed = this.ctx.currentTime - this.playStartTime;
      const rawPos = this.pauseOffset + Math.max(0, elapsed);

      if (this.loopEnabled && this.loopEndSec > this.loopStartSec + 0.25 && rawPos >= this.loopEndSec) {
        if (options?.onLoopCycle) {
          options.onLoopCycle();
        } else {
          void this.playProject(project, allPresets, this.loopStartSec, options);
        }
        return;
      }

      if (!this.isRecording && !this.loopEnabled && rawPos >= this.duration) {
        this.stop();
        this.onPlaybackEnded?.();
      }
    }, 45);

    return true;
  }

  async seek(project: StudioProject, allPresets: VocalPreset[], sec: number) {
    const clamped = Math.max(0, Math.min(sec, Math.max(16, getProjectDuration(project))));
    this.pauseOffset = clamped;
    if (this.isPlaying && !this.isRecording) {
      await this.playProject(project, allPresets, clamped);
    }
  }

  private stopSources() {
    this.activeSources.forEach((s) => {
      try {
        s.stop();
      } catch {
        /* ignore */
      }
      try {
        s.disconnect();
      } catch {
        /* ignore */
      }
    });
    this.activeSources = [];
  }

  pause() {
    if (!this.isPlaying) return;
    this.pauseOffset = this.getCurrentTime();
    this.isPlaying = false;
    this.stopSources();
    this.stopMetronome();
    this.stopLoopWatcher();
  }

  stop() {
    this.isPlaying = false;
    this.pauseOffset = this.loopEnabled ? this.loopStartSec : 0;
    this.stopSources();
    this.stopMetronome();
    this.stopLoopWatcher();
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

  async listAudioInputDevices(): Promise<AudioInputDeviceInfo[]> {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      return devices
        .filter((d) => d.kind === 'audioinput')
        .map((d, idx) => {
          const label = d.label || `Microphone ${idx + 1}`;
          const isLikelyHeadset = /usb|headset|headphone|earpod|airpod|wired|external|audio interface/i.test(label);
          return { deviceId: d.deviceId, label, isLikelyHeadset };
        });
    } catch {
      return [];
    }
  }

  /**
   * Starts sample-accurate Web Audio PCM microphone recording while simultaneously
   * playing the beat/timeline. Works reliably on iPhone Safari (including USB-C wired
   * headphone mics) and Android Chrome with zero MediaRecorder/decodeAudioData failures.
   */
  async startRecording(
    project: StudioProject,
    allPresets: VocalPreset[],
    options?: { deviceId?: string; startSec?: number; onLoopCycle?: () => void }
  ) {
    const ctx = await this.ensureContext();
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone recording requires HTTPS and a browser with getUserMedia support.');
    }

    const audioConstraints: MediaTrackConstraints = {
      ...(options?.deviceId ? { deviceId: { ideal: options.deviceId } } : {}),
      echoCancellation: project.headphoneMode ? false : true,
      noiseSuppression: project.headphoneMode ? false : true,
      autoGainControl: project.headphoneMode ? false : true,
      channelCount: { ideal: 1 },
    };

    try {
      this.mediaStream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
    } catch (err) {
      // Fallback to basic `{ audio: true }` if strict constraints are rejected by a mobile device
      try {
        this.mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch {
        throw new Error(`Microphone permission failed: ${formatAudioError(err)}`);
      }
    }

    // Re-resume AudioContext after getUserMedia (iOS Safari often switches audio session category here)
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    this.recSampleRate = ctx.sampleRate;
    this.pcmChunks = [];
    this.recStartTimelineSec = options?.startSec ?? this.pauseOffset;
    this.recStartCtxTime = ctx.currentTime;
    this.recLatencyMs =
      typeof project.latencyCompensationMs === 'number'
        ? project.latencyCompensationMs
        : this.getAutoLatencyMs();

    const micSrc = ctx.createMediaStreamSource(this.mediaStream);
    this.micSource = micSrc;

    // Silent sink keeps AudioWorklet / ScriptProcessor graph actively pulled on iOS Safari
    const silentGain = ctx.createGain();
    silentGain.gain.value = 0;
    silentGain.connect(ctx.destination);
    this.recorderSilentGain = silentGain;

    const pushPcmFrame = (samples: Float32Array) => {
      if (!this.isRecording) return;
      this.pcmChunks.push(samples);
      if (this.onLivePeak) {
        let peak = 0;
        for (let i = 0; i < samples.length; i++) {
          const a = Math.abs(samples[i]);
          if (a > peak) peak = a;
        }
        const elapsed = Math.max(0, ctx.currentTime - this.recStartCtxTime);
        this.onLivePeak(Math.min(1, peak * 1.35), elapsed);
      }
    };

    if (this.recorderWorkletReady && ctx.audioWorklet) {
      try {
        const recNode = new AudioWorkletNode(ctx, 'pcm-recorder-processor');
        recNode.port.onmessage = (e) => {
          if (e.data?.type === 'pcm' && e.data.samples instanceof Float32Array) {
            pushPcmFrame(e.data.samples);
          }
        };
        micSrc.connect(recNode);
        recNode.connect(silentGain);
        this.recorderWorklet = recNode;
        this.recCaptureMethod = 'worklet-pcm';
      } catch {
        this.attachScriptProcessorRecorder(ctx, micSrc, silentGain, pushPcmFrame);
      }
    } else {
      this.attachScriptProcessorRecorder(ctx, micSrc, silentGain, pushPcmFrame);
    }

    // Optional live low-latency headphone monitoring through PitchShift AudioWorklet
    if (project.lowLatencyMonitor && this.workletReady) {
      try {
        const activePreset =
          allPresets.find((p) => p.id === project.activePresetId) || BUILTIN_VOCAL_PRESETS[0];
        this.monitorWorklet = new AudioWorkletNode(ctx, 'pitch-shift-processor');
        this.applyWorkletParams(this.monitorWorklet, project, activePreset);
        this.monitorWorklet.port.onmessage = (e) => {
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
        this.monitorGain = ctx.createGain();
        this.monitorGain.gain.value = 0.65;
        micSrc.connect(this.monitorWorklet).connect(this.monitorGain).connect(ctx.destination);
      } catch {
        /* ignore monitor error */
      }
    }

    this.isRecording = true;
    await this.playProject(project, allPresets, this.recStartTimelineSec, {
      allowEmptyForRecording: true,
      onLoopCycle: options?.onLoopCycle,
    });
  }

  private attachScriptProcessorRecorder(
    ctx: AudioContext,
    micSrc: MediaStreamAudioSourceNode,
    silentGain: GainNode,
    pushPcmFrame: (samples: Float32Array) => void
  ) {
    const sp = ctx.createScriptProcessor(2048, 1, 1);
    sp.onaudioprocess = (ev) => {
      const ch = ev.inputBuffer.getChannelData(0);
      pushPcmFrame(new Float32Array(ch));
    };
    micSrc.connect(sp);
    sp.connect(silentGain);
    this.recorderScript = sp;
    this.recCaptureMethod = 'script-pcm';
  }

  async stopRecording(): Promise<RecordingResult | null> {
    if (!this.isRecording) return null;
    this.isRecording = false;
    this.stop();

    try {
      this.recorderWorklet?.port.postMessage({ cmd: 'stop' });
    } catch {
      /* ignore */
    }
    // Brief flush window so any final AudioWorklet chunk arrives
    await new Promise((r) => setTimeout(r, 40));

    try {
      this.micSource?.disconnect();
      this.recorderWorklet?.disconnect();
      this.recorderScript?.disconnect();
      this.recorderSilentGain?.disconnect();
      this.monitorWorklet?.disconnect();
      this.monitorGain?.disconnect();
    } catch {
      /* ignore */
    }

    this.micSource = null;
    this.recorderWorklet = null;
    this.recorderScript = null;
    this.recorderSilentGain = null;
    this.monitorWorklet = null;
    this.monitorGain = null;

    this.mediaStream?.getTracks().forEach((t) => t.stop());
    this.mediaStream = null;

    const totalLen = this.pcmChunks.reduce((acc, c) => acc + c.length, 0);
    if (totalLen < 256) {
      throw new Error('No microphone audio was captured. Check that your iPhone/device microphone is not muted and try again.');
    }

    const merged = new Float32Array(totalLen);
    let offset = 0;
    for (const chunk of this.pcmChunks) {
      merged.set(chunk, offset);
      offset += chunk.length;
    }
    this.pcmChunks = [];

    // Apply automatic + manual recording latency compensation so vocals lock to the beat
    const sr = this.recSampleRate || this.ctx?.sampleRate || 44100;
    const trimSamples = Math.max(0, Math.min(Math.floor(totalLen * 0.4), Math.round((this.recLatencyMs / 1000) * sr)));
    const aligned = trimSamples > 0 ? merged.subarray(trimSamples) : merged;

    const ctx = await this.ensureContext();
    const audioBuf = ctx.createBuffer(1, aligned.length, sr);
    audioBuf.copyToChannel(new Float32Array(aligned), 0);

    const wavBlob = encodeWavBlob([aligned], sr, 16);
    const peaks = computeWaveformPeaks(audioBuf, 180);

    return {
      blob: wavBlob,
      buffer: audioBuf,
      peaks,
      startSec: Math.max(0, this.recStartTimelineSec),
      durationSec: audioBuf.duration,
      latencyAppliedMs: this.recLatencyMs,
      captureMethod: this.recCaptureMethod,
    };
  }

  /**
   * Renders full multitrack mixdown (including clip positions/trims, individual track
   * volume/pan/mute/solo, AND real pitch correction + per-track vocal presets) to 24-bit WAV or 192 kbps MP3.
   */
  async exportProject(
    project: StudioProject,
    allPresets: VocalPreset[],
    format: 'wav' | 'mp3',
    bitDepth: 16 | 24 = 24
  ): Promise<Blob> {
    const anySolo = project.tracks.some((t) => t.solo);
    const activeTracks = project.tracks.filter((t) => !(t.muted || (anySolo && !t.solo)));

    const renderList: { track: StudioTrack; clip: AudioClip; buffer: AudioBuffer }[] = [];
    for (const t of activeTracks) {
      for (const clip of getTrackClips(t)) {
        const buf = this.getBuffer(clip.mediaKey || clip.id) || this.getBuffer(clip.id) || this.getBuffer(t.id);
        if (buf) renderList.push({ track: t, clip, buffer: buf });
      }
    }

    if (renderList.length === 0) {
      throw new Error('No unmuted audio clips to export. Import a beat, generate an 808 groove, or record vocals first.');
    }

    const sr = 44100;
    const totalDur = Math.max(
      1,
      ...renderList.map(({ clip }) => clip.startSec + clip.durationSec)
    );
    const OfflineAC =
      window.OfflineAudioContext ||
      (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext }).webkitOfflineAudioContext;

    const offline = new OfflineAC(2, Math.ceil(totalDur * sr), sr);
    const reverbBuf = generateReverbImpulse(offline);

    const defaultPreset =
      allPresets.find((p) => p.id === project.activePresetId) || BUILTIN_VOCAL_PRESETS[0];

    const masterComp = offline.createDynamicsCompressor();
    masterComp.threshold.value = -14;
    masterComp.ratio.value = 2.8;
    const limiter = offline.createWaveShaper();
    limiter.curve = createLimiterCurve(defaultPreset.masterCeilingDb);
    masterComp.connect(limiter).connect(offline.destination);

    for (const { track, clip, buffer } of renderList) {
      const fx = resolveTrackFX(track, project, allPresets);
      const busVol = track.kind === 'beat' ? project.beatVolume : project.vocalVolume;
      const vol = Math.max(0, track.volume * busVol);
      const playBuf =
        track.kind === 'beat'
          ? buffer
          : this.getProcessedVocalBuffer(offline, clip.mediaKey || clip.id, buffer, track, project, fx);

      const src = offline.createBufferSource();
      src.buffer = playBuf;

      if (track.kind === 'beat') {
        const g = offline.createGain();
        g.gain.value = vol;
        const pan = offline.createStereoPanner();
        pan.pan.value = Math.max(-1, Math.min(1, track.pan || 0));
        src.connect(g).connect(pan).connect(masterComp);
      } else {
        const chain = this.buildVocalChain(offline, fx.preset, vol, track.pan || 0, masterComp, reverbBuf);
        src.connect(chain.input);
      }

      const safeOffset = Math.max(0, Math.min(playBuf.duration - 0.01, clip.offsetSec));
      const safeDur = Math.max(0.02, Math.min(clip.durationSec, playBuf.duration - safeOffset));
      src.start(Math.max(0, clip.startSec), safeOffset, safeDur);
    }

    const rendered = await offline.startRendering();
    if (format === 'mp3') return encodeMp3Blob(rendered, 192);
    return encodeWavBlob([rendered.getChannelData(0), rendered.getChannelData(1)], rendered.sampleRate, bitDepth);
  }

  /**
   * Runs a live compatibility diagnostic for iPhone Safari, Android Chrome, and desktop.
   */
  async runDiagnostics(): Promise<AudioDiagnosticsReport> {
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    const isIOS = /iPad|iPhone|iPod/.test(ua) || (ua.includes('Mac') && 'ontouchend' in document);
    const isSafari = /Safari/i.test(ua) && !/Chrome|CriOS|FxiOS|Edg/i.test(ua);

    const ctx = await this.ensureContext();
    const baseLatencyMs = Math.round((ctx.baseLatency || 0) * 1000);
    const outLat = (ctx as AudioContext & { outputLatency?: number }).outputLatency || 0;
    const outputLatencyMs = Math.round(outLat * 1000);

    // Self-test pure-JS WAV decode + WASM MP3 decoder initialization
    let wavDecodeOk = false;
    try {
      const testWave = new Float32Array(1024).map((_, i) => Math.sin((2 * Math.PI * 440 * i) / 44100) * 0.4);
      const blob = encodeWavBlob([testWave, testWave], 44100, 16);
      const res = await this.decodeAudioInput(blob, 'self-test.wav');
      wavDecodeOk = res.durationSec > 0;
    } catch {
      wavDecodeOk = false;
    }

    let wasmMp3Ready = false;
    try {
      const dec = new MPEGDecoder();
      await dec.ready;
      dec.free();
      wasmMp3Ready = true;
    } catch {
      wasmMp3Ready = false;
    }

    const supportedRecorderMimes = getSupportedRecorderMimeTypes();
    const inputDevices = await this.listAudioInputDevices();

    return {
      userAgent: ua,
      isIOS,
      isSafari,
      isSecureContext: Boolean(window.isSecureContext),
      audioContextState: ctx.state,
      sampleRate: ctx.sampleRate,
      baseLatencyMs,
      outputLatencyMs,
      autoLatencyMs: this.getAutoLatencyMs(),
      pitchWorkletReady: this.workletReady,
      recorderWorkletReady: this.recorderWorkletReady,
      mediaDevicesSupported: Boolean(navigator.mediaDevices?.getUserMedia),
      supportedRecorderMimes,
      preferredRecorderMime: supportedRecorderMimes[0] || 'PCM AudioWorklet (Direct)',
      wasmMp3Ready,
      wavDecodeOk,
      inputDevices,
    };
  }
}
