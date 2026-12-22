import { useState, type FormEvent } from 'react';
import { LIMITS } from '@aio/shared/constants';
import type { AppInfo, User } from '@aio/shared/protocol';
import { api, messageOf } from '../lib/api.ts';
import { SignIn } from './SignIn.tsx';

export function Home({ info, setUser, openRoom }: { info: AppInfo; setUser(u: User | null): void; openRoom(code: string): void }) {
  const { user } = info;
  const canCreate = !!user && (!user.guest || info.guestsCanCreate);
  const [name, setName] = useState('');
  const [link, setLink] = useState('');
  const [error, setError] = useState('');
  const [joinError, setJoinError] = useState('');
  const [busy, setBusy] = useState(false);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { openRoom((await api.createRoom(name.trim() || `${user!.name}'s room`.slice(0, LIMITS.roomName))).code); }
    catch (err) { setError(messageOf(err)); setBusy(false); }
  };
  const join = async (e: FormEvent) => {
    e.preventDefault();
    const code = link.trim().replace(/\/$/, '').split('/').pop()!.toLowerCase();
    if (!code) return setJoinError('Paste a room link or code first.');
    try { openRoom((await api.room(code)).code); } catch (err) { setJoinError(messageOf(err)); }
  };
  const logout = () => void api.logout().then(() => setUser(null), (e) => setError(messageOf(e)));

  return (
    <div className="home">
      <header className="bar">
        <span className="brand">All In One</span>
        {user && <span className="who">{user.name}<button className="quiet" onClick={logout}>Sign out</button></span>}
      </header>
      <main>
        <div className="pitch">
          <h1>Press play once.<br />Everyone's watching.</h1>
          <p>Open a room, send the link, and watch YouTube together. Play, pause and skip happen for everybody at the same moment.</p>
        </div>
        <div className="doors">
          <section>
            <h2>Start a room</h2>
            {canCreate ? (
              <form className="stack" onSubmit={create}>
                <label htmlFor="room">Room name</label>
                <div className="row">
                  <input id="room" value={name} maxLength={LIMITS.roomName} placeholder={`${user.name}'s room`} onChange={(e) => setName(e.target.value)} />
                  <button className="primary" disabled={busy}>Create room</button>
                </div>
                {error && <p className="error" role="alert">{error}</p>}
              </form>
            ) : <SignIn info={info} action="Continue" googleOnly={!info.guestsCanCreate} onUser={setUser} />}
          </section>
          <section>
            <h2>Join a room</h2>
            <form className="stack" onSubmit={join}>
              <label htmlFor="link">Room link or code</label>
              <div className="row">
                <input id="link" value={link} autoComplete="off" onChange={(e) => setLink(e.target.value)} />
                <button>Join</button>
              </div>
              {joinError && <p className="error" role="alert">{joinError}</p>}
            </form>
          </section>
        </div>
      </main>
    </div>
  );
}
