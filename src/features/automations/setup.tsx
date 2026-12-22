// The set-up cards on the plan ("it shows the users the ui for setup and config wherever it requires the
// user input"; "not just dropdowns ... multichoice selector ... an audience selector shows multiple things"). One card per
// start or step that needs the person, filled from their real account: a list to pick from (searchable when long), a
// multi-choice for columns and labels, choice buttons for a yes or no or a mode, and text only where nothing can be
// listed. Suggestions come filled in; the person checks them and taps Done. Screens only: the shapes mirror server/setup.ts.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { Check, ChevronDown, ExternalLink, Loader2, Plus, Search, X } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { api, refresh, useApi } from "@/lib/api"
import { cn } from "@/lib/utils"
import { go } from "@/lib/router"
import { isConnected } from "@/widgets/kit/connect/view"
import { shows } from "./when"
import { fileLink } from "./links"
import { FormCard } from "./form"

type Answer = { value: unknown; label: string }
type Opt = { label: string; value: unknown; about?: string }
export type SetupField = { key: string; label: string; thing?: string; kind: "pick" | "multi" | "choice" | "text" | "number"; required: boolean; fromAccount: boolean; options?: Opt[]; makes?: boolean; needs: string[]; suggest?: Answer; help?: string; placeholder?: string; searchable?: boolean; when?: string }
export type SetupCard = { step: string; app: string; appName: string; icon?: string; key: string; kind: "event" | "action" | "form"; form?: { address: string }; say: string; account: string | null; fields: SetupField[]; why?: string; accounts?: Account[]; scoped?: boolean; /** fixed by an earlier part of the system, off the card, needed by a field on it (P142) */ given?: Record<string, unknown> }
type Account = { id: number; name: string; used: boolean }
/** The plan these cards belong to, for its account pick and its lists (connections test, 23 Nov); none for a change's cards. */
const Owner = createContext<string | undefined>(undefined)
export type Setup = { cards: SetupCard[]; answers: Record<string, Record<string, Answer>> | null; /** picks kept on the plan before Continue (an AI agent plan, A6): the cards open with them filled in */ suggested?: Record<string, Record<string, Answer>> | null }

const empty = (v: unknown) => v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length)
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b) || String(a) === String(b)
/** "+ Make a new one": its answer's value is { new: name } (server/setup.ts isNew). */
const isNew = (v: unknown): v is { new: string } => !!v && typeof v === "object" && !Array.isArray(v) && typeof (v as { new?: unknown }).new === "string"
const waitsOnNew = (f: SetupField, a: Record<string, Answer> | undefined) => f.needs.some(k => isNew(a?.[k]?.value))
const valuesOf = (a: Record<string, Answer> | undefined) => Object.fromEntries(Object.entries(a ?? {}).map(([k, v]) => [k, v.value]))
/** The fields of a card that show with what is chosen so far (viaSocket's own conditions). */
const shown = (c: SetupCard, a: Record<string, Answer> | undefined) => c.fields.filter(f => shows(f.when, valuesOf(a)))

type Answers = Record<string, Record<string, Answer>>
const sharedAnswers = new Map<string, Answers>(), listeners = new Map<string, Set<() => void>>()
/** Answers kept outside any one card copy, by plan and cards: every copy reads and writes the same ones. */
function useShared(key: string, init: () => Answers): [Answers, (fn: (a: Answers) => Answers) => void] {
  if (!sharedAnswers.has(key)) sharedAnswers.set(key, init())
  const subscribe = useCallback((cb: () => void) => { const l = listeners.get(key) ?? new Set(); l.add(cb); listeners.set(key, l); return () => { l.delete(cb) } }, [key])
  const value = useSyncExternalStore(subscribe, () => sharedAnswers.get(key)!)
  const set = useCallback((fn: (a: Answers) => Answers) => { sharedAnswers.set(key, fn(sharedAnswers.get(key) ?? {})); listeners.get(key)?.forEach(cb => cb()) }, [key])
  return [value, set]
}

