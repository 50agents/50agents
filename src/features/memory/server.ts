// Memory: what the workspace knows (facts Chief always has, and knowledge it looks up) and each agent's, app's and automation's own memory. All in viaSocket's AI memory. See HARNESS.md.
import { Hono } from "hono"
import { kv } from "@/server/db"
import type { Feature, NeedAnswer } from "@/server/feature"
import { openNeed } from "@/features/needs/server"
import { tool } from "@/server/tools"
import { workspace } from "@/server/viasocket"
import { CHIEF } from "@/lib/product"
import { isShort, keepWhole, list, mem, okPath, open, owners, ownerSpace, personSpace, personSpaces, recall, workspaceSpace, type Note } from "./server/store"
import { person } from "@/server/workspace"
import { allowDocs, brief, BRIEF, docsFor, fence, freshFacts, INSTRUCTIONS, instructions, isLiveApp, isOwner, memoryHome, NOTES, notes, ownerHook, recentRuns, setBrief, setInstructions, setNotes } from "./server/harness"

/** Captain's own rule for who may see a chat (P78), loaded by path so Memory works without Captain; without it, nobody. */
const chatRule = async (): Promise<(chat: string) => boolean> => {
  try { return ((await import(new URL("../chief/server.ts", import.meta.url).href)) as { seesChat?: (id: string) => boolean }).seesChat ?? (() => false) } catch { return () => false }
}

/** The person whose Captain chat this is (Captain's own record, loaded by path; never the model's words). Null without one. */
type ChiefWords = { chatOwnPerson?: (id: string) => string | null; personWords?: (chat: string, run?: string | null) => string; fromTheirWords?: (fact: string, words: string) => boolean }
const chief = async (): Promise<ChiefWords | null> => { try { return (await import(new URL("../chief/server.ts", import.meta.url).href)) as ChiefWords } catch { return null } }
/** The person who made this Captain chat, only when it has one: an old chat with no person (held by the Owner) has no
 *  "me" (step 7 review, 24 Nov: a second Owner's words would land in the first Owner's space). Never the model's words. */
const chatPersonOf = async (chat: string | undefined): Promise<string | null> => (chat ? (await chief())?.chatOwnPerson?.(chat) ?? null : null)
/** "me" or "us" from the tool: whose fact it is. Anything else is the workspace's. */
export const aboutOf = (v: unknown): "me" | "us" => (v === "me" ? "me" : "us")

/** What a fact is about. The screen groups by it; Chief picks one when it saves. */
export const TOPICS = ["business", "hours", "prices", "policies", "people", "tone", "other"] as const
type Topic = (typeof TOPICS)[number]
/** Forgotten items stay this long, then the timer deletes them for good (the plan: a copy for 30 days). */
const KEEP_DAYS = 30
const DAY = 86_400_000
const MAX_TEXT = 500
/** A document's text, pasted or from a file: the memory service takes up to 20 MB; we keep it to what a screen can send. */
const MAX_DOC = 2_000_000
const ASK_FIRST = new Set<Topic>(["prices", "policies"])
/** Facts always in Chief's instructions. Beyond this, Chief finds the rest with look_up. */
const ALWAYS_FACTS = 80

type How = "told" | "confirmed" | "corrected" | "added" | "agent" | "run" | "feedback" | "agent-chat"
const topicOf = (n: Note): Topic => (TOPICS as readonly string[]).includes(n.labels?.[0]) ? (n.labels[0] as Topic) : "other"
const howOf = (n: Note): How => {
  const t = n.source?.type
  if (t === "memory-screen" || t === "person") return "corrected"
  if (t === "chat-confirmed") return "confirmed"
  if (t === "screen") return "added"
  if (t === "agent" || t === "run" || t === "agent-chat") return t
  if (n.kind === "lesson") return "feedback"
  return "told"
}
const chatOf = (n: Note) => (n.source?.id?.startsWith("chief-") ? n.source.id : null)
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "document"
const ageDays = (iso: string) => (Date.now() - Date.parse(iso)) / DAY

/** The space a screen call is about: the workspace, or one agent's, app's or automation's. */
const spaceOf = async (owner: unknown) => {
  if (owner === "me") { const me = person(); if (!me) throw new Error("Sign in first."); return personSpace(me.id) } // D324: only ever the signed-in person's own
  return isOwner(owner) ? ownerSpace(memoryHome(owner)) : workspaceSpace() // a crew member's is its app's
}

/** Saves one workspace fact. A price or policy without `confirmed`, or a fact that contradicts a saved one, is not written: it becomes a Needs you item and onNeed saves it on the person's yes. */
/** `from`: an AI agent the person told this in its own chat (stage 2, 22 Nov): the fact is the workspace's like any told to
 *  Captain, marked as told to that agent, and its card links to the agent instead of a Captain chat. */
