import { mkdirSync } from 'node:fs';
import type { Config } from './config.ts';

export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  close(): Promise<void>;
}

// Append only: never edit an entry that has been deployed.
const migrations = [
  `CREATE TABLE users (
     id text PRIMARY KEY, name text NOT NULL, google_sub text UNIQUE,
     created_at timestamptz NOT NULL DEFAULT now());
   CREATE TABLE sessions (
     token_hash text PRIMARY KEY, user_id text NOT NULL REFERENCES users ON DELETE CASCADE,
     expires_at timestamptz NOT NULL);
   CREATE INDEX ON sessions (user_id);
   CREATE TABLE rooms (
     code text PRIMARY KEY, name text NOT NULL,
     owner_id text REFERENCES users ON DELETE SET NULL,
     state jsonb, active_at timestamptz NOT NULL DEFAULT now(),
     created_at timestamptz NOT NULL DEFAULT now());
   CREATE INDEX ON rooms (owner_id);
   CREATE TABLE messages (
     id text PRIMARY KEY, room_code text NOT NULL REFERENCES rooms ON DELETE CASCADE,
     user_id text NOT NULL, name text NOT NULL, body text NOT NULL,
     created_at timestamptz NOT NULL DEFAULT now());
   CREATE INDEX ON messages (room_code, created_at DESC);
   CREATE TABLE search_cache (
     query text PRIMARY KEY, results jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
   CREATE TABLE api_usage (day text PRIMARY KEY, searches int NOT NULL);`,
];

export async function openDb(config: Pick<Config, 'databaseUrl' | 'dataDir'>): Promise<Db> {
  let db: Db;
  let exec: (sql: string) => Promise<unknown>;
  if (config.databaseUrl) {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 8 });
    pool.on('error', (err) => console.error('Idle database connection failed:', err.message));
    db = { query: async (sql, params) => (await pool.query(sql, params)).rows, close: () => pool.end() };
    exec = (sql) => pool.query(sql);
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    if (config.dataDir) mkdirSync(config.dataDir, { recursive: true });
    const lite = await PGlite.create(config.dataDir ? `${config.dataDir}/pg` : undefined);
    db = { query: async <T>(sql: string, params?: unknown[]) => (await lite.query<T>(sql, params)).rows, close: () => lite.close() };
    exec = (sql) => lite.exec(sql);
  }
  await exec('CREATE TABLE IF NOT EXISTS migrations (version int PRIMARY KEY)');
  const [row] = await db.query<{ v: number }>('SELECT coalesce(max(version), 0)::int AS v FROM migrations');
  for (let v = row!.v; v < migrations.length; v++) {
    await exec(`BEGIN; ${migrations[v]} INSERT INTO migrations VALUES (${v + 1}); COMMIT;`);
  }
  return db;
}

/** Old guests, sessions and empty rooms are deleted so the database stays small. */
export async function cleanUp(db: Db) {
  await db.query(`DELETE FROM sessions WHERE expires_at < now()`);
  await db.query(`DELETE FROM rooms WHERE active_at < now() - interval '30 days'`);
  await db.query(`DELETE FROM search_cache WHERE created_at < now() - interval '1 day'`);
  await db.query(`DELETE FROM users u WHERE google_sub IS NULL AND created_at < now() - interval '1 day'
    AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.user_id = u.id)
    AND NOT EXISTS (SELECT 1 FROM rooms r WHERE r.owner_id = u.id)`);
}
