// A cheaper builder turn (job 2, 27 Nov): the history notes come out of the rules, and a new build's first turn goes out
// lean. Sizes are pinned so a prompt that grows back is seen.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { it } from "node:test"
import assert from "node:assert/strict"
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "turncost-"))
process.env.WORKSPACE_ID ??= "ws-test-turncost"
const { migrate } = await import("@/server/db")
const S = await import("./store")
migrate("automations", S.MIGRATIONS)
const { prompt, TOOL_NAMES, NO_CALL } = await import("./builder")
const { withoutNotes } = await import("./turncost")

const words = { name: "Test turn", job: "Every weekday at 9:00, send me a Slack DM saying good morning", steps: ["Every weekday at 9:00", "Send me a Slack DM"], instructions: "DM me on Slack: Good morning.", apps: ["slack"], schedule: "weekdays 09:00" }
const ctx = { owners: ["me@example.com"], tz: "Asia/Kolkata", apps: ["Slack (slack)"], facts: [], examples: ['"an old job": {"starts":[]}'], automations: [] }

it("withoutNotes takes out the notes for people and keeps every rule and JSON example", () => {
  assert.equal(withoutNotes("Ask only through setup (round 2, 18 Nov: an approval question). Next."), "Ask only through setup. Next.")
  assert.equal(withoutNotes('Never decide (20 Nov: "I dont want any assumptions"). Ask.'), "Never decide. Ask.")
  assert.equal(withoutNotes("Not clear which app (D349, 27 Nov): ask."), "Not clear which app: ask.")
  // brackets that say what to do stay: no date or decision number, or JSON inside
  for (const keep of ['options (a list, never inside the question)', 'a start ({"type":"call"}, 22 Nov)', "read 25 items (viaSocket stops a step after 58 seconds)"])
    assert.equal(withoutNotes(keep), keep)
})

it("the full rules lose only notes: every rule line is still there", () => {
  const full = prompt(words, true, ctx), lean = withoutNotes(full)
  assert.ok(lean.length < full.length)
  const rules = (t: string) => t.split("\n").filter(l => l.startsWith("- ")).length
  assert.equal(rules(lean), rules(full))
  for (const must of ["The plan's shape:", "One whole day", "A read step asks for 25", "Since the last run", "an old job"]) assert.ok(lean.includes(must), must)
})

it("the first turn's rules keep what choosing apps and cards needs, and leave the plan-writing rules for later turns", () => {
  const full = withoutNotes(prompt(words, true, ctx)), first = withoutNotes(prompt(words, false, ctx))
  for (const must of ["- setup {", "- ask_person {", "How to work", "Starts: ", "Never decide for the person", "Use only the apps the words name", "Build only what the words ask", "Test turn", "Asia/Kolkata", "me@example.com"]) assert.ok(first.includes(must), must)
  for (const gone of ["The plan's shape:", "One whole day", "A read step asks for 25", "Dates come from the window", "an old job"]) assert.ok(!first.includes(gone), gone)
  console.log(`rules: full ${prompt(words, true, ctx).length} chars, without notes ${full.length}, first turn ${first.length}`)
  assert.ok(first.length < full.length * 0.7, `first turn ${first.length} of ${full.length}`)
})

it("both rules say the listed tools are available and never that it has none (P133 follow-up, 28 Nov: live, two turns answered 'the required automation tools aren't available here')", () => {
  assert.deepEqual(TOOL_NAMES, ["find_apps", "app_actions", "read_action", "real_event", "try_read", "write_plan", "lesson", "setup", "make", "ask_person", "done"])
  for (const rules of [prompt(words, true, ctx), prompt(words, false, ctx)]) {
    assert.match(rules, /all available now/)
    assert.match(rules, /Never open a link or a web page/)
    assert.doesNotMatch(rules, /you have no (web browser|tools?)/i)
  }
  // the nudge after a turn with no call names every tool
  assert.match(NO_CALL, /all available/)
  for (const t of TOOL_NAMES) assert.ok(NO_CALL.includes(t), t)
})
