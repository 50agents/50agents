// P143 (live, 30 Nov): the Hacker News test read 5,740 characters, but the live run failed in 4 s, "it may not read this
// address". viaSocket's code step has no URL (also no TextDecoder, AbortSignal; probed 30 Nov), so WEB_JS's address check threw
// inside the flow; our test sandbox had URL. Now the flow only posts the step's name to our route and our server reads the
// page with the same code the test uses. And the set-up card's words are Captain's, which say "you" for the person.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import vm from "node:vm"
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import type { Plan } from "./plan"
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "web-live-"))
process.env.WORKSPACE_ID ??= "ws-test-web-live"
const { compile } = await import("./plan")
const { testRun } = await import("./testrun")
const { webCall, isApiCall, readStep } = await import("./web")
const { newToolKey } = await import("./tool")
const { givenAddress } = await import("./setup")
type Reply = { status: number; headers: Record<string, string>; body: Buffer; cut: boolean }

const HN = "https://news.ycombinator.com/"
const plan = (): Plan => ({
  starts: [{ type: "schedule", say: "Every day at 9:00" }], title: { fixed: "Front page" },
  steps: [
    { name: "web", type: "api", say: "Read the Hacker News front page", url: { fixed: HN }, as: "text" },
    { name: "mail", type: "action", say: "Email you the stories", app: "gmail", action: "Send_Email", fields: { to: { fixed: "me@example.com" }, subject: { fixed: "Front page" }, messageBody: { from: "web.text" } } },
  ],
})
const ROUTE = { url: "https://50agents.example/hooks/automations/tool/agent-1", header: "w.agent-1.sig", key: "k".repeat(64) }
const ids = { action: () => ({ actionId: "a", authId: "b" }), aiActionId: "ai", tool: ROUTE }
const page = (body: string): Reply => ({ status: 200, headers: { "content-type": "text/html" }, body: Buffer.from(body), cut: false })

/** What viaSocket's code step gives (probed 30 Nov): fetch, Intl and friends; no URL, TextDecoder, AbortSignal. */
const viaSocketLike = (fetch: unknown) => vm.createContext({ encodeURIComponent, URLSearchParams, Date, JSON, Math, Number, String, Array, Object, Intl, Promise, Error, RegExp, Boolean, Symbol, Set, Map, fetch })

describe("the compiled api step reads nothing itself", () => {
  const step = compile(plan(), ids).find(s => s.stepname === "web")!
  it("its code holds our route, the scoped header and the key, never the page's address or the read", () => {
    assert.ok(step.code.includes(ROUTE.url) && step.code.includes(ROUTE.header) && step.code.includes(ROUTE.key))
    assert.doesNotMatch(step.code, /news\.ycombinator\.com/)
    assert.doesNotMatch(step.code, /new URL|TextDecoder|getReader/)
  })
  it("runs where there is no URL or AbortSignal, posting only its name, and returns our answer", async () => {
    const sent: { url: string; o: Record<string, any> }[] = []
    const answer = { status: 200, ok: true, url: HN, cut: false, title: "Hacker News", text: "stories", chars: 7 }
    const ctx = viaSocketLike(async (url: string, o: Record<string, any>) => { sent.push({ url, o }); return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, answer }) } })
    const fn = vm.runInContext(`(async function (context, fetch) {\n${step.code}\n})`, ctx) as (c: unknown, f: unknown) => Promise<unknown>
    const out = await fn({ req: { body: {} }, res: { came_in: {} } }, (ctx as { fetch: unknown }).fetch)
    assert.deepEqual(out, answer)
    assert.equal(sent.length, 1)
    assert.equal(sent[0].url, ROUTE.url)
    assert.deepEqual(JSON.parse(sent[0].o.body), { step: "web" })
    assert.equal(sent[0].o.signal, undefined)
  })
  it("our refusal fails the step with our words", async () => {
    const ctx = viaSocketLike(async () => ({ ok: false, status: 502, text: async () => JSON.stringify({ ok: false, error: "news.ycombinator.com answered 503" }) }))
    const fn = vm.runInContext(`(async function (context, fetch) {\n${step.code}\n})`, ctx) as (c: unknown, f: unknown) => Promise<unknown>
    await assert.rejects(fn({ req: { body: {} }, res: { came_in: {} } }, (ctx as { fetch: unknown }).fetch), /answered 503/)
  })
  it("no route, no build: compile says so", () => {
    assert.throws(() => compile(plan(), { ...ids, tool: null }), /reads a web page through 50agents/)
  })
})

