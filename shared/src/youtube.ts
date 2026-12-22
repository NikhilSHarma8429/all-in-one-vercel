const ID = /^[A-Za-z0-9_-]{11}$/;
const HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'www.youtube-nocookie.com']);

/** Accepts the usual YouTube link shapes. Returns null for anything else. */
export function parseVideoId(input: string): string | null {
  const text = input.trim();
  if (!/^(https?:\/\/)?([\w-]+\.)*(youtube|youtu|youtube-nocookie)\.\w+\//i.test(text)) return null;
  let url: URL;
  try { url = new URL(/^https?:/i.test(text) ? text : `https://${text}`); } catch { return null; }
  let id: string | null | undefined;
  if (url.hostname === 'youtu.be') id = url.pathname.split('/')[1];
  else if (HOSTS.has(url.hostname)) {
    const [, kind, value] = url.pathname.split('/');
    id = kind === 'watch' ? url.searchParams.get('v')
      : ['shorts', 'embed', 'live', 'v'].includes(kind ?? '') ? value : null;
  }
  return id && ID.test(id) ? id : null;
}
