// Files people give Chief or an agent (a voice note, a PDF, a sheet), for viaSocket's AI to read.
// viaSocket's ai.send takes `attachments` by a public https URL, but the app is behind the password, so each file is
// served at /files/<id> only with a short-lived signature: `fileUrl(id)` makes one, `attachmentsFor(ids)` makes the
// attachments for a send. Uploads go to POST /api/files (behind the password). Files live under the workspace's folder (DATA_DIR/files, or DATA_DIR/ws/<id>/files) for
// 30 days, unless saved with `keep` (an app's record files, apps B3): a kept file stays until `deleteFile` removes it.
// A local run's URL is http://localhost, which viaSocket cannot fetch: test the AI side on the hosted app.
import fs from "node:fs"
import path from "node:path"
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto"
import { Hono } from "hono"
import type { AiAttachment } from "viasocket-apps"
import { LOCAL_RUN, PUBLIC_URL, VS } from "./env"
import { DATA_DIR, getWorkspace, ws, type Workspace } from "./workspace"

// Each workspace keeps its own files (auth): DATA_DIR/files for the legacy one, DATA_DIR/ws/<id>/files for the rest.
const dirOf = (w: Workspace) => path.join(DATA_DIR, w.dir, "files")
const dir = () => dirOf(ws())
export const MAX_BYTES = 25 * 1024 * 1024
const KEEP_MS = 30 * 24 * 3600_000
const ID = /^f-[0-9a-f-]{36}$/

type Meta = { id: string; name: string; type: string; size: number; at: string; keep?: boolean }
// A kept file's AI link: it lasts as long as the file, which has no end of its own (only deleteFile ends it), so it is signed far
// ahead (10 years) rather than for 30 days; deleteFile still kills it at once (P137).
const KEPT_LINK_MS = 10 * 365 * 24 * 3600_000
const expired = (m: Meta, now: number) => !m.keep && !(Date.parse(m.at) + KEEP_MS >= now)
export type StoredFile = Meta & { kind: NonNullable<AiAttachment["type"]> }

/** What viaSocket calls the file: audio, image, video, pdf, or any other document. */
export function kindOf(type: string, name = ""): NonNullable<AiAttachment["type"]> {
  if (type.startsWith("audio/")) return "audio"
  if (type.startsWith("image/")) return "image"
  if (type.startsWith("video/")) return "video"
  if (type === "application/pdf" || /\.pdf$/i.test(name)) return "pdf"
  return "file"
}

/** The types people may give: voice notes, pictures, short videos, PDFs, sheets, documents and text. */
export function allowed(type: string, name = "") {
  return /^(audio|image|video)\//.test(type) || type === "application/pdf" || type.startsWith("text/")
    || /officedocument|ms-excel|msword|opendocument|json|csv/.test(type) || /\.(pdf|csv|tsv|txt|md|docx?|xlsx?|pptx?|json)$/i.test(name)
}

// `v` (signed, since 28 Nov): a link made after the no-answer fix. A link without it was made before, when every link lasted
// an hour; those still sit in viaSocket's threads (P137).
// A server never signs with a stand-in key: with no viaSocket secret it makes no links and serves none. "local" is only for
// a run on this computer (loopback, not hosted), whose links nobody else can reach; a server on 0.0.0.0 (Docker) or hosted
// with no secret would otherwise sign with a key anyone can read in this file.
const KEY = VS.secret || (LOCAL_RUN ? "local" : "")
const sign = (w: string, id: string, exp: number, v?: string) => { if (!KEY) throw new Error("no key to sign file links"); return createHmac("sha256", KEY).update(`50agents:file:${w}:${id}:${exp}${v ? `:v${v}` : ""}`).digest("base64url").slice(0, 32) }
const V = "2"
const sameSig = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

