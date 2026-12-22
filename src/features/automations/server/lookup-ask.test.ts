// A lookup with nothing to search by is refused and the builder asks (P203, D416, 10 Dec): C04's plan searched HubSpot
// companies by a blank name and contacts by a missing id, because no viaSocket HubSpot action reads a deal's company or
// contact, and its test stopped at the filter before any lookup ran.
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import type { Plan, Step } from "./plan"
import { BLANK_NEXT, blankLookups, blankWords, tryReads } from "./trial"
import { CASES, gradeOf } from "../bench"

const start = { type: "event", app: "hubspot", event: "Deal_Stage_Changed", inputs: {}, say: "When a deal changes stage" } as const
const read = (name: string, action: string, fields: Record<string, unknown>, say = name): Step => ({ name, type: "action", say, app: "hubspot", action, fields } as never)
const send: Step = { name: "welcome", type: "action", say: "Email the contact a welcome", app: "gmail", action: "Send_Email", fields: { to: { from: "contact.email" }, subject: { fixed: "Welcome" } } } as never
const plan = (steps: Step[]): Plan => ({ starts: [start as never], title: { text: "{event.deal_name}" }, steps })
const event = { deal_id: "1", deal_name: "Hello", is_closed_won: false }
// HubSpot as C04 met it: the deal search finds nothing, a blank company name and a missing contact id are refused
const hubspot = (found: Record<string, unknown>) => async (_app: string, action: string, inputs: Record<string, unknown>) => {
  if (action === "Search_Company" && !String(inputs.Company_Name ?? "").trim()) throw new Error("value must be non-empty and non-blank, if specified {propertyName: 'name'}")
  if (action === "Find_Contact" && !String(inputs.contact_id ?? "").trim()) throw new Error("Enter a contact ID to search for.")
  return found[action] ?? []
}
const c04 = plan([
  read("deal", "Search_a_Deal", { name: { from: "event.deal_name" } }, "Find the deal"),
  read("company", "Search_Company", { Company_Name: { from: "deal.company_name" } }, "Find the associated company"),
  read("contact", "Find_Contact", { search_criteria: { fixed: "contact_id" }, contact_id: { from: "company.contact_id" } }, "Find the associated contact"),
  send,
])

describe("a lookup with nothing to search by (P203)", () => {
  it("names C04's company and contact lookups, after a deal search that found nothing", async () => {
    const tried = await tryReads(c04, { event, run: hubspot({}) })
    const b = blankLookups(c04, tried)
    assert.deepEqual(b.map(x => [x.step, x.field, x.why]), [["company", "Company_Name", "empty"], ["contact", "contact_id", "failed"]])
    assert.match(blankWords(b[0]), /"Find the associated company" has nothing to search by: its Company_Name comes from deal\.company_name, which was blank on the real data \("Find the deal" found nothing\)/)
    assert.match(BLANK_NEXT, /call ask_person with one plain question/)
  })
  it("names a lookup fed a path its source does not have, even when the lookup answers", async () => {
    const tried = await tryReads(c04, { event, run: hubspot({ Search_a_Deal: { results: [{ name: "Acme deal" }] }, Search_Company: [{ id: "9" }] }) })
    const b = blankLookups(c04, tried)
    assert.deepEqual(b.map(x => [x.step, x.why]), [["company", "no value"], ["contact", "failed"]])
  })
  it("leaves a chain that has its values alone", async () => {
    const tried = await tryReads(c04, { event, run: hubspot({ Search_a_Deal: { company_name: "Acme" }, Search_Company: { contact_id: "42", name: "Acme" }, Find_Contact: { email: "a@example.com" } }) })
    assert.deepEqual(blankLookups(c04, tried), [])
  })
  it("never counts the event, a set step or a text with words around its value", async () => {
    const p = plan([
      read("deal", "Search_a_Deal", { name: { from: "event.missing" } }),
      { name: "pick", type: "set", say: "Pick the name", values: { name: { from: "deal.name" } } } as never,
      read("company", "Search_Company", { Company_Name: { from: "pick.name" }, properties: { text: "name, {deal.nothing}" } }),
      send,
    ])
    const tried = await tryReads(p, { event, run: async () => [] })
    assert.deepEqual(blankLookups(p, tried), [])
  })
  it("leaves an optional filter that is blank while the lookup still answers", async () => {
    const p = plan([read("deal", "Search_a_Deal", { name: { from: "event.deal_name" } }), read("notes", "Get_Deal_Notes", { dealId: { fixed: "1" }, after: { from: "deal.since" } }), send])
    const tried = await tryReads(p, { event, run: async (_a, action) => (action === "Search_a_Deal" ? { name: "Hello" } : [{ note: "hi" }]) })
    assert.deepEqual(blankLookups(p, tried), [])
  })
})

describe("C04's grade expects the ask", () => {
  const c = CASES.find(x => x.id === "C04")!
  it("is right when the builder asks, wrong when it builds", () => {
    assert.equal(gradeOf(c, { answer: "", drafts: [{ id: "d", state: "asking", question: "HubSpot doesn't say which contact belongs to a deal. Which email should the welcome go to?" }] }).grade, "right")
    const built = gradeOf(c, { answer: "", drafts: [{ id: "d", state: "ready" }], plan: c04 })
    assert.equal(built.grade, "wrong")
    assert.match(built.why[0], /which company or contact belongs to a deal: it should ask/)
  })
  it("leaves the other cases as they were", () => {
    const c05 = CASES.find(x => x.id === "C05")!
    assert.equal(c05.expectsAsk, undefined)
    assert.equal(gradeOf(c05, { answer: "", drafts: [{ id: "d", state: "asking", question: "Which?" }] }).grade, "wrong")
  })
})
