// Word error rate for the voice words: `node evals/voice/wer.mjs "<reference>" "<heard>"`, or imported (`wer`). Lowercase, punctuation out, words by space.
// Edit distance over words, divided by the reference's words. A different script from the reference (Latin heard for Devanagari said) is not comparable: `null`.
const norm = s => s.toLowerCase().replace(/[.,!?;:"'’।()\-]/g, " ").split(/\s+/).filter(Boolean)
const script = s => (/[ऀ-ॿ]/.test(s) ? "deva" : /[؀-ۿ]/.test(s) ? "arab" : /[A-Za-z]/.test(s) ? "latin" : "none")
export function wer(ref, hyp) {
  const r = norm(ref), h = norm(hyp)
  if (!r.length) return null
  const d = Array.from({ length: r.length + 1 }, (_, i) => [i, ...Array(h.length).fill(0)])
  for (let j = 1; j <= h.length; j++) d[0][j] = j
  for (let i = 1; i <= r.length; i++) for (let j = 1; j <= h.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (r[i - 1] === h[j - 1] ? 0 : 1))
  return d[r.length][h.length] / r.length
}
/** The WER, or null when the heard words are in another script than the reference (Hinglish said in Devanagari and written in Latin, say). */
export const werSameScript = (ref, hyp) => (script(ref) === script(hyp) || (script(ref) === "deva" && script(hyp) === "deva") ? wer(ref, hyp) : null)
if (process.argv[1]?.endsWith("wer.mjs") && process.argv[2] !== undefined) console.log(wer(process.argv[2], process.argv[3] ?? ""))
