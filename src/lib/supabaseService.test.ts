import { describe, expect, it } from 'vitest';
import { uuid } from './localDb';
import { inferExtension, validateAudioFile, validateMediaFile } from './supabase';
import { mapPostRow, mapProfileRow, mapProjectRow, mapSongRow, mapTrackRow } from './supabaseService';

describe('Supabase Service Mappers & Validation', () => {
  it('generates valid RFC-4122 UUIDs compatible with PostgreSQL uuid columns', () => {
    const id = uuid();
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  });

  it('maps Supabase profile, project, track, song, and social post rows accurately', () => {
    const profile = mapProfileRow(
      {
        id: '11111111-1111-4111-8111-111111111111',
        username: 'neonplug',
        display_name: 'Neon Plug',
        account_type: 'artist',
        bio: 'Late night Auto-Tune sessions',
        avatar_url: 'https://cdn.example/avatar.png',
        is_private: false,
        plan_tier: 'pro',
        profile_views: 42,
        created_at: '2026-12-26T00:00:00Z',
      },
      'neon@vocalplug.io'
    );
    const map = new Map([[profile.id, profile]]);
    expect(profile.username).toBe('neonplug');
    expect(profile.planTier).toBe('pro');

    const track = mapTrackRow(
      {
        id: '22222222-2222-4222-8222-222222222222',
        author_id: profile.id,
        name: '808 Beat',
        kind: 'beat',
        audio_url: 'https://cdn.example/beat.wav',
        duration_sec: 12.5,
        volume: 0.85,
        pan: 0,
        muted: false,
        solo: false,
        armed: false,
        trim_start: 0.1,
        trim_end: 0.9,
        peaks: [0.2, 0.8, 0.5],
      },
      map
    );
    expect(track.remoteUrl).toBe('https://cdn.example/beat.wav');
    expect(track.peaks).toEqual([0.2, 0.8, 0.5]);

    const project = mapProjectRow(
      {
        id: '33333333-3333-4333-8333-333333333333',
        owner_id: profile.id,
        title: 'Midnight Rage',
        bpm: 144,
        musical_key: 'F#',
        musical_scale: 'minor',
        autotune_enabled: true,
        autotune_strength: 95,
        autotune_retune_ms: 4,
        dsp_settings: { activePresetId: 'rage-vocals', formantBias: 1, gateThresholdDb: -42 },
      },
      map,
      [track],
      [],
      [],
      []
    );
    expect(project.activePresetId).toBe('rage-vocals');
    expect(project.tracks).toHaveLength(1);

    const song = mapSongRow(
      {
        id: '44444444-4444-4444-8444-444444444444',
        artist_id: profile.id,
        title: 'Neon Nights',
        genre: 'Trap',
        audio_url: 'https://cdn.example/song.mp3',
        plays_count: 15,
        is_open_verse: true,
      },
      map,
      [profile.id],
      [],
      []
    );
    expect(song.artistUsername).toBe('neonplug');
    expect(song.likes).toEqual([profile.id]);

    const post = mapPostRow(
      {
        id: '55555555-5555-4555-8555-555555555555',
        author_id: profile.id,
        kind: 'carousel',
        caption: 'New drop #underground',
        media_urls: [{ url: 'https://cdn.example/p1.jpg', type: 'image' }],
        hashtags: ['#underground'],
        mentions: [],
      },
      map,
      [],
      [],
      [],
      []
    );
    expect(post.mediaItems[0].url).toBe('https://cdn.example/p1.jpg');
    expect(post.hashtags).toEqual(['#underground']);
  });

  it('infers file extensions and validates audio/media uploads', () => {
    const wavBlob = new Blob(['RIFF'], { type: 'audio/wav' });
    expect(inferExtension(wavBlob)).toBe('wav');
    const mp3File = new File(['abc'], 'beat.mp3', { type: 'audio/mpeg' });
    expect(validateAudioFile(mp3File)).toBeNull();
    const badFile = new File(['abc'], 'notes.txt', { type: 'text/plain' });
    expect(validateAudioFile(badFile)).toBeTruthy();
    expect(validateMediaFile(badFile)).toBeTruthy();
  });
});
