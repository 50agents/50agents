// Why a run failed, from its recap (pure; tested in classify.test.ts):
// - signin: an app's sign-in is the cause (only the person can fix it; Care asks through the sign-in issue);
// - access: the agent may not use an app, or it is not connected (Care asks through the access issue);
// - refused: the app said no to this one thing while its sign-in works (a 403 on one sheet, a trial or plan that ended):
//   only the person can change it, so Care asks with the app's own words (21 Nov audit: these read as sign-in and were
//   skipped by everyone);
// - passing: the app restarted, viaSocket or a site was slow or down (5xx, 529, an answer that was not JSON): running it
//   again is the fix;
// - own: anything else, most likely how the agent is told to work: Mend may change its instructions.
export type Cause = "signin" | "access" | "refused" | "passing" | "own"

const SIGNIN = /sign[- ]?in|signed out|(?:token|session|credentials?|authori[sz]ation|connection) (?:has )?expired|reconnect|unauthori[sz]ed|\b401\b|invalid[_ ]grant/i
const REFUSED = /\b403\b|forbidden|permission denied|(?:does not|doesn'?t|do not) have (?:permission|access)|not allowed to|insufficient (?:permission|scope)|\b(?:trial|subscription|plan|license)\b.{0,40}?\b(?:expired|ended|lapsed)\b|upgrade (?:your|the) plan/i
const ACCESS = /may not use|not connected|cannot use (?:the )?app|give .{1,60} access|connect (?:it|\w+) first|no working connection|acting in apps is not/i
const PASSING = /restarted|timed? ?out|took longer|\b5\d\d\b|did not (?:load|start|answer|finish)|stopped before|try again later|rate.?limit|\b429\b|econnreset|socket hang up|fetch failed|network|temporarily|(?:service|server|site|api|gateway)\s+(?:is\s+)?(?:temporarily\s+)?unavailable|unavailable for maintenance|busy|overloaded|upstream|internal server error|bad gateway|unexpected mimetype|decode JSON/i

export function causeOf(recap: string | null | undefined): Cause {
  const r = recap ?? ""
  if (ACCESS.test(r)) return "access"
  if (SIGNIN.test(r)) return "signin"
  if (REFUSED.test(r)) return "refused"
  if (!r.trim() || PASSING.test(r) || /^Stopped:/.test(r)) return "passing"
  return "own"
}

/** What a failed run says, for sorting: its reason (the app's own words) and its recap. */
export const failText = (r: { reason?: string | null; recap?: string | null } | undefined) => `${r?.reason ?? ""} ${r?.recap ?? ""}`.trim()

/** A run cut off by our own restart (a deploy): never the agent's fault, so it is run again once and never counts
 *  towards a mend (manager, 20 Nov: Care changed a working automation after two deploy restarts in a row). */
export const ourRestart = (recap: string | null | undefined) => /\bthe app restarted\b|stopped before it finished: the app restarted/i.test(recap ?? "")

/** An event-started automation run with no real event yet (Automations, 21 Nov, 59458c0): it ran nothing and answers
 *  "done" with "No real one has come in yet ...". Not tested: never a pass and never a failure. Read from its words until
 *  Automations gives a field for it. */
const NO_REAL = /^No real one has come in yet\b/i
/** A run on viaSocket's sample (Automations b7ecd8b: "tell the user that there is a sample or a test entry,
 *  which they can go and delete"): a real test of the wiring on sample data, so it counts as tested; its recap names the
 *  test entries it may have left, and Care passes that note on. */
export const sampleNote = (r: { status?: string; recap?: string | null } | null | undefined) => {
  // a form start's made-up entry (Automations D334, 26 Nov) is the same kind of test: not real, wiring tested
  if (!r || !/^Tried with (?:a sample from viaSocket|a made-up entry)/i.test(r.recap ?? "")) return null
  // Automations ends the note with one of two fixed endings (its Promises); step names inside may hold dots
  const m = /^Tried with (?:a sample from viaSocket|a made-up entry).*?(?:\(it asks you first\)\.|since no real one has come in yet\.|since no real test entry came in\.)/is.exec(r.recap ?? "")
  return m ? m[0] : (r.recap ?? "").slice(0, 400)
}
export const NO_REAL_RECAP = "No real one has come in yet, so there is nothing real to run it on. It runs on its own when the next one comes in."
export const notTried = (r: { status?: string; recap?: string | null } | null | undefined) => !!r && r.status === "done" && NO_REAL.test(r.recap ?? "")
/** A run that counts as working (its sends waiting on the person is fine); a run with nothing real to run on does not. */
export const worked = (r: string | { status?: string; recap?: string | null } | null | undefined) =>
  typeof r === "string" || r == null ? r === "done" || r === "waits" : !notTried(r) && (r.status === "done" || r.status === "waits")

/** A run whose only "problem" is that it found nothing (D225: "this is a change that can actually be true when
 *  the output received is null... we cant expect care to act on this"). Empty can be true, so Care never mends, samples or
 *  checks it on its own; the person can ask Captain or the agent's chat, and then it is diagnosed. */
const EMPTY = /\b(?:no|zero|0)\s+(?:new\s+|unread\s+|matching\s+|recent\s+|open\s+|relevant\s+)*(?:e-?mails?|messages?|mails?|results?|items?|records?|rows?|leads?|orders?|tickets?|files?|events?|replies|updates?|changes?)\b|\bnothing\s+(?:new|found|to\s+(?:do|report|reply|send|act on))\b|\bfound\s+nothing\b|\bno\s+matches\b|\binbox\s+(?:is\s+)?(?:empty|clear)\b|\bnone\s+(?:found|came\s+in|to\s+handle)\b/i
const BROKE = /\berror\b|\bfailed\b|\bcould not\b|\bcouldn'?t\b|\bunable\b|\bdenied\b|\binvalid\b|\bmissing\b|\brefused\b|\bexception\b|\bcrash/i
export const emptyResult = (text: string | null | undefined) => { const t = text ?? ""; return EMPTY.test(t) && !BROKE.test(t) }
