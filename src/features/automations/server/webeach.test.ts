// P179 / D390 (2 Dec): the api step reads each address of a list an earlier step answered (a price monitor: product links in a
// sheet's rows). Same address rules as one read, at most 25 a run, one bad page is that item's error and never the others'.
// The web is a stand-in everywhere: nothing here reaches the network.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import vm from "node:vm"
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import type { Known, Plan } from "./plan"
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "web-each-"))
process.env.WORKSPACE_ID ??= "ws-test-web-each"
const { check, compile, WEB_EACH_MAX } = await import("./plan")
const { testRun } = await import("./testrun")
const { readEach, webCall, WEB_EACH_BUDGET_MS } = await import("./web")
const { bindsOf, newToolKey, underToolCaps } = await import("./tool")
const { eachFound, trackOf } = await import("./track")
const { chargesOf } = await import("./credits")
type Reply = { status: number; headers: Record<string, string>; body: Buffer; cut: boolean }

const known: Known = {
  actions: {
    google_sheets: { Get_Rows: { fields: ["sheet"], required: [] } },
    slack: { Send_Message: { fields: ["channel", "text"], required: ["channel", "text"] } },
  },
  events: {}, hosts: [],
}
const rows = (n: number, host = "shop.example") => Array.from({ length: n }, (_, i) => ({ name: `Item ${i + 1}`, link: `https://${host}/p/${i + 1}` }))
const reply = (status: number, body: string, headers: Record<string, string> = { "content-type": "text/html" }): Reply => ({ status, headers, body: Buffer.from(body), cut: false })
const redirect = (to: string): Reply => reply(301, "", { location: to })
const each = (over: Partial<Extract<Plan["steps"][number], { type: "api" }>> = {}): Plan => ({
  starts: [{ type: "schedule", say: "Every day at 9:00" }], title: { fixed: "Price monitor" },
  steps: [
    { name: "sheet", type: "action", say: "Read the products", app: "google_sheets", action: "Get_Rows", fields: { sheet: { fixed: "PICK" } } },
    { name: "web", type: "api", say: "Read each product page", url: { from: "item.link" }, as: "text", each: { over: "sheet" }, ...over },
    { name: "mail", type: "action", say: "Tell Slack", app: "slack", action: "Send_Message", fields: { channel: { fixed: "C1" }, text: { from: "web.count" } } },
  ] as Plan["steps"],
})
const page = (n: string) => reply(200, `<html><head><title>${n}</title></head><body>Price: $${n}</body></html>`)

describe("check: an api step with each", () => {
  it("a good plan checks clean", () => assert.deepEqual(check(each(), known), []))
  it("takes only url from item.<key>; a fixed or event address is refused", () => {
    assert.match(check(each({ url: { fixed: "https://a.example/" } }), known).join("\n"), /with each, url is/)
    assert.match(check(each({ url: { from: "event.url" } }), known).join("\n"), /with each, url is/)
    assert.match(check(each({ url: { text: "https://{item.link}/x" } }), known).join("\n"), /with each, url is/)
  })
  it("max is 1 to 25", () => {
    assert.match(check(each({ each: { over: "sheet", max: 40 } }), known).join("\n"), /1 to 25/)
    assert.deepEqual(check(each({ each: { over: "sheet", max: 10 } }), known), [])
  })
  it("a later step reads count, results, over and not a page's text directly", () => {
    const p = each(); (p.steps[2] as { fields: Record<string, unknown> }).fields.text = { from: "web.text" }
    assert.match(check(p, known).join("\n"), /answers only count, failed, total, over, results/)
  })
  it("without each a data-derived address is still refused (D368 piece A stands)", () => {
    const p = each({ each: undefined })
    assert.match(check(p, { ...known, hosts: ["shop.example"] }).join("\n"), /url is the address as/)
  })
})

