import { test } from "node:test"
import assert from "node:assert/strict"
import { expiresAt, readAnswer, sitesIn, siteOf, stepsOf, uniquePages } from "./parse"

test("an answer's lines come out of its body", () => {
  const r = readAnswer(`Title: Make's Core plan went up
Summary: Zapier and n8n are unchanged.
\`\`\`widget
{"type":"table","props":{"columns":["Site"],"rows":[["Zapier"]]}}
\`\`\`
**Needs a person:** https://www.make.com/en/pricing | read its prices from make.com/pricing.json next time
Sign-in needed: app.example.com
Ask: Submit the contact form on acme.com with name Asha
Done: yes
Recap: Read three pricing pages.`)
  assert.equal(r.title, "Make's Core plan went up")
  assert.equal(r.summary, "Zapier and n8n are unchanged.")
  assert.match(r.body, /^```widget/)
  assert.doesNotMatch(r.body, /Blocked|Sign-in|Ask:|Done|Recap/)
  assert.deepEqual(r.blocked, ["make.com"])
  assert.deepEqual(r.checks, [{ site: "make.com", url: "https://www.make.com/en/pricing", next: "read its prices from make.com/pricing.json next time" }])
  assert.deepEqual(r.signIns, ["app.example.com"])
  assert.deepEqual(r.asks, ["Submit the contact form on acme.com with name Asha"])
  assert.equal(r.done, null)
  assert.equal(r.recap, "Read three pricing pages.")
})

test("Done: no is the run's why", () => {
  assert.equal(readAnswer("Title: x\nDone: no, every site blocked it\nRecap: tried").done, "Every site blocked it")
  assert.equal(readAnswer("Just text").title, "Its run")
})

test("sites in a job", () => {
  assert.deepEqual(sitesIn("Check zapier.com/pricing, https://www.make.com/en/pricing and n8n.io/pricing."), ["https://zapier.com/pricing", "https://make.com/en/pricing", "https://n8n.io/pricing"])
  assert.equal(siteOf("https://www.Make.com/en"), "make.com")
  assert.equal(siteOf("nothing here"), null)
})

test("a browser step's page, live link and person check", () => {
  const content = JSON.stringify({ url: "https://www.google.com/sorry", title: "<<<UNTRUSTED_WEB_CONTENT>>>\nGoogle\n<<<END_UNTRUSTED_WEB_CONTENT>>>", captcha_required: "True", live_url: "https://api.gtwy.ai/browser/live/x.eyJleHAiOjE3OTQzOTQzNTN9.y" })
  const [s] = stepsOf({ response: { function_call: true, result: [{ name: "Gtwy_Browser", content }] } }, "2026-11-12T00:00:00Z")
  assert.equal(s.page?.title, "Google")
  assert.equal(s.person, true)
  assert.equal(expiresAt(s.live!), 1794394353000)
  assert.deepEqual(stepsOf({ response: { result: [{ content: "not json" }] } }), [])
})

test("pages once each, in order", () => {
  const at = "t"
  assert.deepEqual(uniquePages([{ url: "https://a.com/x", title: "", at }, { url: "https://b.com", title: "B", at }, { url: "https://a.com/x/", title: "A", at }]).map(p => p.title), ["A", "B"])
})

test("formOf: an Ask line with values becomes the form's fields; one without stays text", async () => {
  const { formOf } = await import("./parse")
  assert.deepEqual(formOf("Register for the webinar on https://x.com/form | Name: Asha; Email: asha@example.com; Company: viaSocket"),
    { what: "Register for the webinar on https://x.com/form", fields: [{ label: "Name", value: "Asha" }, { label: "Email", value: "asha@example.com" }, { label: "Company", value: "viaSocket" }] })
  assert.deepEqual(formOf("Post the comment on the forum"), { what: "Post the comment on the forum", fields: [] })
  assert.deepEqual(formOf("Order it | no values here"), { what: "Order it | no values here", fields: [] })
  assert.equal(formOf("x | " + Array.from({ length: 30 }, (_, i) => `F${i}: v`).join("; ")).fields.length, 20)
})

test("formOf: a value holding \"; \" stays one value; only \"; Label: \" starts the next field", async () => {
  const { formOf } = await import("./parse")
  assert.deepEqual(formOf("Send the note | Message: hello; see you soon; Name: Asha").fields, [{ label: "Message", value: "hello; see you soon" }, { label: "Name", value: "Asha" }])
})
