import { FormEvent, useEffect, useRef, useState } from 'react';
import { api, Me } from '../lib/api';
import { Field, initials, Modal, useUi } from './ui';
import { ACCENTS, getTheme, saveTheme, Theme } from '../lib/theme';
import RowMenu from './RowMenu';
import { passwordProblem, PASSWORD_RULE } from '../lib/password';
import SubjectPicker from './SubjectPicker';


// Crop to a square and shrink, so the picture is stored as a small data URL in the profile row.
const shrink = (file: File) => new Promise<string>((res, rej) => {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    const s = 160, c = document.createElement('canvas');
    c.width = c.height = s;
    const m = Math.min(img.width, img.height);
    c.getContext('2d')!.drawImage(img, (img.width - m) / 2, (img.height - m) / 2, m, m, 0, 0, s, s);
    URL.revokeObjectURL(url);
    res(c.toDataURL('image/jpeg', 0.85));
  };
  img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('That file is not an image')); };
  img.src = url;
});

export function ProfileModal({ me, onClose, onSaved }: {
  me: Me; onClose: () => void; onSaved: (m: Partial<Me>) => void;
}) {
  const ui = useUi();
  const [tab, setTab] = useState<'profile' | 'subjects'>('profile');
  const [name, setName] = useState(me.full_name);
  const [pic, setPic] = useState<string | null>(me.avatar_url || null);
  const [nameErr, setNameErr] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  const pick = async (f?: File) => {
    if (!f) return;
    try { setPic(await shrink(f)); setErr(''); } catch (e: any) { setErr(e.message); }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setNameErr('Name is required');
    setNameErr(''); setErr('');
    setBusy(true);
    try {
      const saved = await api.patchMe({ full_name: name.trim(), avatar_url: pic });
      onSaved(saved);
      ui.toast.success('Profile saved');
      onClose();
    } catch (e: any) { setErr(e.message); }
    setBusy(false);
  };

  return (
    <Modal title="Edit profile" onClose={onClose}
      footer={tab === 'profile' ? <>
        <button type="button" className="ghost" onClick={onClose}>Cancel</button>
        <button type="submit" form="profform" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
      </> : <button type="button" className="ghost" onClick={onClose}>Close</button>}>
      {me.role !== 'admin' && <div className="tabs">
        <button type="button" className={tab === 'profile' ? 'on' : ''} onClick={() => setTab('profile')}>Profile</button>
        <button type="button" className={tab === 'subjects' ? 'on' : ''} onClick={() => setTab('subjects')}>My subjects</button>
      </div>}
      {tab === 'subjects' ? <MySubjects me={me} /> : <form id="profform" onSubmit={submit} noValidate>
        {err && <div className="alert error">{err}</div>}
        <div className="row" style={{ marginBottom: 16 }}>
          {pic ? <img className="pfp" src={pic} alt="" /> : <span className="pfp">{initials(name)}</span>}
          <input ref={file} type="file" accept="image/*" hidden onChange={(e) => pick(e.target.files?.[0])} />
          <RowMenu items={[
            { label: 'Upload photo', onClick: () => file.current?.click() },
            ...(pic ? [{ label: 'Remove photo', danger: true, onClick: () => setPic(null) }] : []),
          ]} />
        </div>
        <div className="fields" style={{ gridTemplateColumns: '1fr' }}>
          <Field label="Full name *" error={nameErr}><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Email"><input type="email" value={me.email || ''} disabled readOnly /></Field>
          <small className="muted">Change your email in Settings under Security.</small>
        </div>
      </form>}
    </Modal>
  );
}
function MySubjects({ me }: { me: Me }) {
  const ui = useUi();
  const [all, setAll] = useState<any[]>([]);
  const [val, setVal] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    Promise.all([api.action('subject_catalog', {}), api.action('proctor_subjects', { proctor_id: me.id })])
      .then(([s, v]: any) => { setAll(s); setVal(v); }).catch((e: any) => ui.toast.error(e.message));
  }, []);
  const save = async () => {
    setBusy(true);
    try { await api.action('set_proctor_subjects', { proctor_id: me.id, codes: val }); ui.toast.success('Subjects saved'); }
    catch (e: any) { ui.toast.error(e.message); }
    setBusy(false);
  };
  return <>
    <p className="muted" style={{ marginTop: 0 }}>You will never be assigned to sections that include these subjects.</p>
    {val ? <SubjectPicker subjects={all} value={val} onChange={setVal} /> : <p className="muted">Loading…</p>}
    <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
      <button disabled={busy || !val} onClick={save}>{busy ? 'Saving…' : 'Save subjects'}</button>
    </div>
  </>;
}

