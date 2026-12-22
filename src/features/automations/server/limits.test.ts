import test from "node:test"
import assert from "node:assert/strict"
import { asksAboutOurLimits } from "./limits"

test("P164: a question about the test limit is ours, not the person's", () => {
  for (const q of ["Could you ask Captain to reset the test limit so I can verify the automation?\n- The limit is reset, carry on", "The test limit is blocking verification. Reset it?", "I have no tests left, can you raise the credit limit?", "Please reset the cap on tries", "Could you ask Captain to fix the row-number validation, then tell me when it's fixed?", "Please fix the check so I can test it", "Tell me when it is fixed"]) assert.ok(asksAboutOurLimits(q), q)
})
test("a question about their job is not", () => {
  for (const q of ["Which column holds the employee's email?", "Should it send the Slack message to you or to the employee?", "Do you want the sheet limited to the last 30 days?", "Could you submit a test leave request so I can check its answers?", "Is the email address in the form's second question?", "Which row of the sheet should it update?", "Should the row be fixed to the first one?"]) assert.ok(!asksAboutOurLimits(q), q)
  assert.ok(!asksAboutOurLimits(undefined))
})
