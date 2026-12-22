# Memory

Naming: the product calls the main AI "Captain"; the code and some routes still say "chief" (`/chief/new`, tool names, `setInstructions` `by: "chief"`). This file says Captain.

## What it does

What 50agents knows, for every part of it, in viaSocket's AI memory. **`HARNESS.md`, beside this file, is the design** (what each part holds, what is always in context and what is looked up, who writes it, how a run uses it); read it first.
- **The workspace (Captain):** facts Captain always has (hours, prices, policies, people, tone; up to 80 in its instructions) and knowledge it looks up (documents, pasted text, links read again daily; only the parts that answer come back). Captain saves facts itself, asks on a conflict and before a price or policy, keeps documents when asked, forgets on request.
- **Each person (D324: "Personal + shared"):** facts about "I" and "my" (their style, hours, email, how they like things) are kept in that person's own space, used only in their own Captain chats and shown only to them on Memory ("Only you"). Facts about "we" and "our" are the workspace's, as before. Captain says which one it saved.
- **Each agent, app and automation:** its own memory, the memory half of its harness (`server/harness.ts`): instructions, working notes, what it learned, lessons from feedback, its last runs, and the documents it is given. The agents, apps and automations slices call it. In `context`, its working notes, what it learned and its last runs are fenced as data (they can quote an email or a web page; security review, 23 Nov).
- **One memory per app (D338, 26 Nov):** a crew member (an agent with an app) writes and reads its facts, lessons, run recaps (labelled with its name), working notes (each member its own note, `harness/notes/<member>`, so members never overwrite each other) and recall in its **app's** space; only its instructions stay its own. `memoryHome(owner)` (harness.ts) is the one resolver: the app's id for a crew member, else the owner. Memory knows nothing of apps: Agents installs the resolver with `setHomeResolver` when it loads Memory through its deps. Non-crew agents, automations and Captain are unchanged. A member's page shows its app's facts, lessons and recaps, and the app's brief.
- **The app brief:** a doc note `brief` in the app's space (`brief`, `briefBlock`, `seedBrief`, `setBrief`, `appendToBrief`; 3,000 characters). Code writes it once and never over what is there; the person edits it on the Memory tab (`POST /owners/:owner/brief`, kept from then on); later code edits only append under "What works" and "What to avoid". Crew runs read it first (`context`), fenced as data, like Apps' chat, `appText` and Care.
- **Copy-once for apps that existed before:** `copyIntoHome(app, members)` (`server/home.ts`) copies each member's facts and lessons into the app's space, deduped by text, under paths made from the text (so a second run writes over itself). It deletes nothing: the members' own rows stay. Agents runs it (`crewmem.ts`).
- Every item shows where it came from; the person can correct, forget (kept 30 days) and bring back anything.

## Screens

