// Splits an AI answer into text and widgets. Widgets come as fenced ```widget blocks holding {"type","props"}.
// Survives bad output: a block that is not valid JSON becomes a "broken" part; an unclosed block at the end is dropped.
import type { WidgetSpec, WidgetSchema } from "./types"

/** `broken`: not drawable; `why` and `size` say why for the crash log (P154), never the text. */
export type Part = { text: string } | { widget: WidgetSpec } | { broken: true; why?: string; size?: number }

export function parse(content: string): Part[] {
  const parts: Part[] = []
  const re = /```widget[^\n]*\n([\s\S]*?)```/g
  let at = 0
  for (let m; (m = re.exec(content)); at = re.lastIndex) {
    push(parts, content.slice(at, m.index))
    try {
      const w = parseLoose(m[1]) as { type?: unknown; props?: Record<string, unknown> } | null
      parts.push(w && typeof w.type === "string" && w.props && typeof w.props === "object" ? { widget: { type: w.type, props: w.props } }
        : { broken: true, why: !w || typeof w !== "object" ? "not an object" : typeof w.type !== "string" ? "no type" : "no props", size: m[1].length })
    } catch (err) { parts.push({ broken: true, why: badJson(err), size: m[1].length }) }
  }
  push(parts, content.slice(at).replace(/```widget[\s\S]*$/, ""))
  return parts
}
/** P154: what went wrong in a block, for the crash log: the error's kind and position only. JSON.parse quotes a piece of the
 *  input in its message ("Unexpected token '}', "{"type"…" is not valid JSON"), and that piece can be an email subject. */
export function badJson(err: unknown): string {
  const msg = String((err as Error)?.message ?? "")
  const pos = msg.match(/position (\d+)/)?.[1]
  return `bad JSON: ${msg.split('"')[0].replace(/[,:\s]+$/, "").slice(0, 80)}${pos ? ` at ${pos}` : ""}`
}

/** JSON.parse, and if that fails once more with the brackets the model got wrong mended:
 * a missing "]" or "}" before a closer, or at the end (gpt-5.6-luna drops them). */
export function parseLoose(raw: string): unknown {
  try { return JSON.parse(raw) } catch (err) {
    const want: string[] = []
    let out = "", str = false
    for (let i = 0; i < raw.length; i++) {
      const c = raw[i]
      if (str) { out += c; if (c === "\\") out += raw[++i] ?? ""; else if (c === '"') str = false; continue }
      if (c === '"') str = true
      else if (c === "{" || c === "[") want.push(c === "{" ? "}" : "]")
      else if (c === "}" || c === "]") {
        while (want.length && want.at(-1) !== c) out += want.pop() // close what the model left open first
        want.pop()
      }
      out += c
    }
    if (str) throw err
    return JSON.parse(out.trimEnd() + want.reverse().join(""))
  }
}
/** A markdown table ("| a | b |" lines with a "|---|" line second) as table props; anything else gives null. */
export function mdTable(block: string): { columns: string[]; rows: string[][] } | null {
  const lines = block.trim().split("\n").map(l => l.trim())
  if (lines.length < 2 || !lines.every(l => l.startsWith("|")) || !/^\|[\s:|-]+\|?$/.test(lines[1]) || !lines[1].includes("-")) return null
  const cells = (l: string) => l.replace(/^\|/, "").replace(/\|$/, "").split("|").map(c => c.trim())
  return { columns: cells(lines[0]), rows: lines.slice(2).map(cells) }
}
const push = (parts: Part[], t: string) => { if (t.trim()) parts.push({ text: t.trim() }) }

/** True when the props have every required key, and arrays where the schema says array. Enough to keep a view from crashing. */
export function fits(schema: WidgetSchema, props: Record<string, unknown>): boolean {
  const s = schema.props as { required?: string[]; properties?: Record<string, { type?: string }> }
  if (!(s.required ?? []).every(k => props[k] != null)) return false
  return Object.entries(s.properties ?? {}).every(([k, p]) => props[k] == null || p.type !== "array" || Array.isArray(props[k]))
}
