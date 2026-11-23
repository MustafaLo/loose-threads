import { centered, wordCenter } from "../meaning/center.js"

/** Words that carry no meaning of their own: left out of the grid and of the board's average word. */
export const FILLER = new Set(
  "a an the and or but of to in on at for with by from up as is are was were be been am it its this that these those my your our their his her i you we they me us them so if then than just very really more most some any all no not do did does done have has had will would can could should into over after before about every new".split(
    " ",
  ),
)

/**
 * The model's word vectors, made comparable across thoughts. Like sentence vectors, word vectors share one big
 * common direction, so raw scores say "these are both English words" more than anything else. This subtracts the
 * reference average word, blended with the board's words (see meaning/center.js), and re-normalizes,
 * so a score measures what two words share beyond being English words.
 * Returns `vectorOf(thought, span, index)`, the centered vector for the card's index-th word, or null if it has none.
 */
export function createWordSpace(thoughts) {
  const boardWords = []
  for (const t of thoughts) for (const { word, vector } of t.wordVectors ?? []) if (vector && !FILLER.has(word)) boardWords.push(vector)
  const center = wordCenter(boardWords)

  const cache = new Map()
  return function vectorOf(thought, span, index) {
    const key = `${thought.id}:${index}`
    if (cache.has(key)) return cache.get(key)
    const words = thought.wordVectors ?? []
    const raw = words[index]?.word === span.word ? words[index].vector : words.find((w) => w.word === span.word)?.vector
    const vector = raw ? centered(raw, center) : null
    cache.set(key, vector)
    return vector
  }
}
