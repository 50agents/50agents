// The review ("a review layer of the app where the AI audits and recommends"), the part that is code:
// checks that must hold, worked out again every time it is read, so they never go stale. Pure; tested in review.test.ts.
// The suggestions are the AI's (server/ai.ts), and add-ons are ready pieces from the library (addons.ts).
import { check, fieldOf, flatParts, listOf, normCrew, sendsWithoutApp, type AppSpec, type Rec } from "./spec"

/** The line under Review's title (apps-1k: no Review runs at Build it, so before the first pass it says so plainly). */
export const reviewLine = (looked: string | null) => looked ? `Last looked ${looked}` : "No suggestions yet. Care looks once a week, or tap Review now."

export type Check = { ok: boolean; text: string; rows?: number[]; member?: string }
export type MemberState = { key: string; name: string; built: boolean; failing: boolean }

/** `needs` (apps-1j): members whose email duty has no app because their email app is connected for other agents only. Never
 *  granted from here (only Build it's tap grants): the line asks the person to give it access. */
export function reviewChecks(spec: AppSpec, recs: Rec[], members: MemberState[], needs: { member: string; name: string; app: string }[] = []): Check[] {
  const out: Check[] = check(spec).map(text => ({ ok: false, text }))
  for (const n of needs) out.push({ ok: false, text: `${n.name} needs ${n.app}, which is connected for other agents only: give it access in Connections`, member: n.member })
  // P128: an app built before the rule may have a duty that asks before sending but names no app; a warning here, never a failed check()
  for (const m of normCrew(spec.crew)) for (const d of m.duties) if (sendsWithoutApp(d)) out.push({ ok: false, text: `${m.name} can't send for "${d.title}": it has no app to send with. Give it one (like Gmail) in its chat.`, member: m.key })
  // a member that emails people needs an email on the records it is given
  for (const m of normCrew(spec.crew)) for (const d of m.duties) {
    const st = d.starts
    if (st.on === "schedule") continue
    const l = listOf(spec, st.list), email = l?.fields.find(f => f.type === "email")
    if (!l || !email || !d.apps.some(a => /mail|outlook/.test(a))) continue
    const rows = recs.filter(r => r.list === l.key && (r.data[email.key] == null || r.data[email.key] === ""))
    const inScope = "where" in st && st.where?.length ? rows.filter(r => st.where!.every(c => c.op !== "is" || String(r.data[c.field] ?? "").toLowerCase() === String(c.value).toLowerCase())) : rows
    if (inScope.length) out.push({ ok: false, text: `${m.name} can't email ${inScope.length} ${inScope.length === 1 ? l.one.toLowerCase() : l.name.toLowerCase()}: no ${email.label.toLowerCase()}`, rows: inScope.map(r => r.id), member: m.key })
  }
  // every member built and working
  for (const s of members) {
    if (!s.built) out.push({ ok: false, text: `${s.name} is not made yet`, member: s.key })
    else if (s.failing) out.push({ ok: false, text: `${s.name}'s last runs did not work`, member: s.key })
  }
  // a board's records with no stage sit in "No stage"
  for (const sc of spec.screens) for (const p of flatParts(sc.parts)) {
    if (p.type !== "board") continue
    const l = listOf(spec, p.list), g = fieldOf(l, p.group)
    const rows = recs.filter(r => r.list === p.list && !g?.options?.includes(String(r.data[p.group] ?? "")))
    if (l && g && rows.length) out.push({ ok: false, text: `${rows.length} ${rows.length === 1 ? `${l.one.toLowerCase()} has` : `${l.name.toLowerCase()} have`} no ${g.label.toLowerCase()}`, rows: rows.map(r => r.id) })
  }
  const bad = out.filter(c => !c.ok)
  const good: Check[] = [
    { ok: true, text: "Every view and number fits its lists" },
    ...(spec.crew?.length ? [{ ok: true, text: "Nothing outside is changed without asking you" }] : []),
  ].filter(g => !(g.text.startsWith("Every view") && check(spec).length))
  return [...bad, ...good]
}
