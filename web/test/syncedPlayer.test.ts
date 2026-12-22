import assert from 'node:assert/strict';
import test, { beforeEach, mock } from 'node:test';
import type { QueueItem } from '@aio/shared/protocol';
import { SyncedPlayer } from '../src/lib/syncedPlayer.ts';
import { YTState as S, type YTPlayer } from '../src/lib/youtube.ts';

let clock = 0;
const doc = { hidden: false };
Object.assign(globalThis, { window: globalThis, document: doc });
performance.now = () => clock;
mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
const item: QueueItem = { id: 'item1', videoId: 'aaaaaaaaaaa', title: 'T', channel: 'C', duration: 100, addedBy: { id: 'a', name: 'A' } };

/** Behaves like YouTube: commands take 50 ms and pass through "buffering". */
class Fake {
  state: number = S.UNSTARTED; pos = 0; since = 0; calls: string[] = []; stubborn = false; listener = (_: number) => {};
  private go(state: number) { if (state === this.state) return; this.pos = this.getCurrentTime(); this.since = clock; this.state = state; this.listener(state); }
  private later(...states: number[]) { states.forEach((s, i) => setTimeout(() => this.go(s), 50 * (i + 1))); }
  getCurrentTime() { return this.state === S.PLAYING ? this.pos + (clock - this.since) / 1000 : this.pos; }
  getPlayerState() { return this.state; }
  getDuration() { return 100; }
  loadVideoById(o: { startSeconds?: number }) { this.calls.push('load'); this.pos = o.startSeconds ?? 0; if (!this.stubborn) this.later(S.BUFFERING, S.PLAYING); }
  cueVideoById(o: { startSeconds?: number }) { this.calls.push('cue'); this.pos = o.startSeconds ?? 0; this.later(S.CUED); }
  playVideo() { this.calls.push('play'); if (!this.stubborn) this.later(S.BUFFERING, S.PLAYING); }
  pauseVideo() { this.calls.push('pause'); this.later(S.PAUSED); }
  stopVideo() { this.calls.push('stop'); this.later(S.CUED); }
  seekTo(s: number) { this.calls.push('seek'); this.pos = s; this.since = clock; }
  end() { this.go(S.ENDED); }
}
let fake: Fake; let sync: SyncedPlayer; let sent: string[]; let rev: number;
const run = (ms: number) => { for (let t = 0; t < ms; t += 10) { clock += 10; mock.timers.tick(10); } };
const room = (playing: boolean, position: number, canControl = true, current: QueueItem | null = item) =>
  sync.update({ current, canControl, playback: { playing, position, at: clock, rev: ++rev } });

beforeEach(() => {
  sync?.destroy(); fake = new Fake(); sent = []; rev = 0; doc.hidden = false;
  sync = new SyncedPlayer(fake as unknown as YTPlayer, () => clock, {
    play: () => sent.push('play'), pause: () => sent.push('pause'), ended: () => sent.push('ended'), blocked: (b) => sent.push(b ? 'blocked' : 'unblocked'),
  });
  fake.listener = (s) => sync.onStateChange(s);
});

test('joins mid-video and stays quiet when in sync', () => {
  room(true, 40); run(5000);
  assert.ok(Math.abs(fake.getCurrentTime() - 45) < 0.8);
  assert.deepEqual(fake.calls, ['load']);
  assert.deepEqual(sent, []);
});

test('pausing on the video reaches the room and is never undone, whenever it happens', () => {
  for (let offset = 0; offset < 500; offset += 50) {
    room(true, 10); run(3000 + offset);
    sent = []; fake.calls = [];
    fake.pauseVideo(); run(400);
    assert.deepEqual(sent, ['pause'], `offset ${offset}`);
    assert.deepEqual(fake.calls, ['pause'], `offset ${offset}`);
    room(false, fake.pos); run(2000);
    assert.equal(fake.state, S.PAUSED);
  }
});

test('pressing play on the video works after a pause that needed a seek', () => {
  room(true, 10); run(3000);
  room(false, 30); run(3000);
  assert.equal(fake.pos, 30);
  sent = [];
  fake.playVideo(); run(700);
  assert.deepEqual(sent, ['play']);
  assert.equal(fake.state, S.PLAYING);
});

test('viewers without control are put back in step', () => {
  room(true, 10, false); run(3000);
  fake.pauseVideo(); run(1500);
  assert.equal(fake.state, S.PLAYING);
  assert.deepEqual(sent, []);
});

test('a hidden phone tab pausing itself does not pause the room', () => {
  room(true, 10); run(3000);
  doc.hidden = true; fake.pauseVideo(); run(1000);
  assert.deepEqual(sent, []);
});

test('drift is corrected, with fewer and fewer seeks when it does not help', () => {
  room(true, 10); run(3000);
  fake.pos -= 5; run(1000);
  assert.equal(fake.calls.filter((c) => c === 'seek').length, 1);
  assert.ok(Math.abs(fake.getCurrentTime() - 14) < 0.8);
  fake.seekTo = () => { fake.calls.push('seek'); }; // an ad: seeking has no effect
  fake.pos -= 5; fake.calls = []; run(30_000);
  assert.ok(fake.calls.length <= 5, `${fake.calls.length} seeks`);
});

test('asks for a click when the browser blocks sound', () => {
  fake.stubborn = true;
  room(true, 10); run(6000);
  assert.deepEqual(sent, ['blocked']);
  fake.stubborn = false; sync.unblock(); run(1000);
  assert.equal(fake.state, S.PLAYING);
  assert.deepEqual(sent, ['blocked', 'unblocked']);
});

test('reports the end once, and replays when the room starts again', () => {
  room(true, 97); run(3200);
  fake.end(); run(1000);
  assert.deepEqual(sent, ['ended']);
  room(false, 0); run(1000);
  room(true, 0); run(1500);
  assert.equal(fake.state, S.PLAYING);
  assert.ok(fake.getCurrentTime() < 3);
});
