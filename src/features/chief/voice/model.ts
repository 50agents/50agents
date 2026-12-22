// Which on-device Whisper this device loads. One place, pure, tested. **`base` (about 76 MB int8) everywhere.** `small` (about 259 MB int8) was
// measured against it on 30 Nov / 1 Dec in a production build (evals/voice/browser-words.mjs, 6 English and 4 Hindi or Hinglish clips of real TTS speech):
// English word error 5.2% against 8.7%, Hindi in Devanagari but 56 to 78% wrong (base: 3 of 4 dropped as nothing, 1 garbage), model load cold 20.9 s against
// 6.8 s and cached 1.5 s against 0.6 s, **time from Done to words 15 to 32 s against about 4 s** (single-thread wasm: no cross-origin isolation here), and a
// 259 MB download. Not clearly better for what it costs, so it is not shipped as a default. `localStorage["voice-model"]` = "base" | "small" overrides it
// (the harness uses that; nobody sees it as a setting).
export const MODELS = { base: "onnx-community/whisper-base", small: "onnx-community/whisper-small" } as const
export type ModelName = keyof typeof MODELS

export type Device = { mobile?: boolean; width?: number; memGb?: number; cores?: number }

/** The model to load: the override when it is one of the two, else `base`. The device is kept in the signature so a faster path (a threaded wasm, WebGPU)
 *  can choose `small` on capable desktops later without moving callers. */
export function chooseModel(_device: Device, override?: string | null): ModelName {
  return override === "base" || override === "small" ? override : "base"
}

/** The files a model loads (int8), each fetched from the Hugging Face hub once and kept in the browser's cache. About 76 MB for base, 240 MB for small. */
export const MODEL_FILES = ["config.json", "generation_config.json", "preprocessor_config.json", "tokenizer.json", "tokenizer_config.json", "onnx/encoder_model_quantized.onnx", "onnx/decoder_model_merged_quantized.onnx"] as const

export type Link = { saveData?: boolean; effectiveType?: string }
/** Whether this browser may fetch the model quietly in the background (D385: no visible download, ever): only where it will be needed (`needed`: this browser has no
 *  speech recognition, or its own words failed here before; Chrome, Edge and Safari people whose words work never download it), a desktop only (not a phone or a
 *  tablet, a wide screen), never with the browser's data saver on, never on a slow connection (2g, 3g), never offline, and only where the browser's cache exists. */
export function shouldPrefetch(d: Device & Link & { online?: boolean; hasCache?: boolean; needed?: boolean }): boolean {
  if (!d.needed) return false // only where the browser's own words will not do (manager, 1 Dec): no speech recognition here, or it failed here before
  if (d.mobile || (d.width ?? 0) < 1024) return false
  if (d.saveData) return false
  if (d.effectiveType && /^(slow-2g|2g|3g)$/.test(d.effectiveType)) return false
  if (d.online === false || d.hasCache === false) return false
  return true
}
