// Care: one agent, three crew members standing together, that keeps every agent live and running. Watch looks at
// every agent, connection and run each tick; Mend fixes what it may and asks the person in Needs you only for what only
// they can do; Grow suggests one change at a time. Its screen is /care; it lends Chief care_status. See CLAUDE.md here.
import { Hono } from "hono"
import type { Feature } from "@/server/feature"
import { tool } from "@/server/tools"
import { ON_EMBARKO } from "@/server/env"
import { CARE } from "./crew"
import { chat, report, takeFix } from "./server/chat"
import { chatRun, isStopped } from "@/server/runs"
import { chiefNote, deps } from "./server/deps"
import { careNote, nextOf, overview } from "./server/overview"
import * as S from "./server/store"
import { answer, stopFixing, watch } from "./server/watch"
import { answerGrow, grow } from "./server/grow"
import { answerFix, fixOnRequest, laterLine, lookAt } from "./server/fix"

/** An AI agent, automation or app by its id or name (any case), crew members too. */
async function findThing(v: unknown) {
  const s = String(v ?? "").trim().toLowerCase(), all = (await deps()).agents?.allAgents?.() ?? []
  return all.find(a => a.id === s) ?? all.find(a => a.name.toLowerCase() === s) ?? all.find(a => a.name.toLowerCase().includes(s) && s.length > 2)
}
const names = async () => ((await deps()).agents?.allAgents?.() ?? []).map(a => `${a.name} (${a.id})`).join(", ") || "none yet"
/** Care's changes since a time, newest first (Captain step 6: "what changed?" across chats). Read only; exported on purpose.
 *  `undone` is only Care's own Undo: for a version or grow change, read the version's own undone from Agents. */
export const careChangesSince = (iso: string, limit = 20) =>
  S.changes(100).filter(c => +new Date(c.at) >= +new Date(iso)).slice(0, limit).map(c => ({ agent: c.agent, kind: c.kind, what: c.what, why: c.why, ok: c.ok, undone: c.undone, version: c.version, at: c.at }))
/** How long a tool waits for a fix before answering with where the result will show (viaSocket's tool calls are short). */
let TOOL_WAIT = 50_000
/** Tests only: how long fix_it waits before answering "under way". */
export const toolWaitForTest = (ms: number) => { TOOL_WAIT = ms }

