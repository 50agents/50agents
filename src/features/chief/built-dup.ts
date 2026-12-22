// P175 (2 Dec): the screen's own "<name> is built." line (made when Build it finishes) must not show beside the server's
// kept line for the same piece. A two-part system builds both parts close together: the first step's server line then
// covers both, the second step is skipped with nothing noted, and the screen's own line for part 2 stayed beside it.
const plain = (name: string) => name.replace(/[\s"`[\]{}<>]+/g, " ").trim().slice(0, 60) || "It"

/** The name in a screen-made built line ("<name> is built.\n\n```widget…"), or null when it is not one. */
export function ownBuiltName(content: string): string | null {
  const m = /^(.+?) is built\.(?:\s|$)/.exec(content)
  return m ? plain(m[1]) : null
}

/** Whether the saved chat already holds the server's built line for this screen-made one. */
export function savedHasBuilt(content: string, saved: { role: string; content: string; kind?: string | null }[]): boolean {
  const name = ownBuiltName(content)
  return !!name && saved.some(m => m.role === "note" && m.kind === "built" && m.content.startsWith(`${name} is built`))
}
