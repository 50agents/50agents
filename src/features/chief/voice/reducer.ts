// The voice box's order of states, as a pure reducer (X6, D364). The hook (`use-voice-box.ts`) holds the microphone;
// this holds only what the screen shows, so the order is tested without a browser.
//
//   idle --tap--> asking --granted--> recording --done--> finishing --finished--> idle
//                   |                    |  \--cancel--> idle          |  \--empty--> empty --tap/dismiss--> asking/idle
//                   \--denied--> refused --dismiss--> idle              (Done fills the box; nothing is ever sent from here)
//
// "Finishing" is Done while the recording is closed and, when the browser caught no words, written out on the device. "Empty" is no words
// from either: nothing is kept and the person is told (D385: a voice note with no words is never sent).
export type VoiceState =
  | { kind: "idle" }
  | { kind: "asking" }
  | { kind: "refused" }
  | { kind: "recording"; words: string; interim: string }
  | { kind: "finishing"; writing: boolean }
  | { kind: "empty" }

export type VoiceEvent =
  | { type: "tap" }
  | { type: "granted" }
  | { type: "denied" }
  | { type: "heard"; words: string; interim: string }
  | { type: "done" }
  | { type: "finished" }
  | { type: "empty" }
  | { type: "cancel" }
  | { type: "dismiss" }

export const IDLE: VoiceState = { kind: "idle" }

export function voiceReducer(s: VoiceState, e: VoiceEvent): VoiceState {
  switch (e.type) {
    case "tap": return s.kind === "idle" || s.kind === "refused" || s.kind === "empty" ? { kind: "asking" } : s
    case "granted": return s.kind === "asking" ? { kind: "recording", words: "", interim: "" } : s
    case "denied": return s.kind === "asking" ? { kind: "refused" } : s
    case "heard": return s.kind === "recording" ? { kind: "recording", words: e.words, interim: e.interim } : s
    // no words caught by now: the recording is written out before the box is filled
    case "done": return s.kind === "recording" ? { kind: "finishing", writing: !`${s.words} ${s.interim}`.trim() } : s
    case "finished": return s.kind === "finishing" ? IDLE : s
    case "empty": return s.kind === "finishing" ? { kind: "empty" } : s
    case "cancel": return s.kind === "idle" ? s : IDLE
    case "dismiss": return s.kind === "refused" || s.kind === "empty" ? IDLE : s
  }
}

/** The words Done puts in the box: what was final, then what was still being heard. */
export const wordsOf = (s: Extract<VoiceState, { kind: "recording" }>) => `${s.words} ${s.interim}`.trim()

/** The words a Done adds to the box, kept apart from what is already typed there by one space. */
export const addWords = (typed: string, words: string) => {
  const w = words.trim()
  return w ? (typed.trim() ? `${typed.trimEnd()} ${w}` : w) : typed
}
