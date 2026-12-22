// The models an AI agent can run on, from viaSocket's AI page (https://viasocket.com/docs/ai.md?format=sdk, its model
// table, read 13 Nov 2026; names exactly as written there). New agents run on gpt-6-luna, the cheap tier (// "the model should just choose GPT ... 6 Luna for the agents that we create"); the person or Captain can change it.
// Left out: claude-opus-5-5 (ignores json_schema, which its chat needs) and gpt-5-nano (17 to 42 s an answer).
export type AgentModel = { id: string; service: "openai" | "anthropic" | "gemini"; label: string; note: string }
export const MODELS: AgentModel[] = [
  { id: "gpt-6-luna", service: "openai", label: "GPT 6 Luna", note: "Fast and cheapest. The default." },
  { id: "gpt-5.6-luna", service: "openai", label: "GPT 5.6 Luna", note: "A little dearer than 6 Luna, better judgement." },
  { id: "claude-haiku-5-5", service: "anthropic", label: "Claude Haiku 5.5", note: "Fast and cheap." },
  { id: "gemini-3.8-flash", service: "gemini", label: "Gemini 3.8 Flash", note: "Mid price, for when the cheap ones slip." },
  { id: "gpt-6.1-terra", service: "openai", label: "GPT 6.1 Terra", note: "Mid price, good with many tools." },
  { id: "claude-sonnet-5-5", service: "anthropic", label: "Claude Sonnet 5.5", note: "Careful judgement, several rules at once." },
  { id: "gpt-6.1-sol", service: "openai", label: "GPT 6.1 Sol", note: "Careful judgement, several rules at once." },
  { id: "claude-fable-5-1", service: "anthropic", label: "Claude Fable 5.1", note: "Hardest work. Costs the most." },
  { id: "gpt-6-astra", service: "openai", label: "GPT 6 Astra", note: "Hardest work. Costs the most." },
]
/** What every agent made from now on runs on. */
export const DEFAULT_MODEL = "gpt-6-luna"
/** Agents made before 13 Nov kept no model and ran on Captain's; they stay on it until someone changes it. */
export const EARLIER_MODEL = "gpt-6.1-terra"
export const modelById = (id: string | null | undefined) => MODELS.find(m => m.id === id)
/** The model and service an agent's AI calls use. */
export const modelOf = (a: { model: string | null }): AgentModel => modelById(a.model) ?? modelById(EARLIER_MODEL)!
/** What Captain may pick when it drafts an AI agent (D268: "the captain can decide which one to use"). */
export const DRAFT_MODELS = ["gpt-6-luna", "gpt-5.6-luna"]
/** The model an AI agent's run moves to once when its own fails (an outage or a refusal): never a dearer tier than one step up. */
export const FALLBACK_OF: Record<string, string> = { "gpt-6-luna": "gpt-5.6-luna", "gpt-5.6-luna": "gpt-6-luna", "claude-haiku-5-5": "gpt-6-luna", "gemini-3.8-flash": "gpt-6.1-terra", "gpt-6.1-terra": "gemini-3.8-flash", "claude-sonnet-5-5": "gpt-6.1-sol", "gpt-6.1-sol": "claude-sonnet-5-5", "claude-fable-5-1": "gpt-6-astra", "gpt-6-astra": "claude-fable-5-1" }
export const fallbackFor = (id: string) => modelById(FALLBACK_OF[id])
