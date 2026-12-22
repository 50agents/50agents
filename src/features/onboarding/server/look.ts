import { ws } from "@/server/workspace"
// The welcome chat's server side (the team's v3, 12 Nov): what the person told Chief, the channel to reach them, the quick
// look at their connected apps (bounded, real viaSocket reads only) and what Chief found. Server only.
import { db } from "@/server/db"
import { viasocket, workspace } from "@/server/viasocket"
import { askAI, blocked } from "@/server/ai"
import type { Requester } from "@/server/feature"
import { attachmentsFor } from "@/server/files"
import { MODEL, SERVICE } from "@/features/chief/prompt"
import { CHIEF } from "@/lib/product"
import { jobsFromWords, type Job, type Named } from "../named"

export const WELCOME_MIGRATION = `CREATE TABLE onboarding_welcome (id INTEGER PRIMARY KEY CHECK (id = 1), told TEXT, files TEXT, channel TEXT,
  slack TEXT, look TEXT, found TEXT, done_at TEXT, updated_at TEXT NOT NULL)`
/** P42: what the person named (jobs and apps), kept with their answer so the welcome starts from it. */
export const NAMED_MIGRATION = "ALTER TABLE onboarding_welcome ADD COLUMN named TEXT"

type Conn = { slug: string; name: string; status: string }
type Deps = { connected: () => Promise<Conn[]>; scriptFor: (slug: string) => string | null; ownAccounts: () => string[] }
export type Source = { key: string; label: string; state: "reading" | "done" | "skipped" | "failed"; note?: string }
export type Finding = Job | { kind: "app"; title: string; does: string; evidence: string; setup: string }
export type Found = { about: string; findings: Finding[] }
type Row = { told: string | null; files: string | null; channel: string | null; slack: string | null; look: string | null; found: string | null; named: string | null; done_at: string | null }

export const row = (): Row => (db.prepare("SELECT * FROM onboarding_welcome WHERE id = 1").get() as Row | undefined)
  ?? { told: null, files: null, channel: null, slack: null, look: null, found: null, named: null, done_at: null }
function save(patch: Partial<Row>) {
  const r = { ...row(), ...patch }
  db.prepare(`INSERT INTO onboarding_welcome (id, told, files, channel, slack, look, found, named, done_at, updated_at) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET told = excluded.told, files = excluded.files, channel = excluded.channel, slack = excluded.slack, look = excluded.look,
    found = excluded.found, named = excluded.named, done_at = excluded.done_at, updated_at = excluded.updated_at`)
    .run(r.told, r.files, r.channel, r.slack, r.look, r.found, r.named, r.done_at, new Date().toISOString())
}
const parse = <T,>(s: string | null, d: T): T => { try { return s ? JSON.parse(s) : d } catch { return d } }

export const tell = (text: string, files: string[], named?: Named | null) => save({ told: text.slice(0, 20_000) || null, files: files.length ? JSON.stringify(files.slice(0, 10)) : null, named: named ? JSON.stringify(named) : null })
/** For tests: a stand-in for askAI. */
let ask: typeof askAI = askAI
export const askForTest = (fn?: typeof askAI) => { ask = fn ?? askAI }
const KINDS = ["normal", "browser", "automation"] as const
const JOB = { type: "object", additionalProperties: false, required: ["kind", "title", "does", "said", "setup"], properties: {
  kind: { type: "string", enum: KINDS, description: "normal: an AI agent that reads, decides and drafts in their apps; browser: a browser agent for websites with no app; automation: the same steps every time" },
  title: { type: "string", description: "The job in 3 to 6 plain words, in their words" },
  does: { type: "string", description: "One short line: what it takes over, and that every send or change asks them first" },
  said: { type: "string", description: "Their own words for this job, under 12 words, copied from what they wrote" },
  setup: { type: "string", description: `The request to give ${CHIEF} to set this up, as the person would say it, naming the apps they named` } } }
const jobFrom = (j: { kind: string; title: string; does: string; said: string; setup: string }): Job => ({
  kind: (KINDS as readonly string[]).includes(j.kind) ? j.kind as Job["kind"] : "normal", title: j.title.trim(), does: j.does.trim(), evidence: `You said: ${j.said.trim()}`, setup: j.setup.trim() })

