import { pipeline, env } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js"
import { MODEL, readThought } from "./model.js"

/**
 * Runs off the main thread so the model never stalls the animation.
 * The model downloads from Hugging Face on first use and the browser keeps it in Cache Storage after that.
 * It runs on WebAssembly: a short thought embeds in a fraction of a second, so the GPU path is not worth its quirks.
 *
 * In:  { type: "embed", id, text } → out: { type: "embedded", id, vector, words, tokens }
 *      `words` holds one vector per word of the text, in reading order: { word, vector } (see wordVectors).
 *      `tokens` lists the model's word pieces with where they sit in the text: { text, start, end, isPiece }.
 * Out: { type: "status", stage, progress? } while the model loads.
 */

env.allowLocalModels = false

const loaded = load()

self.onmessage = async ({ data }) => {
  if (data.type !== "embed") return
  try {
    const { vector, words, tokens } = await readThought(await loaded, data.text)
    self.postMessage({ type: "embedded", id: data.id, vector, words, tokens })
  } catch (error) {
    self.postMessage({ type: "status", stage: "error", message: String(error) })
  }
}

async function load() {
  const files = new Map()
  const progress_callback = (event) => {
    if (event.status !== "progress" || !event.total) return
    files.set(event.file, { loaded: event.loaded, total: event.total })
    let loaded = 0
    let total = 0
    for (const file of files.values()) (loaded += file.loaded), (total += file.total)
    self.postMessage({ type: "status", stage: "downloading", progress: loaded / total })
  }
  self.postMessage({ type: "status", stage: "loading" })
  const embedder = await pipeline("feature-extraction", MODEL, { device: "wasm", dtype: "q8", progress_callback })
  self.postMessage({ type: "status", stage: "ready" })
  return embedder
}