/** One plan's cards share their answers by this key (the chat's copy, the side panel's, and the count above them). */
const sharedKey = (owner: string, setup: Setup) => `${owner}|${setup.cards.map(c => `${c.step}:${c.key}`).join(",")}`
/** What the cards start with: the suggestions. */
const firstAnswers = (setup: Setup): Answers => Object.fromEntries(setup.cards.map((c, i) => [String(i), { ...Object.fromEntries(c.fields.filter(f => f.suggest).map(f => [f.key, f.suggest!])), ...Object.fromEntries(Object.entries(setup.suggested?.[String(i)] ?? {}).filter(([k]) => c.fields.some(f => f.key === k))) }]))
/** How many cards still have a required pick empty, from the same answers the cards hold, so it moves as each one is set
 *  (P151: the panel read "3 picks wait on you" after two were set, until Continue). A card for an app not connected yet
 *  counts too. 0 with no cards. */
export function usePicksLeft(draft: string, setup: Setup | null): number {
  const [kept] = useShared(setup ? sharedKey(draft, setup) : `${draft}|none`, () => (setup ? firstAnswers(setup) : {}))
  if (!setup) return 0
  return setup.cards.filter((c, i) => {
    const a = kept[String(i)]
    return (!c.account && c.kind !== "form") || shown(c, a).some(f => f.required && !waitsOnNew(f, a) && empty(a?.[f.key]?.value))
  }).length
}
/** The panel's line for what waits: how many picks are left, or that they are all set. */
export const picksWords = (n: number) => n === 0 ? "All set: tap Continue in the chat" : n === 1 ? "One pick waits on you, in the chat" : `${n} picks wait on you, in the chat`

/** The cards while the plan waits on them; once answered, each one as a single line. */
/** `to`: where the answers go (a plan's set-up by default; a change in an automation's chat gives its own), `after`: what to read again once sent. */
/** `onPick(answers)`: called after each pick with the answers so far, in the shape Continue sends (only what shows). A plan
 *  that must keep picks before Continue (an AI agent's, P192) passes it; without it nothing changes. */
