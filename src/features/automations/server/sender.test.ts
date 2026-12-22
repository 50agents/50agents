// Which account a send goes from when the person picked none (90d4e59's live check, 23 Nov): a send-only app with two
// accounts uses the one whose own address is the recipient; an app the plan reads or watches keeps what it was tested on.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "sender-test-"))
process.env.WORKSPACE_ID ??= "ws-test-sender"
const { db, migrate } = await import("@/server/db")
const conn = await import("@/features/connections/server")
migrate("connections", conn.default.migrations!)
const { senderFor } = await import("./builder")

const add = (auth: string, account: string) => db.prepare("INSERT INTO connections_link (auth_id, slug, service_id, app, script_id, status, account, connected_at) VALUES (?, 'gmail', 'svc', 'Gmail', ?, 'ok', ?, ?)").run(auth, `s-${auth}`, account, new Date().toISOString())
add("a-work", "me@work.com"); add("a-home", "me@home.com") // the newest is home
const send = (to: string) => ({ name: "s", type: "action", say: "Email me", app: "gmail", action: "Send_Email", fields: { to: { fixed: to } } })

test("a send-only Gmail with no account picked goes from the account that is its recipient", () => {
  senderFor({ starts: [{ type: "schedule", say: "Every day" }], title: { fixed: "x" }, steps: [send("me@work.com")] } as never, "draft-sender1")
  assert.equal(conn.accountAddresses("gmail", "draft-sender1")[0], "me@work.com")
})
test("never when the plan reads or watches that app, nor once an account was shown or picked", () => {
  senderFor({ starts: [{ type: "event", app: "gmail", event: "New_Email", say: "New email" }], title: { fixed: "x" }, steps: [send("me@work.com")] } as never, "draft-sender2")
  assert.equal(conn.accountAddresses("gmail", "draft-sender2")[0], "me@home.com", "tested on the newest: kept")
  const home = conn.accountsFor("gmail", "draft-sender3").find(a => a.account === "me@home.com")!.id
  conn.pinAccount("draft-sender3", "gmail", home)
  senderFor({ starts: [{ type: "schedule", say: "x" }], title: { fixed: "x" }, steps: [send("me@work.com")] } as never, "draft-sender3")
  assert.equal(conn.accountAddresses("gmail", "draft-sender3")[0], "me@home.com", "picked: kept")
  senderFor({ starts: [{ type: "schedule", say: "x" }], title: { fixed: "x" }, steps: [send("someone@else.com")] } as never, "draft-sender4")
  assert.equal(conn.accountAddresses("gmail", "draft-sender4")[0], "me@home.com", "a recipient that is no account: unchanged")
})

test("a build stops at its budget: credits since it began, or AI working time", async () => {
  const { overBudget, MAX_BUILD_CREDITS, MAX_BUILD_AI_MS } = await import("./builder")
  const memo: { spentAt0?: number; aiMs?: number } = {}
  assert.equal(overBudget(memo, 40), null, "the first look sets where it began")
  assert.equal(memo.spentAt0, 40)
  assert.equal(overBudget(memo, 40 + MAX_BUILD_CREDITS - 1), null)
  assert.match(overBudget(memo, 40 + MAX_BUILD_CREDITS) ?? "", new RegExp(`limit of ${MAX_BUILD_CREDITS.toLocaleString("en-US")} credits`))
  assert.equal(overBudget({ aiMs: MAX_BUILD_AI_MS - 1 }, null), null, "no ledger: only time counts")
  assert.match(overBudget({ aiMs: MAX_BUILD_AI_MS }, null) ?? "", /time limit/)
})

test("builds of one owner stop at the day's limit together, whoever asks (credits burn, Testing 16, 23 Nov)", async () => {
  const { overBudget, MAX_DAY_CREDITS, dayWords } = await import("./builder")
  const S = await import("./store")
  migrate("automations", S.MIGRATIONS)
  // two earlier change builds of one automation today spent 700 and 600; another owner's builds do not count
  for (const [id, owner, spent] of [["build-day-1", "agent-burn", 700], ["build-day-2", "agent-burn", 600], ["build-day-3", "agent-other", 400]] as const) { S.newBuild(id, { name: id }); S.setBuildSpend(id, owner, spent) }
  assert.equal(S.dayBuildSpend("agent-burn"), 1300)
  assert.equal(S.dayBuildSpend("agent-burn", "build-day-2"), 700, "a build never counts itself twice")
  assert.equal(S.dayBuildSpend("agent-other"), 400)
  // a fourth build: fresh per-build budget, but the day's total stops it at MAX_DAY_CREDITS, long before its own MAX_BUILD_CREDITS
  const memo: { spentAt0?: number; aiMs?: number } = {}
  assert.equal(overBudget(memo, 1000, S.dayBuildSpend("agent-burn")), null)
  assert.equal(overBudget(memo, 1000 + (MAX_DAY_CREDITS - 1300) - 1, 1300), null)
  assert.equal(overBudget({ ...memo }, 1000 + (MAX_DAY_CREDITS - 1300), 1300, true), dayWords(), "a change: its steps stay as they were")
  assert.match(overBudget({ ...memo }, 1000 + (MAX_DAY_CREDITS - 1300), 1300) ?? "", /^Building this used today's limit/, "a new plan: its own words")
  // spend is never negative
  S.setBuildSpend("build-day-1", "agent-burn", -5)
  assert.equal(S.dayBuildSpend("agent-burn"), 600)
})

test("a failed change goes to Care at most once per automation in 6 hours, counted only when Care took it (credits burn, 23 Nov)", async () => {
  const S = await import("./store")
  const t = Date.now()
  assert.equal(S.mayHandToCare("agent-burn-care", t), true)
  assert.equal(S.mayHandToCare("agent-burn-care", t + 60_000), true, "Care did not take it: the next one may still go")
  S.markHandedToCare("agent-burn-care", t)
  assert.equal(S.mayHandToCare("agent-burn-care", t + 60_000), false, "taken: not again within 6 hours")
  assert.equal(S.mayHandToCare("agent-burn-other", t + 60_000), true, "another automation is its own")
  assert.equal(S.mayHandToCare("agent-burn-care", t + S.CARE_HANDOFF_MS), true, "after 6 hours again")
})

test("a failed change Care made never goes back to Care, whoever asked first (the loop, Testing 16, 23 Nov)", async () => {
  const S = await import("./store")
  const t = Date.now()
  assert.equal(S.handToCare("agent-loop", "care", t), false, "Care's own change: never, and it uses up nothing")
  assert.equal(S.handToCare("agent-loop", "you", t), true, "the person's failed change: once")
  S.markHandedToCare("agent-loop", t)
  assert.equal(S.handToCare("agent-loop", "chief", t + 60_000), false, "then not again for 6 hours, whoever asked")
})
