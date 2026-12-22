// /go/<code>: the fixed links other products send people to. One line per link in GO_LINKS: its UTMs and, if it
// is not the sign-in page, a landing path on this app. Opening one counts a click (code + day, nothing about the person),
// keeps the source in the same `src` cookie /login sets from UTMs (so sign-up reads it as before, with `go` added), and
// redirects. Works signed out; signed in, the person lands on the app and the cookie does nothing (first touch only).
import { Hono } from "hono"
import { authDb } from "./workspace"
import { keepSourceCookie, sessionOf, type Source } from "./auth"

export type GoLink = { utm: Partial<Record<"utm_source" | "utm_medium" | "utm_campaign" | "utm_content" | "utm_term", string>>; to?: string }

/** THE list. A partner is one more line here: `"acme-newsletter": { utm: { utm_source: "acme", utm_medium: "email", utm_campaign: "launch" } },`
 *  Codes are lowercase letters, digits and dashes. `to` is a path on this app (default /login). */
export const GO_LINKS: Record<string, GoLink> = {
  "viasocket-card": { utm: { utm_source: "viasocket", utm_medium: "app", utm_campaign: "english-flow", utm_content: "new-user-card" } },
  "viasocket-line": { utm: { utm_source: "viasocket", utm_medium: "app", utm_campaign: "english-flow", utm_content: "existing-user-line" } },
}

/** Where clicks on a code nobody configured are counted, and the utm_source its redirect carries. */
export const UNKNOWN_GO = "unknown-go"
const LOGIN = "/login"

/** A path on our own app and nothing else: one leading slash, no second slash or backslash, no scheme, no control characters. */
export const safePath = (to: unknown): string => typeof to === "string" && /^\/(?![/\\])[^\\\s\u0000-\u001f]*$/.test(to) && !to.includes("://") ? to : LOGIN

/** The configured link for a code (own properties only: "constructor" and "__proto__" are not codes). */
export const linkOf = (code: string): GoLink | null => (/^[a-z0-9-]{1,60}$/.test(code) && Object.hasOwn(GO_LINKS, code) ? GO_LINKS[code] : null)

authDb.exec(`CREATE TABLE IF NOT EXISTS go_click (code TEXT NOT NULL, day TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (code, day))`)
const dayOf = (d = new Date()) => d.toISOString().slice(0, 10)
/** One click for a code today. Only configured codes and UNKNOWN_GO are ever written, so the table cannot grow from typed words. */
export const countClick = (code: string, day = dayOf()) =>
  authDb.prepare("INSERT INTO go_click (code, day, n) VALUES (?, ?, 1) ON CONFLICT(code, day) DO UPDATE SET n = n + 1").run(code, day)

export const go = new Hono().get("/:code", c => {
  const link = linkOf(c.req.param("code"))
  // a preview robot or a HEAD check is not a person
  const counted = c.req.method === "GET"
  if (!link) {
    if (counted) countClick(UNKNOWN_GO)
    return c.redirect(`${LOGIN}?utm_source=${UNKNOWN_GO}`)
  }
  if (counted) countClick(c.req.param("code"))
  keepSourceCookie(c, { ...link.utm, go: c.req.param("code"), at: new Date().toISOString() } satisfies Source)
  return c.redirect(sessionOf(c) ? "/" : safePath(link.to))
})
