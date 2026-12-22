import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import { CLOSE, LIMITS } from '@aio/shared/constants';
import { clientMessage, type ChatMessage, type ServerMessage, type User } from '@aio/shared/protocol';
import type { Db } from './db.ts';
import { Room, RoomError, type SavedRoom } from './room.ts';
import { YouTubeError, type YouTube } from './youtube.ts';

interface Client { ws: WebSocket; user: User; alive: boolean; tokens: number; refilled: number }
interface Live { room: Room; clients: Set<Client>; saveTimer?: NodeJS.Timeout; unloadTimer?: NodeJS.Timeout; leaving: Map<string, NodeJS.Timeout> }

export interface HubOptions { leaveGraceMs?: number; unloadMs?: number; saveMs?: number }

const BURST = 20;
const PER_SECOND = 5;
const COST: Record<string, number> = { chat: 2, 'queue.add': 4, ping: 0.5 };

/** Connects sockets to rooms and rooms to the database. */
export class Hub {
  private rooms = new Map<string, Promise<Live | null>>();
  private db: Db; private youtube: YouTube; private opts: Required<HubOptions>;
  private heartbeat: NodeJS.Timeout;
  private all = new Set<Client>();

  constructor(db: Db, youtube: YouTube, opts: HubOptions = {}) {
    this.db = db; this.youtube = youtube;
    this.opts = { leaveGraceMs: 10_000, unloadMs: 60_000, saveMs: 2000, ...opts };
    // Browsers answer these pings even when the tab is throttled. They also keep Cloudflare from closing idle sockets.
    this.heartbeat = setInterval(() => {
      for (const c of this.all) {
        if (!c.alive) { c.ws.terminate(); continue; }
        c.alive = false;
        c.ws.ping();
      }
    }, 25_000);
  }

  private load(code: string): Promise<Live | null> {
    let entry = this.rooms.get(code);
    if (!entry) {
      entry = this.db.query<{ code: string; name: string; owner_id: string | null; state: SavedRoom | null }>(
        'SELECT code, name, owner_id, state FROM rooms WHERE code = $1', [code],
      ).then(([row]) => {
        if (!row) { this.rooms.delete(code); return null; }
        return { room: new Room({ code, name: row.name, ownerId: row.owner_id }, row.state), clients: new Set<Client>(), leaving: new Map() };
      });
      entry.catch(() => this.rooms.delete(code));
      this.rooms.set(code, entry);
    }
    return entry;
  }

  async online(code: string): Promise<number> { return (await this.rooms.get(code))?.room.members.size ?? 0; }

  async connect(ws: WebSocket, user: User, code: string) {
    // Messages sent while the room is loading must not be lost.
    const early: string[] = [];
    let ready: ((raw: string) => void) | null = null;
    ws.on('message', (data) => { const raw = data.toString(); if (ready) ready(raw); else if (early.length < BURST) early.push(raw); });
    ws.on('error', () => ws.terminate());

    const live = await this.load(code);
    if (!live) return ws.close(CLOSE.notFound, 'not_found');
    const { room, clients } = live;
    if (room.banned.has(user.id)) return ws.close(CLOSE.kicked, 'kicked');
    if (!room.members.has(user.id) && room.members.size >= LIMITS.members) return ws.close(CLOSE.full, 'full');
    const client: Client = { ws, user, alive: true, tokens: BURST, refilled: Date.now() };
    clearTimeout(live.unloadTimer);
    clearTimeout(live.leaving.get(user.id));
    live.leaving.delete(user.id);
    clients.add(client);
    this.all.add(client);
    // Added before history is read, so nothing sent meanwhile is missed. The page removes duplicates.
    ws.on('pong', () => { client.alive = true; });
    ws.on('close', () => this.disconnect(live, client));
    room.join(user);

    const chat = await this.history(code);
    if (ws.readyState !== WebSocket.OPEN) return;
    this.send(client, { t: 'welcome', you: user, room: room.state(), chat, now: Date.now() });
    this.broadcast(live, { t: 'room', room: { members: room.state().members, hostId: room.hostId } });
    ready = (raw) => void this.receive(live, client, raw).catch((err) => {
      console.error('Message failed:', err);
      this.send(client, { t: 'error', code: 'internal', message: 'Something went wrong. Try again.' });
    });
    early.forEach(ready);
  }

  private async history(code: string): Promise<ChatMessage[]> {
    const rows = await this.db.query<{ id: string; user_id: string; name: string; body: string; created_at: Date }>(
      'SELECT * FROM messages WHERE room_code = $1 ORDER BY created_at DESC LIMIT 50', [code]);
    return rows.reverse().map((r) => ({ id: r.id, userId: r.user_id, name: r.name, text: r.body, at: new Date(r.created_at).getTime() }));
  }