export async function remember(text: string, topic: Topic, confirmed: boolean, chat?: string, from?: { agent: string; name: string }, forPerson?: string) {
  // D324: a fact about the person goes to their own space, used only in their chats; it is theirs, so it never waits on a
  // price or policy card (that card is for what the whole workspace and its agents will act on)
  if (forPerson) return rememberMine(text, topic, forPerson, chat)
  // the plan: money and policy facts wait for the person's yes; enforced here, the model skipped it once in testing
  if (ASK_FIRST.has(topic) && !confirmed) {
    openNeed({ feature: "memory", kind: topic === "prices" ? "price" : "policy", label: topic === "prices" ? "Save a price" : "Save a policy", title: `Save to memory: ${text}`,
      purpose: `${CHIEF} and every agent will use it when they answer.`, choices: [{ id: "save", label: "Save" }, { id: "skip", label: "Don't save" }],
      fields: [{ key: "text", label: "Fact", value: text }], payload: { topic, chat, from }, ...(from ? { link: { label: `Open ${from.name}`, path: `/agents/${from.agent}` } } : { chat }) })
    return { ok: true, askedThePerson: true, where: "Needs you, with a card in this chat", next: "This worked. It is saved as soon as the person taps Save. Tell them in one line that it waits on their yes in Needs you; do not ask again in the chat." }
  }
  const thread = chat || ""
  const r = await mem<{ outcome: "added" | "confirmed" | "replaced" | "conflict"; note: Note; previous?: { text: string } }>("POST", "/notes", {
    space: await workspaceSpace(), text, kind: "fact", labels: [topic],
    source: from ? { type: "agent-chat", id: from.agent } : { type: confirmed ? "chat-confirmed" : "chat", id: thread || "unknown" },
    ...(confirmed ? {} : { on_conflict: "flag" }),
  })
  if (r.outcome === "conflict") {
    const saved = r.previous?.text ?? r.note.summary
    openNeed({ feature: "memory", kind: "conflict", label: "Which is right?", title: `Which is right: "${text}" or "${saved}"?`,
      purpose: `${CHIEF} and every agent will use the one you keep.`, facts: [{ label: "Saved", value: saved }, { label: "New", value: text }],
      choices: [{ id: "save", label: "Use the new" }, { id: "skip", label: "Keep the saved" }], fields: [{ key: "text", label: "Fact", value: text }], payload: { topic, chat: thread, from }, ...(from ? { link: { label: `Open ${from.name}`, path: `/agents/${from.agent}` } } : { chat: thread }) })
    return { ok: true, askedThePerson: true, conflict: { saved, new: text }, where: "Needs you, with a card in this chat", next: "This worked. It contradicts a saved fact, so the person picks which is right in Needs you. Tell them so in one line; do not ask again in the chat." }
  }
  if (r.outcome !== "confirmed") await keepWhole(await workspaceSpace(), r.note.path, text)
  freshFacts(await workspaceSpace())
  return { saved: true, savedFor: "the whole workspace: Captain and every agent use it", outcome: r.outcome, id: r.note.path, ...(r.outcome === "replaced" && r.previous ? { replaced: r.previous.text } : {}) }
}

/** A fact about one person, in their own space. A newer one replaces what it contradicts (it is their own word). */
async function rememberMine(text: string, topic: Topic, personId: string, chat?: string) {
  const space = personSpace(personId)
  const r = await mem<{ outcome: "added" | "confirmed" | "replaced" | "conflict"; note: Note; previous?: { text: string } }>("POST", "/notes", {
    space, text, kind: "fact", labels: [topic], source: { type: "chat", id: chat || "unknown" },
  })
  if (r.outcome !== "confirmed") await keepWhole(space, r.note.path, text)
  return { saved: true, savedFor: "only this person: used in their own chats, shown only to them on Memory", outcome: r.outcome, id: r.note.path, about: "me",
    ...(r.outcome === "replaced" && r.previous ? { replaced: r.previous.text } : {}), next: "Say in a few words that you saved it for them only." }
}

/** Keeps a document in the workspace's knowledge: pasted text, a text file, or a public link (read again every day). */
async function keepDocument(d: { title: string; content?: string; url?: string; file?: boolean; source: { type: string; id: string } }) {
  const s = await workspaceSpace()
  const path = `docs/${slug(d.title)}`
  const r = await mem<{ note: Note; document: { status: string; error: string | null } }>("POST", "/documents", {
    space: s, path, title: d.title.slice(0, 120), source: d.source, labels: [d.url ? "link" : d.file ? "file" : "text"], ...(d.url ? { url: d.url } : { content: d.content }),
  })
  return { id: r.note.path, status: r.document.status }
}

