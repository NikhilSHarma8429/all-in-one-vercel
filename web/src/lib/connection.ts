import { CLOSE } from '@aio/shared/constants';
import type { ChatMessage, ClientMessage, RoomState, ServerMessage, User } from '@aio/shared/protocol';
import { socketUrl } from './api.ts';

export type Status = 'connecting' | 'live' | 'reconnecting' | 'notFound' | 'kicked' | 'full' | 'signedOut';
export interface Snapshot {
  status: Status;
  you: User | null;
  room: RoomState | null;
  chat: ChatMessage[];
  notice: { id: number; text: string } | null;
}

const FINAL: Record<number, Status> = {
  [CLOSE.notFound]: 'notFound', [CLOSE.kicked]: 'kicked', [CLOSE.full]: 'full', [CLOSE.signedOut]: 'signedOut',
};

/** One room's live connection. It reconnects by itself and keeps a clock matched to the server's. */
export class RoomConnection {
  private snapshot: Snapshot = { status: 'connecting', you: null, room: null, chat: [], notice: null };
  private listeners = new Set<() => void>();
  private ws: WebSocket | null = null;
  private attempts = 0;
  private retry = 0;
  private pinger = 0;
  private stopped = false;
  private noticeId = 0;
  private pings = new Map<number, number>();
  private samples: { rtt: number; offset: number }[] = [];
  private offset: number | null = null;
  private code: string;

  constructor(code: string) { this.code = code; }

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  get = () => this.snapshot;
  private set(change: Partial<Snapshot>) { this.snapshot = { ...this.snapshot, ...change }; this.listeners.forEach((fn) => fn()); }

  serverNow = () => performance.timeOrigin + performance.now() + (this.offset ?? 0);
  notify = (text: string) => this.set({ notice: { id: ++this.noticeId, text } });
  dismiss = () => this.set({ notice: null });

  send = (msg: ClientMessage): boolean => {
    if (this.ws?.readyState !== WebSocket.OPEN) { this.notify('Not connected. Trying to reconnect.'); return false; }
    this.ws.send(JSON.stringify(msg));
    return true;
  };

  start() {
    this.stopped = false;
    window.addEventListener('online', this.wake);
    document.addEventListener('visibilitychange', this.wake);
    this.open();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.retry); clearInterval(this.pinger);
    window.removeEventListener('online', this.wake);
    document.removeEventListener('visibilitychange', this.wake);
    this.ws?.close();
    this.ws = null;
  }

  /** Back online or back to this tab: don't wait for the retry timer. */
  private wake = () => {
    if (document.hidden) return;
    if (this.snapshot.status === 'reconnecting' && !this.ws) { clearTimeout(this.retry); this.open(); }
    else if (this.ws?.readyState === WebSocket.OPEN) this.ping();
  };

  private open() {
    const ws = new WebSocket(socketUrl(this.code));
    this.ws = ws;
    ws.onmessage = (e) => { if (this.ws === ws) this.receive(JSON.parse(e.data as string) as ServerMessage); };
    ws.onclose = (e) => {
      if (this.stopped || this.ws !== ws) return;
      this.ws = null;
      clearInterval(this.pinger);
      const final = FINAL[e.code];
      if (final) return this.set({ status: final });
      this.set({ status: this.snapshot.room ? 'reconnecting' : 'connecting' });
      // Random part: after a server restart, everyone shouldn't return in the same instant.
      const wait = Math.min(15_000, 500 * 2 ** this.attempts++) * (0.5 + Math.random() / 2);
      this.retry = window.setTimeout(() => this.open(), wait);
    };
  }

  private receive(msg: ServerMessage) {
    const { room, chat } = this.snapshot;
    switch (msg.t) {
      case 'welcome':
        this.attempts = 0;
        this.samples = []; this.pings.clear();
        this.offset ??= msg.now - (performance.timeOrigin + performance.now());
        this.set({ status: 'live', you: msg.you, room: msg.room, chat: msg.chat });
        for (let i = 0; i < 4; i++) setTimeout(() => this.ping(), i * 200);
        clearInterval(this.pinger);
        this.pinger = window.setInterval(() => this.ping(), 10_000);
        break;
      case 'pong': {
        const sent = this.pings.get(msg.id);
        if (sent === undefined) break;
        this.pings.delete(msg.id);
        const now = performance.now();
        const sample = { rtt: now - sent, offset: msg.now - (performance.timeOrigin + (sent + now) / 2) };
        this.samples = [...this.samples.slice(-7), sample];
        // The quickest round trip has the least room for error.
        this.offset = this.samples.reduce((a, b) => (b.rtt < a.rtt ? b : a)).offset;
        break;
      }
      case 'room': if (room) this.set({ room: { ...room, ...msg.room } }); break;
      case 'chat': if (!chat.some((m) => m.id === msg.message.id)) this.set({ chat: [...chat.slice(-199), msg.message] }); break;
      case 'error': this.notify(msg.message); break;
    }
  }

  private pingId = 0;
  private ping() {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    const id = ++this.pingId;
    this.pings.set(id, performance.now());
    this.ws.send(JSON.stringify({ t: 'ping', id } satisfies ClientMessage));
  }
}
