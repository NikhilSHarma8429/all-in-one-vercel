import assert from 'node:assert/strict';
import test from 'node:test';
import type { User, Video } from '@aio/shared/protocol';
import { LOAD_MS, Room } from '../src/room.ts';

const ann: User = { id: 'ann', name: 'Ann', guest: false };
const bob: User = { id: 'bob', name: 'Bob', guest: true };
const video = (n: number, duration: number | null = 100): Video => ({ videoId: `video${n}`.padEnd(11, 'x'), title: `V${n}`, channel: 'C', duration });

function setup() {
  let time = 1_000_000;
  const room = new Room({ code: 'abc', name: 'R', ownerId: 'ann' }, null, () => time);
  room.join(ann); room.join(bob);
  return { room, wait: (s: number) => { time += s * 1000; }, now: () => time };
}

test('first video starts by itself, after time to load', () => {
  const { room, wait } = setup();
  room.add(bob, video(1));
  assert.equal(room.current?.title, 'V1');
  assert.equal(room.queue.length, 0);
  assert.equal(room.position(), 0);
  wait(LOAD_MS / 1000 + 5);
  assert.equal(room.position(), 5);
});

test('pause, seek and play keep the position', () => {
  const { room, wait } = setup();
  room.add(ann, video(1));
  wait(LOAD_MS / 1000 + 10);
  room.apply('bob', { t: 'pause' });
  wait(60);
  assert.equal(room.position(), 10);
  room.apply('ann', { t: 'seek', position: 40 });
  assert.equal(room.playback.playing, false);
  room.apply('ann', { t: 'play' });
  wait(2);
  assert.equal(room.position(), 42);
  room.apply('ann', { t: 'seek', position: 9999 });
  assert.equal(room.position(), 100);
});

test('two people skipping at once skips one video', () => {
  const { room } = setup();
  [1, 2, 3].forEach((n) => room.add(ann, video(n)));
  const itemId = room.current!.id;
  assert.equal(room.apply('ann', { t: 'skip', itemId }), true);
  assert.equal(room.apply('bob', { t: 'skip', itemId }), false);
  assert.equal(room.current?.title, 'V2');
});

test('host-only mode blocks everyone else', () => {
  const { room } = setup();
  room.add(ann, video(1)); room.add(bob, video(2)); room.add(ann, video(3));
  room.apply('ann', { t: 'control', mode: 'host' });
  const [bobs, anns] = room.queue;
  for (const msg of [{ t: 'pause' }, { t: 'seek', position: 1 }, { t: 'skip', itemId: room.current!.id }, { t: 'queue.remove', itemId: anns!.id }, { t: 'queue.play', itemId: bobs!.id }, { t: 'control', mode: 'everyone' }, { t: 'kick', userId: 'ann' }] as const)
    assert.throws(() => room.apply('bob', msg), { name: 'Error' }, msg.t);
  assert.equal(room.apply('bob', { t: 'queue.remove', itemId: bobs!.id }), true, 'your own video can still be removed');
  room.apply('ann', { t: 'pause' });
  assert.equal(room.playback.playing, false);
});

test('a viewer without control cannot fake the end of a video', () => {
  const { room, wait } = setup();
  room.add(ann, video(1)); room.add(ann, video(2));
  room.apply('ann', { t: 'control', mode: 'host' });
  const itemId = room.current!.id;
  assert.equal(room.apply('bob', { t: 'ended', itemId }), false);
  wait(LOAD_MS / 1000 + 98);
  assert.equal(room.apply('bob', { t: 'ended', itemId }), true);
  assert.equal(room.current?.title, 'V2');
});

test('the last video stops and can be replayed', () => {
  const { room, wait } = setup();
  room.add(ann, video(1));
  wait(120);
  room.apply('ann', { t: 'ended', itemId: room.current!.id });
  assert.equal(room.playback.playing, false);
  room.apply('ann', { t: 'play' });
  wait(3);
  assert.equal(room.position(), 3);
});

test('queue can be reordered and played out of order', () => {
  const { room } = setup();
  [1, 2, 3, 4].forEach((n) => room.add(ann, video(n)));
  room.apply('ann', { t: 'queue.move', itemId: room.queue[2]!.id, to: 0 });
  assert.deepEqual(room.queue.map((q) => q.title), ['V4', 'V2', 'V3']);
  room.apply('ann', { t: 'queue.play', itemId: room.queue[1]!.id });
  assert.equal(room.current?.title, 'V2');
  assert.deepEqual(room.queue.map((q) => q.title), ['V4', 'V3']);
});

test('host role moves on when the host leaves and returns to the owner', () => {
  const { room } = setup();
  room.leave('ann');
  assert.equal(room.hostId, 'bob');
  room.join(ann);
  assert.equal(room.hostId, 'ann');
});

test('an empty room pauses, and a restart resumes only if it was quick', () => {
  const { room, wait, now } = setup();
  room.add(ann, video(1));
  wait(LOAD_MS / 1000 + 20);
  const saved = room.saved();
  const info = { code: 'abc', name: 'R', ownerId: 'ann' };
  assert.equal(new Room(info, saved, () => now() + 10_000).position(), 30);
  const late = new Room(info, saved, () => now() + 3_600_000);
  assert.equal(late.playback.playing, false);
  assert.equal(late.position(), 20);
  room.leave('ann'); room.leave('bob');
  assert.equal(room.playback.playing, false);
  assert.equal(room.position(), 20);
});