/** A public URL for the file that works for `ttlMs` (default 1 hour): a voice note's playback, a one-off read. */
export function fileUrl(id: string, ttlMs = 3600_000) { return urlUntil(id, Date.now() + ttlMs) }
/** A public URL for the file that works until `exp` (ms). The same file and `exp` give the same URL, so a caller that rounds `exp`
 *  (an app's record files, to the hour) keeps the link steady while it lasts. */
export function fileUrlUntil(id: string, exp: number) { return urlUntil(id, exp) }
const urlUntil = (id: string, exp: number) => {
  const w = ws().id
  return `${PUBLIC_URL}/files/${id}?w=${encodeURIComponent(w)}&e=${exp}&v=${V}&s=${sign(w, id, exp, V)}`
}

export function fileMeta(id: string): StoredFile | null {
  if (!ID.test(id)) return null
  try { const m = JSON.parse(fs.readFileSync(path.join(dir(), `${id}.json`), "utf8")) as Meta; return { ...m, kind: kindOf(m.type, m.name) } } catch { return null }
}

/** The attachments for an AI send (viaSocket takes up to 10); unknown ids are left out. Each link lasts as long as the file is
 *  kept (30 days), never an hour: viaSocket keeps the link in the thread and hands every earlier attachment to the model again
 *  on every later message, so a dead link fails each one ("Error while downloading file. Upstream status code: 404"; P137). */
export function attachmentsFor(ids: string[], now = Date.now()): AiAttachment[] {
  return ids.slice(0, 10).map(fileMeta).filter((m): m is StoredFile => !!m)
    .map(m => ({ url: urlUntil(m.id, m.keep ? now + KEPT_LINK_MS : Math.max((Date.parse(m.at) || now) + KEEP_MS, now + 3600_000)), type: m.kind }))
}

/** Keeps one file; returns what it stored. Exported for tests and server-side callers. `keep`: never swept and served while it
 *  exists (an app's record files); its owner removes it with deleteFile. */
export function saveFile(name: string, type: string, bytes: Buffer, opts?: { keep?: boolean }): StoredFile {
  const DIR = dir()
  fs.mkdirSync(DIR, { recursive: true })
  const id = `f-${randomUUID()}`
  fs.writeFileSync(path.join(DIR, id), bytes)
  const meta: Meta = { id, name: name.slice(0, 200), type, size: bytes.length, at: new Date().toISOString(), ...(opts?.keep ? { keep: true } : {}) }
  fs.writeFileSync(path.join(DIR, `${id}.json`), JSON.stringify(meta))
  return { ...meta, kind: kindOf(type, name) }
}

/** Removes one file and its record (a delete must kill its link: P137 review). Unknown or bad ids do nothing. */
export function deleteFile(id: string) {
  if (!ID.test(id)) return false
  const DIR = dir(), had = fs.existsSync(path.join(DIR, `${id}.json`))
  fs.rmSync(path.join(DIR, id), { force: true }); fs.rmSync(path.join(DIR, `${id}.json`), { force: true })
  return had
}

/** Removes files older than 30 days (never a kept one). The timer runs it for every workspace (and an upload for its own). */
export function sweepFiles(now = Date.now()) {
  const DIR = dir()
  if (!fs.existsSync(DIR)) return 0
  let gone = 0
  for (const f of fs.readdirSync(DIR)) if (f.endsWith(".json")) {
    const m = fileMeta(f.slice(0, -5))
    if (m && !m.keep && now - Date.parse(m.at) > KEEP_MS) { fs.rmSync(path.join(DIR, m.id), { force: true }); fs.rmSync(path.join(DIR, f), { force: true }); gone++ }
  }
  return gone
}

