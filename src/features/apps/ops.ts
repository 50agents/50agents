// The app tools: the one way an app's shape changes, used alike by Chief (change_app), the app's own chat, and later its
// crew and the review. Each op is small and checked; a set of ops either all applies (and passes check()) or nothing
// does. Removing a field or a list never deletes records: the values stay on the records, so Undo brings them back.
import { check, CREW_LIMITS, fieldOf, FIELD_TYPES, flatParts, homeOf, keyOf, listOf, NO_SEND_APP, normCrew, sendAsk, sendsOut, sendsWithoutApp, type AppSpec, type Duty, type Field, type FieldType, type List, type Member, type Number_, type Part } from "./spec"
import { appWord, emailAppFor, worksWithEmail } from "./email-apps"
import { LOOKS, pickLook } from "./blocks"
import { accentOf, CORNERS, DENSITIES, orList, ACCENT_NAMES, type Theme } from "./look"

/** One change, flat so an AI can fill it under a strict schema (null for what does not apply). */
export type Op = {
  op: "add_list" | "add_field" | "change_field" | "remove_field" | "remove_list" | "add_screen" | "change_screen" | "remove_screen" | "set_overview" | "add_duty" | "change_duty" | "remove_duty" | "rename_member" | "change_block" | "set_record_layout" | "set_look"
  /** The list's key or name. */
  list?: string | null
  /** The field's key or label. */
  field?: string | null
  /** The screen's key or name. */
  screen?: string | null
  /** A new name: a list's plural name, a screen's name. */
  name?: string | null
  /** A list's word for one of them. */
  one?: string | null
  /** A field's label (new or changed). */
  label?: string | null
  type?: string | null
  options?: string[] | null
  currency?: string | null
  /** link: the list it points to. */
  to?: string | null
  /** add_list: its fields; the first is its title. */
  fields?: { label: string; type: string; options?: string[] | null; currency?: string | null; to?: string | null }[] | null
  /** add_screen, change_screen: its parts. set_record_layout: the list's record page blocks (empty clears it). set_overview: numbers. Objects, or the same as a JSON string. */
  parts?: Part[] | string | null
  numbers?: Number_[] | string | null
  /** add_duty, change_duty: the duty (title, starts, does, apps, asks; and for add_duty the kind it needs), as an object or a JSON string; change_duty takes only what changes. */
  member?: (Partial<Duty> & { kind?: "agent" | "browser" }) | string | null
  /** set_look: the app's look, only when the person asks about colour, density or corners. A name, or "default" to clear it; null leaves it as it is. */
  accent?: string | null
  density?: string | null
  corners?: string | null
  /** When planning: the confirmed fact this change serves, or "usual". */
  because?: string | null
}

/** The plan turn's terse shape (1d-2, item 8): `args` are positional per op, so the model does not write seventeen mostly-null
 *  keys for every op. It expands to the flat `Op` below in code (`expandOps`) and `apply()` stays the one place that changes a
 *  spec. Positions: add_list [name, one, ...fields]; add_field [list, field]; change_field [list, field, ...k=v];
 *  remove_field [list, field]; remove_list [list]; add_screen [name, parts]; change_screen [screen, ...k=v]; remove_screen [screen];
 *  set_overview [numbers]; change_block [screen or "overview", block number from 0, settings as a JSON object]; set_record_layout [list, parts]; set_look [accent, density, corners] ("" for what stays, "default" clears one); add_duty [duty, member?]; change_duty [duty, changes]; remove_duty [duty]; rename_member [member, new name].
 *  A field is "label|type" plus, for a choice or multi its options, for money its currency, for a link its list, each after another "|".
 *  k=v is label, type, options (split on "|"), currency, name or parts. Parts, numbers and duties stay JSON strings, as in `Op`. */
export type TerseOp = { op: Op["op"]; args: string[]; because?: string | null }

const fieldFrom = (spec: string) => {
  const [label = "", type = "", ...rest] = spec.split("|").map(x => x.trim())
  const t = type.toLowerCase()
  return { label, type, options: t === "choice" || t === "multi" ? rest.filter(Boolean) : null, currency: t === "money" ? rest[0] || null : null, to: t === "link" ? rest[0] || null : null }
}
const fieldTo = (f: { label: string; type: string; options?: string[] | null; currency?: string | null; to?: string | null }) => {
  const t = f.type.toLowerCase(), extra = t === "choice" || t === "multi" ? (f.options ?? []) : t === "money" ? (f.currency ? [f.currency] : []) : t === "link" ? (f.to ? [f.to] : []) : []
  return [f.label, f.type, ...extra].map(x => String(x).replace(/\|/g, "/")).join("|")
}
const pairs = (args: string[]) => Object.fromEntries(args.map(a => { const i = a.indexOf("="); return i < 0 ? ["", ""] : [a.slice(0, i).trim().toLowerCase(), a.slice(i + 1)] }))
const blank = (v: string | undefined) => (v?.trim() ? v : null)

