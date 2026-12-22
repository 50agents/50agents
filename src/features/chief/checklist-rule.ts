// When the chat's checklist shows (Captain step 8, D329), no React (tested in checklist.test.ts).
export type ChecklistAsk = { id: string; title: string; status: "open" | "waiting" | "working" | "parked" | "done" | "dropped"; link?: string }
/** Shown only with 2+ asks (dropped ones left out) and at least one not done. */
export const showsChecklist = (asks: ChecklistAsk[]) => { const kept = asks.filter(a => a.status !== "dropped"); return kept.length >= 2 && kept.some(a => a.status !== "done") }
