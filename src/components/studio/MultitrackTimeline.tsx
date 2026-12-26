import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Copy,
  Magnet,
  Plus,
  Scissors,
  Sliders,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { getProjectDuration, getTrackClips } from '../../lib/audioEngine';
import type { AudioClip, StudioProject, StudioTrack } from '../../types/models';

const MAX_SAFARI_CANVAS_PX = 3800;

interface ClipCanvasProps {
  peaks: number[];
  color: string;
  widthPx: number;
  heightPx?: number;
}

/**
 * Safari-safe Canvas waveform renderer.
 * Clamps backing store width below iOS Safari's 4096px GPU canvas limit
 * so long imported MP3 beats never render blank on iPhone Safari.
 */
const ClipWaveformCanvas: React.FC<ClipCanvasProps> = ({
  peaks,
  color,
  widthPx,
  heightPx = 56,
}) => {
  const ref = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const cssW = Math.max(24, Math.round(widthPx));
    const cssH = heightPx;
    const rawDpr = Math.min(window.devicePixelRatio || 1, 2);
    const safeDpr = cssW * rawDpr > MAX_SAFARI_CANVAS_PX
      ? Math.max(0.5, MAX_SAFARI_CANVAS_PX / cssW)
      : rawDpr;

    const w = Math.max(24, Math.floor(cssW * safeDpr));
    const h = Math.max(24, Math.floor(cssH * safeDpr));
    cv.width = w;
    cv.height = h;

    const ctx = cv.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);

    if (peaks.length === 0) return;

    // Subtle center axis line
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(0, Math.floor(h / 2), w, Math.max(1, Math.floor(safeDpr * 0.75)));

    const step = w / peaks.length;
    const barW = Math.max(1.2 * safeDpr, step - Math.min(1.5 * safeDpr, step * 0.28));
    const midY = h / 2;

    ctx.fillStyle = color;
    for (let i = 0; i < peaks.length; i++) {
      const p = Math.max(0.04, Math.min(1, peaks[i] || 0));
      const amp = p * (h * 0.44);
      const x = i * step;
      ctx.fillRect(x, midY - amp, barW, amp * 2);
    }
  }, [peaks, color, widthPx, heightPx]);

  return (
    <canvas
      ref={ref}
      style={{
        width: `${Math.max(24, Math.round(widthPx))}px`,
        height: `${heightPx}px`,
        display: 'block',
        pointerEvents: 'none',
      }}
    />
  );
};

export interface SelectedClipRef {
  trackId: string;
  clipId: string;
}

interface MultitrackTimelineProps {
  project: StudioProject;
  playheadSec: number;
  isRecording: boolean;
  liveRecPeaks: number[];
  liveRecStartSec: number;
  liveRecElapsedSec: number;
  selectedClip: SelectedClipRef | null;
  selectedFxTrackId: string | null;
  onSelectClip: (sel: SelectedClipRef | null) => void;
  onSelectFxTrack: (trackId: string) => void;
  onSeek: (sec: number) => void;
  onAddTrack: (kind: 'beat' | 'vocal') => void;
  onUpdateTrack: (trackId: string, patch: Partial<StudioTrack>) => void;
  onArmTrack: (trackId: string) => void;
  onDeleteTrack: (trackId: string) => void;
  onMoveClip: (trackId: string, clipId: string, newStartSec: number) => void;
  onTrimClip: (trackId: string, clipId: string, offsetSec: number, durationSec: number) => void;
  onSplitClip: (trackId: string, clipId: string, atTimelineSec: number) => void;
  onDuplicateClip: (trackId: string, clipId: string) => void;
  onDeleteClip: (trackId: string, clipId: string) => void;
  onToggleSnap: () => void;
}

