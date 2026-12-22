// Automations' own records: each automation's viaSocket flows (one per start; script_ids are credentials, kept only here),
// the runs already taken in from viaSocket's history, the day's roll-up item, and the real events kept for Run now.
import { randomUUID } from "node:crypto"
import { db, kv } from "@/server/db"

export const MIGRATIONS = [
  `CREATE TABLE automations_flow (agent TEXT NOT NULL, n INTEGER NOT NULL, script_id TEXT NOT NULL, PRIMARY KEY (agent, n))`,
  `CREATE TABLE automations_seen (hit TEXT PRIMARY KEY, agent TEXT NOT NULL, run INTEGER, day TEXT NOT NULL, at TEXT NOT NULL);
   CREATE INDEX automations_seen_agent ON automations_seen (agent, day)`,
  `CREATE TABLE automations_rollup (agent TEXT NOT NULL, day TEXT NOT NULL, run INTEGER NOT NULL, titles TEXT NOT NULL, PRIMARY KEY (agent, day))`,
  `CREATE TABLE automations_sample (id TEXT PRIMARY KEY, events TEXT NOT NULL, at TEXT NOT NULL)`,
  // a run's credits are charged once, however often sync or Run now sees it
  `ALTER TABLE automations_seen ADD COLUMN charged INTEGER NOT NULL DEFAULT 0`,
  // flows we paused because the workspace ran out of credits, so we resume exactly those and never one the person paused
  `CREATE TABLE automations_held (agent TEXT PRIMARY KEY, held INTEGER NOT NULL, reason TEXT NOT NULL, at TEXT NOT NULL, error TEXT)`,
  // the builder's work on one plan (harness batch 2): its state, what it did so far for the card, and once ready the config
  `CREATE TABLE automations_build (id TEXT PRIMARY KEY, state TEXT NOT NULL, words TEXT NOT NULL, progress TEXT NOT NULL, question TEXT, error TEXT, result TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  // what the builder learns per workspace (harness batch 4): facts (which sheet, which label), good past builds, proposed lessons
  `CREATE TABLE automations_fact (app TEXT NOT NULL, field TEXT NOT NULL, value TEXT NOT NULL, label TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (app, field, value));
   CREATE TABLE automations_example (id TEXT PRIMARY KEY, job TEXT NOT NULL, plan TEXT NOT NULL, at TEXT NOT NULL);
   CREATE TABLE automations_lesson (id INTEGER PRIMARY KEY AUTOINCREMENT, app TEXT NOT NULL, text TEXT NOT NULL, build TEXT NOT NULL, at TEXT NOT NULL)`,
  // the track while it is built (spec automations-ui): stations, the real item, the test per station; personal data stays here
  `ALTER TABLE automations_build ADD COLUMN track TEXT`,
  // each run's steps as the track shows them (did, time, values, the error in the app's words), for Runs and logs and Usage
  `CREATE TABLE automations_runlog (hit TEXT PRIMARY KEY, run INTEGER NOT NULL, agent TEXT NOT NULL, at TEXT NOT NULL, steps TEXT NOT NULL, credits REAL NOT NULL DEFAULT 0);
   CREATE INDEX automations_runlog_agent ON automations_runlog (agent, at);
   CREATE INDEX automations_runlog_run ON automations_runlog (run)`,
  // set up (20 Nov): the cards the person fills before the plan is written, and the builder's progress, so their answers
  // carry on the same build instead of starting over
  `ALTER TABLE automations_build ADD COLUMN setup TEXT;
   ALTER TABLE automations_build ADD COLUMN memo TEXT`,
  // whether a run started on viaSocket's sample (P71 follow-up, 21 Nov): an event that goes straight to a write keeps no
  // values in the log, so the operator's report could not see it. Shipped after saveRunLog named its columns.
  `ALTER TABLE automations_runlog ADD COLUMN sample INTEGER NOT NULL DEFAULT 0`,
  // which steps a change made, per version (canvas frame 11, D319): its chat and Setup show them, old struck through
  `CREATE TABLE automations_change (agent TEXT NOT NULL, version INTEGER NOT NULL, changes TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (agent, version))`,
  // what each build spent and whose it was (credits burn, Testing 16, 23 Nov): a day's builds per automation are capped
  `ALTER TABLE automations_build ADD COLUMN owner TEXT;
   ALTER TABLE automations_build ADD COLUMN spent REAL NOT NULL DEFAULT 0`,
  // a build's checkpoint, written before every AI turn and cleared when it ends, so a restart carries it on (D333, 25 Nov)
  `ALTER TABLE automations_build ADD COLUMN resume TEXT`,
  // a change to an automation's steps while its build works: what the landing needs after a restart. Not
  // automations_change, which holds each version's changed steps.
  `CREATE TABLE automations_pending (agent TEXT PRIMARY KEY, build TEXT NOT NULL, old TEXT NOT NULL, version INTEGER, by TEXT, result TEXT, created_at TEXT NOT NULL)`,
  // a Run now or a try waiting for viaSocket's run: kept so a restart finishes it into the same run row. `since` is
  // when we started looking (a run made after it is this one), `hit` the run's id once viaSocket answered it
  `CREATE TABLE automations_waiting (run INTEGER PRIMARY KEY, agent TEXT NOT NULL, why TEXT NOT NULL, script_id TEXT NOT NULL, since TEXT NOT NULL, kind TEXT NOT NULL, hit TEXT, meta TEXT NOT NULL, created_at TEXT NOT NULL)`,
  // a form-link start's address made during set-up (D334, 26 Nov): the draft owns the viaSocket flow until Build it moves it
  // to the automation. Only the secret's hash is kept; `entry` is the first test entry caught (personal data: kept here)
  `CREATE TABLE automations_draft_flow (draft TEXT NOT NULL, n INTEGER NOT NULL, script TEXT NOT NULL, secret_hash TEXT NOT NULL, created_at TEXT NOT NULL, entry TEXT, entry_at TEXT, PRIMARY KEY (draft, n))`,
  // (review, 26 Nov) a boot claims a pending change or a wait before it carries it on, so an old and a new server that overlap
  // during a deploy never both do: the claim is one UPDATE that only one of them wins, and it lapses after a lease
  `ALTER TABLE automations_pending ADD COLUMN claimed_at TEXT;
   ALTER TABLE automations_waiting ADD COLUMN claimed_at TEXT`,
  // systems (D359, step 1): a job split into parts that work together. Kind-agnostic (`kind`), so AI agents and apps can join later.
  // `shared` holds the structured picks later parts reuse; `after` is the part n a part waits on
  `CREATE TABLE automations_system (id TEXT PRIMARY KEY, name TEXT NOT NULL, shared TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL)`,
  `CREATE TABLE automations_system_part (system TEXT NOT NULL, n INTEGER NOT NULL, kind TEXT NOT NULL, draft TEXT, agent TEXT, after INTEGER, say TEXT NOT NULL DEFAULT '', PRIMARY KEY (system, n));
   CREATE INDEX automations_system_part_draft ON automations_system_part (draft);
   CREATE INDEX automations_system_part_agent ON automations_system_part (agent)`,
  // why a failed build stopped, for Captain only (small-fixes-1208, 8 Dec): the card's words hide it on purpose (P172b)
  `ALTER TABLE automations_build ADD COLUMN why TEXT`,
  // one budget per ask (builder v2 S2, 8 Dec): every build of one ask, across Captain's re-plans (`replaces`), shares its credits
  `ALTER TABLE automations_build ADD COLUMN ask TEXT;
   CREATE INDEX automations_build_ask ON automations_build (ask)`,
]

const now = () => new Date().toISOString()

export const flowsOf = (agent: string) => (db.prepare("SELECT n, script_id FROM automations_flow WHERE agent = ? ORDER BY n").all(agent) as { n: number; script_id: string }[])
export const setFlow = (agent: string, n: number, scriptId: string) => db.prepare("INSERT OR REPLACE INTO automations_flow VALUES (?, ?, ?)").run(agent, n, scriptId)
/** Whether any automation here already uses this flow. */
export const ownsFlow = (scriptId: string) => !!db.prepare("SELECT 1 FROM automations_flow WHERE script_id = ?").get(scriptId)
export const dropFlow = (agent: string, n: number) => db.prepare("DELETE FROM automations_flow WHERE agent = ? AND n = ?").run(agent, n)
export function forget(agent: string) {
  for (const t of ["automations_flow", "automations_seen", "automations_rollup", "automations_held", "automations_runlog", "automations_pending", "automations_waiting"]) db.prepare(`DELETE FROM ${t} WHERE agent = ?`).run(agent)
}

/** Claims a viaSocket run once: true only the first time, so the timer and Run now never take it in twice. */
export const claimHit = (hit: string, agent: string, day: string) =>
  db.prepare("INSERT OR IGNORE INTO automations_seen (hit, agent, day, at) VALUES (?, ?, ?, ?)").run(hit, agent, day, now()).changes === 1
export const seenRun = (hit: string, run: number) => db.prepare("UPDATE automations_seen SET run = ? WHERE hit = ?").run(run, hit)
export const runOfHit = (hit: string) => (db.prepare("SELECT run FROM automations_seen WHERE hit = ?").get(hit) as { run: number | null } | undefined)?.run ?? null
/** Runs that got their own work item that day (the roll-up's own run not counted). */
export const itemsOn = (agent: string, day: string) =>
  (db.prepare("SELECT COUNT(*) AS n FROM automations_seen WHERE agent = ? AND day = ? AND run IS NOT NULL AND run NOT IN (SELECT run FROM automations_rollup WHERE agent = ? AND day = ?)").get(agent, day, agent, day) as { n: number }).n

export const rollupOf = (agent: string, day: string) => {
  const r = db.prepare("SELECT run, titles FROM automations_rollup WHERE agent = ? AND day = ?").get(agent, day) as { run: number; titles: string } | undefined
  return r && { run: r.run, titles: JSON.parse(r.titles) as string[] }
}
export const setRollup = (agent: string, day: string, run: number, titles: string[]) =>
  db.prepare("INSERT OR REPLACE INTO automations_rollup VALUES (?, ?, ?, ?)").run(agent, day, run, JSON.stringify(titles.slice(-200)))

/** One real event per event start, read when the plan was made (personal data: kept here, never in the agent's config). */
export function keepSamples(events: Record<string, unknown>): string {
  const id = `sample-${randomUUID().slice(0, 12)}`
  db.prepare("INSERT INTO automations_sample VALUES (?, ?, ?)").run(id, JSON.stringify(events), now())
  return id
}
export const samplesOf = (id: string): Record<string, unknown> => {
  const r = db.prepare("SELECT events FROM automations_sample WHERE id = ?").get(id) as { events: string } | undefined
  return r ? JSON.parse(r.events) : {}
}

/** True only the first time: the run's credits are charged once. */
export const claimCharge = (hit: string) => db.prepare("UPDATE automations_seen SET charged = 1 WHERE hit = ? AND charged = 0").run(hit).changes === 1

// ---------- paused for credits ----------
/** Agents whose flows we paused for credits (held), whether or not the last try to resume them worked. */
export const heldIds = () => new Set((db.prepare("SELECT agent FROM automations_held WHERE held = 1").all() as { agent: string }[]).map(r => r.agent))
export const isHeld = (agent: string) => !!db.prepare("SELECT 1 FROM automations_held WHERE agent = ? AND held = 1").get(agent)
export const hold = (agent: string) => db.prepare("INSERT OR REPLACE INTO automations_held (agent, held, reason, at, error) VALUES (?, 1, 'credits', ?, NULL)").run(agent, now())
export const release = (agent: string) => db.prepare("DELETE FROM automations_held WHERE agent = ?").run(agent)
/** viaSocket refused: kept with its reason, so the next pass tries again and the check can read it. A failed pause is
 *  not held (the plan pauses it again); a failed resume stays held (the plan resumes it again). */
export const holdFailed = (agent: string, held: boolean, error: string) =>
  db.prepare("INSERT OR REPLACE INTO automations_held (agent, held, reason, at, error) VALUES (?, ?, 'credits', ?, ?)").run(agent, held ? 1 : 0, now(), error.slice(0, 300))
export const holdErrors = () => db.prepare("SELECT agent, held, error, at FROM automations_held WHERE error IS NOT NULL").all() as { agent: string; held: number; error: string; at: string }[]

// ---------- builds (the builder's work on one plan) ----------
export type BuildState = "working" | "ready" | "asking" | "failed"
export type Build = { id: string; state: BuildState; progress: string[]; question: string | null; error: string | null; why: string | null; result: Record<string, unknown> | null; track: unknown | null; setup: unknown | null }
type BuildRow = { id: string; state: BuildState; words: string; progress: string; question: string | null; error: string | null; why?: string | null; result: string | null; track: string | null; setup?: string | null }
/** When a build started and last changed (operator diagnostics). */
export const buildTimes = (id: string) => db.prepare("SELECT created_at AS createdAt, updated_at AS updatedAt FROM automations_build WHERE id = ?").get(id) as { createdAt: string; updatedAt: string } | undefined
export const setTrack = (id: string, track: unknown) => db.prepare("UPDATE automations_build SET track = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(track), now(), id)
export const newBuild = (id: string, words: unknown) => db.prepare("INSERT INTO automations_build (id, state, words, progress, created_at, updated_at) VALUES (?, 'working', ?, '[]', ?, ?)").run(id, JSON.stringify(words), now(), now())
/** A build of exactly these words started in the last `minutes` and not failed: one ask, one build. */
export function sameBuild(words: unknown, minutes = 3): string | null {
  const since = (m: number) => new Date(Date.now() - m * 60_000).toISOString()
  const r = db.prepare("SELECT id FROM automations_build WHERE words = ? AND state != 'failed' AND created_at > ? ORDER BY created_at DESC LIMIT 1").get(JSON.stringify(words), since(minutes)) as { id: string } | undefined
  if (r) return r.id
  // the same name still working, started under a minute ago: a second call for the same ask (two calls 1 s apart on live)
  const name = (words as { name?: unknown })?.name
  const n = typeof name === "string" ? db.prepare("SELECT id FROM automations_build WHERE json_extract(words, '$.name') = ? AND state = 'working' AND created_at > ? ORDER BY created_at DESC LIMIT 1").get(name, since(1)) as { id: string } | undefined : undefined
  return n?.id ?? null
}
export function getBuild(id: string): Build | null {
  const r = db.prepare("SELECT * FROM automations_build WHERE id = ?").get(id) as BuildRow | undefined
  return r ? { id: r.id, state: r.state, progress: JSON.parse(r.progress), question: r.question, error: r.error, why: r.why ?? null, result: r.result ? JSON.parse(r.result) : null, track: r.track ? JSON.parse(r.track) : null, setup: r.setup ? JSON.parse(r.setup) : null } : null
}
/** A line on the card: what the builder is doing now (the last 20 kept). */
export function addProgress(id: string, line: string) {
  const b = getBuild(id)
  if (!b || b.state !== "working") return
  db.prepare("UPDATE automations_build SET progress = ?, updated_at = ? WHERE id = ?").run(JSON.stringify([...b.progress, line].slice(-20)), now(), id)
}
/** Its end: ready (with the config to save), asking one question, or failed. Only from working, so a late turn never undoes it. */
export const setBuild = (id: string, o: { state: Exclude<BuildState, "working">; question?: string; error?: string; /** why it failed, for Captain only (circleWhy) */ why?: string; result?: Record<string, unknown> }) =>
  db.prepare("UPDATE automations_build SET state = ?, question = ?, error = ?, why = ?, result = ?, resume = NULL, updated_at = ? WHERE id = ? AND state = 'working'").run(o.state, o.question ?? null, o.error ?? null, o.why ?? null, o.result ? JSON.stringify(o.result) : null, now(), id).changes === 1
/** The build waits on the person's set-up cards: kept with what the builder knows so far, so their answers carry it on. */
export const askSetup = (id: string, setup: unknown, memo: unknown, question: string) =>
  db.prepare("UPDATE automations_build SET state = 'asking', question = ?, setup = ?, memo = ?, resume = NULL, updated_at = ? WHERE id = ? AND state = 'working'").run(question, JSON.stringify(setup), JSON.stringify(memo), now(), id).changes === 1
export function setupOf(id: string): { setup: unknown; memo: unknown } | null {
  const r = db.prepare("SELECT setup, memo FROM automations_build WHERE id = ?").get(id) as { setup: string | null; memo: string | null } | undefined
  return r?.setup ? { setup: JSON.parse(r.setup), memo: r.memo ? JSON.parse(r.memo) : null } : null
}
/** What a build learned while the person fills its cards (its draft plan, fields and events read): kept with its cards. */
/** What a build kept (its memo), with or without set-up cards. */
export function memoOf(id: string): unknown {
  const r = db.prepare("SELECT memo FROM automations_build WHERE id = ?").get(id) as { memo: string | null } | undefined
  try { return r?.memo ? JSON.parse(r.memo) : null } catch { return null }
}
/** A tap on the builder's question: the build works again, only from asking that same question, so a second tap does nothing. */
export const answerQuestion = (id: string, question: string) =>
  db.prepare("UPDATE automations_build SET state = 'working', question = NULL, updated_at = ? WHERE id = ? AND state = 'asking' AND question = ?").run(now(), id, question).changes === 1
export const setMemo = (id: string, memo: unknown) => db.prepare("UPDATE automations_build SET memo = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(memo), now(), id)
/** A build's counts put into its kept memo when it ends, everything else in it left as it was (a question and who asked it
 *  stay for the answer's carry-on). A record, not a change: updated_at stays (lastAsked and the build's times read it). */
export function keepCounts(id: string, counts: Record<string, unknown>) {
  const was = memoOf(id) as Record<string, unknown> | null
  db.prepare("UPDATE automations_build SET memo = ? WHERE id = ?").run(JSON.stringify({ ...(was ?? {}), ...counts }), id)
}
/** The latest build of this owner (a plan) that ended asking one question in words (no cards) in the last `minutes`, with
 *  what it kept when it asked; never `self`. The build after the person's answer carries on from it (seasoned builder). */
export function lastAsked(owner: string, self: string, minutes = 60): { id: string; memo: Record<string, any> } | null {
  const r = db.prepare("SELECT id, memo FROM automations_build WHERE owner = ? AND id != ? AND state = 'asking' AND setup IS NULL AND memo IS NOT NULL AND updated_at > ? ORDER BY updated_at DESC LIMIT 1").get(owner, self, new Date(Date.now() - minutes * 60_000).toISOString()) as { id: string; memo: string } | undefined
  try { return r ? { id: r.id, memo: JSON.parse(r.memo) } : null } catch { return null }
}
/** The person's answers: the build works again, from where it stopped. Only from asking with cards, so a second tap does nothing. */
export const answerSetup = (id: string, setup: unknown) =>
  db.prepare("UPDATE automations_build SET state = 'working', question = NULL, setup = ?, updated_at = ? WHERE id = ? AND state = 'asking' AND setup IS NOT NULL").run(JSON.stringify(setup), now(), id).changes === 1
export const wordsOf = (id: string) => { const r = db.prepare("SELECT words FROM automations_build WHERE id = ?").get(id) as { words: string } | undefined; return r ? JSON.parse(r.words) : null }

// ---------- a build that survives a restart ----------
/** What a build needs to carry on: what it knows (`memo`), the message about to be sent, who it works for, the work time so
 *  far (downtime never counts against its limit) and how many restarts it has been carried over. */
export type Checkpoint = { memo: unknown; message: string; by: unknown; elapsedMs: number; resumes: number
  /** where it was when kept (direct checkpoints, 26 Nov): "start" before its first turn, "answers" right after the person's
   *  cards (before the draft written meanwhile is fitted), else inside the loop; `direct` and `chose` carry the loop's
   *  no-AI path (a draft whose picks match goes straight to write_plan's test) */
  phase?: "start" | "answers"; direct?: unknown; chose?: string }
/** Kept right before each AI turn (only while it works, so a late write never revives an ended build). */
export const setResume = (id: string, cp: Checkpoint) =>
  db.prepare("UPDATE automations_build SET resume = ?, updated_at = ? WHERE id = ? AND state = 'working'").run(JSON.stringify(cp), now(), id).changes === 1
/** Working builds with a checkpoint, updated in the last `minutes` (the ones a restart may carry on). `raw` is the checkpoint
 *  exactly as stored, which claimResume compares against. */
export function resumable(minutes = 15): { id: string; cp: Checkpoint; raw: string }[] {
  const rows = db.prepare("SELECT id, resume FROM automations_build WHERE state = 'working' AND resume IS NOT NULL AND updated_at > ?").all(new Date(Date.now() - minutes * 60_000).toISOString()) as { id: string; resume: string }[]
  const out: { id: string; cp: Checkpoint; raw: string }[] = []
  for (const r of rows) { try { out.push({ id: r.id, cp: JSON.parse(r.resume) as Checkpoint, raw: r.resume }) } catch { /* unreadable: it fails as cut off */ } }
  return out
}
/** Takes a build's checkpoint to carry it on (review, 26 Nov): one UPDATE that writes the next checkpoint (restarts + 1) only
 *  while the row still holds the checkpoint that was read, so of two servers that read the same one only one wins. True when
 *  this call won and may carry the build on. */
export const claimResume = (id: string, raw: string, next: Checkpoint) =>
  db.prepare("UPDATE automations_build SET resume = ?, updated_at = ? WHERE id = ? AND state = 'working' AND resume = ?").run(JSON.stringify(next), now(), id, raw).changes === 1
export const hasResume = (id: string) => !!db.prepare("SELECT 1 FROM automations_build WHERE id = ? AND resume IS NOT NULL").get(id)

/** Builds marked working that this server is not running (cut off by a restart), failed with `words`; a build younger
 *  than a minute is left alone (its row is written just before its work starts). The ids failed. */
export function failOrphans(running: (id: string) => boolean, words: string, graceMs = 60_000): string[] {
  const rows = db.prepare("SELECT id FROM automations_build WHERE state = 'working' AND updated_at < ?").all(new Date(Date.now() - graceMs).toISOString()) as { id: string }[]
  const gone = rows.map(r => r.id).filter(id => !running(id))
  const set = db.prepare("UPDATE automations_build SET state = 'failed', error = ?, resume = NULL, updated_at = ? WHERE id = ? AND state = 'working'")
  for (const id of gone) set.run(words, now(), id)
  return gone
}
/** A build that was working when the server stopped: it cannot continue, so it says so. */
export const failStale = (minutes = 10) => db.prepare("UPDATE automations_build SET state = 'failed', error = 'It stopped part way. Ask again and it starts over.', resume = NULL, updated_at = ? WHERE state = 'working' AND updated_at < ?").run(now(), new Date(Date.now() - minutes * 60_000).toISOString())

// ---------- what the builder learns (harness batch 4) ----------
/** A value the person chose in their own account (the Orders sheet), remembered for the next build. */
export const addFact = (app: string, field: string, value: string, label: string) => db.prepare("INSERT OR REPLACE INTO automations_fact VALUES (?, ?, ?, ?, ?)").run(app, field, value, label, now())
export const facts = (n = 30) => db.prepare("SELECT app, field, value, label FROM automations_fact ORDER BY at DESC LIMIT ?").all(n) as { app: string; field: string; value: string; label: string }[]
/** A build that worked: its job and its plan, as an example for a similar ask. */
export const addExample = (id: string, job: string, plan: unknown) => db.prepare("INSERT OR REPLACE INTO automations_example VALUES (?, ?, ?, ?)").run(id, job, JSON.stringify(plan), now())
export const examples = (n = 50) => (db.prepare("SELECT id, job, plan FROM automations_example ORDER BY at DESC LIMIT ?").all(n) as { id: string; job: string; plan: string }[]).map(r => ({ id: r.id, job: r.job, plan: JSON.parse(r.plan) as unknown }))
/** A lesson the builder proposed, for a person to review. */
export const addLesson = (app: string, text: string, build: string) => db.prepare("INSERT INTO automations_lesson (app, text, build, at) VALUES (?, ?, ?, ?)").run(app, text, build, now())
export const lessons = () => db.prepare("SELECT id, app, text, build, at FROM automations_lesson ORDER BY id DESC LIMIT 200").all() as { id: number; app: string; text: string; build: string; at: string }[]

/** The latest builds whose automation is named like `name` (the bench finds its own by name), newest first. */
export function buildsNamed(name: string, n = 3) {
  const rows = db.prepare("SELECT id FROM automations_build WHERE lower(json_extract(words, '$.name')) LIKE ? ORDER BY created_at DESC LIMIT ?").all(`%${name.toLowerCase()}%`, n) as { id: string }[]
  return rows.map(r => getBuild(r.id)!).filter(Boolean)
}

// ---------- each run's steps, for Runs and logs and Usage ----------
export type RunStep = { key: string; did: string; ms: number; credits: number; got?: { label: string; value: string }[]; found?: string; error?: string; app?: string; /** what a write step added, as the app answered it (its id, row, range, ts, link), read by our code (madeOf) */ made?: { key: string; value: string; at?: boolean }[] }
/** Writes one run's steps by column name, so a column added later never breaks it (seam check, 21 Nov), and whether the
 *  run started on viaSocket's sample (migration 12). */
export const saveRunLog = (hit: string, run: number, agent: string, at: string, steps: RunStep[], credits: number, sample = false) =>
  db.prepare("INSERT OR REPLACE INTO automations_runlog (hit, run, agent, at, steps, credits, sample) VALUES (?, ?, ?, ?, ?, ?, ?)").run(hit, run, agent, at, JSON.stringify(steps), credits, sample ? 1 : 0)
/** A run's steps (the latest viaSocket run taken into it: a day's roll-up holds many). */
export const runLog = (run: number) => { const r = db.prepare("SELECT steps, at, credits FROM automations_runlog WHERE run = ? ORDER BY at DESC LIMIT 1").get(run) as { steps: string; at: string; credits: number } | undefined; return r ? { at: r.at, credits: r.credits, steps: JSON.parse(r.steps) as RunStep[] } : null }
export const runLogsSince = (agent: string, since: string) => (db.prepare("SELECT run, at, steps, credits FROM automations_runlog WHERE agent = ? AND at >= ? ORDER BY at DESC").all(agent, since) as { run: number; at: string; steps: string; credits: number }[]).map(r => ({ ...r, steps: JSON.parse(r.steps) as RunStep[] }))

/** Automations whose run log holds viaSocket's sample event (P71, live tests 21 Nov): which ones, how many runs, when.
 *  Never the content. For the operator's one-off check across workspaces (GET /api/automations/admin/sample-runs). */
/** An automation's first real run (not a filtered one, not on viaSocket's sample) and how many real runs since, or null
 *  (the first run on Home). */
export const firstRealRun = (agent: string) => db.prepare("SELECT MIN(at) AS at, COUNT(*) AS runs FROM automations_runlog WHERE agent = ? AND run > 0 AND sample = 0").get(agent) as { at: string | null; runs: number }
export const sampleRuns = () => db.prepare(`SELECT agent, COUNT(*) AS runs, MIN(at) AS first, MAX(at) AS last FROM automations_runlog
  WHERE sample = 1 OR steps LIKE '%Sample Contact%' OR steps LIKE '%sample payload%' OR steps LIKE '%viasocketHelp%' GROUP BY agent ORDER BY last DESC LIMIT 200`).all() as { agent: string; runs: number; first: string; last: string }[]

/** Run ids that have a steps log, from a list (the operator's run-gaps check). */
export const loggedRuns = (runs: number[]) => runs.length ? new Set((db.prepare(`SELECT DISTINCT run FROM automations_runlog WHERE run IN (${runs.map(() => "?").join(",")})`).all(...runs) as { run: number }[]).map(r => r.run)) : new Set<number>()

/** The viaSocket run (its hit) an Agents run came from, only for this automation's own runs (Try again, frame 10). */
export const hitOfRun = (agent: string, run: number) => (db.prepare("SELECT hit, steps FROM automations_runlog WHERE agent = ? AND run = ? ORDER BY at DESC LIMIT 1").get(agent, run) as { hit: string; steps: string } | undefined)

// ---------- which steps a change made, per version (frame 11) ----------
export const saveChange = (agent: string, version: number, changes: unknown) =>
  db.prepare("INSERT OR REPLACE INTO automations_change (agent, version, changes, at) VALUES (?, ?, ?, ?)").run(agent, version, JSON.stringify(changes), now())
export const changesOf = (agent: string) => Object.fromEntries((db.prepare("SELECT version, changes FROM automations_change WHERE agent = ?").all(agent) as { version: number; changes: string }[]).map(r => [r.version, JSON.parse(r.changes) as unknown]))

// ---------- a change waiting for its build ----------
export type Pending = { agent: string; build: string; old: unknown; version: number | null; by: string | null; result: unknown | null }
/** Written when a change starts its build; deleted once the change has landed (or failed) and its chat line is said. */
export const setPending = (p: { agent: string; build: string; old: unknown; version?: number | null; by?: string | null }) =>
  db.prepare("INSERT OR REPLACE INTO automations_pending (agent, build, old, version, by, result, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?)").run(p.agent, p.build, JSON.stringify(p.old), p.version ?? null, p.by ?? null, now())
/** How the change ended, kept before its chat line is said: a restart between the two says the line and lands nothing twice. */
export const setPendingResult = (agent: string, result: unknown) => db.prepare("UPDATE automations_pending SET result = ? WHERE agent = ?").run(JSON.stringify(result), agent)
export const dropPending = (agent: string) => db.prepare("DELETE FROM automations_pending WHERE agent = ?").run(agent)
export const pendingChanges = (): Pending[] =>
  (db.prepare("SELECT agent, build, old, version, by, result FROM automations_pending ORDER BY created_at").all() as { agent: string; build: string; old: string; version: number | null; by: string | null; result: string | null }[])
    .map(r => ({ ...r, old: JSON.parse(r.old) as unknown, result: r.result ? JSON.parse(r.result) as unknown : null }))
/** How long a claim on a pending change or a wait holds before another server may take it (its owner died). */
export const CLAIM_LEASE_MS = 10 * 60_000
const leaseEnd = () => new Date(Date.now() - CLAIM_LEASE_MS).toISOString()
/** Claims a change waiting on its build for this server (review, 26 Nov): true only for the one call that finds it unclaimed
 *  or its claim older than the lease. */
export const claimPending = (agent: string) =>
  db.prepare("UPDATE automations_pending SET claimed_at = ? WHERE agent = ? AND (claimed_at IS NULL OR claimed_at < ?)").run(now(), agent, leaseEnd()).changes === 1
export const pendingCount = () => (db.prepare("SELECT COUNT(*) AS n FROM automations_pending WHERE result IS NULL").get() as { n: number }).n

// ---------- Run now and tries waiting for viaSocket's run ----------
export type WaitKind = "now" | "try"
/** What finishing the run later needs: whether it ran on viaSocket's sample, how the chat words what it ran on, and
 *  whether the flow was switched on only for this run (so it is switched off again). */
export type WaitMeta = { sample: boolean; sent: string; only?: boolean }
export type Waiting = { run: number; agent: string; why: string; scriptId: string; since: string; kind: WaitKind; hit: string | null; meta: WaitMeta }
export const addWaiting = (w: Omit<Waiting, "hit">) =>
  db.prepare("INSERT OR REPLACE INTO automations_waiting (run, agent, why, script_id, since, kind, hit, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)").run(w.run, w.agent, w.why, w.scriptId, w.since, w.kind, JSON.stringify(w.meta), now())
export const waitingHit = (run: number, hit: string) => db.prepare("UPDATE automations_waiting SET hit = ? WHERE run = ?").run(hit, run)
export const waitingMeta = (run: number, meta: WaitMeta) => db.prepare("UPDATE automations_waiting SET meta = ? WHERE run = ?").run(JSON.stringify(meta), run)
export const dropWaiting = (run: number) => db.prepare("DELETE FROM automations_waiting WHERE run = ?").run(run)
/** Claims a wait for this server, the same way as claimPending. */
export const claimWaiting = (run: number) =>
  db.prepare("UPDATE automations_waiting SET claimed_at = ? WHERE run = ? AND (claimed_at IS NULL OR claimed_at < ?)").run(now(), run, leaseEnd()).changes === 1
export const waitingRows = (): Waiting[] =>
  (db.prepare("SELECT run, agent, why, script_id AS scriptId, since, kind, hit, meta FROM automations_waiting ORDER BY run").all() as (Omit<Waiting, "meta"> & { meta: string })[])
    .map(r => ({ ...r, meta: JSON.parse(r.meta) as WaitMeta }))

// ---------- what builds spent, per owner (the day cap, credits burn 23 Nov) ----------
/** What one build has spent so far (credits the ledger charged its owner since it began), kept with its owner. */
export const setBuildSpend = (id: string, owner: string, spent: number) =>
  db.prepare("UPDATE automations_build SET owner = ?, spent = ? WHERE id = ?").run(owner, Math.max(0, spent), id)
/** Everything the builds of this owner (a draft) have spent, any age: a system's parts add these for one build cap. */
export const buildSpendOf = (owner: string) =>
  (db.prepare("SELECT COALESCE(SUM(spent), 0) n FROM automations_build WHERE owner = ?").get(owner) as { n: number }).n
/** What this owner's builds (a draft's, or a built automation's changes) spent in the last 24 hours, `except` one build. */
export const dayBuildSpend = (owner: string, except = "") =>
  (db.prepare("SELECT COALESCE(SUM(spent), 0) n FROM automations_build WHERE owner = ? AND id != ? AND created_at > ?").get(owner, except, new Date(Date.now() - 86_400_000).toISOString()) as { n: number }).n

// ---------- one budget per ask (builder v2 S2) ----------
/** Keeps which ask a build belongs to: the first draft of a chain of re-plans. */
export const setAsk = (id: string, ask: string) => db.prepare("UPDATE automations_build SET ask = ? WHERE id = ?").run(ask, id)
/** The ask a draft's builds belong to (its latest build's), or null when it has none yet. */
export const askOf = (owner: string) =>
  (db.prepare("SELECT ask FROM automations_build WHERE owner = ? AND ask IS NOT NULL ORDER BY created_at DESC LIMIT 1").get(owner) as { ask: string } | undefined)?.ask ?? null
/** What the other drafts of one ask spent, any age (this owner's own builds are counted by the build itself). */
export const askSpendOthers = (ask: string, owner: string) =>
  (db.prepare("SELECT COALESCE(SUM(spent), 0) n FROM automations_build WHERE ask = ? AND (owner IS NULL OR owner != ?)").get(ask, owner) as { n: number }).n
/** What every build of one ask spent in the last 24 hours, `except` one build. */
export const dayAskSpend = (ask: string, except = "") =>
  (db.prepare("SELECT COALESCE(SUM(spent), 0) n FROM automations_build WHERE ask = ? AND id != ? AND created_at > ?").get(ask, except, new Date(Date.now() - 86_400_000).toISOString()) as { n: number }).n
/** The ask of one build. */
export const askOfBuild = (id: string) => (db.prepare("SELECT ask FROM automations_build WHERE id = ?").get(id) as { ask: string | null } | undefined)?.ask ?? null

/** A failed change is handed to Care at most once per automation in 6 hours (credits burn, 23 Nov, with the Care builder):
 *  each hand-off is a Care fix plus one more change build. True, and marked, when this one may go. */
export const CARE_HANDOFF_MS = 6 * 3_600_000
export const mayHandToCare = (agent: string, now = Date.now()) => now - kv.get<number>(`automations:care-handoff:${agent}`, 0) >= CARE_HANDOFF_MS
/** Kept only once Care took it (review, 24 Nov): a hand-off Care refused does not use up the 6 hours. */
export const markHandedToCare = (agent: string, now = Date.now()) => kv.set(`automations:care-handoff:${agent}`, now)
/** Whether a failed change nobody waited on goes to Care (the loop, Testing 16, 23 Nov): never a change Care made itself,
 *  and at most once per automation in 6 hours whoever asked. */
export const handToCare = (agent: string, by?: string, now = Date.now()) => by !== "care" && mayHandToCare(agent, now)

/** Whether a message in its chat already carries this version's card (a read of Agents' chat record, nothing written). A
 *  chat change posts its reply with the version when it starts; the line at the end must not carry it again (live proofs,
 *  25 Nov: each version line and change card showed twice). */
export const versionShown = (agent: string, version: number): boolean => {
  try { return !!db.prepare("SELECT 1 FROM agents_message WHERE agent = ? AND version = ? LIMIT 1").get(agent, version) } catch { return false }
}

// ---------- a form-link start's address, owned by its draft ----------
export type DraftFlow = { draft: string; n: number; script: string; createdAt: string; entry: Record<string, unknown> | null; entryAt: string | null }
export const draftFlowOf = (draft: string, n = 0): DraftFlow | null => {
  const r = db.prepare("SELECT draft, n, script, created_at AS createdAt, entry, entry_at AS entryAt FROM automations_draft_flow WHERE draft = ? AND n = ?").get(draft, n) as (Omit<DraftFlow, "entry"> & { entry: string | null }) | undefined
  return r ? { ...r, entry: r.entry ? JSON.parse(r.entry) : null } : null
}
export const addDraftFlow = (draft: string, n: number, script: string, secretHash: string) =>
  db.prepare("INSERT INTO automations_draft_flow (draft, n, script, secret_hash, created_at) VALUES (?, ?, ?, ?, ?)").run(draft, n, script, secretHash, now())
export const secretHashOf = (draft: string, n = 0) => (db.prepare("SELECT secret_hash AS h FROM automations_draft_flow WHERE draft = ? AND n = ?").get(draft, n) as { h: string } | undefined)?.h ?? null
/** Keeps an entry only when none is kept yet (the first one wins, D335); true when this one was kept. One statement, so two at once keep one. */
export const keepFirstEntry = (draft: string, n: number, entry: string, at: string) =>
  db.prepare("UPDATE automations_draft_flow SET entry = ?, entry_at = ? WHERE draft = ? AND n = ? AND entry IS NULL").run(entry, at, draft, n).changes === 1
/** "Send another": the kept entry goes and the address waits again (its clock starts over). */
export const clearEntry = (draft: string, n = 0) => db.prepare("UPDATE automations_draft_flow SET entry = NULL, entry_at = NULL, created_at = ? WHERE draft = ? AND n = ?").run(now(), draft, n).changes === 1
export const dropDraftFlow = (draft: string) => db.prepare("DELETE FROM automations_draft_flow WHERE draft = ?").run(draft)
/** Build it: the draft's flow becomes the automation's flow n, in one transaction, so the address does not change. The flow's script, or null. */
export function takeDraftFlow(draft: string, agent: string, n: number): string | null {
  const had = draftFlowOf(draft)
  if (!had) return null
  db.exec("BEGIN")
  try { setFlow(agent, n, had.script); db.prepare("DELETE FROM automations_draft_flow WHERE draft = ?").run(draft); db.exec("COMMIT") } catch (err) { db.exec("ROLLBACK"); throw err }
  return had.script
}
/** Drafts whose address should end: the draft was dropped or replaced, is gone, or is still open and older than `before`
 *  (never built). A built draft's row is kept (a failed Build it tries again with it). Read of Agents' draft record, nothing written. */
export function strandedDraftFlows(before: string): string[] {
  try {
    return (db.prepare("SELECT d.draft FROM automations_draft_flow d LEFT JOIN agents_draft a ON a.id = d.draft WHERE a.id IS NULL OR a.status = 'dropped' OR (a.status = 'open' AND d.created_at < ?)").all(before) as { draft: string }[]).map(r => r.draft)
  } catch { return [] }
}
/** When an automation's flows last took in a run that was not on a sample, for "Last entry: 2 min ago" on a form start. */
export const lastRunAt = (agent: string) => (db.prepare("SELECT MAX(at) AS at FROM automations_runlog WHERE agent = ? AND sample = 0").get(agent) as { at: string | null }).at