export function SetupCards({ draft, setup, to, after, onPick }: { draft: string; setup: Setup; to?: string; after?: string[]; onPick?: (answers: Record<string, Record<string, Answer>>) => void }) {
  // the picks come into view when they appear (the flow did not scroll to what needs you)
  const box = useRef<HTMLElement>(null)
  useEffect(() => { box.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }) }, [])
  // one set of answers per plan and its cards, shared by every copy on screen (the chat's and the side panel's) and kept
  // when the plan redraws (baseline 21 Nov: two copies disagreed, and choices reset on a redraw)
  const [kept, setAnswers] = useShared(sharedKey(to ?? draft, setup), () => firstAnswers(setup))
  // a "new" choice for something this app cannot make is no choice (the team's live retry, 22 Nov: asked again, the card still
  // held "New: yeppa" for a folder, so Continue sent it back and the build went round)
  const answers = useMemo(() => Object.fromEntries(Object.entries(kept).map(([i, card]) => [i, Object.fromEntries(Object.entries(card ?? {}).filter(([k, v]) => {
    const f = setup.cards[Number(i)]?.fields.find(x => x.key === k)
    return !(isNew(v?.value) && f?.makes === false)
  }))])) as typeof kept, [kept, setup])
  // asked again: the card that says why opens first
  const [open, setOpen] = useState(() => Math.max(0, setup.cards.findIndex(c => c.why)))
  const [sending, setSending] = useState(false)
  const conns = useApi<{ app: string; status: string; access?: unknown }[]>("connections", { every: setup.cards.some(c => !c.account) ? 5000 : undefined })
  // connected for the whole workspace (an account shared since counts; one kept for some agents does not)
  const shared = (c: SetupCard) => (conns.data as { app: string; status: string; access?: unknown }[] | undefined)?.some(x => x.status === "ok" && x.app.toLowerCase().replace(/\s+/g, "") === c.appName.toLowerCase().replace(/\s+/g, "") && x.access == null)
  const ready = (c: SetupCard) => c.kind === "form" || !!c.account || (c.scoped ? !!shared(c) : isConnected(conns.data, c.appName))
  useEffect(() => { for (const c of setup.cards) if (!c.account && c.kind !== "form") dispatchEvent(new CustomEvent("50agents:prepare-connect", { detail: c.appName })) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const left = (i: number) => (ready(setup.cards[i]) ? 0 : 1) + shown(setup.cards[i], answers[String(i)]).filter(f => f.required && !waitsOnNew(f, answers[String(i)]) && empty(answers[String(i)]?.[f.key]?.value)).length
  const total = setup.cards.reduce((n, _, i) => n + left(i), 0)
  const shownOnly = (all: Answers) => Object.fromEntries(setup.cards.map((c, i) => { const a = all[String(i)] ?? {}; return [String(i), Object.fromEntries(shown(c, a).filter(f => a[f.key]).map(f => [f.key, a[f.key]]))] }))
  const picked = useRef(false)
  const set = (i: number, key: string, a: Answer | null, f: SetupCard["fields"]) => { picked.current = true; setAnswers(all => {
    const card = { ...(all[String(i)] ?? {}) }
    if (a) card[key] = a; else delete card[key]
    // a field that waits on this one is cleared when it changes (a new sheet has other tabs)
    const clear = (k: string) => f.filter(x => x.needs.includes(k)).forEach(x => { if (card[x.key]) { delete card[x.key]; clear(x.key) } })
    clear(key)
    return { ...all, [String(i)]: card }
  }) }
  // onPick reads the answers as rendered (a state updater may run later), once picks settle for 400 ms, so quick picks post once
  useEffect(() => {
    if (!onPick || !picked.current) return
    const t = setTimeout(() => onPick(shownOnly(answers)), 400)
    return () => clearTimeout(t)
  }, [answers]) // eslint-disable-line react-hooks/exhaustive-deps
  const send = async () => {
    setSending(true)
    // only what shows is sent: a suggestion for a field its conditions hide is not an answer
    const sent = shownOnly(answers)
    try { await api(to ?? `automations/drafts/${draft}/setup`, { body: { answers: sent } }); for (const k of after ?? [`agents/drafts/${draft}`, `automations/drafts/${draft}/track`]) refresh(k) }
    catch (err) { toast.error((err as Error).message) } finally { setSending(false) }
  }
  // which account of an app it reads with, when there are two or more (connections test, 23 Nov: the chat showed the new
  // Gmail while the oldest was used). Picking pins it for this plan; that app's account picks are cleared, since another
  // account has other sheets and channels, and its lists load again.
  const [accts, setAccts] = useState<Record<string, Account[]>>({})
  // read again while the cards are up: an account connected meanwhile shows here and is the one used (it is the newest)
  const appsKey = [...new Set(setup.cards.filter(c => c.kind !== "form").map(c => c.app))].join(",")
  const live = useApi<{ apps: Record<string, Account[]> }>(`automations/drafts/${draft}/accounts?apps=${appsKey}`, { enabled: !to, every: to ? undefined : 8000 })
  const accountsOf = (c: SetupCard) => { const l = live.data?.apps[c.app] ?? accts[c.app] ?? c.accounts; return l && l.length > 1 ? l : undefined }
  const pickAccount = async (c: SetupCard, link: number) => {
    try {
      const r = await api<{ accounts: Account[] }>(`automations/drafts/${draft}/account`, { body: { app: c.app, link } })
      setAccts(all => ({ ...all, [c.app]: r.accounts })); void live.refetch()
      setAnswers(all => Object.fromEntries(Object.entries(all).map(([i, card]) => [i, setup.cards[Number(i)]?.app === c.app ? Object.fromEntries(Object.entries(card ?? {}).filter(([k]) => !setup.cards[Number(i)].fields.find(f => f.key === k)?.fromAccount)) : card])))
    } catch (err) { toast.error((err as Error).message) }
  }
  const many = setup.cards.length > 1
  return (
    <Owner.Provider value={draft}>{/* a plan's draft, or for a change the automation itself: lists from its own account */}
    <section ref={box} className="flex flex-col gap-3 scroll-mb-24" aria-label="Set up">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium">{total === 0 ? "All set. Check it and continue." : `${total} ${total === 1 ? "thing" : "things"} to set up${many ? ` across ${setup.cards.length} steps` : ""}`}</p>
        {many && <span className="text-xs text-muted-foreground tabular-nums">Step {Math.min(open, setup.cards.length - 1) + 1} of {setup.cards.length}</span>}
      </div>
      {setup.cards.map((c, i) => (
        <CardBox key={i} c={{ ...c, ...(accountsOf(c) ? { accounts: accountsOf(c), account: accountsOf(c)!.find(a => a.used)?.name ?? c.account } : {}) }} onAccount={to ? undefined : link => pickAccount(c, link)} n={i} open={open === i} onOpen={() => setOpen(i)} left={left(i)} ready={ready(c)}
          answers={answers[String(i)] ?? {}} onAnswer={(k, a) => set(i, k, a, c.fields)}
          onNext={i < setup.cards.length - 1 ? () => setOpen(i + 1) : undefined} />
      ))}
      <Button className="self-end" disabled={total > 0 || sending} onClick={send}>{sending ? <Loader2 className="animate-spin" /> : <Check />}Continue</Button>
    </section>
    </Owner.Provider>
  )
}

/** One step's card: closed, a single line of its choices; open, its fields. */
function CardBox({ c, n, open, onOpen, left, ready, answers, onAnswer, onNext, onAccount }: { c: SetupCard; onAccount?: (link: number) => void; n: number; open: boolean; onOpen: () => void; left: number; ready: boolean; answers: Record<string, Answer>; onAnswer: (k: string, a: Answer | null) => void; onNext?: () => void }) {
  const line = shown(c, answers).map(f => answers[f.key]?.label).filter(Boolean).join(" · ")
  const draft = useContext(Owner) ?? ""
  return (
    <div className={cn("rounded-xl border bg-background", open && "ring-1 ring-ring/30")}>
      <button type="button" className="flex w-full items-center gap-3 p-3 text-left" onClick={onOpen} aria-expanded={open}>
        <AppIcon c={c} />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">{c.say}</span>
          <span className="block truncate text-xs text-muted-foreground">{!open && line ? line : c.kind === "form" ? "From your form" : `${c.appName}${c.account ? ` · ${c.account}` : ""}`}</span>
        </span>
        {left === 0 ? <span className="flex items-center gap-1 text-xs text-success"><Check className="size-3.5" />Set</span> : <span className="text-xs text-muted-foreground tabular-nums">{left} left</span>}
        <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="flex flex-col gap-4 border-t p-3">
          {c.why && <p className="rounded-lg bg-warning/10 p-3 text-sm">{c.why}</p>}
          {ready && onAccount && (c.accounts?.length ?? 0) > 1 && (
            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-medium">Which {c.appName} account?</span>
              <div className="flex flex-wrap gap-2">
                {c.accounts!.map(a => (
                  <Button key={a.id} type="button" size="sm" variant="outline" aria-pressed={a.used} onClick={() => !a.used && onAccount(a.id)}
                    className={cn("max-w-full", a.used && "border-primary bg-primary/5")}>{a.used && <Check />}<span className="truncate">{a.name}</span></Button>
                ))}
              </div>
            </div>
          )}
          {c.kind === "form" && <FormCard draft={draft} say={c.say} answer={answers.entry} onAnswer={a => onAnswer("entry", a)} />}
          {c.kind === "form" ? null : !ready
            ? c.scoped
              ? <div className="flex items-center justify-between gap-3 rounded-lg bg-muted/50 p-3 text-sm"><span>{c.appName} is connected only for some AI agents. Share an account with the whole workspace, or connect another, to set this up.</span><Button size="sm" variant="outline" onClick={() => go("/connections")}>Open Connections</Button></div>
              : <div className="flex items-center justify-between gap-3 rounded-lg bg-muted/50 p-3 text-sm"><span>Connect {c.appName} to set this up.</span><Button size="sm" onClick={() => dispatchEvent(new CustomEvent("50agents:connect", { detail: c.appName }))}>Connect</Button></div>
            : shown(c, answers).map(f => <FieldBox key={f.key} c={c} f={f} answers={answers} onAnswer={a => onAnswer(f.key, a)} />)}
          {ready && c.kind !== "form" && !c.fields.length && <p className="text-sm text-muted-foreground">Nothing to choose here: it uses {c.account ?? c.appName}.</p>}
          {onNext && <Button size="sm" variant="outline" className="self-end" disabled={left > 0} onClick={onNext}>Next</Button>}
        </div>
      )}
      <span className="sr-only">Card {n + 1}</span>
    </div>
  )
}

