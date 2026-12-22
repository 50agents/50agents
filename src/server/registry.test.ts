// The shared registry keeps Chief working when one feature fails, and flags tool clashes.
import { test } from "node:test"
import assert from "node:assert/strict"
import { allLive, allPrompts, allTools, features, toolWarnings } from "./registry"

const tool = (name: string) => ({ name, description: "", url: "https://x" })

test("one feature's broken prompt or tools never breaks the rest", async () => {
  features.length = 0
  features.push({ id: "good", prompt: () => "good line", live: () => "good live", tools: () => [tool("a")] })
  features.push({ id: "bad", prompt: () => { throw new Error("boom") }, live: () => { throw new Error("boom") }, tools: () => { throw new Error("boom") } })
  assert.equal(await allPrompts(), "good line")
  assert.deepEqual(await allLive(), ["good live"])
  assert.deepEqual(allTools().map(t => t.name), ["a"])
})

test("warns on too many tools and on duplicate names", () => {
  features.length = 0
  features.push({ id: "one", tools: () => Array.from({ length: 21 }, (_, i) => tool(`t${i}`)) })
  features.push({ id: "two", tools: () => [tool("t0")] })
  const w = toolWarnings()
  assert.ok(w.some(x => x.includes("22 tools")))
  assert.ok(w.includes("two tools named t0"))
  features.length = 0
})

test("an AI agent's own hook header opens only its own wake and call routes, in its own workspace", async () => {
  const T = await import("./tools"), E = await import("./env"), Wk = await import("./workspace")
  const h = T.agentHookHeader("agent-x1", Wk.LEGACY)
  assert.ok(T.workspaceOfAgentHook(h, "/hooks/agents/call/agent-x1"))
  assert.ok(T.workspaceOfAgentHook(h, "/hooks/agents/wake/agent-x1"))
  assert.equal(T.workspaceOfAgentHook(h, "/hooks/agents/call/agent-y2"), null) // another agent
  assert.equal(T.workspaceOfAgentHook(h, "/hooks/tasks/run_action"), null) // any other tool
  assert.equal(T.workspaceOfAgentHook(h, "/hooks/agents/custom_tool"), null)
  assert.equal(T.workspaceOfAgentHook(`${Wk.LEGACY}.agent-x1.forged`, "/hooks/agents/call/agent-x1"), null)
  assert.equal(T.workspaceOfAgentHook(h.replace("agent-x1", "agent-y2"), "/hooks/agents/call/agent-y2"), null) // a signature for x1 does not open y2
  void E
})

test("health warns when Captain's prompt passed 40,000 characters in the last day", async () => {
  const { notePrompt, biggestPrompt, toolWarnings, PROMPT_WARN } = await import("./registry")
  const t0 = Date.now()
  notePrompt(39_000, t0)
  assert.ok(!toolWarnings().some(w => w.includes("prompt reached")))
  notePrompt(PROMPT_WARN + 5_000, t0)
  assert.ok(toolWarnings().some(w => w.includes("prompt reached 45,000")))
  assert.equal(biggestPrompt(t0 + 25 * 60 * 60_000), 0, "a day later it is forgotten")
  notePrompt(1_000, t0 + 25 * 60 * 60_000) // reset for other tests
})

test("every tool a feature lends keeps viaSocket's limits: description at most 1,000 characters (probed 23 Nov)", async () => {
  const fs = await import("node:fs"), path = await import("node:path"), { pathToFileURL } = await import("node:url")
  process.env.DATA_DIR ??= fs.mkdtempSync(path.join((await import("node:os")).tmpdir(), "tools-"))
  const dir = path.resolve("src/features"), long: string[] = []
  for (const id of fs.readdirSync(dir)) {
    const file = path.join(dir, id, "server.ts")
    if (!fs.existsSync(file)) continue
    const f = (await import(pathToFileURL(file).href)).default ?? {}
    let tools: { name: string; description: string }[] = []
    try { tools = f.tools?.() ?? [] } catch { continue }
    for (const t of tools) if (t.description.length > 1000) long.push(`${id}/${t.name}: ${t.description.length}`)
  }
  assert.deepEqual(long, [], "viaSocket refuses the whole send when one tool's description is over 1,000")
})

test("the guard counts the tools Captain sends in one call, while names stay checked over every lent tool", async () => {
  const R = await import("./registry")
  const mk = (n: string) => ({ name: n, description: "x", url: "https://x/hooks/f/" + n, method: "POST", headers: {}, fields: {}, requiredParams: [] })
  const before = R.features.length
  R.features.push({ id: "many", tools: () => Array.from({ length: 25 }, (_, i) => mk(`m${i}`)) } as never)
  R.registerSent(lent => lent.slice(0, 11))
  assert.ok(!R.toolWarnings().some(w => w.includes("tools sent")), "25 lent, 11 sent: fine")
  R.registerSent(lent => lent)
  assert.ok(R.toolWarnings().some(w => w.includes("tools sent")))
  R.features.splice(before)
})
