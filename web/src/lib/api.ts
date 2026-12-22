import type { AppInfo, User, Video } from '@aio/shared/protocol';

// VITE_API_URL overrides the address, for example to test a build against another server.
const API = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? `${location.origin}/all-in-one/api` : 'https://api.nikhilsharma.space/all-in-one');
export const socketUrl = (code: string) => `${API.replace(/^http/, 'ws')}/ws?room=${encodeURIComponent(code)}`;

export class ApiError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}

async function call<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(API + path, {
      method: body === undefined ? 'GET' : 'POST', credentials: 'include', signal,
      ...(body !== undefined && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new ApiError('offline', "Can't reach the server. Check your connection and try again.");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new ApiError(data?.code ?? 'internal', data?.message ?? 'The server had a problem. Try again in a moment.');
  return data as T;
}

export const api = {
  me: () => call<AppInfo>('/me'),
  guest: (name: string) => call<{ user: User }>('/auth/guest', { name }),
  google: (credential: string) => call<{ user: User }>('/auth/google', { credential }),
  logout: () => call('/auth/logout', {}),
  createRoom: (name: string) => call<{ code: string }>('/rooms', { name }),
  room: (code: string) => call<{ code: string; name: string; online: number }>(`/rooms/${encodeURIComponent(code)}`),
  search: (q: string) => call<{ results: Video[] }>(`/youtube/search?q=${encodeURIComponent(q)}`),
};
export const messageOf = (err: unknown) => (err instanceof ApiError ? err.message : 'Something went wrong. Try again.');
