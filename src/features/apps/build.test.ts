// Build sessions: what is open, what each answer shows, merging changes. Run with `npm test`.
import { test } from "node:test"
import assert from "node:assert/strict"
import { byHand, cleanChoices, covers, lines, merge, openSlots, peopleOf, shownParts, slotsOf, stepsOf, MAX_QUESTIONS, type Session } from "./build"
import { recipeOf } from "./recipes"

const fresh = (): Session => ({ id: "build-1", chat: null, recipe: null, name: "", ask: "", facts: [], draft: null, status: "understanding", note: null })

test("every needed question is asked, nothing filled in silently; the recipe's own parts show at once", () => {
  let s = merge(fresh(), { ask: "Track my leads and follow up", recipe: "leads" })
  assert.equal(s.name, "Leads")
  assert.deepEqual(openSlots(s).map(x => x.key), ["people", "source", "follow"])
  assert.ok(shownParts(s).has("list") && shownParts(s).has("view:pipeline") && !shownParts(s).has("duty:bring_in"))
  s = merge(s, { answers: { source: "Emails to me" }, tapped: true })
  assert.ok(shownParts(s).has("duty:bring_in"))
  s = merge(s, { answers: { people: "Just me" }, tapped: true })
  assert.deepEqual(openSlots(s).map(x => x.key), ["follow"]) // D212: still asked, never guessed
  assert.ok(!s.facts.some(f => f.from === "usual"))
})

test("a vague ask never skips straight to a plan: what it is for, then the apps; an answer can pick the recipe", () => {
  let s = merge(fresh(), { ask: "make me an app for my busines" })
  assert.deepEqual(openSlots(s).map(x => x.key), ["what", "people", "record", "stages", "in", "out"])
  s = merge(s, { answers: { what: "Leads and customers" }, tapped: true })
  assert.equal(s.recipe, "leads"); assert.equal(s.name, "Leads")
  assert.deepEqual(openSlots(s).map(x => x.key), ["people", "source", "follow"])
  assert.deepEqual(openSlots(merge(fresh(), { ask: "my bakery orders", answers: { what: "Something else" }, tapped: true })).map(x => x.key), ["people", "record", "stages", "in", "out"])
})

test("their own words fill a slot without using a question; Captain's guesses are dropped", () => {
  // live, 13 Nov: "follow up til they reply" came as "Yes, after I approve each one"; "QuickBooks" as "My accounting app"
  const b = merge(fresh(), { ask: "trak my leeds and folow up til they reply", recipe: "leads", answers: { follow: "Yes, after I approve each one" }, facts: ["Each follow-up requires approval"] })
  assert.deepEqual(openSlots(b).map(x => x.key), ["people", "source", "follow"])
  assert.equal(b.facts.length, 0)
  const c = merge(fresh(), { ask: "Build me an app to collect unpaid invoices in INR. I use Gmail and QuickBooks.", recipe: "invoices", answers: { tools: "Gmail and QuickBooks", currency: "INR", where: "My accounting app" } })
  assert.deepEqual(c.facts.map(f => f.slot).sort(), ["currency", "where"]) // `tools` is now where items come from: the recipe's `where`
  assert.deepEqual(openSlots(c).map(x => x.key), ["people", "remind"]) // their words settled two; the rest are asked
  const d = merge(merge(fresh(), { ask: "track my leads", recipe: "leads" }), { answers: { source: "My website form" }, said: "mostly from the webiste" })
  assert.equal(d.facts.find(f => f.slot === "source")?.value, "My website form") // a typo in their words still counts
})

