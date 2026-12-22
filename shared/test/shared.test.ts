import assert from 'node:assert/strict';
import test from 'node:test';
import { expectedPosition } from '../src/playback.ts';
import { parseVideoId } from '../src/youtube.ts';

test('reads the video ID from every common link shape', () => {
  const id = 'dQw4w9WgXcQ';
  for (const link of [
    `https://www.youtube.com/watch?v=${id}`, `https://youtube.com/watch?list=PL1&v=${id}&t=42s`, `youtube.com/watch?v=${id}`,
    `https://youtu.be/${id}?si=abc`, `https://m.youtube.com/watch?v=${id}`, `https://music.youtube.com/watch?v=${id}`,
    `https://www.youtube.com/shorts/${id}`, `https://www.youtube.com/live/${id}?feature=share`, `  https://www.youtube.com/embed/${id} `,
  ]) assert.equal(parseVideoId(link), id, link);
});

test('rejects anything that is not a YouTube video link', () => {
  for (const text of ['', 'hello world', 'lofi hip hop', 'https://vimeo.com/123', 'https://evil.com/watch?v=dQw4w9WgXcQ',
    'https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ', 'https://youtube.com/watch?v=short', 'https://youtube.com/@channel', 'javascript:alert(1)'])
    assert.equal(parseVideoId(text), null, text);
});

test('expected position follows the server clock', () => {
  const p = { playing: true, position: 10, at: 1000, rev: 1 };
  assert.equal(expectedPosition(p, 3500), 12.5);
  assert.equal(expectedPosition(p, 0), 10, 'holds until the scheduled start');
  assert.equal(expectedPosition({ ...p, playing: false }, 99_000), 10);
  assert.equal(expectedPosition(p, 99_000, 30), 30, 'never passes the end');
});
