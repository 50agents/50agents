// The plug-in point for the kinds of agent (AI agent, browser agent, automation, app). Each kind registers itself from
// its own feature's server.ts with registerKind(); the core (list, screen, chat, versions, schedule, runs, Chief's tools)
// is the same for every kind. AI agents register the same way (normal.ts), so the core has no special case.
import { askBeforeOf, factsFor } from "./harness/askbefore"
import type { AiTool } from "viasocket-apps"
import type { Agent, RunStatus, Spec, Status, Wait, WorkItem } from "./store"
import { wakeWords, type Wake } from "./wake"

/** A plan still being worked out (see AgentKind.live). */
export type LivePlan = { state: "working" | "ready" | "asking" | "failed"; progress: string[]; question?: string; error?: string; /** why it failed, in the builder's terms, for Captain only (never shown on the card) */ why?: string; spec?: Partial<Pick<Spec, "steps" | "asksFirst" | "config" | "wake">> }
export type BuildStep = { key: string; label: string; do: (a: Agent) => Promise<string | void> }
/** `output`: what the run wrote, for its screen. `text`: what memory learns from (often the same). */
/** Who asked for a change, and the Captain chat it came from (change_agent), for the kind. */
export type ChangeCtx = { by: string; chat: string | null; version: number }
export type RunResult = { status: RunStatus; recap: string; output?: string; text?: string; waits?: Wait[]; item?: WorkItem
  /** Did real work on live data (an app action, a tool call that went through). false: it touched nothing, or ran on a
   *  sample or trial; such a run never counts as a workspace's first run. Leave it out and a done run counts, as before. */
  real?: boolean
  /** Lasting facts the run learned (stage 2): Memory keeps only these, in the agent's own memory; left out, Memory learns from `text`. */
  learned?: string[] }

/** The run's why when Captain's run_now carries an input (C3, D342). */
export const CAPTAIN_WHY = "Asked from Captain"
/** The run's why when Care runs an agent again on its own (a re-run it decided on, its test of a fix). It is automatic work:
 *  the sent-before guard and the quiet time after a stuck card apply, as for a schedule. Only the person's own retry is "now". */
