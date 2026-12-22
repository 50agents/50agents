// P154 (30 Nov): the run prompt's own widget example named a prop the widget does not read ("subtitle" where the list reads
// "sub"), so every line an AI agent wrote under a list item was dropped. Every example widget in the run prompt must use only
// props its widget's schema has, and give every prop the schema requires.
import { test } from "node:test"
import assert from "node:assert/strict"
import { CORE } from "./core"
import { SCHEMAS } from "@/widgets/schemas"

test("every widget example in the AI agent's run prompt uses props its widget reads", () => {
  const blocks = [...CORE.matchAll(/```widget\s*([\s\S]*?)```/g)].map(m => JSON.parse(m[1]) as { type: string; props: Record<string, unknown> })
  assert.ok(blocks.length > 0, "the prompt shows at least one example")
  for (const b of blocks) {
    const s = SCHEMAS.find(x => x.type === b.type)
    assert.ok(s, `example of an unknown widget: ${b.type}`)
    const p = s!.props as { required?: string[]; properties?: Record<string, { items?: { properties?: Record<string, unknown>; required?: string[] } }> }
    for (const k of Object.keys(b.props)) assert.ok(k in (p.properties ?? {}), `${b.type}: "${k}" is not one of its props`)
    for (const k of p.required ?? []) assert.ok(k in b.props, `${b.type}: required "${k}" missing`)
    // one level down: the items of an array prop (a list's items, a stats card's items)
    for (const [k, v] of Object.entries(b.props)) {
      const item = p.properties?.[k]?.items
      if (!Array.isArray(v) || !item?.properties) continue
      for (const it of v as Record<string, unknown>[]) {
        for (const ik of Object.keys(it)) assert.ok(ik in item.properties, `${b.type}.${k}[]: "${ik}" is not read (it has ${Object.keys(item.properties).join(", ")})`)
        for (const ik of item.required ?? []) assert.ok(ik in it, `${b.type}.${k}[]: required "${ik}" missing`)
      }
    }
  }
})