describe("readEach", () => {
  it("reads a mix of good, refused and failing addresses; one failing never fails the others", async () => {
    const urls = ["https://shop.example/p/1", "http://shop.example/p/2", "https://127.0.0.1/x", "https://localhost/x", "not a url", "https://down.example/p", "https://shop.example/p/gone", "https://printer.local/x", "https://shop.example/p/3"]
    const asked: string[] = []
    const a = await readEach(urls, "text", urls.length, async u => {
      asked.push(u)
      if (u.includes("down.example")) throw Object.assign(new Error("boom"), { code: "ECONNREFUSED" })
      if (u.includes("gone")) return reply(404, "nope")
      return page(u.slice(-1))
    })
    assert.equal(a.count, 9)
    assert.equal(a.failed, 7)
    assert.equal(a.results[0].ok, true)
    assert.equal(a.results[8].ok, true)
    for (const i of [1, 2, 3, 4, 7]) assert.equal(a.results[i].ok, false)
    assert.match((a.results[1] as { error: string }).error, /may not read this address/)
    assert.match((a.results[4] as { error: string }).error, /not a web address/)
    assert.match((a.results[5] as { error: string }).error, /down\.example could not be reached/)
    assert.match((a.results[6] as { error: string }).error, /answered 404/)
    assert.deepEqual(asked.sort(), ["https://down.example/p", "https://shop.example/p/1", "https://shop.example/p/3", "https://shop.example/p/gone"].sort(), "the refused addresses are never requested")
  })
  it("reads at most 25 and says how many more there were", async () => {
    const urls = rows(40).map(r => r.link), asked: string[] = []
    const a = await readEach(urls, "text", 40, async u => { asked.push(u); return page("1") })
    assert.equal(a.count, WEB_EACH_MAX)
    assert.equal(asked.length, 25)
    assert.equal(a.over, 15)
    assert.equal(a.total, 40)
    assert.match(a.note ?? "", /first 25 of 40/)
  })
  it("a total the flow reports counts even when it sent only the first ones", async () => {
    const a = await readEach(rows(25).map(r => r.link), "text", 60, async () => page("1"))
    assert.equal(a.over, 35)
  })
  it("each.max lowers the cap", async () => {
    const a = await readEach(rows(10).map(r => r.link), "text", 10, async () => page("1"), WEB_EACH_BUDGET_MS, 3)
    assert.equal(a.count, 3)
    assert.equal(a.over, 7)
  })
  it("a redirect to another host fails only that item, and is never requested", async () => {
    const asked: string[] = []
    const a = await readEach(["https://shop.example/a", "https://shop.example/b"], "text", 2, async u => { asked.push(u); return u.endsWith("/a") ? redirect("https://169.254.169.254/latest") : page("2") })
    assert.equal(a.results[0].ok, false)
    assert.equal((a.results[0] as { error: string }).error, "it was sent on to an address it may not read")
    assert.equal(a.results[1].ok, true)
    assert.ok(!asked.includes("https://169.254.169.254/latest"))
  })
  it("a redirect to the same host's www twin is followed", async () => {
    const a = await readEach(["https://shop.example/a"], "text", 1, async u => (u === "https://shop.example/a" ? redirect("https://www.shop.example/a") : page("3")))
    assert.equal(a.results[0].ok, true)
  })
  it("nothing in the list reads nothing", async () => {
    const a = await readEach([], "text", 0, async () => { throw new Error("never") })
    assert.deepEqual([a.count, a.failed, a.over, a.results.length], [0, 0, 0, 0])
  })
  it("not an array reads nothing; non-strings are that item's error", async () => {
    assert.equal((await readEach({ x: 1 }, "text", 1, async () => page("1"))).count, 0)
    const a = await readEach([42, null, "https://shop.example/a"], "text", 3, async () => page("1"))
    assert.deepEqual(a.results.map(r => r.ok), [false, false, true])
  })
  it("reads five at a time, not all at once", async () => {
    let now = 0, peak = 0
    await readEach(rows(25).map(r => r.link), "text", 25, async () => { now++; peak = Math.max(peak, now); await new Promise(r => setTimeout(r, 5)); now--; return page("1") })
    assert.equal(peak, 5)
  })
  it("addresses left when the time is used up are 'took too long', never read", async () => {
    const asked: string[] = []
    const a = await readEach(rows(6).map(r => r.link), "text", 6, async u => { asked.push(u); return page("1") }, 0)
    assert.ok(a.results.every(r => r.ok === false && (r as { error: string }).error === "it took too long"))
    assert.equal(asked.length, 0)
  })
  it("a long page is cut to keep 25 of them together; huge json is refused for that item", async () => {
    const big = reply(200, `<html><head><title>t</title></head><body>${"word ".repeat(30_000)}</body></html>`)
    const a = await readEach(["https://shop.example/a"], "text", 1, async () => big)
    const r = a.results[0] as { text: string; cut: boolean }
    assert.ok(r.text.length <= 20_001 && r.cut)
    const j = await readEach(["https://shop.example/a"], "json", 1, async () => reply(200, JSON.stringify({ a: "x".repeat(150_000) }), { "content-type": "application/json" }))
    assert.match((j.results[0] as { error: string }).error, /too big/)
  })
  it("errors never echo the address", async () => {
    const a = await readEach(["https://shop.example/secret?token=abc", "http://shop.example/secret?token=abc"], "text", 2, async () => reply(500, "no"))
    for (const r of a.results) assert.doesNotMatch(JSON.stringify(r), /token=abc|secret/)
  })
})

