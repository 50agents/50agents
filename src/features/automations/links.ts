// Where a file the person owns can be opened (P165: "It would have been nice to have the form link here itself, same
// goes for sheets as well"), and the empty form a plan makes (the card says so and gives the link). Pure, tested in links.test.ts.
// Only ids viaSocket gave us are put into a link, and only into these addresses.
const ID = /^[A-Za-z0-9_-]{6,120}$/

/** The address that opens one picked file: a Typeform form (its editor, where the questions are), a Google Sheet or a Google Doc.
 *  Null for anything else, or for a value that is not an id (a new one the person is making). */
export function fileLink(app: string, field: string, value: unknown): string | null {
  const id = typeof value === "string" ? value.trim() : ""
  if (!ID.test(id)) return null
  const a = app.toLowerCase(), f = field.toLowerCase().replace(/[_\s-]+/g, "")
  if (a === "typeform" && f === "formid") return `https://admin.typeform.com/form/${id}/create`
  if (a === "google-sheets" && /^spreadsheet(id)?$/.test(f)) return `https://docs.google.com/spreadsheets/d/${id}/edit`
  if (a === "google-docs" && /^(document|doc)(id)?$/.test(f)) return `https://docs.google.com/document/d/${id}/edit`
  return null
}

/** The form a Typeform "Create an empty form" answered: its id, read from whichever of the usual places holds it. */
export function formIdOf(answer: unknown): string | null {
  const o = answer && typeof answer === "object" ? answer as Record<string, unknown> : null
  const nested = o?.data && typeof o.data === "object" ? o.data as Record<string, unknown> : null
  for (const v of [o?.id, o?.form_id, o?.formId, nested?.id, nested?.form_id]) if (typeof v === "string" && ID.test(v)) return v
  const m = /typeform\.com\/(?:to|form)\/([A-Za-z0-9_-]{6,120})/.exec(JSON.stringify(answer ?? ""))
  return m ? m[1] : null
}

export type MadeNote = { text: string; href?: string; label?: string }
/** What the person is told about what this build made for them: a form made through viaSocket has no questions, because no
 *  viaSocket action can add them yet (asked 1 Dec), so the note says to add them in Typeform and gives the link. */
export function madeNotes(made: { app: string; action: string; name: string; answer: unknown }[] | undefined): MadeNote[] {
  return (made ?? []).filter(m => m.app === "typeform" && /^Create_an_Empty_Form$/i.test(m.action)).map(m => {
    const id = formIdOf(m.answer), name = String(m.name ?? "").slice(0, 80) || "Your new form"
    return { text: `"${name}" has no questions yet. Add them in Typeform.`, ...(id ? { href: fileLink("typeform", "form_id", id)!, label: "Open the form" } : {}) }
  })
}
