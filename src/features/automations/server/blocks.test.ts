// The blocks (harness batch 1): conditions with all/any and number or date comparisons, "set" values, a step done for
// each item, delay, and the one failed-step rule. Checked with `check`, then compiled and run the way
// viaSocket's VM runs a flow (each step's return lands in context.res; a throw becomes { error }).
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { check, compile, pathsOf, type Ids, type Known, type Plan } from "./plan"

const event = { order_id: "ORD-102", customer: "Raj", total: "₹1,450.50", created: "2026-11-17T03:30:00Z" }
const known: Known = {
  actions: {
    "google-sheets": { Fetch_Rows: { fields: ["spreadsheet_id", "limit"], required: ["spreadsheet_id"] }, Add_Row: { fields: ["spreadsheet_id", "row"], required: ["spreadsheet_id", "row"] } },
    gmail: { Send_Email: { fields: ["to", "subject", "messageBody"], required: ["to", "subject", "messageBody"] } },
  },
  events: { "shopify:New_Order": pathsOf(event) },
}
const ids: Ids = {
  action: (app, key) => ({ actionId: `row-${app}-${key}`, authId: "auth-1" }), aiActionId: "row-ai",
  builtin: () => ({ actionId: "row-pause", fields: ["dGfEhUhQ"] }), tz: "Asia/Kolkata",
}
async function run(p: Plan, body: unknown, actions: Record<string, (x: { inputData: Record<string, unknown> }) => unknown>, i: Ids = ids) {
  const res: Record<string, unknown> = {}
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor
  for (const s of compile(p, i)) {
    const names = s.service_action_functions.map(f => f.name)
    const fn = new AsyncFunction("context", ...names, s.code)
    try { res[s.stepname] = await fn({ req: { body }, res }, ...names.map(n => actions[n])) } catch (e) { res[s.stepname] = { error: String((e as Error).message) } }
  }
  return res
}
const rows = [{ name: "Raj", amount: "₹1,450", created: "2026-11-17T03:30:00Z" }, { name: "Asha", amount: "₹7,200.50" }, { name: "Vik", amount: "5,100" }]

