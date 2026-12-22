import { useState, type FormEvent } from 'react';
import type { ClientMessage, RoomState, User, Video } from '@aio/shared/protocol';
import { parseVideoId } from '@aio/shared/youtube';
import { api, messageOf } from '../lib/api.ts';
import { time } from '../lib/format.ts';
import { Icon } from './Icon.tsx';

const Thumb = ({ id }: { id: string }) => <img src={`https://i.ytimg.com/vi/${id}/mqdefault.jpg`} alt="" width={112} height={63} loading="lazy" />;

interface Props { room: RoomState; you: User; canControl: boolean; search: boolean; send(m: ClientMessage): boolean; notify(text: string): void }

export function Queue({ room, you, canControl, search, send, notify }: Props) {
  const [text, setText] = useState('');
  const [results, setResults] = useState<Video[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const input = text.trim();
    if (!input) return;
    setError('');
    const videoId = parseVideoId(input);
    if (videoId) { if (send({ t: 'queue.add', videoId })) { setText(''); setResults(null); } return; }
    if (!search || /^https?:/i.test(input)) return setError("That isn't a YouTube video link.");
    if (input.length < 2) return setError('Type at least two letters to search.');
    setBusy(true);
    try { setResults((await api.search(input)).results); } catch (err) { setError(messageOf(err)); }
    setBusy(false);
  };
  const add = (v: Video) => { if (send({ t: 'queue.add', videoId: v.videoId })) notify(`Added “${v.title}”`); };

  return (
    <section className="queue">
      <form className="row" onSubmit={submit}>
        <label className="sr" htmlFor="add">{search ? 'Search YouTube or paste a link' : 'Paste a YouTube link'}</label>
        <input id="add" value={text} autoComplete="off" placeholder={search ? 'Search YouTube or paste a link' : 'Paste a YouTube link'} onChange={(e) => setText(e.target.value)} />
        <button className="primary" disabled={busy}>{busy ? 'Searching…' : search && text.trim() && !parseVideoId(text) ? 'Search' : 'Add'}</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {results && (
        <div className="results">
          <div className="heading"><h2>Results</h2><button className="quiet" onClick={() => setResults(null)}>Close</button></div>
          {results.length === 0 && <p className="muted">Nothing found. Try other words.</p>}
          <ul>{results.map((v) => (
            <li key={v.videoId}><Thumb id={v.videoId} /><div className="what"><strong>{v.title}</strong><span className="muted">{v.channel}</span></div>
              <button onClick={() => add(v)} aria-label={`Add ${v.title}`}>Add</button></li>
          ))}</ul>
        </div>
      )}
      <div className="heading"><h2>Up next</h2>{room.queue.length > 0 && <span className="muted">{room.queue.length}</span>}</div>
      {room.queue.length === 0 ? <p className="muted">The queue is empty.</p> : (
        <ol>{room.queue.map((q, i) => (
          <li key={q.id}><Thumb id={q.videoId} />
            <div className="what"><strong>{q.title}</strong><span className="muted">{q.duration ? `${time(q.duration)} · ` : ''}added by {q.addedBy.name}</span></div>
            {canControl && <>
              <button className="round quiet" disabled={i === 0} aria-label={`Move ${q.title} up`} onClick={() => send({ t: 'queue.move', itemId: q.id, to: i - 1 })}><Icon name="up" /></button>
              <button className="round quiet" aria-label={`Play ${q.title} now`} onClick={() => send({ t: 'queue.play', itemId: q.id })}><Icon name="play" /></button>
            </>}
            {(canControl || q.addedBy.id === you.id) && <button className="round quiet" aria-label={`Remove ${q.title}`} onClick={() => send({ t: 'queue.remove', itemId: q.id })}><Icon name="close" /></button>}
          </li>
        ))}</ol>
      )}
    </section>
  );
}
