// Large reads ("the invoice search returned more results than could be reviewed"). A read that
// lists things gets a sensible size and window when the agent gives none, and an answer too big for the model comes back
// as a count plus one page of compact rows, with plain words on how to get more. Pure: tested in large.test.ts.
import { STATE_WORDS } from "./tips"


/** A read that returns a list: its key starts with one of these (Search_Email_Messages, List_all_Mails, Find_Rows…). */
export const listsThings = (key: string) => /^(search|list|find|fetch|get_?all|get_?many|retrieve|query|lookup)/i.test(key)

export const PAGE = 25, DAYS = 30
/** Above this many characters the answer is paged, even when the list is short (long bodies). */
export const MAX_CHARS = 8000

type Schema = { properties?: Record<string, { type?: string; description?: string; properties?: Schema["properties"] }> }
const SIZE = /^(max|max_?results|max_?records|limit|count|per_?page|page_?size|size|number_?of_?(results|records|items))$/i
const SINCE = /^(after|since|start_?date|from_?date|date_?from|created_?(after|since|from)|updated_?(after|since)|min_?date|begin_?date)$/i
const PLAIN = /^(ai_?query|prompt|describe|natural_?query)$/i
const TIMEWORD = /\b(today|yesterday|day|days|week|weeks|month|months|year|years|since|after|before|between|newer|older|ago|last|recent|20\d\d)\b/i
/** A query already in the app's own search words (Gmail's newer_than:2d, from:x, subject:y): never given English words
 *  (job 1: "newer_than:2d, from the last 30 days" found nothing). */
const OPERATORS = /\b[a-z_]{2,}:\S/i

/**
 * Fills a list read's size and date window when the agent left them out: a size field (top level or one level down, like
 * Gmail's pagination.maxResults) gets 25; a "since" date field gets 30 days ago; a plain-English query with no time
 * words gets ", from the last 30 days". Returns the inputs and what it set, in words for the model.
 */
export function withDefaults(key: string, schema: Schema | null | undefined, input: Record<string, unknown>, now = new Date()) {
  const applied: string[] = []
  if (!listsThings(key) || !schema?.properties) return { input, applied }
  const out: Record<string, unknown> = { ...input }
  const since = new Date(now.getTime() - DAYS * 86_400_000).toISOString().slice(0, 10)
  const fill = (props: NonNullable<Schema["properties"]>, into: Record<string, unknown>, path: string) => {
    for (const [k, p] of Object.entries(props)) {
      const at = path ? `${path}.${k}` : k
      if (p.type === "object" && p.properties) {
        const inner = { ...((into[k] as Record<string, unknown> | undefined) ?? {}) }
        const before = applied.length
        fill(p.properties, inner, at)
        if (applied.length > before) into[k] = inner
      } else if (p.type === "number" || p.type === "integer") {
        if (SIZE.test(k) && (into[k] === undefined || into[k] === "")) { into[k] = PAGE; applied.push(`at most ${PAGE} items (${at}); give a bigger ${at} for more`) }
      } else if (p.type === "string" || !p.type) {
        if (SINCE.test(k) && (into[k] === undefined || into[k] === "")) { into[k] = since; applied.push(`only since ${since}, the last ${DAYS} days (${at}); give an earlier ${at} to look further back`) }
        else if (PLAIN.test(k) && typeof into[k] === "string" && (into[k] as string).trim() && !TIMEWORD.test(into[k] as string) && !STATE_WORDS.test(into[k] as string) && !OPERATORS.test(into[k] as string)) {
          into[k] = `${(into[k] as string).trim()}, from the last ${DAYS} days`; applied.push(`your ${at} now ends "from the last ${DAYS} days"; say a time range in it to look further back`)
        }
      }
    }
  }
  fill(schema.properties, out, "")
  return { input: out, applied }
}

/** The answer's main list: the answer itself, or its largest array (one or two levels down). */
function listIn(v: unknown): { list: unknown[]; at: string } | null {
  if (Array.isArray(v)) return { list: v, at: "" }
  let best: { list: unknown[]; at: string } | null = null
  const look = (o: unknown, path: string, depth: number) => {
    if (!o || typeof o !== "object" || Array.isArray(o) || depth > 2) return
    for (const [k, x] of Object.entries(o as Record<string, unknown>)) {
      if (Array.isArray(x) && x.length && (!best || x.length > best.list.length)) best = { list: x, at: path ? `${path}.${k}` : k }
      else look(x, path ? `${path}.${k}` : k, depth + 1)
    }
  }
  look(v, "", 0)
  return best
}

/** The fields that tell items apart in a list, in this order when present. */
const KEEP = /^(id|thread_?id|from|sender|to|subject|title|name|date|original_?sent_?date|latest_?reply_?date|created(_?at|_?on)?|updated(_?at)?|time|timestamp|due(_?date)?|amount|amount_?due|total|currency|status|state|number|invoice_?(id|number)|customer|customer_?name|email|snippet|email_?url|url|link|permalink)$/i
const cut = (s: string, n = 160) => (s.length > n ? `${s.slice(0, n)}…` : s)
const scalar = (x: unknown): unknown => typeof x === "string" ? cut(x) : typeof x === "number" || typeof x === "boolean" ? x
  : x && typeof x === "object" && !Array.isArray(x) ? (["name", "email", "value", "address"].map(k => (x as Record<string, unknown>)[k]).find(v => typeof v === "string") as string | undefined) : undefined

