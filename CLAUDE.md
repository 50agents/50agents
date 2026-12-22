# 50agents: how to work here

The 50agents product: an AI crew for a business, built on the viaSocket SDK. A business talks to Captain (named Chief in code: folders, routes, tool names and the `CHIEF` constant still say chief; every word a person sees says Captain), its main AI, and gets agents and apps that do the work in its real tools. **People run this on their real business data and real sends:** build for that, not for a demo. Sign-in (password or 36Blocks), workspaces, invites and roles are built.

This file is for anyone changing the code, people and AI coding tools alike. `AGENTS.md` points here.

## Repo and pull requests

Start at `README.md`, then `CONTRIBUTING.md`. Work on a branch of your fork and open a pull request to `main`. Maintainers review and merge; the hosted 50agents Cloud is deployed by them from a private downstream copy.

- Ids like **D214** (a decision) and **P71** (a problem found and fixed) in the notes point to the maintainers' logs, which are not in this repo. The note around each one says what was decided and why; that is all you need.
- If an issue leaves a product call open, choose the safest reading, say so in the pull request, and list the question.

## Read first, in this order

0. `README.md`: what the repo is, how to run it, the map.
1. `PRODUCT.md`: what the product does and what is in or out.
2. `DESIGN.md`: how every screen looks and behaves (shadcn/ui as it is, the characters, the widget kit).
3. `CODEMAP.md`: every file, export, route and table. Generated on each commit; never edit it by hand.
4. Your feature's own `src/features/<feature>/CLAUDE.md`.
5. For viaSocket calls: the types in `node_modules/viasocket-apps/dist/esm/*.d.ts` (they are its documentation) and the SDK's README (`node_modules/viasocket-apps/README.md`).

## Run it

- `npm install` (it also turns on the commit hook through the `prepare` script), then `npm run dev`: the server on PORT (default 5300) and the screens on PORT+1. Two at once: `PORT=5310 npm run dev`.
- **Local runs** make a viaSocket user of their own (`ws-local-<you>-<folder>`) and need no sign-in; they listen on this computer only. Name every test agent, automation and chat `Test ...` and delete it when done. Test sends go to your own address only.
- `.env` holds the viaSocket keys (`VIASOCKET_ORG_ID`, `VIASOCKET_PROJECT_ID`, `VIASOCKET_EMBED_SECRET`; `npx viasocket-apps setup --new` writes them); `.env.example` lists every variable the code reads. Never print, log, copy or commit them.
- `npm run typecheck`, `npm test` (files named `*.test.ts`; no real keys needed), `npm run codemap`, `npm run smoke` (the end-to-end check; see below).
- Health: `/api/health` shows which features loaded and which failed.
- Open the screens in Chrome or Safari for anything with a sign-in popup (Connect).
- **AI tools:** viaSocket calls our tool endpoints over the internet, which cannot reach a local run. Test a tool endpoint with `node scripts/hook.mjs <feature>/<tool> '<json>' <port>` (the same call viaSocket makes), and test the AI side with the tool's answer in hand. Mark the full round trip UNTESTED until it has run on a public address.
- **A full round trip from a local run:** open a quick tunnel (`cloudflared tunnel --no-autoupdate --url http://127.0.0.1:<PORT>`, no account needed), then start the app with `AUTH_MODE=off PORT=<PORT> PUBLIC_URL=<the https address it prints> npm run dev` (the server refuses a public `PUBLIC_URL` with no sign-in unless `AUTH_MODE=off` is said out loud); tool URLs and hook scripts made during this run point at the tunnel. **A local run has no sign-in, so while the tunnel is open anyone with its address can reach that run.** Open a tunnel only for the test, close it as soon as the test is done, never share the address, and delete any automation or watch the test made (their viaSocket scripts still point at the dead address).
- Self-hosting a server: `docs/self-hosting.md`.

## How the code is laid out