/** One terse op as the flat op `apply()` takes. Never throws: what cannot be read becomes a missing piece and `apply()` says it in words. */
export function expandOp(t: TerseOp): Op {
  const a = (t.args ?? []).map(x => String(x ?? "")), o: Op = { op: t.op, because: blank(t.because ?? undefined) }
  switch (t.op) {
    case "add_list": return { ...o, name: a[0], one: blank(a[1]), fields: a.slice(2).filter(x => x.trim()).map(fieldFrom) }
    case "add_field": return { ...o, list: a[0], ...fieldFrom(a[1] ?? "") }
    case "change_field": { const k = pairs(a.slice(2)); return { ...o, list: a[0], field: a[1], label: k.label ?? null, type: k.type ?? null, options: k.options ? k.options.split("|").map(x => x.trim()).filter(Boolean) : null, currency: k.currency ?? null } }
    case "remove_field": return { ...o, list: a[0], field: a[1] }
    case "remove_list": return { ...o, list: a[0] }
    case "add_screen": return { ...o, name: a[0], parts: a[1] ?? null }
    case "change_screen": { const k = pairs(a.slice(1)); return { ...o, screen: a[0], name: k.name ?? null, parts: k.parts ?? null } }
    case "remove_screen": return { ...o, screen: a[0] }
    case "set_overview": return { ...o, numbers: a[0] ?? null }
    case "set_record_layout": return { ...o, list: a[0], parts: a[1] ?? null }
    case "set_look": return { ...o, accent: blank(a[0]), density: blank(a[1]), corners: blank(a[2]) }
    case "change_block": return { ...o, screen: a[0], field: blank(a[1]), parts: blank(a[2]) }
    case "add_duty": return { ...o, member: a[0] ?? null, name: blank(a[1]) }
    case "change_duty": return { ...o, field: a[0], member: a[1] ?? null }
    case "remove_duty": return { ...o, field: a[0] }
    case "rename_member": return { ...o, field: a[0], name: a[1] }
    default: return o
  }
}
/** A choice the plan cut to one option (live 26 Nov: Source cut to "Gmail" failed check() and cost a fix round) keeps a second,
 *  "Other", in code: one option is never a choice, and adding "Other" changes nothing the person said. */
const twoOptions = (o: Op): Op => (Array.isArray(o.options) && o.options.length === 1 && o.options[0].toLowerCase() !== "other" ? { ...o, options: [...o.options, "Other"] } : o)
export const expandOps = (ts: TerseOp[]): Op[] => ts.map(t => twoOptions(expandOp(t)))

/** The terse shape of a flat op (tests, and any caller holding flat ops): `expandOp(toTerse(op))` makes the same change. */
export function toTerse(o: Op): TerseOp {
  const j = (v: unknown) => (v == null ? "" : typeof v === "string" ? v : JSON.stringify(v))
  const kv = (k: string, v: unknown) => (v == null || v === "" ? [] : [`${k}=${v}`])
  const because = o.because ?? undefined
  switch (o.op) {
    case "add_list": return { op: o.op, because, args: [o.name ?? "", o.one ?? "", ...(o.fields ?? []).map(fieldTo)] }
    case "add_field": return { op: o.op, because, args: [o.list ?? "", fieldTo({ label: o.label ?? "", type: o.type ?? "", options: o.options, currency: o.currency, to: o.to })] }
    case "change_field": return { op: o.op, because, args: [o.list ?? "", o.field ?? "", ...kv("label", o.label), ...kv("type", o.type), ...kv("options", o.options?.map(x => x.replace(/\|/g, "/")).join("|")), ...kv("currency", o.currency)] }
    case "remove_field": return { op: o.op, because, args: [o.list ?? "", o.field ?? ""] }
    case "remove_list": return { op: o.op, because, args: [o.list ?? ""] }
    case "add_screen": return { op: o.op, because, args: [o.name ?? "", j(o.parts)] }
    case "change_screen": return { op: o.op, because, args: [o.screen ?? "", ...kv("name", o.name), ...kv("parts", j(o.parts))] }
    case "remove_screen": return { op: o.op, because, args: [o.screen ?? ""] }
    case "set_overview": return { op: o.op, because, args: [j(o.numbers)] }
    case "set_record_layout": return { op: o.op, because, args: [o.list ?? "", j(o.parts)] }
    case "set_look": return { op: o.op, because, args: [o.accent ?? "", o.density ?? "", o.corners ?? ""] }
    case "change_block": return { op: o.op, because, args: [o.screen ?? "", o.field ?? "", j(o.parts)] }
    case "add_duty": return { op: o.op, because, args: [j(o.member), o.name ?? ""] }
    case "change_duty": return { op: o.op, because, args: [o.field ?? o.name ?? "", j(o.member)] }
    case "remove_duty": return { op: o.op, because, args: [o.field ?? o.name ?? ""] }
    case "rename_member": return { op: o.op, because, args: [o.field ?? "", o.name ?? ""] }
  }
}

const norm = (s: unknown) => String(s ?? "").trim().toLowerCase()
const findList = (s: AppSpec, ref: unknown) => s.lists.find(l => l.key === norm(ref) || norm(l.name) === norm(ref) || norm(l.one) === norm(ref))
const findField = (l: List, ref: unknown) => l.fields.find(f => f.key === norm(ref) || norm(f.label) === norm(ref))
const findScreen = (s: AppSpec, ref: unknown) => s.screens.find(x => x.key === norm(ref) || norm(x.name) === norm(ref))
const json = <T,>(v: unknown): T | undefined => (typeof v === "string" ? (() => { try { return JSON.parse(v) as T } catch { return undefined } })() : (v as T | undefined) ?? undefined)
const unique = (base: string, taken: string[]) => { let k = keyOf(base), i = 2; while (taken.includes(k)) k = `${keyOf(base)}_${i++}`; return k }

function newField(l: List | { fields: Field[] }, f: { label?: unknown; type?: unknown; options?: unknown; currency?: unknown; to?: unknown }, s: AppSpec): Field {
  const label = String(f.label ?? "").trim()
  if (!label) throw new Error("A new field needs a label.")
  const type = norm(f.type) as FieldType
  if (!FIELD_TYPES.includes(type)) throw new Error(`"${f.type}" is not a field type. Use one of: ${FIELD_TYPES.join(", ")}.`)
  const out: Field = { key: unique(label, l.fields.map(x => x.key)), label, type }
  if (type === "choice" || type === "multi") out.options = (Array.isArray(f.options) ? f.options : []).map(o => String(o).trim()).filter(Boolean)
  if (type === "money") out.currency = String(f.currency || "USD").toUpperCase().slice(0, 3)
  if (type === "link") { const to = findList(s, f.to); if (!to) throw new Error(`${label}: link it to a list in this app.`); out.to = to.key }
  return out
}

