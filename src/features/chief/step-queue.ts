// The chat screen's wait for Captain's own next step (step 5, P118). Pure and client-safe: no React, no server imports,
// so a test can drive the same rules the screen uses.

/** Step 5: Captain's own next step (`server/steps.ts`), shown as a quiet line like an app note. */
export const CARRY_ON = "[carry on]"

export function stepQueue() {
  let step: { text: string; chat: string } | null = null
  return {
    /** A build finished. Only a build tapped in this chat queues a step (its words are the server's own, never a plan's name). */
    built(b: { from: string }, chat: string) {
      if (b.from === `/chief/${chat}`) step = { text: `${CARRY_ON} A plan was built.`, chat }
    },
    /** The chat on screen is now `chat`: a step waiting for another chat is dropped. */
    drop(chat: string) { if (step && step.chat !== chat) step = null },
    /** The person's own words went first: they win over a step. */
    clear() { step = null },
    /** The screen is idle: the step's text (cleared), or null while Captain works or when none waits. */
    takeIdle(chat: string, working: boolean): string | null {
      if (working || !step || step.chat !== chat) return null
      const t = step.text; step = null; return t
    },
    /** A step waits for this chat (X3: a message typed meanwhile waits behind it). */
    waiting(chat: string) { return !!step && step.chat === chat },
    /** The chat closed: a step still waiting is sent once and cleared. */
    flush(send: (chat: string, text: string) => void) {
      const s = step; if (!s) return
      step = null; send(s.chat, s.text)
    },
  }
}

/** X3 (D367: "keep it, and then send it when the last run finishes"): whether a message the person typed while Captain
 *  worked may go now. It waits for Captain's answer, then for Captain's own next step (which goes first), then for a build
 *  tapped in this chat; "Send now" (Q2) skips the step and the build but never cuts an answer in progress (one
 *  run per chat). */
export function queuedGoes({ working, stepWaiting, building, now }: { working: boolean; stepWaiting: boolean; building: boolean; now: boolean }): boolean {
  if (working) return false
  return now || (!stepWaiting && !building)
}
