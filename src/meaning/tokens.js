/**
 * One model run gives a vector per token, each shaped by the sentence around it; token 0 is [CLS], the last is [SEP].
 * This joins the pieces back into the words a card shows: each token is found in the text, in order, by its characters,
 * and a word's vector is the average of its pieces ("bo" "##uld" "##ering" → "bouldering"). Punctuation tokens fall outside words.
 * Words match /[A-Za-z'’-]+/ in reading order, the same rule the cards use, so the i-th entry is the card's i-th word.
 * Text before `offset` (the model's task prefix) is read but left out, and token positions are given relative to it.
 */
export function wordVectors(text, tokens, tokenVector, count, size, offset = 0) {
  const lower = text.toLowerCase()
  const words = [...text.matchAll(/[A-Za-z'’-]+/g)]
    .filter((m) => m.index >= offset)
    .map((m) => ({ word: m[0].toLowerCase().replace(/’/g, "'"), start: m.index, end: m.index + m[0].length, sum: new Float32Array(size), pieces: 0 }))
  const placed = []
  let cursor = 0
  for (const [i, token] of tokens.entries()) {
    if (i + 1 >= count - 1) break
    const piece = token.replace(/^##/, "")
    const at = lower.indexOf(piece, cursor)
    if (at === -1) continue
    cursor = at + piece.length
    if (at < offset) continue
    placed.push({ text: text.slice(at, at + piece.length), start: at - offset, end: at - offset + piece.length, isPiece: token.startsWith("##") })
    const word = words.find((w) => at >= w.start && at < w.end)
    if (!word) continue
    const v = tokenVector(i + 1)
    for (let k = 0; k < size; k++) word.sum[k] += v[k]
    word.pieces++
  }
  return { words: words.map(({ word, sum, pieces }) => ({ word, vector: pieces ? normalize(sum) : null })), tokens: placed }
}

export function normalize(v) {
  const length = Math.hypot(...v) || 1
  for (let k = 0; k < v.length; k++) v[k] /= length
  return v
}

/** Words that carry no meaning of their own: left out of the reference's average word (tools/build-reference.html). */
export const FILLER = new Set(
  "a an the and or but of to in on at for with by from up as is are was were be been am it its this that these those my your our their his her i you we they me us them so if then than just very really more most some any all no not do did does done have has had will would can could should into over after before about every new".split(
    " ",
  ),
)
