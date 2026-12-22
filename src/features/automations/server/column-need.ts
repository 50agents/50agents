// A column the words need and the sheet lacks (P164, 1 Dec, manager's call A). A leave log whose words say to log the employee's
// email, in a tab with Employee name, Start date, End date, Status and Notified, can never pass its check, however the entry
// looks: the build spent three tests (116 credits) on it and then asked the person to reset our test limit. The need is found
// before any test; the person is asked once, on the plan's card, and on Yes the column is added (a write they approved) and
// the plan carries on. Pure, tested in column-need.test.ts.
import type { Step } from "./plan"

/** The three answers on the question, exactly as they are tapped. */
export const COL_YES = "Yes, add it"
export const COL_OTHER = "Pick another tab"
export const COL_SKIP = "Log without it"

const ADDS = /^(Add_New_Row|Add_Multiple_Rows)/i
const WORD = /\be-?mails?\b/i
/** "email" as someone's address, not an email itself: "the employee's email", "their email", "email address" (C02, D410 gate
 *  run: "Add billing email details to the Billing sheet" logs an email that came in, and was asked for an email column). */
export const ADDRESS = /\b(\w+['\u2019]s|their|his|her|sender|requester|client|customer|employee|contact|lead|person|user)\s+e-?mails?\b|\be-?mails?\s+(address(es)?|ids?)\b/i

export type ColumnNeed = { step: string; header: string; kind: "email" }

/** The new column's header: the sheet's own naming ("Employee name" gives "Employee email"), else "Email". */
export function headerFor(labels: string[]): string {
  const named = labels.find(l => /\bname$/i.test(l.trim()) && l.trim().split(/\s+/).length > 1)
  return named ? named.trim().replace(/\bname$/i, m => (m === m.toUpperCase() ? "EMAIL" : m[0] === "N" ? "Email" : "email")) : "Email"
}

/** What a row-adding step in a Sheets tab needs and the tab lacks. `labels` are the tab's column names. A column the step fills
 *  that the tab lacks counts first; else only the step's own words (its `say`), so a step that sends an email in a plan that also logs rows is not read as logging one. */
/** `mail`: the plan starts on or reads an email, so "email" in a step's words is that email unless it reads as an address. */
export function columnNeed(step: Step, labels: string[], mail = false): ColumnNeed | null {
  if (step.type !== "action" || !/sheets/i.test(step.app) || !ADDS.test(step.action)) return null
  const have = new Set(labels.map(l => l.trim().toLowerCase()))
  // a column it fills that the tab does not have (rerun 4: the plan already filled "Employee email", so the check saw nothing
  // to ask about, the test held the write and could not tell, and the question came only after a failed test)
  const filled = Object.keys(step.fields ?? {}).map(k => /^column_name\.(.+)$/.exec(k)?.[1]?.trim() ?? "").filter(Boolean)
  const gone = filled.find(c => /mail/i.test(c) && !have.has(c.toLowerCase()))
  if (gone) return { step: step.name, header: gone, kind: "email" }
  if (filled.some(c => /mail/i.test(c))) return null // it fills one the tab has
  if (!(mail ? ADDRESS : WORD).test(step.say)) return null
  if (labels.some(l => /mail/i.test(l))) return null
  return { step: step.name, header: headerFor(labels), kind: "email" }
}

/** The question on the plan's card: what is missing, then the three taps. */
export const columnQuestion = (tab: string, header: string) => `"${tab}" has no email column. Add an "${header}" column to it?\n- ${COL_YES}\n- ${COL_OTHER}\n- ${COL_SKIP}`
