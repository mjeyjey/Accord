import { FormEvent, ReactNode, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import Icon from './icons';

interface Msg { role: 'user' | 'assistant'; content: string; links?: { label: string; to: string }[]; error?: boolean; sources?: string[]; ask?: string; vote?: 'up' | 'down'; noInfo?: boolean }
interface Chat { id: string; title: string; updated: number; msgs: Msg[] }

const SUGGEST: Record<string, string[]> = {
  manager: ['How many proctors are available today?', 'Which sections are still pending a proctor or room?', 'Any proctor emergencies?', 'How do I generate a schedule?', 'Which exams could not be placed?', 'Pending account requests'],
  proctor: ['What is my next exam?', 'Which open assignments can I accept?', 'How do I add my availability?', 'How do I flag an emergency?', 'How many hours before the exam can I accept?'],
};
const MAX_CHATS = 30;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const loadChats = (key: string): Chat[] => {
  try { const l = JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(l) ? l : []; } catch { return []; }
};
const ago = (t: number) => {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'Just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} hr ago`;
  return `${Math.floor(s / 86400)} day(s) ago`;
};

// Turns the assistant's plain text into headings, a card per list item, and small detail lines.
function Rich({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let items: { head: string; sub: string[] }[] = [];
  const flush = () => {
    if (!items.length) return;
    out.push(<ul key={out.length}>{items.map((it, i) => (
      <li key={i} className={it.sub.length ? 'has-sub' : ''}>
        <span>{it.head}</span>{it.sub.map((s, j) => <small key={j}>{s}</small>)}
      </li>))}</ul>);
    items = [];
  };
  for (const raw of text.split('\n')) {
    if (!raw.trim()) { flush(); continue; }
    if (/^[-•*] /.test(raw)) items.push({ head: raw.slice(2).trim(), sub: [] });
    else if (/^\s+\S/.test(raw) && items.length) items[items.length - 1].sub.push(raw.trim());
    else {
      flush();
      const t = raw.trim();
      out.push(t.endsWith(':') ? <h5 key={out.length}>{t}</h5> : <p key={out.length}>{t}</p>);
    }
  }
  flush();
  return <>{out}</>;
}

export default function AssistantPanel({ open, role, userId, onClose, onGo }: {
  open: boolean; role: string; userId: string; onClose: () => void; onGo: (to: string) => void;
}) {
  const KEY = `accord-chats-${userId}`;
  const [chats, setChats] = useState<Chat[]>(() => loadChats(KEY));
  const [activeId, setActiveId] = useState<string | null>(null);
  const [view, setView] = useState<'chat' | 'history'>('chat');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const msgs = chats.find((c) => c.id === activeId)?.msgs || [];
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(chats)); } catch { /* storage full or blocked */ } }, [chats]);
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth' }); }, [msgs.length, busy, activeId, view]);

  const save = (id: string, list: Msg[]) => setChats((l) => {
    const old = l.find((c) => c.id === id);
    const title = old?.title || list.find((m) => m.role === 'user')?.content.slice(0, 50) || 'New chat';
    return [{ id, title, updated: Date.now(), msgs: list }, ...l.filter((c) => c.id !== id)].slice(0, MAX_CHATS);
  });

  const send = async (q = text) => {
    q = q.trim();
    if (!q || busy) return;
    const id = activeId || uid();
    if (!activeId) setActiveId(id);
    const next: Msg[] = [...msgs, { role: 'user', content: q }];
    save(id, next); setText(''); setBusy(true);
    try {
      const r = await api.assistant(next.map(({ role: msgRole, content }) => ({ role: msgRole, content })));
      save(id, [...next, { role: 'assistant', content: r.reply, links: r.links, sources: r.sources, noInfo: r.noInfo, ask: q }]);
    } catch (e: any) {
      save(id, [...next, { role: 'assistant', content: e.message || 'Something went wrong.', error: true }]);
    }
    setBusy(false);
  };
  const submit = (e: FormEvent) => { e.preventDefault(); send(); };
  const newChat = () => { setActiveId(null); setView('chat'); setText(''); };
  const remove = (id: string) => { setChats((l) => l.filter((c) => c.id !== id)); if (id === activeId) setActiveId(null); };
  const rate = (i: number, helpful: boolean) => {
    const m = msgs[i];
    if (!activeId || !m) return;
    save(activeId, msgs.map((x, j) => (j === i ? { ...x, vote: helpful ? 'up' : 'down' } : x)));
    api.post('assistant', { feedback: { question: m.ask, answer: m.content, helpful, sources: m.sources } }).catch(() => {});
  };

  return (
    <div className={`notifpanel ${open ? 'open' : ''}`} aria-hidden={!open}>
      <div className="np-head">
        <h3>{view === 'history' ? 'Previous conversations' : 'Assistant'}</h3>
        {view === 'history'
          ? <button className="ghost sm" onClick={() => setView('chat')}>Back</button>
          : <>
              <button className="ghost sm" onClick={() => setView('history')}>History{chats.length ? ` (${chats.length})` : ''}</button>
              <button className="ghost sm" disabled={!msgs.length} onClick={newChat}>New chat</button>
            </>}
        <button type="button" className="x" onClick={onClose} aria-label="Close assistant">×</button>
      </div>
      {view === 'history' ? (
        <div className="np-list">
          <button className="sm" onClick={newChat}>+ Start a new chat</button>
          {!chats.length && <p className="muted" style={{ padding: 8 }}>No previous conversations yet.</p>}
          {chats.map((c) => (
            <div key={c.id} style={{ display: 'flex', gap: 6, alignItems: 'stretch' }}>
              <button className="nitem" style={{ flex: 1 }} onClick={() => { setActiveId(c.id); setView('chat'); }}>
                <span className="ntext"><b>{c.title}</b><small>{ago(c.updated)} · {c.msgs.filter((m) => m.role === 'user').length} question(s)</small></span>
              </button>
              <button className="ghost red sm" onClick={() => remove(c.id)} aria-label="Delete conversation">Delete</button>
            </div>
          ))}
        </div>
      ) : (
        <>
          <details className="scope" open={!msgs.length}>
            <summary>What I can and can’t do</summary>
            <p><b>I can</b> look up {role === 'proctor' ? 'your own schedule, availability and open assignments' : role === 'head' ? 'schedules, rooms, proctors and requests of your department' : 'schedules, rooms, proctors, emergencies and requests across all departments'}, and explain how to use Accord.</p>
            <p><b>I can’t</b> change, add or delete anything, see data your role isn’t allowed to see, or answer questions outside Accord.</p>
            <p>Every answer shows its source: live Accord data or the built-in guide. If I don’t have the information, I’ll say so and tell you who to contact.</p>
          </details>
          <div className="np-list chat">
            {!msgs.length && (
              <div className="sugg">
                <p className="muted" style={{ margin: '4px 2px' }}>Ask about your data or how to use Accord.</p>
                {SUGGEST[role === 'proctor' ? 'proctor' : 'manager'].map((s) => (
                  <button key={s} className="ghost sm" onClick={() => send(s)}>{s}</button>
                ))}
              </div>
            )}
            {msgs.map((m, i) => (
              <div key={i} className={`msg ${m.role === 'user' ? 'user' : 'bot'} ${m.error ? 'err' : ''}`}>
                {m.role === 'user' || m.error ? m.content : <Rich text={m.content} />}
                {!!m.links?.length && (
                  <div className="msglinks">
                    {m.links.map((l) => <button key={l.to} className="ghost sm" onClick={() => onGo(l.to)}>{l.label} ›</button>)}
                  </div>
                )}
                {m.role === 'assistant' && !m.error && <div className="msgmeta">
                  {!!m.sources?.length && <small>Source: {m.sources.join(' · ')}</small>}
                  {m.vote ? <small>Thanks for your feedback.</small> : <span className="fb"><small>Was this helpful?</small>
                    <button className="ghost sm" onClick={() => rate(i, true)}>Helpful</button>
                    <button className="ghost sm" onClick={() => rate(i, false)}>Not helpful</button></span>}
                </div>}
              </div>
            ))}
            {busy && <div className="msg bot muted">Thinking…</div>}
            <div ref={end} />
          </div>
          <form className="chatform" onSubmit={submit}>
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Ask something…" maxLength={500} />
            <button type="submit" className="iconbtn" disabled={busy || !text.trim()} aria-label="Send"><Icon name="send" size={16} /></button>
          </form>
        </>
      )}
    </div>
  );
}
