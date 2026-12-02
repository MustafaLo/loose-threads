import { pipeline, env } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js"
import { MODEL, readQuery, readThought } from "./model.js"

/**
 * Runs off the main thread so the model never stalls the animation.
 * The model downloads from Hugging Face on first use and the browser keeps it in Cache Storage after that.
 * It runs on WebAssembly: a short thought embeds in a fraction of a second, so the GPU path is not worth its quirks.
 *
 * In:  { type: "embed", id, text } → out: { type: "embedded", id, vector, words, tokens }
 *      `words` holds one vector per word of the text, in reading order: { word, vector } (see wordVectors).
 *      `tokens` lists the model's word pieces with where they sit in the text: { text, start, end, isPiece }.
 * In:  { type: "query", id, text } → out: { type: "queried", id, vector }: a search query's vector, no thought made.
 * Out: { type: "status", stage, progress? } while the model loads.
 */

env.allowLocalModels = false

const loaded = load()

/** One model run at a time; a search query goes ahead of thoughts waiting to be read, so it answers quickly even right after load. */
const queue = []
let isRunning = false

self.onmessage = ({ data }) => {
  if (data.type === "query") queue.unshift(data)
  else if (data.type === "embed") queue.push(data)
  else return
  if (!isRunning) drain()
}

async function drain() {
  isRunning = true
  while (queue.length) {
    const data = queue.shift()
    const extract = await loaded
    if (data.type === "query") {
      try {
        self.postMessage({ type: "queried", id: data.id, vector: await readQuery(extract, data.text) })
      } catch {
        self.postMessage({ type: "queried", id: data.id, vector: null })
      }
      continue
    }
    try {
      const { vector, words, tokens } = await readThought(extract, data.text)
      self.postMessage({ type: "embedded", id: data.id, vector, words, tokens })
    } catch (error) {
      self.postMessage({ type: "status", stage: "error", message: String(error) })
    }
  }
  isRunning = false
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
