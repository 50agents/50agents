// Reading a browser agent's answer and its live channel: pure functions, tested in parse.test.ts.
import type { Page } from "./store"

/** The lines a run's answer ends with. Each is taken out of the body. */
export type Answer = { title: string; summary: string; body: string; done: string | null; recap: string; signIns: string[]; blocked: string[]; checks: { site: string; url: string | null; next: string }[]; asks: string[] }

const KEY = (k: string) => new RegExp(`^\\s*[-*]?\\s*\\**${k}(?::\\**|\\**:)\\s*`, "i")

export function readAnswer(text: string): Answer {
  const lines = text.split("\n")
  const takeAll = (k: string) => {
    const re = KEY(k), out: string[] = []
    for (let i = lines.length - 1; i >= 0; i--) if (re.test(lines[i])) { out.unshift(lines[i].replace(re, "").replace(/\**\s*$/, "").trim()); lines.splice(i, 1) }
    return out.filter(Boolean)
  }
  const one = (k: string) => takeAll(k).at(-1) ?? ""
  const recap = one("recap"), doneLine = takeAll("done").at(-1)
  const signIns = takeAll("sign-in needed").map(siteOf).filter(Boolean) as string[]
  // "Needs a person: <page address> | <how to avoid it next time>": a check only that site could pass, with no other source
  const checks = [...takeAll("needs a person"), ...takeAll("blocked")].map(l => {
    const [where, ...next] = l.split("|"), url = /https?:\/\/\S+/.exec(where)?.[0]?.replace(/[.,)]+$/, "") ?? null, site = siteOf(where)
    return site ? { site, url, next: next.join("|").trim() } : null
  }).filter(Boolean) as { site: string; url: string | null; next: string }[]
  const blocked = [...new Set(checks.map(c => c.site))]
  const asks = takeAll("ask")
  const title = one("title"), summary = one("summary")
  const body = lines.join("\n").trim()
  const done = doneLine === undefined ? null : /^no\b/i.test(doneLine) ? doneLine.replace(/^no[\s,.:;-]*/i, "").trim().replace(/^./, c => c.toUpperCase()) || "It could not do its job." : null
  return { title: title || recap || "Its run", summary, body, done, recap: (recap || summary || title).slice(0, 200) || "Ran.", signIns: [...new Set(signIns)], blocked, checks: checks.filter((c, i) => checks.findIndex(x => x.site === c.site) === i), asks }
}

/** "https://www.make.com/en/pricing" or "make.com (pricing)" → "make.com". */
export function siteOf(s: string): string | null {
  const m = /(?:https?:\/\/)?(?:www\.)?((?:[a-z0-9-]+\.)+[a-z]{2,})/i.exec(s.trim())
  return m ? m[1].toLowerCase() : null
}

/** The addresses named in a job: full links, and bare ones like zapier.com/pricing. Kept as https links, at most 12. */
export function sitesIn(...texts: string[]): string[] {
  const out: string[] = []
  for (const t of texts) for (const m of t.matchAll(/(?:https?:\/\/)?(?:www\.)?((?:[a-z0-9-]+\.)+(?:com|io|ai|app|co|net|org|dev|in|uk|de|so|me|us|tech|cloud)(?:\/[^\s,;)"'<>]*)?)/gi)) {
    const url = `https://${m[1].replace(/[.)]+$/, "")}`
    if (!out.some(u => u.toLowerCase() === url.toLowerCase())) out.push(url)
  }
  return out.slice(0, 12)
}

/** One live-channel message from viaSocket. */
export type Event = { error?: string; response?: { function_call?: boolean; Name?: string[]; result?: { name?: string; content?: string }[]; data?: { content?: string; message_id?: string } } }
/** What a finished browser step says: the page it is on, the live view, whether the page wants a person. */
export type Step = { page?: Page; live?: string; person?: boolean }

const clean = (t: unknown) => String(t ?? "").replace(/<<<[^>]*>>>/g, "").trim()
export function stepsOf(e: Event, at = new Date().toISOString()): Step[] {
  const out: Step[] = []
  for (const r of e.response?.result ?? []) {
    let c: Record<string, unknown>
    try { c = JSON.parse(r.content ?? "") } catch { continue }
    if (!c || typeof c !== "object") continue
    const s: Step = {}
    if (typeof c.url === "string" && /^https?:\/\//.test(c.url)) s.page = { url: c.url, title: clean(c.title), at }
    if (typeof c.live_url === "string" && c.live_url.startsWith("https://")) s.live = c.live_url
    if (String(c.captcha_required).toLowerCase() === "true") s.person = true
    if (s.page || s.live) out.push(s)
  }
  return out
}

/** A live link lasts about 15 minutes: when it stops working, from the signed link itself. Null when it cannot tell. */
export function expiresAt(live: string): number | null {
  try {
    const part = live.split("/").pop()!.split(".")[1]
    const exp = JSON.parse(Buffer.from(part, "base64url").toString()).exp
    return typeof exp === "number" ? exp * 1000 : null
  } catch { return null }
}

/** The pages a run visited, each address once (its last title), in the order first opened. */
export function uniquePages(pages: Page[]): Page[] {
  const seen = new Map<string, Page>()
  for (const p of pages) {
    const k = p.url.replace(/[#?].*$/, "").replace(/\/$/, "")
    const had = seen.get(k)
    seen.set(k, had ? { ...had, title: p.title || had.title } : p)
  }
  return [...seen.values()]
}

/** A filled form from its "Ask:" line: "<what and where> | <Field>: <value>; <Field>: <value>". The values become
 *  the Needs you card's fields, so it is drawn as the form and each can be changed. A line with no fields stays text. */
export function formOf(ask: string): { what: string; fields: { label: string; value: string }[] } {
  const at = ask.indexOf(" | ")
  if (at < 0) return { what: ask, fields: [] }
  const fields = ask.slice(at + 3).split(/;\s+(?=[^;:]{1,80}:\s)/).map(p => { const i = p.indexOf(":"); return i > 0 ? { label: p.slice(0, i).trim().slice(0, 80), value: p.slice(i + 1).trim().slice(0, 2000) } : null })
    .filter((f): f is { label: string; value: string } => !!f && !!f.label).slice(0, 20)
  return fields.length ? { what: ask.slice(0, at).trim(), fields } : { what: ask, fields: [] }
}
