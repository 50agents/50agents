# Design: how every screen looks and behaves

## The system

- **shadcn/ui as it is**: Radix base, the Vega preset, Schibsted Grotesk. No custom components where a shadcn one exists. Add a part with `npx shadcn@latest add <name>` (a shared folder: ask in the issue first).
- **Colours are the website's, set once in `src/index.css`:** no brand colour. Near-black ink (#111214) for text and buttons, #4F535B for secondary text, hairlines #E7E8EB, white where you work, a near-white frame (#FAFAF9) for the sidebar and phone tab bar ("something more white, from this cream shade"). The crew is the only saturated colour. Status has its own small set, for dots and short labels only: `success` (works, done, #17703F), `warning` (needs you, #B4410B), `destructive` (failed, expired, #A3242F), `info` (#3355CC); use them as `bg-success`, `text-warning` and so on, never hard-coded. Never add an accent colour or a gradient; thin lines, not shadows.
- **Where you are:** the selected sidebar item is ink with white bold text; the selected phone tab is ink and bold.
- **The wordmark** (`src/logo.tsx`, `Wordmark`): as on 50agents.com, the 0 is a crew member picked at random on each load. No byline under it. In the sidebar on desktop, on top of Home on a phone.
- **The characters are the only custom drawing** (`src/face.tsx`): the website's crew, same shapes and colours. The kind shows in the silhouette; moods are busy, sad, happy, ghost. **Captain** (`LEAD`, code name chief) is a yellow blob of its own domed shape, no ring and no hat. Yellow is Captain's alone: no crew member may be yellow. Use faces as a small signature (an avatar, a row mark), never as decoration or a narrator. **Captain's working faces (the team, 23 Nov, canvas board K):** `Face` also takes `reading` (eyes down), `finding` (eyes to the side), `waiting` (brows up, for what waits on the person), `testing` (eyes narrowed), `ready` (a small smile) and `failed` (eyes down, mouth down). Each change moves once in 0.4 s and holds still, never loops; with reduced motion it goes straight to the held look. No mood draws exactly as before. The styles live in `face.tsx` (`MOOD_CSS`), so the moods ship with the component.
- Icons: lucide. Toasts: sonner.

## Layout

- **Phone first.** Check every screen at 375px, then at 1280px. Phone: one screen at a time, bottom tab bar (Home, Needs you, Tasks, More; Activity under More, as every task app lands on what is happening now and keeps its log a step away; Tasks builder's call, handed to it by the team, 11 Nov); Captain opens from its row on Home (Captain's box tops Home, D217); chats hide the tab bar. Desktop: Activity stays in the sidebar. Desktop: the sidebar (main items, the agents list, footer items) beside the screen.
- **Every screen uses `Page`** (`src/components/page.tsx`, D191): the title, a line under it, actions top right, and a width: `wide` (most screens, up to 1152px), `read` (one long text or form, 768px), `full` (boards, wide tables). Chats keep their own readable column.
- **Desktop uses the width ("this could use a lot more horizontal space").** Never a phone column centred on a wide screen. At 1024px and up:
  - collections show as a grid of cards (2 or 3 columns) or as rows whose parts line up in columns (what, from where, when, actions);
  - selecting an item opens its detail in a panel on the right of the same page (a list with a detail panel), not a sheet over everything; on a phone the detail is its own screen or a bottom sheet;
  - a section switcher with more than two sections becomes a left rail with counts, not tabs; on a phone it stays tabs;
  - search and the main action sit in the page header.
- Phone: one column, 16px gutter, the same content in the same order.
- Empty states say what will appear and how it gets there, in one line. No fake sample data in the working app.

## The parts every screen shares (D193: one pattern everywhere)

Use these, never a look-alike of your own. A screen that needs something they lack proposes extending them in its pull request.

- **Back** (`src/components/back.tsx`): top left, always the previous screen in the app (or the parent when the person came straight here). `Page` shows it by itself on every screen not reached from the navigation; a screen with its own header uses `BackButton`. Change the address without adding a screen with `replace()` from `src/lib/router.ts`, never `history.replaceState`.
- **Detail** (`src/components/detail.tsx`, modelled on Connections'):
  - `DetailPanel`: beside the list on desktop (sticky, with a close button), a sheet on a phone;
  - `DetailHeader`: the thing, a line under it, its state, the main actions;
  - `DetailBody`, `DetailSection` (a small uppercase heading over bordered rows) and `DetailRow`;
  - `DangerButton`: the destructive action, alone at the bottom.
- **Buttons:**
  - **Primary** (the default, ink) is the one main action of a view: Approve and send, Connect an app, Save. At most one per view.
  - **Outline** is for every other action beside it: Change, Add another, Read again, Change with Captain, Edit.
  - **Destructive** is for Remove, Forget and Delete: full width at the bottom of a detail, with a confirm unless it can be undone (then a toast with Undo).
  - **Ghost icon** (`size="icon-sm"`, with an `aria-label`) is for Close and small tools in a row.
  - A link is only for going somewhere ("Open chat"), never for an action.
  - Sizes: `default` in a header or a detail; `sm` inside cards and rows.
- **Cards and rows:** bordered (`rounded-xl border`), dividers between rows, no shadows. A card's title leads, then one line of detail, then a muted line (source, time).
- **Status:** a dot with a word, in the status colours (`success`, `warning`, `destructive`).
- **Category chips ("colored only in middle cards and grey everywhere else"):** a small icon chip marks a category, such as a memory topic or a document kind. On the cards in a screen's main content, it is a light tint of a crew colour with the icon in that colour's dark shade, one colour per category, the same on every screen. Everywhere else (side lists, panels, search results, strips) it is grey: an ink icon on the muted fill. Cards, buttons and text stay ink; never colour a whole card.

## Words

Plain and short. Name a button by what it does ("Connect Gmail", "Approve"). No "workflow, trigger, token, embed, LLM, prompt". viaSocket lowercase; no em dashes; 2,300+; "browser agent" or "AI agent".

## The widget kit (`src/widgets/`)

The parts the AI shows in a chat and builds apps from. Each widget is a type name plus props (`WidgetSpec` in `src/widgets/types.ts`); the AI picks widgets by their schema; the screen renders them; a tap inside one comes back as an action the host (a chat, an app screen) handles. Built from shadcn parts only. The rules live in `src/widgets/CLAUDE.md`.

## Reference

Every screen was rebuilt from an earlier prototype (not in this repo), one slice at a time, working for real. When a screen's feel and its structure pull apart, keep the flow simple and the parts above as they are.
