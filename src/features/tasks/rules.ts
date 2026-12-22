// The small rules Tasks runs on, kept apart so they are tested on their own (rules.test.ts).

/** Reading runs at once; every other action waits in Needs you (every change asks first, since nothing done in an outside app can be undone). */
const READS = new Set(["get", "list", "search", "find", "fetch", "read", "lookup", "retrieve", "count", "check", "download", "export", "query"])
const REACH = new Set(["send", "reply", "forward", "post", "share", "invite", "publish", "notify", "message", "email", "sms", "tweet", "comment"])
const DELETE = new Set(["delete", "remove", "trash", "archive", "cancel", "unsubscribe", "revoke", "clear", "void"])
const words = (key: string) => key.split(/[_\s-]+|(?<=[a-z0-9])(?=[A-Z])/).map(w => w.toLowerCase()).filter(Boolean)
const verb = (key: string) => words(key)[0] ?? ""
/** Words that make a key a change even after a read verb (P17, 14 Nov: Find_Or_Create_Record ran as a read and never asked). */
const WRITES = new Set(["create", "add", "update", "upsert", "insert", "set", "write", "edit", "modify", "move", "copy", "make", "save", "replace", "merge", "rename", "mark", "assign", "post", "send", "reply", "forward", "share", "invite", "publish", "delete", "remove", "trash", "archive", "cancel", "revoke", "clear", "void", "pay", "refund", "charge", "approve", "submit", "book", "schedule", "start", "stop", "run", "trigger", "enable", "disable", "transfer", "toggle", "import", "sync", "ack", "acknowledge", "enroll", "unenroll", "generate", "pause", "resume", "off", "convert", "duplicate", "clone", "restore", "lock", "unlock", "subscribe", "follow"])
/** A pure read: a read verb first and no write word after it. Anything else asks first. Tasks asks Settings' actKindOf
 *  first when Settings is there (server.ts `asks`); this is the fallback, as strict. */
export const asksFirst = (key: string) => !READS.has(verb(key)) || words(key).slice(1).some(w => WRITES.has(w))
/** What kind of change an action makes, by its first word: it reaches people, it deletes, or it changes something. */
export const changeOf = (key: string): "read" | "reach" | "delete" | "change" => (!asksFirst(key) ? "read" : REACH.has(verb(key)) ? "reach" : DELETE.has(verb(key)) ? "delete" : "change")
/** A change that stays in the person's own app and reaches nobody: saving a draft, marking or labelling an item. An AI agent
 *  does these on its own ("draft replies" means drafts, not a Needs you card per draft); sends still ask. */
export const staysInApp = (key: string) => { const w = words(key); return !REACH.has(verb(key)) && !DELETE.has(verb(key)) && w.some(x => ["draft", "drafts", "label", "labels", "mark", "star", "unstar", "read", "unread"].includes(x)) && !w.some(x => ["send", "delete", "trash", "share"].includes(x)) }
/** The one line on a Needs you card that says why it waits (the D188 rule, in the card's words). */
export const whyAsks = (key: string, app: string) => ({ reach: `It sends from your ${app}, so it waits for your yes.`, delete: `It deletes something in your ${app}, so it waits for your yes.`, change: `It changes something in your ${app}, so it waits for your yes.`, read: "" })[changeOf(key)]
/** A send's yes reads Send (with Change and Not now on the card, step 8 canvas K2, D356); other yeses keep Approve. */
export const approveLabel = (key: string) => ({ reach: "Send", delete: "Approve and delete", change: "Approve", read: "Approve" })[changeOf(key)]

