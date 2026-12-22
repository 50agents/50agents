// Settings: what the work cost, in credits ($1 = 1,000; every AI answer at the provider's list price, every app action at a
// flat figure), each agent's autonomy (D170: what it may change in the person's apps without asking), spending limits per
// agent and the breaker on automatic spend, Care's rules and the workspace. Other features charge through charge(), ask
// capReached() before starting work, and ask actsAlone(owner, actKindOf(key)) before opening a Needs you item.
// Selling credits (plans, a balance that stops work at 0) is not here: a billing feature plugs in through server/plug.ts.
import { Hono } from "hono"
import { blocked, limited, onGate, onUsage, personStarted } from "@/server/ai"
import type { Feature, Requester } from "@/server/feature"
import { tool } from "@/server/tools"
import { CHIEF } from "@/lib/product"
import { getWorkspace, LEGACY, person, ws } from "@/server/workspace"
import { byOwner, charge as record, spentBy as ledgerSpentBy, spentByWhat as ledgerSpentByWhat, spentSince, MIGRATION_APP, MIGRATION_AUTO, MIGRATION_PERIOD, MIGRATION_REF, logRows, type LogQuery, MIGRATIONS, monthOf, months, ownerMonth, spentIn, type Charge } from "./server/ledger"
import { allAlone, aloneOf, MIGRATION as AUTONOMY, OWNER, setAlone } from "./server/autonomy"
import { deps } from "./server/deps"
import { careRules, setCareRules, setWorkspace, workspace } from "./server/prefs"
import { allow, renameWorkspace } from "@/server/workspace"
import { clearOperator, clearWorkspace, ClearRefused } from "@/server/account"
import { CREDITS_PER_USD, apportion, creditWords, shownCredits } from "./pricing"
import { ACT_KINDS, ACT_WORDS, FIXED_RULE, GUARDED, aloneWords, type ActKind } from "./rules"
import { billingPlug } from "./server/plug"

const CHIEF_NAME = CHIEF
const CHIEF_BY: Requester = { name: CHIEF_NAME, kind: "chief" }

export { balance, spentSince, type Charge, type Usage } from "./server/ledger"
export { setBilling, type BillingPlug } from "./server/plug"
/** Agents' run cost: what `owner` spent between two times, in the figure the screens show. Run-scoped by time. */
export const spentBy = (owner: string, fromIso: string, toIso?: string) => shownCredits(ledgerSpentBy(owner, fromIso, toIso))
/** One owner's credits for only the named charges (an automation's build: "Plan", "Plan check", "Plan test"). */
export const spentByWhat = (owner: string, fromIso: string, whats: string[], toIso?: string) => shownCredits(ledgerSpentByWhat(owner, fromIso, whats, toIso))
export { actsAlone, aloneOf, forgetAutonomy } from "./server/autonomy"
export { actKindOf, ACT_KINDS, type ActKind } from "./rules"
export { careRules, workspaceTz, type CareRules } from "./server/prefs"
export { capOf, limitsOf, type Limits } from "./server/limits"
import { defaultLimits, limitsOf, setDefaultLimits, setLimitsOf } from "./server/limits"
import { BREAKER_CREDITS, breakerCheck, breakerGate, carryOn, hourSpend, onBreaker } from "./server/breaker"

/**
 * Tables a billing feature keeps (its periods and events, and requests to the team). Created here so the numbering of
 * Settings' migrations never changes (they are counted by position: `settings:1` and on); empty without one.
 */
const MIGRATION_BILLING = `CREATE TABLE settings_billing (key TEXT PRIMARY KEY, value TEXT NOT NULL, at TEXT NOT NULL);
  CREATE TABLE settings_stripe_event (id TEXT PRIMARY KEY, type TEXT NOT NULL, at TEXT NOT NULL);`
const MIGRATION_REQUESTS = `CREATE TABLE settings_request (
  id INTEGER PRIMARY KEY, at TEXT NOT NULL, tier TEXT, credits INTEGER, message TEXT NOT NULL,
  person TEXT NOT NULL, email TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', done_at TEXT);`
const MIGRATION_EVENTS = `CREATE TABLE settings_lago_event (id TEXT PRIMARY KEY, type TEXT NOT NULL, at TEXT NOT NULL);`

/** Before anything reads or spends credits: a billing feature grants what the period gives. */
const ready = () => billingPlug().ready?.()