/** Forgets one item: viaSocket archives it (kept in its history); the timer deletes it after KEEP_DAYS. */
const forget = async (space: string, id: string) => mem("DELETE", "/notes", { space, path: id, archive: true })

const docKind = (n: Note) => (["link", "file", "text"].includes(n.labels?.[0]) ? n.labels[0] : "text")
/** One item for the lists. `sees`: whether this person may see a chat named as its source (P78); otherwise no chat id. */
const view = (n: Note, sees: (chat: string) => boolean = () => false) => { const c = chatOf(n); return { id: n.path, text: n.summary, title: n.title, kind: n.kind, topic: n.kind === "doc" ? docKind(n) : topicOf(n), how: howOf(n), chat: c && sees(c) ? c : null, at: n.updated_at } }
const forgottenView = (n: Note, sees?: (chat: string) => boolean) => ({ ...view(n, sees), daysLeft: Math.max(1, Math.ceil(KEEP_DAYS - ageDays(n.updated_at))) })
const recentlyForgotten = (n: Note) => n.status === "archived" && ageDays(n.updated_at) < KEEP_DAYS

const api = new Hono()
  // any change to memory (correct, forget, restore, delete, a document) and the shared fact listing is read again (stage 2b)
  .use("*", async (c, next) => { await next(); if (c.req.method !== "GET") freshFacts() })
  // The workspace: facts, knowledge, and what was forgotten in the last 30 days.
  .get("/", async c => {
    const s = await workspaceSpace(), notes = await list(s, { all: true }), sees = await chatRule()
    // each document's reading state (and, for one kept before kinds were labelled, whether it is a link) is only on /open
    const docs = await Promise.all(notes.filter(n => n.status === "active" && n.kind === "doc").map(async n => {
      const d = (await open(s, n.path).catch(() => null))?.note.document
      return { ...view(n, sees), topic: d?.url ? "link" : docKind(n), status: d?.status ?? "indexed" }
    }))
    // D324: the signed-in person's own facts, and only theirs
    const me = person(), own = me ? await list(personSpace(me.id), { all: true }).catch(() => [] as Note[]) : []
    return c.json({
      facts: notes.filter(n => n.status === "active" && n.kind === "fact").map(n => view(n, sees)),
      mine: own.filter(n => n.status === "active" && n.kind === "fact").map(n => view(n, sees)),
      mineForgotten: own.filter(recentlyForgotten).map(n => forgottenView(n, sees)),
      docs,
      forgotten: notes.filter(recentlyForgotten).map(n => forgottenView(n, sees)),
    })
  })
  // One item in full: its words, where it came from (the chat's title), its earlier versions; a document also its link, status and text.
  .get("/item", async c => {
    const id = c.req.query("id"), owner = c.req.query("owner")
    if (!okPath(id)) return c.json({ error: "Which one?" }, 400)
    const s = await spaceOf(owner)
    const [{ note }, h] = await Promise.all([
      open(s, id),
      mem<{ versions: { version: number; summary: string; body?: string; change: string; created_at: string }[] }>("GET", `/history?${new URLSearchParams({ space: s, path: id })}`).catch(() => ({ versions: [] })),
    ])
    // P78: the source chat's id and title only for someone who may open that chat; an id is how another person's chat leaks
    const told = chatOf(note), chat = told && (await chatRule())(told) ? told : null, threads = chat ? await workspace().ai.threads().catch(() => []) : []
    return c.json({
      id, owner: owner === "me" ? "me" : isOwner(owner) ? owner : null, kind: note.kind, title: note.title, text: note.kind === "doc" ? note.summary : note.body, summary: note.summary,
      topic: note.kind === "doc" ? (note.document?.url ? "link" : docKind(note)) : topicOf(note), how: howOf(note), at: note.updated_at, created: note.created_at,
      chat, chatTitle: chat ? threads.find(t => t.threadId === chat)?.title ?? null : null,
      versions: h.versions.slice().reverse().map(v => ({ version: v.version, text: (isShort(note) && v.body?.trim()) || v.summary, change: v.change, at: v.created_at })),
      ...(note.kind === "doc" ? { url: note.document?.url ?? null, status: note.document?.status ?? "indexed", error: note.document?.error ?? null, body: note.body.slice(0, 50_000), usedBy: (await owners().catch(() => [])).map(o => ({ owner: o.owner, allowed: docsFor(o.owner).includes(id) })) } : {}),
    })
  })
  // Search everything by meaning: the workspace's facts and knowledge, and every agent's, app's and automation's memory.
  .get("/search", async c => {
    const q = (c.req.query("q") || "").trim()
    if (!q) return c.json([])
    const ws = await workspaceSpace(), os = await owners().catch(() => [])
    const r = await mem<{ results: { space: string; path: string; excerpt: string; kind: string; title?: string | null; distance: number }[] }>("POST", "/search", { query: q, spaces: [ws, ...os.filter(o => memoryHome(o.owner) === o.owner).map(o => ownerSpace(o.owner))], prompt: false, top_k: 15 })
    const ownerOf = (space: string) => (space === ws ? null : os.find(o => ownerSpace(o.owner) === space)?.owner ?? null)
    return c.json(r.results.map(x => ({ id: x.path, owner: ownerOf(x.space), kind: x.kind, title: x.title ?? null, text: x.excerpt })))
  })
  // One document: its status (a link is read in the background), its link, its text.
  .get("/doc", async c => {
    const id = c.req.query("id")
    if (!okPath(id)) return c.json({ error: "Which document?" }, 400)
    const { note } = await open(await workspaceSpace(), id)
    return c.json({ id, title: note.title, summary: note.summary, url: note.document?.url ?? null, status: note.document?.status ?? "indexed", error: note.document?.error ?? null, text: note.body.slice(0, 50_000), at: note.updated_at })
  })
  // Add a document from the screen: { title, content } or { title, url }.
  .post("/doc", async c => {
    const { title, content, url, file } = await c.req.json<{ title?: unknown; content?: unknown; url?: unknown; file?: unknown }>()
    const t = typeof title === "string" ? title.trim() : ""
    if (!t || t.length > 120) return c.json({ error: "Give it a short name." }, 400)
    if (typeof url === "string" && url.trim()) {
      if (!/^https:\/\/[^\s]+$/.test(url.trim())) return c.json({ error: "A link must start with https://" }, 400)
      return c.json(await keepDocument({ title: t, url: url.trim(), source: { type: "screen", id: "add" } }))
    }
    if (typeof content !== "string" || !content.trim() || content.length > MAX_DOC) return c.json({ error: "Paste the text or choose a text file (2 MB at most)." }, 400)
    return c.json(await keepDocument({ title: t, content, file: file === true, source: { type: "screen", id: "add" } }))
  })
  // Read a link again now.
  .post("/doc/reread", async c => {
    const { id } = await c.req.json<{ id?: unknown }>()
    if (!okPath(id)) return c.json({ error: "Which document?" }, 400)
    const s = await workspaceSpace(), { note } = await open(s, id)
    if (!note.document?.url) return c.json({ error: "Only a link can be read again." }, 400)
    await mem("POST", "/documents", { space: s, path: id, title: note.title, url: note.document.url })
    return c.json({ ok: true })
  })
  // Correct one item's words (any space). viaSocket keeps the old version.
  .post("/correct", async c => {
    const { id, text, owner } = await c.req.json<{ id?: unknown; text?: unknown; owner?: unknown }>()
    if (!okPath(id) || typeof text !== "string" || !text.trim() || text.length > MAX_TEXT) return c.json({ error: "Write it in a sentence (500 characters at most)." }, 400)
    await mem("PATCH", "/notes", { space: await spaceOf(owner), path: id, body: text.trim(), title: text.trim(), source: { type: "memory-screen", id: "correct" } })
    return c.json({ ok: true })
  })
  .post("/forget", async c => {
    const { id, owner } = await c.req.json<{ id?: unknown; owner?: unknown }>()
    if (!okPath(id)) return c.json({ error: "Which one?" }, 400)
    await forget(await spaceOf(owner), id)
    return c.json({ ok: true })
  })
  // Bring a forgotten item back: editing an archived note makes it active again (tested 11 Nov 2026).
  .post("/restore", async c => {
    const { id, owner } = await c.req.json<{ id?: unknown; owner?: unknown }>()
    if (!okPath(id)) return c.json({ error: "Which one?" }, 400)
    const s = await spaceOf(owner), { note } = await open(s, id)
    await mem("PATCH", "/notes", { space: s, path: id, body: note.body })
    return c.json({ ok: true })
  })
  // Delete one item for good, no copy kept (the end-to-end check cleans up its test items with it).
  .post("/delete", async c => {
    const { id, owner } = await c.req.json<{ id?: unknown; owner?: unknown }>()
    if (!okPath(id)) return c.json({ error: "Which one?" }, 400)
    await mem("DELETE", "/notes", { space: await spaceOf(owner), path: id })
    return c.json({ ok: true })
  })
  // Everything one chat taught, for deleting a chat ("also forget what it taught"): archived, so it can come back for 30 days.
  .post("/forget-chat", async c => {
    const { chat } = await c.req.json<{ chat?: unknown }>()
    if (typeof chat !== "string" || !/^chief-[A-Za-z0-9_-]{4,100}$/.test(chat)) return c.json({ error: "Which chat?" }, 400)
    if (!(await chatRule())(chat)) return c.json({ error: "That chat is not yours." }, 403) // review, 24 Nov: only the chat's own person (P78)
    const s = await workspaceSpace(), taught = (await list(s)).filter(n => n.source?.id === chat)
    for (const n of taught) await forget(s, n.path)
    // D324: what the chat taught about its person, from the signed-in person's own space
    const me = person(), ms = me ? personSpace(me.id) : null, mineTaught = ms ? (await list(ms).catch(() => [] as Note[])).filter(n => n.source?.id === chat) : []
    for (const n of mineTaught) await forget(ms!, n.path)
    return c.json({ forgotten: taught.length + mineTaught.length })
  })
  // Every agent, app and automation that has a memory.
  .get("/owners", async c => {
    const os = await owners()
    return c.json(await Promise.all(os.map(async o => {
      const n = await list(ownerSpace(memoryHome(o.owner))).catch(() => [] as Note[])
      const runs = n.filter(x => x.path.startsWith("runs/")).sort((a, b) => b.path.localeCompare(a.path))
      return { ...o, learned: n.filter(x => x.kind === "fact").length, lessons: n.filter(x => x.kind === "lesson").length, docs: docsFor(o.owner).length, lastRun: runs[0] ? { text: runs[0].summary, at: runs[0].updated_at } : null }
    })))
  })
  // One owner's memory: instructions, working notes, what it learned, its lessons, the documents it may use.
  .get("/owners/:owner", async c => {
    const owner = c.req.param("owner")
    if (!isOwner(owner)) return c.json({ error: "Which one?" }, 400)
    // a deleted agent's space is gone (removeOwner): say so, rather than an empty memory
    if (!(await owners()).some(o => o.owner === owner)) return c.json({ error: "This one has no memory: it was deleted, or has not run yet." }, 404)
    const ws = await workspaceSpace()
    const [ins, wn, all, docs, runs] = await Promise.all([instructions(owner), notes(owner), list(ownerSpace(memoryHome(owner)), { all: true }).catch(() => [] as Note[]), list(ws, { kind: "doc" }), recentRuns(owner).catch(() => [] as Note[])])
    // D338: a crew member shows its app's facts, lessons, recaps and notes (only its instructions are its own)
    const live = all.filter(n => n.status === "active" && n.path !== INSTRUCTIONS && n.path !== NOTES && !n.path.startsWith(`${NOTES}/`) && n.path !== BRIEF), allowed = docsFor(owner), sees = await chatRule()
    return c.json({
      owner, instructions: ins, notes: wn, brief: await brief(memoryHome(owner)), sharedWith: memoryHome(owner) === owner ? null : memoryHome(owner),
      facts: live.filter(n => n.kind === "fact").map(n => view(n, sees)),
      lessons: live.filter(n => n.kind === "lesson").map(n => view(n, sees)),
      runs: runs.slice(0, 5).map(r => ({ id: r.path, text: r.summary, at: r.updated_at })),
      forgotten: all.filter(recentlyForgotten).map(n => forgottenView(n, sees)),
      docs: docs.map(d => ({ id: d.path, title: d.title || d.summary, allowed: allowed.includes(d.path) })),
    })
  })
  .post("/owners/:owner/instructions", async c => {
    const owner = c.req.param("owner"), { text } = await c.req.json<{ text?: unknown }>()
    if (!isOwner(owner) || typeof text !== "string" || !text.trim()) return c.json({ error: "Write its instructions." }, 400)
    await setInstructions(owner, text.trim(), "person")
    return c.json({ ok: true })
  })
  // the app's brief, edited by the person (code never replaces it after this)
  .post("/owners/:owner/brief", async c => {
    const owner = c.req.param("owner"), { text } = await c.req.json<{ text?: unknown }>()
    if (!isOwner(owner) || typeof text !== "string" || !text.trim()) return c.json({ error: "Write the brief." }, 400)
    if (!(await isLiveApp(owner))) return c.json({ error: "That is not an app or one of an app's crew." }, 404)
    await setBrief(memoryHome(owner), text.trim(), "person")
    return c.json({ ok: true })
  })
  .post("/owners/:owner/notes", async c => {
    const owner = c.req.param("owner"), { text } = await c.req.json<{ text?: unknown }>()
    if (!isOwner(owner) || typeof text !== "string") return c.json({ error: "Which notes?" }, 400)
    await setNotes(owner, text.trim())
    return c.json({ ok: true })
  })
  .post("/owners/:owner/docs", async c => {
    const owner = c.req.param("owner"), { docs } = await c.req.json<{ docs?: unknown }>()
    if (!isOwner(owner) || !Array.isArray(docs) || !docs.every(okPath)) return c.json({ error: "Which documents?" }, 400)
    allowDocs(owner, docs)
    return c.json({ ok: true })
  })