/** Applies the ops to a copy; returns the new spec and one line per change, or throws a plain reason (nothing changed). */
/** A new or changed duty that works with email and has no apps gets the member's email app (apps-1j); the version's words, or null. */
function giveEmail(d: Duty, m: Member | null, kind: Member["kind"], opt: { email?: (m: Member | null) => string[] }): string | null {
  if (!opt.email || d.apps.length || kind === "browser" || !worksWithEmail(d)) return null
  const app = emailAppFor(m ?? { key: "", name: "", kind, duties: [] }, opt.email(m))
  if (!app) return null
  d.apps = [app]
  return m ? `Gave ${m.name} ${appWord(app)} for: ${d.title}` : null
}
/** `opt.email` (apps-1j): the email apps a member may get (a new member is null). A new or changed duty that works with email
 *  and names no app gets one in code (`emailAppFor`) before P128's rule is checked; never a slug the model wrote (P70). */
export function apply(spec: AppSpec, ops: Op[], opt: { email?: (m: Member | null) => string[] } = {}): { spec: AppSpec; did: string[] } {
  const s: AppSpec = structuredClone(spec)
  if (s.crew) s.crew = normCrew(s.crew)
  const did: string[] = []
  if (!ops.length) throw new Error("No change given.")
  for (const o of ops) {
    switch (o.op) {
      case "add_list": {
        const name = String(o.name ?? "").trim(), one = String(o.one ?? "").trim() || name.replace(/s$/i, "")
        if (!name) throw new Error("A new list needs a name.")
        const l: List = { key: unique(name, s.lists.map(x => x.key)), name, one, title: "", fields: [] }
        for (const f of o.fields ?? []) l.fields.push(newField(l, f, { ...s, lists: [...s.lists, l] }))
        if (!l.fields.length) l.fields.push({ key: "name", label: "Name", type: "text" })
        l.title = l.fields[0].key
        s.lists.push(l)
        did.push(`Added the list ${name}`)
        break
      }
      case "add_field": {
        const l = findList(s, o.list)
        if (!l) throw new Error(`No list "${o.list}". Lists: ${s.lists.map(x => x.name).join(", ")}.`)
        const f = newField(l, o, s)
        l.fields.push(f)
        did.push(`Added ${f.label} to ${l.name}`)
        break
      }
      case "change_field": {
        const l = findList(s, o.list), f = l && findField(l, o.field)
        if (!l || !f) throw new Error(`No field "${o.field}" in "${o.list}".`)
        const was = f.label
        if (o.label?.trim()) f.label = o.label.trim()
        if (o.type && norm(o.type) !== f.type) {
          const to = norm(o.type) as FieldType, pairs = [["text", "long"], ["number", "money"], ["text", "email"], ["text", "phone"], ["text", "url"], ["text", "choice"]]
          if (!pairs.some(p => p.includes(f.type) && p.includes(to))) throw new Error(`${f.label} can't turn from ${f.type} into ${to} without losing what it holds. Add a new field instead.`)
          f.type = to
          if (to === "money") f.currency ??= "USD"
        }
        if (Array.isArray(o.options)) { if (f.type !== "choice" && f.type !== "multi") throw new Error(`${f.label} is not a choice.`); f.options = o.options.map(x => String(x).trim()).filter(Boolean) }
        if (o.currency) f.currency = o.currency.toUpperCase().slice(0, 3)
        did.push(`Changed ${was}${f.label !== was ? ` to ${f.label}` : ""} in ${l.name}`)
        break
      }
      case "remove_field": {
        const l = findList(s, o.list), f = l && findField(l, o.field)
        if (!l || !f) throw new Error(`No field "${o.field}" in "${o.list}".`)
        if (l.title === f.key) throw new Error(`${f.label} names each ${l.one.toLowerCase()}, so it stays. Change its label instead.`)
        const duties = (s.crew ?? []).flatMap(m => m.duties)
        const starts = duties.find(d => d.starts.on !== "schedule" && d.starts.list === l.key && "field" in d.starts && d.starts.field === f.key)
        if (starts) throw new Error(`"${starts.title}" starts on ${f.label}. Change what starts it first.`)
        for (const d of duties) if ("where" in d.starts && d.starts.list === l.key) d.starts.where = d.starts.where?.filter(c => c.field !== f.key)
        l.fields = l.fields.filter(x => x !== f)
        if (l.unique === f.key) delete l.unique // its id field is gone: imports go back to matching on email or phone
        // parts that used it lose it; a board grouped by it goes (check() would refuse it otherwise)
        const drop = (p: Part): Part | null => {
          if ((p.type === "board" || p.type === "table") && p.list === l.key) {
            p.where = p.where?.filter(c => c.field !== f.key)
            if (p.type === "board") { if (p.group === f.key) return null; p.card = p.card.filter(c => c !== f.key); if (p.total === f.key) delete p.total }
            if (p.type === "table") { p.columns = p.columns.filter(c => c !== f.key); if (p.sort?.field === f.key) delete p.sort; if (!p.columns.length) return null }
          }
          if (p.type === "numbers") { p.items = p.items.filter(n => !(n.list === l.key && (n.sum === f.key || n.where?.some(c => c.field === f.key)))); return p.items.length ? p : null }
          if (p.type === "buttons") return pruneButtons(p, l.key, f.key, false)
          if ("list" in p && p.list === l.key) return pruneField(p, f.key)
          return p
        }
        // B4: every list's record page: this list's own blocks lose the field; any buttons that fill it in lose that value
        for (const l2 of s.lists) if (l2.record) {
          const rest = pruneParts(l2.record, p => (p.type === "buttons" ? pruneButtons(p, l.key, f.key, l2 === l) : l2 === l ? pruneOwn(p, f.key) : p))
          if (rest.length) l2.record = rest; else delete l2.record
        }
        for (const sc of s.screens) sc.parts = pruneParts(sc.parts, drop)
        s.screens = s.screens.filter(sc => sc.parts.length)
        if (s.home) { s.home = pruneParts(s.home, drop); if (!s.home.length) delete s.home }
        s.overview = s.overview.filter(n => !(n.list === l.key && (n.sum === f.key || n.where?.some(c => c.field === f.key))))
        did.push(`Removed ${f.label} from ${l.name} (its values are kept)`)
        break
      }
      case "remove_list": {
        const l = findList(s, o.list)
        if (!l) throw new Error(`No list "${o.list}".`)
        if (s.lists.length === 1) throw new Error("An app keeps at least one list.")
        if (s.lists.some(x => x !== l && x.fields.some(f => f.type === "link" && f.to === l.key))) throw new Error(`Another list links to ${l.name}. Remove that link first.`)
        const works = (s.crew ?? []).flatMap(m => m.duties).find(d => d.starts.on !== "schedule" && d.starts.list === l.key)
        if (works) throw new Error(`"${works.title}" works on ${l.name}. Change or remove it first.`)
        s.lists = s.lists.filter(x => x !== l)
        const drop = (p: Part): Part | null => {
          if ("list" in p && p.list === l.key) return null // board, table and the B2 blocks of that list
          if (p.type === "numbers") { const items = p.items.filter(n => n.list !== l.key); return items.length ? { ...p, items } : null }
          if (p.type === "activity" && p.lists?.includes(l.key)) { const lists = p.lists.filter(k => k !== l.key); return lists.length ? { ...p, lists } : null }
          if (p.type === "buttons") return pruneButtons(p, l.key)
          return p
        }
        // B4: its own record page goes with it; other lists' record pages lose the buttons that add one of these
        for (const l2 of s.lists) if (l2.record) {
          const rest = pruneParts(l2.record, p => (p.type === "buttons" ? pruneButtons(p, l.key) : p))
          if (rest.length) l2.record = rest; else delete l2.record
        }
        for (const sc of s.screens) sc.parts = pruneParts(sc.parts, drop)
        s.screens = s.screens.filter(sc => sc.parts.length)
        if (s.home) { s.home = pruneParts(s.home, drop); if (!s.home.length) delete s.home }
        s.overview = s.overview.filter(n => n.list !== l.key)
        did.push(`Removed the list ${l.name} (its records are kept)`)
        break
      }
      case "add_screen": {
        const name = String(o.name ?? "").trim(), parts = json<Part[]>(o.parts)
        if (!name || !Array.isArray(parts) || !parts.length) throw new Error("A new screen needs a name and its parts.")
        s.screens.push({ key: unique(name, [...s.screens.map(x => x.key), "overview", "crew", "data", "setup", "memory", "chat", "review"]), name, parts: bindParts(s, parts) })
        did.push(`Added the screen ${name}`)
        break
      }
      case "change_screen": {
        if (norm(o.screen) === "overview") {
          // the Overview is blocks like any screen (B1): this sets spec.home
          const parts = json<Part[]>(o.parts)
          if (!Array.isArray(parts) || !parts.length) throw new Error("The Overview needs its blocks (parts) as a list.")
          s.home = bindParts(s, parts)
          did.push("Changed the Overview")
          break
        }
        const sc = findScreen(s, o.screen)
        if (!sc) throw new Error(`No screen "${o.screen}". Screens: ${s.screens.map(x => x.name).join(", ")}.`)
        const was = sc.name
        if (o.name?.trim()) sc.name = o.name.trim()
        const parts = json<Part[]>(o.parts)
        if (o.parts != null) { if (!Array.isArray(parts) || !parts.length) throw new Error("The screen's parts did not read as a list of parts."); sc.parts = bindParts(s, parts) }
        did.push(`Changed the screen ${was}${sc.name !== was ? ` to ${sc.name}` : ""}`)
        break
      }
      case "remove_screen": {
        const sc = findScreen(s, o.screen)
        if (!sc) throw new Error(`No screen "${o.screen}".`)
        if (s.screens.length === 1) throw new Error("An app keeps at least one screen.")
        s.screens = s.screens.filter(x => x !== sc)
        // a section that opened it no longer has a link
        for (const p of flatParts([...s.screens.flatMap(x => x.parts), ...(s.home ?? []), ...s.lists.flatMap(x => x.record ?? [])])) if (p.type === "section" && p.open === sc.key) delete p.open
        did.push(`Removed the screen ${sc.name}`)
        break
      }
      case "set_record_layout": {
        // B4: the blocks of a list's own record page, above its details. No parts (or an empty list) puts the page back as it was.
        const l = findList(s, o.list)
        if (!l) throw new Error(`No list "${o.list}". Lists: ${s.lists.map(x => x.name).join(", ")}.`)
        const parts = typeof o.parts === "string" && !o.parts.trim() ? [] : o.parts == null ? [] : json<Part[]>(o.parts)
        if (!Array.isArray(parts)) throw new Error(`The record layout's parts did not read as a list of blocks.`)
        if (!parts.length) { delete l.record; did.push(`Cleared the record page layout of ${l.name}`); break }
        l.record = bindParts(s, parts, l)
        did.push(`Set the record page layout of ${l.name}`)
        break
      }
      case "set_overview": {
        const n = json<Number_[]>(o.numbers)
        if (!Array.isArray(n)) throw new Error("The numbers did not read as a list.")
        s.overview = (bindParts(s, [{ type: "numbers", items: n }])[0] as { items: Number_[] }).items
        // an Overview kept as blocks follows: the first numbers block takes them, or one is put on top
        if (s.home) {
          const first = flatParts(s.home).find(p => p.type === "numbers")
          if (first && first.type === "numbers") first.items = s.overview.map(x => ({ ...x }))
          else if (s.overview.length) s.home = [{ type: "numbers", items: s.overview.map(x => ({ ...x })) }, ...s.home]
        }
        did.push("Changed the numbers on Overview")
        break
      }
      case "change_block": {
        // P171 (1 Dec): one block's settings change and every other block stays. `change_screen` replaces the whole list, so a model asked
        // for "numbers as cards" that wrote only the numbers block took the crew and the board off the Overview; this op cannot.
        const overview = norm(o.screen) === "overview", sc = overview ? null : findScreen(s, o.screen)
        if (!overview && !sc) throw new Error(`No screen "${o.screen}". Screens: ${s.screens.map(x => x.name).join(", ")}, or overview.`)
        const list = overview ? (s.home = s.home ?? homeOf(s)) : sc!.parts, where = overview ? "the Overview" : sc!.name
        const at = Number(o.field)
        if (o.field == null || String(o.field).trim() === "" || !Number.isInteger(at) || at < 0 || at >= list.length) throw new Error(`${where} has ${list.length} block${list.length === 1 ? "" : "s"}, numbered from 0: "${o.field ?? ""}" is not one of them.`)
        const set = json<Record<string, unknown>>(o.parts)
        if (!set || typeof set !== "object" || Array.isArray(set) || !Object.keys(set).length) throw new Error("Say which settings to change as a JSON object, like {\"look\":\"big\"}.")
        if ("type" in set) throw new Error("A block's type does not change: change_screen can swap a block for another.")
        const block = { ...(list[at] as unknown as Record<string, unknown>) }
        for (const [k, v] of Object.entries(set)) { if (v === null) delete block[k]; else block[k] = v }
        list[at] = bindParts(s, [block as unknown as Part])[0]
        did.push(`Changed the ${block.type} block on ${where}`)
        break
      }
      case "set_look": {
        // B5: only when the person asks about colour, density or corners. A name sets it, "default" clears it, null leaves it.
        const t: Record<string, unknown> = { ...(s.theme ?? {}) }, said: string[] = []
        const take = (key: "accent" | "density" | "corners", raw: unknown, names: readonly string[], word: string) => {
          if (raw == null || String(raw).trim() === "") return
          const v = norm(raw)
          if (v === "default") { delete t[key]; said.push(`${key} default`); return }
          const hit = names.find(n => n.toLowerCase() === v)
          if (!hit) throw new Error(`"${String(raw)}" is not ${word}. Pick ${orList(names)}, or default.`)
          t[key] = hit; said.push(`${key} ${hit}`)
        }
        take("accent", o.accent, ACCENT_NAMES, "an accent")
        take("density", o.density, DENSITIES, "a density")
        take("corners", o.corners, CORNERS, "a corner style")
        if (!said.length) throw new Error(`Say what to change in the look: accent (${orList(ACCENT_NAMES)}), density (${orList(DENSITIES)}) or corners (${orList(CORNERS)}).`)
        if (Object.keys(t).length) s.theme = t as Theme; else delete s.theme
        did.push(`Set the look: ${said.join(", ")}`)
        break
      }
      case "add_duty": {
        // a new duty joins a member of the kind it needs before anyone new is made (no agent per small task)
        const d = json<Partial<Duty> & { kind?: string }>(o.member)
        if (!d?.title?.trim() || !d.does?.trim()) throw new Error("A new duty needs a title, what to do and what starts it.")
        const kind: Member["kind"] = d.kind === "browser" ? "browser" : "agent"
        const crew = (s.crew ??= [])
        const allKeys = crew.flatMap(m => m.duties.map(x => x.key))
        const duty: Duty = { key: unique(d.title, allKeys), title: d.title.trim(), does: d.does.trim(), starts: bindStart(s, d.starts as Duty["starts"]), apps: (d.apps ?? []).map(x => String(x).toLowerCase()), asks: d.asks ?? [] }
        if (sendsOut(duty) && !duty.asks.length) duty.asks = [sendAsk(duty)] // sending always asks first
        const named = o.name ? crew.find(m => m.key === norm(o.name) || norm(m.name) === norm(o.name)) : undefined
        const home = named ?? crew.find(m => m.kind === kind && m.duties.length < CREW_LIMITS.duties)
        const gave = giveEmail(duty, home ?? null, kind, opt)
        if (sendsWithoutApp(duty)) throw new Error(NO_SEND_APP(duty.title)) // P128: a new duty that sends names its app
        if (gave) did.push(gave)
        if (home) { home.duties.push(duty); did.push(`${home.name} now also: ${duty.title.charAt(0).toLowerCase() + duty.title.slice(1)}`); break }
        if (crew.length >= CREW_LIMITS.members) throw new Error(`The crew is full (${CREW_LIMITS.members}) and no one of that kind has room. Take a duty off someone first.`)
        const name = kind === "browser" ? (crew.some(m => m.name === "Scout") ? "Seeker" : "Scout") : (["Keeper", "Helper", "Runner"].find(n => !crew.some(m => m.name === n)) ?? "Helper")
        crew.push({ key: unique(name, crew.map(m => m.key)), name, kind, duties: [duty] })
        did.push(`${name} joined the crew: ${duty.title.charAt(0).toLowerCase() + duty.title.slice(1)}`)
        break
      }
      case "change_duty": {
        const all = (s.crew ?? []).flatMap(m => m.duties), ref = o.field ?? o.name
        const d = all.find(x => x.key === norm(ref) || norm(x.title) === norm(ref)), p = json<Partial<Duty>>(o.member)
        if (!d || !p) throw new Error(`No duty "${ref}". Duties: ${all.map(x => x.title).join(", ") || "none"}.`)
        if (p.title?.trim()) d.title = p.title.trim()
        if (p.does?.trim()) d.does = p.does.trim()
        if (p.starts) d.starts = bindStart(s, p.starts as Duty["starts"])
        // P128: an empty list is no change, never "no apps" (live 27 Nov: a plan's change_duty wrote apps [] and the Collector was built unable to send)
        if (Array.isArray(p.apps) && p.apps.length) d.apps = p.apps.map(x => String(x).toLowerCase())
        if (Array.isArray(p.asks)) d.asks = p.asks
        if (sendsOut(d) && !d.asks.length) d.asks = [sendAsk(d)]
        const owner = (s.crew ?? []).find(m => m.duties.includes(d)) ?? null, gave = giveEmail(d, owner, owner?.kind ?? "agent", opt)
        if (sendsWithoutApp(d)) throw new Error(NO_SEND_APP(d.title)) // P128: a change that touches it gives it its app
        did.push(`Changed "${d.title}"`)
        if (gave) did.push(gave)
        break
      }
      case "remove_duty": {
        const ref = o.field ?? o.name, m = (s.crew ?? []).find(x => x.duties.some(d => d.key === norm(ref) || norm(d.title) === norm(ref)))
        if (!m) throw new Error(`No duty "${ref}".`)
        const d = m.duties.find(x => x.key === norm(ref) || norm(x.title) === norm(ref))!
        m.duties = m.duties.filter(x => x !== d)
        if (!m.duties.length) s.crew = s.crew!.filter(x => x !== m) // nothing left to do: off the crew
        did.push(m.duties.length ? `${m.name} no longer: ${d.title.charAt(0).toLowerCase() + d.title.slice(1)}` : `${m.name} left the crew`)
        break
      }
      case "rename_member": {
        const m = (s.crew ?? []).find(x => x.key === norm(o.field) || norm(x.name) === norm(o.field))
        if (!m || !o.name?.trim()) throw new Error(`Say which member (field) and its new name (name).`)
        did.push(`${m.name} is now ${o.name.trim()}`); m.name = o.name.trim()
        break
      }
      default: throw new Error(`"${(o as { op: string }).op}" is not a change I can make.`)
    }
  }
  const wrong = check(s)
  if (wrong.length) throw new Error(wrong.slice(0, 4).join(" "))
  return { spec: s, did }
}

