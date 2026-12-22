// Cost step A (D346, product/specs/captain-cost.md): how big each part of Captain's call is, in characters, per answer.
// Every Captain message starts with one uncached call of about 12,700 tokens (live, 27 Nov); this says which parts of it
// are ours (the prompt's sections and the tool definitions) so the trims (steps C and D) work from numbers. Sizes only:
// never any of the text, so the trace and its log line hold nothing the person or the workspace wrote.

/** The parts of "This message" and the rest that `chiefCall` joins, as `fitPrompt` last built them. */
export type SizedParts = { more: string; live: string; state: string; said: string; stopped: string; ledger: string; id: string; elsewhere?: string; ways?: string; mine?: string }

export type PromptSizes = {
  /** The whole prompt as sent. */
  total: number
  /** Captain's core rules (with the ledger rules), before the widget list. */
  core: number
  /** The widget kit's list. */
  widgets: number
  /** Every module's prompt together ("The workspace now"), and each one kept, by feature id. */
  modules: number
  byModule: Record<string, number>
  /** The "More tools" list, and each part of "This message" and after. */
  more: number; live: number; mine: number; state: number; elsewhere: number; ways: number; said: number; stopped: number; ledger: number; id: number
  /** What the model reads of the tool definitions (name, description, fields, as JSON; never the url or headers), and the person's message. */
  tools: number
  message: number
}

const WIDGETS = "Widgets: put each in its own fenced block"
const WORKSPACE = "\n\nThe workspace now:\n"
const len = (s?: string | null) => (s ? s.length : 0)
/** What the model reads of the tools: each one's name, description and fields (its address and headers stay with viaSocket). */
const modelSees = (tools: unknown[]) =>
  JSON.stringify(tools.map(t => { const x = t as { name?: unknown; description?: unknown; fields?: unknown }; return { name: x.name, description: x.description, fields: x.fields } })).length

/**
 * Sizes for one call. `base` is `chiefPrompt(lent, …)` as sent (core, widgets, then the modules' prompts); `lent` is the
 * modules' text in it; `sections` are each module's prompt, and a module counts only if its text is in `lent` (a module
 * `fitPrompt` dropped to fit is left out of `byModule`).
 */
export function promptSizes(o: { prompt: string; base: string; lent: string; parts: SizedParts; sections: { id: string; text: string }[]; tools: unknown[]; message: string }): PromptSizes {
  const { base, lent, parts } = o
  const at = base.indexOf(WORKSPACE), widgetsAt = base.indexOf(WIDGETS)
  const head = at >= 0 ? at : base.length // core and widgets
  const core = widgetsAt >= 0 && widgetsAt < head ? widgetsAt : head
  const byModule: Record<string, number> = {}
  for (const s of o.sections) if (s.text && lent.includes(s.text)) byModule[s.id] = s.text.length
  return {
    total: o.prompt.length, core, widgets: head - core, modules: at >= 0 ? base.length - at : 0, byModule,
    more: len(parts.more), live: len(parts.live), mine: len(parts.mine), state: len(parts.state), elsewhere: len(parts.elsewhere), ways: len(parts.ways),
    said: len(parts.said), stopped: len(parts.stopped), ledger: len(parts.ledger), id: len(parts.id),
    tools: modelSees(o.tools), message: o.message.length,
  }
}
