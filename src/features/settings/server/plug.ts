// Where a billing feature plugs into Settings. This repo has none: credits only measure what the work cost (the AI
// provider's list price, plus a flat figure per app action), nothing is ever refused for credits, and Usage shows what
// was spent, not a balance. A hosted copy that sells plans adds a feature of its own (for example
// src/features/billing/) that calls setBilling() at load. Every field is optional.
export type BillingPlug = {
  /** Before anything reads or spends credits: grant what the period gives (once per workspace per period). */
  ready?: () => void
  /** After a charge lands in the ledger (watch the balance, warn, stop). */
  charged?: () => void | Promise<void>
  /** True when the workspace has no credits left: new AI work waits. */
  capReached?: () => boolean
  /** What new AI work is told while capReached() is true. */
  outWhy?: string
  /** Extra fields for GET /api/settings/meter (for example left, of, share, plan). */
  meter?: () => Record<string, unknown>
  /** Extra fields for GET /api/settings/usage (for example balance, plan, tiers, pay). */
  usage?: () => Record<string, unknown>
  /** Extra fields for Captain's settings tool's credits (for example left, plan). */
  credits?: () => Record<string, unknown>
  /** Captain's line about credits, under "This message". */
  live?: () => string
  /** One more sentence for Settings' prompt (where to upgrade). */
  prompt?: () => string
}

let plug: BillingPlug = {}
/** Called once by a billing feature at load. */
export function setBilling(p: BillingPlug) { plug = p }
export const billingPlug = (): BillingPlug => plug