/** A B2 block of the list a field left: it loses that field, and goes when the field was what it stands on (a calendar's date, a
 *  chart's "by", the last card or form field, a filter with nothing left). A board's lanes and its look go with their field. */
function pruneField(p: Part, key: string): Part | null {
  const where = "where" in p && p.where ? { where: p.where.filter(c => c.field !== key) } : {}
  switch (p.type) {
    case "board": {
      // the rest of a board is pruned by the caller; here only its lanes and a look that needed what left
      const b = { ...p }
      if (b.lanes === key) { delete b.lanes; if (b.look === "lanes") delete b.look }
      if (!b.total && b.look === "totals") delete b.look
      return b
    }
    case "cards": {
      const c = { ...p, ...where, fields: p.fields.filter(x => x !== key) }
      if (!c.fields.length) return null
      if (c.title === key) delete c.title
      if (c.status === key) delete c.status
      if (c.image === key) { delete c.image; if (c.look === "image") delete c.look }
      if (c.sort?.field === key) delete c.sort
      return c
    }
    case "calendar": {
      if (p.date === key) return null
      const c = { ...p, ...where }
      if (c.end === key) delete c.end
      if (c.color === key) delete c.color
      return c
    }
    case "chart": {
      if ((typeof p.by === "string" ? p.by : p.by?.field) === key) return null
      const c = { ...p, ...where }
      if (c.sum === key) delete c.sum
      return c
    }
    case "form": {
      const fields = p.fields.filter(x => x !== key)
      return fields.length ? { ...p, fields, ...(p.required ? { required: p.required.filter(x => x !== key) } : {}) } : null
    }
    case "progress": {
      // a screen's progress (it has a list): it loses a sum, a split or a condition on the field; a record page's `field` is pruneOwn's
      const c = { ...p, ...where }
      if (c.sum === key) delete c.sum
      if (c.by === key) delete c.by
      return c
    }
    case "gallery": {
      if (p.field === key) return null
      const c = { ...p }
      if (c.title === key) delete c.title
      if (c.caption === key) delete c.caption
      return c
    }
    case "filter": {
      const c = { ...p, ...(p.search ? { search: p.search.filter(x => x !== key) } : {}) }
      if (c.chip === key) delete c.chip
      if (c.date === key) delete c.date
      return c.search?.length || c.chip || c.date ? c : null
    }
    default: return p
  }
}

