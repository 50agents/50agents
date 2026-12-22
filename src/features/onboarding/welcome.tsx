// The welcome (the team's v3, 12 Nov): right after sign-up, a chat with Chief. One message per turn, typed out; cards to
// connect apps, pick Slack channels and a channel to reach the person; a quick look; what Chief found; the picks go to
// Chief's own chat, which builds them one at a time. Every step can be skipped. Only what viaSocket really does.
import { useEffect, useRef, useState, type ReactNode } from "react"
import { Check, Search } from "lucide-react"
import { toast } from "sonner"
import { Working } from "@/features/chief/client"
import { Composer, messageFor, uploadFile, useAttachments } from "@/features/chief/composer"
import { Button } from "@/components/ui/button"
import { Face, LEAD, type Member, type Mood } from "@/face"
import { CHIEF } from "@/lib/product"
import { go, replace } from "@/lib/router"
import { startChief } from "@/features/chief/start"
import { api, queryClient, useApi } from "@/lib/api"
import { welcomeKey } from "./welcome-key"
import { cn } from "@/lib/utils"
import { connectApp, prepareConnect } from "@/features/connections/connect"
import { Wordmark } from "@/logo"
import { TEMPLATES, message as templateAsk, type Template } from "@/features/templates/list"
import { connectOrder, offers, pickApp, type Named } from "./named"

type Item = { id: number; who: "chief" | "me" | "node"; text?: string; node?: ReactNode; mood?: Mood; done?: boolean }
type Conn = { slug: string; app: string; status: string; serviceId: string; iconUrl: string | null }
type Source = { key: string; label: string; state: "reading" | "done" | "skipped" | "failed" }
type Finding = { kind: "normal" | "browser" | "automation" | "app" | "once"; title: string; does: string; evidence: string; setup: string }
type Look = { sources: Source[]; found: { about: string; findings: Finding[] } | null; named?: Named | null; looking: boolean; blocked?: string | null }
const KIND = { normal: "AI agent", browser: "Browser agent", automation: "Automation", app: "App", once: `Done now by ${CHIEF}` }
const FACE: Record<Finding["kind"], Member> = { normal: { id: "writer", name: "", kind: "ai" }, browser: { id: "scout", name: "", kind: "browser" }, automation: { id: "chaser", name: "", kind: "flow" }, app: { id: "closer", name: "", kind: "ai" }, once: { id: "sprout", name: "", kind: "ai" } }
const POPULAR = ["Gmail", "Google Calendar", "Slack", "Microsoft Outlook", "HubSpot", "Shopify"]
/** The welcome is over: saved, and Home never sends the person back here from an old answer. */
const markDone = async () => {
  const w = queryClient.getQueryData<{ workspace?: string }>(["onboarding"])?.workspace ?? (await api<{ workspace?: string }>("onboarding").catch(() => null))?.workspace
  try { sessionStorage.setItem(welcomeKey(w), "1") } catch { /* private mode */ }
  await api("onboarding/welcome/done", { body: {} }).catch(() => {}); queryClient.setQueryData<{ welcome?: boolean }>(["onboarding"], v => v && { ...v, welcome: false }); await queryClient.invalidateQueries({ queryKey: ["onboarding"] }) }
