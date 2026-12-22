import { test } from "node:test"
import assert from "node:assert/strict"
import { promptSizes } from "./sizes"
import { tracer, tracesOf } from "./trace"

// Cost step A: each part of Captain's call is measured in characters, sizes only, and kept on the answer's trace.
const parts = { more: "\n\nMore tools: x", live: "\n\nThis message:\n- now", state: "STATE", said: "", stopped: "", ledger: "LEDGER!", id: "\n\nid", elsewhere: "ELSE", ways: undefined, mine: "" }
const core = "Core rules. ", widgets = "Widgets: put each in its own fenced block, exactly like this: …", lent = "AGENTS PROMPT\n\nTASKS PROMPT"
const base = `${core}${widgets}\n\nThe workspace now:\n${lent}`
const prompt = `${base}${parts.more}${parts.live}${parts.state}${parts.elsewhere}${parts.ledger}${parts.id}`

test("each part is counted, the modules one by one, and the parts add up to the whole prompt", () => {
  const s = promptSizes({ prompt, base, lent, parts, sections: [{ id: "agents", text: "AGENTS PROMPT" }, { id: "tasks", text: "TASKS PROMPT" }, { id: "templates", text: "DROPPED TO FIT" }], tools: [{ name: "a", description: "d", url: "https://x/hooks/a", headers: { "x-50agents-hook": "secret" }, fields: { q: { type: "string" } } }], message: "hello" })
  assert.equal(s.core, core.length)
  assert.equal(s.widgets, widgets.length)
  assert.deepEqual(s.byModule, { agents: 13, tasks: 12 }, "a module fitPrompt dropped is not counted")
  assert.equal(s.modules, "\n\nThe workspace now:\n".length + lent.length)
  assert.equal(s.ways, 0); assert.equal(s.ledger, 7); assert.equal(s.message, 5); assert.equal(s.tools, JSON.stringify([{ name: "a", description: "d", fields: { q: { type: "string" } } }]).length, "url and headers are not what the model reads")
  const sum = s.core + s.widgets + s.modules + s.more + s.live + s.mine + s.state + s.elsewhere + s.ways + s.said + s.stopped + s.ledger + s.id
  assert.equal(sum, s.total)
})

test("a prompt with no modules' part still measures, and the trace keeps the sizes with no text", () => {
  const s = promptSizes({ prompt: "Core only", base: "Core only", lent: "", parts: { ...parts, more: "", live: "", state: "", ledger: "", id: "", elsewhere: "" }, sections: [], tools: [], message: "" })
  assert.equal(s.core, 9); assert.equal(s.widgets, 0); assert.equal(s.modules, 0)
  const t = tracer("chief-sizes-test-1", null, () => 0, s)
  t.end("answered")
  const kept = tracesOf(new Set(["chief-sizes-test-1"]))[0]
  assert.deepEqual(kept.sizes, s)
  assert.ok(!JSON.stringify(kept.sizes).includes("Core only"), "sizes only, never the text")
})
