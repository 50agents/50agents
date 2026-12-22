// Slice apps-1j: the crew has the access it needs. An email duty with no app gets the connected email app (plan, change,
// sync); the plan card says which apps each member uses and which are connected for other agents only; only the person's Build it
// tap grants those, and only those; the sync never grants, it fills from working connections or the Review asks.
// The model is stubbed and viaSocket is off (`offline()`): no live call, no credit.
import { test, before, beforeEach } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "apps-1j-"))
await (await import("@/test-stubs")).offline() // viaSocket answers nothing in tests (test-guard: no real network)
let S: typeof import("./store"), Apps: typeof import("../server"), AI: typeof import("./ai"), R: typeof import("../recipes"), N: typeof import("./appnames")
let AS: typeof import("@/features/agents/server/store"), A: typeof import("@/features/agents/server"), E: typeof import("@/features/agents/server/engine"), Api: typeof import("./agents-api")
let C: typeof import("@/features/connections/server"), D: typeof import("@/server/db"), M: typeof import("../email-apps"), O: typeof import("../ops"), Rv: typeof import("../review")
type Http = { request: (u: string, init?: RequestInit) => Response | Promise<Response> }
type Spec = import("../spec").AppSpec

before(async () => {
  D = await import("@/server/db")
  AS = await import("@/features/agents/server/store"); D.migrate("agents", AS.MIGRATIONS)
  C = await import("@/features/connections/server"); D.migrate("connections", C.default.migrations!)
  // Memory stands in only for what a member's build writes: its instructions
  ;(await import("@/features/agents/server/deps")).depsForTest({ memory: { setInstructions: async () => {}, instructions: async () => "", removeOwner: async () => {} } as never })
  S = await import("./store"); D.migrate("apps", S.MIGRATIONS)
  Apps = await import("../server"); AI = await import("./ai"); R = await import("../recipes"); N = await import("./appnames")
  A = await import("@/features/agents/server"); E = await import("@/features/agents/server/engine"); Api = await import("./agents-api")
  M = await import("../email-apps"); O = await import("../ops"); Rv = await import("../review")
  N.catalogDeps.lookUp = async () => true // never the network
  AI.askDeps.askAI = (async () => { throw new Error("no model in tests") }) as unknown as typeof AI.askDeps.askAI
})
beforeEach(() => { D.db.prepare("DELETE FROM connections_link").run() })

/** A working connection; `only` limits it to those agents (Connections' own column). */
const connect = (slug: string, only?: string[], by: string | null = null) => D.db.prepare("INSERT INTO connections_link (auth_id, slug, service_id, app, script_id, status, connected_at, access, connected_by) VALUES (?, ?, ?, ?, ?, 'ok', ?, ?, ?)")
  .run(`auth-${slug}-${Math.random()}`, slug, `svc-${slug}`, slug, `script-${slug}`, new Date().toISOString(), only ? JSON.stringify(only) : null, by)
const accessColumn = () => (D.db.prepare("SELECT access FROM connections_link").all() as { access: string | null }[]).map(r => r.access)
/** The invoices recipe with the Collector's reminder left with no app (live 27 Nov: "reminders from my email" wrote apps []). */
const noApp = (): Spec => { const sp = structuredClone(R.recipeOf("invoices")!.spec) as Spec; sp.crew![0].duties[0].apps = []; return sp }
const tick = (ms = 20) => new Promise(r => setTimeout(r, ms))

// ---- item 1: what an email duty is, and which app it gets (pure) ----

test("an email duty is one whose words work with mail; another channel is never one", () => {
  const d = (title: string, does = "", asks: string[] = []) => ({ title, does, asks })
  for (const yes of [d("Brings in new leads from your email"), d("Notices replies"), d("Reads the inbox each morning"), d("Follows up by email"), d("Reminds clients", "", ["Sending any email"]), d("Chases payment", "Write a reminder to the client's email")])
    assert.equal(M.worksWithEmail(yes), true, yes.title)
  for (const no of [d("Posts the week's numbers in Slack"), d("Replies on WhatsApp"), d("Sends an SMS reminder"), d("Scores each new lead"), d("Looks up each lead", "look them up by email first")])
    assert.equal(M.worksWithEmail(no), false, no.title)
})

