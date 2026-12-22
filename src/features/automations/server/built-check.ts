// C2: how an automation's own build went, for Agents' `builtCheck` (Captain's "This chat so far"). Read only: the
// build's test (`track.tested`) and the read steps it tried (`config.tried`). Pure, tested in built-check.test.ts.
import type { TriedNote } from "./run"

export type Tested = { real: boolean; ran: string[]; held: string[]; ok: boolean }
export type BuiltCheck = { ok: boolean | null; words: string; held?: string[] }

/** The test of a build from its track, with its verdict (`testOf` leaves `ok` out). Null when it was not tested. */
export function testedOf(track: unknown): Tested | null {
  const t = (track as { tested?: { real?: unknown; ran?: unknown; held?: unknown; ok?: unknown } } | null)?.tested
  if (!t) return null
  const list = (x: unknown) => (Array.isArray(x) ? x.map(String) : [])
  return { real: t.real === true, ran: list(t.ran), held: list(t.held), ok: t.ok === true }
}

/** What the build's test and tried read steps say, or null when neither exists. */
export function checkOf(tested: Tested | null, tried: TriedNote[] = []): BuiltCheck | null {
  if (tested) {
    const head = `${tested.ok ? "Tested" : "Test failed"} on ${tested.real ? "a real" : "a sample"} event`
    const bad = tried.find(t => !t.ok && t.error)
    const words = tested.ok
      // what ran, then what was held back; "0 steps ran" read as a failure when a schedule's only step was its held send (live check, 26 Nov)
      ? `${head}${tested.ran.length ? `, ${tested.ran.length} step${tested.ran.length === 1 ? "" : "s"} ran` : ""}${tested.held.length ? `, nothing sent: ${tested.held.length === 1 ? "its send was" : `its ${tested.held.length} sends were`} held` : ""}`
      : `${head}${bad?.error ? `: ${bad.say ? bad.say + ": " : ""}${bad.error}` : tested.ran.length ? `: last step that ran: ${tested.ran[tested.ran.length - 1]}` : ""}`
    return { ok: tested.ok, words, ...(tested.held.length ? { held: tested.held } : {}) }
  }
  if (tried.length) {
    const bad = tried.find(t => !t.ok)
    if (bad) return { ok: false, words: `A read step failed${bad.error ? `: ${bad.say ? bad.say + ": " : ""}${bad.error}` : ""}` }
    return { ok: true, words: tried.map(t => t.empty ? `${t.say}: found nothing` : t.count != null ? `${t.say}: found ${t.count}` : `${t.say}: worked`).join("; ") }
  }
  return null
}