/** A record page's own blocks (B4) lose a field of that list: a header drops its subtitle, picture or contact; a file list, a progress
 *  or a gallery that stands on it goes; a gallery's title or caption drops. */
function pruneOwn(p: Part, key: string): Part | null {
  switch (p.type) {
    case "record_header": {
      const c = { ...p }
      if (c.subtitle === key) delete c.subtitle
      if (c.image === key) delete c.image
      if (c.contacts) { c.contacts = c.contacts.filter(x => x !== key); if (!c.contacts.length) delete c.contacts }
      return c
    }
    case "file_list": return p.field === key ? null : p
    case "progress": return p.field === key ? null : p
    case "gallery": {
      if (p.field === key) return null
      const c = { ...p }
      if (c.title === key) delete c.title
      if (c.caption === key) delete c.caption
      return c
    }
    default: return p
  }
}
/** Buttons (B4) after a list or field is removed: an "add" of the removed list goes; one that fills the removed field in loses that
 *  value; on that list's own record page a "set" of the removed field goes. No button left, the block goes. */
function pruneButtons(p: Part, list: string, key?: string, own?: boolean): Part | null {
  if (p.type !== "buttons" || !Array.isArray(p.items)) return p
  const items = p.items.flatMap((it): typeof p.items => {
    if (it?.action === "set") return own && key && it.field === key ? [] : [it]
    if (it?.action === "add" && it.list === list) {
      if (!key) return []
      if (it.data && key in it.data) { const data = { ...it.data }; delete data[key]; return [{ ...it, data }] }
    }
    return [it]
  })
  return items.length ? { ...p, items } : null
}

