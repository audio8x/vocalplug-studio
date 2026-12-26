import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from './supabase';
import type {
  AnalyticsEvent,
  AppNotification,
  BeatListing,
  Collaborator,
  ContentReport,
  Conversation,
  Message,
  Playlist,
  ProjectComment,
  ProjectVersion,
  ScaleMode,
  SocialPost,
  Song,
  Story,
  StudioProject,
  StudioTrack,
  UserProfile,
} from '../types/models';

export interface CloudWorkspaceSnapshot {
  profiles: UserProfile[];
  follows: [string, string][];
  blocks: [string, string][];
  projects: StudioProject[];
  songs: Song[];
  playlists: Playlist[];
  posts: SocialPost[];
  stories: Story[];
  conversations: Conversation[];
  messages: Message[];
  notifications: AppNotification[];
  beatListings: BeatListing[];
  analytics: AnalyticsEvent[];
}

// ---------------------------------------------------------------------------
// Pure row -> model mappers (also verified in unit tests)
// ---------------------------------------------------------------------------
export function mapProfileRow(row: Record<string, unknown>, emailFallback = ''): UserProfile {
  return {
    id: String(row.id),
    email: emailFallback,
    username: String(row.username ?? 'artist'),
    displayName: String(row.display_name ?? row.username ?? 'Artist'),
    accountType: (row.account_type as UserProfile['accountType']) ?? 'artist',
    bio: String(row.bio ?? ''),
    avatarUrl: (row.avatar_url as string | null) ?? undefined,
    bannerUrl: (row.banner_url as string | null) ?? undefined,
    socialLinks: (row.social_links as UserProfile['socialLinks']) ?? {},
    isPrivate: Boolean(row.is_private),
    planTier: (row.plan_tier as UserProfile['planTier']) ?? 'free',
    featuredSongId: (row.featured_song_id as string | null) ?? undefined,
    profileViews: Number(row.profile_views ?? 0),
    createdAt: String(row.created_at ?? new Date().toISOString()),
  };
}

export function mapTrackRow(
  row: Record<string, unknown>,
  profileMap: Map<string, UserProfile>
): StudioTrack {
  const authorId = String(row.author_id);
  const author = profileMap.get(authorId);
  const peaksRaw = row.peaks;
  const peaks = Array.isArray(peaksRaw) ? peaksRaw.map((n) => Number(n) || 0) : [];
  const trimStart = Number(row.trim_start ?? 0);
  const rawTrimEnd = Number(row.trim_end ?? 1);
  return {
    id: String(row.id),
    name: String(row.name ?? 'Track'),
    kind: (row.kind as StudioTrack['kind']) ?? 'vocal',
    authorId,
    authorUsername: author?.username ?? 'artist',
    remoteUrl: row.audio_url ? String(row.audio_url) : undefined,
    peaks,
    durationSec: Number(row.duration_sec ?? 0),
    volume: Number(row.volume ?? 0.9),
    pan: Number(row.pan ?? 0),
    muted: Boolean(row.muted),
    solo: Boolean(row.solo),
    armed: Boolean(row.armed),
    trimStart: Math.max(0, Math.min(0.95, trimStart)),
    trimEnd: rawTrimEnd > trimStart ? Math.min(1, rawTrimEnd) : 1,
    createdAt: String(row.created_at ?? new Date().toISOString()),
  };
}

export function mapProjectRow(
  row: Record<string, unknown>,
  profileMap: Map<string, UserProfile>,
  tracks: StudioTrack[],
  collaborators: Collaborator[],
  comments: ProjectComment[],
  versions: ProjectVersion[]
): StudioProject {
  const ownerId = String(row.owner_id);
  const dsp = (row.dsp_settings as Record<string, unknown> | null) ?? {};
  const trackMeta = (dsp.trackMeta as Record<string, Partial<StudioTrack>> | undefined) ?? {};
  const enrichedTracks = tracks.map((t) => {
    const meta = trackMeta[t.id];
    return meta ? { ...t, ...meta } : t;
  });
  return {
    id: String(row.id),
    ownerId,
    ownerUsername: profileMap.get(ownerId)?.username ?? 'artist',
    title: String(row.title ?? 'Untitled Session'),
    bpm: Number(row.bpm ?? 140),
    musicalKey: String(row.musical_key ?? 'F'),
    musicalScale: (row.musical_scale as ScaleMode) ?? 'minor',
    autotuneEnabled: row.autotune_enabled !== false,
    autotuneStrength: Number(row.autotune_strength ?? 85),
    autotuneRetuneMs: Number(row.autotune_retune_ms ?? 12),
    formantBias: Number(dsp.formantBias ?? 0),
    gateThresholdDb: Number(dsp.gateThresholdDb ?? -46),
    activePresetId: String(dsp.activePresetId ?? row.active_preset ?? 'underground-rap'),
    headphoneMode: row.headphone_mode !== false,
    lowLatencyMonitor: Boolean(dsp.lowLatencyMonitor ?? false),
    beatVolume: Number(row.beat_volume ?? 0.78),
    vocalVolume: Number(row.vocal_volume ?? 0.92),
    metronomeEnabled: Boolean(dsp.metronomeEnabled ?? false),
    loopEnabled: Boolean(dsp.loopEnabled ?? false),
    loopStartSec: typeof dsp.loopStartSec === 'number' ? dsp.loopStartSec : 0,
    loopEndSec: typeof dsp.loopEndSec === 'number' ? dsp.loopEndSec : 16,
    latencyCompensationMs:
      typeof dsp.latencyCompensationMs === 'number' ? dsp.latencyCompensationMs : undefined,
    snapToGrid: dsp.snapToGrid !== false,
    isPublic: Boolean(row.is_public),
    isOpenVerse: Boolean(row.is_open_verse),
    openVersePrompt: (row.open_verse_prompt as string | null) ?? undefined,
    tracks: enrichedTracks,
    collaborators,
    comments,
    versions,
    createdAt: String(row.created_at ?? new Date().toISOString()),
    updatedAt: String(row.updated_at ?? new Date().toISOString()),
  };
}

