// On-device words for a recording: an open multilingual Whisper through transformers.js, run in a Web Worker (`whisper.worker.ts`) so the screen
// never freezes. Free, and the audio never leaves the device. Written so the worker and a Node check (`evals/voice/words-check.mts`) use the same code.
//
// Model: whisper-base (multilingual, int8, about 76 MB; `model.ts` has the measurements against whisper-small, which is not used). whisper-tiny (43 MB)
// misheard English (a name became "I don't know what you'll be talking about") and Hindi. Base reads English well and writes Hinglish (Hindi in Latin
// letters) about half the time; pure Devanagari Hindi comes out in Urdu script, which `usable` (words.ts) drops, so Hindi speakers get words from the
// browser's own recognition.
import { pipeline, Tensor, type AutomaticSpeechRecognitionPipeline } from "@huggingface/transformers"
import { judge, scriptsOf, type Why } from "./words"

import { MODELS, type ModelName } from "./model"
export { MODELS, type ModelName }
/** The default for tools that do not choose (the Node check): the small download. */
export const MODEL = MODELS.base
/** The languages told apart before writing out: transformers.js does not detect one itself (it defaults to English and wrote nonsense for Hindi). */
export const LANGS = ["en", "hi"] as const
export type Lang = (typeof LANGS)[number]
export type Progress = { file?: string; loaded?: number; total?: number; progress?: number; status?: string }

type Asr = AutomaticSpeechRecognitionPipeline & { tokenizer: { convert_tokens_to_ids(t: string): number }; processor: (a: Float32Array) => Promise<{ input_features: Tensor }>; model: (i: Record<string, unknown>) => Promise<{ logits: Tensor }> }

/** Loads the model (cached by the browser after the first time). `device`: wasm in the browser (webgpu where it is safe), cpu in Node. */
export async function loadModel(onProgress?: (p: Progress) => void, device: "webgpu" | "wasm" | "cpu" = "wasm", model: ModelName = "base"): Promise<Asr> {
  return await pipeline("automatic-speech-recognition", MODELS[model], { dtype: "q8", device, progress_callback: onProgress as never }) as unknown as Asr
}

/** Which of `LANGS` the audio is: the language token Whisper prefers after the start token. */
export async function detectLanguage(asr: Asr, audio: Float32Array): Promise<Lang> {
  const { input_features } = await asr.processor(audio.subarray(0, 16000 * 30))
  const sot = asr.tokenizer.convert_tokens_to_ids("<|startoftranscript|>")
  const decoder_input_ids = new Tensor("int64", BigInt64Array.from([BigInt(sot)]), [1, 1])
  const { logits } = await asr.model({ input_features, decoder_input_ids })
  const data = logits.data as Float32Array, vocab = logits.dims[2]
  let best: Lang = "en", top = -Infinity
  for (const l of LANGS) { const id = asr.tokenizer.convert_tokens_to_ids(`<|${l}|>`), v = data[(logits.dims[1] - 1) * vocab + id]; if (v > top) { top = v; best = l } }
  return best
}

/** The words in 16 kHz mono audio, with the language told apart first. `text` is empty when nothing usable was caught (`judge`); then `why` says why and
 *  `scripts` and `rawChars` are the shape of what the model wrote, never the words. */
export async function writeOut(asr: Asr, audio: Float32Array): Promise<{ text: string; language: Lang; why?: Why; scripts?: Record<string, number>; rawChars: number }> {
  const language = await detectLanguage(asr, audio)
  const raw = ((await asr(audio, { task: "transcribe", language, chunk_length_s: 30 })) as { text: string }).text
  const j = judge(raw, language)
  return { text: j.text, language, ...(j.why ? { why: j.why, scripts: scriptsOf(raw) } : {}), rawChars: raw.trim().length }
}