/** A link to what was done: the one the app's answer carries, else (Google Sheets) the sheet the action was run on. */
export function linkIn(v: unknown, input?: unknown): string | undefined {
  const own = ownLink(v)
  if (own) return own
  for (const src of [v, input]) {
    if (!src || typeof src !== "object" || Array.isArray(src)) continue
    for (const [k, x] of Object.entries(src)) if (/^spreadsheet(_?id)?$/i.test(k) && typeof x === "string" && /^[\w-]{20,}$/.test(x)) return `https://docs.google.com/spreadsheets/d/${x}/edit`
  }
}
function ownLink(v: unknown, depth = 0): string | undefined {
  if (!v || typeof v !== "object" || depth > 2) return
  for (const [k, x] of Object.entries(v)) if (typeof x === "string" && /^https:\/\//.test(x) && /url|link|permalink/i.test(k)) return x
  if (Array.isArray(v)) return // a list of things has no one link
  for (const x of Object.values(v)) { const l = ownLink(x, depth + 1); if (l) return l }
}

/** An app's answer, cut to what the AI needs: no HTML copies, at most 12,000 characters. */
export function forAi(v: unknown, max = 12000) {
  const s = JSON.stringify(v, (k, x) => (k === "html" ? undefined : x)) ?? ""
  return s.length > max ? `${s.slice(0, max)}… (cut: ask for fewer items)` : s
}

// The fallback zone when Settings is not there; with Settings, the server passes its workspaceTz().
export const TZ = process.env.WORKSPACE_TZ || "UTC"
/** A time as the person reads it, in the workspace's zone: "Wed 12 Nov, 09:00". */
export const timeIn = (iso: string, tz = TZ) => new Date(iso).toLocaleString("en-GB", { timeZone: tz, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })

/** D268 ("I dont want too many asks"): what an AI agent does on its own, by Settings' kind of action. A change in the
 *  person's own apps and a send to the person's own address run alone; a message to anyone else, a delete, money, access and
 *  anything unsure ask first. */
/** D300 ("what the users say is the final version"): what the person asked this AI agent to get their OK before
 *  ("sends" to them, "changes" in their own apps) is never done alone by D268's default. */
export const agentWritesAlone = (kind: string | undefined, askBefore: string[] = []) =>
  (kind === "change" && !askBefore.includes("changes")) || (kind === "to_you" && !askBefore.includes("sends"))

/** A8: what an AI agent's runs the person did not start (a schedule, a wake, a follow-up, a carry-on, Care's re-run, the first
 *  run) never do on their own, on top of D268: a change over BULK_MAX items, and a forward to an address outside the person's own
 *  accounts. They ask first, even where D268 or a Settings switch would let the change go alone. */
export const BULK_MAX = 10
/** How many ways to say "a list of things" counts as items: rows or records (objects, arrays), or a plain list under a key named like ids. */
const LISTED_KEY = /(^|_)(ids?|items|rows|records|threads|messages|emails|entries|contacts|files|tasks)$/i
/** The most items one call's inputs carry in a list (a batch update, a bulk add), at any depth; 0 when none. A list of rows
 *  counts once (the cells inside a row are not items); a list of plain values counts only under a key like ids or rows. */
export function rowsIn(v: unknown, key = "", depth = 0): number {
  if (depth > 4 || v == null) return 0
  if (typeof v === "string") {
    const t = v.trim()
    if (t.length > 40_000 || !/^[[{]/.test(t)) return 0
    try { return rowsIn(JSON.parse(t), key, depth + 1) } catch { return 0 }
  }
  if (Array.isArray(v)) {
    const rows = v.some(x => x && typeof x === "object")
    const own = rows || LISTED_KEY.test(key) ? v.length : 0
    return Math.max(own, ...v.filter(x => x && typeof x === "object" && !Array.isArray(x)).map(x => rowsIn(x, "", depth + 1)), 0)
  }
  if (typeof v === "object") return Math.max(0, ...Object.entries(v as Record<string, unknown>).map(([k, x]) => rowsIn(x, k, depth + 1)))
  return 0
}
/** Whether this call, with the run's earlier ones of the same action, is more than BULK_MAX changes. `before` is the count so far in the run. */
export const bulkOf = (input: unknown, before: number): { rows: number; total: number; bulk: boolean } => {
  const rows = Math.max(1, rowsIn(input)), total = before + rows
  return { rows, total, bulk: rows > BULK_MAX || total > BULK_MAX }
}
/** A forward, by its action's name; never a forwarding setting (Create_Forwarding_Address, Enable_Auto_Forwarding), as Agents' `isSend`. */
export const isForward = (key: string) => /forward/i.test(key) && !/forwarding|auto_?forward|draft/i.test(key)
/** Mail providers anyone can sign up to: an address there is the person's only when it is exactly one of theirs, never "same domain". */
const FREE_MAIL = new Set(["gmail.com", "googlemail.com", "outlook.com", "outlook.in", "hotmail.com", "hotmail.co.uk", "hotmail.in", "hotmail.fr", "live.com", "live.co.uk", "msn.com", "yahoo.com", "yahoo.co.in", "yahoo.in", "yahoo.co.uk", "ymail.com", "rocketmail.com", "rediffmail.com", "icloud.com", "me.com", "aol.com", "att.net", "comcast.net", "proton.me", "protonmail.com", "protonmail.ch", "pm.me", "gmx.com", "gmx.net", "gmx.de", "web.de", "zoho.com", "mail.com", "mail.ru", "yandex.com", "qq.com", "163.com", "fastmail.com", "hey.com"])
/** Whether any recipient is outside the person's own accounts: each must be exactly one address (a display name only as
 *  Name <address>; anything else left over, a second @, a quoted address with another domain after it, is outside), and be one
 *  of theirs or at a company domain one of their accounts is on. Nothing to read counts as outside (unsure asks). */
export function forwardsOutside(recipients: string[], own: Set<string>): boolean {
  const parts = recipients.flatMap(r => r.toLowerCase().split(/[,;]/)).map(p => p.trim()).filter(Boolean)
  if (!parts.length) return true
  const domains = new Set([...own].map(a => a.slice(a.lastIndexOf("@") + 1)).filter(d => d && !FREE_MAIL.has(d)))
  return parts.some(p => {
    const e = p.replace(/^"?[^"<>@]*"?\s*<\s*([^<>\s]+@[^<>\s]+)\s*>$/, "$1").replace(/^mailto:/, "")
    if (!/^[^\s@<>",;]+@[^\s@<>",;]+$/.test(e)) return true
    return !own.has(e) && !domains.has(e.slice(e.lastIndexOf("@") + 1))
  })
}
/** The card's one line when an unattended run's bulk change or outside forward waits. */
export const unattendedWhy = (kind: "bulk" | "forward", app: string, rows = 0) => kind === "bulk"
  ? `It changes ${rows > BULK_MAX ? `${rows} items at once` : `more than ${BULK_MAX} items in this run`} in your ${app} in a run you did not start, so it waits for your yes.`
  : `It forwards outside your own addresses from your ${app} in a run you did not start, so it waits for your yes.`

/** A send as the message it is (stage 8 part A, 22 Nov): who it goes to, its subject and its text, from the action's own
 *  fields, so a card shows an email or a message, not threadId and html. `parts` are the field keys it is made of (only
 *  these are edited with Change); `hidden` the ids and modes left off the card (they are still sent), never a key that
 *  names who it reaches (recipient_id, user_id, a channel): those show, as To or as their own line, so the card equals the
 *  send. Null for anything but a send, or a send with no text. The text is plain (html tags and entities out) and whole:
 *  the card shows all of it (Show all), never a cut copy of what goes. */
export type Message = { to?: string; subject?: string; text: string; parts: string[]; hidden: string[] }
const TO = /^(to|recipients?|email|emails|to_?address|to_?email|send_?to|channel|channel_?id|phone|number|mobile|chat_?id|user)$/i
// any key that names who a send reaches: never hidden (manager's hold on 8 A, 22 Nov: recipient_id and user_id were hidden)
export const REACHES = /(^to$|^to_|_to$|recipient|user|member|channel|chat|email|phone|mobile|number|contact|person|people|assignee|owner|cc|bcc|address|group|conversation|room|thread_?to)/i
const SUBJECT = /^(subject|title|heading)$/i
const BODY = /^(body|message|message_?body|text|content|html|html_?body|plain|plain_?text|description|comment)$/i
const HIDE = /(id|ids|mode|format|type|token|cursor|ref|reference)$/i
export const plainText = (v: string) => /<[a-z!/][^>]*>/i.test(v)
  ? v.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li|tr|h\d)>/gi, "\n").replace(/<(style|script)[\s\S]*?<\/\1>/gi, "").replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\n{3,}/g, "\n\n").trim()
  : v.trim()