/** A plain no, or too little to be about their work (pure, tested in look.test.ts). */
export const saysNo = (text: string) => /^\s*(no+|nope|nah|skip|pass|not now|later|none|nothing|n\/a|idk|i don'?t know|-+|\.+)\s*[.!]*\s*$/i.test(text) || text.replace(/[^a-z]/gi, "").length < 4
/** Chief's reply to the first answer, and whether it is worth keeping: a real answer is said back in a line; a no, gibberish
 *  or something not fit for work is let go kindly and kept nowhere. No canned line: when the AI fails, Chief says nothing and moves on (real answers only). */
export async function readTold(text: string, files: number): Promise<{ keep: boolean; reply: string; blocked?: string; named?: Named }> {
  if (files && !text.trim()) return { keep: true, reply: "" }
  if (saysNo(text)) return { keep: false, reply: "No problem, we can skip that." }
  // What they named is kept even when the AI cannot read it (0 credits, slow, failed): their own clauses, so a named job is never lost (P42)
  const byHand: Named = { jobs: jobsFromWords(text), apps: [] }
  const why = blocked(); if (why) return { keep: true, reply: "", blocked: why, named: byHand } // kept; no AI at 0 credits
  const SCHEMA = { type: "object", additionalProperties: false, required: ["kind", "reply", "jobs", "apps"], properties: {
    kind: { type: "string", enum: ["work", "unclear", "unfit"], description: "work: says something about their business or work; unclear: nothing usable; unfit: rude, hateful, sexual or otherwise not fit for a work tool" },
    reply: { type: "string", description: "For work only: what they do, said back in under 12 plain words, ending with \", got it.\" No em dashes. Empty otherwise." },
    jobs: { type: "array", maxItems: 3, items: JOB, description: "The jobs they said they do by hand or chase, each one they named, in the order they said them. Only what they said, never an idea of yours. Empty when they named none." },
    apps: { type: "array", maxItems: 8, items: { type: "string" }, description: "The apps and services they said they work in, by product name (Shopify, WhatsApp, Instagram, Google Sheets: a \"Google Sheet\" is Google Sheets). Empty when none." } } }
  try {
    const out = await Promise.race([
      ask({ threadId: `onboarding-told-${Date.now()}`, message: `A new person, asked about their work, answered:\n${text.slice(0, 4000)}`, service: SERVICE, model: MODEL,
        responseType: "json_schema", jsonSchema: { name: "onboarding_told", schema: SCHEMA, strict: true } }, { by: { name: CHIEF, kind: "chief" }, what: "Getting to know you", limit: 25_000, retry: false }),
      new Promise<never>((_, no) => { setTimeout(() => no(new Error("slow")), 25_000).unref() }),
    ])
    const r = JSON.parse(out) as { kind: string; reply: string; jobs?: Parameters<typeof jobFrom>[0][]; apps?: string[] }
    if (r.kind === "unfit") return { keep: false, reply: "Let's keep it to your work. You can tell me more any time." }
    if (r.kind === "unclear") return { keep: false, reply: "No worries. You can tell me more any time." }
    return { keep: true, reply: r.reply?.trim() || "", named: { jobs: (r.jobs ?? []).filter(j => j?.title && j.setup).slice(0, 3).map(jobFrom), apps: [...new Set((r.apps ?? []).map(a => String(a).trim()).filter(Boolean))].slice(0, 8) } }
  } catch { return { keep: true, reply: "", named: byHand } }
}
export const finishWelcome = () => save({ done_at: new Date().toISOString() })

/** Action keys and versions read from listActions on 12 Nov (gmail, slack); looked up again at run time so a new version is used. */
async function action(app: string, key: string) {
  const l = await workspace().listActions(app, { type: "action" })
  const a = l.actions.find(x => x.key === key)
  if (!a?.version) throw new Error(`${app} has no ${key}`)
  return a.version
}
// Settings (credits, D198/D214), found by path like Tasks does: without it nothing is charged.
type SettingsMod = { actKindOf?: (key: string) => string; charge?: (c: { by: Requester; what: string; action: "read" | "change" }) => number }
let settings: Promise<SettingsMod | null> | undefined
const settingsOf = () => (settings ??= (async () => { try { const path = "../../settings/server"; return (await import(/* @vite-ignore */ path)) as SettingsMod } catch { return null } })())
type Exec = (sid: string, app: string, key: string, input: Record<string, unknown>) => Promise<unknown>
const live: Exec = async (sid, app, key, input) => viasocket().runAction(sid, key, input, { version: await action(app, key) })
/** For tests: a stand-in for Settings and for viaSocket's runAction. */
export const lookForTest = (o: { settings?: SettingsMod | null; exec?: Exec }) => { if (o.settings !== undefined) settings = Promise.resolve(o.settings); if (o.exec) exec = o.exec }
let exec: Exec = live
/** One app action for the welcome: refused with the reason at 0 credits, charged to Settings' ledger as a read or a change once it ran. */
export async function run(d: Deps, app: string, key: string, input: Record<string, unknown>) {
  const why = blocked(); if (why) throw new Error(why)
  const sid = d.scriptFor(app); if (!sid) throw new Error(`${app} is not connected`)
  const res = await exec(sid, app, key, input)
  const st = await settingsOf()
  if (st?.charge) try { st.charge({ by: { name: CHIEF, kind: "chief" }, what: key.replace(/_/g, " "), action: st.actKindOf?.(key) === "read" ? "read" : "change" }) }
  catch (err) { console.error("[onboarding] charge failed", (err as Error).message) }
  return res
}
/** The emails in an action's answer, whatever its shape: every object with a subject, as one short line each (40 at most). */
export function emailsIn(res: unknown): string[] {
  const out: string[] = []
  const pick = (o: Record<string, unknown>, ...ks: string[]) => { for (const k of Object.keys(o)) if (ks.includes(k.toLowerCase()) && o[k]) return String(o[k]); return "" }
  const walk = (v: unknown, depth: number) => {
    if (out.length >= 40 || depth > 6 || !v || typeof v !== "object") return
    if (Array.isArray(v)) { v.forEach(x => walk(x, depth + 1)); return }
    const o = v as Record<string, unknown>, subject = pick(o, "subject", "title")
    if (subject && (pick(o, "from", "sender", "snippet", "body", "date"))) {
      const line = [pick(o, "from", "sender"), subject, pick(o, "snippet", "preview", "summary", "body").replace(/\s+/g, " ").slice(0, 160)].filter(Boolean).join(" | ")
      out.push(line.slice(0, 300)); return
    }
    for (const x of Object.values(o)) walk(x, depth + 1)
  }
  walk(typeof res === "string" ? (() => { try { return JSON.parse(res) } catch { return null } })() : res, 0)
  return out
}
const cut = (v: unknown, n: number) => { const s = typeof v === "string" ? v : JSON.stringify(v); return s.length > n ? s.slice(0, n) + "…" : s }
const within = <T,>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error("took too long")), ms))])