/** Code's pick of a look (B2), at plan time only (`planApp`): every numbers, board, cards and calendar block with no `look` gets
 *  `pickLook(seed, type, index)`, the index counting those blocks across the screens, then the Overview's. A look already set is
 *  never changed. Returns the spec it was given, changed in place. */
export function fillLooks(s: AppSpec, seed: string): AppSpec {
  let i = 0
  for (const p of flatParts([...(s.screens ?? []).flatMap(sc => sc.parts ?? []), ...(s.home ?? [])])) {
    if (!LOOKS[p.type]) continue
    const at = i++
    const q = p as Part & { look?: string }
    if (q.look) continue
    const look = pickLook(seed, p.type, at, p as unknown as Record<string, unknown>)
    if (look) q.look = look
  }
  return s
}

/** Parts (and the blocks inside layouts) with `f` applied to each non-layout block: it returns the block, a changed one, or null to take it out. A layout left empty goes; columns or tabs left with one go into the parent. */
export function pruneParts(parts: Part[], f: (p: Part) => Part | null): Part[] {
  return parts.flatMap((p): Part[] => {
    if (p.type === "section") { const k = pruneParts(p.parts, f); return k.length ? [{ ...p, parts: k }] : [] }
    if (p.type === "columns") {
      const cols = p.cols.map(c => pruneParts(c, f)).filter(c => c.length)
      return cols.length >= 2 ? [{ ...p, cols }] : cols.flat()
    }
    if (p.type === "tabs") {
      const tabs = p.tabs.map(t => ({ ...t, parts: pruneParts(t.parts, f) })).filter(t => t.parts.length)
      return tabs.length >= 2 ? [{ ...p, tabs }] : tabs.flatMap(t => t.parts)
    }
    const k = f(p)
    return k ? [k] : []
  })
}