export function mapSongRow(
  row: Record<string, unknown>,
  profileMap: Map<string, UserProfile>,
  likes: string[],
  reposts: string[],
  comments: Song['comments']
): Song {
  const artistId = String(row.artist_id);
  const artist = profileMap.get(artistId);
  return {
    id: String(row.id),
    artistId,
    artistName: artist?.displayName ?? 'Artist',
    artistUsername: artist?.username ?? 'artist',
    projectId: (row.project_id as string | null) ?? undefined,
    title: String(row.title ?? 'Untitled Track'),
    genre: String(row.genre ?? 'Underground'),
    bpm: row.bpm ? Number(row.bpm) : undefined,
    musicalKey: (row.musical_key as string | null) ?? undefined,
    audioUrl: row.audio_url ? String(row.audio_url) : undefined,
    coverUrl: (row.cover_url as string | null) ?? undefined,
    durationSec: Number(row.duration_sec ?? 0),
    credits: Array.isArray(row.credits) ? row.credits.map(String) : [],
    allowSoundReuse: row.allow_sound_reuse !== false,
    isOpenVerse: Boolean(row.is_open_verse),
    isPromoted: Boolean(row.is_promoted),
    isExclusive: Boolean(row.is_exclusive),
    playsCount: Number(row.plays_count ?? 0),
    likes,
    reposts,
    comments,
    createdAt: String(row.created_at ?? new Date().toISOString()),
  };
}

export function mapPostRow(
  row: Record<string, unknown>,
  profileMap: Map<string, UserProfile>,
  likes: string[],
  reposts: string[],
  savedBy: string[],
  comments: SocialPost['comments']
): SocialPost {
  const authorId = String(row.author_id);
  const author = profileMap.get(authorId);
  const rawMedia = Array.isArray(row.media_urls) ? row.media_urls : [];
  const mediaItems: SocialPost['mediaItems'] = rawMedia.map((item) => {
    if (typeof item === 'string') {
      const isVid = /\.(mp4|webm|mov|m4v)(\?|$)/i.test(item);
      return { url: item, type: isVid ? 'video' : 'image' };
    }
    const obj = item as Record<string, unknown>;
    return {
      url: String(obj.url ?? ''),
      type: obj.type === 'video' ? 'video' : 'image',
    };
  });

  return {
    id: String(row.id),
    authorId,
    authorName: author?.displayName ?? 'Artist',
    authorUsername: author?.username ?? 'artist',
    authorAvatar: author?.avatarUrl,
    kind: (row.kind as SocialPost['kind']) ?? 'photo',
    caption: String(row.caption ?? ''),
    mediaItems,
    hashtags: Array.isArray(row.hashtags) ? row.hashtags.map(String) : [],
    mentions: Array.isArray(row.mentions) ? row.mentions.map(String) : [],
    attachedSongId: (row.attached_song_id as string | null) ?? undefined,
    isPinned: Boolean(row.is_pinned),
    isPromoted: Boolean(row.is_promoted),
    viewsCount: Number(row.views_count ?? 0),
    likes,
    reposts,
    savedBy,
    comments,
    createdAt: String(row.created_at ?? new Date().toISOString()),
  };
}

