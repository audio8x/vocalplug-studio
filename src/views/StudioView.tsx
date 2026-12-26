import React, { useEffect, useRef, useState } from 'react';
import {
  Copy, Download, History, MessageSquare, Play, Plus, Radio, Save, Sparkles, Square, Trash2, Upload, UserPlus, Users,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  computeWaveformPeaks, detectBPMFromBuffer, detectKeyFromSamples,
  StudioAudioEngine, synthesizeBeatLoop, type PitchTelemetry,
} from '../lib/audioEngine';
import { MUSICAL_KEYS } from '../lib/audioPresets';
import { getBlob, uuid } from '../lib/localDb';
import { uploadMediaAsset, validateAudioFile } from '../lib/supabase';
import type { ScaleMode, StudioProject, StudioTrack } from '../types/models';

const engine = new StudioAudioEngine();

const WaveformCanvas: React.FC<{ peaks: number[]; color: string; trimStart: number; trimEnd: number; progress: number }> = ({
  peaks, color, trimStart, trimEnd, progress,
}) => {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(120, Math.round(cv.clientWidth * dpr));
    const h = Math.round(78 * dpr);
    cv.width = w;
    cv.height = h;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);

    // Dim trimmed-out regions
    ctx.fillStyle = 'rgba(255,255,255,0.03)';
    ctx.fillRect(0, 0, w * trimStart, h);
    ctx.fillRect(w * trimEnd, 0, w * (1 - trimEnd), h);

    if (peaks.length === 0) return;
    const step = w / peaks.length;
    const barW = Math.max(1.5 * dpr, step - 1.5 * dpr);
    for (let i = 0; i < peaks.length; i++) {
      const frac = i / peaks.length;
      const inTrim = frac >= trimStart && frac <= trimEnd;
      const amp = Math.max(0.06, peaks[i]) * (h * 0.42);
      ctx.fillStyle = color;
      ctx.globalAlpha = inTrim ? (frac <= progress && progress > 0 ? 1 : 0.76) : 0.16;
      ctx.beginPath();
      ctx.roundRect(i * step, h / 2 - amp, barW, amp * 2, 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    if (progress > 0) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(progress * w, 0, 2 * dpr, h);
    }
  }, [peaks, color, trimStart, trimEnd, progress]);

  return <canvas ref={ref} style={{ width: '100%', height: 78, display: 'block' }} />;
};

