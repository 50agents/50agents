// Stage 8 B (22 Nov): one card per run. Open items that share a group (an AI agent's run) show together; an item alone, an
// answered one or one with no group shows as before. Pure, so the screen and its test share it.
export type Groupable = { id: string; status: string; group?: { key: string; title: string } | null }
export type Entry<T> = { one: T } | { group: { key: string; title: string }; items: T[] }

/** The list in its order, each group at the place of its first item. A group needs two or more open items. */
export function groupNeeds<T extends Groupable>(list: T[]): Entry<T>[] {
  const count = new Map<string, number>()
  for (const n of list) if (n.status === "open" && n.group) count.set(n.group.key, (count.get(n.group.key) ?? 0) + 1)
  const out: Entry<T>[] = [], at = new Map<string, { group: { key: string; title: string }; items: T[] }>()
  for (const n of list) {
    const k = n.status === "open" && n.group && (count.get(n.group.key) ?? 0) > 1 ? n.group.key : null
    if (!k) { out.push({ one: n }); continue }
    const g = at.get(k)
    if (g) g.items.push(n)
    else { const e = { group: n.group!, items: [n] }; at.set(k, e); out.push(e) }
  }
  return out
}

/** What Send all on the review screen may answer (security review, 24 Nov): only Tasks' sends, shown as the message they
 *  are, with an approve. A delete, access, an address or anything else is answered one at a time. */
export const sendsOf = <T extends { feature: string; message?: unknown; choices: { id: string }[] }>(items: T[]) =>
  items.filter(n => n.feature === "tasks" && !!n.message && n.choices.some(c => c.id === "approve"))
