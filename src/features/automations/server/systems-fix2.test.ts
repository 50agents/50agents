// P142 (systems live rerun 2, 28 Nov): part 2's start card asked again for the tab part 1 picked, and could not even list it:
// its spreadsheet was fixed and off the card, so the tab field read "Choose spreadSheet_id first". The live state, here.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { it } from "node:test"
import assert from "node:assert/strict"
import type { SetupCard } from "./setup"
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "systems-fix2-"))
process.env.WORKSPACE_ID ??= "ws-test-systems-fix2"
const Y = await import("./system")

const SHEET = "10kavOPE2J5EJtxp6cX_oMDUnXjTdKs7qmWrIxoYLHMA", TAB = "542482418"
// part 1 wrote to the sheet's "Leave" tab (Update_Spreadsheet_Row's spreadsheet_Id and grid_Id)
const shared = [
  { from: 1, app: "google-sheets", key: "Update_Spreadsheet_Row", field: "spreadsheet_Id", value: SHEET, label: "Test systems leave log" },
  { from: 1, app: "google-sheets", key: "Update_Spreadsheet_Row", field: "grid_Id", value: TAB, label: "Leave" },
] as Parameters<typeof Y.fixShared>[1]
// part 2's start: a row added or updated in a sheet, keyed spreadSheet_id and sheet_id (the tab, waiting on the spreadsheet)
const startCard = (): SetupCard => ({
  step: "start", app: "google-sheets", appName: "Google Sheets", key: "Row_Added_Or_Updated", kind: "event", say: "When a row changes", account: "Google",
  fields: [
    { key: "spreadSheet_id", label: "Which spreadsheet?", kind: "pick", required: true, fromAccount: true, needs: [] },
    { key: "sheet_id", label: "Which sheet has the leave log?", kind: "pick", required: true, fromAccount: true, needs: ["spreadSheet_id"] },
  ],
} as unknown as SetupCard)

it("the fixed spreadsheet goes with the card for the tab that waits on it", () => {
  const { cards, fixed } = Y.fixShared([startCard()], shared)
  assert.equal(cards.length, 1)
  assert.deepEqual(cards[0].fields.map(f => f.key), ["sheet_id"], "the spreadsheet is off the card")
  assert.deepEqual(cards[0].given, { spreadSheet_id: SHEET }, "but the tab can read its list with it")
  assert.equal(cards[0].fields[0].suggest?.value, TAB)
  assert.equal(cards[0].fields[0].shared, true)
  assert.equal(fixed[0].answers.spreadSheet_id.value, SHEET)
})

it("a shared tab the real list has is fixed too, and an emptied card goes", async () => {
  const { cards, fixed } = Y.fixShared([startCard()], shared)
  const asked: unknown[] = []
  const out = await Y.confirmSharedTabs(cards, fixed, async (_a, _k, field, chosen) => { asked.push([field, chosen]); return { options: [{ value: "0" }, { value: TAB }] } })
  assert.deepEqual(asked, [["sheet_id", { spreadSheet_id: SHEET }]], "the list is read with the fixed spreadsheet")
  assert.equal(out.cards.length, 0, "nothing left to ask on part 2's start")
  assert.deepEqual(out.fixed[0].answers.sheet_id, { value: TAB, label: "Leave" })
  assert.equal(out.fixed[0].answers.spreadSheet_id.value, SHEET)
})

it("a shared tab the list does not have stays a suggestion for the person; an unreadable list changes nothing", async () => {
  for (const list of [async () => ({ options: [{ value: "0" }] }), async () => null, async () => { throw new Error("down") }]) {
    const { cards, fixed } = Y.fixShared([startCard()], shared)
    const out = await Y.confirmSharedTabs(cards, fixed, list)
    assert.deepEqual(out.cards[0].fields.map(f => f.key), ["sheet_id"])
    assert.equal(out.cards[0].fields[0].suggest?.value, TAB)
    assert.equal(out.fixed[0].answers.sheet_id, undefined)
  }
})

it("a card not connected stays even when emptied (it shows Connect); a field not from a shared tab is never fixed", async () => {
  const c = { ...startCard(), account: null } as SetupCard
  const { cards, fixed } = Y.fixShared([c], shared)
  assert.equal((await Y.confirmSharedTabs(cards, fixed, async () => ({ options: [{ value: TAB }] }))).cards.length, 1)
  const plain = { ...startCard(), fields: [{ key: "sheet_id", label: "Tab", kind: "pick", required: true, fromAccount: true, needs: [], suggest: { value: TAB, label: "Leave" } }] } as unknown as SetupCard
  const out = await Y.confirmSharedTabs([plain], [], async () => ({ options: [{ value: TAB }] }))
  assert.deepEqual(out.cards[0].fields.map(f => f.key), ["sheet_id"])
})
