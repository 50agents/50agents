// Needs you: the one place for anything that needs the person's yes, from any feature. A feature opens an item
// with openNeed(); it stays open on the Needs you screen, on Home and in its chat until the person taps an answer; that
// tap (never Chief) closes it, calls the owning feature's onNeed, and writes the receipt.
import { randomUUID } from "node:crypto"
import { Hono } from "hono"
import { db } from "@/server/db"
import { tool } from "@/server/tools"
import { features } from "@/server/registry"
import type { Feature, NeedItem, Requester } from "@/server/feature"
import { receipt } from "@/features/activity/server"
import { chatPerson } from "@/features/chief/server"
import { notify } from "@/features/push/server"
import { atLeast, authDb, person } from "@/server/workspace"
import { CHIEF } from "@/lib/product"
import { blocked } from "@/server/ai"
/** Features whose "approve" answer starts paid work, refused at 0 credits. Add a feature here when its approve spends. */
const SPENDS = new Set(["tasks", "automations"])

type Row = {
  id: string; feature: string; kind: string; title: string; detail: string | null; choices: string; fields: string | null; payload: string | null
  chat: string | null; status: "open" | "answered"; choice: string | null; answer: string | null; created_at: string; answered_at: string | null
  for_person: string | null; label: string | null; by_json: string | null; app_name: string | null; app_icon: string | null; purpose: string | null; facts: string | null; source: string | null; recommend: string | null; link: string | null; message: string | null; group_key: string | null; group_title: string | null
}
const CHIEF_BY: Requester = { name: `${CHIEF}`, kind: "chief" }
const now = () => new Date().toISOString()
const get = (id: string) => db.prepare("SELECT * FROM needs_item WHERE id = ?").get(id) as Row | undefined
/** What screens see: never the payload (the feature's own data). */
const view = (r: Row) => ({
  id: r.id, feature: r.feature, kind: r.kind, title: r.title, detail: r.detail, chat: r.chat, status: r.status,
  choices: JSON.parse(r.choices) as NeedItem["choices"], fields: JSON.parse(r.fields || "[]") as NonNullable<NeedItem["fields"]>,
  choice: r.choice, answer: JSON.parse(r.answer || "{}") as Record<string, string>, createdAt: r.created_at, answeredAt: r.answered_at,
  label: r.label, by: (JSON.parse(r.by_json || "null") as Requester | null) ?? CHIEF_BY, app: r.app_name ? { name: r.app_name, icon: r.app_icon } : null,
  purpose: r.purpose, facts: JSON.parse(r.facts || "[]") as NonNullable<NeedItem["facts"]>, source: r.source, recommend: r.recommend, link: JSON.parse(r.link || "null") as NeedItem["link"] | null,
  message: JSON.parse(r.message || "null") as NeedItem["message"] | null, group: r.group_key ? { key: r.group_key, title: r.group_title ?? "" } : null,
  for: forOf(r.for_person),
})
/** Who an item is for, as the screen shows it; null is the Owners and Admins. */
function forOf(id: string | null) {
  if (!id) return null
  const p = authDb.prepare("SELECT name FROM person WHERE id = ?").get(id) as { name: string } | undefined
  return { id, name: p?.name ?? "Someone", you: id === person()?.id }
}
/** Which items this person sees (auth): Owners and Admins every one with ?all, else theirs plus the workspace's;
 *  a Member only theirs. No person (local run, the timer) sees all. */
function scope(all: boolean): { where: string; args: (string | null)[] } {
  const p = person()
  if (!p || (all && atLeast("Admin"))) return { where: "1 = 1", args: [] }
  return atLeast("Admin") ? { where: "(for_person = ? OR for_person IS NULL)", args: [p.id] } : { where: "for_person = ?", args: [p.id] }
}
/** Whether this person may answer the item: theirs, or any for an Owner or Admin. */
const mayAnswer = (r: Row) => { const p = person(); return !p || r.for_person === p.id || atLeast("Admin") }

