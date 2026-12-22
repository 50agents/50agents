// Joining one answer's question cards into one message (D363, X1): pure, so it is tested without a screen.

/** What one card has so far: how many of its questions are answered, out of how many, and its answer as message lines. */
export type Part = { done: number; total: number; text: string }

/** Joins the parts in card order: the message the AI gets, and the count shown beside Send. */
export function joinParts(parts: Record<number, Part>): Part {
  const list = Object.entries(parts).sort(([a], [b]) => Number(a) - Number(b)).map(([, p]) => p)
  return { done: list.reduce((n, p) => n + p.done, 0), total: list.reduce((n, p) => n + p.total, 0), text: list.map(p => p.text).filter(Boolean).join("\n") }
}
