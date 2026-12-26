import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const isSupabaseConfigured = Boolean(
  url && anonKey && !url.includes('YOUR_PROJECT_ID') && !anonKey.includes('YOUR_SUPABASE_ANON_KEY')
);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(url!, anonKey!, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    })
  : null;

export const MAX_AUDIO_MB = 60;
export const MAX_MEDIA_MB = 40;

export function validateAudioFile(file: File): string | null {
  const okExt = /\.(mp3|wav|m4a|ogg|flac|aac|webm)$/i.test(file.name);
  if (!file.type.startsWith('audio/') && !okExt) {
    return 'Unsupported format. Please import MP3, WAV, M4A, OGG, or FLAC audio.';
  }
  if (file.size > MAX_AUDIO_MB * 1024 * 1024) {
    return `Audio file exceeds ${MAX_AUDIO_MB} MB limit.`;
  }
  return null;
}

export function validateMediaFile(file: File): string | null {
  if (!file.type.startsWith('image/') && !file.type.startsWith('video/')) {
    return 'Please upload an image or video file.';
  }
  if (file.size > MAX_MEDIA_MB * 1024 * 1024) {
    return `Media file exceeds ${MAX_MEDIA_MB} MB limit.`;
  }
  return null;
}
