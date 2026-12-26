import React, { useEffect, useState } from 'react';
import {
  Compass, Home, Mail, Mic, Music2, Pause, Play, Radio, User, X,
} from 'lucide-react';
import { AppProvider, useApp } from './context/AppContext';
import { AuthView } from './views/AuthView';
import { ExploreView } from './views/ExploreView';
import { HomeFeedView } from './views/HomeFeedView';
import { InboxView } from './views/InboxView';
import { ProfileView } from './views/ProfileView';
import { StudioView } from './views/StudioView';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
}

function fmtSec(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

const Shell: React.FC = () => {
  const {
    user, data, mainTab, setMainTab, openProfile,
    player, togglePlayer, seekPlayer, stopPlayer,
    toasts, mode, realtimeConnected,
  } = useApp();

  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const handleInstallPwa = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  };

  if (!user) {
    return (
      <>
        <AuthView />
        <div className="vp-toasts">
          {toasts.map((t) => <div key={t.id} className={`vp-toast ${t.tone}`}>{t.msg}</div>)}
        </div>
      </>
    );
  }

  const unreadNotifs = data.notifications.filter((n) => n.userId === user.id && !n.isRead).length;
  const pendingInvites = data.projects.filter((p) =>
    p.collaborators.some((c) => c.userId === user.id && c.status === 'pending')
  ).length;

  return (
    <div className="vp-shell">
      {/* DESKTOP SIDEBAR */}
      <aside className="vp-sidebar" aria-label="Primary navigation">
        <img src={`${import.meta.env.BASE_URL}logo.svg`} alt="VocalPlug Studio" className="vp-logo-img" onClick={() => setMainTab('home')} />

        <nav className="vp-nav-list">
          <button type="button" className={`vp-nav-btn ${mainTab === 'home' ? 'active' : ''}`} onClick={() => setMainTab('home')}>
            <Home size={18} /> <span>Home</span>
          </button>
          <button type="button" className={`vp-nav-btn ${mainTab === 'explore' ? 'active' : ''}`} onClick={() => setMainTab('explore')}>
            <Compass size={18} /> <span>Explore</span>
          </button>
          <button type="button" className={`vp-nav-btn studio-cta ${mainTab === 'studio' ? 'active' : ''}`} onClick={() => setMainTab('studio')}>
            <Mic size={18} /> <span>Studio</span>
            {pendingInvites > 0 && <span className="vp-chip pink mono" style={{ marginLeft: 'auto' }}>{pendingInvites}</span>}
          </button>
          <button type="button" className={`vp-nav-btn ${mainTab === 'inbox' ? 'active' : ''}`} onClick={() => setMainTab('inbox')}>
            <Mail size={18} /> <span>Inbox</span>
            {unreadNotifs > 0 && <span className="vp-chip pink mono" style={{ marginLeft: 'auto' }}>{unreadNotifs}</span>}
          </button>
          <button type="button" className={`vp-nav-btn ${mainTab === 'profile' ? 'active' : ''}`} onClick={() => openProfile(null)}>
            <User size={18} /> <span>Profile</span>
          </button>
        </nav>

        <div className="vp-card-tight" style={{ fontSize: 11.5 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
            <span className="mono dim" style={{ fontSize: 10 }}>SIGNED IN</span>
            <span className={`vp-chip mono ${mode === 'supabase' && realtimeConnected ? 'green' : 'pink'}`} style={{ fontSize: 9.5, padding: '2px 7px' }}>
              <Radio size={10} /> {mode === 'supabase' ? (realtimeConnected ? 'LIVE' : 'SYNC') : 'LOCAL'}
            </span>
          </div>
          <strong className="green" style={{ display: 'block' }}>@{user.username}</strong>
          <span className="dim mono" style={{ fontSize: 10.5 }}>
            {mode === 'supabase' ? 'Supabase Cloud + Realtime' : 'Local IndexedDB Mode'}
          </span>
        </div>
      </aside>

      {/* MAIN CONTENT */}
      <div className="vp-main">
        <header className="vp-topbar">
          <img src={`${import.meta.env.BASE_URL}logo.svg`} alt="VocalPlug Studio" style={{ height: 32 }} onClick={() => setMainTab('home')} />
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span className={`vp-chip mono ${mode === 'supabase' && realtimeConnected ? 'green' : 'pink'}`} style={{ fontSize: 10 }}>
              {mode === 'supabase' ? (realtimeConnected ? 'LIVE' : 'CLOUD') : 'LOCAL'}
            </span>
            <button type="button" className="vp-chip green mono" onClick={() => openProfile(null)}>
              @{user.username}
            </button>
          </div>
        </header>

        <main className="vp-content">
          {mainTab === 'home' && <HomeFeedView />}
          {mainTab === 'explore' && <ExploreView />}
          {mainTab === 'studio' && <StudioView />}
          {mainTab === 'inbox' && <InboxView />}
          {mainTab === 'profile' && <ProfileView onInstallPwa={handleInstallPwa} canInstallPwa={Boolean(installPrompt)} />}
        </main>
      </div>

      {/* PERSISTENT MINI MUSIC PLAYER */}
      {player.song && (
        <div className="vp-mini-player" role="region" aria-label="Music player">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: '0 1 260px' }}>
            <div style={{ width: 40, height: 40, borderRadius: 10, overflow: 'hidden', background: 'var(--bg-deep)', border: '1px solid var(--green-border)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              {player.song.coverUrl ? (
                <img src={player.song.coverUrl} alt={player.song.title} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              ) : (
                <Music2 size={16} className="green" />
              )}
            </div>
            <div style={{ minWidth: 0 }}>
              <strong style={{ display: 'block', fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{player.song.title}</strong>
              <span className="dim mono" style={{ fontSize: 11 }}>@{player.song.artistUsername}</span>
            </div>
          </div>

          <div className="vp-player-scrub" style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 8, maxWidth: 420 }}>
            <span className="mono dim" style={{ fontSize: 10.5 }}>{fmtSec(player.currentTime)}</span>
            <input
              type="range"
              className="vp-slider"
              min={0}
              max={Math.max(1, player.duration || 1)}
              step={0.1}
              value={Math.min(player.currentTime, Math.max(1, player.duration || 1))}
              onChange={(e) => seekPlayer(Number(e.target.value))}
              aria-label="Seek track"
            />
            <span className="mono dim" style={{ fontSize: 10.5 }}>{fmtSec(player.duration)}</span>
          </div>

          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexShrink: 0 }}>
            <button type="button" className="vp-btn vp-btn-green" style={{ width: 38, height: 38, padding: 0, borderRadius: '50%' }} onClick={togglePlayer} aria-label="Toggle playback">
              {player.isPlaying ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
            </button>
            <button type="button" className="vp-btn vp-btn-ghost" style={{ width: 34, height: 34, padding: 0 }} onClick={stopPlayer} aria-label="Close player">
              <X size={15} />
            </button>
          </div>
        </div>
      )}

      {/* MOBILE BOTTOM NAVIGATION (Exact 5 Tabs: Home, Explore, Studio, Inbox, Profile) */}
      <nav className="vp-bottom-nav" aria-label="Mobile navigation">
        <button type="button" className={`vp-bnav-btn ${mainTab === 'home' ? 'active' : ''}`} onClick={() => setMainTab('home')}>
          <Home size={20} /> <span>Home</span>
        </button>
        <button type="button" className={`vp-bnav-btn ${mainTab === 'explore' ? 'active' : ''}`} onClick={() => setMainTab('explore')}>
          <Compass size={20} /> <span>Explore</span>
        </button>
        <button type="button" className="vp-bnav-studio" onClick={() => setMainTab('studio')} aria-label="Open Studio">
          <Mic size={22} />
        </button>
        <button type="button" className={`vp-bnav-btn ${mainTab === 'inbox' ? 'active' : ''}`} onClick={() => setMainTab('inbox')}>
          <span style={{ position: 'relative', display: 'inline-flex' }}>
            <Mail size={20} />
            {unreadNotifs > 0 && <span className="vp-nav-dot" />}
          </span>
          <span>Inbox</span>
        </button>
        <button type="button" className={`vp-bnav-btn ${mainTab === 'profile' ? 'active' : ''}`} onClick={() => openProfile(null)}>
          <User size={20} /> <span>Profile</span>
        </button>
      </nav>

      {/* TOASTS */}
      <div className="vp-toasts" aria-live="polite">
        {toasts.map((t) => <div key={t.id} className={`vp-toast ${t.tone}`}>{t.msg}</div>)}
      </div>
    </div>
  );
};

export default function App() {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  );
}
