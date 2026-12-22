import { test } from "node:test"
import assert from "node:assert/strict"
import { ON_DEMAND, elsewhereCount, guideIndex, readGuide, splitGuides } from "./guides"

// Cost step C: the guides Captain rarely needs become index lines; read_guide answers the module's own text.
const sections = [
  { id: "agents", text: "AGENTS TEXT" }, { id: "templates", text: "PLAYBOOKS TEXT" }, { id: "tasks", text: "TASKS TEXT" },
  { id: "care", text: "CARE TEXT" }, { id: "settings", text: "SETTINGS TEXT" },
]

test("inline modules stay word for word; the on-demand ones become one index section with their key lines", () => {
  const out = splitGuides(sections)
  assert.deepEqual(out.slice(0, 2), [{ id: "agents", text: "AGENTS TEXT" }, { id: "tasks", text: "TASKS TEXT" }])
  const idx = out.at(-1)!
  assert.equal(idx.id, "guides")
  assert.ok(!/PLAYBOOKS TEXT|CARE TEXT|SETTINGS TEXT/.test(idx.text), "the guides' text is not in the call")
  assert.match(idx.text, /Fit it to my business\.".*draft_agent/, "the playbook rule Captain needs before reading stays")
  assert.ok(!/browser:|onboarding:/.test(idx.text), "a module with no guide right now has no line")
  assert.deepEqual(splitGuides([{ id: "agents", text: "A" }]), [{ id: "agents", text: "A" }], "no on-demand module: no index")
  assert.ok(Object.values(ON_DEMAND).every(l => !/—/.test(l)), "no em dashes")
})

test("read_guide answers the module's own text; anything else is refused plainly", () => {
  assert.deepEqual(readGuide("care", sections), { ok: true, module: "care", guide: "CARE TEXT", next: "Follow it as part of your instructions for this chat." })
  assert.equal((readGuide("Playbooks", sections) as { guide: string }).guide, "PLAYBOOKS TEXT", "the screen's name works too")
  assert.equal(readGuide("tasks", sections).ok, false, "an inline module is not a guide")
  assert.equal(readGuide({ x: 1 }, sections).ok, false)
  assert.equal(readGuide("onboarding", sections).ok, true, "a guide with nothing now says so")
  assert.equal(guideIndex([]), "")
})

test("Elsewhere's count line: nothing when nothing happened, else the count and the tool", () => {
  assert.equal(elsewhereCount(0), "")
  assert.match(elsewhereCount(1), /1 line of changes/)
  assert.match(elsewhereCount(4), /4 lines of changes.*look_elsewhere.*not a request to fix it/)
})