const api = new Hono()
  .get("/", async c => c.json(await overview()))
  // For an agent's own page (Agents' Overview): one quiet line about Care's work on it, or null.
  .get("/agents/:id", c => c.json(careNote(c.req.param("id"))))
  // One issue as its panel shows it (P5): what went wrong in the run's own words, every step with its time, what comes next.
  .get("/issues/:id", async c => {
    const i = S.getIssue(Number(c.req.param("id")))
    if (!i) return c.json({ error: "no such issue" }, 404)
    const A = (await deps()).agents, a = i.agent ? A?.getAgent?.(i.agent) : undefined
    const run = i.runId && a ? A?.runsOfAgent?.(a.id, 50).find(r => r.id === i.runId) : undefined
    const steps = S.stepsOf(i.id)
    // a change of this issue's that the person undid (here or on the agent's page) is said plainly
    const versions = a ? A?.versionsOfAgent?.(a.id) ?? [] : []
    const undone = S.changesOf(i.id).some(x => (x.kind === "version" || x.kind === "grow") && x.ok && (x.undone || !!versions.find(v => v.n === x.version)?.undone))
    return c.json({
      id: i.id, kind: i.kind, title: i.title, state: i.state, needId: i.needId, agent: a ? { id: a.id, name: a.name } : null,
      wrong: run?.reason ?? run?.recap ?? i.detail ?? "It stopped without saying why.", wrongAt: run ? run.endedAt ?? run.startedAt : i.createdAt,
      steps: steps.map(x => ({ at: x.at, kind: x.kind, text: x.text })), next: nextOf(i, steps, undone), startedAt: steps[0]?.at ?? i.createdAt,
      canStop: (i.state === "fixing" || i.state === "open") && !i.stop,
      // issues from before steps were kept (before P5's fix) have none: the panel says so instead of looking empty
      noSteps: !steps.length && (i.state === "fixed" || i.state === "gone" || i.state === "asks"),
    })
  })
  .post("/issues/:id/stop", async c => (await stopFixing(Number(c.req.param("id")))) ? c.json({ ok: true }) : c.json({ error: "Care is not fixing this now." }, 409))
  // Check now (the screen's button, and the end-to-end check): one watch pass; Mend's fixes go on in the background.
  .post("/watch", async c => { await watch(); return c.json(await overview()) })
  // Grow now (the end-to-end check and testing): one pass, the same as the timer's (one a day across the workspace).
  .post("/grow", async c => c.json({ suggestion: await grow() }))
  // Local runs only (never on the hosted app, so a test never leaves a suggestion on the team's Home, D196): a fixed stand-in idea
  // for one agent, skipping the limits and the AI, so a journey can check the Needs you item and its answer; /drop removes it after.
  .post("/grow/test", async c => {
    if (ON_EMBARKO) return c.json({ hosted: true })
    const b = await c.req.json<{ agent?: string }>().catch(() => ({} as { agent?: string }))
    if (!b.agent) return c.json({ error: "Give an agent." }, 400)
    const id = await grow(async () => ({ suggest: true, title: "Care test: add a sign-off? (test, safe to ignore)", why: "A test of Grow.", what: "Care test sign-off", instructions: "unused: a test answers No thanks" }), b.agent)
    return id ? c.json({ suggestion: id, need: S.getSuggestion(id)!.needId }) : c.json({ error: "No suggestion was made (Grow is off, or the agent is unknown)." }, 409)
  })
  .post("/grow/test/:id/drop", c => {
    if (ON_EMBARKO) return c.json({ hosted: true })
    const s = S.getSuggestion(Number(c.req.param("id")))
    if (!s || !s.title.startsWith("Care test:")) return c.json({ error: "Only a test suggestion can be dropped." }, 400)
    S.dropSuggestion(s.id)
    return c.json({ ok: true })
  })
  // Undo a change Care made to an agent: Agents' own Undo of that version (only the latest version can be undone).
  .post("/changes/:id/undo", async c => {
    const ch = S.getChange(Number(c.req.param("id"))), A = (await deps()).agents
    if (!ch || (ch.kind !== "version" && ch.kind !== "grow") || !ch.agent || !ch.version) return c.json({ error: "This change cannot be undone." }, 400)
    if (ch.undone) return c.json({ error: "It is already undone." }, 409)
    if (!A?.undoAgent) return c.json({ error: "Undo is not in this copy of the app yet." }, 501)
    const r = await A.undoAgent(ch.agent, ch.version)
    if (typeof r === "string") return c.json({ error: `${r} Undo it on the agent's page.` }, 409)
    S.markUndone(ch.id)
    const name = A.getAgent?.(ch.agent)?.name ?? "the agent"
    ;(await deps()).activity?.receipt({ agent: "You", what: `Undid ${CARE}'s change to ${name}` })
    return c.json({ ok: true, version: r })
  })
  .get("/chat", c => c.json({ messages: S.messages() }))
  // Fix it under a reply that offered one (audit proposal 4): starts the one fix path once; the result is said in the chat
  .post("/chat/:id/fix", async c => {
    const r = await takeFix(Number(c.req.param("id")))
    return c.json(r, r.ok ? 200 : 409)
  })
  .post("/chat", async c => {
    const b = await c.req.json<{ message?: string; runId?: unknown }>().catch(() => ({} as { message?: string; runId?: unknown }))
    const m = String(b.message ?? "").trim().slice(0, 2000)
    if (!m) return c.json({ error: "Write a message." }, 400)
    try { return c.json(await chat(m, chatRun(b.runId))) } catch (err) {
      if (isStopped(err)) return c.json({ stopped: true }) // Stop: its message left the chat
      console.error("[care] chat", err)
      const reply = "I could not answer just now. Try again in a moment."
      S.addMessage("care", reply)
      return c.json({ reply }, 502)
    }
  })

