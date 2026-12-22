// A run as an outcome (agents UI, D312 and D314): what it found, what it did, what waits, and where it looked. Read from
// our own records only (the run's `Items:` lines, its work item, its writes in Tasks), never a second AI call.
import { itemsOf } from "./engine"

export type FoundRow = { what: string; did: string; why: string }
export type Outcome = {
  /** how many things it acted on or that need the person (its Items lines, minus the counted groups); null when the run wrote none */
  found: number | null
  /** the first few, by name, for chips */
  names: string[]
  /** each one as a row: who or what, what it did, why */
  rows: FoundRow[]
  /** the counted rest, in its words ("11 newsletters and alerts | skipped | need nothing") */
  rest: string[]
  /** writes that went through, writes that wait on the person, writes that did not work */
  done: number
  waiting: number
  failed: number
  /** the sites and documents it names as sources, in order, at most 6 */
  sources: string[]
}

const DONE = new Set(["done", "held", "scheduled"])
/** A counted group starts with a number ("18 newsletters"). */
const isGroup = (what: string) => /^\d+\s/.test(what)
/** An id the model wrote where a name belongs (P150: a Gmail message id, "1a22a5a6ebb86d51"): one opaque token with a digit, no spaces. */
const isId = (what: string) => /^[0-9a-f]{12,}$/i.test(what) || (/^[A-Za-z0-9_-]{20,}$/.test(what) && /\d/.test(what) && /[A-Za-z]/.test(what))
/** What the person sees for an item: its name, or plain words when the run only kept an id. */
export const itemName = (what: string) => isId(what) ? "An item the run did not name" : what

/** The hosts of the web addresses a text names, and the documents it says it used (`(From: "<title>")`). */
export function sourcesOf(text: string): string[] {
  const out: string[] = []
  const add = (s: string) => { const v = s.trim(); if (v && !out.includes(v)) out.push(v) }
  for (const m of text.matchAll(/https?:\/\/([a-z0-9.-]+\.[a-z]{2,})(?=[\/\s)\]"'>,]|$)/gi)) add(m[1].toLowerCase().replace(/^www\./, ""))
  for (const m of text.matchAll(/\(From:\s*"([^"]{1,80})"\)/g)) add(m[1])
  return out.slice(0, 6)
}

/** `changed`: the changes and sends our trace counted (an AI agent's run); without it, its writes in Tasks that went through. */
export function outcomeOf(r: { output: string | null; item: { body?: string; summary?: string } | null; waits: { status: string }[] }, changed?: number): Outcome {
  const lines = r.output ? itemsOf(r.output) : []
  const rows: FoundRow[] = [], rest: string[] = []
  for (const l of lines) {
    const [what = "", did = "", why = ""] = l.replace(/^\s*[-*•]\s+/, "").split("|").map(s => s.trim())
    if (!what) continue
    if (isGroup(what)) rest.push([what, did, why].filter(Boolean).join(" · "))
    else rows.push({ what: itemName(what).slice(0, 120), did: did.slice(0, 120), why: why.slice(0, 160) })
  }
  return {
    found: lines.length ? rows.length : null,
    names: [...new Set(rows.map(x => x.what.slice(0, 40)))].slice(0, 6), // each once (a live run listed "viaSocket HQ" twice)
    rows: rows.slice(0, 40), rest: rest.slice(0, 6),
    done: changed ?? r.waits.filter(w => DONE.has(w.status)).length,
    waiting: r.waits.filter(w => w.status === "needs").length,
    failed: r.waits.filter(w => w.status === "failed").length,
    sources: sourcesOf([r.output ?? "", r.item?.body ?? "", r.item?.summary ?? ""].join("\n")),
  }
}

/** This week in four numbers: runs, found, done in your apps, credits. Runs the person stopped count too; what a
 *  failed run listed is not counted as found (a live check, 24 Nov: "Gmail | not checked" read as one found). */
export function weekOf(runs: { startedAt: string; status: string; outcome: Outcome; credits?: number | null }[], now = Date.now()) {
  const since = now - 7 * 864e5, wk = runs.filter(r => +new Date(r.startedAt) >= since && r.status !== "running")
  const credits = wk.some(r => typeof r.credits === "number") ? wk.reduce((n, r) => n + (r.credits ?? 0), 0) : null
  return { runs: wk.length, found: wk.reduce((n, r) => n + (r.status === "failed" ? 0 : r.outcome.found ?? 0), 0), done: wk.reduce((n, r) => n + r.outcome.done, 0), credits }
}
