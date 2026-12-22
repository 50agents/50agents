// A browser agent's own part on its agent page (Agents' KindScreens): its browser, at the top of Overview, only while
// it is in use ("only show when the browser is running"). Three moments:
// - it works: its browser live, its sites as bookmarks saying how each went, one line on what it is doing;
// - a site wants a person (a check, a sign-in): the page it stopped on, with Do it now and Skip under it (the same
//   Needs you item as on Needs you and Home);
// - the person tapped Do it now (here or anywhere): its browser opens again on that page, for them to do it, then
//   Done, carry on.
// Between runs nothing shows here: Agents' Latest work and runs are the page.
import { useEffect, useRef, useState, type ReactNode } from "react"
import { ExternalLink, Info, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { api, refresh, useApi } from "@/lib/api"
import { go, replace } from "@/lib/router"
import { cn } from "@/lib/utils"
import type { AgentFull, KindScreens } from "@/features/agents/parts"

type Page = { url: string; title: string; at: string }
type Wait = { need: string; site: string; url: string | null; why: "check" | "sign_in" | null; next: string | null }
type Helping = { need: string; site: string; url: string; why: "check" | "sign_in"; link: string | null; until: string | null; opening: boolean }
type State = {
  live: { since: string; step: string; pages: Page[]; link: string | null } | null
  waits: Wait[]; last: string | null
  helping: Helping | null
  sites: string[]; skipped: string[]
  /** sites the person signed it in to, in its browser */ signedIn?: { site: string; at: string }[]
}

const hostOf = (u: string) => { try { return new URL(u.startsWith("http") ? u : `https://${u}`).hostname.replace(/^www\./, "") } catch { return u } }
const pathOf = (u: string) => { try { const x = new URL(u); return x.hostname.replace(/^www\./, "") + x.pathname.replace(/\/$/, "") } catch { return u } }

/** Seconds since, ticking while shown. */
function useSince(iso: string | undefined) {
  const [, tick] = useState(0)
  useEffect(() => { if (!iso) return; const t = setInterval(() => tick(n => n + 1), 1000); return () => clearInterval(t) }, [iso])
  return iso ? Math.max(0, Math.round((Date.now() - +new Date(iso)) / 1000)) : 0
}
const took = (s: number) => s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`

type Mark = { site: string; word: string; tone: "done" | "now" | "you" | "idle" }

/** The window: ink chrome around viaSocket's live view, its sites as bookmarks, and a footer that says what happens. */
function Window({ title, state, link, marks, children, footer }: { title: string; state: ReactNode; link: string | null; marks: Mark[]; children?: ReactNode; footer: ReactNode }) {
  const [info, setInfo] = useState(false)
  return (
    <section aria-label="Its browser" className="overflow-hidden rounded-xl bg-foreground text-background">
      <div className="flex min-w-0 items-center gap-3 px-3 pt-2.5 pb-2 sm:px-4">
        <span className="flex shrink-0 items-center gap-2 text-sm font-medium">{state}</span>
        <span className="min-w-0 flex-1 truncate text-sm text-background/70">{title}</span>
        {link && <a href={link} target="_blank" rel="noreferrer" className="hidden shrink-0 items-center gap-1 text-sm text-background/80 underline-offset-2 hover:underline sm:flex">Open full size<ExternalLink className="size-3.5" /></a>}
        <Button size="icon-sm" variant="ghost" aria-label="How its browser works" aria-expanded={info} onClick={() => setInfo(v => !v)} className="shrink-0 text-background/80 hover:bg-background/10 hover:text-background"><Info /></Button>
      </div>
      {info && (
        <ul className="mx-3 mb-2 flex flex-col gap-1 rounded-lg bg-background/10 px-4 py-3 text-sm text-background/90 sm:mx-4">
          <li>It is its own browser, kept between runs. A sign-in or a check you do in it stays done.</li>
          <li>It never types a password. When a site wants you, it asks in Needs you and waits.</li>
          <li>It reads on its own. Anything it would submit on a site asks you first, each time.</li>
          <li>Up to 15 pages and about 8 minutes a run.</li>
        </ul>
      )}
      {!!marks.length && (
        <div className="flex gap-1.5 overflow-x-auto px-3 pb-2.5 sm:px-4" aria-label="Its sites">
          {marks.map(m => (
            <span key={m.site} className={cn("flex shrink-0 items-center gap-2 rounded-full px-3 py-1 text-[13px]", m.tone === "now" || m.tone === "you" ? "bg-background/15" : "bg-background/5")}>
              <Letter site={m.site} />
              {m.site}
              <span className={cn("text-xs", m.tone === "done" ? "text-background/70" : m.tone === "you" ? "font-medium text-background" : "text-background/60")}>{m.word}</span>
            </span>
          ))}
        </div>
      )}
      <div className="relative aspect-[4/3] bg-background text-foreground sm:aspect-[16/9]">{children}</div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 px-3 py-3 text-sm sm:px-4">{footer}</div>
    </section>
  )
}

/** viaSocket's live view (a real browser you can click in), with "Connecting" behind it while it loads. */
const Live = ({ link, label }: { link: string; label: string }) => <>
  <span className="absolute inset-0 grid place-items-center text-sm text-muted-foreground">Connecting to its browser…</span>
  <iframe src={link} title={label} className="relative size-full" sandbox="allow-scripts allow-same-origin allow-forms allow-popups" />
</>
const Blank = ({ children }: { children: ReactNode }) => <div className="absolute inset-0 grid place-items-center bg-muted p-6 text-center text-sm text-muted-foreground"><div className="flex max-w-sm flex-col items-center gap-3">{children}</div></div>

const LiveDot = ({ tone }: { tone: "live" | "you" }) => <span className={cn("size-2 rounded-full", tone === "live" ? "bg-destructive" : "bg-warning")} aria-hidden />

function Now({ a }: { a: AgentFull }) {
  const working = a.runs[0]?.status === "running"
  const q = useApi<State>(`browser/${a.id}`, { every: working ? 2000 : 4000 }), s = q.data
  const since = useSince(s?.live?.since)
  const [busy, setBusy] = useState<string | null>(null)
  // arriving from "Solve it" (its run, Needs you, Home): /agents/<id>?solve=<check> opens its browser on that page at once
  const solve = new URLSearchParams(location.search).get("solve")
  useEffect(() => {
    if (!solve || !s) return
    replace(location.pathname)
    if (s.waits.some(w => w.need === solve) && s.helping?.need !== solve) void act("now", `browser/${a.id}/checks/${solve}/finish`, {})
  }, [solve, !!s]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!s) return null
  const sites = [...new Set(s.sites.map(hostOf))].filter(x => !s.skipped.includes(x))

  async function act(key: string, path: string, body: unknown, done?: string) {
    setBusy(key)
    try { await api(path, { body }); if (done) toast.success(done) } catch (err) { toast.error(String((err as Error).message || err)) }
    finally { setBusy(null); refresh(`browser/${a.id}`); refresh(`agents/${a.id}`); refresh("needs") }
  }

  // 1. it works
  if (s.live) {
    const pages = s.live.pages, current = pages.at(-1), seen = new Set(pages.map(p => hostOf(p.url)))
    const marks: Mark[] = sites.map(site => ({ site, word: current && hostOf(current.url) === site ? "reading" : seen.has(site) ? "read" : "next", tone: current && hostOf(current.url) === site ? "now" : seen.has(site) ? "done" : "idle" }))
    return (
      <div className="flex flex-col gap-2">
      <Window title={current ? current.title || pathOf(current.url) : "Starting its browser"} state={<><LiveDot tone="live" />Live</>} link={s.live.link} marks={marks}
        footer={<>
          <span className="flex min-w-0 flex-1 items-center gap-2"><Loader2 className="size-4 shrink-0 animate-spin" /><span className="truncate">{s.live.step}</span></span>
          <span className="text-background/70">{pages.length ? `${pages.length} ${pages.length === 1 ? "page" : "pages"}` : "Starting"} · {took(since)}</span>
        </>}>
        {s.live.link ? <Live link={s.live.link} label={`${a.name}'s browser, live`} /> : <Blank><Loader2 className="size-5 animate-spin" />Its browser shows here once it opens its first page.</Blank>}
      </Window>
      <Tiles pages={pages} />
      </div>
    )
  }

  // 3. the person tapped Do it now: its browser on that page, for them
  const h = s.helping
  if (h) {
    const expired = !!h.until && +new Date(h.until) < Date.now()
    const marks: Mark[] = sites.map(site => ({ site, word: site === h.site ? "needs you" : "", tone: site === h.site ? "you" : "idle" }))
    const ask = h.why === "sign_in" ? `Sign in to ${h.site} above.` : `Do ${h.site}'s check above.`
    return (
      <>
      <HelpSheet a={a} h={h} expired={expired} busy={busy} act={act} />
      <Window title={pathOf(h.url)} state={<><LiveDot tone="you" />Your turn</>} link={h.link && !expired ? h.link : null} marks={marks}
        footer={expired
          ? <><span className="w-full min-w-0 sm:w-auto sm:flex-1">Its browser closed while you were away. Open it again on {h.site}.</span>
              <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => act("reopen", `browser/${a.id}/reopen`, {})}>{busy === "reopen" && <Loader2 className="animate-spin" />}Open it again</Button></>
          : <><span className="w-full min-w-0 sm:w-auto sm:flex-1">{h.opening ? `Opening its browser on ${h.site}…` : `${ask} Then it carries on with its job.`}</span>
              <span className="flex gap-2">
                <Button size="sm" variant="secondary" disabled={h.opening || !!busy} onClick={() => act("resume", `browser/${a.id}/resume`, {}, `${a.name} carries on.`)}>{busy === "resume" && <Loader2 className="animate-spin" />}Done, carry on</Button>
                <Button size="sm" variant="ghost" className="text-background hover:bg-background/10 hover:text-background" disabled={!!busy} onClick={() => act("skip", `browser/${a.id}/skip`, {}, `${a.name} leaves ${h.site} out.`)}>Skip {h.site}</Button>
              </span></>}>
        {h.link && !expired ? <Live link={h.link} label={`${a.name}'s browser, for you`} /> : <Blank>{h.opening ? <><Loader2 className="size-5 animate-spin" />Opening {pathOf(h.url)} in its browser. This takes 10 to 30 seconds.</> : "Its browser is closed."}</Blank>}
      </Window>
      </>
    )
  }

  // 2. a site wants a person, and nobody has said Do it now yet
  const w = s.waits[0]
  if (w) {
    const marks: Mark[] = sites.map(site => ({ site, word: s.waits.some(x => x.site === site) ? "needs you" : "", tone: s.waits.some(x => x.site === site) ? "you" : "idle" }))
    // a sign-in is a Needs you item; a check is only here (no other source had it), answered on this page
    const check = w.need.startsWith("check-")
    const what = w.why === "sign_in" ? `${w.site} needs a sign-in.` : `It got stuck on ${w.site}: it asks for a person, and no other source had this.`
    const go = check ? () => act("now", `browser/${a.id}/checks/${w.need}/finish`, {}) : () => act("now", `needs/${w.need}/answer`, { choice: "now" })
    const leave = check ? () => act("skipw", `browser/${a.id}/checks/${w.need}/leave`, {}, `${a.name} leaves ${w.site} out.`) : () => act("skipw", `needs/${w.need}/answer`, { choice: "skip" }, `${a.name} leaves ${w.site} out.`)
    return (
      <Window title={pathOf(w.url ?? w.site)} state={<><LiveDot tone="you" />Waiting for you</>} link={null} marks={marks}
        footer={<>
          <span className="w-full min-w-0 sm:w-auto sm:flex-1"><span className="font-medium">{what}</span> {check ? "Solve it in its browser, then it carries on." : "Do it now and its browser opens on that page for you."}{w.next ? ` Or next time: ${w.next}` : ""}</span>
          <span className="flex gap-2">
            <Button size="sm" variant="secondary" disabled={!!busy} onClick={go}>{busy === "now" && <Loader2 className="animate-spin" />}{check ? "Solve it" : "Do it now"}</Button>
            <Button size="sm" variant="ghost" className="text-background hover:bg-background/10 hover:text-background" disabled={!!busy} onClick={leave}>{check ? "Leave it out" : `Skip ${w.site}`}</Button>
          </span>
        </>}>
        <Blank>
          <Letter site={w.site} big />
          <span className="text-base font-medium text-foreground">It stopped on {pathOf(w.url ?? w.site)}</span>
          <span>{w.why === "sign_in" ? "You sign in, in its browser. Your password goes into the site only." : "You do the check once, in its browser. It keeps the pass for its next runs."}</span>
        </Blank>
      </Window>
    )
  }
  return null
}

