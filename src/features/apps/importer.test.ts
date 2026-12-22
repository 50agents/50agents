// Reading tables and reviewing an import against a list. Run with `npm test`.
import { test } from "node:test"
import assert from "node:assert/strict"
import { guess, readTable, review, rowData, sortRows } from "./importer"
import { recipeOf } from "./recipes"
import type { Rec } from "./spec"

const spec = structuredClone(recipeOf("leads")!.spec), leads = spec.lists[0]

test("reads CSV with quotes, TSV, semicolons and a pasted markdown table", () => {
  const csv = readTable('﻿Full name,E-mail,Notes\r\n"Doe, Jane",jane@x.co,"said ""hi"""\r\n,,\r\nRavi,ravi@y.in,\n')
  assert.deepEqual(csv.columns, ["Full name", "E-mail", "Notes"])
  assert.deepEqual(csv.rows, [["Doe, Jane", "jane@x.co", 'said "hi"'], ["Ravi", "ravi@y.in", ""]])
  assert.deepEqual(readTable("a\tb\n1\t2").rows, [["1", "2"]])
  assert.deepEqual(readTable("a;b\n1;2").columns, ["a", "b"])
  const md = readTable("| Name | Stage |\n|---|---|\n| A | New |\n| B | Won |")
  assert.deepEqual(md.columns, ["Name", "Stage"]); assert.equal(md.rows.length, 2)
})

test("guess matches columns by name; review counts new, existing, repeats, untitled, odd and unmatched", () => {
  const t = readTable("Name,Email,Stage,Deal size,Owner\nA,a@x.co,Hot,1000,me\nB,b@x.co,New,abc,me\nA again,a@x.co,New,5,me\n,c@x.co,New,1,me\nC,old@x.co,Won,9,me")
  const m = guess(leads, t.columns)
  assert.deepEqual(m.columns, ["name", "email", "stage", "value", null])
  const have: Rec[] = [{ id: 7, list: "leads", data: { name: "Old one", email: "old@x.co" }, createdAt: "", updatedAt: "", source: null }]
  const r = review(spec, leads, t.rows, m, have)
  assert.equal(r.total, 5); assert.equal(r.untitled, 1); assert.equal(r.repeats, 1)
  assert.deepEqual(r.existing.map(e => e.record), [7])
  assert.equal(r.ready, 2)
  assert.deepEqual(r.unmatched.map(u => [u.field, u.values]), [["stage", ["Hot"]]])
  assert.deepEqual(r.odd.map(o => [o.field, o.count]), [["value", 1]])
  // once Hot is matched to Contacted, it fits
  m.values.stage = { Hot: "Contacted" }
  assert.equal(rowData(leads, t.rows[0], m).stage, "Contacted")
  const again = review(spec, leads, t.rows, m, have)
  assert.equal(again.unmatched.length, 0)
  assert.deepEqual(again.odd.map(o => o.field), ["value"])
})

test("useful columns that fit no field become new details: mostly filled, typed, 3 at most; ids and owners never", async () => {
  const { propose, pickList } = await import("./importer")
  const t = readTable("Name,City,Budget (INR),Row ID,Owner,Sparse,Tier\nA,Pune,\"2,40,000\",1,me,,Gold\nB,Delhi,50000,2,me,x,Silver\nC,Pune,1000,3,me,,Gold\nD,Goa,7000,4,me,,Bronze")
  const m = guess(leads, t.columns)
  const p = propose(leads, t.columns, t.rows, m)
  assert.deepEqual(p.map(x => [x.label, x.type]), [["City", "choice"], ["Budget", "money"], ["Tier", "choice"]])
  assert.equal(p[1].currency, "INR")
  assert.equal(pickList(spec.lists, ["Full name", "Email"]).key, "leads")
})

test("the same person only on an exact email or phone; a same-named stranger is kept", () => {
  const t = readTable("Name,Phone\nRavi,98450 11111\nRavi,98450 22222\nRavi K,+91 98450 11111")
  const r = review(spec, leads, t.rows, guess(leads, t.columns), [])
  assert.equal(r.ready, 2); assert.equal(r.repeats, 1)
})