/** Records a charge (every feature's way in), then tells a billing feature, if there is one. */
export function charge(c: Charge & { auto?: boolean }, at?: Date): number {
  ready()
  // D323: whether a person started it in that moment; an AI answer says so (ai.ts), an app action is read from the request
  const n = record({ ...c, auto: c.auto ?? !personStarted() }, at)
  if (n) void Promise.resolve().then(() => billingPlug().charged?.()).catch(err => console.error("[settings] after charge", err))
  return n
}
// Every AI answer made through the shared AI call (src/server/ai.ts) is charged here, in credits.
onUsage(e => void charge({ by: e.by, what: e.what, usage: e.usage, model: e.model, auto: e.auto }))

/** True when a billing feature says the workspace has no credits left. Without one: never. */
export const capReached = () => { ready(); return billingPlug().capReached?.() ?? false }
// New AI work in this workspace (askAI, and Captain and Tasks through blocked()) is refused while credits are out.
onGate(() => capReached() ? (billingPlug().outWhy ?? "Out of credits.") : null)

// D323: the breaker on automatic spend, 300 credits an hour; one Needs you item while it is tripped, Carry on resets the hour
onGate(breakerGate)
onBreaker(tripped => void breakerItem(tripped).catch(err => console.error("[settings] breaker item", err)))
/** Automatic spend in the hour now, for Care's line and the checks. */
export const automaticSpend = () => hourSpend()
async function breakerItem(tripped: boolean) {
  const needs = (await deps()).needs
  if (!needs?.openNeedsOf) return
  const open = needs.openNeedsOf("settings").filter(n => n.kind === "breaker")
  if (!tripped) { for (const n of open) needs.closeNeed?.(n.id, "Under the hour's limit again"); return }
  if (open.length) return
  const h = hourSpend()
  needs.openNeed({
    feature: "settings", kind: "breaker", label: "Automatic work paused", by: CHIEF_BY,
    title: `Automatic work is paused: ${h.credits} credits in the last hour`,
    purpose: `Agents, automations and Care spent over ${BREAKER_CREDITS} credits on their own in the last hour, so they wait. Your own messages to ${CHIEF} and your chats still work. Carry on lets them go on; it pauses again if the next hour passes ${BREAKER_CREDITS}.`,
    facts: h.top.map(t => ({ label: `${t.name} · ${t.what}`, value: `${t.credits} credits` })),
    choices: [{ id: "carry", label: "Carry on" }], link: { label: "See Usage", path: "/settings/usage" },
  })
}

/**
 * Called once each time a workspace runs out of credits (true) or gets them back (false), inside that workspace's
 * context, so a listener acts there (Automations pauses or resumes its flows, D214). A billing feature reports it through
 * creditsChanged(); without one it never fires.
 */
const creditListeners = new Set<(out: boolean) => unknown>()
export function onCredits(fn: (out: boolean) => unknown): () => void { creditListeners.add(fn); return () => void creditListeners.delete(fn) }
const lastOut = new Map<string, boolean>()
/** A billing feature tells Settings where the workspace stands; listeners hear only a change (or a first look while out). */
export async function creditsChanged(out: boolean) {
  const id = ws().id, was = lastOut.get(id)
  lastOut.set(id, out)
  // a first look tells listeners only when it is out (a restart while out pauses again; nothing resumes on boot)
  if (was === undefined ? out : was !== out)
    for (const fn of creditListeners) await Promise.resolve().then(() => fn(out)).catch(err => console.error("[settings] onCredits listener", err))
}
/** True while the workspace is out of credits and the gate limits it. The screens read it as `out` on /meter. */
export const outOfCredits = () => (billingPlug().capReached?.() ?? false) && !!blocked()

/** An owner's name for receipts and cards: Chief, or the agent's own name. */
async function nameOf(owner: string) {
  if (owner === "chief") return CHIEF_NAME
  return (await deps()).agents?.getAgent?.(owner)?.name ?? null
}
/** An agent kind that does not read the switches (P18): its one-line rule, or null for Captain and AI agents. */
async function fixedRuleOf(owner: string) {
  if (owner === "chief") return null
  const kind = (await deps()).agents?.getAgent?.(owner)?.kind
  return (kind && FIXED_RULE[kind]) || null
}
/** The person's change, applied and announced in Activity ("Let Chief change things alone"). */
async function apply(owner: string, kind: ActKind, alone: boolean, by: string) {
  const name = await nameOf(owner)
  if (!name || !setAlone(owner, kind, alone, by)) return null
  const what = alone ? `Let ${name} ${ACT_WORDS[kind].label.toLowerCase()} alone` : `${name} asks first again: ${ACT_WORDS[kind].label.toLowerCase()}`
  ;(await deps()).activity?.receipt({ agent: "You", what })
  return { owner, name, alone: aloneOf(owner) }
}

