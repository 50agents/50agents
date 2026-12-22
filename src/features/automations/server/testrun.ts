// The test run (harness batch 3): before an automation goes live, its compiled steps run once in our server, in a sandbox
// (node:vm, only the globals the flow code needs), the way viaSocket's VM runs them: what came in is a real event (or
// made-up items in the event's real shape, said so), reads and AI steps run for real, and every send or change is held
// back and shown as what it would do ("Would email raj@shop.in: …"). Nothing reaches anyone. The trace and the held
// sends are what the builder's check reads against the person's ask.
import vm from "node:vm"
import { compile, isRead, READS, TEST_AHEAD_MS, type Ids, type Plan, type Sched, type Step } from "./plan"
import { fewer } from "./trial"
import { request, type Send } from "../../agents/server/harness/net"
import { readAnswer, WEB_EACH_BUDGET_MS } from "./web"
import { ranOn } from "../testedon"

export type Held = { step: string; say: string; app: string; action: string; inputs: Record<string, unknown> }
export type TestStep = { step: string; say: string; did: "ran" | "held" | "skipped" | "failed" | "not reached"; output?: unknown; error?: string }
/** reachedEnd: every step was reached, none failed, and the last step that was not skipped by its condition ran or was
 *  held (a "when nothing was found" send skipped because mail was found is not a stop: live bench, 18 Nov). stoppedAt says
 *  where and why when it did not. */
export type TestResult = { made: boolean; trace: TestStep[]; held: Held[]; reachedEnd: boolean; filtered?: boolean; stoppedAt?: string }
export type TestDeps = {
  /** A read action on the person's real data (a few items). */
  read: (app: string, action: string, inputs: Record<string, unknown>) => Promise<unknown>
  /** One AI step: the prompt and input it would send to Run AI Model, answered as its JSON text. */
  ai: (prompt: string, query: string, shape: string) => Promise<string>
  /** What earlier tries already read, by step name (no second read of the same thing). */
  cached?: Record<string, unknown>
  tz?: string
  stepMs?: number
  /** the whole run's time in the test (default RUN_MS) */
  runMs?: number
  /** the schedule, for a window since the last run */
  schedule?: Sched | null
  /** how an api step reads the web in the test: net.ts's request by default, whose address check is made where the
   *  connection is made (a name that turns private is refused); a stand-in in tests */
  web?: Send
  /** how a tool step calls the person's own API in the test: `{ held: true }` for a write (shown, never sent); else
   *  the call's answer, made on our server (the key is added there). Without it every tool step is held. */
  tool?: (step: Extract<Step, { type: "tool" }>, values: Record<string, unknown>) => Promise<{ held: true } | { ok: boolean; status?: number; answer?: unknown; error?: string }>
}

/** How long one step may take in the test (test-honest-1208): viaSocket allows "58 seconds per run, then it is aborted"
 *  (https://viasocket.com/docs/automations.md?format=sdk, read 8 Dec; error text "Flow aborted because of the 58 seconds
 *  execution limit"). That is the whole run's code time, so no single step can take longer live; 55 s leaves 3 s for the
 *  start and the report. Was 30 s, which failed an AI step live would allow. Only the test: compile and runs are untouched. */
export const STEP_MS = 55_000
/** The whole run's time in the test (senior dev review, 8 Dec): viaSocket's 58 s is per run, so steps of 30 s and 40 s
 *  pass a per-step limit and still abort live together. Every step gets what is left of 55 s. */
export const RUN_MS = 55_000
export const RUN_WORDS = "the whole run took over 55 s; viaSocket stops a run at 58 s, so do less in one run: fewer items, a shorter AI step, or split the job"
// Only what viaSocket's code step really has (probed 30 Nov, P143): no URL, TextDecoder, TextEncoder, AbortSignal,
// AbortController, Response, Headers or structuredClone there, so none here either. A compiled step that leans on one fails
// its test instead of every live run.
export const GLOBALS = { encodeURIComponent, decodeURIComponent, URLSearchParams, setTimeout, Date, JSON, Math, Number, String, Array, Object, Intl, isNaN, parseFloat, parseInt, Promise, Error, RegExp, Boolean, Symbol, Set, Map }
const AFTER = (ms: number, step: string, words?: string) => new Promise((_, no) => setTimeout(() => no(new Error(words ?? `step "${step}" took over ${Math.round(ms / 1000)} s`)), ms).unref?.())

