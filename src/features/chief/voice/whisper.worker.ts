// The Web Worker that holds the on-device Whisper: load once, write out recordings, never on the screen's thread.
// Messages in:  { type: "model", model } (which Whisper, once, first), { type: "prefetch" } (fetch the files into the browser cache, quietly; no model is started), { type: "load" } and { type: "write", id, audio: Float32Array (16 kHz mono) }.
// Messages out: { type: "progress", p } while the model downloads, { type: "ready" }, { type: "words", id, text, language, why?, scripts?, rawChars, ms },
// { type: "error", id?, phase: "load" | "write" | "prefetch", message, last } (`last`: the model's last load step, for the crash log).
import { env } from "@huggingface/transformers"
// by path: the package's export map does not name these two files
import wasmUrl from "../../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url"
import mjsUrl from "../../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs?url"
import { loadModel, writeOut, MODELS, type ModelName } from "./whisper-core"
import { MODEL_FILES } from "./model"

// the library, the wasm and its loader come from our own build; only the model's weights are fetched (from the Hugging Face hub, once, then cached)
env.allowLocalModels = false
env.useBrowserCache = true
// transformers.js would fetch the wasm loader and import it from a blob: URL; the live page's CSP (script-src) refuses blob: scripts, which broke the
// on-device words on live only (P156, found by the crash log, 30 Nov). Off: onnxruntime imports our own same-origin file.
env.useWasmCache = false
if (env.backends.onnx.wasm) env.backends.onnx.wasm.wasmPaths = { wasm: wasmUrl, mjs: mjsUrl }

type Asr = Awaited<ReturnType<typeof loadModel>>
let model: Promise<Asr> | null = null
const post = (m: unknown) => (self as unknown as Worker).postMessage(m)
let last = ""
let wanted: ModelName = "base"
const load = () => (model ??= loadModel(p => { last = `${p.status ?? ""} ${(p.file ?? "").split("/").pop() ?? ""}`.trim(); post({ type: "progress", p }) }, "wasm", wanted).then(m => { post({ type: "ready" }); return m }).catch(e => { model = null; throw e }))

/** Fetches the model's files into the same browser cache transformers.js reads (`env.cacheKey`, keyed by the hub URL), one at a time at low priority, and starts
 *  nothing: a download only (D385: no progress, no line, nothing shown). Files already cached are skipped; a failure stops quietly (the crash log hears of it). */
async function prefetch() {
  if (typeof caches === "undefined") return
  const cache = await caches.open(env.cacheKey), base = `${env.remoteHost}${env.remotePathTemplate.replaceAll("{model}", MODELS[wanted]).replaceAll("{revision}", "main")}`
  for (const f of MODEL_FILES) {
    const url = base + f
    if (await cache.match(url)) continue
    const r = await fetch(url, { priority: "low" } as RequestInit)
    if (!r.ok) throw new Error(`prefetch ${f}: HTTP ${r.status}`)
    await cache.put(url, r)
  }
  post({ type: "prefetched" })
}

self.onmessage = async (e: MessageEvent<{ type: "model"; model: ModelName } | { type: "prefetch" } | { type: "load" } | { type: "write"; id: number; audio: Float32Array }>) => {
  const m = e.data
  try {
    if (m.type === "model") wanted = m.model === "small" ? "small" : "base"
    else if (m.type === "prefetch") await prefetch()
    else if (m.type === "load") await load()
    else if (m.type === "write") { const asr = await load(), t0 = performance.now(); const r = await writeOut(asr, m.audio); post({ type: "words", id: m.id, ...r, ms: Math.round(performance.now() - t0) }) }
  } catch (err) { post({ type: "error", ...(m.type === "write" ? { id: m.id } : {}), phase: m.type === "prefetch" ? "prefetch" : model ? "write" : "load", last, message: String((err as Error)?.message ?? err).slice(0, 200) }) }
}