describe("one read path: the test and the route give the same answer", () => {
  const html = "<html><head><title>Hacker News</title></head><body><a href=\"https://x.example/a\">Story one</a></body></html>"
  it("the test's answer is readStep's answer", async () => {
    const send = async () => page(html)
    const t = await testRun(plan(), {}, false, { read: async () => ({}), ai: async () => "{}", web: send })
    const web = t.trace.find(s => s.step === "web")!
    assert.equal(web.did, "ran")
    const direct = await readStep(plan().steps[0] as never, send)
    const plain = (x: unknown) => JSON.parse(JSON.stringify(x))
    assert.deepEqual(plain(web.output), plain(direct))
    assert.match(String((web.output as { text: string }).text), /Story one \(https:\/\/x\.example\/a\)/)
  })
  it("the route reads the plan's address, never one in the body, and answers the same", async () => {
    const key = newToolKey("agent-1"), urls: string[] = []
    const send = async (u: string) => { urls.push(u); return page(html) }
    const deps = { automation: () => ({ kind: "automation", status: "live", plan: plan() }), running: () => false, send }
    const r = await webCall("agent-1", key, JSON.stringify({ step: "web", url: "https://evil.example/" }), deps)
    assert.equal(r.status, 200)
    assert.deepEqual(urls, [HN])
    assert.deepEqual(JSON.parse(JSON.stringify(r.body.answer)), JSON.parse(JSON.stringify(await readStep(plan().steps[0] as never, async () => page(html)))))
  })
  it("the route refuses a wrong key, a paused automation, an unknown step; a failed read is a 502 in words", async () => {
    const key = newToolKey("agent-2")
    const live = { automation: () => ({ kind: "automation", status: "live", plan: plan() }), running: () => false, send: async () => page("x") }
    assert.equal((await webCall("agent-2", "nope", JSON.stringify({ step: "web" }), live)).status, 404)
    assert.equal((await webCall("agent-2", key, JSON.stringify({ step: "web" }), { ...live, automation: () => ({ kind: "automation", status: "paused", plan: plan() }) })).status, 409)
    assert.equal((await webCall("agent-2", key, JSON.stringify({ step: "web" }), { ...live, automation: () => ({ kind: "automation", status: "draft", plan: plan() }), running: () => true })).status, 200, "Run now on a draft reads")
    assert.equal((await webCall("agent-2", key, JSON.stringify({ step: "mail" }), live)).status, 404)
    const bad = await webCall("agent-2", key, JSON.stringify({ step: "web" }), { ...live, send: async () => ({ status: 404, headers: {}, body: Buffer.from(""), cut: false }) })
    assert.equal(bad.status, 502)
    assert.match(String(bad.body.error), /answered 404/)
  })
  it("isApiCall tells an api step's call from a tool step's", () => {
    assert.equal(isApiCall(plan(), JSON.stringify({ step: "web" })), true)
    assert.equal(isApiCall(plan(), JSON.stringify({ step: "mail", values: {} })), false)
    assert.equal(isApiCall(plan(), "not json"), false)
  })
})

describe("the test sandbox has only what viaSocket has", () => {
  it("none of what viaSocket's code step lacks (probed 30 Nov)", async () => {
    const { GLOBALS } = await import("./testrun")
    for (const n of ["URL", "TextDecoder", "TextEncoder", "AbortSignal", "AbortController", "Response", "Headers", "structuredClone"]) assert.equal(n in GLOBALS, false, n)
  })
})

describe("\"email me\" in Captain's words is the person", () => {
  for (const words of ["Read the Hacker News front page. Email the stories and links to you.", "email you the list each morning", "Send you a summary", "put it into your inbox"])
    it(words, () => assert.equal(givenAddress({ key: "to", label: "Which Gmail user are you?", kind: "text" }, words), true))
  it("words that name someone else still keep the box", () => assert.equal(givenAddress({ key: "to", kind: "text" }, "email the team the summary"), false))
  it("\"your inbox\" as where mail is read is not the recipient", () => assert.equal(givenAddress({ key: "to", kind: "text" }, "When an invoice lands in your inbox, forward it to the accountant."), false))
})
