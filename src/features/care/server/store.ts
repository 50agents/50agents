// Care's own records: the issues it found (one open per thing: an app's sign-in, an agent's access to an app, an agent
// whose runs fail), every change it made (with the version it left, for Undo), and its chat.
import { db, kv } from "@/server/db"

export const MIGRATIONS = [
  `CREATE TABLE care_issue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    key TEXT NOT NULL,
    kind TEXT NOT NULL,
    agent TEXT,
    app TEXT,
    app_name TEXT,
    title TEXT NOT NULL,
    detail TEXT,
    state TEXT NOT NULL,
    need_id TEXT,
    run_id INTEGER,
    tries INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    closed_at TEXT
  );
  CREATE UNIQUE INDEX care_issue_open ON care_issue (key) WHERE state IN ('open', 'fixing', 'asks');
  CREATE TABLE care_change (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    issue INTEGER,
    agent TEXT,
    kind TEXT NOT NULL,
    what TEXT NOT NULL,
    version INTEGER,
    test_run INTEGER,
    ok INTEGER NOT NULL DEFAULT 1,
    undone INTEGER NOT NULL DEFAULT 0,
    at TEXT NOT NULL
  );
  CREATE TABLE care_message (id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT NOT NULL, text TEXT NOT NULL, at TEXT NOT NULL);`,
  // 2: a change leads with its plain result (what); why is one line under it
  `ALTER TABLE care_change ADD COLUMN why TEXT;`,
  // 3: Grow's suggestions, one change at a time; a turned-down one is never offered again
  `CREATE TABLE care_suggestion (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    agent TEXT NOT NULL,
    title TEXT NOT NULL,
    what TEXT NOT NULL,
    why TEXT,
    instructions TEXT NOT NULL,
    state TEXT NOT NULL,
    need_id TEXT,
    version INTEGER,
    at TEXT NOT NULL,
    answered_at TEXT
  );`,
  // 4: who is fixing an issue and until when (P5: a restart or a throw left "fixing" forever), and every step it took
  `ALTER TABLE care_issue ADD COLUMN owner TEXT;
  ALTER TABLE care_issue ADD COLUMN lease_until TEXT;
  ALTER TABLE care_issue ADD COLUMN restarts INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE care_issue ADD COLUMN stop INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE care_step (id INTEGER PRIMARY KEY AUTOINCREMENT, issue INTEGER NOT NULL, at TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL);
  CREATE INDEX care_step_issue ON care_step (issue, id);`,
  // waits_after: a failing issue that waits for the agent's next real run (Care does not replay an event, 21 Nov)
  `ALTER TABLE care_issue ADD COLUMN waits_after INTEGER;`,
  // an honest chat (audit proposal 4, 22 Nov): a reply may offer a fix (a Fix it button; a fix starts only on that tap or an
  // ask to fix) and link where its result shows (the issue's panel, the agent's page)
  `ALTER TABLE care_message ADD COLUMN offer TEXT;
  ALTER TABLE care_message ADD COLUMN link TEXT;`,
]

const now = () => new Date().toISOString()

/** signin: an app's sign-in expired (only the person can sign in). access: an agent may not use an app it needs.
 *  failing: an agent's runs fail. stuck: its build has not moved for 5 minutes. */
/** asked: a fix the person asked for (Captain's, Care's, an app's or an automation's chat, or an AI agent's card, D226) */
export type IssueKind = "signin" | "access" | "failing" | "stuck" | "asked"
/** open: found, nothing done yet · fixing: Mend is on it · asks: a Needs you item waits · fixed · gone (it went away by itself, or was dismissed) */
export type IssueState = "open" | "fixing" | "asks" | "fixed" | "gone"
export type Issue = { /** waits for a real run after this run id; Mend leaves it until one comes */ waitsAfter: number | null; owner: string | null; leaseUntil: string | null; restarts: number; stop: boolean; id: number; key: string; kind: IssueKind; agent: string | null; app: string | null; appName: string | null; title: string; detail: string | null; state: IssueState; needId: string | null; runId: number | null; tries: number; createdAt: string; updatedAt: string; closedAt: string | null }
type IssueRow = { waits_after: number | null; owner: string | null; lease_until: string | null; restarts: number; stop: number; id: number; key: string; kind: IssueKind; agent: string | null; app: string | null; app_name: string | null; title: string; detail: string | null; state: IssueState; need_id: string | null; run_id: number | null; tries: number; created_at: string; updated_at: string; closed_at: string | null }
const issueOf = (r: IssueRow): Issue => ({ waitsAfter: r.waits_after ?? null, owner: r.owner ?? null, leaseUntil: r.lease_until ?? null, restarts: r.restarts ?? 0, stop: !!r.stop, id: r.id, key: r.key, kind: r.kind, agent: r.agent, app: r.app, appName: r.app_name, title: r.title, detail: r.detail, state: r.state, needId: r.need_id, runId: r.run_id, tries: r.tries, createdAt: r.created_at, updatedAt: r.updated_at, closedAt: r.closed_at })

