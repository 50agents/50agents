// What a failed run needs, for the person (P6, 13 Nov: a failed run reached nobody). Pure, so Care, the fallback item
// and the tests read it the same way. One fix per failed run: connect an app (and, when the agent does not list it,
// add it to the agent), try again, or open the agent to change it.
export type Fix = { kind: "connect"; app: string; add: boolean } | { kind: "retry" } | { kind: "open" }
export type Access = "works" | "limited" | "missing"

const NOT_APPS = new Set(["a", "an", "the", "to", "your", "you", "me", "an app", "app", "access", "more", "time"])

/** The run's reason in plain words and its one fix, or null when the run did not fail. */
export function fixOf(a: { apps: string[] }, r: { status: string; recap: string | null }, access: (slug: string) => Access): { reason: string; fix: Fix } | null {
  if (r.status !== "failed") return null
  const said = (r.recap ?? "").trim()
  // the agent says which app it lacked: "Needs gmail: I could not send the note"
  const named = /^\s*needs\s+([a-z0-9][a-z0-9_-]*)\s*[:,.-]?\s*/i.exec(said)
  const reason = (named ? said.slice(named[0].length) : said).replace(/^./, c => c.toUpperCase()) || "It stopped without saying why."
  // an app it lists that does not work for it comes first
  const broken = a.apps.find(s => access(s) !== "works")
  if (broken) return { reason, fix: { kind: "connect", app: broken, add: false } }
  const slug = named?.[1]?.toLowerCase()
  if (slug && !NOT_APPS.has(slug)) return { reason, fix: { kind: "connect", app: slug, add: !a.apps.includes(slug) } }
  // it needed an app nobody named: the person changes the agent
  if (/\b(no (workspace )?app|not connected|no app is connected|needs? an app)\b/i.test(said)) return { reason, fix: { kind: "open" } }
  return { reason, fix: { kind: "retry" } }
}

/** A plan that sends or works in another tool but names no app (P6: a note "shared for review" with no app). The word
 *  that gave it away, or null. Showing the result in 50agents needs no app. */
export function needsAnApp(plan: { job?: string; steps?: string[]; instructions?: string; apps?: string[] }): string | null {
  if (plan.apps?.length) return null
  const text = [plan.job, ...(plan.steps ?? []), plan.instructions].filter(Boolean).join("\n")
  const m = /\b(e-?mail(?:s|ed|ing)?|gmail|outlook|inbox|send(?:s|ing)?|sent|slack|whatsapp|telegram|sms|text message|post(?:s|ing)? (?:it |them )?(?:to|on)|tweet|linkedin|instagram|google sheets?|spreadsheet|calendar|invite|notion|hubspot|stripe|shopify|trello|jira|airtable|crm)\b/i.exec(text)
  return m ? m[1] : null
}
