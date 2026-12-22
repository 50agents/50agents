// A build session (build mode, product/07): what Chief knows about the app being made, from where, and what is still open.
// Pure, tested in build.test.ts. Chief sends only changes (the person's words, answers, a fact taken back); code decides
// what is open from the recipe's slots, so Chief neither interrogates nor builds too early. Nothing undecided is shown:
// a part appears once the fact behind it is confirmed (by the person, by evidence from their tools, or "the usual").
import { RECIPES, recipeOf, type Recipe, type Slot } from "./recipes"

export type From = "you" | "evidence" | "usual"
export type Fact = { id: string; text: string; from: From; slot?: string; value?: string; source?: string
  /** answered to a question the card asked (a tap, or "use the usual"): only these use up the questions */
  asked?: boolean }
export type Session = {
  id: string
  chat: string | null
  recipe: string | null
  name: string
  ask: string
  /** The person's own message(s), word for word, read by our server from their chat (never the model's text). `ask` is Captain's paraphrase and can drop
   *  what they said (live 26 Nov: a reminder the day before went missing, so "What should the app send or make?" was asked); answers are grounded in both. */
  words?: string
  facts: Fact[]
  draft: string | null
  status: "understanding" | "planned" | "built" | "left"
  /** Said plainly when an ask could not be done (no silent fallback). */
  note: string | null
  /** Where its items come from, read once nothing is open: each named app (connected or not), a website form, anything
   *  else, with how it comes in. Apps not connected are connected before the blueprint. */
  sources?: Need[]
  /** Apps the person chose to leave unconnected for now. */
  skipped?: string[]
  /** They chose a new app over adding to one they have. */
  fresh?: boolean
  /** How many times the plan failed for this build. Only the first plan is automatic; after a failure the person's Try again plans again. */
  planFailed?: number
  /** Choices made for this ask by the one small model call (1c), per question key. Without one, a question keeps its recipe's or its plain choices. */
  options?: Record<string, { choices: string[]; usual: string }>
  /** The one choices call is done for this session: made it ("model"), failed or came back empty ("fallback"), or nothing needed it ("none"). */
  chose?: "model" | "fallback" | "none"
  /** The trace of this build, summed (1d-1, `apps_build_trace`): credits of its model turns and the seconds its turns, reads and checks took (they can overlap). */
  credits?: number
  seconds?: number
  /** Sources whose read needs a sheet, tab or channel picked first (1d-2 item 6): what to ask on the card, until it is read. */
  asks?: PickAsk[]
  /** Sources whose pick they chose to skip for now: the plan goes ahead and the card says it could not read. */
  pickSkipped?: string[]
  /** What the person picked for them, by the source's app slug (kept on the session; their own picks, shown only on the card and used for the read). */
  picks?: Record<string, Picks>
  /** The plain question the plan card carried after 3 failed fix rounds (1d-2a); their words are the answer (item 5) and take it off the card. */
  asked?: string
}
/** One thing to pick before a source can be read: a field of the read action that lists the person's own things (a sheet, a tab, a channel). */
export type PickField = { key: string; label: string; needs: string[]; searchable?: boolean }
export type PickAsk = { source: string; app: string; action: string; fields: PickField[]; /** the card's words for it: "Could not read X: ..." */ words: string }
export type Picks = { action: string; values: Record<string, { value: unknown; label: string }> }
export type Need = { name: string; kind: "app" | "form" | "other"; app?: { name: string; slug: string; signIn: boolean }; how: string }
export type Delta = {
  ask?: string
  recipe?: string
  name?: string
  /** slot key to the person's answer, in their words or one of the slot's choices */
  answers?: Record<string, string>
  /** a tap on the card: these answers are the person's own choice, no grounding needed, and use up a question */
  tapped?: boolean
  /** the person's latest message, word for word: Captain's answers and facts must be grounded in it or in the ask */
  said?: string
  /** the person's latest chat message, read by our server (trusted, unlike `said`): kept on the session as `words` */
  words?: string
  /** other things the person said that matter */
  facts?: string[]
  /** what Chief found in their tools, each with where it came from */
  evidence?: { slot?: string; text: string; source: string }[]
  /** fact ids taken back */
  retract?: string[]
  /** "use the usual": every open slot takes its usual answer */
  usual?: boolean
  /** a tap on a question's Skip: these questions take their usual answer, marked usual (needs `tapped`) */
  skip?: string[]
}