/** Slack can be huge: the person's channels (public and private), for them to pick up to 5. */
export async function slackChannels(d: Deps) {
  const pick = (r: unknown): { id: string; name: string; members: number }[] => {
    const list = (Array.isArray(r) ? r : ((r as { channels?: unknown[] })?.channels ?? (r as { data?: unknown[] })?.data ?? [])) as Record<string, unknown>[]
    return list.filter(c => c && c.id && c.name).map(c => ({ id: String(c.id), name: String(c.name), members: Number(c.num_members ?? 0) }))
  }
  const [pub, priv] = await Promise.all([
    run(d, "slack", "List_all_Public_Channels", { exclude_archived_value: true, limit: 200 }).then(pick).catch(() => []),
    run(d, "slack", "List_all_Private_Channels", {}).then(pick).catch(() => []),
  ])
  const seen = new Set<string>()
  return [...priv, ...pub].filter(c => !seen.has(c.id) && seen.add(c.id)).sort((a, b) => b.members - a.members).slice(0, 30)
}
export const setSlack = (channels: { id: string; name: string }[]) => save({ slack: JSON.stringify(channels.slice(0, 5)) })

/** The channel Chief reaches the person on. "50agents" always works; email sends one hello to their own address. */
export async function setChannel(d: Deps, channel: "50agents" | "email" | "slack") {
  save({ channel })
  if (channel !== "email") return { ok: true, hello: false }
  const to = d.ownAccounts().find(a => a.includes("@"))
  if (!to || !d.scriptFor("gmail")) return { ok: true, hello: false }
  await run(d, "gmail", "Send_Email", { to, subject: `Hello from ${CHIEF}`, messageBody: `This is where I'll tell you when something needs you. Everything is also in 50agents.` })
  return { ok: true, hello: true, to }
}

