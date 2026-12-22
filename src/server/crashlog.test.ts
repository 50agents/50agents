// Our own crash log (22 Nov): survives restarts in DATA_DIR, keeps the last ENTRIES lines, records the previous run's last
// memory sample at start, and keeps error kinds and stack frames, never what an error message carried after its first line.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "crashlog-"))

test("a start records the previous run's last sample; the log keeps the last 200; errors keep no content past their first line", async () => {
  const C = await import("./crashlog")
  C.tick(new Date("2026-11-22T02:29:00Z")) // the last sample before a restart
  const t = C.start({ every: 3_600_000 }); clearInterval(t)
  const boot = C.read().entries.at(-1)!
  assert.equal(boot.kind, "boot")
  assert.equal((boot.previous as { at: string }).at, "2026-11-22T02:29:00.000Z", "the run before shows how it was just before it stopped")
  const err = new Error("could not parse\nFrom: ravi@northwind.example Subject: my secret order")
  const kept = C.errorText(err)
  assert.match(kept.error, /^Error: could not parse$/)
  assert.doesNotMatch(JSON.stringify(kept), /ravi|secret/)
  assert.match(kept.stack ?? "", /^at /)
  for (let i = 0; i < 260; i++) C.note({ kind: "rejection", error: `e${i}` })
  const { entries } = C.read()
  assert.ok(entries.length <= C.ENTRIES)
  assert.equal(entries.at(-1)!.error, "e259")
})

test("a rejection value that cannot be made a string is still noted, and noting never throws", async () => {
  const C = await import("./crashlog")
  const odd = { toString() { throw new Error("no") }, [Symbol.toPrimitive]() { throw new Error("no") } }
  assert.doesNotThrow(() => C.note({ kind: "rejection", err: odd }))
  assert.equal(C.read().entries.at(-1)!.error, "unknown")
})

test("P154: a screen reports a card it could not draw; 2 KB at most, 30 a minute, kind 'widget'", async () => {
  const C = await import("./crashlog")
  const post = (body: string) => C.crashLog.request("/widget-fallback", { method: "POST", headers: { "content-type": "application/json" }, body })
  const r = await post(JSON.stringify({ type: "list", why: "missing prop", missing: ["items"], where: "/agents/:id", shape: { rows: { array: 2 } }, kind: "boot" }))
  assert.equal(r.status, 200)
  const last = C.read().entries.at(-1)!
  assert.equal(last.kind, "widget", "a sender cannot pick another kind")
  assert.equal(last.type, "list"); assert.deepEqual(last.missing, ["items"])
  assert.equal((await post("x".repeat(2049))).status, 400)
  assert.equal((await post("[1,2]")).status, 400)
  let kept = 0
  for (let i = 0; i < 40; i++) if (((await (await post(JSON.stringify({ type: "t", why: "crashed", i }))).json()) as { kept?: boolean }).kept) kept++
  assert.ok(kept <= 30, `kept ${kept} in one minute`)
})

test("D385: a screen reports why a voice note failed; 2 KB at most, 30 a minute, kind 'voice', a sender cannot pick another kind", async () => {
  const C = await import("./crashlog")
  const post = (body: string) => C.crashLog.request("/voice-report", { method: "POST", headers: { "content-type": "application/json" }, body })
  const r = await post(JSON.stringify({ step: "recognition", code: "network", brand: "Chromium/120", kind: "boot", at: "x" }))
  assert.equal(r.status, 200)
  const last = C.read().entries.at(-1)!
  assert.equal(last.kind, "voice"); assert.equal(last.step, "recognition"); assert.equal(last.code, "network")
  assert.notEqual(last.at, "x")
  assert.equal((await post("x".repeat(2049))).status, 400)
  assert.equal((await post("[1]")).status, 400)
  let kept = 0
  for (let i = 0; i < 40; i++) if (((await (await post(JSON.stringify({ step: "t", i }))).json()) as { kept?: boolean }).kept) kept++
  assert.ok(kept <= 30, `kept ${kept} in one minute`)
})