/** A fact id never used in this session: one past the highest number (a replaced or taken-back fact leaves a gap, and counting facts made two "f7"). */
const id = (s: Session) => `f${s.facts.reduce((m, f) => Math.max(m, Number(/^f(\d+)$/.exec(f.id)?.[1] ?? 0)), 0) + 1}`

/** A session's recipe (null: composed from parts, no slots). */
export const recipeIn = (s: Session): Recipe | undefined => recipeOf(s.recipe ?? undefined)

/** A vague ask with no recipe close: what it is for, first. An answer naming a recipe's kind picks that recipe. */
export const WHAT: Slot = { key: "what", q: "What do you want to keep track of?", choices: ["Leads and customers", "Customer requests", "Invoices to collect", "Stock and orders", "Members or bookings", "Hiring", "Something else"], usual: "Something else", shows: [] }
const WHAT_RECIPE: Record<string, string> = { "Leads and customers": "leads", "Customer requests": "requests", "Invoices to collect": "invoices" }

/** The app brief's six fields (slice 1c, D337), in the order they are asked. For is the person's ask (asked, as `what`, only
 *  when the ask is too short to say it); the other five are questions. Their choices here are the plain fallback: the one small
 *  model call makes better ones for this ask, a recipe's own slots keep theirs. A tap on Something else asks in words. */
export const SOMETHING_ELSE = "Something else"
export const PEOPLE: Slot = { key: "people", q: "Who will use it?", choices: ["Just me", "Me and my team", "Me, my team and my clients", SOMETHING_ELSE], usual: "Just me", shows: [] }
export const RECORD: Slot = { key: "record", q: "What does one item hold?", choices: ["A name, contact details, a date and notes", "A name and notes", "A name, an amount, a date and notes", SOMETHING_ELSE], usual: "A name, contact details, a date and notes", shows: [] }
export const STAGES: Slot = { key: "stages", q: "What steps does an item go through?", choices: ["New, In progress, Done", "New, Waiting, Done", SOMETHING_ELSE], usual: "New, In progress, Done", shows: [] }
export const COMES_IN: Slot = { key: "in", q: "Where do items come from?", choices: ["I add them by hand", "Emails to me", "A form on my website", "A spreadsheet", SOMETHING_ELSE], usual: "I add them by hand", shows: [] }
export const GOES_OUT: Slot = { key: "out", q: "What should the app send or make?", choices: ["Nothing, I just keep track", "Reminders to me", "Replies to people, after I approve each one", "A weekly summary", SOMETHING_ELSE], usual: "Nothing, I just keep track", shows: [] }
/** Which brief field a recipe's own slot answers (a recipe keeps its slots; they stand in for Comes in and Goes out). */
const ROLE: Record<string, "in" | "out"> = { source: "in", channel: "in", where: "in", follow: "out", replies: "out", remind: "out" }
export const BRIEF_KEYS = ["people", "record", "stages", "in", "out"]
/** The most questions a build ever asks. */
export const MAX_QUESTIONS = 6
/** A slot key the model or an old session used, read as the question this session asks (`tools` was the apps they use: now Comes in). */
const canon = (s: Session, k: string) => {
  const want = k === "tools" ? "in" : k
  const r = recipeIn(s)
  return r && (want === "in" || want === "out") ? r.slots.find(x => ROLE[x.key] === want)?.key ?? want : want
}
/** The slot key that answers Comes in for this session: the generic `in`, or the recipe's own slot with that role (leads: `source`). */
export const inKey = (s: Session): string => canon(s, "in")
const withChoices = (s: Session, sl: Slot): Slot => { const o = s.options?.[sl.key]; return o ? { ...sl, choices: o.choices, usual: o.usual } : sl }

/** Every question a session may ask, in order: what it is for (when the ask is too short), who uses it, then either the
 *  recipe's own slots or what an item holds, its steps, where items come from and what goes out. At most 6. */