/** For any list or field named loosely: its real key, so parts given by label still bind. Blocks inside layouts bind too. */
export function bindParts(s: AppSpec, parts: Part[], rec?: List): Part[] {
  const lk = (ref: string) => findList(s, ref)?.key ?? ref
  const fk = (list: string, ref: string) => { const l = listOf(s, list); return (l && (fieldOf(l, ref) ?? findField(l, ref))?.key) ?? ref }
  const has = (o: object, k: string) => (o as Record<string, unknown>)[k] !== undefined
  const tidy = (p: Part): Part => {
    const own = rec?.key
    const rf = (ref: unknown) => (typeof ref === "string" ? (own ? fk(own, ref) : ref) : (ref as string))
    const lf = (list: string, ref: unknown) => (typeof ref === "string" && !ref.startsWith("_") ? fk(list, ref) : (ref as string))
    switch (p.type) {
      case "record_header": return { type: "record_header", ...(has(p, "subtitle") ? { subtitle: rf(p.subtitle) } : {}), ...(has(p, "image") ? { image: rf(p.image) } : {}), ...(has(p, "contacts") ? { contacts: Array.isArray(p.contacts) ? p.contacts.map(rf) : p.contacts } : {}) }
      case "file_list": return { type: "file_list", field: rf(p.field), ...(has(p, "upload") ? { upload: p.upload } : {}), ...(has(p, "sort") ? { sort: p.sort } : {}) }
      case "comments": return { type: "comments", ...(has(p, "post") ? { post: p.post } : {}), ...(has(p, "max") ? { max: p.max } : {}) }
      case "progress": {
        const list = rec ? undefined : typeof p.list === "string" ? lk(p.list) : undefined, fl = rec?.key ?? list ?? ""
        const where = Array.isArray(p.where) ? p.where.map(c => ({ ...c, field: lf(fl, c.field) })) : p.where
        return { type: "progress", ...(list ? { list } : has(p, "list") && !rec ? { list: p.list } : {}), ...(has(p, "sum") ? { sum: lf(fl, p.sum) } : {}), ...(has(p, "where") ? { where } : {}), ...(has(p, "target") ? { target: p.target } : {}), ...(has(p, "unit") ? { unit: p.unit } : {}), ...(has(p, "warn_below") ? { warn_below: p.warn_below } : {}), ...(has(p, "by") ? { by: lf(fl, p.by) } : {}), ...(has(p, "field") ? { field: rec ? rf(p.field) : p.field } : {}) }
      }
      case "gallery": {
        const asked = typeof p.list === "string" ? lk(p.list) : undefined, list = rec ? (asked && asked !== rec.key ? asked : undefined) : asked, fl = rec?.key ?? list ?? ""
        return { type: "gallery", ...(list ? { list } : {}), field: lf(fl, p.field), ...(has(p, "title") ? { title: lf(fl, p.title) } : {}), ...(has(p, "caption") ? { caption: lf(fl, p.caption) } : {}), ...(has(p, "columns") ? { columns: p.columns } : {}) }
      }
      case "buttons": return { type: "buttons", items: (Array.isArray(p.items) ? p.items : []).map(it => {
        if (!it || typeof it !== "object") return it
        const list = typeof it.list === "string" ? lk(it.list) : undefined
        const data = it.data && typeof it.data === "object" && !Array.isArray(it.data) ? Object.fromEntries(Object.entries(it.data).map(([k, v]) => [list ? fk(list, k) : k, v])) : it.data
        return { label: it.label, action: it.action, ...(list !== undefined ? { list } : {}), ...(has(it, "data") ? { data } : {}), ...(has(it, "field") ? { field: rf(it.field) } : {}), ...(has(it, "value") ? { value: it.value } : {}), ...(has(it, "url") ? { url: it.url } : {}), ...(has(it, "tone") ? { tone: it.tone } : {}), ...(has(it, "confirm") ? { confirm: it.confirm } : {}) }
      }) }
      default: return p
    }
  }
  const bind = (p: Part): Part => {
    if (!p || typeof p !== "object") return p
    if (p.type === "numbers") return { ...p, items: p.items.map(n => { const list = lk(n.list); return { ...n, list, sum: n.sum ? fk(list, n.sum) : undefined, where: n.where?.map(c => ({ ...c, field: c.field.startsWith("_") ? c.field : fk(list, c.field) })) } }) }
    if (p.type === "needs" || p.type === "crew" || p.type === "text") return p
    // B4: only the keys a block knows (anything else the model wrote is dropped); fields named by label bind to keys
    if (p.type === "record_header" || p.type === "file_list" || p.type === "comments" || p.type === "progress" || p.type === "gallery" || p.type === "buttons") return tidy(p)
    if (p.type === "activity") return Array.isArray(p.lists) ? { ...p, lists: p.lists.map(k => lk(String(k))) } : p
    if (p.type === "section") return Array.isArray(p.parts) ? { ...p, parts: p.parts.map(bind) } : p
    if (p.type === "columns") return Array.isArray(p.cols) ? { ...p, cols: p.cols.map(c => (Array.isArray(c) ? c.map(bind) : c)) } : p
    if (p.type === "tabs") return Array.isArray(p.tabs) ? { ...p, tabs: p.tabs.map(t => (t && Array.isArray(t.parts) ? { ...t, parts: t.parts.map(bind) } : t)) } : p
    const list = lk(String(p.list ?? "")), f = (ref: unknown) => (typeof ref === "string" && !ref.startsWith("_") ? fk(list, ref) : (ref as string))
    const fs = (refs: unknown) => (Array.isArray(refs) ? refs.map(f) : (refs as string[]))
    const where = "where" in p && Array.isArray(p.where) ? p.where.map(c => ({ ...c, field: f(c.field) })) : undefined
    if (p.type === "board") return { ...p, list, where, group: fk(list, p.group), card: fs(p.card), total: p.total ? fk(list, p.total) : undefined, ...(p.lanes ? { lanes: fk(list, p.lanes) } : {}) }
    if (p.type === "table") return { ...p, list, where, columns: fs(p.columns), sort: p.sort ? { ...p.sort, field: f(p.sort.field) } : undefined }
    // B2: each setting that names a field binds by label; one left out stays out (no new undefined keys)
    const opt = <K extends string>(k: K, v: unknown) => (v === undefined ? {} : { [k]: f(v) })
    if (p.type === "cards") return { ...p, list, fields: fs(p.fields), ...opt("title", p.title), ...opt("status", p.status), ...opt("image", p.image), ...(p.sort ? { sort: { ...p.sort, field: f(p.sort.field) } } : {}), ...(where ? { where } : {}) }
    if (p.type === "calendar") return { ...p, list, date: f(p.date), ...opt("end", p.end), ...opt("color", p.color), ...(where ? { where } : {}) }
    if (p.type === "chart") return { ...p, list, by: p.by && typeof p.by === "object" ? { ...p.by, field: f(p.by.field) } : f(p.by), ...opt("sum", p.sum), ...(where ? { where } : {}) }
    if (p.type === "form") return { ...p, list, fields: fs(p.fields), ...(Array.isArray(p.required) ? { required: fs(p.required) } : {}) }
    if (p.type === "filter") return { ...p, list, ...(Array.isArray(p.search) ? { search: fs(p.search) } : {}), ...opt("chip", p.chip), ...opt("date", p.date) }
    return p
  }
  return parts.map(bind)
}

/** A start named loosely (list or field by label) bound to the real keys. */
function bindStart(s: AppSpec, st: Duty["starts"] | undefined): Duty["starts"] {
  if (!st || typeof st !== "object") throw new Error("Say what starts the crew member: a record added, a field becoming a value, a record quiet for some days, or a time of day.")
  if (st.on === "schedule") return { on: "schedule", days: (st.days ?? []).map(d => String(d).slice(0, 3).toLowerCase()), time: String(st.time ?? "") }
  const l = findList(s, st.list), list = l?.key ?? String(st.list)
  const fk = (ref: unknown) => (l && findField(l, ref)?.key) ?? String(ref)
  const where = "where" in st ? st.where?.map(c => ({ ...c, field: c.field.startsWith("_") ? c.field : fk(c.field) })) : undefined
  if (st.on === "added") return { on: "added", list, ...(where ? { where } : {}) }
  if (st.on === "changed") return { on: "changed", list, field: fk(st.field), to: String(st.to) }
  return { on: "quiet", list, field: fk(st.field), days: Number(st.days), ...(where ? { where } : {}) }
}
