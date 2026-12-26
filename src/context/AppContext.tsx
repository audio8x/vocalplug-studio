import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { BUILTIN_VOCAL_PRESETS } from '../lib/audioPresets';
import { hashPassword, uid, uuid } from '../lib/localDb';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import {
  cloudApi,
  fetchCloudSnapshot,
  mapProfileRow,
  subscribeToCloudRealtime,
} from '../lib/supabaseService';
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
  ProjectComment,
  ProjectVersion,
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

function makeStarterProject(userId: string, username: string): StudioProject {
  const now = new Date().toISOString();
  return {
    id: uuid(),
    ownerId: userId,
    ownerUsername: username,
    title: 'Untitled Session 01',
    bpm: 140,
    musicalKey: 'F',
    musicalScale: 'minor',
    autotuneEnabled: true,
    autotuneStrength: 85,
    autotuneRetuneMs: 12,
    formantBias: 0,
    gateThresholdDb: -46,
    activePresetId: 'underground-rap',
    headphoneMode: true,
    lowLatencyMonitor: false,
    beatVolume: 0.78,
    vocalVolume: 0.92,
    isPublic: false,
    isOpenVerse: false,
    tracks: [
      {
        id: uuid(),
        name: 'Lead Vocal',
        kind: 'vocal',
        authorId: userId,
        authorUsername: username,
        peaks: [],
        durationSec: 0,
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
}

export interface PlayerState {
  song: Song | null;
  url: string | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
}

interface AppContextValue {
  mode: 'supabase' | 'local';
  realtimeConnected: boolean;
  syncingCloud: boolean;
  user: UserProfile | null;
  data: PersistedData;
  allPresets: VocalPreset[];
  mainTab: MainTab;
  setMainTab: (t: MainTab) => void;
  exploreTab: ExploreTab;
  setExploreTab: (t: ExploreTab) => void;
  exploreQuery: string;
  setExploreQuery: (q: string) => void;
  openHashtag: (tag: string) => void;
  openProfile: (profileId: string | null) => void;
  activeProjectId: string | null;
  setActiveProjectId: (id: string | null) => void;
  viewingProfileId: string | null;
  setViewingProfileId: (id: string | null) => void;
  player: PlayerState;
  playSong: (song: Song, url: string) => void;
  togglePlayer: () => void;
  seekPlayer: (sec: number) => void;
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
  removeTrackFromProject: (projectId: string, trackId: string) => void;
  duplicateProject: (id: string) => StudioProject | null;
  loadSoundInStudio: (song: Song) => void;
  inviteCollaborator: (projectId: string, username: string, role: 'editor' | 'vocalist' | 'viewer') => string | null;
  respondInvite: (projectId: string, status: 'accepted' | 'declined') => void;
  addProjectComment: (projectId: string, comment: Omit<ProjectComment, 'id' | 'createdAt'>) => void;
  addProjectVersion: (projectId: string, version: Omit<ProjectVersion, 'id' | 'createdAt'>) => void;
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
  const [exploreQuery, setExploreQuery] = useState('');
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [viewingProfileId, setViewingProfileId] = useState<string | null>(null);
  const [realtimeConnected, setRealtimeConnected] = useState(false);
  const [syncingCloud, setSyncingCloud] = useState(false);
  const [toasts, setToasts] = useState<{ id: string; msg: string; tone: 'green' | 'pink' }[]>([]);
  const [player, setPlayer] = useState<PlayerState>({
    song: null,
    url: null,
    isPlaying: false,
    currentTime: 0,
    duration: 0,
  });
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const sessionEmailRef = useRef<string>('');

  useEffect(() => {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(data)); } catch { /* quota */ }
  }, [data]);

  const user = data.activeSessionUserId
    ? data.profiles.find((p) => p.id === data.activeSessionUserId) ?? null
    : null;

  const toast = useCallback((msg: string, tone: 'green' | 'pink' = 'green') => {
    const id = uid('t');
    setToasts((prev) => [...prev.slice(-2), { id, msg, tone }]);
    setTimeout(() => setToasts((prev) => prev.filter((x) => x.id !== id)), 3200);
  }, []);

  const recordEvent = useCallback((ownerId: string, type: AnalyticsEvent['type'], refId?: string) => {
    setData((d) => ({
      ...d,
      profiles: type === 'profile_view'
        ? d.profiles.map((p) => (p.id === ownerId ? { ...p, profileViews: p.profileViews + 1 } : p))
        : d.profiles,
      analytics: [...d.analytics, { id: uuid(), ownerId, type, refId, createdAt: new Date().toISOString() }],
    }));
    if (supabase && data.activeSessionUserId) {
      void cloudApi.recordEvent(data.activeSessionUserId, ownerId, type, refId);
    }
  }, [data.activeSessionUserId]);

  const openHashtag = useCallback((tag: string) => {
    setExploreQuery(tag);
    setExploreTab('social');
    setMainTab('explore');
  }, []);

  const openProfile = useCallback((profileId: string | null) => {
    setViewingProfileId(profileId);
    setMainTab('profile');
    if (profileId && user && profileId !== user.id) {
      recordEvent(profileId, 'profile_view', profileId);
    }
  }, [recordEvent, user]);

  // Audio player controller (background-friendly HTMLAudioElement)
  const playSong = useCallback((song: Song, url: string) => {
    if (!audioRef.current) {
      const el = new Audio();
      el.addEventListener('ended', () => setPlayer((p) => ({ ...p, isPlaying: false, currentTime: 0 })));
      el.addEventListener('timeupdate', () => {
        setPlayer((p) => (p.song ? { ...p, currentTime: el.currentTime, duration: Number.isFinite(el.duration) ? el.duration : p.duration } : p));
      });
      el.addEventListener('loadedmetadata', () => {
        setPlayer((p) => (p.song ? { ...p, duration: Number.isFinite(el.duration) ? el.duration : p.duration } : p));
      });
      audioRef.current = el;
    }
    const el = audioRef.current;
    if (el.src !== url) el.src = url;
    el.play().catch(() => {});
    setPlayer({ song, url, isPlaying: true, currentTime: 0, duration: song.durationSec || 0 });
    setData((d) => ({
      ...d,
      songs: d.songs.map((s) => (s.id === song.id ? { ...s, playsCount: s.playsCount + 1 } : s)),
      analytics: [...d.analytics, { id: uuid(), ownerId: song.artistId, type: 'stream', refId: song.id, createdAt: new Date().toISOString() }],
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

  const seekPlayer = useCallback((sec: number) => {
    const el = audioRef.current;
    if (!el || !player.song) return;
    el.currentTime = Math.max(0, Math.min(sec, el.duration || player.duration || 0));
    setPlayer((p) => ({ ...p, currentTime: el.currentTime }));
  }, [player.song, player.duration]);

  const stopPlayer = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    setPlayer({ song: null, url: null, isPlaying: false, currentTime: 0, duration: 0 });
  }, []);

  // Hydrate full Supabase snapshot + preserve local IndexedDB media keys for instant playback
  const hydrateCloud = useCallback(async (userId: string, email: string) => {
    if (!supabase) return;
    setSyncingCloud(true);
    try {
      const snap = await fetchCloudSnapshot(userId, email);
      if (!snap) return;

      // Ensure authenticated user has at least one studio project in cloud
      const myProjs = snap.projects.filter((p) => p.ownerId === userId);
      const myProfile = snap.profiles.find((p) => p.id === userId);
      if (myProjs.length === 0 && myProfile) {
        const starter = makeStarterProject(userId, myProfile.username);
        snap.projects = [starter, ...snap.projects];
        void cloudApi.upsertProject(starter);
      }

      setData((prev) => ({
        ...prev,
        ...snap,
        activeSessionUserId: userId,
      }));
    } catch (err) {
      console.warn('[VocalPlug Cloud] Sync error:', err);
    } finally {
      setSyncingCloud(false);
    }
  }, []);

  // Sync Supabase Auth session & Realtime channel if configured
  useEffect(() => {
    if (!supabase) return;

    let unsubscribeRealtime: (() => void) | null = null;

    const handleSession = async (sessionUser: { id: string; email?: string } | null) => {
      if (unsubscribeRealtime) {
        unsubscribeRealtime();
        unsubscribeRealtime = null;
      }
      if (!sessionUser) {
        setRealtimeConnected(false);
        setData((d) => ({ ...d, activeSessionUserId: null }));
        return;
      }

      const email = sessionUser.email ?? '';
      sessionEmailRef.current = email;

      // Load own profile first so UI transitions immediately
      const { data: prof } = await supabase!
        .from('profiles')
        .select('*')
        .eq('id', sessionUser.id)
        .maybeSingle();

      if (prof) {
        const mapped = mapProfileRow(prof as Record<string, unknown>, email);
        setData((d) => ({
          ...d,
          profiles: [...d.profiles.filter((x) => x.id !== mapped.id), mapped],
          activeSessionUserId: mapped.id,
        }));
      }

      await hydrateCloud(sessionUser.id, email);
      unsubscribeRealtime = subscribeToCloudRealtime(
        sessionUser.id,
        () => void hydrateCloud(sessionUser.id, sessionEmailRef.current),
        setRealtimeConnected
      );
    };

    void supabase.auth.getSession().then(({ data: res }) => {
      if (res.session?.user) void handleSession(res.session.user);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_evt, session) => {
      void handleSession(session?.user ?? null);
    });

    return () => {
      sub.subscription.unsubscribe();
      if (unsubscribeRealtime) unsubscribeRealtime();
    };
  }, [hydrateCloud]);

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
        options: {
          data: {
            username: cleanUname,
            display_name: displayName.trim() || cleanUname,
            account_type: accountType,
          },
        },
      });
      if (error) return error.message;
      toast('Account created! Check your email if confirmation is enabled.', 'green');
      return null;
    }

    if (data.authUsers.some((u) => u.email === cleanEmail)) return 'An account with that email already exists.';
    if (data.profiles.some((p) => p.username === cleanUname)) return 'That username is already taken.';

    const { hash, salt } = await hashPassword(password);
    const id = uuid();
    const profile: UserProfile = {
      id, email: cleanEmail, username: cleanUname,
      displayName: displayName.trim() || cleanUname,
      accountType, bio: '', socialLinks: {}, isPrivate: false,
      planTier: 'free', profileViews: 0, createdAt: new Date().toISOString(),
    };
    const starterProj = makeStarterProject(id, cleanUname);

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
    void cloudApi.updateProfile(user.id, patch);
    toast('Profile updated', 'green');
  };

  const toggleFollow = (targetId: string) => {
    if (!user || user.id === targetId) return;
    const exists = data.follows.some(([f, t]) => f === user.id && t === targetId);
    setData((d) => {
      const follows = exists
        ? d.follows.filter(([f, t]) => !(f === user.id && t === targetId))
        : [...d.follows, [user.id, targetId] as [string, string]];
      const notifications = exists ? d.notifications : [
        { id: uuid(), userId: targetId, actorUsername: user.username, kind: 'follow' as const, message: `@${user.username} started following you.`, isRead: false, createdAt: new Date().toISOString() },
        ...d.notifications,
      ];
      return { ...d, follows, notifications };
    });
    void cloudApi.setFollow(user.id, targetId, !exists, user.username);
  };

  const toggleBlock = (targetId: string) => {
    if (!user || user.id === targetId) return;
    const exists = data.blocks.some(([b, t]) => b === user.id && t === targetId);
    setData((d) => ({
      ...d,
      blocks: exists
        ? d.blocks.filter(([b, t]) => !(b === user.id && t === targetId))
        : [...d.blocks, [user.id, targetId] as [string, string]],
    }));
    void cloudApi.setBlock(user.id, targetId, !exists);
    toast('Block list updated', 'pink');
  };

  // ---------- STUDIO PROJECTS & COLLAB ----------
  const upsertProject = (proj: StudioProject) => {
    const updated = { ...proj, updatedAt: new Date().toISOString() };
    setData((d) => {
      const exists = d.projects.some((p) => p.id === proj.id);
      return {
        ...d,
        projects: exists ? d.projects.map((p) => (p.id === proj.id ? updated : p)) : [updated, ...d.projects],
      };
    });
    void cloudApi.upsertProject(updated);
  };

  const removeTrackFromProject = (projectId: string, trackId: string) => {
    const proj = data.projects.find((p) => p.id === projectId);
    if (!proj) return;
    const updated = { ...proj, tracks: proj.tracks.filter((t) => t.id !== trackId), updatedAt: new Date().toISOString() };
    setData((d) => ({
      ...d,
      projects: d.projects.map((p) => (p.id === projectId ? updated : p)),
    }));
    void cloudApi.deleteTrack(trackId);
  };

  const deleteProject = (id: string) => {
    setData((d) => ({ ...d, projects: d.projects.filter((p) => p.id !== id) }));
    if (activeProjectId === id) setActiveProjectId(null);
    void cloudApi.deleteProject(id);
    toast('Project deleted', 'pink');
  };

  const duplicateProject = (id: string): StudioProject | null => {
    const src = data.projects.find((p) => p.id === id);
    if (!src || !user) return null;
    const now = new Date().toISOString();
    const clonedTracks = src.tracks.map((t) => ({ ...t, id: uuid(), authorId: user.id, authorUsername: user.username, createdAt: now }));
    const copy: StudioProject = {
      ...JSON.parse(JSON.stringify(src)),
      id: uuid(),
      ownerId: user.id,
      ownerUsername: user.username,
      title: `${src.title} (Copy)`,
      tracks: clonedTracks,
      collaborators: [],
      comments: [],
      versions: [],
      createdAt: now,
      updatedAt: now,
    };
    setData((d) => ({ ...d, projects: [copy, ...d.projects] }));
    void cloudApi.upsertProject(copy);
    toast(`Duplicated "${src.title}"`, 'green');
    return copy;
  };

  const loadSoundInStudio = (song: Song) => {
    if (!user) return;
    const now = new Date().toISOString();
    const [keyPart, scalePart] = (song.musicalKey || 'F minor').split(' ');
    const remixProj: StudioProject = {
      id: uuid(),
      ownerId: user.id,
      ownerUsername: user.username,
      title: `${song.title} (Remix)`,
      bpm: song.bpm || 140,
      musicalKey: keyPart || 'F',
      musicalScale: scalePart === 'major' ? 'major' : 'minor',
      autotuneEnabled: true,
      autotuneStrength: 85,
      autotuneRetuneMs: 12,
      formantBias: 0,
      gateThresholdDb: -46,
      activePresetId: 'underground-rap',
      headphoneMode: true,
      lowLatencyMonitor: false,
      beatVolume: 0.78,
      vocalVolume: 0.94,
      isPublic: false,
      isOpenVerse: song.isOpenVerse,
      tracks: [
        {
          id: uuid(),
          name: `${song.title} (Sound)`,
          kind: 'beat',
          authorId: user.id,
          authorUsername: song.artistUsername,
          mediaKey: song.audioKey,
          remoteUrl: song.audioUrl,
          peaks: [],
          durationSec: song.durationSec,
          volume: 0.85,
          pan: 0,
          muted: false,
          solo: false,
          armed: false,
          trimStart: 0,
          trimEnd: 1,
          createdAt: now,
        },
        {
          id: uuid(),
          name: 'Open Verse Vocal',
          kind: 'vocal',
          authorId: user.id,
          authorUsername: user.username,
          peaks: [],
          durationSec: 0,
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
    upsertProject(remixProj);
    setActiveProjectId(remixProj.id);
    setMainTab('studio');
    toast(`Loaded "${song.title}" into new Studio session!`, 'pink');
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
      id: uuid(), userId: target.id, username: target.username,
      displayName: target.displayName, role, status: 'pending' as const,
      invitedBy: user.id, createdAt: new Date().toISOString(),
    };
    setData((d) => ({
      ...d,
      projects: d.projects.map((p) => (p.id === projectId ? { ...p, collaborators: [...p.collaborators, collab] } : p)),
      notifications: [
        { id: uuid(), userId: target.id, actorUsername: user.username, kind: 'collab_invite', message: `@${user.username} invited you as ${role} on "${proj.title}".`, refId: projectId, isRead: false, createdAt: new Date().toISOString() },
        ...d.notifications,
      ],
    }));
    void cloudApi.inviteCollaborator(collab, projectId, proj.title, user.username);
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
    void cloudApi.respondInvite(projectId, user.id, status);
    toast(`Collaboration invite ${status}`, status === 'accepted' ? 'green' : 'pink');
  };

  const addProjectComment = (projectId: string, input: Omit<ProjectComment, 'id' | 'createdAt'>) => {
    const comment: ProjectComment = { ...input, id: uuid(), createdAt: new Date().toISOString() };
    setData((d) => ({
      ...d,
      projects: d.projects.map((p) => (p.id === projectId ? { ...p, comments: [comment, ...p.comments] } : p)),
    }));
    void cloudApi.addProjectComment(projectId, comment);
  };

  const addProjectVersion = (projectId: string, input: Omit<ProjectVersion, 'id' | 'createdAt'>) => {
    if (!user) return;
    const version: ProjectVersion = { ...input, id: uuid(), createdAt: new Date().toISOString() };
    setData((d) => ({
      ...d,
      projects: d.projects.map((p) => (p.id === projectId ? { ...p, versions: [version, ...p.versions] } : p)),
    }));
    void cloudApi.addProjectVersion(projectId, user.id, version);
  };

  // ---------- SONGS & PLAYLISTS ----------
  const publishSong = (input: Omit<Song, 'id' | 'playsCount' | 'likes' | 'reposts' | 'comments' | 'createdAt'>): Song => {
    const song: Song = { ...input, id: uuid(), playsCount: 0, likes: [], reposts: [], comments: [], createdAt: new Date().toISOString() };
    setData((d) => ({ ...d, songs: [song, ...d.songs] }));
    void cloudApi.publishSong(song);
    toast(`Published "${song.title}"!`, 'green');
    return song;
  };

  const toggleSongLike = (songId: string) => {
    if (!user) return;
    const target = data.songs.find((s) => s.id === songId);
    const liked = Boolean(target?.likes.includes(user.id));
    setData((d) => ({
      ...d,
      songs: d.songs.map((s) => {
        if (s.id !== songId) return s;
        return { ...s, likes: liked ? s.likes.filter((x) => x !== user.id) : [...s.likes, user.id] };
      }),
    }));
    void cloudApi.setSongLike(songId, user.id, !liked);
  };

  const toggleSongRepost = (songId: string) => {
    if (!user) return;
    const target = data.songs.find((s) => s.id === songId);
    const rep = Boolean(target?.reposts.includes(user.id));
    setData((d) => ({
      ...d,
      songs: d.songs.map((s) => {
        if (s.id !== songId) return s;
        return { ...s, reposts: rep ? s.reposts.filter((x) => x !== user.id) : [...s.reposts, user.id] };
      }),
    }));
    void cloudApi.setSongRepost(songId, user.id, !rep);
  };

  const addSongComment = (songId: string, body: string) => {
    if (!user || !body.trim()) return;
    const cid = uuid();
    const clean = body.trim();
    setData((d) => ({
      ...d,
      songs: d.songs.map((s) =>
        s.id === songId
          ? { ...s, comments: [...s.comments, { id: cid, authorId: user.id, authorUsername: user.username, body: clean, createdAt: new Date().toISOString() }] }
          : s
      ),
    }));
    void cloudApi.addSongComment(songId, cid, user.id, clean);
  };

  const createPlaylist = (title: string): Playlist => {
    const pl: Playlist = { id: uuid(), ownerId: user!.id, title: title.trim() || 'Untitled Playlist', songIds: [], isPublic: true, createdAt: new Date().toISOString() };
    setData((d) => ({ ...d, playlists: [pl, ...d.playlists] }));
    void cloudApi.createPlaylist(pl);
    toast(`Created playlist "${pl.title}"`, 'green');
    return pl;
  };

  const toggleSongInPlaylist = (playlistId: string, songId: string) => {
    const pl = data.playlists.find((x) => x.id === playlistId);
    const has = Boolean(pl?.songIds.includes(songId));
    setData((d) => ({
      ...d,
      playlists: d.playlists.map((item) => {
        if (item.id !== playlistId) return item;
        return { ...item, songIds: has ? item.songIds.filter((x) => x !== songId) : [...item.songIds, songId] };
      }),
    }));
    void cloudApi.setPlaylistItem(playlistId, songId, !has);
  };

  // ---------- SOCIAL POSTS & 24H STORIES ----------
  const createPost = (input: Omit<SocialPost, 'id' | 'viewsCount' | 'likes' | 'reposts' | 'savedBy' | 'comments' | 'createdAt'>): SocialPost => {
    const post: SocialPost = {
      ...input, id: uuid(), viewsCount: 0, likes: [], reposts: [], savedBy: [], comments: [],
      createdAt: new Date().toISOString(),
    };
    setData((d) => ({ ...d, posts: [post, ...d.posts] }));
    void cloudApi.createPost(post);
    toast('Post published!', 'pink');
    return post;
  };

  const togglePostLike = (postId: string) => {
    if (!user) return;
    const target = data.posts.find((p) => p.id === postId);
    const liked = Boolean(target?.likes.includes(user.id));
    setData((d) => ({
      ...d,
      posts: d.posts.map((p) => {
        if (p.id !== postId) return p;
        return { ...p, likes: liked ? p.likes.filter((x) => x !== user.id) : [...p.likes, user.id] };
      }),
    }));
    void cloudApi.setPostLike(postId, user.id, !liked);
  };

  const togglePostRepost = (postId: string) => {
    if (!user) return;
    const target = data.posts.find((p) => p.id === postId);
    const has = Boolean(target?.reposts.includes(user.id));
    setData((d) => ({
      ...d,
      posts: d.posts.map((p) => {
        if (p.id !== postId) return p;
        return { ...p, reposts: has ? p.reposts.filter((x) => x !== user.id) : [...p.reposts, user.id] };
      }),
    }));
    void cloudApi.setPostRepost(postId, user.id, !has);
  };

  const togglePostSave = (postId: string) => {
    if (!user) return;
    const target = data.posts.find((p) => p.id === postId);
    const has = Boolean(target?.savedBy.includes(user.id));
    setData((d) => ({
      ...d,
      posts: d.posts.map((p) => {
        if (p.id !== postId) return p;
        return { ...p, savedBy: has ? p.savedBy.filter((x) => x !== user.id) : [...p.savedBy, user.id] };
      }),
    }));
    void cloudApi.setPostSave(postId, user.id, !has);
  };

  const togglePostPin = (postId: string) => {
    const target = data.posts.find((p) => p.id === postId);
    const nextPin = !target?.isPinned;
    setData((d) => ({
      ...d,
      posts: d.posts.map((p) => (p.id === postId ? { ...p, isPinned: nextPin } : p)),
    }));
    void cloudApi.setPostPin(postId, nextPin);
  };

  const addPostComment = (postId: string, body: string) => {
    if (!user || !body.trim()) return;
    const cid = uuid();
    const clean = body.trim();
    setData((d) => ({
      ...d,
      posts: d.posts.map((p) =>
        p.id === postId
          ? { ...p, comments: [...p.comments, { id: cid, authorId: user.id, authorUsername: user.username, body: clean, createdAt: new Date().toISOString() }] }
          : p
      ),
    }));
    void cloudApi.addPostComment(postId, cid, user.id, clean);
  };

  const createStory = (input: Omit<Story, 'id' | 'createdAt' | 'expiresAt'>) => {
    const now = new Date();
    const exp = new Date(now.getTime() + 24 * 3600 * 1000);
    const story: Story = { ...input, id: uuid(), createdAt: now.toISOString(), expiresAt: exp.toISOString() };
    setData((d) => ({ ...d, stories: [story, ...d.stories] }));
    void cloudApi.createStory(story);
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
      id: uuid(), isGroup, title: title?.trim() || undefined,
      memberIds, isRequestFor, readBy: { [user.id]: new Date().toISOString() },
      createdAt: new Date().toISOString(),
    };
    setData((d) => ({ ...d, conversations: [convo, ...d.conversations] }));
    void cloudApi.createConversation(convo, user.id);
    return convo;
  };

  const sendMessage = (convoId: string, body: string, attachment?: Partial<Pick<Message, 'attachmentType' | 'attachmentUrl' | 'attachmentRefId' | 'attachmentLabel'>>) => {
    if (!user || (!body.trim() && !attachment?.attachmentType)) return;
    const msg: Message = {
      id: uuid(), conversationId: convoId, senderId: user.id, senderUsername: user.username,
      body: body.trim(), ...attachment, createdAt: new Date().toISOString(),
    };
    const convo = data.conversations.find((c) => c.id === convoId);
    const recipientIds = (convo?.memberIds ?? []).filter((id) => id !== user.id);
    setData((d) => {
      const newNotifs = recipientIds.map((id) => ({
        id: uuid(), userId: id, actorUsername: user.username, kind: 'message' as const,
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
    void cloudApi.sendMessage(msg, recipientIds);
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
    void cloudApi.markConvoRead(convoId, user.id);
  };

  const markNotificationsRead = () => {
    if (!user) return;
    setData((d) => ({
      ...d,
      notifications: d.notifications.map((n) => (n.userId === user.id ? { ...n, isRead: true } : n)),
    }));
    void cloudApi.markNotificationsRead(user.id);
  };

  // ---------- MARKETPLACE, MODERATION, PRESETS & PLANS ----------
  const createBeatListing = (beat: Omit<BeatListing, 'id' | 'createdAt'>) => {
    const item: BeatListing = { ...beat, id: uuid(), createdAt: new Date().toISOString() };
    setData((d) => ({ ...d, beatListings: [item, ...d.beatListings] }));
    void cloudApi.createBeatListing(item);
    toast(`Listed beat "${beat.title}" on marketplace`, 'green');
  };

  const submitReport = (targetType: ContentReport['targetType'], targetId: string, reason: string) => {
    if (!user || !reason.trim()) return;
    const report: ContentReport = { id: uuid(), reporterId: user.id, targetType, targetId, reason: reason.trim(), status: 'open', createdAt: new Date().toISOString() };
    setData((d) => ({ ...d, reports: [report, ...d.reports] }));
    void cloudApi.submitReport(report);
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
    void cloudApi.updateProfile(user.id, { planTier: tier });
    toast(`Plan switched to ${tier.toUpperCase()}`, 'green');
  };

  return (
    <AppContext.Provider
      value={{
        mode, realtimeConnected, syncingCloud, user, data,
        allPresets: [...data.customPresets, ...BUILTIN_VOCAL_PRESETS],
        mainTab, setMainTab, exploreTab, setExploreTab,
        exploreQuery, setExploreQuery, openHashtag, openProfile,
        activeProjectId, setActiveProjectId,
        viewingProfileId, setViewingProfileId,
        player, playSong, togglePlayer, seekPlayer, stopPlayer,
        toast, toasts,
        signUp, signIn, signInOAuth, resetPassword, signOut, deleteAccount,
        updateProfile, toggleFollow, toggleBlock,
        upsertProject, deleteProject, removeTrackFromProject, duplicateProject, loadSoundInStudio,
        inviteCollaborator, respondInvite, addProjectComment, addProjectVersion,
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
