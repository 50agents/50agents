// P42 (17 Nov): the welcome starts from what the person said. GTM's live sentence: both jobs are offered, Sheets is in Connect.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "welcome-words-"))
const { migrate } = await import("@/server/db")
const look = await import("./server/look")
const { jobsFromWords, offers, pickApp, connectOrder } = await import("./named")
migrate("onboarding", [look.WELCOME_MIGRATION, look.NAMED_MIGRATION])

const SAID = "We sell skincare on Shopify, 8 people; orders come in on WhatsApp and Instagram DMs and we copy them into a Google Sheet; I chase unpaid COD orders"
const job = (title: string, said: string) => ({ kind: "automation", title, does: "Takes it over. Every send or change asks you first.", said, setup: `${title}, using the apps I named` })
const TOLD = { kind: "work", reply: "You sell skincare online, got it.", apps: ["Shopify", "WhatsApp", "Instagram", "Google Sheets"],
  jobs: [job("Orders from chats into Sheets", "orders come in on WhatsApp and Instagram DMs and we copy them into a Google Sheet"), job("Chase unpaid COD orders", "I chase unpaid COD orders")] }
const NOTHING = { about: "You sell skincare.", findings: [] } // what the look returned on live: the AI found nothing it "clearly saw"
const prompts: string[] = []
const answer = (schema: string) => async (a: { jsonSchema?: { name: string }; message: string }) => { if (a.jsonSchema?.name === schema) prompts.push(a.message); return JSON.stringify(a.jsonSchema?.name === "onboarding_told" ? TOLD : NOTHING) }
const deps = { connected: async () => [], scriptFor: () => null, ownAccounts: () => [] }

test("GTM's sentence: both named jobs are kept, in their words, and offered first even when the look finds nothing", async () => {
  look.askForTest(answer("onboarding_told") as never)
  const r = await look.readTold(SAID, 0)
  assert.equal(r.keep, true)
  assert.deepEqual(r.named!.jobs.map(j => j.title), ["Orders from chats into Sheets", "Chase unpaid COD orders"])
  assert.match(r.named!.jobs[1].evidence, /You said: I chase unpaid COD orders/)
  look.tell(SAID, [], r.named)
  look.askForTest(answer("onboarding_found") as never)
  await look.startLook(deps)
  const s = look.lookState()
  assert.deepEqual(s.found!.findings, [], "the look itself found nothing, as on live")
  const cards = offers(s.named, s.found!.findings)
  assert.equal(cards.length, 2, "so 'Nothing stood out' is not shown")
  assert.match(cards[0].title, /orders/i); assert.match(cards[1].title, /COD/)
  assert.match(prompts.at(-1)!, /already named these jobs/, "the look is told not to repeat them")
  assert.match(prompts.at(-1)!, /named but have not connected yet is fine/, "and may use apps they named but have not connected")
})

test("what the look finds is added after the named jobs, without repeats, at most 5", () => {
  const named = { jobs: TOLD.jobs.map(j => ({ kind: "automation" as const, title: j.title, does: j.does, evidence: j.said, setup: j.setup })), apps: [] }
  const f = (title: string) => ({ kind: "normal" as const, title, does: "", evidence: "", setup: "" })
  const out = offers(named, [f("Chase unpaid COD orders"), f("Reply to support emails"), f("Weekly stock summary"), f("Another")])
  assert.deepEqual(out.map(x => x.title), ["Orders from chats into Sheets", "Chase unpaid COD orders", "Reply to support emails", "Weekly stock summary"])
  assert.deepEqual(offers(null, [f("a"), f("b"), f("c"), f("d")]).length, 3, "with no named job, up to 3 found")
  assert.deepEqual(offers({ jobs: [], apps: ["Shopify"] }, []), [], "nothing named and nothing found: 'Nothing stood out' is true")
})

test("when the AI cannot read the answer the named jobs are still kept, from their own clauses", async () => {
  look.askForTest((async () => { throw new Error("slow") }) as never)
  const r = await look.readTold(SAID, 0)
  assert.equal(r.keep, true)
  const t = r.named!.jobs.map(j => j.setup)
  assert.deepEqual(t, ["orders come in on WhatsApp and Instagram DMs and we copy them into a Google Sheet", "I chase unpaid COD orders"], "the description 'We sell skincare…' is not a job")
  assert.equal(jobsFromWords("We bake bread for cafes").length, 0)
})

test("a person who names no job gets none; 'Nothing stood out' is then allowed", async () => {
  look.askForTest((async () => JSON.stringify({ kind: "work", reply: "You bake bread, got it.", jobs: [], apps: [] })) as never)
  const r = await look.readTold("We bake bread for cafes", 0)
  assert.deepEqual(r.named, { jobs: [], apps: [] })
  look.askForTest()
})

test("Connect puts the apps they named first, matched to the catalog, then the popular picks, each app once", () => {
  const hit = (name: string) => ({ serviceId: name.toLowerCase().replace(/\s/g, ""), name, iconUrl: null })
  assert.equal(pickApp("Google Sheets", [hit("Sheetgo"), hit("Google Sheets")])!.name, "Google Sheets")
  assert.equal(pickApp("WhatsApp", [hit("WhatsApp Business")])!.name, "WhatsApp Business")
  const named = TOLD.apps.map(n => pickApp(n, [hit(n)])!)
  const popular = ["Gmail", "Google Calendar", "Slack", "Microsoft Outlook", "HubSpot", "Shopify"].map(hit)
  const o = connectOrder(named, popular)
  assert.deepEqual(o.named.map(x => x.name), ["Shopify", "WhatsApp", "Instagram", "Google Sheets"])
  assert.ok(o.named.some(x => x.name === "Google Sheets"))
  assert.deepEqual(o.popular.map(x => x.name), ["Gmail", "Google Calendar", "Slack", "Microsoft Outlook", "HubSpot"], "Shopify is not shown twice")
})