/** Opens a Needs you item and returns its id. Server only; any feature calls it. Throws on an item that cannot be shown. */
/** A link the card shows: only a path inside the app ("/agents/abc"), never another site, a scheme or "//". */
const linkOf = (l: NeedItem["link"]) => l?.label?.trim() && typeof l.path === "string" && /^\/(?!\/)[A-Za-z0-9_\-/?=&.%]{0,199}$/.test(l.path) ? JSON.stringify({ label: l.label.trim().slice(0, 40), path: l.path }) : null

/** A send's message as kept: plain strings; to and subject cut short, the text whole; null without text. */
function messageText(m: NeedItem["message"]): string | null {
  if (!m || typeof m.text !== "string" || !m.text.trim()) return null
  const cut = (v: unknown, n: number) => typeof v === "string" && v.trim() ? v.trim().slice(0, n) : undefined
  // the whole text (up to 50,000, about a long email): the card shows all of it, never a cut copy of what goes
  return JSON.stringify({ to: cut(m.to, 300), subject: cut(m.subject, 200), text: m.text.trim().slice(0, 50_000) })
}

export function openNeed(item: NeedItem): string {
  if (!item.title?.trim() || !item.choices?.length || item.choices.some(c => !c.id || !c.label)) throw new Error("A Needs you item needs a title and at least one choice.")
  const id = `need-${randomUUID()}`, cut = (v: string | undefined, n: number) => (v?.trim() ? v.trim().slice(0, n) : null)
  const icon = item.app?.icon && /^https:\/\//.test(item.app.icon) ? item.app.icon : null
  const facts = (item.facts ?? []).filter(f => f.label?.trim() && f.value?.trim()).slice(0, 6).map(f => ({ label: f.label.trim().slice(0, 40), value: f.value.trim().slice(0, 300) }))
  const chat = typeof item.chat === "string" && /^chief-[A-Za-z0-9_-]{8,100}$/.test(item.chat) ? item.chat : null
  const forPerson = item.for ?? person()?.id ?? (chat ? chatPerson(chat) : null)
  const group = item.group && typeof item.group.key === "string" && /^[A-Za-z0-9_:-]{1,100}$/.test(item.group.key) ? { key: item.group.key, title: String(item.group.title ?? "").trim().slice(0, 120) } : null
  db.prepare(`INSERT INTO needs_item (id, feature, kind, title, detail, choices, fields, payload, chat, status, created_at, label, by_json, app_name, app_icon, purpose, facts, source, recommend, link, for_person, message, group_key, group_title)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    id, item.feature, item.kind, item.title.slice(0, 200), item.detail?.slice(0, 1000) ?? null, JSON.stringify(item.choices.slice(0, 6).map(c => ({ id: c.id, label: c.label, ...(c.connect && /^[A-Za-z0-9_-]{1,80}$/.test(c.connect) ? { connect: c.connect } : {}) }))),
    item.fields?.length ? JSON.stringify(item.fields) : null, item.payload === undefined ? null : JSON.stringify(item.payload),
    typeof item.chat === "string" && /^chief-[A-Za-z0-9_-]{8,100}$/.test(item.chat) ? item.chat : null, now(),
    cut(item.label, 60), item.by ? JSON.stringify({ ...item.by, name: item.by.name.slice(0, 60), crew: item.by.crew?.slice(0, 3) }) : null,
    cut(item.app?.name, 60), icon, cut(item.purpose, 300), facts.length ? JSON.stringify(facts) : null, cut(item.source, 120), cut(item.recommend, 200), linkOf(item.link), forPerson === "local" || forPerson === "smoke" ? null : forPerson,
    messageText(item.message), group?.key ?? null, group?.title ?? null)
  // the phone app hears about it (push/server.ts): the person it is for, or the Owners and Admins; a tap opens Needs you
  notify(forPerson === "local" || forPerson === "smoke" ? null : forPerson, { title: item.title.slice(0, 200), body: item.purpose ?? item.detail, path: "/needs" })
  return id
}

/** Someone left or was removed (auth): their open items go to the workspace's Owners and Admins. Returns how many. */
export const handOver = (personId: string) => db.prepare("UPDATE needs_item SET for_person = NULL WHERE for_person = ? AND status = 'open'").run(personId).changes

/** Opens an answered item again, same id (Tasks' Undo), so a card in a chat keeps following it. */
export const reopenNeed = (id: string) => db.prepare("UPDATE needs_item SET status = 'open', choice = NULL, answer = NULL, answered_at = NULL WHERE id = ?").run(id).changes === 1

/**
 * The owning feature closes its own open item when the problem went away (Care: the connection works again). No answer,
 * no onNeed; a quiet receipt (in the history, not the feed); it clears from Needs you, Home and its chat. False if not open.
 */
export function closeNeed(id: string, note?: string): boolean {
  const r = get(id)
  if (!r || db.prepare("UPDATE needs_item SET status = 'answered', choice = 'closed', answer = ?, answered_at = ? WHERE id = ? AND status = 'open'").run(JSON.stringify(note?.trim() ? { _note: note.trim().slice(0, 300) } : {}), now(), id).changes !== 1) return false
  receipt({ agent: r.by_json ? (JSON.parse(r.by_json) as Requester).name : `${CHIEF}`, what: `Closed "${r.title}"${note?.trim() ? `: ${note.trim().slice(0, 300)}` : ""}`, app: r.app_name ?? undefined, icon: r.app_icon ?? undefined, quiet: true })
  return true
}

/** A feature's own open items, oldest first, with the payload it stored (server only; for the feature that opened them). */
/** Who asked an item (its `by`), open or answered; null for no such item. Read only (Agents' review feedback checks the item
 *  was its own, D313). */
export const askerOf = (id: string): Requester | null => { const r = get(id); if (!r?.by_json) return null; try { return JSON.parse(r.by_json) as Requester } catch { return null } }
export const openNeedsOf = (feature: string) =>
  (db.prepare("SELECT id, kind, title, payload, created_at FROM needs_item WHERE feature = ? AND status = 'open' ORDER BY created_at").all(feature) as { id: string; kind: string; title: string; payload: string | null; created_at: string }[])
    .map(r => ({ id: r.id, kind: r.kind, title: r.title, payload: JSON.parse(r.payload || "null") as unknown, createdAt: r.created_at }))

/**
 * What waited on the person in a window (the recap): items asked then, how many they answered (Dismiss counts, an item
 * its feature closed does not), how many still wait, and the average minutes to answer.
 */
export function needsBetween(sinceIso: string, untilIso: string) {
  const rows = db.prepare("SELECT status, choice, created_at, answered_at FROM needs_item WHERE created_at >= ? AND created_at < ?").all(sinceIso, untilIso) as { status: string; choice: string | null; created_at: string; answered_at: string | null }[]
  const answered = rows.filter(r => r.status === "answered" && r.choice !== "closed" && r.answered_at)
  const mins = answered.map(r => (+new Date(r.answered_at!) - +new Date(r.created_at)) / 6e4)
  return { asked: rows.length, answered: answered.length, waiting: rows.filter(r => r.status === "open").length, avgMinutes: mins.length ? Math.round(mins.reduce((a, b) => a + b, 0) / mins.length) : null }
}

const openCount = () => { const s = scope(false); return (db.prepare(`SELECT COUNT(*) n FROM needs_item WHERE status = 'open' AND ${s.where}`).get(...s.args) as { n: number }).n }

const api = new Hono()
  // Open items, oldest first, plus any answered in the last 15 seconds (so an Undo, or the answer itself, stays in sight a moment).
  // ?all=1: everyone's (Owners and Admins); otherwise the person's own and, for Owners and Admins, the workspace's.
  // ?limit=N&after=<next> (the phone app's paging) answers { rows, next, open } instead: N items after that one, the
  // cursor for the page after, and how many are open in all (the screen's "N waiting").
  .get("/", c => {
    const s = scope(c.req.query("all") === "1"), since = new Date(Date.now() - 15_000).toISOString()
    const limit = Number(c.req.query("limit"))
    if (!limit) return c.json((db.prepare(`SELECT * FROM needs_item WHERE (status = 'open' OR answered_at > ?) AND ${s.where} ORDER BY created_at`).all(since, ...s.args) as Row[]).map(view))
    const n = Math.min(100, Math.max(1, Math.floor(limit))), after = c.req.query("after")?.split("|")
    const from = after?.length === 2 ? { sql: " AND (created_at > ? OR (created_at = ? AND id > ?))", args: [after[0], after[0], after[1]] } : { sql: "", args: [] }
    const rows = db.prepare(`SELECT * FROM needs_item WHERE (status = 'open' OR answered_at > ?) AND ${s.where}${from.sql} ORDER BY created_at, id LIMIT ?`).all(since, ...s.args, ...from.args, n) as Row[]
    const open = (db.prepare(`SELECT COUNT(*) n FROM needs_item WHERE status = 'open' AND ${s.where}`).get(...s.args) as { n: number }).n
    return c.json({ rows: rows.map(view), next: rows.length === n ? `${rows[n - 1].created_at}|${rows[n - 1].id}` : null, open })
  })
  .get("/count", c => c.json({ n: openCount() }))
  .get("/:id{need-[0-9a-f-]+}", c => { const r = get(c.req.param("id")); return r ? c.json(view(r)) : c.json({ error: "Not found" }, 404) })
  // The person's answer: the only way an item closes. Closed first (so two taps never act twice), then the owning
  // feature acts; if it fails, the item opens again and nothing is written.
  .post("/:id{need-[0-9a-f-]+}/answer", async c => {
    const r = get(c.req.param("id"))
    const b = await c.req.json<{ choice?: string; fields?: Record<string, unknown>; note?: string }>().catch(() => ({} as { choice?: string; fields?: Record<string, unknown>; note?: string }))
    if (!r || r.status !== "open") return c.json({ error: "This was already answered." }, 409)
    if (!mayAnswer(r)) return c.json({ error: "This one is for someone else." }, 403)
    const choices = JSON.parse(r.choices) as NeedItem["choices"], picked = choices.find(x => x.id === b.choice)
    if (!picked) return c.json({ error: "Pick one of the answers." }, 400)
    // out of credits: approving work that spends (a task, an automation's send) is refused with the reason
    // and the item stays open; Decline and Dismiss still work
    if (SPENDS.has(r.feature) && picked.id === "approve" && blocked()) return c.json({ error: "Out of credits. Add credits in Settings, then approve." }, 402)
    const editable = JSON.parse(r.fields || "[]") as NonNullable<NeedItem["fields"]>
    const fields: Record<string, string> = {}
    for (const f of editable) fields[f.key] = typeof b.fields?.[f.key] === "string" ? String(b.fields[f.key]).slice(0, 50_000) : f.value
    const changed = editable.some(f => fields[f.key] !== f.value)
    if (db.prepare("UPDATE needs_item SET status = 'answered', choice = ?, answer = ?, answered_at = ? WHERE id = ? AND status = 'open'").run(picked.id, JSON.stringify(fields), now(), r.id).changes !== 1)
      return c.json({ error: "This was already answered." }, 409)
    const owner = features.find(f => f.id === r.feature) as (Feature & { id: string }) | undefined
    try { await owner?.onNeed?.({ id: r.id, kind: r.kind, choice: picked.id, fields, payload: JSON.parse(r.payload || "null") }) }
    catch (err) {
      reopenNeed(r.id)
      console.error(`[needs] ${r.feature} could not act on its answer`, (err as Error).message)
      return c.json({ error: "That did not go through. Try again." }, 500)
    }
    const note = typeof b.note === "string" && b.note.trim() ? `. ${b.note.trim().slice(0, 500)}` : ""
    receipt({ agent: "You", what: `Answered "${r.title}": ${picked.label}${changed ? ", with changes" : ""}${note}`, app: r.app_name ?? undefined, icon: r.app_icon ?? undefined, chat: r.chat })
    return c.json(view(get(r.id)!))
  })

// Dismiss: closes an item with no action (a question that went stale). The owner hears the choice "dismissed" and must
// do nothing with it; the receipt says so.
api.post("/:id{need-[0-9a-f-]+}/dismiss", async c => {
  const r = get(c.req.param("id"))
  if (r && !mayAnswer(r)) return c.json({ error: "This one is for someone else." }, 403)
  if (!r || db.prepare("UPDATE needs_item SET status = 'answered', choice = 'dismissed', answer = '{}', answered_at = ? WHERE id = ? AND status = 'open'").run(now(), r.id).changes !== 1)
    return c.json({ error: "This was already answered." }, 409)
  const owner = features.find(f => f.id === r.feature) as (Feature & { id: string }) | undefined
  try { await owner?.onNeed?.({ id: r.id, kind: r.kind, choice: "dismissed", fields: {}, payload: JSON.parse(r.payload || "null") }) }
  catch (err) { console.error(`[needs] ${r.feature} failed on a dismissed item`, (err as Error).message) }
  receipt({ agent: "You", what: `Dismissed "${r.title}"`, app: r.app_name ?? undefined, icon: r.app_icon ?? undefined, chat: r.chat })
  return c.json(view(get(r.id)!))
})

api.onError((err, c) => { console.error("[needs]", err.message); return c.json({ error: "Something went wrong. Try again." }, 500) })

/** "A | B | C" or a JSON list, as the AI writes it: 2 to 4 answers. */
const splitChoices = (v: unknown) => (Array.isArray(v) ? v.map(String) : String(v ?? "").split("|")).map(x => x.trim()).filter(Boolean).slice(0, 4)
/** "Label: value" lines, or a JSON list of { label, value }. */
function splitFacts(v: unknown): { label: string; value: string }[] {
  if (Array.isArray(v)) return v.filter(f => f && typeof f === "object").map(f => ({ label: String((f as Record<string, unknown>).label ?? ""), value: String((f as Record<string, unknown>).value ?? "") }))
  return String(v ?? "").split("\n").map(l => l.match(/^\s*([^:]{1,40}):\s*(.+)$/)).filter(Boolean).map(m => ({ label: m![1].trim(), value: m![2].trim() }))
}

/** The Needs you items of one chat, oldest first, with how each was answered (D218: Captain sees its own cards). */
export function needsOfChat(chat: string, limit = 20) {
  const rows = db.prepare("SELECT id, feature, title, choices, status, choice, answered_at FROM needs_item WHERE chat = ? ORDER BY created_at DESC LIMIT ?").all(chat, limit) as { id: string; feature: string; title: string; choices: string; status: string; choice: string | null; answered_at: string | null }[]
  return rows.reverse().map(r => ({ id: r.id, feature: r.feature, title: r.title, status: r.status === "open" ? "waiting" : r.choice === "dismissed" ? "dismissed" : r.choice === "closed" ? "closed" : "answered",
    answer: r.choice ? (JSON.parse(r.choices) as { id: string; label: string }[]).find(c => c.id === r.choice)?.label ?? r.choice : null }))
}

const hooks = new Hono()
  // ask_person: the Needs you template, for Chief (and later every manager agent): any decision that is not an app action.
  .post("/ask_person", async c => {
    const b = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>))
    const choices = splitChoices(b.choices)
    if (!String(b.title ?? "").trim()) return c.json({ error: "Say what you are asking in title." })
    if (choices.length < 2) return c.json({ error: "Give 2 to 4 answers in choices, separated by |." })
    const id = openNeed({
      feature: "needs", kind: "question", title: String(b.title), detail: typeof b.detail === "string" ? b.detail : undefined,
      choices: choices.map((label, i) => ({ id: `c${i + 1}`, label: label.slice(0, 40) })), chat: c.req.header("x-50agents-chat") || undefined, // P78: only the header (the chat Captain's call came from, set by our server), never the model's
      label: typeof b.kind === "string" ? b.kind : undefined, purpose: typeof b.purpose === "string" ? b.purpose : undefined, facts: splitFacts(b.facts), by: CHIEF_BY,
      recommend: typeof b.recommend === "string" ? b.recommend : undefined,
    })
    return c.json({ status: "waiting", id, say: `Show this widget exactly as written, and nothing else for the question: \`\`\`widget\n{"type": "needs", "props": {"id": "${id}"}}\n\`\`\`\nIt stays open on Needs you and Home until they answer; do not act on it before then.` })
  })

