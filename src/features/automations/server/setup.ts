// Set up ("it shows the users the ui for setup and config wherever it requires the user input", "I dont
// want any assumptions"): before the plan is written, every start and step with something only the person can decide
// (their sheet, its tab and columns, a channel, an audience, someone's address) is a card on the plan, filled from
// their real account. The builder suggests; the person confirms or changes; the build then goes on with their answers.
import { workspace } from "@/server/viasocket"
import { askAI } from "@/server/ai"
import type { Requester } from "@/server/feature"
import { MODEL, SERVICE } from "@/features/chief/prompt"
import { appInfo, authOf, fieldsOf, type Field } from "./design"
import { accessFor, accountsFor, pinAccount, pinnedOf } from "@/features/connections/server"
import * as S from "./store"
import { optionsFor } from "./options"
import { readable, shows, whenKeys } from "../when"
import { fieldsOf as formFields } from "./form"

/** How a field is answered on its card. */
export type SetupKind = "pick" | "multi" | "choice" | "text" | "number"
export type SetupField = {
  key: string; label: string; kind: SetupKind; required: boolean
  /** viaSocket's own name for it ("Spreadsheet"), for "Make a new spreadsheet" and "Made with the new …" */
  thing?: string
  /** the app has an action that makes a new one of these, so the card may offer "Make a new …" */
  makes?: boolean
  /** its options come from the person's account, listed by POST /api/automations/options */
  fromAccount: boolean
  /** fixed options (a yes or no, a mode) */
  options?: { label: string; value: unknown }[]
  /** fields of the same card it waits for (a tab needs its spreadsheet) */
  needs: string[]
  /** what the builder or viaSocket suggests; the person still confirms it */
  suggest?: Answer
  /** the suggestion is what an earlier part of the system picked under another key (a tab): confirmed against the real list
   *  and fixed when it is there (P142) */
  shared?: boolean
  /** viaSocket's condition for showing it (read by when.ts) */
  when?: string
  help?: string; placeholder?: string; searchable?: boolean
}
/** What the card designer chose for one field (task 1: "the ai can just pick and build the card"). */
/** A placeholder that tells the person what to type ("Enter keywords", "e.g. orders, invoices"), not viaSocket's own
 *  sample value ("Application for job interview"), which reads as if it were their data (walkthrough, 23 Nov). Tested. */
export const hint = (p: string) => /^\s*(enter|type|add|write|e\.?g\.?|eg\b|for example|example|comma|one per|separate)/i.test(p)
/** A field that is what a step writes or sends (subject, message, body), not a choice of the person's. Pure; tested.
 *  Only for a step that writes: a read's subject is a filter the person may know (Gmail's subject words). */
export const isReadKey = (key: string) => /^(get|list|search|find|fetch|read|lookup|retrieve|count|check|query)/i.test(key)
export const isContent = (key: string) => /^(subject|body|message|messagebody|text|html|content|body_?plain|body_?html)$/i.test(key.split(".").at(-1)!)
export type Chosen = { key: string; block?: SetupKind; label?: string; help?: string; /** a text value the words already give ("order" for "order emails") */ value?: string }
export type SetupCard = {
  /** the plan's step name, or "start" */
  step: string
  app: string; appName: string; icon?: string; key: string
  /** "form": a start from an outside form or tool: no app; `form` has the address, the card catches a test entry there */
  kind: "event" | "action" | "form"
  form?: { address: string }
  /** the step in plain words ("Add a row for each email") */
  say: string
  /** the account it uses, as the person knows it; null when the app is not connected */
  account: string | null
  /** two or more accounts of this app: the person picks which on the card (connections test, 23 Nov); `used` is the one
   *  this plan reads with now (the newest unless picked). Ids are our connection rows, never viaSocket's auth ids. */
  accounts?: { id: number; name: string; used: boolean }[]
  /** the app is connected only for some AI agents: the card says so instead of reading through one of them */
  scoped?: boolean
  /** values fixed by an earlier part of the system (D359 step 3), off the card but needed by a field still on it (a tab needs
   *  its spreadsheet): the screen reads its lists with them, so it never says "Choose spreadsheet first" (P142) */
  given?: Record<string, unknown>
  fields: SetupField[]
  /** brought back by systems (withFixed) for answers the person never sees: not on the cards shown */
  hidden?: boolean
  /** why it is asked again (a pick that did not fit, a value that was missing), shown on the card */
  why?: string
  /** values the words settle that come off the card (a Slack message to the person is a direct message, `dmCard`): the
   *  builder keeps them as fixed answers (`FixedCard`) and drops this before the card is stored or shown */
  fixes?: Record<string, Answer>
}
export type Answer = { value: unknown; label: string }
/** "+ Make a new one": the answer's value is { new: "<its name>" }; the builder makes it, then fills what waited on it. */
export const isNew = (v: unknown): v is { new: string } => !!v && typeof v === "object" && !Array.isArray(v) && typeof (v as { new?: unknown }).new === "string"
/** What a new one that starts the automation will hold, as the person wrote it ("Name, Email"): a start has nothing in it
 *  yet, so its entries' fields can only come from them (round, 21 Nov). */
export const holdsOf = (v: unknown): string | undefined => { const h = isNew(v) ? (v as { holds?: unknown }).holds : undefined; return typeof h === "string" && h.trim() ? h.trim().slice(0, 300) : undefined }
/** What the person asked to be made, card by card. */
export function newAsks(setup: Setup | undefined): { step: string; app: string; key: string; field: string; label: string; thing: string; name: string; starts: boolean; holds?: string }[] {
  return (setup?.cards ?? []).flatMap((c, i) => c.fields.flatMap(f => { const v = setup?.answers?.[String(i)]?.[f.key]?.value; return isNew(v) ? [{ step: c.step, app: c.app, key: c.key, field: f.key, label: f.label, thing: f.thing ?? "one", name: v.new, starts: c.kind === "event", ...(holdsOf(v) ? { holds: holdsOf(v) } : {}) }] : [] }))
}
/** Answers the system already fixed (D359 step 3), by the card they belong to; its fields are off the card. */
export type FixedCard = { step: string; app: string; appName: string; key: string; kind: SetupCard["kind"]; answers: Record<string, Answer> }
export type Setup = { cards: SetupCard[]; answers: Record<string, Record<string, Answer>> | null; fixed?: FixedCard[] }
/** What the cards ask, in a line: "Slack: channel; Google Sheets: spreadsheet, tab". */
export const setupWords = (s: Setup) => s.cards.map(c => `${c.appName}: ${c.fields.filter(f => f.required || f.fromAccount).map(f => f.label.toLowerCase()).join(", ") || "confirm the step"}`).join("; ").slice(0, 300)