/** A site as a letter tile: no outside icon service, so no site name leaves 50agents (security review, 24 Nov). */
function Letter({ site, big }: { site: string; big?: boolean }) {
  return <span aria-hidden="true" className={cn("grid shrink-0 place-items-center rounded-sm bg-muted font-semibold text-muted-foreground uppercase", big ? "size-8 text-sm" : "size-4 text-[9px]")}>{site.replace(/^www\./, "")[0] ?? "?"}</span>
}

/** The pages it has visited this run, as small tiles under its browser. */
function Tiles({ pages }: { pages: Page[] }) {
  if (!pages.length) return null
  return (
    <ol className="flex gap-2 overflow-x-auto pb-1" aria-label="Pages it visited">
      {pages.slice(-8).map((p, i) => (
        <li key={`${p.url}-${i}`} className="flex w-44 shrink-0 items-center gap-2 rounded-lg border bg-background px-2.5 py-2 text-xs">
          <Letter site={hostOf(p.url)} />
          <span className="flex min-w-0 flex-col"><span className="truncate font-medium">{p.title || pathOf(p.url)}</span><span className="truncate text-muted-foreground">{hostOf(p.url)}</span></span>
        </li>
      ))}
    </ol>
  )
}

/** Sign-in and person checks are one sheet: its live browser in front, one line on what is needed, the password
 *  promise, then I'm signed in, carry on, or Skip this site. Opens by itself when it is the person's turn (a Needs you
 *  card's Do it now lands here); closed, the same browser stays on its Home with the same buttons. */
