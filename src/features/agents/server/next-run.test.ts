// P184: the kind contract's optional nextRun hook. Display only: a live agent's next run is the kind's answer when
// it gives one, null when it says there is none, and the wake's own time when it gives undefined, throws, or the agent is
// not live. The timer never reads it.
import { it } from "node:test"
import assert from "node:assert/strict"
import { nextRunOf, registerKind } from "./kinds"
import type { Agent } from "./store"

const WAKE = "2026-12-10T03:30:00.000Z"
let answer: () => string | null | undefined = () => undefined
let asked = 0
registerKind({ kind: "test-next", word: "automation", face: "flow", faces: ["keeper"], when: "test", ownTimer: true,
  nextRun: () => { asked++; return answer() }, async run() { return { status: "done", recap: "unused" } } })
registerKind({ kind: "test-plain", word: "AI agent", face: "ai", faces: ["writer"], when: "test", async run() { return { status: "done", recap: "unused" } } })
const agent = (kind: string, status: Agent["status"]) => ({ id: "agent-test", kind, status, nextRunAt: WAKE } as unknown as Agent)

it("a live agent's next run is the kind's answer", () => {
  answer = () => "2026-12-09T10:15:00.000Z"
  assert.equal(nextRunOf(agent("test-next", "live")), "2026-12-09T10:15:00.000Z")
  answer = () => null
  assert.equal(nextRunOf(agent("test-next", "live")), null, "null: no next time (an event start)")
})

it("undefined, a throw, or no hook keeps the wake's time", () => {
  answer = () => undefined
  assert.equal(nextRunOf(agent("test-next", "live")), WAKE)
  answer = () => { throw new Error("plan unreadable") }
  assert.equal(nextRunOf(agent("test-next", "live")), WAKE, "a throwing hook never breaks the list")
  assert.equal(nextRunOf(agent("test-plain", "live")), WAKE, "existing kinds are unchanged")
  assert.equal(nextRunOf(agent("test-gone", "live")), WAKE, "an unknown kind too")
})

it("only a live agent asks the kind", () => {
  answer = () => "2026-12-09T10:15:00.000Z"
  const before = asked
  for (const s of ["paused", "building", "broken"] as const) assert.equal(nextRunOf(agent("test-next", s)), WAKE)
  assert.equal(asked, before)
})