function AppIcon({ c }: { c: SetupCard }) {
  return c.icon
    ? <span className="grid size-8 shrink-0 place-items-center rounded-lg border bg-background"><img src={c.icon} alt="" className="size-5 object-contain" /></span>
    : <span className="grid size-8 shrink-0 place-items-center rounded-lg border bg-muted text-xs font-semibold" aria-hidden="true">{c.appName.slice(0, 1).toUpperCase()}</span>
}

/** One field, drawn by its kind; its options from the account once the fields it waits on are chosen. */
function FieldBox({ c, f, answers, onAnswer }: { c: SetupCard; f: SetupField; answers: Record<string, Answer>; onAnswer: (a: Answer | null) => void }) {
  // made together with a new one the person asked for (its tab, its columns): nothing to choose here
  if (waitsOnNew(f, answers)) return (
    <div className="flex flex-col gap-1.5"><span className="text-sm font-medium">{f.label}</span><p className="text-xs text-muted-foreground">Made with the new {(() => { const x = c.fields.find(x => f.needs.includes(x.key) && isNew(answers[x.key]?.value)); return x ? x.thing ?? x.label.toLowerCase() : "one" })()}, to fit this automation.</p></div>
  )
  // what an earlier part of the system fixed counts as chosen (P142): never "Choose spreadsheet first" for a sheet already settled
  const waiting = (f.needs ?? []).filter(k => !(c.given && k in c.given) && empty(answers[k]?.value))
  const chosen = useMemo(() => ({ ...(c.given ?? {}), ...Object.fromEntries(Object.entries(answers).filter(([k]) => k !== f.key).map(([k, v]) => [k, v.value])) }), [answers, f.key, c.given])
  const [search, setSearch] = useState("")
  const live = useOptions(c, f, chosen, waiting.length === 0, search)
  const opts = f.fromAccount ? live.options : (f.options ?? [])
  const now = answers[f.key]
  // the only choice there is (one tab in the sheet) is taken; with more, the person picks
  useEffect(() => { if (f.kind === "pick" && f.fromAccount && f.required && !now && !live.loading && !live.error && live.options.length === 1) onAnswer({ value: live.options[0].value, label: live.options[0].label }) }, [live.options, live.loading]) // eslint-disable-line react-hooks/exhaustive-deps
  const label = <label className="text-sm font-medium">{f.label}{!f.required && <span className="font-normal text-muted-foreground"> (optional)</span>}</label>
  const waitWords = waiting.length ? `First answer: ${waiting.map(k => c.fields.find(x => x.key === k)?.label ?? k).join(" and ")}` : null
  if (f.kind === "choice") return (
    <div className="flex flex-col gap-1.5">{label}
      <div className="flex flex-wrap gap-2">{opts.map(o => <Button key={String(o.value)} type="button" size="sm" variant="outline" aria-pressed={!!now && same(now.value, o.value)}
        // a pick is a choice, not the screen's main action: selected reads as a tick on a tinted outline
        className={cn(now && same(now.value, o.value) && "border-foreground bg-muted font-medium")} onClick={() => onAnswer({ value: o.value, label: o.label })}>{now && same(now.value, o.value) && <Check />}{o.label}</Button>)}</div>
      {f.help && <p className="text-xs text-muted-foreground">{f.help}</p>}
    </div>
  )
  if (f.kind === "text" || f.kind === "number") return (
    <div className="flex flex-col gap-1.5">{label}
      <Input inputMode={f.kind === "number" ? "numeric" : undefined} defaultValue={typeof now?.value === "string" || typeof now?.value === "number" ? String(now.value) : ""} placeholder={f.placeholder}
        onChange={e => { const v = e.target.value.trim(); onAnswer(v ? { value: f.kind === "number" ? Number(v) : v, label: v } : null) }} />
      {f.help && <p className="text-xs text-muted-foreground">{f.help}</p>}
    </div>
  )
  if (f.kind === "multi") {
    const vals = Array.isArray(now?.value) ? (now!.value as unknown[]) : []
    const toggle = (o: Opt) => {
      const next = vals.some(v => same(v, o.value)) ? vals.filter(v => !same(v, o.value)) : [...vals, o.value]
      onAnswer(next.length ? { value: next, label: next.map(v => opts.find(x => same(x.value, v))?.label ?? String(v)).join(", ") } : null)
    }
    return (
      <div className="flex flex-col gap-1.5">{label}
        {waitWords ? <p className="text-xs text-muted-foreground">{waitWords}</p> : live.loading ? <Loading /> : live.error ? <p className="text-xs text-destructive">{live.error}</p> : (
          <div className="flex flex-col gap-1 rounded-lg border p-1.5">
            {opts.length > 1 && <button type="button" className="self-end px-1 text-xs text-muted-foreground hover:text-foreground" onClick={() => onAnswer(vals.length === opts.length ? null : { value: opts.map(o => o.value), label: opts.map(o => o.label).join(", ") })}>{vals.length === opts.length ? "Clear" : "Choose all"}</button>}
            <div className="flex max-h-56 flex-col overflow-y-auto">
              {opts.map(o => { const on = vals.some(v => same(v, o.value)); return (
                <button key={String(o.value)} type="button" role="checkbox" aria-checked={on} onClick={() => toggle(o)} className="flex items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted">
                  <span className={cn("grid size-4 shrink-0 place-items-center rounded border", on && "border-primary bg-primary text-primary-foreground")}>{on && <Check className="size-3" />}</span>
                  <span className="min-w-0 flex-1"><span className="block truncate">{o.label}</span>{o.about && <span className="block truncate text-xs text-muted-foreground">{o.about}</span>}</span>
                </button>) })}
              {!opts.length && <p className="px-2 py-1.5 text-xs text-muted-foreground">Nothing to choose from yet.</p>}
            </div>
          </div>
        )}
        {f.help && !waitWords && <p className="text-xs text-muted-foreground">{f.help}</p>}
      </div>
    )
  }
  // a file the person owns opens from its card (P165): the form, the sheet, the doc they picked
  const href = typeof now?.value === "string" ? fileLink(c.app, f.key, now.value) : null
  const open = href && <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground hover:underline"><ExternalLink className="size-3" aria-hidden="true" />Open<span className="sr-only"> {String(now?.label ?? f.label)} in a new tab</span></a>
  return (
    <div className="flex flex-col gap-1.5"><div className="flex items-baseline justify-between gap-2">{label}{open}</div>
      <Picker opts={opts} now={now} loading={live.loading} error={live.error} wait={waitWords} more={live.more} onSearch={f.searchable || opts.length > 8 ? setSearch : undefined} onPick={o => onAnswer(o ? { value: o.value, label: o.label } : null)} placeholder={f.placeholder ?? `Choose ${f.label.toLowerCase()}`}
        onNew={f.fromAccount && f.makes ? name => onAnswer({ value: { new: name }, label: `New: ${name}` }) : undefined} newWord={f.thing ?? f.label.toLowerCase()} />
      {c.kind === "event" && isNew(now?.value) && (() => {
        // a new one that starts the automation has nothing in it yet: only the person knows what each entry will hold
        // (round, 21 Nov: a new sheet for "when a row is added" had no column names and the builder went round 6 minutes)
        const made = now!.value as { new: string; holds?: string }
        return (
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">{c.app === "typeform" ? "What will its questions be?" : "What will each new entry in it have?"}</span>
            <Input defaultValue={made.holds ?? ""} placeholder={c.app === "typeform" ? "For example: Name, Email, Start date" : "For example: Name, Email, Company"}
              onChange={e => onAnswer({ value: { new: made.new, holds: e.target.value.trim() }, label: `New: ${made.new}` })} />
            {/* a form made through viaSocket has no questions: no action adds them yet (asked 1 Dec), so it says so, here and after it is built */}
            <p className="text-xs text-muted-foreground">{c.app === "typeform" ? "You add these in Typeform. Its link shows here once it is made." : "Its column names, separated by commas. It is made with these, then each new entry starts the automation."}</p>
          </div>
        )
      })()}
      {f.help && !waitWords && <p className="text-xs text-muted-foreground">{f.help}</p>}
    </div>
  )
}