const prompt = () => {
  const open = (db.prepare("SELECT title FROM needs_item WHERE status = 'open' ORDER BY created_at LIMIT 5").all() as { title: string }[]).map(r => `"${r.title.slice(0, 80)}"`)
  const answered = (db.prepare("SELECT title, choices, choice, chat FROM needs_item WHERE feature = 'needs' AND status = 'answered' AND answered_at > ? ORDER BY answered_at DESC LIMIT 5").all(new Date(Date.now() - 6 * 36e5).toISOString()) as { title: string; choices: string; choice: string; chat: string | null }[])
    .map(r => `"${r.title}": ${(JSON.parse(r.choices) as { id: string; label: string }[]).find(x => x.id === r.choice)?.label ?? r.choice}${r.chat ? ` (asked in chat ${r.chat})` : ""}`)
  // D302 ("we need efficient prompts"): how to fill a card is in ask_person's description
  return `Needs you (/needs, also on Home): anything that needs the person's yes or decision; only their tap answers it, never you.
- A decision that is not an app action: ask_person, then show its widget. Never a confirm widget in the chat. App actions ask through run_action.${open.length ? `\n- Waiting now (${openCount()}): ${open.join(", ")}.` : ""}${answered.length ? `\n- Answered lately: ${answered.join("; ")}.` : ""}`
}