/**
 * A month's spending as every reader sees it (live check, 14 Nov: the month's bar and its spend differed after only the
 * spend was rounded): the total in shownCredits, the six bars the same way, and the owner rows apportioned so they add
 * up to the total exactly. One owner's days and whats add up to that owner's row.
 */
function monthShown(month: string) {
  const spent = shownCredits(spentIn(month)), raw = byOwner(month)
  const shares = apportion(raw.map(o => o.credits), spent)
  return {
    spent,
    months: months(6).map(m => ({ ...m, credits: shownCredits(m.credits) })),
    owners: raw.map((o, i) => ({ ...o, credits: shares[i], ai: shownCredits(o.ai) })),
  }
}
function ownerShown(owner: string, month: string) {
  const m = ownerMonth(owner, month), row = monthShown(month).owners.find(o => o.owner === owner)
  const total = row?.credits ?? shownCredits(m.days.reduce((n, d) => n + d.credits, 0))
  const days = apportion(m.days.map(d => d.credits), total), whats = apportion(m.whats.map(w => w.credits), total)
  return { ...m, total, days: m.days.map((d, i) => ({ ...d, credits: days[i] })), whats: m.whats.map((w, i) => ({ ...w, credits: whats[i] })) }
}

/** Usage's log: the query from the screen's filters (who, type, a window). */
function logQuery(q: (k: string) => string | undefined): LogQuery | string {
  const days = Number(q("days")), owner = q("owner"), type = q("type"), before = Number(q("before"))
  if (owner && !OWNER_OK(owner)) return "owner is an id"
  if (type && !["ai", "action", "automation", "added"].includes(type)) return "type is ai, action, automation or added"
  return {
    owner: owner || undefined, type: (type || undefined) as LogQuery["type"], before: before > 0 ? before : undefined,
    from: days > 0 ? new Date(Date.now() - Math.min(days, 400) * 86400_000).toISOString() : undefined,
  }
}
/** A row as the screen and the CSV read it: the figure every reader gets, and where it ran. */
const shownRow = (r: ReturnType<typeof logRows>[number]) => ({
  // exact to the hundredth, not rounded per row: the rows then add up to the balance (pattern 4, found by the slice 2 check)
  id: r.id, at: r.at, owner: r.owner, who: r.name, kind: r.kind, what: r.what, credits: Math.round(r.credits * 100) / 100,
  app: r.app ?? (r.source === "ai" ? (r.kind === "automation" ? "Automation" : "AI") : r.source === "action" ? null : null),
  type: r.source === "ai" || r.source === "action" ? (r.kind === "automation" ? "automation" : r.source) : "added",
})
const csvCell = (v: unknown) => { const s = v === null || v === undefined ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }

const MONTH = /^\d{4}-\d{2}$/
/** An owner as the ledger keeps it: an id, or (rows before P49) a name of up to 120 characters with no control characters. */
const OWNER_OK = (o: string) => o.length >= 1 && o.length <= 120 && !/[\u0000-\u001f/]/.test(o)
/** Whether this person may change Settings (the Owner and Admins). */
const canChange = () => { const p = person(); return !!p && (p.role === "Owner" || p.role === "Admin") }