/** A list to pick one from, with search when it is long (their spreadsheets, channels, audiences). */
function Picker({ opts, now, loading, error, wait, more, onSearch, onPick, placeholder, onNew, newWord }: { opts: Opt[]; now?: Answer; loading: boolean; error?: string; wait: string | null; more: boolean; onSearch?: (s: string) => void; onPick: (o: Opt | null) => void; placeholder: string; onNew?: (name: string) => void; newWord?: string }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState("")
  // "+ Make a new one" ("if they dont have a sheet or something ... they can ask the captain to create something")
  const [naming, setNaming] = useState(false)
  const [name, setName] = useState("")
  useEffect(() => { if (!onSearch) return; const t = setTimeout(() => onSearch(q.trim()), 350); return () => clearTimeout(t) }, [q]) // eslint-disable-line react-hooks/exhaustive-deps
  const shown = q && !onSearch ? opts.filter(o => o.label.toLowerCase().includes(q.toLowerCase())) : opts
  if (wait) return <p className="text-xs text-muted-foreground">{wait}</p>
  return (
    <div className="flex flex-col gap-1">
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} className="flex h-9 w-full items-center gap-2 rounded-md border bg-background px-3 text-left text-sm">
        <span className={cn("min-w-0 flex-1 truncate", !now && "text-muted-foreground")}>{now?.label ?? placeholder}</span>
        {now && <span role="button" tabIndex={0} aria-label="Clear" className="text-muted-foreground hover:text-foreground" onClick={e => { e.stopPropagation(); onPick(null) }}><X className="size-3.5" /></span>}
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
      </button>
      {open && (
        <div className="flex flex-col gap-1 rounded-lg border p-1.5">
          {(onSearch || opts.length > 8) && <div className="flex items-center gap-2 border-b px-2 pb-1.5"><Search className="size-3.5 text-muted-foreground" /><input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Search" className="h-7 w-full bg-transparent text-sm outline-none" /></div>}
          {loading ? <Loading /> : error ? <p className="px-2 py-1.5 text-xs text-destructive">{error}</p> : (
            <div className="flex max-h-60 flex-col overflow-y-auto">
              {shown.map(o => (
                <button key={String(o.value)} type="button" onClick={() => { onPick(o); setOpen(false) }} className={cn("flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted", now && same(now.value, o.value) && "bg-muted")}>
                  <span className="min-w-0 flex-1"><span className="block truncate">{o.label}</span>{o.about && <span className="block truncate text-xs text-muted-foreground">{o.about}</span>}</span>
                  {now && same(now.value, o.value) && <Check className="size-4 shrink-0" />}
                </button>
              ))}
              {!shown.length && <p className="px-2 py-1.5 text-xs text-muted-foreground">Nothing found.</p>}
              {more && !q && <p className="px-2 py-1.5 text-xs text-muted-foreground">More in your account: search to find one.</p>}
            </div>
          )}
          {onNew && (naming
            ? <form className="flex items-center gap-2 border-t px-1 pt-1.5" onSubmit={e => { e.preventDefault(); const n = name.trim(); if (n) { onNew(n); setNaming(false); setOpen(false) } }}>
                <Input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder={`Name the new ${newWord ?? "one"}`} className="h-8" />
                <Button type="submit" size="sm" disabled={!name.trim()}>Make it</Button>
              </form>
            : <button type="button" onClick={() => setNaming(true)} className="flex items-center gap-2 rounded-md border-t px-2 py-1.5 text-left text-sm text-muted-foreground hover:bg-muted hover:text-foreground"><Plus className="size-4" />Make a new {newWord ?? "one"}</button>)}
        </div>
      )}
    </div>
  )
}

