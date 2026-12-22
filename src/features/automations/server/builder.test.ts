// The builder's record (harness batch 2): working with progress lines, then ready, asking or failed, only once; the card's
// view of it; a build cut off by a restart says so. The loop itself calls viaSocket's AI and apps (checked by hand and by
// the live check, not here).
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { it } from "node:test"
import assert from "node:assert/strict"
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "builder-"))
process.env.WORKSPACE_ID ??= "ws-test-builder"
const { migrate, db } = await import("@/server/db")
const S = await import("./store")
migrate("automations", S.MIGRATIONS)
const { buildView, doingWords, hunt, nothingFits, OWN_API } = await import("./builder")

it("a build works with progress lines, ends once, and the card reads it", () => {
  S.newBuild("build-a", { name: "x" })
  S.addProgress("build-a", "Finding your apps")
  S.addProgress("build-a", "Reading your Gmail search options")
  assert.deepEqual(buildView("build-a"), { state: "working", progress: ["Finding your apps", "Reading your Gmail search options"], question: undefined, error: undefined, result: null })
  assert.equal(S.setBuild("build-a", { state: "asking", question: "Which sheet holds orders?" }), true)
  assert.equal(S.setBuild("build-a", { state: "ready", result: { steps: [] } }), false, "a late turn never undoes its end")
  S.addProgress("build-a", "late line")
  const v = buildView("build-a")!
  assert.equal(v.state, "asking")
  assert.equal(v.question, "Which sheet holds orders?")
  assert.equal(v.progress.length, 2)
  assert.equal(buildView("build-none"), null)
})

it("a ready build carries the config to save; a build cut off by a restart fails with a plain reason", () => {
  S.newBuild("build-b", {})
  assert.equal(S.setBuild("build-b", { state: "ready", result: { steps: ["Find mail"], asksFirst: [], config: { plan: { steps: [] } } } }), true)
  assert.deepEqual(buildView("build-b")!.result, { steps: ["Find mail"], asksFirst: [], config: { plan: { steps: [] } } })
  S.newBuild("build-c", {})
  db.prepare("UPDATE automations_build SET updated_at = ? WHERE id = 'build-c'").run(new Date(Date.now() - 20 * 60_000).toISOString())
  S.failStale()
  assert.equal(buildView("build-c")!.state, "failed")
  assert.match(buildView("build-c")!.error!, /stopped part way/)
})

it("a build cut off by a restart says so on the next tick, not 10 minutes later (Testing 16, 24 Nov)", async () => {
  const { RESTART_WORDS } = await import("./builder")
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
  for (const id of ["build-cut", "build-mine", "build-new"]) S.newBuild(id, {})
  db.prepare("UPDATE automations_build SET updated_at = ? WHERE id IN ('build-cut', 'build-mine')").run(ago(2 * 60_000))
  const gone = S.failOrphans(id => id === "build-mine", RESTART_WORDS)
  assert.deepEqual(gone, ["build-cut"], "only the one no one is working on, and old enough")
  assert.equal(buildView("build-cut")!.state, "failed")
  assert.match(buildView("build-cut")!.error!, /restarted while this was being set up.*Nothing was made or sent.*Try again/)
  assert.equal(buildView("build-mine")!.state, "working", "this server is still on it")
  assert.equal(buildView("build-new")!.state, "working", "under a minute old: its work is just starting")
})

it("what a build teaches: the person's own choices it used become facts, the plan an example; lessons are proposed once", async () => {
  const { learn } = await import("./builder")
  const { lessonsFor, propose, similar } = await import("./lessons")
  learn({ build: "build-l", words: { name: "x", job: "Every morning email me new orders from the Orders sheet", steps: [], instructions: "", apps: [], schedule: null }, choices: { "google-sheets:spreadsheet_id": [{ label: "Orders 2026", value: "1Bxi" }, { label: "Leads", value: "9Zz" }] } }, {
    starts: [{ type: "schedule", say: "Every day at 8:00" }], title: { fixed: "t" },
    steps: [{ name: "rows", type: "action", say: "Read the orders", app: "google-sheets", action: "Fetch_Rows", fields: { spreadsheet_id: { fixed: "1Bxi" } } }],
  })
  assert.deepEqual(S.facts().map(f => [f.app, f.field, f.label, f.value]), [["google-sheets", "spreadsheet_id", "Orders 2026", "1Bxi"]])
  const ex = S.examples()
  assert.equal(ex[0].job, "Every morning email me new orders from the Orders sheet")
  assert.deepEqual(similar("send me the new orders from my orders sheet each morning", ex).map(e => e.id), ["build-l"])
  assert.deepEqual(similar("remind me to pay rent", ex), [])
  assert.ok(lessonsFor("gmail").some(l => /maxResults/.test(l)))
  assert.equal(propose("hubspot", "Search_Contacts pages at 100 and answers results[]", "build-l"), true)
  assert.equal(propose("gmail", lessonsFor("gmail")[0], "build-l"), false, "a reviewed lesson is not proposed again")
  assert.equal(S.lessons()[0].app, "hubspot")
})

