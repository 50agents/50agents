// What Agents uses from other features, in one place: Memory (each agent's harness), Tasks (acting in apps, asking first),
// Activity (receipts), Settings (what an agent may do alone) and Connections. Memory, Tasks, Activity and Settings load by path when present, so this feature runs (with
// less) before they land on main, and one of them failing never breaks Agents. Shapes from their CLAUDE.md files.
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import type { AiTool } from "viasocket-apps"

type Memory = {
  context: (owner: string, task: string, opts?: { tasks?: string; inbox?: string; /** the app whose crew space it shares */ crew?: string; /** D387: leave out what my_history now covers (working notes, last run recaps) */ lean?: boolean }) => Promise<string>
  ownerTools: (owner: string) => AiTool[]
  /** D387: its working notes, read by my_history */
  notes?: (owner: string) => Promise<string>
  afterRun: (owner: string, run: { id: string; recap: string; text?: string; learned?: string[]; /** the member's name: a recap in an app's shared list says who did what */ name?: string }) => Promise<void>
  /** D338, one memory per app: says which app's space a crew member's facts, lessons, recaps and notes live in (set below, once Memory is loaded). */
  setHomeResolver?: (f: (owner: string) => string | null | undefined) => void
  /** The app brief (a doc note in the app's space): read, written once by code (never over what is there), and the copy of a crew's facts and lessons into it. */
  /** Whether an owner is a live app or a crew member of one: the brief route takes no other owner. */
  setLiveAppCheck?: (f: (owner: string) => boolean) => void
  brief?: (app: string) => Promise<string>
  /** The brief fenced as data, as a block for a prompt ("" when there is none). */
  briefBlock?: (app: string) => Promise<string>
  seedBrief?: (app: string, text: string) => Promise<boolean>
  /** Adds one line under a heading of the brief ("What works"), leaving the rest as it is; false when there is no such heading or it would pass its size. */
  appendToBrief?: (app: string, heading: string, line: string) => Promise<boolean>
  copyIntoHome?: (app: string, members: string[]) => Promise<{ members: number; facts: number; lessons: number }>
  /** Stage 2: the workspace's business facts now, to tell an agent what changed since its last run. */
  businessFacts?: () => Promise<{ path: string; text: string }[]>
  /** Stage 2: a fact the person told an AI agent in its chat: about the business (workspace memory) or its job (its own). */
  rememberFromAgent?: (owner: string, name: string, f: { text: string; about: "business" | "job"; topic?: string }) => Promise<unknown>
  /** Stage 3: the workspace's documents, and which ones an owner may use (replaced whole by allowDocs). */
  documents?: () => Promise<{ path: string; title: string }[]>
  docsFor?: (owner: string) => string[]
  allowDocs?: (owner: string, docs: string[]) => void
  instructions: (owner: string) => Promise<string>
  setInstructions: (owner: string, text: string, by: "chief" | "person" | "agent") => Promise<unknown>
  removeOwner: (owner: string) => Promise<void>
  feedback: (owner: string, f: { task: string; output: string; outcome: "good" | "bad" | "corrected"; correction?: string }) => Promise<unknown>
}
export type { Requester } from "@/server/feature"
import type { Requester } from "@/server/feature"
export type TaskSeen = { id: number; title: string; status: string; needId: string | null; /** A8: closed by the 24 h skip, not declined */ skipped?: boolean }
type Tasks = {
  /** Tasks' action tools for one owner, refusing apps outside `apps`; tasks, Needs you items and receipts by `by`. */
  actionTools?: (owner: string, o: { by: Requester; apps: string[]; /** D300: what the person asked an OK before ("sends", "changes") */ askBefore?: string[]; /** A8: the run was not started by the person (more than 10 changes and a forward outside their own addresses ask first) */ unattended?: boolean; /** A8: the run's header key, so its count and its "who started it" are its own */ run?: string }) => AiTool[]
  /** The tasks an owner opened since a time (to know what waits on the person). */
  tasksBy?: (owner: string, since: string) => TaskSeen[]
  /** A8: closes as skipped (never approved or sent) this owner's cards from unattended runs that waited `hours`; the titles. */
  skipUnanswered?: (owner: string, hours?: number) => string[]
  /** When an agent is deleted: closes what it left waiting (its open tasks and their Needs you items). Asked of Tasks, 12 Nov. */
  forgetOwner?: (owner: string) => Promise<unknown> | void
  /** Whether an action key is a change (Settings' rule, else Tasks' own strict list): what a trial holds (stage 7). */
  asks?: (key: string) => boolean
}
/** Settings: what an agent may do alone. Asked by the manager, 12 Nov (slice/settings a01eea7). */
type Settings = {
  forgetAutonomy?: (owner: string) => unknown
  /** Credits an owner spent between two times (a run's start and end), as shown on screens. Asked of Settings, 13 Nov. */
  spentBy?: (owner: string, fromIso: string, toIso?: string) => number
  /** Why this agent must stop spending (D214, slice/settings 705f8ef): the run's limit with its start, the day's without. */
  capOf?: (owner: string, runStartIso?: string, name?: string) => string | null
}
type Activity = { receipt: (r: { agent: string; what: string; app?: string; ok?: boolean; detail?: string; link?: string }) => void }

