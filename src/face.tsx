// The characters: the website's crew (landing/hero/crew.js), so the product and 50agents.com draw the same blobs.
// Kind is in the silhouette: automation = own-colour outline, browser agent = a screen on a stand, AI agent = solid.
// Captain (code: chief) is a yellow blob of its own shape, no ring, no hat. Yellow is Captain's alone: no crew member is yellow.
import { useSyncExternalStore } from "react"
import { cn } from "@/lib/utils"
import { CHIEF } from "@/lib/product"

export type MKind = "flow" | "ai" | "browser"
export type Member = { id: string; name: string; kind: MKind; bl?: string; lead?: boolean }
export type Mood = "" | "busy" | "sad" | "happy" | "ghost" | "sleep" | CaptainMood
/** What Captain is doing (the team's walkthrough, 23 Nov, canvas board K; no hat). Each change moves once and holds still,
 *  with no loop; with reduced motion it goes straight to the held look. A face with no mood draws as before. */
export type CaptainMood = "reading" | "finding" | "waiting" | "testing" | "ready" | "failed"
const MOOD_CSS = `@keyframes face-in{from{transform:none}}
.face.reading .ey,.face.finding .ey,.face.waiting .ey,.face.testing .ey,.face.ready .ey,.face.failed .ey{animation:face-in .4s ease-out 1}
.face.reading .ey{transform:translateY(2.2px) scaleY(.8)}
.face.finding .ey{transform:translateX(2.4px)}
.face.waiting .ey{transform:scaleY(1.12)}
.face .lift{display:none}
.face.waiting .lift{display:inline;transform-box:fill-box;transform:translateY(-1px);animation:face-in .4s ease-out 1}
.face.testing .ey{transform:scaleY(.5)}
.face.ready .ey{transform:translateY(-.6px)}
.face.ready .smile{transform-box:fill-box;transform-origin:center;transform:scale(1.3);animation:face-in .4s ease-out 1}
.face.failed .ey{transform:translateY(2.4px) scaleY(.75)}
.face.failed .smile{display:none}.face.failed .frown{display:inline}
@media (prefers-reduced-motion: reduce){.face .ey,.face .lift,.face .smile{animation:none!important}}`
if (typeof document !== "undefined" && !document.getElementById("face-moods")) {
  const el = document.createElement("style"); el.id = "face-moods"; el.textContent = MOOD_CSS; document.head.appendChild(el)
}

/** Care's own look (C8: "whenever Care is invited in a chat user can identify it in a glance"): white bodies
 *  with a red outline and a red cross, Mend shaped like a plus. White and this red are Care's alone: no crew member uses them. */
export const CARE_RED = "#E5484D"
const CARE_LOOK: Record<string, "round" | "plus" | "block"> = { "care-watch": "round", "care-mend": "plus", "care-grow": "block" }
export const isCareFace = (id: string) => id in CARE_LOOK

/** Chief's colour: one line to change it. Its eyes, mouth and ring are worked out from it. */
export const CHIEF_COLOUR = "#FFC23D"

const LOOK: Record<string, [string, string, string, MKind]> = {
  keeper: ["block", "dot", "#2FA36B", "flow"], writer: ["flip", "tall", "#FF7A4D", "ai"], scout: ["screen", "oval", "#8A6CFF", "browser"],
  chaser: ["wideblock", "dot", "#5C7CFA", "flow"], booker: ["block", "oval", "#12B5C9", "flow"], closer: ["flip", "dot", "#F0559A", "ai"],
  ledger: ["pill", "dot", "#0E9F8E", "flow"], sorter: ["tallblock", "oval", "#6C5CE7", "ai"], sprout: ["round", "tall", "#7CB342", "ai"],
  pilot: ["screen", "dot", "#3BA7F0", "browser"], rosa: ["pill", "oval", "#E85D75", "ai"], sunny: ["round", "dot", "#A47148", "flow"],
}
/** Crew members anyone can be given (an agent's face is picked from these). */
export const CREW = Object.keys(LOOK)
/** A crew member's colour, for tinting its badge (Chief: CHIEF_COLOUR). Unknown ids get the colour their face would get. */
export const crewColour = (id: string) => id === "lead" ? CHIEF_COLOUR : CARE_LOOK[id] ? CARE_RED : (LOOK[id] ?? LOOK[CREW[[...id].reduce((a, ch) => a + ch.charCodeAt(0), 0) % CREW.length]])[2]
const SHAPE: Record<string, [number, number, number[]]> = {
  block: [40, 36, [9, 9, 9, 9]], wideblock: [50, 32, [9, 9, 9, 9]], screen: [44, 40, [7, 7, 7, 7]], flip: [40, 36, [13, 13, 5, 13]],
  pill: [52, 30, [15, 15, 15, 15]], lead: [42, 40, [19, 19, 9, 19]], tallblock: [34, 40, [10, 10, 10, 10]], round: [40, 38, [19, 19, 19, 19]],
}
const EYES: Record<string, [number, number, number]> = { oval: [3.2, 4.6, 5.8], dot: [3.3, 3.3, 5.6], tall: [2.7, 5.2, 5.4] }
const tint = (hex: string, a: number) => "#" + [1, 3, 5].map(i => { const v = parseInt(hex.slice(i, i + 2), 16); return Math.round(v + (255 - v) * a).toString(16).padStart(2, "0") }).join("")
const shade = (hex: string, a: number) => "#" + [1, 3, 5].map(i => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - a)).toString(16).padStart(2, "0")).join("")

