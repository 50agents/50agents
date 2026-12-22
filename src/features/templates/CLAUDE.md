# Templates (Playbooks on screen)

People see **Playbooks** everywhere (nav, title, Captain's words; the team, 13 Nov); the folder, code and `/api/templates` keep the name Templates. Captain's code name is chief.

## What it does

A short, curated gallery of ready-made AI agents, browser agents, automations and apps, by job (Sales, Support, Finance, Ops, Personal), plus one thing Captain does at once. Each says what it does and which apps it needs, each marked connected or not. **Start with Captain** opens a fresh Captain chat that sends the template's ask as the person's own words, ending "Fit it to my business." Captain plans it as any request (`draft_agent`, or `build_app` in build mode, D201) and nothing is built before the person's Build tap. Captain knows the list through its prompt and recommends a template when one fits. Onboarding's "Start here" starts come from the same list (`STARTS`).

## Screens

- `/playbooks` (nav: group main, order 5.7): `Page` wide, titled Playbooks. `/templates` (the old address) replaces to `/playbooks`, keeping `?job=`. Desktop (1024px+): the jobs on a left rail with counts beside a grid of cards (2 columns from 640px, 3 from 1280px). Below 1024px the jobs are tabs. `/playbooks?job=<key>` keeps the job picked (set with `replace`). A card: the kind's face and word, the title, one line on what it does, the apps (real logo, a green dot when connected, grey when not), and "Captain asks you to connect <apps> first." when one is missing; one outline button, Start with Captain, which sends the ask at once through Captain's `startChief` (a URL never sends, 21 Nov; `startPath` is the fill-only address).

## Server

- `list.ts` (pure, shared by the screen, the server and Onboarding): `TEMPLATES`, `JOBS`, `KIND_WORD`, `message(t)`, `startPath(t)`, `STARTS`. Tested in `list.test.ts`.
- `GET /api/templates` → `{ jobs: { key, name, count }[], templates }`: each template with its apps marked `connected` (Connections' `connected()`, matched by app name, status "works"). A template whose kind this copy lacks is left out: app templates show only when Agents knows the `app` kind (the Apps slice).
- `prompt` (D302, 23 Nov: budget 800 characters, since Captain's prompt must stay under viaSocket's 50,000): the playbooks by title only (details on /playbooks), plus the rules below in short. Before D302: what a tap sends; to name one and offer to set it up, or open `/playbooks`; it calls them playbooks, never templates.
  Narrowed to the maintainers' rule (13 Nov): a clear, direct ask is planned at once (draft_agent or build_app), with at most half a line naming the playbook, never only a link; a browsing or unsure ask gets the fitting playbooks named; "playbook" only for the gallery, an app's starting point (a recipe) is never named. A tap on a playbook is a complete ask (P7): Captain drafts in the same reply, before any question, even with its apps not connected (plan first, a connect card per missing app); what only the person knows (the price watch's pages) is asked under the plan, then drafted again with replaces. When draft_agent answers matches (an agent that may already do it), Captain says which one and shows choices: "Open <name>" per match and "Make a new one anyway" last (that tap drafts again with new_anyway).
- No tools (Captain's 20-tool budget), no tables, no timer. Reads Agents (`kindOf`) and Connections (`connected`) by path, so it runs without them.
- **Exported for Onboarding:** `STARTS` from `list.ts`, in Onboarding's `Start` shape (`key, ask, needs, gets, icon`, and `kind: "app"` on the leads start), in its order (email, website, prices, leads). Onboarding's `starts.ts` re-exports it.
- Journeys (`smoke.ts`): the list answers with every card whole and counts that add up; Captain, asked for a ready-made playbook for a weekly Stripe revenue summary, names "Weekly revenue summary"; a playbook's tap (the Weekly revenue summary words, from `list.ts`) must answer with an `agent_plan` card, or a match card (choices with "Make a new one"), in Captain's own reply, not the shared tool-call log (P7), hosted only (Needs you items from the test chats are dismissed; nothing is built).

## viaSocket calls

- None at run time. Every app on a template was found in viaSocket's catalog with `search_apps` (12 Nov 2026): Gmail, Google Sheets, Slack, HubSpot, Stripe, Shopify, Google Calendar; their service ids and logo URLs are in `list.ts`.
- UNTESTED, hosted only: Captain recommending a playbook through viaSocket (its prompt line), the smoke journeys "Captain recommends a playbook" and "a playbook's tap is planned at once".

## Decisions
- **A match is a good answer to a tap (the team, 13 Nov, through the maintainers):** when a similar agent exists, Captain offers to open it or make a new one anyway, instead of a plan.
- **Every playbook ask says exact days and time (P7, the team's go 13 Nov):** a loose time ("Monday morning") made Captain ask instead of planning. The price watch plans first and asks for the competitors' pages under the plan (go, as proposed).

- **A playbook is offered when the person is browsing or unsure; a direct ask goes straight to draft_agent or build_app** (13 Nov, the maintainers via the apps builder): a live test sent a typo'd leads ask only to the Track leads playbook, with no build. Captain's prompt line says so.

- **the team, 12 Nov ("Go, as proposed"):** a gallery by job; each card says what it does and its apps, connected or not; one tap sends it to Captain, which fits it to the business and plans it in build mode, with nothing built behind the person's back; Captain recommends through its prompt, not a tool; Onboarding's starts come from this list; no detail panel, search, making your own templates, saving an agent as a template, previews or usage counts.
- **the team passed it, 12 Nov ("It passes"),** after seeing it locally at 1280 and 375.
- **Renamed Playbooks (the team, 13 Nov, through the maintainers):** on screen and in Captain's words; code names stay. Placement in the main list beside Care and Memory is the maintainers' call.
- App templates name an Apps recipe (`recipe`) and are worded here; the recipe stays the Apps builder's (brief: ask, don't copy).
- The one-off "Read my website" start is a template of kind `once` ("done now by Captain"), so Onboarding keeps one source.

## Open

- The Apps builder also says "playbooks" for its app recipes; Captain may hear both senses until that is settled (maintainers' call).

- App templates show only when Agents knows the `app` kind; their `recipe` keys must match the Apps feature's recipes.
- Connected is matched by app name; if Connections ever exposes service ids from `connected()`, match on those.