export default {
  migrations: [`CREATE TABLE needs_item (
    id TEXT PRIMARY KEY, feature TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, detail TEXT, choices TEXT NOT NULL, fields TEXT,
    payload TEXT, chat TEXT, status TEXT NOT NULL, choice TEXT, answer TEXT, created_at TEXT NOT NULL, answered_at TEXT);
    CREATE INDEX needs_item_open ON needs_item (status, created_at);`,
  // 2: what makes a card understood at a glance: the kind, who raised it, the app, what for, key facts, where from.
  `ALTER TABLE needs_item ADD COLUMN label TEXT;
    ALTER TABLE needs_item ADD COLUMN by_json TEXT;
    ALTER TABLE needs_item ADD COLUMN app_name TEXT;
    ALTER TABLE needs_item ADD COLUMN app_icon TEXT;
    ALTER TABLE needs_item ADD COLUMN purpose TEXT;
    ALTER TABLE needs_item ADD COLUMN facts TEXT;
    ALTER TABLE needs_item ADD COLUMN source TEXT;`,
  // 3: the asker's recommendation, one line.
  `ALTER TABLE needs_item ADD COLUMN recommend TEXT;`,
  // 4: a link to where the work waits (a browser agent's screen).
  `ALTER TABLE needs_item ADD COLUMN link TEXT;`,
  // 5: the person it is for (auth); none is the workspace's Owners and Admins.
  `ALTER TABLE needs_item ADD COLUMN for_person TEXT;`,
  // stage 8 (22 Nov): a send as its message, and the group (one card per run)
  `ALTER TABLE needs_item ADD COLUMN message TEXT;
    ALTER TABLE needs_item ADD COLUMN group_key TEXT;
    ALTER TABLE needs_item ADD COLUMN group_title TEXT;`],
  api, hooks, prompt,
  tools: () => [tool("needs", "ask_person", "Asks the person to decide something that is not an app action (pick an option, confirm a price, a policy, a plan's detail) as a card on Needs you and Home that stays open until they answer. Fill it to read at a glance: kind, title, purpose, facts, recommend, 2 to 4 short answers. Returns a widget to show. Answers in the chat come as their message; answers on Needs you are in your instructions.", {
    kind: { type: "string", description: "What sort of request, two or three words: Confirm a price, Pick a time" },
    title: { type: "string", description: "The question in plain words" },
    purpose: { type: "string", description: "What their answer will be used for, one line" },
    facts: { type: "string", description: "The key facts, one per line as Label: value" },
    detail: { type: "string", description: "Anything else they need, short" },
    recommend: { type: "string", description: "Which answer you would pick and why, one line" },
    choices: { type: "string", description: "2 to 4 short answers separated by |" },
    chat: { type: "string", description: "This chat's id, when your instructions give it" },
  }, ["title", "choices"])],
} satisfies Feature
