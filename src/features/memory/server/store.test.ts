// The /index summary stops at the first sentence end ("Crumb & Co." for "Crumb & Co. also sells sourdough."): a short
// note's whole text is kept in its title, and the title is used only while it still matches the summary.
import { test } from "node:test"
import assert from "node:assert/strict"
import { isShort, list, memForTest, titleCut, titleFits, titleOf, TITLE_MAX } from "./store"

test("a title holding the whole text fits a summary cut at Co.", () => {
  assert.ok(titleFits({ title: "Crumb & Co. also sells sourdough.", summary: "Crumb & Co." }))
})
test("a title holding two sentences fits the first", () => {
  assert.ok(titleFits({ title: "Open 9 to 6. Closed on Sundays.", summary: "Open 9 to 6." }))
})
test("a stale title (the text changed) does not fit", () => {
  assert.ok(!titleFits({ title: "Open 9 to 6. Closed on Sundays.", summary: "Open 10 to 7." }))
})
test("no title does not fit", () => {
  assert.ok(!titleFits({ title: null, summary: "Crumb & Co." }))
})
test("facts, lessons and run recaps are short; documents and instructions are not", () => {
  assert.ok(isShort({ kind: "fact", path: "facts/a" }) && isShort({ kind: "lesson", path: "lessons/a" }) && isShort({ kind: "note", path: "runs/2026-a" }))
  assert.ok(!isShort({ kind: "doc", path: "docs/handbook" }) && !isShort({ kind: "note", path: "harness/notes" }) && !isShort({ kind: "doc", path: "harness/instructions" }))
})

// small-fixes-1208 (8 Dec): viaSocket memory refuses a title over 300 characters, so six notes failed on every pass
test("a title is the whole text when it fits, else cut at a word under 300 with an ellipsis", () => {
  assert.equal(titleOf("  Open 9 to 6.  "), "Open 9 to 6.")
  const fits = "x".repeat(TITLE_MAX)
  assert.equal(titleOf(fits), fits)
  const long = "We ship orders within two working days and refunds go back to the original card. ".repeat(6)
  const t = titleOf(long)
  assert.ok(t.length <= TITLE_MAX, `${t.length}`)
  assert.ok(t.endsWith("…") && !t.endsWith(" …"))
  assert.ok(long.startsWith(t.slice(0, -1)))
  assert.ok(titleOf("y".repeat(900)).length <= TITLE_MAX, "no space to cut at")
  assert.ok(titleCut(t) && !titleCut("Open 9 to 6.") && !titleCut(null))
})
test("a long note: its title is set to fit, and its whole text comes from the body, with no write once it fits", async () => {
  const body = "Our refund policy: ".concat("a refund goes back to the original card within ten working days. ".repeat(8)).trim()
  const kept: { title: string | null } = { title: null }
  const calls: string[] = []
  memForTest(async (method, path, b) => {
    calls.push(`${method} ${path.split("?")[0]}`)
    if (path.startsWith("/index")) return { notes: [{ path: "facts/refunds-1a2b", kind: "fact", title: null as string | null, summary: "Our refund policy: a refund goes back to the original card within ten working days.", labels: [], status: "active", source: null, change: "", created_at: "", updated_at: "" }].map(n => ({ ...n, title: kept.title })) }
    if (path.startsWith("/open")) return { note: { body, document: null } }
    if (method === "PATCH") { const t = (b as { title: string }).title; if (t.length > 300) throw new Error("String must contain at most 300 character(s)"); kept.title = t; return { note: {} } }
    throw new Error(`unexpected ${method} ${path}`)
  })
  try {
    const [first] = await list("test-space")
    assert.equal(first.summary, body, "the whole text")
    assert.ok(kept.title && kept.title.length <= TITLE_MAX, "the title now saves")
    assert.deepEqual(calls, ["GET /index", "GET /open", "PATCH /notes"])
    calls.length = 0
    const [again] = await list("test-space")
    assert.equal(again.summary, body)
    assert.deepEqual(calls, ["GET /index", "GET /open"], "no write on every pass")
  } finally { memForTest() }
})
