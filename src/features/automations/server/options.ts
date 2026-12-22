// One field's options from the person's account, for the set-up cards (20 Nov): viaSocket's own listOptions, with what is
// chosen so far on the card (a tab needs its spreadsheet). Answers plain words when it cannot list them, never throws.
import { authFor } from "@/features/connections/server"
import { workspace } from "@/server/viasocket"
import { appInfo, authOf } from "./design"

export type Option = { label: string; value: unknown; about?: string }
export type Options = { options: Option[]; more: boolean; error?: string }

const LIMIT = 15_000
const cache = new Map<string, { at: number; got: Options }>()

/** Dotted keys ("destination.channel_id") as viaSocket's inputData has them: nested. */
export function nested(flat: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(flat)) {
    const keys = k.split(".")
    let at = out
    for (const x of keys.slice(0, -1)) at = (at[x] && typeof at[x] === "object" ? at[x] : (at[x] = {})) as Record<string, unknown>
    at[keys.at(-1)!] = v
  }
  return out
}

/** Row 1 holds data, not column names: an email address, a link or a date is never a column name (P159: the picker labelled
 *  the columns "Ava Thompson" and "ava.thompson@example.com", two days running, and the plan said "under Ava Thompson").
 *  viaSocket lists Sheets' columns from row 1 when "first row contains column name" is Yes (its default), whatever row 1 is.
 *  A name next to a name ("Ava Thompson") cannot be told from a header, so one data value in the row is what gives it away. */
// an email, a link, a date, a phone number (7 or more digits, with the usual + - ( ) and spaces), an amount with a currency sign,
// a percentage: values a person types in a row, never what they call a column (P159 flag 3, 1 Dec)
const DATA = [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, /^https?:\/\//i, /^\d{4}-\d{1,2}-\d{1,2}/, /^\d{1,2}[/.]\d{1,2}[/.]\d{2,4}$/,
  /^\+?[\d\s().-]{7,}$/, /^[$€£₹]\s?\d[\d,.]*$/, /^\d[\d,.]*\s?[$€£₹%]$/]
export const rowOneIsData = (labels: string[]) => labels.some(l => DATA.some(r => r.test(l.trim())))
/** Sheets' lists read from row 1: the add-row step's Columns, and the new-row start's unique and watched columns (P159 flag 4). */
const COLUMN_LISTS = new Set(["column_selected", "unique_field", "watch_fields"])
export const ROW_ONE_DATA = "Row 1 of this tab looks like data. Add column names above it, or pick another tab."
/** Sheets' Columns, when its labels are the values of a data row: no list, and why (never the values as names). Null otherwise. */
export function columnsAreData(app: string, field: string, chosen: Record<string, unknown>, options: Option[]): string | null {
  if (!/sheets/i.test(app) || !COLUMN_LISTS.has(field)) return null
  const byName = chosen.column_key !== false && chosen.column_key !== "false"
  return byName && rowOneIsData(options.map(o => o.label)) ? ROW_ONE_DATA : null
}

/** The lists kept for a minute are forgotten (a column was just added, so the tab's list is out of date). */
export const forgetOptions = () => cache.clear()

export async function optionsFor(app: string, key: string, field: string, chosen: Record<string, unknown>, search?: string, owner?: string): Promise<Options> {
  const k = JSON.stringify([app, key, field, chosen, search ?? "", owner ? authFor(app, owner) : ""])
  const hit = cache.get(k)
  if (hit && Date.now() - hit.at < 60_000) return hit.got
  const info = await appInfo(app).catch(() => null)
  if (!info) return { options: [], more: false, error: `${app} was not found.` }
  const auth = await authOf(info.slug, info.serviceId, { planning: true, agent: owner }).catch(() => null)
  if (!auth) return { options: [], more: false, error: `Connect ${info.name} first.` }
  try {
    const o = await Promise.race([
      workspace().listOptions(info.slug, key, { fieldKey: field, authId: auth, existingFields: nested(chosen), ...(search ? { search } : {}) }),
      new Promise<never>((_, no) => setTimeout(() => no(new Error("took too long")), LIMIT).unref?.()),
    ]) as { options?: unknown[]; hasMore?: boolean; paginate?: unknown; message?: string }
    const options = (o.options ?? []).slice(0, 200).map(x => {
      const r = x as { label?: unknown; value?: unknown; description?: unknown; subtitle?: unknown }
      const about = r.description ?? r.subtitle
      return { label: String(r.label ?? r.value ?? ""), value: r.value, ...(about ? { about: String(about).slice(0, 120) } : {}) }
    }).filter(x => x.label)
    const data = columnsAreData(app, field, chosen, options)
    if (data) return { options: [], more: false, error: data } // not kept: a header row added a moment later shows at once
    const got: Options = { options, more: !!(o.hasMore ?? o.paginate), ...(!options.length && o.message ? { error: String(o.message).slice(0, 160) } : {}) }
    cache.set(k, { at: Date.now(), got })
    return got
  } catch (err) {
    const m = String((err as Error).message)
    // viaSocket answers 404 when a field it waits on is still empty: say so plainly
    return { options: [], more: false, error: /404|not found/i.test(m) ? "Choose the fields above first." : `It could not list these: ${m.slice(0, 120)}` }
  }
}
