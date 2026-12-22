// Credits: what the work cost, in one unit everyone reads. $1 = 1,000 credits. Pure, shared by the server and the screens;
// tested in server/ledger.test.ts. A hosted copy with billing (a feature of its own, not in this repo) may set a markup
// with setMarkup(); with none, credits are the AI provider's list price and nothing is ever refused for them.

/** What the person pays: $1 buys this many credits. */
export const CREDITS_PER_USD = 1000
/** The factor from the AI provider's list price (usd) to credits. 1 unless a billing feature sets its own. */
export let MARKUP = 1
/** Set by a billing feature at load. */
export const setMarkup = (n: number) => { if (Number.isFinite(n) && n > 0) MARKUP = n }
/** viaSocket gives no price for an app action, so each is a flat charge: a read, or anything that changes something. */
export const ACTION_CREDITS = { read: 1, change: 2 } as const
/**
 * An AI step inside an automation's viaSocket flow (Run AI Model) never passes through askAI; its run history reports
 * `creditsUsed` per step in viaSocket's own credits. Each of those is counted as this many of ours.
 */
export const FLOW_CREDIT = 2

/** Credits for an AI answer that cost viaSocket `usd`, rounded to a hundredth. */
export const creditsForAi = (usd: number) => (Number.isFinite(usd) && usd > 0 ? Math.round(usd * MARKUP * CREDITS_PER_USD * 100) / 100 : 0)
/** Credits for an AI step in a flow that used `n` of viaSocket's credits. */
export const creditsForFlow = (n: number) => (Number.isFinite(n) && n > 0 ? n * FLOW_CREDIT : 0)
/** Credits for one app action. */
export const creditsForAction = (kind: keyof typeof ACTION_CREDITS) => ACTION_CREDITS[kind]

/**
 * The one figure every reader gets (the screens, the meter, Chief's tool and instructions, the API), so they always
 * agree: whole credits, or hundredths below 10. The ledger keeps hundredths; this also drops float noise from sums.
 */
export const shownCredits = (n: number) => (Math.abs(n) < 10 ? Math.round(n * 100) / 100 : Math.round(n))
/**
 * Rounds parts (who spent what, by day) so they add up exactly to `target`, an already shown total, in its unit (whole
 * credits, or hundredths below 10): each part is rounded down, and the units left go to the largest remainders.
 */
export function apportion(parts: number[], target: number): number[] {
  const unit = Math.abs(target) < 10 ? 0.01 : 1
  const scaled = parts.map(p => p / unit), floors = scaled.map(Math.floor)
  let left = Math.round(target / unit) - floors.reduce((a, b) => a + b, 0)
  const order = scaled.map((s, i) => ({ i, r: s - floors[i] })).sort((a, b) => b.r - a.r)
  for (let k = 0; left > 0 && order.length; k = (k + 1) % order.length, left--) floors[order[k].i]++
  for (let k = order.length - 1; left < 0 && order.length; k = (k - 1 + order.length) % order.length, left++) floors[order[k].i]--
  return floors.map(f => Math.round(f * unit * 100) / 100)
}
/** Credits as people read them: "1,234" or, below 10, "0.26". */
export const creditWords = (n: number) => { const s = shownCredits(n); return Math.abs(s) < 10 && s % 1 ? s.toFixed(2) : s.toLocaleString("en-US") }
/** What credits are worth in money, for the one line that says so: "$1.23". */
export const usdOf = (credits: number) => `$${(credits / CREDITS_PER_USD).toFixed(2)}`
