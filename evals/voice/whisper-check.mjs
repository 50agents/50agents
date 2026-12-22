// Which on-device Whisper (multilingual) is small enough and good enough. Reads the wav files `make-audio.sh` makes.
// Usage: node evals/voice/whisper-check.mjs <audio dir> <model id> [dtype]   (Node's onnxruntime: the browser is slower, see the receipt for its numbers)
import fs from "node:fs"
import path from "node:path"
import { pipeline, env } from "@huggingface/transformers"
const [dir, model, dtype = "q8"] = process.argv.slice(2)
const LANG = { en: "en", en2: "en", hi: "hi", hing: "hi" } // the language Whisper is told (transformers.js does not detect it by itself)
env.cacheDir = path.join(dir, ".hf-cache")
const wav = f => { const b = fs.readFileSync(f), n = (b.length - 44) / 2, a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = b.readInt16LE(44 + i * 2) / 32768; return a }
let t0 = performance.now()
const asr = await pipeline("automatic-speech-recognition", model, { dtype })
const load = Math.round(performance.now() - t0)
console.log(JSON.stringify({ model, dtype, loadMs: load }))
for (const f of fs.readdirSync(dir).filter(x => x.endsWith(".wav")).sort()) {
  const audio = wav(path.join(dir, f)); t0 = performance.now()
  const out = await asr(audio, { task: "transcribe", language: LANG[f.replace(".wav", "")] })
  console.log(JSON.stringify({ file: f, said: fs.readFileSync(path.join(dir, f.replace(".wav", ".txt")), "utf8").trim(), heard: out.text.trim(), ms: Math.round(performance.now() - t0) }))
}
