import type { ClientMessage, RoomState, User } from '@aio/shared/protocol';

export function People({ room, you, send }: { room: RoomState; you: User; send(m: ClientMessage): boolean }) {
  const isHost = room.hostId === you.id;
  return (
    <div className="people">
      <label className="switch">
        <input type="checkbox" checked={room.controlMode === 'everyone'} disabled={!isHost}
          onChange={(e) => send({ t: 'control', mode: e.target.checked ? 'everyone' : 'host' })} />
        Everyone can play, pause and skip
      </label>
      <ul>{room.members.map((m) => (
        <li key={m.id}>
          <span className="what">{m.name}{m.id === you.id && ' (you)'}{m.id === room.hostId && <span className="tag">Host</span>}</span>
          {isHost && m.id !== you.id && <>
            <button className="quiet" onClick={() => send({ t: 'host', userId: m.id })}>Make host</button>
            <button className="quiet" onClick={() => { if (confirm(`Remove ${m.name}? They can't come back with this account.`)) send({ t: 'kick', userId: m.id }); }}>Remove</button>
          </>}
        </li>
      ))}</ul>
    </div>
  );
}