/** One blob's inner drawing on a 40-high grid: [width, svg parts]. */
function body(look: [string, string, string, MKind], kind: MKind, small: boolean, eyes?: string): [number, string] {
  const [shape, eyeKind, c] = look
  const [w, h0, [tl, tr, br, bl]] = SHAPE[shape], [rx, ry, gap] = EYES[eyeKind]
  const scr = kind === "browser", h = scr ? 28 : h0, x = 1.5, y = scr ? 3 : (40 - h) / 2 + 0.5, W = w - 3, H = h - 1
  const d = `M${x + tl} ${y}H${x + W - tr}A${tr} ${tr} 0 0 1 ${x + W} ${y + tr}V${y + H - br}A${br} ${br} 0 0 1 ${x + W - br} ${y + H}H${x + bl}A${bl} ${bl} 0 0 1 ${x} ${y + H - bl}V${y + tl}A${tl} ${tl} 0 0 1 ${x + tl} ${y}Z`
  const flow = kind === "flow", line = flow ? shade(c, 0.32) : "#16171A", ey = eyes ?? shade(c, 0.58)
  const cx = w / 2, cy = scr ? y + 17 : y + H / 2 - 1, my = cy + ry + (scr ? 2.4 : 3), sw = small ? 1.8 : 1.4
  const screen = scr
    ? `<path d="M${x + tl} ${y}H${x + W - tr}A${tr} ${tr} 0 0 1 ${x + W} ${y + tr}V${y + 8}H${x}V${y + tl}A${tl} ${tl} 0 0 1 ${x + tl} ${y}Z" fill="${shade(c, 0.3)}"/><circle cx="${x + 6}" cy="${y + 4.3}" r="1.2" fill="#fff"/><circle cx="${x + 10}" cy="${y + 4.3}" r="1.2" fill="#fff"/><rect x="${cx - 3.5}" y="${y + H + 0.8}" width="7" height="4" fill="#16171A"/><rect x="${cx - 9}" y="${y + H + 4.4}" width="18" height="3" rx="1.5" fill="#16171A"/>`
    : ""
  return [w,
    `<path d="${d}" fill="${flow ? tint(c, 0.22) : c}"/>${screen}<path d="${d}" fill="none" stroke="${line}" stroke-width="${flow ? 2.2 : 1.6}"/>` +
    `<g class="ey" fill="${ey}"><ellipse cx="${cx - gap}" cy="${cy}" rx="${rx}" ry="${ry}"/><ellipse cx="${cx + gap}" cy="${cy}" rx="${rx}" ry="${ry}"/></g>` +
    `<g fill="none" stroke="${ey}" stroke-width="${sw}" stroke-linecap="round"><path class="smile" d="M${cx - 2.3} ${my}q2.3 1.6 4.6 0"/><path class="frown" d="M${cx - 2.6} ${my + 1.2}q2.6 -1.4 5.2 0"/>` +
    `${small ? "" : `<path class="brow" d="M${cx - gap - 3} ${cy - ry + 0.2}l4 -1.6M${cx + gap + 3} ${cy - ry + 0.2}l-4 -1.6"/>`}` +
    `<path class="happy" d="M${cx - gap - 3} ${cy + 1}q3 -3.6 6 0M${cx + gap - 3} ${cy + 1}q3 -3.6 6 0"/>` +
    `<path class="lift" d="M${cx - gap - 2.6} ${cy - ry - 1.4}q2.6 -2 5.2 0M${cx + gap - 2.6} ${cy - ry - 1.4}q2.6 -2 5.2 0"/></g>`,
  ]
}

