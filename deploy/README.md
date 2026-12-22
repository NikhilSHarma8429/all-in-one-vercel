# Deploying

The website is a Cloudflare Worker at `nikhilsharma.space/all-in-one/`. The API and its database run in Docker on the VPS and are reached through the existing Cloudflare tunnel at `api.nikhilsharma.space/all-in-one/`. No port is opened and no DNS record points at the server.

Do the steps in this order, so the website never goes live without its API.

## 1. API on the VPS

As root:

```bash
git clone https://github.com/NikhilSHarma8429/all-in-one-vercel.git /opt/all-in-one
cd /opt/all-in-one/deploy
install -m 600 .env.example .env
sed -i "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(openssl rand -hex 24)/" .env
nano .env    # fill in GOOGLE_CLIENT_ID and YOUTUBE_API_KEY
docker compose up -d --build
```

Check it:

```bash
docker compose ps                                       # both "healthy" after about 30 seconds
ss -tlnp | grep 8001                                    # must show 127.0.0.1:8001, never 0.0.0.0
curl -s http://127.0.0.1:8001/all-in-one/healthz        # {"ok":true}
```

Set the database password once. Postgres reads it only when the database is first created, so changing it in `.env` later locks the API out.

## 2. Tunnel route

Cloudflare Zero Trust, Networks, Tunnels, `projects`, Published application routes, Add:

| Hostname | Path | Service |
|---|---|---|
| `api.nikhilsharma.space` | `^/all-in-one/` | `http://127.0.0.1:8001` |

`https://api.nikhilsharma.space/all-in-one/healthz` should now answer `{"ok":true}`.

## 3. Google sign-in

In Google Cloud, Google Auth Platform:

- Clients, your web client: add `https://nikhilsharma.space` under Authorised JavaScript origins.
- Audience: Publish app. Until then only the listed test users can sign in.

## 4. Website on Cloudflare

Workers, Create, import this GitHub repository:

| Setting | Value |
|---|---|
| Worker name | `all-in-one` (must match `wrangler.jsonc`) |
| Production branch | `main` |
| Root directory | `/` |
| Build command | `npm run build` |
| Deploy command | `npx wrangler deploy` |

Every push to `main` then updates the website. Don't add a custom domain in the dashboard; the route is in `wrangler.jsonc`.

## Updating the API

The API is not updated by a push. On the VPS:

```bash
cd /opt/all-in-one && git pull && cd deploy && docker compose up -d --build
```

Open rooms reconnect by themselves. After changing only `.env`, run `docker compose up -d`.

## Looking after it

```bash
docker compose logs --tail 100 api
docker stats --no-stream all-in-one-api all-in-one-db
```

- The two containers together are limited to 1 CPU core and 768 MB of memory, at low priority.
- **There are no backups.** Accounts, rooms and chat live only in the Docker volume `all-in-one_db`. `docker compose down` keeps it; `docker compose down -v` deletes everything.
