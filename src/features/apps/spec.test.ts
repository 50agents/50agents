// The spec's checks, the app tools (ops) and the recipes. Run with `npm test`.
import { test } from "node:test"
import assert from "node:assert/strict"
import { check, clean, figure, meets, type AppSpec, type Rec } from "./spec"
import { apply } from "./ops"
import { RECIPES, recipeOf } from "./recipes"

const leads = () => structuredClone(recipeOf("leads")!.spec)

test("every recipe passes its checks", () => {
  for (const r of RECIPES) assert.deepEqual(check(r.spec), [], r.key)
})

test("check names what is wrong in plain words", () => {
  const s = leads()
  s.screens[0].parts = [{ type: "board", list: "leads", group: "email", card: ["nope"] }]
  const out = check(s)
  assert.ok(out.some(x => x.includes('"Email" must be choice')), out.join(" | "))
  assert.ok(out.some(x => x.includes('no field "nope"')), out.join(" | "))
  assert.deepEqual(check({ lists: [], screens: [], overview: [] } as AppSpec), ["An app needs at least one list."])
})

test("ops: add a money field and a total on the board, by label", () => {
  const s = leads()
  const { spec, did } = apply(s, [
    { op: "add_field", list: "Leads", label: "Budget", type: "money", currency: "inr" },
    { op: "change_screen", screen: "Pipeline", parts: JSON.stringify([{ type: "board", list: "Leads", group: "Stage", card: ["Company", "Budget"], total: "Budget" }]) },
  ])
  const f = spec.lists[0].fields.find(x => x.label === "Budget")!
  assert.equal(f.key, "budget"); assert.equal(f.currency, "INR")
  const board = spec.screens[0].parts[0] as { group: string; total?: string; card: string[] }
  assert.equal(board.group, "stage"); assert.equal(board.total, "budget"); assert.deepEqual(board.card, ["company", "budget"])
  assert.equal(did.length, 2)
  assert.equal(s.lists[0].fields.some(x => x.label === "Budget"), false, "the original is not touched")
})

test("ops: removing a field takes it out of every part, and a board grouped by it goes", () => {
  const { spec } = apply(leads(), [{ op: "remove_field", list: "leads", field: "Stage" }])
  assert.equal(spec.screens.some(sc => sc.key === "pipeline"), false)
  assert.ok(spec.overview.every(n => !n.where?.some(c => c.field === "stage")))
  assert.deepEqual(check(spec), [])
})

test("ops: all or nothing, with the reason", () => {
  assert.throws(() => apply(leads(), [{ op: "add_field", list: "leads", label: "Tier", type: "choice", options: ["A"] }]), /at least 2 options/)
  assert.throws(() => apply(leads(), [{ op: "change_field", list: "leads", field: "email", type: "number" }]), /without losing/)
  assert.throws(() => apply(leads(), [{ op: "remove_field", list: "leads", field: "name" }]), /stays/)
})

test("ops: a second list linked to the first", () => {
  const { spec } = apply(leads(), [{ op: "add_list", name: "Calls", one: "Call", fields: [{ label: "Topic", type: "text" }, { label: "Lead", type: "link", to: "Leads" }, { label: "When", type: "date" }] }])
  const calls = spec.lists.find(l => l.key === "calls")!
  assert.equal(calls.title, "topic")
  assert.equal(calls.fields[1].to, "leads")
  assert.throws(() => apply(spec, [{ op: "remove_list", list: "leads" }]), /links to Leads/)
})

const NOW = new Date("2026-11-12T10:00:00Z").getTime()
const rec = (data: Record<string, unknown>, createdAt = "2026-11-10T10:00:00Z"): Rec => ({ id: 1, list: "leads", data, createdAt, updatedAt: createdAt, source: null })

test("conditions and numbers", () => {
  assert.equal(meets(rec({ next_follow_up: "2026-11-11" }), [{ field: "next_follow_up", op: "before_today" }], NOW), true)
  assert.equal(meets(rec({ next_follow_up: "2026-11-13" }), [{ field: "next_follow_up", op: "before_today" }], NOW), false)
  assert.equal(meets(rec({}, "2026-11-01T00:00:00Z"), [{ field: "_created", op: "within_days", value: 7 }], NOW), false)
  assert.equal(meets(rec({ stage: "won" }), [{ field: "stage", op: "is", value: "Won" }], NOW), true)
  const recs = [rec({ stage: "New", value: 100 }), rec({ stage: "Won", value: 50 }), rec({ stage: "Lost", value: 7 })]
  assert.equal(figure({ label: "Open", list: "leads", sum: "value", where: [{ field: "stage", op: "not", value: "Won" }, { field: "stage", op: "not", value: "Lost" }] }, recs, NOW).value, 100)
  assert.equal(figure({ label: "All", list: "leads" }, recs, NOW).value, 3)
})