describe("the test run and the compiled step", () => {
  const run = (p: Plan, list: unknown, web: (u: string) => Reply | Promise<Reply>) => {
    const urls: string[] = []
    return testRun(p, {}, false, {
      read: async () => list, ai: async () => JSON.stringify({ line: "x", unsure: false }),
      web: async u => { urls.push(u); return web(u) },
    }).then(t => ({ t, urls }))
  }
  it("reads each row's address for real and the rest of the plan sees the results", async () => {
    const { t, urls } = await run(each(), rows(3), u => page(u.slice(-1)))
    const w = t.trace.find(s => s.step === "web")!
    assert.equal(w.did, "ran")
    const o = w.output as { count: number; failed: number; results: { title: string }[] }
    assert.deepEqual([o.count, o.failed, o.results.map(r => r.title)], [3, 0, ["1", "2", "3"]])
    assert.deepEqual(urls, rows(3).map(r => r.link))
    assert.equal(t.reachedEnd, true)
    assert.equal(t.held.length, 1)
  })
  it("a mix of good and bad rows: the step runs, the bad ones are errors inside it", async () => {
    const list = [...rows(2), { name: "bad", link: "http://plain.example/p" }, { name: "private", link: "https://10.0.0.5/p" }, { name: "empty", link: "" }]
    const { t, urls } = await run(each(), list, () => page("9"))
    const o = t.trace.find(s => s.step === "web")!.output as { count: number; failed: number }
    assert.deepEqual([o.count, o.failed], [5, 3])
    assert.equal(urls.length, 2, "only the two good addresses are requested")
  })
  it("more than 25 rows: 25 read, the line says so", async () => {
    const { t, urls } = await run(each(), rows(40), () => page("1"))
    const o = t.trace.find(s => s.step === "web")!.output as { count: number; over: number; note: string }
    assert.deepEqual([o.count, o.over, urls.length], [25, 15, 25])
    assert.match(o.note, /first 25 of 40/)
    assert.match(eachFound(o), /15 more were left out/)
  })
  it("an empty list reads nothing and does not fail the run", async () => {
    const { t, urls } = await run(each(), [], () => page("1"))
    assert.equal(t.trace.find(s => s.step === "web")!.did, "ran")
    assert.equal(urls.length, 0)
  })
  it("the flow sends only the step's name, the first addresses and the total, from where there is no URL", async () => {
    const route = { url: "https://50agents.example/hooks/automations/tool/agent-1", header: "h", key: "k".repeat(64) }
    const steps = compile(each(), { action: () => ({ actionId: "a", authId: "b" }), aiActionId: "ai", tool: route })
    const step = steps.find(s => s.stepname === "web")!
    assert.doesNotMatch(step.code, /new URL|TextDecoder/)
    const sent: Record<string, unknown>[] = []
    const ctx = vm.createContext({ Date, JSON, Math, Number, String, Array, Object, Intl, Promise, Error, RegExp, Boolean, Symbol, Set, Map, fetch: async (_u: string, o: { body: string }) => { sent.push(JSON.parse(o.body)); return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, answer: { count: 0 } }) } } })
    const fn = vm.runInContext(`(async function (context, fetch) {\n${step.code}\n})`, ctx) as (c: unknown, f: unknown) => Promise<unknown>
    await fn({ req: { body: {} }, res: { came_in: {}, sheet: rows(40) } }, (ctx as { fetch: unknown }).fetch)
    assert.equal(sent[0].step, "web")
    assert.equal((sent[0].urls as string[]).length, 25)
    assert.equal(sent[0].total, 40)
  })
  it("the same address twice is requested once; a when on the event skips the step, one on the item filters", async () => {
    const asked: string[] = []
    const a = await readEach(["https://shop.example/a", "https://shop.example/a", "https://shop.example/b"], "text", 3, async u => { asked.push(u); return page("1") })
    assert.equal(asked.length, 2)
    assert.deepEqual(a.results.map(r => r.ok), [true, true, true])
    const skipped = each({ when: { path: "event.go", op: "equals", values: ["yes"] } })
    const { t, urls } = await run(skipped, rows(2), () => page("1"))
    assert.equal(t.trace.find(s => s.step === "web")!.did, "skipped")
    assert.equal(urls.length, 0)
    const filt = each({ when: { path: "item.name", op: "equals", values: ["item 2"] } })
    const r = await run(filt, rows(3), () => page("1"))
    assert.equal(r.urls.length, 1)
  })
  it("a row without the address key sends an empty address, which that item refuses", async () => {
    const { t } = await run(each(), [{ name: "no link" }, ...rows(1)], () => page("1"))
    const o = t.trace.find(s => s.step === "web")!.output as { count: number; failed: number }
    assert.deepEqual([o.count, o.failed], [2, 1])
  })
})