/** Runs the plan once on `event` and reports each step. `made`: the event is made up in the real shape (no real one yet). */
export async function testRun(plan: Plan, event: unknown, made: boolean, d: TestDeps): Promise<TestResult> {
  const held: Held[] = [], byName = new Map(plan.steps.map(s => [s.name, s] as const))
  const ids: Ids = {
    action: () => ({ actionId: "test", authId: "test" }), aiActionId: "test",
    builtin: () => ({ actionId: "test", fields: ["delay"] }), tz: d.tz,
    flow: () => "test", schedule: d.schedule,
    tool: { url: "https://test.invalid/tool", header: "test", key: "test" },
    // a window that looks ahead reads the next 7 days in the test, so it has a meeting to try on; runs never do
    look: TEST_AHEAD_MS,
  }
  const fnFor = (s: Step) => async ({ inputData }: { inputData: Record<string, unknown> }) => {
    if (s.type === "ai") return { content: await d.ai(String(inputData.prompt ?? ""), String(inputData.query ?? ""), String(inputData.response_json_structure ?? "{}")) }
    if (s.type === "action" && (isRead(s) || (!s.asks && READS.test(s.action)))) {
      if (d.cached && s.name in d.cached && !s.each) return d.cached[s.name]
      const inputs = { ...inputData }
      fewer(inputs, 5)
      return d.read(s.app, s.action, inputs)
    }
    if (s.type === "delay") return {}
    // a send or change: held back, shown as what it would do
    held.push({ step: s.name, say: s.say, app: s.type === "action" ? s.app : "viasocket", action: s.type === "action" ? s.action : s.type, inputs: inputData })
    return { held: true }
  }
  const steps = compile(plan, ids)
  const res: Record<string, unknown> = {}
  // a run step starts another automation through fetch: in the test it is held back like a send, never really called. Each
  // step gets its own fetch, so a late call from a step that ran past its time is never taken for the next step's (review, 28 Nov)
  const fetchFor = (at: string) => {
    const t0 = Date.now()
    return async (url: string, o: { body?: string; method?: string; headers?: Record<string, string> }) => {
      const s = byName.get(at)
      // an api step: the flow's call to our route, answered here with `readStep` (web.ts), the very code the route runs for a
      // live run (P143: one read path). A read changes nothing, so it reads for real, through the safe request; 20 s in all
      if (s?.type === "api") {
        // with `each` (P179) the flow sent the addresses it found in the items; the budget is the step's own, a little under its limit
        const total = s.each ? Math.min(WEB_EACH_BUDGET_MS, (d.stepMs ?? STEP_MS) - 1000) : 20_000
        const left = total - (Date.now() - t0)
        if (left <= 0) throw new Error("it took too long")
        const done = (status: number, out: Record<string, unknown>) => ({ ok: status === 200, status, text: async () => JSON.stringify(out) })
        let sent: { urls?: unknown; total?: unknown } = {}
        try { sent = JSON.parse(o?.body ?? "{}") } catch { /* an each step reads nothing without it */ }
        try { return done(200, { ok: true, answer: await readAnswer(s, sent, d.web ?? request, left) }) }
        catch (err) { return done(502, { ok: false, error: String((err as Error)?.message ?? err).slice(0, 300) }) }
      }
      // a tool step: the flow's call to our route, answered here. A write is held (shown as what it would send); a GET is made
      // for real through the tool, whose key is added there and never shown
      if (s?.type === "tool") {
        let body: { values?: Record<string, unknown> } = {}
        try { body = JSON.parse(o?.body ?? "{}") } catch { /* shown as nothing */ }
        const values = body.values && typeof body.values === "object" ? body.values : {}
        const done = (status: number, out: Record<string, unknown>) => ({ ok: status === 200, status, text: async () => JSON.stringify(out) })
        const r: Awaited<ReturnType<NonNullable<TestDeps["tool"]>>> = d.tool ? await d.tool(s, values).catch((err: Error) => ({ ok: false, error: String(err.message).slice(0, 300) })) : { held: true }
        if ("held" in r) { held.push({ step: at, say: s.say, app: `tool:${s.tool}`, action: "call", inputs: values }); return done(200, { ok: true, status: 200, answer: { held: true } }) }
        return r.ok ? done(200, { ok: true, status: r.status ?? 200, answer: r.answer }) : done(502, { ok: false, status: r.status, error: String(r.error ?? "it did not answer").slice(0, 300) })
      }
      if (s?.type !== "run") throw new Error("only an api or run step may call an address")
      let inputs: Record<string, unknown> = {}
      try { inputs = JSON.parse(o?.body ?? "{}") } catch { /* shown as nothing */ }
      held.push({ step: at, say: s?.say ?? at, app: "viasocket", action: "run", inputs })
      return { ok: true, status: 200, text: async () => JSON.stringify({ held: true }) }
    }
  }
  const ctx = vm.createContext({ ...GLOBALS })
  const runStart = Date.now()
  for (const c of steps) {
    const fns = c.service_action_functions.map(f => f.name)
    const plain = byName.get(c.stepname)
    const fn = vm.runInContext(`(async function (context, fetch${fns.map(f => `, ${f}`).join("")}) {\n${c.code}\n})`, ctx) as (...a: unknown[]) => Promise<unknown>
    const stepMs = d.stepMs ?? STEP_MS, left = (d.runMs ?? RUN_MS) - (Date.now() - runStart)
    try {
      if (left <= 0) throw new Error(RUN_WORDS)
      res[c.stepname] = await Promise.race([fn({ req: { body: event }, res }, fetchFor(c.stepname), ...fns.map(() => (plain ? fnFor(plain) : async () => ({})))), left < stepMs ? AFTER(left, c.stepname, RUN_WORDS) : AFTER(stepMs, c.stepname)])
    } catch (err) { res[c.stepname] = { error: String((err as Error).message ?? err).slice(0, 300) } }
  }
  const asked = (r: Record<string, unknown>) => !!r.ask || (Array.isArray(r.asks) && r.asks.length > 0)
  const trace: TestStep[] = plan.steps.map(s => {
    const r = res[s.name] as Record<string, unknown> | undefined
    if (!r) return { step: s.name, say: s.say, did: "not reached" }
    if (r.error !== undefined) return { step: s.name, say: s.say, did: "failed", error: String(r.error) }
    if (r.skipped) return { step: s.name, say: s.say, did: "skipped", output: r.skipped }
    if (r.held || asked(r) || held.some(h => h.step === s.name)) return { step: s.name, say: s.say, did: "held", output: r.ask ?? r.asks ?? held.filter(h => h.step === s.name).map(h => h.inputs) }
    return { step: s.name, say: s.say, did: "ran", output: r }
  })
  // asks first (a send to others): the flow returns what it would send; show it as held too
  for (const s of plan.steps) {
    const r = res[s.name] as Record<string, unknown> | undefined
    if ((s.type !== "action" && s.type !== "tool") || !r) continue
    for (const a of (r.ask ? [r.ask] : Array.isArray(r.asks) ? r.asks : []) as { inputs: Record<string, unknown> }[]) held.push({ step: s.name, say: `${s.say} (asks you first)`, app: s.type === "action" ? s.app : `tool:${s.tool}`, action: s.type === "action" ? s.action : "call", inputs: a.inputs })
  }
  const filtered = Object.values(res).some(r => (r as { stop?: boolean } | undefined)?.stop === true)
  const last = plan.steps.at(-1)
  const done = trace.filter(x => x.did !== "skipped"), bad = trace.find(x => x.did === "failed" || x.did === "not reached")
  const reachedEnd = !filtered && !!last && !bad && done.length > 0 && ["ran", "held"].includes(done.at(-1)!.did)
  const stoppedAt = reachedEnd ? undefined : bad ? `"${bad.say}" ${bad.did}${bad.error ? `: ${bad.error}` : ""}` : filtered ? "a filter stopped the run" : "no step that sends or changes anything ran"
  return { made, trace, held, reachedEnd, filtered, stoppedAt }
}

/** The test in a few plain lines, for the builder's check and for the card. */
export function testWords(t: TestResult, startApp?: string, schedule = false): string[] {
  const would = t.held.map(h => {
    const to = h.inputs.to ?? h.inputs.email ?? h.inputs.channel ?? h.inputs.spreadsheet_id
    const what = h.inputs.subject ?? h.inputs.text ?? h.inputs.message ?? h.inputs.row ?? h.inputs.values
    return `Would ${h.say.replace(/^\w/, x => x.toLowerCase())}${to ? ` (${String(to).slice(0, 60)})` : ""}${what ? `: "${String(typeof what === "string" ? what : JSON.stringify(what)).slice(0, 80)}"` : ""}`
  })
  const stopped = t.trace.find(s => s.did === "failed")
  return [
    `Tested ${t.made ? "on made-up items in your app's real format (no real one yet)" : ranOn(startApp, schedule)}${t.reachedEnd ? "" : t.filtered ? ": it is not one for this, so it would do nothing" : ": it stopped before the end"}`,
    ...(stopped ? [`"${stopped.say}" did not work: ${stopped.error}`] : []),
    ...would,
  ]
}
