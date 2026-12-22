import { expectedPosition, type Playback } from '@aio/shared/playback';
import type { QueueItem } from '@aio/shared/protocol';
import { YTState, type YTPlayer } from './youtube.ts';

export interface Target { current: QueueItem | null; playback: Playback; canControl: boolean }
export interface PlayerEvents {
  play(): void;
  pause(): void;
  ended(itemId: string): void;
  /** The browser refuses to start sound until the person clicks something. */
  blocked(blocked: boolean): void;
}

const DRIFT = 0.8;
const SETTLE_MS = 1500;

/**
 * Keeps one YouTube player at the room's position. The server's state always wins; this only
 * reports what the person did with the player itself (such as clicking the video to pause).
 */
export class SyncedPlayer {
  private player: YTPlayer; private events: PlayerEvents; private serverNow: () => number;
  private target: Target | null = null;
  private loadedId: string | null = null;
  private cuedAt = 0;
  /** Until then, player events are the result of our own commands. */
  private quietUntil = 0;
  /** The person just pressed play or pause on the video. Until the server answers, do not undo it. */
  private holdUntil = 0;
  private lastState: number = YTState.UNSTARTED;
  private nextSeek = 0;
  private seekGap = 3000;
  private startedWaiting = 0;
  private isBlocked = false;
  private endedId: string | null = null;
  private timer: number;

  constructor(player: YTPlayer, serverNow: () => number, events: PlayerEvents) {
    this.player = player; this.serverNow = serverNow; this.events = events;
    this.timer = window.setInterval(() => this.tick(), 500);
  }

  destroy() { clearInterval(this.timer); }

  update(target: Target) {
    const changed = target.playback.rev !== this.target?.playback.rev || target.current?.id !== this.target?.current?.id;
    this.target = target;
    if (changed) { this.nextSeek = 0; this.seekGap = 3000; this.quietUntil = 0; this.holdUntil = 0; this.tick(); }
  }

  /** Called from a click, which is what the browser needs to allow sound. */
  unblock() { this.command(() => this.player.playVideo()); this.startedWaiting = performance.now(); this.setBlocked(false); }

  private command(run: () => void) { this.quietUntil = performance.now() + SETTLE_MS; run(); }
  private setBlocked(value: boolean) { if (value !== this.isBlocked) { this.isBlocked = value; this.events.blocked(value); } }

  tick() {
    if (!this.target) return;
    const { current, playback } = this.target;
    if (!current) {
      if (this.loadedId) { this.command(() => this.player.stopVideo()); this.loadedId = null; }
      return this.setBlocked(false);
    }
    const now = performance.now();
    const goal = expectedPosition(playback, this.serverNow(), current.duration);

    if (this.loadedId !== current.id) {
      this.loadedId = current.id;
      this.endedId = null;
      this.startedWaiting = now;
      this.cuedAt = goal;
      const video = { videoId: current.videoId, startSeconds: goal };
      this.command(() => (playback.playing ? this.player.loadVideoById(video) : this.player.cueVideoById(video)));
      return;
    }

    if (now < this.holdUntil) return;
    const state = this.player.getPlayerState();
    if (!playback.playing) {
      this.setBlocked(false);
      this.startedWaiting = now;
      if (state === YTState.PLAYING) this.command(() => this.player.pauseVideo());
      if (state === YTState.CUED) {
        // Seeking a cued video would start it, so cue it again instead.
        if (Math.abs(this.cuedAt - goal) > 0.5) {
          this.cuedAt = goal;
          this.command(() => this.player.cueVideoById({ videoId: current.videoId, startSeconds: goal }));
        }
      } else if (state === YTState.PAUSED && now >= this.nextSeek && Math.abs(this.player.getCurrentTime() - goal) > DRIFT) {
        this.nextSeek = now + 1000;
        this.command(() => this.player.seekTo(goal, true));
      }
      return;
    }

    if (state === YTState.PLAYING) {
      this.startedWaiting = now;
      this.setBlocked(false);
      const drift = Math.abs(this.player.getCurrentTime() - goal);
      if (drift < DRIFT) this.seekGap = 3000;
      else if (now >= this.nextSeek) {
        // Slow connections and ads can't be fixed by seeking, so try less and less often.
        this.nextSeek = now + this.seekGap;
        this.seekGap = Math.min(this.seekGap * 2, 20_000);
        this.command(() => this.player.seekTo(goal, true));
      }
    } else if (state === YTState.ENDED) {
      const length = this.player.getDuration();
      if (length && goal < length - 2) this.command(() => { this.player.seekTo(goal, true); this.player.playVideo(); });
      else this.reportEnd(current.id);
    } else if (state !== YTState.BUFFERING && now >= this.quietUntil) {
      if (now - this.startedWaiting > 4000) this.setBlocked(true);
      this.command(() => this.player.playVideo());
    }
  }

  onStateChange(state: number) {
    const before = this.lastState;
    this.lastState = state;
    const target = this.target;
    if (!target?.current || this.loadedId !== target.current.id) return;
    if (state === YTState.ENDED && target.playback.playing) return this.tick();
    if (performance.now() < this.quietUntil || !target.canControl) return;

    if (state === YTState.PAUSED && before === YTState.PLAYING && target.playback.playing) {
      const { rev } = target.playback;
      this.holdUntil = performance.now() + SETTLE_MS;
      // YouTube also reports "paused" just before the end, and phones pause hidden tabs. Neither should stop the room.
      window.setTimeout(() => {
        if (document.hidden || this.target?.playback.rev !== rev || this.player.getPlayerState() !== YTState.PAUSED) return;
        const length = this.player.getDuration();
        if (length && this.player.getCurrentTime() > length - 1) return;
        this.events.pause();
      }, 250);
    } else if (state === YTState.PLAYING && !target.playback.playing) {
      this.holdUntil = performance.now() + SETTLE_MS;
      this.events.play();
    }
  }

  private reportEnd(itemId: string) {
    if (this.endedId === itemId) return;
    this.endedId = itemId;
    // If the message got lost or was refused, it may be sent again.
    window.setTimeout(() => { if (this.endedId === itemId) this.endedId = null; }, 3000);
    this.events.ended(itemId);
  }
}