Layout per D191 (`Page` wide). **Desktop: three panes that never move from 1280px; from 1024 to 1279px the sections are tabs on top and two panes remain (content | item), since three do not fit**: [sections in a card, 208px | content | right pane, 360px]. The right pane shows Recently learned when nothing is selected and the selected item, in the shared `DetailPanel`, when something is; nothing else changes. **A phone:** three tabs (Facts, Knowledge, Agents; Forgotten opens from "Show forgotten (n)" at the foot of Facts and Knowledge), one column, the item in the shared panel's sheet. The `?tab=` changes with `replace()` from the router, so Back keeps working.
- **Colour**: each topic and each kind of document has a crew colour, shown only as the small tinted icon chip on the cards in the middle column (topic cards, document cards). Every other chip (sections, Recently learned, the item panel, search) is grey: ink icon on the muted fill.
- **Counts** beside section names and tabs are small muted badges.
- **Selected:** a fact row gets a muted fill and an ink bar on its left; a card gets an ink ring.
- `/memory` (nav "Memory", group main, order 5.6, right under Care; on a phone it lands in More by itself, past the first three tabs; lucide `Brain`). Header: **Search memory** (by meaning, across the workspace and every agent's memory; results grouped by where they live), **Teach Captain** (`/chief/new?draft=Remember that `), **Add to knowledge**.
  - **Waiting on you** first in the content, while any: Memory's open Needs you items (`GET /api/needs`, `feature: "memory"`), with their answers as buttons, Open the chat, and a link to Needs you. Answered here or on Needs you or Home, the same item closes.
  - Sections: **Facts** (each topic a sub-item with its chip and count, filtering the facts), **Knowledge**, **Agents**, **Forgotten**. The section is in `?tab=`.
  - Facts: one card per topic (chip, name, count), rows of fact and source ("Told to Captain, 11 Nov"). Two columns from 1536px.
  - Knowledge: a card per document: chip, title, summary, kind and source; "Reading…" while a link is read.
  - Agents: a card per owner (face, id, kind, learned, lessons, documents, last run), to `/memory/:owner`.
  - Forgotten: "deleted for good in N days", **Bring back**.
  - The item, built from the shared detail parts (`src/components/detail.tsx`, D193): `DetailHeader` with the chip and topic (or the document's title and kind) and outline actions (**Change with Captain**, **Edit the words**; a link: **Read again**); `DetailSection`s: the fact (or what a document covers, and its text with the link it is read from), Where it came from (How, When, Chat as a link to it), Who uses it (a switch per agent for a document), Earlier versions with "until" dates; and `DangerButton` **Forget this fact** at the foot (a toast with Undo, no confirm, since it can be brought back).
  - Empty states: one line, and Teach Captain or Add to knowledge.
- **Names and faces:** every owner's name, kind in words ("AI agent", "Browser agent", "Automation") and face come from Agents' `GET /api/agents` (`name`, `crew`, `face`; owner ids are agent ids), so an agent looks the same here as in the sidebar, Needs you and Activity. An owner Agents does not list shows its id and a face picked from it.
- `/memory/:owner` (owner `agent-…`, `app-…`, `auto-…`): `Page`'s **Back** top left (the previous screen, or Agents when opened straight; D193), then the same three panes; its right pane shows the owner's summary when nothing is selected. Sections: Instructions (instructions and working notes, Edit), What it learned (one list, newest first: facts from its work, "Learned while working", and lessons from your choices, "Noticed from your choices"), Documents (a switch each), Last runs, Forgotten; on a phone three tabs (About, Learned, Docs) with Last runs and Forgotten as links. Exported as `OwnerMemory({ owner, embedded? })` without the page frame. `embedded` (an agent's page, which has its own rail; Agents, 12 Nov): its sections are tabs along the top at every width (a phone keeps About, Learned, Docs), two fixed panes (content | item), and no card about the owner, since the page's header says who it is. Without it: it fills the width it is given (Agents gives it a full-width page of its own, wireframe v2 frame 6).

## Server

`server/store.ts` (the one door to memory), `server.ts` (routes, Captain's tools, timer), `server/harness.ts` (each owner's memory, for other slices). Table `memory_access (owner, doc)`: which workspace documents an owner may use.

**Cleanup, operators only:** `npx tsx src/features/memory/server/archive-orphans.ts <workspace viaSocket user> [--keep <owner ids>] [--run]` moves the memory of agents, apps and automations that no longer exist to Forgotten (each note archived: back for 30 days, then the timer deletes it). Dry run without `--run`.

**Whole text (13 Nov):** viaSocket's `/index` summary stops at the first sentence end, and "Co." counts as one ("Crumb & Co. also sells sourdough." was listed as "Crumb & Co." on the screen, in Captain's fact list and in agents' context). A fact's, lesson's and run recap's whole text is kept in the note's title (`keepWhole` after every save and correction; run recaps are written with it), and `list()` in `server/store.ts` puts it in `summary` for every caller. **A title is at most 300 characters (`TITLE_MAX`; viaSocket refuses more, small-fixes-1208, 8 Dec: six notes failed on every pass):** `titleOf` gives the whole text when it fits, else its start cut at a word with "…" (`keepWhole`, run recaps, `copyIntoHome`); a note with such a cut title (`titleCut`) gets its whole text from `/open` on each listing, with no write. A note with no title, or a stale one (it no longer starts with the summary), is read once with `/open` and its title set; a forgotten note is shown whole but never edited (editing one brings it back). `server/store.test.ts` covers the rule.

Every memory call goes through `mem()` in `server/store.ts`, which gives up after 45 s with a plain reason: viaSocket's `memory.call` has no timeout of its own (13 Nov; a stalled call held an agent build for 11 minutes).

**Personal memory:** `personSpace(personId)` is `<workspace's viaSocket user>/person-<id>` (beside the owners' spaces, under the same folder grant). Captain's `remember` and `forget` take `about: "me" | "us"`; with "me" the person is the chat's own maker, from Captain's `chatOwnPerson` on the `x-50agents-chat` header (never a person the model names, and never the Owner standing in for an old chat with no person); with no such person, nothing is saved and the answer says so. **A "me" fact is saved only in the person's own words** from this message (Captain's `personWords` by the run header, else their latest message, and `fromTheirWords`: most of its words are theirs), so what an email or page says about them never becomes a lasting fact (review, 24 Nov). It skips the price and policy card (it is theirs) and a newer one replaces what it contradicts. `forget` checks the id is a live fact in the space named before archiving it. `look_up` also searches the chat's person's space. **Only Captain's chat call adds a person's facts** (`personalBlock(personId)`, up to 10, fenced, for the chat's own person; review, 24 Nov: Memory's `prompt()` is read by Tasks' later asks too, so it carries no personal facts). The workspace's facts in `prompt(chat)` are fenced as data, with a marker that is an HMAC of the server secret, the workspace id and the chat id (Captain's thread id, or Tasks' `task-<id>`; `personalBlock(.., chat)` the same), so it differs between chats and workspaces and is fresh per call with no chat id; `neutralise` strips every `DATA-<hex>` token and bracket look-alike (fullwidth, spaced) next to `DATA` from fenced text (review, 26 Nov). `GET /` adds `mine` and `mineForgotten` (the signed-in person's only); `/item`, `/correct`, `/forget`, `/restore`, `/delete` take `owner: "me"` for the signed-in person's own space (`spaceOf`). `/forget-chat` works only on a chat the caller may see (`seesChat`) and also archives what it taught about its person. The timer's 30-day clean-up covers every person's space (`personSpaces`). Clear workspace backs up and empties every person's space, and a person who leaves or is removed has theirs archived (`removePerson`: every note archived, back for 30 days, then the timer deletes it; called by the shared `forgetPersonMemory` in `src/server/account.ts`, from Leave and from the team sync's `leave`, which removes nobody when 36Blocks' list is empty or fills its one page of 200). The screen shows a "Only you" card first in Facts and "Only you" under Forgotten (the shared list and its "Nothing forgotten" line show only when the shared list has items or both are empty; a phone's "Show forgotten (n)" counts both; P110, live check 25 Nov); the item says "Only you: Captain uses it in your own chats, and only you see it here."

Spaces: the workspace's facts (`facts/`, topic as label) and knowledge (`docs/<slug>`) are in the workspace user's own space; each owner's memory is in `<workspace's viaSocket user>/<owner>` (`workspaceId()` in `src/server/viasocket.ts`), reached by one folder grant `<viaSocket user>/*` on the memory token (`server/store.ts` makes the only memory scope, with that grant). Owner space: `harness/instructions`, `harness/notes`, `facts/`, lessons (kind `lesson`), `runs/<time>-<run>` (recaps, newest 20 kept).

Routes (`/api/memory`, behind sign-in):
- **Source chats (P78, 22 Nov):** every item names its source chat (`chat`, and `chatTitle` on `/item`) only to someone Captain's `seesChat` allows (that chat's person; the Owner for a chat with no person); otherwise `chat` is null. Loaded by path from Captain; without it, nobody sees one.
- `GET /`: `{ facts, docs, forgotten }` for the workspace (a document's `topic` is its kind: link, file or text). `GET /item?id=&owner=`: one item in full (body, source and chat title, versions from `/history`; a document's link, status, text and which agents may use it). `GET /search?q=`: by meaning across every space. `GET /doc?id=`: one document (status, link, text). `POST /doc { title, content | url }`, `POST /doc/reread { id }`.
- `POST /correct`, `/forget`, `/restore { id, owner? }`: any space (no owner: the workspace).
- `POST /delete { id, owner? }`: deletes for good, no copy (used by the end-to-end check to clean up).
- `POST /forget-chat { chat }`: archives everything a Captain chat taught (Captain's delete-chat confirm calls it when "Also forget what it taught" is ticked).
- `GET /owners`; `GET /owners/:owner` (404 when the owner has no memory space: deleted, or never run); `POST /owners/:owner/instructions { text }`, `/notes { text }`, `/docs { docs: [ids] }`.

Hooks (`/hooks/memory`, answers are for the AI): Captain's `remember { text, topic, confirmed?, chat? }` (a price or policy without `confirmed`, or a contradiction, is not saved: it opens a Needs you item with `openNeed` from `src/features/needs/server.ts`, kind `price`, `policy` or `conflict`, with the fact as an editable field; it answers Captain `{ ok, askedThePerson, next }` and `onNeed` saves it on "save"), `forget { id }`, `look_up { query }`, `keep_document { title, content | url, chat? }`; an owner's `o/:owner/look_up | remember | note`.

For other slices (`server/harness.ts`, server only): `context(owner, task, { crew?, tasks?, inbox?, budget? })` (the block for its instructions; what it learned is fenced as data, since it may quote what it read; past 30 business facts, the ones that bear on `task` come first, by a search by meaning, `rankFacts`), `ownerTools(owner)` (3 tools), `afterRun(owner, { id, recap, text?, learned?, name? })` (with `learned`, only those lines are kept as facts in its own space, or its app's for a crew member, whose recap then starts with `name`; without it, `/learn` on `text` as before), `businessFacts()` (the workspace's facts now, `{ path, text }`; it and `context` share one listing per workspace for 20 s, `workspaceFacts`, read again after any change to memory through a route, a hook or `remember`, `freshFacts`; stage 2b), `rememberFromAgent(owner, name, { text, about, topic? })` (a fact the person told an AI agent in its chat: `business` goes to the workspace's memory through `remember` with `from`, source `agent-chat`, shown as "Told to an AI agent in its chat", a price, policy or conflict asking first with a card linked to the agent; `job` to its own space), `feedback(owner, { task, output, outcome, correction? })`, `setInstructions(owner, text, by)`, `setNotes`, `allowDocs(owner, ids)`, `documents()`, `removeOwner(owner)`. An owner's document excerpts (in `context` and `look_up`) come from a search 40 wide, filtered to its own, each labelled `From "<title>"`, cut at 1,200 characters and fenced as data (a document can say anything), and `context` always names its documents, fenced too, with a nudge to look one up; titles are one plain line of at most 80 characters (`plainTitle`, they can come from an uploaded file's name) (stage 3).

Lent to Captain: `prompt` (up to 80 facts with ids, the documents by title and summary, the rules, `/memory`) and 4 tools: `remember`, `forget`, `look_up`, `keep_document`. `onNeed` saves the fact (as the person left it) when they answer "save".

Timer (`tick`): at most hourly, deletes for good what was forgotten 30 days ago in every space; daily, reads every link again.

- **Captain's prompt section (D302, 23 Nov):** at most 20 facts (`PROMPT_FACTS`, each cut to 160) and 10 document titles (`PROMPT_DOCS`), the rest through look_up; about 1,000 characters empty. What to save, prices and policies on Needs you, and keeping documents are in `remember`'s and `keep_document`'s descriptions.

## Promises

What Memory promises the rest of 50agents. A change to anything here comes with a message to the builders it names.

**1. What Memory offers others**
- **D387 (1 Dec, agents builder; additive):** `context(owner, task, { lean: true })` leaves out the working notes (one line says how many characters, read with the agent's `my_history`) and the last run recaps; without it the block is as before. The agent reads its notes through the existing `notes(owner)` export. Used by Agents unless `AGENTS_TRIM_PUSH=0`.
- **`server/harness.ts`, loaded by path:**
  - Agents (`agents/server/deps.ts`): `context`, `ownerTools`, `afterRun` (with `learned`), `instructions`, `setInstructions`, `removeOwner`, `feedback`, `businessFacts`, `rememberFromAgent`, `documents` (title and path of each workspace document, stage 3), `docsFor`, `allowDocs`.
  - Browser (`browser/server.ts`): `context`.
  - Tasks (`tasks/server.ts` `teach`): `feedback` on a Needs you answer.
- **`server/store.ts`, loaded by path** by the shared clear-workspace code (`src/server/account.ts`): `mem`, `workspaceSpace`, `owners`, `ownerSpace`; with `removeOwner` from the harness.
- **`server.ts`:** `remember(text, topic, confirmed, chat?, from?, forPerson?)` and `TOPICS` (the harness's `rememberFromAgent` loads it at run time; `forPerson`, added for D324, is optional and only Captain's hook passes it, so the call is unchanged for Agents). `aboutOf`.
- **`server/store.ts`:** `personSpace(personId)`, `personSpaces()` and `removePerson(personId)` (D324; archives, never deletes at once): a person's own space beside the owners'; the shared clear-workspace and leave code use the last two.
- **`server.ts`:** `personalBlock(personId, name?)` for Captain's chat call only (the chat's own person's facts, fenced). `owners()` still lists only agents, apps and automations, never a person.
- **Captain's tools:** `remember`, `forget` (both with `about: "me" | "us"`, D324), `look_up` (also the chat's person's own space), `keep_document`, and the `prompt` (the workspace's facts, the documents, the signed-in person's own facts, the rules).
- **Hooks:** `/hooks/memory/*` (Captain's tools) and `o/:owner/look_up | remember | note` (an owner's tools).
- **Routes:** `/api/memory/*`, behind sign-in. A source chat shows only to someone `seesChat` allows (P78).
- **Needs you cards:** `price`, `policy`, `conflict`. A card from a Captain chat shows in that chat; one from an agent's chat links to the agent.
- **Screens:** `OwnerMemory({ owner, embedded? })`, used by Agents' Memory section.
- **Who sees what:**
  - A person's own facts: only that person, on `/memory` ("Only you") and in their own Captain chats. Never in an agent's context, never in another person's chat or screen.
  - The workspace's facts and documents: every member, on `/memory`, plus Captain and every agent's context. That includes facts told to Captain and facts the person told an agent in its chat about the business.
  - An owner's memory (instructions, notes, learned facts, lessons, run recaps): on `/memory/:owner` and its agent's page, and in that owner's own context only.
  - A document reaches an agent only when given to it (`memory_access`).
  - Nothing an agent reads in an email or record goes to the workspace's facts by itself. Its own lasting `Learned:` lines stay in its own memory.

**2. What Memory reads or calls**
- viaSocket's memory: notes, index, open, history, search, documents, learn, feedback, spaces (`server/store.ts` `mem`, 45 s limit).
- Agents' `GET /api/agents` for names and faces (screens).
- Captain's `seesChat` (`chief/server.ts`, by path).
- Needs you's `openNeed`.

**3. What others may say about Memory**

Checked 22 Nov.
- **Agents' run core (`agents/server/harness/core.ts`):** "look_up, remember and note are your memory" and the `Learned:` line ("never what one email or record said"). **True.**
- **Agents' chat (`agents/server/engine.ts`):** "remember … business: true of the business for everyone; job: only how you do your own job." **True.**

## End-to-end journeys (`smoke.ts`, D190)

Run on the hosted app after every deploy (`npm run smoke`). A clearly marked test fact ("Smoke test fact, safe to delete", the mascot Zorblat) is told to Captain: `remember` must be hit through viaSocket and the fact listed; a fresh chat recalls it; after Forget it is not listed and Captain does not use it. A marked test document must be found by Captain through `look_up`. A marked test price told to Captain must open a Needs you item (kind `price`); answering Don't save must leave it out of memory. Test items are deleted for good at the end (`POST /delete`).

## viaSocket calls (test user `ws-memtest-50agents`, its own spaces, 11 Nov 2026)

- `memory.token()` with `memorySpaces: { "<ws>/*": "write" }`: tested; `me` unchanged, the folder grant listed.
- `POST /notes` (added, repeat, `on_conflict: "flag"` conflict, replaced), `GET /index` (`all`, `kind`, `path`), `GET /open`, `GET /history`, `PATCH /notes` (edit; on an archived note it brings it back), `DELETE /notes` (archive, then delete), `GET /spaces`, `DELETE /spaces`: tested.
- `PUT /notes` in an owner space (instructions, notes, run recaps): tested.
- `POST /documents`: tested with pasted text (15 KB handbook: summarised, split, `indexed` in seconds) and a link (`queued`, then `indexed` with the page's text).
- `POST /search`: tested; a question about the handbook returned only its one section; with `kinds: ["doc"]`, `prompt: false` for an owner's documents, only the given ones are kept (an agent not given the handbook never got it).
- `POST /feedback`: tested; a corrected reply became a lesson, recalled for a similar task. `POST /learn` with `rules_allowed: false` on a run's text: tested, facts added.
- `context()` for a test agent: tested; instructions, notes, business facts, learned facts, last run, the matching lesson, only its documents, inbox and tasks.
- Hooks with `node scripts/hook.mjs`: every Captain tool and every owner tool, good and bad input.
- Captain, real prompt and model (`gpt-6.1-terra`), tools answered by a stand-in: asks on a conflict; asks before a price or policy; saves a plain fact straight away; uses `look_up` and ends with "From: Operations handbook"; calls `keep_document` with the text when told to keep a menu; "what do you know" names facts and documents and opens `/memory`.
- Local chat (no tools reach a local run): a saved fact used in a new chat; Edit the words changed the answer; Forget stopped it.
- viaSocket does not tell a tool which thread called it (reported 11 Nov). `remember` and `keep_document` take the chat only from the `x-50agents-chat` header Captain's call carries (P78, 22 Nov): never the model's `chat` field and never the workspace's latest chat, either of which could be another person's. With no header the source is "unknown".
- Needs you, tested 11 Nov on main with Tasks merged (local run): a price, a policy and a conflict each opened an item, shown on Home, on Needs you and in Memory's Waiting on you; Don't save from Memory closed the policy; Save with an edited fact saved the edit (2400); Keep the saved left the hours; each answer wrote a receipt in Activity. Captain on the real model, with a stand-in answer, said the price waits on Needs you and pointed the conflict to its card. A stand-in tool answer must be sent as JSON: viaSocket rejects text/plain.
- UNTESTED: tool round trips through viaSocket (the hosted app, by the maintainers); the 30-day delete and the daily re-read in `tick` (nothing old enough yet); a real agent using `context` and `ownerTools` (no agents yet).

## Decisions

- **Per workspace (auth, 12 Nov):** `server/store.ts` builds the scope, the folder (`<workspace's viaSocket user>/`) and the `me` space per workspace, from `workspaceId()` on every call (Maps keyed by workspace, never module-level). A scope only ever carries its own workspace's folder grant. `tick` runs once per workspace (the server's timer loops them) with that workspace's `kv` throttle; tool hooks and timer runs carry the workspace through the request context.
- **Passed by the team, 11 Nov 2026** ("It passes"), after the design rounds with him and the maintainers.

- **Two kinds of workspace memory: facts always known, knowledge looked up** ("we might require to save tons of information ... but ensure when the agent requires something, only that is provided"). Research: every product that scales does this (Letta, Lindy, Dust, Intercom).
- **The harness design** is `HARNESS.md`, built from two research notes that live in the maintainers' notes, not in this repo.
- **Instructions are the person's; agents learn facts and get lessons, never rewrite their instructions** (research: Claude Code, Devin, CoALA).
- **An agent sees the workspace's facts, its own memory, its app's, and only the documents it is given** (research: scoped by default; the team's ask not to leak or bloat context).
- **Tasks, inbox and status are not memory**: they belong to their slices; `context()` takes tasks and inbox as text and puts them last (Manus recites its task list at the end).
- **Captain decides what to keep**. Facts one at a time with `remember`; long reference with `keep_document`. A document the person asks to keep is saved without the price or policy question: they asked for it.
- **Prices, policies and conflicts are Needs you items** ("I think it is that important"; D189), enforced in the hook (the model once saved a refund rule without asking). No table of our own (maintainers, 11 Nov).
- **Changing a fact goes through Captain** ("add the edit button on the memory page that opens the chat of chief"); Edit the words stays for a quick fix. **No Add box for facts** ("okay"); Knowledge has Add, since a document is not said in a chat.
- **Design pass with the team (11 Nov):** a stable three-pane layout, crew colours as chips, real buttons as in Connections' panel, the selected item highlighted, plain source lines, Back top left. Design consistency and the Back button are product-wide (asked of the maintainers).
- **One list, "What it learned"** ("Yes, merge them"): facts and lessons together; the split matters to the agent (facts always in mind, lessons recalled for a similar task), not to the person, so only each item's line says which. Lessons read "Noticed from your choices" (the team, 12 Nov, via Agents: judging is "handled by us and not shown to the user ... maybe show it in memory where it is noticing the user choices as well as decisions"). They come from `feedback`: Agents calls it on every change asked in an agent's chat, Tasks on Needs you answers.
- **Each agent's memory shows on its own screen** (`OwnerMemory`) and on `/memory` under Agents (the team asked; the plan's agent screen has Memory).
- Forgetting keeps a copy for 30 days (the plan).
- **Stage 2 of the AI agent plan:** "use the main memory itself for agents as well, but only a particular section dedicated to that particular agent". Business facts the person tells an agent join the main memory, marked as told to that agent. What an agent learns stays in its own section, and only the lasting `Learned:` lines it writes are kept, not what it read (22 Nov diagnosis: learning from the whole run had kept newsletter contents). Past 30 facts, the ones for the job come first.

## Open

- Personal memory: agents never read personal facts (they work for the workspace; agents-builder-3, 24 Nov).
- From `HARNESS.md`, not built: a background pass merging duplicate facts and pruning old lessons; an agent proposing a change to its instructions as a Needs you item; a "From:" chip under an answer (Captain writes a line now); a chat with memory off.
- Earlier versions of an item (`GET /history`) are not shown.
- Text files only on the screen; a PDF or Google Doc goes in as a public link.