test("clean makes values fit their field", () => {
  const f = leads().lists[0].fields
  const by = (k: string) => f.find(x => x.key === k)!
  assert.equal(clean(by("value"), "$2,400"), 2400)
  assert.equal(clean(by("stage"), "won"), "Won")
  assert.throws(() => clean(by("stage"), "Hot"), /one of/)
  assert.equal(clean(by("email"), " A@B.co "), "a@b.co")
  assert.equal(clean(by("next_follow_up"), "2026-11-20"), "2026-11-20")
  assert.equal(clean(by("next_follow_up"), "03/11/2026"), "2026-11-03")
  assert.equal(clean(by("next_follow_up"), "11/25/2026"), "2026-11-25")
  assert.equal(clean(by("next_follow_up"), "28 Oct 2026"), "2026-10-28")
  assert.equal(clean(by("name"), ""), null)
})

test("views and conditions in plain words", async () => {
  const { viewWords, condWords } = await import("./spec")
  const s = leads()
  assert.equal(viewWords(s, s.screens[0]), "Leads by stage")
  assert.equal(viewWords(s, s.screens[1]), "Leads with a next follow-up, not Won or Lost, soonest first")
  assert.equal(viewWords(s, s.screens[2]), "Every lead, newest first")
  assert.equal(condWords(s.lists[0], [{ field: "_created", op: "within_days", value: 7 }]), "added in the last 7 days")
  const r = (d: string) => ({ id: 1, list: "leads", data: { next_follow_up: d }, createdAt: "", updatedAt: "", source: null })
  assert.equal(meets(r("2026-11-12"), [{ field: "next_follow_up", op: "by_today" }], NOW), true)
  assert.equal(meets(r("2026-11-12"), [{ field: "next_follow_up", op: "before_today" }], NOW), false)
})

test("a list's unique is accepted only when it is one of its fields", () => {
  const s = structuredClone(recipeOf("invoices")!.spec)
  assert.deepEqual(check(s), [])
  s.lists[0].unique = "nope"
  assert.deepEqual(check(s), ['List "Invoices": its id field "nope" is not one of its fields.'])
  delete s.lists[0].unique
  assert.deepEqual(check(s), [], "a spec without it is as it was")
})

test("P128: change_duty with an empty apps list keeps the duty's apps; a new or touched sending duty must name its app; an existing app is never failed by check(), only warned in the Review", async () => {
  const inv = () => structuredClone(recipeOf("invoices")!.spec)
  const s = inv(), title = s.crew![0].duties[0].title
  const out = apply(s, [{ op: "change_duty", field: title, member: JSON.stringify({ apps: [], does: "Remind each client politely after the person approves." }) } as never]).spec
  assert.deepEqual(out.crew![0].duties[0].apps, ["gmail"])
  assert.match(out.crew![0].duties[0].does, /after the person approves/)
  assert.deepEqual(apply(inv(), [{ op: "change_duty", field: title, member: JSON.stringify({ apps: ["outlook"] }) } as never]).spec.crew![0].duties[0].apps, ["outlook"])
  // an app already built with the shape (like a live app made before the rule): check() passes, the Review warns
  const old = inv(); old.crew![0].duties[0].apps = []
  assert.deepEqual(check(old), [])
  const { reviewChecks } = await import("./review")
  assert.ok(reviewChecks(old, [], []).some(c => !c.ok && /can't send for/.test(c.text)))
  // a change that touches that duty must give it its app; a change elsewhere goes through
  assert.throws(() => apply(structuredClone(old), [{ op: "change_duty", field: title, member: JSON.stringify({ does: "Remind each client." }) } as never]), /needs the app it sends with/)
  assert.deepEqual(apply(structuredClone(old), [{ op: "change_duty", field: title, member: JSON.stringify({ apps: ["gmail"] }) } as never]).spec.crew![0].duties[0].apps, ["gmail"])
  assert.doesNotThrow(() => apply(structuredClone(old), [{ op: "rename_member", field: "Collector", name: "Chaser" } as never]))
  // a new duty that asks before sending with no app is refused
  assert.throws(() => apply(inv(), [{ op: "add_duty", member: JSON.stringify({ kind: "agent", title: "Sends a thank you", does: "Send a thank you email to each paid client.", starts: { on: "schedule", days: ["mon"], time: "09:00" }, apps: [], asks: ["Sending any email"] }) } as never]), /needs the app it sends with/)
})
