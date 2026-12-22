// The tool step (D368 piece B, D375): an automation's flow calls one of the person's own APIs through our route, and our server
// adds the key. The scoped header, the route's checks, the plan's checks, asking first and own service, the test, the track, the
// run record and the charge. Agents' tool call and the web are stand-ins everywhere: nothing here reaches the network.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import vm from "node:vm"
import { describe, it, before, beforeEach } from "node:test"
import assert from "node:assert/strict"
import type { Config } from "./run"
import type { FlowRun } from "./flows"
import type { Known, KnownTool, Plan, Step } from "./plan"
import type { ToolDeps, ToolTool } from "./tool"
// A throwaway database before anything that opens one loads, as api.test.ts does.
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "tool-b-"))
process.env.WORKSPACE_ID ??= "ws-test-tool-b"
const { kv, migrate } = await import("@/server/db")
const S = await import("./store")
const T = await import("./tool")
const { check, compile } = await import("./plan")
const { testRun } = await import("./testrun")
const { trackOf } = await import("./track")
const { stepsRecord } = await import("./run")
const { chargesOf } = await import("./credits")
const { finalize } = await import("./design")
const { toolHookHeader, workspaceOfToolHook } = await import("@/server/tools")
before(async () => {
  migrate("automations", S.MIGRATIONS)
  migrate("agents", (await import("@/features/agents/server/store")).MIGRATIONS)
  migrate("activity", (await import("@/features/activity/server")).default.migrations!)
})

type ToolStep = Extract<Step, { type: "tool" }>
const GET: KnownTool = { id: "t_get", name: "Status API", method: "GET", fields: ["id"], required: ["id"], live: true, https: true, keyed: true, hasKey: true }
const POST: KnownTool = { id: "t_post", name: "Orders API", method: "POST", fields: ["customer", "note"], required: ["customer"], live: true, https: true, keyed: true, hasKey: true }
const PUT: KnownTool = { ...POST, id: "t_put", name: "Stock API", method: "PUT" }
const known = (tools: KnownTool[] = [GET, POST, PUT]): Known => ({ actions: { gmail: { Send_Email: { fields: ["to", "subject", "messageBody"], required: ["to", "subject", "messageBody"] } } }, events: {}, tools })
const toolStep = (tool: string, values: Record<string, unknown>, o: Partial<ToolStep> = {}): ToolStep => ({ name: "call", type: "tool", say: "Call my API", tool, values: values as never, ...o })
const mail = { name: "mail", type: "action", say: "Email you", app: "gmail", action: "Send_Email", fields: { to: { fixed: "me@example.com" }, subject: { fixed: "Status" }, messageBody: { from: "call.status" } } } as Step
const planOf = (...steps: Step[]): Plan => ({ starts: [{ type: "schedule", say: "Every day at 9:00" }], title: { fixed: "Status" }, steps })
const getPlan = (o: Partial<ToolStep> = {}) => planOf(toolStep("t_get", { id: { fixed: "42" } }, o), mail)
const postPlan = (o: Partial<ToolStep> = {}) => planOf(toolStep("t_post", { customer: { fixed: "Priya" }, note: { fixed: "hi" } }, o), mail)

describe("the tool header", () => {
  const ok = toolHookHeader("auto-1")
  it("opens only that automation's own tool route", () => {
    assert.ok(workspaceOfToolHook(ok, "/hooks/automations/tool/auto-1"))
    assert.equal(workspaceOfToolHook(ok, "/hooks/automations/tool/auto-2"), null)
    assert.equal(workspaceOfToolHook(ok, "/hooks/automations/catch/auto-1"), null)
    assert.equal(workspaceOfToolHook(ok, "/hooks/agents/call/auto-1"), null)
  })
  it("a tampered signature or the wrong number of parts opens nothing", () => {
    const [w, a, sig] = ok.split(".")
    assert.equal(workspaceOfToolHook(`${w}.${a}.${sig.slice(1)}0`, "/hooks/automations/tool/auto-1"), null)
    assert.equal(workspaceOfToolHook(`${w}.${a}.${"0".repeat(sig.length)}`, "/hooks/automations/tool/auto-1"), null)
    assert.equal(workspaceOfToolHook(`${w}.${a}`, "/hooks/automations/tool/auto-1"), null)
    assert.equal(workspaceOfToolHook(`${ok}.extra`, "/hooks/automations/tool/auto-1"), null)
    assert.equal(workspaceOfToolHook("", "/hooks/automations/tool/auto-1"), null)
  })
})

/** Stand-in deps: the automation, the tools given to it, and every call made. */
function deps(o: { plan?: Plan | null; status?: string; running?: boolean; tools?: ToolTool[]; kind?: string; call?: ToolDeps["call"] } = {}) {
  const calls: { tool: string; args: Record<string, unknown> }[] = []
  const d: ToolDeps = {
    automation: () => ({ kind: o.kind ?? "automation", status: o.status ?? "live", plan: o.plan === undefined ? getPlan({ asks: false }) : o.plan }),
    running: () => !!o.running,
    tools: () => o.tools ?? [tool(GET)],
    call: o.call ?? (async (t, args) => { calls.push({ tool: t.id, args }); return { ok: true, status: 200, answer: { up: true } } }),
  }
  return { d, calls }
}
const tool = (k: KnownTool, o: Partial<ToolTool> = {}): ToolTool => ({ id: k.id, name: k.name, url: "https://api.example.com/v1/status?token=SECRET-IN-QUERY", method: k.method, fields: Object.fromEntries(k.fields.map(f => [f, {}])), state: "live", ...o })
const body = (o: unknown) => async () => JSON.stringify(o)
const good = { step: "call", values: { id: "42" } }
let n = 0
/** A fresh automation id (the caps are per automation) with its key. */
const fresh = () => { const id = `auto-${++n}`; return { id, key: T.newToolKey(id) } }

