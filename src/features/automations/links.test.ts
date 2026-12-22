import test from "node:test"
import assert from "node:assert/strict"
import { fileLink, formIdOf, madeNotes } from "./links"

test("P165: a picked form, sheet or doc opens from its card", () => {
  assert.equal(fileLink("typeform", "form_id", "cgOb5r0i"), "https://admin.typeform.com/form/cgOb5r0i/create")
  assert.equal(fileLink("google-sheets", "spreadsheet_Id", "1AbCdEf_ghij-KLMNOP"), "https://docs.google.com/spreadsheets/d/1AbCdEf_ghij-KLMNOP/edit")
  assert.equal(fileLink("google-sheets", "spreadSheet_id", "1AbCdEf_ghij-KLMNOP"), "https://docs.google.com/spreadsheets/d/1AbCdEf_ghij-KLMNOP/edit")
  assert.equal(fileLink("google-docs", "document_id", "1DocIdDocId1234"), "https://docs.google.com/document/d/1DocIdDocId1234/edit")
})
test("nothing else makes a link: another field, another app, a new one being made, a value that is no id", () => {
  assert.equal(fileLink("google-sheets", "grid_Id", "0"), null)
  assert.equal(fileLink("slack", "channel", "C0123456789"), null)
  assert.equal(fileLink("typeform", "form_id", { new: "Leave form" }), null)
  assert.equal(fileLink("typeform", "form_id", "javascript:alert(1)"), null)
  assert.equal(fileLink("google-docs", "document_id", "x/../y"), null)
})
test("the id of a made form, from the places a Typeform answer holds it", () => {
  assert.equal(formIdOf({ id: "abcDEF12", title: "x" }), "abcDEF12")
  assert.equal(formIdOf({ data: { form_id: "abcDEF12" } }), "abcDEF12")
  assert.equal(formIdOf({ _links: { display: "https://acme.typeform.com/to/abcDEF12" } }), "abcDEF12")
  assert.equal(formIdOf({ nothing: true }), null)
})
test("a made empty form is said to be empty, with its link when its id is known", () => {
  const n = madeNotes([{ app: "typeform", action: "Create_an_Empty_Form", name: "Leave form", answer: { id: "abcDEF12" } }, { app: "google-sheets", action: "Create_a_Spreadsheet", name: "Log", answer: {} }])
  assert.deepEqual(n, [{ text: '"Leave form" has no questions yet. Add them in Typeform.', href: "https://admin.typeform.com/form/abcDEF12/create", label: "Open the form" }])
  assert.deepEqual(madeNotes([{ app: "typeform", action: "Create_an_Empty_Form", name: "F", answer: "?" }])[0].href, undefined)
  assert.deepEqual(madeNotes(undefined), [])
})