const OPEN = "state IN ('open', 'fixing', 'asks')"
export const openIssues = () => (db.prepare(`SELECT * FROM care_issue WHERE ${OPEN} ORDER BY id`).all() as IssueRow[]).map(issueOf)
export const openIssue = (key: string) => { const r = db.prepare(`SELECT * FROM care_issue WHERE key = ? AND ${OPEN}`).get(key) as IssueRow | undefined; return r && issueOf(r) }
export const getIssue = (id: number) => { const r = db.prepare("SELECT * FROM care_issue WHERE id = ?").get(id) as IssueRow | undefined; return r && issueOf(r) }
export const issueByNeed = (needId: string) => { const r = db.prepare("SELECT * FROM care_issue WHERE need_id = ?").get(needId) as IssueRow | undefined; return r && issueOf(r) }
export const recentIssues = (limit = 30) => (db.prepare(`SELECT * FROM care_issue WHERE NOT (${OPEN}) ORDER BY id DESC LIMIT ?`).all(limit) as IssueRow[]).map(issueOf)

/** The open issue for this key, made when there is none. */
export function raise(i: { key: string; kind: IssueKind; agent?: string | null; app?: string | null; appName?: string | null; title: string; detail?: string | null; runId?: number | null }): Issue {
  const had = openIssue(i.key)
  if (had) {
    db.prepare("UPDATE care_issue SET title = ?, detail = ?, run_id = COALESCE(?, run_id), updated_at = ? WHERE id = ?").run(i.title, i.detail ?? had.detail, i.runId ?? null, now(), had.id)
    return getIssue(had.id)!
  }
  const t = now()
  const id = Number(db.prepare("INSERT INTO care_issue (key, kind, agent, app, app_name, title, detail, state, run_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)")
    .run(i.key, i.kind, i.agent ?? null, i.app ?? null, i.appName ?? null, i.title, i.detail ?? null, i.runId ?? null, t, t).lastInsertRowid)
  return getIssue(id)!
}
export function setIssue(id: number, s: { state?: IssueState; needId?: string | null; tries?: number; detail?: string }) {
  const i = getIssue(id)
  if (!i) return
  const state = s.state ?? i.state, closed = state === "fixed" || state === "gone"
  db.prepare("UPDATE care_issue SET state = ?, need_id = ?, tries = ?, detail = ?, updated_at = ?, closed_at = ? WHERE id = ?")
    .run(state, s.needId !== undefined ? s.needId : i.needId, s.tries ?? i.tries, s.detail ?? i.detail, now(), closed ? (i.closedAt ?? now()) : null, id)
}
/** Moves an open issue to fixing only if nobody else did (two ticks never fix one thing twice). */
export const claim = (id: number) =>
  db.prepare("UPDATE care_issue SET state = 'fixing', owner = ?, lease_until = ?, stop = 0, updated_at = ? WHERE id = ? AND state = 'open'").run(BOOT, leaseEnd(), now(), id).changes === 1