api.onError((err, c) => {
  console.error("[memory]", err.message)
  return c.json({ error: "Memory could not be reached. Try again." }, 502)
})

const chatOk = (chat: unknown) => (typeof chat === "string" && /^chief-[A-Za-z0-9_-]{4,100}$/.test(chat) ? chat : undefined)
const args = (c: { req: { json: <T>() => Promise<T> } }) => c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>))

// Called by viaSocket when Chief (or an agent) uses a tool. Answers are for the AI to read.
const hooks = new Hono()
  .use("*", async (c, next) => { await next(); freshFacts() })
  .post("/remember", async c => {
    const { text, topic, confirmed, about } = await args(c)
    // P78: the chat is the one Captain's call names in its header (set by our server), never one the model wrote, and
    // never a guess (the workspace's latest chat could be someone else's): a fact's source and its Needs you card follow it
    const chat = chatOk(c.req.header("x-50agents-chat"))
    if (typeof text !== "string" || !text.trim() || text.length > MAX_TEXT) return c.json({ saved: false, error: "text must be one sentence, 500 characters at most" })
    const t = (TOPICS as readonly string[]).includes(topic as string) ? (topic as Topic) : "other"
    // D324: "me" goes to the chat's own person, found from the header's chat (never a person the model names)
    if (aboutOf(about) === "me") {
      const who = await chatPersonOf(chat)
      if (!who) return c.json({ saved: false, error: "A fact about the person is saved only from their own Captain chat. Nothing was saved." })
      // only in the person's own words from this message (step 7 review, 24 Nov): never what an email, a page or a tool
      // answer said about them, since a personal fact skips the card and is used in all their chats
      const ch = await chief(), words = ch?.personWords?.(chat!, c.req.header("x-50agents-run") ?? null) ?? ""
      if (!ch?.fromTheirWords?.(text, words)) return c.json({ saved: false, error: "Nothing was saved: a fact about the person is saved only from what they said themselves in this message. Ask them to say it if they want it kept." })
      return c.json(await remember(text.trim(), t, true, chat, undefined, who))
    }
    return c.json(await remember(text.trim(), t, confirmed === true || confirmed === "true", chat))
  })
  .post("/forget", async c => {
    const { id, about } = await args(c)
    if (!okPath(id)) return c.json({ forgotten: false, error: "id must be one from the memory list" })
    // D324: a fact about the person is forgotten from the chat's own person's space only; the id must be a live fact in the
    // space named (review, 24 Nov: the model's `about` is not trusted to pick a space by itself)
    let space: string
    if (aboutOf(about) === "me") {
      const who = await chatPersonOf(chatOk(c.req.header("x-50agents-chat")))
      if (!who) return c.json({ forgotten: false, error: "A fact about the person is forgotten only from their own Captain chat." })
      space = personSpace(who)
    } else space = await workspaceSpace()
    const there = (await list(space).catch(() => [] as Note[])).some(n => n.path === id && n.kind === "fact")
    if (!there) return c.json({ forgotten: false, error: `No such fact ${aboutOf(about) === "me" ? "about the person" : "in the workspace's memory"}: use an id from the list (about "me" for the person's own).` })
    await forget(space, id)
    return c.json({ forgotten: true, note: `It can be brought back on /memory for ${KEEP_DAYS} days.` })
  })
  // Chief looks up what is not in its list: knowledge (documents) and older facts. Only what bears on the question comes back.
  .post("/look_up", async c => {
    const { query } = await args(c)
    if (typeof query !== "string" || !query.trim()) return c.json({ error: "query is needed" })
    const who = await chatPersonOf(chatOk(c.req.header("x-50agents-chat"))) // D324: the person's own facts too, in their own chats only
    const r = await recall(query.trim(), [await workspaceSpace(), ...(who ? [personSpace(who)] : [])], 1500)
    return c.json({ found: r.prompt || "Nothing in memory on this." })
  })
  .post("/keep_document", async c => {
    const { title, content, url } = await args(c)
    const chat = chatOk(c.req.header("x-50agents-chat")) // P78: the header only, as in remember
    if (typeof title !== "string" || !title.trim()) return c.json({ kept: false, error: "title is needed" })
    const link = typeof url === "string" && /^https:\/\/\S+$/.test(url.trim()) ? url.trim() : undefined
    if (!link && (typeof content !== "string" || !content.trim())) return c.json({ kept: false, error: "content or an https url is needed" })
    const r = await keepDocument({ title: title.trim(), ...(link ? { url: link } : { content: String(content).slice(0, MAX_DOC) }), source: { type: "chat", id: chat || "unknown" } })
    return c.json({ kept: true, ...r, note: "It is in Memory under Knowledge; look_up finds it." })
  })
  // An agent's, app's or automation's own memory tools (harness.ts ownerTools).
  .post("/o/:owner/:tool", async c => {
    const owner = c.req.param("owner")
    if (!isOwner(owner)) return c.json({ error: "unknown owner" })
    return c.json(await ownerHook(owner, c.req.param("tool"), await args(c)))
  })

