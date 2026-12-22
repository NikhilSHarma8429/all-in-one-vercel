import { useEffect, useRef, useState } from 'react';
import { expectedPosition } from '@aio/shared/playback';
import type { RoomState } from '@aio/shared/protocol';
import type { RoomConnection } from '../lib/connection.ts';
import { time } from '../lib/format.ts';
import { SyncedPlayer } from '../lib/syncedPlayer.ts';
import { loadYouTube, type YTPlayer } from '../lib/youtube.ts';
import { Icon } from './Icon.tsx';

const ERRORS: Record<number, string> = {
  100: 'This video was removed or is private.',
  101: "The owner doesn't allow this video to play outside YouTube.",
  150: "The owner doesn't allow this video to play outside YouTube.",
};
const savedVolume = () => { const v = Number(localStorage.getItem('volume') ?? 80); return v >= 0 && v <= 100 ? v : 80; };

export function Player({ room, canControl, connection }: { room: RoomState; canControl: boolean; connection: RoomConnection }) {
  const { current, playback } = room;
  const box = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const player = useRef<YTPlayer | null>(null);
  const sync = useRef<SyncedPlayer | null>(null);
  const latest = useRef({ current, playback, canControl });
  latest.current = { current, playback, canControl };
  const [failed, setFailed] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [problem, setProblem] = useState<{ itemId: string; text: string } | null>(null);
  const [volume, setVolume] = useState(savedVolume);
  const [length, setLength] = useState(0);
  const [position, setPosition] = useState(0);
  const [dragging, setDragging] = useState<number | null>(null);

  useEffect(() => {
    let gone = false;
    // YouTube replaces this element with its iframe, so React must not own it.
    const mount = document.createElement('div');
    box.current!.append(mount);
    loadYouTube().then((YT) => {
      if (gone) return;
      const p = new YT.Player(mount, {
        width: '100%', height: '100%',
        playerVars: { controls: 0, disablekb: 1, playsinline: 1, rel: 0, origin: location.origin },
        events: {
          onReady: () => {
            if (gone) return;
            player.current = p;
            p.setVolume(savedVolume());
            sync.current = new SyncedPlayer(p, connection.serverNow, {
              play: () => connection.send({ t: 'play' }),
              pause: () => connection.send({ t: 'pause' }),
              ended: (itemId) => connection.send({ t: 'ended', itemId }),
              blocked: setBlocked,
            });
            sync.current.update(latest.current);
          },
          onStateChange: (e) => sync.current?.onStateChange(e.data),
          onError: (e) => {
            const item = latest.current.current;
            if (item) setProblem({ itemId: item.id, text: ERRORS[e.data] ?? "This video can't be played here." });
          },
        },
      });
    }, () => { if (!gone) setFailed(true); });
    return () => {
      gone = true;
      sync.current?.destroy(); sync.current = null;
      player.current?.destroy(); player.current = null;
      box.current?.replaceChildren();
    };
  }, [connection]);

  useEffect(() => { sync.current?.update({ current, playback, canControl }); }, [current, playback, canControl]);
  useEffect(() => { setLength(0); setDragging(null); }, [current?.id]);
  useEffect(() => {
    const update = () => {
      const { current: item, playback: p } = latest.current;
      const total = item?.duration || (item && player.current?.getDuration()) || 0;
      setLength(total);
      setPosition(item ? expectedPosition(p, connection.serverNow(), total || null) : 0);
    };
    update();
    const t = setInterval(update, 250);
    return () => clearInterval(t);
  }, [connection, playback]);

  const changeVolume = (v: number) => {
    setVolume(v);
    localStorage.setItem('volume', String(v));
    if (v > 0) player.current?.unMute();
    player.current?.setVolume(v);
  };
  const seek = () => { if (dragging !== null) { connection.send({ t: 'seek', position: dragging }); setPosition(dragging); setDragging(null); } };
  const shown = dragging ?? position;
  const trouble = problem && problem.itemId === current?.id ? problem.text : null;

  return (
    <section className="player" aria-label="Video">
      <div className="stage" ref={stage}>
        <div className="frame" ref={box} hidden={!current} />
        {!current && <div className="empty"><h2>{failed ? "YouTube couldn't load" : 'Nothing playing'}</h2><p>{failed ? 'An ad blocker or your network may be stopping it. Reload to try again.' : 'Add a video below and it starts for everyone.'}</p></div>}
      </div>
      {current && (failed || trouble || blocked) && (
        <div className="notice" role="alert">
          {failed ? <p>YouTube couldn't load. An ad blocker or your network may be stopping it.</p>
            : trouble ? <><p>{trouble}</p>{canControl && <button onClick={() => connection.send({ t: 'skip', itemId: current.id })}>Skip it</button>}</>
              : <><p>Your browser is waiting for a click before it plays sound.</p><button className="primary" onClick={() => sync.current?.unblock()}>Start watching</button></>}
        </div>
      )}
      <div className="controls">
        <button className="round" disabled={!current || !canControl} aria-label={playback.playing ? 'Pause for everyone' : 'Play for everyone'}
          onClick={() => connection.send({ t: playback.playing ? 'pause' : 'play' })}><Icon name={playback.playing ? 'pause' : 'play'} /></button>
        <button className="round quiet" disabled={!current || !canControl} aria-label="Skip for everyone"
          onClick={() => connection.send({ t: 'skip', itemId: current!.id })}><Icon name="skip" /></button>
        <span className="time">{time(shown)}</span>
        <input className="seek" type="range" aria-label="Position" aria-valuetext={time(shown)} min={0} max={Math.max(1, Math.floor(length))} step={1} value={Math.min(shown, length || 0)}
          disabled={!current || !canControl || !length} style={{ '--done': `${length ? (shown / length) * 100 : 0}%` } as React.CSSProperties}
          onChange={(e) => setDragging(Number(e.target.value))} onPointerUp={seek} onKeyUp={seek} onBlur={seek} />
        <span className="time">{length ? time(length) : '–:––'}</span>
        <Icon name="volume" />
        <input className="volume" type="range" aria-label="Your volume" min={0} max={100} value={volume}
          style={{ '--done': `${volume}%` } as React.CSSProperties} onChange={(e) => changeVolume(Number(e.target.value))} />
        <button className="round quiet" disabled={!current} aria-label="Full screen" onClick={() => void stage.current?.requestFullscreen?.().catch(() => {})}><Icon name="full" /></button>
      </div>
      {current && <div className="now"><h2>{current.title}</h2><p className="muted">{current.channel} · added by {current.addedBy.name}{!canControl && ' · the host controls playback'}</p></div>}
    </section>
  );
}