const api = new Hono()
  // The sidebar meter ("How else am I going to know that I don't have usage left or that it's burning?"): this month's
  // spend, and with a billing feature the credits left against what the period gives.
  .get("/meter", c => {
    ready()
    return c.json({ spent: shownCredits(spentIn()), out: outOfCredits(), ...(billingPlug().meter?.() ?? {}) })
  })
  // Credits spent since an instant (build mode's live counter): ?since=<ISO time>, at most a week back.
  .get("/spent", c => {
    const since = new Date(c.req.query("since") ?? "")
    if (isNaN(since.getTime()) || Date.now() - since.getTime() > 7 * 86400_000) return c.json({ error: "since is an ISO time within the last week" }, 400)
    return c.json({ since: since.toISOString(), credits: spentSince(since.toISOString()) })
  })
  // The Usage section: this month (or ?month=), the last 6 months, and who spent what; a billing feature adds the
  // balance and the plan.
  .get("/usage", c => {
    ready()
    const q = c.req.query("month"), month = q && MONTH.test(q) ? q : monthOf()
    return c.json({
      month, current: monthOf(), ...monthShown(month), out: outOfCredits(), admin: canChange(),
      rate: { creditsPerUsd: CREDITS_PER_USD },
      ...(billingPlug().usage?.() ?? {}),
    })
  })
  // One owner's month (Chief, Care or an agent's id): by day, by what, which models.
  // The owner comes URL-encoded: older ledger rows (before P49) carry an automation's name, spaces and all, as the owner.
  .get("/usage/:owner{[^/]{1,400}}", c => {
    const owner = c.req.param("owner"), q = c.req.query("month"), month = q && MONTH.test(q) ? q : monthOf()
    if (!OWNER_OK(owner)) return c.json({ error: "owner is an id" }, 404)
    return c.json({ month, ...ownerShown(owner, month) })
  })
  // Autonomy: what each owner may do alone (owners not listed ask first on everything), and the kinds in order.
  .get("/autonomy", c => c.json({ kinds: ACT_KINDS.map(k => ({ kind: k, ...ACT_WORDS[k], guarded: GUARDED.includes(k) })), alone: allAlone() }))
  // The person's tap on a switch. A guarded kind (people outside, money, access) is confirmed on the screen first.
  .post("/autonomy/:owner{[A-Za-z0-9_-]{1,64}}", allow("Admin"), async c => {
    const b = await c.req.json<{ kind?: string; alone?: boolean }>().catch(() => ({} as { kind?: string; alone?: boolean }))
    const owner = c.req.param("owner")
    if (!OWNER.test(owner) || !ACT_KINDS.includes(b.kind as ActKind) || typeof b.alone !== "boolean") return c.json({ error: "Say which agent, which kind and on or off." }, 400)
    const fixed = await fixedRuleOf(owner)
    if (fixed) return c.json({ error: fixed }, 400)
    const r = await apply(owner, b.kind as ActKind, b.alone, "you")
    return r ? c.json(r) : c.json({ error: "No such agent." }, 404)
  })
  // The operator empties one workspace in place: { workspace, confirm: "<its name>" }. Its connections, credits,
  // ledger, caps and members stay; everything else goes, after a backup kept 7 days (src/server/account.ts). No screen.
  .post("/admin/clear", async c => {
    if (!clearOperator()) return c.json({ error: "Only an operator can clear a workspace." }, 403)
    const b = await c.req.json<{ workspace?: unknown; confirm?: unknown }>().catch(() => ({} as { workspace?: unknown; confirm?: unknown }))
    const w = typeof b.workspace === "string" ? getWorkspace(b.workspace) : null
    if (!w) return c.json({ error: "No such workspace." }, 404)
    if (w.id === LEGACY) return c.json({ error: "The first workspace is not cleared here: its Owner deletes it, which wipes it." }, 400)
    if (typeof b.confirm !== "string" || b.confirm.trim() !== w.name.trim()) return c.json({ error: `confirm must be the workspace's name, exactly: ${w.name}` }, 400)
    try {
      const done = await clearWorkspace(w)
      console.log(`[settings] ${person()?.id} cleared ${w.id}: ${JSON.stringify(done)}`)
      return c.json({ ok: true, workspace: w.id, name: w.name, ...done })
    } catch (err) {
      if (err instanceof ClearRefused) return c.json({ error: err.message }, err.status)
      console.error("[settings] clear", err)
      return c.json({ error: `The clear stopped part way: ${(err as Error).message}. The backup is in DATA_DIR/cleared.` }, 500)
    }
  })
  // Usage's log: every row, newest first, 50 a page (?before=<id> for the next), filtered; and the same as CSV.
  .get("/log", c => {
    const q = logQuery(k => c.req.query(k))
    if (typeof q === "string") return c.json({ error: q }, 400)
    const rows = logRows({ ...q, limit: 50 }).map(shownRow)
    return c.json({ rows, next: rows.length === 50 ? rows[rows.length - 1].id : null })
  })
  .get("/log.csv", c => {
    const q = logQuery(k => c.req.query(k))
    if (typeof q === "string") return c.json({ error: q }, 400)
    const lines = [["When (UTC)", "Who", "Kind", "What", "App", "Credits"].join(","),
      ...logRows({ ...q, limit: 10_000 }).map(shownRow).map(r => [r.at, r.who, r.kind, r.what, r.app ?? "", r.credits].map(csvCell).join(","))]
    return new Response(lines.join("\n") + "\n", { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="50agents-credits-${new Date().toISOString().slice(0, 10)}.csv"` } })
  })

  // Caps: the limits every agent has, and one agent's own (Owner and Admins change them; a receipt each).
  .get("/limits", c => c.json(defaultLimits()))
  .post("/limits", allow("Admin"), async c => {
    const r = setDefaultLimits(await c.req.json().catch(() => ({})))
    if (typeof r === "string") return c.json({ error: r }, 400)
    ;(await deps()).activity?.receipt({ agent: "You", what: `Set every agent's limits: ${creditWords(r.run)} credits a run, ${creditWords(r.day)} a day` })
    return c.json(r)
  })
  .get("/limits/:owner{agent-[A-Za-z0-9_-]{1,40}}", c => c.json(limitsOf(c.req.param("owner"))))
  .post("/limits/:owner{agent-[A-Za-z0-9_-]{1,40}}", allow("Admin"), async c => {
    const owner = c.req.param("owner"), name = await nameOf(owner)
    if (!name) return c.json({ error: "No such agent." }, 404)
    const b = await c.req.json<{ run?: unknown; day?: unknown; reset?: boolean }>().catch(() => ({} as { run?: unknown; day?: unknown; reset?: boolean }))
    const r = setLimitsOf(owner, b.reset ? null : b)
    if (typeof r === "string") return c.json({ error: r }, 400)
    ;(await deps()).activity?.receipt({ agent: "You", what: b.reset ? `${name} is back on every agent's limits` : `Set ${name}'s limits: ${creditWords(r.run)} credits a run, ${creditWords(r.day)} a day` })
    return c.json(r)
  })

  // Care's rules and the workspace: read, and the person's change (a receipt each).
  .get("/care", c => c.json(careRules()))
  .post("/care", allow("Admin"), async c => {
    const r = setCareRules(await c.req.json().catch(() => ({})))
    if (typeof r === "string") return c.json({ error: r }, 400)
    ;(await deps()).activity?.receipt({ agent: "You", what: `Changed Care's rules: ${[r.rerun ? "tries again" : "does not try again", r.fix ? "fixes instructions" : "does not fix instructions", r.pause === "alone" ? "pauses alone" : "asks before pausing", r.grow ? "suggests changes" : "does not suggest changes"].join(", ")}` })
    return c.json(r)
  })
  .get("/workspace", c => c.json(workspace()))
  .post("/workspace", allow("Admin"), async c => {
    const before = workspace().tz
    const r = setWorkspace(await c.req.json().catch(() => ({})))
    if (typeof r === "string") return c.json({ error: r }, 400)
    if (r.name) renameWorkspace(r.name) // the name the account menu and switcher show
    // agents' next run times are stored for the old zone; Tasks' times are absolute and need nothing
    if (r.tz !== before) await Promise.resolve((await deps()).agents?.rescheduleAll?.()).catch(err => console.error("[settings] rescheduleAll", err))
    ;(await deps()).activity?.receipt({ agent: "You", what: `Changed the workspace: ${r.name || "no name"}, ${r.tz}` })
    return c.json(r)
  })

// Chief's one tool: read the settings, or propose a change, which waits for the person's tap in Needs you.
const hooks = new Hono()
  .post("/settings", async c => {
    const b = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>))
    if (b.action !== "propose") {
      ready()
      const alone = allAlone()
      return c.json({
        ok: true, credits: { spentThisMonth: shownCredits(spentIn()), asOf: new Date().toISOString(),
          note: "Exact as of now, the same figure Settings, Usage and the sidebar show. This answer's own cost is counted when it ends.", ...(billingPlug().credits?.() ?? {}) },
        autonomy: { chief: aloneWords(alone.chief ?? []), agents: Object.fromEntries(Object.entries(alone).filter(([o]) => o !== "chief").map(([o, k]) => [o, aloneWords(k)])), others: "Every other agent asks first on everything." },
        where: "/settings", next: "To change what an agent may do alone, call settings with action propose; the person decides in Needs you.",
      })
    }
    const owner = String(b.agent ?? "chief"), kind = String(b.kind ?? ""), alone = b.alone !== false
    const name = OWNER.test(owner) ? await nameOf(owner) : null
    if (!name) return c.json({ ok: false, error: `No agent ${owner}. Use "chief" or an agent's id from your instructions.` })
    if (!ACT_KINDS.includes(kind as ActKind)) return c.json({ ok: false, error: `kind is one of: ${ACT_KINDS.join(", ")}.` })
    const fixed = await fixedRuleOf(owner)
    if (fixed) return c.json({ ok: false, askedThePerson: false, why: fixed, next: "Tell the person how it works; there is no setting to change for it." })
    const words = ACT_WORDS[kind as ActKind]
    const needs = (await deps()).needs
    if (!needs) return c.json({ ok: false, askedThePerson: false, where: "/settings/autonomy", next: "Needs you is not in this copy; the person can change it on Settings." })
    const id = needs.openNeed({
      feature: "settings", kind: "autonomy", label: "Change a setting", by: CHIEF_BY,
      title: alone ? `Let ${name} ${words.label.toLowerCase()} without asking?` : `Should ${name} ask first again before it ${words.label.toLowerCase()}?`,
      purpose: alone ? `${words.detail}. Everything it does alone shows in Activity.` : "It will wait for your yes each time.",
      facts: GUARDED.includes(kind as ActKind) && alone ? [{ label: "Note", value: "This one asks first by default" }] : undefined,
      choices: alone ? [{ id: "yes", label: "Let it" }, { id: "no", label: "Keep asking" }] : [{ id: "yes", label: "Ask me first" }, { id: "no", label: "Leave it" }],
      payload: { owner, kind, alone }, chat: typeof b.chat === "string" ? b.chat : undefined, link: { label: "Open Settings", path: "/settings/autonomy" },
    })
    return c.json({ ok: true, askedThePerson: true, id, where: "Needs you", say: `Show this widget exactly as written: \`\`\`widget\n{"type": "needs", "props": {"id": "${id}"}}\n\`\`\`\nNothing changes until they tap.` })
  })

