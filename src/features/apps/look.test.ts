// Apps B5: the app's look. Every accent passes AA both ways, `lookVars` for each case, and no theme means no variables (the app
// draws as it always did). Pure: no model, no network.
import { test } from "node:test"
import assert from "node:assert/strict"
import { ACCENTS, accentOf, contrast, CORNERS, DENSITIES, lookVars, PAD } from "./look"

test("contrast: black on white is 21, equal colours are 1, order does not matter", () => {
  assert.equal(Math.round(contrast("#000000", "#FFFFFF")), 21)
  assert.equal(contrast("#123456", "#123456"), 1)
  assert.equal(contrast("#1D4ED8", "#FFFFFF"), contrast("#FFFFFF", "#1D4ED8"))
  assert.throws(() => contrast("blue", "#FFFFFF"))
})

test("eight named accents, each passes AA: text on the accent and the accent as text on white", () => {
  assert.equal(ACCENTS.length, 8)
  assert.equal(new Set(ACCENTS.map(a => a.name)).size, 8)
  assert.equal(new Set(ACCENTS.map(a => a.hex)).size, 8)
  for (const a of ACCENTS) {
    assert.match(a.hex, /^#[0-9A-F]{6}$/)
    assert.ok(contrast(a.onHex, a.hex) >= 4.5, `${a.name}: on its own fill ${contrast(a.onHex, a.hex).toFixed(2)}`)
    assert.ok(contrast(a.hex, "#FFFFFF") >= 4.5, `${a.name}: as text on white ${contrast(a.hex, "#FFFFFF").toFixed(2)}`)
  }
})

test("accentOf reads a name in any case", () => {
  assert.equal(accentOf("forest")?.hex, "#166534")
  assert.equal(accentOf(" INK BLUE ")?.name, "Ink blue")
  assert.equal(accentOf("mauve"), undefined)
  assert.equal(accentOf(null), undefined)
})

test("no theme, an empty theme or rubbish gives no variables at all", () => {
  for (const t of [undefined, null, {}, [], "Forest", 5, { accent: "mauve", density: "huge", corners: "wavy", other: 1 }, { density: "normal", corners: "normal" }]) assert.deepEqual(lookVars(t), {}, JSON.stringify(t))
})

test("each accent sets --primary, --primary-foreground and --ring, nothing else", () => {
  for (const a of ACCENTS) assert.deepEqual(lookVars({ accent: a.name }), { "--primary": a.hex, "--primary-foreground": a.onHex, "--ring": a.hex })
})

test("corners: sharp 0.25rem, round 1rem, normal sets nothing (the product's own)", () => {
  assert.deepEqual(lookVars({ corners: "sharp" }), { "--radius": "0.25rem" })
  assert.deepEqual(lookVars({ corners: "round" }), { "--radius": "1rem" })
  assert.deepEqual(lookVars({ corners: "normal" }), {})
  assert.deepEqual([...CORNERS], ["sharp", "normal", "round"])
})

test("density: compact 0.75, roomy 1.25, normal sets nothing", () => {
  assert.deepEqual(lookVars({ density: "compact" }), { "--app-gap": "0.75" })
  assert.deepEqual(lookVars({ density: "roomy" }), { "--app-gap": "1.25" })
  assert.deepEqual(lookVars({ density: "normal" }), {})
  assert.deepEqual([...DENSITIES], ["compact", "normal", "roomy"])
})

test("all three together", () => {
  assert.deepEqual(lookVars({ accent: "Teal", density: "roomy", corners: "round" }), { "--primary": "#0F766E", "--primary-foreground": "#FFFFFF", "--ring": "#0F766E", "--radius": "1rem", "--app-gap": "1.25" })
})

test("spacing classes fall back to 1, so with no variable they are the old sizes", () => {
  for (const v of Object.values(PAD)) assert.match(v, /var\(--app-gap,1\)/)
  assert.equal(PAD.stack, "gap-[calc(2.5rem_*_var(--app-gap,1))]") // gap-10 was 2.5rem
})