/** Captain's hard hat in build mode, drawn in the crew's own ink outline so it sits on the blob like part of it. */
const HAT = "#F28C28"
const hatSvg = () =>
  `<path d="M8 9 A13 10.5 0 0 1 34 9 Z" fill="${HAT}" stroke="#16171A" stroke-width="1.6" stroke-linejoin="round"/>` +
  `<path d="M21 -1.5 V9" stroke="#16171A" stroke-width="1.4"/>` +
  `<rect x="4.5" y="8" width="33" height="3.6" rx="1.8" fill="${HAT}" stroke="#16171A" stroke-width="1.6"/>`

function svg(m: Member, s: number, mood: Mood, hat = false) {
  // Each member blinks and looks on its own beat, so a crew never moves its eyes in step
  const h = [...m.id].reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7) >>> 0
  const small = s < 24, bl = `--bl:${m.bl || `${(4.4 + (h % 9) * 0.35).toFixed(2)}s`};--bd:-${((h >> 4) % 8) * 0.6}s`
  if (CARE_LOOK[m.id]) return careSvg(m, s, mood, bl)
  if (m.lead) {
    // Captain: a yellow blob of its own shape, eyes dark enough to read at any size
    const [w, inner] = body(["lead", "oval", CHIEF_COLOUR, "ai"], "ai", small, shade(CHIEF_COLOUR, 0.76))
    return `<svg class="face ${mood}" viewBox="${hat ? `0 -4 ${w} 44` : `0 0 ${w} 40`}" width="${(s * w) / 40}" height="${s}" aria-hidden="true" style="${bl}">${inner}${hat ? hatSvg() : ""}</svg>`
  }
  const look = LOOK[m.id] ?? LOOK[CREW[[...m.id].reduce((a, ch) => a + ch.charCodeAt(0), 0) % CREW.length]]
  const [w, inner] = body(look, m.kind ?? look[3], small)
  // an automation (its kind given as flow) carries a loop badge, so it reads as one at any size
  return `<svg class="face ${mood}" viewBox="0 0 ${w} 40" width="${(s * w) / 40}" height="${s}" aria-hidden="true" style="${bl}">${inner}${m.kind === "flow" ? loopBadge(w) : ""}</svg>`
}

/** A Care member: a white blob (a plus for Mend) with a red outline, dark eyes, and a red cross badge top right. */
function careSvg(m: Member, s: number, mood: Mood, bl: string) {
  const shape = CARE_LOOK[m.id], small = s < 24, ink = "#16171A"
  const w = 40, cx = 20, cy = 19
  const body = shape === "plus"
    ? `<path d="M14 3.5h12a2.5 2.5 0 0 1 2.5 2.5v7.5h7.5a2.5 2.5 0 0 1 2.5 2.5v9a2.5 2.5 0 0 1-2.5 2.5h-7.5v7a2.5 2.5 0 0 1-2.5 2.5h-12a2.5 2.5 0 0 1-2.5-2.5v-7h-7.5a2.5 2.5 0 0 1-2.5-2.5v-9a2.5 2.5 0 0 1 2.5-2.5h7.5v-7.5a2.5 2.5 0 0 1 2.5-2.5z"`
    : shape === "round" ? `<rect x="1.5" y="2" width="37" height="36" rx="18"` : `<rect x="1.5" y="3" width="37" height="34" rx="9"`
  const eyes = `<g class="ey" fill="${ink}"><ellipse cx="${cx - 5.4}" cy="${cy}" rx="3" ry="4.2"/><ellipse cx="${cx + 5.4}" cy="${cy}" rx="3" ry="4.2"/></g>`
  const my = cy + 7, sw = small ? 1.8 : 1.4
  const mouth = `<g fill="none" stroke="${ink}" stroke-width="${sw}" stroke-linecap="round"><path class="smile" d="M${cx - 2.3} ${my}q2.3 1.6 4.6 0"/><path class="frown" d="M${cx - 2.6} ${my + 1.2}q2.6 -1.4 5.2 0"/>` +
    `${small ? "" : `<path class="brow" d="M${cx - 8.4} ${cy - 4}l4 -1.6M${cx + 8.4} ${cy - 4}l-4 -1.6"/>`}<path class="happy" d="M${cx - 8.4} ${cy + 1}q3 -3.6 6 0M${cx + 2.4} ${cy + 1}q3 -3.6 6 0"/></g>`
  const badge = shape === "plus" ? "" : `<g><circle cx="33" cy="7.5" r="6.3" fill="${CARE_RED}" stroke="#fff" stroke-width="1.4"/><path d="M33 4.4v6.2M29.9 7.5h6.2" stroke="#fff" stroke-width="2" stroke-linecap="round"/></g>`
  return `<svg class="face ${mood}" viewBox="0 0 ${w} 40" width="${s}" height="${s}" aria-hidden="true" style="${bl}">${body} fill="#FFFFFF"/>${body} fill="none" stroke="${CARE_RED}" stroke-width="2.2"/>${eyes}${mouth}${badge}</svg>`
}

