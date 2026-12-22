import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import type { ClientMessage, RoomState, ServerMessage } from '@aio/shared/protocol';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { cleanUp, openDb, type Db } from '../src/db.ts';
import { YouTube, YouTubeError, parseDuration } from '../src/youtube.ts';

const origin = 'http://app.test';
const config: Config = {
  production: false, host: '127.0.0.1', port: 0, base: '/all-in-one', databaseUrl: null, dataDir: null, origins: [origin],
  trustCloudflare: true, youtubeKey: 'test', googleClientId: null, dailySearches: 2,
};
let searches = 0;
const fakeFetch = (async (input: string | URL | Request) => {
  const url = new URL(String(input));
  if (url.pathname.endsWith('/search')) {
    searches++;
    return Response.json({ items: [{ id: { videoId: 'aaaaaaaaaaa' }, snippet: { title: 'Tom &amp; Jerry &#39;24', channelTitle: 'C' } }] });
  }
  const id = url.searchParams.get('id');
  if (id === 'missing____') return Response.json({ items: [] });
  return Response.json({ items: [{ id, snippet: { title: `Title ${id}`, channelTitle: 'C' }, contentDetails: { duration: 'PT1M40S' }, status: { embeddable: id !== 'blocked____' } }] });
}) as typeof fetch;

let db: Db;
let app: Awaited<ReturnType<typeof buildApp>>;
let base: string;
let ipCount = 0;
const start = async (extra: Partial<Config> = {}) => {
  const a = await buildApp({ ...config, ...extra }, db, {
    fetch: fakeFetch, quiet: true, hub: { leaveGraceMs: 80, unloadMs: 80, saveMs: 10 },
    verifyGoogle: async (c) => { if (!c.startsWith('ok:')) throw new Error('bad'); return { sub: c, name: 'Gina' }; },
  });
  await a.listen({ host: '127.0.0.1', port: 0 });
  return { a, url: `127.0.0.1:${(a.server.address() as AddressInfo).port}/all-in-one` };
};
before(async () => { db = await openDb(config); const s = await start(); app = s.a; base = s.url; });
after(async () => { await app.close(); await db.close(); });

