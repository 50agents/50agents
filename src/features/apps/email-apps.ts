// Slice apps-1j: a duty that works with email gets the email app, chosen in code from the workspace's connections,
// never from the model (P70). Pure and shared with the screens (no server imports); tested in email-apps.test.ts.
import { normCrew, type AppSpec, type Duty, type Member } from "./spec"

/** An email app's slug, as Connections lists it: gmail, or any Outlook. */
export const isEmailSlug = (slug: string) => slug === "gmail" || /outlook/.test(slug)

// Another channel named in a duty means it is not an email duty (conservative: "replies on WhatsApp" stays as it is).
const OTHER = /\b(slack|whats\s?app|sms|text messages?|instagram|facebook|messenger|linkedin|telegram|teams|discord|signal)\b/i
// Words that work with mail itself: an inbox, replies, an email sent or read, by or from email, or a mail app by name.
const MAIL = new RegExp([
  "\\binbox(es)?\\b", "\\brepl(y|ies|ied)\\b", "\\bgmail\\b", "\\boutlook\\b",
  "\\b(by|from|via|in|over|through|an?|new|unread|incoming|follow-up|reminder)( (your|their|my|our|the))? e-?mails?\\b",
  "\\be-?mails? (them|him|her|the|each|a|an|it|clients?|customers?|leads?)\\b",
  "\\bto (the|their|your) (\\w+'s )?e-?mail\\b",
].join("|"), "i")
// Looking a record up by its email field is a records search, not mail.
const LOOKUP = /\blook(ed|ing|s)? (them|it|him|her|each|the \w+)? ?up by (their |its )?e-?mail\b/gi

/** Whether a duty works with email: its title or words do (bring in from email, inbox, replies, follow up or remind by
 *  email), or it asks before "Sending any email". A duty that names another channel (Slack, WhatsApp, SMS...) is not. */
export function worksWithEmail(d: Pick<Duty, "title" | "does" | "asks">): boolean {
  const words = `${d.title}\n${d.does}`.replace(LOOKUP, "")
  if (OTHER.test(words) || (d.asks ?? []).some(a => OTHER.test(a))) return false
  return MAIL.test(words) || (d.asks ?? []).some(a => /^sending any e-?mail/i.test(a.trim()))
}

/** The email duties with no apps: what `fillEmailApps` would fill. */
export const emailGaps = (m: Member) => m.kind === "browser" ? [] : m.duties.filter(d => !(d.apps ?? []).length && worksWithEmail(d))

/** Which email app a member gets: the one it already uses on another duty, else Gmail, else an Outlook; only among `avail`. */
export function emailAppFor(m: Member, avail: string[]): string | null {
  const ok = avail.filter(isEmailSlug)
  const own = [...new Set(m.duties.flatMap(d => d.apps ?? []))].find(s => isEmailSlug(s) && ok.includes(s))
  return own ?? ok.find(s => s === "gmail") ?? ok.find(s => /outlook/.test(s)) ?? null
}

export type EmailFill = { member: string; name: string; duty: string; title: string; app: string }
/** Fills every email duty that has no apps with the member's email app from `avail` (connected slugs, or per member: those it
 *  may use). Nothing connected leaves it as is. Returns the spec (a copy when anything was filled) and what was filled. */
export function fillEmailApps(spec: AppSpec, avail: string[] | ((m: Member) => string[])): { spec: AppSpec; filled: EmailFill[] } {
  if (!spec.crew?.length) return { spec, filled: [] }
  const crew = normCrew(spec.crew), filled: EmailFill[] = []
  const next = crew.map(m => {
    const gaps = emailGaps(m)
    if (!gaps.length) return m
    const app = emailAppFor(m, typeof avail === "function" ? avail(m) : avail)
    if (!app) return m
    return { ...m, duties: m.duties.map(d => {
      if (!gaps.includes(d)) return d
      filled.push({ member: m.key, name: m.name, duty: d.key, title: d.title, app })
      return { ...d, apps: [app] }
    }) }
  })
  return filled.length ? { spec: { ...spec, crew: next }, filled } : { spec, filled }
}

/** An app slug in words: gmail is Gmail, google-sheets is Google Sheets. */
export const appWord = (slug: string) => slug === "gmail" ? "Gmail" : slug.split(/[-_]/).filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join(" ")

/** The version line for what was filled, one line per member: "Gave Closer Gmail for: Notices replies, Follows up quiet leads". */
export function fillWords(filled: EmailFill[], name: (slug: string) => string = appWord): string[] {
  const by = new Map<string, EmailFill[]>()
  for (const f of filled) by.set(`${f.member}\n${f.app}`, [...(by.get(`${f.member}\n${f.app}`) ?? []), f])
  return [...by.values()].map(fs => `Gave ${fs[0].name} ${name(fs[0].app)} for: ${fs.map(f => f.title).join(", ")}`)
}
