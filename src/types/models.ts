export type AccountType = 'artist' | 'producer' | 'listener';
export type ScaleMode = 'major' | 'minor';
export type PlanTier = 'free' | 'underground' | 'pro';
export type CollabRole = 'owner' | 'editor' | 'vocalist' | 'viewer';
export type MainTab = 'home' | 'explore' | 'studio' | 'inbox' | 'profile';
export type ExploreTab = 'music' | 'social';

export interface SocialLinks {
  instagram?: string;
  tiktok?: string;
  youtube?: string;
  soundcloud?: string;
  spotify?: string;
  website?: string;
}

export interface UserProfile {
  id: string;
  email: string;
  username: string;
  displayName: string;
  accountType: AccountType;
  bio: string;
  avatarUrl?: string;
  bannerUrl?: string;
  socialLinks: SocialLinks;
  isPrivate: boolean;
  planTier: PlanTier;
  featuredSongId?: string;
  profileViews: number;
  createdAt: string;
}

export interface VocalPreset {
  id: string;
  name: string;
  category: string;
  description: string;
  isPremium?: boolean;
  autotuneStrength: number; // 0-100
  retuneMs: number;         // 0-120
  formantBias: number;      // -6..6
  gateThresholdDb: number;  // -80..-10
  hpfHz: number;
  lowGain: number;
  midGain: number;
  airGain: number;
  deEssDb: number;
  compThreshold: number;
  compRatio: number;
  drive: number;
  delayMix: number;
  reverbMix: number;
  masterCeilingDb: number;
}

export interface AudioClip {
  id: string;
  name: string;
  mediaKey?: string;
  remoteUrl?: string;
  startSec: number;         // Timeline position in seconds (>= 0)
  offsetSec: number;        // Trim offset inside source audio in seconds
  durationSec: number;      // Visible playable duration in seconds
  sourceDurationSec: number;// Original decoded source audio duration
  peaks: number[];          // Real audio peaks for this clip
  createdAt: string;
}

export interface StudioTrack {
  id: string;
  name: string;
  kind: 'beat' | 'vocal' | 'double' | 'adlib' | 'hook' | 'verse';
  authorId: string;
  authorUsername: string;
  mediaKey?: string;      // Legacy single-clip IndexedDB key
  remoteUrl?: string;     // Legacy single-clip remote URL
  peaks: number[];
  durationSec: number;
  clips?: AudioClip[];    // Multi-clip timeline items
  volume: number;
  pan: number;
  muted: boolean;
  solo: boolean;
  armed: boolean;
  trimStart: number;      // 0..1 fraction (legacy compatibility)
  trimEnd: number;        // 0..1 fraction (legacy compatibility)
  // Per-track vocal FX & pitch correction overrides
  presetId?: string;
  autotuneEnabled?: boolean;
  autotuneStrength?: number;
  autotuneRetuneMs?: number;
  formantBias?: number;
  gateThresholdDb?: number;
  createdAt: string;
}

export interface Collaborator {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  role: CollabRole;
  status: 'pending' | 'accepted' | 'declined';
  invitedBy: string;
  createdAt: string;
}

export interface ProjectComment {
  id: string;
  trackId?: string;
  authorId: string;
  authorUsername: string;
  timestampSec?: number;
  body: string;
  createdAt: string;
}

export interface ProjectVersion {
  id: string;
  label: string;
  authorUsername: string;
  createdAt: string;
  bpm: number;
  key: string;
  scale: ScaleMode;
  presetName: string;
  trackCount: number;
}

