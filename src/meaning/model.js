import { normalize, wordVectors } from "./tokens.js"

/**
 * The embedding model, shared by the worker and tools/build-reference.html so both read text the same way.
 * nomic-embed-text v1.5 is trained with task prefixes; "clustering: " asks for vectors that group texts by subject,
 * so "I hate running" lands nearer "I love running" than "I hate AI". It replaced bge-small, which weighed a short
 * thought's frame ("I hate …") about as much as its topic. Saved vectors carry MODEL_ID; a mismatch re-embeds them.
 */
export const MODEL = "nomic-ai/nomic-embed-text-v1.5"
export const MODEL_ID = "nomic-v1.5-clustering"
export const PREFIX = "clustering: "
export const DIMS = 768

/**
 * One model run over PREFIX + text. The sentence vector is the mean of every token's vector, as nomic was trained;
 * word vectors average each word's pieces (see wordVectors), with the prefix's own words left out.
 */
export async function readThought(extract, text) {
  const full = PREFIX + text
  const output = await extract(full, { pooling: "none" })
  const [, count, size] = output.dims
  const tokenVector = (i) => output.data.subarray(i * size, (i + 1) * size)
  const vector = new Float32Array(size)
  for (let i = 0; i < count; i++) {
    const v = tokenVector(i)
    for (let k = 0; k < size; k++) vector[k] += v[k]
  }
  normalize(vector)
  const { words, tokens } = wordVectors(full, extract.tokenizer.tokenize(full), tokenVector, count, size, PREFIX.length)
  return { vector, words, tokens }
}

/** The sentence vector alone, read the same way as a thought's: what a search query is compared with. */
export async function readQuery(extract, text) {
  const output = await extract(PREFIX + text, { pooling: "mean", normalize: true })
  return new Float32Array(output.data)
}