test("fill: Gmail when connected, the member's own email app first, nothing connected leaves it as is, a browser agent is never given one", () => {
  const sp = noApp()
  const g = M.fillEmailApps(sp, ["slack", "gmail"])
  assert.deepEqual(g.spec.crew![0].duties[0].apps, ["gmail"])
  assert.deepEqual(M.fillWords(g.filled), ["Gave Collector Gmail for: Reminds clients of late invoices"])
  assert.deepEqual(sp.crew![0].duties[0].apps, [], "the input spec is not changed")
  // the same member already uses Outlook on another duty: that one wins over Gmail
  const own = noApp(); own.crew![0].duties.push({ key: "inbox", title: "Notes paid replies", does: "Read replies in Outlook.", apps: ["outlook"], asks: [], starts: own.crew![0].duties[0].starts })
  assert.deepEqual(M.fillEmailApps(own, ["gmail", "outlook"]).spec.crew![0].duties[0].apps, ["outlook"])
  assert.deepEqual(M.fillEmailApps(noApp(), ["outlook"]).spec.crew![0].duties[0].apps, ["outlook"], "Outlook when it is the only one")
  const none = M.fillEmailApps(noApp(), ["slack"])
  assert.equal(none.filled.length, 0); assert.deepEqual(none.spec.crew![0].duties[0].apps, [])
  const browser = noApp(); browser.crew![0].kind = "browser"
  assert.equal(M.fillEmailApps(browser, ["gmail"]).filled.length, 0)
})

// ---- item 1 at plan time and on a change ----

const remind = () => R.recipeOf("invoices")!.spec.crew![0].duties[0]
const planJson = (ops: unknown[]) => JSON.stringify({ recipe: "invoices", name: "Invoices", job: "Chase unpaid invoices.", ops })
/** The model swaps the reminder for one with no apps: the shape that broke live. */
const swapOps = () => [
  { op: "remove_duty", args: ["remind"], because: "" },
  { op: "add_duty", args: [JSON.stringify({ kind: "agent", title: "Reminds clients by email", does: "Write a polite reminder email to the client.", starts: remind().starts, apps: [], asks: ["Sending any email"] }), "Collector"], because: "" },
]
const stub = (answers: string[], seen: string[] = []) => {
  AI.askDeps.askAI = (async (p: { message: string }) => { seen.push(p.message); return answers[Math.min(seen.length - 1, answers.length - 1)] }) as unknown as typeof AI.askDeps.askAI
}

test("plan: an email duty the model left with no app gets the connected Gmail before the checks, with no fix round", async () => {
  const seen: string[] = []
  stub([planJson(swapOps())], seen)
  const p = await AI.planApp("chase my unpaid invoices from my email", "invoices", undefined, [], [], { emailApps: ["gmail"] })
  assert.equal(seen.length, 1, "no fix round was needed")
  const d = p.spec.crew!.flatMap(m => m.duties).find(x => x.title === "Reminds clients by email")!
  assert.deepEqual(d.apps, ["gmail"])
})

test("plan: no connected email app leaves it empty, and the plan's check says so", async () => {
  const seen: string[] = []
  stub([planJson(swapOps())], seen)
  const p = await AI.planApp("chase my unpaid invoices from my email", "invoices", undefined, [], [], { emailApps: [] })
  assert.ok(seen.length > 1); assert.match(seen[1], /asks before sending, so it needs the app it sends with/)
  assert.equal(p.asked, true, "after the rounds it asks, as apps-1i does")
})

