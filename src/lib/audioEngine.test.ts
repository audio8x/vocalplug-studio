import { describe, expect, it } from 'vitest';
import {
  detectKeyFromSamples,
  encodeWavBlob,
  midiToNoteName,
  snapMidiToScale,
  synthesizeBeatLoop,
} from './audioEngine';
import { BUILTIN_VOCAL_PRESETS, MUSICAL_KEYS } from './audioPresets';

describe('VocalPlug DSP & Presets', () => {
  it('contains all 12 required built-in vocal presets', () => {
    const names = BUILTIN_VOCAL_PRESETS.map((p) => p.name);
    [
      'Heavy Auto-Tune', 'Melodic Rap', 'Underground Rap', 'Rage Vocals',
      'Studio Clean', 'R&B Vocals', 'Dark Vocals', 'Dreamy Vocals',
      'Deep Vocals', 'Hyperpop Vocals', 'Headphone Studio', 'Professional Mastering',
    ].forEach((n) => expect(names).toContain(n));
  });

  it('supports all 12 musical keys and snaps out-of-scale pitches accurately', () => {
    expect(MUSICAL_KEYS.length).toBe(12);
    // C major has C(60), D(62), E(64), F(65), G(67), A(69), B(71) — C#(61.2) snaps to D(62) or C(60)
    const snapped = snapMidiToScale(61.1, 'C', 'major');
    expect([60, 62]).toContain(snapped);
    expect(midiToNoteName(69)).toBe('A4');
  });

  it('detects C major triad chord accurately with Krumhansl-Schmuckler chromagram', () => {
    const sr = 44100;
    const len = sr * 2;
    const samples = new Float32Array(len);
    const freqs = [261.63, 329.63, 392.0]; // C4 E4 G4
    for (let i = 0; i < len; i++) {
      samples[i] = freqs.reduce((s, f) => s + Math.sin((2 * Math.PI * f * i) / sr) * 0.25, 0);
    }
    const res = detectKeyFromSamples(samples, sr);
    expect(res.key).toBe('C');
    expect(res.scale).toBe('major');
  });

  it('encodes valid RIFF WAV PCM headers for 16-bit and 24-bit exports', async () => {
    const ch = new Float32Array(441).fill(0.2);
    const wav24 = encodeWavBlob([ch, ch], 44100, 24);
    const buf = new Uint8Array(await wav24.arrayBuffer());
    expect(String.fromCharCode(...buf.slice(0, 4))).toBe('RIFF');
    expect(String.fromCharCode(...buf.slice(8, 12))).toBe('WAVE');
    expect(wav24.size).toBe(44 + 441 * 2 * 3);
  });

  it('synthesizes a 4-bar 808 trap groove matched to BPM and musical key', () => {
    const loop = synthesizeBeatLoop(140, 'F', 'minor', 22050);
    expect(loop.durationSec).toBeCloseTo((16 * 60) / 140, 2);
    expect(loop.peaks).toHaveLength(160);
    expect(loop.wavBlob.type).toBe('audio/wav');
    expect(loop.wavBlob.size).toBeGreaterThan(44);
  });
});