export function messageOf(key: string, fields: { key: string; value: string }[], toWhom?: string | null): Message | null {
  if (changeOf(key) !== "reach") return null
  const bare = (k: string) => k.replace(/^.*[.]/, "")
  const body = fields.find(f => BODY.test(bare(f.key)) && f.value.trim())
  if (!body) return null
  const to = fields.find(f => f !== body && TO.test(bare(f.key)) && f.value.trim()) ?? fields.find(f => f !== body && REACHES.test(bare(f.key)) && f.value.trim()), subject = fields.find(f => SUBJECT.test(bare(f.key)) && f.value.trim())
  const parts = [to, subject, body].filter(Boolean).map(f => f!.key)
  const hidden = fields.filter(f => !parts.includes(f.key) && HIDE.test(bare(f.key)) && !REACHES.test(bare(f.key))).map(f => f.key)
  return { ...(to || toWhom ? { to: (to?.value ?? toWhom!).trim().slice(0, 300) } : {}), ...(subject ? { subject: subject.value.trim().slice(0, 200) } : {}), text: plainText(body.value), parts, hidden }
}

/** P87 (security review, 23 Nov): every value an action's own inputs send to, from every field whose name says it reaches
 *  someone (to, cc, bcc, recipient, user, channel, phone, …), at any depth. The decision "this goes only to the person" is
 *  made from these, never from a separate `to` the model wrote beside the inputs. */