/** A small round badge with a looping arrow, bottom right: "this repeats by itself". */
const loopBadge = (w: number) => {
  const x = w - 7.5, y = 31.5
  return `<g class="loop"><circle cx="${x}" cy="${y}" r="7.2" fill="#fff" stroke="#16171A" stroke-width="1.5"/>` +
    `<path d="M${x + 3.4} ${y - 1.2}A3.6 3.6 0 1 0 ${x + 2.6} ${y + 2.4}" fill="none" stroke="#16171A" stroke-width="1.6" stroke-linecap="round"/>` +
    `<path d="M${x + 1.2} ${y - 2.2}L${x + 3.6} ${y - 1.1}L${x + 4.4} ${y - 3.6}" fill="none" stroke="#16171A" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></g>`
}

export const LEAD: Member = { id: "lead", name: `${CHIEF}`, kind: "ai", lead: true, bl: "4.6s" }

// Out of credits: every face is sad (D214: "everything should stop and be sad"). The shell sets it from
// Settings' meter (`out`); a face that sleeps or is a ghost keeps that look.
let outOfCredits = false
const outSubs = new Set<() => void>()
export function setOutOfCredits(v: boolean) { if (v === outOfCredits) return; outOfCredits = v; outSubs.forEach(f => f()) }
const useOut = () => useSyncExternalStore(f => { outSubs.add(f); return () => void outSubs.delete(f) }, () => outOfCredits, () => outOfCredits)

/** `hat` is kept for callers but draws nothing: no hats. */
export function Face({ m, size = 24, mood = "", hat = false, className }: { m: Member; size?: number; mood?: Mood; hat?: boolean; className?: string }) {
  const out = useOut()
  const md: Mood = out && mood !== "sleep" && mood !== "ghost" ? "sad" : mood
  return <span className={cn("inline-flex shrink-0", className)} dangerouslySetInnerHTML={{ __html: svg(m, size, md) }} />
}

/** The face of one crew member by id, for the wordmark's 0. */
export const crewFace = (id: string, size: number) => svg(id === "lead" ? LEAD : { id, name: id, kind: LOOK[id][3] }, size, "")

// A group of members standing together: an app's logo is its crew; Care is three huddled. A group of one or two is
// filled to three with dormant members behind (asleep: faded, eyes closed, no badge), so anything drawn as a group reads as an app.
export function Group({ crew, size = 24, mood }: { crew: Member[]; size?: number; mood?: (m: Member) => Mood }) {
  const live = crew.slice(0, 3)
  // dormant ones only fill a group of one: two or three members show just themselves
  const spare = (live.length === 1 ? CREW.filter(id => !live.some(m => m.id === id) && LOOK[id][3] !== "browser").slice(0, 2) : [])
    .map(id => ({ id, name: id, kind: "ai" }) as Member) // plain blobs: no automation badge, no screen
  // one member: in the middle, a dormant one each side
  const row: { m: Member; dormant: boolean }[] = live.length === 1
    ? [{ m: spare[0], dormant: true }, { m: live[0], dormant: false }, { m: spare[1], dormant: true }]
    : [...live.map(m => ({ m, dormant: false })), ...spare.map(m => ({ m, dormant: true }))]
  const fs = Math.round(size * 0.8)
  return (
    <span className="inline-flex shrink-0 items-end">
      {row.map(({ m, dormant }, i) => (
        <span key={m.id + i} className="relative inline-flex" style={{ marginLeft: i ? -fs * 0.42 : 0, transform: i === 1 ? `translateY(-${Math.round(fs * 0.14)}px)` : undefined, zIndex: dormant ? 0 : i === 1 ? 2 : 1 }}>
          <Face m={m} size={fs} mood={dormant ? "sleep" : mood?.(m)} />
        </span>
      ))}
    </span>
  )
}