test("evidence fills a slot with its source; a new answer replaces it; retract reopens", () => {
  let s = merge(fresh(), { ask: "leads", recipe: "leads", evidence: [{ slot: "source", text: "Website form emails in Gmail (14 in 30 days)", source: "Gmail" }] })
  assert.equal(s.facts[0].from, "evidence"); assert.equal(s.facts[0].source, "Gmail")
  s = merge(s, { answers: { source: "A spreadsheet" }, tapped: true })
  assert.equal(s.facts.filter(f => f.slot === "source").length, 1)
  assert.equal(s.facts.find(f => f.slot === "source")!.from, "you")
  s = merge(s, { retract: [s.facts[0].id] })
  assert.ok(openSlots(s).some(x => x.key === "source"))
})

test("the person's own 'use these' tap takes every default; Captain can't; an unknown recipe has no slots", () => {
  const s = merge(merge(fresh(), { ask: "leads", recipe: "leads" }), { usual: true, tapped: true })
  assert.deepEqual(openSlots(s), [])
  assert.deepEqual(s.facts.map(f => f.slot).sort(), ["follow", "people", "source"])
  assert.equal(merge(fresh(), { ask: "leads", recipe: "leads", usual: true }).facts.length, 0)
  assert.deepEqual(openSlots(merge(fresh(), { ask: "a bakery's cake orders", recipe: "nope" })).map(x => x.key), ["what", "people", "record", "stages", "in", "out"])
})

test("the plan check: a named source the plan has no way in for is caught", () => {
  const leads = recipeOf("leads")!.spec
  assert.ok(covers(leads, "Website form")) // a Source option, and Closer's bring-in names the website form
  assert.ok(!covers(leads, "Instagram DMs"))
  const withIg = structuredClone(leads); withIg.lists[0].fields.find(f => f.key === "source")!.options!.push("Instagram")
  assert.ok(!covers(withIg, "Instagram DMs")) // an option is a label, not a way in
  withIg.crew![0].duties.push({ key: "ig", title: "Brings in leads from Instagram DMs", does: "Read new Instagram DMs and add each new lead.", starts: { on: "schedule", days: ["mon"], time: "09:00" }, apps: ["instagram"], asks: [] })
  assert.ok(covers(withIg, "Instagram DMs"))
  const noForm = structuredClone(leads); noForm.crew![0].duties = noForm.crew![0].duties.filter(d => d.key !== "bring_in")
  assert.ok(!covers(noForm, "My website form"))
})

test("only a vague ask is asked what it is for; a clear one goes straight to the apps they use", () => {
  assert.deepEqual(openSlots(merge(fresh(), { ask: "i run a small bakery. track stock of flour sugar etc and tell me when to reorder" })).map(x => x.key), ["people", "record", "stages", "in", "out"])
  assert.deepEqual(openSlots(merge(fresh(), { ask: "make me an app for my busines" })).map(x => x.key), ["what", "people", "record", "stages", "in", "out"])
})

test("an answer in any shape is read, never thrown on (live, 13 Nov: tools sent as a list)", () => {
  const s = merge(fresh(), { ask: "invoices in INR, I use Gmail and QuickBooks", recipe: "invoices", answers: { in: ["Gmail", "QuickBooks"], currency: "INR", people: { bad: 1 } } as unknown as Record<string, string>, facts: [42 as unknown as string] })
  assert.equal(s.facts.find(f => f.slot === "where")?.value, "Gmail and QuickBooks") // `in` on a recipe is its own slot for it
  assert.ok(!s.facts.some(f => f.slot === "people"))
})

const cake = "Cake orders for my home bakery: customers message me, I bake and deliver"
test("an off-recipe ask gets the six fields in order minus what its words settle; at most 6 questions, ever", () => {
  const s = merge(fresh(), { ask: cake })
  assert.deepEqual(openSlots(s).map(x => x.key), ["people", "record", "stages", "in", "out"]) // For is their ask: shown as a confirmed line, never asked
  assert.deepEqual(lines(s).map(x => x.key), ["for"])
  // their own words settle some: only grounded answers count (free words)
  const w = merge(fresh(), { ask: cake, said: "my team uses it, orders come in on whatsapp", answers: { people: "Me and my team", in: "WhatsApp", stages: "Ordered, Baking, Delivered" } })
  assert.deepEqual(openSlots(w).map(x => x.key), ["record", "stages", "out"]) // "Ordered, Baking, Delivered" is not in their words: still asked
  assert.equal(w.facts.find(f => f.slot === "people")?.from, "you")
  for (const ask of ["leads", "make me an app", cake, "Track my leads and follow up"]) for (const recipe of [undefined, "leads", "requests", "invoices"] as const)
    assert.ok(slotsOf(merge(fresh(), { ask, recipe })).length <= MAX_QUESTIONS)
  assert.equal(MAX_QUESTIONS, 6)
})

