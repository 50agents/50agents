// P99 (24 Nov): a chat change whose new instructions name an app the agent does not have (Gmail only, "also DM me on
// Slack") was saved, and its next run was blocked. That is a hand-off to Captain, decided here in code, never left
// to the chat model's wording. Pure.

/** The workspace's connected apps by name or slug that the NEW instructions name as a whole word, that the old ones did
 *  not already name (so "skip emails from Slack" kept as it was never trips it), and that are not in `apps`. */
export function appsNamedButMissing(newInstructions: string, oldInstructions: string, apps: string[], connected: { slug: string; name: string }[]): { slug: string; name: string }[] {
  const has = new Set(apps.map(x => x.toLowerCase()))
  const names = (text: string, word: string) => !!word.trim() && new RegExp(`(?<![\\p{L}\\p{N}])${word.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu").test(text)
  const named = (text: string, c: { slug: string; name: string }) => names(text, c.name) || names(text, c.slug) || names(text, c.slug.replace(/_/g, " "))
  const seen = new Set<string>()
  return connected.filter(c => {
    if (has.has(c.slug.toLowerCase()) || seen.has(c.slug)) return false
    if (!named(newInstructions, c) || named(oldInstructions, c)) return false
    seen.add(c.slug)
    return true
  })
}

/** What the person is told, and the task Captain gets, for apps the agent lacks. */
export function lackWords(agentName: string, missing: { name: string }[], message: string) {
  const list = missing.map(x => x.name), said = list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list.at(-1)}` : list[0]
  return {
    reply: `That needs ${said}, which I don't have. Asking Captain to help here.`,
    task: `Give ${agentName} ${said} so it can: ${message.trim().replace(/\s+/g, " ")}`.slice(0, 600),
  }
}