function HelpSheet({ a, h, expired, busy, act }: { a: AgentFull; h: Helping; expired: boolean; busy: string | null; act: (key: string, path: string, body: unknown, done?: string) => Promise<void> }) {
  const [open, setOpen] = useState(true)
  useEffect(() => { setOpen(true) }, [h.need])
  const signIn = h.why === "sign_in"
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="flex h-[100dvh] max-h-none w-full max-w-none flex-col gap-3 rounded-none p-4 sm:h-[90vh] sm:max-w-5xl sm:rounded-xl sm:p-6">
        <DialogHeader>
          <DialogTitle>{signIn ? `Sign in to ${h.site} for ${a.name}` : `Show ${h.site} you are a person, for ${a.name}`}</DialogTitle>
          <DialogDescription>{signIn ? "It needs your account to do its job there. You do this once; it stays signed in." : "The site wants a person once. It keeps the pass for its next runs."}</DialogDescription>
        </DialogHeader>
        <p className="rounded-lg bg-muted px-3 py-2 text-sm font-medium">You type here, in its browser. The agent never sees your password: it goes to the site through viaSocket's browser.</p>
        <div className="relative min-h-0 flex-1 overflow-hidden rounded-lg border bg-background">
          {h.link && !expired ? <Live link={h.link} label={`${a.name}'s browser, for you`} />
            : <Blank>{expired ? "Its browser closed while you were away." : <><Loader2 className="size-5 animate-spin" />Opening {pathOf(h.url)} in its browser. This takes 10 to 30 seconds.</>}</Blank>}
        </div>
        <DialogFooter className="flex-row flex-wrap gap-2 sm:justify-between">
          <Button variant="outline" disabled={!!busy} onClick={() => act("skip", `browser/${a.id}/skip`, {}, `${a.name} leaves ${h.site} out.`)}>Skip this site</Button>
          {expired ? <Button disabled={!!busy} onClick={() => act("reopen", `browser/${a.id}/reopen`, {})}>{busy === "reopen" && <Loader2 className="animate-spin" />}Open it again</Button>
            : <Button disabled={h.opening || !!busy} onClick={() => act("resume", `browser/${a.id}/resume`, {}, `${a.name} carries on.`)}>{busy === "resume" && <Loader2 className="animate-spin" />}{signIn ? "I'm signed in, carry on" : "I'm done, carry on"}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Its Setup: the sites the person signed it in to, and Sign out of every site (a fresh browser; viaSocket cannot
 *  sign out of one site), and the sites it leaves out. */
function SignedIn({ a }: { a: AgentFull }) {
  const s = useApi<State>(`browser/${a.id}`, { every: 15_000 }).data
  const [busy, setBusy] = useState(false), [sure, setSure] = useState(false)
  if (!s) return null
  const list = s.signedIn ?? []
  async function signOut() {
    setBusy(true); setSure(false)
    try { await api(`browser/${a.id}/sign-out`, { body: {} }); toast.success("It has a fresh browser now, signed in nowhere.") } catch (err) { toast.error((err as Error).message) }
    finally { setBusy(false); refresh(`browser/${a.id}`) }
  }
  return (
    <section className="flex flex-col gap-2 rounded-xl border px-4 py-3 text-sm" aria-label="Signed in to">
      <h3 className="text-xs font-semibold text-muted-foreground">Signed in to</h3>
      {list.length ? <ul className="flex flex-col gap-1.5">{list.map(x => <li key={x.site} className="flex items-center gap-2"><Letter site={x.site} />{x.site}</li>)}</ul>
        : <p className="text-muted-foreground">No sites yet. When a site needs your account, it asks you once.</p>}
      {!!s.skipped.length && <p className="text-xs text-muted-foreground">Left out: {s.skipped.join(", ")}</p>}
      {list.length > 0 && (sure
        ? <div className="flex flex-col gap-2 rounded-lg bg-muted/60 p-2.5"><p>It starts a fresh browser, signed in nowhere, and you sign in again where it needs it. The old sessions are not ended on the sites: to end one, sign out on the site itself.</p>
            <div className="flex gap-2"><Button size="sm" variant="destructive" disabled={busy} onClick={signOut}>Sign out of every site</Button><Button size="sm" variant="outline" onClick={() => setSure(false)}>Keep them</Button></div></div>
        : <Button size="sm" variant="outline" className="self-start" disabled={busy} onClick={() => setSure(true)}>Sign out of every site</Button>)}
    </section>
  )
}

/** Its chat: while it works (a job asked in the chat, or any run), its browser live under the last message, as Chief's. */
function ChatLive({ a }: { a: AgentFull }) {
  const s = useApi<State>(`browser/${a.id}`, { every: 2000 }).data
  const since = useSince(s?.live?.since)
  const box = useRef<HTMLDivElement>(null), on = !!s?.live
  useEffect(() => { if (on) box.current?.scrollIntoView({ block: "end", behavior: "smooth" }) }, [on])
  if (!s?.live) return null
  const current = s.live.pages.at(-1)
  return (
    <div ref={box} className="scroll-mb-28 sm:ml-8">
      <Window title={current ? current.title || pathOf(current.url) : "Starting its browser"} state={<><LiveDot tone="live" />Live</>} link={s.live.link} marks={[]}
        footer={<><span className="flex min-w-0 flex-1 items-center gap-2"><Loader2 className="size-4 shrink-0 animate-spin" /><span className="truncate">{s.live.step}</span></span><span className="text-background/70">{took(since)}</span></>}>
        {s.live.link ? <Live link={s.live.link} label={`${a.name}'s browser, live`} /> : <Blank><Loader2 className="size-5 animate-spin" />Its browser shows here once it opens its first page.</Blank>}
      </Window>
    </div>
  )
}

/** The page header (Agents' HeaderAction, slice/agents 37a7837): Solve it while it is stuck on a check, to its browser on Overview. */
function HeaderAction({ a }: { a: AgentFull }) {
  const s = useApi<State>(`browser/${a.id}`, { every: 8000 }).data
  const w = s?.waits.find(x => x.need.startsWith("check-"))
  if (!w || s?.helping) return null
  return <Button size="sm" variant="outline" onClick={() => go(`/agents/${a.id}?solve=${w.need}`)}>Solve it</Button>
}

export default {
  kind: "browser",
  HeaderAction,
  Overview: Now,
  ChatLive,
  SetupPart: SignedIn,
} satisfies KindScreens & { HeaderAction?: (p: { a: AgentFull }) => ReactNode }