/** One field of a read picked from the person's own account (Apps' "which sheet", 1d-2 item 6): the same list, search and wait as the set-up
 *  cards (`POST /api/automations/options`), for a screen that is not a set-up card. `chosen` holds what is picked so far, by field key. */
export function OptionPick({ app, action, field, chosen, now, onPick }: { app: string; action: string; field: { key: string; label: string; needs: string[]; searchable?: boolean }; chosen: Record<string, unknown>; now?: Answer; onPick: (a: Answer | null) => void }) {
  const [search, setSearch] = useState("")
  const f: SetupField = { key: field.key, label: field.label, kind: "pick", required: true, fromAccount: true, needs: field.needs, searchable: field.searchable }
  const live = useOptions({ app, key: action } as SetupCard, f, chosen, true, search)
  return <Picker opts={live.options} now={now} loading={live.loading} error={live.error} wait={null} more={live.more} onSearch={f.searchable || live.options.length > 8 ? setSearch : undefined} onPick={onPick} placeholder={`Choose ${field.label.toLowerCase()}`} />
}

const Loading = () => <p className="flex items-center gap-2 px-2 py-1.5 text-xs text-muted-foreground"><Loader2 className="size-3.5 animate-spin" />Reading your account</p>

/** A field's options from the person's account, read again when what it waits on changes. */
function useOptions(c: SetupCard, f: SetupField, chosen: Record<string, unknown>, enabled: boolean, search: string) {
  const [st, setSt] = useState<{ options: Opt[]; more: boolean; error?: string; loading: boolean }>({ options: [], more: false, loading: false })
  const deps = JSON.stringify(f.needs.map(k => chosen[k]))
  const owner = useContext(Owner), used = c.accounts?.find(a => a.used)?.id // another account: its own lists
  const seq = useRef(0)
  useEffect(() => {
    if (!f.fromAccount || !enabled) return
    const n = ++seq.current
    setSt(s => ({ ...s, loading: true, error: undefined }))
    api<{ options: Opt[]; more: boolean; error?: string }>("automations/options", { body: { app: c.app, key: c.key, field: f.key, chosen: Object.fromEntries(f.needs.map(k => [k, chosen[k]])), ...(search ? { search } : {}), ...(owner ? { owner } : {}) } })
      .then(r => { if (n === seq.current) setSt({ options: r.options, more: r.more, error: r.error, loading: false }) })
      .catch(err => { if (n === seq.current) setSt({ options: [], more: false, error: (err as Error).message, loading: false }) })
  }, [deps, enabled, search, f.fromAccount, used]) // eslint-disable-line react-hooks/exhaustive-deps
  return st
}

/** The answered set-up, once the build carries on: one line per step. */
export function SetupDone({ setup }: { setup: Setup }) {
  return (
    <ul className="flex flex-col gap-1.5">
      {setup.cards.map((c, i) => {
        const a = setup.answers?.[String(i)] ?? {}
        const line = c.fields.map(f => a[f.key]?.label).filter(Boolean).join(" · ")
        return <li key={i} className="flex items-center gap-2 text-sm"><Check className="size-4 shrink-0 text-success" /><span className="font-medium">{c.appName}</span><span className="min-w-0 truncate text-muted-foreground">{line || c.account}</span></li>
      })}
    </ul>
  )
}
