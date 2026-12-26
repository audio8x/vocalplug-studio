import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Check,
  Copy,
  Download,
  History,
  MessageSquare,
  Pause,
  Play,
  Plus,
  Radio,
  Redo2,
  Repeat,
  Save,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  Upload,
  UserPlus,
  Users,
  Volume2,
} from 'lucide-react';
import { AudioDiagnosticsPanel } from '../components/studio/AudioDiagnosticsPanel';
import { MultitrackTimeline, type SelectedClipRef } from '../components/studio/MultitrackTimeline';
import { useApp } from '../context/AppContext';
import {
  computeClipWaveformPeaks,
  computeWaveformPeaks,
  detectBPMFromBuffer,
  detectKeyFromSamples,
  formatAudioError,
  getTrackClips,
  StudioAudioEngine,
  synthesizeBeatLoop,
  type PitchTelemetry,
} from '../lib/audioEngine';
import { MUSICAL_KEYS } from '../lib/audioPresets';
import { getBlob, uuid } from '../lib/localDb';
import { uploadMediaAsset, validateAudioFile } from '../lib/supabase';
import type { AudioClip, ScaleMode, StudioProject, StudioTrack } from '../types/models';

const engine = new StudioAudioEngine();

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

  const [rackTab, setRackTab] = useState<'autotune' | 'presets' | 'collab' | 'history' | 'diag'>('autotune');
  const [isPlaying, setIsPlaying] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [meters, setMeters] = useState({ l: 0, r: 0 });
  const [pitch, setPitch] = useState<PitchTelemetry | null>(null);
  const [selectedClip, setSelectedClip] = useState<SelectedClipRef | null>(null);
  const [selectedFxTrackId, setSelectedFxTrackId] = useState<string | null>(null);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');

  // Live recording waveform state
  const [liveRecPeaks, setLiveRecPeaks] = useState<number[]>([]);
  const [liveRecStartSec, setLiveRecStartSec] = useState(0);
  const [liveRecElapsedSec, setLiveRecElapsedSec] = useState(0);

  // Undo / Redo history per active session
  const [undoStack, setUndoStack] = useState<StudioProject[]>([]);
  const [redoStack, setRedoStack] = useState<StudioProject[]>([]);
  const [lastSavedLabel, setLastSavedLabel] = useState<string>('Auto-saved');

  // Collab / Export / Preset form states
  const [inviteUser, setInviteUser] = useState('');
  const [inviteRole, setInviteRole] = useState<'editor' | 'vocalist' | 'viewer'>('vocalist');
  const [commentText, setCommentText] = useState('');
  const [commentTrackId, setCommentTrackId] = useState('');
  const [exportFormat, setExportFormat] = useState<'wav' | 'mp3'>('wav');
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);
  const projectRef = useRef<StudioProject | null>(project);
  const allPresetsRef = useRef(allPresets);
  useEffect(() => {
    projectRef.current = project;
    allPresetsRef.current = allPresets;
  }, [project, allPresets]);

  // Hydrate all clip & legacy track audio buffers from IndexedDB OR Supabase Storage remoteUrl
  useEffect(() => {
    if (!project) return;
    if (activeProjectId !== project.id) setActiveProjectId(project.id);
    let alive = true;

    const loadMissingBuffers = async () => {
      for (const track of project.tracks) {
        const clips = getTrackClips(track);
        for (const clip of clips) {
          const bufKey = clip.mediaKey || clip.id;
          if (engine.getBuffer(bufKey)) continue;
          let blob: Blob | undefined;
          if (clip.mediaKey) blob = await getBlob(clip.mediaKey);
          if (!blob && clip.remoteUrl) {
            try {
              const res = await fetch(clip.remoteUrl);
              if (res.ok) blob = await res.blob();
            } catch {
              /* ignore network failure */
            }
          }
          if (blob && alive) {
            try {
              const buf = await engine.decodeBlob(blob, clip.name);
              engine.setBuffer(bufKey, buf);
              engine.setBuffer(clip.id, buf);
              if (clip.peaks.length === 0) {
                const peaks = computeClipWaveformPeaks(buf, clip.offsetSec, clip.durationSec || buf.duration, 180);
                const latest = projectRef.current;
                if (latest && latest.id === project.id) {
                  upsertProject({
                    ...latest,
                    tracks: latest.tracks.map((tr) =>
                      tr.id === track.id
                        ? {
                            ...tr,
                            peaks,
                            durationSec: buf.duration,
                            clips: getTrackClips(tr).map((c) =>
                              c.id === clip.id
                                ? { ...c, peaks, sourceDurationSec: buf.duration, durationSec: c.durationSec || buf.duration }
                                : c
                            ),
                          }
                        : tr
                    ),
                  });
                }
              }
            } catch {
              /* buffer will decode on demand after user gesture on iOS Safari */
            }
          }
        }
      }
    };

    void loadMissingBuffers();
    return () => {
      alive = false;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.id, project?.tracks.length]);

  // Synchronized playhead + stereo meters + live recording waveform loop
  useEffect(() => {
    engine.onPitch = (p) => setPitch(p);
    engine.onPlaybackEnded = () => {
      setIsPlaying(false);
      setPlayheadSec(engine.getCurrentTime());
    };
    engine.onLivePeak = (peak, elapsedSec) => {
      setLiveRecElapsedSec(elapsedSec);
      setLiveRecPeaks((prev) => {
        const next = prev.length > 600 ? [...prev.slice(-599), peak] : [...prev, peak];
        return next;
      });
    };

    let raf = 0;
    const tick = () => {
      if (engine.isPlaying || engine.isRecording) {
        setPlayheadSec(engine.getCurrentTime());
        setMeters(engine.getStereoLevels());
      } else {
        setMeters((m) => (m.l > 0.005 || m.r > 0.005 ? { l: m.l * 0.82, r: m.r * 0.82 } : m));
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const commitProject = useCallback(
    (next: StudioProject, recordUndo = true) => {
      if (recordUndo && projectRef.current && projectRef.current.id === next.id) {
        const snap = JSON.parse(JSON.stringify(projectRef.current)) as StudioProject;
        setUndoStack((prev) => [...prev.slice(-29), snap]);
        setRedoStack([]);
      }
      upsertProject(next);
      const t = new Date();
      setLastSavedLabel(`Saved ${t.getHours().toString().padStart(2, '0')}:${t.getMinutes().toString().padStart(2, '0')}`);
    },
    [upsertProject]
  );

  const handleUndo = () => {
    if (!project || undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((r) => [...r.slice(-29), JSON.parse(JSON.stringify(project)) as StudioProject]);
    upsertProject(prev);
    toast('Undid last change', 'green');
  };

  const handleRedo = () => {
    if (!project || redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((s) => [...s.slice(-29), JSON.parse(JSON.stringify(project)) as StudioProject]);
    upsertProject(next);
    toast('Redid change', 'green');
  };

  if (!user) return null;

  const createNewProject = () => {
    const now = new Date().toISOString();
    const p: StudioProject = {
      id: uuid(),
      ownerId: user.id,
      ownerUsername: user.username,
      title: `Session ${myProjects.length + 1}`,
      bpm: 140,
      musicalKey: 'F',
      musicalScale: 'minor',
      autotuneEnabled: true,
      autotuneStrength: 85,
      autotuneRetuneMs: 12,
      formantBias: 0,
      gateThresholdDb: -46,
      activePresetId: allPresets[2]?.id || allPresets[0].id,
      headphoneMode: true,
      lowLatencyMonitor: false,
      beatVolume: 0.78,
      vocalVolume: 0.92,
      metronomeEnabled: false,
      loopEnabled: false,
      loopStartSec: 0,
      loopEndSec: 16,
      snapToGrid: true,
      isPublic: false,
      isOpenVerse: false,
      tracks: [
        {
          id: uuid(),
          name: 'Lead Vocal',
          kind: 'vocal',
          authorId: user.id,
          authorUsername: user.username,
          peaks: [],
          durationSec: 0,
          clips: [],
          volume: 0.95,
          pan: 0,
          muted: false,
          solo: false,
          armed: true,
          trimStart: 0,
          trimEnd: 1,
          createdAt: now,
        },
      ],
      collaborators: [],
      comments: [],
      versions: [],
      createdAt: now,
      updatedAt: now,
    };
    upsertProject(p);
    setActiveProjectId(p.id);
    setUndoStack([]);
    setRedoStack([]);
    setSelectedClip(null);
    setSelectedFxTrackId(null);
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

  const fxTrack = selectedFxTrackId
    ? project.tracks.find((t) => t.id === selectedFxTrackId && t.kind !== 'beat') || null
    : null;

  const activePresetId = fxTrack?.presetId || project.activePresetId;
  const preset = allPresets.find((x) => x.id === activePresetId) || allPresets[0];
  const activeAutotuneEnabled = fxTrack?.autotuneEnabled ?? project.autotuneEnabled;
  const activeAutotuneStrength = fxTrack?.autotuneStrength ?? project.autotuneStrength;
  const activeAutotuneRetuneMs = fxTrack?.autotuneRetuneMs ?? project.autotuneRetuneMs;
  const activeGateDb = fxTrack?.gateThresholdDb ?? project.gateThresholdDb;
  const activeFormant = fxTrack?.formantBias ?? project.formantBias;

  const pendingInvite = project.collaborators.find((c) => c.userId === user.id && c.status === 'pending');

  const updateProject = (patch: Partial<StudioProject>, recordUndo = true) => {
    commitProject({ ...project, ...patch }, recordUndo);
  };

  const updateTrack = (trackId: string, patch: Partial<StudioTrack>, recordUndo = true) => {
    commitProject(
      { ...project, tracks: project.tracks.map((t) => (t.id === trackId ? { ...t, ...patch } : t)) },
      recordUndo
    );
  };

  const updateFxTarget = (patch: {
    presetId?: string;
    autotuneEnabled?: boolean;
    autotuneStrength?: number;
    autotuneRetuneMs?: number;
    formantBias?: number;
    gateThresholdDb?: number;
  }) => {
    if (fxTrack) {
      updateTrack(fxTrack.id, patch, false);
    } else {
      const projPatch: Partial<StudioProject> = {};
      if (patch.presetId !== undefined) projPatch.activePresetId = patch.presetId;
      if (patch.autotuneEnabled !== undefined) projPatch.autotuneEnabled = patch.autotuneEnabled;
      if (patch.autotuneStrength !== undefined) projPatch.autotuneStrength = patch.autotuneStrength;
      if (patch.autotuneRetuneMs !== undefined) projPatch.autotuneRetuneMs = patch.autotuneRetuneMs;
      if (patch.formantBias !== undefined) projPatch.formantBias = patch.formantBias;
      if (patch.gateThresholdDb !== undefined) projPatch.gateThresholdDb = patch.gateThresholdDb;
      updateProject(projPatch, false);
    }
  };

  // Ensure all project clip buffers are decoded (critical on iPhone Safari after user tap)
  const ensureAllBuffersDecoded = async (proj: StudioProject) => {
    await engine.ensureContext();
    for (const track of proj.tracks) {
      for (const clip of getTrackClips(track)) {
        const key = clip.mediaKey || clip.id;
        if (engine.getBuffer(key)) continue;
        let blob: Blob | undefined;
        if (clip.mediaKey) blob = await getBlob(clip.mediaKey);
        if (!blob && clip.remoteUrl) {
          try {
            const res = await fetch(clip.remoteUrl);
            if (res.ok) blob = await res.blob();
          } catch {
            /* ignore */
          }
        }
        if (blob) {
          try {
            const buf = await engine.decodeBlob(blob, clip.name);
            engine.setBuffer(key, buf);
            engine.setBuffer(clip.id, buf);
          } catch {
            /* ignore */
          }
        }
      }
    }
  };

  /**
   * Safari-proof beat import:
   * 1) Reads File.arrayBuffer() IMMEDIATELY while File handle is valid on iOS Safari.
   * 2) Unlocks AudioContext synchronously inside user gesture.
   * 3) Decodes via multi-stage pipeline (Pure-JS WAV -> Native -> ID3v2 strip -> WASM MP3).
   * 4) Persists to IndexedDB + Supabase Storage and creates a real green waveform clip.
   */
  const handleImportBeat = async (file?: File) => {
    if (!file) return;
    const err = validateAudioFile(file);
    if (err) {
      toast(err, 'pink');
      return;
    }

    setImporting(true);
    try {
      // Read bytes immediately before any async IndexedDB/network await (critical for iOS Safari Files/iCloud)
      const [rawBuf] = await Promise.all([file.arrayBuffer(), engine.ensureContext()]);
      toast(`Decoding "${file.name}"…`, 'green');

      const decoded = await engine.decodeAudioInput(rawBuf, file.name);
      const buf = decoded.buffer;
      const peaks = computeWaveformPeaks(buf, 220);
      const detectedKey = detectKeyFromSamples(buf.getChannelData(0), buf.sampleRate);
      const detectedBpm = detectBPMFromBuffer(buf);

      const uploaded = await uploadMediaAsset('beats', user.id, file, 'mp3');
      const clipId = uuid();
      const trackId = uuid();
      engine.setBuffer(uploaded.mediaKey, buf);
      engine.setBuffer(clipId, buf);
      engine.setBuffer(trackId, buf);

      const cleanName = file.name.replace(/\.[^.]+$/, '');
      const now = new Date().toISOString();
      const beatClip: AudioClip = {
        id: clipId,
        name: cleanName,
        mediaKey: uploaded.mediaKey,
        remoteUrl: uploaded.remoteUrl,
        startSec: 0,
        offsetSec: 0,
        durationSec: buf.duration,
        sourceDurationSec: buf.duration,
        peaks,
        createdAt: now,
      };

      const beatTrack: StudioTrack = {
        id: trackId,
        name: cleanName,
        kind: 'beat',
        authorId: user.id,
        authorUsername: user.username,
        mediaKey: uploaded.mediaKey,
        remoteUrl: uploaded.remoteUrl,
        peaks,
        durationSec: buf.duration,
        clips: [beatClip],
        volume: 0.85,
        pan: 0,
        muted: false,
        solo: false,
        armed: false,
        trimStart: 0,
        trimEnd: 1,
        createdAt: now,
      };

      commitProject({
        ...project,
        bpm: detectedBpm,
        musicalKey: detectedKey.key,
        musicalScale: detectedKey.scale,
        loopEndSec: Math.min(buf.duration, Math.max(8, (60 / detectedBpm) * 16)),
        tracks: [beatTrack, ...project.tracks],
      });
      setSelectedClip({ trackId, clipId });
      toast(
        `Imported "${cleanName}" (${decoded.method}) · ${detectedKey.key} ${detectedKey.scale} · ${detectedBpm} BPM`,
        'green'
      );
    } catch (e) {
      toast(formatAudioError(e, 'Beat import failed'), 'pink');
    } finally {
      setImporting(false);
    }
  };

  const handleGenerateBeat = async () => {
    try {
      await engine.ensureContext();
      const synth = synthesizeBeatLoop(project.bpm, project.musicalKey, project.musicalScale, 44100);
      const decoded = await engine.decodeAudioInput(synth.wavBlob, '808-groove.wav');
      const buf = decoded.buffer;
      const uploaded = await uploadMediaAsset('beats', user.id, synth.wavBlob, 'wav');

      const clipId = uuid();
      const trackId = uuid();
      engine.setBuffer(uploaded.mediaKey, buf);
      engine.setBuffer(clipId, buf);
      engine.setBuffer(trackId, buf);

      const label = `808 Groove (${project.musicalKey} ${project.musicalScale})`;
      const now = new Date().toISOString();
      const beatClip: AudioClip = {
        id: clipId,
        name: label,
        mediaKey: uploaded.mediaKey,
        remoteUrl: uploaded.remoteUrl,
        startSec: 0,
        offsetSec: 0,
        durationSec: buf.duration,
        sourceDurationSec: buf.duration,
        peaks: synth.peaks,
        createdAt: now,
      };
      const beatTrack: StudioTrack = {
        id: trackId,
        name: label,
        kind: 'beat',
        authorId: user.id,
        authorUsername: user.username,
        mediaKey: uploaded.mediaKey,
        remoteUrl: uploaded.remoteUrl,
        peaks: synth.peaks,
        durationSec: buf.duration,
        clips: [beatClip],
        volume: 0.84,
        pan: 0,
        muted: false,
        solo: false,
        armed: false,
        trimStart: 0,
        trimEnd: 1,
        createdAt: now,
      };

      commitProject({
        ...project,
        loopEndSec: buf.duration,
        tracks: [beatTrack, ...project.tracks],
      });
      setSelectedClip({ trackId, clipId });
      toast(`Generated 4-bar 808 beat in ${project.musicalKey} ${project.musicalScale} (${project.bpm} BPM)!`, 'green');
    } catch (e) {
      toast(`Beat synth failed: ${formatAudioError(e)}`, 'pink');
    }
  };

  const handleTogglePlay = async () => {
    if (engine.isPlaying) {
      engine.pause();
      setIsPlaying(false);
    } else {
      try {
        await ensureAllBuffersDecoded(project);
        const started = await engine.playProject(project, allPresets, playheadSec);
        setIsPlaying(started);
        if (!started) toast('Import a beat, generate an 808 groove, enable Metronome, or record vocals first.', 'pink');
      } catch (e) {
        toast(`Playback error: ${formatAudioError(e)}`, 'pink');
      }
    }
  };

  const commitRecordedTake = async (rec: Awaited<ReturnType<typeof engine.stopRecording>>) => {
    const latest = projectRef.current;
    if (!rec || !latest) return;

    const armed =
      latest.tracks.find((t) => t.armed && t.kind !== 'beat') ||
      latest.tracks.find((t) => t.kind !== 'beat');

    const uploaded = await uploadMediaAsset('vocals', user.id, rec.blob, 'wav');
    const clipId = uuid();
    engine.setBuffer(uploaded.mediaKey, rec.buffer);
    engine.setBuffer(clipId, rec.buffer);

    const now = new Date().toISOString();
    const newClip: AudioClip = {
      id: clipId,
      name: `Take ${armed ? getTrackClips(armed).length + 1 : 1}`,
      mediaKey: uploaded.mediaKey,
      remoteUrl: uploaded.remoteUrl,
      startSec: rec.startSec,
      offsetSec: 0,
      durationSec: rec.durationSec,
      sourceDurationSec: rec.durationSec,
      peaks: rec.peaks,
      createdAt: now,
    };

    if (armed) {
      engine.setBuffer(armed.id, rec.buffer);
      const existingClips = getTrackClips(armed);
      const nextClips = [...existingClips, newClip];
      commitProject({
        ...latest,
        tracks: latest.tracks.map((t) =>
          t.id === armed.id
            ? {
                ...t,
                mediaKey: uploaded.mediaKey,
                remoteUrl: uploaded.remoteUrl,
                peaks: rec.peaks,
                durationSec: rec.durationSec,
                clips: nextClips,
              }
            : t
        ),
      });
      setSelectedClip({ trackId: armed.id, clipId });
      setSelectedFxTrackId(armed.id);
      toast(
        `Recorded "${newClip.name}" (${rec.durationSec.toFixed(1)}s, latency -${rec.latencyAppliedMs}ms)`,
        'pink'
      );
    }
  };

  const startLiveRecording = async (startAtSec: number) => {
    const latest = projectRef.current;
    if (!latest) return;
    await ensureAllBuffersDecoded(latest);
    setLiveRecPeaks([]);
    setLiveRecStartSec(startAtSec);
    setLiveRecElapsedSec(0);

    await engine.startRecording(latest, allPresetsRef.current, {
      deviceId: selectedDeviceId || undefined,
      startSec: startAtSec,
      onLoopCycle: async () => {
        // Loop recording: save completed take and seamlessly start next pass at loopStartSec
        try {
          const rec = await engine.stopRecording();
          await commitRecordedTake(rec);
          const projNow = projectRef.current;
          if (projNow?.loopEnabled) {
            await startLiveRecording(projNow.loopStartSec ?? 0);
          } else {
            setIsRecording(false);
            setIsPlaying(false);
          }
        } catch (err) {
          setIsRecording(false);
          setIsPlaying(false);
          toast(`Loop take error: ${formatAudioError(err)}`, 'pink');
        }
      },
    });
    setIsRecording(true);
    setIsPlaying(true);
  };

  const handleToggleRecord = async () => {
    if (engine.isRecording) {
      try {
        const rec = await engine.stopRecording();
        setIsRecording(false);
        setIsPlaying(false);
        setLiveRecPeaks([]);
        await commitRecordedTake(rec);
      } catch (e) {
        setIsRecording(false);
        setIsPlaying(false);
        toast(`Recording error: ${formatAudioError(e)}`, 'pink');
      }
      return;
    }

    try {
      const startAt = project.loopEnabled ? (project.loopStartSec ?? 0) : playheadSec;
      await startLiveRecording(startAt);
      toast(
        `Recording live! ${project.headphoneMode ? 'USB-C / Wired Headphone Mic ON' : 'Standard Mic'} · Latency ${project.latencyCompensationMs ?? engine.getAutoLatencyMs()}ms`,
        'pink'
      );
    } catch (e) {
      setIsRecording(false);
      setIsPlaying(false);
      toast(`Mic unavailable: ${formatAudioError(e)}`, 'pink');
    }
  };

  // Clip Editing Handlers (Move, Trim, Split, Duplicate, Delete)
  const updateTrackClips = (trackId: string, updater: (clips: AudioClip[]) => AudioClip[]) => {
    const track = project.tracks.find((t) => t.id === trackId);
    if (!track) return;
    const nextClips = updater(getTrackClips(track));
    const first = nextClips[0];
    commitProject({
      ...project,
      tracks: project.tracks.map((t) =>
        t.id === trackId
          ? {
              ...t,
              clips: nextClips,
              peaks: first?.peaks ?? [],
              durationSec: first?.durationSec ?? 0,
              mediaKey: first?.mediaKey,
              remoteUrl: first?.remoteUrl,
            }
          : t
      ),
    });
  };

  const handleMoveClip = (trackId: string, clipId: string, newStartSec: number) => {
    updateTrackClips(trackId, (clips) =>
      clips.map((c) => (c.id === clipId ? { ...c, startSec: Math.max(0, newStartSec) } : c))
    );
  };

  const handleTrimClip = (trackId: string, clipId: string, offsetSec: number, durationSec: number) => {
    updateTrackClips(trackId, (clips) =>
      clips.map((c) => {
        if (c.id !== clipId) return c;
        const buf = engine.getBuffer(c.mediaKey || c.id) || engine.getBuffer(c.id);
        const peaks = buf
          ? computeClipWaveformPeaks(buf, offsetSec, durationSec, 180)
          : c.peaks;
        return { ...c, offsetSec, durationSec, peaks };
      })
    );
  };

  const handleSplitClip = (trackId: string, clipId: string, atTimelineSec: number) => {
    updateTrackClips(trackId, (clips) => {
      const idx = clips.findIndex((c) => c.id === clipId);
      if (idx < 0) return clips;
      const orig = clips[idx];
      const splitOffsetInsideClip = atTimelineSec - orig.startSec;
      if (splitOffsetInsideClip <= 0.08 || splitOffsetInsideClip >= orig.durationSec - 0.08) {
        return clips;
      }
      const leftDur = splitOffsetInsideClip;
      const rightDur = orig.durationSec - leftDur;
      const rightOffset = orig.offsetSec + leftDur;

      const buf = engine.getBuffer(orig.mediaKey || orig.id) || engine.getBuffer(orig.id);
      const frac = leftDur / orig.durationSec;
      const splitPeakIdx = Math.max(1, Math.min(orig.peaks.length - 1, Math.round(orig.peaks.length * frac)));

      const leftPeaks = buf
        ? computeClipWaveformPeaks(buf, orig.offsetSec, leftDur, 160)
        : orig.peaks.slice(0, splitPeakIdx);
      const rightPeaks = buf
        ? computeClipWaveformPeaks(buf, rightOffset, rightDur, 160)
        : orig.peaks.slice(splitPeakIdx);

      const leftClip: AudioClip = { ...orig, durationSec: leftDur, peaks: leftPeaks };
      const rightClip: AudioClip = {
        ...orig,
        id: uuid(),
        name: `${orig.name} (2)`,
        startSec: atTimelineSec,
        offsetSec: rightOffset,
        durationSec: rightDur,
        peaks: rightPeaks,
        createdAt: new Date().toISOString(),
      };
      if (buf) engine.setBuffer(rightClip.id, buf);
      return [...clips.slice(0, idx), leftClip, rightClip, ...clips.slice(idx + 1)];
    });
    toast('Clip split at playhead', 'green');
  };

  const handleDuplicateClip = (trackId: string, clipId: string) => {
    updateTrackClips(trackId, (clips) => {
      const orig = clips.find((c) => c.id === clipId);
      if (!orig) return clips;
      const copy: AudioClip = {
        ...orig,
        id: uuid(),
        name: `${orig.name} (Copy)`,
        startSec: orig.startSec + orig.durationSec,
        createdAt: new Date().toISOString(),
      };
      const buf = engine.getBuffer(orig.mediaKey || orig.id) || engine.getBuffer(orig.id);
      if (buf) engine.setBuffer(copy.id, buf);
      return [...clips, copy];
    });
    toast('Clip duplicated', 'green');
  };

  const handleDeleteClip = (trackId: string, clipId: string) => {
    updateTrackClips(trackId, (clips) => clips.filter((c) => c.id !== clipId));
    toast('Clip deleted', 'pink');
  };

  const handleAddTrack = (kind: 'beat' | 'vocal') => {
    const count = project.tracks.filter((t) => (kind === 'beat' ? t.kind === 'beat' : t.kind !== 'beat')).length + 1;
    const newTrack: StudioTrack = {
      id: uuid(),
      name: kind === 'beat' ? `Instrumental ${count}` : `Vocal Track ${count}`,
      kind,
      authorId: user.id,
      authorUsername: user.username,
      peaks: [],
      durationSec: 0,
      clips: [],
      volume: kind === 'beat' ? 0.85 : 0.92,
      pan: 0,
      muted: false,
      solo: false,
      armed: false,
      trimStart: 0,
      trimEnd: 1,
      createdAt: new Date().toISOString(),
    };
    commitProject({ ...project, tracks: [...project.tracks, newTrack] });
    if (kind === 'vocal') setSelectedFxTrackId(newTrack.id);
  };

  const handleExport = async (publishAfter = false) => {
    setExporting(true);
    try {
      await ensureAllBuffersDecoded(project);
      const blob = await engine.exportProject(project, allPresets, exportFormat, 24);
      const safeName = (project.title || 'VocalPlug_Mix').replace(/[^a-z0-9_-]+/gi, '_');
      if (publishAfter) {
        const uploaded = await uploadMediaAsset('songs', user.id, blob, exportFormat);
        const credits = Array.from(
          new Set([
            `@${project.ownerUsername}`,
            ...project.collaborators.filter((c) => c.status === 'accepted').map((c) => `@${c.username}`),
          ])
        );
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
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 6000);
        toast(`Exported ${safeName}.${exportFormat.toUpperCase()} (${(blob.size / 1024).toFixed(0)} KB)!`, 'pink');
      }
    } catch (e) {
      toast(formatAudioError(e, 'Export failed'), 'pink');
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

  const autoLatencyMs = engine.getAutoLatencyMs();
  const effectiveLatencyMs = project.latencyCompensationMs ?? autoLatencyMs;

  return (
    <div style={{ minWidth: 0 }}>
      {/* HEADER (Mobile-safe, zero text cut-off) */}
      <div className="vp-studio-head">
        <div style={{ minWidth: 0, flex: '1 1 220px' }}>
          <input
            className="display vp-project-title-input"
            value={project.title}
            onChange={(e) => updateProject({ title: e.target.value }, false)}
            aria-label="Project title"
          />
          <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 4 }}>
            <span className="vp-chip green mono">{project.musicalKey} {project.musicalScale}</span>
            <span className="vp-chip mono">{project.bpm} BPM</span>
            <span className="vp-chip pink mono">{preset.name}</span>
            <span className="vp-chip mono"><Check size={10} /> {lastSavedLabel}</span>
            {mode === 'supabase' && (
              <span className={`vp-chip mono ${realtimeConnected ? 'green' : ''}`}>
                <Radio size={10} /> {realtimeConnected ? 'LIVE' : 'CLOUD'}
              </span>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
          <select
            className="vp-select"
            style={{ width: 'auto', maxWidth: 165, padding: '6px 8px', fontSize: 12 }}
            value={project.id}
            onChange={(e) => {
              setActiveProjectId(e.target.value);
              setSelectedClip(null);
              setSelectedFxTrackId(null);
              setUndoStack([]);
              setRedoStack([]);
            }}
          >
            {myProjects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
          </select>
          <button type="button" disabled={undoStack.length === 0} className="vp-btn vp-btn-ghost vp-btn-sm" onClick={handleUndo} title="Undo" aria-label="Undo">
            <Undo2 size={14} />
          </button>
          <button type="button" disabled={redoStack.length === 0} className="vp-btn vp-btn-ghost vp-btn-sm" onClick={handleRedo} title="Redo" aria-label="Redo">
            <Redo2 size={14} />
          </button>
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

      {/* TRANSPORT + METRONOME + LOOP + BUS VOLUMES + EXPORT */}
      <div className="vp-card" style={{ marginBottom: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="vp-btn vp-btn-ghost"
              style={{ width: 38, height: 38, padding: 0 }}
              onClick={() => {
                engine.stop();
                setIsPlaying(false);
                setPlayheadSec(project.loopEnabled ? (project.loopStartSec ?? 0) : 0);
              }}
              aria-label="Stop"
            >
              <Square size={14} fill="currentColor" />
            </button>
            <button
              type="button"
              className="vp-btn vp-btn-green"
              style={{ width: 42, height: 42, padding: 0, borderRadius: 13 }}
              onClick={() => void handleTogglePlay()}
              aria-label="Play or Pause"
            >
              {isPlaying ? <Pause size={16} fill="currentColor" /> : <Play size={17} fill="currentColor" />}
            </button>
            <button
              type="button"
              className={`vp-btn vp-btn-pink ${isRecording ? 'is-rec-pulse' : ''}`}
              style={{ width: 42, height: 42, padding: 0, borderRadius: '50%' }}
              onClick={() => void handleToggleRecord()}
              aria-label="Record vocals"
            >
              <span style={{ width: 13, height: 13, borderRadius: isRecording ? 3 : '50%', background: '#09090b', display: 'block' }} />
            </button>

            <button
              type="button"
              className={`vp-btn vp-btn-sm ${project.metronomeEnabled ? 'vp-btn-green' : 'vp-btn-ghost'}`}
              onClick={() => updateProject({ metronomeEnabled: !project.metronomeEnabled }, false)}
              title="Toggle BPM Metronome"
            >
              <Volume2 size={13} /> Click
            </button>
            <button
              type="button"
              className={`vp-btn vp-btn-sm ${project.loopEnabled ? 'vp-btn-pink' : 'vp-btn-ghost'}`}
              onClick={() => updateProject({ loopEnabled: !project.loopEnabled }, false)}
              title="Toggle Loop Playback & Loop Recording"
            >
              <Repeat size={13} /> Loop
            </button>
          </div>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              ref={fileRef}
              type="file"
              accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg,.flac"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                void handleImportBeat(f);
              }}
            />
            <button
              type="button"
              disabled={importing}
              className="vp-btn vp-btn-green-out vp-btn-sm"
              onClick={() => {
                void engine.ensureContext();
                fileRef.current?.click();
              }}
            >
              <Upload size={14} /> {importing ? 'Decoding…' : 'Import Beat'}
            </button>
            <button type="button" className="vp-btn vp-btn-pink-out vp-btn-sm" onClick={() => void handleGenerateBeat()}>
              <Sparkles size={14} /> 808 Synth
            </button>
          </div>
        </div>

        {/* Loop Region Range Controls when Loop is ON */}
        {project.loopEnabled && (
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', fontSize: 11.5 }} className="mono">
            <span className="pink">LOOP REGION:</span>
            <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              IN
              <input
                type="number"
                className="vp-input"
                style={{ width: 64, padding: '4px 6px', fontSize: 12 }}
                min={0}
                step={0.5}
                value={project.loopStartSec ?? 0}
                onChange={(e) => updateProject({ loopStartSec: Math.max(0, Number(e.target.value)) }, false)}
              />
              s
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              OUT
              <input
                type="number"
                className="vp-input"
                style={{ width: 64, padding: '4px 6px', fontSize: 12 }}
                min={(project.loopStartSec ?? 0) + 1}
                step={0.5}
                value={project.loopEndSec ?? 16}
                onChange={(e) =>
                  updateProject({ loopEndSec: Math.max((project.loopStartSec ?? 0) + 1, Number(e.target.value)) }, false)
                }
              />
              s
            </label>
          </div>
        )}

        <div style={{ display: 'flex', gap: 10, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5 }} className="mono green">
              BEAT <input type="range" className="vp-slider" style={{ width: 72 }} min={0} max={1.4} step={0.02} value={project.beatVolume} onChange={(e) => updateProject({ beatVolume: Number(e.target.value) }, false)} />
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5 }} className="mono pink">
              VOX <input type="range" className="vp-slider pink" style={{ width: 72 }} min={0} max={1.4} step={0.02} value={project.vocalVolume} onChange={(e) => updateProject({ vocalVolume: Number(e.target.value) }, false)} />
            </label>
          </div>

          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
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
      </div>

      {/* STUDIO SPLIT: PRO MULTITRACK TIMELINE + DSP / DIAGNOSTICS RACK */}
      <div className="vp-studio-split">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
          <MultitrackTimeline
            project={project}
            playheadSec={playheadSec}
            isRecording={isRecording}
            liveRecPeaks={liveRecPeaks}
            liveRecStartSec={liveRecStartSec}
            liveRecElapsedSec={liveRecElapsedSec}
            selectedClip={selectedClip}
            selectedFxTrackId={selectedFxTrackId}
            onSelectClip={setSelectedClip}
            onSelectFxTrack={(id) => {
              setSelectedFxTrackId((prev) => (prev === id ? null : id));
              setRackTab('autotune');
            }}
            onSeek={(sec) => {
              setPlayheadSec(sec);
              void engine.seek(project, allPresets, sec);
            }}
            onAddTrack={handleAddTrack}
            onUpdateTrack={(tid, patch) => updateTrack(tid, patch, false)}
            onArmTrack={(tid) =>
              commitProject(
                { ...project, tracks: project.tracks.map((x) => ({ ...x, armed: x.id === tid })) },
                false
              )
            }
            onDeleteTrack={(tid) => {
              if (selectedFxTrackId === tid) setSelectedFxTrackId(null);
              if (selectedClip?.trackId === tid) setSelectedClip(null);
              removeTrackFromProject(project.id, tid);
            }}
            onMoveClip={handleMoveClip}
            onTrimClip={handleTrimClip}
            onSplitClip={handleSplitClip}
            onDuplicateClip={handleDuplicateClip}
            onDeleteClip={handleDeleteClip}
            onToggleSnap={() => updateProject({ snapToGrid: project.snapToGrid === false }, false)}
          />

          {/* STEREO MASTER METERS */}
          <div className="vp-card-tight" style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            {(['l', 'r'] as const).map((ch) => (
              <div key={ch} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 10.5 }} className="mono dim">
                <span>{ch.toUpperCase()}</span>
                <div style={{ flex: 1, height: 7, borderRadius: 999, background: 'var(--bg-deep)', overflow: 'hidden' }}>
                  <div
                    style={{
                      height: '100%',
                      width: `${Math.round(meters[ch] * 100)}%`,
                      background: 'linear-gradient(90deg, var(--green) 0%, var(--green) 76%, var(--pink) 100%)',
                      transition: 'width 60ms linear',
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* RIGHT DSP / PRESETS / COLLAB / HISTORY / DIAGNOSTICS RACK */}
        <aside className="vp-card" style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
          <div className="vp-tabs">
            <button type="button" className={`vp-tab ${rackTab === 'autotune' ? 'active-pink' : ''}`} style={{ flex: 1 }} onClick={() => setRackTab('autotune')}>Tune</button>
            <button type="button" className={`vp-tab ${rackTab === 'presets' ? 'active-pink' : ''}`} style={{ flex: 1 }} onClick={() => setRackTab('presets')}>FX ({allPresets.length})</button>
            <button type="button" className={`vp-tab ${rackTab === 'collab' ? 'active-green' : ''}`} style={{ flex: 1 }} onClick={() => setRackTab('collab')}>Collab</button>
            <button type="button" className={`vp-tab ${rackTab === 'history' ? 'active-green' : ''}`} style={{ flex: 1 }} onClick={() => setRackTab('history')}>Hist</button>
            <button type="button" className={`vp-tab ${rackTab === 'diag' ? 'active-green' : ''}`} style={{ flex: 1 }} onClick={() => setRackTab('diag')}>
              <Activity size={11} style={{ verticalAlign: 'middle', marginRight: 2 }} />Diag
            </button>
          </div>

          {rackTab === 'autotune' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {/* Per-track FX Scope Banner */}
              <div className="vp-card-tight" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, borderColor: fxTrack ? 'var(--pink-border)' : 'var(--border)' }}>
                <span className="mono" style={{ fontSize: 11 }}>
                  Target: <strong className={fxTrack ? 'pink' : 'green'}>{fxTrack ? fxTrack.name : 'All Vocals (Default)'}</strong>
                </span>
                {fxTrack && (
                  <button type="button" className="vp-chip mono" onClick={() => setSelectedFxTrackId(null)}>
                    Global
                  </button>
                )}
              </div>

              <div className="vp-card-tight" style={{ borderColor: 'var(--pink-border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <div className="mono dim" style={{ fontSize: 10 }}>PITCH CORRECTION DSP</div>
                  <div className="display pink" style={{ fontSize: 28, fontWeight: 800, lineHeight: 1.05 }}>{pitch ? pitch.note : '—'}</div>
                </div>
                <div className="mono" style={{ textAlign: 'right', fontSize: 11.5 }}>
                  <div className="green">Snap: {pitch ? pitch.targetNote : `${project.musicalKey} ${project.musicalScale}`}</div>
                  <div className="muted">{pitch ? `${pitch.freq.toFixed(1)} Hz (${pitch.cents > 0 ? '+' : ''}${pitch.cents}c)` : 'Active on Play & Export'}</div>
                </div>
              </div>

              <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12.5 }}>
                <span>Auto-Tune Pitch Correction</span>
                <input type="checkbox" checked={activeAutotuneEnabled} onChange={(e) => updateFxTarget({ autotuneEnabled: e.target.checked })} />
              </label>

              <div className="vp-grid-2" style={{ gap: 8 }}>
                <label className="vp-label">
                  Musical Key (All 12)
                  <select className="vp-select" value={project.musicalKey} onChange={(e) => updateProject({ musicalKey: e.target.value }, false)}>
                    {MUSICAL_KEYS.map((k) => <option key={k} value={k}>{k}</option>)}
                  </select>
                </label>
                <label className="vp-label">
                  Scale
                  <select className="vp-select" value={project.musicalScale} onChange={(e) => updateProject({ musicalScale: e.target.value as ScaleMode }, false)}>
                    <option value="minor">Minor</option>
                    <option value="major">Major</option>
                  </select>
                </label>
              </div>

              <label className="vp-label">
                <span>Tempo <strong className="green mono">{project.bpm} BPM</strong></span>
                <input type="range" className="vp-slider" min={70} max={200} value={project.bpm} onChange={(e) => updateProject({ bpm: Number(e.target.value) }, false)} />
              </label>
              <label className="vp-label">
                <span>Strength <strong className="pink mono">{activeAutotuneStrength}%</strong></span>
                <input type="range" className="vp-slider pink" min={0} max={100} value={activeAutotuneStrength} onChange={(e) => updateFxTarget({ autotuneStrength: Number(e.target.value) })} />
              </label>
              <label className="vp-label">
                <span>Retune Speed <strong className="pink mono">{activeAutotuneRetuneMs} ms</strong></span>
                <input type="range" className="vp-slider pink" min={0} max={120} value={activeAutotuneRetuneMs} onChange={(e) => updateFxTarget({ autotuneRetuneMs: Number(e.target.value) })} />
              </label>
              <label className="vp-label">
                <span>Noise Gate <strong className="green mono">{activeGateDb} dB</strong></span>
                <input type="range" className="vp-slider" min={-80} max={-15} value={activeGateDb} onChange={(e) => updateFxTarget({ gateThresholdDb: Number(e.target.value) })} />
              </label>
              <label className="vp-label">
                <span>Formant <strong className="mono">{activeFormant > 0 ? '+' : ''}{activeFormant}</strong></span>
                <input type="range" className="vp-slider pink" min={-6} max={6} step={1} value={activeFormant} onChange={(e) => updateFxTarget({ formantBias: Number(e.target.value) })} />
              </label>

              {/* Recording Latency Compensation */}
              <div style={{ borderTop: '1px solid var(--border)', paddingTop: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <label className="vp-label">
                  <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span>Rec Latency Comp <strong className="green mono">{effectiveLatencyMs} ms</strong></span>
                    <button type="button" className="vp-chip mono" onClick={() => updateProject({ latencyCompensationMs: undefined }, false)}>
                      Auto ({autoLatencyMs}ms)
                    </button>
                  </span>
                  <input
                    type="range"
                    className="vp-slider"
                    min={0}
                    max={250}
                    step={2}
                    value={effectiveLatencyMs}
                    onChange={(e) => updateProject({ latencyCompensationMs: Number(e.target.value) }, false)}
                  />
                </label>

                <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
                  <span>USB-C / Wired Headphone Mic Mode</span>
                  <input type="checkbox" checked={project.headphoneMode} onChange={(e) => updateProject({ headphoneMode: e.target.checked }, false)} />
                </label>
                <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
                  <span>Live Headphone Direct Monitor</span>
                  <input type="checkbox" checked={project.lowLatencyMonitor} onChange={(e) => updateProject({ lowLatencyMonitor: e.target.checked }, false)} />
                </label>
              </div>
            </div>
          )}

          {rackTab === 'presets' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="mono dim" style={{ fontSize: 11 }}>
                Applying preset to: <strong className={fxTrack ? 'pink' : 'green'}>{fxTrack ? fxTrack.name : 'Project Default'}</strong>
              </div>
              <div className="vp-grid-2" style={{ gap: 8, maxHeight: 330, overflowY: 'auto' }}>
                {allPresets.map((pr) => {
                  const sel = pr.id === activePresetId;
                  return (
                    <button
                      key={pr.id}
                      type="button"
                      className="vp-card-tight"
                      style={{ textAlign: 'left', borderColor: sel ? 'var(--pink)' : 'var(--border)', background: sel ? 'var(--pink-dim)' : 'var(--bg-deep)' }}
                      onClick={() =>
                        updateFxTarget({
                          presetId: pr.id,
                          autotuneStrength: pr.autotuneStrength,
                          autotuneRetuneMs: pr.retuneMs,
                          gateThresholdDb: pr.gateThresholdDb,
                          formantBias: pr.formantBias,
                        })
                      }
                    >
                      <strong style={{ fontSize: 12, color: sel ? 'var(--pink)' : 'var(--text)', display: 'block' }}>{pr.name}</strong>
                      <span className="dim" style={{ fontSize: 10.5 }}>{pr.category} · {pr.retuneMs}ms</span>
                    </button>
                  );
                })}
              </div>
              <form
                style={{ display: 'flex', gap: 6 }}
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!newPresetName.trim()) return;
                  saveCustomPreset({ ...preset, id: uuid(), name: newPresetName.trim(), category: 'Custom', isPremium: false });
                  setNewPresetName('');
                }}
              >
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

              <form
                style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
                onSubmit={(e) => {
                  e.preventDefault();
                  const err = inviteCollaborator(project.id, inviteUser, inviteRole);
                  if (err) toast(err, 'pink');
                  else setInviteUser('');
                }}
              >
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
                <form
                  style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 8 }}
                  onSubmit={(e) => {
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
                  }}
                >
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

          {rackTab === 'history' && (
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

          {rackTab === 'diag' && (
            <AudioDiagnosticsPanel
              engine={engine}
              selectedDeviceId={selectedDeviceId}
              onSelectDeviceId={setSelectedDeviceId}
            />
          )}
        </aside>
      </div>
    </div>
  );
};