test("choices made for the ask replace the plain ones; code keeps the fields, caps 60 characters, adds Something else; a recipe keeps its own when there are none", () => {
  const long = "x".repeat(80)
  const got = cleanChoices([
    { key: "stages", choices: ["Ordered, Baking, Ready, Delivered", "Ordered \u2014 Baked", long, "Something else", "e", "f"], usual: "Ordered, Baking, Ready, Delivered" },
    { key: "nope", choices: ["a", "b"], usual: "a" },
    { key: "people", choices: ["only one"], usual: "only one" },
    { key: "in", choices: ["WhatsApp", "Instagram"], usual: "not among them" },
  ], ["people", "stages", "in"])
  assert.deepEqual(Object.keys(got).sort(), ["in", "stages"]) // an unasked key and a question with under 2 choices are dropped
  assert.equal(got.stages.choices.length, 5) // 4 + Something else
  assert.equal(got.stages.choices.at(-1), "Something else")
  assert.ok(got.stages.choices.every(c => c.length <= 60) && !got.stages.choices.some(c => /[\u2013\u2014]/.test(c)))
  assert.equal(got.in.usual, "WhatsApp") // the usual is always one of the choices
  let s = merge(fresh(), { ask: cake }); s = { ...s, options: got }
  assert.deepEqual(slotsOf(s).find(x => x.key === "stages")!.choices.slice(0, 1), ["Ordered, Baking, Ready, Delivered"])
  assert.deepEqual(slotsOf(s).find(x => x.key === "record")!.choices.includes("A name and notes"), true) // no choices made for it: the plain ones
  const lead = merge(fresh(), { ask: "Track my leads and follow up", recipe: "leads" })
  assert.deepEqual(slotsOf(lead).find(x => x.key === "source")!.choices, ["Emails to me", "My website form", "A spreadsheet", "I add them by hand"])
})

test("Skip and Use the usual mark usual (only on their tap); Something else is no answer; every field has its line with its source", () => {
  let s = merge(fresh(), { ask: cake })
  s = merge(s, { skip: ["people"] }); assert.equal(s.facts.length, 0) // not their tap
  s = merge(s, { skip: ["people"], tapped: true })
  assert.deepEqual(s.facts.map(f => [f.slot, f.from, f.asked]), [["people", "usual", true]])
  s = merge(s, { answers: { record: "Something else" }, tapped: true }); assert.ok(!s.facts.some(f => f.slot === "record")) // said in words instead
  s = merge(s, { answers: { record: "A name, an amount, a date and notes", stages: "Ordered, Baking, Ready, Delivered" }, tapped: true })
  s = merge(s, { usual: true, tapped: true })
  assert.deepEqual(openSlots(s), [])
  assert.deepEqual(s.facts.filter(f => f.from === "usual").map(f => f.slot).sort(), ["in", "out", "people"])
  assert.deepEqual(lines(s).map(x => [x.key, x.from]), [["for", "you"], ["people", "usual"], ["record", "you"], ["stages", "you"], ["in", "usual"], ["out", "usual"]])
  assert.deepEqual(stepsOf("Ordered, Baking, then ready"), ["Ordered", "Baking", "Ready"])
  assert.deepEqual(peopleOf(s.facts), [{ name: "Just me", sees: "" }])
})

