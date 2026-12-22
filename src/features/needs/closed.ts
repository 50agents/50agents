// An item its own feature closed (Care: the connection works again; Agents: a newer version of a tool replaced it) was never answered by
// the person: its card says who closed it and why, never "You chose closed".
import { PRODUCT } from "@/lib/product"

/** "Closed by 50agents, today 13:57. A newer version of the tool replaced it." (the time and the note only when there are some) */
export function closedWords(n: { answer: Record<string, string>; answeredAt: string | null }, whenText: (iso: string) => string): string {
  const note = (n.answer?._note ?? "").trim()
  return `Closed by ${PRODUCT}${n.answeredAt ? `, ${whenText(n.answeredAt)}` : ""}.${note ? ` ${/[.!?]$/.test(note) ? note : `${note}.`}` : ""}`
}
