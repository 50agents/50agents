// The block registry (apps blocks B1, B2): every type a screen can hold, with the one line the planner reads about it. Pure, no
// React, shared by the server (the planner's prompt is made from it) and the screens. The shape and the rules of each block are
// in `spec.ts` (`Part`, `check()`); how each is drawn is in `parts.tsx` and `blocks-view.tsx`. A new block is one entry here, one
// type in `Part`, one rule in `check()` and one drawing, and the planner learns it with no other change.

export type Block = {
  type: string
  /** The line the planner reads: what it is for, when not to use it, one JSON example. */
  words: string
  /** A layout holds other blocks. */
  layout?: boolean
  /** B2: its named looks (optional on the block; code picks one at plan time when left out). */
  looks?: string[]
  /** A look that only fits when the block has this setting (board "lanes" needs `lanes`, "totals" needs `total`). */
  needs?: Record<string, string>
}

export const BLOCKS: Block[] = [
  { type: "board", looks: ["columns", "lanes", "stack", "totals"], needs: { lanes: "lanes", totals: "total" }, words: `- board: records as cards in columns by a choice field (stages, status). Use for anything that moves through steps. Not for lists without a choice field. Example: {"type":"board","list":"leads","group":"stage","card":["company","value"],"total":"value"}` },
  { type: "table", words: `- table: rows and columns, sortable, searchable; "where" narrows it to the rows that matter (a "Late" or "Follow up" screen). At most 8 columns. Example: {"type":"table","list":"leads","columns":["name","company","stage"],"sort":{"field":"next_follow_up"},"where":[{"field":"next_follow_up","op":"before_today"}]}` },
  { type: "numbers", looks: ["strip", "big", "trend", "list"], words: `- numbers: up to 4 counts or sums; each opens the rows behind it. Example: {"type":"numbers","items":[{"label":"Open deals","list":"leads","sum":"value","where":[{"field":"stage","op":"not","value":"Won"}]}]}` },
  { type: "cards", looks: ["tile", "row", "image", "compact"], needs: { image: "image" }, words: `- cards: records as cards: 1 to 4 fields, "status" a choice shown as a badge, "image" a url field. For people, products, rooms: things you look at, not move. Example: {"type":"cards","list":"leads","fields":["company","email"],"status":"stage"}` },
  { type: "calendar", looks: ["month", "week", "agenda", "strip"], words: `- calendar: records on their date ("date" a date field, "end" for spans, "color" a choice). For anything booked or due by a date. Example: {"type":"calendar","list":"leads","date":"next_follow_up","color":"stage"}` },
  { type: "chart", words: `- chart: kind bars, line, donut or area; "by" a choice field or {"field": a date or _created, "bucket": week or month}; "sum" a number (else a count). For how many over time or by stage; never a screen's only block. Example: {"type":"chart","list":"leads","kind":"bars","by":"stage"}` },
  { type: "form", words: `- form: a quick add on a screen people fill often: 1 to 12 fields, the list's title field among them; "required" some of them; "button" up to 30 characters. Example: {"type":"form","list":"leads","fields":["name","email"],"required":["name"]}` },
  { type: "filter", words: `- filter: a bar above a table, cards or calendar of a long list; it narrows that list's blocks on the screen. "search" up to 3 text fields, "chip" a choice, "date" a date field. One per list a screen. Example: {"type":"filter","list":"leads","search":["name"],"chip":"stage"}` },
  { type: "needs", words: `- needs: what the crew is asking the person (cards to answer in place). Use when the app has a crew that asks before it acts. Not for an app with no crew. "max" (1 to 20) caps the cards. Example: {"type":"needs","max":5}` },
  { type: "crew", words: `- crew: who works the app and what each did last. Use when the person should see their crew at a glance. Not for an app with no crew. Example: {"type":"crew"}` },
  { type: "activity", words: `- activity: a feed of the app's recent changes (who added or changed what). Use for "what happened lately". "lists" narrows it to some lists, "max" is 1 to 20 (8 if left out). Example: {"type":"activity","lists":["leads"],"max":8}` },
  { type: "text", words: `- text: a few words on the screen, up to 300 characters; tone is plain, note or warning. Use for a short explanation or a heads-up, never to hold data. Example: {"type":"text","text":"Follow up on anything quiet for 3 days.","tone":"note"}` },
  { type: "record_header", words: `- record_header: the top of a record's own page (a record layout, never a screen): its title, a subtitle field, a picture and up to 2 contact buttons (email or phone fields). Use for people, companies, products. Example: {"type":"record_header","subtitle":"company","image":"photo","contacts":["email","phone"]}` },
  { type: "file_list", words: `- file_list: the files or pictures of one file or image field on a record's own page (a record layout, never a screen); "upload" false is read only; "sort" newest, name or size. Use for contracts and documents. Example: {"type":"file_list","field":"contract","upload":true,"sort":"newest"}` },
  { type: "comments", words: `- comments: a thread on a record's own page (a record layout, never a screen): people write, and crew notes show in it. "post" false hides the box; "max" 1 to 50 (20 if left out). One a record. Example: {"type":"comments","post":true,"max":20}` },
  { type: "progress", words: `- progress: a bar of a value against a target. On a screen: "list", "target", "sum" a number field (else counts), "by" a choice for one bar each, "warn_below" a percent. On a record page: "field" a number or percent field. Example: {"type":"progress","list":"leads","sum":"value","target":50000,"unit":"USD","warn_below":50}` },
  { type: "gallery", words: `- gallery: pictures of an image field in a grid, "columns" 2 to 4. On a screen: "list" and the first picture of each record (24 at most). On a record page: that record's own pictures, no "list". Use for products, rooms, work shown. Example: {"type":"gallery","list":"leads","field":"photo","title":"name","columns":3}` },
  { type: "buttons", words: `- buttons: up to 4 buttons. "add" opens a new record with "data" filled; "set" changes one field of this record to "value" (a record page only); "link" opens https or mailto. "confirm" asks first. Never starts the crew. Example: {"type":"buttons","items":[{"label":"Add lead","action":"add","list":"leads","data":{"stage":"New"}}]}` },
  { type: "section", layout: true, words: `- section: a titled group of blocks, with an optional note; "open" is a screen key that adds an Open link to that screen. Use to give a few blocks one heading. Not for one block alone. Example: {"type":"section","title":"Pipeline","open":"pipeline","parts":[{"type":"board","list":"leads","group":"stage","card":["company"]}]}` },
  { type: "columns", layout: true, words: `- columns: 2 or 3 columns of blocks side by side (stacked on a phone). Use to put a small block beside another. Not for wide tables. Example: {"type":"columns","cols":[[{"type":"numbers","items":[{"label":"Leads","list":"leads"}]}],[{"type":"activity"}]]}` },
  { type: "tabs", layout: true, words: `- tabs: 2 to 5 named tabs, each holding blocks, one shown at a time. Use to keep several views of one list on one screen. Example: {"type":"tabs","tabs":[{"name":"Board","parts":[{"type":"board","list":"leads","group":"stage","card":["company"]}]},{"name":"All","parts":[{"type":"table","list":"leads","columns":["name","stage"]}]}]}` },
]

