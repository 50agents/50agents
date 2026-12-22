// A kind's own face (KindScreens.Face): AgentFace draws it for that kind, and the crew member for every other.
import { test } from "node:test"
import assert from "node:assert/strict"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { AgentFace, setKindFaces } from "../face"

test("AgentFace draws a kind's own face when it has one, else the crew member", () => {
  setKindFaces(kind => kind === "app" ? ({ a, size }) => h("i", { "data-own": a.name, "data-size": size }) : undefined)
  const app = renderToStaticMarkup(h(AgentFace, { a: { kind: "app", crew: "writer", face: "ai", name: "Leads" }, size: 30 }))
  assert.match(app, /data-own="Leads"/); assert.match(app, /data-size="30"/)
  const normal = renderToStaticMarkup(h(AgentFace, { a: { kind: "agent", crew: "writer", face: "ai", name: "Mail" }, size: 30 }))
  assert.doesNotMatch(normal, /data-own/); assert.ok(normal.length > 0)
  setKindFaces(() => undefined)
})

test("faces: a group of one stands between two dormant members; an automation wears a loop badge", async () => {
  const { Group, Face } = await import("@/face")
  const one = renderToStaticMarkup(h(Group, { crew: [{ id: "writer", name: "Leads", kind: "ai" }], size: 30 }))
  assert.equal((one.match(/<svg/g) ?? []).length, 3)
  assert.equal((one.match(/class="face sleep"/g) ?? []).length, 2)
  assert.doesNotMatch(one, /class="loop"/) // fillers are plain blobs
  assert.match(renderToStaticMarkup(h(Face, { m: { id: "keeper", name: "Invoices", kind: "flow" }, size: 22 })), /class="loop"/)
  assert.doesNotMatch(renderToStaticMarkup(h(Face, { m: { id: "writer", name: "Mail", kind: "ai" }, size: 22 })), /class="loop"/)
})
