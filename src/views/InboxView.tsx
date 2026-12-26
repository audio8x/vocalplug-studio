import React, { useState } from 'react';
import { Bell, CheckCheck, Flag, Music2, Plus, Send, ShieldAlert } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { formatRelativeTime } from '../lib/localDb';

export const InboxView: React.FC = () => {
  const {
    user, data, startConversation, sendMessage, markConvoRead,
    markNotificationsRead, toggleBlock, submitReport, toast,
    setActiveProjectId, setMainTab,
  } = useApp();

  const [tab, setTab] = useState<'dms' | 'requests' | 'notifications'>('dms');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [newHandles, setNewHandles] = useState('');
  const [groupTitle, setGroupTitle] = useState('');
  const [msgDraft, setMsgDraft] = useState('');
  const [attachSongId, setAttachSongId] = useState('');
  const [attachProjId, setAttachProjId] = useState('');
  const [showNew, setShowNew] = useState(false);

  if (!user) return null;

  const myConvos = data.conversations.filter((c) => c.memberIds.includes(user.id));
  const inboxConvos = myConvos.filter((c) => !c.isRequestFor.includes(user.id));
  const requestConvos = myConvos.filter((c) => c.isRequestFor.includes(user.id));
  const activeList = tab === 'requests' ? requestConvos : inboxConvos;
  const activeConvo = myConvos.find((c) => c.id === selectedId) || activeList[0] || null;
  const convoMsgs = activeConvo ? data.messages.filter((m) => m.conversationId === activeConvo.id) : [];
  const myNotifs = data.notifications.filter((n) => n.userId === user.id);

  const convoName = (c: typeof activeConvo) => {
    if (!c) return '';
    if (c.title) return c.title;
    const others = c.memberIds.filter((id) => id !== user.id).map((id) => data.profiles.find((p) => p.id === id)?.username || 'user');
    return others.map((u) => `@${u}`).join(', ') || 'Conversation';
  };

  return (
    <div>
      <div className="vp-page-head">
        <div>
          <h1>Inbox &amp; <span className="pink">Collab</span></h1>
          <p>Private DMs, group sessions, project invites, read receipts, and real-time notifications.</p>
        </div>
        <button type="button" className="vp-btn vp-btn-green vp-btn-sm" onClick={() => setShowNew((v) => !v)}>
          <Plus size={14} /> New Chat
        </button>
      </div>

      {showNew && (
        <form className="vp-card" style={{ marginBottom: 14, borderColor: 'var(--green-border)', display: 'flex', flexDirection: 'column', gap: 10 }} onSubmit={(e) => {
          e.preventDefault();
          const handles = newHandles.split(',').map((s) => s.trim()).filter(Boolean);
          const res = startConversation(handles, groupTitle, handles.length > 1);
          if (typeof res === 'string') toast(res, 'pink');
          else { setSelectedId(res.id); setShowNew(false); setNewHandles(''); setGroupTitle(''); toast('Conversation started', 'green'); }
        }}>
          <div className="vp-grid-2" style={{ gap: 10 }}>
            <input className="vp-input" placeholder="@username (comma-separated for group)" value={newHandles} onChange={(e) => setNewHandles(e.target.value)} required />
            <input className="vp-input" placeholder="Group name (optional)" value={groupTitle} onChange={(e) => setGroupTitle(e.target.value)} />
          </div>
          <button type="submit" className="vp-btn vp-btn-green vp-btn-sm" style={{ alignSelf: 'flex-start' }}>Start Conversation</button>
        </form>
      )}

      <div className="vp-tabs" style={{ marginBottom: 14 }}>
        <button type="button" className={`vp-tab ${tab === 'dms' ? 'active-green' : ''}`} onClick={() => setTab('dms')}>Messages ({inboxConvos.length})</button>
        <button type="button" className={`vp-tab ${tab === 'requests' ? 'active-pink' : ''}`} onClick={() => setTab('requests')}>Requests ({requestConvos.length})</button>
        <button type="button" className={`vp-tab ${tab === 'notifications' ? 'active-pink' : ''}`} onClick={() => { setTab('notifications'); markNotificationsRead(); }}>
          <Bell size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} /> Notifications ({myNotifs.filter((n) => !n.isRead).length})
        </button>
      </div>

      {tab === 'notifications' ? (
        myNotifs.length === 0 ? (
          <div className="vp-empty"><strong>No notifications yet.</strong>Follows, messages, and collaboration invites will appear here.</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {myNotifs.map((n) => (
              <div key={n.id} className="vp-card-tight" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <div>
                  <span className={`vp-chip ${n.kind === 'collab_invite' ? 'pink' : 'green'} mono`} style={{ marginRight: 8 }}>{n.kind}</span>
                  {n.message}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {n.kind === 'collab_invite' && n.refId && (
                    <button
                      type="button"
                      className="vp-btn vp-btn-green-out vp-btn-sm"
                      onClick={() => { setActiveProjectId(n.refId!); setMainTab('studio'); }}
                    >
                      Open Studio
                    </button>
                  )}
                  <span className="dim mono" style={{ fontSize: 11 }}>{formatRelativeTime(n.createdAt)}</span>
                </div>
              </div>
            ))}
          </div>
        )
      ) : activeList.length === 0 ? (
        <div className="vp-empty">
          <strong>{tab === 'requests' ? 'No message requests.' : 'No conversations yet.'}</strong>
          <p style={{ margin: '0 0 12px' }}>Start a DM or group chat with another registered @username to share beats, projects, and collab invites.</p>
          <button type="button" className="vp-btn vp-btn-green vp-btn-sm" onClick={() => setShowNew(true)}>New Message</button>
        </div>
      ) : (
        <div className="vp-studio-split">
          <div className="vp-card" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {activeList.map((c) => (
              <button
                key={c.id}
                type="button"
                className="vp-card-tight"
                style={{ textAlign: 'left', borderColor: activeConvo?.id === c.id ? 'var(--green)' : 'var(--border)' }}
                onClick={() => { setSelectedId(c.id); markConvoRead(c.id); }}
              >
                <strong style={{ display: 'block', fontSize: 13 }}>{convoName(c)}</strong>
                <span className="dim mono" style={{ fontSize: 11 }}>{c.isGroup ? 'Group · ' : ''}{c.memberIds.length} members</span>
              </button>
            ))}
          </div>

          {activeConvo && (
            <div className="vp-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border)', paddingBottom: 8 }}>
                <strong>{convoName(activeConvo)}</strong>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" className="vp-btn vp-btn-ghost vp-btn-sm" onClick={() => {
                    const other = activeConvo.memberIds.find((id) => id !== user.id);
                    if (other) toggleBlock(other);
                  }}><ShieldAlert size={13} /> Block</button>
                  <button type="button" className="vp-btn vp-btn-danger vp-btn-sm" onClick={() => submitReport('message', activeConvo.id, 'Reported conversation from inbox')}>
                    <Flag size={13} /> Report
                  </button>
                </div>
              </div>

              <div style={{ minHeight: 180, maxHeight: 340, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
                {convoMsgs.length === 0 ? <span className="dim">Say hi or share a recording project!</span> : convoMsgs.map((m) => {
                  const mine = m.senderId === user.id;
                  return (
                    <div key={m.id} style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '82%' }}>
                      <div className="vp-card-tight" style={{ background: mine ? 'var(--green-dim)' : 'var(--bg-deep)', borderColor: mine ? 'var(--green-border)' : 'var(--border)' }}>
                        <div className="mono dim" style={{ fontSize: 10 }}>@{m.senderUsername} · {formatRelativeTime(m.createdAt)}</div>
                        {m.body && <div style={{ fontSize: 13 }}>{m.body}</div>}
                        {m.attachmentType && (
                          m.attachmentType === 'project' && m.attachmentRefId ? (
                            <button
                              type="button"
                              className="vp-chip pink mono"
                              style={{ marginTop: 4 }}
                              onClick={() => { setActiveProjectId(m.attachmentRefId!); setMainTab('studio'); }}
                            >
                              <Music2 size={11} /> Open Project: {m.attachmentLabel}
                            </button>
                          ) : (
                            <div className="vp-chip pink mono" style={{ marginTop: 4 }}><Music2 size={11} /> {m.attachmentType}: {m.attachmentLabel}</div>
                          )
                        )}
                        {mine && <div className="dim" style={{ fontSize: 10, textAlign: 'right', marginTop: 2 }}><CheckCheck size={11} style={{ verticalAlign: 'middle' }} /> Read</div>}
                      </div>
                    </div>
                  );
                })}
              </div>

              <form style={{ display: 'flex', flexDirection: 'column', gap: 6 }} onSubmit={(e) => {
                e.preventDefault();
                const song = data.songs.find((s) => s.id === attachSongId);
                const proj = data.projects.find((p) => p.id === attachProjId);
                sendMessage(
                  activeConvo.id,
                  msgDraft,
                  song ? { attachmentType: 'song', attachmentRefId: song.id, attachmentLabel: song.title }
                    : proj ? { attachmentType: 'project', attachmentRefId: proj.id, attachmentLabel: proj.title }
                    : undefined
                );
                setMsgDraft(''); setAttachSongId(''); setAttachProjId('');
              }}>
                <div className="vp-grid-2" style={{ gap: 6 }}>
                  <select className="vp-select" style={{ fontSize: 12 }} value={attachSongId} onChange={(e) => { setAttachSongId(e.target.value); setAttachProjId(''); }}>
                    <option value="">Attach Song…</option>
                    {data.songs.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
                  </select>
                  <select className="vp-select" style={{ fontSize: 12 }} value={attachProjId} onChange={(e) => { setAttachProjId(e.target.value); setAttachSongId(''); }}>
                    <option value="">Share Project…</option>
                    {data.projects.filter((p) => p.ownerId === user.id).map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
                  </select>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input className="vp-input" placeholder="Write a message…" value={msgDraft} onChange={(e) => setMsgDraft(e.target.value)} />
                  <button type="submit" className="vp-btn vp-btn-pink vp-btn-sm"><Send size={15} /></button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
