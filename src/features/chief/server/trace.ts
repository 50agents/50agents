// One record per Captain answer (Captain plan step 1, the measuring stick): how many model rounds it took (each round
// of tool calls is one), the tokens in, out and read from the cache, the cost, the seconds, and how it ended. Logged as
// one line and kept in memory (the latest 500) for GET /api/chief/trace; nothing is stored in the database.
import type { LiveEvent } from "@/server/ai"
import type { PromptSizes } from "./sizes"

export type Ended = "answered" | "failed" | "blank" | "stopped" | "silent"
export type Trace = {
  threadId: string; runId: string | null; messageId: string | null; model: string | null
  rounds: number; tokensIn: number; tokensOut: number; cached: number | null; cost: number
  seconds: number; ended: Ended; finish: string | null; why: string | null; at: string
  /** Cost step A: the size of each part of the call, in characters (no text). Absent when not measured. */
  sizes?: PromptSizes
}

const kept: Trace[] = []
const KEEP = 500

/** Keeps one record and logs it. */
export function keepTrace(t: Trace) {
  kept.push(t); while (kept.length > KEEP) kept.shift()
  console.log(`[chief] trace ${JSON.stringify({ ...t, threadId: t.threadId.slice(0, 18) })}`)
}

/** viaSocket's reason when this chat's last answer did not end with an answer (cut off, failed, silent), for Captain's next call. */
export function lastCut(threadId: string): string | null {
  for (let i = kept.length - 1; i >= 0; i--) {
    const t = kept[i]
    if (t.threadId !== threadId) continue
    if (t.ended === "answered" || t.ended === "stopped") return null
    return t.why ?? (t.ended === "silent" ? "no answer came for 10 minutes" : t.ended === "blank" ? "the answer came back empty" : "it failed with no reason given")
  }
  return null
}

/** The records of these chats, newest first. */
export const tracesOf = (chats: Set<string>, limit = 100) => kept.filter(t => chats.has(t.threadId)).slice(-limit).reverse()

/** Builds a record while an answer streams: `see` takes each live event of this answer, `end` closes it. */
export function tracer(threadId: string, runId: string | null, now: () => number = Date.now, sizes?: PromptSizes) {
  const start = now()
  let rounds = 0, done = false
  const t: Omit<Trace, "seconds" | "ended" | "at"> = { threadId, runId, messageId: null, model: null, rounds: 0, tokensIn: 0, tokensOut: 0, cached: null, cost: 0, finish: null, why: null, ...(sizes ? { sizes } : {}) }
  return {
    id: (messageId: string) => { t.messageId = messageId },
    see: (e: LiveEvent) => {
      if (e.response?.function_call) rounds++
      if (e.error) t.why = (typeof e.error === "string" ? e.error : JSON.stringify(e.error)).slice(0, 300) // e.g. viaSocket's "maximum iteration limit reached"
      const data = e.response?.data as (Record<string, unknown> & { model?: string }) | undefined
      if (data?.model) t.model = data.model
      const f = (data?.finish_reason ?? (e.response as Record<string, unknown> | undefined)?.finish_reason) as string | undefined
      if (f) t.finish = String(f)
      const u = e.response?.usage as Record<string, unknown> | undefined
      if (u) {
        t.tokensIn = Number(u.input_tokens ?? u.prompt_tokens ?? 0); t.tokensOut = Number(u.output_tokens ?? u.completion_tokens ?? 0)
        const c = u.cached_tokens ?? u.cache_read_input_tokens
        t.cached = c === undefined ? null : Number(c)
        t.cost = Number(u.cost ?? 0)
      }
    },
    end: (ended: Ended) => {
      if (done) return
      done = true
      keepTrace({ ...t, rounds, seconds: Math.round((now() - start) / 100) / 10, ended, at: new Date(start).toISOString() })
    },
  }
}
