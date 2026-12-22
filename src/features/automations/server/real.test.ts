// Account choices in a plan are real ones (Asha's live retry, 22 Nov: a folder set to the word "yeppa" reached "ready").
import { test } from "node:test"
import assert from "node:assert/strict"
import { idsIn, notReal, type Lister } from "./real"
import type { Plan } from "./plan"
import type { Field } from "./design"

const docsFields: Field[] = [
  { key: "folder_id", label: "Folder", type: "dropdown", fromAccount: true } as Field,
  { key: "document_id", label: "Document", type: "dropdown", fromAccount: true, needs: ["folder_id"] } as Field,
  { key: "text", label: "Text", type: "string" } as Field,
]
const plan = (folder: unknown, doc?: unknown): Plan => ({
  starts: [{ type: "schedule", say: "Every day" }], title: { fixed: "x" },
  steps: [{ name: "log", type: "action", say: "Add a line to the log", app: "google-docs", action: "Add_or_Replace_Text_In_Tab", fields: { folder_id: { fixed: folder as string }, ...(doc !== undefined ? { document_id: { fixed: doc as string } } : {}), text: { text: "{event.subject}" } } }],
} as never)
const lister = (lists: Record<string, { label: string; value: unknown }[]>, more = false): Lister => async (_app, _key, field, _chosen, search) =>
  ({ options: (lists[field] ?? []).filter(o => !search || String(o.value) === search || o.label === search), more: !search && more })
const fieldsOf = () => docsFields

test("a made-up choice is refused with the real ones named; real choices pass", async () => {
  const list = lister({ folder_id: [{ label: "My Drive", value: "root" }, { label: "Reports", value: "f-2" }], document_id: [{ label: "Log", value: "d-1" }] })
  const bad = await notReal(plan("yeppa"), fieldsOf, list, [])
  assert.equal(bad.length, 1)
  assert.match(bad[0], /"Add a line to the log": Folder is set to "yeppa", which is not one of their real folder choices \(some real ones: My Drive, Reports\)/)
  assert.deepEqual(await notReal(plan("root", "d-1"), fieldsOf, list, []), [])
  // a value from a template or the event is not the person's choice to check
  assert.deepEqual(await notReal(plan("root", "d-1"), () => [{ key: "text", label: "Text", type: "string", fromAccount: true } as Field], list, []), [])
})

test("what this build made is real, and an unknown is never called wrong", async () => {
  const list = lister({ folder_id: [{ label: "My Drive", value: "root" }] })
  assert.deepEqual(await notReal(plan("new-folder-id"), fieldsOf, list, idsIn([{ id: "new-folder-id", name: "yeppa" }])), [])
  // the list could not be read: unknown
  assert.deepEqual(await notReal(plan("whatever"), fieldsOf, async () => ({ options: [], more: false, error: "Connect Google Docs first." }), []), [])
  // a long list where a search does not find it either: unsure, not wrong
  assert.deepEqual(await notReal(plan("f-999"), fieldsOf, lister({ folder_id: [{ label: "My Drive", value: "root" }] }, true), []), [])
  // a long list where the search finds it: real
  assert.deepEqual(await notReal(plan("f-2"), fieldsOf, lister({ folder_id: [{ label: "Reports", value: "f-2" }] }, true), []), [])
})

test("a step that says something is not there yet is never ready", async () => {
  const { unfinished } = await import("./real")
  const p = (say: string) => ({ starts: [{ type: "schedule", say: "Every day" }], title: { fixed: "x" }, steps: [{ name: "a", type: "action", say, app: "x", action: "y", fields: {} }] }) as never
  assert.equal(unfinished(p("Append sender, subject and received time to Test automations log; the new yeppa folder, document and tab still need to be available")).length, 1)
  assert.equal(unfinished(p("Add a row once the sheet is created")).length, 0)
  assert.equal(unfinished(p("Post it in #social")).length, 0)
  assert.equal(unfinished(p("Email the summary; the address is missing")).length, 1)
})

test("a value the person picked on its card is theirs, even when the list read does not show it", async () => {
  // the list came from another account of the app (three Google accounts): their pick must never read as made up
  const otherAccount = lister({ folder_id: [{ label: "My Drive", value: "root" }] })
  assert.equal((await notReal(plan("f-picked"), fieldsOf, otherAccount, [])).length, 1, "without the pick: refused")
  assert.deepEqual(await notReal(plan("f-picked"), fieldsOf, otherAccount, idsIn([[{ folder_id: { value: "f-picked", label: "Leads" } }]])), [], "picked: theirs")
})
