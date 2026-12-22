import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "files-"))
const { saveFile, fileMeta, fileUrl, fileUrlUntil, attachmentsFor, serveFile, kindOf, allowed, sweepFiles, servedAs, deleteFile } = await import("./files")

test("a saved file is served only with a fresh, matching signature", async () => {
  const f = saveFile("note.webm", "audio/webm", Buffer.from("voice"))
  assert.equal(f.kind, "audio")
  const u = new URL(fileUrl(f.id))
  const ok = await serveFile.request(`/${f.id}${u.search}`)
  assert.equal(ok.status, 200); assert.equal(await ok.text(), "voice"); assert.equal(ok.headers.get("content-type"), "audio/webm")
  const bad = await serveFile.request(`/${f.id}?e=${u.searchParams.get("e")}&s=wrongwrongwrongwrongwrongwrongwr`)
  assert.equal(bad.status, 404)
  const old = new URL(fileUrl(f.id, -1000))
  assert.equal((await serveFile.request(`/${f.id}${old.search}`)).status, 404)
  assert.equal((await serveFile.request(`/../../etc/passwd${u.search}`)).status, 404)
})

test("attachments carry the kind viaSocket expects and skip unknown ids", () => {
  const p = saveFile("brief.pdf", "application/pdf", Buffer.from("%PDF"))
  const a = attachmentsFor([p.id, "f-00000000-0000-0000-0000-000000000000", "nope"])
  assert.equal(a.length, 1); assert.equal(a[0].type, "pdf"); assert.match(a[0].url, /\/files\/f-/)
  assert.equal(kindOf("image/png"), "image"); assert.equal(kindOf("application/vnd.ms-excel", "a.xls"), "file")
  assert.ok(allowed("", "leads.xlsx")); assert.ok(!allowed("application/x-msdownload", "run.exe"))
})

test("files older than 30 days are swept", () => {
  const f = saveFile("old.txt", "text/plain", Buffer.from("x"))
  assert.equal(sweepFiles(Date.now() + 31 * 24 * 3600_000) >= 1, true)
  assert.equal(fileMeta(f.id), null)
})

