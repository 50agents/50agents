// The builder's credit caps, set by the operator: read at every budget check from kv, bounds held, the
// operator's routes refuse everyone else.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import assert from "node:assert/strict"
import type { Person } from "@/server/workspace"
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "caps-"))
process.env.WORKSPACE_ID ??= "ws-test-caps"
const W = await import("@/server/workspace")
const { kv, migrate } = await import("@/server/db")
const activity = (await import("@/features/activity/server")).default
migrate("activity", activity.migrations!)
const C = await import("./caps")
const B = await import("./builder")

const inLegacy = <T,>(fn: () => T) => W.inWorkspace(W.legacy(), undefined, fn)

test("defaults: 1,000 a build, 2,000 a day", () => {
  assert.deepEqual(C.caps(), { build: 1000, day: 2000 })
  assert.equal(B.overBudget({}, 999), null)
  assert.match(B.overBudget({ spentAt0: 0 }, 1000) ?? "", /limit of 1,000 credits/)
  assert.match(B.overBudget({ spentAt0: 0 }, 10, 1990, true) ?? "", /today's limit of 2,000 credits/)
})

test("the operator's caps in kv are read at check time, by every workspace", () => {
  const memo = { spentAt0: 0 }
  assert.equal(B.overBudget(memo, 600), null, "600 is under the default 1,000")
  inLegacy(() => kv.set(C.CAPS_KEY, { build: 500, day: 800 }))
  assert.match(B.overBudget(memo, 600) ?? "", /limit of 500 credits/, "the same build, checked again, meets the new cap")
  const other = W.createWorkspace("901", "Other Co", false, "ravi")
  assert.match(W.inWorkspace(other, undefined, () => B.overBudget({ spentAt0: 0 }, 10, 790, true)) ?? "", /today's limit of 800 credits/, "one pair for all workspaces")
  assert.equal(B.dayWords(), B.dayWords(800))
  assert.equal(B.isDayWords(B.dayWords()), true)
  assert.equal(B.isDayWords(B.draftDayWords()), false)
  inLegacy(() => kv.set(C.CAPS_KEY, { build: 5000, day: 800 }))
  assert.deepEqual(C.caps(), C.DEFAULT_CAPS, "a bad pair kept somehow falls back to the defaults")
  inLegacy(() => kv.set(C.CAPS_KEY, null))
})

test("bounds: whole numbers from 50 to 10,000, a build at most the day", () => {
  assert.equal(C.capsError({ build: 1000, day: 2000 }), null)
  assert.equal(C.capsError({ build: 50, day: 50 }), null)
  assert.equal(C.capsError({ build: 10_000, day: 10_000 }), null)
  for (const bad of [{ build: 49, day: 2000 }, { build: 1000, day: 10_001 }, { build: 10.5, day: 2000 }, { build: "1000", day: 2000 }, { day: 2000 }, { build: -1, day: 2000 }])
    assert.match(C.capsError(bad) ?? "", /whole numbers from 50 to 10,000/, JSON.stringify(bad))
  assert.match(C.capsError({ build: 3000, day: 2000 }) ?? "", /at most the day's limit/)
})

test("GET and POST /admin/caps: the operator only, bounds refused, a change kept", async () => {
  const feature = (await import("../server")).default
  const api = feature.api!
  const call = (p: Person | undefined, method: string, body?: unknown) => W.inWorkspace(W.legacy(), p, () =>
    api.request("/admin/caps", { method, ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) }))
  const member: Person = { id: "neha", name: "Neha", email: "neha@acme.test", role: "Member" }
  const asha: Person = { id: "asha", name: "Asha", email: "asha@acme.test", role: "Member" }
  assert.equal((await call(member, "GET")).status, 403)
  assert.equal((await call(member, "POST", { build: 100, day: 200 })).status, 403)
  assert.deepEqual(C.caps(), C.DEFAULT_CAPS, "a refused change keeps nothing")
  process.env.OPERATOR_EMAILS = asha.email
  try {
    assert.deepEqual(await (await call(asha, "GET")).json(), C.DEFAULT_CAPS)
    assert.equal((await call(asha, "POST", { build: 20_000, day: 30_000 })).status, 400)
    assert.equal((await call(asha, "POST", { build: 3000, day: 2000 })).status, 400)
    const r = await call(asha, "POST", { build: 1500, day: 3000 })
    assert.equal(r.status, 200)
    assert.deepEqual(C.caps(), { build: 1500, day: 3000 })
  } finally { delete process.env.OPERATOR_EMAILS; inLegacy(() => kv.set(C.CAPS_KEY, null)) }
})
