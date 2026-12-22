import test from "node:test"
import assert from "node:assert/strict"
import { fakeValue, wantedKeys, withAnswers } from "./made-entry"
import { isHollow } from "./progress"
import type { Plan } from "./plan"

const plan = { steps: [{ name: "details", type: "ai", say: "Read the submitted answers", ask: "Extract the employee name, email, start date, end date and a message", from: ["event.Answers"], out: [{ key: "name", say: "" }, { key: "email", say: "" }, { key: "start_date", say: "" }, { key: "end_date", say: "" }, { key: "all_details", say: "" }] }, { name: "log", type: "action", say: "Add the row", app: "google-sheets", action: "Add_New_Row_to_Sheet", fields: {} }] } as unknown as Plan
const SAMPLE = { event_type: "form_response", form: "Test seasoned leave form", Answers: {}, note: "This is the sample response of original data." }

test("P164 rerun 4: viaSocket's Typeform sample gets made-up answers for what the details step reads, so the test is not skipped", () => {
  assert.equal(isHollow(SAMPLE), false) // the old guard did not see it: the sample holds the form's own words
  const out = withAnswers(plan, SAMPLE) as { Answers: Record<string, string>; form: string }
  assert.deepEqual(out.Answers, { name: "Test Employee", email: "test.employee@example.com", start_date: "2026-12-15", end_date: "2026-12-16" })
  assert.equal(out.form, "Test seasoned leave form")
})
test("which keys, and what values", () => {
  assert.deepEqual(wantedKeys(plan), ["name", "email", "start_date", "end_date"]) // all_details means everything
  assert.equal(fakeValue("Reason"), "Test request, made up for the test")
  assert.equal(fakeValue("employee_phone"), "+91 90000 00000")
  assert.equal(fakeValue("amount"), "100")
  assert.equal(fakeValue("team"), "Test team")
})
test("nothing read from the event, or no object, leaves it as it is", () => {
  const none = { steps: [{ name: "log", type: "action", say: "x", app: "a", action: "b", fields: {} }] } as unknown as Plan
  assert.equal(withAnswers(none, SAMPLE), SAMPLE)
  assert.equal(withAnswers(plan, null), null)
  const keeps = { Answers: { name: "Asha" } }
  assert.deepEqual((withAnswers(plan, { ...SAMPLE, ...keeps }) as { Answers: Record<string, string> }).Answers.name, "Asha") // what the entry already has stays
})
