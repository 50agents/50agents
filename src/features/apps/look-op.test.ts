// Apps: the app's look through the chat (set_look) and the rules that keep the screens in the product look. `set_look` flat and terse,
// apply, back to what it was, check()'s sentences for a bad theme, the prompts telling the AI to use it only when asked, and a grep
// that the blocks hold no raw colour or fixed pixel radius. (B5's Change panel and Look picker were cut 1 Dec: the look is set only by
// asking the app's chat, or Captain's change_app.) No model, no network.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import { apply, expandOp, toTerse, type Op } from "./ops"
import { ACCENTS, CORNERS, DENSITIES } from "./look"
import { check, type AppSpec } from "./spec"

const fixture = (): AppSpec => ({
  lists: [{ key: "items", name: "Items", one: "Item", title: "name", fields: [{ key: "name", label: "Name", type: "text" }, { key: "stage", label: "Stage", type: "choice", options: ["New", "Won"] }] }],
  screens: [{ key: "main", name: "Main", parts: [{ type: "text", text: "hi" }] }],
  overview: [],
})

// ---------- set_look ----------

const lookOp = (o: Partial<Op>): Op => ({ op: "set_look", ...o })

test("set_look: flat and terse round trip, with '' for a part that stays", () => {
  for (const o of [lookOp({ accent: "Forest" }), lookOp({ density: "roomy", corners: "sharp" }), lookOp({ accent: "default", density: null, corners: "default" }), lookOp({ accent: "Ink blue", density: "compact", corners: "round" })]) {
    const t = toTerse(o)
    assert.equal(t.op, "set_look"); assert.equal(t.args.length, 3)
    const back = expandOp(t)
    for (const k of ["accent", "density", "corners"] as const) assert.equal(back[k] ?? null, o[k] ?? null, k)
  }
  assert.deepEqual(toTerse(lookOp({ accent: "Plum" })).args, ["Plum", "", ""])
  assert.deepEqual(expandOp({ op: "set_look", args: ["", "roomy"] }), { op: "set_look", because: null, accent: null, density: "roomy", corners: null })
})

test("set_look: writes the theme with the canonical name, one line, and clearing everything removes the theme", () => {
  const s = fixture()
  const a = apply(s, [lookOp({ accent: "forest" })])
  assert.deepEqual(a.spec.theme, { accent: "Forest" }); assert.deepEqual(a.did, ["Set the look: accent Forest"])
  assert.equal("theme" in s, false, "the original is not touched")
  const b = apply(a.spec, [lookOp({ density: "roomy", corners: "sharp" })])
  assert.deepEqual(b.spec.theme, { accent: "Forest", density: "roomy", corners: "sharp" })
  assert.deepEqual(b.did, ["Set the look: density roomy, corners sharp"])
  const c = apply(b.spec, [lookOp({ accent: "default" })])
  assert.deepEqual(c.spec.theme, { density: "roomy", corners: "sharp" })
  const d = apply(c.spec, [lookOp({ density: "default", corners: "default" })])
  assert.equal("theme" in d.spec, false, "an emptied theme is deleted")
  assert.deepEqual(JSON.parse(JSON.stringify(d.spec)), JSON.parse(JSON.stringify(s)), "back to exactly what it was")
  assert.deepEqual(check(b.spec), [])
})

test("set_look: a bad name or an empty op is refused with a sentence and the spec is untouched", () => {
  const s = fixture()
  assert.throws(() => apply(s, [lookOp({ accent: "mauve" })]), /"mauve" is not an accent\. Pick Ink blue, Forest.*Amber, or default\./)
  assert.throws(() => apply(s, [lookOp({ density: "huge" })]), /not a density\. Pick compact, normal or roomy, or default/)
  assert.throws(() => apply(s, [lookOp({ corners: "wavy" })]), /not a corner style\. Pick sharp, normal or round, or default/)
  assert.throws(() => apply(s, [lookOp({})]), /Say what to change in the look/)
  assert.throws(() => apply(s, [lookOp({ accent: "", density: null })]), /Say what to change in the look/)
  assert.equal("theme" in s, false)
})