describe("blocks", () => {
  const digest: Plan = {
    starts: [{ type: "schedule", say: "Every day at 8:00" }], title: { fixed: "Big orders" },
    steps: [
      { name: "orders", type: "action", say: "Read the orders sheet", app: "google-sheets", action: "Fetch_Rows", fields: { spreadsheet_id: { fixed: "sheet-1" } } },
      { name: "big", type: "set", say: "Work out the big orders", values: {
        list: { filter: "orders.rows", where: { path: "item.amount", op: "greater_than", values: ["5000"] } },
        how_many: { count: "orders.rows" }, total: { sum: "orders.rows", field: "amount" },
        lines: { join: "orders.rows", template: "{item.name}: {item.amount}", sep: "; " },
        money: { number: "orders.rows.1.amount", currency: "INR" }, day: { date: "orders.rows.0.created", format: "date" },
        half: { math: "/", a: "orders.rows.1.amount", b: 2 }, none: { math: "/", a: 5, b: 0 },
      } },
      { name: "mail", type: "action", say: "Email you each big order", app: "gmail", action: "Send_Email", each: { over: "big.list", max: 10 },
        when: { any: [{ path: "item.name", op: "equals", values: ["asha"] }, { path: "item.amount", op: "greater_than", values: ["5000"] }] },
        fields: { to: { fixed: "me@shop.in" }, subject: { text: "Big order: {item.name}" }, messageBody: { text: "{item.name} paid {item.amount}" } } },
    ],
  }

  it("checks a plan with set and each clean, and refuses item outside each", () => {
    assert.deepEqual(check(digest, known), [])
    const bad: Plan = { ...digest, steps: [digest.steps[0], { name: "x", type: "action", say: "x", app: "gmail", action: "Send_Email", fields: { to: { fixed: "a" }, subject: { from: "item.name" }, messageBody: { fixed: "b" } } }] }
    assert.match(check(bad, known).join("\n"), /reads item, which exists only inside a step with each/)
    const bad2: Plan = { ...digest, steps: [digest.steps[0], { name: "y", type: "set", say: "y", values: { d: { date: "orders.rows", format: "week" as never } } }, digest.steps[2]] }
    assert.match(check(bad2, known).join("\n"), /date format must be/)
    const bad3: Plan = { ...digest, steps: [...digest.steps, { name: "z", type: "set", say: "z", values: { v: { from: "big.nope" } } }] }
    assert.match(check(bad3, known).join("\n"), /step "big" answers only list, how_many/)
  })

  it("set works out lists, counts, sums, money and dates; each sends once per matching item", async () => {
    const sent: Record<string, unknown>[] = []
    const r = await run(digest, {}, {
      do_orders: () => ({ rows }),
      do_mail: ({ inputData }) => { sent.push(inputData); return { id: `m${sent.length}` } },
    }) as Record<string, Record<string, unknown>>
    const big = r.big
    assert.deepEqual((big.list as { name: string }[]).map(x => x.name), ["Asha", "Vik"])
    assert.equal(big.how_many, 3)
    assert.equal(big.total, 1450 + 7200.5 + 5100)
    assert.equal(big.lines, "Raj: ₹1,450; Asha: ₹7,200.50; Vik: 5,100")
    assert.match(String(big.money), /7,200\.5/)
    assert.equal(big.day, "17 Nov 2026")
    assert.equal(big.half, 3600.25)
    assert.equal(big.none, 0)
    assert.deepEqual(sent.map(x => x.subject), ["Big order: Asha", "Big order: Vik"])
    assert.equal(r.mail.count, 2)
    assert.equal(r.mail.failed, 0)
  })

  it("a Sheets lookup that answers a bare list of rows: each step loops over the step itself (Testing 16, 23 Nov)", async () => {
    const reminders: Plan = {
      starts: [{ type: "schedule", say: "Every day at 9:00" }], title: { fixed: "Invoice reminders" },
      steps: [
        { name: "invoices", type: "action", say: "Find the unpaid invoices", app: "google-sheets", action: "Fetch_Rows", fields: { spreadsheet_id: { fixed: "sheet-1" } } },
        { name: "unpaid", type: "set", say: "Count them", values: { n: { count: "invoices" } } },
        { name: "mail", type: "action", say: "Remind each", app: "gmail", action: "Send_Email", each: { over: "invoices" }, fields: { to: { from: "item.Email" }, subject: { text: "Invoice {item.Invoice No} is unpaid" }, messageBody: { text: "Hi {item.Name}" } } },
      ],
    }
    assert.deepEqual(check(reminders, known), [], "the whole answer of an app step is a path")
    const ai: Plan = { ...reminders, steps: [{ name: "gist", type: "ai", say: "Pull out", ask: "x", from: ["invoices"], out: [{ key: "line", say: "a line" }] }, { ...reminders.steps[2], each: { over: "gist" } } as never] }
    assert.match(check(ai, known).join("\n"), /whole answer of step "gist"; read one of its parts/, "never an AI step's whole answer")
    // Lookup_Spreadsheet_Rows answers exactly this: a list at the top, each row keyed by its header (probed on new space, 24 Nov)
    const sheet = [{ _rowNumber: 2, "Invoice No": "INV-7", Name: "Asha", Email: "asha@shop.in", Status: "Unpaid" }, { _rowNumber: 3, "Invoice No": "INV-9", Name: "Vik", Email: "vik@shop.in", Status: "Unpaid" }]
    const sent: Record<string, unknown>[] = []
    const r = await run(reminders, {}, { do_invoices: () => sheet, do_mail: ({ inputData }) => { sent.push(inputData); return { id: `m${sent.length}` } } }) as Record<string, Record<string, unknown>>
    assert.equal(r.unpaid.n, 2)
    assert.deepEqual(sent.map(x => [x.to, x.subject]), [["asha@shop.in", "Invoice INV-7 is unpaid"], ["vik@shop.in", "Invoice INV-9 is unpaid"]])
  })

  it("a send to others done for each item asks once per item; all failing is an error", async () => {
    const asks: Plan = { ...digest, steps: [digest.steps[0], { ...(digest.steps[2] as Extract<Plan["steps"][number], { type: "action" }>), each: { over: "orders.rows" }, when: undefined, asks: true }] }
    const r = await run(asks, {}, { do_orders: () => ({ rows }) }) as Record<string, Record<string, unknown>>
    assert.equal((r.mail.asks as unknown[]).length, 3)
    const failing = await run(digest, {}, { do_orders: () => ({ rows }), do_mail: () => { throw new Error("quota") } }) as Record<string, Record<string, unknown>>
    assert.match(String(failing.mail.error), /quota/)
  })

  it("conditions: all and any, numbers in rupees, dates against now, starts_with", async () => {
    const p: Plan = {
      starts: [{ type: "event", app: "shopify", event: "New_Order", inputs: {}, say: "A new order" }], title: { text: "{event.order_id}" },
      steps: [
        { name: "worth", type: "filter", say: "Over ₹1,000 and recent", cond: { all: [{ path: "event.total", op: "greater_than", values: ["1000"] }, { path: "event.created", op: "less_than", values: ["now"] }, { path: "event.order_id", op: "starts_with", values: ["ord-"] }] } },
        { name: "log", type: "action", say: "Add it to the sheet", app: "google-sheets", action: "Add_Row", fields: { spreadsheet_id: { fixed: "s" }, row: { text: "{event.order_id}" } } },
      ],
    }
    assert.deepEqual(check(p, known), [])
    let added = 0
    await run(p, event, { do_log: () => ({ ok: ++added }) })
    assert.equal(added, 1)
    await run(p, { ...event, total: "₹900" }, { do_log: () => ({ ok: ++added }) })
    assert.equal(added, 1, "a ₹900 order is filtered out")
  })

  it("delay compiles to viaSocket's Pause Workflow", async () => {
    const p: Plan = {
      starts: [{ type: "schedule", say: "Every Friday" }], title: { fixed: "Invoices" },
      steps: [
        { name: "wait", type: "delay", say: "Wait an hour", minutes: 60 },
        { name: "mail", type: "action", say: "Email you", app: "gmail", action: "Send_Email", fields: { to: { fixed: "me@x.com" }, subject: { fixed: "Invoices" }, messageBody: { fixed: "Due" } } },
      ],
    }
    assert.deepEqual(check(p, known), [])
    const calls: Record<string, Record<string, unknown>> = {}
    const r = await run(p, {}, { do_wait: ({ inputData }) => { calls.wait = inputData; return {} }, do_mail: () => ({ sent: true }) }) as Record<string, Record<string, unknown>>
    assert.equal(calls.wait.dGfEhUhQ, "return 60;")
    assert.equal(r.wait.waited, 60)
    assert.deepEqual(compile(p, ids).find(s => s.stepname === "wait")!.service_action_functions, [{ name: "do_wait", auth_id: "NoAuth", action_id: "row-pause" }])
    assert.throws(() => compile(p, { ...ids, builtin: () => null }), /could not be found/)
  })

  it("a failed step stops every later step, and the report names it (round 1: a send went out after a failed step)", async () => {
    const p: Plan = {
      starts: [{ type: "schedule", say: "Every day at 9:00" }], title: { fixed: "Orders" },
      steps: [
        { name: "orders", type: "action", say: "Read the orders sheet", app: "google-sheets", action: "Fetch_Rows", fields: { spreadsheet_id: { fixed: "sheet-1" } } },
        { name: "mail", type: "action", say: "Email you", app: "gmail", action: "Send_Email", fields: { to: { fixed: "me@x.com" }, subject: { fixed: "Orders" }, messageBody: { fixed: "Done" } } },
      ],
    }
    let sent = 0
    const r = await run(p, {}, { do_orders: () => { throw new Error("sheet not found") }, do_mail: () => ({ ok: ++sent }) }) as Record<string, Record<string, unknown>>
    assert.equal(sent, 0)
    assert.equal(r.mail.skipped, "failed")
    assert.deepEqual(r.report.failed, ["orders"])
    assert.equal(r.report.handoff, null, "a failure is said, never handed to the AI agent")
  })

  it("remembering is not available until viaSocket documents it", () => {
    const p = { starts: [{ type: "schedule", say: "x" }], title: { fixed: "x" }, steps: [{ name: "last", type: "remember", say: "Remember", keep: {} }] } as unknown as Plan
    assert.ok(check(p, known).some(e => /not available yet/.test(e)))
  })
})

