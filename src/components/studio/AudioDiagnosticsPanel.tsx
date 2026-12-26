import React, { useRef, useState } from 'react';
import { Activity, CheckCircle2, FileAudio, Mic, Play, RefreshCw, XCircle } from 'lucide-react';
import {
  formatAudioError,
  type AudioDiagnosticsReport,
  type StudioAudioEngine,
} from '../../lib/audioEngine';

interface AudioDiagnosticsPanelProps {
  engine: StudioAudioEngine;
  selectedDeviceId: string;
  onSelectDeviceId: (id: string) => void;
}

const StatusBadge: React.FC<{ ok: boolean; label: string }> = ({ ok, label }) => (
  <span className={`vp-chip mono ${ok ? 'green' : 'pink'}`}>
    {ok ? <CheckCircle2 size={11} /> : <XCircle size={11} />} {label}
  </span>
);

export const AudioDiagnosticsPanel: React.FC<AudioDiagnosticsPanelProps> = ({
  engine,
  selectedDeviceId,
  onSelectDeviceId,
}) => {
  const [report, setReport] = useState<AudioDiagnosticsReport | null>(null);
  const [running, setRunning] = useState(false);
  const [micStatus, setMicStatus] = useState<string | null>(null);
  const [micLevel, setMicLevel] = useState(0);
  const [micTesting, setMicTesting] = useState(false);
  const [fileTestResult, setFileTestResult] = useState<string | null>(null);
  const [loopbackStatus, setLoopbackStatus] = useState<string | null>(null);
  const [loopbackUrl, setLoopbackUrl] = useState<string | null>(null);
  const micTimerRef = useRef<number | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);

  const runCheck = async () => {
    setRunning(true);
    try {
      const res = await engine.runDiagnostics();
      setReport(res);
    } catch (e) {
      setMicStatus(`Diagnostic error: ${formatAudioError(e)}`);
    } finally {
      setRunning(false);
    }
  };

  const stopMicMeter = () => {
    if (micTimerRef.current) cancelAnimationFrame(micTimerRef.current);
    micTimerRef.current = null;
    micStreamRef.current?.getTracks().forEach((t) => t.stop());
    micStreamRef.current = null;
    setMicTesting(false);
    setMicLevel(0);
  };

  const handleTestMic = async () => {
    if (micTesting) {
      stopMicMeter();
      return;
    }
    setMicStatus('Requesting microphone permission…');
    try {
      const ctx = await engine.ensureContext();
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: selectedDeviceId
          ? { deviceId: { ideal: selectedDeviceId }, echoCancellation: false, noiseSuppression: false, autoGainControl: false }
          : { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      micStreamRef.current = stream;
      const track = stream.getAudioTracks()[0];
      const settings = track?.getSettings?.();
      setMicStatus(
        `Mic LIVE: "${track?.label || 'Default Mic'}" (${settings?.sampleRate || ctx.sampleRate} Hz, ch=${settings?.channelCount || 1})`
      );
      setMicTesting(true);

      // Refresh device list now that permission is granted so USB-C headset labels appear
      const res = await engine.runDiagnostics();
      setReport(res);

      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      const buf = new Float32Array(analyser.fftSize);
      const loop = () => {
        if (!micStreamRef.current) return;
        analyser.getFloatTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
        setMicLevel(Math.min(1, Math.sqrt(sum / buf.length) * 4.2));
        micTimerRef.current = requestAnimationFrame(loop);
      };
      micTimerRef.current = requestAnimationFrame(loop);
    } catch (e) {
      setMicStatus(`Mic test failed: ${formatAudioError(e)}`);
      stopMicMeter();
    }
  };

  const handleTestDecodeFile = async (file?: File) => {
    if (!file) return;
    setFileTestResult(`Reading "${file.name}" (${(file.size / 1024).toFixed(1)} KB)…`);
    try {
      const rawBuf = await file.arrayBuffer();
      const res = await engine.decodeAudioInput(rawBuf, file.name);
      setFileTestResult(
        `OK via [${res.method}] · Container: ${res.container} · ${res.durationSec.toFixed(2)}s · ${res.sampleRate} Hz · ${res.channels}ch`
      );
    } catch (e) {
      setFileTestResult(`DECODE FAILED: ${formatAudioError(e)}`);
    }
  };

  const handleLoopbackTest = async () => {
    setLoopbackStatus('Recording 2.5s microphone sample via Web Audio PCM…');
    if (loopbackUrl) {
      URL.revokeObjectURL(loopbackUrl);
      setLoopbackUrl(null);
    }
    try {
      await engine.ensureContext();
      const dummyProject = {
        id: 'diag',
        ownerId: 'diag',
        ownerUsername: 'diag',
        title: 'Diag',
        bpm: 120,
        musicalKey: 'C',
        musicalScale: 'minor' as const,
        autotuneEnabled: false,
        autotuneStrength: 0,
        autotuneRetuneMs: 20,
        formantBias: 0,
        gateThresholdDb: -60,
        activePresetId: 'studio-clean',
        headphoneMode: true,
        lowLatencyMonitor: false,
        beatVolume: 0,
        vocalVolume: 1,
        isPublic: false,
        isOpenVerse: false,
        tracks: [],
        collaborators: [],
        comments: [],
        versions: [],
        createdAt: '',
        updatedAt: '',
      };
      await engine.startRecording(dummyProject, [], { deviceId: selectedDeviceId || undefined, startSec: 0 });
      await new Promise((r) => setTimeout(r, 2500));
      const rec = await engine.stopRecording();
      if (!rec) throw new Error('No audio returned.');
      const url = URL.createObjectURL(rec.blob);
      setLoopbackUrl(url);
      setLoopbackStatus(
        `Captured ${rec.durationSec.toFixed(2)}s via ${rec.captureMethod} (latency trim: ${rec.latencyAppliedMs}ms, peaks: ${rec.peaks.length})`
      );
    } catch (e) {
      setLoopbackStatus(`Loopback failed: ${formatAudioError(e)}`);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <strong style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
          <Activity size={14} className="green" /> Audio Diagnostics
        </strong>
        <button type="button" disabled={running} className="vp-btn vp-btn-green vp-btn-sm" onClick={() => void runCheck()}>
          <RefreshCw size={12} /> {running ? 'Testing…' : 'Run Check'}
        </button>
      </div>

      {report && (
        <div className="vp-card-tight" style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 11.5 }}>
          <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
            <StatusBadge ok={report.audioContextState === 'running'} label={`Ctx: ${report.audioContextState}`} />
            <StatusBadge ok={report.wavDecodeOk} label="WAV Decode" />
            <StatusBadge ok={report.wasmMp3Ready} label="WASM MP3" />
            <StatusBadge ok={report.recorderWorkletReady} label={report.recorderWorkletReady ? 'PCM Worklet' : 'PCM ScriptFallback'} />
            <StatusBadge ok={report.pitchWorkletReady} label="Auto-Tune DSP" />
          </div>
          <div className="mono dim">
            Sample Rate: <strong className="green">{report.sampleRate} Hz</strong> · Auto Latency:{' '}
            <strong className="pink">{report.autoLatencyMs} ms</strong> (base {report.baseLatencyMs}ms / out {report.outputLatencyMs}ms)
          </div>
          <div className="mono dim" style={{ wordBreak: 'break-word' }}>
            Platform: {report.isIOS ? 'iOS' : 'Non-iOS'} {report.isSafari ? 'Safari' : 'Browser'} · HTTPS: {report.isSecureContext ? 'Yes' : 'No'}
          </div>
          <div className="mono dim" style={{ wordBreak: 'break-word' }}>
            MediaRecorder: {report.supportedRecorderMimes.length > 0 ? report.supportedRecorderMimes.join(', ') : 'Using Direct Web Audio PCM'}
          </div>
        </div>
      )}

      {/* Microphone / USB-C Wired Headset selector */}
      <label className="vp-label">
        Microphone Input (USB-C Wired Headset / Built-In)
        <select
          className="vp-select"
          value={selectedDeviceId}
          onChange={(e) => onSelectDeviceId(e.target.value)}
        >
          <option value="">System Default (Auto USB-C / Wired)</option>
          {(report?.inputDevices || []).map((d) => (
            <option key={d.deviceId} value={d.deviceId}>
              {d.isLikelyHeadset ? '🎧 ' : ''}
              {d.label}
            </option>
          ))}
        </select>
      </label>

      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <button type="button" className={`vp-btn vp-btn-sm ${micTesting ? 'vp-btn-pink' : 'vp-btn-green-out'}`} onClick={() => void handleTestMic()}>
          <Mic size={13} /> {micTesting ? 'Stop Mic Test' : 'Test Mic Access'}
        </button>
        <button type="button" className="vp-btn vp-btn-pink-out vp-btn-sm" onClick={() => void handleLoopbackTest()}>
          <Play size={13} /> 2.5s Record Test
        </button>
      </div>

      {micTesting && (
        <div style={{ height: 10, borderRadius: 999, background: 'var(--bg-deep)', overflow: 'hidden', border: '1px solid var(--pink-border)' }}>
          <div
            style={{
              height: '100%',
              width: `${Math.round(micLevel * 100)}%`,
              background: 'linear-gradient(90deg, var(--green), var(--pink))',
              transition: 'width 50ms linear',
            }}
          />
        </div>
      )}
      {micStatus && <div className="vp-card-tight mono" style={{ fontSize: 11 }}>{micStatus}</div>}

      {loopbackStatus && (
        <div className="vp-card-tight mono" style={{ fontSize: 11, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span>{loopbackStatus}</span>
          {loopbackUrl && <audio src={loopbackUrl} controls style={{ width: '100%', height: 34 }} />}
        </div>
      )}

      {/* Test Any Audio File Decoder */}
      <label className="vp-btn vp-btn-ghost vp-btn-sm" style={{ cursor: 'pointer', alignSelf: 'flex-start' }}>
        <FileAudio size={13} /> Test Decode MP3 / WAV / M4A File
        <input
          type="file"
          accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg,.flac"
          hidden
          onChange={(e) => {
            void handleTestDecodeFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </label>
      {fileTestResult && (
        <div
          className="vp-card-tight mono"
          style={{
            fontSize: 11,
            borderColor: fileTestResult.startsWith('OK') ? 'var(--green-border)' : 'var(--pink-border)',
            wordBreak: 'break-word',
          }}
        >
          {fileTestResult}
        </div>
      )}
    </div>
  );
};