function ChangeEmailForm({ me, onChanged }: { me: Me; onChanged: (email: string) => void }) {
  const ui = useUi();
  const [step, setStep] = useState<'form' | 'code'>('form');
  const [cur, setCur] = useState('');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [wait, setWait] = useState(0);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const sendCode = async () => { await api.otp({ action: 'send', purpose: 'email', email: email.trim(), current: cur }); setWait(45); };

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr('');
    if (step === 'form') {
      const next = email.trim().toLowerCase();
      if (!cur) return setErr('Enter your current password');
      if (!/^\S+@\S+\.\S+$/.test(next)) return setErr('Enter a valid email address');
      if (next === (me.email || '').toLowerCase()) return setErr('That is already your email');
      setBusy(true);
      try { await sendCode(); setStep('code'); } catch (x: any) { setErr(x.message); }
      setBusy(false); return;
    }
    if (!/^\d{6}$/.test(code)) return setErr('Enter the 6-digit code');
    setBusy(true);
    try {
      const r: any = await api.otp({ action: 'change_email', email: email.trim(), code });
      ui.toast.success('Email changed. Use it the next time you sign in.');
      onChanged(r.email);
    } catch (x: any) { setErr(x.message); }
    setBusy(false);
  };

  return (
    <form onSubmit={submit} noValidate>
      {err && <div className="alert error">{err}</div>}
      <div className="fields" style={{ gridTemplateColumns: '1fr' }}>
        {step === 'form' ? <>
          <Field label="Current email"><input value={me.email || ''} disabled readOnly /></Field>
          <Field label="New email"><input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          <Field label="Current password"><input type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} /></Field>
        </> : <>
          <p className="muted" style={{ margin: 0 }}>We sent a 6-digit code to {email}. Enter it to confirm.</p>
          <Field label="Verification code">
            <input inputMode="numeric" maxLength={6} autoFocus value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
          </Field>
        </>}
      </div>
      <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
        {step === 'code' && <button type="button" className="ghost" disabled={wait > 0 || busy}
          onClick={() => sendCode().catch((x) => setErr(x.message))}>{wait > 0 ? `Resend in ${wait}s` : 'Resend code'}</button>}
        <button type="submit" disabled={busy}>{busy ? 'Please wait…' : step === 'form' ? 'Send code' : 'Change email'}</button>
      </div>
    </form>
  );
}

export function SettingsModal({ me, onClose, onEmailChanged }: { me: Me; onClose: () => void; onEmailChanged: (email: string) => void }) {
  const ui = useUi();
  const [cur, setCur] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'form' | 'code'>('form');
  const [wait, setWait] = useState(0);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<'password' | 'theme' | 'calendar'>('password');
  const [theme, setTheme] = useState<Theme>(getTheme);
  const changeTheme = (next: Theme) => { setTheme(next); saveTheme(next); };

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const sendCode = async () => {
    await api.otp({ action: 'send', purpose: 'password', current: cur });
    setWait(45);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    if (step === 'form') {
      if (!me.email) return setErr('Your account has no email on file. Ask an admin.');
      if (!cur) return setErr('Enter your current password');
      const bad = passwordProblem(pw);
      if (bad) return setErr(bad);
      if (pw !== pw2) return setErr('The two new passwords do not match');
      if (pw === cur) return setErr('Choose a password different from the current one');
      setBusy(true);
      try { await sendCode(); setStep('code'); } catch (e: any) { setErr(e.message); }
      setBusy(false);
      return;
    }
    if (!/^\d{6}$/.test(code)) return setErr('Enter the 6-digit code');
    setBusy(true);
    try {
      await api.otp({ action: 'change_password', code, password: pw });
      ui.toast.success('Password changed');
      onClose();
    } catch (e: any) { setErr(e.message); }
    setBusy(false);
  };

  return (
    <Modal title="Settings" onClose={onClose} footer={<button type="button" className="ghost" onClick={onClose}>Close</button>}>
      <div className="tabs">
        <button type="button" className={tab === 'password' ? 'on' : ''} onClick={() => setTab('password')}>Security</button>
        <button type="button" className={tab === 'theme' ? 'on' : ''} onClick={() => setTab('theme')}>Theme</button>
        <button type="button" className={tab === 'calendar' ? 'on' : ''} onClick={() => setTab('calendar')}>Calendar</button>
      </div>

      {tab === 'theme' && <>
        <h4 className="sechead" style={{ marginTop: 0, borderBottom: 'none' }}>Color mode</h4>
        <div className="theme-modes" role="radiogroup" aria-label="Color mode">
          {(['light', 'dark', 'system'] as const).map((mode) => <label key={mode} className="theme-mode">
            <input type="radio" name="theme-mode" checked={theme.mode === mode} onChange={() => changeTheme({ ...theme, mode })} />
            <span>{mode[0].toUpperCase() + mode.slice(1)}</span>
          </label>)}
        </div>
        <h4 className="sechead" style={{ borderBottom: 'none' }}>Theme colour</h4>
        <div className="swatches" aria-label="Theme colour">
          {Object.entries(ACCENTS).map(([name, colors]) => <button key={name} type="button"
            className={`swatch ${theme.accent === name ? 'on' : ''}`} title={name} aria-label={`${name} theme colour`}
            style={{ background: colors[0] }} onClick={() => changeTheme({ ...theme, accent: name })} />)}
        </div>
      </>}

      {tab === 'calendar' && <CalendarTab role={me.role} />}

      {tab === 'password' && (
        <>
          <details className="fold" style={{ border: '1px solid var(--line)', borderRadius: 12, padding: '12px 14px', marginBottom: 10 }}>
            <summary style={{ fontWeight: 600 }}>
              <span style={{ flex: 1 }}>Change email</span>
              <span className="chev" />
            </summary>
            <ChangeEmailForm me={me} onChanged={onEmailChanged} />
          </details>
          <details className="fold" style={{ border: '1px solid var(--line)', borderRadius: 12, padding: '12px 14px' }}>
            <summary style={{ fontWeight: 600 }}>
              <span style={{ flex: 1 }}>Change password</span>
              <span className="chev" />
            </summary>
            <form id="pwform" onSubmit={submit} noValidate>
              {err && <div className="alert error">{err}</div>}
              {step === 'form' ? (
                <div className="fields" style={{ gridTemplateColumns: '1fr' }}>
                  <Field label="Current password"><input type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} /></Field>
                  <Field label="New password"><input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
                  <small className="muted">{PASSWORD_RULE}</small>
                  <Field label="Confirm new password"><input type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></Field>
                </div>
              ) : (
                <div className="fields" style={{ gridTemplateColumns: '1fr' }}>
                  <p className="muted" style={{ margin: 0 }}>We sent a 6-digit code to {me.email}. Enter it to confirm the change.</p>
                  <Field label="Verification code">
                    <input inputMode="numeric" maxLength={6} autoFocus value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
                  </Field>
                </div>
              )}
              <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
                {step === 'code' && <button type="button" className="ghost" disabled={wait > 0 || busy}
                  onClick={() => sendCode().catch((e) => setErr(e.message))}>{wait > 0 ? `Resend in ${wait}s` : 'Resend code'}</button>}
                <button type="submit" disabled={busy}>{busy ? 'Please wait…' : step === 'form' ? 'Send code' : 'Change password'}</button>
              </div>
            </form>
          </details>
        </>
      )}
    </Modal>
  );
}

