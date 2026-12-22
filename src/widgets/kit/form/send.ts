// What a form sends, and when it may (D363, X1): pure, so it is tested without a screen.
import { datetimeIn } from "./values"

export type Field = { name: string; label: string; kind?: string; options?: string[]; value?: string }

/** A field the person must answer before Send: a choice or a pick. Text fields stay optional, as before. */
export const needsAnswer = (f: Field) => (["select", "multiselect"].includes(f.kind ?? "") && !!f.options?.length) || ["date", "time", "datetime"].includes(f.kind ?? "")
/** The starting value: a choice field is never picked for the person; a text or a date keeps what the model gave. */
export const startValue = (f: Field) => ["select", "multiselect"].includes(f.kind ?? "") ? "" : f.kind === "datetime" ? datetimeIn(f.value ?? "") : f.value ?? ""
/** The message lines a filled form sends ("Label: value"), empty fields left out. */
export const formLines = (fields: Field[], value: (f: Field) => string) => fields.map(f => [f.label, value(f)] as const).filter(([, v]) => v?.trim()).map(([k, v]) => `${k.replace(/[?:.]+$/, "")}: ${v.trim()}`).join("\n")
