# All In One

Watch YouTube together. Open a room, send the link, and everyone's video plays, pauses and skips at the same moment, with chat and a shared queue.

It began as a second-year college project that put YouTube and Spotify search on one site. That version is in `frontend/`.

## Run it

Needs Node 24 or newer. Nothing else: development uses an embedded Postgres stored in `server/.data`.

```
npm install
npm run dev
```

Open http://127.0.0.1:5173. To try two viewers in one browser, open the second at http://localhost:5173 (separate cookies).

Search and Google sign-in need keys. Copy `server/.env.example` to `server/.env` and fill them in. Without them, pasted links and guest names work.

## How it fits together

- `server/`: Fastify, WebSockets and Postgres. `room.ts` holds the rules, `hub.ts` connects sockets to rooms.
- `web/`: React and Vite. `lib/syncedPlayer.ts` keeps the YouTube player in step.
- `shared/`: message formats and the playback clock, used by both sides.

The server stores "at server time T the video was at second P". Each browser measures its clock difference from the server, works out where the video should be now, and corrects its player when it is more than 0.8 seconds off. Videos stream from YouTube to each viewer, never through this server.

## Checks

`npm test`, `npm run typecheck`, `npm run build`. A commit hook blocks anything that looks like a key.

## Deploy

The website runs on a Cloudflare Worker and the API in Docker on a VPS. Steps are in [deploy/README.md](deploy/README.md).
