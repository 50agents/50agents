// Agents A2 (D417, 10 Dec): a send never repeats, and Carry on behaves. Care's own re-runs are automatic, Carry on with nothing
// fixed waits, forward and publish are sends, two runs ending Blocked open one card, a declined or failed send stops blocking.
// On a throwaway database with stand-ins for Needs you and Tasks; no AI, no network.
import { test, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-a2-"))
let S: typeof import("./store"), E: typeof import("./engine"), St: typeof import("./harness/steps"), B: typeof import("./harness/blocked"), Se: typeof import("./harness/sent"), K: typeof import("./kinds"), A: typeof import("../server"), I: typeof import("./harness/inbox")
type Card = { id: string; kind: string; title: string; choices: { id: string; label: string }[]; payload: unknown; open: boolean }
const cards: Card[] = []
const taskStatus = new Map<number, string>()
let reopened = 0

before(async () => {
  const { migrate } = await import("@/server/db")
  S = await import("./store")
  migrate("agents", S.MIGRATIONS); migrate("connections", (await import("@/features/connections/server")).default.migrations!)
  ;(await import("./deps")).depsForTest({
    needs: {
      openNeed: (n: Omit<Card, "id" | "open">) => { const id = `need-${cards.length + 1}`; cards.push({ ...n, id, open: true }); return id },
      openNeedsOf: () => cards.filter(c => c.open).map(c => ({ id: c.id, kind: c.kind, payload: c.payload })),
      closeNeed: (id: string) => { const c = cards.find(x => x.id === id && x.open); if (!c) return false; c.open = false; return true },
      reopenNeed: (id: string) => { const c = cards.find(x => x.id === id); if (!c) return false; c.open = true; reopened++; return true },
    } as never,
    tasks: { tasksBy: () => [...taskStatus].map(([id, status]) => ({ id, title: "x", status, needId: null })) } as never,
  })
  E = await import("./engine"); St = await import("./harness/steps"); B = await import("./harness/blocked"); Se = await import("./harness/sent"); K = await import("./kinds")
  A = await import("../server"); I = await import("./harness/inbox")
})

const make = (name: string, apps: string[] = [], kind = "agent") => { const a = S.createAgent({ kind, name, face: "writer", job: "x", apps, wake: { type: "manual" }, config: {}, build: [] }); S.setStatus(a.id, "live"); return S.getAgent(a.id)! }
const mail = (inputs: Record<string, unknown>, action = "Send_Email") => JSON.stringify({ app: "gmail", action, inputs })
type Asked = { wait: import("./store").Wait; fresh: boolean }
const ask = async (...args: Parameters<typeof import("./engine").askBlocked>): Promise<Asked> => (await E.askBlocked(...args)) as Asked
const ok = async () => ({ status: 200, text: JSON.stringify({ ok: true }) })
const BODY = mail({ to: "ravi@x.example", subject: "Invoice 4471", body: "Hi Ravi, attached." })

// ---------- 1. Care's own re-run is automatic; the person's retry is not ----------

test("runAgain: Care's own re-run is why 'Care ran it again'; asked: true (the person's retry) is 'now'", async () => {
  const whys: string[] = []
  K.registerKind({ kind: "test-a2", word: "AI agent", face: "ai", faces: ["writer"], when: "test", async run(_a, run) { whys.push(run.why ?? ""); return { status: "done", recap: "ok" } } })
  const a = make("Test a2 why", [], "test-a2")
  const since = new Date(Date.now() - 1000).toISOString()
  const care = await A.runAgain(a.id), asked = await A.runAgain(a.id, { asked: true })
  assert.deepEqual(whys, [K.CARE_WHY, "now"])
  assert.equal(K.CARE_WHY, "Care ran it again", "plain words: the run list prints the why as it is")
  assert.equal(care?.why, K.CARE_WHY); assert.equal(asked?.why, "now")
  assert.deepEqual(A.runsSince(since).map(r => r.why), [K.CARE_WHY, "now"], "Care still sees and judges its own re-run")
  assert.deepEqual(A.runsOfAgent(a.id).map(r => r.why).sort(), ["Care ran it again", "now"])
  S.deleteAgent(a.id)
})

test("a send its last run made is not made again by Care's re-run, but is by the person's retry", async () => {
  const a = make("Test a2 resend", [], "test-a2")
  let sent = 0
  const pass = async () => { sent++; return { status: 200, text: JSON.stringify({ ok: true }) } }
  K.registerKind({ kind: "test-a2-send", word: "AI agent", face: "ai", faces: ["writer"], when: "test", async run(_a, run) {
    const r = await St.step("tasks/run_action", run.id, {}, BODY, pass) as { ok: boolean }
    return { status: "done", recap: r.ok ? "sent" : "not sent" }
  } })
  S.change(a.id, {}, "you", "x").catch(() => {})
  const b = make("Test a2 resend b", [], "test-a2-send")
  assert.equal((await A.runAgain(b.id, { asked: true }))?.recap, "sent"); assert.equal(sent, 1, "the person's own run sends")
  assert.equal((await A.runAgain(b.id))?.recap, "not sent", "Care's own re-run is refused the repeat")
  assert.equal(sent, 1, "and nothing was passed on")
  assert.equal((await A.runAgain(b.id, { asked: true }))?.recap, "sent"); assert.equal(sent, 2, "the person's retry sends again: they asked")
  S.deleteAgent(a.id); S.deleteAgent(b.id)
})

test("Care's re-run is automatic for a stuck card: its quiet time holds; the person's own run still hears it", async () => {
  const a = make("Test a2 quiet"), t0 = Date.now()
  cards.length = 0
  const r1 = S.startRun(a.id, "schedule"), s1 = await ask(a, r1, "Which label?", t0)
  S.endRun(r1, { status: "waits", recap: "r", waits: [s1.wait] })
  await E.onBlockedAnswer("carry_on", { reply: "Replied" }, cards[0].payload, cards[0].id, t0)
  cards[0].open = false
  assert.deepEqual(await E.askBlocked(a, S.startRun(a.id, K.CARE_WHY), "Which label, again?", t0 + 60_000, K.CARE_WHY), { quiet: true })
  assert.equal(((await E.askBlocked(a, S.startRun(a.id, "now"), "Which label, again?", t0 + 60_000, "now")) as Asked).fresh, true)
  S.deleteAgent(a.id)
})

// ---------- 2. Carry on with nothing fixed waits ----------

const stuck = async (name: string, apps: string[], text: string) => {
  const a = make(name, apps), r = S.startRun(a.id, "schedule"), s = await ask(a, r, text)
  S.endRun(r, { status: "waits", recap: "r", waits: [s.wait] })
  return { a, r, card: cards.find(c => c.open && (c.payload as { agent: string }).agent === a.id)! }
}

test("plain Carry on with nothing fixed: no task, no run, one line in its chat, the same card opens again", async () => {
  cards.length = 0; reopened = 0
  const { a, r, card } = await stuck("Test a2 waits", ["gmail"], "Which label should replies get?")
  assert.deepEqual(card.choices.map(c => c.id), ["connect", "carry_on"], "gmail is not connected here")
  card.open = false // Needs you closes an answered card before it tells us
  const runs = S.runsOf(a.id, 20).length
  await E.onBlockedAnswer("carry_on", { reply: "  " }, card.payload, card.id)
  assert.equal(reopened, 1); assert.equal(card.open, true, "the same card is open again")
  assert.equal(I.tasksOf(a.id, ["open"]).length, 0, "no task")
  assert.equal(S.runsOf(a.id, 20).length, runs, "no run")
  const said = S.messagesOf(a.id, 5).at(-1)!.text
  assert.match(said, /Gmail is not connected yet.*"Connect Gmail" button on the card/)
  assert.equal(said.split("\n").length, 1, "one line")
  assert.equal(S.getRun(r)!.waits[0].status, "needs", "its run still waits on the card")
  assert.equal(await E.isStuck(a.id), true)
  // with words, it carries on as today even though nothing is fixed
  card.open = false
  await E.onBlockedAnswer("carry_on", { reply: "Use the label Replied" }, card.payload, card.id)
  assert.equal(I.tasksOf(a.id, ["open"]).length, 1)
  assert.equal(S.getRun(r)!.waits[0].status, "done")
  S.deleteAgent(a.id)
})

test("Carry on goes on when the fix is done, or the card offered none", async () => {
  cards.length = 0; reopened = 0
  const a = make("Test a2 fixed", ["slack"])
  const payload = (fix?: unknown) => ({ agent: a.id, run: 1, text: "Post it on Slack", at: new Date().toISOString(), ...(fix ? { fix } : {}) })
  // Let it use Slack, and it already has Slack: nothing is left to fix
  await E.onBlockedAnswer("carry_on", {}, payload({ kind: "add_app", app: "slack", name: "Slack" }), "need-x1")
  assert.equal(I.tasksOf(a.id, ["open"]).length, 1, "the app is in its list now")
  // a card with no fix, and one that only says it lacks an app: no button to wait for
  await E.onBlockedAnswer("carry_on", {}, payload(), "need-x2")
  await E.onBlockedAnswer("carry_on", {}, payload({ kind: "lacks", app: "notion", name: "Notion" }), "need-x3")
  assert.equal(reopened, 0)
  assert.equal(I.tasksOf(a.id, ["open"]).length, 3)
  S.deleteAgent(a.id)
})

test("Carry on waits for Let it use too, until the app is among its own", async () => {
  cards.length = 0; reopened = 0
  const a = make("Test a2 add", ["gmail"])
  const c = { id: "need-add", kind: "agent_blocked", title: "t", choices: [], payload: { agent: a.id, run: 1, text: "Post it on Slack", fix: { kind: "add_app", app: "slack", name: "Slack" } }, open: false }
  cards.push(c)
  await E.onBlockedAnswer("carry_on", {}, c.payload, c.id)
  assert.equal(reopened, 1)
  assert.match(S.messagesOf(a.id, 5).at(-1)!.text, /may not use Slack yet.*"Let it use Slack" button/)
  assert.equal(I.tasksOf(a.id, ["open"]).length, 0)
  S.deleteAgent(a.id)
})

// ---------- 3. forward and publish are sends ----------

test("forward and publish are sends, in both guards; a draft, an unpublish and a read are not", () => {
  const fwd = (action: string) => JSON.stringify({ app: "gmail", action, inputs: { to: "ravi@x.example", subject: "Invoice", body: "see below" } })
  for (const action of ["Forward_Email", "forward_message", "Publish_Post", "Publish_Page"]) {
    assert.ok(Se.sentKeyOf(fwd(action)), `${action}: keyed across runs`)
    assert.equal(Se.isSend(action), true)
  }
  // the per-run guard keys by recipient alone (words ignored), so it keeps its narrow matcher: five different forwards to one
  // person in one run are five sends (review, 10 Dec); the very same forward twice is still made once (`repeated`, below)
  assert.equal(St.sendKey(fwd("Forward_Email")), null, "not keyed by recipient alone within one run")
  assert.ok(St.sendKey(fwd("Send_Email")))
  for (const action of ["Create_Forward_Draft", "Unpublish_Post", "Get_Forwarding_Address", "List_Published_Posts", "Create_Email_Draft", "Create_Forwarding_Address", "Enable_Auto_Forwarding", "Update_Forwarding_Settings"]) {
    assert.equal(Se.isSend(action), false, action)
    assert.equal(Se.sentKeyOf(fwd(action)), null, action)
    assert.equal(St.sendKey(fwd(action)), null, action)
  }
})

test("two different forwards to one person in one run are both made; the very same forward twice is made once", async () => {
  const a = make("Test a2 forward")
  let made = 0
  const pass = async () => { made++; return { status: 200, text: JSON.stringify({ ok: true }) } }
  const run = S.startRun(a.id, "schedule")
  const body = (words: string) => JSON.stringify({ app: "gmail", action: "Forward_Email", inputs: { to: "ravi@x.example", threadId: "t-9", body: words } })
  await St.step("tasks/run_action", run, {}, body("first words"), pass)
  await St.step("tasks/run_action", run, {}, body("other words"), pass)
  assert.equal(made, 2, "a different mail is its own forward")
  const again = await St.step("tasks/run_action", run, {}, body("first words"), pass) as { repeated?: boolean }
  assert.equal(again.repeated, true); assert.equal(made, 2)
  S.deleteAgent(a.id)
})

// ---------- 4. two runs ending Blocked together open one card ----------

test("two runs of one agent ending Blocked at the same moment open one card", async () => {
  cards.length = 0
  const a = make("Test a2 race", ["gmail"])
  const r1 = S.startRun(a.id, "schedule"), r2 = S.startRun(a.id, "now")
  const [s1, s2] = await Promise.all([ask(a, r1, "Which label?", Date.now(), "schedule"), ask(a, r2, "Which sheet?", Date.now(), "now")])
  assert.equal(cards.filter(c => c.open).length, 1, "one open card")
  assert.equal(cards.length, 1, "and one was ever made")
  assert.equal([s1.fresh, s2.fresh].filter(Boolean).length, 1)
  assert.equal(s1.wait.needId, s2.wait.needId, "both runs wait on it")
  // other agents are not held up by it
  const b = make("Test a2 race b")
  const [x, y] = await Promise.all([ask(a, S.startRun(a.id, "schedule"), "again?", Date.now(), "schedule"), ask(b, S.startRun(b.id, "schedule"), "mine?")])
  assert.equal(x.fresh, false); assert.equal(y.fresh, true)
  S.deleteAgent(a.id); S.deleteAgent(b.id)
})

// ---------- 5. a declined or failed send stops blocking ----------

test("a send the person declined or dismissed stops blocking a day later; a failed, waiting or done one keeps blocking", async () => {
  const a = make("Test a2 declined")
  let passed = 0, id = 100
  const held = async () => { passed++; id++; return { status: 200, text: JSON.stringify({ status: "waiting_for_approval", id, need: `need-t${id}` }) } }
  const send = (words: string) => mail({ to: "ravi@x.example", subject: "Invoice 4471", body: words })
  const first = async (words: string, why = "schedule") => St.step("tasks/run_action", S.startRun(a.id, why), {}, send(words), held) as Promise<{ error?: string; sentBefore?: boolean }>
  const { db } = await import("@/server/db")
  // failed stays: Tasks can retry it on its approval, and a failure can come after the app took the send (review, 10 Dec)
  for (const [status, blocks] of [["needs", true], ["held", true], ["scheduled", true], ["done", true], ["declined", false], ["cancelled", false], ["failed", true]] as const) {
    const words = `Hi Ravi, ${status}.`
    assert.equal((await first(words)).error, undefined, `${status}: the first goes to the person`)
    taskStatus.set(id, status)
    // within a day even a declined one blocks, so the same card is not offered on every run
    assert.equal((await first(words)).sentBefore, true, `${status}: blocks within the day`)
    db.prepare("UPDATE agents_step SET at = ? WHERE sent IS NOT NULL AND task = ?").run(new Date(Date.now() - St.DECLINED_QUIET_MS - 60_000).toISOString(), id)
    const again = await first(words)
    assert.equal(again.error === undefined, !blocks, `${status}: ${blocks ? "still blocks" : "no longer blocks"}`)
    if (blocks) assert.equal(again.sentBefore, true)
  }
  assert.equal(passed, 7 + 2, "the two that no longer block went to the person again, the five that block did not")
  // a send that went out alone (no task) always blocks
  const alone = await St.step("tasks/run_action", S.startRun(a.id, "schedule"), {}, send("Done alone."), ok) as { ok: boolean }
  assert.equal(alone.ok, true)
  assert.equal(((await St.step("tasks/run_action", S.startRun(a.id, "schedule"), {}, send("Done alone."), ok)) as { sentBefore?: boolean }).sentBefore, true)
  // a declined one and a sent one of the same message: the sent one still blocks
  taskStatus.clear()
  S.deleteAgent(a.id)
})

test("sentBefore reads the dead set it is given; without one, every held send counts", () => {
  const a = make("Test a2 dead")
  const run = S.startRun(a.id, "schedule")
  const sent = Se.sentKeyOf(BODY)!
  void (async () => {})()
  return St.step("tasks/run_action", run, {}, BODY, async () => ({ status: 200, text: JSON.stringify({ status: "waiting_for_approval", id: 900, need: "n" }) })).then(() => {
    assert.ok(St.sentBefore(a.id, sent.key))
    assert.ok(St.sentBefore(a.id, sent.key, Date.now(), new Set([1])))
    assert.ok(St.sentBefore(a.id, sent.key, Date.now(), new Set([900])), "dead, but within the day")
    assert.equal(St.sentBefore(a.id, sent.key, Date.now() + St.DECLINED_QUIET_MS + 60_000, new Set([900])), null, "dead and a day old")
    S.deleteAgent(a.id)
  })
})
