// What a recording is called and typed (P156): always a bare audio type viaSocket can read, never empty or codec-suffixed, and a name
// with the matching extension. Pure, so it is tested without a browser.
const PREFERRED = ["audio/webm", "audio/mp4", "audio/ogg"]
const bare = (t: string) => t.split(";")[0].trim().toLowerCase()

/** The recorder type to ask for: the first the browser supports (webm, then mp4 for Safari, then ogg); "" lets the browser choose. */
export const pickType = (supported: (t: string) => boolean) => PREFERRED.find(supported) ?? ""

/** The type and extension for a finished recording, from what the recorder says it made and what its first chunk says. */
export function voiceParts(recorderType: string, chunkType = ""): { type: string; ext: string } {
  const type = [bare(recorderType), bare(chunkType)].find(t => /^audio\/[\w.+-]+$/.test(t)) ?? "audio/webm"
  const ext = type === "audio/mp4" || type === "audio/x-m4a" ? "m4a" : type === "audio/ogg" ? "ogg" : type === "audio/mpeg" ? "mp3" : type === "audio/wav" || type === "audio/x-wav" ? "wav" : "webm"
  return { type, ext }
}

/** The recording as a File, or null when nothing was recorded (an empty file is never made). */
export function voiceFile(chunks: Blob[], recorderType: string): File | null {
  const bytes = chunks.reduce((n, c) => n + c.size, 0)
  if (!bytes) return null
  const { type, ext } = voiceParts(recorderType, chunks[0]?.type)
  return new File(chunks, `Voice note.${ext}`, { type })
}

/** A recording with no words is not sent on its own (P156): the person types what was said first. */
export const needsWords = (note: unknown, said: string) => !!note && !said.trim()
