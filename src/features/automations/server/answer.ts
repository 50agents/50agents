// What an answer to a send that asked first means (pure, tested in answer.test.ts): send it, the person declined it
// (we write the receipt), or it was dismissed (Needs you writes its own "Dismissed" receipt, so we write nothing).
export type AnswerMeaning = "send" | "declined" | "dismissed"
export const meaningOf = (choice: string): AnswerMeaning => (choice === "approve" ? "send" : choice === "dismissed" ? "dismissed" : "declined")

/** An approval tapped while the workspace is out of credits: refused, with the words the card shows, and the item
 *  stays open (Needs you reopens it when onNeed throws). Decline and Dismiss still work. */
export const OUT_OF_CREDITS = "Out of credits. Add credits in Settings, then approve."
export const refusalOf = (meaning: AnswerMeaning, blockedReason: string | null) => (meaning === "send" && blockedReason ? OUT_OF_CREDITS : null)
