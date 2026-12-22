// The browser agents' own records: the pages each run visited, the sites a person signed it in to or told it to skip,
// and what each open Needs you item is for. The agents themselves live in Agents (kind "browser").
import { db } from "@/server/db"

export const MIGRATIONS = [
  `CREATE TABLE browser_page (id INTEGER PRIMARY KEY AUTOINCREMENT, agent TEXT NOT NULL, run INTEGER NOT NULL, url TEXT NOT NULL, title TEXT, at TEXT NOT NULL);
   CREATE INDEX browser_page_run ON browser_page (agent, run)`,
  `CREATE TABLE browser_site (agent TEXT NOT NULL, site TEXT NOT NULL, state TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (agent, site))`,
  `CREATE TABLE browser_ask (need TEXT PRIMARY KEY, agent TEXT NOT NULL, kind TEXT NOT NULL, site TEXT, what TEXT, status TEXT NOT NULL, at TEXT NOT NULL)`,
  // a site that wants a person: the page where it stopped, and why (a check, a sign-in)
  `ALTER TABLE browser_ask ADD COLUMN url TEXT; ALTER TABLE browser_ask ADD COLUMN why TEXT`,
  // a check's own Needs you item ("Solve it"), closed by us once the check is passed or left out
  `ALTER TABLE browser_ask ADD COLUMN item TEXT`,
]

export type Page = { url: string; title: string; at: string }
const now = () => new Date().toISOString()

export function keepPages(agent: string, run: number, pages: Page[]) {
  const ins = db.prepare("INSERT INTO browser_page (agent, run, url, title, at) VALUES (?, ?, ?, ?, ?)")
  for (const p of pages) ins.run(agent, run, p.url.slice(0, 2000), p.title.slice(0, 300), p.at)
}
export const pagesOf = (agent: string, run: number) =>
  db.prepare("SELECT url, title, at FROM browser_page WHERE agent = ? AND run = ? ORDER BY id").all(agent, run) as Page[]

/** "skip": the person said to leave that site out. "signed_in": the person finished a sign-in for it in its browser (D318,
 *  for Setup's list); whether it is still signed in is its browser's cookies, which only a run sees. */
export type SiteState = "signed_in" | "skip"
export const setSite = (agent: string, site: string, state: SiteState) =>
  db.prepare("INSERT INTO browser_site VALUES (?, ?, ?, ?) ON CONFLICT(agent, site) DO UPDATE SET state = excluded.state, at = excluded.at").run(agent, site, state, now())
export const sitesOf = (agent: string) => db.prepare("SELECT site, state, at FROM browser_site WHERE agent = ? ORDER BY site").all(agent) as { site: string; state: SiteState; at: string }[]
export const dropSite = (agent: string, site: string) => db.prepare("DELETE FROM browser_site WHERE agent = ? AND site = ?").run(agent, site)

/** A Needs you item this feature opened: a site that wants a person (a check, a sign-in), or something it would submit. */
export type Ask = { need: string; agent: string; kind: "person" | "submit"; site: string | null; what: string | null; url: string | null; why: "check" | "sign_in" | null; item?: string | null; status: "open" | "answered"; at: string }
export const keepAsk = (a: Omit<Ask, "status" | "at">) =>
  db.prepare("INSERT INTO browser_ask (need, agent, kind, site, what, url, why, item, status, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)").run(a.need, a.agent, a.kind, a.site, a.what, a.url, a.why, a.item ?? null, now())
export const getAsk = (need: string) => db.prepare("SELECT * FROM browser_ask WHERE need = ?").get(need) as Ask | undefined
export const answered = (need: string) => db.prepare("UPDATE browser_ask SET status = 'answered' WHERE need = ?").run(need)
export const openAsks = (agent: string) => db.prepare("SELECT * FROM browser_ask WHERE agent = ? AND status = 'open' ORDER BY at").all(agent) as Ask[]

export function forget(agent: string) {
  for (const t of ["browser_page", "browser_site", "browser_ask"]) db.prepare(`DELETE FROM ${t} WHERE agent = ?`).run(agent)
}
