// The person's message in a thing's chat (AI agent, browser agent, automation, app): when an ask came here from another chat (Captain's transfer
// card, X7, D362) its first line says so ("From Captain: ", or `withFrom`'s line for another thing); drawn quiet above the bubble, and it opens
// that chat. One component for every kind's chat, so the line looks the same everywhere. The format is `handOverText` / `splitFromAny`.
import { go } from "@/lib/router"
import { splitFromAny } from "./chat-start"

export function YouText({ text }: { text: string }) {
  const s = splitFromAny(text)
  return <>{s.from && <button type="button" onClick={() => go(s.from!.path)} className="text-xs text-muted-foreground hover:underline">From {s.from.name}</button>}<p className="rounded-2xl bg-muted px-3.5 py-2 text-sm whitespace-pre-wrap">{s.ask}</p></>
}
