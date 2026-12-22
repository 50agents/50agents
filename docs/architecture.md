# How 50agents is built

## The parts

- **Screens** (`src/`, Vite + React 19 + Tailwind 4 + shadcn/ui): phone first. The shell (`src/App.tsx`) finds every `src/features/*/client.tsx` and builds the navigation from them.
- **Server** (`src/server/`, Hono on Node 24): sign-in, workspaces, the database, AI calls, files, the timer. It finds every `src/features/*/server.ts` and mounts it.
- **Data:** `node:sqlite`. `auth.db` holds people, workspaces and sessions; each workspace has its own database and files under `ws/`.
- **viaSocket** (`viasocket-apps` SDK, `src/server/viasocket.ts`): every AI answer, app action, connection, automation and memory call. Each workspace is its own viaSocket user, so connections and chats never cross.

## Features

One folder each in `src/features/`, with a `CLAUDE.md` (what it does, screens, server, promises, viaSocket calls, decisions, open questions), usually a `client.tsx`, a `server.ts` and a `smoke.ts` (end-to-end journeys).

| Feature | What it is |
|---|---|
| `home` | Where everyone lands: Captain's box, what needs you, what the crew is doing |
| `chief` | Captain's chat (code name `chief`): answers, searches the web, builds agents and apps from an approved plan |
| `agents` | One list of everything that keeps working: AI agents, browser agents, automations, apps |
| `automations` | The same steps every time, with an AI step only where one is needed |
| `browser` | Works on websites when there is no app to connect |
| `apps` | The app builder: records, screens and numbers, run by a crew of agents |
| `tasks` | Captain's one-off or scheduled work in connected apps |
| `needs` | Needs you: every decision a person must make, one tap each |
| `activity` | The log of everything done, by whom, in which app |
| `memory` | What the workspace and each agent know, in viaSocket's AI memory |
| `connections` | The workspace's connected apps |
| `care` | The crew that keeps every agent running |
| `settings` | Workspace, autonomy, Care's rules, usage and limits, team |
| `onboarding` | The first minutes of a new workspace |
| `templates` | Ready-made agents and apps |

A feature's `server.ts` exports a `Feature` (`src/server/feature.ts`): `migrations`, `api` (mounted at `/api/<feature>`, behind sign-in), `hooks` (`/hooks/<feature>`, called by viaSocket and checked by a signed header), `open` (`/open/<feature>`, for callers that sign their own requests), `tick` (the 5-minute timer), `tools` (lent to Captain and agents), `prompt` and `live` (what Captain is told about it), and `onNeed` (the person's answer to a Needs you item).

Features talk to each other only through these contracts and helpers they export on purpose (see [CLAUDE.md](../CLAUDE.md)). Adding a feature touches no shared file.

## How a message to Captain flows

1. The person types in Captain's box. The screen posts it to `/api/chief/...`.
2. The server builds Captain's instructions: its own, plus each feature's `prompt` and `live` line, and the tools each feature lends (20 at most per call).
3. It sends the message to viaSocket's AI with those tools. Each tool is a URL on your server, `PUBLIC_URL/hooks/<feature>/<tool>`, with a header signed by `VIASOCKET_EMBED_SECRET` that names the workspace.
4. When the model calls a tool, viaSocket calls that URL. The server checks the header, runs the tool in that workspace, and answers with JSON. A tool that would send, spend or change access opens a Needs you item instead of acting.
5. The answer streams back to the screen. Its cost is recorded in Usage; spending limits and the breaker on automatic spend can refuse new AI work.
6. The person's tap on a Needs you item calls the feature's `onNeed`, which does the thing and writes a receipt to Activity.

AI agents run the same way on their schedule (the timer) or when an app event wakes them (a viaSocket hook calling `/hooks/agents/wake/<agent>`). Automations are viaSocket flows that the server builds and watches.

## Sign-in

`AUTH_MODE` picks password sign-in (`src/server/password.ts`, one workspace), 36Blocks (a workspace per business) or none (only on 127.0.0.1). Roles are Owner, Admin and Member.

## Checks

- `npm run typecheck`, `npm test` (node's test runner, no real keys needed), `npx -y viasocket-apps check src`.
- `npm run smoke` runs every feature's journeys against a running copy.
- The commit hook keeps `CODEMAP.md` and every feature's notes current.
