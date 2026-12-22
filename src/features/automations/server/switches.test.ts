// The operator's switch read (P194, 10 Dec): AUTOMATIONS_V2 and AUTOMATIONS_DRAFT_SKIP were emptied in app/.env, the deploy
// never sent an empty key, and live kept the old values; only build records showed it. `GET /admin/switches` answers each
// switch for a workspace the way the builder reads it, from `switchesFor` (pure).
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { it } from "node:test"
import assert from "node:assert/strict"
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "switches-"))
process.env.WORKSPACE_ID ??= "ws-test-switches"
const V = await import("./v2")
const { systemsOn } = await import("./system")

it("the v1 baseline's values read as all off for new space", () => {
  const got = V.switchesFor("w-10001", { AUTOMATIONS_V2: "none", AUTOMATIONS_DRAFT_SKIP: "none", AUTOMATIONS_SYSTEMS: "0" }, systemsOn)
  assert.deepEqual(got, { workspace: "w-10001", on: { v2: false, draftSkip: false, systems: false }, set: { AUTOMATIONS_V2: "none", AUTOMATIONS_DRAFT_SKIP: "none", AUTOMATIONS_SYSTEMS: "0" } })
})

it("listed for new space: on there, off for another workspace", () => {
  const env = { AUTOMATIONS_V2: "w-10001", AUTOMATIONS_DRAFT_SKIP: "none", AUTOMATIONS_SYSTEMS: "w-10001" }
  assert.deepEqual(V.switchesFor("w-10001", env, systemsOn).on, { v2: true, draftSkip: false, systems: true })
  assert.deepEqual(V.switchesFor("w-1", env, systemsOn).on, { v2: false, draftSkip: false, systems: false })
})

it("all, and systems' own 1, are on everywhere", () => {
  assert.deepEqual(V.switchesFor("w-1", { AUTOMATIONS_V2: "all", AUTOMATIONS_DRAFT_SKIP: "all", AUTOMATIONS_SYSTEMS: "1" }, systemsOn).on, { v2: true, draftSkip: true, systems: true })
})

it("an empty or missing value is off and never falls back to this process's own env", () => {
  const was = process.env.AUTOMATIONS_V2
  process.env.AUTOMATIONS_V2 = "all"
  try {
    const got = V.switchesFor("w-10001", { AUTOMATIONS_V2: "" }, systemsOn)
    assert.equal(got.on.v2, false, "the empty value given, not process.env's all")
    assert.deepEqual(got.set, { AUTOMATIONS_V2: "", AUTOMATIONS_DRAFT_SKIP: null, AUTOMATIONS_SYSTEMS: null })
    assert.equal(got.on.draftSkip, false)
  } finally {
    if (was === undefined) delete process.env.AUTOMATIONS_V2
    else process.env.AUTOMATIONS_V2 = was
  }
})

it("only the AUTOMATIONS_ switches are answered, each value cut to 200 characters", () => {
  const got = V.switchesFor("w-10001", { AUTOMATIONS_V2: "w-".padEnd(500, "1"), VIASOCKET_EMBED_SECRET: "never" }, systemsOn)
  assert.deepEqual(Object.keys(got.set), ["AUTOMATIONS_V2", "AUTOMATIONS_DRAFT_SKIP", "AUTOMATIONS_SYSTEMS"])
  assert.equal(got.set.AUTOMATIONS_V2!.length, 200)
  assert.ok(!JSON.stringify(got).includes("never"))
})
