# How memory works in 50agents

Naming: the product says "Captain"; the code and routes still say "chief".

The design for the memory of every part of the product: the workspace (Captain), each AI agent and browser agent, each automation and each app with its crew. Built on viaSocket's AI memory. The research behind it, both 11 Nov 2026 and kept in: the maintainers' notes (not in this repo) (how AI products show memory) and the maintainers' notes (not in this repo) (what works for agent harnesses).

## The principles (from the research)

1. **A small set always in mind, everything else looked up.** Instructions, a capped list of facts, working notes and the last few runs are always in an agent's context; lessons, older facts and documents come back only when a task needs them, within a budget. (Anthropic, Letta, Claude Code; Lindy putting every memory in every call is the warning.)
2. **What the person sets and what the agent learns are kept apart.** Instructions are the person's (Captain writes the first version from the approved plan); an agent never rewrites them, it learns facts and gets lessons. (Claude Code, Devin, CoALA: writing instructions is the risky kind.)
3. **Feedback becomes lessons, not edits to instructions.** An approval, a decline or an edit of a draft becomes a lesson with its source, used the next time a similar task comes. (LangMem, OpenAI cookbook, Devin.)
4. **State between runs lives in notes the agent rewrites**, and tasks are recited last so they stay fresh. (Anthropic's long-running harness, Manus.)
5. **Every item shows where it came from, and the person can correct, forget and bring back anything.** Few products show the source; we do. (Claude is the one that links back to the chat.)
6. **Scoped by default, widened on purpose.** An agent sees the workspace's facts, its own memory, its app's shared memory, and only the documents it is given. (Claude projects, Notion custom agents, Dust.)

## Where everything lives

| Whose | viaSocket space | Holds |
|---|---|---|
| The workspace (Captain) | the workspace user's own space | `facts/` (short facts, topic as label), `docs/` (knowledge: documents and links) |
| One agent, app or automation | `<workspace>/<owner>`, owner `agent-<id>`, `app-<id>`, `auto-<id>` | `harness/instructions`, `harness/notes`, `facts/`, lessons, `runs/` |

One folder grant (`<workspace>/*`) in the memory token reaches every owner's space; no other workspace can. Which documents an owner may use is our table `memory_access (owner, doc)`.

## An agent's harness

| Part | In its context | Written by | Seen and changed by the person |
|---|---|---|---|
| Instructions: its job, rules, tone | always | Captain from the approved plan; the person | edit on its Memory, every version kept |
| The workspace's facts | always (capped) | Captain and the person | /memory, Facts |
| What it learned doing the job | always (newest 30), the rest looked up | the agent (`remember`), and learning after each run | correct, forget, bring back |
| Lessons from feedback | looked up for a similar task | from approvals, declines and edits of its work | forget |
| Documents it may use | looked up, only those given | the person or Captain adds them to Knowledge; the person gives them | tick on its Memory |
| Working notes between runs | always | the agent (`note`) | read and edit |
| Its last runs | the last 3 recaps | after each run | read (Activity has the full record) |
| Tasks | always, last | Tasks slice | Tasks |
| Inbox: new messages and answers | new items, at the start | Needs you, Captain, other agents | Needs you |
| Status (idle, working, waiting on you) | not in the prompt | the system | its screen |

Tasks, inbox and status belong to the slices that own them; the harness takes them as text when it builds the context (`context(owner, task, { tasks, inbox })`).

## How memory flows in a run (`server/harness.ts`)

- **Before:** `context(owner, task, { crew, tasks, inbox })` builds the block for its instructions: instructions, notes, the workspace's facts, what it learned, its last runs, what bears on this task from its lessons, facts and the app's shared memory (`crew`), sections of the documents it may use, then the inbox and tasks.
- **During:** its AI call gets `ownerTools(owner)`: `look_up`, `remember`, `note` (3 of the 20 tools a call allows). It never writes the workspace's memory or its own instructions.
- **After:** `afterRun(owner, { id, recap, text })` keeps a one-line recap and learns facts from what happened (never rules); `feedback(owner, { task, output, outcome, correction })` when the person approves, declines or edits its work.
- **Deleted:** `removeOwner(owner)`.

## An app and its crew

An app's own space (`app-<id>`) holds what the whole crew shares (app-level facts and lessons); each crew agent keeps its own space for its notes and lessons and reads the app's with `context(agent, task, { crew: "app-<id>" })`.

## Captain and the workspace

Captain always has up to 80 facts and the list of documents (title and summary) in its instructions, and four tools: `remember` (asks on a conflict and before a price or policy), `forget`, `look_up` (knowledge and older facts, only the parts that answer), `keep_document` (a file's text or a link). Links are read again every day. Deleting a chat can forget what it taught (`POST /api/memory/forget-chat`).

## Not yet (in the feature's notes, Open)

A background pass that merges duplicate facts and prunes old lessons (Letta's sleep-time agent, Devin's dreaming). An agent proposing a change to its own instructions as a Needs you item. Showing "From: <document>" as a chip under an answer (Captain writes it as a line for now).