describe("every N hours (live bench A08, 18 Nov)", async () => {
  const { everyCron } = await import("./plan")
  it("is a cron on the hour, 1 to 12 hours", () => {
    assert.equal(everyCron(2), "0 */2 * * *")
    assert.equal(everyCron(1), "0 * * * *")
    assert.equal(everyCron(0), null)
    assert.equal(everyCron(13), null)
    assert.equal(everyCron(1.5), null)
  })
  it("check refuses every_hours outside 1 to 12", () => {
    const plan = (n: number) => ({ starts: [{ type: "schedule", say: "Every hours", every_hours: n }], title: { fixed: "t" }, steps: [] }) as unknown as Plan
    const k: Known = { actions: {}, events: {} }
    assert.ok(check(plan(30), k).some(e => /every_hours/.test(e)))
    assert.ok(!check(plan(2), k).some(e => /every_hours/.test(e)))
  })
})

describe("windows and who a step reaches (round 1, 18 Nov)", async () => {
  const { windowAt } = await import("./plan")
  const { finalize } = await import("./design")
  it("a window can start at a clock time in the workspace's zone", () => {
    const now = Date.parse("2026-11-18T05:30:00Z") // 11:00 in Kolkata
    assert.equal(windowAt({ hours: 24, since: "00:00" }, now, "Asia/Kolkata").after_iso, "2026-11-17T18:30:00.000Z")
    assert.equal(windowAt({ hours: 15, since: "18:00" }, now, "Asia/Kolkata").hours, "17")
    assert.equal(windowAt(24, now).after_iso, "2026-11-17T05:30:00.000Z")
    const p = { starts: [{ type: "schedule", say: "x" }], title: { fixed: "x" }, window: { hours: 9, say: "since midnight", since: "24:00" }, steps: [] } as unknown as Plan
    assert.ok(check(p, known).some(e => /since is a clock time/.test(e)))
  })
  it("a row, a label or a file runs on its own; a reply or a send to someone else asks first", () => {
    const k: Known = { actions: {}, events: {} }
    const step = (action: string, fields: Plan["steps"][number] extends infer S ? Record<string, { fixed: string }> : never) => ({ name: action.toLowerCase(), type: "action", say: action, app: "x", action, fields }) as Plan["steps"][number]
    const p: Plan = { starts: [{ type: "call", say: "x" }], title: { fixed: "x" }, steps: [step("Add_Row", { row: { fixed: "a" } }), step("Reply_To_Email", { body: { fixed: "hi" } }), step("Send_Email", { to: { fixed: "me@x.com" } }), step("Send_Email", { to: { fixed: "raj@client.com" } })] }
    p.steps[3].name = "send2"
    finalize(p, k, ["me@x.com"], {}, [])
    assert.deepEqual(p.steps.map(s => (s as { asks?: boolean }).asks), [false, true, false, true])
    const d = finalize(p, k, ["me@x.com"], {}, [])
    assert.match(d.asksFirst[0], /in your own tools/)
    assert.match(d.asksFirst[2], /only to you/)
  })
  it("only the account a step sends from counts as you: another account connected here may be a colleague's (review, 23 Nov)", () => {
    const k: Known = { actions: {}, events: {} }
    const p: Plan = { starts: [{ type: "call", say: "x" }], title: { fixed: "x" }, steps: [{ name: "s", type: "action", say: "Email me", app: "gmail", action: "Send_Email", fields: { to: { fixed: "colleague@x.com" } } } as Plan["steps"][number]] }
    finalize(p, k, ["me@x.com", "colleague@x.com"], {}, [], new Set(), app => (app === "gmail" ? ["me@x.com"] : []))
    assert.equal((p.steps[0] as { asks?: boolean }).asks, true, "a send to the other account asks")
    p.steps[0] = { ...p.steps[0], fields: { to: { fixed: "me@x.com" } } } as Plan["steps"][number]
    finalize(p, k, ["me@x.com", "colleague@x.com"], {}, [], new Set(), app => (app === "gmail" ? ["me@x.com"] : []))
    assert.equal((p.steps[0] as { asks?: boolean }).asks, false, "a send to the sending account itself goes on its own")
  })
  it("an empty recipient is never you; switching account re-asks a send that is not to the new one (review, 23 Nov)", async () => {
    const { onlyToMe, reaskAfterSwitch } = await import("./design")
    assert.equal(onlyToMe([{ fixed: "" }], ["me@x.com"]), false)
    assert.equal(onlyToMe([{ fixed: " ; " }], ["me@x.com"]), false)
    assert.equal(onlyToMe([], ["me@x.com"]), false)
    assert.equal(onlyToMe([{ fixed: "me@x.com" }], []), false, "a sending account with no address: never you")
    assert.equal(onlyToMe([{ fixed: "Me@X.com" }], ["me@x.com"]), true)
    const p: Plan = { starts: [{ type: "call", say: "x" }], title: { fixed: "x" }, steps: [
      { name: "a", type: "action", say: "Email me", app: "gmail", action: "Send_Email", fields: { to: { fixed: "a@x.com" } }, asks: false },
      { name: "b", type: "action", say: "Add a row", app: "google-sheets", action: "Add_Row", fields: { row: { fixed: "r" } }, asks: false },
    ] as Plan["steps"] }
    assert.deepEqual(reaskAfterSwitch(p, "gmail", ["b@x.com"]), ["Email me"], "it was to A's address; now it sends from B")
    assert.equal((p.steps[0] as { asks?: boolean }).asks, true)
    assert.equal((p.steps[1] as { asks?: boolean }).asks, false, "another app is untouched")
    const q: Plan = { ...p, steps: [{ ...p.steps[0], asks: false } as Plan["steps"][number]] }
    assert.deepEqual(reaskAfterSwitch(q, "gmail", ["a@x.com"]), [], "still to the sending account: unchanged")
  })
  it("a Slack DM to the person picked on its card goes on its own; a column named Email is no recipient; a channel post asks (20 Nov)", () => {
    const k: Known = { actions: {}, events: {} }
    const st = (name: string, app: string, action: string, fields: Record<string, { fixed: string; json?: boolean }>) => ({ name, type: "action", say: name, app, action, fields }) as Plan["steps"][number]
    const p: Plan = { starts: [{ type: "call", say: "x" }], title: { fixed: "x" }, steps: [
      st("dm", "slack", "Send_Direct_Message", { userId: { fixed: "U1" }, content: { fixed: "hi" } }),
      st("dm2", "slack", "Send_Direct_Message", { userId: { fixed: "U2" }, content: { fixed: "hi" } }),
      st("post", "slack", "Send_Message", { "destination.messageto": { fixed: "channel" }, "destination.channel_id": { fixed: '["C1"]', json: true } }),
      st("row", "google-sheets", "Add_New_Row_to_Sheet", { "column_name.Email": { fixed: "raj@client.com" } }),
    ] }
    finalize(p, k, ["me@x.com"], {}, [], new Set(["slack:Send_Direct_Message:userId"]))
    assert.deepEqual(p.steps.map(s => (s as { asks?: boolean }).asks), [false, false, true, false])
    // not picked on a card (the builder's own value): asks
    const q: Plan = { ...p, steps: [st("dm", "slack", "Send_Direct_Message", { userId: { fixed: "U1" } })] }
    finalize(q, k, ["me@x.com"], {}, [])
    assert.equal((q.steps[0] as { asks?: boolean }).asks, true)
  })
})

