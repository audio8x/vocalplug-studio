import React, { useEffect, useState } from 'react';
import {
  Compass, Home, Mail, Mic, Pause, Play, User, X,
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

const Shell: React.FC = () => {
  const {
    user, data, mainTab, setMainTab, setViewingProfileId,
    player, togglePlayer, stopPlayer, toasts, mode,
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

  return (
    <div className="vp-shell">
      {/* DESKTOP SIDEBAR */}
      <aside className="vp-sidebar" aria-label="Primary navigation">
        <img src="/logo.svg" alt="VocalPlug Studio" className="vp-logo-img" onClick={() => setMainTab('home')} />

        <nav className="vp-nav-list">
          <button type="button" className={`vp-nav-btn ${mainTab === 'home' ? 'active' : ''}`} onClick={() => setMainTab('home')}>
            <Home size={18} /> <span>Home</span>
          </button>
          <button type="button" className={`vp-nav-btn ${mainTab === 'explore' ? 'active' : ''}`} onClick={() => setMainTab('explore')}>
            <Compass size={18} /> <span>Explore</span>
          </button>
          <button type="button" className={`vp-nav-btn studio-cta ${mainTab === 'studio' ? 'active' : ''}`} onClick={() => setMainTab('studio')}>
            <Mic size={18} /> <span>Studio</span>
          </button>
          <button type="button" className={`vp-nav-btn ${mainTab === 'inbox' ? 'active' : ''}`} onClick={() => setMainTab('inbox')}>
            <Mail size={18} /> <span>Inbox</span>
            {unreadNotifs > 0 && <span className="vp-chip pink mono" style={{ marginLeft: 'auto' }}>{unreadNotifs}</span>}
          </button>
          <button type="button" className={`vp-nav-btn ${mainTab === 'profile' ? 'active' : ''}`} onClick={() => { setViewingProfileId(null); setMainTab('profile'); }}>
            <User size={18} /> <span>Profile</span>
          </button>
        </nav>

        <div className="vp-card-tight" style={{ fontSize: 11.5 }}>
          <div className="mono dim" style={{ fontSize: 10 }}>SIGNED IN</div>
          <strong className="green" style={{ display: 'block' }}>@{user.username}</strong>
          <span className="dim mono">{mode === 'supabase' ? 'Supabase Cloud' : 'Local IndexedDB'}</span>
        </div>
      </aside>

      {/* MAIN CONTENT */}
      <div className="vp-main">
        <header className="vp-topbar">
          <img src="/logo.svg" alt="VocalPlug Studio" style={{ height: 34 }} onClick={() => setMainTab('home')} />
          <span className="vp-chip green mono">@{user.username}</span>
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
          <div style={{ minWidth: 0 }}>
            <strong style={{ display: 'block', fontSize: 13.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{player.song.title}</strong>
            <span className="dim mono" style={{ fontSize: 11 }}>@{player.song.artistUsername}</span>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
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
          <Mail size={20} /> <span>Inbox</span>
        </button>
        <button type="button" className={`vp-bnav-btn ${mainTab === 'profile' ? 'active' : ''}`} onClick={() => { setViewingProfileId(null); setMainTab('profile'); }}>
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