// ---------------------------------------------------------------------------
// Full Cloud Hydration
// ---------------------------------------------------------------------------
export async function fetchCloudSnapshot(
  currentUserId: string,
  currentUserEmail: string
): Promise<CloudWorkspaceSnapshot | null> {
  if (!supabase) return null;

  const [
    profilesRes,
    followsRes,
    blocksRes,
    projectsRes,
    tracksRes,
    collabsRes,
    projCommentsRes,
    projVersionsRes,
    songsRes,
    songLikesRes,
    songRepostsRes,
    songCommentsRes,
    playlistsRes,
    playlistItemsRes,
    postsRes,
    postLikesRes,
    postRepostsRes,
    savedPostsRes,
    postCommentsRes,
    storiesRes,
    convosRes,
    convoMembersRes,
    messagesRes,
    notifsRes,
    beatsRes,
    analyticsRes,
  ] = await Promise.all([
    supabase.from('profiles').select('*').limit(500),
    supabase.from('follows').select('follower_id,following_id').limit(2000),
    supabase.from('blocks').select('blocker_id,blocked_id').eq('blocker_id', currentUserId),
    supabase.from('projects').select('*').order('updated_at', { ascending: false }).limit(200),
    supabase.from('project_tracks').select('*').order('sort_order', { ascending: true }).limit(1000),
    supabase.from('project_collaborators').select('*').limit(1000),
    supabase.from('project_comments').select('*').order('created_at', { ascending: false }).limit(1000),
    supabase.from('project_versions').select('*').order('created_at', { ascending: false }).limit(500),
    supabase.from('songs').select('*').order('created_at', { ascending: false }).limit(300),
    supabase.from('song_likes').select('song_id,user_id').limit(5000),
    supabase.from('song_reposts').select('song_id,user_id').limit(5000),
    supabase.from('song_comments').select('*').order('created_at', { ascending: true }).limit(2000),
    supabase.from('playlists').select('*').order('created_at', { ascending: false }).limit(200),
    supabase.from('playlist_items').select('playlist_id,song_id').limit(2000),
    supabase.from('social_posts').select('*').order('created_at', { ascending: false }).limit(300),
    supabase.from('post_likes').select('post_id,user_id').limit(5000),
    supabase.from('post_reposts').select('post_id,user_id').limit(5000),
    supabase.from('saved_posts').select('post_id,user_id').eq('user_id', currentUserId),
    supabase.from('post_comments').select('*').order('created_at', { ascending: true }).limit(2000),
    supabase.from('stories').select('*').gt('expires_at', new Date().toISOString()).order('created_at', { ascending: false }).limit(200),
    supabase.from('conversations').select('*').order('created_at', { ascending: false }).limit(200),
    supabase.from('conversation_members').select('*').limit(1000),
    supabase.from('messages').select('*').order('created_at', { ascending: true }).limit(2000),
    supabase.from('notifications').select('*').eq('user_id', currentUserId).order('created_at', { ascending: false }).limit(200),
    supabase.from('beat_listings').select('*').order('created_at', { ascending: false }).limit(200),
    supabase.from('analytics_events').select('*').eq('owner_id', currentUserId).order('created_at', { ascending: false }).limit(1000),
  ]);

  const profiles = (profilesRes.data ?? []).map((r) =>
    mapProfileRow(r as Record<string, unknown>, r.id === currentUserId ? currentUserEmail : '')
  );
  const profileMap = new Map(profiles.map((p) => [p.id, p]));

  const follows: [string, string][] = (followsRes.data ?? []).map((r) => [
    String(r.follower_id),
    String(r.following_id),
  ]);
  const blocks: [string, string][] = (blocksRes.data ?? []).map((r) => [
    String(r.blocker_id),
    String(r.blocked_id),
  ]);

  // Group project sub-records
  const tracksByProj = new Map<string, StudioTrack[]>();
  (tracksRes.data ?? []).forEach((r) => {
    const pid = String(r.project_id);
    const list = tracksByProj.get(pid) ?? [];
    list.push(mapTrackRow(r as Record<string, unknown>, profileMap));
    tracksByProj.set(pid, list);
  });

  const collabsByProj = new Map<string, Collaborator[]>();
  (collabsRes.data ?? []).forEach((r) => {
    const pid = String(r.project_id);
    const uid = String(r.user_id);
    const prof = profileMap.get(uid);
    const list = collabsByProj.get(pid) ?? [];
    list.push({
      id: String(r.id),
      userId: uid,
      username: prof?.username ?? 'artist',
      displayName: prof?.displayName ?? 'Artist',
      role: (r.role as Collaborator['role']) ?? 'vocalist',
      status: (r.status as Collaborator['status']) ?? 'pending',
      invitedBy: String(r.invited_by),
      createdAt: String(r.created_at),
    });
    collabsByProj.set(pid, list);
  });

  const commentsByProj = new Map<string, ProjectComment[]>();
  (projCommentsRes.data ?? []).forEach((r) => {
    const pid = String(r.project_id);
    const aid = String(r.author_id);
    const list = commentsByProj.get(pid) ?? [];
    list.push({
      id: String(r.id),
      trackId: r.track_id ? String(r.track_id) : undefined,
      authorId: aid,
      authorUsername: profileMap.get(aid)?.username ?? 'artist',
      timestampSec: r.timestamp_sec != null ? Number(r.timestamp_sec) : undefined,
      body: String(r.body ?? ''),
      createdAt: String(r.created_at),
    });
    commentsByProj.set(pid, list);
  });

  const versionsByProj = new Map<string, ProjectVersion[]>();
  (projVersionsRes.data ?? []).forEach((r) => {
    const pid = String(r.project_id);
    const aid = String(r.author_id);
    const snap = (r.snapshot as Record<string, unknown> | null) ?? {};
    const list = versionsByProj.get(pid) ?? [];
    list.push({
      id: String(r.id),
      label: String(r.version_label ?? 'v1'),
      authorUsername: profileMap.get(aid)?.username ?? 'artist',
      createdAt: String(r.created_at),
      bpm: Number(snap.bpm ?? 140),
      key: String(snap.key ?? 'F'),
      scale: (snap.scale as ScaleMode) ?? 'minor',
      presetName: String(snap.presetName ?? 'Underground Rap'),
      trackCount: Number(snap.trackCount ?? 0),
    });
    versionsByProj.set(pid, list);
  });

  const projects = (projectsRes.data ?? []).map((r) => {
    const pid = String(r.id);
    return mapProjectRow(
      r as Record<string, unknown>,
      profileMap,
      tracksByProj.get(pid) ?? [],
      collabsByProj.get(pid) ?? [],
      commentsByProj.get(pid) ?? [],
      versionsByProj.get(pid) ?? []
    );
  });

  // Group song engagement
  const songLikesMap = new Map<string, string[]>();
  (songLikesRes.data ?? []).forEach((r) => {
    const arr = songLikesMap.get(String(r.song_id)) ?? [];
    arr.push(String(r.user_id));
    songLikesMap.set(String(r.song_id), arr);
  });
  const songRepostsMap = new Map<string, string[]>();
  (songRepostsRes.data ?? []).forEach((r) => {
    const arr = songRepostsMap.get(String(r.song_id)) ?? [];
    arr.push(String(r.user_id));
    songRepostsMap.set(String(r.song_id), arr);
  });
  const songCommentsMap = new Map<string, Song['comments']>();
  (songCommentsRes.data ?? []).forEach((r) => {
    const aid = String(r.author_id);
    const arr = songCommentsMap.get(String(r.song_id)) ?? [];
    arr.push({
      id: String(r.id),
      authorId: aid,
      authorUsername: profileMap.get(aid)?.username ?? 'artist',
      body: String(r.body ?? ''),
      createdAt: String(r.created_at),
    });
    songCommentsMap.set(String(r.song_id), arr);
  });

  const songs = (songsRes.data ?? []).map((r) => {
    const sid = String(r.id);
    return mapSongRow(
      r as Record<string, unknown>,
      profileMap,
      songLikesMap.get(sid) ?? [],
      songRepostsMap.get(sid) ?? [],
      songCommentsMap.get(sid) ?? []
    );
  });

  // Playlists
  const plItemsMap = new Map<string, string[]>();
  (playlistItemsRes.data ?? []).forEach((r) => {
    const arr = plItemsMap.get(String(r.playlist_id)) ?? [];
    arr.push(String(r.song_id));
    plItemsMap.set(String(r.playlist_id), arr);
  });
  const playlists: Playlist[] = (playlistsRes.data ?? []).map((r) => ({
    id: String(r.id),
    ownerId: String(r.owner_id),
    title: String(r.title),
    songIds: plItemsMap.get(String(r.id)) ?? [],
    isPublic: Boolean(r.is_public),
    createdAt: String(r.created_at),
  }));

  // Posts
  const postLikesMap = new Map<string, string[]>();
  (postLikesRes.data ?? []).forEach((r) => {
    const arr = postLikesMap.get(String(r.post_id)) ?? [];
    arr.push(String(r.user_id));
    postLikesMap.set(String(r.post_id), arr);
  });
  const postRepostsMap = new Map<string, string[]>();
  (postRepostsRes.data ?? []).forEach((r) => {
    const arr = postRepostsMap.get(String(r.post_id)) ?? [];
    arr.push(String(r.user_id));
    postRepostsMap.set(String(r.post_id), arr);
  });
  const postSavedMap = new Map<string, string[]>();
  (savedPostsRes.data ?? []).forEach((r) => {
    const arr = postSavedMap.get(String(r.post_id)) ?? [];
    arr.push(String(r.user_id));
    postSavedMap.set(String(r.post_id), arr);
  });
  const postCommentsMap = new Map<string, SocialPost['comments']>();
  (postCommentsRes.data ?? []).forEach((r) => {
    const aid = String(r.author_id);
    const arr = postCommentsMap.get(String(r.post_id)) ?? [];
    arr.push({
      id: String(r.id),
      authorId: aid,
      authorUsername: profileMap.get(aid)?.username ?? 'artist',
      body: String(r.body ?? ''),
      createdAt: String(r.created_at),
    });
    postCommentsMap.set(String(r.post_id), arr);
  });

  const posts = (postsRes.data ?? []).map((r) => {
    const pid = String(r.id);
    return mapPostRow(
      r as Record<string, unknown>,
      profileMap,
      postLikesMap.get(pid) ?? [],
      postRepostsMap.get(pid) ?? [],
      postSavedMap.get(pid) ?? [],
      postCommentsMap.get(pid) ?? []
    );
  });

  // Stories
  const stories: Story[] = (storiesRes.data ?? []).map((r) => {
    const aid = String(r.author_id);
    const author = profileMap.get(aid);
    return {
      id: String(r.id),
      authorId: aid,
      authorName: author?.displayName ?? 'Artist',
      authorUsername: author?.username ?? 'artist',
      mediaUrl: String(r.media_url ?? ''),
      mediaType: r.media_type === 'video' ? 'video' : 'image',
      caption: (r.caption as string | null) ?? undefined,
      attachedSongId: (r.attached_song_id as string | null) ?? undefined,
      createdAt: String(r.created_at),
      expiresAt: String(r.expires_at),
    };
  });

  // Conversations & Members
  const membersByConvo = new Map<string, { memberIds: string[]; isRequestFor: string[]; readBy: Record<string, string> }>();
  (convoMembersRes.data ?? []).forEach((r) => {
    const cid = String(r.conversation_id);
    const entry = membersByConvo.get(cid) ?? { memberIds: [], isRequestFor: [], readBy: {} };
    const uid = String(r.user_id);
    entry.memberIds.push(uid);
    if (r.is_request) entry.isRequestFor.push(uid);
    if (r.last_read_at) entry.readBy[uid] = String(r.last_read_at);
    membersByConvo.set(cid, entry);
  });

  const conversations: Conversation[] = (convosRes.data ?? []).map((r) => {
    const cid = String(r.id);
    const m = membersByConvo.get(cid) ?? { memberIds: [], isRequestFor: [], readBy: {} };
    return {
      id: cid,
      isGroup: Boolean(r.is_group),
      title: (r.title as string | null) ?? undefined,
      memberIds: m.memberIds,
      isRequestFor: m.isRequestFor,
      readBy: m.readBy,
      createdAt: String(r.created_at),
    };
  });

  const messages: Message[] = (messagesRes.data ?? []).map((r) => {
    const sid = String(r.sender_id);
    return {
      id: String(r.id),
      conversationId: String(r.conversation_id),
      senderId: sid,
      senderUsername: profileMap.get(sid)?.username ?? 'artist',
      body: String(r.body ?? ''),
      attachmentType: (r.attachment_type as Message['attachmentType']) ?? undefined,
      attachmentUrl: (r.attachment_url as string | null) ?? undefined,
      attachmentRefId: (r.attachment_ref_id as string | null) ?? undefined,
      attachmentLabel: (r.attachment_label as string | null) ?? undefined,
      createdAt: String(r.created_at),
    };
  });

  const notifications: AppNotification[] = (notifsRes.data ?? []).map((r) => {
    const aid = r.actor_id ? String(r.actor_id) : '';
    return {
      id: String(r.id),
      userId: String(r.user_id),
      actorUsername: profileMap.get(aid)?.username ?? 'system',
      kind: (r.kind as AppNotification['kind']) ?? 'system',
      message: String(r.message ?? ''),
      refId: (r.ref_id as string | null) ?? undefined,
      isRead: Boolean(r.is_read),
      createdAt: String(r.created_at),
    };
  });

  const beatListings: BeatListing[] = (beatsRes.data ?? []).map((r) => {
    const pid = String(r.producer_id);
    return {
      id: String(r.id),
      producerId: pid,
      producerUsername: profileMap.get(pid)?.username ?? 'producer',
      title: String(r.title),
      genre: String(r.genre ?? 'Trap'),
      bpm: Number(r.bpm ?? 140),
      musicalKey: String(r.musical_key ?? 'F minor'),
      audioUrl: r.preview_url ? String(r.preview_url) : undefined,
      priceCents: Number(r.price_cents ?? 0),
      licenseType: (r.license_type as BeatListing['licenseType']) ?? 'lease',
      createdAt: String(r.created_at),
    };
  });

  const analytics: AnalyticsEvent[] = (analyticsRes.data ?? []).map((r) => ({
    id: String(r.id),
    ownerId: String(r.owner_id),
    type: (r.event_type as AnalyticsEvent['type']) ?? 'stream',
    refId: (r.ref_id as string | null) ?? undefined,
    createdAt: String(r.created_at),
  }));

  return {
    profiles,
    follows,
    blocks,
    projects,
    songs,
    playlists,
    posts,
    stories,
    conversations,
    messages,
    notifications,
    beatListings,
    analytics,
  };
}

