// agents v2 Slice C (9 Dec): a message an AI agent already sent, or already asked the person about, is not proposed again by
// a run it started itself (a schedule, an email, a follow-up, a carry-on) within SENT_DAYS. Only an exact repeat counts: the
// same app, send action and recipients, and either the same incoming message it answers or the same subject and the same
// whole text. A daily digest whose content changes is a new message, however its first line reads. Recipients are one set
// whatever field holds them (to, to_email, cc…), in any order, with or without a name ("Ravi <ravi@x>" is ravi@x); a send
// whose recipient field we do not know is keyed by its other inputs, never let through unjudged. Pure; the step proxy
// (`steps.ts`) keeps the key on the step and looks it up in our own trace.
import { createHash } from "node:crypto"

export const SENT_DAYS = 7
/** The trace note of a send refused as a repeat: not a failure of the run (no "Didn't work", the recipe stays). */
export const NOT_AGAIN = "not sent again: sent before"

/** What a send is, by its action's name: send, reply, forward, publish, post a message, a message to someone. One matcher for
 *  the per-run guard (`sendKey` in steps.ts) and the cross-run one (`sentKeyOf`). A draft is never a send, nor an unpublish,
 *  nor a forwarding setting (Create_Forwarding_Address, Enable_Auto_Forwarding), nor anything that only reads (a name starting Search, List, Get…). */
export const isSend = (action: string) => /send|reply|forward|publish|post_message|message_to/i.test(action)
  && !/draft|unpublish|forwarding|auto_?forward/i.test(action) && !/^(search|list|get|read|find|fetch|count|retrieve|lookup|look_up)/i.test(action)
/** The incoming message a reply answers: one reply per message, whatever its words. */
const ANSWERS = ["replyToMessageId", "reply_to_message_id", "messageId", "message_id", "inReplyTo", "in_reply_to"]
const TEXTS = ["text", "body", "message", "htmlBody", "html_body", "html", "content", "markdown", "blocks"]
/** Fields that hold words or files, never who it goes to. */
const WORDS = /text|body|message|html|content|markdown|blocks|subject|title|attach|file/i
/** A field that names who or where a send goes, by its name: to, cc, bcc and their kin (to_email, toAddress, ccList),
 *  anything about a recipient, an email, a phone, a channel, a user, a chat or a thread. "topic" or "total" are not. */
export const isRecipientKey = (k: string) => !WORDS.test(k) && !ANSWERS.includes(k) && (
  /^(to|cc|bcc|user|users)$/i.test(k) || /^(to|cc|bcc)([_\-A-Z0-9]|$)/.test(k) || /^(to|cc|bcc)[_-]/i.test(k)
  || /recipient|e_?mail|phone|channel|chat_?id|user_?id|thread_?id|conversation/i.test(k))
const EMAIL = /[a-z0-9._%+'-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}/gi
/** Who a field's value names, as plain lowercase tokens: its email addresses when it has any (a name around one drops),
 *  else its parts split on commas or semicolons (a channel id, a phone with its spaces and dashes gone). */
function tokensOf(v: unknown): string[] {
  const raw = typeof v === "string" ? v : JSON.stringify(v ?? "")
  const emails = raw.match(EMAIL)
  if (emails) return emails.map(e => e.toLowerCase())
  return raw.split(/[,;\n]/).map(t => t.replace(/[[\]{}"']/g, "").trim().toLowerCase())
    .map(t => /^[+\d\s().-]+$/.test(t) ? t.replace(/[\s().-]/g, "") : t.replace(/\s+/g, " ")).filter(Boolean)
}
const flat = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v ?? "")).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
const norm = (v: unknown) => flat(v).toLowerCase()
const given = (v: unknown) => v !== undefined && v !== null && !["", "[]", "{}", '""'].includes((typeof v === "string" ? v : JSON.stringify(v)).trim())
const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 32)

export type Sent = { key: string; what: string; to: string }

/** A run_action body's cross-run identity, or null when it is not a send or has nothing to compare. */
export function sentKeyOf(body: string): Sent | null {
  try {
    const b = JSON.parse(body) as { app?: unknown; action?: unknown; inputs?: unknown }
    const action = String(b.action ?? "")
    if (!isSend(action)) return null
    const i = (typeof b.inputs === "string" ? JSON.parse(b.inputs) : b.inputs ?? {}) as Record<string, unknown>
    if (!i || typeof i !== "object") return null
    const keys = Object.keys(i).filter(k => given(i[k]))
    // one set of recipients, whatever field, order or name around them
    const to = [...new Set(keys.filter(isRecipientKey).flatMap(k => tokensOf(i[k])))].sort()
    // fail closed: a send whose recipient field we do not know is keyed by everything else it was given
    const where = to.length ? `to=${to.join(",")}`
      : `at=${keys.filter(k => !WORDS.test(k) && !ANSWERS.includes(k)).sort().map(k => `${k}=${norm(i[k])}`).join("|")}`
    const head = `${norm(b.app)}|${action.toLowerCase()}|${where}`
    const subject = given(i.subject) ? norm(i.subject) : given(i.title) ? norm(i.title) : ""
    const text = TEXTS.filter(k => given(i[k])).map(k => norm(i[k])).join("\n")
    const answers = ANSWERS.find(k => given(i[k]))
    const people = [...new Set(keys.filter(k => isRecipientKey(k) && !/thread|conversation/i.test(k)).flatMap(k => tokensOf(i[k])))]
    const who = (people.length ? people : to).slice(0, 3).join(", ").slice(0, 80) || "the same place"
    const what = (given(i.subject) ? flat(i.subject) : text ? flat(TEXTS.map(k => i[k]).find(given)) : "").slice(0, 80)
    if (answers) return { key: hash(`reply|${head}|${norm(i[answers])}`), what, to: who }
    if (!subject && !text) return null
    return { key: hash(`send|${head}|${subject}|${hash(text)}`), what, to: who }
  } catch { return null }
}

/** The refused call's answer to the model: what was sent, when, and what to do instead. */
export function sentWords(s: Sent, at: string, zone?: string): string {
  let day = at.slice(0, 10)
  try { day = new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(zone ? { timeZone: zone } : {}) }) } catch { /* the ISO day */ }
  return `Not made: you already sent this, or asked the person about it, on ${day}${s.what ? `: "${s.what}"` : ""} to ${s.to}. A run you start yourself never sends the same message twice within ${SENT_DAYS} days. Do not send it again; say in Covered that it was already sent. The person can ask for it again in your chat.`
}
