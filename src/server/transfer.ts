// The check behind a transfer card (X7, D362): the ask that goes with it and where it goes are checked here, on our server, before a card is
// made. Nothing a model wrote is used as it is (P70): a thing's id must be a real thing of this workspace, of the kind the card says, that the
// person can see; `from` is filled in by our code from the chat the card is made in, never from the model; the ask is the person's words, cut
// to what a thing's chat takes. Pure but for the lookup, which is passed in (tests give a fake; `lookupThing` reads Agents).
import path from "node:path"
import { pathToFileURL } from "node:url"
import type { TransferFrom, TransferProps, TransferTarget } from "@/widgets/types"

export const TRANSFER_ASK_MAX = 4000
export const TRANSFER_WHY_MAX = 160
const ID = /^[A-Za-z0-9_-]{1,80}$/

/** What a lookup says of a thing: its record's own id, kind and name, and the app it is a crew member of (crew live inside an app and are off every list). */
export type ThingRecord = { id: string; kind: string; name: string; app: string | null }
export type Lookup = (id: string) => ThingRecord | undefined | null

/** Which Agents kinds are which thing on a card: an AI agent or a browser agent, an automation, an app. */
export const thingOf = (kind: string): "agent" | "automation" | "app" | null => (kind === "agent" || kind === "browser" ? "agent" : kind === "automation" ? "automation" : kind === "app" ? "app" : null)

/** A real thing of this workspace (the lookup runs in the request's workspace), of the kind named, one the person can see (not a crew member). */
export function checkTarget(to: unknown, lookup: Lookup): { ok: true; to: TransferTarget; name: string } | { ok: false; why: string } {
  const t = to as { kind?: unknown; thing?: unknown; id?: unknown } | null
  if (t?.kind === "captain") return { ok: true, to: { kind: "captain" }, name: "Captain" }
  if (t?.kind !== "thing") return { ok: false, why: "That is not somewhere an ask can go." }
  if (t.thing !== "agent" && t.thing !== "automation" && t.thing !== "app") return { ok: false, why: "Say what kind it is: agent (an AI agent or browser agent), automation or app. Its id comes from your lists, not its name." }
  if (typeof t.id !== "string" || !ID.test(t.id)) return { ok: false, why: "Give its id from your lists, not its name." }
  let rec: ThingRecord | undefined | null
  try { rec = lookup(t.id) } catch { rec = null }
  if (!rec || rec.id !== t.id) return { ok: false, why: "That chat is not there any more." }
  if (rec.app) return { ok: false, why: "That chat is not there any more." } // a crew member lives inside its app, off every list
  if (thingOf(rec.kind) !== t.thing) return { ok: false, why: `That is not ${t.thing === "app" ? "an app" : t.thing === "automation" ? "an automation" : "an AI agent"}.` }
  return { ok: true, to: { kind: "thing", thing: t.thing, id: rec.id }, name: rec.name }
}

const oneLine = (s: string, n: number) => s.replace(/\s+/g, " ").trim().slice(0, n)

/** The whole card, made safe: `ask` (the person's words, at most 4,000), `why` (one line, at most 160), `to` checked, and `from` set by the caller
 *  from the chat the card is made in. A string is the plain reason it cannot be made. */
export function makeTransfer(raw: { ask?: unknown; why?: unknown; to?: unknown }, from: TransferFrom, lookup: Lookup): TransferProps | string {
  const ask = typeof raw.ask === "string" ? raw.ask.trim() : ""
  if (!ask) return "There is no ask to carry."
  if (ask.length > TRANSFER_ASK_MAX) return `That ask is too long to carry (${TRANSFER_ASK_MAX} characters at most).`
  const to = checkTarget(raw.to, lookup)
  if (!to.ok) return to.why
  if (to.to.kind === "thing" && from.kind !== "captain" && from.id === to.to.id) return "That ask is already in this chat."
  const why = oneLine(typeof raw.why === "string" ? raw.why : "", TRANSFER_WHY_MAX)
  return { ask, to: to.to, toName: to.name, from: { kind: from.kind, ...(from.id ? { id: from.id } : {}), ...(from.name ? { name: oneLine(from.name, 80) } : {}) }, why: why || `${to.name} can do this.` }
}

/** The real lookup: Agents' own record of a thing in the request's workspace (every kind is a row of Agents). Null when Agents did not load. */
export const lookupThing: Lookup = id => {
  const a = agentsGet?.(id)
  return a ? { id: a.id, kind: a.kind, name: a.name, app: a.app ?? null } : null
}
let agentsGet: ((id: string) => ThingRecord | undefined) | null = null
/** Loads Agents' read-only `getAgent` once (by path, as the other shared server parts load a feature); call before `lookupThing`. */
export async function loadLookup(): Promise<Lookup> {
  if (!agentsGet) {
    try { agentsGet = ((await import(pathToFileURL(path.join(import.meta.dirname, "../features/agents/server.ts")).href)) as { getAgent: (id: string) => ThingRecord | undefined }).getAgent } catch { agentsGet = null }
  }
  return lookupThing
}

/** The source of a card as our server knows it: Captain, or a real thing (its own record gives the id, kind and name, never what the card said). A string is
 *  the reason there is none. Used when a card is drawn (`verifyTransfer`): a model's `from` is never shown as it was written. */
export function checkFrom(from: unknown, lookup: Lookup): TransferFrom | string {
  const f = from as { kind?: unknown; id?: unknown } | null
  if (f?.kind === "captain") return { kind: "captain", name: "Captain" }
  if ((f?.kind !== "agent" && f?.kind !== "automation" && f?.kind !== "app") || typeof f.id !== "string" || !ID.test(f.id)) return "That is not where an ask can come from."
  let rec: ThingRecord | undefined | null
  try { rec = lookup(f.id) } catch { rec = null }
  if (!rec || rec.id !== f.id || rec.app || thingOf(rec.kind) !== f.kind) return "That chat is not there any more."
  return { kind: f.kind, id: rec.id, name: oneLine(rec.name, 80) }
}

/** What a card shows, checked again when it is drawn (P70, Sonnet review 30 Nov: a model can write a transfer card in its answer, which never went through
 *  `transfer_ask`). Everything shown or used comes from this, never from the card as written: the target and the source are real, named from their own
 *  records; the ask is the card's words, whole, at most 4,000 characters. A string is the plain reason it is not drawn. */
export function verifyTransfer(raw: { ask?: unknown; why?: unknown; to?: unknown; from?: unknown }, lookup: Lookup): TransferProps | string {
  const from = checkFrom(raw.from, lookup)
  if (typeof from === "string") return from
  return makeTransfer({ ask: raw.ask, why: raw.why, to: raw.to }, from, lookup)
}
