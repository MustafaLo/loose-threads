import { REFERENCE } from "./reference.js"

/**
 * Centering: every comparison subtracts an average vector first, because raw embeddings all share a large
 * "this is short English text" part that makes everything look about 0.4–0.6 similar.
 *
 * The average subtracted is the reference (src/meaning/reference.js, built from hundreds of varied casual sentences)
 * blended with the board's own average. The reference counts as `prior` extra vectors, so a small board is centered
 * almost entirely on the reference (a board of 4 thoughts cannot subtract away its own topics), and a large board
 * gradually takes over with its own average, which matches its author's style best.
 */
export const PRIOR = { sentence: 30, word: 200 }

export function sentenceCenter(vectors) {
  return blend(REFERENCE.sentence, PRIOR.sentence, vectors)
}

export function wordCenter(vectors) {
  return blend(REFERENCE.word, PRIOR.word, vectors)
}

/** `v` minus `center`, rescaled to length 1, so a dot product of two results is their similarity. */
export function centered(v, center) {
  const c = new Float32Array(v.length)
  let length = 0
  for (let k = 0; k < v.length; k++) {
    c[k] = v[k] - center[k]
    length += c[k] * c[k]
  }
  length = Math.sqrt(length) || 1
  for (let k = 0; k < v.length; k++) c[k] /= length
  return c
}

function blend(reference, prior, vectors) {
  const center = new Float32Array(reference.length)
  for (let k = 0; k < reference.length; k++) center[k] = reference[k] * prior
  for (const v of vectors) for (let k = 0; k < reference.length; k++) center[k] += v[k]
  const total = prior + vectors.length
  for (let k = 0; k < reference.length; k++) center[k] /= total
  return center
}