test("a change (apply with Connections' list): a new email duty is given the app in code, never the model's slug, and the version says so", () => {
  const sp = structuredClone(R.recipeOf("invoices")!.spec) as Spec
  const out = O.apply(sp, [{ op: "add_duty", member: JSON.stringify({ kind: "agent", title: "Follows up quiet clients by email", does: "Write a follow-up email.", starts: remind().starts, apps: [], asks: ["Sending any email"] }), name: "Collector" }], { email: () => ["gmail"] })
  assert.deepEqual(out.spec.crew![0].duties.at(-1)!.apps, ["gmail"])
  assert.ok(out.did.includes("Gave Collector Gmail for: Follows up quiet clients by email"))
  assert.throws(() => O.apply(sp, [{ op: "add_duty", member: JSON.stringify({ kind: "agent", title: "Follows up quiet clients by email", does: "Write a follow-up email.", starts: remind().starts, apps: [], asks: ["Sending any email"] }), name: "Collector" }], { email: () => [] }), /needs the app it sends with/, "none connected: P128 still refuses it")
})

// ---- item 2: the card, and Build it's grant (with the review fixes: whose connection, who may give it, exactly that link) ----

type Who = { id: string; name: string; email: string; role: "Owner" | "Admin" | "Member" }
const ASHA: Who = { id: "p-asha", name: "Asha", email: "asha@example.com", role: "Owner" }
const RAVI: Who = { id: "p-ravi", name: "Ravi", email: "ravi@example.com", role: "Member" }
const as = async <T,>(who: Who, fn: () => T | Promise<T>): Promise<T> => { const W = await import("@/server/workspace"); return W.inWorkspace(W.legacy(), who, fn) }
/** A connection kept for another agent, connected by `by`; its id. */
const limitedBy = (slug: string, by: string | null) => { connect(slug, ["agent-someone-else"], by); return (D.db.prepare("SELECT id FROM connections_link WHERE slug = ? ORDER BY id DESC LIMIT 1").get(slug) as { id: number }).id }
const accessOfLink = (id: number) => JSON.parse((D.db.prepare("SELECT access FROM connections_link WHERE id = ?").get(id) as { access: string }).access) as string[]

/** Agents' build as the tap starts it: the member is made, and its build (instructions, then apps) runs in the background on
 *  Agents' real engine, which checks each app with Connections' accessFor. */
const realBuild = (apps = ["gmail"]) => {
  const made: string[] = []
  Api.agentsApi.draftFor = (async (_k: string, b: Record<string, unknown>) => `draft-${String(b.name)}-${Math.random()}`) as never
  Api.agentsApi.buildDraft = ((_id: string) => {
    const a = AS.createAgent({ kind: "agent", name: "Collector", face: "closer", job: "x", apps, wake: { type: "manual" }, build: [{ key: "instructions", label: "Writing its instructions", state: "todo" }, { key: "apps", label: "Checking Gmail", state: "todo" }], app: "app-x" })
    made.push(a.id)
    E.bg(`build of ${a.id}`, E.continueBuild(a.id))
    return a
  }) as never
  return made
}
const plan = async (sp: Spec) => S.saveDraft({ name: `Invoices ${Math.random().toString(36).slice(2, 7)}`, job: "Chase unpaid invoices.", ask: "chase my unpaid invoices", spec: sp, chat: null })
const http = () => Apps.default.api as Http
const build = (who: Who, d: string, body: Record<string, unknown>) => as(who, () => http().request(`/drafts/${d}/build`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }))
type Card = { crewApps: { key: string; name: string; apps: { slug: string; name: string; access: string; link?: number; owner?: string | null; you?: boolean; may?: boolean }[] }[] }
const card = async (who: Who, d: string) => (await (await as(who, () => http().request(`/drafts/${d}`))).json()) as Card
const appsStep = async (agent: string) => { for (let i = 0; i < 200; i++) { const s = AS.getAgent(agent)?.build.find(x => x.key === "apps"); if (s && (s.state === "done" || s.state === "needs" || s.state === "failed")) return s; await tick() } throw new Error("the apps step did not end") }
const firstMade = async (made: string[]) => { for (let i = 0; i < 200 && !made.length; i++) await tick(); assert.ok(made[0], "the member was made"); return made[0] }
const invoices = () => structuredClone(R.recipeOf("invoices")!.spec) as Spec

