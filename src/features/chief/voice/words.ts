// What comes out of the on-device Whisper, made safe to put in a person's box. Pure, so it is tested without the model.

/** Whisper's habits on silence and noise: bracketed sounds, a lone "you", repeated filler. */
function cleaned(text: string): string {
  const t = text.replace(/\[[^\]]*\]|\([^)]*\)|♪+/g, " ").replace(/\s+/g, " ").trim()
  return /^(you|thank you\.?|thanks for watching\.?|\.+)$/i.test(t) ? "" : t
}

const LATIN = /[A-Za-z]/, DEVANAGARI = /[ऀ-ॿ]/
/** Letters outside what the language is written in here: English in Latin letters; Hindi in Latin (Hinglish) or Devanagari. */
const WRONG = /[؀-ۿݐ-ݿ஀-௿ఀ-೿ഀ-ൿঀ-৿਀-੿઀-૿଀-୿一-鿿぀-ヿ가-힯Ѐ-ӿͰ-Ͽ]/

export type Why = "empty" | "silence habit" | "wrong script" | "mixed scripts" | "devanagari for english"

/** What to do with the model's text: the words to use ("" when none are worth using) and, when it was dropped, why. "" means "couldn't catch that". The
 *  base model writes bad Hindi (Urdu or Tamil letters, or two scripts in a line), which would put nonsense in the person's message. */
export function judge(text: string, language: string): { text: string; why?: Why } {
  const t = cleaned(text)
  if (!t) return { text: "", why: text.trim() ? "silence habit" : "empty" }
  if (WRONG.test(t)) return { text: "", why: "wrong script" }
  if (language === "en" && DEVANAGARI.test(t)) return { text: "", why: "devanagari for english" }
  if (DEVANAGARI.test(t) && LATIN.test(t.replace(/\b(WhatsApp|Gmail|Slack|Google|invoice|reminder|email)\b/gi, ""))) return { text: "", why: "mixed scripts" } // two scripts in one line: the model lost the thread
  return { text: t }
}
export const usable = (text: string, language: string) => judge(text, language).text

/** How many letters of each script a text has: the shape of what was dropped, never the words (for the crash log). */
export function scriptsOf(text: string): Record<string, number> {
  const out: Record<string, number> = {}
  const add = (k: string) => { out[k] = (out[k] ?? 0) + 1 }
  for (const ch of text) {
    if (/[A-Za-z]/.test(ch)) add("latin")
    else if (/[\u0900-\u097F]/.test(ch)) add("devanagari")
    else if (/[\u0600-\u06FF\u0750-\u077F]/.test(ch)) add("arabic")
    else if (/[\u0B80-\u0BFF]/.test(ch)) add("tamil")
    else if (/[\u0980-\u09FF\u0A00-\u0A7F\u0A80-\u0AFF\u0B00-\u0B7F\u0C00-\u0C7F\u0C80-\u0CFF\u0D00-\u0D7F]/.test(ch)) add("other indic")
    else if (/\p{L}/u.test(ch)) add("other")
  }
  return out
}
