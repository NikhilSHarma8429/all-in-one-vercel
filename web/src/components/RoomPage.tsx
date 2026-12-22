import { useEffect, useState, useSyncExternalStore } from 'react';
import type { AppInfo, User } from '@aio/shared/protocol';
import { roomLink } from '../App.tsx';
import { api, messageOf } from '../lib/api.ts';
import { RoomConnection, type Status } from '../lib/connection.ts';
import { Chat } from './Chat.tsx';
import { People } from './People.tsx';
import { Player } from './Player.tsx';
import { Queue } from './Queue.tsx';
import { SignIn } from './SignIn.tsx';

interface Props { code: string; info: AppInfo; setUser(u: User | null): void; goHome(): void }

/** Asks for a name, then waits for a click. That click also lets the browser play sound. */
export function RoomPage(props: Props) {
  const { code, info, setUser, goHome } = props;
  const [entered, setEntered] = useState(false);
  const [room, setRoom] = useState<{ name: string; online: number } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { api.room(code).then(setRoom, (e) => setError(messageOf(e))); }, [code]);
  useEffect(() => { document.title = room ? `${room.name} · All In One` : 'All In One'; return () => { document.title = 'All In One'; }; }, [room]);

  if (error) return <Message title="Can't open this room" text={error} goHome={goHome} />;
  if (!room) return <main className="center" aria-busy="true"><p className="muted">Finding the room…</p></main>;
  if (entered && info.user) return <LiveRoom {...props} signedOut={() => { setUser(null); setEntered(false); }} />;
  return (
    <main className="center lobby">
      <h1>{room.name}</h1>
      <p className="muted">{room.online === 0 ? 'Nobody is here yet.' : room.online === 1 ? '1 person is here.' : `${room.online} people are here.`}</p>
      {info.user
        ? <button className="primary big" onClick={() => setEntered(true)}>Join as {info.user.name}</button>
        : <SignIn info={info} action="Join" onUser={(u) => { setUser(u); setEntered(true); }} />}
    </main>
  );
}

function Message({ title, text, goHome }: { title: string; text: string; goHome(): void }) {
  return <main className="center"><h1>{title}</h1><p>{text}</p><button className="primary" onClick={goHome}>Go to the start page</button></main>;
}

const ENDED: Partial<Record<Status, [string, string]>> = {
  kicked: ['You were removed', 'The host removed you from this room.'],
  full: ['This room is full', 'Try again when someone leaves.'],
  notFound: ["This room doesn't exist", 'It may have been deleted after a month without visitors.'],
};

function LiveRoom({ code, info, goHome, signedOut }: Props & { signedOut(): void }) {
  const [connection] = useState(() => new RoomConnection(code));
  const { status, you, room, chat, notice } = useSyncExternalStore(connection.subscribe, connection.get);
  const [tab, setTab] = useState<'chat' | 'people'>('chat');
  const [copied, setCopied] = useState(false);

  useEffect(() => { connection.start(); return () => connection.stop(); }, [connection]);
  useEffect(() => { if (status === 'signedOut') signedOut(); });
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(connection.dismiss, 5000);
    return () => clearTimeout(t);
  }, [notice, connection]);

  const ended = ENDED[status];
  if (ended) return <Message title={ended[0]} text={ended[1]} goHome={goHome} />;
  if (!room || !you) return <main className="center" aria-busy="true"><p className="muted">Joining…</p></main>;

  const isHost = room.hostId === you.id;
  const canControl = isHost || room.controlMode === 'everyone';
  const invite = async () => {
    try { await navigator.clipboard.writeText(roomLink(code)); setCopied(true); setTimeout(() => setCopied(false), 2000); }
    catch { connection.notify(`Copy this link: ${roomLink(code)}`); }
  };

  return (
    <div className="room">
      <header className="bar">
        <button className="brand quiet" onClick={goHome} aria-label="Leave room and go to the start page">All In One</button>
        <h1>{room.name}</h1>
        <button className="primary" onClick={invite}>{copied ? 'Link copied' : 'Copy invite link'}</button>
      </header>
      {status !== 'live' && <p className="banner" role="status">Connection lost. Reconnecting…</p>}
      <main>
        <Player room={room} canControl={canControl} connection={connection} />
        <Queue room={room} you={you} canControl={canControl} search={info.search} send={connection.send} notify={connection.notify} />
      </main>
      <aside>
        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'chat'} onClick={() => setTab('chat')}>Chat</button>
          <button role="tab" aria-selected={tab === 'people'} onClick={() => setTab('people')}>People <span className="count">{room.members.length}</span></button>
        </div>
        {tab === 'chat' ? <Chat chat={chat} you={you} send={connection.send} /> : <People room={room} you={you} send={connection.send} />}
      </aside>
      <div className="toast" role="status" aria-live="polite">{notice && <p key={notice.id}>{notice.text}</p>}</div>
    </div>
  );
}