/** P176 (2 Dec): which blocks fit which records, for the plan prompt. The 2 Dec bench (12 real asks) picked only table, board and
 *  calendar: a flat list of 21 blocks gave the model no reason to reach past the three it knows, and a matched recipe's three
 *  screens (a board and two tables) were copied whole. Each line says what the records are, then the blocks that fit, so a pick
 *  is a lookup. Every block named here must be a registered type (`blocks.test.ts`). */
export const FIT = `Fit the blocks to the records. Go down these lines and add the block each match calls for, even when a recipe matches (a recipe's screens are a start, not the whole answer; two apps for different jobs must not end up with the same screens):
- Money (a money field: invoices, expenses, fees, orders, rent): a "Money" screen with numbers (a sum of the money field for the rows still open, with a "where", and a count) and a chart (bars by the status choice, the money field summed).
- People or customers send things in (sign-ups, registrations, requests, enquiries, applications, orders): a screen with a form to add one in place (its title field and 3 to 5 more), above a table of the latest.
- Work with a share done (projects, tasks, jobs, goals): give the list a percent field and its record page a progress block on it; a figure to reach (a sales target, hours to log): a progress block on a screen with that target.
- How many over time or by stage: a chart (a date by week or month, or a choice).
- Files, photos or documents on a record (contracts, receipts, pictures): a file or image field, and the record page holds file_list or gallery.
- Things you look at (people, products, rooms, menus): cards. Dates (bookings, deliveries, posts): a calendar. Notes people leave each other on a record: comments on its record page.
Skip a line the records do not fit, and never add a block with no field behind it. A small tracker stays small: one or two added screens, never four.`

export const BLOCK_TYPES = BLOCKS.map(b => b.type)
export const LAYOUT_TYPES = BLOCKS.filter(b => b.layout).map(b => b.type)
export const isLayout = (type: string) => LAYOUT_TYPES.includes(type)

// ---------- looks (B2) ----------

/** Each type's named looks; a type not here has one look. */
export const LOOKS: Record<string, string[]> = Object.fromEntries(BLOCKS.filter(b => b.looks).map(b => [b.type, b.looks!]))
/** The planner's one line on looks, made from the registry. */
export const LOOK_WORDS = `Looks (optional "look" on a block; left out, code picks one): ${BLOCKS.filter(b => b.looks).map(b => `${b.type} ${b.looks!.map(l => (b.needs?.[l] ? `${l} (needs "${b.needs[l]}")` : l)).join(", ")}`).join("; ")}. A board's "lanes" is a choice field (rows by it).`

/** The looks of `type` that fit this block: never one that needs a setting the block lacks. */
export function looksThatFit(type: string, part?: Record<string, unknown>): string[] {
  const b = BLOCKS.find(x => x.type === type)
  return (b?.looks ?? []).filter(l => !b?.needs?.[l] || !!part?.[b.needs[l]])
}

/** A stable hash (FNV-1a, 32 bits): the same words always give the same number. */
function hash(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0 }
  return h >>> 0
}

/** Code's pick of a look at plan time (B2): stable for one build (seed), type and position, different across builds, so two
 *  apps differ. Only among the looks that fit the block; "" for a type with no looks. */
export function pickLook(seed: string, type: string, index: number, part?: Record<string, unknown>): string {
  const fit = looksThatFit(type, part)
  return fit.length ? fit[hash(`${seed}|${type}|${index}`) % fit.length] : ""
}

/** On a phone a wide look draws as its phone default; the stored look is kept. */
export const PHONE_LOOK: Record<string, string> = { columns: "stack", totals: "stack", month: "agenda", tile: "compact" }
/** The look a block draws with: its own (or the type's default when none: "" is today's look), the phone default on a phone. */
export function lookFor(type: string, look: string | undefined, phone: boolean): string {
  const own = look && LOOKS[type]?.includes(look) ? look : type === "cards" ? "tile" : type === "calendar" ? "month" : ""
  return phone ? PHONE_LOOK[own] ?? own : own
}