hooks.onError((err, c) => {
  console.error("[memory hook]", err.message)
  return c.json({ error: "Memory could not be reached. Tell the person it was not saved." })
})

/** At most once an hour: delete for good what was forgotten more than KEEP_DAYS ago; once a day, read every link again. */
async function tick() {
  if (Date.now() - kv.get("memory:cleaned", 0) < 3_600_000) return
  kv.set("memory:cleaned", Date.now())
  const s = await workspaceSpace()
  const spaces = [s, ...(await owners()).map(o => ownerSpace(o.owner)), ...(await personSpaces().catch(() => [] as string[]))]
  for (const sp of spaces)
    for (const n of await list(sp, { all: true }))
      if (n.status === "archived" && ageDays(n.updated_at) >= KEEP_DAYS) await mem("DELETE", "/notes", { space: sp, path: n.path })
  if (Date.now() - kv.get("memory:reread", 0) < DAY) return
  kv.set("memory:reread", Date.now())
  for (const d of await list(s, { kind: "doc" })) {
    const { note } = await open(s, d.path)
    if (note.document?.url) await mem("POST", "/documents", { space: s, path: d.path, title: note.title, url: note.document.url }).catch(err => console.error("[memory] reread", d.path, err.message))
  }
}

/** Chief's lines on every call: the facts it always has, the knowledge it can look up, and how to keep both. */
// D302 ("we need efficient prompts"): the facts and documents are capped (they grow with the workspace), each
// fact one short line; how to save, forget and look up is in the tools' descriptions
const PROMPT_FACTS = 20, PROMPT_DOCS = 10, PROMPT_MINE = 10
async function prompt(chat?: string) {
  let facts: string, docs: string
  try {
    const notes = await list(await workspaceSpace())
    const f = notes.filter(n => n.kind === "fact"), d = notes.filter(n => n.kind === "doc")
    facts = f.length ? f.slice(0, PROMPT_FACTS).map(n => `- ${n.summary.slice(0, 160)} (id ${n.path})`).join("\n") + (f.length > PROMPT_FACTS ? `\n(${f.length - PROMPT_FACTS} more: look_up finds them)` : "") : "Nothing saved yet."
    docs = d.length ? d.slice(0, PROMPT_DOCS).map(n => `- ${n.title || n.path}`).join("\n") + (d.length > PROMPT_DOCS ? `\n(${d.length - PROMPT_DOCS} more: look_up finds them)` : "") : "None yet."
  } catch { facts = "Memory could not be read just now: say so if the answer depends on it."; docs = "" }
  // facts can quote what someone said: fenced as data (step 7 review, 24 Nov). A person's own facts are never here (any
  // caller reads this, Tasks' later asks included): Captain's chat adds them for the chat's own person (`personalBlock`)
  return `Memory (/memory: Facts, Knowledge, each agent's memory; the person corrects or forgets anything there):
Facts you always know (yours: never say "according to memory"):
${fence(facts, "the workspace's facts", chat)}
Knowledge (documents and links; look_up returns the parts that answer):
${docs}
- Use the facts wherever they matter. When the answer may be in the knowledge or an unlisted fact, look_up first; after using a document, end with "From: <its title>".
- The person states something about the business that stays true (what it sells, hours, prices, policies, people, tone): remember, one fact a call. Something about themselves ("I", "my": their style, hours, email, how they like things): remember with about "me", kept for them only. Say which one you saved. A long reference (a handbook, a price list, a file, a link): keep_document.
- remember puts prices, policies and conflicts on Needs you for the person's yes: say so in one line, never ask in the chat. Say in a few words what you saved or replaced. To forget: forget with its id.
- Asked what you know, answer from the facts, name the documents, and show an open widget to /memory.`
}

