import { randomInt } from 'node:crypto';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { WebSocketServer } from 'ws';
import { z } from 'zod';
import { LIMITS } from '@aio/shared/constants';
import type { AppInfo } from '@aio/shared/protocol';
import { Auth, COOKIE, SESSION_DAYS, googleVerifier, type VerifyGoogle } from './auth.ts';
import type { Config } from './config.ts';
import type { Db } from './db.ts';
import { Hub, type HubOptions } from './hub.ts';
import { YouTube, YouTubeError } from './youtube.ts';

export interface Overrides { fetch?: typeof fetch; verifyGoogle?: VerifyGoogle; hub?: HubOptions; quiet?: boolean }

const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789'; // no look-alikes
const newCode = () => Array.from({ length: 8 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
const nameBody = z.object({ name: z.string().trim().min(1).max(LIMITS.name) });
const roomBody = z.object({ name: z.string().trim().min(1).max(LIMITS.roomName) });
const googleBody = z.object({ credential: z.string().max(4096) });
const searchQuery = z.object({ q: z.string().trim().min(2).max(100) });
const limit = (max: number, timeWindow: string) => ({ config: { rateLimit: { max, timeWindow } } });

export async function buildApp(config: Config, db: Db, overrides: Overrides = {}) {
  const app = Fastify({ logger: overrides.quiet ? false : { level: config.production ? 'info' : 'warn' }, bodyLimit: 16 * 1024 });
  const auth = new Auth(db);
  const youtube = new YouTube(db, config.youtubeKey, config.dailySearches, overrides.fetch);
  const hub = new Hub(db, youtube, overrides.hub);
  const verifyGoogle = overrides.verifyGoogle ?? (config.googleClientId ? googleVerifier(config.googleClientId) : null);
  const guestsCanCreate = !config.googleClientId;
  const ipOf = (req: { headers: Record<string, unknown>; socket: { remoteAddress?: string } }) =>
    (config.trustCloudflare && typeof req.headers['cf-connecting-ip'] === 'string' && req.headers['cf-connecting-ip']) || req.socket.remoteAddress || 'unknown';

  await app.register(cookie);
  await app.register(cors, { origin: config.origins, credentials: true });
  await app.register(rateLimit, { max: 120, timeWindow: '1 minute', keyGenerator: (req) => ipOf(req) });

  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    if (err instanceof z.ZodError) return reply.code(400).send({ code: 'bad_request', message: 'Check what you entered and try again.' });
    if (err instanceof YouTubeError) return reply.code(503).send({ code: err.code, message: err.message });
    if (err.statusCode === 429) return reply.code(429).send({ code: 'slow_down', message: 'Too many tries. Wait a minute.' });
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ code: 'bad_request', message: 'That request was not valid.' });
    console.error(err);
    return reply.code(500).send({ code: 'internal', message: 'Something went wrong. Try again.' });
  });

  // Browsers always send Origin on these, so other websites can't act for a signed-in user.
  app.addHook('onRequest', async (req, reply) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !config.origins.includes(req.headers.origin ?? '')) {
      return reply.code(403).send({ code: 'bad_origin', message: 'Not allowed.' });
    }
  });

  const currentUser = (req: FastifyRequest) => auth.userFor(req.cookies[COOKIE]);
  const cookieOptions = { path: config.base, httpOnly: true, sameSite: 'lax', secure: config.production } as const;
  // Must not return reply: awaiting a Fastify reply waits until it has been sent.
  const signIn = async (reply: FastifyReply, userId: string) => {
    reply.setCookie(COOKIE, await auth.startSession(userId), { ...cookieOptions, maxAge: SESSION_DAYS * 86400 });
  };

  await app.register(async (r) => {
    r.get('/healthz', async () => { await db.query('SELECT 1'); return { ok: true }; });

    r.get('/me', async (req): Promise<AppInfo> => ({
      user: await currentUser(req), googleClientId: config.googleClientId, search: !!config.youtubeKey, guestsCanCreate,
    }));

    r.post('/auth/guest', limit(10, '1 minute'), async (req, reply) => {
      const { name } = nameBody.parse(req.body);
      const existing = await currentUser(req);
      if (existing) return { user: await auth.rename(existing.id, name) };
      const user = await auth.createGuest(name);
      await signIn(reply, user.id);
      return { user };
    });

    r.post('/auth/google', limit(20, '1 minute'), async (req, reply) => {
      if (!verifyGoogle) return reply.code(404).send({ code: 'google_off', message: 'Google sign-in is not set up.' });
      const { credential } = googleBody.parse(req.body);
      let profile;
      try { profile = await verifyGoogle(credential); }
      catch { return reply.code(401).send({ code: 'google_failed', message: "Google sign-in didn't work. Try again." }); }
      const user = await auth.signInWithGoogle(profile, await currentUser(req));
      await auth.endSession(req.cookies[COOKIE]);
      await signIn(reply, user.id);
      return { user };
    });

    r.post('/auth/logout', async (req, reply) => {
      await auth.endSession(req.cookies[COOKIE]);
      reply.clearCookie(COOKIE, cookieOptions);
      return { ok: true };
    });

    r.post('/rooms', limit(10, '10 minutes'), async (req, reply) => {
      const user = await currentUser(req);
      if (!user || (user.guest && !guestsCanCreate)) return reply.code(401).send({ code: 'sign_in', message: 'Sign in to create a room.' });
      const { name } = roomBody.parse(req.body);
      const code = newCode();
      await db.query('INSERT INTO rooms (code, name, owner_id) VALUES ($1, $2, $3)', [code, name, user.id]);
      return { code };
    });

    r.get<{ Params: { code: string } }>('/rooms/:code', async (req, reply) => {
      const [room] = await db.query<{ code: string; name: string }>('SELECT code, name FROM rooms WHERE code = $1', [req.params.code]);
      if (!room) return reply.code(404).send({ code: 'not_found', message: "That room doesn't exist." });
      return { ...room, online: await hub.online(room.code) };
    });

    r.get('/youtube/search', limit(15, '1 minute'), async (req, reply) => {
      if (!(await currentUser(req))) return reply.code(401).send({ code: 'sign_in', message: 'Join first.' });
      return { results: await youtube.search(searchQuery.parse(req.query).q) };
    });
  }, { prefix: config.base });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 });
  const perIp = new Map<string, number>();
  app.server.on('upgrade', (req, socket, head) => {
    const refuse = (status: string) => { socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`); };
    socket.on('error', () => socket.destroy());
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://x');
      if (url.pathname !== `${config.base}/ws`) return refuse('404 Not Found');
      if (!config.origins.includes(req.headers.origin ?? '')) return refuse('403 Forbidden');
      const ip = ipOf(req);
      if ((perIp.get(ip) ?? 0) >= 30) return refuse('429 Too Many Requests');
      const user = await auth.userFor(app.parseCookie(req.headers.cookie ?? '')[COOKIE]);
      if (socket.destroyed) return;
      wss.handleUpgrade(req, socket, head, (ws) => {
        perIp.set(ip, (perIp.get(ip) ?? 0) + 1);
        ws.on('close', () => { const n = perIp.get(ip)! - 1; if (n) perIp.set(ip, n); else perIp.delete(ip); });
        if (!user) return ws.close(4001, 'signed_out');
        hub.connect(ws, user, url.searchParams.get('room') ?? '').catch((err) => { console.error(err); ws.close(1011); });
      });
    })().catch((err) => { console.error(err); refuse('500 Internal Server Error'); });
  });

  // preClose runs before the HTTP server waits for its connections to finish.
  app.addHook('preClose', async () => { await hub.close(); setTimeout(() => wss.clients.forEach((c) => c.terminate()), 1000).unref(); });
  return app;
}
