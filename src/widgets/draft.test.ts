// P29: an unsent widget answer is kept per chat and per widget, survives a remount or reload, and is cleared once sent.
import { test } from "node:test"
import assert from "node:assert/strict"
import { clearDraft, draftKey, readDraft, writeDraft } from "./draft"

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m } }
const form = { title: "What should the emails be about?", submit: "Continue", fields: [{ name: "purpose", label: "Describe the purpose of the emails", kind: "longtext" }] }

test("same chat and same form find the same key; another chat or form does not", () => {
  assert.equal(draftKey("chief-a", "form", form), draftKey("chief-a", "form", JSON.parse(JSON.stringify(form))))
  assert.notEqual(draftKey("chief-a", "form", form), draftKey("chief-b", "form", form))
  assert.notEqual(draftKey("chief-a", "form", form), draftKey("chief-a", "form", { ...form, title: "Other" }))
})

test("kept after a remount, cleared once sent", () => {
  const s = mem(), k = draftKey("chief-a", "form", form)
  writeDraft(k, { purpose: "A launch note for our customers" }, s)
  assert.deepEqual(readDraft(k, s), { purpose: "A launch note for our customers" })
  clearDraft(k, s)
  assert.equal(readDraft(k, s), undefined)
})

test("older than 7 days is dropped; broken or missing storage never throws", () => {
  const s = mem(), k = draftKey("chief-a", "form", form)
  writeDraft(k, { purpose: "old" }, s, 0)
  assert.equal(readDraft(k, s, 8 * 24 * 3600_000), undefined)
  assert.equal(s.m.size, 0)
  s.setItem(k, "{not json")
  assert.equal(readDraft(k, s), undefined)
  const full = { getItem: () => null, setItem: () => { throw new Error("quota") }, removeItem: () => {} }
  assert.doesNotThrow(() => writeDraft(k, { purpose: "x" }, full))
  assert.equal(readDraft(k, null), undefined)
})