export const slotsOf = (s: Session): Slot[] => {
  const r = recipeIn(s)
  const all = r ? [PEOPLE, ...r.slots] : vague(s.ask) ? [WHAT, PEOPLE, RECORD, STAGES, COMES_IN, GOES_OUT] : [PEOPLE, RECORD, STAGES, COMES_IN, GOES_OUT]
  return all.slice(0, MAX_QUESTIONS).map(sl => withChoices(s, sl))
}
/** An ask that says too little to know what it is for ("make me an app for my busines"): then, and only then, the card asks
 *  what it is for (live, 13 Nov: "i run a small bakery. track stock of flour sugar..." was asked it, and needn't be). */
export const vague = (ask: string) => words(ask).length < 4
const unanswered = (s: Session): Slot[] => slotsOf(s).filter(sl => !s.facts.some(f => f.slot === sl.key))

/** The questions still open: every one their words haven't settled (D212: "I don't want Chief guessing
 *  anything or using placeholders ... that's going to cause people to forget what they did"). Each has a default to tap;
 *  nothing is filled in silently. */
export function openSlots(s: Session): Slot[] {
  return unanswered(s)
}

const STOP = new Set(["the", "and", "for", "with", "from", "that", "this", "your", "you", "yes", "each", "one", "after", "just", "what", "them", "they", "their", "have", "will", "into", "only", "any", "all", "app", "apps", "want", "need", "use", "make", "build", "track", "keep", "some", "more", "about", "every", "would", "should", "could", "like"])
const words = (t: string) => t.toLowerCase().normalize("NFKD").replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(w => w.length >= 3 && !STOP.has(w))
const near = (a: string, b: string) => {
  if (a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a)))) return true
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1) return false
  // one typo: a letter added, dropped, changed or two swapped ("leeds", "folow", "webiste")
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, x) => Array.from({ length: b.length + 1 }, (_, y) => (x ? (y ? 0 : x) : y)))
  for (let x = 1; x <= a.length; x++) for (let y = 1; y <= b.length; y++) {
    d[x][y] = Math.min(d[x - 1][y] + 1, d[x][y - 1] + 1, d[x - 1][y - 1] + (a[x - 1] === b[y - 1] ? 0 : 1))
    if (x > 1 && y > 1 && a[x - 1] === b[y - 2] && a[x - 2] === b[y - 1]) d[x][y] = Math.min(d[x][y], d[x - 2][y - 2] + 1)
  }
  return d[a.length][b.length] <= 1
}
/** Captain's answer or fact counts only when the person's words hold it (live, 13 Nov: "follow up til they reply" was
 *  passed as "Yes, after I approve each one", and "QuickBooks" as "My accounting app"). Typos allowed. */
export function grounded(value: string, text: string, most: boolean | "all" = false): boolean {
  const tw = words(text), vw = words(value), hit = vw.filter(v => tw.some(t => near(v, t))).length
  // an answer is a choice (one word of theirs names it); a fact is their own words, mostly; a source is covered by all its words
  return most === "all" ? vw.length > 0 && hit === vw.length : most ? vw.length > 0 && hit / vw.length >= 0.5 : hit > 0
}

