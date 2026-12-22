import { useCallback, useEffect, useState } from 'react';
import type { AppInfo, User } from '@aio/shared/protocol';
import { api, messageOf } from './lib/api.ts';
import { Home } from './components/Home.tsx';
import { RoomPage } from './components/RoomPage.tsx';

const BASE = import.meta.env.BASE_URL;
const roomFromPath = () => /^r\/([a-z0-9]{4,12})\/?$/i.exec(location.pathname.slice(BASE.length))?.[1]?.toLowerCase() ?? null;
export const roomLink = (code: string) => `${location.origin}${BASE}r/${code}`;

export function App() {
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [error, setError] = useState('');
  const [code, setCode] = useState(roomFromPath);

  const load = useCallback(() => { setError(''); api.me().then(setInfo, (e) => setError(messageOf(e))); }, []);
  useEffect(() => {
    load();
    const onPop = () => setCode(roomFromPath());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [load]);

  const go = (next: string | null) => {
    history.pushState(null, '', next ? `${BASE}r/${next}` : BASE);
    setCode(next);
  };
  const setUser = (user: User | null) => setInfo((i) => i && { ...i, user });

  if (error) return <main className="center"><h1>Can't connect</h1><p>{error}</p><button className="primary" onClick={load}>Try again</button></main>;
  if (!info) return <main className="center" aria-busy="true"><p className="muted">Loading…</p></main>;
  return code
    ? <RoomPage key={code} code={code} info={info} setUser={setUser} goHome={() => go(null)} />
    : <Home info={info} setUser={setUser} openRoom={go} />;
}