/** What the builder asks for: one entry per start or step that needs the person. */
export type SetupAsk = { step: string; app: string; key: string; say?: string; /** the start is an outside form or tool: a form card, not an app's */ outside?: boolean; ask?: string[]; suggest?: Record<string, unknown>; why?: string }

/** Never on a card: content and wiring the builder fills from earlier steps (a message, a row's values, buttons). */
const NOT_ASKED = /^(input groups|markdown|html|dictionary|aifield|help|json|code)$/i

const kindOf = (f: Field): SetupKind | null => {
  const t = String(f.type ?? "").toLowerCase()
  if (t === "multiselect" || t === "checkbox") return "multi"
  if (t === "number" || t === "integer") return "number"
  if (f.fromAccount) return "pick"
  if (f.options?.length) return f.options.length <= 4 ? "choice" : "pick"
  if (t === "boolean") return "choice"
  if (/dropdown|select/.test(t)) return "pick"
  if (NOT_ASKED.test(t)) return null
  return "text"
}

/** The fields of one start or step that go on its card: every field from the person's account that is required, every
 *  required fixed choice (with its preset), and whatever the builder adds (`ask`: someone's address, an optional label).
 *  Fields shown only in one mode, and content the builder writes, stay off. Exported for its test. */
export function personFields(fields: Field[], ask: string[] = [], event = false): Field[] {
  const asked = new Set(ask)
  const choice = (f: Field) => !!f.options?.length || String(f.type).toLowerCase() === "boolean"
  // on every card: what comes from their account (a sheet, a channel, an audience). On a start's card also its required
  // choices (replies or not): how it starts is the person's. A step's modes and switches (Gmail's search mode, a
  // scheduled message) are the builder's to fill from the words (20 Nov: asking them made the plan worse).
  const base = fields.filter(f => {
    if (asked.has(f.key)) return kindOf(f) !== null
    if (f.shownWhen || !f.required || kindOf(f) === null) return false
    return !!f.fromAccount || (event && choice(f))
  })
  // an account list shown by a choice (Slack's "Message to: a channel or a person", then its channels): the choice and
  // the lists it shows go on the card together (20 Nov: no Slack card at all, the channel was the builder's guess)
  const byKey = new Map(fields.map(f => [f.key, f]))
  const revealed = fields.filter(f => f.fromAccount && f.when && f.requiredIfShown && kindOf(f) !== null && whenKeys(f.when).length > 0 && whenKeys(f.when).every(k => byKey.get(k) && (choice(byKey.get(k)!) || byKey.get(k)!.fromAccount)))
  for (const f of revealed) { base.push(f); for (const k of whenKeys(f.when!)) if (!base.some(x => x.key === k)) base.push(byKey.get(k)!) }
  const on = new Set(base.map(f => f.key))
  // what an account list on the card waits on (Sheets' Columns read "first row has column names"), and choices shown
  // once others on the card are set: on the card too, when it waits only on fields there
  const wanted = new Set(base.flatMap(f => f.needs ?? []))
  const later = fields.filter(f => !on.has(f.key) && kindOf(f) !== null && choice(f) && (wanted.has(f.key) || (event && f.when && (f.requiredIfShown || f.preset))) && (!f.when || (whenKeys(f.when).length > 0 && whenKeys(f.when).every(k => on.has(k)))))
  const keep = new Set([...on, ...later.map(f => f.key)])
  return fields.filter(f => keep.has(f.key))
}

/** The card's fields from the designer's choice, held by our code: only real keys; every field viaSocket requires from the
 *  account (not hidden by a mode) is on it whatever was chosen; and what a chosen field waits on (a tab's spreadsheet). */
export function guardedFields(fields: Field[], chosen: Chosen[], ask: string[] = []): Field[] {
  const byKey = new Map(fields.map(f => [f.key, f]))
  const keep = new Set([...chosen.map(c => c.key), ...ask].filter(k => byKey.has(k) && kindOf(byKey.get(k)!) !== null))
  for (const f of fields) if (f.required && f.fromAccount && !f.shownWhen && !f.when && kindOf(f) !== null) keep.add(f.key)
  for (let grew = true; grew;) { grew = false; for (const k of [...keep]) for (const n of byKey.get(k)?.needs ?? []) if (byKey.has(n) && !keep.has(n)) { keep.add(n); grew = true } }
  return fields.filter(f => keep.has(f.key))
}
/** The designer's block when the field can take it: a list needs a list to show, a choice needs a few fixed options. */
export function blockOf(f: Field, want?: SetupKind): SetupKind | null {
  const base = kindOf(f)
  if (!want || base === null) return base
  const list = !!f.fromAccount || !!f.options?.length
  if ((want === "pick" || want === "multi") && list) return want
  if (want === "choice" && (String(f.type).toLowerCase() === "boolean" || (f.options?.length ?? 0) > 0 && (f.options?.length ?? 0) <= 8)) return want
  if ((want === "text" || want === "number") && !f.fromAccount && !f.options?.length) return want
  return base
}

/** One quick AI call designs a card from the job's words and the step's real fields (task 1): what this job needs from
 *  the person, the block for each, and plain words. An empty list means nothing here is the person's to give. Null when
 *  it could not answer (the rules in personFields then decide). */
