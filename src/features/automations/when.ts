// When a field shows (viaSocket's visibilityCondition), read without running its code: shared by the set-up cards on
// screen and the server's checks. Understands what viaSocket's conditions use: a || b, a && b, !x, x, x === 'v',
// x !== 'v', on fields of the same step ("context?.inputData?.spreadsheet_Id && context?.inputData?.grid_Id").
// Anything else reads as shown, so a field is never hidden by a condition we cannot read.

/** A condition without its comments: viaSocket's template line ("// eg:- context.inputData.name === 'john'") is no part of
 *  it (bench C05, 10 Dec: Calendly's group, shown only when scope is group, read "name" from the example as a key not on
 *  the card, lost its condition and was asked as required; with no groups in the account the card could not be answered).
 *  A condition that is only a comment is none. */
export const uncomment = (when: string | undefined): string => String(when ?? "").replace(/\/\*[\s\S]*?\*\//g, " ").split("\n").filter(l => !/^\s*\/\//.test(l)).join("\n").trim()
/** The field keys a condition reads. */
export const whenKeys = (when: string): string[] => [...new Set([...uncomment(when).matchAll(PATH)].map(m => pathOf(m[1])))]
/** A field's full key as the card has it: "destination?.messageto" is "destination.messageto". */
const PATH = /inputData\??\.\??\[?["']?([A-Za-z_][\w]*(?:\??\.[A-Za-z_][\w]*)*)/g
const pathOf = (raw: string) => raw.replace(/\?/g, "")

const unwrap = (s: string) => s.trim().replace(/^\((.*)\)$/s, "$1").trim()
const keyOf = (s: string) => { const m = /inputData\??\.\??\[?["']?([A-Za-z_][\w]*(?:\??\.[A-Za-z_][\w]*)*)["']?\]?\s*$/.exec(s.trim()); return m ? [m[0], pathOf(m[1])] : null }
const filled = (v: unknown) => !(v === undefined || v === null || v === "" || v === false || (Array.isArray(v) && !v.length))

/** A list field's values as words (["label"], "label,from", [{value: "label"}]). */
const listOf = (v: unknown): string[] => [].concat((v ?? []) as never).flatMap((x: unknown) => String((x as { value?: unknown })?.value ?? x).replace(/[[\]"']/g, "").split(",")).map(x => x.trim()).filter(Boolean)

function atom(s: string, values: Record<string, unknown>): boolean | null {
  s = unwrap(s)
  // "this list includes that option" (Gmail's Label shows only when Search By includes label, 20 Nov), in any wrapping
  const inc = /\.includes\(\s*(['"`])(.*?)\1\s*\)\s*$/.exec(s)
  if (inc) { const keys = [...s.matchAll(PATH)].map(m => pathOf(m[1])); return keys.length === 1 ? listOf(values[keys[0]]).includes(inc[2]) : null }
  const not = s.startsWith("!") && !s.startsWith("!=")
  if (not) { const r = atom(s.slice(1), values); return r === null ? null : !r }
  const eq = /^(.*?)\s*(===|!==|==|!=)\s*(['"`])(.*)\3$/s.exec(s)
  if (eq) {
    const k = keyOf(eq[1]); if (!k) return null
    const v = values[k[1]], same = String(v ?? "") === eq[4]
    return eq[2].startsWith("!") ? !same : same
  }
  const k = keyOf(s)
  return k ? filled(values[k[1]]) : null
}

/** Whether we can read a condition at all (else a field it governs is shown, but never required). */
export function readable(when: string | undefined): boolean {
  when = uncomment(when)
  if (!when) return true
  return !unwrap(when).split("||").some(part => part.split("&&").some(x => atom(x, {}) === null))
}

/** Whether a field with this condition shows, given the values chosen so far. A condition it cannot read: shown. */
export function shows(when: string | undefined, values: Record<string, unknown>): boolean {
  when = uncomment(when)
  if (!when) return true
  try {
    const any = unwrap(when).split("||").map(part => part.split("&&").map(x => atom(x, values)))
    if (any.some(all => all.some(x => x === null))) return true
    return any.some(all => all.every(Boolean))
  } catch { return true }
}