describe("a run's summary (Asha's check, 19 Nov)", async () => {
  const { sentence } = await import("./run")
  it("is cut at a word and ends as a sentence, so the next part never runs into it", () => {
    assert.equal(sentence("No attendees were listed for this meeting so there are no attendee notes to add today at all", 60), "No attendees were listed for this meeting so there are no…")
    assert.equal(sentence("Two meetings today", 240), "Two meetings today.")
    assert.equal(sentence("Done already!", 240), "Done already!")
  })
})

describe("a failed step's reason (live, 19 Nov)", async () => {
  const { errorWords } = await import("./run")
  it("keeps viaSocket's line when it is all there is, and reads an object error for its message", () => {
    assert.equal(errorWords("some error occur in empty_page function ", { a: 1 }), "some error occur in empty_page function")
    assert.equal(errorWords("in step function Invalid To header", null), "Invalid To header")
    assert.equal(errorWords(undefined, { message: "The sheet is protected" }), "The sheet is protected")
    assert.equal(errorWords(undefined, undefined), "it did not work")
  })
})

describe("a paused flow is resumed for a save and paused again (docs/automations.md, 20 Nov)", async () => {
  const { whilePaused } = await import("./run")
  it("saves once when live; when refused as paused, resumes, saves and pauses", async () => {
    const did: string[] = []
    const u = { enableFlow: async () => { did.push("on") }, disableFlow: async () => { did.push("off") } } as never
    await whilePaused("s1", async () => { did.push("save") }, u)
    assert.deepEqual(did, ["save"])
    did.length = 0
    let first = true
    await whilePaused("s1", async () => { did.push("save"); if (first) { first = false; throw new Error("The flow can't be published because it's paused") } }, u)
    assert.deepEqual(did, ["save", "on", "save", "off"])
    await assert.rejects(whilePaused("s1", async () => { throw new Error("cron statement not readable") }, u), /cron/)
  })
})