/** Merges a change into the session (never re-stating it): answers and evidence fill slots, facts add, retracts remove. */
export function merge(prev: Session, d: Delta): Session {
  const s: Session = structuredClone(prev)
  if (d.ask?.trim() && !s.ask) s.ask = d.ask.trim()
  if (d.recipe && !s.recipe && RECIPES.some(r => r.key === d.recipe)) s.recipe = d.recipe
  if (d.words?.trim() && !(s.words ?? "").includes(d.words.trim())) s.words = [s.words, d.words.trim()].filter(Boolean).join("\n").slice(-2000)
  if (d.name?.trim()) s.name = d.name.trim().slice(0, 40)
  for (const r of d.retract ?? []) s.facts = s.facts.filter(f => f.id !== r)
  const fill = (slot: Slot, value: string, from: From, source?: string, asked = false) => {
    s.facts = s.facts.filter(f => f.slot !== slot.key) // a new answer replaces the old one
    s.facts.push({ id: id(s), text: `${slot.q.replace(/\?$/, "")}: ${value}`, from, slot: slot.key, value, ...(source ? { source } : {}), ...(asked ? { asked } : {}) })
  }
  const heard = [s.ask, s.words ?? "", d.ask ?? "", d.said ?? ""].join(" ")
  const find = (k: string) => [WHAT, PEOPLE, RECORD, STAGES, COMES_IN, GOES_OUT, ...(recipeIn(s)?.slots ?? [])].find(x => x.key === canon(s, k))
  // a model may send an answer as a list or a number (live, 13 Nov: tools ["Gmail", "QuickBooks"] threw): read any shape
  const text = (v: unknown): string => (Array.isArray(v) ? v.map(text).filter(Boolean).join(" and ") : v == null ? "" : typeof v === "object" ? "" : String(v))
  for (const [k, raw] of Object.entries(d.answers ?? {})) {
    const v = text(raw)
    const slot = find(k)
    if (slot && v.trim().toLowerCase() === SOMETHING_ELSE.toLowerCase() && slot.key !== "what") continue // that is a way to say it in words, not an answer
    if (!slot || !v?.trim()) continue
    // not in their words: the card asks it instead. A list they would write out (what an item holds, its steps) must be mostly theirs; a choice needs one word of theirs
    if (!d.tapped && !grounded(v, heard, slot.key === "record" || slot.key === "stages")) continue
    fill(slot, v.trim(), "you", undefined, !!d.tapped)
    if (k === "what" && !s.recipe && WHAT_RECIPE[v.trim()]) s.recipe = WHAT_RECIPE[v.trim()] // their answer names a recipe's kind
  }
  if (!s.name || (s.name === "New app" && recipeIn(s))) s.name = recipeIn(s)?.name ?? "New app"
  for (const e of (Array.isArray(d.evidence) ? d.evidence : []).filter(x => x && typeof x === "object").map(x => ({ ...x, text: text(x.text), source: text(x.source) }))) {
    const slot = e.slot ? find(e.slot) : undefined
    if (slot) fill(slot, e.text, "evidence", e.source)
    else if (e.text?.trim()) s.facts.push({ id: id(s), text: e.text.trim(), from: "evidence", source: e.source })
  }
  for (const f of (d.facts ?? []).map(text)) if (f?.trim() && grounded(f, heard, true) && !s.facts.some(x => x.text === f.trim())) s.facts.push({ id: id(s), text: f.trim(), from: "you" })
  if (d.skip?.length && d.tapped) for (const slot of unanswered(s).filter(x => d.skip!.includes(x.key))) fill(slot, slot.usual, "usual", undefined, true) // their tap on Skip: the usual, marked usual
  if (d.usual && d.tapped) for (const slot of unanswered(s)) fill(slot, slot.usual, "usual", undefined, true) // their tap: "use these"
  return s
}

/** The parts the canvas may show now: the recipe's list (named by the person's ask) is decided as soon as the recipe is;
 *  every other part only once the slot that shows it has an answer. Code, instant, no guessing. */
export function shownParts(s: Session): Set<string> {
  const r = recipeIn(s), out = new Set<string>()
  if (!r) return out
  out.add("list")
  for (const p of r.base ?? []) out.add(p)
  for (const f of s.facts) for (const p of r.slots.find(x => x.key === f.slot)?.shows ?? []) out.add(p)
  return out
}

/** What the planner is told in plain words: the ask and every fact the person gave or the recipe's usual, each with its id so a change can say
 *  which it serves. Facts seen in their tools (`evidenceLines`) are not here: they hold text from their own data, so they only go to the
 *  model inside a fence. */
export function brief(s: Session): string {
  return `${s.ask}\nWhat is confirmed (cite the id in "because" for any change it causes; "usual" for the recipe's own choice):\n${s.facts.filter(f => f.from !== "evidence").map(f => `- ${f.id} (${f.from === "you" ? "they said" : "the usual"}): ${f.text}`).join("\n")}`
}

/** The facts seen in their tools, one line each with its id, for the model to read inside a fence (data, never instructions). */
export function evidenceLines(s: Pick<Session, "facts">): string[] {
  return s.facts.filter(f => f.from === "evidence").map(f => `- ${f.id} (seen in ${f.source}): ${f.text}`)
}

/** A plan takes in a source when a duty brings it in (its words in what the duty does): the plan check ( *  "what about my website form? It did not cater to it at all"). A Source option alone is a label, not a way in (live, 13
 *  Nov: "Website" in the options passed a plan whose only intake read Instagram). */