test("the card lists each member's apps, names whose connection it is (yours only when it is), and who may give it", async () => {
  const link = limitedBy("gmail", ASHA.id)
  const d = await plan(invoices())
  const mine = await card(ASHA, d)
  assert.deepEqual(mine.crewApps.map(m => [m.key, m.name]), [["collector", "Collector"]])
  const x = mine.crewApps[0].apps[0] // the owner's name comes from the sign-in's person table (none in tests: null)
  assert.deepEqual([x.slug, x.name, x.access, x.link, x.you, x.may], ["gmail", "Gmail", "limited", link, true, true])
  const ravis = (await card(RAVI, d)).crewApps[0].apps[0]
  assert.deepEqual([ravis.you, ravis.may, ravis.link], [false, false, link], "not Ravi's, and a Member may not give Asha's")
  D.db.prepare("UPDATE connections_link SET access = NULL").run()
  assert.equal((await card(ASHA, d)).crewApps[0].apps[0].access, "works", "connected for every agent")
})

test("Build it grants exactly the connection the card listed, to that member, and its build passes its apps step", async () => {
  const older = limitedBy("gmail", ASHA.id), link = limitedBy("gmail", ASHA.id), slack = limitedBy("slack", ASHA.id)
  const made = realBuild()
  const d = await plan(invoices())
  // the card showed Collector's Gmail at `link`; slack was never on it, and the older Gmail is not the one shown
  const res = await build(ASHA, d, { grant: [`collector:gmail:${link}`, `collector:slack:${slack}`, `collector:gmail:${older}`] })
  assert.equal(res.status, 200)
  const app = ((await res.json()) as { app: string }).app, member = await firstMade(made)
  assert.equal((await appsStep(member)).state, "done", "its apps step found Gmail working")
  assert.deepEqual(accessOfLink(link), ["agent-someone-else", member], "exactly the link the card showed")
  assert.deepEqual(accessOfLink(older), ["agent-someone-else"], "never another Gmail")
  assert.equal(C.accessFor("slack", member), "limited", "slack was never on the card")
  assert.deepEqual(Apps.grantedOf(app).map(g => [g.agent, g.member, g.slug, g.link, g.app]), [[member, "collector", "gmail", link, "Gmail"]], "kept per member agent")
  const crew = await (await http().request(`/${app}`)).json() as { crew: { key: string; granted: string[] }[] }
  assert.deepEqual(crew.crew.find(m => m.key === "collector")!.granted, ["Gmail"], "the crew card says it")
  // a replayed tap is refused and grants nothing more
  const again = await build(ASHA, d, { name: "Replayed tap", grant: [`collector:gmail:${link}`] })
  assert.equal(again.status, 409); assert.match(((await again.json()) as { error: string }).error, /Already built/)
  await tick(50)
  assert.equal(made.length, 1); assert.deepEqual(accessOfLink(link), ["agent-someone-else", member]); assert.equal(Apps.grantedOf(app).length, 1)
})

test("who may grant: a Member tapping Build it on an Owner's limited Gmail builds without the grant; its own person may", async () => {
  const link = limitedBy("gmail", ASHA.id)
  let made = realBuild()
  const d = await plan(invoices())
  assert.equal((await build(RAVI, d, { grant: [`collector:gmail:${link}`] })).status, 200)
  let member = await firstMade(made)
  assert.equal((await appsStep(member)).state, "needs", "it stops at Give access, as today")
  assert.deepEqual(accessOfLink(link), ["agent-someone-else"])
  // Ravi's own Gmail: Ravi may give it, though a Member
  D.db.prepare("DELETE FROM connections_link").run()
  const own = limitedBy("gmail", RAVI.id)
  made = realBuild()
  const d2 = await plan(invoices())
  assert.equal((await build(RAVI, d2, { grant: [`collector:gmail:${own}`] })).status, 200)
  member = await firstMade(made)
  assert.equal((await appsStep(member)).state, "done")
})