export default {
  // counted by position (settings:1 and on): never reorder, only add at the end
  migrations: [...MIGRATIONS, AUTONOMY, MIGRATION_PERIOD, MIGRATION_BILLING, MIGRATION_APP, MIGRATION_REQUESTS, MIGRATION_REF, MIGRATION_EVENTS, MIGRATION_AUTO],
  api, hooks,
  tick: async () => { if (limited()) breakerCheck() }, // D323: a trip clears as the hour passes, even with no automatic work
  tools: () => [tool("settings", "settings", "Reads the workspace's settings (credits spent, what each agent may do alone), or proposes a change to what an agent may do without asking, which waits for the person's tap in Needs you. Never applies a change itself.", {
    action: { type: "string", description: "read (default) or propose" },
    agent: { type: "string", description: "For propose: chief, or the agent's id" },
    kind: { type: "string", description: `For propose: one of ${ACT_KINDS.join(", ")}` },
    alone: { type: "boolean", description: "For propose: true to let it act alone, false to make it ask first again" },
    chat: { type: "string", description: "The id of this chat" },
  })],
  onNeed: async a => {
    if (a.kind === "breaker") return void (a.choice === "carry" && carryOn()) // Dismiss: it stays paused until the hour passes
    if (a.kind !== "autonomy" || a.choice !== "yes") return // "no", "dismissed" and a billing item's "Got it" change nothing
    const p = a.payload as { owner: string; kind: ActKind; alone: boolean }
    if (!(await apply(p.owner, p.kind, p.alone, "you"))) throw new Error("That agent is gone.")
  },
  // D302 (23 Nov): budget 600 characters. Care's rules and each agent's autonomy come from the settings tool (read) when asked.
  prompt: () => {
    const more = billingPlug().prompt?.()
    return `Settings (/settings): credits ($1 buys ${CREDITS_PER_USD.toLocaleString("en-US")}). Call settings (read) for the exact figures, Care's rules or what each agent may do alone. /settings/usage shows who spent what.${more ? ` ${more}` : ""} To stop or start asking for something, call settings with propose and show its card; never change a setting yourself.`
  },
  // changes between messages: Captain's "This message" (Feature.live)
  live: () => {
    ready()
    return billingPlug().live?.() ?? `${creditWords(spentIn())} credits of work this month.`
  },
} satisfies Feature