- **One folder per feature:** `src/features/<feature>/` holds `CLAUDE.md` (required), `client.tsx` (screens and nav, see `src/features/types.ts`), `server.ts` (routes, AI tool endpoints, migrations, timer work, see `src/server/feature.ts`), and anything else it needs. The shell and the server find features by themselves: adding one touches no shared file.
- **Chief grows with the product:** every feature tells Chief about itself through its `prompt` (what it does, its screens by path, so Chief can open them with the `open` widget) and lends Chief `tools` for acting there. Done includes asking Chief about the new part in a chat and getting a right answer.
- **Anything that needs the person's yes is a Needs you item:** never only a confirm in a chat. Open it with `openNeed(item)` from `src/features/needs/server.ts` (the item's shape is `NeedItem` in `src/server/feature.ts`); it stays open until they answer, on the Needs you screen, on Home and in the chat it came from; your feature's `onNeed(answer)` does the thing. Only the person's tap answers it, never Chief. Every question card also has Dismiss: `onNeed` then gets the choice `"dismissed"` and must do nothing (no send, no receipt; Needs you writes the receipt).
- **Gates on AI work:** `askAI` refuses new AI work while a gate registered with `onGate(fn)` in `src/server/ai.ts` returns a reason (Settings registers the breaker on automatic spend, and a billing plug's out-of-credits gate when one is installed). Anything that starts AI or app work outside askAI (Chief's streamed chat, Tasks' app actions) checks `blocked()` first and says the reason plainly.
- **Files for the AI:** a person's file (a voice note, a PDF, a sheet) is uploaded with `POST /api/files` (multipart `file`, 25 MB, audio, images, video, PDFs, sheets, documents, text) and kept 30 days. Pass `attachments: attachmentsFor(ids)` from `src/server/files.ts` to the AI send: each is a signed public URL that works until the file's 30 days end, because viaSocket sends every earlier attachment in a thread to the model again with each new message, and one dead link makes every later message in that chat fail (P137). Any other link (`fileUrl(id, ttlMs)`, such as a voice note's 10-minute playback) ends at its own time. Every link stops once the file is 30 days old or deleted (`deleteFile`); the timer sweeps every workspace's old files. A local run's URL is http, which viaSocket cannot fetch: test that on a public https address.
- **Home blocks:** a feature can put a block on Home under Chief's row with `Home: { order, Component }` in its `client.tsx` (`src/features/types.ts`).
- **Routes:** a feature's `api` is mounted at `/api/<feature>` (behind sign-in); its `hooks` at `/hooks/<feature>` (called by viaSocket, checked by a header); its `open` at `/open/<feature>` (outside sign-in, for callers that sign their own requests: check the signature yourself). Build AI tools with `tool()` in `src/server/tools.ts`.
- **Tables** are named `<feature>_<thing>`. Migrations only grow: never edit one that shipped, add the next.
- **Shared parts:** `src/App.tsx` (shell), `src/server/*`, `src/lib/*`, `src/components/ui/*`, `src/face.tsx`, `src/widgets/types.ts`, `package.json`, `Dockerfile`, the docs at this level. Change one only with a maintainer's yes in the issue, and say why in the pull request.
- **Screens never import server code.** The codemap script refuses the commit if a screen file imports from `src/server` or a `server.ts`.
- Screens read and write through `useApi`, `useSend`, `refresh` in `src/lib/api.ts`. Paths, not hashes: `go("/connections")`.
- Names shown to people come from `src/lib/product.ts` (`CHIEF`), never typed in.

## viaSocket rules (they bind every feature)

- Every viaSocket call goes through `viasocket-apps` on the server (`src/server/viasocket.ts`). The secret, every `script_id`, every `auth_id`, AI prompts and tool headers stay on the server, never in screens, URLs, logs or committed files. The only value a browser may hold is the per-user embed token for the Connect popup.
- **Test every call on a real account before building on it.** A call that writes or sends is tested on something made for the test (a message to the owner, a sheet named "viaSocket test"), never on real data. Anything never run is marked **UNTESTED** with why, and is not called done.
- Write code from the real response, not a page's sample. Read action keys from `listActions` at build time; never type keys or slugs from memory.
- Missing in viaSocket: report it to viaSocket, leave `VIASOCKET-PENDING: <what>` in the code, build the rest. Never fake it.
- **A tool answers with JSON** (`c.json(...)`), never text: viaSocket rejects text/plain ("Attempt to decode JSON with unexpected mimetype"). Say plainly in it what happened and what comes next (`{ ok, askedThePerson, where, next }` is the pattern); a bare `saved: false` reads to the model as a tool error.
- Run `npx -y viasocket-apps check src` before reporting; fix every FAIL.

## Keep the knowledge current: the harness

Any AI that opens this folder must be able to continue from the files alone. The harness:

| File | What it holds | Who keeps it |
|---|---|---|
| `CLAUDE.md` (this file) | how to work here, the rules | maintainers |
| `PRODUCT.md` | what the product does, what is in or out | maintainers |
| `DESIGN.md` | the look and the parts | maintainers |
| `CODEMAP.md` | the map: every feature (what it does, its screens), every file, export, route and table | generated on every commit, never by hand |
| `src/features/<feature>/CLAUDE.md` | that feature's notes | whoever changes the feature, in the same commit as its code |
| `src/widgets/CLAUDE.md` | the widget kit's contract and parts | whoever changes the kit, same commit |
| `README.md`, `docs/`, `.env.example` | the front door, self-hosting, the architecture, every env variable | maintainers |

Feature notes have these sections, in this order: **What it does** · **Screens** · **Server** (routes, tables, timer) · **viaSocket calls** (each one, tested or UNTESTED, with the date) · **Decisions** (with the team's words and why) · **Open**. Extra sections may follow Server.

Since D293 (21 Nov) every feature also has a **Promises** section after Server: (1) what it offers other features (routes, tools, hooks, cards, tables they read); (2) what it reads or calls from other features and viaSocket; (3) every line elsewhere that describes it (Captain's prompt, tool descriptions), quoted and marked true or false. Changing anything in Promises is called out in the pull request, with the features it affects. Captain's notes also list every line in its prompt and tools that describes another feature, with that feature's owner.

**The commit hook enforces it** (`.githooks/pre-commit`; run `git config core.hooksPath .githooks` once per clone):
- `CODEMAP.md` is regenerated and staged;
- every feature folder has a `CLAUDE.md` with the six sections;
- no screen file imports server code;
- a commit that changes a feature's code, or the widget kit, without its `CLAUDE.md` is refused. If nothing the notes say has changed: `DOCS_OK=1 git commit ...`, and say why in the commit message.

Write the notes for the next AI, not for the log: what is true now, not the history of how it got there. Keep each file short enough to read in one go.

## How the parts stay working together

People build separate parts; these keep them one product:

- **Contracts:** a feature talks to the rest only through them. `Feature` and `NeedItem` in `src/server/feature.ts`; `ClientFeature`, `NavItem` and `SmokeJourney` in `src/features/types.ts`; the registry (`src/server/registry.ts`); the widget kit's types (`src/widgets/types.ts`); and helpers a feature exports on purpose and names in its notes (Connections' `scriptFor`, Needs you's `openNeed`). Never reach into another feature's tables or files. A contract change comes with a test (`src/server/registry.test.ts` is the pattern).
- **What the person said is kept by our server:** card values, set-up picks and details go in the prompt on every call. Never rely on viaSocket's thread history, which keeps about 7 exchanges word for word and summarises the rest.
- **Security review:** anything that fetches URLs, runs code, creates outbound flows or keeps secrets says so in the pull request and gets a careful review before it merges.
- **Never trust an AI-written id:** an app slug, key or address the AI wrote is checked against the real catalog or our own store before it is used.
- **One feature's failure stays its own:** a feature that fails to load is listed in `/api/health` under `failed` and the rest runs. A feature whose `tools()` or `prompt()` throws is left out of Chief's call, and Chief keeps working.
- **The guard:** `/api/health` lists `warnings` when the features together lend Chief more than 20 tools (viaSocket's limit per call) or two tools with one name. The end-to-end check fails on any warning.
- **The end-to-end check:** `npm run smoke -- <address>` runs against a running copy (for a local `npm run dev`, the screens port: `npm run smoke -- http://localhost:5301`; it passes /api on). It signs in through the test login, which needs `VIASOCKET_EMBED_SECRET` in `.env`. Locally the viaSocket round trips fail by design; they pass only on a public address. It checks that every feature loaded with no warnings, that every screen opens, and then runs every feature's journeys through the same calls the screens and viaSocket make. AI journeys spend real viaSocket usage: `SMOKE_ONLY=<features>` runs only those features' journeys, `SMOKE_ONLY=none` only the free checks.
  - A tool round trip is proven by the tool-call log (`/api/harness/hooks`), which only a public address can fill.
- **Every feature adds its journeys:** `src/features/<feature>/smoke.ts`, a default export of `SmokeJourney[]`.
  - Each journey is a real path through the product, written with `t.get`, `t.post`, `t.ask` (one message to Chief, in a chat that is hidden afterwards), `t.hookHits` and `t.ok`.
  - Cover the main path, and every place you meet another feature (Chief's tools, Needs you, Home).
  - Clean up what a journey makes.
- **Before you open a pull request:** the typecheck, the tests, `npx -y viasocket-apps check src` and `npm run build` pass; screens are checked at 375px and 1280px (Back top left on every screen not reached from the navigation, details in `DetailPanel`, buttons by DESIGN.md's rules); a data change is tried on a copy of a real database. Say how it can fail and what the person sees.

## Git

- `npm install` sets `core.hooksPath` to `.githooks` through the `prepare` script (the hook regenerates `CODEMAP.md`); if it is off, run `git config core.hooksPath .githooks`.
- Branch from the latest `main`, keep a pull request to one feature or fix, and merge `main` into your branch before you open it.

## Writing

viaSocket has a lowercase v. No em dashes. The integration count is 2,300+. Every agent mention says "AI agent" or "browser agent" (D210: never "normal agent"). Words on screen are plain and short: no "workflow", "trigger", "token", "embed", "LLM".