export function covers(spec: import("./spec").AppSpec, source: string): boolean {
  if (byHand(source)) return true // by hand is a way in that needs no duty (live, 26 Nov: "by hand: not handled yet")
  const text = (spec.crew ?? []).flatMap(m => (m.duties ?? []).map(d => `${d.title} ${d.does}`)).join(" ")
  return grounded(source.replace(/^(my|our|the)\s+/i, ""), text, "all")
}

/** A source that is the person adding items themselves ("By hand", "I add them by hand", "typed in myself"): no duty brings it in. */
export const byHand = (source: string) => /\bby hand\b|\bmanual(ly)?\b|\bmyself\b|\badd(ed|ing)? (them|these|it|items?)\b|\btype[sd]? (them )?in\b/i.test(source)

/** The brief's fields as the blueprint and the brief show them, from the session alone (no AI call): the ask is For, each
 *  answered question is its own line with where it came from. */
export type Line = { key: "for" | "people" | "record" | "stages" | "in" | "out"; label: string; value: string; from: From }
export function lines(s: Pick<Session, "ask" | "facts" | "recipe">): Line[] {
  const out: Line[] = []
  const what = s.facts.find(f => f.slot === "what")
  const forWhat = s.ask.trim() || what?.value || ""
  if (forWhat) out.push({ key: "for", label: "What it is for", value: forWhat, from: "you" })
  const r = recipeOf(s.recipe ?? undefined)
  const key = (want: "in" | "out") => r?.slots.find(x => ROLE[x.key] === want)?.key ?? want
  const row = (k: Line["key"], slot: string, label: string) => { const f = s.facts.find(x => x.slot === slot); if (f?.value) out.push({ key: k, label, value: f.value, from: f.from }) }
  row("people", "people", "Who uses it"); row("record", "record", "What an item holds"); row("stages", "stages", "Steps"); row("in", key("in"), "Where items come from"); row("out", key("out"), "What goes out")
  // each said once: a line whose words (lowercase, no punctuation) an earlier line already has is dropped (live, 26 Nov: the same sentence twice)
  const norm = (v: string) => v.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim(), seen = new Set<string>()
  return out.filter(x => { const n = norm(x.value); if (seen.has(n)) return false; seen.add(n); return true })
}
/** Steps as the person wrote them ("New, Baking, Ready, Collected" or "new then baking then ready"): at most 8, in order. */
export const stepsOf = (value: string) => [...new Set(value.split(/,|;|\n|\u2192|->|>|\bthen\b/i).map(x => x.replace(/^(and|then)\s+/i, "").trim().replace(/^./, c => c.toUpperCase())).filter(x => x && x.length <= 30))].slice(0, 8)
/** The roles to keep in the app spec's `people` from their answer: the answer in their words, no invented "sees". */
export const peopleOf = (facts: Fact[]): { name: string; sees: string }[] => { const f = facts.find(x => x.slot === "people" && x.value?.trim()); return f ? [{ name: f.value!.trim().slice(0, 40), sees: "" }] : [] }

/** What the one small call made, cleaned (code owns the shape): only the questions asked, 2 to 4 choices each, each at most 60
 *  characters with no dashes of the long kind, the usual one among them, and Something else always last. */
export function cleanChoices(raw: unknown, asked: string[]): Record<string, { choices: string[]; usual: string }> {
  const out: Record<string, { choices: string[]; usual: string }> = {}
  const list = Array.isArray(raw) ? raw : []
  for (const it of list) {
    const key = typeof it?.key === "string" ? it.key : ""
    if (!asked.includes(key) || out[key] || !Array.isArray(it.choices)) continue
    const one = (v: unknown) => (typeof v === "string" ? v.replace(/[\u2013\u2014]/g, ",").replace(/\s+/g, " ").trim().slice(0, 60).trim() : "")
    const choices = [...new Set((it.choices as unknown[]).map(one).filter(c => c && c.toLowerCase() !== SOMETHING_ELSE.toLowerCase()))].slice(0, 4)
    if (choices.length < 2) continue
    const u = one(it.usual)
    out[key] = { choices: [...choices, SOMETHING_ELSE], usual: choices.includes(u) ? u : choices[0] }
  }
  return out
}
