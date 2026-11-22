/** Words that carry no meaning of their own: left out of the grid and of the board's average word. */
export const FILLER = new Set(
  "a an the and or but of to in on at for with by from up as is are was were be been am it its this that these those my your our their his her i you we they me us them so if then than just very really more most some any all no not do did does done have has had will would can could should into over after before about every new".split(
    " ",
  ),
)

/**
 * The model's word vectors, made comparable across thoughts. Like sentence vectors, word vectors share one big
 * common direction, so raw scores say "these are both English words" more than anything else. This subtracts the
 * average word on the whole board and re-normalizes, so a score measures what two words share beyond that.
 * The average comes from every thought on the board, not only the selected ones: centering on two sports thoughts
 * alone would subtract "sports" itself, the very thing they have in common.
 * Returns `vectorOf(thought, span, index)`, the centered vector for the card's index-th word, or null if it has none.
 */
export function createWordSpace(thoughts) {
  let size = 0
  let count = 0
  let mean
  for (const t of thoughts)
    for (const { word, vector } of t.wordVectors ?? []) {
      if (!vector || FILLER.has(word)) continue
      size ||= vector.length
      mean ??= new Float32Array(size)
      for (let k = 0; k < size; k++) mean[k] += vector[k]
      count++
    }
  if (mean) for (let k = 0; k < size; k++) mean[k] /= count

  const cache = new Map()
  return function vectorOf(thought, span, index) {
    const key = `${thought.id}:${index}`
    if (cache.has(key)) return cache.get(key)
    const words = thought.wordVectors ?? []
    const raw = words[index]?.word === span.word ? words[index].vector : words.find((w) => w.word === span.word)?.vector
    let vector = null
    if (raw) {
      vector = Float32Array.from(raw, (x, k) => x - (mean ? mean[k] : 0))
      const length = Math.hypot(...vector) || 1
      for (let k = 0; k < vector.length; k++) vector[k] /= length
    }
    cache.set(key, vector)
    return vector
  }
}
