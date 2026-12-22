# Home

## What it does
Where everyone lands (Home v2, D217). Captain's box tops Home (Captain is code name chief): type, talk or attach, and Enter opens Captain's chat with the message already sent. Under it, what needs you, what the crew is doing and what got done. Home stays a place you look at; Captain's page stays the place you talk. The wireframe is in the maintainers' workspace (`../wireframes/home-v2.html`, not in this repo).

## Screens
`/` (Home). Nav: Home, main group, order 0. No visible title (the box is the header; an `sr-only` h1 "Home"). Width is `max-w-6xl`.
- **Phone:** the wordmark on top (no sidebar), then the box (not pinned: the tab bar is the only pinned bar), then every block in one column.
- **Desktop from 1024px (`useWide`):** the box, then two columns, main (1.55) and side (1), 48px apart. Below 1024px: one column, as on a phone.
- **The box** is Captain's `HomeComposer` (`chief/home.tsx`); `ideas` is on unless the workspace is empty.
- **Blocks** are each feature's `Home: { order, slot, Component }` (`src/features/types.ts`), placed by `placeHome` (`layout.ts`, tested in `layout.test.ts`): `top` under the box, `main` left, `side` right; a phone reads top, then main and side merged by order. Today: top: Captain's thread line (0), Onboarding's starts (1); main: Needs you (1), Your crew (Agents, 3); side: Care (1.5), Done for you (Activity, 4). So a phone reads Needs you, Care, Your crew, Done for you.
- **First-timer line (D240, welcome off):** while Onboarding says `firstTimer` (`GET /api/onboarding`: nothing made, no Captain chat of the person's own), one plain line sits above Captain's box: "Tell Captain what you want done, in your own words. It sets it up and connects your apps." It goes once they send Captain a message.
- **Empty workspace** (no agent at all, from `GET /api/agents`): four dormant crew faces standing close (writer, sprout, a browser agent, rosa: four shapes and colours, no badges, eyes shut; home-crew-2, 16 Nov) above one big dormant line, "Your crew is asleep until you ask for something.", then the box and the starts. Out of credits is handled by the blocks and Captain's box, not here.

## Server
None.

## viaSocket calls
None.

## Decisions
- D217 ("passes", ship now, refine later): the wireframe as it is. Captain's box on top; Enter opens Captain's chat. A chat growing on Home was the runner-up and pushed Needs you off the first screen.
- The messenger home on the phone is replaced by this. No sample data: the working app starts empty.
- the team, 16 Nov: "just show 3-4 nice ones like a crew together as a team - dormant like they are today". Four faces, close together, one browser agent (before: eleven across the width).

## Open
- the team's open calls shipped with the wireframe's defaults: Needs you greyed out at 0 credits; ideas only on focus in a full workspace; the results block named "Done for you".
