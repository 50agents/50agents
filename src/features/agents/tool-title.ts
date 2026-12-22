/** Words a tool's name keeps in capitals when it is shown to a person ("get_test_api_response" reads "Get test API response"). */
const ACRONYMS = new Set(["api", "url", "id", "sms", "crm", "seo", "csv", "pdf", "html", "json", "sql", "ai", "uk", "us"])
/** A tool's name in plain words: no underscores, sentence case, known acronyms in capitals. A name is kept lower case with underscores. */
export const sentence = (name: string) => {
  const w = name.replace(/[_-]+/g, " ").trim().split(/\s+/).filter(Boolean).map(x => (ACRONYMS.has(x.toLowerCase()) ? x.toUpperCase() : x))
  if (!w.length) return "Your tool"
  const first = w[0]
  w[0] = first === first.toUpperCase() && ACRONYMS.has(first.toLowerCase()) ? first : first[0].toUpperCase() + first.slice(1)
  return w.join(" ")
}

/** The open approval cards of one tool that a newer version replaced (or that an approval of another version leaves behind): every tool_save
 *  and tool_test card of this tool whose version is not `keep`. (P169: a first attempt's card stayed beside the new one.) */
export function staleToolCards(open: { id: string; kind: string; payload: unknown }[], tool: string, keep: number, kinds: string[] = ["tool_save", "tool_test"]): string[] {
  return open.filter(c => kinds.includes(c.kind) && (c.payload as { tool?: string } | null)?.tool === tool && (c.payload as { version?: number } | null)?.version !== keep).map(c => c.id)
}