it("one ask, one build: the same words, or the same name a second after, share the build (live, 18 Nov)", () => {
  const words = { name: "Dup digest", job: "j", steps: [], instructions: "i", apps: ["gmail"], schedule: null }
  S.newBuild("build-dup", words)
  assert.equal(S.sameBuild(words), "build-dup")
  assert.equal(S.sameBuild({ ...words, instructions: "other words" }), "build-dup", "same name, still working, under a minute")
  assert.equal(S.sameBuild({ ...words, name: "Another" }), null)
  S.setBuild("build-dup", { state: "failed", error: "x" })
  assert.equal(S.sameBuild(words), null, "a failed build is never reused")
})

it("a build stops once its plan is dropped or replaced; a change's build never does (credits)", async () => {
  const { dropped } = await import("./builder")
  assert.equal(dropped({ name: "x", kind: "automation", id: "draft-abc" }, () => "dropped"), true)
  assert.equal(dropped({ name: "x", kind: "automation", id: "draft-abc" }, () => "open"), false)
  assert.equal(dropped({ name: "x", kind: "automation", id: "draft-abc" }, () => null), true, "a deleted draft is dropped (review, 26 Nov)")
  assert.equal(dropped({ name: "x", kind: "automation", id: "agent-abc" }, () => null), false)
  assert.equal(dropped({ name: "x", kind: "automation", id: "agent-abc" }, () => "dropped"), false)
  assert.equal(dropped({ name: "x", kind: "automation" }, () => "dropped"), false)
})

it("says what each call does in the person's words, one line each", () => {
  assert.equal(doingWords("read_action", { app: "google-sheets" }), "Reading what Google Sheets needs")
  assert.equal(doingWords("write_plan", { plan: {} }), "Testing it on your latest item, nothing written or sent")
  assert.equal(doingWords("write_plan", { plan: { starts: [{ type: "event", app: "gmail" }] } }), "Testing it on your latest email, nothing written or sent")
  assert.equal(doingWords("write_plan", { plan: { starts: [{ type: "schedule" }] } }), "Testing it now, nothing written or sent")
  // the app's name, never its id (live proofs, 25 Nov: "Looking at what Row29ruc9gs1 can do")
  assert.equal(doingWords("app_actions", { app: "row29ruc9gs1" }, "Airtable"), "Looking at what Airtable can do")
  assert.equal(doingWords("app_actions", { app: "row29ruc9gs1" }), "Looking at what your app can do")
  assert.equal(doingWords("done", {}), null)
})

it("a build carried on after a restart never makes the same thing twice (review, 26 Nov)", async () => {
  const { makeOnce } = await import("./builder")
  const memo: { made?: { app: string; action: string; name: string; answer: unknown }[] } = {}
  let calls = 0
  const make = async () => { calls++; return { id: `sheet-${calls}` } }
  const asked = [{ name: "Leads" }]
  const one = await makeOnce(memo, "google-sheets", "Create_Spreadsheet", { title: "Leads" }, asked, make)
  assert.deepEqual(one, { answer: { id: "sheet-1" }, again: false })
  const two = await makeOnce(memo, "google-sheets", "Create_Spreadsheet", { title: "Leads" }, asked, make)
  assert.deepEqual(two, { answer: { id: "sheet-1" }, again: true }, "the recorded result comes back")
  assert.equal(calls, 1)
  const other = await makeOnce(memo, "google-sheets", "Create_Spreadsheet", { title: "Other" }, [{ name: "Other" }], make)
  assert.equal("answer" in other && other.again, false, "another name is made")
  assert.equal(calls, 2)
  const slack = await makeOnce(memo, "slack", "Create_Channel", { name: "Leads" }, asked, make)
  assert.equal("answer" in slack && slack.again, false, "another app is made")
  assert.equal(calls, 3)
  const full = await makeOnce(memo, "slack", "Create_Channel", { name: "More" }, [{ name: "More" }], make, 3)
  assert.deepEqual(full, { full: true })
  assert.equal(calls, 3)
})

