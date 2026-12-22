// P149 (daily job 3, live d14101a, 30 Nov): "email me the Hacker News front page every day at 9".
// 1. The card still asked "Which Gmail user are you?": the words were Captain's "email the person the current …".
// 2. The email arrived as one run-on line: Gmail's messageBody is typed html in viaSocket's catalog, so plain line breaks
//    were lost. Plain text with line breaks now goes into an html field as html.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import vm from "node:vm"
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import type { Plan } from "./plan"
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "job3-"))
process.env.WORKSPACE_ID ??= "ws-test-job3"
const { compile, HTML_JS } = await import("./plan")
const { givenAddress } = await import("./setup")

describe("the address box: Captain's words for the person", () => {
  const live = "Every day at 09:00 workspace time, read https://news.ycombinator.com/ and email the person the current Hacker News front-page story titles and links."
  it("the exact words from the live build drop the box", () => assert.equal(givenAddress({ key: "to", label: "Which Gmail user are you?", kind: "text" }, live), true))
  for (const w of ["send the person a summary", "a reminder to the person each morning", "email the user the list", "into the person's inbox"])
    it(w, () => assert.equal(givenAddress({ key: "to", kind: "text" }, w), true))
  it("someone else is still asked", () => {
    assert.equal(givenAddress({ key: "to", kind: "text" }, "email the client the invoice"), false)
    assert.equal(givenAddress({ key: "to", kind: "text" }, "email them the list"), false)
  })
})

const H = vm.runInNewContext(HTML_JS) as (v: unknown) => string
describe("plain text into an html field", () => {
  it("each line is its own line, links are links, characters are escaped", () => {
    const out = H("Sudoku's Hidden Rule - https://cyrusjavan.com/posts/x\nA & B <tag-like> - https://example.com/a?b=1&c=2")
    assert.equal(out.split("<br>").length, 2)
    assert.match(out, /<a href="https:\/\/cyrusjavan\.com\/posts\/x">https:\/\/cyrusjavan\.com\/posts\/x<\/a>/)
    assert.match(out, /A &amp; B &lt;tag-like&gt;/)
    assert.match(out, /href="https:\/\/example\.com\/a\?b=1&amp;c=2"/)
  })
  it("text that is already html, or one line, goes as it is", () => {
    assert.equal(H("<p>one</p>\n<p>two</p>"), "<p>one</p>\n<p>two</p>")
    assert.equal(H("just one line"), "just one line")
    assert.equal(H(undefined), "")
  })
})

describe("the compiled send uses it only for the fields the catalog types html", () => {
  const plan: Plan = {
    starts: [{ type: "schedule", say: "Every day at 9:00" }], title: { fixed: "t" },
    steps: [
      { name: "s", type: "set", say: "Make the list", values: { text: { fixed: "Story one - https://a.example/1\nStory two - https://a.example/2" } } },
      { name: "email", type: "action", say: "Email you", app: "gmail", action: "Send_Email", fields: { to: { fixed: "me@example.com" }, subject: { fixed: "HN" }, messageBody: { from: "s.text" } } },
    ],
  } as never
  const run = async (html?: string[]) => {
    const steps = compile(plan, { action: () => ({ actionId: "a", authId: "b" }), aiActionId: "ai", ...(html ? { html: () => html } : {}) })
    const res: Record<string, unknown> = {}, sent: Record<string, unknown>[] = []
    for (const st of steps) {
      const fns = st.service_action_functions.map(f => f.name)
      const fn = vm.runInNewContext(`(async function (context${fns.map(f => `, ${f}`).join("")}) {\n${st.code}\n})`, { JSON, Math, Number, String, Array, Object, Intl, Date, Promise, Error, RegExp, Boolean, encodeURIComponent }) as (...a: unknown[]) => Promise<unknown>
      res[st.stepname] = await fn({ req: { body: {} }, res }, ...fns.map(() => async ({ inputData }: { inputData: Record<string, unknown> }) => { sent.push(inputData); return { ok: true } }))
    }
    return sent[0]
  }
  it("Gmail's messageBody (html in the catalog) goes as html, one story per line", async () => {
    const got = await run(["messageBody"])
    assert.match(String(got.messageBody), /<br>/)
    assert.equal(got.subject, "HN", "a field the catalog does not type html is untouched")
  })
  it("without the catalog's word, nothing changes", async () => {
    const got = await run()
    assert.doesNotMatch(String(got.messageBody), /<br>/)
  })
})
