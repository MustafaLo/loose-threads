import { createOutline } from "../boundary.js"

/** A new grouping keeps an old cluster's identity (name, color, outline) when they share at least this share of members. */
const MIN_OVERLAP = 0.34
const PALETTE = ["mint", "blue", "amber", "violet", "rose", "cyan"]
const MAX_CANDIDATES = 32
const STOPWORDS = new Set(
  "the and for are but not you all any can had her was one our out day get has him his how man new now old see two way who boy did its let put say she too use that with have this will your from they know want been good much some time very when come here just like long make many more only over such take than them well were what about after again also into most need should could would there their these those which while where being before really because today things thing every going".split(
    " ",
  ),
)

/**
 * Turns each clustering result into stable clusters on the board.
 * Clustering runs from scratch every time, so its cluster numbers mean nothing from one run to the next;
 * matching by shared members is what lets a cluster survive as thoughts come and go.
 */
export function createClusterTracker(measureLabel, suggestName) {
  const clusters = []
  let nextId = 1
  let nextSeed = 101

  return { clusters, apply, prune, nameFromModel }

  /** `labels[i]` belongs to `thoughts[i]`. Sets each thought's `cluster` and updates `clusters` in place. */
  function apply(thoughts, labels, time) {
    /** `dyingAt` and `bornAt` of 0 mean "not set", so a pass in the very first instant still needs a nonzero stamp. */
    const now = Math.max(time, 0.001)
    const groups = new Map()
    for (const [i, label] of labels.entries()) {
      if (label < 0) continue
      if (!groups.has(label)) groups.set(label, new Set())
      groups.get(label).add(thoughts[i].id)
    }

    const living = clusters.filter((c) => !c.dyingAt)
    const pairs = []
    for (const [label, members] of groups)
      for (const cluster of living) {
        const overlap = jaccard(members, cluster.members)
        if (overlap >= MIN_OVERLAP) pairs.push({ label, cluster, overlap })
      }
    pairs.sort((a, b) => b.overlap - a.overlap)

    const matched = new Map()
    const claimed = new Set()
    for (const { label, cluster } of pairs) {
      if (matched.has(label) || claimed.has(cluster)) continue
      matched.set(label, cluster)
      claimed.add(cluster)
    }

    for (const cluster of living) if (!claimed.has(cluster)) cluster.dyingAt = now

    const byThought = new Map()
    for (const [label, members] of groups) {
      const cluster = matched.get(label) ?? born(now)
      const changed = !sameSet(members, cluster.members)
      cluster.members = members
      if ((changed || !cluster.name) && !cluster.llmName) rename(cluster, thoughts)
      for (const id of members) byThought.set(id, cluster.id)
    }
    for (const t of thoughts) t.cluster = byThought.get(t.id) ?? null
  }

  /** Drops clusters whose label has finished fading out. */
  function prune(now, fadeSeconds) {
    for (let i = clusters.length - 1; i >= 0; i--) if (clusters[i].dyingAt && now - clusters[i].dyingAt > fadeSeconds) clusters.splice(i, 1)
  }

  function born(now) {
    const used = new Map(PALETTE.map((color) => [color, 0]))
    for (const c of clusters) if (!c.dyingAt) used.set(c.color, used.get(c.color) + 1)
    const color = PALETTE.reduce((best, color) => (used.get(color) < used.get(best) ? color : best))
    const cluster = {
      id: `c${nextId++}`,
      name: "",
      color,
      members: new Set(),
      outline: createOutline(nextSeed++ * 7),
      bornAt: now,
      dyingAt: 0,
      reveal: 0,
      outlineAlpha: 0,
      labelAlpha: 0,
      labelWidth: 0,
      labelX: 0,
      labelY: 0,
      hover: 0,
      isHovered: false,
      leftAt: 0,
    }
    clusters.push(cluster)
    return cluster
  }

  /**
   * A stand-in until the LLM names clusters: a word from the members themselves.
   * A word shared by several members wins outright; otherwise the model picks the word closest in meaning
   * to the whole cluster. The label keeps its old name until the new one arrives.
   */
  function rename(cluster, thoughts) {
    const members = thoughts.filter((t) => cluster.members.has(t.id))
    const counts = new Map()
    for (const t of members)
      for (const word of new Set(t.text.toLowerCase().match(/[a-z][a-z'-]{2,}/g) ?? [])) {
        if (!STOPWORDS.has(word)) counts.set(word, (counts.get(word) ?? 0) + 1)
      }
    const ranked = [...counts].sort((a, b) => b[1] - a[1]).map(([word]) => word)
    if (!ranked.length) return setName(cluster, "untitled")
    if (counts.get(ranked[0]) >= Math.max(2, members.length / 2)) return setName(cluster, ranked[0])
    if (!cluster.name) setName(cluster, "…")
    const askedFor = cluster.members
    suggestName(ranked.slice(0, MAX_CANDIDATES), members.map((t) => t.vector)).then((word) => {
      if (cluster.members === askedFor && !cluster.llmName) setName(cluster, word)
    })
  }

  /** The LLM's name replaces the stand-in for good; later stand-in renames leave it alone. */
  function nameFromModel(cluster, name) {
    cluster.llmName = name
    setName(cluster, name)
  }

  /** Keeps the old name around briefly so the label can crossfade (see drawLabels in render.js). */
  function setName(cluster, name) {
    if (name === cluster.name) return
    cluster.previousName = cluster.name && cluster.name !== "…" ? cluster.name : ""
    cluster.previousWidth = cluster.labelWidth
    cluster.renamedAt = performance.now()
    cluster.name = name
    cluster.labelWidth = measureLabel(name)
  }

}

function jaccard(a, b) {
  let shared = 0
  for (const x of a) if (b.has(x)) shared++
  return shared / (a.size + b.size - shared || 1)
}

function sameSet(a, b) {
  if (a.size !== b.size) return false
  for (const x of a) if (!b.has(x)) return false
  return true
}
