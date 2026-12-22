import { it } from "node:test"
import assert from "node:assert/strict"
import { chargesOf } from "./credits"
import type { FlowRun } from "./flows"
import type { Plan } from "./plan"

const plan: Plan = {
  starts: [{ type: "call", say: "When asked" }], title: { fixed: "x" },
  steps: [
    { name: "gist", type: "ai", say: "Line", ask: "?", from: [], out: [{ key: "line", say: "l" }] },
    { name: "look", type: "action", say: "Read", app: "gmail", action: "Search_Email_Messages", fields: {} },
    { name: "ping", type: "action", say: "Email you", app: "gmail", action: "Send_Email", fields: {} },
    { name: "thanks", type: "action", say: "Thank them", app: "gmail", action: "Send_Email", fields: {}, asks: true },
    { name: "maybe", type: "action", say: "If so", app: "gmail", action: "Send_Email", fields: {} },
  ],
}
const run = (results: Record<string, unknown>, steps: FlowRun["steps"]): FlowRun => ({ flowHitId: "h", status: "success", createdAt: "", console: {}, steps, results, input: null })
const by = { name: "Ping", kind: "automation" as const, id: "agent-x" }
const kind = (k: string) => (/^search/i.test(k) ? "read" : "outside")

it("charges AI steps by viaSocket's credits and each action that ran, never one that asked, was skipped or failed", () => {
  const c = chargesOf(plan, run(
    { gist: { line: "hi" }, look: { emails: [] }, ping: { id: "1" }, thanks: { ask: {} }, maybe: { skipped: "condition" } },
    [{ id: "gist", ok: true, ms: 1, creditsUsed: 2 }, { id: "look", ok: true, ms: 1, creditsUsed: 0 }, { id: "ping", ok: true, ms: 1, creditsUsed: 0 }, { id: "thanks", ok: true, ms: 1, creditsUsed: 0 }, { id: "maybe", ok: true, ms: 1, creditsUsed: 0 }],
  ), by, kind, slug => (slug === "gmail" ? "Gmail" : slug))
  assert.deepEqual(c, [
    { by, what: "AI step: Line", flowCredits: 2, app: "AI" },
    { by, what: "Search Email Messages", action: "read", app: "Gmail" },
    { by, what: "Send Email", action: "change", app: "Gmail" },
  ])
})

it("a run a filter stopped, or a failed send, costs nothing beyond what ran", () => {
  const c = chargesOf(plan, run({ ping: { error: {} } }, [{ id: "ping", ok: false, ms: 1, creditsUsed: 0 }]), by, kind)
  assert.deepEqual(c, [])
})