describe("the route for an api step with each", () => {
  const AUTO = "agent-each"
  const live = (p: Plan) => ({ automation: () => ({ kind: "automation", status: "live", plan: p }), running: () => false })
  const body = (b: unknown) => JSON.stringify(b)
  it("reads the addresses the flow sends and answers one result each", async () => {
    const key = newToolKey(AUTO, bindsOf(each()))
    const asked: string[] = []
    const r = await webCall(AUTO, key, body({ step: "web", urls: ["https://shop.example/1", "https://shop.example/2"], total: 2 }), { ...live(each()), send: async u => { asked.push(u); return page("5") } })
    assert.equal(r.status, 200)
    assert.equal((r.body.answer as { count: number }).count, 2)
    assert.equal(asked.length, 2)
  })
  it("private, http and IP addresses in the body are refused per item, never requested", async () => {
    const key = newToolKey("agent-each2", bindsOf(each()))
    const asked: string[] = []
    const r = await webCall("agent-each2", key, body({ step: "web", urls: ["http://shop.example/1", "https://169.254.169.254/latest/meta-data", "https://localhost/x", "https://[::1]/x", "https://2130706433/"], total: 5 }), { ...live(each()), send: async u => { asked.push(u); return page("5") } })
    assert.equal(r.status, 200)
    assert.equal((r.body.answer as { failed: number }).failed, 5)
    assert.equal(asked.length, 0)
  })
  it("a body that is not a list of strings is a 400", async () => {
    const key = newToolKey("agent-each3", bindsOf(each()))
    for (const urls of ["https://a.example/", { 0: "x" }, [1, 2], undefined]) {
      const r = await webCall("agent-each3", key, body({ step: "web", urls }), { ...live(each()), send: async () => page("1") })
      assert.equal(r.status, 400, JSON.stringify(urls))
    }
  })
  it("a wrong key is a 404 and a paused automation reads nothing", async () => {
    const key = newToolKey("agent-each4", bindsOf(each()))
    assert.equal((await webCall("agent-each4", "wrong", body({ step: "web", urls: [] }), { ...live(each()), send: async () => page("1") })).status, 404)
    const paused = { automation: () => ({ kind: "automation", status: "paused", plan: each() }), running: () => false }
    assert.equal((await webCall("agent-each4", key, body({ step: "web", urls: ["https://shop.example/1"] }), paused)).status, 409)
  })
  it("each address counts in the caps: 25 at once is 25 of the 30 a minute", async () => {
    const id = "agent-each5", key = newToolKey(id, bindsOf(each())), urls = rows(25).map(r => r.link)
    const send = async () => page("1")
    assert.equal((await webCall(id, key, body({ step: "web", urls }), { ...live(each()), send })).status, 200)
    assert.equal((await webCall(id, key, body({ step: "web", urls }), { ...live(each()), send })).status, 429, "a second 25 inside the minute is over 30")
    assert.equal(underToolCaps("someone-else"), true)
  })
  it("the flow cannot ask for more than the step's own max", async () => {
    const id = "agent-each6", key = newToolKey(id, bindsOf(each())), asked: string[] = []
    const p = each({ each: { over: "sheet", max: 2 } })
    const r = await webCall(id, key, body({ step: "web", urls: rows(10).map(x => x.link), total: 10 }), { ...live(p), send: async u => { asked.push(u); return page("1") } })
    assert.equal((r.body.answer as { count: number; over: number }).count, 2)
    assert.equal(asked.length, 2)
  })
  it("a stale flow is refused: the key is bound to what the step pointed at", async () => {
    const id = "agent-each7", p = each()
    const old = each({ each: { over: "other" } })
    const key = newToolKey(id, bindsOf(old))
    const r = await webCall(id, key, body({ step: "web", urls: [] }), { ...live(p), send: async () => page("1") })
    assert.equal(r.status, 409)
  })
})

describe("the track, the record and the charge", () => {
  it("the station reads each address and its settings never show one", () => {
    const t = trackOf(each(), { test: undefined, tools: [] } as never)
    const st = t.stations.find(s => s.key === "web")!
    assert.deepEqual(st.settings.map(x => x.value), ["each address in the list", "a page"])
  })
  it("eachFound: how many were read, how many could not be, how many were left out", () => {
    assert.equal(eachFound({ count: 4, failed: 1, over: 0 }), "Read 3 of 4 addresses, 1 could not be read")
    assert.equal(eachFound({ count: 25, failed: 0, over: 15 }), "Read 25 of 25 addresses; 15 more were left out (25 at most a run)")
    assert.equal(eachFound({ count: 1, failed: 0, over: 0 }), "Read 1 of 1 address")
  })
  it("one read is charged for each page that came back", () => {
    const fr = { steps: [{ id: "web", ok: true, creditsUsed: 0 }], results: { web: { count: 5, failed: 2, results: [] } } } as never
    const out = chargesOf(each(), fr, { name: "x", kind: "automation", id: "a", crew: [] } as never, () => "read")
    assert.equal(out.filter(c => c.app === "Web").length, 3)
  })
})