export const CARE_WHY = "Care ran it again"
export type AgentKind = {
  /** Stored on the agent: "agent" (AI agent), "browser", "automation", "app". */
  kind: string
  /** The word people read nowhere (the face shows the kind), but Chief and the notes use: "AI agent". */
  word: string
  /** The face's silhouette: solid (ai), a screen (browser), outlined (flow). */
  face: "ai" | "browser" | "flow"
  /** Crew members (src/face.tsx) an agent of this kind may be drawn as. */
  faces: string[]
  /** For Chief, one line: when this kind is the smallest thing that does the job. */
  when: string
  /** Steps of its own, run after the shared ones (instructions, apps, rules, schedule) and before the first run. */
  build?: BuildStep[]
  /** One run: now, on its schedule, or the first one after it is built. Never throws: a failure is a result. Return the
   *  run's work item as `item` (or post it with postWorkItem): the person judges it Useful or Not useful. */
  /** `why`: first, schedule, now, or a short reason another feature gave (`runWith`); `task`: what that run is for, added to its message. */
  run: (a: Agent, run: { id: number; why: string; startedAt: string; task?: string; /** apps-1f-b: which of the agent's recipes this run reads and keeps (a duty); left out, the agent's one recipe */ recipe?: string }) => Promise<RunResult>
  /** Called by Chief's draft_agent after the plan is cleaned: fills in what this kind needs (its config, real steps,
   *  wake). Merged into the plan; a string goes back to Chief as the error to fix. */
  /** `draft`: the id its plan is saved under, so its cost can be charged to it (P49). */
  plan?: (b: Record<string, unknown>, spec: Spec, o: { draft: string }) => Promise<Partial<Pick<Spec, "steps" | "asksFirst" | "config" | "wake">> | string>
  /** A plan this kind is still working out after draft_agent answered (Automations' builder, harness batch 2): the card
   *  shows `progress` while working, the one question while asking, the error when it failed; once ready, `spec` is
   *  merged into the saved plan, and Build it waits until then. null when there is nothing in progress. */
  live?: (spec: Spec) => LivePlan | null
  /** When it runs, in words, where the schedule's words would show ("On each new Gmail email from @acme.com"). */
  whenWords?: (a: { wake: Wake; config: Record<string, unknown> }) => string
  /** viaSocket (or something else) wakes it: our timer never runs it. Its wake still holds the schedule for words and versions. */
  ownTimer?: true
  /** Optional (P184, D410): when it runs next, for the card and its chat, where its own plan keeps a schedule its wake does
   *  not (an automation every 15 minutes or every 2 hours). An ISO time, null for none, undefined to keep the wake's. Read
   *  only for a live one, and display only: the timer never reads it. */
  nextRun?: (a: Agent) => string | null | undefined
  /** Its build ends as a draft: made and tested, but off, with no first run, until the person taps Make it
   *  live (Automations: a first run did real work on old data). */
  liveByPerson?: true
  /** C3: what a run takes from the words Captain's run_now carries (`input`, already cut to 2,000): the run's `task`,
   *  `error` (a sentence Captain tells the person) or `unused` (it takes no input, so it runs as it is). Without this hook an
   *  AI agent gets the words fenced as data and every other kind ignores them. */
  takes?: (a: Agent, input: string) => { task: string } | { error: string } | { unused: true }
  /** Before a change (and an Undo) is saved: may return a new config, which is saved and kept in that version. A throw
   *  cancels the change, and its message is what the person or Chief sees. `after.instructions` is set only when they change. */
  /** `ctx.chat`: the Captain chat that asked (from Captain's call header, never the model's words); null for a change from the
   *  agent's own chat, Care or Setup. Open any card for it with that chat, so it shows where the person asked. `ctx.version`:
   *  the version this change becomes, for `amendVersion` once what the kind works out lands. */
  onChange?: (before: Agent, after: Agent & { instructions?: string }, ctx?: ChangeCtx) => Promise<Record<string, unknown> | void>
  // A returned config may carry `changed` (a string): what changed in its steps, added to the version's words and not kept.
  /** After it is paused, resumed or goes live. */
  onStatus?: (a: Agent, status: Status) => Promise<void> | void
  /** What it does alone and what it asks first, in words, for its Setup (and its real steps, AI ones marked). Without
   *  it, an AI agent's rules show: reading and changes in the person's own apps alone; messages to others, deletes, money and access ask. */
  facts?: (a: Agent) => { steps?: string[]; alone: string; asks: string }
  /** Why it is held though its status is live (Automations, D214: its flows paused at 0 credits): a short line every
   *  list shows first, in a warning tone, with a sad face ("Paused: out of credits"); null when it is not held. */
  held?: (a: Agent) => string | null
  /** Optional (D359 step 6b): one line added to Captain's delete card for this agent (an automation system says the other
   *  parts are deleted with it). Null for nothing. */
  deleteNote?: (a: Agent) => string | null
  /** Optional (D379, 30 Nov; additive, the manager's yes): the group this agent is a part of, when its kind keeps several
   *  agents as one job (Automations' systems). `GET /api/agents` then adds `group` to its card, and the board, sidebar and
   *  filters fold every card of one group into one group card (`foldGroups` in sidebar.ts); `path` is the group's own page,
   *  `size` how many parts it has (built or not). Null, or a kind without it: the card is exactly as before. A throw is null. */
  groupOf?: (a: Agent) => { id: string; name: string; path: string; size: number } | null
  /** A change it works out after `onChange` (Automations re-plans new words in the background): resolves once done, null
   *  when it landed, else why not. Care waits on it before its test run (C7, 20 Nov). */
  settled?: (id: string) => Promise<string | null>
  /** What its build already tested, in words, for Captain's "This chat so far" (C2, D341): `ok` true when the test passed,
   *  false when it failed, null when it did not decide; `held` what the test would have sent but did not. Read only from
   *  the kind's own records: it never runs, sends or asks an AI anything. null: nothing was tested (the core then reads an AI agent's first run). */
  builtCheck?: (a: Agent) => { ok: boolean | null; words: string; held?: string[] } | null
  /** A run's "why" in words ("A new email arrived") for the runs this kind records; undefined keeps the default words. */
  whyWords?: (why: string) => string | undefined
  /** Before it is deleted. */
  onDelete?: (a: Agent) => Promise<void> | void
  /** Answers a message in its chat before ours does (a browser agent works in its browser from the chat); null leaves it
   *  to our chat (questions about itself, changes as versions). A run its reply starts posts its work item through
   *  `recordRun` as usual. Our chat keeps both messages. */
  chat?: (a: Agent, message: string) => Promise<{ reply: string } | null>
  /** More for its chat to know, under its last runs (Automations, P43: its steps with what each asks, and what each step
   *  got and gave in its last runs), so it answers "what window did you use" from the record. */
  chatContext?: (a: Agent) => Promise<string>
  /** A trial its chat can run (Automations: a read step once on real data, nothing saved, nothing sent). `how` is the
   *  chat model's words for it; what comes back is shown under its reply. With it, the chat's answer has a `trial` field. */
  trial?: { how: string; run: (a: Agent, ask: Record<string, unknown>) => Promise<string>; shape: Record<string, unknown> }
}

