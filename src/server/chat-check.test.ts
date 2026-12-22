// The operator's chat check (28 Nov, Testing 16's "No answer came back"): operators only, and the socket's state is
// flags and counts, never a pass or a channel name.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "chatcheck-"))
const W = await import("./workspace")
const { LiveSocket } = await import("./rtlayer")
const { liveState } = await import("./ai")
const { chatCheck } = await import("./chat-check")

test("the chat check is for operators only, and checks its ids", async () => {
  const w = W.createWorkspace("cc-a", "A", false)
  const owner = { id: "p1", name: "O", email: "o@acme.test", role: "Owner" as const }
  const r = await W.inWorkspace(w, owner, () => chatCheck.request(`/chat-check/${w.id}/chief-abc123`))
  assert.equal(r.status, 403, "a workspace Owner is not an operator")
  process.env.OPERATOR_EMAILS = "op@50agents.test"
  const op = { ...owner, id: "op", email: "op@50agents.test" }
  assert.equal((await W.inWorkspace(w, op, () => chatCheck.request(`/chat-check/${w.id}/not-a-chat`))).status, 404)
  assert.equal((await W.inWorkspace(w, op, () => chatCheck.request(`/chat-check/w-0/chief-abc123`))).status, 404)
  delete process.env.OPERATOR_EMAILS
})

test("a socket's state is flags and counts only", async () => {
  const made: { readyState: number; onopen: (() => void) | null }[] = []
  const s = new LiveSocket(() => "wss://x/?token=secret", { make: () => { const ws = { readyState: 0, onopen: null, onmessage: null, onclose: null, send() {}, close() {} }; made.push(ws); return ws } })
  s.on("prefix_chief-1", () => {})
  await new Promise(r => setTimeout(r, 5))
  const st = s.state()
  assert.equal(st.open, false); assert.equal(st.connecting, true); assert.equal(st.channels, 1); assert.equal(st.listening, 1)
  assert.ok(!JSON.stringify(st).includes("secret") && !JSON.stringify(st).includes("chief-1"))
  s.close()
  assert.equal(await liveState("nobody"), null, "no socket for a user: null")
})