// ---------------------------------------------------------------------------
// Cloud Mutations (gracefully no-op when Supabase is not configured)
// ---------------------------------------------------------------------------
export const cloudApi = {
  async updateProfile(userId: string, patch: Partial<UserProfile>) {
    if (!supabase) return;
    const payload: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (patch.displayName !== undefined) payload.display_name = patch.displayName;
    if (patch.bio !== undefined) payload.bio = patch.bio;
    if (patch.accountType !== undefined) payload.account_type = patch.accountType;
    if (patch.isPrivate !== undefined) payload.is_private = patch.isPrivate;
    if (patch.socialLinks !== undefined) payload.social_links = patch.socialLinks;
    if (patch.avatarUrl !== undefined) payload.avatar_url = patch.avatarUrl;
    if (patch.bannerUrl !== undefined) payload.banner_url = patch.bannerUrl;
    if (patch.planTier !== undefined) payload.plan_tier = patch.planTier;
    if (patch.featuredSongId !== undefined) payload.featured_song_id = patch.featuredSongId;
    await supabase.from('profiles').update(payload).eq('id', userId);
  },

  async setFollow(followerId: string, followingId: string, follow: boolean, actorUsername: string) {
    if (!supabase) return;
    if (follow) {
      await supabase.from('follows').upsert({ follower_id: followerId, following_id: followingId });
      await supabase.from('notifications').insert({
        user_id: followingId,
        actor_id: followerId,
        kind: 'follow',
        message: `@${actorUsername} started following you.`,
      });
    } else {
      await supabase.from('follows').delete().match({ follower_id: followerId, following_id: followingId });
    }
  },

  async setBlock(blockerId: string, blockedId: string, block: boolean) {
    if (!supabase) return;
    if (block) {
      await supabase.from('blocks').upsert({ blocker_id: blockerId, blocked_id: blockedId });
    } else {
      await supabase.from('blocks').delete().match({ blocker_id: blockerId, blocked_id: blockedId });
    }
  },

  async upsertProject(proj: StudioProject) {
    if (!supabase) return;
    await supabase.from('projects').upsert({
      id: proj.id,
      owner_id: proj.ownerId,
      title: proj.title || 'Untitled Session',
      bpm: proj.bpm,
      musical_key: proj.musicalKey,
      musical_scale: proj.musicalScale,
      autotune_enabled: proj.autotuneEnabled,
      autotune_strength: proj.autotuneStrength,
      autotune_retune_ms: proj.autotuneRetuneMs,
      active_preset: proj.activePresetId,
      headphone_mode: proj.headphoneMode,
      is_public: proj.isPublic,
      is_open_verse: proj.isOpenVerse,
      open_verse_prompt: proj.openVersePrompt ?? null,
      beat_volume: proj.beatVolume,
      vocal_volume: proj.vocalVolume,
      dsp_settings: {
        activePresetId: proj.activePresetId,
        formantBias: proj.formantBias,
        gateThresholdDb: proj.gateThresholdDb,
        lowLatencyMonitor: proj.lowLatencyMonitor,
        metronomeEnabled: Boolean(proj.metronomeEnabled),
        loopEnabled: Boolean(proj.loopEnabled),
        loopStartSec: proj.loopStartSec ?? 0,
        loopEndSec: proj.loopEndSec ?? 16,
        latencyCompensationMs: proj.latencyCompensationMs,
        snapToGrid: proj.snapToGrid !== false,
        trackMeta: Object.fromEntries(
          proj.tracks.map((t) => [
            t.id,
            {
              clips: t.clips,
              presetId: t.presetId,
              autotuneEnabled: t.autotuneEnabled,
              autotuneStrength: t.autotuneStrength,
              autotuneRetuneMs: t.autotuneRetuneMs,
              formantBias: t.formantBias,
              gateThresholdDb: t.gateThresholdDb,
            },
          ])
        ),
      },
      updated_at: new Date().toISOString(),
    });

    if (proj.tracks.length > 0) {
      const trackRows = proj.tracks.map((t, idx) => ({
        id: t.id,
        project_id: proj.id,
        author_id: t.authorId,
        name: t.name,
        kind: t.kind,
        audio_url: t.remoteUrl ?? '',
        duration_sec: t.durationSec,
        volume: t.volume,
        pan: t.pan,
        muted: t.muted,
        solo: t.solo,
        armed: t.armed,
        trim_start: t.trimStart,
        trim_end: t.trimEnd,
        peaks: t.peaks,
        sort_order: idx,
      }));
      await supabase.from('project_tracks').upsert(trackRows);
    }
  },

  async deleteProject(projectId: string) {
    if (!supabase) return;
    await supabase.from('projects').delete().eq('id', projectId);
  },

  async deleteTrack(trackId: string) {
    if (!supabase) return;
    await supabase.from('project_tracks').delete().eq('id', trackId);
  },

  async inviteCollaborator(
    collab: Collaborator,
    projectId: string,
    projectTitle: string,
    inviterUsername: string
  ) {
    if (!supabase) return;
    await supabase.from('project_collaborators').upsert({
      id: collab.id,
      project_id: projectId,
      user_id: collab.userId,
      invited_by: collab.invitedBy,
      role: collab.role,
      status: collab.status,
    });
    await supabase.from('notifications').insert({
      user_id: collab.userId,
      actor_id: collab.invitedBy,
      kind: 'collab_invite',
      message: `@${inviterUsername} invited you as ${collab.role} on "${projectTitle}".`,
      ref_id: projectId,
    });
  },

  async respondInvite(projectId: string, userId: string, status: 'accepted' | 'declined') {
    if (!supabase) return;
    await supabase
      .from('project_collaborators')
      .update({ status })
      .match({ project_id: projectId, user_id: userId });
  },

  async addProjectComment(projectId: string, comment: ProjectComment) {
    if (!supabase) return;
    await supabase.from('project_comments').insert({
      id: comment.id,
      project_id: projectId,
      track_id: comment.trackId ?? null,
      author_id: comment.authorId,
      timestamp_sec: comment.timestampSec ?? 0,
      body: comment.body,
    });
  },

  async addProjectVersion(projectId: string, authorId: string, version: ProjectVersion) {
    if (!supabase) return;
    await supabase.from('project_versions').insert({
      id: version.id,
      project_id: projectId,
      author_id: authorId,
      version_label: version.label,
      snapshot: {
        bpm: version.bpm,
        key: version.key,
        scale: version.scale,
        presetName: version.presetName,
        trackCount: version.trackCount,
      },
    });
  },

  async publishSong(song: Song) {
    if (!supabase) return;
    await supabase.from('songs').insert({
      id: song.id,
      artist_id: song.artistId,
      project_id: song.projectId ?? null,
      title: song.title,
      genre: song.genre,
      bpm: song.bpm ?? null,
      musical_key: song.musicalKey ?? null,
      audio_url: song.audioUrl ?? '',
      cover_url: song.coverUrl ?? null,
      duration_sec: song.durationSec,
      credits: song.credits,
      allow_sound_reuse: song.allowSoundReuse,
      is_open_verse: song.isOpenVerse,
      is_promoted: song.isPromoted,
      is_exclusive: song.isExclusive,
    });
  },

  async setSongLike(songId: string, userId: string, liked: boolean) {
    if (!supabase) return;
    if (liked) await supabase.from('song_likes').upsert({ song_id: songId, user_id: userId });
    else await supabase.from('song_likes').delete().match({ song_id: songId, user_id: userId });
  },

  async setSongRepost(songId: string, userId: string, reposted: boolean) {
    if (!supabase) return;
    if (reposted) await supabase.from('song_reposts').upsert({ song_id: songId, user_id: userId });
    else await supabase.from('song_reposts').delete().match({ song_id: songId, user_id: userId });
  },

  async addSongComment(songId: string, commentId: string, authorId: string, body: string) {
    if (!supabase) return;
    await supabase.from('song_comments').insert({ id: commentId, song_id: songId, author_id: authorId, body });
  },

  async createPlaylist(pl: Playlist) {
    if (!supabase) return;
    await supabase.from('playlists').insert({
      id: pl.id,
      owner_id: pl.ownerId,
      title: pl.title,
      is_public: pl.isPublic,
    });
  },

  async setPlaylistItem(playlistId: string, songId: string, add: boolean) {
    if (!supabase) return;
    if (add) await supabase.from('playlist_items').upsert({ playlist_id: playlistId, song_id: songId });
    else await supabase.from('playlist_items').delete().match({ playlist_id: playlistId, song_id: songId });
  },

  async createPost(post: SocialPost) {
    if (!supabase) return;
    await supabase.from('social_posts').insert({
      id: post.id,
      author_id: post.authorId,
      kind: post.kind,
      caption: post.caption,
      media_urls: post.mediaItems.map((m) => ({ url: m.url, type: m.type })),
      hashtags: post.hashtags,
      mentions: post.mentions,
      attached_song_id: post.attachedSongId ?? null,
      is_pinned: post.isPinned,
      is_promoted: post.isPromoted,
    });
  },

  async setPostLike(postId: string, userId: string, liked: boolean) {
    if (!supabase) return;
    if (liked) await supabase.from('post_likes').upsert({ post_id: postId, user_id: userId });
    else await supabase.from('post_likes').delete().match({ post_id: postId, user_id: userId });
  },

  async setPostRepost(postId: string, userId: string, reposted: boolean) {
    if (!supabase) return;
    if (reposted) await supabase.from('post_reposts').upsert({ post_id: postId, user_id: userId });
    else await supabase.from('post_reposts').delete().match({ post_id: postId, user_id: userId });
  },

  async setPostSave(postId: string, userId: string, saved: boolean) {
    if (!supabase) return;
    if (saved) await supabase.from('saved_posts').upsert({ post_id: postId, user_id: userId });
    else await supabase.from('saved_posts').delete().match({ post_id: postId, user_id: userId });
  },

  async setPostPin(postId: string, isPinned: boolean) {
    if (!supabase) return;
    await supabase.from('social_posts').update({ is_pinned: isPinned }).eq('id', postId);
  },

  async addPostComment(postId: string, commentId: string, authorId: string, body: string) {
    if (!supabase) return;
    await supabase.from('post_comments').insert({ id: commentId, post_id: postId, author_id: authorId, body });
  },

  async createStory(story: Story) {
    if (!supabase) return;
    await supabase.from('stories').insert({
      id: story.id,
      author_id: story.authorId,
      media_url: story.mediaUrl,
      media_type: story.mediaType,
      caption: story.caption ?? null,
      attached_song_id: story.attachedSongId ?? null,
      expires_at: story.expiresAt,
    });
  },

  async createConversation(convo: Conversation, creatorId: string) {
    if (!supabase) return;
    await supabase.from('conversations').insert({
      id: convo.id,
      is_group: convo.isGroup,
      title: convo.title ?? null,
      created_by: creatorId,
    });
    const rows = convo.memberIds.map((uid) => ({
      conversation_id: convo.id,
      user_id: uid,
      is_request: convo.isRequestFor.includes(uid),
      last_read_at: uid === creatorId ? new Date().toISOString() : null,
    }));
    await supabase.from('conversation_members').insert(rows);
  },

  async sendMessage(msg: Message, recipientIds: string[]) {
    if (!supabase) return;
    await supabase.from('messages').insert({
      id: msg.id,
      conversation_id: msg.conversationId,
      sender_id: msg.senderId,
      body: msg.body,
      attachment_type: msg.attachmentType ?? null,
      attachment_url: msg.attachmentUrl ?? null,
      attachment_ref_id: msg.attachmentRefId ?? null,
      attachment_label: msg.attachmentLabel ?? null,
    });
    if (recipientIds.length > 0) {
      await supabase.from('notifications').insert(
        recipientIds.map((uid) => ({
          user_id: uid,
          actor_id: msg.senderId,
          kind: 'message',
          message: `@${msg.senderUsername}: ${msg.body.slice(0, 48) || `Sent a ${msg.attachmentType}`}`,
          ref_id: msg.conversationId,
        }))
      );
    }
  },

  async markConvoRead(convoId: string, userId: string) {
    if (!supabase) return;
    await supabase
      .from('conversation_members')
      .update({ is_request: false, last_read_at: new Date().toISOString() })
      .match({ conversation_id: convoId, user_id: userId });
  },

  async markNotificationsRead(userId: string) {
    if (!supabase) return;
    await supabase.from('notifications').update({ is_read: true }).eq('user_id', userId).eq('is_read', false);
  },

  async createBeatListing(beat: BeatListing) {
    if (!supabase) return;
    await supabase.from('beat_listings').insert({
      id: beat.id,
      producer_id: beat.producerId,
      title: beat.title,
      genre: beat.genre,
      bpm: beat.bpm,
      musical_key: beat.musicalKey,
      preview_url: beat.audioUrl ?? '',
      price_cents: beat.priceCents,
      license_type: beat.licenseType,
    });
  },

  async submitReport(report: ContentReport) {
    if (!supabase) return;
    await supabase.from('reports').insert({
      id: report.id,
      reporter_id: report.reporterId,
      target_type: report.targetType,
      target_id: report.targetId,
      reason: report.reason,
      status: report.status,
    });
  },

  async recordEvent(userId: string, ownerId: string, eventType: AnalyticsEvent['type'], refId?: string) {
    if (!supabase) return;
    if (eventType === 'profile_view') {
      await supabase.rpc('increment_profile_view', { target_profile: ownerId });
      return;
    }
    await supabase.from('analytics_events').insert({
      user_id: userId,
      owner_id: ownerId,
      event_type: eventType,
      ref_id: refId ?? null,
    });
  },
};