const kinds = new Map<string, AgentKind>()
export function registerKind(k: AgentKind) {
  if (kinds.has(k.kind)) console.error(`[agents] kind ${k.kind} registered twice; the later one wins`)
  kinds.set(k.kind, k)
}
export const kindOf = (kind: string) => kinds.get(kind)
export const allKinds = () => [...kinds.values()]

/** When it runs next (P184): the kind's own answer for a live one (its plan's schedule), else the wake's. A hook that throws
 *  keeps the wake's, so one kind never breaks the list. */
export const nextRunOf = (a: Agent): string | null => {
  if (a.status !== "live") return a.nextRunAt
  try { const v = kinds.get(a.kind)?.nextRun?.(a); return v === undefined ? a.nextRunAt : v } catch { return a.nextRunAt }
}
/** When it runs, in words: the kind's own words, else the schedule's. */
export const whenOf = (a: { kind: string; wake: Wake; config?: Record<string, unknown> }) => kinds.get(a.kind)?.whenWords?.({ wake: a.wake, config: a.config ?? {} }) ?? wakeWords(a.wake)

// D268 ("I dont want too many asks"): changes in the person's own apps and sends to them run alone
const FACTS = { alone: "Reading, changes in your own apps (drafts, labels, rows, pages) and sends to you", asks: "Messages to anyone else, deletes, money and access" }
/** Its rules and steps in words, for Setup. */
export const factsOf = (a: Agent) => kinds.get(a.kind)?.facts?.(a) ?? (askBeforeOf(a).length ? factsFor(askBeforeOf(a)) : FACTS) // D300: what the person asked an OK before
/** A run's why in words, or undefined for the screen's own words (first run, on schedule, you ran it). */
export const whyOf = (kind: string, why: string) => kinds.get(kind)?.whyWords?.(why)

// ---------- tools other features lend every run (Apps lends a crew member its app's records tools, D199) ----------
type Lender = (a: Agent) => AiTool[]
const lenders = new Set<Lender>()
/** Lends tools to each run, chosen per agent (return [] for agents it has nothing for). Returns a function that stops it. */
export function lendTools(fn: Lender): () => void { lenders.add(fn); return () => void lenders.delete(fn) }
/** What every lender gives this agent now; a lender that throws gives nothing. */
export function lentTools(a: Agent): AiTool[] {
  return [...lenders].flatMap(fn => { try { return fn(a) ?? [] } catch (err) { console.error("[agents] a lender failed", err); return [] } })
}