/** Ready-made suggestions when nothing stood out: templates using only the apps they connected, then ones needing none (up to 4). */
function suggestions(connected: string[]): Finding[] {
  const have = new Set(connected.map(n => n.toLowerCase()))
  const fits = (t: Template) => t.apps.length > 0 && t.apps.every(a => have.has(a.name.toLowerCase()))
  const pool = TEMPLATES.filter(t => t.kind !== "app")
  const rest = pool.filter(t => t.apps.length && !fits(t))
  return [...pool.filter(fits), ...pool.filter(t => !t.apps.length), ...rest].slice(0, 4).map(t => ({
    kind: t.kind as Finding["kind"], title: t.title, does: t.does,
    evidence: !t.apps.length ? "No app needed" : fits(t) ? `Uses ${t.apps.map(a => a.name).join(" and ")}` : `Connects ${t.apps.map(a => a.name).join(" and ")} when you start`, setup: templateAsk(t) }))
}
// A step Captain is on survives a reload (like Captain's chat, 16 Nov): what, and since when, per workspace in sessionStorage.
type Stage = { stage: "tell" | "look"; since: number }
const STAGE_FOR = 180_000
const stageKey = (w?: string) => `onboarding-welcome-stage:${w ?? ""}`
const readStage = (w?: string): Stage | null => {
  try { const v = JSON.parse(sessionStorage.getItem(stageKey(w)) ?? "null") as Stage | null; if (v && Date.now() - v.since < STAGE_FOR) return v; sessionStorage.removeItem(stageKey(w)) } catch { /* storage blocked */ }
  return null
}
const writeStage = (w: string | undefined, v: Stage | null) => { try { if (v) sessionStorage.setItem(stageKey(w), JSON.stringify(v)); else sessionStorage.removeItem(stageKey(w)) } catch { /* storage blocked */ } }
const SLOW = 30_000
type Work = { what: string; since: number; failed?: boolean }
/** Captain's working line (Chief's own `Working`): face, what it is doing, the seconds. After 30 s, or on a failure, plain words and a way to try again. */
function WorkLine({ work, onChoice }: { work: Work; onChoice: (c: "retry" | "skip") => void }) {
  const [, tick] = useState(0)
  useEffect(() => { const t = setInterval(() => tick(n => n + 1), 1000); return () => clearInterval(t) }, [])
  const slow = Date.now() - work.since >= SLOW
  return <div className="flex flex-col gap-2">
    {work.failed ? <p className="flex items-center gap-3 text-sm text-muted-foreground" role="status"><Face m={LEAD} size={26} mood="sad" />That didn't work this time.</p>
      : <Working steps={[work.what]} since={work.since} />}
    {slow && !work.failed && <p className="text-sm text-muted-foreground md:ml-0">This is taking longer than usual.</p>}
    {(slow || work.failed) && <div className="flex gap-2"><Button size="sm" onClick={() => onChoice("retry")}>Try again</Button><Button size="sm" variant="ghost" onClick={() => onChoice("skip")}>Skip this</Button></div>}
  </div>
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const reduced = typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches

/** Chief's words, typed out paragraph by paragraph (a Claude-like feel, a little slower than fast). */
function Typed({ text, onDone }: { text: string; onDone: () => void }) {
  const [n, setN] = useState(reduced ? text.length : 0)
  const done = useRef(onDone); done.current = onDone
  useEffect(() => {
    if (reduced) { done.current(); return }
    let i = 0, alive = true
    const step = async () => {
      await sleep(Math.min(450, 250 + text.length * 2))
      while (alive && i < text.length) {
        i += 2; setN(i)
        const ch = text[i - 1]
        await sleep(/[.?!]/.test(ch) ? 100 : ch === "," ? 45 : ch === "\n" ? 160 : 16)
      }
      if (alive) done.current()
    }
    step()
    return () => { alive = false }
  }, [text])
  const shown = text.slice(0, n), typing = n < text.length
  return <div className="flex flex-col gap-2.5 text-[15px] leading-relaxed">
    {n === 0 ? <span className="flex gap-1 py-2">{[0, 1, 2].map(i => <i key={i} className="size-1.5 animate-bounce rounded-full bg-muted-foreground/50" style={{ animationDelay: `${i * 150}ms` }} />)}</span>
      : shown.split("\n\n").map((p, i, all) => <p key={i} className={cn(typing && i === all.length - 1 && "after:ml-0.5 after:inline-block after:h-4 after:w-0.5 after:animate-pulse after:bg-foreground after:align-[-2px]")}>{p}</p>)}
  </div>
}

function WelcomeChat() {
  const [items, setItems] = useState<Item[]>([])
  const [mood, setMood] = useState<Mood>("")
  const [box, setBox] = useState<null | { placeholder: string; resolve: (v: { text: string; files: string[]; shown: string }) => void }>(null)
  const [work, setWork] = useState<Work | null>(null)
  const choice = useRef<((c: "retry" | "skip") => void) | null>(null)
  const seq = useRef(0), end = useRef<HTMLDivElement>(null), started = useRef(false)
  const scroller = useRef<HTMLDivElement>(null), pinned = useRef(true), input = useRef(0), grown = useRef(0)
  useEffect(() => {
    const el = scroller.current, inner = end.current?.parentElement
    if (!el || !inner) return
    // Follow new lines only while the person is at the bottom, and only when something grew. "At the bottom" is set by the person's
    // own scrolling (wheel, touch, keys, scrollbar), never by a scroll the page made itself: a card that shrinks clamps the
    // scroll to the new bottom, which used to read as "back at the bottom" and snapped the view down (17 Nov, P40).
    const follow = () => { const h = inner.scrollHeight; if (pinned.current && h > grown.current) el.scrollTop = el.scrollHeight; grown.current = h }
    const touch = () => { input.current = Date.now() }
    const drag = (e: PointerEvent) => { if (e.buttons) touch() }
    const keys = ["wheel", "touchstart", "touchmove", "keydown", "pointerdown"] as const
    keys.forEach(k => el.addEventListener(k, touch, { passive: true })); el.addEventListener("pointermove", drag, { passive: true })
    const ro = new ResizeObserver(follow); ro.observe(inner)
    return () => { ro.disconnect(); keys.forEach(k => el.removeEventListener(k, touch)); el.removeEventListener("pointermove", drag) }
  }, [])
  const onScroll = () => {
    const el = scroller.current!
    if (Date.now() - input.current < 800) pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
  }

  const push = (it: Omit<Item, "id">) => { const id = ++seq.current; setItems(xs => [...xs, { ...it, id }]); return id }
  const say = (text: string, m: Mood = "") => new Promise<void>(res => {
    setMood("busy")
    const id = ++seq.current
    setItems(xs => [...xs, { id, who: "chief", text, node: <Typed text={text} onDone={() => { setMood(m); setItems(ys => ys.map(y => y.id === id ? { ...y, mood: m } : y)); res() }} /> }])
  })
  const show = <T,>(make: (done: (v: T) => void) => ReactNode) => new Promise<T>(res => {
    const id = ++seq.current
    setItems(xs => [...xs, { id, who: "node", node: make(v => { res(v); setItems(ys => ys.map(y => y.id === id ? { ...y, done: true } : y)) }) }])
  })
  // Run a step with Captain's working line on screen the whole time; slow or failed, the person can try again or skip it.
  const guarded = async <T,>(what: string, run: () => Promise<T>, fallback: T, since = Date.now()): Promise<T> => {
    for (;;) {
      setWork({ what, since })
      const out = await Promise.race([
        run().then(v => ({ v }), () => ({ failed: true as const })),
        new Promise<"retry" | "skip">(res => { choice.current = res }),
      ])
      if (typeof out === "object" && "v" in out) { setWork(null); return out.v }
      if (out === "skip") { setWork(null); return fallback }
      if (out === "retry") { since = Date.now(); continue }
      setWork({ what, since, failed: true })
      if (await new Promise<"retry" | "skip">(res => { choice.current = res }) === "skip") { setWork(null); return fallback }
      since = Date.now()
    }
  }
  const mine = (text: string) => push({ who: "me", text })
  const skipAll = async () => { await markDone(); replace("/") }

  // the picks (found or suggested) go to Chief, one at a time; none picked: Finish setup lands on Home
  const choose = async (list: Finding[], about: string, found: boolean) => {
    const picked = await show<number[]>(done => <FoundCard findings={list} found={found} onDone={done} />)
    await markDone()
    if (!picked.length) { await say("You're all set.", "happy"); await sleep(600); return replace("/") }
    const line = about ? `\n\nAbout my business: ${about}` : ""
    const ask = picked.length === 1 ? `Set this up for me: ${list[picked[0]].setup}${line}`
      : `Set these up for me, one at a time:\n${picked.map((i, n) => `${n + 1}. ${list[i].setup}`).join("\n")}${line}`
    await say(picked.length === 1 ? "On it." : "On it, one at a time.", "happy")
    await sleep(500)
    startChief({ message: ask }, "replace") // a URL never sends (21 Nov): the hand-over waits in this tab
  }
  // The quick look: the card shows each source and Captain's working line; `since` is kept so a reload carries on the same look.
  const lookStep = async (ws: string | undefined, apps: string[], since?: number) => {
    setMood("busy")
    const look = await show<Look>(done => <LookCard since={since ?? Date.now()} resume={!!since} onDone={done} onStage={v => writeStage(ws, v)} />)
    // P42: the jobs they named come first, in their words, then what the look found; "Nothing stood out" only when they named none and it found nothing
    const f = offers<Finding>(look.named, look.found?.findings ?? []), about = look.found?.about ?? ""
    if (!f.length && look.looking) {
      await say("Reading is taking longer than I thought. These usually help. Pick any.", "happy")
      return choose(suggestions(apps), about, false)
    }
    if (!f.length) {
      await say(`${about ? about + "\n\n" : ""}Nothing stood out yet. These usually help. Pick any.`, "happy")
      return choose(suggestions(apps), about, false)
    }
    await say(`${about ? about + "\n\n" : ""}Here's what I can take off your plate.`, "happy")
    return choose(f, about, true)
  }
  const resumeLook = async (ws: string | undefined, since: number) => {
    const conns = await api<Conn[]>("connections").catch(() => [] as Conn[])
    await say("Welcome back. I'm still looking around.")
    return lookStep(ws, [...new Set(conns.filter(c => c.status === "ok").map(c => c.app))], since)
  }
  const proceed = async (ws: string | undefined, o: { heard: string; kept: boolean; why: string | null }) => {
    const { heard, kept, why } = o
    const named = (await api<Look>("onboarding/welcome/look").catch(() => null))?.named ?? null // what they said, kept by the server with their answer
    await say(`${heard ? heard + "\n\n" : ""}Connect the apps you work in. I'll only read, nothing is sent.`)
    const conns = await show<Conn[]>(done => <AppCard named={named?.apps ?? []} onDone={done} />)
    const works = conns.filter(c => c.status === "ok"), has = (slug: string) => works.some(c => c.slug === slug)
    let lead = works.length ? `Connected ${[...new Set(works.map(c => c.app))].join(" and ")}.\n\n` : ""
    if (has("slack")) {
      await say(`${lead}Which Slack channels matter most? I'll read only these.`)
      lead = ""
      await show<void>(done => <SlackCard onDone={done} />)
    }
    await say(`${lead}Where should I reach you when something needs you?`)
    const ch = await show<{ channel: string; hello: boolean }>(done => <ChannelCard gmail={has("gmail")} slack={has("slack")} onDone={done} />)
    const reach = ch.channel === "50agents" ? "Got it, here in 50agents."
      : `${ch.hello ? "Sent you a hello by email. " : ""}Messages on ${ch.channel === "email" ? "email" : "Slack"} start soon. Until then, it's all here.`
    const apps = [...new Set(works.map(c => c.app))]
    if (why) {
      const mine = offers<Finding>(named, [])
      await say(`${reach}\n\nI'll look around once you have credits. ${mine.length ? "Here is what you told me." : "Meanwhile, pick anything here."}`)
      return mine.length ? choose(mine, "", true) : choose(suggestions(apps), "", false)
    }
    if (!works.length && !kept) {
      await say(`${reach}\n\nHere are a few things I can do for you. Pick any.`, "happy")
      return choose(suggestions(apps), "", false)
    }
    await say(`${reach}\n\nGive me a few seconds to look around.`)
    return lookStep(ws, apps)
  }

  useEffect(() => {
    if (started.current) return
    started.current = true
    ;(async () => {
      setWork({ what: "Getting ready", since: Date.now() }) // the first line is on screen from the first paint, also after a reload
      // A new workspace's free credits are granted when Settings' usage is read; the welcome's AI needs them in its
      // first minute (13 Nov: every AI call here was refused as "Out of credits" on a fresh workspace). Settings' to fold in.
      const ws = queryClient.getQueryData<{ workspace?: string }>(["onboarding"])?.workspace ?? (await api<{ workspace?: string }>("onboarding").catch(() => null))?.workspace
      const resume = readStage(ws)
      if (resume?.stage === "look") { setWork(null); return resumeLook(ws, resume.since) }
      // at 0 credits nothing is read and no AI answers: Captain says why at once, and the rest still works
      const why = await guarded("Getting ready", async () => {
        await Promise.all([sleep(400), api("settings/usage").catch(() => {})])
        return (await api<Look>("onboarding/welcome/look").catch(() => null))?.blocked ?? null
      }, null as string | null)
      if (resume?.stage === "tell") { await say("Welcome back."); return proceed(ws, { heard: "", kept: true, why }) }
      await say(`Hi, I'm ${CHIEF}. Let's get you set up. It takes a minute.${why ? `\n\n${why} Until then I can't read your apps or answer, but you can still set things up.` : ""}\n\nWhat does your business do? Type, talk or drop a file.`, why ? "" : "happy")
      let skipId = 0
      const told = await new Promise<{ text: string; files: string[]; shown: string } | null>(res => {
        setBox({ placeholder: "What you do and what eats your week…", resolve: v => { setBox(null); res(v) } })
        skipId = push({ who: "node", node: <Button variant="outline" size="sm" className="ml-10 rounded-full md:ml-0" onClick={() => { setBox(null); res(null) }}>Skip this</Button> })
      })
      setItems(xs => xs.filter(x => x.id !== skipId))
      let heard = "", kept = false
      if (told) {
        mine(told.shown)
        writeStage(ws, { stage: "tell", since: Date.now() })
        // Captain's working line shows while it reads the answer; failed or slow, the person can try again or skip (a skip keeps the answer)
        const r = await guarded("Reading what you said", () => api<{ keep: boolean; reply: string }>("onboarding/welcome/tell", { body: { text: told.text, files: told.files } }), { keep: true, reply: "" })
        writeStage(ws, null)
        heard = r.reply; kept = r.keep
      }

      return proceed(ws, { heard, kept, why })
    })()
  }, [])

  return (
    <div className="flex h-dvh min-h-0 flex-col bg-background md:bg-sidebar">
      <header className="flex shrink-0 items-center gap-3 px-4 py-3 md:px-6">
        <Wordmark size={22} />
        <Button variant="ghost" size="sm" className="ml-auto text-muted-foreground" onClick={skipAll}>Skip for now</Button>
      </header>
      {/* the welcome sits in a container on desktop, full screen on a phone */}
      <div ref={scroller} onScroll={onScroll} className="mx-auto min-h-0 w-full max-w-3xl flex-1 overflow-y-auto overscroll-contain bg-background md:mb-6 md:rounded-3xl md:border">
        <main className="mx-auto flex min-h-full w-full max-w-2xl flex-col gap-6 px-4 pt-8">
          {items.map(it => it.who === "me"
            ? <p key={it.id} className="ml-auto max-w-[85%] rounded-2xl bg-muted px-3.5 py-2 text-[15px] whitespace-pre-wrap animate-in fade-in slide-in-from-bottom-1">{it.text}</p>
            : it.who === "chief"
              ? <div key={it.id} className="relative flex gap-3 animate-in fade-in slide-in-from-bottom-1 md:block"><div className="shrink-0 pt-0.5 md:absolute md:top-0 md:-left-10"><Face m={LEAD} size={28} mood={it.mood ?? "busy"} /></div><div className="min-w-0 flex-1 pt-0.5">{it.node}</div></div>
              : <div key={it.id} className={cn("animate-in fade-in slide-in-from-bottom-2 duration-300", it.done && "pointer-events-none opacity-60")}>{it.node}</div>)}
          {work && <WorkLine work={work} onChoice={c => choice.current?.(c)} />}
          <div ref={end} className={cn(!box && "h-8 shrink-0")} />
          {/* the box lives in the chat column itself, so its edges are the messages' edges ("still off by a little") */}
          {box && <div className="sticky bottom-0 -mx-4 mt-auto bg-gradient-to-t from-background from-80% to-transparent px-4 pt-4 pb-[max(24px,env(safe-area-inset-bottom))] animate-in fade-in slide-in-from-bottom-2 duration-300">
            <Box placeholder={box.placeholder} onSend={v => { pinned.current = true; box.resolve(v) }} />
          </div>}
        </main>
      </div>
    </div>
  )
}

/** What the person tells Chief: Chief's own chat box (words, files, the voice recorder with live words, D200). */
function Box({ placeholder, onSend }: { placeholder: string; onSend: (v: { text: string; files: string[]; shown: string }) => void }) {
  const [text, setText] = useState(""), [busy, setBusy] = useState(false)
  const files = useAttachments()
  const send = (said: string) => {
    const m = messageFor(said, files.items)
    onSend({ text: m.message, files: m.files, shown: [said.trim(), ...files.items.map(f => f.name)].filter(Boolean).join("\n") })
  }
  const voice = async (file: File, words: string) => {
    setBusy(true)
    try { const u = await uploadFile(file); const m = messageFor(words, [], u.id); onSend({ text: m.message, files: m.files, shown: words || "A voice note" }) }
    catch (e) { toast.error((e as Error).message) } finally { setBusy(false) }
  }
  return <Composer value={text} onChange={setText} onSend={send} onVoice={voice} busy={busy} files={files} placeholder={placeholder} />
}

const Card = ({ children, className }: { children: ReactNode; className?: string }) => <div className={cn("ml-0 flex flex-col gap-3 rounded-2xl border bg-background p-3.5 sm:ml-10 md:ml-0", className)}>{children}</div>
const Logo = ({ url, name }: { url?: string | null; name: string }) => url ? <img src={url} alt="" className="size-7 shrink-0 rounded-md object-contain" /> : <span className="grid size-7 shrink-0 place-items-center rounded-md bg-muted text-xs font-bold">{name[0]}</span>

function AppCard({ named, onDone }: { named: string[]; onDone: (c: Conn[]) => void }) {
  type Hit = { serviceId: string; name: string; iconUrl: string | null }
  const [q, setQ] = useState(""), [popular, setPopular] = useState<Hit[]>([]), [mentioned, setMentioned] = useState<Hit[]>([]), [hits, setHits] = useState<Hit[] | null>(null), [conns, setConns] = useState<Conn[]>([]), [wait, setWait] = useState(""), [err, setErr] = useState("")
  const load = () => api<Conn[]>("connections").then(setConns).catch(() => {})
  useEffect(() => {
    load()
    Promise.all(POPULAR.map(n => api<Hit[]>(`connections/search?q=${encodeURIComponent(n)}`).then(r => r.find(x => x.name.toLowerCase() === n.toLowerCase()) ?? r[0]).catch(() => null)))
      .then(r => setPopular(r.filter((x): x is Hit => !!x)))
    // the apps they named, matched to the catalog (P42: "Sheets, WhatsApp and Instagram were missing")
    Promise.all(named.map(n => api<Hit[]>(`connections/search?q=${encodeURIComponent(n)}`).then(r => pickApp(n, r)).catch(() => undefined)))
      .then(r => setMentioned(r.filter((x): x is Hit => !!x)))
  }, [])
  const order = connectOrder(mentioned, popular)
  useEffect(() => { [...order.named, ...order.popular].forEach(p => prepareConnect({ serviceId: p.serviceId }).catch(() => {})) }, [mentioned, popular])
  useEffect(() => {
    if (!q.trim()) { setHits(null); return }
    const t = setTimeout(() => api<Hit[]>(`connections/search?q=${encodeURIComponent(q.trim())}`).then(r => { setHits(r.slice(0, 9)); r.slice(0, 9).forEach(p => prepareConnect({ serviceId: p.serviceId }).catch(() => {})) }).catch(() => setHits([])), 250)
    return () => clearTimeout(t)
  }, [q])
  const on = (h: Hit) => conns.some(c => c.serviceId === h.serviceId && c.status === "ok")
  // Connections' connectApp stops by itself after 3 minutes and at once on Stop (the sign-in window is viaSocket's)
  const stop = useRef<AbortController | null>(null)
  const connect = async (h: Hit) => {
    if (on(h) || wait) return
    const ac = new AbortController(); stop.current = ac
    setWait(h.serviceId); setErr("")
    const r = await connectApp({ serviceId: h.serviceId }, { signal: ac.signal })
    if (stop.current !== ac) return
    stop.current = null; setWait("")
    if (r.connected) await load(); else if (r.error && !ac.signal.aborted) setErr(r.error)
  }
  const cancel = () => { stop.current?.abort(); stop.current = null; setWait("") }
  const count = conns.filter(c => c.status === "ok").length
  const tile = (h: Hit) => (
    <button key={h.serviceId} onClick={() => connect(h)} disabled={!h.iconUrl && !popular.length && !mentioned.length}
      className={cn("flex items-center gap-2.5 rounded-xl border p-2.5 text-left text-sm font-medium transition hover:border-foreground/30 active:scale-[.98]", on(h) && "border-foreground")}>
      <Logo url={h.iconUrl} name={h.name} /><span className="min-w-0 flex-1 truncate">{h.name}</span>
      {wait === h.serviceId ? <span className="size-3.5 animate-spin rounded-full border-2 border-muted border-t-foreground" /> : on(h) && <Check className="size-4 text-success" />}
    </button>)
  const grid = (list: Hit[]) => <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{list.map(tile)}</div>
  return (
    <Card>
      <label className="flex items-center gap-2 rounded-xl border px-3 py-2 text-muted-foreground"><Search className="size-4" /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Search 2,700+ apps" className="min-w-0 flex-1 bg-transparent text-foreground outline-none" /></label>
      {hits ? <>
        <p className="text-xs text-muted-foreground">{hits.length ? "From 2,700+ apps" : "No app by that name"}</p>{grid(hits)}
      </> : <>
        {order.named.length > 0 && <><p className="text-xs text-muted-foreground">Apps you mentioned</p>{grid(order.named)}</>}
        <p className="text-xs text-muted-foreground">Popular picks</p>
        {grid(order.popular.length || order.named.length ? order.popular : POPULAR.map(name => ({ serviceId: name, name, iconUrl: null })))}
      </>}
      {wait && <p className="flex items-center gap-2 text-xs text-muted-foreground"><span className="size-3 animate-spin rounded-full border-2 border-muted border-t-foreground" />Finish signing in in the new window.<Button variant="outline" size="sm" className="ml-auto" onClick={cancel}>Stop</Button></p>}
      {err && <p className="text-xs text-destructive">{err}</p>}
      <div className="flex items-center gap-2"><span className="flex-1 text-xs text-muted-foreground">{count ? `${count} connected` : "Pick as many as you like"}</span>
        <Button variant="ghost" size="sm" onClick={() => onDone(conns)}>Skip for now</Button><Button size="sm" disabled={!count} onClick={() => onDone(conns)}>Done</Button></div>
    </Card>
  )
}

function SlackCard({ onDone }: { onDone: () => void }) {
  type Ch = { id: string; name: string }
  const [chs, setChs] = useState<Ch[] | null>(null), [on, setOn] = useState<string[]>([]), [t0] = useState(Date.now)
  useEffect(() => { api<Ch[]>("onboarding/welcome/slack").then(r => { setChs(r); setOn(r.slice(0, 3).map(c => c.id)) }).catch(() => setChs([])) }, [])
  const toggle = (id: string) => setOn(xs => xs.includes(id) ? xs.filter(x => x !== id) : xs.length < 5 ? [...xs, id] : xs)
  const save = async () => { await api("onboarding/welcome/slack", { body: { channels: chs!.filter(c => on.includes(c.id)) } }).catch(() => {}); onDone() }
  return (
    <Card>
      {!chs ? <Working steps={["Finding your channels"]} since={t0} /> : !chs.length ? <p className="text-sm text-muted-foreground">I couldn't see any channels. You can pick them later.</p>
        : <div className="flex flex-wrap gap-2">{chs.map(c => <Button key={c.id} size="sm" variant={on.includes(c.id) ? "default" : "outline"} className="rounded-full" onClick={() => toggle(c.id)}>#{c.name}</Button>)}</div>}
      <div className="flex items-center gap-2"><span className="flex-1 text-xs text-muted-foreground">Biggest first. Up to 5.</span>
        <Button variant="ghost" size="sm" onClick={onDone}>Skip Slack for now</Button><Button size="sm" disabled={!on.length} onClick={save}>Read {on.length || ""}</Button></div>
    </Card>
  )
}

function ChannelCard({ gmail, slack, onDone }: { gmail: boolean; slack: boolean; onDone: (v: { channel: string; hello: boolean }) => void }) {
  const [wait, setWait] = useState("")
  const opts: { key: string; name: string; sub: string; mark: ReactNode; needs?: string }[] = [
    { key: "50agents", name: "50agents", sub: "Here, on Home and in Needs you", mark: <span className="grid size-7 place-items-center rounded-md bg-foreground text-[11px] font-bold text-background">50</span> },
    { key: "email", name: "Email", sub: gmail ? "To your Gmail" : "Connect Gmail first", mark: <Logo name="@" />, needs: gmail ? undefined : "gmail" },
    { key: "slack", name: "Slack", sub: slack ? "A message to you" : "Connect Slack first", mark: <Logo name="#" />, needs: slack ? undefined : "slack" },
  ]
  const pick = async (o: typeof opts[number]) => {
    if (wait) return
    setWait(o.key)
    if (o.needs) { const r = await connectApp({ slug: o.needs }); if (!r.connected) { setWait(""); return } }
    const r = await api<{ hello?: boolean }>("onboarding/welcome/channel", { body: { channel: o.key } }).catch(() => ({ hello: false }))
    onDone({ channel: o.key, hello: !!r.hello })
  }
  useEffect(() => { prepareConnect({ slug: "gmail" }).catch(() => {}); prepareConnect({ slug: "slack" }).catch(() => {}) }, [])
  return (
    <Card>
      <div className="grid gap-2 sm:grid-cols-3">
        {opts.map(o => <button key={o.key} onClick={() => pick(o)} className={cn("flex items-center gap-2.5 rounded-xl border p-2.5 text-left transition hover:border-foreground/30", o.key === "50agents" && "border-foreground/40")}>
          {o.mark}<span className="min-w-0 flex-1"><span className="block text-sm font-medium">{o.name}</span><span className="block truncate text-xs text-muted-foreground">{o.sub}</span></span>
          {wait === o.key && <span className="size-3.5 animate-spin rounded-full border-2 border-muted border-t-foreground" />}
        </button>)}
      </div>
      <p className="text-xs text-muted-foreground">Everything is always in 50agents too. Change it later in Settings.</p>
    </Card>
  )
}

/** The quick look: real progress from the server; it stops waiting after 25 s and goes on with what it has. */
function LookCard({ since, resume, onDone, onStage }: { since: number; resume: boolean; onDone: (l: Look) => void; onStage: (v: Stage | null) => void }) {
  const [l, setL] = useState<Look | null>(null), [ended, setEnded] = useState(false)
  useEffect(() => {
    let alive = true
    const at = since
    onStage({ stage: "look", since })
    if (!resume) api<Look>("onboarding/welcome/look", { body: {} }).then(setL).catch(() => {})
    const t = setInterval(async () => {
      const r = await api<Look>("onboarding/welcome/look").catch(() => null)
      if (!alive || !r) return
      setL(r)
      if (r.found || Date.now() - at > 25_000) { clearInterval(t); alive = false; onStage(null); setEnded(true); await sleep(400); onDone(r) }
    }, 900)
    return () => { alive = false; clearInterval(t) }
  }, [])
  if (ended && !l?.sources.length) return null // a finished look with nothing to show takes no space
  return (
    <Card className="gap-2">
      {(l?.sources ?? []).map(s => <div key={s.key} className="flex items-center gap-2.5 text-sm animate-in fade-in">
        {s.state === "reading" ? <span className="size-3.5 animate-spin rounded-full border-2 border-muted border-t-foreground" /> : s.state === "done" ? <Check className="size-4 text-success" /> : <span className="size-3.5 rounded-full border-2 border-muted" />}
        <span className={cn("flex-1", s.state !== "reading" && s.state !== "done" && "text-muted-foreground")}>{s.label}{s.state === "failed" ? ": couldn't read it this time" : ""}</span>
      </div>)}
      {!ended && !l?.found && <Working steps={[l?.sources.length ? "Thinking about what I saw" : "Looking around"]} since={since} />}
    </Card>
  )
}

function FoundCard({ findings, found, onDone }: { findings: Finding[]; found: boolean; onDone: (picked: number[]) => void }) {
  const [on, setOn] = useState<number[]>(found ? [0] : [])
  return (
    <div className="ml-0 flex flex-col gap-2 sm:ml-10 md:ml-0">
      {findings.map((f, i) => (
        <button key={i} onClick={() => setOn(xs => xs.includes(i) ? xs.filter(x => x !== i) : [...xs, i])} style={{ animationDelay: `${i * 120}ms` }}
          className={cn("flex items-start gap-3 rounded-2xl border p-3.5 text-left transition animate-in fade-in zoom-in-95 fill-mode-both", on.includes(i) && "border-foreground bg-sidebar")}>
          <Face m={FACE[f.kind]} size={34} mood={on.includes(i) ? "happy" : ""} />
          <span className="min-w-0 flex-1"><span className="block text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{KIND[f.kind]}</span>
            <span className="block font-medium">{f.title}</span><span className="block text-sm text-muted-foreground">{f.does}</span>
            <span className="mt-1 block border-l-2 pl-2 text-xs text-muted-foreground">{f.evidence}</span></span>
          {on.includes(i) && <Check className="size-4 shrink-0" />}
        </button>
      ))}
      <div className="flex items-center gap-2"><span className="flex-1 text-xs text-muted-foreground">{found ? "From what I read. Tap to pick." : "Tap to pick. I fit each one to your business first."}</span>
        {on.length ? <><Button variant="ghost" size="sm" onClick={() => onDone([])}>Finish setup</Button><Button size="sm" onClick={() => onDone(on)}>Set up {on.length}</Button></>
          : <Button size="sm" onClick={() => onDone([])}>Finish setup</Button>}</div>
    </div>
  )
}

/** D240: with the server setting WELCOME off (the default) this screen sends everyone to Home; the chat below is unchanged. */
function Welcome() {
  const on = useApi<{ on: boolean }>("onboarding/first").data?.on
  useEffect(() => { if (on === false) replace("/") }, [on])
  return on ? <WelcomeChat /> : null
}
export default Welcome
