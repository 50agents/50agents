// Apps' end-to-end journeys, against the hosted app:
// 1. Every app answers and passes its checks; the recipes list answers. (Local and hosted.)
// 2. Chief opens build mode through build_app (round trip checked with hookHits) and shows its app_build card; the card's "use the usual"
//    tap (the API the card calls) settles it and the plan is made in the background; then (its crew built as real agents, off every list, deleted with it) (round trip checked with hookHits) and shows its app_plan; the Build tap (the
//    API the card calls) makes it; records are added, changed (bad values refused) and removed with their story; its
//    file is brought in (columns matched, a stage asked, a repeat left out) and undone; its chat changes its shape (a version) and Undo brings it back; Chief's change_app makes a version; Chief answers about it. Then the app is deleted, records and all. (Hosted only: Chief's tools need viaSocket.)
import type { SmokeJourney } from "@/features/types"
import { CHIEF } from "@/lib/product"

type App = { id: string; name: string; spec: { lists: { key: string; title: string; fields: { key: string; label: string; type: string; options?: string[] }[] }[]; screens: { key: string; name: string }[] }; counts: Record<string, number>; checks: string[] }
type Rec = { id: number; list: string; data: Record<string, unknown> }
type Agent = { id: string; kind: string; versions: { n: number; what: string; undone: boolean }[] }

// Every wait has an end (13 Nov hosted: one journey ran 68 minutes and left its crew live). `within` bounds one call; the
// journey keeps its own deadline under the harness's 12 minutes, and its cleanup runs on that deadline even when a call
// never returns, finding the app by name when the build never said its id, then any member it left.
const within = <T,>(ms: number, p: Promise<T>, what: string) => Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error(`${what} took over ${ms / 1000} s`)), ms).unref?.())])
const BUDGET = 9 * 60_000
async function cleanUp(t: Parameters<SmokeJourney["run"]>[0], name: string, known?: string) {
  const all = (await within(30_000, t.get<{ agents: { id: string; kind: string; name: string; app?: string | null }[] }>("agents?all=1"), "listing agents").catch(() => ({ agents: [] }))).agents
  const apps = new Set([known, ...all.filter(x => x.kind === "app" && x.name === name).map(x => x.id)].filter(Boolean) as string[])
  for (const id of apps) await within(60_000, t.post(`agents/${id}/delete`), "deleting the app").catch(() => {})
  for (const m of all.filter(x => x.app && apps.has(x.app))) await within(30_000, t.post(`agents/${m.id}/delete`), "deleting a member").catch(() => {}) // already gone with the app, normally
  return apps
}