/** POST /api/files (behind the password): multipart field `file`. Answers the stored file (no URL: ask for one per send). */
export const upload = new Hono().post("/", async c => {
  const body = await c.req.parseBody().catch(() => null)
  const f = body?.file
  if (!(f instanceof File)) return c.json({ error: "Send the file in a field named file." }, 400)
  if (f.size > MAX_BYTES) return c.json({ error: "That file is over 25 MB." }, 413)
  const type = f.type || "application/octet-stream"
  if (!allowed(type, f.name)) return c.json({ error: "That kind of file can't be read. Try audio, a picture, a PDF, a sheet or a document." }, 415)
  try { sweepFiles() } catch { /* a sweep's failure never blocks an upload */ }
  return c.json(saveFile(f.name || "file", type, Buffer.from(await f.arrayBuffer())))
})

/** How a stored file is served: a picture (not SVG), audio, video, a PDF or plain text inline with its own type; anything else
 *  (html, SVG, xml, scripts, office files, json, csv) as a download, its type kept only when it cannot run in a page. */
export function servedAs(type: string): { type: string; inline: boolean } {
  const t = type.toLowerCase().split(";")[0].trim()
  if (/^(image\/(png|jpe?g|gif|webp|heic|heif|avif|bmp)|audio\/[\w.+-]+|video\/[\w.+-]+|application\/pdf)$/.test(t)) return { type: t, inline: true }
  if (t === "text/plain") return { type: "text/plain; charset=utf-8", inline: true }
  // An Office file (docx, xlsx, pptx) keeps its type so viaSocket still reads it: its name has "xml" in it but it is a zip that
  // no browser runs. Matched whole, so a type that only contains the word is still caught below.
  if (/^application\/vnd\.openxmlformats-officedocument\.[\w.-]+$/.test(t) && !/html|svg|javascript|ecmascript/.test(t)) return { type: t, inline: false }
  if (/html|svg|xml|javascript|ecmascript/.test(t)) return { type: "application/octet-stream", inline: false }
  return { type: /^[\w.+-]+\/[\w.+-]+$/.test(t) ? t : "application/octet-stream", inline: false }
}

/** GET /files/:id?e=&s= (public, signed): what viaSocket fetches. */
export const serveFile = new Hono().get("/:id", c => {
  const id = c.req.param("id"), exp = Number(c.req.query("e")), s = c.req.query("s") ?? "", wid = c.req.query("w") ?? "", v = c.req.query("v")
  // The signature binds the workspace: one workspace's link never reads another's file.
  const w = getWorkspace(wid)
  if (!w || !ID.test(id) || !exp) return c.text("not found", 404)
  // A link made since 28 Nov (signed with its version) holds to its time. One made before has no version and cannot be made
  // any more: those were AI attachments viaSocket keeps in its threads and sends again on every message, so they are served
  // while the file is kept, or each of those chats fails every message from then on (P137, Testing 16).
  let ok = false
  try { ok = v === V ? exp >= Date.now() && sameSig(s, sign(w.id, id, exp, V)) : v === undefined && sameSig(s, sign(w.id, id, exp)) } catch { /* no key */ }
  if (!ok) return c.text("not found", 404)
  const DIR = dirOf(w)
  const m = (() => { try { return JSON.parse(fs.readFileSync(path.join(DIR, `${id}.json`), "utf8")) as Meta } catch { return null } })()
  // past its 30 days it is gone for every link, swept yet or not (a quiet workspace's sweep may not have run); a kept file has
  // no 30 days, only its link's own time
  if (!m || expired(m, Date.now())) return c.text("not found", 404)
  const safe = servedAs(m.type)
  c.header("content-type", safe.type)
  if (!safe.inline) c.header("content-disposition", "attachment")
  // never sniffed into something that runs (stage 9 security check, 22 Nov: a stored text/html or SVG upload served on our own
  // domain with its own type would run its script there for anyone holding a leaked signed link)
  c.header("x-content-type-options", "nosniff")
  if (!/^(image|audio|video)\/|^application\/pdf$/.test(safe.type)) c.header("content-security-policy", "default-src 'none'; sandbox") // media and PDFs keep the browser's own viewer
  c.header("cache-control", "private, no-store")
  return c.body(fs.readFileSync(path.join(DIR, id)))
})