/** A person's own facts for Captain's chat with them, fenced as data. Only Captain's chat call passes a person, and
 *  only the chat's own (`chatOwnPerson`), so another member's facts never reach a later ask or someone else's chat. */
export async function personalBlock(personId: string | null, name?: string, chat?: string): Promise<string> {
  if (!personId) return ""
  try {
    const own = (await list(personSpace(personId))).filter(n => n.kind === "fact")
    if (!own.length) return ""
    const lines = own.slice(0, PROMPT_MINE).map(n => `- ${n.summary.slice(0, 160)} (id ${n.path})`).join("\n") + (own.length > PROMPT_MINE ? `\n(${own.length - PROMPT_MINE} more: look_up finds them)` : "")
    return `\n\nAbout ${name ? name.replace(/[\r\n[\]]+/g, " ").slice(0, 40) : "the person you are talking to"}, theirs only (use them in this chat; forget one with about "me"):\n${fence(lines, "what they told you about themselves", chat)}`
  } catch { return "" }
}

/** The person's answer on Needs you to a price, a policy or a conflict: "save" keeps the fact as they left it. */
async function onNeed(a: NeedAnswer) {
  if (a.choice !== "save" || !a.fields.text?.trim()) return
  const { topic, chat, from } = (a.payload ?? {}) as { topic?: Topic; chat?: string; from?: { agent?: unknown; name?: unknown } }
  const by = from && typeof from.agent === "string" && /^agent-[A-Za-z0-9]{1,40}$/.test(from.agent) ? { agent: from.agent, name: String(from.name ?? "an AI agent").slice(0, 60) } : undefined
  await remember(a.fields.text.trim().slice(0, MAX_TEXT), topic && TOPICS.includes(topic) ? topic : "other", true, by ? undefined : chatOk(chat), by)
}