const hooks = new Hono()
  // look_at: everything Captain may see of one thing: how it works, its versions, its last runs and every app call in them.
  .post("/look_at", async c => {
    const b = await c.req.json<{ name?: string; runs?: unknown }>().catch(() => ({} as { name?: string; runs?: unknown }))
    const a = await findThing(b.name)
    if (!a) return c.json({ ok: false, error: `Nothing called "${b.name ?? ""}". There are: ${await names()}.` })
    return c.json({ ok: true, id: a.id, page: `/agents/${a.id}`, look: await lookAt(a.id, Math.min(10, Math.max(1, Number(b.runs) || 5))),
      next: "Find the cause from the runs and their app calls. A search that found nothing is only wrong when its app call asked the wrong way. To fix how it works, call fix_it with what is wrong and the cause you found." })
  })
  // fix_it: Care's fix path on the person's ask: one change as a version, tested with a run, kept or put back.
  .post("/fix_it", async c => {
    const b = await c.req.json<{ name?: string; problem?: string }>().catch(() => ({} as { name?: string; problem?: string }))
    const a = await findThing(b.name), problem = String(b.problem ?? "").trim().slice(0, 1000)
    if (!a) return c.json({ ok: false, error: `Nothing called "${b.name ?? ""}". There are: ${await names()}.` })
    if (!problem) return c.json({ ok: false, error: "Say what is wrong in problem, with the cause you found." })
    // the Captain chat that asked: from the call's header only, never the model (P78)
    const head = c.req.header("x-50agents-chat") ?? "", asking = head.startsWith("chief-") ? head : null
    const run = fixOnRequest(a.id, problem, { by: "chief" })
    const out = await Promise.race([run, new Promise<null>(r => setTimeout(() => r(null), TOOL_WAIT))])
    if (!out) {
      // proposal 5: the result comes back to that chat as one later line once the test ends (Captain's noteInChat)
      if (asking) void run.then(async o => { const n = (await chiefNote())?.noteInChat; if (!n) return; const l = laterLine(a.name, o); n(asking, l.text, { link: l.link }) }).catch(err => console.error("[care] later line", err))
      return c.json({ ok: true, done: false, page: "/care", next: `The fix is being tested with a run of ${a.name}, which takes a few minutes. Tell the person it is under way, that ${asking ? "the result will show in this chat when it is done, and " : "the result shows "}on Care (/care) with Undo; offer an open widget for /care.` })
    }
    const noteWords = out.note ? ` Then tell them word for word what it says about test entries: "${out.note}" (any deletion asks them first).` : ""
    return c.json({ ok: out.ok, done: true, changed: out.changed, tested: out.tested ?? null, cause: out.cause, what: out.what, say: out.say, note: out.note ?? null, page: out.link,
      next: (out.changed ? (out.tested === false ? "Tell the person the cause and what you changed in two short lines, why it is not proven yet as say puts it, and that they can undo it; offer an open widget for the page." : "Tell the person the cause and what you changed in two short lines, that it was tested, and that they can undo it; offer an open widget for the page.") : "Tell the person what you found in plain words; nothing was changed.") + noteWords })
  })
  // care_status: what is wrong and why, for Chief ("why did my mail summary stop?").
  .post("/care_status", async c => {
    const r = await report()
    return c.json({ ok: true, now: r.line, report: r.text, where: "/care", next: "Answer from this report in plain words. For a fix that waits on the person, point to Needs you; to see everything, offer an open widget for /care." })
  })

export default {
  migrations: S.MIGRATIONS,
  api,
  hooks,
  tick: async () => { await watch(); await grow().catch(err => console.error("[care] grow", err)) },
  tools: () => [
    tool("care", "care_status", `What ${CARE} knows now: every agent's health, connections whose sign-in expired, open issues, recent failed runs and why, and what ${CARE} fixed. ${CARE}'s screen (/care) shows the same with Undo on every change and a chat with ${CARE}; when its fix did not work it asks in Needs you (Try again or Pause it). Use it when the person asks whether everything is running.`),
    tool("care", "look_at", "Everything about one AI agent, browser agent, automation or app: how it works (instructions, steps, an app's crew duties), its versions, and its last runs with every app call they made (what it asked, what came back). Use it when the person asks why one did not work or did the wrong thing.", {
      name: { type: "string", description: "Its name or id, as the workspace lists it" }, runs: { type: "string", description: "How many recent runs to read, 1 to 10 (default 5)" },
    }, ["name"]),
    tool("care", "fix_it", "Fixes how one AI agent, automation or app works, when the person asks: one change saved as a version they can undo, tested before it is kept (an automation's new steps go through its test with every send held, then one run, on viaSocket's sample when no real one has come in), and taken back if the test fails. Call look_at first and pass the cause you found. Never call it for a search that only found nothing.", {
      name: { type: "string", description: "Its name or id" }, problem: { type: "string", description: "What is wrong, in the person's words, and the cause you found in its runs" },
    }, ["name", "problem"]),
  ],
  prompt: async () => {
    const o = await overview()
    return `${CARE} (/care, side panel) keeps every agent running: it checks agents, connections and runs every 5 minutes, fixes what breaks as a version the person can undo, asks in Needs you when only the person can help, and suggests one change at a time.
When the person asks, in any chat, why something did not work or did the wrong thing: call look_at, give the cause in one or two lines, then call fix_it without asking first (it is tested and can be undone). A search that found nothing can be right: fix it only when its app call asked the wrong way.`
  },
  // changes between messages: Captain's "This message" (Feature.live)
  live: async () => `Right now: ${(await overview()).line} (care_status has the rest).`,
  // "dismissed": the person closed it with no answer. Nothing is done and no receipt is written (Needs you writes it).
  onNeed: async a => {
    if (a.choice === "dismissed") return
    const p = a.payload as { issue?: unknown; grow?: unknown; fix?: { agent?: unknown; problem?: unknown } } | null
    if (p?.grow !== undefined) return answerGrow(Number(p.grow), a.choice)
    if (p?.fix) return answerFix(p.fix, a.choice) // an AI agent's "fix it?" card
    const issue = Number(p?.issue)
    if (Number.isFinite(issue)) await answer(issue, a.choice)
  },
} satisfies Feature