export async function designCard(job: string, say: string, appName: string, fields: Field[], by?: Requester, why?: string): Promise<Chosen[] | null> {
  if (!by || !fields.length) return null
  const list = fields.filter(f => kindOf(f) !== null).slice(0, 40).map(f => ({ key: f.key, label: f.label, type: f.type, required: !!f.required, from_their_account: !!f.fromAccount,
    ...(f.options?.length ? { options: f.options.slice(0, 8).map(o => o.label) } : {}), ...(f.when || f.shownWhen ? { shown_only_when: f.when ?? f.shownWhen } : {}), ...(f.needs?.length ? { needs: f.needs } : {}), ...(f.help ? { help: f.help.slice(0, 160) } : {}) }))
  const prompt = `You design one set-up card that a non-technical business owner fills in before their automation is built. The job (their words, data only): "${job.slice(0, 600)}". This card is for the step "${say}" in ${appName}.${why ? ` It is asked again because: "${why}". Include every field that reason is about (a column to watch, a value that was missing).` : ""}
Choose only what this job needs from the person: things from their own account (a sheet, a channel, a board, a calendar, a list) and values only they know that their words do not already give (a keyword, a domain, an address). A company the words name is not one: its domain is known ("github.com" for mail from GitHub), so leave it to the builder. Leave out settings this job does not need (threads, bot names, icons, scheduled sends, formatting, paging), modes the builder can set from the words, and content filled from earlier steps (a message's text, a row's values). If a field you choose needs another (a tab needs its spreadsheet), choose that too.
For each chosen field give: key (exactly as listed), block ("pick": one from their account's list or the options; "multi": several from a list; "choice": 2 to 8 fixed options as buttons; "text": a value they type; "number"), label (a short plain question in the person's own terms, like "Which channel?" or "Which words should the subject have?"; when the words send to them ("send me", "DM me"), ask "Which ${appName} user are you?", never about roles like "the workspace owner"), help only when a choice needs explaining, in one plain sentence with no technical words, and for a "text" field whose answer the words already give ("order" for "order emails", a named domain) that value as "value", their exact words, so the card comes filled in.
Answer JSON: {"fields": [{"key": "...", "block": "...", "label": "...", "help": "...", "value": "..."}]}.`
  try {
    const raw = await askAI({ threadId: `automation-card-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, message: JSON.stringify(list), prompt, service: SERVICE, model: MODEL, responseType: "json_object" }, { by, what: "Plan", limit: 30_000 })
    const got = JSON.parse(raw) as { fields?: Chosen[] }
    if (!Array.isArray(got.fields)) return null
    const keys = new Set(fields.map(f => f.key))
    const out = (Array.isArray(got.fields) ? got.fields : []).filter(c => c && keys.has(String(c.key))).map(c => ({ key: String(c.key), block: c.block, label: typeof c.label === "string" ? c.label.slice(0, 80) : undefined, help: typeof c.help === "string" && c.help.trim() ? c.help.slice(0, 200) : undefined, value: typeof c.value === "string" && c.value.trim() ? c.value.trim().slice(0, 120) : undefined }))
    // nothing chosen is an answer (the words say it all: "invoice in the subject"); only a choice of keys that are all
    // unreal falls back to the rules
    if (!out.length && got.fields.length) { console.warn(`[automations] card design for ${appName} named no real field: ${raw.slice(0, 300)}`); return null }
    return out
  } catch (err) { console.warn("[automations] card design fell back to the rules:", (err as Error).message); return null }
}

const BOOL = [{ label: "Yes", value: true }, { label: "No", value: false }]
/** A field's words for a person ("I dont want to show such technical text"): no trigger, ID, JSON. */
export const plain = (s: string) => s.replace(/\b(trigger|webhook|json|payload|token)\b/gi, "").replace(/\b(ids?|identifier)\b/gi, "").replace(/\s{2,}/g, " ").replace(/\s+([?.,])/g, "$1").trim()
/** Help worth showing: what a choice means, never how to find an id by hand. */
const helpOf = (f: Field) => (!f.help || f.fromAccount || /\b(id|url|manually|enter|trigger|webhook|json)\b/i.test(f.help) ? undefined : f.help)
const labelOf = (opts: { label: string; value: unknown }[] | undefined, v: unknown) => opts?.find(o => JSON.stringify(o.value) === JSON.stringify(v) || String(o.value) === String(v))?.label

/** One card's fields, with suggestions: the builder's (its label from the real options it read), else viaSocket's
 *  preset, else the one choice made here before for this app and field. */
export function fieldsFor(slug: string, fields: Field[], ask: string[] | undefined, suggest: Record<string, unknown> | undefined, known: { choices: Record<string, { label: string; value: string }[]> }, event = false, words = "", chosen?: Chosen[] | null, writes = false): SetupField[] {
  const keys = new Set(fields.map(f => f.key))
  // whatever the builder wants to set from the account is the person's to confirm, required or not (20 Nov: Slack's
  // channel on a new-message start was optional, so no card showed and the builder set #social itself)
  // a suggestion under a loose key ("channel" for channel_id, its label) lands on its field
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, "")
  const keyOf = (k: string) => fields.find(f => f.key === k)?.key ?? fields.find(f => { const last = norm(f.key.split(".").at(-1)!); return last === norm(k) || last.startsWith(norm(k)) || norm(f.label ?? "") === norm(k) })?.key
  suggest = Object.fromEntries(Object.entries(suggest ?? {}).flatMap(([k, v]) => { const key = keyOf(k); return key ? [[key, v]] : [] }))
  const wants = [...(ask ?? []), ...Object.keys(suggest).filter(k => fields.some(f => f.key === k && f.fromAccount))]
  // a writing step's optional list from their account (a Gmail label on a send) is on its card only when the builder
  // asked for it or wants to set it (live proofs, 25 Nov: a stray optional label field on the send card)
  if (chosen && !event) chosen = chosen.filter(c => { const f = fields.find(x => x.key === c.key); return !f || f.required || !f.fromAccount || wants.includes(c.key) || !writes })
  const pick = new Map((chosen ?? []).map(c => [c.key, c]))
  const picked = chosen ? guardedFields(fields, chosen, wants) : personFields(fields, wants, event), onCard = new Set(picked.map(f => f.key))
  return picked.map(f => {
    const kind = blockOf(f, pick.get(f.key)?.block)!
    const options = f.options?.length ? f.options : String(f.type).toLowerCase() === "boolean" ? BOOL : undefined
    const read = known.choices[`${slug}:${f.key}`]
    let s: Answer | undefined
    const want = suggest?.[f.key]
    if (want !== undefined && want !== null && want !== "") {
      const vals = Array.isArray(want) ? want : [want]
      const labels = vals.map(v => labelOf(read, v) ?? labelOf(options, v) ?? String(v))
      s = { value: kind === "multi" ? vals : want, label: labels.join(", ") }
    } else if (options && words && named(options, words)) { const n = named(options, words)!; s = { value: n.value, label: n.label } }
    else if (f.preset) s = { value: f.preset.value, label: f.preset.label }
    // a text the words already give, as the card designer read it (the subject-words box was
    // empty under viaSocket's own example "Application for job interview" for "order emails")
    else if ((kind === "text" || kind === "number") && pick.get(f.key)?.value) s = { value: pick.get(f.key)!.value!, label: pick.get(f.key)!.value! }
    // never a choice made for another automation (20 Nov: an orders sheet was suggested for a mail log)
    return {
      // a condition we cannot read never makes a field required: shown, optional (20 Nov: a Gmail label filter was forced)
      key: f.key, label: plain(pick.get(f.key)?.label || f.label || f.key) || f.key, kind, ...(f.label ? { thing: plain(f.label).toLowerCase() } : {}), required: !!f.required || (!!f.requiredIfShown && readable(f.when)) || !!ask?.includes(f.key) || (pick.has(f.key) && !!f.when && !onCard.has(whenKeys(f.when)[0] ?? "")), fromAccount: !!f.fromAccount, // a chosen field shown by a mode that is not on the card always shows: the builder sets that mode to match (live test,
      // 21 Nov: Gmail asked three times for client addresses, but their box shows only when "Search By" is sender email, which
      // was not on the card, so it never showed)
      ...(f.when && (!chosen || whenKeys(f.when).every(k => onCard.has(k))) ? { when: f.when } : {}),
      ...(options ? { options } : {}), needs: (f.needs ?? []).filter(k => keys.has(k)),
      ...(s ? { suggest: s } : {}), ...(pick.get(f.key)?.help ? { help: plain(pick.get(f.key)!.help!) } : helpOf(f) ? { help: helpOf(f) } : {}), ...((kind === "text" || kind === "number") && f.placeholder && hint(f.placeholder) ? { placeholder: f.placeholder } : {}), ...(f.searchable ? { searchable: true } : {}),
    }
  })
}

/** The one account whose address the words name, by our id; null when none or more than one is named. Exported for its test. */
export function namedAccount(list: { id: number; account: string }[], words: string): number | null {
  const said = words.toLowerCase()
  const hits = list.filter(a => a.account.split(" · ").map(x => x.trim().toLowerCase()).some(x => x.includes("@") && new RegExp(`(^|[^a-z0-9._%+-])${x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9.-]|\\.(\\s|$))`).test(said)))
  return hits.length === 1 ? hits[0].id : null
}

/** An app's accounts for its card, only when there is a choice to make. With nothing picked yet the newest is used, so an
 *  account connected just now in this chat is the one the plan reads with (connections test, 23 Nov). `used`: the account
 *  the card ticks, pinned to the draft only once the card is shown (`cardsFor`): a card whose fields all leave it shows no
 *  account, and a pin then kept `senderFor` from sending from the account a send-only reminder is addressed to (D410 gate
 *  run, A04, 10 Dec: "remind me every friday" asked each run). Exported for its test. */
export function accountsOf(slug: string, owner?: string, words = ""): Pick<SetupCard, "accounts"> & { used?: number } {
  let list = accountsFor(slug, owner)
  if (list.length < 2) return {}
  // the account the person named in the chat is the one ticked, never the newest over it (live proofs, 25 Nov: they said
  // sam@acme.com and the card ticked the other Gmail). Only before anything is pinned, so a tap on the card wins.
  const named = owner?.startsWith("draft-") && pinnedOf(owner, slug) === undefined ? namedAccount(list, words) : null
  if (named !== null && pinAccount(owner!, slug, named)) list = accountsFor(slug, owner)
  // the card shows the account it reads with, and the plan keeps it: an account connected while the person picks shows
  // on the card to tap, never a silent switch under picks made from the first one
  const used = list.find(a => a.used)
  // a change never pins before it is taken (audit, 23 Nov)
  return { accounts: list.map(a => ({ id: a.id, name: a.name, used: a.used })), ...(owner?.startsWith("draft-") && used ? { used: used.id } : {}) }
}

/** The card of an outside form start: its address, and one required answer, which test entry to plan with. The answer's
 *  value is { entry: true } (the one caught, kept by our server) or { fields: [names] } (made-up entries in that shape). */
export const FORM_FIELD = "entry"
export function formCard(say: string, address: string): SetupCard {
  return { step: "start", app: "", appName: "Your form", key: "form", kind: "form", say: say.slice(0, 120) || "When your form sends an entry", account: "form", form: { address },
    fields: [{ key: FORM_FIELD, label: "Test entry", kind: "text", required: true, fromAccount: false, needs: [] }] }
}
/** The form answer, read: "caught", "fields" with the cleaned names, or null (nothing usable). */
export function formAnswer(a: Answer | undefined, clean: (v: unknown) => string[]): { caught: true } | { fields: string[] } | null {
  const v = a?.value as { entry?: unknown; fields?: unknown } | undefined
  if (v?.entry === true) return { caught: true }
  const fields = clean(v?.fields)
  return fields.length ? { fields } : null
}

/** The cards for what the builder asked, from viaSocket's fields; a start or step with nothing to decide has no card. */
export async function cardsFor(asks: SetupAsk[], known: { choices: Record<string, { label: string; value: string }[]> }, words = "", by?: Requester): Promise<SetupCard[]> {
  const labels = await workspace().listConnections().catch(() => []) as unknown as { id: string; connection_label?: unknown }[]
  const cards = await Promise.all(asks.slice(0, 6).map(async a => {
    const info = await appInfo(a.app), act = info?.actions.find(x => x.key === a.key)
    if (!info || !act) return null
    const fields = await fieldsOf(info.serviceId, act.key, act.type === "trigger" ? "trigger" : "action")
    const [auth, designed] = await Promise.all([authOf(info.slug, info.serviceId, { planning: true, agent: by?.id }).catch(() => null), designCard(words, String(a.say ?? act.name), info.name, fields, by, a.why)])
    // what a writing step writes or sends (an email's subject, its text) is the builder's, never a question on the card
    // (manager, 23 Nov: the live check met "What should the email subject be?" once the designer was asked for values)
    const chosen = designed && act.type !== "trigger" && !isReadKey(act.key) ? designed.filter(c => !isContent(c.key)) : designed
    const acc = accountsOf(info.slug, by?.id, words)
    const card: SetupCard = {
      step: a.step || (act.type === "trigger" ? "start" : act.key), app: info.slug, appName: info.name, ...(info.icon ? { icon: info.icon } : {}), key: act.key,
      kind: act.type === "trigger" ? "event" : "action", say: String(a.say ?? act.name).slice(0, 120),
      account: auth ? accountWords(labels.find(c => c.id === auth)?.connection_label) ?? info.name : null,
      ...(!auth && accessFor(info.slug, by?.id) === "limited" ? { scoped: true } : {}),
      ...(acc.accounts ? { accounts: acc.accounts } : {}),
      fields: fieldsFor(info.slug, fields, a.ask, a.suggest, known, act.type === "trigger", words, chosen, act.type !== "trigger" && !isReadKey(act.key)),
      ...(a.why ? { why: String(a.why).slice(0, 200) } : {}),
    }
    // "Make a new …" only where this app can make one (the team's live test, 22 Nov: a Google Docs card offered a new folder, which
    // only Google Drive makes; the builder could not, asked again with the choice still filled, and went round)
    for (const f of card.fields) if (f.fromAccount) f.makes = canMake(f.thing ?? f.label, info.actions)
    // a thing the words name outright ("a sheet called Leads"): only that exact one, else "Make a new one" with that name
    // (round, 21 Nov: "a Google Sheet called Test automations contacts" suggested the existing "Test automations sheet",
    // because every word of it is in the ask; accepting it would have written into a sheet the person did not mean)
    if (auth && words) await Promise.all(card.fields.filter(f => f.fromAccount && f.kind === "pick" && !f.needs.length).map(async f => {
      const name = calledIn(words, [f.thing ?? f.label, card.appName])
      if (!name) return
      const o = await optionsFor(info.slug, act.key, f.key, {}, undefined, by?.id).catch(() => null)
      if (!o) return
      const flat = (x: unknown) => String(x).trim().toLowerCase()
      const exact = o.options.find(x => flat(x.label) === flat(name))
      if (exact) f.suggest = { value: exact.value, label: exact.label }
      else if (f.makes) f.suggest = { value: { new: name }, label: `New: ${name}` }
    }))
    // the person's own name for it in their words ("my Orders sheet"): suggested, still theirs to confirm
    // a suggestion known only by its value (a Slack user id) gets its name from the real list, or is dropped
    if (auth) await Promise.all(card.fields.filter(f => f.fromAccount && f.suggest && f.suggest.label === (Array.isArray(f.suggest.value) ? (f.suggest.value as unknown[]).map(String).join(", ") : String(f.suggest.value)) && f.needs.every(k => card.fields.find(x => x.key === k)?.suggest)).map(async f => {
      const chosen = Object.fromEntries(f.needs.map(k => [k, card.fields.find(x => x.key === k)!.suggest!.value]))
      const o = await optionsFor(info.slug, act.key, f.key, chosen, undefined, by?.id).catch(() => null)
      const vals = Array.isArray(f.suggest!.value) ? (f.suggest!.value as unknown[]) : [f.suggest!.value]
      // by its value, or by its name as the words gave it ("#social" is the option labelled social)
      const bare = (x: unknown) => String(x).replace(/^[#@]/, "").trim().toLowerCase()
      const hits = vals.map(v => o?.options.find(x => String(x.value) === String(v)) ?? o?.options.find(x => bare(x.label) === bare(v)))
      if (hits.every(Boolean)) f.suggest = { value: f.kind === "multi" ? hits.map(h => h!.value) : hits[0]!.value, label: hits.map(h => h!.label).join(", ") }
      else delete f.suggest
    }))
    if (auth && words) await Promise.all(card.fields.filter(f => f.fromAccount && (f.kind === "pick" || f.kind === "multi") && !f.suggest && f.needs.every(k => card.fields.find(x => x.key === k)?.suggest)).map(async f => {
      const chosen = Object.fromEntries(f.needs.map(k => [k, card.fields.find(x => x.key === k)!.suggest!.value]))
      const o = await optionsFor(info.slug, act.key, f.key, chosen, undefined, by?.id).catch(() => null)
      const hit = o ? named(o.options, words) : null
      if (hit) f.suggest = f.kind === "multi" ? { value: [hit.value], label: hit.label } : { value: hit.value, label: hit.label }
    }))
    // a suggestion still known only by its own words (the builder named a document it did not find) is never shown as if it
    // were real: it becomes "Make a new one" with that name where this app makes one, else it is dropped (confirming round,
    // 22 Nov: "Test automations log 3" sat on the card as a chosen document that did not exist, and its name went into the plan)
    for (const f of card.fields) {
      const sg = f.suggest
      if (!f.fromAccount || !sg || isNew(sg.value) || typeof sg.value !== "string" || sg.label !== sg.value) continue
      if (f.options?.some(o => String(o.value) === sg.value)) continue
      if (f.makes && !/^[A-Za-z0-9_-]{15,}$/.test(sg.value)) f.suggest = { value: { new: sg.value }, label: `New: ${sg.value}` }
      else delete f.suggest
    }
    // an address the words already give is never asked again: a typed recipient box goes when the words hold an email
    // address (manager's ticket, 26 Nov: "Gmail: which email address should receive the summary?" with the address in the
    // ask, drafts 18267c44f3b7, c5597faafad1, 11acff02065f); the builder sets it from the words
    // one the builder asked for by name stays (someone else's address the words do not give: "email my client, copy me")
    // (29 Nov, live: "email me" still asked "Which Gmail user are you?" because the builder named `to`: only words that name
    // someone else keep a box the builder asked for)
    card.fields = card.fields.filter(f => !givenAddress(f, words) || ((a.ask ?? []).includes(f.key) && OTHER_PERSON.test(words)))
    // "tell me on Slack" is a direct message to them: no "Send to" and no channel on the card, only which Slack user they
    // are, suggested from their connected account when one user alone matches it (D410, 10 Dec: bench D01 asked a channel)
    const dm = dmCard(card, fields, words)
    if (dm) {
      Object.assign(card, dm.card, { fixes: dm.fixed })
      const user = card.fields.find(f => f.key === dm.user)
      if (auth && user && !user.suggest) {
        const o = await optionsFor(info.slug, act.key, dm.user, Object.fromEntries(Object.entries(dm.fixed).map(([k, v]) => [k, v.value])), undefined, by?.id).catch(() => null)
        const me = o ? ownUser(o.options, card.account) : null
        if (me) user.suggest = user.kind === "multi" ? { value: [me.value], label: me.label } : { value: me.value, label: me.label }
      }
    }
    const shown = card.fields.length > 0 || !auth
    // the plan keeps the account its card showed; a card that is not shown pins nothing (A04, `accountsOf`)
    if (shown && card.accounts && acc.used !== undefined) pinAccount(by!.id!, info.slug, acc.used)
    return shown ? card : null
  }))
  return cards.filter((c): c is SetupCard => !!c)
}

/** A typed box (not a pick from the account) whose suggested value the words say outright, as a whole phrase ("support" in
 *  "with support in the subject"): settled by the person, so it is a fixed answer, not a question. Pure; exported for its test. */
export function givenText(fields: SetupField[], words: string): { fields: SetupField[]; fixes: Record<string, Answer> } {
  const flat = (x: string) => ` ${x.toLowerCase().replace(/[^a-z0-9@.]+/g, " ").trim()} `
  const w = flat(words), fixes: Record<string, Answer> = {}
  const kept = fields.filter(f => {
    const v = f.suggest?.value
    if (f.kind !== "text" || f.fromAccount || typeof v !== "string") return true
    const t = v.trim()
    if (t.length < 2 || t.length > 60 || !w.includes(flat(t))) return true
    fixes[f.key] = { value: t, label: t }
    return false
  })
  return { fields: kept, fixes }
}
/** A box for a recipient's email address (to, cc, bcc, email, recipient) that the person types, not a pick from their
 *  account, when their words already settle it: they hold an email address, or the send is to the person themselves
 *  ("email me", "send me", whose address the builder knows; live proof, 26 Nov: a send-to-me card asked "Which Gmail user
 *  are you?" as a free-text box). A pick from their account (Slack's "Which Slack user are you?") stays. Exported for its test. */
export const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/
/** Words that name someone other than the person, whose address the words may not give ("email my client, copy me"). */
export const OTHER_PERSON = /\b(clients?|customers?|team|boss|manager|colleagues?|someone|somebody|him|her|them|their|people|everyone|others?|vendors?|suppliers?|partners?|candidates?)\b/i
/** The send is to the person, in their words ("email me") or in Captain's, which speak to them ("Email the stories and links to
 *  you": the card's words are the job and Captain's instructions, so "to you" is the person; live 30 Nov, P143, a send-to-me
 *  card still asked "Which Gmail user are you?" because only "me" was read). Captain also writes "the person" for them (P149, daily
 *  job 3, 30 Nov: "email the person the current Hacker News front-page story titles" still asked). "Your inbox" alone is where mail is read, not who
 *  gets it ("when an invoice lands in your inbox, forward it to the accountant"), so only "to/into your inbox" counts (review). */
/** Captain also writes "the account owner" and "my own connected Gmail address" (D410 gate run, A01 and A09, 10 Dec: both cards
 *  asked "Which Gmail user are you?" and the bench typed "Test" into it). */
export const TO_ME = /\b(email|e-mail|mail|send|tell|notify|message|remind)\s+(me|you|the person|the user|the (account )?owner)\b|\bto (me|you|the person|the user|the (account )?owner)\b|\b(to|into) (my|your|the person's) (inbox|email)\b|\b(to|at) (my|your) own\b/i
export function givenAddress(f: { key: string; label?: string; fromAccount?: boolean; kind?: string }, words: string): boolean {
  if (f.fromAccount || (f.kind && f.kind !== "text")) return false
  // a typed box asking who the person is: the designer read the send as theirs, and the builder knows their address, so it is
  // never theirs to type, whatever the words (D410 gate run, A01 and A09: Captain's "the account owner" and "my own connected
  // Gmail address" passed no rule, and the bench typed "Test")
  if (/user are you/i.test(f.label ?? "")) return true
  if (!(EMAIL.test(words) || TO_ME.test(words))) return false
  const last = f.key.split(".").at(-1)!.toLowerCase()
  return /^(to|cc|bcc|emails?|recipients?|to_?emails?|email_?address(es)?|send_?to|receiver)$/.test(last) || /e-?mail address|recipient/i.test(f.label ?? "")
}
/** The one option the words name outright: every word of its label (3+ letters) is in the words, and only one does. */
/** Whether an app makes a new one of a thing: one of its actions creates or adds and names the thing ("Create a
 *  Spreadsheet" for a spreadsheet, "Create Subsheet" for a sheet, "Create Document From Text" for a document; no action
 *  of Google Docs names a folder). */
export function canMake(thing: string, actions: { key: string; name?: string; type?: string }[]): boolean {
  const want = (thing.toLowerCase().match(/[a-z]{3,}/g) ?? []).map(w => w.replace(/s$/, ""))
  return actions.some(a => a.type !== "trigger" && (/^create/i.test(a.key) || (/^add/i.test(a.key) && !/_(to|in|into)_/i.test(a.key))) && want.some(w => `${a.key} ${a.name ?? ""}`.toLowerCase().replace(/_/g, " ").includes(w)))
}
/** The name the words give a thing outright: "a Google Sheet called Test automations leads", "the channel named ops".
 *  `things` are the field's and the app's words ("spreadsheet", "google sheets"); the word before "called" must belong to
 *  one of them. Null when the words name nothing that way. */
export function calledIn(words: string, things: string[]): string | null {
  const want = things.flatMap(t => t.toLowerCase().match(/[a-z]{3,}/g) ?? [])
  for (const m of words.matchAll(/([A-Za-z]+)\s+(?:called|named|titled)\s+["“']?([^"”'\n,.;!?]+?)["”']?(?=\s*(?:[,.;!?]|$|\s(?:and|with|to|then|when|for|every|each|in|on)\s))/g)) {
    const before = m[1].toLowerCase(), name = m[2].trim()
    if (name && want.some(w => w.includes(before) || before.includes(w))) return name.slice(0, 100)
  }
  return null
}
export function named(options: { label: string; value: unknown }[], words: string): { label: string; value: unknown } | null {
  const said = new Set(words.toLowerCase().match(/[a-z0-9]+/g) ?? [])
  const hits = options.filter(o => { const w = o.label.toLowerCase().match(/[a-z0-9]+/g)?.filter(x => x.length >= 3) ?? []; return w.length > 0 && w.every(x => said.has(x)) })
  return hits.length === 1 ? hits[0] : null
}

/** A connection's label as a person reads it: its email or name ({"Email": "a@b.com"} or plain text). */
export function accountWords(label: unknown): string | null {
  if (!label) return null
  if (typeof label === "string") { try { return accountWords(JSON.parse(label)) } catch { return label.slice(0, 80) } }
  if (typeof label === "object") { const v = Object.values(label as Record<string, unknown>).find(x => typeof x === "string" && x.trim()); return v ? String(v).slice(0, 80) : null }
  return null
}

/** A Slack message to the person themselves, in their words or Captain's ("tell me on Slack", "DM me", "send you a Slack
 *  message"), when no channel is named anywhere in them (D410, 10 Dec: bench D01 "When a card moves to Done on my Trello
 *  board, tell me on Slack." got a card asking which channel). Captain's "the person" and "the owner" count too (P149). A named channel ("#wins", "the sales channel") leaves the
 *  card to the designer, since one plan may post there and DM the person too. */
export const SLACK_TO_ME = /\b(tell|message|dm|ping|notify|alert|remind|send|update|let)\s+(me|you|the person|the owner)\b[^.;\n]{0,40}\bslack\b|\bslack\s+(me|you)\b|\b(dm|direct[- ]message)\s+(me|you|the person|the owner)\b|\bto (me|you|the person|the owner)\b[^.;\n]{0,30}\bslack\b|\bslack\b[^.;\n]{0,30}\bto (me|you|the person|the owner)\b/i
const NAMES_CHANNEL = /(^|[^\w&])#[a-z0-9]|\bchannels?\b/i
export const slackToMe = (words: string) => SLACK_TO_ME.test(words) && !NAMES_CHANNEL.test(words)
const MESSAGE_TO = /(^|\.)messageto$/i, CHANNEL_KEY = /(^|\.)channel(_?id)?$/i, USER_KEY = /(^|\.)user(_?id)?$/i
/** A Slack card for a message to the person (`slackToMe`): its "Send to" choice is fixed to a direct message and comes off
 *  the card, with every field shown only for another choice (the channel list), and the card asks which Slack user they
 *  are. `all` is the action's own fields. Answers the new card, the fixed choice and the user field's key; null when the
 *  card is not one (another app, a start, an action with no "Send to" or user list, words that name a channel). Pure. */
export function dmCard(card: SetupCard, all: Field[], words: string): { card: SetupCard; fixed: Record<string, Answer>; user: string } | null {
  if (card.app !== "slack" || card.kind !== "action" || !slackToMe(words)) return null
  const to = all.find(f => MESSAGE_TO.test(f.key)), user = all.find(f => USER_KEY.test(f.key) && f.fromAccount)
  const dm = to?.options?.find(o => String(o.value).toLowerCase() === "user")
  if (!to || !user || !dm) return null
  const set = { [to.key]: dm.value }
  const have = card.fields.find(f => f.key === user.key) ?? fieldsFor(card.app, all, [user.key], undefined, { choices: {} }, false, "", null, true).find(f => f.key === user.key)
  if (!have) return null
  const asked: SetupField = { ...have, label: "Which Slack user are you?", required: true }
  delete asked.when
  // what waits on "Send to" stays only if a direct message shows it (then with no condition left); a channel list goes
  const fields = card.fields.flatMap(f => {
    if (f.key === to.key || f.key === user.key || CHANNEL_KEY.test(f.key)) return []
    if (!f.when || !whenKeys(f.when).includes(to.key)) return [f]
    if (!shows(f.when, set)) return []
    const { when: _w, ...rest } = f
    return [rest]
  })
  // the screen reads the user list with the fixed choice, as with a system's (`given`), so it never says "Choose Send to first"
  return { card: { ...card, fields: [...fields, asked], given: { ...(card.given ?? {}), ...set } }, fixed: { [to.key]: { value: dm.value, label: dm.label } }, user: user.key }
}
/** The person's own entry in an app's user list, matched to the connected account only on the whole address in a label or on
 *  the whole name (every word of the address's name part, two words or more, or of an account that is a name), and only when
 *  one entry alone matches. A single shared word is never enough (A6, 10 Dec: "sam@" suggested a coworker called Sam). With
 *  no match there is no suggestion and the person picks. Pure. */
export function ownUser(options: { label: string; value: unknown }[], account: string | null | undefined): { label: string; value: unknown } | null {
  const a = String(account ?? "").trim().toLowerCase()
  if (!a || !options.length) return null
  const whole = a.includes("@") ? options.filter(o => String(o.label).toLowerCase().includes(a)) : []
  if (whole.length === 1) return whole[0]
  if (whole.length > 1) return null
  const local = /([a-z0-9._-]+)@/.exec(a)?.[1]
  const me = (local ? local.split(/[._-]+/) : a.split(/[^a-z0-9]+/)).filter(Boolean)
  if (me.length < 2 || me.some(w => w.length < 2)) return null // one word is not a full name
  const hits = options.filter(o => { const l = String(o.label).toLowerCase().split(/[^a-z0-9]+/); return me.every(w => l.includes(w)) })
  return hits.length === 1 ? hits[0] : null
}

/** What is still missing in the person's answers: required fields with no value. Empty when the setup is complete. */
const appNameOf = (c: SetupCard) => c.appName
export function missing(setup: Setup, answers: Record<string, Record<string, Answer>>): string[] {
  const out: string[] = []
  setup.cards.forEach((c, i) => {
    if (c.kind === "form") { if (!formAnswer(answers[String(i)]?.[FORM_FIELD], formFields)) out.push("your form: a test entry, or the fields it sends"); return }
    if (!c.account) out.push(`connect ${c.appName}`)
    const values = Object.fromEntries(Object.entries(answers[String(i)] ?? {}).map(([k, v]) => [k, v.value]))
    for (const f of c.fields) {
      const v = answers[String(i)]?.[f.key]?.value
      if (!shows(f.when, values)) continue
      if (f.needs.some(k => isNew(values[k]))) continue // made together with the new one
      if (f.required && (v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length))) out.push(`${c.appName}: ${f.label}`)
      if (c.kind === "event" && isNew(v) && !f.needs.some(k => isNew(values[k])) && !holdsOf(v)) out.push(`${c.appName}: what each new entry in "${v.new}" will have`)
      // a new one of something this app cannot make (makes is false, not just unknown on an older card): pick an existing one
      if (isNew(v) && f.makes === false) out.push(`${c.appName}: ${f.label} (${appNameOf(c)} cannot make a new ${f.thing ?? "one"}, so pick one you have)`)
    }
  })
  return out
}

/** The answers as the builder reads them, by step: "start: Gmail Email Trigger Behavior = Only the first email (value …)". */
export function answersWords(setup: Setup): string {
  return setup.cards.map((c, i) => {
    const a = setup.answers?.[String(i)] ?? {}
    return `${c.step} (${c.appName} ${c.key}): ${Object.entries(a).map(([k, v]) => `${k} = ${v.label} (value ${JSON.stringify(v.value)})`).join("; ") || "nothing to choose"}`
  }).join("\n")
}

/** The person's answers into the plan, over whatever the builder wrote (their choice always wins): a step's field as
 *  a fixed value (lists and yes or no as JSON), a start's setting as is. Changes the plan in place. */
export function applyAnswers(plan: { starts: { type: string; app?: string; event?: string; inputs?: Record<string, unknown> }[]; steps: { type: string; name: string; app?: string; action?: string; fields?: Record<string, unknown> }[] }, setup: Setup | undefined) {
  if (!setup?.answers) return
  setup.cards.forEach((c, i) => {
    const a = setup.answers?.[String(i)]
    if (!a) return
    if (c.kind === "event") {
      for (const st of plan.starts) if (st.type === "event" && st.app === c.app && st.event === c.key) st.inputs = { ...(st.inputs ?? {}), ...Object.fromEntries(Object.entries(a).map(([k, v]) => [k, v.value])) }
      return
    }
    const steps = plan.steps.filter(s => s.type === "action" && s.app === c.app && s.action === c.key)
    const target = steps.find(s => s.name === c.step) ? steps.filter(s => s.name === c.step) : steps
    for (const s of target) for (const [k, v] of Object.entries(a)) {
      if (isNew(v.value)) { ((s as { labels?: Record<string, string> }).labels ??= {})[k] = v.value.new; continue } // the builder fills it with what it made
      s.fields = s.fields ?? {}
      s.fields[k] = typeof v.value === "string" ? { fixed: v.value } : { fixed: JSON.stringify(v.value), json: true }
      ;((s as { labels?: Record<string, string> }).labels ??= {})[k] = v.label
    }
  })
}

/** Fields from the person's account a plan uses without their answer: the build must ask first (no assumptions). */
type PlanLike = { starts: { type: string; app?: string; event?: string; inputs?: Record<string, unknown> }[]; steps: { type: string; name?: string; app?: string; action?: string; fields?: Record<string, unknown> }[] }
/** `old`: in a change, the plan it changes: a value it already had for the same app and action was the person's then, so
 *  only new or different picks must be asked (cards for changes, 20 Nov). */
export function unanswered(plan: PlanLike, fields: (app: string, key: string) => Field[] | undefined, setup: Setup | undefined, old?: PlanLike): string[] {
  const done = new Set<string>()
  // an answer counts for the steps it is applied to, exactly as applyAnswers applies it: the card's own step when the plan
  // has a step of that name, else every step of that app and action (D406, 9 Dec: with three Slack posts and one card for
  // the first, the second and third channels were the builder's own picks and passed as answered: P189's unnamed resource)
  const stepName = (s: PlanLike["steps"][number]) => s.name ?? s.action ?? ""
  const targets = (c: SetupCard): string[] => {
    if (c.kind !== "action") return ["start"]
    const same = plan.steps.filter(s => s.type === "action" && s.app === c.app && s.action === c.key).map(stepName)
    return same.includes(c.step) ? [c.step] : same
  }
  const add = (c: SetupCard, k: string) => { for (const t of targets(c)) done.add(`${t}|${c.app}:${c.key}:${k}`) }
  setup?.cards.forEach((c, i) => {
    const a = setup.answers?.[String(i)] ?? {}
    for (const k of Object.keys(a)) add(c, k)
    // what waits on a new one is made with it (its tab, its columns): the builder fills those from what it made
    for (const f of c.fields) if (f.needs.some(k => isNew(a[k]?.value))) add(c, f.key)
    // and every field of that step that waits on it, on the card or not (confirming round, 22 Nov: a new document's tab was
    // never on the card, so this rule asked the person for it while the setup guard refused to, and the build stalled)
    const made = new Set(Object.keys(a).filter(k => isNew(a[k]?.value)))
    const grow = (): boolean => { let more = false; for (const f of fields(c.app, c.key) ?? []) if (!made.has(f.key) && (f.needs ?? []).some(k => made.has(k))) { made.add(f.key); more = true } return more }
    while (made.size && grow()) { /* a tab waits on the document, which waits on nothing new: follow the chain */ }
    for (const k of made) add(c, k)
  })
  const out: string[] = []
  // a value read from what came in or an earlier step (the thread of the email that arrived) is not a guess
  const fromData = (v: unknown) => !!v && typeof v === "object" && ("from" in v || ("text" in v && /\{[^{}]+\}/.test(String((v as { text: unknown }).text))))
  // a field shown by the plan's own values counts too (Slack's user once "send to" is a user: 20 Nov, the builder filled
  // a DM's user itself and no card was shown)
  const valuesOf = (set?: Record<string, unknown>) => Object.fromEntries(Object.entries(set ?? {}).map(([k, v]) => [k, v && typeof v === "object" && "fixed" in v ? (v as { fixed: unknown }).fixed : v]))
  const kept = (app: string, key: string, field: string, v: unknown) => !!old && v !== undefined && [...old.steps.map(s => [s.app, s.action, s.fields] as const), ...old.starts.map(s => [s.app, s.event, s.inputs] as const)]
    .some(([a, k, f]) => a === app && k === key && JSON.stringify(f?.[field]) === JSON.stringify(v))
  const check = (app: string, key: string, where: string, set?: Record<string, unknown>, step = "start") => {
    const vals = valuesOf(set)
    for (const f of fields(app, key) ?? []) {
      const needed = f.required && !f.shownWhen ? true : !!(f.when && f.requiredIfShown && shows(f.when, vals) && whenKeys(f.when).every(k => vals[k] !== undefined))
      if (f.fromAccount && needed && !done.has(`${step}|${app}:${key}:${f.key}`) && !fromData(set?.[f.key]) && !kept(app, key, f.key, set?.[f.key])) out.push(`${where} (${app} ${key}): ${f.label ?? f.key}`)
    }
  }
  for (const s of plan.starts) if (s.type === "event" && s.app && s.event) check(s.app, s.event, "the start", s.inputs)
  for (const s of plan.steps) if (s.type === "action" && s.app && s.action) check(s.app, s.action, `step ${stepName(s)}`, s.fields, stepName(s))
  return out
}
