import type { Video } from '@aio/shared/protocol';
import type { Db } from './db.ts';

export class YouTubeError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}

const API = 'https://www.googleapis.com/youtube/v3';
const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };
// The search endpoint returns HTML-escaped titles.
const decode = (s: string) => s.replace(/&(amp|lt|gt|quot|#39);/g, (_, e: string) => entities[e]!);

export function parseDuration(iso: string | undefined): number | null {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(iso ?? '');
  if (!m) return null;
  const [d, h, min, s] = m.slice(1).map((n) => Number(n ?? 0)) as [number, number, number, number];
  return d * 86400 + h * 3600 + min * 60 + s || null; // 0 means a live stream
}

interface ApiItem {
  id: string | { videoId?: string };
  snippet: { title: string; channelTitle: string };
  contentDetails?: { duration?: string };
  status?: { embeddable?: boolean };
}

export class YouTube {
  db: Db; key: string | null; dailySearches: number; fetch: typeof fetch;
  constructor(db: Db, key: string | null, dailySearches: number, fetcher: typeof fetch = fetch) {
    this.db = db; this.key = key; this.dailySearches = dailySearches; this.fetch = fetcher;
  }

  /** Reads the whole answer, trying twice: a stalled connection usually works the second time. */
  private async get<T>(url: string): Promise<{ ok: true; data: T } | { ok: false; status: number }> {
    const headers: Record<string, string> = this.key && url.startsWith(API) ? { 'x-goog-api-key': this.key } : {};
    for (let attempt = 1; ; attempt++) {
      try {
        const res = await this.fetch(url, { signal: AbortSignal.timeout(6000), headers });
        // The body can stall too, so it is read inside the same try.
        return res.ok ? { ok: true, data: (await res.json()) as T } : { ok: false, status: res.status };
      } catch (err) {
        if (attempt < 2) continue;
        console.error(`YouTube didn't answer: ${(err as Error).name}`);
        throw new YouTubeError('youtube_down', "Couldn't reach YouTube. Try again in a moment.");
      }
    }
  }

  async lookup(videoId: string): Promise<Video> {
    if (this.key) {
      const res = await this.get<{ items?: ApiItem[] }>(`${API}/videos?part=snippet,contentDetails,status&id=${videoId}`);
      if (res.ok) {
        const item = res.data.items?.[0];
        if (!item) throw new YouTubeError('not_found', "That video doesn't exist or is private.");
        if (item.status?.embeddable === false) throw new YouTubeError('not_embeddable', "The owner doesn't allow that video to play outside YouTube.");
        return { videoId, title: item.snippet.title, channel: item.snippet.channelTitle, duration: parseDuration(item.contentDetails?.duration) };
      }
      console.error(`YouTube videos.list answered ${res.status}; using oEmbed instead`);
    }
    const res = await this.get<{ title: string; author_name: string }>(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}`);
    if (!res.ok && (res.status === 401 || res.status === 403)) throw new YouTubeError('not_embeddable', "That video is private or can't be played outside YouTube.");
    if (!res.ok) throw new YouTubeError('not_found', "That video doesn't exist or is private.");
    return { videoId, title: res.data.title, channel: res.data.author_name, duration: null };
  }

  async search(raw: string): Promise<Video[]> {
    if (!this.key) throw new YouTubeError('search_off', 'Search is off. Paste a YouTube link instead.');
    const query = raw.toLowerCase().replace(/\s+/g, ' ').trim();
    const [hit] = await this.db.query<{ results: Video[] }>(
      `SELECT results FROM search_cache WHERE query = $1 AND created_at > now() - interval '1 day'`, [query]);
    if (hit) return hit.results;

    // Google's quota day starts at midnight Pacific time.
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date());
    const [allowed] = await this.db.query(
      `INSERT INTO api_usage VALUES ($1, 1) ON CONFLICT (day) DO UPDATE SET searches = api_usage.searches + 1
       WHERE api_usage.searches < $2 RETURNING searches`, [day, this.dailySearches]);
    if (!allowed) throw new YouTubeError('search_limit', "Today's searches are used up. Paste a YouTube link instead.");

    const params = new URLSearchParams({ part: 'snippet', type: 'video', videoEmbeddable: 'true', maxResults: '15', q: query });
    const res = await this.get<{ items?: ApiItem[] }>(`${API}/search?${params}`);
    if (!res.ok) {
      console.error(`YouTube search.list answered ${res.status}`);
      throw new YouTubeError('search_failed', 'YouTube search is not working right now. Paste a link instead.');
    }
    const items = res.data.items ?? [];
    const results = items.flatMap((i): Video[] => typeof i.id === 'object' && i.id.videoId
      ? [{ videoId: i.id.videoId, title: decode(i.snippet.title), channel: decode(i.snippet.channelTitle), duration: null }] : []);
    await this.db.query(
      `INSERT INTO search_cache (query, results) VALUES ($1, $2)
       ON CONFLICT (query) DO UPDATE SET results = excluded.results, created_at = now()`, [query, JSON.stringify(results)]);
    return results;
  }
}