class Person {
  cookie = ''; ip = `10.0.0.${++ipCount}`; ws!: WebSocket; log: ServerMessage[] = []; room!: RoomState; closed = 0; url = base;
  async http(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(`http://${this.url}${path}`, {
      method, headers: { origin, cookie: this.cookie, 'cf-connecting-ip': this.ip, ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0]!;
    return { status: res.status, body: await res.json() as any, set };
  }
  static async guest(name: string) { const p = new Person(); await p.http('POST', '/auth/guest', { name }); return p; }
  async join(code: string) {
    this.log = []; this.closed = 0;
    this.ws = new WebSocket(`ws://${this.url}/ws?room=${code}`, { headers: { origin, cookie: this.cookie, 'cf-connecting-ip': this.ip } });
    this.ws.on('message', (d) => {
      const m = JSON.parse(d.toString()) as ServerMessage;
      if (m.t === 'welcome') this.room = m.room; else if (m.t === 'room') this.room = { ...this.room, ...m.room };
      this.log.push(m);
    });
    this.ws.on('close', (c) => { this.closed = c; });
    await until(() => this.log.length > 0 || this.closed);
    return this;
  }
  say(m: ClientMessage) { this.ws.send(JSON.stringify(m)); }
  errors() { return this.log.flatMap((m) => (m.t === 'error' ? [m.code] : [])); }
}
async function until(check: () => unknown) {
  for (let i = 0; i < 300; i++) { if (check()) return; await new Promise((r) => setTimeout(r, 10)); }
  throw new Error(`Timed out waiting for: ${check}`);
}
async function party() {
  const ann = await Person.guest('Ann'); const bob = await Person.guest('Bob');
  const { body } = await ann.http('POST', '/rooms', { name: 'Movie night' });
  await ann.join(body.code); await bob.join(body.code);
  await until(() => ann.room.members.length === 2);
  return { ann, bob, code: body.code as string };
}

test('two viewers see the same video, state and chat', async () => {
  const { ann, bob } = await party();
  ann.say({ t: 'queue.add', videoId: 'aaaaaaaaaaa' });
  await until(() => bob.room.current && ann.room.current);
  assert.equal(bob.room.current!.duration, 100);
  bob.say({ t: 'pause' });
  await until(() => !ann.room.playback.playing);
  assert.deepEqual(ann.room.playback, bob.room.playback);
  bob.say({ t: 'chat', text: '  <b>hi</b> ' });
  await until(() => ann.log.some((m) => m.t === 'chat' && m.message.text === '<b>hi</b>' && m.message.name === 'Bob'));
});

test('late joiners get the running video and the chat so far', async () => {
  const { ann, code } = await party();
  ann.say({ t: 'queue.add', videoId: 'aaaaaaaaaaa' }); ann.say({ t: 'chat', text: 'first' });
  await until(() => ann.room.current && ann.log.some((m) => m.t === 'chat'));
  await new Promise((r) => setTimeout(r, 50));
  const cat = await (await Person.guest('Cat')).join(code);
  const hello = cat.log[0]!;
  assert.ok(hello.t === 'welcome' && hello.chat[0]?.text === 'first' && hello.room.playback.playing);
});

test('blocked and missing videos are explained, not added', async () => {
  const { ann } = await party();
  ann.say({ t: 'queue.add', videoId: 'blocked____' }); ann.say({ t: 'queue.add', videoId: 'missing____' });
  await until(() => ann.errors().length === 2);
  assert.deepEqual(ann.errors().sort(), ['not_embeddable', 'not_found']);
  assert.equal(ann.room.current, null);
});

test('kicked people cannot come back', async () => {
  const { ann, bob, code } = await party();
  bob.say({ t: 'kick', userId: ann.room.members[0]!.id });
  await until(() => bob.errors().includes('not_host'));
  ann.say({ t: 'kick', userId: ann.room.members[1]!.id });
  await until(() => bob.closed);
  assert.equal(bob.closed, 4003);
  await until(() => ann.room.members.length === 1);
  await bob.join(code);
  assert.equal(bob.closed, 4003);
});

test('a reload keeps the host; really leaving passes it on', async () => {
  const { ann, bob, code } = await party();
  const annId = ann.room.hostId;
  ann.ws.close(); await until(() => ann.closed);
  await ann.join(code);
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(bob.room.hostId, annId);
  ann.ws.close();
  await until(() => bob.room.hostId !== annId);
  assert.equal(bob.room.members.length, 1);
});

test('a room survives a server restart', async () => {
  const { ann, bob, code } = await party();
  ann.say({ t: 'queue.add', videoId: 'aaaaaaaaaaa' }); ann.say({ t: 'queue.add', videoId: 'bbbbbbbbbbb' });
  await until(() => bob.room.queue.length === 1);
  await app.close();
  await until(() => ann.closed);
  assert.equal(ann.closed, 1012);
  const s = await start(); app = s.a; base = s.url; ann.url = base;
  await ann.join(code);
  assert.equal(ann.room.queue.length, 1);
  assert.equal(ann.room.playback.playing, true);
});

test('flooding is slowed down and junk is refused', async () => {
  const { ann, bob } = await party();
  for (let i = 0; i < 40; i++) ann.say({ t: 'chat', text: `spam ${i}` });
  await until(() => ann.errors().includes('slow_down'));
  assert.ok(bob.log.filter((m) => m.t === 'chat').length <= 12);
  bob.ws.send('not json'); bob.ws.send('{"t":"seek","position":-5}'); bob.ws.send('{"t":"chat","text":"   "}');
  await until(() => bob.errors().length === 2);
  bob.ws.send('x'.repeat(20_000));
  await until(() => bob.closed);
});

test('other websites and signed-out visitors are kept out', async () => {
  const { code, ann } = await party();
  assert.equal((await ann.http('POST', '/rooms', { name: 'x' }, { origin: 'http://evil.test' })).status, 403);
  const evil = new WebSocket(`ws://${base}/ws?room=${code}`, { headers: { origin: 'http://evil.test', cookie: ann.cookie } });
  const status = await new Promise((r) => { evil.on('unexpected-response', (_q, res) => r(res.statusCode)); evil.on('error', () => {}); });
  assert.equal(status, 403);
  assert.equal((await new Person().join(code)).closed, 4001);
  assert.equal((await (await Person.guest('Zed')).join('nope')).closed, 4004);
  assert.equal((await new Person().http('POST', '/rooms', { name: 'x' })).status, 401);
});

test('Google sign-in keeps a guest\'s rooms, and returning users get the same account', async () => {
  const p = await Person.guest('Guest');
  const id = (await p.http('GET', '/me')).body.user.id;
  const old = p.cookie;
  const first = await p.http('POST', '/auth/google', { credential: 'ok:1' });
  assert.deepEqual(first.body.user, { id, name: 'Guest', guest: false });
  assert.match(first.set!, /HttpOnly/i); assert.match(first.set!, /SameSite=Lax/i);
  const stale = new Person(); stale.cookie = old;
  assert.equal((await stale.http('GET', '/me')).body.user, null, 'the old session is ended');
  assert.equal((await new Person().http('POST', '/auth/google', { credential: 'ok:1' })).body.user.id, id);
  assert.equal((await new Person().http('POST', '/auth/google', { credential: 'forged' })).status, 401);
  await p.http('POST', '/auth/logout');
  assert.equal((await p.http('GET', '/me')).body.user, null);
});

test('with Google set up, guests can join but not create rooms', async () => {
  const { a, url } = await start({ googleClientId: 'client' });
  const p = new Person(); p.url = url;
  await p.http('POST', '/auth/guest', { name: 'G' });
  assert.equal((await p.http('POST', '/rooms', { name: 'x' })).status, 401);
  await p.http('POST', '/auth/google', { credential: 'ok:2' });
  assert.equal((await p.http('POST', '/rooms', { name: 'x' })).status, 200);
  await a.close();
});

test('search is cached, decoded and stops at the daily limit', async () => {
  const p = await Person.guest('S');
  assert.equal((await new Person().http('GET', '/youtube/search?q=cats')).status, 401);
  assert.equal((await p.http('GET', '/youtube/search?q=cats')).body.results[0].title, "Tom & Jerry '24");
  await p.http('GET', '/youtube/search?q=%20CATS%20');
  assert.equal(searches, 1);
  await p.http('GET', '/youtube/search?q=dogs');
  const over = await p.http('GET', '/youtube/search?q=birds');
  assert.equal(over.body.code, 'search_limit');
  assert.equal(searches, 2);
});

test('a stalled answer from YouTube is retried once, then explained', async () => {
  const good = { items: [{ id: 'aaaaaaaaaaa', snippet: { title: 'T', channelTitle: 'C' } }] };
  // Headers arrive, then the body never does.
  const stalled = () => new Response(new ReadableStream({ start(c) { c.error(new DOMException('slow', 'TimeoutError')); } }));
  let calls = 0;
  const once = new YouTube(db, 'k', 5, (async () => (++calls === 1 ? stalled() : Response.json(good))) as typeof fetch);
  assert.equal((await once.lookup('aaaaaaaaaaa')).title, 'T');
  assert.equal(calls, 2);
  calls = 0;
  const always = new YouTube(db, 'k', 5, (async () => { calls++; return stalled(); }) as typeof fetch);
  await assert.rejects(always.lookup('aaaaaaaaaaa'), (e) => e instanceof YouTubeError && e.code === 'youtube_down');
  assert.equal(calls, 2);
});

test('durations and cleanup', async () => {
  assert.equal(parseDuration('PT1H2M3S'), 3723);
  assert.equal(parseDuration('P1DT1S'), 86401);
  assert.equal(parseDuration('P0D'), null, 'live stream');
  await cleanUp(db);
});
