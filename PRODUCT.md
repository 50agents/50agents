# 50agents: what the product does

**People run this on their real business, not as a demo.** Sign-in (password or 36Blocks), workspaces, invites and roles are built, and Usage shows what the AI and app work costs.

This is the short version a builder needs. The bar: a business can build something like viaSocket HQ here, an AI-run company, for any use case.

## The idea

A business says what it needs in a chat and gets agents that do the work in its real apps (2,300+ through viaSocket). It can talk to them, watch them and teach them. Phone first, then desktop.

## What the user meets

- **Captain** (D174; code name `chief`): the main AI and its chat. The only way to create anything. It answers, does one-off tasks straight away (no plan, D169), asks to connect an app right in the chat when one is missing, builds agents and apps from a plan the user approves, and keeps the workspace memory. Captain has threads. Captain's box tops Home: type, talk or attach, and Enter opens the chat with the message sent.
- **Agents**, one list, four kinds; the kind shows in the face:
  - **AI agent**: instructions, its connections, a schedule or a trigger, its own chat and tasks;
  - **browser agent**: works on websites (no app needed), shows what it did;
  - **automation**: the same steps every time, no AI per run; its steps and runs;
  - **app**: its own records and screens, built by the app builder, run by a crew of agents.
- **Which kind, decided by Captain and said in one line:**
  - an **automation** for fixed steps on an event or a schedule; AI can be a step inside it (writing a personalised email, sorting). The default for "when X happens, do Y";
  - an **AI agent** when judgement decides which tools to use each run;
  - an **app** when the person needs screens and records;
  - a **browser agent** when there is no app, only websites.
  - The person's own word wins: "automation" means an automation unless it truly cannot be one, and then Captain says so and asks; it never switches silently. What starts it is part of every plan; "when you ask" only when the person says so.
- **Needs you**: the few decisions only a person makes, one tap each. Anything any part of the product needs a yes on becomes a Needs you item that stays open until answered, on its screen, on Home and in the chat it came from. By default anything that spends money, reaches people outside, or changes access asks first; the user sets each agent's autonomy.
- **Activity**: everything done, by whom, from where to where.
- **Tasks**: one-off and scheduled work.
- **Memory**: the workspace's and each agent's; see it, correct it, forget it.
- **Connections**: the workspace's apps, connected once; each agent uses only what it needs.
- **Care**: an agent that keeps every agent running: finds expired connections and failed runs, fixes them or asks.

## Captain and Care: what they may see and change (D225, D226, 17 Nov)

- **They see everything in the workspace:** every app, AI agent and automation (how it is set up, its steps, its screens, what starts it), its recent runs with every app call it made (what it asked, what came back), the connections, and what Care found. Seeing is never blocked.
- **Care fixes on its own only when something actually breaks:** an error, a failed run, a broken step, a lost sign-in, a build that failed. It changes the app, AI agent or automation, tests the new version with one run, keeps it with Undo (or puts it back if the test fails), and tells the person in plain words what broke and what it changed.
- **Care never acts on an empty or "nothing found" result.** Empty can be true. No guessing, no sampling, no extra checks of runs that worked.
- **Captain finds the cause when the person asks** ("why didn't my agent find my unread emails?"): it reads the runs and app calls, says the cause, and fixes it the same way (tested, with Undo), with a link.
- **Ask from any chat:** Captain's, Care's, an app's or an automation's chat handles it there. An AI agent does not fix itself: it shows a card, "Something's wrong with me: fix it?", and Approve hands it to Care, which reports back in that chat.
- **Write access:** Captain and Care may make changes in the person's connected apps on their own when the person's request or a fix needs it. Each one is in Activity with what and why. They do only what the job needs.
- **Still asked, always:** money (payments), access (sharing, permissions, adding people), anything sent to people outside the workspace (an email, a message, a post; D228), and anything the app cannot clearly place. AI agents' and automations' own runs keep asking as before.
- **Settings**: the workspace and its people, autonomy, Care's rules, and Usage: what was spent, by whom, per-agent limits and a log of every charge (D179; cost is not on receipts). Selling credits (plans, top-ups) is not part of this repo: a billing feature can plug in (see `src/features/settings/CLAUDE.md`).

## Every chat is rich

Captain's and every agent's chat show widgets, not only text: choices to tap, a plan to approve, a table, numbers, a form, a preview of what was built, a receipt. One widget kit (`src/widgets/`) serves the chats and the apps.

## The app builder

Ours, small and serviceable. The AI builds an app from **playbooks** (worked recipes for a kind of app: what records, which screens, which agents) and the **widget kit** (ready parts: a list, a board, numbers, a form, a chart). Records live in our database.

## Who does what (D176: keep it light)

- **viaSocket:** the AI (with web search and a browser), every action in 2,300+ apps, connections, automations, memory.
- **Ours, because each is small:** Needs you, Activity, app records and the app builder, the timer that wakes agents (every 5 minutes, built into the server or called at `/tasks/tick` by a host's scheduler; each feature runs what is due).
- **Not built:** an email address per agent, Undo in outside apps (Undo only for our own records and versions; a write Captain makes in an outside app is logged, not undoable), notifications. Built since this was first written: sign-in, people and roles, onboarding, usage and spending caps.

## The slices, in build order (all shipped)

Foundation (shell, database, sign-in, deploy) · Captain's chat with the widget kit · Connections · Tasks, Activity, Needs you · Automations · AI agents · browser agents · Memory · Care · Apps (the app builder, playbooks).
