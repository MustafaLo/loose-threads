import { pipeline, env } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js"
import { agglomerative } from "./agglomerative.js"
import { dot, hdbscan } from "./hdbscan.js"
import { normalize, wordVectors } from "./tokens.js"
import { centered, sentenceCenter } from "./center.js"

/**
 * Runs off the main thread so the model and the clustering math never stall the animation.
 * The model downloads from Hugging Face on first use and the browser keeps it in Cache Storage after that.
 * It runs on WebAssembly: a short thought embeds in tens of milliseconds, so the GPU path is not worth its quirks.
 *
 * In:  { type: "embed", id, text }                 → out: { type: "embedded", id, vector, words }
 *      `words` holds one vector per word of the text, in reading order: { word, vector } (see wordVectors).
 *      `tokens` lists the model's word pieces with where they sit in the text: { text, start, end, isPiece }.
 *      { type: "cluster", requestId, vectors, algorithm, previous? } → out: { type: "clustered", requestId, labels, links }
 *      `previous` is optional and aligned with `vectors`: each thought's cluster id from the last pass, or null.
 *      `links` lists [i, j, similarity] for every pair that is more similar than the board's average pair.
 *      { type: "name", requestId, words, vectors }      → out: { type: "named", requestId, word }
 * Out: { type: "status", stage, progress? }  while the model loads.
 */
const MODEL = "Xenova/bge-small-en-v1.5"
/** HDBSCAN needs enough thoughts to tell dense from sparse; below this many, agglomerative clustering is used instead. */
const SMALL_BOARD = 8
/**
 * Agglomerative keeps merging while the closest two groups average at least this similarity. Chosen on a 41-thought
 * test board (coffee, running, travel, work, cooking…): 0.14 gave one cluster per topic, 0.10 merged coffee into
 * cooking, and HDBSCAN either split topics into pairs or blurred them into three mixed blobs.
 */
const MERGE_MIN = 0.14
/**
 * A cluster must be real: each member's average similarity to the rest of its cluster must reach this.
 * With reference centering, related thoughts score about 0.15–0.3 and unrelated ones about 0 (±0.06).
 */
const CLUSTER_MIN = 0.1
/** A thought leaves its previous cluster only if its new home is at least this much more similar on average (see withStableMembers). */
const SWITCH_MARGIN = 0.03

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
      const pieces = extract.tokenizer.tokenize(data.text)
      const { words, tokens } = wordVectors(data.text, pieces, tokenVector, count, size)
      self.postMessage({ type: "embedded", id: data.id, vector, words, tokens })
    } catch (error) {
      self.postMessage({ type: "status", stage: "error", message: String(error) })
    }
  }
  if (data.type === "name") {
    const extract = await loaded
    self.postMessage({ type: "named", requestId: data.requestId, word: await closestWord(extract, data.words, data.vectors) })
  }
  if (data.type === "cluster") {
    const vectors = centeredAll(data.vectors)
    const useAgglomerative = data.algorithm === "agglomerative" || vectors.length < SMALL_BOARD
    const found = useAgglomerative ? agglomerative(vectors, { minSimilarity: MERGE_MIN }) : hdbscan(vectors)
    const joined = withLooseJoined(withoutWeakMembers(found, vectors), vectors)
    const labels = withStableMembers(joined, vectors, data.previous)
    self.postMessage({ type: "clustered", requestId: data.requestId, labels, links: positiveLinks(vectors) })
  }
}

/**
 * Clustering algorithms group by relative closeness, so on their own they will pair up two leftovers that are merely
 * less unrelated than everything else. This removes, one at a time, the member whose average similarity to the rest
 * of its cluster is lowest, until every member reaches CLUSTER_MIN; a cluster left with one member dissolves.
 */
function withoutWeakMembers(labels, vectors) {
  const result = [...labels]
  for (const label of new Set(labels)) {
    if (label < 0) continue
    let members = result.flatMap((l, i) => (l === label ? [i] : []))
    while (members.length >= 2) {
      const scores = members.map((i) => members.reduce((sum, j) => (j === i ? sum : sum + dot(vectors[i], vectors[j])), 0) / (members.length - 1))
      const weakest = scores.indexOf(Math.min(...scores))
      if (scores[weakest] >= CLUSTER_MIN) break
      result[members[weakest]] = -1
      members = members.filter((_, k) => k !== weakest)
    }
    if (members.length < 2) for (const i of members) result[i] = -1
  }
  return result
}

/**
 * Merging needs MERGE_MIN, but staying in a cluster only needs CLUSTER_MIN, so a thought just under MERGE_MIN would be
 * allowed to stay yet could never join; the layout would pull it right up to the cluster and leave it outside.
 * Each loose thought now joins the cluster it is most similar to on average, if that average reaches CLUSTER_MIN,
 * the same rule members are held to. Averages are taken against the clusters as they were before anyone joined.
 */
function withLooseJoined(labels, vectors) {
  const groups = new Map()
  for (const [i, label] of labels.entries()) if (label >= 0) groups.set(label, [...(groups.get(label) ?? []), i])
  const result = [...labels]
  for (const [i, label] of labels.entries()) {
    if (label >= 0) continue
    let best = -1
    let bestScore = CLUSTER_MIN
    for (const [group, members] of groups) {
      const score = members.reduce((sum, j) => sum + dot(vectors[i], vectors[j]), 0) / members.length
      if (score >= bestScore) [best, bestScore] = [group, score]
    }
    result[i] = best
  }
  return result
}

/**
 * Every pass clusters from scratch, so a thought about as close to two clusters can flip between them on each board
 * change. Each previous cluster continues as the new label holding most of its members; a member that left it goes
 * back unless its new label is at least SWITCH_MARGIN more similar on average, as long as it still reaches CLUSTER_MIN
 * with the continuation. Averages are taken against the labels as they were before any thought went back, and a label
 * left with one member dissolves. `previous` holds each thought's last cluster id, or null; without it nothing changes.
 */
function withStableMembers(labels, vectors, previous) {
  if (!previous || previous.length !== labels.length) return labels
  const groupsOf = (ids) => {
    const groups = new Map()
    for (const [i, id] of ids.entries()) if (id != null && id !== -1) groups.set(id, [...(groups.get(id) ?? []), i])
    return groups
  }
  const clusters = groupsOf(labels)
  const average = (i, members) => {
    const others = members.filter((j) => j !== i)
    return others.length ? others.reduce((sum, j) => sum + dot(vectors[i], vectors[j]), 0) / others.length : 0
  }
  const result = [...labels]
  for (const members of groupsOf(previous).values()) {
    const counts = new Map()
    for (const i of members) if (labels[i] >= 0) counts.set(labels[i], (counts.get(labels[i]) ?? 0) + 1)
    if (counts.size === 0) continue
    const continuation = [...counts].reduce((best, entry) => (entry[1] > best[1] ? entry : best))[0]
    for (const i of members) {
      if (labels[i] === continuation) continue
      const oldScore = average(i, clusters.get(continuation))
      const newScore = labels[i] >= 0 ? average(i, clusters.get(labels[i])) : 0
      if (oldScore >= CLUSTER_MIN && newScore - oldScore < SWITCH_MARGIN) result[i] = continuation
    }
  }
  for (const members of groupsOf(result).values()) if (members.length < 2) result[members[0]] = -1
  return result
}

/** Centers the thoughts on the reference blended with the board (see center.js). */
function centeredAll(vectors) {
  const center = sentenceCenter(vectors)
  return vectors.map((v) => centered(v, center))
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
