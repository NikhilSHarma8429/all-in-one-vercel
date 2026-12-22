import { useEffect, useRef, useState, type FormEvent } from 'react';
import { LIMITS } from '@aio/shared/constants';
import type { AppInfo, User } from '@aio/shared/protocol';
import { api, messageOf } from '../lib/api.ts';

interface GoogleId { accounts: { id: { initialize(o: object): void; renderButton(el: HTMLElement, o: object): void } } }
declare global { interface Window { google?: GoogleId } }

let loading: Promise<void> | null = null;
/** Adds Google's script once, however many buttons are shown. */
const loadGoogle = () => loading ??= new Promise<void>((resolve, reject) => {
  const script = document.createElement('script');
  script.src = 'https://accounts.google.com/gsi/client';
  script.onload = () => resolve();
  script.onerror = () => { loading = null; script.remove(); reject(new Error('blocked')); };
  document.head.append(script);
});

export function GoogleButton({ clientId, onUser, onError }: { clientId: string; onUser(u: User): void; onError(m: string): void }) {
  const box = useRef<HTMLDivElement>(null);
  const handlers = useRef({ onUser, onError });
  handlers.current = { onUser, onError };
  useEffect(() => {
    let gone = false;
    const show = () => {
      if (gone || !box.current || !window.google) return;
      window.google.accounts.id.initialize({
        client_id: clientId,
        callback: ({ credential }: { credential: string }) =>
          api.google(credential).then((r) => handlers.current.onUser(r.user), (e) => handlers.current.onError(messageOf(e))),
      });
      window.google.accounts.id.renderButton(box.current, { theme: 'filled_black', size: 'large', shape: 'pill', text: 'continue_with' });
    };
    loadGoogle().then(show, () => { if (!gone) handlers.current.onError("Google sign-in couldn't load. An ad blocker may be stopping it."); });
    return () => { gone = true; };
  }, [clientId]);
  return <div className="google" ref={box} />;
}

/** Pick a name (guest) or use Google. */
export function SignIn({ info, action, googleOnly, onUser }: { info: AppInfo; action: string; googleOnly?: boolean; onUser(u: User): void }) {
  const [name, setName] = useState(info.user?.name ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setError('Enter a name first.');
    setBusy(true); setError('');
    try { onUser((await api.guest(name)).user); } catch (err) { setError(messageOf(err)); setBusy(false); }
  };
  return (
    <div className="stack">
      {info.googleClientId && <GoogleButton clientId={info.googleClientId} onUser={onUser} onError={setError} />}
      {!googleOnly && (
        <form className="stack" onSubmit={submit}>
          <label htmlFor="name">{info.googleClientId ? 'Or join with just a name' : 'Your name'}</label>
          <div className="row">
            <input id="name" value={name} maxLength={LIMITS.name} autoComplete="nickname" onChange={(e) => setName(e.target.value)} />
            <button className="primary" disabled={busy}>{action}</button>
          </div>
        </form>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