export default {
  migrations: [
    "CREATE TABLE memory_access (owner TEXT NOT NULL, doc TEXT NOT NULL, PRIMARY KEY (owner, doc))",
  ],
  api,
  hooks,
  tick,
  onNeed,
  tools: () => [
    tool("memory", "remember", `Saves one lasting fact: about the business (what it sells, hours, prices, policies, people and who does what, how to talk to customers), or with about "me", about the person. Never one-off tasks, small talk, secrets or others' contact details; a listed fact needs no saving, and a repeat confirms it. A fact that contradicts a saved one needs confirmed true (they said it changed: say what you replaced), else it goes on Needs you. Prices and policies (fees, discounts, refunds, terms) always go on Needs you: never confirmed true for them.`, {
      text: { type: "string", description: "One short sentence that stands alone (Open 9 to 6, Monday to Friday)" },
      topic: { type: "string", enum: [...TOPICS], description: `One of: ${TOPICS.join(", ")}` },
      confirmed: { type: "boolean", description: "true only when the person just chose or approved this fact, or clearly said it changed" },
      about: { type: "string", enum: ["us", "me"], description: "us (the default): about the business, for everyone in the workspace and every agent. me: about the person you are talking to (\"I\", \"my\": their style, hours, email, how they like things), kept for them only and used only in their own chats." },
      chat: { type: "string", description: "This chat's id" },
    }, ["text", "topic"]),
    tool("memory", "forget", "Forgets one fact from memory, by its id from the memory list. It can be brought back for 30 days.", {
      id: { type: "string", description: "The fact's id, as listed in memory" },
      about: { type: "string", enum: ["us", "me"], description: "me for a fact listed about the person; us (the default) for the workspace's" },
    }, ["id"]),
    tool("memory", "look_up", "Looks up the workspace's knowledge (documents, links) and older facts. Returns only the parts that bear on the question.", {
      query: { type: "string", description: "The question, in a sentence" },
    }, ["query"]),
    tool("memory", "keep_document", "Keeps a long piece of reference (a handbook, a price list, how a process works, an attached file's text, or a public link) in the workspace's knowledge, where look_up finds it. Use it when the person asks to keep it or it is clearly reference material, then say it is in Memory under Knowledge. Each agent, app and automation sees only the documents it is given.", {
      title: { type: "string", description: "A short name, e.g. \"Operations handbook\"" },
      content: { type: "string", description: "The whole text (leave out when giving a url)" },
      url: { type: "string", description: "A public https link to read instead of content" },
      chat: { type: "string", description: "This chat's id" },
    }, ["title"]),
  ],
  prompt,
} satisfies Feature