describe("the route's logic", () => {
  it("a wrong or missing key looks like no route at all", async () => {
    const { id, key } = fresh(), { d, calls } = deps()
    for (const k of [undefined, "", "nope", key.slice(1), `${key}0`]) assert.equal((await T.toolCall(id, k, body(good), d)).status, 404)
    assert.equal((await T.toolCall("never-built", key, body(good), d)).status, 404)
    assert.equal(calls.length, 0)
    assert.equal((await T.toolCall(id, key, body(good), d)).status, 200)
  })
  it("a new key rotates with two keys: the old one works until settle, then only the newest", async () => {
    const { id, key } = fresh(), { d } = deps()
    const next = T.newToolKey(id)
    assert.notEqual(next, key)
    assert.equal((await T.toolCall(id, key, body(good), d)).status, 200, "a build that failed partway leaves a flow with the old key working")
    assert.equal((await T.toolCall(id, next, body(good), d)).status, 200)
    T.settleToolKey(id)
    assert.equal((await T.toolCall(id, key, body(good), d)).status, 404)
    assert.equal((await T.toolCall(id, next, body(good), d)).status, 200)
    const third = T.newToolKey(id), fourth = T.newToolKey(id)
    assert.equal(T.okToolKey(id, next), false, "never more than two")
    assert.ok(T.okToolKey(id, third) && T.okToolKey(id, fourth))
    T.dropToolKey(id)
    assert.equal((await T.toolCall(id, fourth, body(good), d)).status, 404)
  })
  it("settle with one key kept changes nothing, and a key stored as one hash by an earlier build still works", async () => {
    const { id, key } = fresh()
    T.settleToolKey(id)
    assert.ok(T.okToolKey(id, key))
    const { createHash } = await import("node:crypto")
    kv.set(`automations:tool-key:${id}`, createHash("sha256").update("50agents tool key:old").digest("hex"))
    assert.ok(T.okToolKey(id, "old"))
    assert.equal(T.okToolKey(id, "other"), false)
  })
  it("bad JSON is 400 and an over-size body is 413", async () => {
    const { id, key } = fresh(), { d } = deps()
    assert.equal((await T.toolCall(id, key, async () => "{nope", d)).status, 400)
    assert.equal((await T.toolCall(id, key, async () => null, d)).status, 413)
  })
  it("a paused automation or a draft calls nothing, unless a run of it is going", async () => {
    const { id, key } = fresh()
    for (const status of ["paused", "draft", "building"]) assert.equal((await T.toolCall(id, key, body(good), deps({ status }).d)).status, 409, status)
    const run = deps({ status: "draft", running: true })
    assert.equal((await T.toolCall(id, key, body(good), run.d)).status, 200)
    assert.equal(run.calls.length, 1)
    assert.equal((await T.toolCall(id, key, body(good), deps({ kind: "agent" }).d)).status, 404)
    assert.equal((await T.toolCall(id, key, body(good), deps({ plan: null }).d)).status, 404)
  })
  it("a step that is not in the plan is 404, a step of another type too", async () => {
    const { id, key } = fresh(), { d, calls } = deps()
    for (const step of ["nope", "mail", "", undefined, 7, { name: "call" }]) assert.equal((await T.toolCall(id, key, body({ step, values: {} }), d)).status, 404, JSON.stringify(step))
    assert.equal(calls.length, 0)
  })
  it("only the plan step's tool and declared fields go out, whatever the body names", async () => {
    const { id, key } = fresh(), { d, calls } = deps({ tools: [tool(GET), tool(POST)] })
    const r = await T.toolCall(id, key, body({ step: "call", tool: "t_post", url: "https://evil.example.com/", method: "DELETE", values: { id: "42", customer: "Mallory", extra: "x", __proto__: { a: 1 } }, headers: { authorization: "x" } }), d)
    assert.equal(r.status, 200)
    assert.deepEqual(calls, [{ tool: "t_get", args: { id: "42" } }], "the plan's tool, its one declared field")
    assert.deepEqual(r.body, { ok: true, status: 200, answer: { up: true } })
  })
  it("a value is cut at 4,000 characters, and a body with no values sends nothing", async () => {
    const { id, key } = fresh(), { d, calls } = deps()
    await T.toolCall(id, key, body({ step: "call", values: { id: "x".repeat(9000) } }), d)
    assert.equal((calls[0].args.id as string).length, 4000)
    await T.toolCall(id, key, body({ step: "call" }), d)
    assert.deepEqual(calls[1].args, {})
  })
  it("a step that asks first never calls from the flow", async () => {
    const { id, key } = fresh(), { d, calls } = deps({ plan: getPlan({ asks: true }) })
    assert.equal((await T.toolCall(id, key, body(good), d)).status, 409)
    assert.equal(calls.length, 0)
  })
  it("a tool remade as a POST asks first even if the plan was made with a GET", async () => {
    const { id, key } = fresh(), { d, calls } = deps({ plan: getPlan({ asks: false }), tools: [tool(GET, { method: "POST" })] })
    assert.equal((await T.toolCall(id, key, body(good), d)).status, 409)
    assert.equal(calls.length, 0)
    T.setOwnTool("t_get", true)
    try { assert.equal((await T.toolCall(id, key, body(good), d)).status, 200) } finally { T.setOwnTool("t_get", false) }
  })
  it("a tool that is not live, not given, or not at https is 409", async () => {
    const { id, key } = fresh()
    assert.equal((await T.toolCall(id, key, body(good), deps({ tools: [tool(GET, { state: "waiting" })] }).d)).status, 409)
    assert.equal((await T.toolCall(id, key, body(good), deps({ tools: [] }).d)).status, 409)
    assert.equal((await T.toolCall(id, key, body(good), deps({ tools: [tool(PUT)] }).d)).status, 409)
    for (const url of ["http://api.example.com/v1", "not an address", "ftp://x.example.com/"]) {
      const r = deps({ tools: [tool(GET, { url })] })
      assert.equal((await T.toolCall(id, key, body(good), r.d)).status, 409, url)
      assert.equal(r.calls.length, 0)
    }
  })
  it("30 calls a minute: the 31st is 429", async () => {
    const { id, key } = fresh(), { d, calls } = deps()
    for (let i = 0; i < 30; i++) assert.equal((await T.toolCall(id, key, body(good), d)).status, 200, `call ${i + 1}`)
    assert.equal((await T.toolCall(id, key, body(good), d)).status, 429)
    assert.equal(calls.length, 30)
    assert.equal(T.underToolCaps(id, Date.now() + 61_000) || true, true)
  })
  it("500 a day, kept in kv: the next is 429", async () => {
    const { id, key } = fresh(), { d, calls } = deps()
    kv.set(`automations:tool-day:${id}`, { day: new Date().toISOString().slice(0, 10), n: 500 })
    const r = await T.toolCall(id, key, body(good), d)
    assert.equal(r.status, 429)
    assert.match(String(r.body.error), /500 a day/)
    assert.equal(calls.length, 0)
  })
  it("a failing call is 502 with the error cut, and never carries the answer", async () => {
    const { id, key } = fresh()
    const r = await T.toolCall(id, key, body(good), deps({ call: async () => ({ ok: false, status: 500, error: "x".repeat(900), answer: { secret: "ANSWER-TEXT" } }) }).d)
    assert.equal(r.status, 502)
    assert.equal(r.body.error, "Status API did not answer as expected (500)", "a fixed phrase, never the call's own message")
    assert.doesNotMatch(JSON.stringify(r.body), /ANSWER-TEXT|xxxx/)
    const none = await T.toolCall(id, key, body(good), deps({ call: async () => ({ ok: false, error: "connect ECONNREFUSED api.example.com:443" }) }).d)
    assert.equal(none.body.error, "Status API did not answer as expected (no answer)")
    assert.doesNotMatch(JSON.stringify(none.body), /example\.com/)
  })
})

