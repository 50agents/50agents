// One memory per app, for apps that existed before it: each crew member's facts and lessons are copied once into its
// app's space. Nothing is deleted: the member's own rows stay where they are, so this can be undone; code only stops reading
// and writing them. Server only. Called by Agents (its crew), through its deps.
import { createHash } from "node:crypto"
import { list, mem, ownerSpace, owners, titleOf, type Note } from "./store"

const norm = (t: string) => t.toLowerCase().replace(/\s+/g, " ").trim()
const slug = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "note"
/** The same text always gets the same path, so a second copy writes over itself, never beside it. */
const pathOf = (kind: "fact" | "lesson", text: string) => `${kind}s/${slug(text)}-${createHash("sha1").update(norm(text)).digest("hex").slice(0, 6)}`

export type Copied = { members: number; facts: number; lessons: number }

/** Copies the facts and lessons of `members` into `app`'s space, skipping any text the app already has (or another member already gave). */
export async function copyIntoHome(app: string, members: string[]): Promise<Copied> {
  const have = new Set((await owners()).map(o => o.owner))
  const into = ownerSpace(app)
  const mine = have.has(app) ? await list(into) : ([] as Note[])
  const seen = { fact: new Set<string>(), lesson: new Set<string>() }
  for (const n of mine) if ((n.kind === "fact" || n.kind === "lesson") && n.status === "active") seen[n.kind].add(norm(n.summary))
  const out: Copied = { members: 0, facts: 0, lessons: 0 }
  for (const m of members) {
    if (!have.has(m)) continue // never ran: nothing of its own
    out.members++
    for (const n of await list(ownerSpace(m))) {
      if ((n.kind !== "fact" && n.kind !== "lesson") || n.status !== "active") continue
      const text = n.summary.trim()
      if (!text || seen[n.kind].has(norm(text))) continue
      seen[n.kind].add(norm(text))
      await mem("PUT", "/notes", { space: into, path: pathOf(n.kind, text), title: titleOf(text), kind: n.kind, body: text.slice(0, 2000), source: { type: "agent", id: m } })
      out[n.kind === "fact" ? "facts" : "lessons"]++
    }
  }
  return out
}