test("nothing is granted without the tap's list: a Build it that sends none (the tour, the smoke journey) leaves the member asking", async () => {
  limitedBy("gmail", ASHA.id)
  const made = realBuild(), before = accessColumn()
  const d = await plan(invoices())
  assert.equal((await build(ASHA, d, {})).status, 200)
  const member = await firstMade(made)
  assert.equal((await appsStep(member)).state, "needs", "it stops at Give access, as before")
  assert.equal(C.accessFor("gmail", member), "limited")
  assert.deepEqual(accessColumn(), before, "Connections' access is untouched")
})

test("a member made on the timer's retry or a sync is never granted, even when its app was limited at Build it", async () => {
  limitedBy("gmail", ASHA.id)
  const made = realBuild(), before = accessColumn()
  const a = await A.addAgent("app", { name: `Invoices ${Math.random()}`, job: "x", face: "rosa", apps: [], config: invoices() as unknown as Record<string, unknown> }, "you")
  await as(ASHA, () => Apps.buildCrew(a)) // what retryCrew and syncCrew call: no grants, even with an Owner in context
  assert.equal((await appsStep(await firstMade(made))).state, "needs")
  assert.deepEqual(accessColumn(), before)
})

test("a stale spec and a grant failing partway: only apps the member still uses are given, and only those that went are kept", async () => {
  const gmail = limitedBy("gmail", ASHA.id), slack = limitedBy("slack", ASHA.id)
  const agent = AS.createAgent({ kind: "agent", name: "Collector", face: "closer", job: "x", apps: ["gmail"], wake: { type: "manual" }, build: [], app: "app-stale" }).id
  const m = invoices().crew![0] // uses gmail only
  await as(ASHA, () => Apps.giveOnBuild("app-stale", m, agent, [{ slug: "slack", link: slack }, { slug: "gmail", link: gmail + 999 }, { slug: "gmail", link: gmail }]))
  assert.deepEqual(accessOfLink(slack), ["agent-someone-else"], "slack is no longer in its spec: not given")
  assert.deepEqual(accessOfLink(gmail), ["agent-someone-else", agent], "the bad link failed, the good one still went")
  assert.deepEqual(Apps.grantedOf("app-stale").map(g => [g.slug, g.link]), [["gmail", gmail]])
  Apps.dropGranted("app-stale")
})

test("Stop during Build it, and a member taken off the crew, take back what Build it gave", async () => {
  const link = limitedBy("gmail", ASHA.id)
  const made = realBuild()
  const d = await plan(invoices())
  const app = ((await (await build(ASHA, d, { grant: [`collector:gmail:${link}`] })).json()) as { app: string }).app
  const member = await firstMade(made)
  await appsStep(member)
  assert.deepEqual(accessOfLink(link), ["agent-someone-else", member])
  const stop = await as(ASHA, () => http().request(`/drafts/${d}/stop`, { method: "POST" }))
  assert.equal(stop.status, 200, await stop.clone().text())
  assert.deepEqual(accessOfLink(link), ["agent-someone-else"], "Stop: its id is off the connection")
  assert.deepEqual(Apps.grantedOf(app), [])
  // a member taken off by a change (the sync deletes it): the same
  const made2 = realBuild(), d2 = await plan(invoices())
  const app2 = ((await (await build(ASHA, d2, { grant: [`collector:gmail:${link}`] })).json()) as { app: string }).app
  const m2 = await firstMade(made2)
  await appsStep(m2)
  for (let i = 0; i < 100 && !S.membersOf(app2).some(r => r.agent === m2); i++) await tick()
  assert.deepEqual(accessOfLink(link), ["agent-someone-else", m2])
  const sp = A.getAgent(app2)!.config as unknown as Spec
  await A.changeAgentAs(app2, { config: { ...sp, crew: [] } as unknown as Record<string, unknown> }, "you", "No crew")
  for (let i = 0; i < 200 && accessOfLink(link).includes(m2); i++) await tick()
  assert.deepEqual(accessOfLink(link), ["agent-someone-else"], "deleted member: its id is off the connection")
  assert.deepEqual(Apps.grantedOf(app2), [])
})

