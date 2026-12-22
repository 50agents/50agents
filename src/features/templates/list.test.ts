import { test } from "node:test"
import assert from "node:assert/strict"
import { JOBS, STARTS, TEMPLATES, message, startPath } from "./list"

test("every template is whole, with a unique key and a known job", () => {
  const jobs = new Set(JOBS.map(j => j.key))
  assert.equal(new Set(TEMPLATES.map(t => t.key)).size, TEMPLATES.length)
  for (const t of TEMPLATES) {
    assert.ok(jobs.has(t.job), t.key)
    assert.ok(t.title && t.does && t.ask, t.key)
    assert.equal(t.kind === "app", !!t.recipe, t.key)
    for (const a of t.apps) assert.ok(a.serviceId && a.icon.startsWith("https://"), `${t.key} ${a.name}`)
  }
})

test("words follow the house rules", () => {
  assert.doesNotMatch(JSON.stringify(TEMPLATES), /—|ViaSocket|workflow|trigger|token|LLM/)
})

test("a tap sends the ask, fitted to the business unless it is a one-off", () => {
  const keep = TEMPLATES.find(t => t.kind === "normal")!
  const once = TEMPLATES.find(t => t.kind === "once")!
  assert.match(message(keep), /Fit it to my business\.$/)
  assert.equal(message(once), once.ask)
  assert.match(startPath(keep), /^\/chief\/new\?draft=[^&]+$/) // fills the box only: a URL never sends (21 Nov)
})

test("Onboarding's starts come from the list, in its shape and order", () => {
  assert.deepEqual(STARTS.map(s => s.key), ["email", "website", "prices", "leads"])
  for (const s of STARTS) for (const k of ["ask", "gets", "icon", "key", "needs"]) assert.ok(k in s, `${s.key} lacks ${k}`)
  assert.equal(STARTS.find(s => s.key === "leads")?.kind, "app")
})