// Per workspace: one business's look never blocks or answers for another's.
const lookingBy = new Map<string, Promise<void>>()
/** The quick look: at most about 15 s; each source bounded. Then one AI pass that must cite what it saw. */
export function startLook(d: Deps) {
  const key = ws().id, going = lookingBy.get(key)
  if (going) return going
  const p = (async () => {
    save({ look: null, found: null }) // a new look never shows the last one's result
    const r = row(), conns = (await d.connected()).filter(c => c.status === "works")
    const told = r.told, files = parse<string[]>(r.files, []), slack = parse<{ id: string; name: string }[]>(r.slack, [])
    const sources: Source[] = [
      ...(told || files.length ? [{ key: "told", label: "What you told me", state: "done" as const }] : []),
      ...conns.map(c => ({ key: c.slug, label: c.slug === "gmail" ? "Gmail, the last 2 weeks" : c.slug === "slack" ? (slack.length ? `Slack: ${slack.map(x => "#" + x.name).join(", ")}` : "Slack: no channels picked") : `${c.name}: I'll use it when you ask`,
        state: (c.slug === "gmail" || (c.slug === "slack" && slack.length) ? "reading" : "skipped") as Source["state"] })),
    ]
    const put = () => save({ look: JSON.stringify(sources) })
    const why = blocked() // 0 credits: nothing is read or thought about; the welcome says why
    if (why) { for (const s of sources) if (s.state === "reading") { s.state = "skipped"; s.note = why }; put(); save({ found: JSON.stringify({ about: "", findings: [] }) }); return }
    put()
    const seen: string[] = []
    await Promise.all(sources.filter(s => s.state === "reading").map(async s => {
      try {
        if (s.key === "gmail") {
          // Gmail search words (an English query answers "No emails found", Tasks' notes); the plain list if search gives nothing
          let mails = emailsIn(await within(run(d, "gmail", "Search_Email_Messages", { search_mode: "ai", ai_query: "newer_than:14d -category:promotions -category:social" }), 15_000).catch(() => null))
          if (!mails.length) mails = emailsIn(await within(run(d, "gmail", "List_all_Mails", { max: 40 }), 12_000).catch(() => null))
          s.label = mails.length ? `Gmail: read ${mails.length} recent emails` : "Gmail: nothing recent to read"
          if (mails.length) seen.push(`Gmail, ${mails.length} recent emails (from, subject, snippet):\n${mails.join("\n")}`)
        } else if (s.key === "slack") {
          for (const ch of slack) {
            const res = await within(run(d, "slack", "Get_Messages_from_Slack", { channel_id: ch.id }), 12_000)
            seen.push(`Slack #${ch.name} (recent, cut):\n${cut(res, 3000)}`)
          }
        }
        s.state = "done"
      } catch (err) { s.state = "failed"; s.note = (err as Error).message }
      put()
    }))
    const found = await findings(told, files, seen, conns.map(c => c.name), parse<Named | null>(r.named, null)).catch(err => { console.error("[onboarding] findings", (err as Error).message); return null })
    save({ found: JSON.stringify(found ?? { about: "", findings: [] }) })
  })().finally(() => { lookingBy.delete(key) })
  lookingBy.set(key, p)
  return p
}
export const lookState = () => { const r = row(); return { sources: parse<Source[]>(r.look, []), found: parse<Found | null>(r.found, null), named: parse<Named | null>(r.named, null), looking: lookingBy.has(ws().id), blocked: blocked() } }

const SCHEMA = {
  type: "object", additionalProperties: false, required: ["about", "findings"],
  properties: {
    about: { type: "string", description: "The business in one or two plain sentences, only from what was seen. Empty when nothing says." },
    findings: { type: "array", maxItems: 3, items: { type: "object", additionalProperties: false, required: ["kind", "title", "does", "evidence", "setup"], properties: {
      kind: { type: "string", enum: ["normal", "browser", "automation"] },
      title: { type: "string", description: "What it takes over, 3 to 6 plain words" },
      does: { type: "string", description: "One short line: what it does, and what asks first" },
      evidence: { type: "string", description: "One short line: what you saw that points to it, without names, emails or amounts" },
      setup: { type: "string", description: `The request to give ${CHIEF} to set it up, as the person would say it` },
    } } },
  },
}
async function findings(told: string | null, files: string[], seen: string[], apps: string[], named: Named | null): Promise<Found> {
  if (!told && !files.length && !seen.length) return { about: "", findings: [] }
  const message = [
    "A new person just joined. From what they told you and the emails and messages below, say what their business is and pick up to 3 pieces of their work you could take over.",
    named?.jobs.length ? `They already named these jobs, and they are offered first, so never repeat them or restate them in other words: ${named.jobs.map(j => `"${j.title}"`).join("; ")}. Pick only other work that the emails and messages clearly show; none is fine.` : "",
    "About: only what they said or the material clearly shows, in their words, one short sentence, starting \"You\". Empty when unsure. Never guess, and never call their business 50agents or viaSocket unless they said it is theirs.",
    "Evidence: name the source (\"In your Gmail: …\", \"You said: …\"), short, no names, emails or amounts. Nothing from a source you were not given.",
    "Kinds: normal (an agent that reads, decides and drafts in their apps; every send or change asks them first), browser (a browser agent for websites with no app), automation (the same steps every time).",
    "Only what the material clearly shows; fewer is better than a guess. Apps they connected: " + (apps.join(", ") || "none") + ". An app they named but have not connected yet is fine to use: Captain connects it when they start.",
    told ? `They told you:\n${told}` : "", ...seen,
  ].filter(Boolean).join("\n\n")
  const text = await ask({ threadId: `onboarding-look-${Date.now()}`, message, service: SERVICE, model: MODEL,
    ...(files.length ? { attachments: attachmentsFor(files) } : {}),
    responseType: "json_schema", jsonSchema: { name: "onboarding_found", schema: SCHEMA, strict: true } },
  { by: { name: CHIEF, kind: "chief" }, what: "Getting to know you", limit: 90_000 })
  const f = JSON.parse(text) as Found
  return { about: String(f.about ?? ""), findings: (f.findings ?? []).slice(0, 3) }
}