// app hunting: the 27 Nov incident, "API endpoint monitoring", seven apps opened and the whole cap spent
const hunting = (extra: Record<string, unknown> = {}, apps: string[] = []) => ({ words: { name: "API endpoint monitoring", apps }, apps: {}, plan: null, ...extra }) as any
const SEEN = ["instatus", "url-to-text", "alertkick", "statuscake", "relvato", "updown-io", "rendi"]

it("hunt: one find_apps goes on, the second stops and tells it to ask_person with its own API as a choice", () => {
  const memo = hunting()
  assert.equal(hunt(memo, "find_apps", "", []), null)
  const stop = hunt(memo, "find_apps", "", [])
  assert.ok(stop && stop.includes("ask_person") && stop.includes(OWN_API))
  assert.equal(memo.hunted, true)
})

it("hunt: two unnamed, unconnected apps go on, the third stops (the 27 Nov apps in order)", () => {
  const memo = hunting()
  for (const slug of SEEN.slice(0, 2)) assert.equal(hunt(memo, "app_actions", slug, []), null, slug)
  assert.equal(memo.hunted, undefined)
  const stop = hunt(memo, "app_actions", SEEN[2], [])
  assert.ok(stop && stop.includes("ask_person"))
  assert.equal(memo.hunted, true)
  assert.deepEqual(memo.strangers, SEEN.slice(0, 3))
})

it("hunt: a connected app, a named app (slug or name, any case) and the same app twice are not counted", () => {
  const memo = hunting({}, ["Google-Sheets", "Uptime Robot"])
  assert.equal(hunt(memo, "app_actions", "slack", ["slack"]), null)
  assert.equal(hunt(memo, "app_actions", "google-sheets", []), null, "named by slug, other case")
  assert.equal(hunt(memo, "app_actions", "uptimerobot", [], "UPTIME ROBOT"), null, "named by name, other case")
  assert.deepEqual(memo.strangers ?? [], [])
  for (let i = 0; i < 6; i++) assert.equal(hunt(memo, "app_actions", "instatus", []), null)
  assert.deepEqual(memo.strangers, ["instatus"])
  assert.equal(memo.hunted, undefined)
  assert.equal(hunt(memo, "app_actions", "url-to-text", []), null)
  assert.notEqual(hunt(memo, "app_actions", "alertkick", []), null)
})

it("hunt: once there is a plan or setup, nothing is counted and it goes on", () => {
  for (const extra of [{ plan: { steps: [] } }, { setup: { cards: [] } }]) {
    const memo = hunting(extra)
    for (let i = 0; i < 5; i++) assert.equal(hunt(memo, "find_apps", "", []), null)
    for (const slug of SEEN) assert.equal(hunt(memo, "app_actions", slug, []), null)
    assert.equal(memo.searches, undefined)
    assert.equal(memo.strangers, undefined)
    assert.equal(memo.hunted, undefined)
  }
})

it("nothingFits: asks which app, with the last three apps opened, their own API and Something else as taps", () => {
  const memo = hunting({ strangers: SEEN, apps: Object.fromEntries(SEEN.map(s => [s, { name: s.toUpperCase() }])) })
  const lines = nothingFits(memo).split("\n")
  assert.ok(lines[0].startsWith("Which app do you use") && lines[0].includes("API endpoint monitoring"))
  assert.deepEqual(lines.slice(1), ["- RELVATO", "- UPDOWN-IO", "- RENDI", `- ${OWN_API}`, "- Something else"])
})

it("nothingFits: with no app opened it still offers their own API or something else", () => {
  const lines = nothingFits(hunting({ strangers: [] })).split("\n")
  assert.deepEqual(lines.slice(1), [`- ${OWN_API}`, "- Something else"])
})
