// The review's checks and the add-ons library. Run with `npm test`.
import { test } from "node:test"
import assert from "node:assert/strict"
import { reviewChecks } from "./review"
import { addonsFor } from "./addons"
import { apply } from "./ops"
import { RECIPES, recipeOf } from "./recipes"
import type { Rec } from "./spec"

const rec = (id: number, data: Record<string, unknown>): Rec => ({ id, list: "leads", data, createdAt: "", updatedAt: "", source: null })

test("checks: a member that emails needs emails; members built and working; records with no stage", () => {
  const s = structuredClone(recipeOf("leads")!.spec)
  const recs = [rec(1, { name: "A", stage: "Contacted" }), rec(2, { name: "B", stage: "Contacted", email: "b@x.co" }), rec(3, { name: "C" })]
  const out = reviewChecks(s, recs, [{ key: "closer", name: "Closer", built: true, failing: true }, { key: "scout", name: "Scout", built: false, failing: false }])
  const bad = out.filter(c => !c.ok).map(c => c.text)
  assert.ok(bad.includes("Closer can't email 1 lead: no email"), bad.join(" | "))
  assert.ok(bad.includes("Closer's last runs did not work"))
  assert.ok(bad.includes("Scout is not made yet"))
  assert.ok(bad.includes("1 lead has no stage"), bad.join(" | "))
  assert.ok(out.some(c => c.ok))
})

test("every add-on that fits a recipe applies cleanly, and fits it no more once added", () => {
  for (const r of RECIPES) {
    for (const a of addonsFor(r.spec)) {
      const { spec } = apply(r.spec, a.ops(r.spec)!)
      assert.ok(!addonsFor(spec).some(x => x.key === a.key), `${a.key} still fits ${r.key} after adding it`)
    }
  }
  const leads = addonsFor(recipeOf("leads")!.spec).map(a => a.key)
  assert.ok(leads.includes("lost_reasons") && leads.includes("score") && !leads.includes("reply_reader"), leads.join(",")) // Closer already notices replies
})

test("a new duty joins someone of its kind; the crew never grows past its limits", async () => {
  const { addonOf } = await import("./addons")
  const s = recipeOf("leads")!.spec
  const { spec } = apply(s, addonOf("score")!.ops(s)!)
  assert.equal(spec.crew!.length, 2, "no new member for a small job")
  assert.ok(spec.crew!.find(m => m.key === "closer")!.duties.some(d => /score/i.test(d.title)))
  // a fourth duty for Closer is its last; a fifth of that kind makes a new member, and a fourth member is refused
  const more = (t: string) => ({ op: "add_duty" as const, member: JSON.stringify({ kind: "agent", title: t, does: "Do it.", apps: [], asks: [], starts: { on: "added", list: "leads" } }) })
  const { spec: s5 } = apply(spec, [more("Fifth one")])
  assert.equal(s5.crew!.length, 3)
  assert.throws(() => apply(s5, [more("Sixth"), more("Seventh"), more("Eighth"), more("Ninth")]), /crew is full/)
})

test("an add-on says what it changes before it is added, in the person's words", async () => {
  const { addonChanges, addonOf } = await import("./addons")
  const s = recipeOf("leads")!.spec
  const lost = addonChanges(s, addonOf("lost_reasons")!)!
  assert.ok(lost.some(c => /Lost reason/.test(c)) && lost.some(c => /the view /.test(c)) && !lost.some(c => /screen/.test(c)), lost.join(" | "))
  const score = addonChanges(s, addonOf("score")!)!
  assert.ok(score.some(c => /^Closer now also: scores each new lead/.test(c)), score.join(" | ")) // who takes the job, no one new
  const weekly = addonChanges(s, addonOf("weekly_summary")!)!
  assert.ok(weekly.some(c => /^Asks you first: posting in slack/i.test(c)), weekly.join(" | "))
})

test("a duty that sends to people asks first: read from what it does; added for the model when left out; checked", async () => {
  const { sendsOut, check } = await import("./spec")
  const duties = RECIPES.flatMap(r => (r.spec.crew ?? []).flatMap(m => m.duties))
  const by = (k: string) => duties.find(d => d.key === k)!
  assert.deepEqual(["bring_in", "replies", "research", "sort"].filter(k => sendsOut(by(k))), [])
  assert.deepEqual(["follow_up", "reply", "remind"].filter(k => !sendsOut(by(k))), [])
  const s = recipeOf("leads")!.spec
  const { spec } = apply(s, [{ op: "add_duty", member: JSON.stringify({ kind: "agent", title: "Thanks each new lead", apps: ["gmail"], asks: [], starts: { on: "added", list: "leads" }, does: "Send each new lead a short thank-you email." }) }])
  assert.deepEqual(spec.crew!.flatMap(m => m.duties).find(d => /thanks/i.test(d.title))!.asks, ["Sending any email"])
  const bad = structuredClone(s); bad.crew![0].duties.find(d => d.key === "follow_up")!.asks = []
  assert.ok(check(bad).some(e => /must ask first/.test(e)), check(bad).join(" | "))
})