// ---------------------------------------------------------------------------
// Supabase Realtime Subscription (Live Social, Messaging, Studio & Collab)
// ---------------------------------------------------------------------------
export function subscribeToCloudRealtime(
  userId: string,
  onSyncNeeded: () => void,
  onStatusChange?: (connected: boolean) => void
): () => void {
  if (!supabase) return () => {};

  let timer: ReturnType<typeof setTimeout> | null = null;
  const triggerSync = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      onSyncNeeded();
    }, 350);
  };

  const tables = [
    'messages',
    'notifications',
    'project_tracks',
    'project_comments',
    'project_collaborators',
    'project_versions',
    'social_posts',
    'post_likes',
    'post_comments',
    'songs',
    'song_likes',
    'song_comments',
    'stories',
    'follows',
  ];

  const channel: RealtimeChannel = supabase.channel(`vocalplug-live-${userId}`);
  tables.forEach((table) => {
    channel.on('postgres_changes', { event: '*', schema: 'public', table }, () => {
      triggerSync();
    });
  });

  channel.subscribe((status) => {
    onStatusChange?.(status === 'SUBSCRIBED');
  });

  return () => {
    if (timer) clearTimeout(timer);
    void supabase?.removeChannel(channel);
    onStatusChange?.(false);
  };
}
