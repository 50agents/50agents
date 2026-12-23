# Self-hosting 50agents

50agents is one Node server with its data in SQLite files in one folder. Everything that reaches outside apps or an AI model goes through your own viaSocket account.

## 1. viaSocket keys

1. Make a free account at [flow.viasocket.com](https://flow.viasocket.com/?utm_source=50agents&utm_medium=oss&utm_campaign=selfhost).
2. In the repo folder: `cp .env.example .env`, then `npx viasocket-apps setup --new`. Sign in, pick the workspace, click **Allow**. It writes these to `.env`:

| Name | What it is |
|---|---|
| `VIASOCKET_ORG_ID` | your viaSocket organization |
| `VIASOCKET_PROJECT_ID` | the embed project made for this copy of 50agents (`--new`) |
| `VIASOCKET_EMBED_SECRET` | signs every call to viaSocket and the hooks viaSocket calls back. Treat it as a password |

The dashboard's **Install Code** page shows the same three values if you prefer to copy them by hand. `setup` also writes `VIASOCKET_AGENT_TOKEN`; 50agents does not read it, and you may delete that line.

What your crew uses (AI answers, app actions, automation runs) counts against that account. viaSocket's free plan includes 100K tasks a month; past that, viaSocket bills the account.

## 2. A public address

AI agents and automations work by viaSocket calling your server back (`/hooks/...`). So a server needs an address the internet can reach, ideally https:

- Put 50agents behind a reverse proxy (Caddy, nginx, Traefik) with https, and set `PUBLIC_URL=https://agents.example.com`.
- With https, sign-in cookies are marked secure by themselves.
- Set `TRUST_PROXY=1` behind your proxy, so wrong sign-in tries are counted per real visitor (the proxy's `X-Forwarded-For`). Without a proxy, leave it unset: the header is then ignored, so nobody can fake it.

On your own computer you can try everything that needs no call back (chat, connections, app actions). For a full test, open a short-lived tunnel (for example `cloudflared tunnel --url http://127.0.0.1:5300`) and start with `AUTH_MODE=off PUBLIC_URL=<the address it prints>`. The server refuses a public `PUBLIC_URL` with no sign-in unless `AUTH_MODE=off` is set out loud, because anyone with that address is an Owner: close the tunnel when you are done.

## 3. Sign-in

`AUTH_MODE` decides it:

| Value | Who it is for |
|---|---|
| `password` (Docker's default) | One workspace, people sign in with email and password. The first Owner comes from `OWNER_EMAIL` and `OWNER_PASSWORD` (10+ characters) at the first start; remove `OWNER_PASSWORD` once you have signed in. Owners and Admins add people on Settings › Team, which gives each a one-time password to pass on; nothing opens until they pick their own. An Admin resets a Member's password, an Owner anyone's. Ten wrong tries for one email from one address (or 30 from one address) wait 15 minutes; the same email from another address still signs in |
| `36blocks` | Sign-in through your own 36Blocks block (`BLOCK_REF`), a workspace per business |
| `off` | No sign-in: only on your own computer. The server refuses to start this way on any address but 127.0.0.1 |

## 4. Run it

### Docker

```bash
docker compose up -d
docker compose logs -f          # "50agents on :5300", and which features loaded
```

This pulls the ready-made image `ghcr.io/50agents/50agents` (amd64 and arm64); add `--build` to build it from your checkout. The data lives in the `50agents-data` volume (`/data` in the container). The image runs as a non-root user and has a health check on `/api/health`.

### Node

```bash
npm ci
npm run build
AUTH_MODE=password HOST=0.0.0.0 PUBLIC_URL=https://agents.example.com npm start
```

`DATA_DIR` sets where the data goes (default `./data`).

## 5. Settings

Every variable is in `.env.example` with a line on each. The ones a server usually sets:

| Name | Default | What it does |
|---|---|---|
| `PORT` | 5300 | The port |
| `HOST` | 127.0.0.1 (0.0.0.0 in Docker) | The address the server listens on |
| `PUBLIC_URL` | http://localhost:PORT | The address viaSocket calls back |
| `DATA_DIR` | ./data | Where the SQLite files live |
| `AUTH_MODE` | off locally; password in Docker | See Sign-in |
| `OWNER_EMAIL`, `OWNER_PASSWORD` | | The first Owner (password mode) |
| `WORKSPACE_TZ` | UTC | The time zone a new workspace starts in (each changes its own on Settings › Workspace) |
| `WORKSPACE_ID` | ws-local-<user> | The workspace's viaSocket user (its connections, chats and memory). Set it once and keep it |
| `TIMER` | on for a server with sign-in | The built-in 5-minute timer: agents' schedules, Care, clean-ups. Turn it off only if something else calls `POST /tasks/tick` every 5 minutes |
| `TRUST_PROXY` | | `1` behind your own reverse proxy (see A public address) |
| `TOOLS_KEY` | | 32+ random characters; seals keys for AI agents' custom tools |
| `POSTHOG_KEY` | | Your own PostHog project, if you want product analytics. Unset: nothing is sent |
| `PRIVACY_URL` | | Your own privacy policy (https), linked under the 36Blocks sign-in card. Unset: no legal line |
| `FIREBASE_*` | | Push notifications for the phone app, from your own Firebase project |

## 6. Backups and upgrades

- **Back up** the data folder (the Docker volume, or `DATA_DIR`): `auth.db` (people and workspaces) and `ws/` (each workspace's database and files). Stop the server first, or copy with `sqlite3 <file> ".backup <copy>"`, so a copy is never taken mid-write. Keep `.env` safe too: the same `VIASOCKET_EMBED_SECRET` is needed to reach the connections you made.
- **Upgrade:** `docker compose pull && docker compose up -d` for the ready-made image (pin a version with `FIFTYAGENTS_TAG`). From source: `git pull`, then `docker compose up -d --build` (or `npm ci && npm run build` and restart). Database changes run by themselves at start; they only ever add.

## 7. Check it

- `GET /api/health` lists the features that loaded, any that failed, and warnings.
- `npm run smoke -- <your address>` runs every feature's end-to-end journeys against a running copy. On a copy with sign-in it needs `SMOKE_LOGIN=1` on the server (off by default) and the same `VIASOCKET_EMBED_SECRET` in your local `.env`. It spends real viaSocket usage: `SMOKE_ONLY=none` runs only the free checks.
