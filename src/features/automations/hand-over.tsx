// An ask handed over by Captain's transfer card ("Ask <name>", X7, D362) arrives on this automation's page: it is taken once and sent
// into its own chat as the person's message, led by a quiet "From Captain" line (the chat draws it from the text, `splitFromAny`).
// Taking removes it, so a reload or Back never sends it again, and an ask older than two minutes is dropped, not sent (`take`).
import { useEffect } from "react"
import { toast } from "sonner"
import { api, refresh } from "@/lib/api"
import { replace } from "@/lib/router"
import { handOverText } from "@/features/chief/chat-start"
import { takeChatStart } from "@/features/chief/start"

/** Mounted with the page (in its header, which every screen of the page draws); draws nothing. */
export function TakeAsk({ id }: { id: string }) {
  useEffect(() => {
    const v = takeChatStart({ kind: "thing", thing: "automation", id })
    if (!v) return
    replace(`/agents/${id}/chat`)
    // its answer takes a while (an edit is worked out and tested): the chat is read again meanwhile, so the ask shows at once
    const timer = setInterval(() => refresh(`agents/${id}/chat`), 3000)
    api(`agents/${id}/chat`, { body: { message: handOverText(v.text, v.from), ...(v.files.length ? { files: v.files } : {}) } })
      .catch(err => toast.error((err as Error).message))
      .finally(() => { clearInterval(timer); void Promise.all([refresh(`agents/${id}/chat`), refresh(`agents/${id}`)]) })
  }, [id])
  return null
}
