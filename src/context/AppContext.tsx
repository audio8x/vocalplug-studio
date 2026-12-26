import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { BUILTIN_VOCAL_PRESETS } from '../lib/audioPresets';
import { hashPassword, uid } from '../lib/localDb';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import type {
  AccountType,
  AnalyticsEvent,
  AppNotification,
  BeatListing,
  ContentReport,
  Conversation,
  ExploreTab,
  MainTab,
  Message,
  PlanTier,
  Playlist,
  SocialPost,
  Song,
  Story,
  StudioProject,
  UserProfile,
  VocalPreset,
} from '../types/models';

const STORE_KEY = 'vocalplug_platform_data_v1';

interface LocalAuthUser {
  id: string;
  email: string;
  passwordHash: string;
  salt: string;
}

interface PersistedData {
  authUsers: LocalAuthUser[];
  profiles: UserProfile[];
  follows: [string, string][]; // [followerId, followingId]
  blocks: [string, string][];  // [blockerId, blockedId]
  projects: StudioProject[];
  songs: Song[];
  playlists: Playlist[];
  posts: SocialPost[];
  stories: Story[];
  conversations: Conversation[];
  messages: Message[];
  notifications: AppNotification[];
  beatListings: BeatListing[];
  reports: ContentReport[];
  analytics: AnalyticsEvent[];
  customPresets: VocalPreset[];
  activeSessionUserId: string | null;
}

const emptyData = (): PersistedData => ({
  authUsers: [],
  profiles: [],
  follows: [],
  blocks: [],
  projects: [],
  songs: [],
  playlists: [],
  posts: [],
  stories: [],
  conversations: [],
  messages: [],
  notifications: [],
  beatListings: [],
  reports: [],
  analytics: [],
  customPresets: [],
  activeSessionUserId: null,
});

function loadData(): PersistedData {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return emptyData();
    const parsed = JSON.parse(raw);
    return { ...emptyData(), ...parsed };
  } catch {
    return emptyData();
  }
}

export interface PlayerState {
  song: Song | null;
  url: string | null;
  isPlaying: boolean;
}

