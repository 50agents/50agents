// The one door to viaSocket's AI memory for every part of 50agents: the workspace's space (Chief) and one space per agent, app or automation. Server only.
import { viasocket, workspaceId } from "@/server/viasocket"

/**
 * Each agent, app and automation gets its own space under the workspace's folder: `<workspace>/<owner>`. One folder grant
 * covers them all (tested 11 Nov 2026), and no other workspace's token can reach it. The workspace's own facts and knowledge
 * live in the workspace user's own space (`me`).
 */
// Per workspace (auth): each business has its own viaSocket user and folder; nothing is shared between them.
const folderOf = (id: string) => id.replace(/[^A-Za-z0-9_.@-]/g, "-")
// Same grants on every call, as the memory guide asks; this scope is the only one that touches memory.
const scope = (id: string) => viasocket().user(id, { memorySpaces: { [`${folderOf(id)}/*`]: "write" } })
const users = new Map<string, ReturnType<typeof scope>>()
const userOf = () => { const id = workspaceId(); let u = users.get(id); if (!u) users.set(id, (u = scope(id))); return u }
/** viaSocket's `memory.call` has no timeout (checked 13 Nov 2026), so a stalled call would hang its caller (an agent build waited 11 minutes): give up after this, with a plain reason. */
const LIMIT_MS = 45_000
type Call = (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown) => Promise<unknown>
let standIn: Call | undefined
/** Tests only: a stand-in for viaSocket's memory service (nothing leaves this computer). */
export const memForTest = (f?: Call) => { standIn = f }
export function mem<T>(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T> {
  if (standIn) return standIn(method, path, body) as Promise<T>
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`Memory did not answer in ${LIMIT_MS / 1000} s (${method} ${path.split("?")[0]})`)), LIMIT_MS) })
  return Promise.race([userOf().memory.call<T>(method, path, body), late]).finally(() => clearTimeout(timer))
}

const mine = new Map<string, Promise<string>>()
/** The workspace's own space. viaSocket names it, so it is read from a token once per workspace. */
export const workspaceSpace = () => {
  if (standIn) return Promise.resolve("test-workspace-space")
  const id = workspaceId()
  let p = mine.get(id)
  if (!p) { p = userOf().memory.token({ expiresIn: 60 }).then(t => t.me); p.catch(() => mine.delete(id)); mine.set(id, p) }
  return p
}

/** An owner is "agent-<id>", "app-<id>" or "auto-<id>". */
export const OWNER = /^(agent|app|auto)-[A-Za-z0-9_-]{1,60}$/
export const ownerSpace = (owner: string) => {
  if (!OWNER.test(owner)) throw new Error(`not an owner: ${owner}`)
  return `${folderOf(workspaceId())}/${owner}`
}
/** A person's own memory (D324: personal and shared): facts about "I" and "my" (their style, hours, email),
 *  used only in their own chats and shown only to them. One space per person, beside the owners' spaces. */
export const PERSON_PREFIX = "person-"
export const personSpace = (personId: string) => {
  const id = String(personId).replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 80)
  if (!id) throw new Error("no person")
  return `${folderOf(workspaceId())}/${PERSON_PREFIX}${id}`
}
/** A person's own facts, archived when they leave or are removed (step 7 review, 24 Nov): kept 30 days in case it was a
 *  mistake, then the timer deletes them for good, as with anything forgotten. Never deleted at once. */
export async function removePerson(personId: string) {
  const space = personSpace(personId)
  for (const n of await list(space)) await mem("DELETE", "/notes", { space, path: n.path, archive: true }).catch(() => {})
}
/** Every person's space, for the timer's 30-day clean-up. */
export async function personSpaces() {
  const FOLDER = folderOf(workspaceId())
  const { spaces } = await mem<{ spaces: { name: string }[] }>("GET", "/spaces")
  return spaces.map(s => s.name).filter(n => n.startsWith(`${FOLDER}/${PERSON_PREFIX}`))
}
/** Every owner that has a memory space, from viaSocket's list of spaces. */
export async function owners() {
  const FOLDER = folderOf(workspaceId())
  const { spaces } = await mem<{ spaces: { name: string; notes: number; updated_at: string }[] }>("GET", "/spaces")
  return spaces.filter(s => s.name.startsWith(`${FOLDER}/`)).map(s => ({ owner: s.name.slice(FOLDER.length + 1), notes: s.notes, at: s.updated_at })).filter(o => OWNER.test(o.owner))
}

