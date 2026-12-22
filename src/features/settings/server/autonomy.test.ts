// Autonomy on a throwaway database: what kind of change an action is, the person's switch, Chief's proposal waiting in
// Needs you, and only the person's yes applying it.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { CHIEF } from "@/lib/product"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "settings-autonomy-"))
const { migrate } = await import("@/server/db")
const settings = (await import("../server")).default
const S = await import("../server")
const { depsForTest } = await import("./deps")
migrate("settings", settings.migrations!)

const opened: { title: string; payload: unknown; choices: { id: string }[] }[] = [], receipts: string[] = []
depsForTest({
  needs: { openNeed: i => (opened.push(i as never), `need-${opened.length}`) },
  activity: { receipt: r => void receipts.push(r.what) },
  agents: { getAgent: id => (id === "agent-mail1" ? { id, name: "Morning mail", kind: "agent" } : id === "agent-flow1" ? { id, name: "Client ping", kind: "automation" } : id === "agent-web1" ? { id, name: "Price watch", kind: "browser" } : undefined) },
})
const post = (p: string, body: unknown, api = settings.api!) => api.request(p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })

test("an action's key says what kind of change it is; money and access win wherever they appear", () => {
  assert.equal(S.actKindOf("Search_Email_Messages"), "read")
  assert.equal(S.actKindOf("Send_Email"), "outside")
  assert.equal(S.actKindOf("Send_Email", { toSelf: true }), "to_you")
  assert.equal(S.actKindOf("Create_Draft"), "change")
  assert.equal(S.actKindOf("addLabel"), "change")
  assert.equal(S.actKindOf("Delete_Row"), "delete")
  assert.equal(S.actKindOf("Create_Refund"), "money")
  assert.equal(S.actKindOf("Share_File"), "access")
})

test("everyone asks first until the person changes it; reading is always alone", () => {
  assert.equal(S.actsAlone("chief", "read"), true)
  for (const k of S.ACT_KINDS) assert.equal(S.actsAlone("chief", k), false)
})

test("the person's switch applies at once, with a receipt; a bad owner or kind is refused", async () => {
  assert.equal((await post("/autonomy/chief", { kind: "change", alone: true })).status, 200)
  assert.equal(S.actsAlone("chief", "change"), true)
  assert.equal(S.actsAlone("agent-mail1", "change"), false, "one agent's rule is its own")
  assert.match(receipts.at(-1)!, new RegExp(`Let ${CHIEF} change things alone`))
  assert.equal((await post("/autonomy/chief", { kind: "fly", alone: true })).status, 400)
  assert.equal((await post("/autonomy/agent-nobody", { kind: "change", alone: true })).status, 404)
  assert.equal((await post("/autonomy/chief", { kind: "change", alone: false })).status, 200)
  assert.equal(S.actsAlone("chief", "change"), false)
})

test("Chief proposes, Needs you holds it, only yes applies", async () => {
  const r = await (await post("/settings", { action: "propose", agent: "agent-mail1", kind: "delete", alone: true }, settings.hooks!)).json() as { askedThePerson: boolean; id: string }
  assert.equal(r.askedThePerson, true)
  assert.equal(S.actsAlone("agent-mail1", "delete"), false, "a proposal changes nothing")
  const item = opened.at(-1)!
  assert.match(item.title, /Morning mail delete/)
  for (const choice of ["no", "dismissed"]) {
    await settings.onNeed!({ id: r.id, kind: "autonomy", choice, fields: {}, payload: item.payload })
    assert.equal(S.actsAlone("agent-mail1", "delete"), false)
  }
  await settings.onNeed!({ id: r.id, kind: "autonomy", choice: "yes", fields: {}, payload: item.payload })
  assert.equal(S.actsAlone("agent-mail1", "delete"), true)
  const bad = await (await post("/settings", { action: "propose", agent: "agent-x", kind: "delete" }, settings.hooks!)).json() as { ok: boolean }
  assert.equal(bad.ok, false)
  const read = await (await post("/settings", {}, settings.hooks!)).json() as { autonomy: { agents: Record<string, string> } }
  assert.match(read.autonomy.agents["agent-mail1"], /delete/)
  S.forgetAutonomy("agent-mail1")
  assert.equal(S.actsAlone("agent-mail1", "delete"), false)
})

test("P18: automations and browser agents do not read the switches, so they cannot be set, and say how they work", async () => {
  const flow = await post("/autonomy/agent-flow1", { kind: "change", alone: true })
  assert.equal(flow.status, 400); assert.match(((await flow.json()) as { error: string }).error, /fixed rule/)
  const web = await post("/autonomy/agent-web1", { kind: "outside", alone: true })
  assert.equal(web.status, 400); assert.match(((await web.json()) as { error: string }).error, /always ask before submitting/)
  const tool = await (await post("/settings", { action: "propose", agent: "agent-flow1", kind: "change", alone: true }, settings.hooks!)).json() as { ok: boolean; why: string }
  assert.equal(tool.ok, false); assert.match(tool.why, /fixed rule/)
  assert.equal((await post("/autonomy/agent-mail1", { kind: "change", alone: true })).status, 200, "an AI agent still can")
  await post("/autonomy/agent-mail1", { kind: "change", alone: false })
})