export const MultitrackTimeline: React.FC<MultitrackTimelineProps> = ({
  project,
  playheadSec,
  isRecording,
  liveRecPeaks,
  liveRecStartSec,
  liveRecElapsedSec,
  selectedClip,
  selectedFxTrackId,
  onSelectClip,
  onSelectFxTrack,
  onSeek,
  onAddTrack,
  onUpdateTrack,
  onArmTrack,
  onDeleteTrack,
  onMoveClip,
  onTrimClip,
  onSplitClip,
  onDuplicateClip,
  onDeleteClip,
  onToggleSnap,
}) => {
  const [pxPerSec, setPxPerSec] = useState(44);
  const [dragState, setDragState] = useState<{
    trackId: string;
    clipId: string;
    originX: number;
    originStartSec: number;
    previewStartSec: number;
    moved: boolean;
  } | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const pinchRef = useRef<{ dist: number; startPx: number } | null>(null);

  const bpm = Math.max(50, Math.min(240, project.bpm || 140));
  const beatSec = 60 / bpm;
  const barSec = beatSec * 4;
  const snapOn = project.snapToGrid !== false;

  const totalSec = useMemo(() => {
    const base = getProjectDuration(project);
    const liveEnd = isRecording ? liveRecStartSec + liveRecElapsedSec + 8 : 0;
    return Math.max(24, Math.ceil(Math.max(base + 8, liveEnd)));
  }, [project, isRecording, liveRecStartSec, liveRecElapsedSec]);

  const timelineWidthPx = Math.max(320, Math.round(totalSec * pxPerSec));

  // Snap helper (snaps to quarter-beat when enabled)
  const maybeSnap = (sec: number) => {
    const safe = Math.max(0, sec);
    if (!snapOn) return Number(safe.toFixed(2));
    const step = beatSec / 2;
    return Number((Math.round(safe / step) * step).toFixed(3));
  };

  // Pointer drag listeners for horizontal clip dragging
  useEffect(() => {
    if (!dragState) return;
    const onMove = (e: PointerEvent) => {
      const dx = e.clientX - dragState.originX;
      const moved = dragState.moved || Math.abs(dx) > 4;
      const next = maybeSnap(dragState.originStartSec + dx / pxPerSec);
      setDragState((prev) => (prev ? { ...prev, previewStartSec: next, moved } : null));
    };
    const onUp = () => {
      if (dragState.moved) {
        onMoveClip(dragState.trackId, dragState.clipId, dragState.previewStartSec);
      }
      setDragState(null);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragState, pxPerSec, snapOn]);

  // Two-finger pinch-to-zoom handler for iPhone & Android touch screens
  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchRef.current = { dist: Math.hypot(dx, dy), startPx: pxPerSec };
    }
  };
  const handleTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 2 && pinchRef.current) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      if (pinchRef.current.dist > 10) {
        const ratio = dist / pinchRef.current.dist;
        setPxPerSec(Math.max(16, Math.min(220, Math.round(pinchRef.current.startPx * ratio))));
      }
    }
  };
  const handleTouchEnd = () => {
    pinchRef.current = null;
  };

  // Compute selected clip object for the Clip Inspector bar
  const activeClipInfo = useMemo(() => {
    if (!selectedClip) return null;
    const track = project.tracks.find((t) => t.id === selectedClip.trackId);
    if (!track) return null;
    const clip = getTrackClips(track).find((c) => c.id === selectedClip.clipId);
    if (!clip) return null;
    return { track, clip };
  }, [project.tracks, selectedClip]);

  const bars = useMemo(() => {
    const arr: { bar: number; sec: number; leftPx: number }[] = [];
    const count = Math.ceil(totalSec / barSec) + 1;
    for (let i = 0; i < count; i++) {
      const sec = i * barSec;
      arr.push({ bar: i + 1, sec, leftPx: sec * pxPerSec });
    }
    return arr;
  }, [totalSec, barSec, pxPerSec]);

  const armedVocalTrack =
    project.tracks.find((t) => t.armed && t.kind !== 'beat') ||
    project.tracks.find((t) => t.kind !== 'beat');

  const handleTimelineTap = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, e.clientX - rect.left);
    const sec = x / pxPerSec;
    onSeek(Math.max(0, Math.min(totalSec, sec)));
  };

  const canSplitActive =
    activeClipInfo &&
    playheadSec > activeClipInfo.clip.startSec + 0.08 &&
    playheadSec < activeClipInfo.clip.startSec + activeClipInfo.clip.durationSec - 0.08;

  const formatTime = (s: number) => {
    const mins = Math.floor(s / 60);
    const secs = (s % 60).toFixed(1).padStart(4, '0');
    return `${mins}:${secs}`;
  };

  return (
    <section className="vp-card" style={{ padding: 0, overflow: 'hidden' }}>
      {/* TIMELINE TOOLBAR */}
      <div
        style={{
          padding: '10px 12px',
          borderBottom: '1px solid var(--border)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 8,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <strong style={{ fontSize: 13.5 }}>Timeline ({project.tracks.length})</strong>
          <span className="vp-chip green mono">{formatTime(playheadSec)}</span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`vp-btn vp-btn-sm ${snapOn ? 'vp-btn-green-out' : 'vp-btn-ghost'}`}
            onClick={onToggleSnap}
            title="Snap clips to BPM grid"
          >
            <Magnet size={13} /> Grid
          </button>
          <button
            type="button"
            className="vp-btn vp-btn-ghost vp-btn-sm"
            onClick={() => setPxPerSec((z) => Math.max(16, Math.round(z / 1.3)))}
            aria-label="Zoom out timeline"
          >
            <ZoomOut size={13} />
          </button>
          <button
            type="button"
            className="vp-btn vp-btn-ghost vp-btn-sm"
            onClick={() => setPxPerSec((z) => Math.min(220, Math.round(z * 1.3)))}
            aria-label="Zoom in timeline"
          >
            <ZoomIn size={13} />
          </button>
          <button
            type="button"
            className="vp-btn vp-btn-green-out vp-btn-sm"
            onClick={() => onAddTrack('beat')}
          >
            <Plus size={13} /> Beat
          </button>
          <button
            type="button"
            className="vp-btn vp-btn-pink-out vp-btn-sm"
            onClick={() => onAddTrack('vocal')}
          >
            <Plus size={13} /> Vocal
          </button>
        </div>
      </div>

      {/* SCROLLABLE MULTITRACK WORKSPACE */}
      <div
        ref={scrollRef}
        className="vp-daw-scroll"
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
      >
        <div className="vp-daw-inner" style={{ width: `calc(var(--daw-hdr-w) + ${timelineWidthPx}px)` }}>
          {/* BPM RULER ROW */}
          <div className="vp-daw-ruler-row">
            <div className="vp-daw-header vp-daw-ruler-corner">
              <span className="mono dim" style={{ fontSize: 10 }}>
                {bpm} BPM · TAP RULER
              </span>
            </div>
            <div
              className="vp-daw-ruler-lane"
              style={{ width: timelineWidthPx }}
              onClick={handleTimelineTap}
              role="slider"
              aria-label="Timeline playhead ruler"
              aria-valuemin={0}
              aria-valuemax={totalSec}
              aria-valuenow={Number(playheadSec.toFixed(2))}
              tabIndex={0}
            >
              {/* Loop highlight on ruler */}
              {project.loopEnabled && (
                <div
                  className="vp-daw-loop-band"
                  style={{
                    left: (project.loopStartSec ?? 0) * pxPerSec,
                    width: Math.max(8, ((project.loopEndSec ?? 16) - (project.loopStartSec ?? 0)) * pxPerSec),
                  }}
                />
              )}

              {bars.map((b) => (
                <div key={b.bar} className="vp-daw-bar-tick" style={{ left: b.leftPx }}>
                  <span className="mono">{b.bar}</span>
                </div>
              ))}

              {/* Playhead cap */}
              <div
                className="vp-daw-playhead-cap"
                style={{ left: playheadSec * pxPerSec }}
              />
            </div>
          </div>

          {/* TRACK ROWS */}
          {project.tracks.map((track) => {
            const isBeat = track.kind === 'beat';
            const clips = getTrackClips(track);
            const isFxSelected = selectedFxTrackId === track.id;
            const showLiveClip = isRecording && armedVocalTrack?.id === track.id;
            const liveWidth = Math.max(14, liveRecElapsedSec * pxPerSec);

            return (
              <div key={track.id} className="vp-daw-track-row">
                {/* STICKY LEFT TRACK CONTROLS */}
                <div className={`vp-daw-header ${isFxSelected ? 'is-fx-selected' : ''}`}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
                    <span className={`vp-badge-dot ${isBeat ? 'beat' : 'vocal'}`} />
                    <strong
                      style={{
                        fontSize: 11.5,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        flex: 1,
                      }}
                      title={track.name}
                    >
                      {track.name}
                    </strong>
                    <button
                      type="button"
                      className="dim mono"
                      style={{ fontSize: 13, padding: '0 3px', lineHeight: 1 }}
                      onClick={() => onDeleteTrack(track.id)}
                      aria-label={`Delete ${track.name}`}
                    >
                      ×
                    </button>
                  </div>

                  <div style={{ display: 'flex', gap: 3, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className={`vp-daw-mini-btn mono ${track.muted ? 'active-pink' : ''}`}
                      onClick={() => onUpdateTrack(track.id, { muted: !track.muted })}
                      title="Mute"
                    >
                      M
                    </button>
                    <button
                      type="button"
                      className={`vp-daw-mini-btn mono ${track.solo ? 'active-green' : ''}`}
                      onClick={() => onUpdateTrack(track.id, { solo: !track.solo })}
                      title="Solo"
                    >
                      S
                    </button>
                    {!isBeat && (
                      <>
                        <button
                          type="button"
                          className={`vp-daw-mini-btn mono ${track.armed ? 'active-rec' : ''}`}
                          onClick={() => onArmTrack(track.id)}
                          title="Record Arm"
                        >
                          R
                        </button>
                        <button
                          type="button"
                          className={`vp-daw-mini-btn mono ${isFxSelected ? 'active-pink' : ''}`}
                          onClick={() => onSelectFxTrack(track.id)}
                          title="Track Vocal Preset & Pitch Correction"
                        >
                          <Sliders size={10} />
                        </button>
                      </>
                    )}
                  </div>

                  {/* Volume + Pan */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <label className="vp-daw-slider-row mono dim">
                      <span>V</span>
                      <input
                        type="range"
                        className={`vp-slider ${isBeat ? '' : 'pink'}`}
                        min={0}
                        max={1.4}
                        step={0.02}
                        value={track.volume}
                        onChange={(e) => onUpdateTrack(track.id, { volume: Number(e.target.value) })}
                        aria-label={`${track.name} volume`}
                      />
                    </label>
                    <label className="vp-daw-slider-row mono dim">
                      <span>P</span>
                      <input
                        type="range"
                        className="vp-slider"
                        min={-1}
                        max={1}
                        step={0.05}
                        value={track.pan || 0}
                        onChange={(e) => onUpdateTrack(track.id, { pan: Number(e.target.value) })}
                        aria-label={`${track.name} pan`}
                      />
                    </label>
                  </div>
                </div>

                {/* HORIZONTAL WAVEFORM LANE */}
                <div
                  className="vp-daw-lane"
                  style={{ width: timelineWidthPx }}
                  onClick={handleTimelineTap}
                >
                  {/* Vertical BPM Grid Lines */}
                  {bars.map((b) => (
                    <div key={b.bar} className="vp-daw-grid-line" style={{ left: b.leftPx }} />
                  ))}

                  {/* Empty prompt */}
                  {clips.length === 0 && !showLiveClip && (
                    <div className="vp-daw-empty-hint mono dim">
                      {isBeat ? 'Import MP3/WAV/M4A or generate 808 Groove' : 'Arm R & hit Record — pink waveform renders live'}
                    </div>
                  )}

                  {/* Rendered Audio Clips */}
                  {clips.map((clip: AudioClip) => {
                    const isDraggingThis =
                      dragState?.trackId === track.id && dragState?.clipId === clip.id;
                    const displayStartSec = isDraggingThis ? dragState.previewStartSec : clip.startSec;
                    const leftPx = Math.max(0, displayStartSec * pxPerSec);
                    const widthPx = Math.max(24, clip.durationSec * pxPerSec);
                    const isSelected =
                      selectedClip?.trackId === track.id && selectedClip?.clipId === clip.id;

                    return (
                      <div
                        key={clip.id}
                        className={`vp-daw-clip ${isBeat ? 'is-beat' : 'is-vocal'} ${isSelected ? 'is-selected' : ''}`}
                        style={{ left: leftPx, width: widthPx }}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectClip({ trackId: track.id, clipId: clip.id });
                          if (!isBeat) onSelectFxTrack(track.id);
                        }}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          onSelectClip({ trackId: track.id, clipId: clip.id });
                          setDragState({
                            trackId: track.id,
                            clipId: clip.id,
                            originX: e.clientX,
                            originStartSec: clip.startSec,
                            previewStartSec: clip.startSec,
                            moved: false,
                          });
                        }}
                      >
                        <div className="vp-daw-clip-head mono">
                          <span>{clip.name}</span>
                          <span>{clip.durationSec.toFixed(1)}s</span>
                        </div>
                        <ClipWaveformCanvas
                          peaks={clip.peaks}
                          color={isBeat ? '#39FF88' : '#FF4FA3'}
                          widthPx={widthPx - 2}
                          heightPx={54}
                        />
                      </div>
                    );
                  })}

                  {/* LIVE RECORDING PINK WAVEFORM CLIP */}
                  {showLiveClip && (
                    <div
                      className="vp-daw-clip is-vocal is-recording"
                      style={{
                        left: Math.max(0, liveRecStartSec * pxPerSec),
                        width: liveWidth,
                      }}
                    >
                      <div className="vp-daw-clip-head mono">
                        <span>● REC LIVE</span>
                        <span>{liveRecElapsedSec.toFixed(1)}s</span>
                      </div>
                      <ClipWaveformCanvas
                        peaks={liveRecPeaks.length > 0 ? liveRecPeaks : [0.05]}
                        color="#FF4FA3"
                        widthPx={Math.max(24, liveWidth - 2)}
                        heightPx={54}
                      />
                    </div>
                  )}

                  {/* PLAYBACK CURSOR LINE */}
                  <div
                    className="vp-daw-playhead-line"
                    style={{ left: playheadSec * pxPerSec }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* SELECTED CLIP EDITOR BAR (Split, Trim, Duplicate, Delete) */}
      {activeClipInfo && (
        <div
          style={{
            padding: '10px 12px',
            borderTop: '1px solid var(--border-strong)',
            background: 'var(--bg-deep)',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ fontSize: 12 }}>
              <span className={`vp-chip mono ${activeClipInfo.track.kind === 'beat' ? 'green' : 'pink'}`} style={{ marginRight: 6 }}>
                SELECTED CLIP
              </span>
              <strong>{activeClipInfo.clip.name}</strong>{' '}
              <span className="dim mono">
                @{activeClipInfo.clip.startSec.toFixed(2)}s · len {activeClipInfo.clip.durationSec.toFixed(2)}s
              </span>
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                disabled={!canSplitActive}
                className="vp-btn vp-btn-green-out vp-btn-sm"
                onClick={() => onSplitClip(activeClipInfo.track.id, activeClipInfo.clip.id, playheadSec)}
                title="Move playhead inside the clip to split it"
              >
                <Scissors size={13} /> Split
              </button>
              <button
                type="button"
                className="vp-btn vp-btn-ghost vp-btn-sm"
                onClick={() => onDuplicateClip(activeClipInfo.track.id, activeClipInfo.clip.id)}
              >
                <Copy size={13} /> Duplicate
              </button>
              <button
                type="button"
                className="vp-btn vp-btn-danger vp-btn-sm"
                onClick={() => {
                  onDeleteClip(activeClipInfo.track.id, activeClipInfo.clip.id);
                  onSelectClip(null);
                }}
              >
                <Trash2 size={13} /> Delete
              </button>
            </div>
          </div>

          {/* Trim Start / Trim Length controls */}
          <div className="vp-grid-2" style={{ gap: 10 }}>
            <label className="vp-label" style={{ fontSize: 11 }}>
              <span>
                Trim Start Offset <strong className="green mono">{activeClipInfo.clip.offsetSec.toFixed(2)}s</strong>
              </span>
              <input
                type="range"
                className="vp-slider"
                min={0}
                max={Math.max(0.05, activeClipInfo.clip.sourceDurationSec - 0.15)}
                step={0.05}
                value={activeClipInfo.clip.offsetSec}
                onChange={(e) => {
                  const newOff = Number(e.target.value);
                  const maxDur = Math.max(0.1, activeClipInfo.clip.sourceDurationSec - newOff);
                  onTrimClip(
                    activeClipInfo.track.id,
                    activeClipInfo.clip.id,
                    newOff,
                    Math.min(activeClipInfo.clip.durationSec, maxDur)
                  );
                }}
              />
            </label>
            <label className="vp-label" style={{ fontSize: 11 }}>
              <span>
                Clip Length <strong className="pink mono">{activeClipInfo.clip.durationSec.toFixed(2)}s</strong>
              </span>
              <input
                type="range"
                className="vp-slider pink"
                min={0.15}
                max={Math.max(0.2, activeClipInfo.clip.sourceDurationSec - activeClipInfo.clip.offsetSec)}
                step={0.05}
                value={activeClipInfo.clip.durationSec}
                onChange={(e) =>
                  onTrimClip(
                    activeClipInfo.track.id,
                    activeClipInfo.clip.id,
                    activeClipInfo.clip.offsetSec,
                    Number(e.target.value)
                  )
                }
              />
            </label>
          </div>
        </div>
      )}
    </section>
  );
};
