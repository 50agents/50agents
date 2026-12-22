# Analytics (PostHog)

## What it does
Sends product analytics to PostHog for signed-in people on the hosted app: `posthog-js` identifies the person and the workspace and sends the 8 events the spec names.  The site joins the app through the page slug in `utm_content`.

## Screens
None. `Analytics.tsx` is mounted once in `src/main.tsx`; 1.5 s after the app paints it calls `startAnalytics()` and renders nothing.

## Server
- `GET /api/analytics/context`: `{ enabled: false }`, or the person id, workspace id, first-touch fields and whether the sign-up is due. `enabled` is true on the hosted app for real people, and anywhere with `POSTHOG=on`; never for the `smoke` or `local` person otherwise. The browser starts nothing when it is false, so a local run sends nothing.
- `POST /api/analytics/signed-up`: true once, for a person's first workspace made by them in the last day (`signupDue` in `server/track.ts`); older people never fire it.
- `GET /api/analytics/pending`, `POST /api/analytics/ack`: events the server confirmed, collected by the open screen and sent from the browser with their own time (every 20 s and when the tab is shown again; kept 7 days).
- Tables: `analytics_outbox`, `analytics_claim` (`signed_up`, `activated`, once per workspace).
- `track(event, props)` and `runEnded(kind, ok, first)` in `server/track.ts` are what other features' servers call; they never throw. Called from: Agents' `finish()` (`run_completed`, `activated` on the first done run that did real work: Agents' `RunResult.real`, 21 Nov), `buildFromDraft` and `addAgent` for apps (`build_created`), Connections' `/connected` (`connection_added`, a new connection only), Settings' Lago events (`credits_purchased`, when credits are granted).
- Client sends: `captain_message_sent` and `draft_sent` from Captain's `sendBuilt` once the server has taken the message (`draft_sent` once, for a message sent from a search page's ask, `/chief/new?draft=…&from=search`; `prefill_sent` once, for any other prefilled draft, such as an AI agent's "Give this to Captain").
- `props.ts` is the allow-list shared by both sides: the 8 events and their keys (`EVENTS`), `cleanValue` (plain short strings, numbers, booleans; no "@"), `scrubCapture` (PostHog's `before_send`: query strings cut to `utm_*` and `lv`, no text or attributes of clicked things). Env: `POSTHOG=on` only (not in deploy KEYS: the hosted app needs no flag; the public key and host sit in `props.ts`).

- **First-party path (18 Nov):** `/ingest/*` (server/ingest.ts, mounted in src/server/index.ts before sign-in) forwards `static/*` to us-assets.i.posthog.com and everything else to us.i.posthog.com; posthog-js uses `api_host: '/ingest'`, `ui_host: 'https://us.posthog.com'`. Only a short allow-list of request headers goes out (never Cookie, Authorization or x-50agents-*), no Set-Cookie comes back, body capped at 1 MB, 10 s timeout, failure is a quiet 502, bad paths 404. robots.txt already disallows it.
- **Last touch (18 Nov):** `/login` keeps its own utm_* in an `lt` cookie (newest visit wins, none clears it); the sign-in callback saves them with whether an ask came (`person.last_touch`); a callback without them (a second one, or a re-sign-in before naming a workspace) never wipes the saved ones, and the `lt` cookie goes only when the person lands (19 Nov fix); `signed_up` adds `last_utm_*` (left out when /login had none) and `draft_present`. First touch on the person is unchanged.

## viaSocket calls
None.

## Decisions
- `scrubCapture` keeps posthog-js's own `token` and `distinct_id` (no `$`) on our 8 events; stripping them made PostHog reject every custom event (fixed 18 Nov, props.test.ts).
- Autocapture is on for clicks on links and buttons only, with all text and attributes masked (the team's spec: "autocapture on"; privacy first). Session replay off. Pageviews follow the history (`history_change`).
- `kind` is `ai_agent`, `automation`, `browser_agent`, `app` or `other`. `run_completed` fires for done and failed only (not stopped, not waiting). `credits_purchased` fires when credits are granted, so a plan renewal counts too. `ref` is the referrer as host and path, no query. `app` is the connection's slug.
- Events the server confirms are sent by whichever member has the app open (the spec's "from the client when the server confirms"); a webhook's event has no person and goes with the next member to open the app.

## Open
- UNTESTED live after the 18 Nov before_send fix: one `captain_message_sent` should arrive in project 746236 after deploy.
- UNTESTED against the live PostHog: the real sign-up from `/login?draft=...&utm_...` (the team's), and that `signed_up`, `draft_sent`, `activated` arrive in order with the UTMs on the person.
- The terms and privacy policy should mention analytics in the app (T10).
