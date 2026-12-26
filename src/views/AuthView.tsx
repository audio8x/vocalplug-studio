import React, { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { useApp } from '../context/AppContext';
import type { AccountType } from '../types/models';

export const AuthView: React.FC = () => {
  const { signUp, signIn, signInOAuth, resetPassword, mode } = useApp();
  const [tab, setTab] = useState<'signup' | 'signin' | 'reset'>('signup');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [accountType, setAccountType] = useState<AccountType>('artist');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      if (tab === 'signup') {
        const err = await signUp(email, password, username, displayName, accountType);
        if (err) setError(err);
      } else if (tab === 'signin') {
        const err = await signIn(email, password);
        if (err) setError(err);
      } else {
        const err = await resetPassword(email);
        if (err) setError(err);
        else setInfo('Password recovery link sent — check your inbox.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleOAuth = async (provider: 'google' | 'apple') => {
    setError(null);
    const err = await signInOAuth(provider);
    if (err) setError(err);
  };

  return (
    <div className="vp-auth-wrap">
      <div className="vp-auth-card">
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 14 }}>
          <img src={`${import.meta.env.BASE_URL}logo.svg`} alt="VocalPlug Studio" style={{ height: 50 }} />
        </div>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 16 }}>
          <span className={`vp-chip mono ${mode === 'supabase' ? 'green' : 'pink'}`}>
            <ShieldCheck size={12} />
            {mode === 'supabase' ? 'Supabase Auth Connected' : 'Local Workspace Mode · Real IndexedDB'}
          </span>
        </div>

        <div className="vp-tabs" style={{ marginBottom: 16 }}>
          <button type="button" className={`vp-tab ${tab === 'signup' ? 'active-green' : ''}`} style={{ flex: 1 }} onClick={() => { setTab('signup'); setError(null); }}>
            Create Account
          </button>
          <button type="button" className={`vp-tab ${tab === 'signin' ? 'active-pink' : ''}`} style={{ flex: 1 }} onClick={() => { setTab('signin'); setError(null); }}>
            Sign In
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
          {tab === 'signup' && (
            <>
              <div className="vp-grid-2" style={{ gap: 10 }}>
                <label className="vp-label">
                  Username
                  <input className="vp-input" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="yourhandle" required />
                </label>
                <label className="vp-label">
                  Display Name
                  <input className="vp-input" value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Stage Name" required />
                </label>
              </div>
              <label className="vp-label">
                Account Type
                <select className="vp-select" value={accountType} onChange={(e) => setAccountType(e.target.value as AccountType)}>
                  <option value="artist">Artist (Record, Release &amp; Collab)</option>
                  <option value="producer">Producer (Beats &amp; Marketplace)</option>
                  <option value="listener">Listener (Discover &amp; Support)</option>
                </select>
              </label>
            </>
          )}

          <label className="vp-label">
            Email
            <input className="vp-input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@studio.com" required />
          </label>

          {tab !== 'reset' && (
            <label className="vp-label">
              Password
              <input className="vp-input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 6 characters" minLength={6} required />
            </label>
          )}

          {error && <div className="vp-card-tight pink" style={{ borderColor: 'var(--pink)', background: 'var(--pink-dim)', fontSize: 12.5 }}>{error}</div>}
          {info && <div className="vp-card-tight green" style={{ borderColor: 'var(--green)', background: 'var(--green-dim)', fontSize: 12.5 }}>{info}</div>}

          <button type="submit" disabled={busy} className={`vp-btn ${tab === 'signin' ? 'vp-btn-pink' : 'vp-btn-green'}`} style={{ marginTop: 4 }}>
            {busy ? 'Please wait…' : tab === 'signup' ? 'Create VocalPlug Account' : tab === 'signin' ? 'Sign In' : 'Send Recovery Email'}
          </button>
        </form>

        {tab === 'signin' && (
          <button type="button" className="muted" style={{ fontSize: 12, marginTop: 10, display: 'block', width: '100%' }} onClick={() => setTab('reset')}>
            Forgot password? Reset via email
          </button>
        )}

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '16px 0 12px', fontSize: 11, color: 'var(--dim)' }}>
          <span style={{ flex: 1, height: 1, background: 'var(--border)' }} />
          OR CONTINUE WITH
          <span style={{ flex: 1, height: 1, background: 'var(--border)' }} />
        </div>

        <div className="vp-grid-2" style={{ gap: 10 }}>
          <button type="button" className="vp-btn vp-btn-ghost vp-btn-sm" onClick={() => handleOAuth('google')}>
            Google Sign-In
          </button>
          <button type="button" className="vp-btn vp-btn-ghost vp-btn-sm" onClick={() => handleOAuth('apple')}>
            Apple Sign-In
          </button>
        </div>

        <p className="dim" style={{ fontSize: 11.5, margin: '14px 0 0', textAlign: 'center' }}>
          Zero fake accounts or simulated stats. In Local Mode your account is hashed with Web Crypto PBKDF2 and all recordings persist in IndexedDB. Connect Supabase in <code>.env</code> for multi-user cloud sync.
        </p>
      </div>
    </div>
  );
};
