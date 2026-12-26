import { MPEGDecoder } from 'mpg123-decoder';
import { describe, expect, it } from 'vitest';
import {
  decodeWavArrayBuffer,
  detectAudioContainer,
  detectKeyFromSamples,
  encodeMp3Blob,
  encodeWavBlob,
  formatAudioError,
  getTrackClips,
  midiToNoteName,
  processPitchCorrectionSamples,
  snapMidiToScale,
  stripId3AndFindMpegSync,
  synthesizeBeatLoop,
} from './audioEngine';
import { BUILTIN_VOCAL_PRESETS, MUSICAL_KEYS } from './audioPresets';
import type { StudioTrack } from '../types/models';

describe('VocalPlug DSP, Safari Decoding & Multitrack Helpers', () => {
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
    const snapped = snapMidiToScale(61.1, 'C', 'major');
    expect([60, 62]).toContain(snapped);
    expect(midiToNoteName(69)).toBe('A4');
  });

  it('detects C major triad chord accurately with Krumhansl-Schmuckler chromagram', () => {
    const sr = 44100;
    const len = sr * 2;
    const samples = new Float32Array(len);
    const freqs = [261.63, 329.63, 392.0];
    for (let i = 0; i < len; i++) {
      samples[i] = freqs.reduce((s, f) => s + Math.sin((2 * Math.PI * f * i) / sr) * 0.25, 0);
    }
    const res = detectKeyFromSamples(samples, sr);
    expect(res.key).toBe('C');
    expect(res.scale).toBe('major');
  });

  it('encodes & pure-JS decodes 16-bit and 24-bit RIFF WAV cleanly', async () => {
    const ch = new Float32Array(441).map((_, i) => Math.sin((2 * Math.PI * 440 * i) / 44100) * 0.5);
    const wav24 = encodeWavBlob([ch, ch], 44100, 24);
    const arr = await wav24.arrayBuffer();
    const bytes = new Uint8Array(arr);
    expect(detectAudioContainer(bytes)).toBe('WAV (RIFF)');
    expect(wav24.size).toBe(44 + 441 * 2 * 3);

    const decoded = decodeWavArrayBuffer(arr);
    expect(decoded).not.toBeNull();
    expect(decoded!.sampleRate).toBe(44100);
    expect(decoded!.channels).toHaveLength(2);
    expect(decoded!.channels[0].length).toBe(441);
    expect(decoded!.channels[0][25]).toBeCloseTo(ch[25], 3);
  });

  it('strips ID3v2 headers to find MPEG sync and decodes MP3 via WASM mpg123 fallback', async () => {
    const sr = 44100;
    const samples = new Float32Array(sr * 0.5).map((_, i) => Math.sin((2 * Math.PI * 330 * i) / sr) * 0.4);
    const fakeAudioBuffer = {
      sampleRate: sr,
      numberOfChannels: 1,
      length: samples.length,
      duration: samples.length / sr,
      getChannelData: () => samples,
    } as unknown as AudioBuffer;

    const mp3Blob = encodeMp3Blob(fakeAudioBuffer, 128);
    const mp3Bytes = new Uint8Array(await mp3Blob.arrayBuffer());

    // Prepend a synthetic 20-byte ID3v2 header (10-byte header + 10-byte payload)
    const withId3 = new Uint8Array(20 + mp3Bytes.length);
    withId3.set([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x0a], 0);
    withId3.set(mp3Bytes, 20);
    expect(detectAudioContainer(withId3)).toBe('MP3 (ID3v2)');

    const stripped = stripId3AndFindMpegSync(withId3);
    expect(stripped).not.toBeNull();
    expect(stripped![0]).toBe(0xff);

    const decoder = new MPEGDecoder();
    await decoder.ready;
    try {
      const res = decoder.decode(stripped!);
      expect(res.samplesDecoded).toBeGreaterThan(10000);
      expect(res.sampleRate).toBe(44100);
    } finally {
      decoder.free();
    }
  });

  it('processes vocal pitch correction and noise gate with real DSP output', () => {
    const sr = 44100;
    const len = 8192;
    // Slightly flat A4 (428 Hz) -> should be processed without NaNs and maintain signal energy
    const input = new Float32Array(len).map((_, i) => Math.sin((2 * Math.PI * 428 * i) / sr) * 0.5);
    const out = processPitchCorrectionSamples(input, sr, {
      enabled: true,
      keyRoot: 'C',
      scaleMode: 'major',
      strength: 100,
      retuneMs: 5,
      formantBias: 0,
      gateThresholdDb: -50,
    });
    expect(out.length).toBe(len);
    let rms = 0;
    let diff = 0;
    for (let i = 0; i < len; i++) {
      expect(Number.isFinite(out[i])).toBe(true);
      rms += out[i] * out[i];
      diff += Math.abs(out[i] - input[i]);
    }
    expect(Math.sqrt(rms / len)).toBeGreaterThan(0.1);
    expect(diff / len).toBeGreaterThan(0.01); // Actually modified/pitch-shifted the vocal audio
  });

  it('never formats null errors as "null" and normalizes legacy tracks to clips', () => {
    const msg = formatAudioError(null, 'Decode failed');
    expect(msg).not.toBe('null');
    expect(msg.toLowerCase()).toContain('safari');

    const legacyTrack: StudioTrack = {
      id: 't1',
      name: 'Beat 1',
      kind: 'beat',
      authorId: 'u1',
      authorUsername: 'audio',
      mediaKey: 'mk1',
      peaks: [0.2, 0.9, 0.4],
      durationSec: 12,
      volume: 0.9,
      pan: 0,
      muted: false,
      solo: false,
      armed: false,
      trimStart: 0.25,
      trimEnd: 0.75,
      createdAt: '2026-12-26T00:00:00Z',
    };
    const clips = getTrackClips(legacyTrack);
    expect(clips).toHaveLength(1);
    expect(clips[0].offsetSec).toBeCloseTo(3, 2);
    expect(clips[0].durationSec).toBeCloseTo(6, 2);
  });

  it('synthesizes a 4-bar 808 trap groove matched to BPM and musical key', () => {
    const loop = synthesizeBeatLoop(140, 'F', 'minor', 22050);
    expect(loop.durationSec).toBeCloseTo((16 * 60) / 140, 2);
    expect(loop.peaks).toHaveLength(180);
    expect(loop.wavBlob.type).toBe('audio/wav');
    expect(loop.wavBlob.size).toBeGreaterThan(44);
  });
});