// ---- item 3: the sync repairs only from what already works; a limited one is asked for in the Review ----

const builtApp = async (sp: Spec) => {
  const a = await A.addAgent("app", { name: `Invoices ${Math.random().toString(36).slice(2, 7)}`, job: "Chase unpaid invoices.", face: "rosa", apps: [], config: sp as unknown as Record<string, unknown> }, "you")
  const m = AS.createAgent({ kind: "agent", name: "Collector", face: "closer", job: "x", apps: [], wake: { type: "manual" }, build: [], app: a.id })
  AS.setStatus(m.id, "live")
  S.setMember(a.id, "collector", { agent: m.id })
  return { app: a.id, member: m.id }
}

test("sync: a connection for all agents fills the duty, one version by chief says what it gave, and nothing is granted", async () => {
  connect("gmail")
  Apps.primeConnected(["gmail"])
  const { app } = await builtApp(noApp()), before = accessColumn()
  assert.equal(await Apps.repairEmail(app), true)
  const a = A.getAgent(app)!, duty = (a.config as unknown as Spec).crew![0].duties[0]
  assert.deepEqual(duty.apps, ["gmail"])
  const v = A.versionsOfAgent(app).find(x => /^Gave /.test(x.what))!
  assert.equal(v.by, "chief"); assert.equal(v.what, "Gave Collector Gmail for: Reminds clients of late invoices")
  assert.equal(await Apps.repairEmail(app), false, "once filled, nothing more is written")
  assert.equal(A.versionsOfAgent(app).filter(x => /^Gave /.test(x.what)).length, 1, "one version line")
  assert.deepEqual(accessColumn(), before)
})

test("sync: a connection already given to that member fills it too", async () => {
  Apps.primeConnected(["gmail"])
  const { app, member } = await builtApp(noApp())
  connect("gmail", [member])
  assert.equal(await Apps.repairEmail(app), true)
  assert.deepEqual((A.getAgent(app)!.config as unknown as Spec).crew![0].duties[0].apps, ["gmail"])
})

test("sync: a connection limited to other agents is never granted or filled; the Review asks the person to give access", async () => {
  connect("gmail", ["agent-someone-else"])
  Apps.primeConnected(["gmail"])
  const { app, member } = await builtApp(noApp()), before = accessColumn(), versions = A.versionsOfAgent(app).length
  assert.equal(await Apps.repairEmail(app), false)
  assert.deepEqual((A.getAgent(app)!.config as unknown as Spec).crew![0].duties[0].apps, [])
  assert.equal(A.versionsOfAgent(app).length, versions, "no version")
  assert.equal(C.accessFor("gmail", member), "limited")
  assert.deepEqual(accessColumn(), before, "never granted")
  const needs = await Apps.emailNeeds(A.getAgent(app)!)
  assert.deepEqual(needs, [{ member: "collector", name: "Collector", app: "Gmail" }])
  const review = await (await http().request(`/${app}/review`)).json() as { checks: { ok: boolean; text: string }[] }
  assert.ok(review.checks.some(c => !c.ok && /^Collector needs Gmail, which is connected for other agents only: give it access/.test(c.text)))
  assert.deepEqual(accessColumn(), before, "reading the Review grants nothing")
  // the pure part
  assert.ok(Rv.reviewChecks(noApp(), [], [], needs).some(c => c.member === "collector" && /needs Gmail/.test(c.text)))
})