const here = import.meta.dirname
async function load<T>(rel: string): Promise<T | null> {
  const file = path.join(here, "../..", rel)
  if (!fs.existsSync(file)) return null
  try { return (await import(pathToFileURL(file).href)) as T } catch (err) { console.error(`[agents] ${rel} did not load`, err); return null }
}
/** Needs you, for the one item a failed run opens when Care is not in this copy (P6). */
type Needs = { openNeed: (item: import("@/server/feature").NeedItem) => string; reopenNeed?: (id: string) => boolean; openNeedsOf?: (feature: string) => { id: string; kind: string; payload: unknown }[]; closeNeed?: (id: string, note?: string) => boolean; askerOf?: (id: string) => { kind: string; id?: string } | null }
/** Care's fix path: the person tells an agent's chat something is wrong with its work. An AI agent or browser agent
 *  never fixes itself: it offers the card (Approve hands it to Care); any other kind (an automation) is fixed by Care at
 *  once and the result is said in its chat. Loaded at call time, so Agents runs without Care. */
export type CareFix = {
  offerFix?: (agent: string, problem: string) => Promise<string | null>
  fixInBackground?: (agent: string, problem: string, o: { by: "care" | "chief"; reportTo?: string }) => boolean
}
export const careFix = () => load<CareFix>("care/server/fix.ts")
/** Care's wake on a failed run (Care audit item 8, D320): Care's Watch looks within about 5 s instead of at the next tick.
 *  Loaded at call time, so Agents runs without Care. Never rejects and is never awaited: a missing Care, a load error or a
 *  throw changes nothing about the run (P80). */
export type CareWake = { runFailed?: (agent: string, run: number) => boolean }
let wakeForTest: CareWake | undefined
export const careWake = (agent: string, run: number) => {
  void (wakeForTest ? Promise.resolve(wakeForTest) : load<CareWake>("care/server/wake.ts"))
    .then(m => m?.runFailed?.(agent, run))
    .catch(err => console.error("[agents] care wake:", (err as Error)?.stack ?? err))
}
/** Tests only: a stand-in for Care's wake. */
export const careWakeForTest = (w?: CareWake) => { wakeForTest = w }
/** Captain's later line in a chat (`noteInChat`, chief/CLAUDE.md): "v5 is live" in the chat a change came from. Loaded at
 *  call time, so Agents runs without Captain. The chat id is only ever one the change's `x-50agents-chat` header gave. */
export type ChiefNote = { noteInChat?: (chat: string, text: string, opts?: { link?: string }) => boolean }
let noteForTest: ChiefNote | undefined
export const chiefNote = () => noteForTest ? Promise.resolve(noteForTest) : load<ChiefNote>("chief/server.ts")
/** A4 review: the person a Captain chat belongs to, for the role check on a rules change Captain makes (its tool calls
 *  carry no person). Null without Captain or for a chat it does not know. */
export type ChiefChat = { chatPerson?: (id: string) => string | null }
let chatForTest: ChiefChat | undefined
export const chiefChat = () => chatForTest ? Promise.resolve(chatForTest) : load<ChiefChat>("chief/server.ts")
/** Tests only: a stand-in for Captain's chatPerson. */
export const chiefChatForTest = (c?: ChiefChat) => { chatForTest = c }
/** Tests only: a stand-in for Captain's noteInChat. */
export const chiefNoteForTest = (n: ChiefNote) => { noteForTest = n }
/** Which app's space an owner's memory lives in: its app for a crew member (never a trial's marker), else nothing (its own). */
export async function crewHome(): Promise<(owner: string) => string | undefined> {
  const { getAgent, crewOf } = await import("./store")
  return o => { const a = getAgent(o); return a ? crewOf(a)?.crew : undefined }
}
/** An app, or a crew member whose app is still there (not a trial's marker). */
export async function liveApp(): Promise<(owner: string) => boolean> {
  const { getAgent, crewOf } = await import("./store")
  return o => { const a = getAgent(o); if (!a) return false; if (a.kind === "app") return true; const c = crewOf(a); return !!c && !!getAgent(c.crew) }
}
let cache: Promise<{ memory: Memory | null; tasks: Tasks | null; activity: Activity | null; settings: Settings | null; needs: Needs | null; care: boolean }> | undefined
export const deps = () => (cache ??= Promise.all([
  load<Memory>("memory/server/harness.ts"), load<Tasks>("tasks/server.ts"), load<Activity>("activity/server.ts"), load<Settings>("settings/server.ts"),
  load<Needs>("needs/server.ts"),
]).then(async ([memory, tasks, activity, settings, needs]) => {
  // D338: Memory is told which app a crew member belongs to (Agents knows; Memory imports nothing of it). A trial's marker is no app (P115).
  if (memory?.setHomeResolver) memory.setHomeResolver(await crewHome())
  if (memory?.setLiveAppCheck) memory.setLiveAppCheck(await liveApp())
  return { memory, tasks, activity, settings, needs,
    // Care tells the person about a failed run (P6, agreed with Care); without it, Agents does
    care: fs.existsSync(path.join(here, "../..", "care/server.ts")) }
}))

/** What is missing, for the screen and the notes: an agent runs without it, and says so. */
export async function missing() {
  const d = await deps()
  return [!d.memory && "memory", !d.tasks?.actionTools && "acting in apps (Tasks' actionTools)", !d.activity && "receipts"].filter(Boolean) as string[]
}

/** Tests only: what deps() answers, so a test never reaches Memory or Activity over the network. */
export const depsForTest = (d: Partial<Awaited<ReturnType<typeof deps>>>) => { cache = Promise.resolve({ memory: null, tasks: null, activity: null, settings: null, needs: null, care: false, ...d }) }
