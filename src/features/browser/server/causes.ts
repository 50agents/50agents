// A5 (D418, 10 Dec): why a browser agent's run went the way it did, for the operator's read (`GET /api/browser/admin/runs`),
// and the submit gate's page check. Pure, tested in causes.test.ts. Never a page's text, a work item or a form's values.
import { readAnswer } from "./parse"

/** The kind of cause, one word the operator can count. "viasocket" kinds are viaSocket's side, not ours. */
export type Cause =
  | "ok" | "stopped" | "waits"
  | "no-answer" | "viasocket-error" | "viasocket-busy" | "viasocket-credits" | "restart" | "cap"
  | "gave-up-check" | "gave-up-sign-in" | "gave-up-blocked" | "gave-up-not-found" | "gave-up"
  | "unsent-submit" | "browser-error" | "unknown"

/** Whose side a cause is on: ours to fix, viaSocket's to report, the site's, or none. */
export const sideOf = (c: Cause): "ours" | "viasocket" | "site" | "none" =>
  c === "ok" || c === "stopped" || c === "waits" ? "none"
    : c === "no-answer" || c.startsWith("viasocket") ? "viasocket"
    : c === "gave-up-check" || c === "gave-up-sign-in" || c === "gave-up-blocked" || c === "gave-up-not-found" ? "site"
    : "ours"

/** Emails, long numbers and query strings out, cut to n: the reason names a cause, never a person's data. */
export function masked(s: string, n = 160): string {
  const t = s.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "<email>").replace(/\b\d[\d ,.-]{5,}\d\b/g, "<number>")
    .replace(/(https?:\/\/[^\s?#]+)[?#]\S*/g, "$1").replace(/\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{16,}\b/g, "<token>").replace(/\s+/g, " ").trim()
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t
}

const OURS_FAIL = /^Its browser could not finish:\s*/i

/** One run's cause and a short masked reason. `status` and `recap` are Agents' run row; `output` is the run's answer (only
 *  its Done line, Sign-in, Needs a person and Ask lines are read, as counts and the Done reason). */
export function causeOf(r: { status: string; recap: string | null; output?: string | null }): { cause: Cause; reason: string | null; signIns: number; checks: number; asks: number } {
  const recap = r.recap ?? "", a = r.output ? readAnswer(r.output) : null
  const counts = { signIns: a?.signIns.length ?? 0, checks: a?.checks.length ?? 0, asks: a?.asks.length ?? 0 }
  const out = (cause: Cause, reason: string | null = null) => ({ cause, reason: reason ? masked(reason) : null, ...counts })
  if (r.status === "stopped") return out(UNSENT.test(recap) ? "unsent-submit" : CAP.test(recap) ? "cap" : "stopped", recap)
  if (r.status === "waits" || r.status === "running") return out("waits")
  if (r.status === "done") return out(CAP.test(recap) ? "cap" : "ok", CAP.test(recap) ? recap : null)
  if (r.status !== "failed") return out("unknown", recap)
  if (/the app restarted/i.test(recap)) return out("restart", recap)
  if (UNSENT.test(recap)) return out("unsent-submit", recap)
  if (OURS_FAIL.test(recap)) {
    const why = recap.replace(OURS_FAIL, "")
    if (/no answer from viaSocket|answered nothing/i.test(why)) return out("no-answer", why)
    if (/insufficient_credits|no credits|out of credits/i.test(why)) return out("viasocket-credits", why)
    if (/\b429\b|too many|busy/i.test(why)) return out("viasocket-busy", why)
    if (/viaSocket/i.test(why)) return out("viasocket-error", why)
    return out("browser-error", why)
  }
  // its own "Done: no, <why>": the site's side when it names a check, a sign-in, a block or a missing page
  const why = recap.slice(0, 200) // its own words from the page: the cause is the kind, the reason a short masked hint (80)
  const gave = (cause: Cause) => ({ ...out(cause), reason: masked(why, 80) })
  if (/captcha|verify you are human|just a moment|a person|bot check|cloudflare/i.test(why)) return gave("gave-up-check")
  if (/sign[- ]?in|log[- ]?in|password|account/i.test(why)) return gave("gave-up-sign-in")
  if (/\b403\b|blocked|denied|forbidden|refused/i.test(why)) return gave("gave-up-blocked")
  if (/\b404\b|not found|no longer|does not exist|moved/i.test(why)) return gave("gave-up-not-found")
  return gave("gave-up")
}

/** Settings' cap reasons (a run, a day, a month limit). */
const CAP = /\b(limit|cap)\b.*\b(reached|hit|used)\b|\breached\b.*\blimit\b|spending limit/i
/** The gate's own recap, so the operator counts it. */
export const UNSENT_WORDS = "It stopped: a page it reached looked like something was sent, ordered or booked, and you had not approved a submit."
const UNSENT = /looked like something was sent, ordered or booked/i

/** A page that reads as the end of a submit (a thank-you, a confirmation, an order or booking placed), by its address's
 *  path or its title. Only checked on runs with no approved submit; a false match stops one run, never sends. */
export function looksSubmitted(p: { url: string; title?: string }): boolean {
  let path = ""
  try { path = new URL(p.url).pathname.toLowerCase() } catch { return false }
  if (/(^|\/)(thank[-_]?you|thanks|order[-_]?(complete|completed|confirmed|received|success|placed)|checkout[-_/]?(complete|success|done)|booking[-_]?(confirmed|complete)|submitted)(\/|\.|$)/.test(path)) return true
  return /\b(thank you for (your|the) (order|purchase|booking|submission|message|application)|order (confirmed|placed|received)|booking confirmed|submission received|successfully submitted|your (order|booking|message) (has been|was) (placed|sent|received|confirmed))\b/i.test(p.title ?? "")
}

/** The gate's other half (A5): an Approve starts the one run that may submit only for a submit this agent asked for that
 *  our own records still held open until this tap. */
export const mayGoOn = (ask: { kind: string; agent: string; status: string } | undefined, agent: string | undefined) =>
  !!ask && !!agent && ask.kind === "submit" && ask.agent === agent && ask.status === "open"
