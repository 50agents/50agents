// The breaker on automatic spend (D323: "Yes, 300 an hour"). After the Testing 16 burn (P103, P104: a loop
// between Automations and Care spent 1,860 credits in half an hour), when a workspace's automatic spend in the last 60
// minutes passes 300 credits, automatic AI work there is refused before the call, and one Needs you item says what spent
// it with Carry on, which resets the hour. Automatic means no person started it in that moment (`GateCall.person`, from
// src/server/ai.ts): the timer, viaSocket's tool calls, and work run through `asSystem` (Care, hand-offs). A person's own
// messages and the builds they ask for keep working. A safety net on top of each module's own caps.
import type { GateCall } from "@/server/ai"
import { kv } from "@/server/db"
import { automaticSince } from "./ledger"
import { shownCredits } from "../pricing"

export const BREAKER_CREDITS = 300
export const BREAKER_HOUR_MS = 60 * 60_000
export const BREAKER_WHY = `Automatic work is paused: it spent over ${BREAKER_CREDITS} credits in the last hour. Your own messages still work. Tap Carry on in Needs you to go on, or it starts again as the hour passes.`

/** Per workspace (kv is): when Carry on last reset the hour, and when it tripped (null while it is not). */
type State = { resetAt: string | null; trippedAt: string | null }
const KEY = "settings:breaker"
export const breakerState = () => kv.get<State>(KEY, { resetAt: null, trippedAt: null })
const save = (s: State) => kv.set(KEY, s)

/** Where the hour starts: an hour ago, or the last Carry on if that is later. */
export const hourStart = (now = Date.now(), s = breakerState()) => new Date(Math.max(now - BREAKER_HOUR_MS, s.resetAt ? Date.parse(s.resetAt) : 0)).toISOString()
/** Automatic spend in the hour, in the credits the screens show, and the top three who-and-what behind it. */
export function hourSpend(now = Date.now()) {
  const r = automaticSince(hourStart(now))
  return { credits: shownCredits(r.total), top: r.top.map(t => ({ ...t, credits: shownCredits(t.credits) })) }
}

/** What trips and clears it says to Settings (the Needs you item): set by server.ts. */
let onChange: (tripped: boolean) => void = () => {}
export const onBreaker = (fn: (tripped: boolean) => void) => { onChange = fn }

/** Once tripped it stays tripped until Carry on, or until the hour's automatic spend falls under this (review of 6393ba0:
 *  clearing at 300 let a running loop open and close the item call by call). */
export const BREAKER_CLEAR = 150

/** Trips past the limit, clears under BREAKER_CLEAR, and says so once each way. True while tripped. */
export function breakerCheck(): boolean {
  const s = breakerState(), credits = hourSpend().credits
  if (!s.trippedAt && credits > BREAKER_CREDITS) { save({ ...s, trippedAt: new Date().toISOString() }); onChange(true); return true }
  if (s.trippedAt && credits < BREAKER_CLEAR) { save({ ...s, trippedAt: null }); onChange(false); return false }
  return !!s.trippedAt
}

/** The gate (onGate): only AI calls (review of 6393ba0: other callers of blocked() mean "out of credits" and would pause
 *  flows and skip runs); a person's own work always passes; automatic AI work is refused while it is tripped. */
export function breakerGate(c: GateCall): string | null {
  if (c.person || !c.ai) return null
  return breakerCheck() ? BREAKER_WHY : null
}

/** Carry on: the hour starts again now, so automatic work goes on until it spends another 300. */
export function carryOn(now = Date.now()) {
  save({ resetAt: new Date(now).toISOString(), trippedAt: null })
  onChange(false) // any item still open closes
}
