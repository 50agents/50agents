// P195 (D410, 9 and 10 Dec): bench A08 ("check my inbox for anything urgent every 2 hrs") twice ended at turn 1 as "This
// plan was dropped or replaced by a newer one" while its plan stayed open. A redraft (`replaces`) within a minute took the
// old plan's build through sameBuild's same-name rule; the old plan was then dropped, and the shared build, still working
// for the old plan, stopped at its next turn. A plan that replaces another now gets its own build.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { it } from "node:test"
import assert from "node:assert/strict"
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "redraft-"))
process.env.WORKSPACE_ID ??= "ws-test-redraft"
const { migrate } = await import("@/server/db")
const S = await import("./store")
migrate("automations", S.MIGRATIONS)
const B = await import("./builder")

const words = { name: "Bench A08 99197", job: "Check the inbox for anything urgent every 2 hours", steps: [], instructions: "Every 2 hours, read new mail; email me the urgent ones.", apps: ["gmail"] }

it("a redraft never shares a build, and neither does a change; the lookup is not even made", () => {
  const asked: unknown[] = []
  const find = (w: unknown) => { asked.push(w); return "build-old" }
  assert.equal(B.sharedBuild({ ...words, after: "draft-old" }, find), null)
  assert.equal(B.sharedBuild({ ...words, from: { plan: { starts: [], title: { fixed: "x" }, steps: [] }, samples: {}, change: "x" } } as never, find), null)
  assert.deepEqual(asked, [])
})

it("a second call for the same ask still shares the build, looked up over 3 minutes", () => {
  const asked: { w: unknown; minutes?: number }[] = []
  assert.equal(B.sharedBuild(words, (w, minutes) => { asked.push({ w, minutes }); return "build-old" }), "build-old")
  assert.equal(asked.length, 1)
  assert.equal(asked[0].minutes, 3)
})

it("the trap, with the real store: the old plan's build matches the redraft by name, and the redraft is kept off it", () => {
  S.newBuild("build-old-a08", words)
  const redraft = { ...words, instructions: "Every 2 hours, read new mail; email me only the urgent ones.", after: "draft-old" }
  assert.equal(S.sameBuild(redraft, 3), "build-old-a08", "the same name, still working and under a minute old")
  assert.equal(B.sharedBuild(redraft), null, "the redraft gets its own build")
  assert.equal(B.sharedBuild({ ...words }), "build-old-a08", "the same words again still share it")
})
