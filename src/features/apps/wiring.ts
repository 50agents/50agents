// The wiring check (slice 1d-1): code only, no model call, free. Does the plan fit the app's real shape and the real data read
// from the person's tools? Every field a duty reads exists on its list; every choice value a sample shows (and every value a duty
// waits for) fits an option, case and spacing ignored; every send to others asks first; every schedule parses. Its sentences go
// back to the model. Pure: tested in wiring.test.ts.
import { fieldOf, listOf, LIMITS, normCrew, sendsOut, SYSTEM, type AppSpec, type Cond, type Field, type List } from "./spec"

/** What a real read of one connected source gave: at most 5 items, cleaned for a person (`reads.ts`). */
export type Sample = {
  source: string
  /** the app's slug, "" when unknown */
  app: string
  ok: boolean
  /** at most MAX_ITEMS items, each column to its cleaned value */
  rows: Record<string, string>[]
  /** what happened, in plain words: "Read 5 emails from Gmail." or "Could not read Google Sheets: ..." */
  words: string
  /** the read needs a sheet, tab or channel picked first: what to ask (1d-2 item 6) */
  ask?: import("./build").PickAsk
}
export type Check = { name: string; ok: boolean; words: string[]; /** a value not seen as an option: code may add it when the model does not */ soft?: boolean }

/** Case, spacing and marks ignored: "unpaid" and "Un-paid" are one value. */
export const norm = (v: string) => v.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "")

/** The column values of a sample, each distinct once, in the order seen. */
const valuesOf = (s: Sample, col: string) => [...new Map(s.rows.map(r => r[col]).filter((v): v is string => !!v?.trim()).map(v => [norm(v), v.trim()])).values()]
const choiceFields = (spec: AppSpec) => spec.lists.flatMap(l => l.fields.filter(f => f.type === "choice").map(f => ({ l, f })))
/** The field of a list a name points to: by key or by label. */
const named = (l: List, key: string): Field | undefined => fieldOf(l, key) ?? l.fields.find(f => norm(f.label) === norm(key))

/** The choice fields a sample's columns line up with (same name by key or label) and the values the sample has for each that are not an option. */
export function unseenOptions(spec: AppSpec, samples: Sample[]): { list: List; field: Field; value: string }[] {
  const out: { list: List; field: Field; value: string }[] = []
  for (const sm of samples.filter(x => x.ok)) {
    const cols = [...new Set(sm.rows.flatMap(r => Object.keys(r)))]
    for (const col of cols) {
      for (const { l, f } of choiceFields(spec).filter(x => norm(x.f.label) === norm(col) || norm(x.f.key) === norm(col))) {
        for (const v of valuesOf(sm, col)) if (!(f.options ?? []).some(o => norm(o) === norm(v)) && !out.some(x => x.field === f && norm(x.value) === norm(v))) out.push({ list: l, field: f, value: v })
      }
    }
  }
  return out
}

/** The sample's unseen values added to the choice fields they belong to (what code does when the model has not), up to the options limit. Returns what could not be added, in words. */
export function addUnseen(spec: AppSpec, samples: Sample[]): { added: string[]; flagged: string[] } {
  const added: string[] = [], flagged: string[] = []
  for (const u of unseenOptions(spec, samples)) {
    if ((u.field.options ?? []).length >= LIMITS.options) { flagged.push(`${u.field.label}: "${u.value}" is in your data but is not one of its options yet.`); continue }
    u.field.options = [...(u.field.options ?? []), u.value.slice(0, 40)]
    added.push(`${u.field.label}: added "${u.value}", which is in your data.`)
  }
  return { added, flagged }
}

const DAYS = new Set(["mon", "tue", "wed", "thu", "fri", "sat", "sun"])

export function wiring(spec: AppSpec, samples: Sample[] = []): Check[] {
  const missing: string[] = [], noAsk: string[] = [], badTime: string[] = [], badValue: string[] = []
  const condsOf = (l: List, where: Cond[] | undefined, at: string) => {
    for (const c of where ?? []) {
      if (!SYSTEM.includes(c.field) && !named(l, c.field)) missing.push(`${at} looks at "${c.field}", which ${l.name} does not have (it has ${l.fields.map(f => f.label).join(", ")}).`)
      else if (c.op === "is" || c.op === "not") {
        const f = named(l, c.field)
        if (f?.type === "choice" && c.value != null && !(f.options ?? []).some(o => norm(o) === norm(String(c.value)))) badValue.push(`${at} waits for ${f.label} "${c.value}", which is not one of its options (${(f.options ?? []).join(", ")}).`)
      }
    }
  }
  for (const m of normCrew(spec.crew)) for (const d of m.duties) {
    const at = `The duty "${d.title || d.key}"`, st = d.starts
    if (st?.on === "schedule") {
      const days = Array.isArray(st.days) ? st.days : [], t = /^(\d{1,2}):(\d{2})$/.exec(st.time ?? "")
      if (!days.length || days.some(x => !DAYS.has(String(x).toLowerCase().slice(0, 3))) || !t || Number(t[1]) > 23 || Number(t[2]) > 59) badTime.push(`${at} has a schedule that cannot be read (days like mon, tue and a time like 09:00).`)
    } else if (st) {
      const l = listOf(spec, st.list)
      if (!l) missing.push(`${at} starts on the list "${st.list}", which the app does not have.`)
      else {
        if (st.on === "changed") {
          const f = named(l, st.field)
          if (!f) missing.push(`${at} reads "${st.field}", which ${l.name} does not have (it has ${l.fields.map(x => x.label).join(", ")}).`)
          else if (f.type === "choice" && !(f.options ?? []).some(o => norm(o) === norm(st.to))) badValue.push(`${at} waits for ${f.label} "${st.to}", which is not one of its options (${(f.options ?? []).join(", ")}).`)
        } else if (st.on === "quiet" && !named(l, st.field) && !SYSTEM.includes(st.field)) missing.push(`${at} reads "${st.field}", which ${l.name} does not have (it has ${l.fields.map(x => x.label).join(", ")}).`)
        if ("where" in st) condsOf(l, st.where, at)
      }
    }
    if (sendsOut(d) && !d.asks?.length) noAsk.push(`${at} sends to people outside, so it must ask first.`)
  }
  // the words go back to the model, and a value in their data is something anyone can write (an email subject): it is not repeated here,
  // only which field and its options; the model reads the value itself in the fenced data it was shown
  const unseen = [...new Set(unseenOptions(spec, samples).map(u => `Your data has a value in ${u.field.label} that is not one of its options (${(u.field.options ?? []).join(", ")}). Add it as an option, using the spelling in the data you were shown.`))]
  return [
    { name: "Fields a duty reads exist", ok: !missing.length, words: missing },
    { name: "Choices fit the options", ok: !badValue.length && !unseen.length, words: [...badValue, ...unseen], soft: !badValue.length },
    { name: "Sends ask first", ok: !noAsk.length, words: noAsk },
    { name: "Schedules read", ok: !badTime.length, words: badTime },
  ]
}
