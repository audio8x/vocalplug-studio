import React, { useState } from 'react';
import {
  BarChart3, Camera, CreditCard, Download, ExternalLink, Flag, LogOut, Mic, Play, Settings, Share2, Trash2, Users,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { getBlob } from '../lib/localDb';
import { uploadMediaAsset, validateMediaFile } from '../lib/supabase';
import type { PlanTier, SocialLinks } from '../types/models';

export const ProfileView: React.FC<{ onInstallPwa?: () => void; canInstallPwa?: boolean }> = ({
  onInstallPwa, canInstallPwa,
}) => {
  const {
    user, data, viewingProfileId, openProfile, updateProfile,
    toggleFollow, signOut, deleteAccount, submitReport, createBeatListing,
    setPlanTier, playSong, setActiveProjectId, setMainTab, toast, mode, realtimeConnected,
  } = useApp();

  const [subTab, setSubTab] = useState<'content' | 'dashboard' | 'monetize' | 'settings'>('content');
  const [range, setRange] = useState<'daily' | 'weekly' | 'monthly'>('weekly');
  const [reportReason, setReportReason] = useState('');
  const [reportType, setReportType] = useState<'copyright' | 'song' | 'post' | 'user'>('copyright');
  const [beatTitle, setBeatTitle] = useState('');
  const [beatPrice, setBeatPrice] = useState('25');
  const [uploadingAsset, setUploadingAsset] = useState(false);

  if (!user) return null;
  const profile = (viewingProfileId && data.profiles.find((p) => p.id === viewingProfileId)) || user;
  const isMe = profile.id === user.id;

  const followers = data.follows.filter(([, t]) => t === profile.id).length;
  const following = data.follows.filter(([f]) => f === profile.id).length;
  const isFollowing = data.follows.some(([f, t]) => f === user.id && t === profile.id);
  const mySongs = data.songs.filter((s) => s.artistId === profile.id);
  const myPosts = data.posts.filter((p) => p.authorId === profile.id);
  const totalPlays = mySongs.reduce((a, s) => a + s.playsCount, 0);
  const myCollabs = data.projects.filter(
    (p) => p.ownerId === profile.id || p.collaborators.some((c) => c.userId === profile.id && c.status === 'accepted')
  );

  // Real analytics filtered by Daily / Weekly / Monthly window
  const windowMs = range === 'daily' ? 86400000 : range === 'weekly' ? 7 * 86400000 : 30 * 86400000;
  const myEvents = data.analytics.filter((e) => e.ownerId === user.id && Date.now() - new Date(e.createdAt).getTime() <= windowMs);
  const streamsInRange = myEvents.filter((e) => e.type === 'stream').length;
  const videoViewsInRange = myEvents.filter((e) => e.type === 'video_view').length;
  const totalEngagement = myPosts.reduce((a, p) => a + p.likes.length + p.comments.length + p.reposts.length, 0);

  const handleImageUpload = async (bucket: 'avatars' | 'banners', file?: File) => {
    if (!file) return;
    const err = validateMediaFile(file);
    if (err) { toast(err, 'pink'); return; }
    setUploadingAsset(true);
    try {
      const up = await uploadMediaAsset(bucket, user.id, file, 'jpg');
      const finalUrl = up.remoteUrl || up.localObjectUrl;
      updateProfile(bucket === 'avatars' ? { avatarUrl: finalUrl } : { bannerUrl: finalUrl });
    } finally {
      setUploadingAsset(false);
    }
  };

  const updateSocialLink = (key: keyof SocialLinks, val: string) => {
    updateProfile({ socialLinks: { ...user.socialLinks, [key]: val.trim() || undefined } });
  };

  const socialEntries = Object.entries(profile.socialLinks || {}).filter(([, v]) => Boolean(v));

  return (
    <div>
      {/* BANNER + HEADER */}
      <div
        className="vp-card vp-banner-bg"
        style={{
          marginBottom: 16,
          backgroundImage: profile.bannerUrl
            ? `linear-gradient(180deg, rgba(16,16,18,0.52), rgba(16,16,18,0.94)), url(${profile.bannerUrl})`
            : 'radial-gradient(circle at 85% 20%, rgba(255,79,163,0.16), transparent 46%), radial-gradient(circle at 12% 85%, rgba(57,255,136,0.14), transparent 44%)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <div className="vp-avatar" style={{ width: 72, height: 72 }}>
              <div className="vp-avatar-inner" style={{ fontSize: 22 }}>
                {profile.avatarUrl ? <img src={profile.avatarUrl} alt={profile.displayName} /> : profile.displayName.slice(0, 2).toUpperCase()}
              </div>
            </div>
            <div>
              <h1 className="display" style={{ margin: 0, fontSize: 22 }}>{profile.displayName}</h1>
              <div className="mono muted" style={{ fontSize: 12 }}>@{profile.username}</div>
              <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                <span className="vp-chip green mono">{profile.accountType.toUpperCase()}</span>
                <span className="vp-chip pink mono">{profile.planTier.toUpperCase()}</span>
                {profile.isPrivate && <span className="vp-chip mono">PRIVATE</span>}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {!isMe && (
              <>
                <button type="button" className="vp-btn vp-btn-ghost vp-btn-sm" onClick={() => openProfile(null)}>Back to Mine</button>
                <button type="button" className={`vp-btn vp-btn-sm ${isFollowing ? 'vp-btn-ghost' : 'vp-btn-green'}`} onClick={() => toggleFollow(profile.id)}>
                  {isFollowing ? 'Following' : 'Follow'}
                </button>
              </>
            )}
            <button type="button" className="vp-btn vp-btn-green-out vp-btn-sm" onClick={() => { navigator.clipboard?.writeText(`${window.location.origin}/@${profile.username}`); toast('Shareable profile URL copied!', 'green'); }}>
              <Share2 size={14} /> Share URL
            </button>
          </div>
        </div>

        {profile.bio && <p style={{ margin: '12px 0 0', color: 'var(--muted)' }}>{profile.bio}</p>}

        {socialEntries.length > 0 && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 10 }}>
            {socialEntries.map(([net, link]) => (
              <a
                key={net}
                href={link!.startsWith('http') ? link : `https://${link}`}
                target="_blank"
                rel="noreferrer"
                className="vp-chip mono"
                style={{ textDecoration: 'none' }}
              >
                <ExternalLink size={10} /> {net}
              </a>
            ))}
          </div>
        )}

        <div className="vp-grid-4" style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--border)', textAlign: 'center' }}>
          <div><strong className="mono green" style={{ fontSize: 18 }}>{followers}</strong><div className="dim" style={{ fontSize: 11 }}>Followers</div></div>
          <div><strong className="mono" style={{ fontSize: 18 }}>{following}</strong><div className="dim" style={{ fontSize: 11 }}>Following</div></div>
          <div><strong className="mono pink" style={{ fontSize: 18 }}>{totalPlays}</strong><div className="dim" style={{ fontSize: 11 }}>Total Plays</div></div>
          <div><strong className="mono" style={{ fontSize: 18 }}>{mySongs.length}</strong><div className="dim" style={{ fontSize: 11 }}>Releases</div></div>
        </div>
      </div>

      {/* PROFILE SUB-TABS */}
      <div className="vp-tabs" style={{ marginBottom: 14 }}>
        <button type="button" className={`vp-tab ${subTab === 'content' ? 'active-green' : ''}`} style={{ flex: 1 }} onClick={() => setSubTab('content')}>Content</button>
        {isMe && (
          <>
            <button type="button" className={`vp-tab ${subTab === 'dashboard' ? 'active-green' : ''}`} style={{ flex: 1 }} onClick={() => setSubTab('dashboard')}><BarChart3 size={11} style={{ verticalAlign: 'middle', marginRight: 3 }} />Stats</button>
            <button type="button" className={`vp-tab ${subTab === 'monetize' ? 'active-pink' : ''}`} style={{ flex: 1 }} onClick={() => setSubTab('monetize')}><CreditCard size={11} style={{ verticalAlign: 'middle', marginRight: 3 }} />Pro</button>
            <button type="button" className={`vp-tab ${subTab === 'settings' ? 'active-pink' : ''}`} style={{ flex: 1 }} onClick={() => setSubTab('settings')}><Settings size={11} style={{ verticalAlign: 'middle', marginRight: 3 }} />Settings</button>
          </>
        )}
      </div>

      {subTab === 'content' && (
        <div className="vp-grid-2">
          <div className="vp-card">
            <strong style={{ display: 'block', marginBottom: 8 }}>Published Songs ({mySongs.length})</strong>
            {mySongs.length === 0 ? <span className="dim">No published releases yet.</span> : mySongs.map((s) => (
              <div key={s.id} className="vp-card-tight" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <button
                    type="button"
                    className="vp-btn vp-btn-green"
                    style={{ width: 28, height: 28, padding: 0, borderRadius: 8 }}
                    onClick={async () => {
                      const b = s.audioKey ? await getBlob(s.audioKey) : undefined;
                      const url = b ? URL.createObjectURL(b) : s.audioUrl;
                      if (url) playSong(s, url);
                      else toast('Audio unavailable.', 'pink');
                    }}
                    aria-label={`Play ${s.title}`}
                  >
                    <Play size={12} fill="currentColor" />
                  </button>
                  <span>{s.title}</span>
                </div>
                <span className="mono green" style={{ fontSize: 11 }}>{s.playsCount} plays</span>
              </div>
            ))}
          </div>
          <div className="vp-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div>
              <strong style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}><Users size={14} className="pink" /> Studio Sessions &amp; Collabs ({myCollabs.length})</strong>
              {myCollabs.length === 0 ? <span className="dim" style={{ fontSize: 12.5 }}>No studio sessions yet.</span> : myCollabs.slice(0, 4).map((proj) => (
                <div key={proj.id} className="vp-card-tight" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, fontSize: 12.5 }}>
                  <span><strong>{proj.title}</strong> <span className="dim mono">{proj.musicalKey} {proj.musicalScale}</span></span>
                  <button type="button" className="vp-btn vp-btn-green-out vp-btn-sm" onClick={() => { setActiveProjectId(proj.id); setMainTab('studio'); }}>
                    <Mic size={12} /> Open
                  </button>
                </div>
              ))}
            </div>
            <div>
              <strong style={{ display: 'block', marginBottom: 8 }}>Recent Posts ({myPosts.length})</strong>
              {myPosts.length === 0 ? <span className="dim" style={{ fontSize: 12.5 }}>No social posts yet.</span> : myPosts.slice(0, 4).map((p) => (
                <div key={p.id} className="vp-card-tight" style={{ marginBottom: 6, fontSize: 12.5 }}>
                  {p.caption || `Media post (${p.kind})`}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {subTab === 'dashboard' && (
        <div className="vp-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <strong className="display" style={{ fontSize: 17 }}>Creator Analytics</strong>
            <div className="vp-tabs">
              {(['daily', 'weekly', 'monthly'] as const).map((r) => (
                <button key={r} type="button" className={`vp-tab ${range === r ? 'active-green' : ''}`} onClick={() => setRange(r)}>
                  {r.charAt(0).toUpperCase() + r.slice(1)}
                </button>
              ))}
            </div>
          </div>
          <div className="vp-grid-4">
            <div className="vp-card-tight"><span className="dim" style={{ fontSize: 11 }}>STREAMS ({range.toUpperCase()})</span><div className="display green" style={{ fontSize: 26, fontWeight: 800 }}>{streamsInRange}</div></div>
            <div className="vp-card-tight"><span className="dim" style={{ fontSize: 11 }}>PROFILE VIEWS</span><div className="display" style={{ fontSize: 26, fontWeight: 800 }}>{user.profileViews}</div></div>
            <div className="vp-card-tight"><span className="dim" style={{ fontSize: 11 }}>VIDEO VIEWS</span><div className="display pink" style={{ fontSize: 26, fontWeight: 800 }}>{videoViewsInRange}</div></div>
            <div className="vp-card-tight"><span className="dim" style={{ fontSize: 11 }}>POST ENGAGEMENT</span><div className="display green" style={{ fontSize: 26, fontWeight: 800 }}>{totalEngagement}</div></div>
          </div>
          <p className="dim" style={{ margin: 0, fontSize: 12 }}>All metrics above are calculated strictly from real recorded playback, follow, like, comment, and repost events — zero fabricated stats.</p>
        </div>
      )}

      {subTab === 'monetize' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="vp-grid-3">
            {([
              ['free', 'Starter', '$0/mo', '2 tracks, core vocal presets, WAV export'],
              ['underground', 'Underground', '$9/mo', 'All 12 presets, AudioWorklet Auto-Tune, Collab'],
              ['pro', 'Pro Studio', '$19/mo', 'Unlimited tracks, MP3+24-bit WAV, promotions, beats'],
            ] as [PlanTier, string, string, string][]).map(([id, name, price, desc]) => (
              <div key={id} className="vp-card" style={{ borderColor: user.planTier === id ? 'var(--green)' : id === 'pro' ? 'var(--pink-border)' : 'var(--border)' }}>
                <strong className="display" style={{ fontSize: 18 }}>{name}</strong>
                <div className={`display ${id === 'pro' ? 'pink' : 'green'}`} style={{ fontSize: 28, fontWeight: 800, margin: '6px 0' }}>{price}</div>
                <p className="muted" style={{ fontSize: 12.5, margin: '0 0 12px' }}>{desc}</p>
                <button type="button" disabled={user.planTier === id} className={`vp-btn vp-btn-sm ${user.planTier === id ? 'vp-btn-ghost' : id === 'pro' ? 'vp-btn-pink' : 'vp-btn-green-out'}`} style={{ width: '100%' }} onClick={() => setPlanTier(id)}>
                  {user.planTier === id ? 'Current Plan' : `Activate ${name}`}
                </button>
              </div>
            ))}
          </div>

          <div className="vp-card">
            <strong style={{ display: 'block', marginBottom: 8 }}>Producer Beat Marketplace</strong>
            <form style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }} onSubmit={(e) => {
              e.preventDefault();
              if (!beatTitle.trim()) return;
              createBeatListing({
                producerId: user.id, producerUsername: user.username,
                title: beatTitle.trim(), genre: 'Trap', bpm: 140, musicalKey: 'F minor',
                priceCents: Math.round(Number(beatPrice) * 100), licenseType: 'lease',
              });
              setBeatTitle('');
            }}>
              <input className="vp-input" style={{ flex: 2, minWidth: 160 }} placeholder="Beat Title" value={beatTitle} onChange={(e) => setBeatTitle(e.target.value)} />
              <input className="vp-input" style={{ width: 96 }} type="number" min="0" value={beatPrice} onChange={(e) => setBeatPrice(e.target.value)} placeholder="USD" />
              <button type="submit" className="vp-btn vp-btn-green vp-btn-sm">List Beat</button>
            </form>
            {data.beatListings.length === 0 ? <span className="dim" style={{ fontSize: 12 }}>No beats listed yet.</span> : data.beatListings.map((b) => (
              <div key={b.id} className="vp-card-tight" style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                <span><strong>{b.title}</strong> <span className="dim mono">@{b.producerUsername}</span></span>
                <span className="mono green">${(b.priceCents / 100).toFixed(2)} {b.licenseType}</span>
              </div>
            ))}
          </div>
          <p className="dim" style={{ fontSize: 11.5, margin: 0 }}>
            Server-side Stripe Checkout &amp; webhook verification functions are included at <code>supabase/functions/stripe-checkout</code> and <code>stripe-webhook</code>. Set <code>STRIPE_SECRET_KEY</code> in Supabase secrets before accepting live payouts.
          </p>
        </div>
      )}

      {subTab === 'settings' && (
        <div className="vp-grid-2">
          <div className="vp-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <strong>Edit Profile, Media &amp; Privacy</strong>
            <div className="vp-grid-2" style={{ gap: 8 }}>
              <label className="vp-btn vp-btn-green-out vp-btn-sm" style={{ cursor: 'pointer' }}>
                <Camera size={13} /> {uploadingAsset ? 'Uploading…' : 'Upload Avatar'}
                <input type="file" accept="image/*" hidden onChange={(e) => void handleImageUpload('avatars', e.target.files?.[0])} />
              </label>
              <label className="vp-btn vp-btn-pink-out vp-btn-sm" style={{ cursor: 'pointer' }}>
                <Camera size={13} /> {uploadingAsset ? 'Uploading…' : 'Upload Banner'}
                <input type="file" accept="image/*" hidden onChange={(e) => void handleImageUpload('banners', e.target.files?.[0])} />
              </label>
            </div>
            <label className="vp-label">Display Name<input className="vp-input" defaultValue={user.displayName} onBlur={(e) => updateProfile({ displayName: e.target.value.trim() || user.displayName })} /></label>
            <label className="vp-label">Biography<textarea className="vp-textarea" defaultValue={user.bio} onBlur={(e) => updateProfile({ bio: e.target.value })} /></label>

            <div className="vp-grid-2" style={{ gap: 8 }}>
              <label className="vp-label">Instagram<input className="vp-input" placeholder="instagram.com/handle" defaultValue={user.socialLinks.instagram || ''} onBlur={(e) => updateSocialLink('instagram', e.target.value)} /></label>
              <label className="vp-label">YouTube / Spotify<input className="vp-input" placeholder="youtube.com/@handle" defaultValue={user.socialLinks.youtube || ''} onBlur={(e) => updateSocialLink('youtube', e.target.value)} /></label>
            </div>

            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12.5 }}>
              <span>Private Profile</span>
              <input type="checkbox" checked={user.isPrivate} onChange={(e) => updateProfile({ isPrivate: e.target.checked })} />
            </label>
            <div className="mono dim" style={{ fontSize: 11.5 }}>
              Backend: <strong className={mode === 'supabase' ? 'green' : 'pink'}>{mode.toUpperCase()}</strong>
              {mode === 'supabase' && <> · Realtime: <strong className={realtimeConnected ? 'green' : 'pink'}>{realtimeConnected ? 'LIVE' : 'CONNECTING'}</strong></>}
            </div>
            {canInstallPwa && (
              <button type="button" className="vp-btn vp-btn-green vp-btn-sm" onClick={onInstallPwa}>
                <Download size={14} /> Install VocalPlug PWA
              </button>
            )}
            <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
              <button type="button" className="vp-btn vp-btn-ghost vp-btn-sm" onClick={() => void signOut()}><LogOut size={14} /> Sign Out</button>
              <button type="button" className="vp-btn vp-btn-danger vp-btn-sm" onClick={() => { if (window.confirm('Permanently delete your account and data?')) void deleteAccount(); }}>
                <Trash2 size={14} /> Delete Account
              </button>
            </div>
          </div>

          <form className="vp-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }} onSubmit={(e) => {
            e.preventDefault();
            submitReport(reportType, user.id, reportReason);
            setReportReason('');
          }}>
            <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Flag size={15} className="pink" /> Moderation &amp; Copyright Reporting</strong>
            <select className="vp-select" value={reportType} onChange={(e) => setReportType(e.target.value as 'copyright' | 'song' | 'post' | 'user')}>
              <option value="copyright">Copyright / DMCA Claim</option>
              <option value="song">Song Violation</option>
              <option value="post">Social Post Report</option>
              <option value="user">User Abuse Report</option>
            </select>
            <textarea className="vp-textarea" placeholder="Describe the violation or copyright claim…" value={reportReason} onChange={(e) => setReportReason(e.target.value)} required />
            <button type="submit" className="vp-btn vp-btn-pink-out vp-btn-sm">Submit Report</button>
          </form>
        </div>
      )}
    </div>
  );
};