function CalendarTab({ role }: { role: string }) {
  const ui = useUi();
  const [st, setSt] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState('');
  const load = async () => {
    setLoadError('');
    try { setSt(await api.get('calendar')); }
    catch { setLoadError('Could not load Calendar settings. Please try again.'); }
  };
  useEffect(() => { load(); }, []);
  const run = async (action: string, ok: string) => {
    setBusy(true);
    try { await api.post('calendar', { action }); ui.toast.success(ok); await load(); }
    catch (e: any) { ui.toast.error(e.message); }
    setBusy(false);
  };
  const connect = async () => {
    setBusy(true);
    try {
      const result = await api.post('calendar', { action: 'connect' });
      window.location.assign(result.url);
    } catch (e: any) {
      ui.toast.error(e.message);
      setBusy(false);
    }
  };
  if (loadError) return <><div className="alert error">{loadError}</div><button disabled={busy} onClick={load}>Retry</button></>;
  if (!st) return <p className="muted">Loading…</p>;
  return <>
    <p className="muted" style={{ marginTop: 0 }}>
      {role === 'admin' ? 'Every exam period is added to your Google Calendar.'
        : role === 'head' ? 'Exam periods of your department are added to your Google Calendar.'
        : 'Your assigned and accepted exams are added to your Google Calendar.'}{' '}
      Generated schedules are marked tentative. Approval confirms them, and later changes sync automatically.
    </p>
    {!st.configured && <div className="alert error">Google Calendar is not set up on the server yet. Ask the administrator.</div>}
    {st.connected ? <>
      <div className="alert ok">Connected{st.email ? ` as ${st.email}` : ''}.</div>
      {st.needs_reconnect && <div className="alert error">Reconnect to upgrade your previous Calendar authorization.</div>}
      {st.last_sync_error && <div className="alert error">{st.last_sync_error}</div>}
      {st.last_sync_at && <p className="muted">Last successful sync: {new Date(st.last_sync_at).toLocaleString('en-PH', { timeZone: 'Asia/Manila' })}</p>}
      <div className="row">
      <button disabled={busy || !st.configured || st.needs_reconnect} onClick={() => run('sync', 'Calendar synced')}>Sync now</button>
      <button className="ghost" disabled={busy || !st.configured} onClick={connect}>Reconnect</button>
      <button className="ghost red" disabled={busy || !st.configured} onClick={async () => { if (await ui.confirm({ title: 'Disconnect Google Calendar?', message: 'Remove future Accord events and stop synchronization?', confirmLabel: 'Disconnect' })) await run('disconnect', 'Google Calendar disconnected'); }}>Disconnect</button>
      <button className="ghost sm" disabled={busy || !st.configured} onClick={async () => { if (await ui.confirm({ title: 'Disconnect and keep events?', message: 'Accord will forget this connection. Existing calendar events remain and must be removed manually; reconnecting may create duplicates.', confirmLabel: 'Disconnect' })) await run('disconnect_keep', 'Disconnected; existing events were kept'); }}>Disconnect, keep events</button>
    </div></> : <button disabled={busy || !st.configured} onClick={connect}>Sync to Google Calendar</button>}
  </>;
}
