import React, { useEffect, useState } from 'react';
import {
  Heart, ListPlus, Mic, Music2, Play, Plus, Repeat2, Search, Share2, Upload,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { MUSIC_GENRES } from '../lib/audioPresets';
import { getBlob, putBlob, uid } from '../lib/localDb';
import { validateAudioFile } from '../lib/supabase';

export const ExploreView: React.FC = () => {
  const {
    user, data, exploreTab, setExploreTab, setMainTab,
    playSong, publishSong, toggleSongLike, toggleSongRepost,
    createPlaylist, toggleSongInPlaylist, toggleFollow,
    togglePostLike, toast, setViewingProfileId,
  } = useApp();

  const [query, setQuery] = useState('');
  const [genre, setGenre] = useState('All');
  const [musicSection, setMusicSection] = useState<'all' | 'trending' | 'open-verse' | 'playlists'>('all');
  const [socialFeed, setSocialFeed] = useState<'foryou' | 'following' | 'photos'>('foryou');
  const [showUpload, setShowUpload] = useState(false);
  const [songTitle, setSongTitle] = useState('');
  const [songGenre, setSongGenre] = useState('Trap');
  const [songFile, setSongFile] = useState<File | null>(null);
  const [isOpenVerse, setIsOpenVerse] = useState(false);
  const [playlistTitle, setPlaylistTitle] = useState('');
  const [mediaUrls, setMediaUrls] = useState<Record<string, string>>({});

  useEffect(() => {
    let alive = true;
    data.posts.forEach((p) =>
      p.mediaItems.forEach(async (m) => {
        if (!m.mediaKey || mediaUrls[m.mediaKey]) return;
        const b = await getBlob(m.mediaKey);
        if (b && alive) setMediaUrls((prev) => ({ ...prev, [m.mediaKey!]: URL.createObjectURL(b) }));
      })
    );
    return () => { alive = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.posts.length]);

  const handleUploadSong = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !songFile) return;
    const err = validateAudioFile(songFile);
    if (err) { toast(err, 'pink'); return; }
    const key = uid('song_audio');
    await putBlob(key, songFile);
    publishSong({
      artistId: user.id, artistName: user.displayName, artistUsername: user.username,
      title: songTitle.trim() || songFile.name.replace(/\.[^.]+$/, ''),
      genre: songGenre, audioKey: key, durationSec: 0,
      credits: [`@${user.username}`], allowSoundReuse: true,
      isOpenVerse, isPromoted: false, isExclusive: false,
    });
    setSongTitle('');
    setSongFile(null);
    setIsOpenVerse(false);
    setShowUpload(false);
  };

  const q = query.trim().toLowerCase();
  const filteredSongs = data.songs
    .filter((s) => (genre === 'All' || s.genre === genre))
    .filter((s) => (!isOpenVerse || true) && (musicSection !== 'open-verse' || s.isOpenVerse))
    .filter((s) => !q || s.title.toLowerCase().includes(q) || s.artistUsername.toLowerCase().includes(q) || s.genre.toLowerCase().includes(q))
    .sort((a, b) => (musicSection === 'trending' ? b.playsCount - a.playsCount : b.createdAt.localeCompare(a.createdAt)));

  const producers = data.profiles.filter((p) => p.accountType === 'producer');
  const myPlaylists = data.playlists.filter((pl) => pl.ownerId === user?.id);

  // Social vertical feed / photos
  const followingIds = new Set(data.follows.filter(([f]) => f === user?.id).map(([, t]) => t));
  const socialPosts = data.posts
    .filter((p) => socialFeed !== 'following' || followingIds.has(p.authorId) || p.authorId === user?.id)
    .filter((p) => !q || p.caption.toLowerCase().includes(q) || p.authorUsername.toLowerCase().includes(q) || p.hashtags.some((h) => h.includes(q)));
  const videoPosts = socialPosts.filter((p) => p.mediaItems.some((m) => m.type === 'video'));
  const photoPosts = socialPosts.filter((p) => p.mediaItems.some((m) => m.type === 'image'));

  // Trending hashtags from real posts
  const tagCounts: Record<string, number> = {};
  data.posts.forEach((p) => p.hashtags.forEach((h) => { tagCounts[h] = (tagCounts[h] || 0) + 1; }));
  const trendingTags = Object.entries(tagCounts).sort((a, b) => b[1] - a[1]).slice(0, 8);

  return (
    <div>
      <div className="vp-page-head">
        <div>
          <h1>Explore <span className={exploreTab === 'music' ? 'green' : 'pink'}>{exploreTab === 'music' ? 'Music' : 'Social'}</span></h1>
          <p>Discover underground tracks, open-verse challenges, vertical freestyles, and original sounds.</p>
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <div className="vp-tabs" role="tablist">
            <button type="button" className={`vp-tab ${exploreTab === 'music' ? 'active-green' : ''}`} onClick={() => setExploreTab('music')}>
              Music
            </button>
            <button type="button" className={`vp-tab ${exploreTab === 'social' ? 'active-pink' : ''}`} onClick={() => setExploreTab('social')}>
              Social
            </button>
          </div>
          {exploreTab === 'music' && (
            <button type="button" className="vp-btn vp-btn-green vp-btn-sm" onClick={() => setShowUpload((v) => !v)}>
              <Upload size={14} /> Upload Track
            </button>
          )}
        </div>
      </div>

      {/* SEARCH BAR */}
      <div style={{ position: 'relative', marginBottom: 14, maxWidth: 460 }}>
        <Search size={16} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--dim)' }} />
        <input className="vp-input" style={{ paddingLeft: 36 }} placeholder={exploreTab === 'music' ? 'Search songs, artists, or genres…' : 'Search people, posts, or #hashtags…'} value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>

      {exploreTab === 'music' ? (
        <>
          {showUpload && (
            <form onSubmit={handleUploadSong} className="vp-card" style={{ marginBottom: 16, borderColor: 'var(--green-border)', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <strong className="green">Publish Track to Music Explore</strong>
              <div className="vp-grid-2" style={{ gap: 10 }}>
                <input className="vp-input" placeholder="Song Title" value={songTitle} onChange={(e) => setSongTitle(e.target.value)} required />
                <select className="vp-select" value={songGenre} onChange={(e) => setSongGenre(e.target.value)}>
                  {MUSIC_GENRES.filter((g) => g !== 'All').map((g) => <option key={g}>{g}</option>)}
                </select>
              </div>
              <input type="file" accept="audio/*,.mp3,.wav,.m4a" required onChange={(e) => setSongFile(e.target.files?.[0] || null)} />
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: 'var(--muted)' }}>
                <input type="checkbox" checked={isOpenVerse} onChange={(e) => setIsOpenVerse(e.target.checked)} />
                Mark as Open-Verse Challenge (allow other artists to remix/record verses)
              </label>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="submit" className="vp-btn vp-btn-green vp-btn-sm">Publish Release</button>
                <button type="button" className="vp-btn vp-btn-ghost vp-btn-sm" onClick={() => setShowUpload(false)}>Cancel</button>
              </div>
            </form>
          )}

          {/* Section + Genre Chips */}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
            {([['all', 'New Releases'], ['trending', 'Trending'], ['open-verse', 'Open-Verse Challenges'], ['playlists', 'My Playlists']] as const).map(([id, label]) => (
              <button key={id} type="button" className={`vp-btn vp-btn-sm ${musicSection === id ? 'vp-btn-green' : 'vp-btn-ghost'}`} onClick={() => setMusicSection(id)}>
                {label}
              </button>
            ))}
          </div>

          {musicSection !== 'playlists' && (
            <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 8, marginBottom: 12 }}>
              {MUSIC_GENRES.map((g) => (
                <button key={g} type="button" className={`vp-chip ${genre === g ? 'green' : ''}`} onClick={() => setGenre(g)}>
                  {g}
                </button>
              ))}
            </div>
          )}

          {musicSection === 'playlists' ? (
            <div className="vp-card">
              <form style={{ display: 'flex', gap: 8, marginBottom: 14 }} onSubmit={(e) => { e.preventDefault(); if (playlistTitle.trim()) { createPlaylist(playlistTitle); setPlaylistTitle(''); } }}>
                <input className="vp-input" placeholder="New playlist name…" value={playlistTitle} onChange={(e) => setPlaylistTitle(e.target.value)} />
                <button type="submit" className="vp-btn vp-btn-green vp-btn-sm"><Plus size={14} /> Create</button>
              </form>
              {myPlaylists.length === 0 ? (
                <div className="vp-empty"><strong>No playlists yet</strong>Create your first playlist to organize saved releases.</div>
              ) : (
                <div className="vp-grid-2">
                  {myPlaylists.map((pl) => (
                    <div key={pl.id} className="vp-card-tight">
                      <strong className="green">{pl.title}</strong>
                      <div className="dim mono" style={{ fontSize: 11 }}>{pl.songIds.length} songs</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : filteredSongs.length === 0 ? (
            <div className="vp-empty">
              <strong>No tracks published yet.</strong>
              <p style={{ margin: '0 0 12px' }}>Upload an MP3/WAV/M4A track or export &amp; publish directly from the Recording Studio.</p>
              <button type="button" className="vp-btn vp-btn-green vp-btn-sm" onClick={() => setShowUpload(true)}>Upload First Track</button>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {filteredSongs.map((s) => {
                const liked = Boolean(user && s.likes.includes(user.id));
                const reposted = Boolean(user && s.reposts.includes(user.id));
                return (
                  <div key={s.id} className="vp-card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14, flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                      <button
                        type="button"
                        className="vp-btn vp-btn-green"
                        style={{ width: 42, height: 42, padding: 0, borderRadius: 12 }}
                        onClick={async () => {
                          const b = s.audioKey ? await getBlob(s.audioKey) : undefined;
                          const url = b ? URL.createObjectURL(b) : s.audioUrl;
                          if (url) playSong(s, url);
                          else toast('No audio source found for this song.', 'pink');
                        }}
                        aria-label={`Play ${s.title}`}
                      >
                        <Play size={16} fill="currentColor" />
                      </button>
                      <div style={{ minWidth: 0 }}>
                        <strong style={{ display: 'block', fontSize: 14.5 }}>{s.title}</strong>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                          <button type="button" className="muted mono" style={{ fontSize: 11.5 }} onClick={() => { setViewingProfileId(s.artistId); setMainTab('profile'); }}>@{s.artistUsername}</button>
                          <span className="vp-chip green mono">{s.genre}</span>
                          {s.isOpenVerse && <span className="vp-chip pink mono">OPEN VERSE</span>}
                          <span className="dim mono" style={{ fontSize: 11 }}>{s.playsCount} plays</span>
                        </div>
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                      <button type="button" onClick={() => toggleSongLike(s.id)} className={liked ? 'pink' : 'muted'} style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12 }}>
                        <Heart size={15} fill={liked ? 'currentColor' : 'none'} /> {s.likes.length}
                      </button>
                      <button type="button" onClick={() => toggleSongRepost(s.id)} className={reposted ? 'green' : 'muted'} style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12 }}>
                        <Repeat2 size={15} /> {s.reposts.length}
                      </button>
                      {myPlaylists[0] && (
                        <button type="button" className="muted" title="Add to first playlist" onClick={() => { toggleSongInPlaylist(myPlaylists[0].id, s.id); toast(`Updated "${myPlaylists[0].title}"`, 'green'); }}>
                          <ListPlus size={16} />
                        </button>
                      )}
                      {s.allowSoundReuse && (
                        <button type="button" className="vp-btn vp-btn-pink-out vp-btn-sm" onClick={() => { setMainTab('studio'); toast(`Ready to record with "${s.title}" sound`, 'pink'); }}>
                          <Mic size={13} /> Use Sound
                        </button>
                      )}
                      <button type="button" className="muted" onClick={() => { navigator.clipboard?.writeText(`${window.location.origin}/#song/${s.id}`); toast('Track link copied!', 'green'); }}>
                        <Share2 size={14} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {producers.length > 0 && (
            <div className="vp-card" style={{ marginTop: 18 }}>
              <strong style={{ display: 'block', marginBottom: 10 }}>Popular Producers</strong>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                {producers.map((p) => {
                  const fol = Boolean(user && data.follows.some(([f, t]) => f === user.id && t === p.id));
                  return (
                    <div key={p.id} className="vp-card-tight" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <span className="green mono">@{p.username}</span>
                      {user?.id !== p.id && (
                        <button type="button" className={`vp-btn vp-btn-sm ${fol ? 'vp-btn-ghost' : 'vp-btn-green-out'}`} onClick={() => toggleFollow(p.id)}>
                          {fol ? 'Following' : 'Follow'}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      ) : (
        <>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
            <button type="button" className={`vp-btn vp-btn-sm ${socialFeed === 'foryou' ? 'vp-btn-pink' : 'vp-btn-ghost'}`} onClick={() => setSocialFeed('foryou')}>For You</button>
            <button type="button" className={`vp-btn vp-btn-sm ${socialFeed === 'following' ? 'vp-btn-pink' : 'vp-btn-ghost'}`} onClick={() => setSocialFeed('following')}>Following</button>
            <button type="button" className={`vp-btn vp-btn-sm ${socialFeed === 'photos' ? 'vp-btn-green' : 'vp-btn-ghost'}`} onClick={() => setSocialFeed('photos')}>Photo Grid</button>
          </div>

          {trendingTags.length > 0 && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
              {trendingTags.map(([tag, count]) => (
                <button key={tag} type="button" className="vp-chip pink mono" onClick={() => setQuery(tag)}>
                  {tag} ({count})
                </button>
              ))}
            </div>
          )}

          {socialFeed === 'photos' ? (
            photoPosts.length === 0 ? (
              <div className="vp-empty"><strong>No photos discovered yet.</strong>Post studio photos from the Home Feed to fill the grid.</div>
            ) : (
              <div className="vp-grid-3">
                {photoPosts.map((p) => {
                  const first = p.mediaItems.find((m) => m.type === 'image');
                  const src = first?.mediaKey ? mediaUrls[first.mediaKey] : first?.url;
                  return (
                    <div key={p.id} className="vp-card-tight" style={{ padding: 6 }}>
                      {src && <img src={src} alt={p.caption} style={{ width: '100%', height: 220, objectFit: 'cover', borderRadius: 10, display: 'block' }} />}
                      <div className="mono dim" style={{ fontSize: 11, marginTop: 6 }}>@{p.authorUsername}</div>
                    </div>
                  );
                })}
              </div>
            )
          ) : videoPosts.length === 0 ? (
            <div className="vp-empty">
              <strong>No vertical videos posted yet.</strong>
              <p style={{ margin: '0 0 12px' }}>Post a freestyle, music performance, or BTS video from the Home Feed to power the swipeable TikTok-style player.</p>
              <button type="button" className="vp-btn vp-btn-pink vp-btn-sm" onClick={() => setMainTab('home')}>Go to Home Feed</button>
            </div>
          ) : (
            <div className="vp-reels">
              {videoPosts.map((p) => {
                const vid = p.mediaItems.find((m) => m.type === 'video');
                const src = vid?.mediaKey ? mediaUrls[vid.mediaKey] : vid?.url;
                const liked = Boolean(user && p.likes.includes(user.id));
                return (
                  <div key={p.id} className="vp-reel-card">
                    {src && <video src={src} className="vp-reel-media" controls playsInline loop muted />}
                    <div className="vp-reel-overlay">
                      <div>
                        <strong className="green" style={{ display: 'block' }}>@{p.authorUsername}</strong>
                        <p style={{ margin: '4px 0 0', fontSize: 13 }}>{p.caption}</p>
                        {p.attachedSongId && <span className="vp-chip green mono" style={{ marginTop: 6 }}><Music2 size={11} /> Original Sound</span>}
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        <button type="button" className={`vp-btn vp-btn-sm ${liked ? 'vp-btn-pink' : 'vp-btn-ghost'}`} onClick={() => togglePostLike(p.id)}>
                          <Heart size={15} fill={liked ? 'currentColor' : 'none'} /> {p.likes.length}
                        </button>
                        <button type="button" className="vp-btn vp-btn-green-out vp-btn-sm" onClick={() => setMainTab('studio')}>
                          <Mic size={14} /> Use
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
};
