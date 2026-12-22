// P70: an app slug a duty names is written by the AI, so it is checked against viaSocket's real catalog before the app is
// saved (a plan once listed "spreadsheet", and Care asked to connect an app that does not exist). The words go back to the
// model so it can fix the slug. Not being able to tell (viaSocket did not answer) lets the change through: the check never
// blocks work on its own failure.
import { viasocket } from "@/server/viasocket"
import { normCrew, type AppSpec } from "../spec"

/** true: a real catalog app; false: viaSocket says no app has the slug; null: could not tell. */
async function lookUp(slug: string): Promise<boolean | null> {
  try { await viasocket().catalog.serviceIdFor(slug); return true } catch (err) { return /No viaSocket app has the slug/i.test(String((err as Error).message)) ? false : null }
}
/** The slug of the catalog app that best matches a wrong one, to say "did you mean". Best effort. */
async function nearest(word: string): Promise<string | null> {
  try {
    for (const hit of (await viasocket().catalog.search(word.replace(/[_-]+/g, " "))).slice(0, 3)) {
      const v = await viasocket().catalog.versions(hit.serviceId).catch(() => null) as { service?: { slug?: string } } | null
      if (v?.service?.slug) return v.service.slug
    }
  } catch { /* no suggestion */ }
  return null
}
// swapped only by tests
export const catalogDeps = { lookUp, nearest }
const known = new Map<string, number>() // slugs found real, kept 10 minutes

/** What is wrong with the apps the app's duties name, as sentences the model can act on; empty when all are real. Only duties
 *  that are new or whose apps changed against `before` are checked, so an old app is never blocked by a slug it already had. */
export async function appProblems(spec: AppSpec, before?: AppSpec): Promise<string[]> {
  const was = new Map(normCrew(before?.crew).flatMap(m => m.duties).map(d => [d.key, JSON.stringify(d.apps ?? [])]))
  const out: string[] = []
  const seen = new Set<string>()
  for (const d of normCrew(spec.crew).flatMap(m => m.duties)) {
    if (was.get(d.key) === JSON.stringify(d.apps ?? [])) continue
    for (const slug of d.apps ?? []) {
      if (seen.has(slug)) continue
      seen.add(slug)
      if ((known.get(slug) ?? 0) > Date.now()) continue
      const real = await catalogDeps.lookUp(slug)
      if (real === true) { known.set(slug, Date.now() + 10 * 60_000); continue }
      if (real === null) continue
      const near = await catalogDeps.nearest(slug)
      out.push(`"${slug}" is not an app${near ? `; did you mean ${near}?` : ""} Name a real app by its slug (like gmail or slack), or use no app for that duty (duty "${d.title}").`)
    }
  }
  return out
}

/** A near-miss slug written by the AI ("google_sheets", "Google Sheets") mended to the real slug of a source already matched in the
 *  catalog, only when it is unambiguous: the same letters and digits as exactly one matched slug or display name. Anything else is
 *  left alone for `appProblems` to refuse; the check itself is never relaxed. Returns the mended copy of the spec's duties' apps. */
export function mendSlugs(spec: AppSpec, matched: { slug: string; name?: string }[]): AppSpec {
  if (!matched.length || !spec.crew?.length) return spec
  const flat = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, "")
  const fix = (slug: string) => {
    if (matched.some(m => m.slug === slug)) return slug
    const hits = [...new Set(matched.filter(m => flat(m.slug) === flat(slug) || (m.name && flat(m.name) === flat(slug))).map(m => m.slug))]
    return hits.length === 1 ? hits[0] : slug
  }
  const out = structuredClone(spec)
  for (const m of out.crew ?? []) for (const d of m.duties ?? []) if (d.apps?.length) d.apps = [...new Set(d.apps.map(fix))]
  return out
}
