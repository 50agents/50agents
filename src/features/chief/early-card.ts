// An app build's card drawn while Captain still works (apps 1d-1 live check, 26 Nov: the questions showed only when the
// whole turn ended, 10 to 20 s after build_app had answered). Pure and client-safe: reads the tool results the live
// events carry, as the browser's live view and the pages opened are read.
import { parse } from "@/widgets/parse"
import type { WidgetSpec } from "@/widgets/types"

/** Widgets a tool answers that may show before the turn ends: an app build's card (its questions, then its plan). */
export const EARLY = new Set(["app_build"])

/** The widget block of a tool's answer (its `show`, the kit's widget text) when its type may show early. */
export function earlyCard(result: unknown[] | undefined): string | undefined {
  for (const r of result ?? []) {
    try {
      const show = JSON.parse((r as { content?: string }).content ?? "")?.show
      if (typeof show !== "string" || !show.includes("```widget")) continue
      const w = parse(show).find(p => "widget" in p) as { widget: WidgetSpec } | undefined
      if (w && EARLY.has(w.widget.type)) return show
    } catch { /* not JSON */ }
  }
}
