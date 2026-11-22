import { distanceMatrix } from "./hdbscan.js"

/**
 * Average-linkage agglomerative clustering: every thought starts alone, then the two closest groups merge,
 * again and again, until the closest pair is less similar than `minSimilarity`.
 * Vectors arrive centered (see worker.js), where 0 means "as similar as two average thoughts on this board".
 * Group distance is the average distance over all cross pairs. Groups left with one thought are noise (-1).
 */
export function agglomerative(vectors, { minSimilarity = 0 } = {}) {
  const n = vectors.length
  const distance = distanceMatrix(vectors)
  const maxDistance = 1 - minSimilarity
  let groups = vectors.map((_, i) => [i])

  while (groups.length > 1) {
    let best = Infinity
    let bestA = -1
    let bestB = -1
    for (let a = 0; a < groups.length; a++) {
      for (let b = a + 1; b < groups.length; b++) {
        const d = averageDistance(distance, n, groups[a], groups[b])
        if (d < best) [best, bestA, bestB] = [d, a, b]
      }
    }
    if (best > maxDistance) break
    groups[bestA] = groups[bestA].concat(groups[bestB])
    groups = groups.filter((_, i) => i !== bestB)
  }

  const labels = new Array(n).fill(-1)
  let next = 0
  for (const group of groups) {
    if (group.length < 2) continue
    for (const i of group) labels[i] = next
    next++
  }
  return labels
}

function averageDistance(distance, n, a, b) {
  let sum = 0
  for (const i of a) for (const j of b) sum += distance[i * n + j]
  return sum / (a.length * b.length)
}