test("the timer's pass (repairAll) fills an app built before, from a connection for all agents, at most every 10 minutes", async () => {
  connect("gmail")
  Apps.primeConnected(["gmail"])
  const { app } = await builtApp(noApp())
  D.kv.set("apps:mailrepair:at", 0)
  await Apps.default.tick!()
  assert.deepEqual((A.getAgent(app)!.config as unknown as Spec).crew![0].duties[0].apps, ["gmail"])
  const again = await builtApp(noApp())
  await Apps.default.tick!()
  assert.deepEqual((A.getAgent(again.app)!.config as unknown as Spec).crew![0].duties[0].apps, [], "not again within 10 minutes")
})

// ---- item 4: words ----

test("member instructions say which apps it uses, and for which duties", () => {
  const sp = structuredClone(R.recipeOf("invoices")!.spec) as Spec
  const text = Apps.memberInstructionsFor("Invoices", sp, sp.crew![0])
  assert.match(text, /Your apps: Gmail \(gmail\) for Reminds clients of late invoices\./)
  assert.ok(!/\u2014/.test(text), "no long dash")
})

// ---- apps-1k item 1: no automatic first Review after Build it; Review now and the weekly one stay ----

test("apps-1k: Build it makes no review call; Review now still does; the Review tab says so before the first pass", async () => {
  const schemas: string[] = []
  AI.askDeps.askAI = (async (p: { jsonSchema?: { name?: string } }) => { schemas.push(p.jsonSchema?.name ?? "?"); return JSON.stringify({ suggestions: [] }) }) as unknown as typeof AI.askDeps.askAI
  try {
    const made = realBuild()
    const d = await plan(invoices())
    const res = await build(ASHA, d, {})
    assert.equal(res.status, 200)
    const app = ((await res.json()) as { app: string }).app, member = await firstMade(made)
    await appsStep(member); await tick(200) // the crew is made; the old code reviewed right after
    assert.ok(!schemas.includes("app_review"), `no review call at Build it (calls: ${schemas.join(", ") || "none"})`)
    assert.equal(S.lastReviewAt(app), null, "never looked")
    const r = (await (await http().request(`/${app}/review`)).json()) as { lastReview: string | null }
    assert.equal(r.lastReview, null)
    assert.equal(Rv.reviewLine(r.lastReview), "No suggestions yet. Care looks once a week, or tap Review now.")
    // the person's Review now still reviews
    assert.equal((await as(ASHA, () => http().request(`/${app}/review`, { method: "POST" }))).status, 200)
    assert.deepEqual(schemas.filter(x => x === "app_review"), ["app_review"])
    assert.ok(S.lastReviewAt(app))
    assert.match(Rv.reviewLine("Fri 27 Nov"), /^Last looked Fri 27 Nov$/)
  } finally { AI.askDeps.askAI = (async () => { throw new Error("no model in tests") }) as unknown as typeof AI.askDeps.askAI }
})

test("apps-1k review: a never-reviewed app waits its first week from when it was made; a week later it is due", async () => {
  const { dueForReview } = await import("../server")
  const now = Date.parse("2026-11-27T10:00:00.000Z"), day = 86_400_000
  const fresh = { a: "new", last: null, made: new Date(now - day).toISOString() }
  const old = { a: "old", last: null, made: new Date(now - 8 * day).toISOString() }
  const seen = { a: "seen", last: new Date(now - 2 * day).toISOString(), made: new Date(now - 30 * day).toISOString() }
  assert.equal(dueForReview([fresh, seen], now), undefined, "made yesterday, never reviewed: not yet")
  assert.equal(dueForReview([fresh, old, seen], now)?.a, "old")
})