test("an upload that could run in a page is never served as one: html and SVG as a download, never sniffed (stage 9 check)", async () => {
  const serve = async (name: string, type: string) => { const f = saveFile(name, type, Buffer.from("<script>alert(1)</script>")); return serveFile.request(`/${f.id}${new URL(fileUrl(f.id)).search}`) }
  for (const [name, type] of [["x.html", "text/html"], ["x.svg", "image/svg+xml"], ["x.xml", "application/xml"], ["x.js", "text/javascript"]]) {
    const r = await serve(name, type)
    assert.equal(r.headers.get("content-type"), "application/octet-stream", type)
    assert.equal(r.headers.get("content-disposition"), "attachment", type)
    assert.equal(r.headers.get("x-content-type-options"), "nosniff", type)
    assert.match(r.headers.get("content-security-policy") ?? "", /sandbox/, type)
  }
  const txt = await serve("notes.txt", "text/plain")
  assert.equal(txt.headers.get("content-type"), "text/plain; charset=utf-8"); assert.equal(txt.headers.get("content-disposition"), null); assert.equal(txt.headers.get("x-content-type-options"), "nosniff")
  const pic = await serve("p.png", "image/png")
  assert.equal(pic.headers.get("content-type"), "image/png"); assert.equal(pic.headers.get("content-disposition"), null)
  assert.deepEqual(servedAs("text/csv"), { type: "text/csv", inline: false })
  // Office files keep their type (viaSocket reads them by it), still as a download; a lookalike with +xml or html is not one
  for (const t of ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/vnd.openxmlformats-officedocument.presentationml.presentation"]) assert.deepEqual(servedAs(t), { type: t, inline: false })
  assert.deepEqual(servedAs("application/vnd.openxmlformats-officedocument.x+xml"), { type: "application/octet-stream", inline: false })
  assert.deepEqual(servedAs("application/vnd.openxmlformats-officedocument.html"), { type: "application/octet-stream", inline: false })
  assert.deepEqual(servedAs("weird type!"), { type: "application/octet-stream", inline: false })
  assert.deepEqual(servedAs("Application/PDF"), { type: "application/pdf", inline: true })
})

// P137 (28 Nov, Testing 16): viaSocket keeps an attachment's link in the thread and hands it to the model again on every
// later message; when the link died after an hour, every message in that chat failed with "Error while downloading file".
test("an AI attachment's link lasts as long as the file, so later messages in its chat still work (P137)", async () => {
  const f = saveFile("photo.png", "image/png", Buffer.from("png"))
  const u = new URL(attachmentsFor([f.id])[0].url)
  assert.ok(Number(u.searchParams.get("e")) >= Date.parse(f.at) + 30 * 24 * 3600_000 - 1000, "signed until the file's own end")
  const real = Date.now
  try {
    Date.now = () => real() + 7 * 24 * 3600_000 // a week later, as viaSocket fetches it again for a new message
    assert.equal((await serveFile.request(`/${f.id}${u.search}`)).status, 200)
  } finally { Date.now = real }
  const stripped = new URLSearchParams(u.search); stripped.delete("v")
  assert.equal((await serveFile.request(`/${f.id}?${stripped}`)).status, 404, "a new link with its version taken off is not an old one")
})

test("a link made before the fix (no version) is served while the file is kept, never another workspace's (P137)", async () => {
  const { createHmac } = await import("node:crypto")
  const { VS } = await import("./env")
  const W = await import("./workspace")
  const f = saveFile("sheet.csv", "text/csv", Buffer.from("a,b"))
  const w = W.ws().id, exp = Date.now() - 20 * 3600_000 // made yesterday for an hour
  const sig = (wid: string) => createHmac("sha256", VS.secret || "local").update(`50agents:file:${wid}:${f.id}:${exp}`).digest("base64url").slice(0, 32)
  const old = `/${f.id}?w=${encodeURIComponent(w)}&e=${exp}&s=${sig(w)}`
  assert.equal((await serveFile.request(old)).status, 200)
  assert.equal((await serveFile.request(`${old}&v=2`)).status, 404, "an old link can't pass as a new one")
  assert.equal((await serveFile.request(`/${f.id}?w=${encodeURIComponent(w)}&e=${exp}&s=wrongwrongwrongwrongwrongwrongwr`)).status, 404)
  sweepFiles(Date.now() + 31 * 24 * 3600_000)
  assert.equal((await serveFile.request(old)).status, 404, "gone once the file is swept")
})

// The P137 review (28 Nov): a link's own rules, the 30 days for every kind of link, and a delete that kills the link.
const later = async <T,>(ms: number, fn: () => Promise<T>) => { const real = Date.now; Date.now = () => real() + ms; try { return await fn() } finally { Date.now = real } }
const oldLink = async (id: string, exp: number) => {
  const { createHmac } = await import("node:crypto"), { VS } = await import("./env"), W = await import("./workspace")
  const w = W.ws().id
  return `/${id}?w=${encodeURIComponent(w)}&e=${exp}&s=${createHmac("sha256", VS.secret || "local").update(`50agents:file:${w}:${id}:${exp}`).digest("base64url").slice(0, 32)}`
}

test("a new link holds to its time and its own signature, and dies with the sweep", async () => {
  const f = saveFile("v.webm", "audio/webm", Buffer.from("v"))
  const u = new URL(fileUrl(f.id, 10 * 60_000))
  assert.equal((await serveFile.request(`/${f.id}${u.search}`)).status, 200)
  assert.equal(await later(11 * 60_000, async () => (await serveFile.request(`/${f.id}${u.search}`)).status), 404, "refused after its e")
  const wrong = new URLSearchParams(u.search); wrong.set("s", "x".repeat(32))
  assert.equal((await serveFile.request(`/${f.id}?${wrong}`)).status, 404, "a wrong v2 signature")
  const ai = new URL(attachmentsFor([f.id])[0].url)
  sweepFiles(Date.now() + 31 * 24 * 3600_000)
  assert.equal((await serveFile.request(`/${f.id}${ai.search}`)).status, 404, "v2 after the sweep")
})

test("past 30 days a file is refused on every kind of link even when no sweep ran", async () => {
  const f = saveFile("quiet.png", "image/png", Buffer.from("p"))
  const ai = new URL(attachmentsFor([f.id])[0].url), old = await oldLink(f.id, Date.now() - 3600_000)
  assert.equal((await serveFile.request(`/${f.id}${ai.search}`)).status, 200)
  assert.equal((await serveFile.request(old)).status, 200)
  await later(31 * 24 * 3600_000, async () => {
    assert.ok(fileMeta(f.id), "not swept: the file is still on disk")
    assert.equal((await serveFile.request(`/${f.id}${ai.search}`)).status, 404, "an AI link past the file's 30 days")
    assert.equal((await serveFile.request(old)).status, 404, "an old link past the file's 30 days")
  })
})

test("a deleted file's links return 404", async () => {
  const f = saveFile("gone.pdf", "application/pdf", Buffer.from("%PDF"))
  const ai = new URL(attachmentsFor([f.id])[0].url), old = await oldLink(f.id, Date.now() - 3600_000)
  assert.equal(deleteFile(f.id), true); assert.equal(deleteFile("../etc/passwd"), false)
  assert.equal((await serveFile.request(`/${f.id}${ai.search}`)).status, 404)
  assert.equal((await serveFile.request(old)).status, 404)
  assert.equal(fileMeta(f.id), null)
})

// Kept files (apps B3): an app's record files live as long as the record, so the sweep and the 30 days pass them by.
test("a kept file skips the sweep; an old unkept one is still swept", () => {
  const k = saveFile("contract.pdf", "application/pdf", Buffer.from("%PDF"), { keep: true })
  const u = saveFile("old2.txt", "text/plain", Buffer.from("x"))
  assert.equal(fileMeta(k.id)?.keep, true); assert.equal(fileMeta(u.id)?.keep, undefined)
  sweepFiles(Date.now() + 400 * 24 * 3600_000)
  assert.ok(fileMeta(k.id), "kept file survives"); assert.equal(fileMeta(u.id), null, "unkept file swept")
  deleteFile(k.id)
})

test("a kept file is served past 30 days on a valid link, never past the link's own time, and 404s once deleted", async () => {
  const k = saveFile("photo.jpg", "image/jpeg", Buffer.from("jpg"), { keep: true })
  await later(60 * 24 * 3600_000, async () => {
    const u = new URL(fileUrl(k.id))
    assert.equal((await serveFile.request(`/${k.id}${u.search}`)).status, 200)
    assert.equal(await later(2 * 3600_000, async () => (await serveFile.request(`/${k.id}${u.search}`)).status), 404, "the link's own hour still applies")
    deleteFile(k.id)
    assert.equal((await serveFile.request(`/${k.id}${u.search}`)).status, 404)
  })
})

test("attachmentsFor on a kept file gives a link that outlives 30 days and dies with deleteFile", async () => {
  const k = saveFile("plan.pdf", "application/pdf", Buffer.from("%PDF"), { keep: true })
  const u = new URL(attachmentsFor([k.id])[0].url)
  assert.ok(Number(u.searchParams.get("e")) > Date.now() + 365 * 24 * 3600_000, "signed years ahead")
  assert.equal(await later(90 * 24 * 3600_000, async () => (await serveFile.request(`/${k.id}${u.search}`)).status), 200)
  deleteFile(k.id)
  assert.equal((await serveFile.request(`/${k.id}${u.search}`)).status, 404)
})

test("fileUrlUntil gives the same link for the same end and holds to that end", async () => {
  const k = saveFile("p.png", "image/png", Buffer.from("p"), { keep: true }), exp = Date.now() + 3600_000
  assert.equal(fileUrlUntil(k.id, exp), fileUrlUntil(k.id, exp))
  const u = new URL(fileUrlUntil(k.id, exp))
  assert.equal((await serveFile.request(`/${k.id}${u.search}`)).status, 200)
  assert.equal(await later(2 * 3600_000, async () => (await serveFile.request(`/${k.id}${u.search}`)).status), 404)
  deleteFile(k.id)
})

test("a server with no viaSocket secret makes no file links and serves none (no stand-in key off this computer)", async () => {
  const { execFileSync } = await import("node:child_process")
  const run = (host: string) => execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
    const f = await import("./src/server/files.ts")
    const { createHmac } = await import("node:crypto")
    const saved = f.saveFile("a.txt", "text/plain", Buffer.from("x"))
    let made = "made"; try { f.fileUrl(saved.id) } catch { made = "refused" }
    const exp = Date.now() + 60000, w = "legacy"
    const forged = createHmac("sha256", "local").update("50agents:file:" + w + ":" + saved.id + ":" + exp + ":2").digest("base64url").slice(0, 32)
    const r = await f.serveFile.request("/" + saved.id + "?w=" + w + "&e=" + exp + "&v=2&s=" + forged)
    console.log(made, r.status)`], { env: { ...process.env, HOST: host, VIASOCKET_EMBED_SECRET: "", APP_NAME: "", AUTH_MODE: "password", OWNER_EMAIL: "", DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), "files-host-")) }, encoding: "utf8" }).trim().split("\n").pop()
  assert.match(run("0.0.0.0")!, /^refused 404$/)
  assert.match(run("127.0.0.1")!, /^made /)
})