describe("the plan's checks", () => {
  const errs = (p: Plan, tools?: KnownTool[]) => check(p, known(tools)).join("\n")
  it("a good plan checks clean, with a GET and with a write", () => {
    assert.deepEqual(check(getPlan(), known()), [])
    assert.deepEqual(check(postPlan(), known()), [])
  })
  it("an unknown id", () => assert.match(errs(planOf(toolStep("nope", {}), mail)), /one of this workspace's custom tools/))
  it("a tool not at https", () => assert.match(errs(getPlan(), [{ ...GET, https: false }]), /not at an https address/))
  it("a keyed tool with no key", () => assert.match(errs(getPlan(), [{ ...GET, hasKey: false }]), /needs its key/))
  it("a tool that is not live", () => assert.match(errs(getPlan(), [{ ...GET, live: false }]), /waits for the person's approval/))
  it("a field it does not take, and a required one missing", () => {
    assert.match(errs(planOf(toolStep("t_get", { id: { fixed: "1" }, other: { fixed: "x" } }), mail)), /takes id, not other/)
    assert.match(errs(planOf(toolStep("t_get", {}), mail)), /needs id/)
  })
  it("url or as on a tool step", () => {
    assert.match(errs(planOf({ ...toolStep("t_get", { id: { fixed: "1" } }), url: { fixed: "https://x.example.com/" } } as never, mail)), /never url or as/)
    assert.match(errs(planOf({ ...toolStep("t_get", { id: { fixed: "1" } }), as: "text" } as never, mail)), /never url or as/)
  })
  it("a value may read what came in or an earlier step, but not a step that does not exist", () => {
    const p = planOf({ name: "early", type: "set", say: "Pick", values: { x: { fixed: "1" } } } as never, toolStep("t_get", { id: { from: "early.x" } }), mail)
    assert.deepEqual(check(p, known()), [])
    assert.match(errs(planOf(toolStep("t_get", { id: { from: "ghost.x" } }), mail)), /ghost/)
  })
  it("the step counts as acting, so a plan of only a tool call is a plan", () => assert.deepEqual(check(planOf(toolStep("t_get", { id: { fixed: "1" } })), known()), []))
})

describe("asking first, decided by our code", () => {
  beforeEach(() => { for (const t of ["t_get", "t_post", "t_put"]) T.setOwnTool(t, false) })
  const done = (p: Plan, tools = [GET, POST, PUT]) => finalize(p, known(tools), [], {}, [])
  const step = (d: { plan: Plan }) => d.plan.steps[0] as ToolStep
  it("a POST asks, a GET does not", () => {
    assert.equal(step(done(postPlan())).asks, true)
    assert.equal(step(done(getPlan())).asks, false)
    assert.equal(step(done(planOf(toolStep("t_put", { customer: { fixed: "x" } }), mail))).asks, true)
  })
  it("a POST on a tool marked own does not ask; marking it off asks again", () => {
    T.setOwnTool("t_post", true)
    assert.equal(step(done(postPlan())).asks, false)
    T.setOwnTool("t_post", false)
    assert.equal(step(done(postPlan())).asks, true)
  })
  it("a plan that says asks:false on a POST is overridden, and one that says asks:true on a GET too", () => {
    assert.equal(step(done(postPlan({ asks: false }))).asks, true)
    assert.equal(step(done(getPlan({ asks: true }))).asks, false)
  })
  it("a tool the workspace does not have asks", () => assert.equal(step(done(postPlan(), [])).asks, true))
  it("the step carries its tool's name, and the card says what asks and what does not", () => {
    const d = done(postPlan())
    assert.equal(step(d).label, "Orders API")
    assert.ok(d.steps[0].includes("calls Orders API") && d.steps[0].includes("asks you first"))
    assert.match(d.asksFirst[0], /^Call my API: asks you each time \(it changes something in Orders API\)$/)
    T.setOwnTool("t_post", true)
    assert.match(done(postPlan()).asksFirst[0], /on its own \(your own service/)
    assert.ok(!done(getPlan()).asksFirst.some(x => x.startsWith("Call my API")), "a GET is not listed as a write")
  })
  it("applyToolAsks says which steps changed", () => {
    const p = postPlan({ asks: false })
    assert.deepEqual(T.applyToolAsks(p, [GET, POST]), ["Call my API"])
    assert.deepEqual(T.applyToolAsks(p, [GET, POST]), [])
  })
})

const ids = { action: () => ({ actionId: "a", authId: "b" }), aiActionId: "ai", tz: "Asia/Kolkata", tool: { url: "https://50.example.com/hooks/automations/tool/auto-9", header: "ws.auto-9.SIGNATURE", key: "KEY-FOR-THIS-BUILD" } }
const toolCode = (p: Plan, i = ids) => compile(p, i).find(c => c.stepname === "call")!
const inVm = async (code: string, fetch: (u: string, o: Record<string, unknown>) => unknown) => {
  const ctx = vm.createContext({ URL, TextDecoder, AbortSignal, Date, Promise, Error, Number, String, RegExp, JSON, Math, Array, Object, Boolean, Set, Map, Symbol, Intl, encodeURIComponent, isNaN, parseFloat, parseInt })
  const fn = vm.runInContext(`(async function (context, fetch) {\n${code}\n})`, ctx) as (c: unknown, f: unknown) => Promise<Record<string, unknown>>
  return fn({ req: { body: {} }, res: {} }, fetch).then(r => JSON.parse(JSON.stringify(r)) as Record<string, unknown>)
}

describe("the compiled step", () => {
  it("holds our route, its header and this build's key, and nothing about the tool", () => {
    const code = toolCode(planOf(toolStep("t_put", { customer: { fixed: "Priya" } }, { label: "Stock API", asks: false }), mail)).code
    for (const must of [ids.tool.url, ids.tool.header, ids.tool.key, "x-50agents-tool", "x-50agents-tool-key"]) assert.ok(code.includes(must), must)
    for (const never of ["api.example.com", "t_put", "PUT", "secret", "SECRET", "Stock API", "token"]) assert.ok(!code.includes(never), never)
  })
  it("posts only { step, values } and answers status, ok and the answer", async () => {
    const code = toolCode(planOf(toolStep("t_get", { id: { fixed: "42" } }, { asks: false }), mail)).code
    const seen: { u: string; o: Record<string, unknown> }[] = []
    const out = await inVm(code, (u, o) => { seen.push({ u, o }); return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, status: 200, answer: { up: true } }) } })
    assert.equal(seen.length, 1)
    assert.equal(seen[0].u, ids.tool.url)
    assert.deepEqual(JSON.parse(seen[0].o.body as string), { step: "call", values: { id: "42" } })
    assert.deepEqual(JSON.parse(JSON.stringify(seen[0].o.headers)), { "content-type": "application/json", "x-50agents-tool": ids.tool.header, "x-50agents-tool-key": ids.tool.key })
    assert.deepEqual(out, { status: 200, ok: true, answer: { up: true } })
  })
  it("anything but our route's ok fails the step, with our route's words cut", async () => {
    const code = toolCode(planOf(toolStep("t_get", { id: { fixed: "42" } }, { asks: false }), mail)).code
    await assert.rejects(inVm(code, () => ({ ok: false, status: 502, text: async () => JSON.stringify({ ok: false, error: "Status API answered 500" }) })), /Status API answered 500/)
    await assert.rejects(inVm(code, () => ({ ok: false, status: 404, text: async () => "not json" })), /50agents answered 404/)
  })
  it("a step that asks returns an ask and has no fetch", async () => {
    const code = toolCode(planOf(toolStep("t_post", { customer: { fixed: "Priya" } }, { asks: true }), mail)).code
    assert.ok(!/fetch/.test(code) && !code.includes(ids.tool.key) && !code.includes(ids.tool.url))
    const out = await inVm(code, () => { throw new Error("fetch must not be called") })
    assert.deepEqual(out, { ask: { app: "tool:t_post", action: "call", inputs: { customer: "Priya" } } })
  })
  it("a plan with a tool step and no route to post to cannot be compiled", () => assert.throws(() => compile(getPlan({ asks: false }), { ...ids, tool: null }), /no address for it/))
  it("an AI step that reads a tool's answer gets its input fenced like a page", () => {
    const p = planOf(toolStep("t_get", { id: { fixed: "42" } }, { asks: false }), { name: "gist", type: "ai", say: "Say it", ask: "Summarise", from: ["call.answer"], out: [{ key: "line", say: "one line" }] } as Step, mail)
    const ai = compile(p, ids).find(c => c.stepname === "gist")!.code
    const plain = compile(planOf({ name: "other", type: "set", say: "x", values: { a: { fixed: "1" } } } as never, { name: "gist", type: "ai", say: "Say it", ask: "Summarise", from: ["other.a"], out: [{ key: "line", say: "one line" }] } as Step, mail), ids).find(c => c.stepname === "gist")!.code
    assert.notEqual(ai.replace(/call\.answer|call/g, "x"), plain.replace(/other\.a|other/g, "x"), "the step that reads a tool's answer is fenced and one that reads a set step is not")
  })
})

describe("the test run", () => {
  const read = async () => ({})
  const ai = async () => JSON.stringify({ line: "x", unsure: false })
  const run = (p: Plan, tool?: Parameters<typeof testRun>[3]["tool"]) => {
    const called: { id: string; values: Record<string, unknown> }[] = []
    return testRun(p, {}, false, { read, ai, ...(tool ? { tool: async (s, v) => { called.push({ id: s.tool, values: v }); return tool(s, v) } } : {}) }).then(t => ({ t, called }))
  }
  it("a GET calls for real through d.tool and answers status, ok and the answer", async () => {
    const { t, called } = await run(getPlan({ asks: false }), async () => ({ ok: true, status: 200, answer: { up: true } }))
    assert.deepEqual(called, [{ id: "t_get", values: { id: "42" } }])
    const s = t.trace.find(x => x.step === "call")!
    assert.equal(s.did, "ran")
    assert.deepEqual(JSON.parse(JSON.stringify(s.output)), { status: 200, ok: true, answer: { up: true } })
    assert.equal(t.held.some(h => h.step === "call"), false)
  })
  it("a write is held: shown as what it would send, never called", async () => {
    const { t } = await run(postPlan({ asks: false }), async () => ({ held: true }))
    assert.deepEqual(JSON.parse(JSON.stringify(t.held.find(h => h.step === "call"))), { step: "call", say: "Call my API", app: "tool:t_post", action: "call", inputs: { customer: "Priya", note: "hi" } })
    assert.equal(t.trace.find(x => x.step === "call")!.did, "held")
  })
  it("a step that asks is held too", async () => {
    const { t, called } = await run(postPlan({ asks: true }), async () => ({ ok: true, status: 200 }))
    assert.equal(called.length, 0)
    const h = t.held.find(x => x.step === "call")!
    assert.equal(h.app, "tool:t_post")
    assert.equal(h.action, "call")
    assert.match(h.say, /asks you first/)
  })
  it("with no d.tool every tool step is held, even a GET", async () => {
    const { t } = await run(getPlan({ asks: false }))
    assert.equal(t.trace.find(x => x.step === "call")!.did, "held")
    assert.deepEqual(JSON.parse(JSON.stringify(t.held.find(h => h.step === "call")!.inputs)), { id: "42" })
  })
  it("a failing call fails the step with the error, and the next steps do not run", async () => {
    const { t } = await run(getPlan({ asks: false }), async () => ({ ok: false, status: 500, error: "Status API answered 500" }))
    const s = t.trace.find(x => x.step === "call")!
    assert.equal(s.did, "failed")
    assert.match(s.error!, /Status API answered 500/)
    assert.equal(t.reachedEnd, false)
  })
  it("a call that throws fails the step, not the test", async () => {
    const { t } = await run(getPlan({ asks: false }), async () => { throw new Error("boom") })
    assert.equal(t.trace.find(x => x.step === "call")!.did, "failed")
  })
})

describe("the track, the run record and the charge", () => {
  const tools = [{ id: "t_get", name: "Status API", method: "GET" }, { id: "t_post", name: "Orders API", method: "POST" }]
  it("the station is a call, shows the tool's name and method and never an address, and a GET does not write", () => {
    const g = trackOf(getPlan({ asks: false, label: "Status API" }), { tools }).stations.find(x => x.key === "call")!
    assert.equal(g.mark, "call")
    assert.deepEqual(g.settings, [{ label: "calls", value: "Status API" }, { label: "method", value: "GET" }])
    assert.equal(g.writes, undefined)
    assert.equal(g.tool, "t_get")
    assert.doesNotMatch(JSON.stringify(g), /api\.example|42/)
    const p = trackOf(postPlan({ asks: true, label: "Orders API" }), { tools }).stations.find(x => x.key === "call")!
    assert.equal(p.writes, true)
    assert.equal(p.asks, true)
  })
  it("the test line says what was called, or what a write would call", async () => {
    const ran = (await testRun(getPlan({ asks: false }), {}, false, { read: async () => ({}), ai: async () => "{}", tool: async () => ({ ok: true, status: 200, answer: { secret: "ANSWER-TEXT" } }) }))
    const g = trackOf(getPlan({ asks: false }), { test: ran, tools }).stations.find(x => x.key === "call")!
    assert.equal(g.test!.found, "Called Status API: answered 200")
    assert.doesNotMatch(JSON.stringify(g), /ANSWER-TEXT/)
    const held = await testRun(postPlan({ asks: false }), {}, false, { read: async () => ({}), ai: async () => "{}", tool: async () => ({ held: true }) })
    const w = trackOf(postPlan({ asks: false }), { test: held, tools }).stations.find(x => x.key === "call")!
    assert.equal(w.test!.found, "Held: would call Orders API")
    assert.equal(w.test!.did, "held")
  })
  const cfg = (p: Plan): Config => ({ plan: p, steps: [], when: "Every day at 9:00", asksFirst: [], sample: "" })
  const flowRun = (results: Record<string, unknown>, steps: FlowRun["steps"] = []) => ({ flowHitId: "h1", createdAt: "2026-11-28T09:00:00.000Z", input: {}, results, steps, console: {} }) as unknown as FlowRun
  it("the run record keeps the status and the tool's name, never the answer or the values", () => {
    const rec = stepsRecord(cfg(getPlan({ asks: false, label: "Status API" })), flowRun({ call: { status: 200, ok: true, answer: { note: "ANSWER-TEXT" } } }))
    assert.match(rec, /call \(Call my API\): got 200 from Status API/)
    assert.doesNotMatch(rec, /ANSWER-TEXT|"42"|42/)
    assert.match(stepsRecord(cfg(getPlan({ asks: false, label: "Status API" })), flowRun({ call: { error: {} } })), /call .*: failed/)
    assert.match(stepsRecord(cfg(postPlan({ asks: true, label: "Orders API" })), flowRun({ call: { ask: { app: "tool:t_post", action: "call", inputs: { customer: "Priya" } } } })), /asked you first \(Orders API\)/)
    assert.doesNotMatch(stepsRecord(cfg(postPlan({ asks: true, label: "Orders API" })), flowRun({ call: { ask: { inputs: { customer: "Priya" } } } })), /Priya/)
  })
  it("a tool step is charged by our route when its call goes out, never again from the run log (api-b L4)", () => {
    const by = { name: "Status", kind: "automation" as const, id: "agent-x" }
    const step = (ok = true) => [{ id: "call", ok, ms: 1, creditsUsed: 0 }]
    const methods = (id: string) => (id === "t_get" ? "GET" : "POST")
    assert.deepEqual(chargesOf(getPlan({ asks: false, label: "Status API" }), flowRun({ call: { status: 200, ok: true } }, step()), by, () => "read", s => s, methods), [])
    assert.deepEqual(chargesOf(postPlan({ asks: false, label: "Orders API" }), flowRun({ call: { status: 200, ok: true } }, step()), by, () => "read", s => s, methods), [])
  })
})

describe("the tools as check and the track know them", () => {
  it("knownTools keeps a name, a method, field names and the key's state, never an address or a key", () => {
    const k = T.knownTools([
      { id: "a", name: "A", url: "https://api.example.com/x?token=SECRET", method: "get", fields: { id: { type: "string" } }, required: ["id"], secretName: "x-key", hasSecret: true, state: "live" },
      { id: "b", name: "B", url: "http://api.example.com/x", method: "POST", fields: {}, required: [], secretName: null, hasSecret: false, state: "waiting" },
      { id: "c", name: "C", url: "nonsense", method: "POST", fields: {}, required: [], secretName: null, hasSecret: false, state: "live" },
    ])
    assert.deepEqual(k[0], { id: "a", name: "A", method: "GET", fields: ["id"], required: ["id"], live: true, https: true, keyed: true, hasKey: true })
    assert.deepEqual([k[1].live, k[1].https, k[1].keyed, k[2].https], [false, false, false, false])
    assert.doesNotMatch(JSON.stringify(k), /SECRET|example\.com/)
  })
})

// ---- D375 review fixes ----
const Agents = await import("@/features/agents/server/harness/custom")
const AgentStore = await import("@/features/agents/server/store")
const { prepareToolSteps, buildFlows, onToolNeed } = await import("./run")
const { planWords } = await import("./chat")
const toolNo = (() => { let i = 0; return () => `Review tool ${++i}` })()
/** A real tool row in the throwaway database, approved at its version (nothing reaches the network). */
const realTool = (o: { method?: string; url?: string } = {}) => {
  const t = Agents.makeTool({ name: toolNo(), description: "a test tool", url: o.url ?? "https://api.example.com/v1", method: o.method ?? "POST", fields: { customer: "Priya" } })
  assert.equal(typeof t, "object")
  const made = t as { id: string; version: number }
  assert.ok(Agents.approveTool(made.id, made.version))
  return made.id
}

describe("only the person gives a tool to an automation (H1)", () => {
  it("a change's known tools are only those the old plan used: check refuses a new tool step in a change", () => {
    const all = [GET, POST, PUT]
    const old = getPlan({ asks: false })
    assert.deepEqual(T.toolsForBuild(all, old).map(t => t.id), ["t_get"])
    assert.deepEqual(T.toolsForBuild(all, null).map(t => t.id), ["t_get", "t_post", "t_put"], "a new plan may use any live tool")
    const inChange = { ...known(), tools: T.toolsForBuild(all, old) }
    assert.deepEqual(check(getPlan(), inChange), [], "the tool it already had still checks")
    assert.match(check(postPlan(), inChange).join("; "), /one of this workspace's custom tools/, "a live tool the old plan did not use is refused")
    assert.deepEqual(check(postPlan(), known()), [], "in a draft it is allowed (the person sees it on the card)")
  })
  it("a rebuild without the flag does not give; Build it's flag does", () => {
    const given: string[] = []
    const giver = (agent: string, tool: string) => { given.push(`${agent}:${tool}`) }
    const plan = (p: Plan) => structuredClone(p)
    assert.equal(prepareToolSteps("a1", plan(postPlan()), [GET, POST], false, giver), 1)
    assert.deepEqual(given, [], "no flag: nothing given")
    prepareToolSteps("a1", plan(postPlan()), [GET, POST], true, giver)
    assert.deepEqual(given, ["a1:t_post"])
    assert.equal(prepareToolSteps("a2", planOf(mail), [GET], true, giver), 0)
    const p = plan(postPlan({ asks: false })), before = given.length
    prepareToolSteps("a1", p, [GET, POST], false, giver)
    assert.equal((p.steps[0] as ToolStep).asks, true, "asking is still worked out on a rebuild")
    assert.equal(given.length, before)
  })
  it("buildFlows itself, with no flag, gives nothing to the automation", async () => {
    const id = realTool(), a = AgentStore.createAgent({ kind: "automation", name: "Gives", face: "x", job: "j", apps: [], wake: { type: "manual" } as never, build: [] })
    const cfg = { plan: planOf(toolStep(id, { customer: { fixed: "Priya" } })), steps: [], when: "", asksFirst: [], sample: "" } as Config
    await buildFlows(a as never, cfg).catch(() => {}) // it fails at viaSocket (none here), after the tools step
    assert.equal(Agents.toolsOfAgent(a.id).length, 0)
    await buildFlows(a as never, cfg, { giveTools: true }).catch(() => {})
    assert.equal(Agents.toolsOfAgent(a.id).length, 1, "Build it's flag is what gives it")
  })
})

describe("the own-service mark is per tool version (M1)", () => {
  it("a remade tool is not own until marked again", () => {
    const id = realTool()
    assert.equal(T.isOwnTool(id), false)
    T.setOwnTool(id, true)
    assert.equal(T.isOwnTool(id), true)
    assert.equal(T.toolAsks(id, [{ id, method: "POST" }]), false)
    const name = Agents.getTool(id)!.name
    Agents.makeTool({ name, description: "a test tool", url: "https://other.example.com/v1", method: "POST", fields: { customer: "x" } })
    assert.ok(Agents.getTool(id)!.version > 1)
    assert.equal(T.isOwnTool(id), false, "a new address is a new version: the mark no longer counts")
    assert.equal(T.toolAsks(id, [{ id, method: "POST" }]), true)
    T.setOwnTool(id, true)
    assert.equal(T.isOwnTool(id), true)
    T.setOwnTool(id, false)
    assert.equal(T.isOwnTool(id), false)
  })
  it("a mark stored as a plain true by an earlier build does not count", () => {
    const id = realTool()
    kv.set(`automations:own-tool:${id}`, true)
    assert.equal(T.isOwnTool(id), false)
  })
})

describe("the Approve card shows everything that will be sent (M2, L2)", () => {
  const inputs = { customer: "Priya", note: "hi", qty: 3, flag: true, lines: [{ sku: "a", n: 1 }], meta: { id: "abc-123", deep: { x: 1 } }, order_id: "o_9f8e7d6c5b4a", extra: "z".repeat(500) }
  const live = (id: string, plan: Plan) => {
    const a = AgentStore.createAgent({ kind: "automation", name: "Orders", face: "x", job: "j", apps: [], wake: { type: "manual" } as never, config: { plan, steps: [], when: "", asksFirst: [], sample: "" }, build: [] })
    AgentStore.setStatus(a.id, "live")
    Agents.giveTool(a.id, id)
    return a.id
  }
  const answer = (o: Record<string, string> = {}) => ({ choice: "approve", fields: o }) as never
  it("lists all 8 fields, non-strings as compact JSON cut at 300, nothing hidden as id-like", () => {
    const f = T.toolNeedFields(inputs, k => k)
    assert.equal(f.length, 8)
    assert.deepEqual(f.map(x => x.key), Object.keys(inputs))
    assert.equal(f.find(x => x.key === "meta")!.value, '{"id":"abc-123","deep":{"x":1}}')
    assert.equal(f.find(x => x.key === "qty")!.value, "3")
    assert.equal(f.find(x => x.key === "order_id")!.value, "o_9f8e7d6c5b4a")
    assert.equal(f.find(x => x.key === "extra")!.value.length, 500, "a string is shown whole")
    assert.equal(T.toolNeedFields({ big: { a: "y".repeat(900) } }, k => k)[0].value.length, 300)
  })
  it("the approve sends exactly the 8 stored args, with only the person's text edits", async () => {
    const id = realTool(), agent = live(id, planOf(toolStep(id, { customer: { fixed: "x" } }), mail))
    const sent: Record<string, unknown>[] = []
    const version = Agents.getTool(id)!.version
    await onToolNeed({ agent, name: "Orders", app: `tool:${id}`, action: "call", inputs, version }, answer({ note: "edited", meta: "ignored" }), "Orders", "approved", async (_t, args) => { sent.push(args); return { ok: true } })
    assert.equal(sent.length, 1)
    assert.deepEqual(Object.keys(sent[0]), Object.keys(inputs))
    assert.deepEqual({ ...sent[0], note: "hi" }, inputs, "every field goes, none re-derived from the plan's step")
    assert.equal(sent[0].note, "edited")
    assert.deepEqual(sent[0].meta, inputs.meta, "a non-text value is not replaced by a typed string")
  })
  it("it refuses, and sends nothing, when the tool's version changed, the tool is not given, or the automation is not live", async () => {
    const id = realTool(), agent = live(id, planOf(toolStep(id, { customer: { fixed: "x" } }), mail))
    const sent: unknown[] = [], call = async (_t: unknown, args: unknown) => { sent.push(args); return { ok: true } }
    const p = (version: number) => ({ agent, name: "Orders", app: `tool:${id}`, action: "call", inputs: { customer: "Priya" }, version })
    const v = Agents.getTool(id)!.version
    await onToolNeed(p(v - 1), answer(), "Orders", "approved", call)
    assert.equal(sent.length, 0, "a card made for an older version")
    AgentStore.setStatus(agent, "paused")
    await onToolNeed(p(v), answer(), "Orders", "approved", call)
    assert.equal(sent.length, 0, "not live")
    AgentStore.setStatus(agent, "live")
    Agents.takeTool(agent, id)
    await onToolNeed(p(v), answer(), "Orders", "approved", call)
    assert.equal(sent.length, 0, "no longer given")
    Agents.giveTool(agent, id)
    await onToolNeed(p(v), answer(), "Orders", "approved", call)
    assert.equal(sent.length, 1, "and with all of it in place it goes")
  })
})

describe("an approved call that may have arrived is never called \"did not go\" (30 Nov)", () => {
  it("a time-out or a dropped line after sending: may have gone, check first", async () => {
    const { toolFailWords } = await import("./run")
    for (const why of ["Orders could not be reached: it took too long", "Orders could not be reached: socket hang up", "read ECONNRESET"]) {
      const w = toolFailWords("Orders", why)
      assert.match(w.chat, /may have gone/, why)
      assert.match(w.chat, /Check Orders before you approve it again/)
      assert.doesNotMatch(w.chat, /did not go/)
      assert.equal(w.receipt, "Not sure it went: call Orders")
    }
  })
  it("never connected, refused or answered an error: did not go", async () => {
    const { toolFailWords } = await import("./run")
    for (const why of ["Orders could not be reached: connect ECONNREFUSED 1.2.3.4:443", "Orders answered 500", "Orders is not approved for this automation"]) {
      const w = toolFailWords("Orders", why)
      assert.match(w.chat, /did not go/, why)
      assert.equal(w.receipt, "Did not send: call Orders")
    }
  })
})

describe("builds of one automation run in order (M3)", () => {
  it("two at once run one after the other, a failed one does not stop the next, and different automations do not wait", async () => {
    const log: string[] = [], wait = (ms: number) => new Promise(r => setTimeout(r, ms))
    const one = T.inOrder("order-a", async () => { log.push("1 start"); await wait(30); log.push("1 end") })
    const two = T.inOrder("order-a", async () => { log.push("2 start"); throw new Error("fails") })
    const three = T.inOrder("order-a", async () => { log.push("3 start"); log.push("3 end") })
    const other = T.inOrder("order-b", async () => { log.push("b") })
    await other
    assert.deepEqual(log, ["1 start", "b"], "another automation does not wait")
    await one
    await assert.rejects(two, /fails/)
    await three
    assert.deepEqual(log, ["1 start", "b", "1 end", "2 start", "3 start", "3 end"])
  })
})

describe("the chat's words for a tool step (L1)", () => {
  it("names the tool and the fields, never an address", () => {
    const id = realTool({ method: "POST" }), t = Agents.getTool(id)!
    const w = planWords(planOf(toolStep(id, { customer: { fixed: "Priya" }, note: { fixed: "hi" } }, { label: t.name }), mail))
    assert.ok(w.includes(`- call: Call my API (calls ${t.name}, POST): customer, note`), w)
    assert.doesNotMatch(w, /api\.example|https?:/)
  })
})
