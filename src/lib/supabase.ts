import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { putBlob, uid } from './localDb';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const isSupabaseConfigured = Boolean(
  url &&
  anonKey &&
  !url.includes('YOUR_PROJECT_ID') &&
  !anonKey.includes('YOUR_SUPABASE_ANON_KEY')
);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(url!, anonKey!, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      realtime: { params: { eventsPerSecond: 10 } },
    })
  : null;

export type StorageBucket =
  | 'avatars'
  | 'banners'
  | 'songs'
  | 'media'
  | 'stories'
  | 'beats'
  | 'vocals';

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

export function inferExtension(fileOrBlob: Blob | File, fallback = 'bin'): string {
  if ('name' in fileOrBlob && typeof fileOrBlob.name === 'string') {
    const m = fileOrBlob.name.match(/\.([a-z0-9]{2,5})$/i);
    if (m) return m[1].toLowerCase();
  }
  const mime = fileOrBlob.type.toLowerCase();
  if (mime.includes('wav')) return 'wav';
  if (mime.includes('mpeg') || mime.includes('mp3')) return 'mp3';
  if (mime.includes('mp4') || mime.includes('m4a')) return 'm4a';
  if (mime.includes('webm')) return 'webm';
  if (mime.includes('ogg')) return 'ogg';
  if (mime.includes('png')) return 'png';
  if (mime.includes('webp')) return 'webp';
  if (mime.includes('gif')) return 'gif';
  if (mime.includes('jpeg') || mime.includes('jpg')) return 'jpg';
  return fallback;
}

/**
 * Saves media locally in IndexedDB for instant offline playback and, when
 * Supabase is configured, uploads it to the corresponding Supabase Storage
 * bucket under `<userId>/<filename>` and returns its public URL.
 */
export async function uploadMediaAsset(
  bucket: StorageBucket,
  userId: string,
  fileOrBlob: Blob | File,
  fallbackExt = 'bin'
): Promise<{ mediaKey: string; remoteUrl?: string; localObjectUrl: string }> {
  const mediaKey = uid(bucket);
  await putBlob(mediaKey, fileOrBlob);
  const localObjectUrl = URL.createObjectURL(fileOrBlob);

  if (!supabase) {
    return { mediaKey, localObjectUrl };
  }

  const ext = inferExtension(fileOrBlob, fallbackExt);
  const path = `${userId}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error } = await supabase.storage.from(bucket).upload(path, fileOrBlob, {
    contentType: fileOrBlob.type || undefined,
    upsert: false,
  });

  if (error) {
    console.warn(`[VocalPlug Storage] Upload to ${bucket}/${path} failed:`, error.message);
    return { mediaKey, localObjectUrl };
  }

  const { data } = supabase.storage.from(bucket).getPublicUrl(path);
  return { mediaKey, remoteUrl: data.publicUrl, localObjectUrl };
}