/** One item, compact: the fields that matter, else its first six simple fields. */
export function compact(item: unknown): unknown {
  if (!item || typeof item !== "object" || Array.isArray(item)) return typeof item === "string" ? cut(item, 300) : item
  const entries = Object.entries(item as Record<string, unknown>)
  const kept = entries.filter(([k]) => KEEP.test(k)).map(([k, x]) => [k, scalar(x)] as const).filter(([, x]) => x !== undefined && x !== "")
  const rows = kept.length ? kept : entries.map(([k, x]) => [k, scalar(x)] as const).filter(([, x]) => x !== undefined && x !== "").slice(0, 6)
  return Object.fromEntries(rows)
}

/** The app's own way to the next page, when its answer has one (Gmail's nextPageToken, a cursor). */
function appNext(v: unknown): Record<string, unknown> | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  for (const k of ["nextPageToken", "next_page_token", "pageToken", "nextCursor", "next_cursor", "cursor", "offset_next"]) if (typeof o[k] === "string" || typeof o[k] === "number") return { [k]: o[k] }
  return null
}
const totalIn = (v: unknown) => {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  for (const k of ["resultSizeEstimate", "total", "totalCount", "total_count", "count", "totalResults"]) if (typeof o[k] === "number") return o[k] as number
  return null
}

/**
 * The read's answer for the model. Small: the answer as it is. Large: how many items, which page, one page of compact
 * rows, and `next`, in plain words: the next page, the app's own next page, or a narrower query.
 */
export function pageOf(result: unknown, page = 1, size = PAGE, max = MAX_CHARS): { paged: false; text: string } | { paged: true; answer: Record<string, unknown> } {
  const all = JSON.stringify(result, (k, x) => (k === "html" ? undefined : x)) ?? ""
  const found = listIn(result)
  if (!found || (all.length <= max && found.list.length <= size)) {
    if (all.length <= max * 1.5) return { paged: false, text: all }
    return { paged: true, answer: { shown: "part", answer: `${all.slice(0, max)}…`, next: "The answer was too long to show whole. Run it again with a narrower query (a date range, a sender, fewer fields) or ask for one item by its id." } }
  }
  const count = found.list.length, pages = Math.max(1, Math.ceil(count / size)), p = Math.min(Math.max(1, Math.floor(page) || 1), pages)
  const rows = found.list.slice((p - 1) * size, p * size).map(compact)
  const total = totalIn(result), token = appNext(result)
  const fields = [...new Set(rows.flatMap(r => (r && typeof r === "object" ? Object.keys(r as object) : [])))].slice(0, 10)
  const more = [
    p < pages ? `the next page of these ${count}: call run_action again with the same app, action and inputs, and "page": "${p + 1}" beside inputs (not inside them)` : null,
    token ? `items beyond these ${count} (the same query and window; the same token on every page of these ${count}), from the app itself: pass ${JSON.stringify(token)} in the action's page token field inside inputs, with "page" left out` : null,
    "a narrower query (a date range, a sender, words in the subject)",
    "one item in full by its id, with the app's get action",
  ].filter(Boolean)
  return {
    paged: true,
    answer: {
      count, ...(total !== null && total > count ? { total_in_app: total } : {}), page: p, pages,
      shown: `The app returned ${count} items${total !== null && total > count ? `; it estimates about ${total} match in all (an estimate, and more than it returned)` : ""}. This is page ${p} of ${pages} of those ${count}: items ${(p - 1) * size + 1} to ${(p - 1) * size + rows.length}, in the app's order, compact (${fields.join(", ") || "their main fields"}).`,
      rows,
      next: `To see more: ${more.join("; or ")}.`,
    },
  }
}


/** Whether a read came back empty: an empty list, a list answer with a zero count, or the app's "No emails found". */
export function isEmpty(result: unknown): boolean {
  let v = result
  if (typeof v === "string") {
    const t = v.trim()
    if (!t) return true
    if (/^no\b[^.]{0,60}\b(found|results?|matches|records?)\b/i.test(t)) return true
    try { v = JSON.parse(t) } catch { return false }
  }
  if (Array.isArray(v)) return v.length === 0
  if (!v || typeof v !== "object") return false
  const o = v as Record<string, unknown>
  for (const k of ["message", "msg", "info"]) if (typeof o[k] === "string" && /^no\b[^.]{0,60}\b(found|results?|matches|records?)\b/i.test(o[k] as string) && Object.keys(o).length <= 4) return true
  for (const k of ["count", "total", "total_count", "numResults"]) if (o[k] === 0) return true
  const arrays: unknown[][] = []
  const look = (x: unknown, depth: number) => {
    if (Array.isArray(x)) { arrays.push(x); return }
    if (x && typeof x === "object" && depth < 2) for (const y of Object.values(x as Record<string, unknown>)) look(y, depth + 1)
  }
  look(v, 0)
  if (arrays.length) return arrays.every(a => a.length === 0)
  // P43: Gmail's search with nothing found answers only {"nextPageToken": ""}: no list, only paging bookkeeping, all empty
  const keys = Object.keys(o)
  return keys.length > 0 && keys.length <= 4 && Object.entries(o).every(([k, x]) => /token|cursor|page|count|total|estimate|size/i.test(k) && (x === "" || x === null || x === 0 || x === undefined))
}

/** For a list read that found nothing (P36): says exactly what was asked, so the agent reports that and never states "there are none" as a fact. */
export function emptyNote(input: Record<string, unknown>): string {
  const asked = JSON.stringify(input).slice(0, 400)
  return `Nothing came back for exactly this: ${asked}. That can mean the question was wrong, not that there is nothing. Do not tell the person there are none as a fact. Check the tips for this app (a state like unread is a label or filter, not a word), try the corrected search once, and if it is still empty say what you searched for ("I looked for ... and found none").`
}