export default [
  { name: "every app answers and passes its checks", run: async t => {
    t.ok(Array.isArray(await t.get("apps/recipes")), "GET /api/apps/recipes did not answer a list")
    const { agents } = await t.get<{ agents: { id: string; kind: string; name: string }[] }>("agents")
    for (const a of agents.filter(x => x.kind === "app")) {
      const app = await t.get<App>(`apps/${a.id}`)
      t.ok(!app.checks.length, `${a.name} fails its checks: ${app.checks.join(" ")}`)
    }
  } },
  { name: `${CHIEF} drafts an app, a tap builds it, records are worked by hand, a file comes in and is undone, its chat and ${CHIEF} change it, Undo`, run: async t => {
    const name = `Smoke leads ${Date.now() % 100000}`, since = new Date().toISOString()
    const t0 = Date.now() // the speed bar: first message to a working app with real data, under 2 minutes; every needed question asked, none guessed
    let appId: string | undefined, cleaned: Promise<Set<string>> | null = null
    const clean = () => (cleaned ??= cleanUp(t, name, appId))
    const deadline = setTimeout(() => { void clean() }, BUDGET) // a call that never returns still cleans up
    try {
      const answer = await t.ask(`Make me an app named "${name}" to track my sales leads in INR, using the leads recipe.`)
      t.ok(((await t.hookHits())["/hooks/apps/build_app"] ?? "") >= since, "viaSocket never called build_app (run this against the hosted app)")
      const buildId = /"id"\s*:\s*"(build-[a-z0-9]+)"/.exec(answer)?.[1]
      t.ok(buildId, `${CHIEF}'s answer holds no app_build widget`)
      const first = await t.get<{ open: unknown[] }>(`apps/builds/${buildId}`)
      t.ok(first.open.length >= 1 && first.open.length <= 4, `build mode asks ${first.open.length} questions; 1 to 4 (D212: every needed one, no guesses)`)
      // the card's "Use the usual" tap, then the plan is made in the background
      await t.post(`apps/builds/${buildId}`, { usual: true })
      let draftId: string | null = null
      for (let i = 0; i < 40 && !draftId; i++) {
        const b = await t.get<{ draft: string | null; note: string | null; open: unknown[] }>(`apps/builds/${buildId}`)
        t.ok(!b.open.length, `build mode still has open questions after the usual: ${JSON.stringify(b.open)}`)
        draftId = b.draft
        if (!draftId) { t.ok(!b.note, `the plan did not come together: ${b.note}`); await new Promise(r => setTimeout(r, 1500)) }
      }
      t.ok(draftId, "build mode never made the plan (60 s)")
      appId = (await within(90_000, t.post<{ app: string }>(`apps/drafts/${draftId}/build`), "the Build tap")).app
      const app = await t.get<App>(`apps/${appId}`)
      t.ok(!app.checks.length, `the built app fails its checks: ${app.checks.join(" ")}`)
      const list = app.spec.lists[0], choices = list.fields.filter(f => f.type === "choice" && (f.options?.length ?? 0) >= 3)
      // the stage by its name (a plan may put Source, also a choice, first; 13 Nov hosted: Website was taken for a stage)
      const stage = choices.find(f => /stage|status/i.test(`${f.key} ${f.label}`)) ?? choices[0]
      t.ok(stage, "the leads app has no stage to move leads through")

      // its crew: real agents owned by the app, off every list, each with its own page
      type Card = { id: string; app?: string | null; name: string }
      // every planned member is made (the crew is built in the background: wait up to 60 s), else say who and why
      type Row = { key: string; name: string; agent: string | null; error?: string | null }
      let rows: Row[] = []
      for (let i = 0; i < 20; i++) {
        rows = (await t.get<{ crew: Row[] }>(`apps/${appId}`)).crew
        if (rows.length && rows.every(r => r.agent || r.error)) break
        await new Promise(r => setTimeout(r, 3000))
      }
      t.ok(rows.length >= 1, "the plan has no crew")
      t.ok(rows.every(r => r.agent), `the crew was not all made: ${rows.filter(r => !r.agent).map(r => `${r.name}: ${r.error ?? "still being made after 60 s"}`).join("; ")}`)
      const members = (await t.get<{ agents: Card[] }>("agents?all=1")).agents.filter(x => x.app === appId)
      t.ok(members.length === rows.length, `the crew's agents don't match the plan: ${JSON.stringify(members.map(m => m.name))} for ${rows.map(r => r.name).join(", ")}`)
      t.ok(!(await t.get<{ agents: Card[] }>("agents")).agents.some(x => members.some(m => m.id === x.id)), "a crew member shows in the agents list")
      for (const m of members) await t.get(`agents/${m.id}`)
      const shown = await t.get<{ crew: { key: string; agent: string | null }[] }>(`apps/${appId}`)
      t.ok(shown.crew.every(c => c.agent), `a crew member has no agent: ${JSON.stringify(shown.crew)}`)

      // records by hand: add, a bad value refused, change, the story, remove and bring back
      const r = await t.post<Rec>(`apps/${appId}/records`, { list: list.key, data: { [list.title]: "Smoke lead", [stage!.key]: stage!.options![0] } })
      const bad = await t.post(`apps/${appId}/records/${r.id}`, { set: { [stage!.key]: "Not a stage" } }).then(() => null, e => (e as Error).message)
      t.ok(bad && /one of/.test(bad), `a value outside the stage's options was not refused (${bad})`)
      await t.post(`apps/${appId}/records/${r.id}`, { set: { [stage!.key]: stage!.options![1] } })
      const story = await t.get<{ what: string }[]>(`apps/${appId}/records/${r.id}/story`)
      t.ok(story.length === 2 && story[0].what === "changed", `the record's story is wrong: ${JSON.stringify(story)}`)
      const recs = await t.get<Rec[]>(`apps/${appId}/records?list=${list.key}`)
      t.ok(recs.length === 1 && recs[0].data[stage!.key] === stage!.options![1], `the records list is wrong: ${JSON.stringify(recs)}`)

      // a file comes in: columns matched, an unknown stage asked, a repeat left out; then the whole import is undone
      const csv = `Full name,E-mail,Status\nSmoke import one,one@example.com,${stage!.options![0]}\nSmoke import two,two@example.com,Lukewarm\nSmoke import one,one@example.com,${stage!.options![0]}`
      let v = await within(5 * 60_000, t.post<{ id: string; columns: { field: string | null }[]; review: { ready: number; repeats: number; unmatched: { field: string; values: string[] }[] } }>(`apps/${appId}/imports`, { list: list.key, name: "smoke.csv", text: csv }), "reading the file")
      t.ok(v.columns[0].field === list.title && v.columns[2].field === stage!.key, `the columns were not matched: ${JSON.stringify(v.columns)}`)
      t.ok(v.review.repeats === 1, `the repeated row was not caught: ${JSON.stringify(v.review)}`)
      const ask = v.review.unmatched.find(u => u.field === stage!.key)
      if (ask) v = await t.post(`apps/${appId}/imports/${v.id}`, { value: { field: stage!.key, from: "Lukewarm", to: stage!.options![1] } })
      t.ok(!v.review.unmatched.length && v.review.ready === 2, `the import is not ready: ${JSON.stringify(v.review)}`)
      const ran = await t.post<{ added: number }>(`apps/${appId}/imports/${v.id}/run`, { existing: "skip" })
      const took = Math.round((Date.now() - t0) / 1000)
      t.ok(took < 120, `first message to a working app with its data took ${took} s; the bar is under 120 s`)
      t.ok(ran.added === 2, `expected 2 brought in, got ${ran.added}`)
      await t.post(`apps/${appId}/imports/${v.id}/undo`)
      t.ok((await t.get<Rec[]>(`apps/${appId}/records?list=${list.key}`)).length === 1, "Undo import did not take the 2 out")

      // its chat changes its shape; Undo puts it back
      const before = (await t.get<App>(`apps/${appId}`)).spec.lists[0].fields.length
      const said = await within(5 * 60_000, t.post<{ reply: string; version: number | null }>(`apps/${appId}/chat`, { message: "Add a field called Budget, money in INR." }), "its chat")
      t.ok(said.version, `its chat made no version: ${said.reply}`)
      t.ok((await t.get<App>(`apps/${appId}`)).spec.lists[0].fields.length === before + 1, "the field was not added")
      await t.post(`agents/${appId}/undo`, { n: said.version })
      t.ok((await t.get<App>(`apps/${appId}`)).spec.lists[0].fields.length === before, "Undo did not take the field out")

      // Chief changes it through change_app
      const since2 = new Date().toISOString()
      await t.ask(`In the app "${name}", add a screen called Smoke check that shows a table of leads with their name and stage.`)
      t.ok(((await t.hookHits())["/hooks/apps/change_app"] ?? "") >= since2, "viaSocket never called change_app")
      t.ok((await t.get<App>(`apps/${appId}`)).spec.screens.some(s => s.name === "Smoke check"), `${CHIEF}'s change did not add the screen`)
      const a = await t.get<Agent>(`agents/${appId}`)
      t.ok(a.versions.length >= 4, `expected versions for build, chat, undo and ${CHIEF}: ${JSON.stringify(a.versions)}`)

      // the review: checks answer, an add-on adds with a version; a request no part can do is logged
      const rv = await t.get<{ checks: { ok: boolean }[]; addons: { key: string }[] }>(`apps/${appId}/review`)
      t.ok(rv.checks.some(c => c.ok) && rv.addons.some(x => x.key === "lost_reasons"), `the review is wrong: ${JSON.stringify(rv)}`)
      const added = await t.post<{ version: number }>(`apps/${appId}/addons/lost_reasons`)
      t.ok(added.version, "the add-on made no version")
      await t.post(`agents/${appId}/undo`, { n: added.version })
      await within(5 * 60_000, t.post(`apps/${appId}/chat`, { message: "Show my leads on a map." }), "its chat")
      t.ok((await t.get<{ what: string }[]>("apps/gaps")).some(g => /map/.test(g.what)), "a map request was not logged as a missing part")

      // Chief knows it
      const knows = await t.ask(`How many leads are in ${name}, and what screens does it have?`)
      t.ok(/1|one/i.test(knows) && /Smoke check/i.test(knows), `${CHIEF} did not answer about the app: ${knows.slice(0, 300)}`)
    } finally {
      clearTimeout(deadline)
      await clean()
    }
    if (appId) {
      t.ok(await t.get(`apps/${appId}`).then(() => false, () => true), "the app is still there after delete")
      const left = (await t.get<{ agents: { app?: string | null }[] }>("agents?all=1")).agents.filter(x => x.app === appId)
      t.ok(!left.length, `its crew is still there after delete: ${left.length}`)
    }
  } },
] satisfies SmokeJourney[]
