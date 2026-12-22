// Draws one widget by its type. Unknown type, props that do not fit, or a crash inside a view: a plain line, never a broken screen.
import { Component, useEffect, type ErrorInfo, type ReactNode } from "react"
import { SCHEMAS } from "./schemas"
import { fits, parse } from "./parse"
import { reportFallback, whyNot, type Why } from "./fallback"
import type { WidgetAct, WidgetBuild, WidgetCanvas, WidgetSpec, WidgetView } from "./types"

const mods = Object.entries(import.meta.glob<{ default: WidgetView<any>; Canvas?: WidgetCanvas<any>; useBuild?: WidgetBuild<any> }>("./kit/*/view.tsx", { eager: true }))
const views = Object.fromEntries(mods.map(([p, m]) => [p.split("/")[2], m.default]))
const canvases = Object.fromEntries(mods.flatMap(([p, m]) => (m.Canvas ? [[p.split("/")[2], m.Canvas]] : [])))
const builds = Object.fromEntries(mods.flatMap(([p, m]) => (m.useBuild ? [[p.split("/")[2], m.useBuild]] : [])))
const schemas = Object.fromEntries(SCHEMAS.map(s => [s.type, s]))

type Report = { spec: WidgetSpec; why: { why: Why; missing?: string[]; wrong?: string[]; error?: string } }
/** "This part could not be shown." With `report`, it also tells the crash log why, once (P154: a run's card fell back on live
 *  and nothing said which or why). */
export function Fallback({ report }: { report?: Report }) {
  useEffect(() => { if (report) reportFallback(report.spec, report.why) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return <p className="text-sm text-muted-foreground italic">This part could not be shown.</p>
}

class Guard extends Component<{ children: ReactNode; spec?: WidgetSpec }, { bad: boolean }> {
  state = { bad: false }
  static getDerivedStateFromError() { return { bad: true } }
  // the error's name and first line (React's own words, such as "Objects are not valid as a React child (found: object with keys
  // {name, email})": keys, never values) and the shape of the props
  componentDidCatch(err: Error, _info: ErrorInfo) { if (this.props.spec) reportFallback(this.props.spec, { why: "crashed", error: `${err?.name ?? "Error"}: ${String(err?.message ?? "").split("\n")[0]}` }) }
  render() { return this.state.bad ? <Fallback /> : this.props.children }
}

export function Widget({ spec, act }: { spec: WidgetSpec; act: WidgetAct }) {
  const View = views[spec.type], schema = schemas[spec.type]
  if (!View || !schema || !fits(schema, spec.props)) return <Fallback report={{ spec, why: whyNot(spec, View ? schema : undefined) ?? { why: "unknown type" } }} />
  return <Guard spec={spec}><View props={spec.props} act={act} /></Guard>
}

/** The first widget in an AI answer whose kit entry has a Canvas and whose props fit; null when none. */
export function canvasOf(content: string): WidgetSpec | null {
  for (const p of parse(content)) if ("widget" in p && canvases[p.widget.type] && schemas[p.widget.type] && fits(schemas[p.widget.type], p.widget.props)) return p.widget
  return null
}

/** The large view of a widget (Chief's chat shows it right of the chat on desktop). */
export function Canvas({ spec }: { spec: WidgetSpec }) {
  const C = canvases[spec.type]
  return C ? <Guard><C props={spec.props} /></Guard> : null
}

/** The latest build widget in a chat's answers (newest last), or null: the one that decides build mode. */
export function buildOf(answers: string[]): WidgetSpec | null {
  for (let i = answers.length - 1; i >= 0; i--) {
    const found = parse(answers[i]).filter(p => "widget" in p).map(p => (p as { widget: WidgetSpec }).widget)
      .filter(w => builds[w.type] && schemas[w.type] && fits(schemas[w.type], w.props)).at(-1)
    if (found) return found
  }
  return null
}

/** Runs a build widget's `useBuild` and reports whether its build is open. Renders nothing. */
export function BuildWatch({ spec, onOpen }: { spec: WidgetSpec; onOpen: (open: boolean) => void }) {
  return <Guard><Watch use={builds[spec.type]} props={spec.props} onOpen={onOpen} /></Guard>
}
function Watch({ use, props, onOpen }: { use?: WidgetBuild<any>; props: Record<string, unknown>; onOpen: (open: boolean) => void }) {
  const open = use ? use(props) : false
  useEffect(() => { onOpen(open) }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onOpen(false), []) // eslint-disable-line react-hooks/exhaustive-deps
  return null
}

/** True when this widget type has a Canvas. */
export const hasCanvas = (type: string) => !!canvases[type]