test("check() on a theme: the sentences for an unknown key, accent, density or corners; empty and absent pass", () => {
  const s = fixture()
  for (const th of [undefined, {}, { accent: "Plum" }, { density: "compact", corners: "round" }, { accent: "Amber", density: "normal", corners: "normal" }]) assert.deepEqual(check({ ...s, theme: th as never }), [], JSON.stringify(th))
  const say = (th: unknown) => check({ ...s, theme: th as never })
  assert.deepEqual(say({ font: "serif" }), [`Theme: "font" is not a look setting. Use accent, density or corners.`])
  assert.match(say({ accent: "mauve" })[0], /^Theme: "mauve" is not an accent\. Pick Ink blue, .* or Amber\.$/)
  assert.match(say({ accent: "#ff0000" })[0], /is not an accent/)
  assert.match(say({ accent: "forest" })[0], /is not an accent/, "stored names are exact")
  assert.deepEqual(say({ density: "tight" }), [`Theme: "tight" is not a density. Pick compact, normal or roomy.`])
  assert.deepEqual(say({ corners: "pointy" }), [`Theme: "pointy" is not a corner style. Pick sharp, normal or round.`])
  assert.deepEqual(say([]), ["Theme: it is a set of choices, not a list or a word."])
  assert.deepEqual(say("Forest"), ["Theme: it is a set of choices, not a list or a word."])
  assert.deepEqual(say(null), ["Theme: it is a set of choices, not a list or a word."])
})

test("the planner and the chat are told to use set_look only when asked; both op schemas carry its keys", async () => {
  const src = fs.readFileSync(new URL("./server/ai.ts", import.meta.url), "utf8")
  assert.equal((src.match(/Use set_look ONLY when the person asks about colour, density or corners; never to decorate\./g) ?? []).length, 2)
  assert.ok(src.includes('"set_record_layout", "set_look"] },'))
  const req = /required: \[("op"[^\]]*)\]/.exec(src)![1]
  for (const k of ["accent", "density", "corners"]) { assert.ok(req.includes(`"${k}"`), k); assert.ok(src.includes(`${k}: { type: ["string", "null"]`), k) }
  assert.ok(src.includes('additionalProperties: false,\n  required: ["op", "list"'))
  for (const a of ACCENTS) assert.ok(a.name.length < 20)
  assert.ok(DENSITIES.length === 3 && CORNERS.length === 3)
  assert.ok(!/\u2014/.test(src.slice(src.indexOf("const OPS_HELP"), src.indexOf("const describe"))), "no em dash in the help")
})

// ---------- the screens hold no raw colour or fixed radius ----------

test("the blocks and the look's consumers hold no raw colour and no fixed pixel radius; only look.ts has hex", () => {
  const dir = new URL("./", import.meta.url)
  const files = fs.readdirSync(dir).filter(f => /\.(tsx?)$/.test(f) && !/\.test\./.test(f))
  const consumers = files.filter(f => /from "\.\/look"/.test(fs.readFileSync(new URL(f, dir), "utf8")))
  const must = ["record-blocks.tsx", "blocks-view.tsx", "parts.tsx", "page.tsx"]
  for (const f of must) assert.ok(fs.existsSync(new URL(f, dir)), f)
  for (const f of new Set([...must, ...consumers])) {
    if (f === "look.ts") continue
    const src = fs.readFileSync(new URL(f, dir), "utf8")
    assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(src), `${f}: a hex colour`)
    assert.ok(!/\b(rgba?|hsla?|oklch|oklab)\(/.test(src), `${f}: a colour function`)
    assert.ok(!/rounded(-[a-z]+)?-\[[^\]]*px\]/.test(src), `${f}: a fixed pixel radius class`)
    assert.ok(!/borderRadius|border-radius/.test(src), `${f}: a radius in a style`)
  }
  for (const f of files) if (f !== "look.ts") assert.ok(!/#[0-9a-fA-F]{6}\b/.test(fs.readFileSync(new URL(f, dir), "utf8")), `${f}: hex outside look.ts`)
})