// ---------- who is fixing it, until when (P5) ----------
/** This server process: a "fixing" issue owned by another (an earlier process, before a restart) has no live mend. */
export const BOOT = `boot-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
/** A mend renews this at every step; past it with no step, the mend is taken as stalled. */
export const LEASE_MS = 15 * 60_000
const leaseEnd = () => new Date(Date.now() + LEASE_MS).toISOString()
export const renew = (id: number) => db.prepare("UPDATE care_issue SET owner = ?, lease_until = ? WHERE id = ? AND state = 'fixing'").run(BOOT, leaseEnd(), id)
/** "fixing" issues whose mend is gone: another process owns it (a restart) or its time ran out. */
export const stalled = () => openIssues().filter(i => i.state === "fixing" && (i.owner !== BOOT || !i.leaseUntil || i.leaseUntil < now()))
/** Put back to open for the next watch, counting the restart. */
/** Out of credits: a fix stops where it is and waits, with no restart counted, so Watch takes it up once credits are back. */
export const park = (id: number) => db.prepare("UPDATE care_issue SET state = 'open', owner = NULL, lease_until = NULL, updated_at = ? WHERE id = ? AND state = 'fixing'").run(now(), id).changes === 1
export const release = (id: number) => db.prepare("UPDATE care_issue SET state = 'open', owner = NULL, lease_until = NULL, restarts = restarts + 1, updated_at = ? WHERE id = ? AND state = 'fixing'").run(now(), id).changes === 1
/** Mend skipped a rerun it may not make (an event automation): open again, nobody fixing it, and left alone by Mend
 *  until a run newer than `runId` comes in. Not a restart, so recover never counts it. */
export const waitFor = (id: number, runId: number | null) => db.prepare("UPDATE care_issue SET state = 'open', owner = NULL, lease_until = NULL, waits_after = ?, updated_at = ? WHERE id = ?").run(runId ?? 0, now(), id)
export const stopWaiting = (id: number) => db.prepare("UPDATE care_issue SET waits_after = NULL, updated_at = ? WHERE id = ?").run(now(), id)
export const askStop = (id: number) => db.prepare("UPDATE care_issue SET stop = 1, updated_at = ? WHERE id = ?").run(now(), id)

// ---------- every step Care takes on an issue, for the panel (P5) ----------
/** found · rerun · thinking · changed · testing · kept · undone · asked · error · recovered · stop · done */
export type StepKind = "found" | "rerun" | "thinking" | "changed" | "testing" | "kept" | "undone" | "asked" | "error" | "recovered" | "stop" | "done"
export type Step = { id: number; issue: number; at: string; kind: StepKind; text: string }
export function addStep(issue: number, kind: StepKind, text: string) {
  db.prepare("INSERT INTO care_step (issue, at, kind, text) VALUES (?, ?, ?, ?)").run(issue, now(), kind, text.slice(0, 300))
  renew(issue)
}
export const stepsOf = (issue: number) => db.prepare("SELECT * FROM care_step WHERE issue = ? ORDER BY id").all(issue) as Step[]

/** pause: paused a failing agent on its own (Settings' pause "alone") · rerun: ran it again · version: changed it (a version of the agent, Undo) · grant: gave an agent access · signin: the person signed in again */
export type ChangeKind = "rerun" | "version" | "grant" | "signin" | "pause" | "grow"
export type Change = { id: number; issue: number | null; agent: string | null; kind: ChangeKind; what: string; why: string | null; version: number | null; testRun: number | null; ok: boolean; undone: boolean; at: string }
type ChangeRow = { id: number; issue: number | null; agent: string | null; kind: ChangeKind; what: string; why: string | null; version: number | null; test_run: number | null; ok: number; undone: number; at: string }
const changeOf = (r: ChangeRow): Change => ({ id: r.id, issue: r.issue, agent: r.agent, kind: r.kind, what: r.what, why: r.why, version: r.version, testRun: r.test_run, ok: !!r.ok, undone: !!r.undone, at: r.at })
export function addChange(c: { issue?: number | null; agent?: string | null; kind: ChangeKind; what: string; why?: string | null; version?: number | null; testRun?: number | null; ok?: boolean }) {
  return Number(db.prepare("INSERT INTO care_change (issue, agent, kind, what, why, version, test_run, ok, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(c.issue ?? null, c.agent ?? null, c.kind, c.what.slice(0, 120), c.why?.slice(0, 300) ?? null, c.version ?? null, c.testRun ?? null, c.ok === false ? 0 : 1, now()).lastInsertRowid)
}
export const changes = (limit = 50) => (db.prepare("SELECT * FROM care_change ORDER BY id DESC LIMIT ?").all(limit) as ChangeRow[]).map(changeOf)
export const changesOf = (issue: number) => (db.prepare("SELECT * FROM care_change WHERE issue = ? ORDER BY id").all(issue) as ChangeRow[]).map(changeOf)
export const getChange = (id: number) => { const r = db.prepare("SELECT * FROM care_change WHERE id = ?").get(id) as ChangeRow | undefined; return r && changeOf(r) }
export const markUndone = (id: number) => db.prepare("UPDATE care_change SET undone = 1 WHERE id = ? AND undone = 0").run(id).changes === 1
/** Runs Care started itself (a run again, a test after a fix): its watch never treats them as new problems. */
export const careRuns = () => new Set((db.prepare("SELECT test_run FROM care_change WHERE test_run IS NOT NULL").all() as { test_run: number }[]).map(r => r.test_run))
/** The newest change Care made to one agent. */
export const lastChangeOf = (agent: string) => { const r = db.prepare("SELECT * FROM care_change WHERE agent = ? ORDER BY id DESC LIMIT 1").get(agent) as ChangeRow | undefined; return r && changeOf(r) }
/** Versions Care made in the last day for one agent: Mend changes an agent at most once a day. */
export const versionsToday = (agent: string) => (db.prepare("SELECT COUNT(*) n FROM care_change WHERE agent = ? AND kind = 'version' AND at > ?").get(agent, new Date(Date.now() - 864e5).toISOString()) as { n: number }).n

/** offer: a fix the reply offers (Fix it), until tapped (`taken`) · link: where to look (a path), with its label */
export type Offer = { agent: string; name: string; problem: string; taken?: boolean }
export type Link = { label: string; path: string }
export type Message = { id: number; role: "you" | "care"; text: string; at: string; offer: Offer | null; link: Link | null }
type MessageRow = { id: number; role: "you" | "care"; text: string; at: string; offer: string | null; link: string | null }
const json = <T>(s: string | null): T | null => { try { return s ? JSON.parse(s) as T : null } catch { return null } }
const messageOf = (r: MessageRow): Message => ({ id: r.id, role: r.role, text: r.text, at: r.at, offer: json<Offer>(r.offer), link: json<Link>(r.link) })
export const messages = (limit = 60) => (db.prepare("SELECT * FROM care_message ORDER BY id DESC LIMIT ?").all(limit) as MessageRow[]).reverse().map(messageOf)
export const message = (id: number) => { const r = db.prepare("SELECT * FROM care_message WHERE id = ?").get(id) as MessageRow | undefined; return r ? messageOf(r) : null }
/** A message the person stopped leaves the chat (Stop, D231). */
export const removeMessage = (id: number) => db.prepare("DELETE FROM care_message WHERE id = ?").run(id)
/** Marks an offer tapped, once: false when it was already taken (two taps start one fix). */
export const takeOffer = (id: number) => {
  const m = message(id)
  if (!m?.offer || m.offer.taken) return false
  return db.prepare("UPDATE care_message SET offer = ? WHERE id = ? AND offer = ?").run(JSON.stringify({ ...m.offer, taken: true }), id, JSON.stringify(m.offer)).changes === 1
}
/** Gives a tapped offer back (its fix could not run), so Fix it shows again. */
export const releaseOffer = (id: number) => {
  const m = message(id)
  if (m?.offer?.taken) db.prepare("UPDATE care_message SET offer = ? WHERE id = ?").run(JSON.stringify({ agent: m.offer.agent, name: m.offer.name, problem: m.offer.problem }), id)
}
export const addMessage = (role: Message["role"], text: string, o: { offer?: Offer | null; link?: Link | null } = {}) =>
  Number(db.prepare("INSERT INTO care_message (role, text, at, offer, link) VALUES (?, ?, ?, ?, ?)").run(role, text, now(), o.offer ? JSON.stringify(o.offer) : null, o.link ? JSON.stringify(o.link) : null).lastInsertRowid)

/** Where the last watch left off: runs after this time are new to Care. */
export const seen = { get: () => kv.get<string | null>("care:seen", null), set: (iso: string) => kv.set("care:seen", iso) }

/** open: waits in Needs you · tried: Try it, a version · declined: No thanks · dismissed: closed with no answer · gone: its agent was deleted */
export type SuggestionState = "open" | "tried" | "declined" | "dismissed" | "gone"
export type Suggestion = { id: number; agent: string; title: string; what: string; why: string | null; instructions: string; state: SuggestionState; needId: string | null; version: number | null; at: string; answeredAt: string | null }
type SuggestionRow = { id: number; agent: string; title: string; what: string; why: string | null; instructions: string; state: SuggestionState; need_id: string | null; version: number | null; at: string; answered_at: string | null }
const suggestionOf = (r: SuggestionRow): Suggestion => ({ id: r.id, agent: r.agent, title: r.title, what: r.what, why: r.why, instructions: r.instructions, state: r.state, needId: r.need_id, version: r.version, at: r.at, answeredAt: r.answered_at })
export function addSuggestion(x: { agent: string; title: string; what: string; why: string | null; instructions: string }) {
  return Number(db.prepare("INSERT INTO care_suggestion (agent, title, what, why, instructions, state, at) VALUES (?, ?, ?, ?, ?, 'open', ?)").run(x.agent, x.title.slice(0, 200), x.what.slice(0, 120), x.why?.slice(0, 300) ?? null, x.instructions.slice(0, 6000), now()).lastInsertRowid)
}
export const getSuggestion = (id: number) => { const r = db.prepare("SELECT * FROM care_suggestion WHERE id = ?").get(id) as SuggestionRow | undefined; return r && suggestionOf(r) }
export const suggestionsOf = (agent: string) => (db.prepare("SELECT * FROM care_suggestion WHERE agent = ? ORDER BY id DESC").all(agent) as SuggestionRow[]).map(suggestionOf)
export const openSuggestions = () => (db.prepare("SELECT * FROM care_suggestion WHERE state = 'open' ORDER BY id").all() as SuggestionRow[]).map(suggestionOf)
/** When Grow last made a suggestion, for one a day across the workspace. */
/** Grow's last idea anywhere in the workspace: Care's own suggestions, or an app's weekly Review that went through
 *  `growFor` (one Care, audit proposal 6). */
export const appReviewAt = { get: () => kv.get<string | null>("care:appreview", null), set: (iso: string) => kv.set("care:appreview", iso) }
/** Grow's looks (P102, 24 Nov): when it last asked the AI at all, idea or not, and the newest run id it read per agent.
 *  Before, only a suggestion moved the daily limit, so "nothing to suggest" asked again on every 5-minute tick. */
/** Care's fix attempts per agent (P104, Testing 16, 23 Nov: four fixes of one automation in 28 minutes, one per failed
 *  change, until credits ran out): when, the problem's key, and how it ended. Kept 2 days. */
export type FixTry = { at: string; key: string; failed: boolean | null }
const TRIES = "care:fixtries"
export const triesOf = (agent: string, sinceMs = 864e5) => (kv.get<Record<string, FixTry[]>>(TRIES, {})[agent] ?? []).filter(t => Date.now() - new Date(t.at).getTime() < sinceMs)
export function noteTry(agent: string, t: FixTry) {
  const all = kv.get<Record<string, FixTry[]>>(TRIES, {})
  all[agent] = [...(all[agent] ?? []).filter(x => Date.now() - new Date(x.at).getTime() < 2 * 864e5), t]
  kv.set(TRIES, all)
}
export function endTry(agent: string, at: string, failed: boolean) {
  const all = kv.get<Record<string, FixTry[]>>(TRIES, {})
  all[agent] = (all[agent] ?? []).map(x => (x.at === at ? { ...x, failed } : x))
  kv.set(TRIES, all)
}
/** Care's own reruns per agent (P104): Mend's one rerun was per issue, so a thing that kept failing for passing reasons
 *  was run again on every new issue. At most `RERUNS_A_DAY` a day. */
const RERUNS = "care:reruns"
export const rerunsToday = (agent: string) => (kv.get<Record<string, string[]>>(RERUNS, {})[agent] ?? []).filter(t => Date.now() - new Date(t).getTime() < 864e5).length
export function noteRerun(agent: string) {
  const all = kv.get<Record<string, string[]>>(RERUNS, {})
  all[agent] = [...(all[agent] ?? []).filter(t => Date.now() - new Date(t).getTime() < 864e5), new Date().toISOString()]
  kv.set(RERUNS, all)
}
export type GrowLooks = { at: string | null; agents: Record<string, number> }
export const growLooks = { get: () => kv.get<GrowLooks>("care:growlook", { at: null, agents: {} }), set: (v: GrowLooks) => kv.set("care:growlook", v) }
export const lastSuggestionAt = () => {
  const own = (db.prepare("SELECT MAX(at) at FROM care_suggestion").get() as { at: string | null }).at, app = appReviewAt.get()
  return own && app ? (own > app ? own : app) : own ?? app
}
export function setSuggestion(id: number, s: { state: SuggestionState; needId?: string | null; version?: number | null }) {
  db.prepare("UPDATE care_suggestion SET state = ?, need_id = COALESCE(?, need_id), version = COALESCE(?, version), answered_at = CASE WHEN ? = 'open' THEN answered_at ELSE ? END WHERE id = ?")
    .run(s.state, s.needId ?? null, s.version ?? null, s.state, now(), id)
}
/** The local test route's clean-up: the suggestion and any change it left go, so the daily limit and the turned-down list are untouched. */
export const dropSuggestion = (id: number) => { db.prepare("DELETE FROM care_suggestion WHERE id = ?").run(id) }
