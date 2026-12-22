// Memory's end-to-end journeys: a fact told to Chief is saved through viaSocket (the remember tool), listed, recalled
// in a fresh chat, then forgotten and no longer recalled; a document is found through look_up; a price waits on Needs you. Test items are clearly
// marked and deleted for good at the end, so the workspace's memory stays clean. Tool round trips need the hosted app.
import type { Smoke, SmokeJourney } from "@/features/types"
import { CHIEF } from "@/lib/product"

const MASCOT = "Zorblat"
const FACT = `Smoke test fact, safe to delete: the shop's mascot is a teal giraffe named ${MASCOT}.`
const DOC = "Smoke test document, safe to delete"
const CODE = "QX-4471"

type Item = { id: string; text: string; title: string | null }
const ws = (t: Smoke) => t.get<{ facts: Item[]; docs: Item[]; forgotten: Item[] }>("memory")
/** Deletes every test item for good, active or forgotten. */
async function clean(t: Smoke, find: (i: Item) => boolean) {
  const m = await ws(t)
  for (const i of [...m.facts, ...m.docs, ...m.forgotten].filter(find)) await t.post("memory/delete", { id: i.id }).catch(() => {})
}
const isFact = (i: Item) => i.text.includes(MASCOT)
const isDoc = (i: Item) => i.title === DOC

export default [
  { name: `${CHIEF} saves a fact through viaSocket, and it is listed`, run: async t => {
    await clean(t, isFact)
    const since = new Date().toISOString()
    await t.ask(`Remember this about my business: ${FACT}`)
    const hit = (await t.hookHits())["/hooks/memory/remember"]
    t.ok(hit && hit >= since, "viaSocket never called remember (a local run cannot be reached; run this against the hosted app)")
    t.ok((await ws(t)).facts.some(isFact), "the fact is not listed on /memory")
  } },
  { name: "a fresh chat recalls the fact", run: async t => {
    const a = await t.ask("What is the name of the shop's mascot? Answer in one line.")
    t.ok(a.includes(MASCOT), `${CHIEF} did not recall the mascot: ${a.slice(0, 120)}`)
  } },
  { name: "a forgotten fact is not recalled", run: async t => {
    try {
      const fact = (await ws(t)).facts.find(isFact)
      t.ok(fact, "the test fact is missing")
      await t.post("memory/forget", { id: fact!.id })
      t.ok(!(await ws(t)).facts.some(isFact), "the fact is still listed after Forget")
      const a = await t.ask("What is the name of the shop's mascot? If you do not know, say so in one line.")
      t.ok(!a.includes(MASCOT), `${CHIEF} still used a forgotten fact: ${a.slice(0, 120)}`)
    } finally { await clean(t, isFact) }
  } },
  { name: `${CHIEF} finds a document through look_up`, run: async t => {
    try {
      await clean(t, isDoc)
      await t.post("memory/doc", { title: DOC, content: `The back door code of the test shop is ${CODE}. This document exists only for an automated check.` })
      const since = new Date().toISOString()
      const a = await t.ask("Look it up in your knowledge: what is the back door code of the test shop?")
      t.ok(a.includes(CODE), `${CHIEF} did not find the code: ${a.slice(0, 120)}`)
      const hit = (await t.hookHits())["/hooks/memory/look_up"]
      t.ok(hit && hit >= since, "viaSocket never called look_up")
    } finally { await clean(t, isDoc) }
  } },
  { name: `a price told to ${CHIEF} waits on Needs you, and Don't save leaves memory clean`, run: async t => {
    const PRICE = "Smoke test price, safe to delete: a zorblat cake costs 4321 rupees."
    await t.ask(`Remember this price: ${PRICE}`)
    const need = (await t.get<{ id: string; feature: string; kind: string; title: string; status: string }[]>("needs")).find(n => n.feature === "memory" && n.status === "open" && /zorblat cake/i.test(n.title))  // the model may write the number its own way ("4,321")
    t.ok(need, "no Needs you item for the price (remember must open one through openNeed)")
    t.ok(need!.kind === "price", `the item's kind is ${need!.kind}, not price`)
    await t.post(`needs/${need!.id}/answer`, { choice: "skip" })
    t.ok(!(await ws(t)).facts.some(f => /zorblat cake/i.test(f.text)), "the price was saved although the answer was Don't save")
  } },
] satisfies SmokeJourney[]
