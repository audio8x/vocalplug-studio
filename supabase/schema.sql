-- ============================================================================
-- VocalPlug Studio — Production PostgreSQL Schema (Supabase)
-- Covers: Auth/Profiles, Studio Projects & Collab, Music Explore & Player,
--         Social Feed & 24h Stories, Vertical Videos, Messaging, Analytics,
--         Monetization, Moderation, Copyright Reporting, Privacy & RLS.
-- ============================================================================

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------------
-- 1. PROFILES & ACCOUNTS
-- ---------------------------------------------------------------------------
create type public.account_type as enum ('artist', 'producer', 'listener');
create type public.collab_role as enum ('owner', 'editor', 'vocalist', 'viewer');
create type public.invite_status as enum ('pending', 'accepted', 'declined');
create type public.report_target as enum ('user', 'song', 'post', 'message', 'project', 'copyright');

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9_]{3,24}$'),
  display_name text not null check (char_length(display_name) between 1 and 50),
  account_type public.account_type not null default 'artist',
  bio text not null default '' check (char_length(bio) <= 400),
  avatar_url text,
  banner_url text,
  social_links jsonb not null default '{}'::jsonb,
  is_private boolean not null default false,
  plan_tier text not null default 'free' check (plan_tier in ('free', 'underground', 'pro')),
  stripe_customer_id text,
  featured_song_id uuid,
  profile_views integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_profiles_username on public.profiles (username);

-- Auto-create profile row on Supabase Auth signup
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  base_uname text;
  final_uname text;
  suffix integer := 0;
begin
  base_uname := lower(regexp_replace(
    coalesce(new.raw_user_meta_data->>'username', split_part(new.email, '@', 1), 'artist'),
    '[^a-z0-9_]', '', 'g'
  ));
  if char_length(base_uname) < 3 then base_uname := 'artist_' || substr(new.id::text, 1, 5); end if;
  base_uname := substr(base_uname, 1, 20);
  final_uname := base_uname;
  while exists (select 1 from public.profiles where username = final_uname) loop
    suffix := suffix + 1;
    final_uname := substr(base_uname, 1, 18) || suffix::text;
  end loop;

  insert into public.profiles (id, username, display_name, account_type)
  values (
    new.id,
    final_uname,
    coalesce(new.raw_user_meta_data->>'display_name', new.raw_user_meta_data->>'full_name', final_uname),
    coalesce((new.raw_user_meta_data->>'account_type')::public.account_type, 'artist')
  );
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- 2. FOLLOWS & BLOCKS
-- ---------------------------------------------------------------------------
create table public.follows (
  follower_id uuid not null references public.profiles(id) on delete cascade,
  following_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, following_id),
  check (follower_id <> following_id)
);

create table public.blocks (
  blocker_id uuid not null references public.profiles(id) on delete cascade,
  blocked_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);

-- ---------------------------------------------------------------------------
-- 3. RECORDING STUDIO PROJECTS, TRACKS, COLLABORATION & VERSION HISTORY
-- ---------------------------------------------------------------------------
create table public.projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 80),
  bpm integer not null default 140 check (bpm between 50 and 240),
  musical_key text not null default 'F',
  musical_scale text not null default 'minor' check (musical_scale in ('major', 'minor')),
  autotune_enabled boolean not null default true,
  autotune_strength integer not null default 85 check (autotune_strength between 0 and 100),
  autotune_retune_ms integer not null default 12 check (autotune_retune_ms between 0 and 120),
  active_preset text not null default 'Underground Rap',
  headphone_mode boolean not null default true,
  is_public boolean not null default false,
  is_open_verse boolean not null default false,
  open_verse_prompt text,
  beat_volume real not null default 0.78,
  vocal_volume real not null default 0.92,
  dsp_settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.project_tracks (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  name text not null,
  kind text not null check (kind in ('beat', 'vocal', 'double', 'adlib', 'hook', 'verse')),
  audio_url text not null default '',
  duration_sec real not null default 0,
  volume real not null default 0.9,
  pan real not null default 0,
  muted boolean not null default false,
  solo boolean not null default false,
  trim_start real not null default 0,
  trim_end real not null default 1,
  peaks jsonb not null default '[]'::jsonb,
  armed boolean not null default false,
  preset_id text,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create table public.project_collaborators (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  invited_by uuid not null references public.profiles(id) on delete cascade,
  role public.collab_role not null default 'vocalist',
  status public.invite_status not null default 'pending',
  created_at timestamptz not null default now(),
  unique (project_id, user_id)
);

create table public.project_versions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  version_label text not null,
  snapshot jsonb not null,
  created_at timestamptz not null default now()
);

