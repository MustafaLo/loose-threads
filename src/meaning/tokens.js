/**
 * One model run gives a vector per token: the first, [CLS], is the sentence vector, trained to summarize the whole text;
 * the rest belong to word pieces, each shaped by the sentence around it.
 * This joins the pieces back into the words a card shows: each token is found in the text, in order, by its characters,
 * and a word's vector is the average of its pieces ("bo" "##uld" "##ering" → "bouldering"). Punctuation tokens fall outside words.
 * Words match /[A-Za-z'’-]+/ in reading order, the same rule the cards use, so the i-th entry is the card's i-th word.
 */
export function wordVectors(text, tokens, tokenVector, count, size) {
  const lower = text.toLowerCase()
  const words = [...text.matchAll(/[A-Za-z'’-]+/g)].map((m) => ({ word: m[0].toLowerCase().replace(/’/g, "'"), start: m.index, end: m.index + m[0].length, sum: new Float32Array(size), pieces: 0 }))
  const placed = []
  let cursor = 0
  for (const [i, token] of tokens.entries()) {
    if (i + 1 >= count - 1) break
    const piece = token.replace(/^##/, "")
    const at = lower.indexOf(piece, cursor)
    if (at === -1) continue
    cursor = at + piece.length
    placed.push({ text: text.slice(at, at + piece.length), start: at, end: at + piece.length, isPiece: token.startsWith("##") })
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
