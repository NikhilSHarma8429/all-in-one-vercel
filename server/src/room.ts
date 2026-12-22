import { randomUUID } from 'node:crypto';
import { expectedPosition, type Playback } from '@aio/shared/playback';
import { LIMITS } from '@aio/shared/constants';
import type { ClientMessage, ControlMode, QueueItem, RoomState, User, Video } from '@aio/shared/protocol';

/** Time everyone gets to load a new video before its clock starts. */
export const LOAD_MS = 1500;
const RESUME_WITHIN_MS = 2 * 60_000;

export class RoomError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}

export interface SavedRoom {
  controlMode: ControlMode;
  current: QueueItem | null;
  queue: QueueItem[];
  playback: Playback;
  savedAt: number;
}

/** The rules of a room. No sockets and no database, so it can be tested on its own. */
export class Room {
  readonly code: string;
  readonly name: string;
  readonly ownerId: string | null;
  hostId: string | null = null;
  controlMode: ControlMode = 'everyone';
  current: QueueItem | null = null;
  queue: QueueItem[] = [];
  playback: Playback;
  readonly members = new Map<string, User>();
  readonly banned = new Set<string>();
  private now: () => number;

  constructor(info: { code: string; name: string; ownerId: string | null }, saved: SavedRoom | null = null, now: () => number = Date.now) {
    this.code = info.code; this.name = info.name; this.ownerId = info.ownerId; this.now = now;
    this.playback = { playing: false, position: 0, at: now(), rev: 0 };
    if (saved) {
      this.controlMode = saved.controlMode;
      this.current = saved.current;
      this.queue = saved.queue;
      this.playback = saved.playback;
      // A quick server restart carries on playing. After a longer gap, wait paused where it stopped.
      if (saved.playback.playing && now() - saved.savedAt > RESUME_WITHIN_MS) {
        this.setPlayback(false, expectedPosition(saved.playback, saved.savedAt, saved.current?.duration));
      }
    }
  }

  position() { return expectedPosition(this.playback, this.now(), this.current?.duration); }
  canControl(userId: string) { return this.controlMode === 'everyone' || userId === this.hostId; }

  state(): RoomState {
    return {
      code: this.code, name: this.name, hostId: this.hostId, controlMode: this.controlMode,
      current: this.current, playback: this.playback, queue: this.queue, members: [...this.members.values()],
    };
  }

  saved(): SavedRoom {
    return { controlMode: this.controlMode, current: this.current, queue: this.queue, playback: this.playback, savedAt: this.now() };
  }

  join(user: User) {
    this.members.set(user.id, user);
    // The owner always gets the host role back.
    if (!this.hostId || user.id === this.ownerId) this.hostId = user.id;
  }

  leave(userId: string) {
    this.members.delete(userId);
    if (this.hostId === userId) this.hostId = this.members.keys().next().value ?? null;
    if (this.members.size === 0 && this.playback.playing) this.setPlayback(false, this.position());
  }

  add(user: User, video: Video) {
    if (this.queue.length >= LIMITS.queue) throw new RoomError('queue_full', 'The queue is full.');
    this.queue.push({ ...video, id: randomUUID(), addedBy: { id: user.id, name: user.name } });
    if (!this.current) this.next();
  }

  /** Applies a message. Returns false when there was nothing to change. */
  apply(userId: string, msg: Exclude<ClientMessage, { t: 'ping' | 'chat' | 'queue.add' }>): boolean {
    switch (msg.t) {
      case 'play':
        this.needControl(userId);
        if (!this.current || this.playback.playing) return false;
        this.setPlayback(true, this.position());
        return true;
      case 'pause':
        this.needControl(userId);
        if (!this.playback.playing) return false;
        this.setPlayback(false, this.position());
        return true;
      case 'seek':
        this.needControl(userId);
        if (!this.current) return false;
        this.setPlayback(this.playback.playing, Math.min(msg.position, this.current.duration ?? Infinity));
        return true;
      case 'skip':
        this.needControl(userId);
        if (this.current?.id !== msg.itemId) return false;
        this.next();
        return true;
      case 'ended': {
        if (this.current?.id !== msg.itemId || !this.playback.playing) return false;
        // Viewers without control are believed only when the clock agrees the video is over.
        const { duration } = this.current;
        const over = duration !== null && this.position() >= duration - 5;
        if (!over && !this.canControl(userId)) return false;
        if (this.queue.length) this.next();
        else this.setPlayback(false, 0);
        return true;
      }
      case 'queue.remove': {
        const item = this.queue.find((q) => q.id === msg.itemId);
        if (!item) return false;
        if (item.addedBy.id !== userId) this.needControl(userId);
        this.queue = this.queue.filter((q) => q !== item);
        return true;
      }
      case 'queue.move': {
        this.needControl(userId);
        const from = this.queue.findIndex((q) => q.id === msg.itemId);
        if (from < 0 || from === msg.to) return false;
        const [item] = this.queue.splice(from, 1);
        this.queue.splice(msg.to, 0, item!);
        return true;
      }
      case 'queue.play': {
        this.needControl(userId);
        const item = this.queue.find((q) => q.id === msg.itemId);
        if (!item) return false;
        this.queue = [item, ...this.queue.filter((q) => q !== item)];
        this.next();
        return true;
      }
      case 'control':
        this.needHost(userId);
        this.controlMode = msg.mode;
        return true;
      case 'host':
        this.needHost(userId);
        if (!this.members.has(msg.userId)) return false;
        this.hostId = msg.userId;
        return true;
      case 'kick':
        this.needHost(userId);
        if (msg.userId === userId || msg.userId === this.ownerId || !this.members.has(msg.userId)) return false;
        this.banned.add(msg.userId);
        return true;
    }
  }

  private next() {
    this.current = this.queue.shift() ?? null;
    this.setPlayback(!!this.current, 0, LOAD_MS);
  }

  private setPlayback(playing: boolean, position: number, delay = 0) {
    this.playback = { playing, position, at: this.now() + delay, rev: this.playback.rev + 1 };
  }

  private needControl(userId: string) {
    if (!this.canControl(userId)) throw new RoomError('no_control', 'Only the host can control this room.');
  }
  private needHost(userId: string) {
    if (userId !== this.hostId) throw new RoomError('not_host', 'Only the host can do that.');
  }
}
