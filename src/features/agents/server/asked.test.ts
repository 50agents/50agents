import { test } from "node:test"
import assert from "node:assert/strict"
import { kindAsked, startsOnEvent, watchedApp } from "./asked"

test("the kind the person named", () => {
  assert.equal(kindAsked("automation"), "automation")
  assert.equal(kindAsked("an automation"), "automation")
  assert.equal(kindAsked("AI agent"), "agent")
  assert.equal(kindAsked("browser agent"), "browser")
  assert.equal(kindAsked("app"), "app")
  for (const w of ["", "none", "unsure", "something"]) assert.equal(kindAsked(w), null, w)
})

test("an app event, not a schedule or a request", () => {
  for (const s of ["a new or changed row in the Lead Outreach sheet", "a new Stripe payment", "when an email arrives from a client", "each new order", "whenever a form is submitted", "a reply comes in"]) assert.equal(startsOnEvent(s), true, s)
  for (const s of ["every weekday at 8", "each Monday at 9:00", "every morning", "daily at 18:00", "only when the person asks", "when I ask", "", "on a schedule: Fridays at 6pm"]) assert.equal(startsOnEvent(s), false, s)
})

test("which app an AI agent watches for a new item", () => {
  assert.equal(watchedApp("a new customer email", ["gmail", "google-sheets"]), "gmail")
  assert.equal(watchedApp("a new row in my Google Sheets", ["gmail", "google-sheets"]), "google-sheets")
  assert.equal(watchedApp("a new deal", ["hubspot"]), "hubspot")
  assert.equal(watchedApp("a new deal", ["hubspot", "gmail"]), null)
  assert.equal(watchedApp("new email", []), null)
})

test("H4: Captain's model pick is kept only from the two it may choose", async () => {
  const { cleanSpec } = await import("./store")
  const base = { name: "Replies", job: "reply to mail", instructions: "Reply.", days: ["mon"], time: "09:00" }
  assert.equal((cleanSpec({ ...base, model: "gpt-5.6-luna" }) as { model?: string }).model, "gpt-5.6-luna")
  assert.equal((cleanSpec({ ...base, model: "claude-fable-5-1" }) as { model?: string }).model, undefined)
  assert.equal((cleanSpec(base) as { model?: string }).model, undefined)
})

test("a run's fallback model is real, never the same model, and gpt-6-luna falls to gpt-5.6-luna", async () => {
  const { MODELS, fallbackFor } = await import("./models")
  for (const m of MODELS) { const f = fallbackFor(m.id); if (f) assert.notEqual(f.id, m.id) }
  assert.equal(fallbackFor("gpt-6-luna")?.id, "gpt-5.6-luna")
})

test("D284: draft_agent's webhook is kept on the spec only when true", async () => {
  const { cleanSpec } = await import("./store")
  const base = { name: "Intake", job: "take leads", instructions: "Do it.", days: ["mon"], time: "09:00" }
  assert.equal((cleanSpec({ ...base, webhook: true }) as { webhook?: boolean }).webhook, true)
  assert.equal((cleanSpec(base) as { webhook?: boolean }).webhook, undefined)
})
