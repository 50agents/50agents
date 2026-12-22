// What the person named in their own words (P42, 17 Nov): the jobs they want taken off their plate and the apps they work in.
// Pure and shared by the welcome's server (server/look.ts) and its screen (welcome.tsx), so no server import here.

export type Job = { kind: "normal" | "browser" | "automation"; title: string; does: string; evidence: string; setup: string }
/** `jobs`: up to 3, in their words. `apps`: product names they work in (Shopify, WhatsApp, Google Sheets). */
export type Named = { jobs: Job[]; apps: string[] }

const clean = (s: string) => s.replace(/\s+/g, " ").trim()
const cap = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s)

/** Only for when the AI could not read the answer (slow, failed, or 0 credits): the clauses that say what they do by hand, in their own words
 *  (a clause with a work verb: chase, copy, send, reply, track...). A clause that only describes the business ("We sell skincare on Shopify,
 *  8 people") is not a job. Crude on purpose: a person who named jobs must never see "Nothing stood out", and the setup goes to Captain,
 *  who decides the kind. */
export function jobsFromWords(text: string): Job[] {
  const byHand = /\b(chas\w*|copy\w*|cop(?:ied|y)|paste\w*|send\w*|repl(?:y|ies|ying)|answer\w*|follow\w* up|track\w*|updat\w*|enter\w*|check\w*|remind\w*|collect\w*|book\w*|schedul\w*|reconcil\w*|invoic\w*|manual\w*|by hand)\b/i
  const clauses = text.split(/[.;!?\n]+/).map(clean).filter(c => c.split(" ").length >= 3)
  const jobs = clauses.filter(c => byHand.test(c)).slice(0, 3)
  return jobs.map(c => ({
    kind: "normal" as const,
    title: cap(c.charAt(0).toUpperCase() + c.slice(1), 70),
    does: "From what you said. I'll plan it with you first.",
    evidence: `You said: ${cap(c, 110)}`,
    setup: c,
  }))
}

/** The cards the welcome offers: the jobs they named first, then what the look found, no repeats, at most 5.
 *  `[]` means "nothing stood out" is true: they named no job and the look found nothing. */
export function offers<T extends { title: string }>(named: Named | null | undefined, found: T[]): (Job | T)[] {
  const jobs = named?.jobs ?? [], seen = new Set(jobs.map(j => j.title.toLowerCase()))
  const more = found.filter(f => !seen.has(f.title.toLowerCase())).slice(0, jobs.length ? 2 : 3)
  return [...jobs, ...more].slice(0, 5)
}

/** The catalog app for a name they used: the exact name when the catalog has it, else the first hit. */
export function pickApp<T extends { name: string }>(name: string, hits: T[]): T | undefined {
  const n = name.toLowerCase().trim()
  return hits.find(h => h.name.toLowerCase() === n) ?? hits.find(h => h.name.toLowerCase().startsWith(n)) ?? hits[0]
}

/** Connect's order: the apps they named (matched to the catalog), then the popular picks, each app once. */
export function connectOrder<T extends { serviceId: string }>(named: T[], popular: T[]): { named: T[]; popular: T[] } {
  const seen = new Set<string>(), once = (x: T) => !seen.has(x.serviceId) && !!seen.add(x.serviceId)
  return { named: named.filter(once), popular: popular.filter(once) }
}