export const StudioView: React.FC = () => {
  const {
    user, data, allPresets, activeProjectId, setActiveProjectId,
    upsertProject, deleteProject, removeTrackFromProject, duplicateProject,
    inviteCollaborator, respondInvite, addProjectComment, addProjectVersion,
    publishSong, saveCustomPreset, toast, setMainTab, setExploreTab, mode, realtimeConnected,
  } = useApp();

  const myProjects = data.projects.filter(
    (p) => p.ownerId === user?.id || p.collaborators.some((c) => c.userId === user?.id) || p.isOpenVerse
  );
  const project = myProjects.find((p) => p.id === activeProjectId) || myProjects[0] || null;
  const preset = allPresets.find((x) => x.id === project?.activePresetId) || allPresets[0];

  const [rackTab, setRackTab] = useState<'autotune' | 'presets' | 'collab' | 'versions'>('autotune');
  const [isPlaying, setIsPlaying] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [progress, setProgress] = useState(0);
  const [meters, setMeters] = useState({ l: 0, r: 0 });
  const [pitch, setPitch] = useState<PitchTelemetry | null>(null);
  const [inviteUser, setInviteUser] = useState('');
  const [inviteRole, setInviteRole] = useState<'editor' | 'vocalist' | 'viewer'>('vocalist');
  const [commentText, setCommentText] = useState('');
  const [commentTrackId, setCommentTrackId] = useState('');
  const [exportFormat, setExportFormat] = useState<'wav' | 'mp3'>('wav');
  const [exporting, setExporting] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  // Hydrate audio buffers from IndexedDB OR Supabase Storage remoteUrl
  useEffect(() => {
    if (!project) return;
    if (activeProjectId !== project.id) setActiveProjectId(project.id);
    let alive = true;
    project.tracks.forEach(async (t) => {
      if (engine.getTrackBuffer(t.id)) return;
      let blob: Blob | undefined;
      if (t.mediaKey) blob = await getBlob(t.mediaKey);
      if (!blob && t.remoteUrl) {
        try {
          const res = await fetch(t.remoteUrl);
          if (res.ok) blob = await res.blob();
        } catch { /* ignore network failure */ }
      }
      if (blob && alive) {
        try {
          const buf = await engine.decodeBlob(blob);
          engine.setTrackBuffer(t.id, buf);
          if (t.peaks.length === 0) {
            const peaks = computeWaveformPeaks(buf, 160);
            upsertProject({
              ...project,
              tracks: project.tracks.map((x) => (x.id === t.id ? { ...x, peaks, durationSec: buf.duration } : x)),
            });
          }
        } catch { /* ignore decode failure */ }
      }
    });
    return () => { alive = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.id, project?.tracks.length]);

  useEffect(() => {
    engine.onPitch = (p) => setPitch(p);
    let raf = 0;
    const tick = () => {
      if (engine.isPlaying || engine.isRecording) {
        const cur = engine.getCurrentTime();
        setProgress(engine.duration > 0 ? cur / engine.duration : 0);
        setMeters(engine.getStereoLevels());
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  if (!user) return null;

  const createNewProject = () => {
    const now = new Date().toISOString();
    const p: StudioProject = {
      id: uuid(), ownerId: user.id, ownerUsername: user.username,
      title: `Session ${myProjects.length + 1}`, bpm: 140, musicalKey: 'F', musicalScale: 'minor',
      autotuneEnabled: true, autotuneStrength: 85, autotuneRetuneMs: 12,
      formantBias: 0, gateThresholdDb: -46, activePresetId: allPresets[2]?.id || allPresets[0].id,
      headphoneMode: true, lowLatencyMonitor: false, beatVolume: 0.78, vocalVolume: 0.92,
      isPublic: false, isOpenVerse: false,
      tracks: [
        {
          id: uuid(), name: 'Lead Vocal', kind: 'vocal', authorId: user.id, authorUsername: user.username,
          peaks: [], durationSec: 0, volume: 0.95, pan: 0, muted: false, solo: false, armed: true,
          trimStart: 0, trimEnd: 1, createdAt: now,
        },
      ],
      collaborators: [], comments: [], versions: [],
      createdAt: now, updatedAt: now,
    };
    upsertProject(p);
    setActiveProjectId(p.id);
    toast(`Created "${p.title}"`, 'green');
  };

  if (!project) {
    return (
      <div className="vp-empty" style={{ marginTop: 40 }}>
        <strong>No studio projects yet.</strong>
        <p style={{ margin: '0 0 14px' }}>Create your first multitrack recording project with real-time Auto-Tune and 12 studio vocal presets.</p>
        <button type="button" className="vp-btn vp-btn-green" onClick={createNewProject}>
          <Plus size={16} /> New Recording Project
        </button>
      </div>
    );
  }

  const pendingInvite = project.collaborators.find((c) => c.userId === user.id && c.status === 'pending');

  const updateProject = (patch: Partial<StudioProject>) => {
    upsertProject({ ...project, ...patch });
  };

  const updateTrack = (trackId: string, patch: Partial<StudioTrack>) => {
    updateProject({ tracks: project.tracks.map((t) => (t.id === trackId ? { ...t, ...patch } : t)) });
  };

  const handleImportBeat = async (file?: File) => {
    if (!file) return;
    const err = validateAudioFile(file);
    if (err) { toast(err, 'pink'); return; }
    try {
      toast(`Decoding "${file.name}"…`, 'green');
      const uploaded = await uploadMediaAsset('beats', user.id, file, 'mp3');
      const buf = await engine.decodeBlob(file);
      const peaks = computeWaveformPeaks(buf, 160);
      const detectedKey = detectKeyFromSamples(buf.getChannelData(0), buf.sampleRate);
      const detectedBpm = detectBPMFromBuffer(buf);
      const trackId = uuid();
      engine.setTrackBuffer(trackId, buf);
      const beatTrack: StudioTrack = {
        id: trackId,
        name: file.name.replace(/\.[^.]+$/, ''),
        kind: 'beat',
        authorId: user.id,
        authorUsername: user.username,
        mediaKey: uploaded.mediaKey,
        remoteUrl: uploaded.remoteUrl,
        peaks,
        durationSec: buf.duration,
        volume: 0.85,
        pan: 0,
        muted: false,
        solo: false,
        armed: false,
        trimStart: 0,
        trimEnd: 1,
        createdAt: new Date().toISOString(),
      };
      updateProject({
        bpm: detectedBpm,
        musicalKey: detectedKey.key,
        musicalScale: detectedKey.scale,
        tracks: [beatTrack, ...project.tracks],
      });
      toast(`Imported beat · Detected ${detectedKey.key} ${detectedKey.scale} (${detectedKey.confidence}%) · ${detectedBpm} BPM`, 'green');
    } catch (e) {
      toast(`Could not decode audio: ${String(e)}`, 'pink');
    }
  };

  const handleGenerateBeat = async () => {
    try {
      const synth = synthesizeBeatLoop(project.bpm, project.musicalKey, project.musicalScale, 44100);
      const uploaded = await uploadMediaAsset('beats', user.id, synth.wavBlob, 'wav');
      const buf = await engine.decodeBlob(synth.wavBlob);
      const trackId = uuid();
      engine.setTrackBuffer(trackId, buf);
      const beatTrack: StudioTrack = {
        id: trackId,
        name: `808 Groove (${project.musicalKey} ${project.musicalScale} · ${project.bpm} BPM)`,
        kind: 'beat',
        authorId: user.id,
        authorUsername: user.username,
        mediaKey: uploaded.mediaKey,
        remoteUrl: uploaded.remoteUrl,
        peaks: synth.peaks,
        durationSec: buf.duration,
        volume: 0.84,
        pan: 0,
        muted: false,
        solo: false,
        armed: false,
        trimStart: 0,
        trimEnd: 1,
        createdAt: new Date().toISOString(),
      };
      updateProject({ tracks: [beatTrack, ...project.tracks] });
      toast(`Generated 4-bar 808 beat in ${project.musicalKey} ${project.musicalScale} at ${project.bpm} BPM!`, 'green');
    } catch (e) {
      toast(`Beat synth failed: ${String(e)}`, 'pink');
    }
  };

  const handleTogglePlay = async () => {
    if (engine.isPlaying) {
      engine.pause();
      setIsPlaying(false);
    } else {
      await engine.playProject(project, preset);
      setIsPlaying(engine.isPlaying);
      if (!engine.isPlaying) toast('Import a beat, generate an 808 groove, or record a vocal track first.', 'pink');
    }
  };

  const handleToggleRecord = async () => {
    if (engine.isRecording) {
      try {
        const res = await engine.stopRecording();
        setIsRecording(false);
        setIsPlaying(false);
        if (res) {
          const armed = project.tracks.find((t) => t.armed && t.kind !== 'beat') || project.tracks.find((t) => t.kind !== 'beat');
          const uploaded = await uploadMediaAsset('vocals', user.id, res.blob, 'webm');
          if (armed) {
            engine.setTrackBuffer(armed.id, res.buffer);
            updateTrack(armed.id, {
              mediaKey: uploaded.mediaKey,
              remoteUrl: uploaded.remoteUrl,
              peaks: res.peaks,
              durationSec: res.buffer.duration,
            });
            toast(`Saved vocal take to "${armed.name}" (${res.buffer.duration.toFixed(1)}s)`, 'pink');
          }
        }
      } catch (e) {
        setIsRecording(false);
        toast(`Recording decode failed: ${String(e)}`, 'pink');
      }
      return;
    }
    try {
      await engine.startRecording(project, preset);
      setIsRecording(true);
      setIsPlaying(true);
      toast('Recording live! Wired headphone mic mode ' + (project.headphoneMode ? 'ON.' : 'OFF.'), 'pink');
    } catch (e) {
      toast(`Mic unavailable: ${e instanceof Error ? e.message : String(e)}`, 'pink');
    }
  };

  const handleExport = async (publishAfter = false) => {
    setExporting(true);
    try {
      const blob = await engine.exportProject(project, preset, exportFormat, 24);
      const safeName = project.title.replace(/[^a-z0-9_-]+/gi, '_');
      if (publishAfter) {
        const uploaded = await uploadMediaAsset('songs', user.id, blob, exportFormat);
        const credits = Array.from(new Set([`@${project.ownerUsername}`, ...project.collaborators.filter((c) => c.status === 'accepted').map((c) => `@${c.username}`)]));
        publishSong({
          artistId: user.id,
          artistName: user.displayName,
          artistUsername: user.username,
          projectId: project.id,
          title: project.title,
          genre: 'Underground',
          bpm: project.bpm,
          musicalKey: `${project.musicalKey} ${project.musicalScale}`,
          audioKey: uploaded.mediaKey,
          audioUrl: uploaded.remoteUrl,
          durationSec: engine.duration,
          credits,
          allowSoundReuse: true,
          isOpenVerse: project.isOpenVerse,
          isPromoted: false,
          isExclusive: false,
        });
        setExploreTab('music');
        setMainTab('explore');
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${safeName}.${exportFormat}`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        toast(`Exported ${safeName}.${exportFormat.toUpperCase()}!`, 'pink');
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'pink');
    } finally {
      setExporting(false);
    }
  };

  const saveVersionSnapshot = () => {
    const label = `v${project.versions.length + 1} · ${preset.name}`;
    addProjectVersion(project.id, {
      label,
      authorUsername: user.username,
      bpm: project.bpm,
      key: project.musicalKey,
      scale: project.musicalScale,
      presetName: preset.name,
      trackCount: project.tracks.length,
    });
    toast(`Saved version snapshot ${label}`, 'green');
  };

  return (
    <div>
      <div className="vp-page-head" style={{ marginBottom: 12 }}>
        <div>
          <input
            className="display"
            style={{ background: 'transparent', border: 'none', fontSize: 24, fontWeight: 800, padding: 0, width: '100%', maxWidth: 340 }}
            value={project.title}
            onChange={(e) => updateProject({ title: e.target.value })}
            aria-label="Project title"
          />
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
            <span className="vp-chip green mono">{project.musicalKey} {project.musicalScale}</span>
            <span className="vp-chip mono">{project.bpm} BPM</span>
            <span className="vp-chip pink mono">{preset.name}</span>
            {project.isOpenVerse && <span className="vp-chip pink mono">OPEN VERSE</span>}
            {mode === 'supabase' && (
              <span className={`vp-chip mono ${realtimeConnected ? 'green' : ''}`}>
                <Radio size={10} /> {realtimeConnected ? 'Collab Sync Live' : 'Cloud Sync'}
              </span>
            )}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <select className="vp-select" style={{ width: 'auto', padding: '6px 10px', fontSize: 12 }} value={project.id} onChange={(e) => setActiveProjectId(e.target.value)}>
            {myProjects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
          </select>
          <button type="button" className="vp-btn vp-btn-ghost vp-btn-sm" onClick={createNewProject} title="New project"><Plus size={14} /></button>
          <button type="button" className="vp-btn vp-btn-ghost vp-btn-sm" onClick={() => { const c = duplicateProject(project.id); if (c) setActiveProjectId(c.id); }} title="Duplicate"><Copy size={14} /></button>
          <button type="button" className="vp-btn vp-btn-ghost vp-btn-sm" onClick={saveVersionSnapshot} title="Save Version"><Save size={14} /></button>
          {project.ownerId === user.id && myProjects.length > 1 && (
            <button type="button" className="vp-btn vp-btn-danger vp-btn-sm" onClick={() => deleteProject(project.id)} title="Delete"><Trash2 size={14} /></button>
          )}
        </div>
      </div>

      {pendingInvite && (
        <div className="vp-card" style={{ marginBottom: 12, borderColor: 'var(--pink)', background: 'var(--pink-dim)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <span>You were invited as <strong>{pendingInvite.role}</strong> on this project.</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="vp-btn vp-btn-green vp-btn-sm" onClick={() => respondInvite(project.id, 'accepted')}>Accept</button>
            <button type="button" className="vp-btn vp-btn-ghost vp-btn-sm" onClick={() => respondInvite(project.id, 'declined')}>Decline</button>
          </div>
        </div>
      )}

      {/* TRANSPORT + INDEPENDENT BUS VOLUME */}
      <div className="vp-card" style={{ marginBottom: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="vp-btn vp-btn-ghost" style={{ width: 40, height: 40, padding: 0 }} onClick={() => { engine.stop(); setIsPlaying(false); setProgress(0); }} aria-label="Stop">
            <Square size={15} fill="currentColor" />
          </button>
          <button type="button" className="vp-btn vp-btn-green" style={{ width: 44, height: 44, padding: 0, borderRadius: 14 }} onClick={handleTogglePlay} aria-label="Play or Pause">
            {isPlaying ? <Square size={15} fill="currentColor" /> : <Play size={17} fill="currentColor" />}
          </button>
          <button type="button" className={`vp-btn vp-btn-pink ${isRecording ? 'is-rec-pulse' : ''}`} style={{ width: 44, height: 44, padding: 0, borderRadius: '50%' }} onClick={handleToggleRecord} aria-label="Record">
            <span style={{ width: 13, height: 13, borderRadius: '50%', background: '#09090b', display: 'block' }} />
          </button>
          <input ref={fileRef} type="file" accept="audio/*,.mp3,.wav,.m4a" hidden onChange={(e) => { void handleImportBeat(e.target.files?.[0]); e.target.value = ''; }} />
          <button type="button" className="vp-btn vp-btn-green-out vp-btn-sm" onClick={() => fileRef.current?.click()}>
            <Upload size={14} /> Import Beat
          </button>
          <button type="button" className="vp-btn vp-btn-pink-out vp-btn-sm" onClick={() => void handleGenerateBeat()}>
            <Sparkles size={14} /> 808 Beat Synth
          </button>
        </div>

        <div style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5 }} className="mono green">
            BEAT <input type="range" className="vp-slider" style={{ width: 76 }} min={0} max={1.4} step={0.02} value={project.beatVolume} onChange={(e) => updateProject({ beatVolume: Number(e.target.value) })} />
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5 }} className="mono pink">
            VOX <input type="range" className="vp-slider pink" style={{ width: 76 }} min={0} max={1.4} step={0.02} value={project.vocalVolume} onChange={(e) => updateProject({ vocalVolume: Number(e.target.value) })} />
          </label>
          <select className="vp-select" style={{ width: 'auto', padding: '5px 8px', fontSize: 12 }} value={exportFormat} onChange={(e) => setExportFormat(e.target.value as 'wav' | 'mp3')}>
            <option value="wav">WAV (24-bit)</option>
            <option value="mp3">MP3 (192k)</option>
          </select>
          <button type="button" disabled={exporting} className="vp-btn vp-btn-pink vp-btn-sm" onClick={() => void handleExport(false)}>
            <Download size={14} /> {exporting ? 'Rendering…' : 'Export'}
          </button>
          <button type="button" disabled={exporting} className="vp-btn vp-btn-green vp-btn-sm" onClick={() => void handleExport(true)}>
            Publish
          </button>
        </div>
      </div>

      {/* STUDIO SPLIT */}
      <div className="vp-studio-split">
        {/* MULTITRACK TIMELINE */}
        <section className="vp-card" style={{ padding: 0, overflow: 'hidden' }}>
          <div style={{ padding: '10px 14px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 13.5 }}>Multitrack Timeline ({project.tracks.length})</strong>
            <button
              type="button"
              className="vp-btn vp-btn-pink-out vp-btn-sm"
              onClick={() => updateProject({
                tracks: [
                  ...project.tracks,
                  {
                    id: uuid(), name: `Vocal Track ${project.tracks.length + 1}`, kind: 'vocal',
                    authorId: user.id, authorUsername: user.username, peaks: [], durationSec: 0,
                    volume: 0.85, pan: 0, muted: false, solo: false, armed: false,
                    trimStart: 0, trimEnd: 1, createdAt: new Date().toISOString(),
                  },
                ],
              })}
            >
              + Add Vocal Track
            </button>
          </div>

          {project.tracks.map((t) => (
            <div key={t.id} className="vp-track-row">
              <div className="vp-track-ctrl">
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span className={`vp-badge-dot ${t.kind === 'beat' ? 'beat' : 'vocal'}`} />
                  <strong style={{ fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.name}</strong>
                </div>
                <div className="dim mono" style={{ fontSize: 10 }}>@{t.authorUsername}</div>
                <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                  <button type="button" className={`vp-chip mono ${t.muted ? 'pink' : ''}`} onClick={() => updateTrack(t.id, { muted: !t.muted })}>M</button>
                  <button type="button" className={`vp-chip mono ${t.solo ? 'green' : ''}`} onClick={() => updateTrack(t.id, { solo: !t.solo })}>S</button>
                  {t.kind !== 'beat' && (
                    <button type="button" className={`vp-chip mono ${t.armed ? 'pink' : ''}`} style={t.armed ? { background: 'var(--pink)', color: '#09090b' } : {}} onClick={() => updateProject({ tracks: project.tracks.map((x) => ({ ...x, armed: x.id === t.id })) })}>R</button>
                  )}
                  <button type="button" className="vp-chip mono" onClick={() => removeTrackFromProject(project.id, t.id)} aria-label="Delete track">×</button>
                </div>
                <input type="range" className={`vp-slider ${t.kind === 'beat' ? '' : 'pink'}`} min={0} max={1.4} step={0.02} value={t.volume} onChange={(e) => updateTrack(t.id, { volume: Number(e.target.value) })} />
              </div>
              <div style={{ position: 'relative', padding: '4px 6px' }}>
                <WaveformCanvas peaks={t.peaks} color={t.kind === 'beat' ? '#39FF88' : '#FF4FA3'} trimStart={t.trimStart} trimEnd={t.trimEnd} progress={progress} />
                {t.peaks.length === 0 ? (
                  <div className="dim mono" style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center', padding: '0 10px', fontSize: 11, pointerEvents: 'none' }}>
                    Arm R and hit Record — or import/generate a beat
                  </div>
                ) : (
                  <div style={{ display: 'flex', gap: 10, padding: '2px 4px', fontSize: 10 }} className="mono dim">
                    <label style={{ display: 'flex', alignItems: 'center', gap: 4, flex: 1 }}>
                      IN <input type="range" min={0} max={0.8} step={0.01} value={t.trimStart} onChange={(e) => updateTrack(t.id, { trimStart: Math.min(Number(e.target.value), t.trimEnd - 0.05) })} />
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 4, flex: 1 }}>
                      OUT <input type="range" min={0.2} max={1} step={0.01} value={t.trimEnd} onChange={(e) => updateTrack(t.id, { trimEnd: Math.max(Number(e.target.value), t.trimStart + 0.05) })} />
                    </label>
                  </div>
                )}
              </div>
            </div>
          ))}

          {/* STEREO METERS */}
          <div style={{ padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: 6, background: 'var(--surface)' }}>
            {(['l', 'r'] as const).map((ch) => (
              <div key={ch} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 10.5 }} className="mono dim">
                <span>{ch.toUpperCase()}</span>
                <div style={{ flex: 1, height: 7, borderRadius: 999, background: 'var(--bg-deep)', overflow: 'hidden' }}>
                  <div style={{ height: '100%', width: `${Math.round(meters[ch] * 100)}%`, background: 'linear-gradient(90deg, var(--green) 0%, var(--green) 76%, var(--pink) 100%)', transition: 'width 60ms linear' }} />
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* RIGHT DSP / COLLAB RACK */}
        <aside className="vp-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="vp-tabs">
            <button type="button" className={`vp-tab ${rackTab === 'autotune' ? 'active-pink' : ''}`} onClick={() => setRackTab('autotune')}>Auto-Tune</button>
            <button type="button" className={`vp-tab ${rackTab === 'presets' ? 'active-pink' : ''}`} onClick={() => setRackTab('presets')}>Presets ({allPresets.length})</button>
            <button type="button" className={`vp-tab ${rackTab === 'collab' ? 'active-green' : ''}`} onClick={() => setRackTab('collab')}>Collab</button>
            <button type="button" className={`vp-tab ${rackTab === 'versions' ? 'active-green' : ''}`} onClick={() => setRackTab('versions')}>History</button>
          </div>

          {rackTab === 'autotune' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
              <div className="vp-card-tight" style={{ borderColor: 'var(--pink-border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <div className="mono dim" style={{ fontSize: 10 }}>AUDIOWORKLET PITCH</div>
                  <div className="display pink" style={{ fontSize: 30, fontWeight: 800, lineHeight: 1.05 }}>{pitch ? pitch.note : '—'}</div>
                </div>
                <div className="mono" style={{ textAlign: 'right', fontSize: 11.5 }}>
                  <div className="green">Snap: {pitch ? pitch.targetNote : '—'}</div>
                  <div className="muted">{pitch ? `${pitch.freq.toFixed(1)} Hz (${pitch.cents > 0 ? '+' : ''}${pitch.cents}c)` : 'Ready'}</div>
                </div>
              </div>

              <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12.5 }}>
                <span>Real-Time Auto-Tune</span>
                <input type="checkbox" checked={project.autotuneEnabled} onChange={(e) => updateProject({ autotuneEnabled: e.target.checked })} />
              </label>

              <div className="vp-grid-2" style={{ gap: 8 }}>
                <label className="vp-label">
                  Musical Key (All 12)
                  <select className="vp-select" value={project.musicalKey} onChange={(e) => updateProject({ musicalKey: e.target.value })}>
                    {MUSICAL_KEYS.map((k) => <option key={k} value={k}>{k}</option>)}
                  </select>
                </label>
                <label className="vp-label">
                  Scale
                  <select className="vp-select" value={project.musicalScale} onChange={(e) => updateProject({ musicalScale: e.target.value as ScaleMode })}>
                    <option value="minor">Minor</option>
                    <option value="major">Major</option>
                  </select>
                </label>
              </div>

              <label className="vp-label">
                <span>Tempo <strong className="green mono">{project.bpm} BPM</strong></span>
                <input type="range" className="vp-slider" min={70} max={200} value={project.bpm} onChange={(e) => updateProject({ bpm: Number(e.target.value) })} />
              </label>
              <label className="vp-label">
                <span>Strength <strong className="pink mono">{project.autotuneStrength}%</strong></span>
                <input type="range" className="vp-slider pink" min={0} max={100} value={project.autotuneStrength} onChange={(e) => updateProject({ autotuneStrength: Number(e.target.value) })} />
              </label>
              <label className="vp-label">
                <span>Retune Speed <strong className="pink mono">{project.autotuneRetuneMs} ms</strong></span>
                <input type="range" className="vp-slider pink" min={0} max={120} value={project.autotuneRetuneMs} onChange={(e) => updateProject({ autotuneRetuneMs: Number(e.target.value) })} />
              </label>
              <label className="vp-label">
                <span>Noise Gate <strong className="green mono">{project.gateThresholdDb} dB</strong></span>
                <input type="range" className="vp-slider" min={-80} max={-15} value={project.gateThresholdDb} onChange={(e) => updateProject({ gateThresholdDb: Number(e.target.value) })} />
              </label>
              <label className="vp-label">
                <span>Formant <strong className="mono">{project.formantBias > 0 ? '+' : ''}{project.formantBias}</strong></span>
                <input type="range" className="vp-slider pink" min={-6} max={6} step={1} value={project.formantBias} onChange={(e) => updateProject({ formantBias: Number(e.target.value) })} />
              </label>

              <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
                <span>Wired Headphone Mic Optimization</span>
                <input type="checkbox" checked={project.headphoneMode} onChange={(e) => updateProject({ headphoneMode: e.target.checked })} />
              </label>
              <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
                <span>Low-Latency Direct Monitor</span>
                <input type="checkbox" checked={project.lowLatencyMonitor} onChange={(e) => updateProject({ lowLatencyMonitor: e.target.checked })} />
              </label>
            </div>
          )}

          {rackTab === 'presets' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="vp-grid-2" style={{ gap: 8, maxHeight: 320, overflowY: 'auto' }}>
                {allPresets.map((pr) => {
                  const sel = pr.id === project.activePresetId;
                  return (
                    <button
                      key={pr.id}
                      type="button"
                      className="vp-card-tight"
                      style={{ textAlign: 'left', borderColor: sel ? 'var(--pink)' : 'var(--border)', background: sel ? 'var(--pink-dim)' : 'var(--bg-deep)' }}
                      onClick={() => updateProject({ activePresetId: pr.id, autotuneStrength: pr.autotuneStrength, autotuneRetuneMs: pr.retuneMs, gateThresholdDb: pr.gateThresholdDb, formantBias: pr.formantBias })}
                    >
                      <strong style={{ fontSize: 12, color: sel ? 'var(--pink)' : 'var(--text)', display: 'block' }}>{pr.name}</strong>
                      <span className="dim" style={{ fontSize: 10.5 }}>{pr.category} · {pr.retuneMs}ms</span>
                    </button>
                  );
                })}
              </div>
              <form style={{ display: 'flex', gap: 6 }} onSubmit={(e) => {
                e.preventDefault();
                if (!newPresetName.trim()) return;
                saveCustomPreset({ ...preset, id: uuid(), name: newPresetName.trim(), category: 'Custom', isPremium: false });
                setNewPresetName('');
              }}>
                <input className="vp-input" style={{ padding: '7px 10px', fontSize: 12 }} placeholder="Save custom preset…" value={newPresetName} onChange={(e) => setNewPresetName(e.target.value)} />
                <button type="submit" className="vp-btn vp-btn-pink-out vp-btn-sm">Save</button>
              </form>
            </div>
          )}

          {rackTab === 'collab' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12.5 }}>
                <span>Public Open-Verse Challenge</span>
                <input type="checkbox" checked={project.isOpenVerse} onChange={(e) => updateProject({ isOpenVerse: e.target.checked })} />
              </label>

              <form style={{ display: 'flex', flexDirection: 'column', gap: 6 }} onSubmit={(e) => {
                e.preventDefault();
                const err = inviteCollaborator(project.id, inviteUser, inviteRole);
                if (err) toast(err, 'pink'); else setInviteUser('');
              }}>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input className="vp-input" style={{ padding: '7px 10px', fontSize: 12 }} placeholder="@username" value={inviteUser} onChange={(e) => setInviteUser(e.target.value)} />
                  <select className="vp-select" style={{ width: 'auto', fontSize: 12 }} value={inviteRole} onChange={(e) => setInviteRole(e.target.value as 'editor' | 'vocalist' | 'viewer')}>
                    <option value="vocalist">Vocalist</option>
                    <option value="editor">Editor</option>
                    <option value="viewer">Viewer</option>
                  </select>
                </div>
                <button type="submit" className="vp-btn vp-btn-green vp-btn-sm"><UserPlus size={14} /> Send Collab Invite</button>
              </form>

              <div style={{ fontSize: 12 }}>
                <strong style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}><Users size={14} className="green" /> Collaborators ({project.collaborators.length})</strong>
                {project.collaborators.length === 0 ? <span className="dim">No collaborators invited yet.</span> : project.collaborators.map((c) => (
                  <div key={c.id} className="vp-card-tight" style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                    <span className="mono">@{c.username} · {c.role}</span>
                    <span className={`vp-chip ${c.status === 'accepted' ? 'green' : 'pink'}`}>{c.status}</span>
                  </div>
                ))}
              </div>

              <div style={{ borderTop: '1px solid var(--border)', paddingTop: 10 }}>
                <strong style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, marginBottom: 6 }}><MessageSquare size={14} className="pink" /> Track Comments</strong>
                <form style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 8 }} onSubmit={(e) => {
                  e.preventDefault();
                  if (!commentText.trim()) return;
                  addProjectComment(project.id, {
                    trackId: commentTrackId || undefined,
                    authorId: user.id,
                    authorUsername: user.username,
                    timestampSec: engine.getCurrentTime(),
                    body: commentText.trim(),
                  });
                  setCommentText('');
                }}>
                  <select className="vp-select" style={{ fontSize: 12 }} value={commentTrackId} onChange={(e) => setCommentTrackId(e.target.value)}>
                    <option value="">General Project Note</option>
                    {project.tracks.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input className="vp-input" style={{ padding: '7px 10px', fontSize: 12 }} placeholder="Leave timestamped feedback…" value={commentText} onChange={(e) => setCommentText(e.target.value)} />
                    <button type="submit" className="vp-btn vp-btn-pink-out vp-btn-sm">Add</button>
                  </div>
                </form>
                {project.comments.slice(0, 6).map((cm) => (
                  <div key={cm.id} className="vp-card-tight" style={{ fontSize: 12, marginBottom: 4 }}>
                    <strong className="green">@{cm.authorUsername}</strong> <span className="dim mono">{(cm.timestampSec || 0).toFixed(1)}s</span>: {cm.body}
                  </div>
                ))}
              </div>
            </div>
          )}

          {rackTab === 'versions' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <button type="button" className="vp-btn vp-btn-green-out vp-btn-sm" onClick={saveVersionSnapshot}><History size={14} /> Save New Version</button>
              {project.versions.length === 0 ? <div className="dim" style={{ fontSize: 12 }}>No saved versions yet.</div> : project.versions.map((v) => (
                <div key={v.id} className="vp-card-tight" style={{ fontSize: 12 }}>
                  <strong className="green">{v.label}</strong>
                  <div className="dim mono">{v.key} {v.scale} · {v.bpm} BPM · {v.trackCount} tracks · @{v.authorUsername}</div>
                </div>
              ))}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
