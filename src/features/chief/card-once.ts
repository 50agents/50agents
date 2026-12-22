// A live card shown in several answers draws once, in the latest (apps 1d-1 live check, 26 Nov: an app build's
// `app_build` card came back with every build_app turn, and since each copy reads the same build, the chat showed the
// Blueprint twice). Pure and client-safe: the chat passes each message's content and gets, per widget, whether it is the
// latest copy. A widget is "the same" when its type and props are the same (an agent card for another version is not).
import { parse } from "@/widgets/parse"
import type { WidgetSpec } from "@/widgets/types"

export const cardKey = (w: WidgetSpec) => `${w.type}:${JSON.stringify(w.props ?? {})}`

/** For each card key, the index of the last message (among `contents`) that shows it. */
export function latestCards(contents: (string | null)[]): Map<string, number> {
  const last = new Map<string, number>()
  contents.forEach((c, i) => { if (!c) return; for (const p of parse(c)) if ("widget" in p) last.set(cardKey(p.widget), i) })
  return last
}

/** Whether message `i` should draw this card in full (it is the latest copy), else fold it to a quiet line. */
export const drawsCard = (last: Map<string, number>, i: number, w: WidgetSpec) => (last.get(cardKey(w)) ?? i) === i
