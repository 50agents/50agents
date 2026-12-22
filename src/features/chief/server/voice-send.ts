// A voice note is sent as its words, on Captain's own model (D385, manager 30 Nov): viaSocket's AI reads no audio (rowl9xpcky6q), and /send used to
// route any message with audio to gemini, which answered nothing ("No answer came back"). The words are in the message (the box was filled with them
// before the person sent); the recording stays stored and shown with its play button, but is not attached to the AI call. Pure, so it is tested.
const VOICE = /^\[Voice note(?:: (f-[0-9a-f-]+))?\]$/gm
const FILE = /^\[Attached file: .+\]$/gm
const FENCED = /```file [^\n]*\n[\s\S]*?```/g

/** The ids of the recordings a message names as voice notes. */
export const voiceIdsOf = (message: string): Set<string> => new Set([...message.matchAll(VOICE)].flatMap(m => (m[1] ? [m[1]] : [])))

/** The files that go to the AI (the voice notes' recordings do not) and whether the message is a voice note with nothing else in it. */
export function forAI(message: string, fileIds: readonly string[]): { files: string[]; wordless: boolean } {
  const voice = voiceIdsOf(message)
  const hasVoice = voice.size > 0 || [...message.matchAll(VOICE)].length > 0
  const rest = message.replace(VOICE, "").replace(FILE, "").replace(FENCED, "").trim()
  return { files: fileIds.filter(id => !voice.has(id)), wordless: hasVoice && !rest }
}