test("by hand is covered without a duty; a source that needs one still is not", () => {
  const leads = recipeOf("leads")!.spec
  for (const x of ["By hand", "I add them by hand", "typed in myself", "manually"]) { assert.ok(byHand(x), x); assert.ok(covers(leads, x), x) }
  assert.ok(!byHand("Instagram DMs") && !covers(leads, "Instagram DMs"))
  const noDuties = structuredClone(leads); noDuties.crew = []
  assert.ok(covers(noDuties, "By hand"))
})

test("a recipe ask keeps the stages the person named (live 26 Nov: the requests recipe replaced new, doing, done)", () => {
  const ask = "Track customer requests with stages new, doing, done. I add them by hand."
  const s = merge(fresh(), { ask, recipe: "requests", answers: { stages: "new, doing, done" } })
  const f = s.facts.find(x => x.slot === "stages")
  assert.ok(f, "their stages are kept as a fact")
  assert.equal(f!.from, "you")
  assert.ok(!openSlots(s).some(x => x.key === "stages"), "and never asked again")
})

test("lines: the ask once, then one line per answered field in order; repeats dropped; facts with no field never listed", () => {
  let s = merge(fresh(), { ask: cake })
  s = merge(s, { answers: { people: "Me and my team", in: "WhatsApp" }, tapped: true })
  const extra = { ...s, facts: [...s.facts, { id: "f-x", slot: undefined, text: "Clients get a reminder the day before", value: undefined, from: "you" }, { id: "f-y", slot: undefined, text: "Clients get a reminder the day before", value: undefined, from: "you" }] } as typeof s
  assert.deepEqual(lines(extra).map(x => x.key), ["for", "people", "in"])
  const dup = { ...s, facts: s.facts.map(f => f.slot === "people" ? { ...f, value: "  CAKE orders for my home bakery: customers message me, I bake and deliver! " } : f) }
  assert.deepEqual(lines(dup).map(x => x.key), ["for", "in"]) // same words as the ask: said once
})


// ---- apps-src1 ----
test("fact ids stay unique when a replaced fact leaves a gap (live 26 Nov: two facts were f7)", () => {
  let s: Session = { id: "b", chat: null, recipe: null, name: "", ask: "Track cake orders that come in from my website form", facts: [], draft: null, status: "understanding", note: null }
  s = merge(s, { facts: ["cake orders from my website form"], answers: { people: "Me", record: "One cake order" }, tapped: true })
  s = merge(s, { answers: { people: "Me and Sam" }, tapped: true }) // replaces: the old id leaves a gap
  s = merge(s, { answers: { stages: "New, Baked" }, evidence: [{ text: "Status: New", source: "Sheets" }], tapped: true })
  const ids = s.facts.map(f => f.id)
  assert.equal(new Set(ids).size, ids.length, ids.join(","))
})

test("answers are grounded in the person's own words as well as Captain's trimmed ask: out is settled, only stages is asked", () => {
  const ask = "An app called Test apps-1d2d salon for my salon: clients book appointments, and my 4 stylists see their day."
  const words = "I want an app called Test apps-1d2d salon for my salon: clients book appointments, my 4 stylists see their day, and clients get a reminder the day before."
  const base: Session = { id: "b", chat: null, recipe: null, name: "", ask, facts: [], draft: null, status: "understanding", note: null }
  const answers = { people: "Me and my 4 stylists", record: "A client, a time, a stylist and notes", in: "Clients book appointments", out: "Reminder sent in advance" }
  const without = merge(base, { answers })
  assert.ok(openSlots(without).some(x => x.key === "out"), "the trimmed ask alone does not settle out")
  const withWords = merge(base, { answers, words })
  assert.deepEqual(openSlots(withWords).map(x => x.key), ["stages"], openSlots(withWords).map(x => x.key).join(","))
  assert.equal(withWords.ask, ask) // Captain's ask stays for display
  assert.equal(withWords.words, words)
})