create table public.project_comments (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  track_id uuid references public.project_tracks(id) on delete set null,
  author_id uuid not null references public.profiles(id) on delete cascade,
  timestamp_sec real,
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 4. PUBLISHED MUSIC, PLAYLISTS & ENGAGEMENT
-- ---------------------------------------------------------------------------
create table public.songs (
  id uuid primary key default gen_random_uuid(),
  artist_id uuid not null references public.profiles(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  title text not null check (char_length(title) between 1 and 100),
  genre text not null default 'Underground',
  bpm integer,
  musical_key text,
  audio_url text not null,
  cover_url text,
  duration_sec real not null default 0,
  credits jsonb not null default '[]'::jsonb,
  allow_sound_reuse boolean not null default true,
  is_open_verse boolean not null default false,
  is_promoted boolean not null default false,
  is_exclusive boolean not null default false,
  plays_count integer not null default 0,
  created_at timestamptz not null default now()
);

create index idx_songs_created on public.songs (created_at desc);
create index idx_songs_plays on public.songs (plays_count desc);
create index idx_songs_genre on public.songs (genre);

create table public.song_likes (
  song_id uuid not null references public.songs(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (song_id, user_id)
);

create table public.song_reposts (
  song_id uuid not null references public.songs(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (song_id, user_id)
);

create table public.song_comments (
  id uuid primary key default gen_random_uuid(),
  song_id uuid not null references public.songs(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now()
);

create table public.playlists (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  is_public boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.playlist_items (
  playlist_id uuid not null references public.playlists(id) on delete cascade,
  song_id uuid not null references public.songs(id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (playlist_id, song_id)
);

-- ---------------------------------------------------------------------------
-- 5. SOCIAL FEED, 24H STORIES & VERTICAL VIDEOS
-- ---------------------------------------------------------------------------
create table public.social_posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null default 'photo' check (kind in ('photo', 'carousel', 'video', 'freestyle', 'bts', 'promo')),
  caption text not null default '' check (char_length(caption) <= 1500),
  media_urls jsonb not null default '[]'::jsonb,
  hashtags text[] not null default '{}',
  mentions text[] not null default '{}',
  attached_song_id uuid references public.songs(id) on delete set null,
  is_pinned boolean not null default false,
  is_promoted boolean not null default false,
  views_count integer not null default 0,
  created_at timestamptz not null default now()
);

create index idx_posts_created on public.social_posts (created_at desc);
create index idx_posts_hashtags on public.social_posts using gin (hashtags);

create table public.post_likes (
  post_id uuid not null references public.social_posts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

create table public.post_reposts (
  post_id uuid not null references public.social_posts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

create table public.saved_posts (
  post_id uuid not null references public.social_posts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

create table public.post_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.social_posts(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now()
);

create table public.stories (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles(id) on delete cascade,
  media_url text not null,
  media_type text not null default 'image' check (media_type in ('image', 'video')),
  caption text,
  attached_song_id uuid references public.songs(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours')
);

create index idx_stories_expires on public.stories (expires_at);

-- ---------------------------------------------------------------------------
-- 6. DIRECT MESSAGING & NOTIFICATIONS
-- ---------------------------------------------------------------------------
create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  is_group boolean not null default false,
  title text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.conversation_members (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  is_request boolean not null default false,
  last_read_at timestamptz,
  primary key (conversation_id, user_id)
);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  body text not null default '',
  attachment_type text check (attachment_type in ('photo', 'video', 'song', 'project', 'collab_invite')),
  attachment_url text,
  attachment_ref_id uuid,
  attachment_label text,
  created_at timestamptz not null default now()
);

create index idx_messages_convo on public.messages (conversation_id, created_at);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  kind text not null,
  message text not null,
  ref_id uuid,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 7. MONETIZATION, MARKETPLACE & MODERATION
-- ---------------------------------------------------------------------------
create table public.beat_listings (
  id uuid primary key default gen_random_uuid(),
  producer_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  genre text not null default 'Trap',
  bpm integer not null default 140,
  musical_key text not null default 'F minor',
  preview_url text not null default '',
  price_cents integer not null check (price_cents >= 0),
  license_type text not null default 'lease' check (license_type in ('free', 'lease', 'exclusive')),
  created_at timestamptz not null default now()
);

create table public.tips (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.profiles(id) on delete cascade,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  amount_cents integer not null check (amount_cents >= 100),
  stripe_payment_intent_id text,
  status text not null default 'pending' check (status in ('pending', 'succeeded', 'failed')),
  created_at timestamptz not null default now()
);

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  target_type public.report_target not null,
  target_id uuid not null,
  reason text not null check (char_length(reason) between 3 and 800),
  status text not null default 'open' check (status in ('open', 'reviewing', 'resolved', 'dismissed')),
  created_at timestamptz not null default now()
);

create table public.analytics_events (
  id bigint generated always as identity primary key,
  user_id uuid references public.profiles(id) on delete set null,
  owner_id uuid references public.profiles(id) on delete cascade,
  event_type text not null check (event_type in ('stream', 'profile_view', 'video_view', 'like', 'comment', 'share')),
  ref_id uuid,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 8. SECURE RPCs & RLS HELPER FUNCTIONS (PREVENT INFINITE RECURSION)
-- ---------------------------------------------------------------------------
create or replace function public.is_project_owner(p_id uuid)
returns boolean language sql security definer stable set search_path = public as $$
  select exists (select 1 from public.projects where id = p_id and owner_id = auth.uid());
$$;

create or replace function public.is_project_collaborator(p_id uuid)
returns boolean language sql security definer stable set search_path = public as $$
  select exists (select 1 from public.project_collaborators where project_id = p_id and user_id = auth.uid());
$$;

create or replace function public.is_project_editor(p_id uuid)
returns boolean language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from public.project_collaborators
    where project_id = p_id and user_id = auth.uid() and status = 'accepted' and role in ('editor', 'owner', 'vocalist')
  );
$$;

create or replace function public.is_conversation_member(c_id uuid)
returns boolean language sql security definer stable set search_path = public as $$
  select exists (select 1 from public.conversation_members where conversation_id = c_id and user_id = auth.uid());
$$;

create or replace function public.increment_song_play(target_song uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_artist uuid;
begin
  update public.songs set plays_count = plays_count + 1 where id = target_song returning artist_id into v_artist;
  if v_artist is not null then
    insert into public.analytics_events (user_id, owner_id, event_type, ref_id) values (auth.uid(), v_artist, 'stream', target_song);
  end if;
end;
$$;

create or replace function public.increment_profile_view(target_profile uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or auth.uid() = target_profile then return; end if;
  update public.profiles set profile_views = profile_views + 1 where id = target_profile;
  insert into public.analytics_events (user_id, owner_id, event_type, ref_id)
  values (auth.uid(), target_profile, 'profile_view', target_profile);
end;
$$;

create or replace function public.delete_my_account()
returns void language plpgsql security definer set search_path = public, auth as $$
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  delete from auth.users where id = auth.uid();
end;
$$;

-- ---------------------------------------------------------------------------
-- 9. ROW-LEVEL SECURITY (RLS) POLICIES
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.follows enable row level security;
alter table public.blocks enable row level security;
alter table public.projects enable row level security;
alter table public.project_tracks enable row level security;
alter table public.project_collaborators enable row level security;
alter table public.project_versions enable row level security;
alter table public.project_comments enable row level security;
alter table public.songs enable row level security;
alter table public.song_likes enable row level security;
alter table public.song_reposts enable row level security;
alter table public.song_comments enable row level security;
alter table public.playlists enable row level security;
alter table public.playlist_items enable row level security;
alter table public.social_posts enable row level security;
alter table public.post_likes enable row level security;
alter table public.post_reposts enable row level security;
alter table public.saved_posts enable row level security;
alter table public.post_comments enable row level security;
alter table public.stories enable row level security;
alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages enable row level security;
alter table public.notifications enable row level security;
alter table public.beat_listings enable row level security;
alter table public.tips enable row level security;
alter table public.reports enable row level security;
alter table public.analytics_events enable row level security;

-- Profiles: public profiles readable; owners edit their own
create policy "profiles_read" on public.profiles for select using (
  not is_private or auth.uid() = id or exists (
    select 1 from public.follows where follower_id = auth.uid() and following_id = id
  )
);
create policy "profiles_update_own" on public.profiles for update using (auth.uid() = id);

-- Follows & Blocks
create policy "follows_read" on public.follows for select using (true);
create policy "follows_write" on public.follows for insert with check (auth.uid() = follower_id);
create policy "follows_delete" on public.follows for delete using (auth.uid() = follower_id);
create policy "blocks_own" on public.blocks for all using (auth.uid() = blocker_id) with check (auth.uid() = blocker_id);

-- Projects: owner, collaborators, or public/open-verse
create policy "projects_read" on public.projects for select using (
  is_public or is_open_verse or owner_id = auth.uid() or public.is_project_collaborator(id)
);
create policy "projects_insert" on public.projects for insert with check (auth.uid() = owner_id);
create policy "projects_update" on public.projects for update using (
  owner_id = auth.uid() or public.is_project_editor(id)
);
create policy "projects_delete" on public.projects for delete using (owner_id = auth.uid());

-- Project tracks, collaborators, versions, comments
create policy "tracks_read" on public.project_tracks for select using (
  exists (
    select 1 from public.projects p
    where p.id = project_id and (p.is_public or p.is_open_verse or p.owner_id = auth.uid() or public.is_project_collaborator(p.id))
  )
);
create policy "tracks_write" on public.project_tracks for insert with check (
  auth.uid() = author_id and (public.is_project_owner(project_id) or public.is_project_editor(project_id))
);
create policy "tracks_update" on public.project_tracks for update using (
  auth.uid() = author_id or public.is_project_owner(project_id)
);
create policy "tracks_delete" on public.project_tracks for delete using (
  auth.uid() = author_id or public.is_project_owner(project_id)
);

create policy "collabs_read" on public.project_collaborators for select using (
  user_id = auth.uid() or invited_by = auth.uid() or public.is_project_owner(project_id) or public.is_project_collaborator(project_id)
);
create policy "collabs_invite" on public.project_collaborators for insert with check (
  invited_by = auth.uid() and public.is_project_owner(project_id)
);
create policy "collabs_respond" on public.project_collaborators for update using (
  user_id = auth.uid() or invited_by = auth.uid() or public.is_project_owner(project_id)
);
create policy "collabs_delete" on public.project_collaborators for delete using (
  user_id = auth.uid() or public.is_project_owner(project_id)
);

create policy "versions_read" on public.project_versions for select using (
  exists (
    select 1 from public.projects p
    where p.id = project_id and (p.owner_id = auth.uid() or p.is_public or public.is_project_collaborator(p.id))
  )
);
create policy "versions_insert" on public.project_versions for insert with check (
  auth.uid() = author_id and (public.is_project_owner(project_id) or public.is_project_editor(project_id))
);

create policy "proj_comments_read" on public.project_comments for select using (true);
create policy "proj_comments_insert" on public.project_comments for insert with check (auth.uid() = author_id);
create policy "proj_comments_delete_own" on public.project_comments for delete using (auth.uid() = author_id);

-- Songs & Engagement
create policy "songs_read" on public.songs for select using (true);
create policy "songs_insert" on public.songs for insert with check (auth.uid() = artist_id);
create policy "songs_update_own" on public.songs for update using (auth.uid() = artist_id);
create policy "songs_delete_own" on public.songs for delete using (auth.uid() = artist_id);

create policy "song_likes_read" on public.song_likes for select using (true);
create policy "song_likes_insert" on public.song_likes for insert with check (auth.uid() = user_id);
create policy "song_likes_delete" on public.song_likes for delete using (auth.uid() = user_id);

create policy "song_reposts_read" on public.song_reposts for select using (true);
create policy "song_reposts_insert" on public.song_reposts for insert with check (auth.uid() = user_id);
create policy "song_reposts_delete" on public.song_reposts for delete using (auth.uid() = user_id);

create policy "song_comments_read" on public.song_comments for select using (true);
create policy "song_comments_insert" on public.song_comments for insert with check (auth.uid() = author_id);
create policy "song_comments_delete_own" on public.song_comments for delete using (auth.uid() = author_id);

create policy "playlists_read" on public.playlists for select using (is_public or owner_id = auth.uid());
create policy "playlists_own" on public.playlists for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy "playlist_items_read" on public.playlist_items for select using (
  exists (select 1 from public.playlists p where p.id = playlist_id and (p.is_public or p.owner_id = auth.uid()))
);
create policy "playlist_items_insert" on public.playlist_items for insert with check (
  exists (select 1 from public.playlists p where p.id = playlist_id and p.owner_id = auth.uid())
);
create policy "playlist_items_delete" on public.playlist_items for delete using (
  exists (select 1 from public.playlists p where p.id = playlist_id and p.owner_id = auth.uid())
);

-- Social Posts & Active 24h Stories
create policy "posts_read" on public.social_posts for select using (true);
create policy "posts_insert" on public.social_posts for insert with check (auth.uid() = author_id);
create policy "posts_update_own" on public.social_posts for update using (auth.uid() = author_id);
create policy "posts_delete_own" on public.social_posts for delete using (auth.uid() = author_id);

create policy "post_likes_read" on public.post_likes for select using (true);
create policy "post_likes_insert" on public.post_likes for insert with check (auth.uid() = user_id);
create policy "post_likes_delete" on public.post_likes for delete using (auth.uid() = user_id);

create policy "post_reposts_read" on public.post_reposts for select using (true);
create policy "post_reposts_insert" on public.post_reposts for insert with check (auth.uid() = user_id);
create policy "post_reposts_delete" on public.post_reposts for delete using (auth.uid() = user_id);

create policy "saved_posts_own" on public.saved_posts for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "post_comments_read" on public.post_comments for select using (true);
create policy "post_comments_insert" on public.post_comments for insert with check (auth.uid() = author_id);
create policy "post_comments_delete_own" on public.post_comments for delete using (auth.uid() = author_id);

create policy "stories_active_read" on public.stories for select using (expires_at > now());
create policy "stories_insert" on public.stories for insert with check (auth.uid() = author_id);
create policy "stories_delete_own" on public.stories for delete using (auth.uid() = author_id);

-- Messaging (members only, recursion-safe)
create policy "convos_read" on public.conversations for select using (
  created_by = auth.uid() or public.is_conversation_member(id)
);
create policy "convos_create" on public.conversations for insert with check (auth.uid() = created_by);
create policy "convo_members_read" on public.conversation_members for select using (
  user_id = auth.uid() or public.is_conversation_member(conversation_id)
);
create policy "convo_members_insert" on public.conversation_members for insert with check (auth.uid() is not null);
create policy "convo_members_update_own" on public.conversation_members for update using (user_id = auth.uid());

create policy "messages_read" on public.messages for select using (public.is_conversation_member(conversation_id));
create policy "messages_send" on public.messages for insert with check (
  auth.uid() = sender_id and public.is_conversation_member(conversation_id)
);

-- Notifications, Marketplace, Tips, Reports, Analytics
create policy "notifications_read_own" on public.notifications for select using (user_id = auth.uid());
create policy "notifications_insert_actor" on public.notifications for insert with check (auth.uid() = actor_id or auth.uid() = user_id);
create policy "notifications_update_own" on public.notifications for update using (user_id = auth.uid());
create policy "notifications_delete_own" on public.notifications for delete using (user_id = auth.uid());

create policy "beats_read" on public.beat_listings for select using (true);
create policy "beats_own" on public.beat_listings for all using (auth.uid() = producer_id) with check (auth.uid() = producer_id);
create policy "tips_read_involved" on public.tips for select using (auth.uid() = sender_id or auth.uid() = recipient_id);
create policy "tips_insert" on public.tips for insert with check (auth.uid() = sender_id);
create policy "reports_insert" on public.reports for insert with check (auth.uid() = reporter_id);
create policy "reports_read_own" on public.reports for select using (auth.uid() = reporter_id);
create policy "analytics_owner_read" on public.analytics_events for select using (auth.uid() = owner_id);
create policy "analytics_insert_auth" on public.analytics_events for insert with check (auth.uid() is not null);

-- ---------------------------------------------------------------------------
-- 10. REALTIME PUBLICATIONS & STORAGE BUCKETS + STORAGE RLS POLICIES
-- ---------------------------------------------------------------------------
alter publication supabase_realtime add table
  public.messages,
  public.notifications,
  public.project_tracks,
  public.project_comments,
  public.project_collaborators,
  public.project_versions,
  public.social_posts,
  public.post_likes,
  public.post_comments,
  public.songs,
  public.song_likes,
  public.song_comments,
  public.stories,
  public.follows;

insert into storage.buckets (id, name, public) values
  ('avatars', 'avatars', true),
  ('banners', 'banners', true),
  ('songs', 'songs', true),
  ('media', 'media', true),
  ('stories', 'stories', true),
  ('beats', 'beats', true),
  ('vocals', 'vocals', true)
on conflict (id) do nothing;

-- Public read for media buckets; authenticated users write/delete in their own <uid>/ prefix
create policy "vp_storage_public_read" on storage.objects for select using (
  bucket_id in ('avatars', 'banners', 'songs', 'media', 'stories', 'beats', 'vocals')
);
create policy "vp_storage_auth_insert" on storage.objects for insert with check (
  bucket_id in ('avatars', 'banners', 'songs', 'media', 'stories', 'beats', 'vocals')
  and auth.uid() is not null
  and (storage.foldername(name))[1] = auth.uid()::text
);
create policy "vp_storage_auth_update" on storage.objects for update using (
  auth.uid() is not null
  and (storage.foldername(name))[1] = auth.uid()::text
);
create policy "vp_storage_auth_delete" on storage.objects for delete using (
  auth.uid() is not null
  and (storage.foldername(name))[1] = auth.uid()::text
);
