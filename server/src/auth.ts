import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { User } from '@aio/shared/protocol';
import type { Db } from './db.ts';

export const COOKIE = 'aio_session';
export const SESSION_DAYS = 30;
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
interface Row { id: string; name: string; google_sub: string | null }
const toUser = (r: Row): User => ({ id: r.id, name: r.name, guest: !r.google_sub });

export interface GoogleProfile { sub: string; name: string }
export type VerifyGoogle = (credential: string) => Promise<GoogleProfile>;

export function googleVerifier(clientId: string): VerifyGoogle {
  const keys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
  return async (credential) => {
    const { payload } = await jwtVerify(credential, keys, {
      audience: clientId, issuer: ['https://accounts.google.com', 'accounts.google.com'],
      algorithms: ['RS256'], requiredClaims: ['sub', 'exp'],
    });
    // Only the ID and first name are kept; no email is stored.
    return { sub: payload.sub!, name: String(payload.given_name || payload.name || 'Someone') };
  };
}

export class Auth {
  db: Db;
  constructor(db: Db) { this.db = db; }

  async userFor(token: string | undefined): Promise<User | null> {
    if (!token) return null;
    const [row] = await this.db.query<Row>(
      `SELECT u.id, u.name, u.google_sub FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.expires_at > now()`, [hash(token)]);
    return row ? toUser(row) : null;
  }

  async startSession(userId: string): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    await this.db.query(`INSERT INTO sessions VALUES ($1, $2, now() + make_interval(days => $3))`, [hash(token), userId, SESSION_DAYS]);
    return token;
  }

  async endSession(token: string | undefined) {
    if (token) await this.db.query('DELETE FROM sessions WHERE token_hash = $1', [hash(token)]);
  }

  async createGuest(name: string): Promise<User> {
    const [row] = await this.db.query<Row>('INSERT INTO users (id, name) VALUES ($1, $2) RETURNING id, name, google_sub', [randomUUID(), name]);
    return toUser(row!);
  }

  async rename(userId: string, name: string): Promise<User> {
    const [row] = await this.db.query<Row>('UPDATE users SET name = $2 WHERE id = $1 RETURNING id, name, google_sub', [userId, name]);
    return toUser(row!);
  }

  /** A guest who signs in for the first time keeps their ID, and so their rooms. */
  async signInWithGoogle(profile: GoogleProfile, current: User | null): Promise<User> {
    const [existing] = await this.db.query<Row>('SELECT id, name, google_sub FROM users WHERE google_sub = $1', [profile.sub]);
    if (existing) return toUser(existing);
    if (current?.guest) {
      const [row] = await this.db.query<Row>(
        'UPDATE users SET google_sub = $2 WHERE id = $1 AND google_sub IS NULL RETURNING id, name, google_sub', [current.id, profile.sub]);
      if (row) return toUser(row);
    }
    const [row] = await this.db.query<Row>(
      `INSERT INTO users (id, name, google_sub) VALUES ($1, $2, $3)
       ON CONFLICT (google_sub) DO UPDATE SET google_sub = excluded.google_sub RETURNING id, name, google_sub`,
      [randomUUID(), profile.name.slice(0, 32), profile.sub]);
    return toUser(row!);
  }
}