export function recipientsOf(input: unknown, depth = 0): string[] {
  if (!input || typeof input !== "object" || depth > 4) return []
  const out: string[] = []
  const values = (v: unknown): string[] => typeof v === "string" ? [v] : typeof v === "number" ? [String(v)] : Array.isArray(v) ? v.flatMap(values) : v && typeof v === "object" ? Object.values(v).flatMap(values) : []
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (REACHES.test(k.replace(/[^a-z0-9_]/gi, ""))) out.push(...values(v).map(x => x.trim()).filter(Boolean))
    else if (v && typeof v === "object") out.push(...recipientsOf(v, depth + 1))
  }
  return out
}
/** Whether every recipient is one of the person's own addresses: at least one, each only email addresses, all in `own`; a
 *  channel, a user id or a phone number is never "the person", so it asks. */
export function onlyTo(recipients: string[], own: Set<string>): boolean {
  if (!recipients.length) return false
  const EMAIL = /[^\s,;<>"]+@[^\s,;<>"]+/g
  return recipients.every(r => {
    // a display name is allowed only in the exact form Name <address> (each comma-separated part)
    const low = r.toLowerCase().split(/[,;]/).map(part => part.replace(/^\s*"?[^"<>@,;]*"?\s*<\s*([^<>\s]+@[^<>\s]+)\s*>\s*$/, "$1")).join(",")
    const emails = (low.match(EMAIL) ?? []).map(e => e.replace(/^mailto:/, ""))
    const rest = low.replace(EMAIL, "").replace(/[^a-z0-9]/g, "")
    return emails.length > 0 && !rest.length && emails.every(e => own.has(e))
  })
}
