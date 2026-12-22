// The same on-device code the worker runs (voice/whisper-core.ts), on the real speech files `make-audio.sh` makes, in Node.
// Usage: npx tsx evals/voice/words-check.mts <audio dir>
import fs from "node:fs"
import path from "node:path"
import { env } from "@huggingface/transformers"
import { loadModel, writeOut, MODEL } from "../../src/features/chief/voice/whisper-core.ts"
const dir = process.argv[2]
env.cacheDir = path.join(dir, ".hf-cache")
const wav = (f: string) => { const b = fs.readFileSync(f), n = (b.length - 44) / 2, a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = b.readInt16LE(44 + i * 2) / 32768; return a }
let t0 = performance.now()
const asr = await loadModel(undefined, "cpu")
console.log(JSON.stringify({ model: MODEL, loadMs: Math.round(performance.now() - t0) }))
for (const f of fs.readdirSync(dir).filter(x => x.endsWith(".wav")).sort()) {
  t0 = performance.now()
  const r = await writeOut(asr, wav(path.join(dir, f)))
  console.log(JSON.stringify({ file: f, said: fs.readFileSync(path.join(dir, f.replace(".wav", ".txt")), "utf8").trim(), heard: r.text, language: r.language, ms: Math.round(performance.now() - t0) }))
}
// silence and noise must come back as no words
for (const [name, a] of [["silence", new Float32Array(16000 * 3)], ["hiss", Float32Array.from({ length: 16000 * 3 }, () => (Math.random() - 0.5) * 0.02)]] as const) {
  t0 = performance.now(); const r = await writeOut(asr, a)
  console.log(JSON.stringify({ file: name, heard: r.text, language: r.language, ms: Math.round(performance.now() - t0) }))
}
