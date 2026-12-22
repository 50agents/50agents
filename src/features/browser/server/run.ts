// One browser agent at work. Each agent has one browser of its own (viaSocket keeps one per thread, with its cookies,
// so a site the person signed it in to stays signed in; tested 11 to 12 Nov: a cookie was still there 19 hours later).
// A run is sent with delivery "rtlayer" (the browser only answers that way) and followed on the live channel from our
// server, for the pages it opens and its live view; the thread's history is the fallback if the channel goes quiet.
import { workspace } from "@/server/viasocket"
import { kv } from "@/server/db"
import { askAI, liveChannel, type AiDeps } from "@/server/ai"
import type { Requester } from "@/server/feature"
import type { AiTool } from "viasocket-apps"
import { expiresAt, stepsOf, uniquePages, type Event } from "./parse"
import type { Page } from "./store"


export const SERVICE = "openai"
/** Chief's model. gpt-6-luna was tried on the same three pricing pages (12 Nov): it wandered to a search, hit a CAPTCHA and read nothing, with twice the tokens. */
export const MODEL = "gpt-6.1-terra"
/** A run that has not answered by then is called failed (the prompt asks it to stop at 8 minutes). */
const LIMIT = 10 * 60_000

/** Its browser's thread. viaSocket keeps one browser per thread, with its cookies, so "Sign out of every site" moves the
 *  agent to a new thread: a fresh browser with no sign-ins (`browserGen`, kept per agent). */
export const threadOf = (agent: string) => { const g = browserGen(agent); return g ? `browser-${agent}-g${g}` : `browser-${agent}` }
export const browserGen = (agent: string) => kv.get<number>(`browser:gen:${agent}`, 0)
export const freshBrowser = (agent: string) => { kv.set(`browser:gen:${agent}`, browserGen(agent) + 1); lastLink.delete(agent) }

/** What the screen shows while it works. Kept in memory: a restart ends the run anyway. */
export type Live = { run: number | null; open: boolean; since: string; step: string; pages: Page[]; live: string | null; liveUntil: number | null; person: boolean }
const now = new Map<string, Live>()
/** The last live link each agent's browser gave, while it still works (for Open its browser after a run). */
const lastLink = new Map<string, { url: string; until: number }>()

/** The person working in its browser on a site that wanted them (after Do it now): the page, the live link. */
export type Helping = { need: string; site: string; url: string; why: "check" | "sign_in"; link: string | null; until: number | null; since: string }
export const helping = new Map<string, Helping>()

export const liveOf = (agent: string) => now.get(agent) ?? null
export const busy = (agent: string) => now.has(agent)
export function linkOf(agent: string) {
  const l = lastLink.get(agent)
  return l && l.until > Date.now() + 60_000 ? l : null
}

// The workspace's live channel is the server's one per-workspace client (`liveChannel`, src/server/ai.ts, P124): the
// package's own client was cached per viaSocket org, so every workspace shared one socket and one pass.

const STEP: Record<string, string> = { Gtwy_Browser: "Using its browser", Gtwy_Web_Search: "Searching the web" }

export type Browsed = { text: string; pages: Page[] }

/** The submit gate stopped this run (A5): a page read as a sent form in a run with no approved submit. */
export class Tripped extends Error { constructor(readonly page: Page, readonly pages: Page[]) { super("tripped") } }

/**
 * Sends one message to the agent's browser thread and follows it until the answer. The answer and its cost go through
 * the shared askAI (credits, D198); its events also come here, for the pages it opens and its live view. `stopAtLink`
 * resolves as soon as the browser gives a live link (the person's turn), while the answer still lands and is charged.
 * Throws with a plain reason; the caller turns it into a result.
 */
export async function browse(agent: string, o: { message: string; prompt: string | Promise<string>; run: number | null; by: Requester; what: string; stopAtLink?: boolean; tools?: AiTool[]; guard?: (p: Page) => boolean }): Promise<Browsed> {
  if (now.has(agent)) throw new Error("It is already working; this waits until it is done.")
  const thread = threadOf(agent), state: Live = { run: o.run, open: !!o.stopAtLink, since: new Date().toISOString(), step: o.stopAtLink ? "Opening its browser" : "Reading its notes", pages: [], live: null, liveUntil: null, person: false }
  now.set(agent, state)
  let detached = false, tripped: Page | null = null
  try {
    const prompt = await o.prompt // its notes from Memory can take a while; its state shows meanwhile
    state.step = "Starting its browser"
    let linked!: () => void
    const gotLink = new Promise<void>(r => { linked = r })
    const onEvent = (e: Event) => {
      if (!e.response?.function_call) return
      if (!e.response.result && e.response.Name?.length && !state.pages.length) state.step = STEP[e.response.Name[0]] ?? "Working"
      for (const s of stepsOf(e)) {
        if (s.page && !tripped && o.guard?.(s.page)) tripped = s.page // the gate (A5): viaSocket has no cancel (VIASOCKET-PENDING: a hook before a built-in browser step, or a cancel for a running AI call), so its run goes on there; its answer still lands and is charged, then the run is the gate's
        if (s.page) { state.pages.push(s.page); state.step = `Reading ${new URL(s.page.url).hostname.replace(/^www\./, "")}${new URL(s.page.url).pathname.replace(/\/$/, "")}` }
        if (s.live) {
          // each step hands out a new link to the same browser; keep one per run so the view does not reload each step
          const until = expiresAt(s.live) ?? Date.now() + 14 * 60_000
          if (!state.live || (state.liveUntil ?? 0) < Date.now() + 2 * 60_000) { state.live = s.live; state.liveUntil = until }
          lastLink.set(agent, { url: s.live, until })
          linked()
        }
        if (s.person) { state.person = true; state.step = "A site asks it to prove it is a person" }
      }
    }
    const deps: AiDeps = {
      send: p => workspace().ai.send(p) as never,
      history: id => workspace().ai.history(id) as never,
      async listen(threadId, cb) {
        const { client, prefix } = await liveChannel() // open once it returns
        const sub = client.on(prefix + threadId, (raw: unknown) => {
          let e: Event
          try { e = typeof raw === "string" ? JSON.parse(raw) : raw as Event } catch { return }
          try { onEvent(e) } catch { /* a page we could not read is not the run's failure */ }
          cb(e as never)
        })
        await client.ready() // open, so the join has gone out (rtlayer sends no ack); 5 s at most, then history
        return () => sub.remove()
      },
    }
    const answer = askAI({ threadId: thread, message: o.message, prompt, service: SERVICE, model: MODEL, ...(o.tools?.length ? { tools: o.tools } : {}) }, { by: o.by, what: o.what, limit: LIMIT, retry: false, done: t => /^\s*\**recap:?/im.test(t) }, deps) // no retry on a fresh thread: it would be a fresh browser without its sign-ins and passes
    if (o.stopAtLink) {
      detached = true // it stays busy until its answer lands, so nothing else uses its browser meanwhile
      answer.catch(() => "").finally(() => now.delete(agent))
      await Promise.race([gotLink, answer])
      return { text: "", pages: uniquePages(state.pages) }
    }
    let text: string
    try { text = await answer } catch (err) { if (tripped) throw new Tripped(tripped, uniquePages(state.pages)); throw err }
    if (tripped) throw new Tripped(tripped, uniquePages(state.pages))
    return { text, pages: uniquePages(state.pages) }
  } finally {
    if (!detached) now.delete(agent)
  }
}
