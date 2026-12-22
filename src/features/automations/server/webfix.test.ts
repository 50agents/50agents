// The live proof of 29 Nov (P141): the api step's read failed on the hosted server with an empty reason. Node's default
// dialling raced every address with a 250 ms try each and threw an AggregateError whose message is empty. Now one address,
// IPv4 first, the whole timeout for it; every failure says why in words. And "email me" never asks "Which Gmail user are you?".
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import type { Plan } from "./plan"
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "web-fix-"))
process.env.WORKSPACE_ID ??= "ws-test-web-fix"
const { netWords, netError, safeLookup } = await import("../../agents/server/harness/net")
const { testRun } = await import("./testrun")
const { trackOf } = await import("./track")
const { givenAddress, OTHER_PERSON } = await import("./setup")

const agg = () => Object.assign(new AggregateError([Object.assign(new Error("connect ETIMEDOUT 209.216.230.207:443"), { code: "ETIMEDOUT" }), Object.assign(new Error("connect ENETUNREACH 2606:7100:1:67::26:443"), { code: "ENETUNREACH" })]), { code: "ETIMEDOUT" })

describe("a failed connection says why", () => {
  it("an AggregateError (empty message) gives its code and its first inner error", () => {
    const e = agg()
    assert.equal(e.message, "")
    assert.match(netWords(e), /ETIMEDOUT/)
    assert.ok(netWords(e).length > 0)
    assert.match(netError(e).message, /ETIMEDOUT/)
  })
  it("a plain error keeps its message; nothing at all still says something", () => {
    assert.equal(netError(new Error("boom")).message, "boom")
    assert.equal(netWords(null), "no answer")
    assert.equal(netWords({ code: "ECONNREFUSED" }), "ECONNREFUSED")
  })
})

describe("one address, IPv4 first", () => {
  const resolve = ((_h: string, _o: unknown, cb: (e: Error | null, a?: unknown) => void) => cb(null, [{ address: "2606:7100:1:67::26", family: 6 }, { address: "209.216.230.207", family: 4 }])) as never
  it("asked for one address, the IPv4 one is given", async () => {
    const got = await new Promise<[string, number]>((ok, no) => safeLookup(resolve)("news.ycombinator.com", { all: false }, (e, a, f) => (e ? no(e) : ok([a as string, f as number]))))
    assert.deepEqual(got, ["209.216.230.207", 4])
  })
  it("asked for all, IPv4 comes first; a private one anywhere is still refused", async () => {
    const all = await new Promise<unknown>((ok, no) => safeLookup(resolve)("x", { all: true }, (e, a) => (e ? no(e) : ok(a))))
    assert.equal((all as { family: number }[])[0].family, 4)
    const bad = ((_h: string, _o: unknown, cb: (e: Error | null, a?: unknown) => void) => cb(null, [{ address: "209.216.230.207", family: 4 }, { address: "::1", family: 6 }])) as never
    await assert.rejects(new Promise((ok, no) => safeLookup(bad)("x", { all: false }, (e, a) => (e ? no(e) : ok(a)))), /Only public/)
  })
})

describe("the other family, once, through the same checked lookup", () => {
  const both = ((_h: string, _o: unknown, cb: (e: Error | null, a?: unknown) => void) => cb(null, [{ address: "2606:7100:1:67::26", family: 6 }, { address: "209.216.230.207", family: 4 }])) as never
  const v6only = ((_h: string, _o: unknown, cb: (e: Error | null, a?: unknown) => void) => cb(null, [{ address: "2606:7100:1:67::26", family: 6 }])) as never
  const pick = (r: never, only?: 4 | 6) => new Promise<[string, number]>((ok, no) => safeLookup(r, only)("x", { all: false }, (e, a, f) => (e ? no(e) : ok([a as string, f as number]))))
  it("only 6 gives the IPv6 address, only 4 the IPv4 one", async () => {
    assert.deepEqual(await pick(both, 6), ["2606:7100:1:67::26", 6])
    assert.deepEqual(await pick(both, 4), ["209.216.230.207", 4])
  })
  it("a family the host does not have answers ENOFAMILY, so the caller tries the other", async () => {
    await assert.rejects(pick(v6only, 4), (e: { code?: string }) => e.code === "ENOFAMILY")
    assert.deepEqual(await pick(v6only, 6), ["2606:7100:1:67::26", 6])
  })
  it("a private address anywhere is refused whichever family is asked for", async () => {
    const mixed = ((_h: string, _o: unknown, cb: (e: Error | null, a?: unknown) => void) => cb(null, [{ address: "2606:7100:1:67::26", family: 6 }, { address: "10.0.0.5", family: 4 }])) as never
    await assert.rejects(pick(mixed, 6), /Only public/)
  })
})

const HN = "https://news.ycombinator.com/"
const plan: Plan = {
  starts: [{ type: "schedule", say: "Every day at 9:00" }], title: { fixed: "Front page" },
  steps: [
    { name: "web", type: "api", say: "Read the Hacker News front page", url: { fixed: HN }, as: "text" },
    { name: "mail", type: "action", say: "Email you the stories", app: "gmail", action: "Send_Email", fields: { to: { fixed: "me@example.com" }, messageBody: { from: "web.text" } } },
  ],
}

describe("the test's read says why it failed", () => {
  it("a connection that fails every address gives the host and the code, never an empty reason", async () => {
    const t = await testRun(plan, {}, false, { read: async () => ({}), ai: async () => "{}", web: async () => { throw agg() } })
    const step = t.trace.find(s => s.step === "web")!
    assert.equal(step.did, "failed")
    assert.match(step.error ?? "", /news\.ycombinator\.com could not be reached \(.*ETIMEDOUT/)
    const tr = trackOf(plan, { test: t })
    const st = tr.stations.find(s => s.key === "web")!
    assert.match(st.test?.error ?? "", /^Read news\.ycombinator\.com: .*could not be reached/)
  })
  it("an empty error still reads as a sentence on the track", async () => {
    const t = await testRun(plan, {}, false, { read: async () => ({}), ai: async () => "{}", web: async () => { throw new AggregateError([]) } })
    const st = trackOf(plan, { test: t }).stations.find(s => s.key === "web")!
    assert.match(st.test?.error ?? "", /^Read news\.ycombinator\.com: \S/)
  })
})

describe("\"email me\" never asks for the address", () => {
  const to = { key: "to", label: "Which Gmail user are you?", kind: "text", fromAccount: false }
  it("the words say me: the box goes, whatever the builder asked", () => {
    assert.equal(givenAddress(to, "Email me the Hacker News front page every day at 9"), true)
    assert.equal(OTHER_PERSON.test("Email me the Hacker News front page every day at 9"), false)
  })
  it("the words name someone else: a box the builder asked for stays", () => {
    assert.equal(OTHER_PERSON.test("email me and my client the invoice"), true)
  })
})
