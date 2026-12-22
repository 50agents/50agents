// The agent chat's rule (26 Nov, live agents journey: "From now on, put anything from Stripe at the top of the summary" came
// back as a remembered job fact, so no version was made): a standing rule about how it works is a change to its
// instructions (a version with Undo); a fact about the business is remembered. Checks the words of the answer's schema.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agents-chat-rule-"))

type Prop = { description?: string; properties?: Record<string, Prop>; items?: Prop }
test("a standing 'from now on' is a change to its instructions, never something remembered", async () => {
  const E = await import("./engine")
  const s = E.CHAT_SCHEMA_FOR_TEST() as unknown as { properties: Record<string, Prop> }
  const instructions = s.properties.change.properties!.instructions.description ?? ""
  const remember = s.properties.remember.description ?? ""
  const about = s.properties.remember.items!.properties!.about.description ?? ""
  assert.match(instructions, /from now on/i); assert.match(instructions, /version/i); assert.match(instructions, /never remember/i)
  assert.match(remember, /from now on/i); assert.match(remember, /change\.instructions, never here/)
  assert.match(about, /never a rule for how you work/)
  assert.doesNotMatch(about, /only how you do your own job/, "the old words sent a standing rule to remember")
})

test("its chat prompt says a standing rule is a change, and 'already in place' only when its instructions say it", async () => {
  const src = (await import("node:fs")).readFileSync(new URL("./engine.ts", import.meta.url), "utf8")
  assert.match(src, /A standing rule about how you work \("from now on…", "always…", "never…", "put X first"\) is a "change"/)
  assert.match(src, /Only when "Your instructions now" already say it may you answer that it is in place/)
})