  private async receive(live: Live, client: Client, raw: string) {
    client.alive = true;
    let json: unknown;
    try { json = JSON.parse(raw); } catch { return; }
    const parsed = clientMessage.safeParse(json);
    if (!parsed.success) return this.send(client, { t: 'error', code: 'bad_message', message: "That didn't work. Try reloading the page." });
    const msg = parsed.data;

    const now = Date.now();
    client.tokens = Math.min(BURST, client.tokens + ((now - client.refilled) / 1000) * PER_SECOND);
    client.refilled = now;
    const cost = COST[msg.t] ?? 1;
    if (client.tokens < cost) return this.send(client, { t: 'error', code: 'slow_down', message: 'Slow down a little.' });
    client.tokens -= cost;

    if (msg.t === 'ping') return this.send(client, { t: 'pong', id: msg.id, now });
    const { room } = live;
    const { user } = client;
    if (!live.clients.has(client)) return;

    if (msg.t === 'chat') {
      const message: ChatMessage = { id: randomUUID(), userId: user.id, name: user.name, text: msg.text, at: now };
      this.broadcast(live, { t: 'chat', message });
      await this.db.query('INSERT INTO messages VALUES ($1, $2, $3, $4, $5, $6)', [message.id, room.code, user.id, user.name, msg.text, new Date(now)]);
      return;
    }
    const before = room.state();
    try {
      if (msg.t === 'queue.add') {
        const video = await this.youtube.lookup(msg.videoId);
        room.add(user, video);
      } else if (!room.apply(user.id, msg)) {
        return;
      }
    } catch (err) {
      if (err instanceof RoomError || err instanceof YouTubeError) return this.send(client, { t: 'error', code: err.code, message: err.message });
      throw err;
    }
    if (msg.t === 'kick') {
      for (const c of [...live.clients]) if (c.user.id === msg.userId) { live.clients.delete(c); c.ws.close(CLOSE.kicked, 'kicked'); }
      this.dropMember(live, msg.userId);
      return;
    }
    this.publish(live, before);
  }

  /** Sends what changed. The queue is compared by content because it can be edited in place. */
  private publish(live: Live, before: ReturnType<Room['state']>) {
    const after = live.room.state();
    this.broadcast(live, { t: 'room', room: {
      playback: after.playback, current: after.current, queue: after.queue,
      ...(before.hostId !== after.hostId && { hostId: after.hostId }),
      ...(before.controlMode !== after.controlMode && { controlMode: after.controlMode }),
    } });
    this.saveSoon(live);
  }

  private disconnect(live: Live, client: Client) {
    this.all.delete(client);
    live.clients.delete(client);
    const { id } = client.user;
    if (!live.room.members.has(id) || [...live.clients].some((c) => c.user.id === id)) return;
    // A page reload or a network blip shouldn't cost someone the host role.
    clearTimeout(live.leaving.get(id));
    live.leaving.set(id, setTimeout(() => { live.leaving.delete(id); this.dropMember(live, id); }, this.opts.leaveGraceMs));
  }

  private dropMember(live: Live, userId: string) {
    const { room } = live;
    room.leave(userId);
    this.broadcast(live, { t: 'room', room: { members: room.state().members, hostId: room.hostId, playback: room.playback } });
    if (room.members.size === 0) {
      clearTimeout(live.unloadTimer);
      live.unloadTimer = setTimeout(() => void this.unload(live), this.opts.unloadMs);
      this.saveSoon(live);
    }
  }

  private async unload(live: Live) {
    await this.save(live);
    if (live.room.members.size === 0 && live.clients.size === 0) this.rooms.delete(live.room.code);
  }

  private saveSoon(live: Live) {
    live.saveTimer ??= setTimeout(() => void this.save(live), this.opts.saveMs);
  }

  private async save(live: Live) {
    clearTimeout(live.saveTimer);
    live.saveTimer = undefined;
    try {
      await this.db.query('UPDATE rooms SET state = $2, active_at = now() WHERE code = $1', [live.room.code, JSON.stringify(live.room.saved())]);
    } catch (err) { console.error(`Saving room ${live.room.code} failed:`, err); }
  }

  private send(client: Client, msg: ServerMessage) {
    if (client.ws.readyState === WebSocket.OPEN) client.ws.send(JSON.stringify(msg));
  }
  private broadcast(live: Live, msg: ServerMessage) {
    const raw = JSON.stringify(msg);
    for (const c of live.clients) if (c.ws.readyState === WebSocket.OPEN) c.ws.send(raw);
  }

  /** Saves every open room. Browsers reconnect by themselves once the server is back. */
  async close() {
    clearInterval(this.heartbeat);
    const lives = (await Promise.all(this.rooms.values())).filter((l) => l !== null);
    for (const live of lives) {
      clearTimeout(live.unloadTimer);
      live.leaving.forEach(clearTimeout);
      await this.save(live);
      for (const c of live.clients) { c.ws.removeAllListeners('close'); c.ws.close(1012, 'restarting'); }
    }
  }
}
