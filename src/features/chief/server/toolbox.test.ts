import { test } from "node:test"
import assert from "node:assert/strict"
import type { AiTool } from "viasocket-apps"
import { CORE, moreTools, runTool, split } from "./toolbox"

// Step 4: Captain's toolbox, with a stand-in for the tool's own address
const T = (name: string, required: string[] = []): AiTool => ({ name, description: `${name} does a thing`, url: `https://app.example/hooks/x/${name}`, method: "POST", headers: { "x-50agents-hook": "lent" }, fields: { agent: { type: "string", description: "which agent" } }, requiredParams: required } as AiTool)
const lent = [T("find_apps"), T("run_action"), T("change_agent", ["agent"]), T("settings")]

test("core tools go in the call; the rest are listed in the prompt with their fields", () => {
  const { core, more } = split(lent)
  assert.deepEqual(core.map(t => t.name), ["find_apps", "run_action"])
  assert.deepEqual(more.map(t => t.name), ["change_agent", "settings"])
  const p = moreTools(more)
  assert.match(p, /- change_agent: change_agent does a thing\. Fields: agent\*\./)
  assert.ok(CORE.has("ask_person"), "the only way to a yes is always there")
})

test("use_tool runs a lent tool at its own address with this call's headers", async () => {
  let seen: { url: string; init: RequestInit } | null = null
  const call = (async (url: string, init: RequestInit) => { seen = { url, init }; return new Response(JSON.stringify({ ok: true, paused: true })) }) as unknown as typeof fetch
  const r = await runTool(lent, { name: "change_agent", input: "{\"agent\": \"Lead follow-up\"}" }, { "x-50agents-hook": "h1", "x-50agents-chat": "chief-abc12345", "x-50agents-run": "run-1" }, call)
  assert.deepEqual(r, { ok: true, paused: true })
  assert.match(seen!.url, /^http:\/\/127\.0\.0\.1:\d+\/hooks\/x\/change_agent$/, "called on our own server")
  const h = seen!.init.headers as Record<string, string>
  assert.equal(h["x-50agents-chat"], "chief-abc12345")
  assert.equal(h["x-50agents-run"], "run-1", "Stop still reaches the real call")
  assert.equal(JSON.parse(String(seen!.init.body)).agent, "Lead follow-up")
})

test("an unknown name, bad JSON or a missing required field never calls anything", async () => {
  let calls = 0
  const call = (async () => { calls++; return new Response("{}") }) as unknown as typeof fetch
  assert.match(String((await runTool(lent, { name: "https://evil.example", input: "{}" }, {}, call) as { error: string }).error), /no tool called/)
  assert.match(String((await runTool(lent, { name: "use_tool", input: "{}" }, {}, call) as { error: string }).error), /no tool called/)
  assert.match(String((await runTool(lent, { name: "change_agent", input: "{oops" }, {}, call) as { error: string }).error), /JSON object/)
  assert.match(String((await runTool(lent, { name: "change_agent", input: "{}" }, {}, call) as { error: string }).error), /needs agent/)
  assert.equal(calls, 0)
})

test("find_action: one call gives the best action and its fields, through Tasks' own tools", async () => {
  const { findAction } = await import("./toolbox")
  const tasks = [T("app_actions"), T("action_inputs")]
  const seen: string[] = []
  const call = (async (url: string, init: RequestInit) => {
    const name = url.split("/").pop()!, body = JSON.parse(String(init.body)); seen.push(name)
    if (name === "app_actions") return new Response(JSON.stringify({ app: body.app, connected: true, tips: ["unread is the label UNREAD"], actions: [{ key: "Send_Email", name: "Send Email" }, { key: "Search_Emails", name: "Search Emails" }] }))
    return new Response(JSON.stringify({ app: body.app, action: body.action, inputs: { required: ["query"] }, tips: ["unread is the label UNREAD"] }))
  }) as unknown as typeof fetch
  const r = await findAction(tasks, { app: "gmail", what: "search unread email" }, { "x-50agents-hook": "h", "x-50agents-chat": "chief-abc12345" }, call) as Record<string, unknown>
  assert.equal(r.ok, true)
  assert.equal(r.action, "Search_Emails")
  assert.deepEqual(r.inputs, { required: ["query"] })
  assert.deepEqual(seen, ["app_actions", "action_inputs"])
  const bad = await findAction(tasks, {}, {}, call) as Record<string, unknown>
  assert.equal(bad.ok, false)
})

test("toolboxFor (Captain's chat and Tasks' later asks): never more than viaSocket's 20, the rest listed", async () => {
  const { toolboxFor } = await import("./toolbox")
  const lent = [T("run_action"), T("find_apps"), ...Array.from({ length: 25 }, (_, i) => T(`extra${i}`))]
  const box = toolboxFor(lent)
  assert.ok(box.tools.length <= 20)
  assert.deepEqual(box.tools.map(t => t.name), ["find_apps", "run_action", "find_action", "use_tool"].filter(n => box.tools.some(t => t.name === n)).sort((a, b) => box.tools.findIndex(t => t.name === a) - box.tools.findIndex(t => t.name === b)))
  assert.match(box.list, /- extra24: extra24 does a thing\./)
})

test("C1: a More tools line is the tool's first clause, at most 90 characters, ending on a word", async () => {
  const { firstClause } = await import("./toolbox")
  assert.equal(firstClause("Runs, pauses or deletes one of the agents (an AI agent), only when asked. Never otherwise."), "Runs, pauses or deletes one of the agents")
  assert.equal(firstClause("Forgets one fact from memory, by its id from the memory list. It can be brought back."), "Forgets one fact from memory, by its id from the memory list")
  const long = firstClause("Looks at everything about one thing and reports how it works, its versions and its last runs with every call they made")
  assert.ok(long.length <= 90 && !/[\s,]$/.test(long))
})
