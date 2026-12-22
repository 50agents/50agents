import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { check, normalize, pathsOf, type Known, type Plan } from "./plan"

const mk = (step: Record<string, unknown>) => ({ steps: [step] }) as unknown as Plan
const fieldsOf = (p: Plan) => (p.steps[0] as unknown as { fields: Record<string, unknown> }).fields

describe("normalize", () => {
  it("turns bare values in an action's fields into {fixed}", () => {
    const p = normalize(mk({ name: "a", type: "action", fields: { s: "PICK", n: 25, b: true, z: null, l: ["a", "b"] } }))
    assert.deepEqual(fieldsOf(p), {
      s: { fixed: "PICK" }, n: { fixed: "25" }, b: { fixed: "true" }, z: { fixed: "" }, l: { fixed: '["a","b"]', json: true },
    })
  })

  it("leaves fields already {fixed}, {from} or {text} untouched", () => {
    const fields = { a: { fixed: "x" }, b: { from: "gist.line" }, c: { text: "Hi {event.name}" } }
    const p = normalize(mk({ name: "a", type: "action", fields: structuredClone(fields) }))
    assert.deepEqual(fieldsOf(p), fields)
  })

  it("leaves a set step's calc object alone and wraps a bare string value", () => {
    const p = normalize(mk({ name: "s", type: "set", values: { total: { count: "x" }, label: "hello" } }))
    assert.deepEqual((p.steps[0] as unknown as { values: unknown }).values, { total: { count: "x" }, label: { fixed: "hello" } })
  })

  it("does not throw on a plan with no steps array", () => {
    assert.doesNotThrow(() => normalize({} as Plan))
    assert.doesNotThrow(() => normalize({ steps: "nope" } as unknown as Plan))
  })

  it("lets check run on a field that was a bare string (the original crash)", () => {
    const known: Known = {
      actions: { googlesheets: { Add_Row: { fields: ["spreadsheet_Id", "values"], required: ["spreadsheet_Id"] } } },
      events: { "gmail:New_Email_Arrives": pathsOf({ subject: "x" }) },
    }
    const plan = {
      starts: [{ type: "event", app: "gmail", event: "New_Email_Arrives", say: "A new email arrives" }],
      title: { text: "{event.subject}" },
      steps: [{ name: "row", type: "action", say: "Add a row", app: "googlesheets", action: "Add_Row", fields: { spreadsheet_Id: "PICK" } }],
    } as unknown as Plan
    assert.doesNotThrow(() => check(normalize(plan), known))
  })
})
