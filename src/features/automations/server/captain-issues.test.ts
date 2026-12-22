// The 20 Nov Captain issues (product/captain-issues.md): C5, the builder's question with real options; C6, an Undo reaches
// an agent's AI as an app note.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "captain-issues-"))

test("C5: the builder's question carries the person's real options as lines, only when there are two or more", async () => {
  const { questionWith } = await import("./builder")
  assert.equal(questionWith({ question: "Which sheet?", options: ["Orders", "Leads 2026"] }), "Which sheet?\n- Orders\n- Leads 2026")
  assert.equal(questionWith({ question: "Whose address?", options: [] }), "Whose address?")
  assert.equal(questionWith({ question: "Which sheet?", options: ["Only one"] }), "Which sheet?")
})

test("C6: lines in an agent's chat since its last answer (an Undo, Care) reach its AI as an app note", async () => {
  const { outsideSince, withNote } = await import("@/features/agents/server/engine")
  const m = (id: number, role: "you" | "agent", text: string) => ({ id, role, text, version: null, need: null, at: "" })
  const lines = outsideSince([m(1, "you", "add a screen"), m(2, "agent", "I added it."), m(3, "agent", "Undid version 2.")])
  assert.deepEqual(lines, ["Undid version 2."])
  assert.deepEqual(outsideSince([m(1, "you", "hi"), m(2, "agent", "Hello.")]), [])
  assert.match(withNote(lines, "do again"), /^\[app note\].*Undid version 2\..*\n\ndo again$/s)
  assert.equal(withNote([], "do again"), "do again")
})
