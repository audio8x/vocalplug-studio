import React, { useEffect, useState } from 'react';
import {
  Bookmark, Heart, ImagePlus, MessageCircle, Mic, Music2, Pin, Plus, Repeat2, Share2, X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { formatRelativeTime, getBlob } from '../lib/localDb';
import { uploadMediaAsset, validateMediaFile } from '../lib/supabase';
import type { SocialPost, Story } from '../types/models';

export const HomeFeedView: React.FC = () => {
  const {
    user, data, setMainTab, createPost, createStory,
    togglePostLike, togglePostRepost, togglePostSave, togglePostPin,
    addPostComment, toggleFollow, toast, playSong, openProfile, openHashtag,
  } = useApp();

  const [feedScope, setFeedScope] = useState<'all' | 'following'>('all');
  const [showCompose, setShowCompose] = useState(false);
  const [showStoryModal, setShowStoryModal] = useState(false);
  const [viewingStory, setViewingStory] = useState<Story | null>(null);
  const [caption, setCaption] = useState('');
  const [kind, setKind] = useState<SocialPost['kind']>('photo');
  const [attachedSongId, setAttachedSongId] = useState('');
  const [mediaFiles, setMediaFiles] = useState<File[]>([]);
  const [storyFile, setStoryFile] = useState<File | null>(null);
  const [storyCaption, setStoryCaption] = useState('');
  const [uploading, setUploading] = useState(false);
  const [mediaUrls, setMediaUrls] = useState<Record<string, string>>({});
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [carouselIdx, setCarouselIdx] = useState<Record<string, number>>({});

  // Filter out stories older than 24 hours
  const activeStories = data.stories.filter((s) => new Date(s.expiresAt).getTime() > Date.now());
  const blockedIds = new Set(data.blocks.filter(([b]) => b === user?.id).map(([, t]) => t));
  const followingIds = new Set(data.follows.filter(([f]) => f === user?.id).map(([, t]) => t));

  // Hydrate persistent IndexedDB media blobs into object URLs
  useEffect(() => {
    let alive = true;
    const keys: string[] = [];
    data.posts.forEach((p) => p.mediaItems.forEach((m) => m.mediaKey && keys.push(m.mediaKey)));
    activeStories.forEach((s) => s.mediaKey && keys.push(s.mediaKey));
    keys.forEach(async (k) => {
      if (mediaUrls[k]) return;
      const b = await getBlob(k);
      if (b && alive) {
        const u = URL.createObjectURL(b);
        setMediaUrls((prev) => ({ ...prev, [k]: u }));
      }
    });
    return () => { alive = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.posts.length, data.stories.length]);

  const resolveStorySrc = (st: Story): string | undefined =>
    (st.mediaKey ? mediaUrls[st.mediaKey] : undefined) || st.mediaUrl || undefined;

  const handlePublishPost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    if (!caption.trim() && mediaFiles.length === 0) {
      toast('Add a caption or media file.', 'pink');
      return;
    }
    setUploading(true);
    try {
      const items: SocialPost['mediaItems'] = [];
      for (const f of mediaFiles) {
        const err = validateMediaFile(f);
        if (err) { toast(err, 'pink'); return; }
        const uploaded = await uploadMediaAsset('media', user.id, f);
        setMediaUrls((prev) => ({ ...prev, [uploaded.mediaKey]: uploaded.localObjectUrl }));
        items.push({
          url: uploaded.remoteUrl || '',
          mediaKey: uploaded.mediaKey,
          type: f.type.startsWith('video/') ? 'video' : 'image',
        });
      }
      const hashtags = Array.from(new Set((caption.match(/#[a-zA-Z0-9_]+/g) || []).map((t) => t.toLowerCase())));
      const mentions = Array.from(new Set((caption.match(/@[a-zA-Z0-9_]+/g) || []).map((m) => m.toLowerCase())));
      const resolvedKind = items.length > 1 ? 'carousel' : items[0]?.type === 'video' ? (kind === 'photo' ? 'video' : kind) : kind;

      createPost({
        authorId: user.id,
        authorName: user.displayName,
        authorUsername: user.username,
        authorAvatar: user.avatarUrl,
        kind: resolvedKind,
        caption: caption.trim(),
        mediaItems: items,
        hashtags,
        mentions,
        attachedSongId: attachedSongId || undefined,
        isPinned: false,
        isPromoted: false,
      });
      setCaption('');
      setMediaFiles([]);
      setAttachedSongId('');
      setShowCompose(false);
    } finally {
      setUploading(false);
    }
  };

  const handlePublishStory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !storyFile) return;
    const err = validateMediaFile(storyFile);
    if (err) { toast(err, 'pink'); return; }
    setUploading(true);
    try {
      const uploaded = await uploadMediaAsset('stories', user.id, storyFile);
      setMediaUrls((prev) => ({ ...prev, [uploaded.mediaKey]: uploaded.localObjectUrl }));
      createStory({
        authorId: user.id,
        authorName: user.displayName,
        authorUsername: user.username,
        mediaUrl: uploaded.remoteUrl || '',
        mediaKey: uploaded.mediaKey,
        mediaType: storyFile.type.startsWith('video/') ? 'video' : 'image',
        caption: storyCaption.trim() || undefined,
      });
      setStoryFile(null);
      setStoryCaption('');
      setShowStoryModal(false);
    } finally {
      setUploading(false);
    }
  };

  const feedPosts = data.posts
    .filter((p) => !blockedIds.has(p.authorId))
    .filter((p) => feedScope === 'all' || followingIds.has(p.authorId) || p.authorId === user?.id)
    .sort((a, b) => Number(b.isPinned) - Number(a.isPinned) || b.createdAt.localeCompare(a.createdAt));

  return (
    <div>
      <div className="vp-page-head">
        <div>
          <h1>Home <span className="green">Feed</span></h1>
          <p>24h stories, studio drops, photos, carousels, and freestyles from underground artists.</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <div className="vp-tabs">
            <button type="button" className={`vp-tab ${feedScope === 'all' ? 'active-green' : ''}`} onClick={() => setFeedScope('all')}>For You</button>
            <button type="button" className={`vp-tab ${feedScope === 'following' ? 'active-pink' : ''}`} onClick={() => setFeedScope('following')}>Following</button>
          </div>
          <button type="button" className="vp-btn vp-btn-pink vp-btn-sm" onClick={() => setShowCompose(true)}>
            <ImagePlus size={15} /> New Post
          </button>
          <button type="button" className="vp-btn vp-btn-green vp-btn-sm" onClick={() => setMainTab('studio')}>
            <Mic size={15} /> Studio
          </button>
        </div>
      </div>

      {/* 24-HOUR STORIES STRIP */}
      <div className="vp-stories">
        <button type="button" className="vp-story-item" onClick={() => setShowStoryModal(true)}>
          <div className="vp-story-ring add">
            <div className="vp-avatar-inner"><Plus size={20} /></div>
          </div>
          <span>Add Story</span>
        </button>
        {activeStories.map((st) => {
          const src = resolveStorySrc(st);
          return (
            <button key={st.id} type="button" className="vp-story-item" onClick={() => setViewingStory(st)}>
              <div className="vp-story-ring">
                <div className="vp-avatar-inner">
                  {st.mediaType === 'image' && src
                    ? <img src={src} alt={st.authorUsername} />
                    : st.authorUsername.slice(0, 2).toUpperCase()}
                </div>
              </div>
              <span style={{ maxWidth: 64, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>@{st.authorUsername}</span>
            </button>
          );
        })}
      </div>

      {/* POSTS LIST */}
      {feedPosts.length === 0 ? (
        <div className="vp-empty">
          <strong>{feedScope === 'following' ? 'No posts from artists you follow yet.' : 'Your feed is ready for its first drop.'}</strong>
          <p style={{ margin: '0 0 14px' }}>Upload a photo, carousel, freestyle video, or studio teaser with hashtags and attached music.</p>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
            <button type="button" className="vp-btn vp-btn-pink vp-btn-sm" onClick={() => setShowCompose(true)}>Create First Post</button>
            <button type="button" className="vp-btn vp-btn-green-out vp-btn-sm" onClick={() => setMainTab('studio')}>Record a Song</button>
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 680 }}>
          {feedPosts.map((post) => {
            const liked = Boolean(user && post.likes.includes(user.id));
            const reposted = Boolean(user && post.reposts.includes(user.id));
            const saved = Boolean(user && post.savedBy.includes(user.id));
            const isFollowing = Boolean(user && followingIds.has(post.authorId));
            const idx = carouselIdx[post.id] || 0;
            const activeMedia = post.mediaItems[idx];
            const mediaSrc = (activeMedia?.mediaKey ? mediaUrls[activeMedia.mediaKey] : undefined) || activeMedia?.url;
            const attachedSong = post.attachedSongId ? data.songs.find((s) => s.id === post.attachedSongId) : null;
            const authorProf = data.profiles.find((p) => p.id === post.authorId);
            const avatarUrl = authorProf?.avatarUrl || post.authorAvatar;

            return (
              <article key={post.id} className="vp-card">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 10 }}>
                  <button
                    type="button"
                    style={{ display: 'flex', alignItems: 'center', gap: 10, textAlign: 'left' }}
                    onClick={() => openProfile(post.authorId)}
                  >
                    <div className="vp-avatar">
                      <div className="vp-avatar-inner">
                        {avatarUrl ? <img src={avatarUrl} alt={post.authorUsername} /> : post.authorUsername.slice(0, 2).toUpperCase()}
                      </div>
                    </div>
                    <div>
                      <strong style={{ display: 'block', fontSize: 13.5 }}>{post.authorName}</strong>
                      <span className="dim mono" style={{ fontSize: 11 }}>@{post.authorUsername} · {formatRelativeTime(post.createdAt)}</span>
                    </div>
                  </button>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    {post.isPinned && <span className="vp-chip green"><Pin size={11} /> Pinned</span>}
                    {user && post.authorId === user.id ? (
                      <button type="button" className="vp-btn vp-btn-ghost vp-btn-sm" onClick={() => togglePostPin(post.id)} aria-label="Pin post">
                        <Pin size={13} />
                      </button>
                    ) : user ? (
                      <button type="button" className={`vp-btn vp-btn-sm ${isFollowing ? 'vp-btn-ghost' : 'vp-btn-green-out'}`} onClick={() => toggleFollow(post.authorId)}>
                        {isFollowing ? 'Following' : 'Follow'}
                      </button>
                    ) : null}
                  </div>
                </div>

                {activeMedia && mediaSrc && (
                  <div style={{ position: 'relative', borderRadius: 14, overflow: 'hidden', background: 'var(--bg-deep)', marginBottom: 10 }}>
                    {activeMedia.type === 'video' ? (
                      <video src={mediaSrc} controls playsInline style={{ width: '100%', maxHeight: 440, display: 'block' }} />
                    ) : (
                      <img src={mediaSrc} alt={post.caption} style={{ width: '100%', maxHeight: 460, objectFit: 'cover', display: 'block' }} />
                    )}
                    {post.mediaItems.length > 1 && (
                      <div style={{ display: 'flex', gap: 6, justifyContent: 'center', padding: 8, background: 'rgba(9,9,11,0.65)' }}>
                        {post.mediaItems.map((_, i) => (
                          <button
                            key={i}
                            type="button"
                            onClick={() => setCarouselIdx((c) => ({ ...c, [post.id]: i }))}
                            style={{ width: 8, height: 8, borderRadius: '50%', background: i === idx ? 'var(--pink)' : 'rgba(255,255,255,0.35)' }}
                            aria-label={`Slide ${i + 1}`}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {post.caption && <p style={{ margin: '0 0 8px', whiteSpace: 'pre-wrap' }}>{post.caption}</p>}
                {post.hashtags.length > 0 && (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
                    {post.hashtags.map((h) => (
                      <button key={h} type="button" className="vp-chip pink mono" onClick={() => openHashtag(h)}>
                        {h}
                      </button>
                    ))}
                  </div>
                )}

                {attachedSong && (
                  <button
                    type="button"
                    className="vp-card-tight"
                    style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10, borderColor: 'var(--green-border)' }}
                    onClick={async () => {
                      const b = attachedSong.audioKey ? await getBlob(attachedSong.audioKey) : undefined;
                      const url = b ? URL.createObjectURL(b) : attachedSong.audioUrl;
                      if (url) playSong(attachedSong, url);
                      else toast('Audio file unavailable.', 'pink');
                    }}
                  >
                    <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <Music2 size={16} className="green" />
                      <strong>{attachedSong.title}</strong>
                      <span className="dim mono" style={{ fontSize: 11 }}>@{attachedSong.artistUsername}</span>
                    </span>
                    <span className="vp-chip green mono">PLAY</span>
                  </button>
                )}

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderTop: '1px solid var(--border)', paddingTop: 10 }}>
                  <div style={{ display: 'flex', gap: 14 }}>
                    <button type="button" onClick={() => togglePostLike(post.id)} className={liked ? 'pink' : 'muted'} style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12.5 }}>
                      <Heart size={16} fill={liked ? 'currentColor' : 'none'} /> {post.likes.length}
                    </button>
                    <span className="muted" style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12.5 }}>
                      <MessageCircle size={16} /> {post.comments.length}
                    </span>
                    <button type="button" onClick={() => togglePostRepost(post.id)} className={reposted ? 'green' : 'muted'} style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12.5 }}>
                      <Repeat2 size={16} /> {post.reposts.length}
                    </button>
                    <button type="button" className="muted" onClick={() => { navigator.clipboard?.writeText(`${window.location.origin}/#post/${post.id}`); toast('Post link copied!', 'green'); }}>
                      <Share2 size={15} />
                    </button>
                  </div>
                  <button type="button" onClick={() => togglePostSave(post.id)} className={saved ? 'pink' : 'muted'} aria-label="Save post">
                    <Bookmark size={16} fill={saved ? 'currentColor' : 'none'} />
                  </button>
                </div>

                {post.comments.length > 0 && (
                  <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12.5 }}>
                    {post.comments.slice(-4).map((c) => (
                      <div key={c.id}><strong className="green">@{c.authorUsername}</strong> {c.body}</div>
                    ))}
                  </div>
                )}

                <form
                  style={{ display: 'flex', gap: 8, marginTop: 10 }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const text = commentDrafts[post.id] || '';
                    if (!text.trim()) return;
                    addPostComment(post.id, text);
                    setCommentDrafts((d) => ({ ...d, [post.id]: '' }));
                  }}
                >
                  <input
                    className="vp-input"
                    style={{ padding: '7px 10px', fontSize: 12.5 }}
                    placeholder="Add a comment…"
                    value={commentDrafts[post.id] || ''}
                    onChange={(e) => setCommentDrafts((d) => ({ ...d, [post.id]: e.target.value }))}
                  />
                  <button type="submit" className="vp-btn vp-btn-green-out vp-btn-sm">Post</button>
                </form>
              </article>
            );
          })}
        </div>
      )}

      {/* COMPOSE POST MODAL */}
      {showCompose && (
        <div className="vp-modal-bg" onClick={() => setShowCompose(false)}>
          <form className="vp-modal" onClick={(e) => e.stopPropagation()} onSubmit={handlePublishPost} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 className="display" style={{ margin: 0 }}>New Social Post</h2>
              <button type="button" onClick={() => setShowCompose(false)}><X size={18} /></button>
            </div>
            <label className="vp-label">
              Post Type
              <select className="vp-select" value={kind} onChange={(e) => setKind(e.target.value as SocialPost['kind'])}>
                <option value="photo">Photo / Carousel</option>
                <option value="video">Video</option>
                <option value="freestyle">Freestyle Video</option>
                <option value="bts">Behind the Scenes</option>
                <option value="promo">Music Promo</option>
              </select>
            </label>
            <label className="vp-label">
              Photos or Video (multiple photos create a carousel)
              <input type="file" accept="image/*,video/*" multiple onChange={(e) => setMediaFiles(Array.from(e.target.files || []))} />
            </label>
            <label className="vp-label">
              Caption (#hashtags and @mentions supported)
              <textarea className="vp-textarea" value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="Late night session in F minor… #underground #vocalplug" />
            </label>
            {data.songs.length > 0 && (
              <label className="vp-label">
                Attach Original Music
                <select className="vp-select" value={attachedSongId} onChange={(e) => setAttachedSongId(e.target.value)}>
                  <option value="">None</option>
                  {data.songs.map((s) => <option key={s.id} value={s.id}>{s.title} — @{s.artistUsername}</option>)}
                </select>
              </label>
            )}
            <button type="submit" disabled={uploading} className="vp-btn vp-btn-pink">
              {uploading ? 'Uploading Media…' : 'Publish Post'}
            </button>
          </form>
        </div>
      )}

      {/* ADD STORY MODAL */}
      {showStoryModal && (
        <div className="vp-modal-bg" onClick={() => setShowStoryModal(false)}>
          <form className="vp-modal" onClick={(e) => e.stopPropagation()} onSubmit={handlePublishStory} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 className="display" style={{ margin: 0 }}>Add 24h Story</h2>
              <button type="button" onClick={() => setShowStoryModal(false)}><X size={18} /></button>
            </div>
            <label className="vp-label">
              Image or Video
              <input type="file" accept="image/*,video/*" required onChange={(e) => setStoryFile(e.target.files?.[0] || null)} />
            </label>
            <label className="vp-label">
              Story Caption (optional)
              <input className="vp-input" value={storyCaption} onChange={(e) => setStoryCaption(e.target.value)} placeholder="Dropping tonight at midnight" />
            </label>
            <button type="submit" disabled={uploading} className="vp-btn vp-btn-green">
              {uploading ? 'Uploading Story…' : 'Share Story (24h)'}
            </button>
          </form>
        </div>
      )}

      {/* VIEW STORY MODAL */}
      {viewingStory && (
        <div className="vp-modal-bg" onClick={() => setViewingStory(null)}>
          <div className="vp-modal" onClick={(e) => e.stopPropagation()} style={{ padding: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <button type="button" className="green" style={{ fontWeight: 700 }} onClick={() => { setViewingStory(null); openProfile(viewingStory.authorId); }}>
                @{viewingStory.authorUsername}
              </button>
              <button type="button" onClick={() => setViewingStory(null)}><X size={18} /></button>
            </div>
            {resolveStorySrc(viewingStory) && (
              viewingStory.mediaType === 'video'
                ? <video src={resolveStorySrc(viewingStory)} controls autoPlay style={{ width: '100%', maxHeight: 480, borderRadius: 12 }} />
                : <img src={resolveStorySrc(viewingStory)} alt={viewingStory.caption || 'Story'} style={{ width: '100%', maxHeight: 480, objectFit: 'cover', borderRadius: 12 }} />
            )}
            {viewingStory.caption && <p style={{ margin: '10px 0 0' }}>{viewingStory.caption}</p>}
          </div>
        </div>
      )}
    </div>
  );
};
