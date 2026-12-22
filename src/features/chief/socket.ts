// The live channel Captain answers on, relayed by our server (P78, 22 Nov): `GET /api/chief/threads/:id/live` streams
// the chat's viaSocket events, only for a chat this person may open. The browser never holds viaSocket's socket pass,
// which would open every chat of the workspace. The screen also polls history while Captain works, so an answer still
// lands if the stream drops.

export type ChiefEvent = { error?: string; status?: string; response?: { function_call?: boolean; Name?: string[]; result?: unknown[]; message?: string; data?: { content?: string; message_id?: string; display_name?: string; model?: string } } }

/** Listen to one thread. Resolves once the server is subscribed, so a send after it never misses the answer. */
export function listen(threadId: string, cb: (e: ChiefEvent) => void): Promise<() => void> {
  return new Promise((resolve, reject) => {
    const es = new EventSource(`/api/chief/threads/${encodeURIComponent(threadId)}/live`)
    let ready = false
    es.addEventListener("event", m => { try { cb(JSON.parse((m as MessageEvent<string>).data)) } catch { /* not JSON: not ours */ } })
    es.addEventListener("ready", () => { if (!ready) { ready = true; resolve(() => es.close()) } })
    // before ready: refused or unreachable, so give up (the screen falls back to history); after: EventSource reconnects by itself
    es.onerror = () => { if (!ready) { es.close(); reject(new Error("The live answer could not be opened.")) } }
  })
}
