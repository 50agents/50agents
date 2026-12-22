// Activity's end-to-end journey: the week's recap answers from real rows, in shape, for this week and last.
import type { SmokeJourney } from "@/features/types"

type Recap = { since: string; until: string; done: number; failed: number; byWho: { name: string; done: number }[]; needs: { asked: number; answered: number; waiting: number } }

export default [
  { name: "the weekly recap answers for this week and last, and its numbers add up", run: async t => {
    for (const week of ["this", "last"]) {
      const r = await t.get<Recap>(`activity/recap?week=${week}`)
      t.ok(+new Date(r.since) < +new Date(r.until), `${week} week: since is not before until`)
      t.ok(r.byWho.reduce((n, w) => n + w.done, 0) === r.done, `${week} week: the people's numbers do not add up to Done`)
      t.ok(r.needs.answered + r.needs.waiting <= r.needs.asked, `${week} week: more answered and waiting than asked`)
    }
  } },
] satisfies SmokeJourney[]
