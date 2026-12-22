// X2b and P144: when a plan card in Captain's chat may say it in a line because its plan is open beside the chat.
// The rule: a card never goes short while what the short line would hide holds anything waiting on the person (a pick, a
// question, a form, an approval). Live, 30 Nov: an automation plan's own card held its set-up pick, the short card hid it,
// the panel said "One pick waits on you, in the chat", and nobody could go on. What stays in a short card (Build it, Try it
// first, a name box) is never hidden. Pure, tested in short.test.ts.
export type ShortIn = {
  /** the panel beside Captain's chat shows this plan's own Canvas */
  beside: boolean
  /** the plan is open (not built, dropped or replaced) */
  open: boolean
  /** its thing is being built */
  building: boolean
  /** the part a short card hides holds, or may hold, something waiting on the person (a kind's own card body with
   *  set-up picks, a planning question, a form): when in doubt, true */
  holdsAsk: boolean
}
export const goesShort = ({ beside, open, building, holdsAsk }: ShortIn) => beside && open && !building && !holdsAsk