test("a table is told apart from text with commas", async () => {
  const { looksTabular } = await import("./importer")
  assert.equal(looksTabular(readTable("Name,Email\nA,a@x.co\nB,b@x.co")), true)
  assert.equal(looksTabular(readTable("Hi, thanks for the call yesterday. Looping in my colleague Sana, who handles purchasing.\nAlso, Tomas called; his number is 98450 99999.\nRegards, Dev")), false)
})

test("P53: two invoices to one client both come in (the list's own id is its key); the same invoice twice is still one", () => {
  const inv = structuredClone(recipeOf("invoices")!.spec).lists[0]
  assert.equal(inv.unique, "number")
  const t = readTable("Invoice,Client,Email,Amount\nINV-1,Acme,pay@acme.co,100\nINV-2,Acme,pay@acme.co,250\nINV-1,Acme,pay@acme.co,100\nINV-3,Beta,pay@beta.co,5")
  const m = guess(inv, t.columns)
  const r = review(spec, inv, t.rows, m, [])
  assert.equal(r.ready, 3); assert.equal(r.repeats, 1)
  assert.equal(sortRows(inv, t.rows, m, []).fresh.length, 3)
  // one already there by its number is matched, a different number to the same client is new
  const have: Rec[] = [{ id: 9, list: "invoices", data: { number: "INV-2", client: "Acme", email: "pay@acme.co" }, createdAt: "", updatedAt: "", source: null }]
  const again = sortRows(inv, t.rows, m, have)
  assert.deepEqual(again.matched.map(x => x.record.id), [9]); assert.equal(again.fresh.length, 2)
})

test("a list without unique still merges two rows with one email (leads keep their rule)", () => {
  assert.equal(leads.unique, undefined)
  const t = readTable("Name,Email\nA,a@x.co\nA B,a@x.co")
  const r = review(spec, leads, t.rows, guess(leads, t.columns), [])
  assert.equal(r.ready, 1); assert.equal(r.repeats, 1)
})

test("1f-b item 7: an invoices app built before `unique` keeps two invoices to one client (read-time default, nothing written)", async () => {
  const { readList } = await import("./importer")
  const old = structuredClone(recipeOf("invoices")!.spec)
  delete (old.lists[0] as { unique?: string }).unique
  const before = JSON.stringify(old)
  const inv = old.lists[0]
  const t = readTable("Invoice,Client,Email,Amount\nINV-1,Acme,pay@acme.co,100\nINV-2,Acme,pay@acme.co,250\nINV-1,Acme,pay@acme.co,100")
  const m = guess(inv, t.columns)
  const r = review(old, inv, t.rows, m, [])
  assert.equal(r.ready, 2); assert.equal(r.repeats, 1)
  assert.equal(sortRows(inv, t.rows, m, [], old).fresh.length, 2)
  const have: Rec[] = [{ id: 4, list: "invoices", data: { number: "INV-1", client: "Acme", email: "pay@acme.co" }, createdAt: "", updatedAt: "", source: null }]
  assert.deepEqual(sortRows(inv, t.rows, m, have, old).matched.map(x => x.record.id), [4])
  assert.equal(JSON.stringify(old), before, "the spec is as it was: nothing written, no version")
  assert.equal(inv.unique, undefined)
  assert.equal(readList(old, inv).unique, "number")
  // not invoices: a leads list (or an invoices-named list in another recipe) is read as it is
  assert.equal(readList(spec, leads), leads)
  const other = { ...old, recipe: "requests" }
  assert.equal(readList(other, inv), inv)
  const t2 = readTable("Name,Email\nA,a@x.co\nA B,a@x.co")
  const r2 = review(spec, leads, t2.rows, guess(leads, t2.columns), [])
  assert.equal(r2.ready, 1); assert.equal(r2.repeats, 1)
})