/** A note as GET /index lists it (seen 11 Nov 2026). */
export type Note = { path: string; kind: string; title: string | null; summary: string; labels: string[]; status: "active" | "archived" | "expired"; source: { type: string; id: string } | null; change: string; created_at: string; updated_at: string }
export async function list(space: string, opts: { all?: boolean; path?: string; kind?: string } = {}) {
  const q = new URLSearchParams({ space, limit: "500" })
  if (opts.all) q.set("all", "true")
  if (opts.path) q.set("path", opts.path)
  if (opts.kind) q.set("kind", opts.kind)
  const notes = (await mem<{ notes: Note[] }>("GET", `/index?${q}`)).notes
  return Promise.all(notes.map(n => whole(space, n)))
}

/**
 * viaSocket's `/index` summary stops at the first sentence end, and "Co." counts as one ("Crumb & Co. also sells
 * sourdough." listed as "Crumb & Co.", seen 13 Nov 2026). Facts, lessons and run recaps are short, so their whole text is
 * kept in the note's title, which `/index` returns in full; `summary` is replaced with it here, for every caller. A note
 * whose title is missing or stale (it does not start with the summary) is read once with `/open` and its title set.
 */
export const isShort = (n: Pick<Note, "kind" | "path">) => n.kind === "fact" || n.kind === "lesson" || n.path.startsWith("runs/")
export const titleFits = (n: Pick<Note, "title" | "summary">) => !!n.title && n.title.startsWith(n.summary.replace(/[\s.…]+$/, ""))
/** viaSocket memory refuses a title over 300 characters ("String must contain at most 300 character(s)"; small-fixes-1208,
 *  8 Dec: six notes in the live log failed on every pass, since the title was the text cut at 2,000). */
export const TITLE_MAX = 300
/** A title that fits: the whole text when it does, else cut at a word with "…" (the text itself is in the body). */
export function titleOf(text: string): string {
  const t = text.trim()
  if (t.length <= TITLE_MAX) return t
  const room = t.slice(0, TITLE_MAX - 1), at = room.lastIndexOf(" ")
  return `${(at > TITLE_MAX / 2 ? room.slice(0, at) : room).trimEnd()}…`
}
/** A title cut by titleOf: it holds only the start, so the whole text is read from the body. */
export const titleCut = (title: string | null) => !!title && title.length >= TITLE_MAX / 2 && title.endsWith("…")
async function whole(space: string, n: Note): Promise<Note> {
  if (!isShort(n)) return n
  const fits = titleFits(n)
  if (fits && !titleCut(n.title)) return { ...n, summary: n.title! }
  try {
    const body = (await open(space, n.path)).note.body.trim()
    // never on a forgotten note: editing one brings it back; a cut title that fits is already as good as it gets
    if (!fits && n.status === "active") await keepWhole(space, n.path, body)
    return { ...n, summary: body || n.summary }
  } catch { return fits ? { ...n, summary: n.title! } : n }
}
/** Sets a short note's title to its whole text, or its start when the text is over TITLE_MAX (call it after every write
 *  that changes the text). */
export const keepWhole = (space: string, path: string, text: string) =>
  mem("PATCH", "/notes", { space, path, title: titleOf(text) }).catch(err => console.error("[memory] title", path, (err as Error).message))
export const open = (space: string, path: string) =>
  mem<{ note: Note & { body: string; document: { url: string | null; status: string; error: string | null } | null } }>("GET", `/open?${new URLSearchParams({ space, path })}`)

/** A ready block for an AI's instructions: what these spaces know that bears on `query`, within `maxTokens`. Empty when nothing does. */
export async function recall(query: string, spaces: string[], maxTokens = 1200) {
  const r = await mem<{ prompt: string | null; results: { space: string; path: string }[] }>("POST", "/search", { query, spaces, max_tokens: maxTokens, top_k: 8 })
  return { prompt: r.prompt ?? "", used: r.results.map(x => ({ space: x.space, path: x.path })) }
}

/** Ids are note paths: "facts/open-9-to-6-79d5", "docs/handbook". */
export const okPath = (id: unknown): id is string => typeof id === "string" && /^[a-z]+\/[a-z0-9._/-]{1,200}$/.test(id) && !id.includes("..")
