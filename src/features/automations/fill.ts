// The checks fill a plan's set-up cards the way a person would (20 Nov): the suggestion where there is one, else the
// first real choice from the account (a list of columns: the first three; any other checklist: one), then Continue. Used by smoke.ts and bench.ts.
import type { Smoke } from "@/features/types"
import { shows, whenKeys } from "./when"

type Answer = { value: unknown; label: string }
type Field = { key: string; label?: string; kind: string; required: boolean; fromAccount: boolean; options?: { label: string; value: unknown }[]; needs: string[]; suggest?: Answer; when?: string }
type Card = { app: string; key: string; account: string | null; fields: Field[]; given?: Record<string, unknown> }
type Setup = { cards: Card[]; answers: unknown | null }

/** Fills the cards of a plan that waits on them; answers true when it did (false: nothing to fill). */
export async function fillSetup(t: Smoke, draft: string, prefer: (card: Card, f: Field, options: { label: string; value: unknown }[]) => { label: string; value: unknown }[] | null = () => null): Promise<boolean> {
  const p = await t.get<{ state: string; setup?: Setup | null }>(`automations/drafts/${draft}/track`)
  if (p.state !== "asking" || !p.setup || p.setup.answers) return false
  const answers: Record<string, Record<string, Answer>> = {}
  for (const [i, c] of p.setup.cards.entries()) {
    t.ok(!!c.account, `set-up needs ${c.app} connected in this workspace`)
    const a: Record<string, Answer> = {}
    for (const f of c.fields) {
      // a field shown only for another choice (Slack's channel list once "Send to" is a person) is never seen, so never filled
      const now = { ...(c.given ?? {}), ...Object.fromEntries(Object.entries(a).map(([k, v]) => [k, v.value])) }
      if (f.when && whenKeys(f.when).every(k => now[k] !== undefined) && !shows(f.when, now)) continue
      let got = f.suggest
      if (!got) {
        let opts = f.options ?? []
        if (f.fromAccount) {
          const chosen = { ...(c.given ?? {}), ...Object.fromEntries(f.needs.map(k => [k, a[k]?.value ?? c.given?.[k]])) }
          const o = await t.post<{ options: { label: string; value: unknown }[]; error?: string }>("automations/options", { app: c.app, key: c.key, field: f.key, chosen })
          opts = o.options
          if (!opts.length && f.required) t.ok(false, `no choices for ${c.app} ${f.key}: ${o.error ?? "empty"}`)
        }
        const preferred = prefer(c, f, opts)
        // the caller named what to pick and the card does not offer it: fail, never another of the person's things
        if (preferred && !preferred.length && f.required) t.ok(false, `the card offers no ${c.app} ${f.key} named as the case says (${opts.length} other choices; none picked)`)
        // a checklist with no rule from the caller: a sheet's columns the first three, anything else one (P202: the first
        // three HubSpot stages and three calendars were ticked where the words named one)
        const picked = preferred ?? (f.kind === "multi" && /column/i.test(f.key) ? opts.slice(0, 3) : opts.slice(0, 1))
        if (picked.length) got = f.kind === "multi" ? { value: picked.map(x => x.value), label: picked.map(x => x.label).join(", ") } : { value: picked[0].value, label: picked[0].label }
      }
      // a box asking who they are gets their own address, the card's account, as a person would type it (10 Dec: A01 and A09
      // got "Test", and A09's plan searched mail from "Test" and emailed "Test")
      const own = /user are you|your (e-?mail|address)/i.test(f.label ?? "") ? /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.exec(c.account ?? "")?.[0] : undefined
      if (!got && own && f.kind === "text") got = { value: own, label: own }
      // a required box with nothing to pick: typed, as a person would (manager, 23 Nov: the live check sent it empty); said in
      // the log, since a plan built on "Test" can still be graded right (A09, 10 Dec)
      if (!got && f.required && (f.kind === "text" || f.kind === "number") && !f.when) {
        got = f.kind === "number" ? { value: 1, label: "1" } : { value: "Test", label: "Test" }
        console.log(`[fill] typed ${got.label} into ${c.app} ${f.key} ("${(f.label ?? "").slice(0, 60)}"): nothing to pick and no suggestion`)
      }
      if (got) a[f.key] = got
    }
    answers[String(i)] = a
  }
  await t.post(`automations/drafts/${draft}/setup`, { answers })
  return true
}