interface AppContextValue {
  mode: 'supabase' | 'local';
  user: UserProfile | null;
  data: PersistedData;
  allPresets: VocalPreset[];
  mainTab: MainTab;
  setMainTab: (t: MainTab) => void;
  exploreTab: ExploreTab;
  setExploreTab: (t: ExploreTab) => void;
  activeProjectId: string | null;
  setActiveProjectId: (id: string | null) => void;
  viewingProfileId: string | null;
  setViewingProfileId: (id: string | null) => void;
  player: PlayerState;
  playSong: (song: Song, url: string) => void;
  togglePlayer: () => void;
  stopPlayer: () => void;
  toast: (msg: string, tone?: 'green' | 'pink') => void;
  toasts: { id: string; msg: string; tone: 'green' | 'pink' }[];
  // Auth
  signUp: (email: string, password: string, username: string, displayName: string, accountType: AccountType) => Promise<string | null>;
  signIn: (email: string, password: string) => Promise<string | null>;
  signInOAuth: (provider: 'google' | 'apple') => Promise<string | null>;
  resetPassword: (email: string) => Promise<string | null>;
  signOut: () => Promise<void>;
  deleteAccount: () => Promise<void>;
  // Mutations
  updateProfile: (patch: Partial<UserProfile>) => void;
  toggleFollow: (targetId: string) => void;
  toggleBlock: (targetId: string) => void;
  upsertProject: (p: StudioProject) => void;
  deleteProject: (id: string) => void;
  duplicateProject: (id: string) => StudioProject | null;
  inviteCollaborator: (projectId: string, username: string, role: 'editor' | 'vocalist' | 'viewer') => string | null;
  respondInvite: (projectId: string, status: 'accepted' | 'declined') => void;
  publishSong: (song: Omit<Song, 'id' | 'playsCount' | 'likes' | 'reposts' | 'comments' | 'createdAt'>) => Song;
  toggleSongLike: (songId: string) => void;
  toggleSongRepost: (songId: string) => void;
  addSongComment: (songId: string, body: string) => void;
  createPlaylist: (title: string) => Playlist;
  toggleSongInPlaylist: (playlistId: string, songId: string) => void;
  createPost: (post: Omit<SocialPost, 'id' | 'viewsCount' | 'likes' | 'reposts' | 'savedBy' | 'comments' | 'createdAt'>) => SocialPost;
  togglePostLike: (postId: string) => void;
  togglePostRepost: (postId: string) => void;
  togglePostSave: (postId: string) => void;
  togglePostPin: (postId: string) => void;
  addPostComment: (postId: string, body: string) => void;
  createStory: (story: Omit<Story, 'id' | 'createdAt' | 'expiresAt'>) => void;
  startConversation: (memberUsernames: string[], title?: string, isGroup?: boolean) => Conversation | string;
  sendMessage: (convoId: string, body: string, attachment?: Partial<Pick<Message, 'attachmentType' | 'attachmentUrl' | 'attachmentRefId' | 'attachmentLabel'>>) => void;
  markConvoRead: (convoId: string) => void;
  markNotificationsRead: () => void;
  createBeatListing: (beat: Omit<BeatListing, 'id' | 'createdAt'>) => void;
  submitReport: (targetType: ContentReport['targetType'], targetId: string, reason: string) => void;
  saveCustomPreset: (preset: VocalPreset) => void;
  setPlanTier: (tier: PlanTier) => void;
  recordEvent: (ownerId: string, type: AnalyticsEvent['type'], refId?: string) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const mode: 'supabase' | 'local' = isSupabaseConfigured ? 'supabase' : 'local';
  const [data, setData] = useState<PersistedData>(() => loadData());
  const [mainTab, setMainTab] = useState<MainTab>('home');
  const [exploreTab, setExploreTab] = useState<ExploreTab>('music');
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [viewingProfileId, setViewingProfileId] = useState<string | null>(null);
  const [toasts, setToasts] = useState<{ id: string; msg: string; tone: 'green' | 'pink' }[]>([]);
  const [player, setPlayer] = useState<PlayerState>({ song: null, url: null, isPlaying: false });
  const audioRef = React.useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(data)); } catch { /* quota */ }
  }, [data]);

  const user = data.activeSessionUserId
    ? data.profiles.find((p) => p.id === data.activeSessionUserId) ?? null
    : null;

  const toast = useCallback((msg: string, tone: 'green' | 'pink' = 'green') => {
    const id = uid('t');
    setToasts((prev) => [...prev.slice(-1), { id, msg, tone }]);
    setTimeout(() => setToasts((prev) => prev.filter((x) => x.id !== id)), 3200);
  }, []);

  const recordEvent = useCallback((ownerId: string, type: AnalyticsEvent['type'], refId?: string) => {
    setData((d) => ({
      ...d,
      analytics: [...d.analytics, { id: uid('ev'), ownerId, type, refId, createdAt: new Date().toISOString() }],
    }));
  }, []);

  // Audio player controller (background-friendly HTMLAudioElement)
  const playSong = useCallback((song: Song, url: string) => {
    if (!audioRef.current) {
      audioRef.current = new Audio();
      audioRef.current.addEventListener('ended', () => setPlayer((p) => ({ ...p, isPlaying: false })));
    }
    const el = audioRef.current;
    if (el.src !== url) el.src = url;
    el.play().catch(() => {});
    setPlayer({ song, url, isPlaying: true });
    setData((d) => ({
      ...d,
      songs: d.songs.map((s) => (s.id === song.id ? { ...s, playsCount: s.playsCount + 1 } : s)),
      analytics: [...d.analytics, { id: uid('ev'), ownerId: song.artistId, type: 'stream', refId: song.id, createdAt: new Date().toISOString() }],
    }));
    if (supabase) void supabase.rpc('increment_song_play', { target_song: song.id });
  }, []);

  const togglePlayer = useCallback(() => {
    const el = audioRef.current;
    if (!el || !player.song) return;
    if (el.paused) {
      el.play().catch(() => {});
      setPlayer((p) => ({ ...p, isPlaying: true }));
    } else {
      el.pause();
      setPlayer((p) => ({ ...p, isPlaying: false }));
    }
  }, [player.song]);

  const stopPlayer = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    setPlayer({ song: null, url: null, isPlaying: false });
  }, []);

  // Sync Supabase Auth session if configured
  useEffect(() => {
    if (!supabase) return;
    const { data: sub } = supabase.auth.onAuthStateChange(async (_evt, session) => {
      if (session?.user) {
        const { data: prof } = await supabase!.from('profiles').select('*').eq('id', session.user.id).maybeSingle();
        if (prof) {
          const mapped: UserProfile = {
            id: prof.id, email: session.user.email ?? '', username: prof.username,
            displayName: prof.display_name, accountType: prof.account_type, bio: prof.bio ?? '',
            avatarUrl: prof.avatar_url ?? undefined, bannerUrl: prof.banner_url ?? undefined,
            socialLinks: prof.social_links ?? {}, isPrivate: Boolean(prof.is_private),
            planTier: prof.plan_tier ?? 'free', profileViews: prof.profile_views ?? 0,
            createdAt: prof.created_at,
          };
          setData((d) => ({
            ...d,
            profiles: [...d.profiles.filter((x) => x.id !== mapped.id), mapped],
            activeSessionUserId: mapped.id,
          }));
        }
      }
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  // ---------- AUTH ----------
  const signUp = async (email: string, password: string, username: string, displayName: string, accountType: AccountType) => {
    const cleanEmail = email.trim().toLowerCase();
    const cleanUname = username.trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
    if (!cleanEmail.includes('@')) return 'Please enter a valid email address.';
    if (password.length < 6) return 'Password must be at least 6 characters.';
    if (cleanUname.length < 3) return 'Username must be at least 3 characters (letters, numbers, underscore).';

    if (supabase) {
      const { error } = await supabase.auth.signUp({
        email: cleanEmail,
        password,
        options: { data: { username: cleanUname, display_name: displayName.trim() || cleanUname, account_type: accountType } },
      });
      if (error) return error.message;
      toast('Account created! Check your email if confirmation is enabled.', 'green');
      return null;
    }

    if (data.authUsers.some((u) => u.email === cleanEmail)) return 'An account with that email already exists.';
    if (data.profiles.some((p) => p.username === cleanUname)) return 'That username is already taken.';

    const { hash, salt } = await hashPassword(password);
    const id = uid('usr');
    const profile: UserProfile = {
      id, email: cleanEmail, username: cleanUname,
      displayName: displayName.trim() || cleanUname,
      accountType, bio: '', socialLinks: {}, isPrivate: false,
      planTier: 'free', profileViews: 0, createdAt: new Date().toISOString(),
    };
    const starterProj: StudioProject = {
      id: uid('proj'), ownerId: id, ownerUsername: cleanUname,
      title: 'Untitled Session 01', bpm: 140, musicalKey: 'F', musicalScale: 'minor',
      autotuneEnabled: true, autotuneStrength: 85, autotuneRetuneMs: 12,
      formantBias: 0, gateThresholdDb: -46, activePresetId: 'underground-rap',
      headphoneMode: true, lowLatencyMonitor: false, beatVolume: 0.78, vocalVolume: 0.92,
      isPublic: false, isOpenVerse: false,
      tracks: [
        {
          id: uid('trk'), name: 'Lead Vocal', kind: 'vocal', authorId: id, authorUsername: cleanUname,
          peaks: [], durationSec: 0, volume: 0.95, pan: 0, muted: false, solo: false, armed: true,
          trimStart: 0, trimEnd: 1, createdAt: new Date().toISOString(),
        },
      ],
      collaborators: [], comments: [], versions: [],
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    };

    setData((d) => ({
      ...d,
      authUsers: [...d.authUsers, { id, email: cleanEmail, passwordHash: hash, salt }],
      profiles: [...d.profiles, profile],
      projects: [starterProj, ...d.projects],
      activeSessionUserId: id,
    }));
    setActiveProjectId(starterProj.id);
    toast(`Welcome to VocalPlug Studio, @${cleanUname}!`, 'green');
    return null;
  };

  const signIn = async (email: string, password: string) => {
    const cleanEmail = email.trim().toLowerCase();
    if (supabase) {
      const { error } = await supabase.auth.signInWithPassword({ email: cleanEmail, password });
      return error ? error.message : null;
    }
    const found = data.authUsers.find((u) => u.email === cleanEmail);
    if (!found) return 'No account found with that email.';
    const { hash } = await hashPassword(password, found.salt);
    if (hash !== found.passwordHash) return 'Incorrect password.';
    setData((d) => ({ ...d, activeSessionUserId: found.id }));
    toast('Signed in to VocalPlug Studio', 'green');
    return null;
  };

  const signInOAuth = async (provider: 'google' | 'apple') => {
    if (!supabase) {
      return `${provider === 'google' ? 'Google' : 'Apple'} sign-in requires connecting your Supabase project (.env VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY). Use email sign-up for local workspace mode.`;
    }
    const { error } = await supabase.auth.signInWithOAuth({ provider, options: { redirectTo: window.location.origin } });
    return error ? error.message : null;
  };

  const resetPassword = async (email: string) => {
    if (!supabase) {
      return 'Password recovery emails are sent via Supabase Auth once VITE_SUPABASE_URL is configured.';
    }
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: window.location.origin });
    return error ? error.message : null;
  };

  const signOut = async () => {
    if (supabase) await supabase.auth.signOut();
    stopPlayer();
    setData((d) => ({ ...d, activeSessionUserId: null }));
    setMainTab('home');
  };

  const deleteAccount = async () => {
    if (!user) return;
    if (supabase) await supabase.rpc('delete_my_account');
    const uidDel = user.id;
    stopPlayer();
    setData((d) => ({
      ...d,
      authUsers: d.authUsers.filter((u) => u.id !== uidDel),
      profiles: d.profiles.filter((p) => p.id !== uidDel),
      projects: d.projects.filter((p) => p.ownerId !== uidDel),
      songs: d.songs.filter((s) => s.artistId !== uidDel),
      posts: d.posts.filter((p) => p.authorId !== uidDel),
      stories: d.stories.filter((s) => s.authorId !== uidDel),
      activeSessionUserId: null,
    }));
    toast('Your account and data have been deleted.', 'pink');
  };

  // ---------- PROFILE & SOCIAL GRAPH ----------
  const updateProfile = (patch: Partial<UserProfile>) => {
    if (!user) return;
    setData((d) => ({
      ...d,
      profiles: d.profiles.map((p) => (p.id === user.id ? { ...p, ...patch } : p)),
    }));
    if (supabase) {
      void supabase.from('profiles').update({
        display_name: patch.displayName, bio: patch.bio,
        account_type: patch.accountType, is_private: patch.isPrivate,
        social_links: patch.socialLinks,
      }).eq('id', user.id);
    }
    toast('Profile updated', 'green');
  };

  const toggleFollow = (targetId: string) => {
    if (!user || user.id === targetId) return;
    setData((d) => {
      const exists = d.follows.some(([f, t]) => f === user.id && t === targetId);
      const follows = exists
        ? d.follows.filter(([f, t]) => !(f === user.id && t === targetId))
        : [...d.follows, [user.id, targetId] as [string, string]];
      const notifications = exists ? d.notifications : [
        { id: uid('n'), userId: targetId, actorUsername: user.username, kind: 'follow' as const, message: `@${user.username} started following you.`, isRead: false, createdAt: new Date().toISOString() },
        ...d.notifications,
      ];
      return { ...d, follows, notifications };
    });
  };

  const toggleBlock = (targetId: string) => {
    if (!user || user.id === targetId) return;
    setData((d) => {
      const exists = d.blocks.some(([b, t]) => b === user.id && t === targetId);
      return {
        ...d,
        blocks: exists
          ? d.blocks.filter(([b, t]) => !(b === user.id && t === targetId))
          : [...d.blocks, [user.id, targetId] as [string, string]],
      };
    });
    toast('Block list updated', 'pink');
  };

  // ---------- STUDIO PROJECTS & COLLAB ----------
  const upsertProject = (proj: StudioProject) => {
    setData((d) => {
      const updated = { ...proj, updatedAt: new Date().toISOString() };
      const exists = d.projects.some((p) => p.id === proj.id);
      return {
        ...d,
        projects: exists ? d.projects.map((p) => (p.id === proj.id ? updated : p)) : [updated, ...d.projects],
      };
    });
  };

  const deleteProject = (id: string) => {
    setData((d) => ({ ...d, projects: d.projects.filter((p) => p.id !== id) }));
    if (activeProjectId === id) setActiveProjectId(null);
    toast('Project deleted', 'pink');
  };

  const duplicateProject = (id: string): StudioProject | null => {
    const src = data.projects.find((p) => p.id === id);
    if (!src || !user) return null;
    const copy: StudioProject = {
      ...JSON.parse(JSON.stringify(src)),
      id: uid('proj'),
      ownerId: user.id,
      ownerUsername: user.username,
      title: `${src.title} (Copy)`,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    setData((d) => ({ ...d, projects: [copy, ...d.projects] }));
    toast(`Duplicated "${src.title}"`, 'green');
    return copy;
  };

  const inviteCollaborator = (projectId: string, username: string, role: 'editor' | 'vocalist' | 'viewer'): string | null => {
    if (!user) return 'Sign in first.';
    const target = data.profiles.find((p) => p.username.toLowerCase() === username.trim().replace(/^@/, '').toLowerCase());
    if (!target) return `No user found with username @${username}. Create another account to test real multi-user invites.`;
    if (target.id === user.id) return 'You cannot invite yourself.';
    const proj = data.projects.find((p) => p.id === projectId);
    if (!proj) return 'Project not found.';
    if (proj.collaborators.some((c) => c.userId === target.id)) return `@${target.username} is already on this project.`;

    const collab = {
      id: uid('col'), userId: target.id, username: target.username,
      displayName: target.displayName, role, status: 'pending' as const,
      invitedBy: user.id, createdAt: new Date().toISOString(),
    };
    setData((d) => ({
      ...d,
      projects: d.projects.map((p) => (p.id === projectId ? { ...p, collaborators: [...p.collaborators, collab] } : p)),
      notifications: [
        { id: uid('n'), userId: target.id, actorUsername: user.username, kind: 'collab_invite', message: `@${user.username} invited you as ${role} on "${proj.title}".`, refId: projectId, isRead: false, createdAt: new Date().toISOString() },
        ...d.notifications,
      ],
    }));
    toast(`Invited @${target.username} as ${role}`, 'green');
    return null;
  };

  const respondInvite = (projectId: string, status: 'accepted' | 'declined') => {
    if (!user) return;
    setData((d) => ({
      ...d,
      projects: d.projects.map((p) =>
        p.id === projectId
          ? { ...p, collaborators: p.collaborators.map((c) => (c.userId === user.id ? { ...c, status } : c)) }
          : p
      ),
    }));
    toast(`Collaboration invite ${status}`, status === 'accepted' ? 'green' : 'pink');
  };

  // ---------- SONGS & PLAYLISTS ----------
  const publishSong = (input: Omit<Song, 'id' | 'playsCount' | 'likes' | 'reposts' | 'comments' | 'createdAt'>): Song => {
    const song: Song = { ...input, id: uid('song'), playsCount: 0, likes: [], reposts: [], comments: [], createdAt: new Date().toISOString() };
    setData((d) => ({ ...d, songs: [song, ...d.songs] }));
    toast(`Published "${song.title}"!`, 'green');
    return song;
  };

  const toggleSongLike = (songId: string) => {
    if (!user) return;
    setData((d) => ({
      ...d,
      songs: d.songs.map((s) => {
        if (s.id !== songId) return s;
        const liked = s.likes.includes(user.id);
        return { ...s, likes: liked ? s.likes.filter((x) => x !== user.id) : [...s.likes, user.id] };
      }),
    }));
  };

  const toggleSongRepost = (songId: string) => {
    if (!user) return;
    setData((d) => ({
      ...d,
      songs: d.songs.map((s) => {
        if (s.id !== songId) return s;
        const rep = s.reposts.includes(user.id);
        return { ...s, reposts: rep ? s.reposts.filter((x) => x !== user.id) : [...s.reposts, user.id] };
      }),
    }));
  };

  const addSongComment = (songId: string, body: string) => {
    if (!user || !body.trim()) return;
    setData((d) => ({
      ...d,
      songs: d.songs.map((s) =>
        s.id === songId
          ? { ...s, comments: [...s.comments, { id: uid('sc'), authorId: user.id, authorUsername: user.username, body: body.trim(), createdAt: new Date().toISOString() }] }
          : s
      ),
    }));
  };

  const createPlaylist = (title: string): Playlist => {
    const pl: Playlist = { id: uid('pl'), ownerId: user!.id, title: title.trim() || 'Untitled Playlist', songIds: [], isPublic: true, createdAt: new Date().toISOString() };
    setData((d) => ({ ...d, playlists: [pl, ...d.playlists] }));
    toast(`Created playlist "${pl.title}"`, 'green');
    return pl;
  };

  const toggleSongInPlaylist = (playlistId: string, songId: string) => {
    setData((d) => ({
      ...d,
      playlists: d.playlists.map((pl) => {
        if (pl.id !== playlistId) return pl;
        const has = pl.songIds.includes(songId);
        return { ...pl, songIds: has ? pl.songIds.filter((x) => x !== songId) : [...pl.songIds, songId] };
      }),
    }));
  };

  // ---------- SOCIAL POSTS & 24H STORIES ----------
  const createPost = (input: Omit<SocialPost, 'id' | 'viewsCount' | 'likes' | 'reposts' | 'savedBy' | 'comments' | 'createdAt'>): SocialPost => {
    const post: SocialPost = {
      ...input, id: uid('post'), viewsCount: 0, likes: [], reposts: [], savedBy: [], comments: [],
      createdAt: new Date().toISOString(),
    };
    setData((d) => ({ ...d, posts: [post, ...d.posts] }));
    toast('Post published!', 'pink');
    return post;
  };

  const togglePostLike = (postId: string) => {
    if (!user) return;
    setData((d) => ({
      ...d,
      posts: d.posts.map((p) => {
        if (p.id !== postId) return p;
        const liked = p.likes.includes(user.id);
        return { ...p, likes: liked ? p.likes.filter((x) => x !== user.id) : [...p.likes, user.id] };
      }),
    }));
  };

  const togglePostRepost = (postId: string) => {
    if (!user) return;
    setData((d) => ({
      ...d,
      posts: d.posts.map((p) => {
        if (p.id !== postId) return p;
        const has = p.reposts.includes(user.id);
        return { ...p, reposts: has ? p.reposts.filter((x) => x !== user.id) : [...p.reposts, user.id] };
      }),
    }));
  };

  const togglePostSave = (postId: string) => {
    if (!user) return;
    setData((d) => ({
      ...d,
      posts: d.posts.map((p) => {
        if (p.id !== postId) return p;
        const has = p.savedBy.includes(user.id);
        return { ...p, savedBy: has ? p.savedBy.filter((x) => x !== user.id) : [...p.savedBy, user.id] };
      }),
    }));
  };

  const togglePostPin = (postId: string) => {
    setData((d) => ({
      ...d,
      posts: d.posts.map((p) => (p.id === postId ? { ...p, isPinned: !p.isPinned } : p)),
    }));
  };

  const addPostComment = (postId: string, body: string) => {
    if (!user || !body.trim()) return;
    setData((d) => ({
      ...d,
      posts: d.posts.map((p) =>
        p.id === postId
          ? { ...p, comments: [...p.comments, { id: uid('pc'), authorId: user.id, authorUsername: user.username, body: body.trim(), createdAt: new Date().toISOString() }] }
          : p
      ),
    }));
  };

  const createStory = (input: Omit<Story, 'id' | 'createdAt' | 'expiresAt'>) => {
    const now = new Date();
    const exp = new Date(now.getTime() + 24 * 3600 * 1000);
    const story: Story = { ...input, id: uid('st'), createdAt: now.toISOString(), expiresAt: exp.toISOString() };
    setData((d) => ({ ...d, stories: [story, ...d.stories] }));
    toast('Story posted (expires in 24h)', 'pink');
  };

  // ---------- MESSAGING ----------
  const startConversation = (memberUsernames: string[], title?: string, isGroup = false): Conversation | string => {
    if (!user) return 'Sign in first.';
    const ids = new Set<string>([user.id]);
    for (const raw of memberUsernames) {
      const uname = raw.trim().replace(/^@/, '').toLowerCase();
      if (!uname) continue;
      const found = data.profiles.find((p) => p.username === uname);
      if (!found) return `User @${uname} not found.`;
      ids.add(found.id);
    }
    if (ids.size < 2) return 'Add at least one valid @username.';
    const memberIds = Array.from(ids);
    if (!isGroup && memberIds.length === 2) {
      const existing = data.conversations.find((c) => !c.isGroup && c.memberIds.length === 2 && memberIds.every((m) => c.memberIds.includes(m)));
      if (existing) return existing;
    }
    const isRequestFor = memberIds.filter((id) => id !== user.id && !data.follows.some(([f, t]) => f === id && t === user.id));
    const convo: Conversation = {
      id: uid('cnv'), isGroup, title: title?.trim() || undefined,
      memberIds, isRequestFor, readBy: { [user.id]: new Date().toISOString() },
      createdAt: new Date().toISOString(),
    };
    setData((d) => ({ ...d, conversations: [convo, ...d.conversations] }));
    return convo;
  };

  const sendMessage = (convoId: string, body: string, attachment?: Partial<Pick<Message, 'attachmentType' | 'attachmentUrl' | 'attachmentRefId' | 'attachmentLabel'>>) => {
    if (!user || (!body.trim() && !attachment?.attachmentType)) return;
    const msg: Message = {
      id: uid('msg'), conversationId: convoId, senderId: user.id, senderUsername: user.username,
      body: body.trim(), ...attachment, createdAt: new Date().toISOString(),
    };
    setData((d) => {
      const convo = d.conversations.find((c) => c.id === convoId);
      const newNotifs = (convo?.memberIds ?? []).filter((id) => id !== user.id).map((id) => ({
        id: uid('n'), userId: id, actorUsername: user.username, kind: 'message' as const,
        message: `@${user.username}: ${body.trim().slice(0, 48) || `Sent a ${attachment?.attachmentType}`}`,
        refId: convoId, isRead: false, createdAt: new Date().toISOString(),
      }));
      return {
        ...d,
        messages: [...d.messages, msg],
        conversations: d.conversations.map((c) => (c.id === convoId ? { ...c, readBy: { ...c.readBy, [user.id]: msg.createdAt } } : c)),
        notifications: [...newNotifs, ...d.notifications],
      };
    });
  };

  const markConvoRead = (convoId: string) => {
    if (!user) return;
    setData((d) => ({
      ...d,
      conversations: d.conversations.map((c) =>
        c.id === convoId
          ? { ...c, isRequestFor: c.isRequestFor.filter((x) => x !== user.id), readBy: { ...c.readBy, [user.id]: new Date().toISOString() } }
          : c
      ),
    }));
  };

  const markNotificationsRead = () => {
    if (!user) return;
    setData((d) => ({
      ...d,
      notifications: d.notifications.map((n) => (n.userId === user.id ? { ...n, isRead: true } : n)),
    }));
  };

  // ---------- MARKETPLACE, MODERATION, PRESETS & PLANS ----------
  const createBeatListing = (beat: Omit<BeatListing, 'id' | 'createdAt'>) => {
    setData((d) => ({ ...d, beatListings: [{ ...beat, id: uid('bl'), createdAt: new Date().toISOString() }, ...d.beatListings] }));
    toast(`Listed beat "${beat.title}" on marketplace`, 'green');
  };

  const submitReport = (targetType: ContentReport['targetType'], targetId: string, reason: string) => {
    if (!user || !reason.trim()) return;
    setData((d) => ({
      ...d,
      reports: [{ id: uid('rep'), reporterId: user.id, targetType, targetId, reason: reason.trim(), status: 'open', createdAt: new Date().toISOString() }, ...d.reports],
    }));
    toast('Report submitted for moderation review.', 'pink');
  };

  const saveCustomPreset = (preset: VocalPreset) => {
    setData((d) => ({ ...d, customPresets: [preset, ...d.customPresets] }));
    toast(`Saved custom preset "${preset.name}"`, 'pink');
  };

  const setPlanTier = (tier: PlanTier) => {
    if (!user) return;
    setData((d) => ({
      ...d,
      profiles: d.profiles.map((p) => (p.id === user.id ? { ...p, planTier: tier } : p)),
    }));
    toast(`Plan switched to ${tier.toUpperCase()}`, 'green');
  };

  return (
    <AppContext.Provider
      value={{
        mode, user, data,
        allPresets: [...data.customPresets, ...BUILTIN_VOCAL_PRESETS],
        mainTab, setMainTab, exploreTab, setExploreTab,
        activeProjectId, setActiveProjectId,
        viewingProfileId, setViewingProfileId,
        player, playSong, togglePlayer, stopPlayer,
        toast, toasts,
        signUp, signIn, signInOAuth, resetPassword, signOut, deleteAccount,
        updateProfile, toggleFollow, toggleBlock,
        upsertProject, deleteProject, duplicateProject, inviteCollaborator, respondInvite,
        publishSong, toggleSongLike, toggleSongRepost, addSongComment, createPlaylist, toggleSongInPlaylist,
        createPost, togglePostLike, togglePostRepost, togglePostSave, togglePostPin, addPostComment, createStory,
        startConversation, sendMessage, markConvoRead, markNotificationsRead,
        createBeatListing, submitReport, saveCustomPreset, setPlanTier, recordEvent,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
