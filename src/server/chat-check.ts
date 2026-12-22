// One Captain chat's state in one workspace, for the operator (28 Nov: Testing 16 got "No answer came back" on every
// message, with no usage, and the hosted log can't be read). Read only, operator only: times, ids, roles, lengths, counts
// and flags, never a word anyone wrote. It answers which side lost the answer:
// - `ours`: what our server kept (the person's words are kept only after viaSocket took the send);
// - `viasocket`: the thread's history shape (did viaSocket get the messages, and did it answer them);
// - `pass` and `socket`: the workspace's live pass and its socket now;
// - `prompt`: the sizes of the call /send would make now (viaSocket refuses a prompt over 50,000);
// - `traces`: this chat's answer records since the server started (in memory, gone on a deploy).
import path from "node:path"
import { pathToFileURL } from "node:url"
import { Hono } from "hono"
import { db } from "./db"
import { getWorkspace, inWorkspace, operator } from "./workspace"
import { workspace } from "./viasocket"
import { liveState } from "./ai"

const CHAT = /^chief-[a-z0-9]{6,40}$/
const rows = (sql: string, ...args: string[]) => { try { return db.prepare(sql).all(...args) as Record<string, unknown>[] } catch (e) { return [{ error: (e as Error).message.slice(0, 120) }] } }
const failure = (e: unknown) => ({ error: String((e as Error)?.message ?? e).slice(0, 200), status: (e as { status?: number })?.status ?? null })
const load = async <T,>(rel: string) => { try { return (await import(pathToFileURL(path.join(import.meta.dirname, rel)).href)) as T } catch { return null } }

/** GET /api/admin/chat-check/:workspace/:chat */
export const chatCheck = new Hono().get("/chat-check/:workspace/:chat", async c => {
  if (!operator()) return c.json({ error: "Only whoever runs 50agents can see this." }, 403)
  const w = getWorkspace(c.req.param("workspace")), chat = c.req.param("chat")
  if (!w || !CHAT.test(chat)) return c.json({ error: "No such workspace or chat." }, 404)
  return c.json(await inWorkspace(w, undefined, async () => {
    const ours = {
      thread: rows("SELECT person IS NOT NULL AS hasPerson, at FROM chief_thread WHERE thread_id = ?", chat),
      said: rows("SELECT at, substr(run_id, 1, 9) AS run, length(text) AS chars FROM chief_said WHERE thread_id = ? ORDER BY at DESC LIMIT 12", chat),
      replies: rows("SELECT at, message_id AS messageId, length(content) AS chars FROM chief_message WHERE thread_id = ? ORDER BY at DESC LIMIT 12", chat),
      notes: rows("SELECT at, kind FROM chief_note WHERE thread_id = ? ORDER BY at DESC LIMIT 12", chat),
      stopped: rows("SELECT at, message_id AS messageId, told FROM chief_stopped WHERE thread_id = ? ORDER BY at DESC LIMIT 12", chat),
      ledger: rows("SELECT at, length(asks) AS chars, json_array_length(asks) AS asks FROM chief_ledger WHERE thread_id = ?", chat),
      hidden: rows("SELECT at FROM chief_hidden WHERE thread_id = ?", chat),
    }
    let viasocket: unknown
    try {
      const h = await workspace().ai.history(chat)
      viasocket = { page: h.page, hasMore: h.hasMore, count: h.messages.length,
        last: h.messages.slice(-16).map(m => ({ role: m.role, messageId: m.messageId, at: m.createdAt, chars: String(m.content ?? "").length, files: m.attachments?.length ?? 0 })) }
    } catch (e) { viasocket = failure(e) }
    let pass: unknown
    try { const t = await workspace().ai.rtlayerToken(); pass = { ok: !!t.token, prefixChars: t.channelPrefix.length, expiresIn: t.expiresIn } } catch (e) { pass = failure(e) }
    const socket = await liveState(w.vsUser).catch(failure)
    const chief = await load<{ chiefCall?: (id: string, m: string, web: boolean) => Promise<{ sizes?: { total?: number; tools?: number } & Record<string, unknown> }> }>("../features/chief/server.ts")
    let prompt: unknown = null
    try { const s = (await chief?.chiefCall?.(chat, "", true))?.sizes; prompt = s ? { total: s.total, tools: s.tools, ledger: s.ledger, state: s.state, said: s.said, modules: s.modules } : null } catch (e) { prompt = failure(e) }
    const trace = await load<{ tracesOf?: (chats: Set<string>, limit?: number) => Record<string, unknown>[] }>("../features/chief/server/trace.ts")
    const traces = (trace?.tracesOf?.(new Set([chat]), 20) ?? []).map(({ sizes: _s, ...t }) => t)
    return { workspace: w.id, chat, now: new Date().toISOString(), upS: Math.round(process.uptime()), ours, viasocket, pass, socket, prompt, traces }
  }))
})