export interface StudioProject {
  id: string;
  ownerId: string;
  ownerUsername: string;
  title: string;
  bpm: number;
  musicalKey: string;
  musicalScale: ScaleMode;
  autotuneEnabled: boolean;
  autotuneStrength: number;
  autotuneRetuneMs: number;
  formantBias: number;
  gateThresholdDb: number;
  activePresetId: string;
  headphoneMode: boolean;
  lowLatencyMonitor: boolean;
  beatVolume: number;
  vocalVolume: number;
  metronomeEnabled?: boolean;
  loopEnabled?: boolean;
  loopStartSec?: number;
  loopEndSec?: number;
  latencyCompensationMs?: number;
  snapToGrid?: boolean;
  isPublic: boolean;
  isOpenVerse: boolean;
  openVersePrompt?: string;
  tracks: StudioTrack[];
  collaborators: Collaborator[];
  comments: ProjectComment[];
  versions: ProjectVersion[];
  createdAt: string;
  updatedAt: string;
}

export interface Song {
  id: string;
  artistId: string;
  artistName: string;
  artistUsername: string;
  projectId?: string;
  title: string;
  genre: string;
  bpm?: number;
  musicalKey?: string;
  audioKey?: string;
  audioUrl?: string;
  coverUrl?: string;
  durationSec: number;
  credits: string[];
  allowSoundReuse: boolean;
  isOpenVerse: boolean;
  isPromoted: boolean;
  isExclusive: boolean;
  playsCount: number;
  likes: string[];
  reposts: string[];
  comments: { id: string; authorId: string; authorUsername: string; body: string; createdAt: string }[];
  createdAt: string;
}

export interface Playlist {
  id: string;
  ownerId: string;
  title: string;
  songIds: string[];
  isPublic: boolean;
  createdAt: string;
}

export interface SocialPost {
  id: string;
  authorId: string;
  authorName: string;
  authorUsername: string;
  authorAvatar?: string;
  kind: 'photo' | 'carousel' | 'video' | 'freestyle' | 'bts' | 'promo';
  caption: string;
  mediaItems: { url: string; mediaKey?: string; type: 'image' | 'video' }[];
  hashtags: string[];
  mentions: string[];
  attachedSongId?: string;
  isPinned: boolean;
  isPromoted: boolean;
  viewsCount: number;
  likes: string[];
  reposts: string[];
  savedBy: string[];
  comments: { id: string; authorId: string; authorUsername: string; body: string; createdAt: string }[];
  createdAt: string;
}

export interface Story {
  id: string;
  authorId: string;
  authorName: string;
  authorUsername: string;
  mediaUrl: string;
  mediaKey?: string;
  mediaType: 'image' | 'video';
  caption?: string;
  attachedSongId?: string;
  createdAt: string;
  expiresAt: string;
}

export interface Message {
  id: string;
  conversationId: string;
  senderId: string;
  senderUsername: string;
  body: string;
  attachmentType?: 'photo' | 'video' | 'song' | 'project' | 'collab_invite';
  attachmentUrl?: string;
  attachmentRefId?: string;
  attachmentLabel?: string;
  createdAt: string;
}

export interface Conversation {
  id: string;
  isGroup: boolean;
  title?: string;
  memberIds: string[];
  isRequestFor: string[];
  readBy: Record<string, string>;
  createdAt: string;
}

export interface AppNotification {
  id: string;
  userId: string;
  actorUsername: string;
  kind: 'follow' | 'like' | 'comment' | 'collab_invite' | 'message' | 'tip' | 'system';
  message: string;
  refId?: string;
  isRead: boolean;
  createdAt: string;
}

export interface BeatListing {
  id: string;
  producerId: string;
  producerUsername: string;
  title: string;
  genre: string;
  bpm: number;
  musicalKey: string;
  audioKey?: string;
  audioUrl?: string;
  priceCents: number;
  licenseType: 'free' | 'lease' | 'exclusive';
  createdAt: string;
}

export interface ContentReport {
  id: string;
  reporterId: string;
  targetType: 'user' | 'song' | 'post' | 'message' | 'project' | 'copyright';
  targetId: string;
  reason: string;
  status: 'open' | 'reviewing' | 'resolved';
  createdAt: string;
}

export interface AnalyticsEvent {
  id: string;
  ownerId: string;
  type: 'stream' | 'profile_view' | 'video_view' | 'like' | 'comment' | 'share';
  refId?: string;
  createdAt: string;
}
