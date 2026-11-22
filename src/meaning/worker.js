import { pipeline, env } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js"
import { agglomerative } from "./agglomerative.js"
import { dot, hdbscan } from "./hdbscan.js"

/**
 * Runs off the main thread so the model and the clustering math never stall the animation.
 * The model downloads from Hugging Face on first use and the browser keeps it in Cache Storage after that.
 * It runs on WebAssembly: a short thought embeds in tens of milliseconds, so the GPU path is not worth its quirks.
 *
 * In:  { type: "embed", id, text }                 → out: { type: "embedded", id, vector, words }
 *      `words` holds one vector per word of the text, in reading order: { word, vector } (see wordVectors).
 *      { type: "cluster", requestId, vectors, algorithm } → out: { type: "clustered", requestId, labels, links }
 *      `links` lists [i, j, similarity] for every pair that is more similar than the board's average pair.
 *      { type: "name", requestId, words, vectors }      → out: { type: "named", requestId, word }
 * Out: { type: "status", stage, progress? }  while the model loads.
 */
const MODEL = "Xenova/bge-small-en-v1.5"

env.allowLocalModels = false

let embedder
const loaded = load()

self.onmessage = async ({ data }) => {
  if (data.type === "embed") {
    try {
      const extract = await loaded
      const output = await extract(data.text, { pooling: "none" })
      const [, count, size] = output.dims
      const tokenVector = (i) => output.data.subarray(i * size, (i + 1) * size)
      const vector = normalize(Float32Array.from(tokenVector(0)))
      const words = wordVectors(data.text, extract.tokenizer.tokenize(data.text), tokenVector, count, size)
      self.postMessage({ type: "embedded", id: data.id, vector, words })
    } catch (error) {
      self.postMessage({ type: "status", stage: "error", message: String(error) })
    }
  }
  if (data.type === "name") {
    const extract = await loaded
    self.postMessage({ type: "named", requestId: data.requestId, word: await closestWord(extract, data.words, data.vectors) })
  }
  if (data.type === "cluster") {
    const vectors = centered(data.vectors)
    const labels = data.algorithm === "agglomerative" ? agglomerative(vectors) : hdbscan(vectors)
    self.postMessage({ type: "clustered", requestId: data.requestId, labels, links: positiveLinks(vectors) })
  }
}

/**
 * One model run gives a vector per token: the first, [CLS], is the sentence vector, trained to summarize the whole text;
 * the rest belong to word pieces, each shaped by the sentence around it.
 * This joins the pieces back into the words a card shows: each token is found in the text, in order, by its characters,
 * and a word's vector is the average of its pieces ("bo" "##uld" "##ering" → "bouldering"). Punctuation tokens fall outside words.
 * Words match /[A-Za-z'’-]+/ in reading order, the same rule the cards use, so the i-th entry is the card's i-th word.
 */
function wordVectors(text, tokens, tokenVector, count, size) {
  const lower = text.toLowerCase()
  const words = [...text.matchAll(/[A-Za-z'’-]+/g)].map((m) => ({ word: m[0].toLowerCase().replace(/’/g, "'"), start: m.index, end: m.index + m[0].length, sum: new Float32Array(size), pieces: 0 }))
  let cursor = 0
  for (const [i, token] of tokens.entries()) {
    if (i + 1 >= count - 1) break
    const piece = token.replace(/^##/, "")
    const at = lower.indexOf(piece, cursor)
    if (at === -1) continue
    cursor = at + piece.length
    const word = words.find((w) => at >= w.start && at < w.end)
    if (!word) continue
    const v = tokenVector(i + 1)
    for (let k = 0; k < size; k++) word.sum[k] += v[k]
    word.pieces++
  }
  return words.map(({ word, sum, pieces }) => ({ word, vector: pieces ? normalize(sum) : null }))
}

function normalize(v) {
  const length = Math.hypot(...v) || 1
  for (let k = 0; k < v.length; k++) v[k] /= length
  return v
}

/**
 * Every sentence embedding shares one big common direction ("this is an English sentence"), which squeezes all
 * similarities into a narrow band (about 0.3 to 0.7 with this model). Subtracting the board's average vector and
 * re-normalizing removes that shared part, so similarity measures what sets thoughts apart from the rest of the board.
 * With fewer than 4 thoughts the average is mostly those thoughts themselves, so they are left as they are.
 */
function centered(vectors) {
  if (vectors.length < 4) return vectors
  const mean = new Float32Array(vectors[0].length)
  for (const v of vectors) for (let k = 0; k < v.length; k++) mean[k] += v[k] / vectors.length
  return vectors.map((v) => {
    const c = Float32Array.from(v, (x, k) => x - mean[k])
    const length = Math.hypot(...c) || 1
    for (let k = 0; k < c.length; k++) c[k] /= length
    return c
  })
}

function positiveLinks(vectors) {
  const links = []
  for (let i = 0; i < vectors.length; i++)
    for (let j = i + 1; j < vectors.length; j++) {
      const similarity = dot(vectors[i], vectors[j])
      if (similarity > 0) links.push([i, j, similarity])
    }
  return links
}

/**
 * Names a cluster without an LLM: embeds each candidate word on its own and picks the one whose meaning sits
 * closest to the members' average meaning. "tennis" lands nearer a sports cluster's middle than "heavier" does.
 */
async function closestWord(extract, words, vectors) {
  const middle = new Float32Array(vectors[0].length)
  for (const v of vectors) for (let k = 0; k < v.length; k++) middle[k] += v[k]
  const output = await extract(words, { pooling: "cls", normalize: true })
  const size = output.dims.at(-1)
  let best = words[0]
  let bestScore = -Infinity
  for (const [i, word] of words.entries()) {
    const score = dot(output.data.subarray(i * size, (i + 1) * size), middle)
    if (score > bestScore) [best, bestScore] = [word, score]
  }
  return best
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
  embedder = await pipeline("feature-extraction", MODEL, { device: "wasm", dtype: "q8", progress_callback })
  self.postMessage({ type: "status", stage: "ready" })
  return embedder
}
