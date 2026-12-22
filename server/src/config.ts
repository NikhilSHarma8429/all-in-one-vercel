const env = process.env;
const number = (name: string, fallback: number) => {
  const value = env[name] ? Number(env[name]) : fallback;
  if (!Number.isFinite(value)) throw new Error(`${name} must be a number`);
  return value;
};

export interface Config {
  production: boolean;
  host: string;
  port: number;
  base: string;
  databaseUrl: string | null;
  dataDir: string | null;
  origins: string[];
  trustCloudflare: boolean;
  youtubeKey: string | null;
  googleClientId: string | null;
  dailySearches: number;
}

export function loadConfig(): Config {
  const production = env.NODE_ENV === 'production';
  const config: Config = {
    production,
    host: env.HOST || '127.0.0.1',
    port: number('API_PORT', 8001),
    base: '/all-in-one',
    databaseUrl: env.DATABASE_URL || null,
    dataDir: new URL('../.data', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'),
    origins: (env.ALLOWED_ORIGINS || 'http://localhost:5173,http://127.0.0.1:5173').split(',').map((s) => s.trim()),
    trustCloudflare: env.TRUST_CLOUDFLARE === '1',
    youtubeKey: env.YOUTUBE_API_KEY || null,
    googleClientId: env.GOOGLE_CLIENT_ID || null,
    dailySearches: number('YOUTUBE_DAILY_SEARCHES', 90),
  };
  if (production) {
    for (const [name, value] of [['DATABASE_URL', config.databaseUrl], ['GOOGLE_CLIENT_ID', config.googleClientId], ['ALLOWED_ORIGINS', env.ALLOWED_ORIGINS]]) {
      if (!value) throw new Error(`${name} is required in production`);
    }
  }
  return config;
}
