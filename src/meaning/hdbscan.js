/**
 * HDBSCAN over unit-length embeddings, with cosine distance (1 − dot product).
 * Straightforward O(n²) version of the published algorithm: fine for the hundreds of thoughts a board holds.
 * Returns one label per vector: a cluster index from 0, or -1 for noise.
 *
 * 1. Core distance: how far each thought is from its k-th nearest neighbor (small in crowded areas).
 * 2. Mutual reachability: distance(a, b) raised to at least both core distances, so loners stay far from everyone.
 * 3. Minimum spanning tree over those distances, then merging its edges shortest-first builds a hierarchy of groupings.
 * 4. Condense: walking down from "everything is one group", splits that shed fewer than minClusterSize points
 *    are points falling out, not new clusters.
 * 5. Keep the clusters that last longest (most stable) as the zoom-in level rises.
 */
export function hdbscan(vectors, { minClusterSize = 2, minSamples = 2 } = {}) {
  const n = vectors.length
  if (n < minClusterSize + 1) return new Array(n).fill(-1)

  const distance = distanceMatrix(vectors)
  const core = coreDistances(distance, n, minSamples)
  const edges = minimumSpanningTree(distance, core, n)
  const tree = singleLinkage(edges, n)
  const condensed = condense(tree, n, minClusterSize)
  const selected = selectClusters(condensed)
  return labelPoints(condensed, selected, n)
}

export function distanceMatrix(vectors) {
  const n = vectors.length
  const distance = new Float64Array(n * n)
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const d = Math.max(0, 1 - dot(vectors[i], vectors[j]))
      distance[i * n + j] = d
      distance[j * n + i] = d
    }
  }
  return distance
}

export function dot(a, b) {
  let sum = 0
  for (let k = 0; k < a.length; k++) sum += a[k] * b[k]
  return sum
}

/** Like scikit-learn, minSamples counts the point itself, so minSamples = 2 means "distance to the nearest other point". */
function coreDistances(distance, n, minSamples) {
  const k = Math.min(n - 1, Math.max(1, minSamples - 1))
  const core = new Float64Array(n)
  const row = new Float64Array(n - 1)
  for (let i = 0; i < n; i++) {
    let m = 0
    for (let j = 0; j < n; j++) if (j !== i) row[m++] = distance[i * n + j]
    row.sort()
    core[i] = row[k - 1]
  }
  return core
}

/** Prim's algorithm on the dense mutual-reachability graph. Returns n − 1 edges as [a, b, weight]. */
function minimumSpanningTree(distance, core, n) {
  const inTree = new Uint8Array(n)
  const best = new Float64Array(n).fill(Infinity)
  const from = new Int32Array(n).fill(-1)
  const edges = []
  let current = 0
  inTree[0] = 1
  for (let step = 1; step < n; step++) {
    for (let j = 0; j < n; j++) {
      if (inTree[j]) continue
      const reach = Math.max(distance[current * n + j], core[current], core[j])
      if (reach < best[j]) {
        best[j] = reach
        from[j] = current
      }
    }
    let next = -1
    for (let j = 0; j < n; j++) if (!inTree[j] && (next === -1 || best[j] < best[next])) next = j
    edges.push([from[next], next, best[next]])
    inTree[next] = 1
    current = next
  }
  return edges.sort((a, b) => a[2] - b[2])
}

/** Merges edges shortest-first with union-find. Node ids below n are points; merge k creates node n + k. */
function singleLinkage(edges, n) {
  const parent = new Int32Array(2 * n - 1).map((_, i) => i)
  const find = (x) => {
    while (parent[x] !== x) x = parent[x] = parent[parent[x]]
    return x
  }
  const nodes = []
  const size = new Int32Array(2 * n - 1).fill(1)
  for (const [a, b, weight] of edges) {
    const ra = find(a)
    const rb = find(b)
    const id = n + nodes.length
    nodes.push({ left: ra, right: rb, distance: weight })
    size[id] = size[ra] + size[rb]
    parent[ra] = id
    parent[rb] = id
  }
  return { nodes, size }
}

/**
 * Walks the hierarchy from the root. A cluster is born when a split leaves two sides of at least minClusterSize;
 * a smaller side's points fall out of the cluster at that level. lambda = 1 / distance: higher means a tighter zoom.
 */
function condense(tree, n, minClusterSize) {
  const { nodes, size } = tree
  const lambdaOf = (d) => (d > 1e-12 ? 1 / d : 1e12)
  const clusters = [{ parent: -1, birth: 0, children: [], points: [] }]
  const stack = [[n + nodes.length - 1, 0]]

  const fallOut = (node, cluster, lambda) => {
    const pending = [node]
    while (pending.length) {
      const x = pending.pop()
      if (x < n) clusters[cluster].points.push({ point: x, lambda })
      else pending.push(nodes[x - n].left, nodes[x - n].right)
    }
  }

  while (stack.length) {
    const [node, cluster] = stack.pop()
    if (node < n) {
      clusters[cluster].points.push({ point: node, lambda: clusters[cluster].birth })
      continue
    }
    const { left, right, distance } = nodes[node - n]
    const lambda = lambdaOf(distance)
    const isLeftBig = size[left] >= minClusterSize
    const isRightBig = size[right] >= minClusterSize
    if (isLeftBig && isRightBig) {
      for (const child of [left, right]) {
        const id = clusters.length
        clusters.push({ parent: cluster, birth: lambda, children: [], points: [] })
        clusters[cluster].children.push(id)
        clusters[cluster].death ??= lambda
        stack.push([child, id])
      }
    } else if (isLeftBig || isRightBig) {
      const [big, small] = isLeftBig ? [left, right] : [right, left]
      fallOut(small, cluster, lambda)
      stack.push([big, cluster])
    } else {
      fallOut(left, cluster, lambda)
      fallOut(right, cluster, lambda)
    }
  }

  for (const c of clusters) {
    const end = (lambda) => (c.death === undefined ? lambda : Math.min(lambda, c.death))
    c.size = c.points.length + c.children.reduce((sum, id) => sum + countPoints(clusters, id), 0)
    c.stability = c.points.reduce((sum, { lambda }) => sum + end(lambda) - c.birth, 0)
    if (c.death !== undefined) c.stability += (c.death - c.birth) * (c.size - c.points.length)
  }
  return clusters
}

function countPoints(clusters, id) {
  const c = clusters[id]
  return c.points.length + c.children.reduce((sum, child) => sum + countPoints(clusters, child), 0)
}

/** Excess of mass: keep a cluster if it is more stable than its children together; never the root. */
function selectClusters(clusters) {
  const selected = new Set()
  const total = new Float64Array(clusters.length)
  for (let id = clusters.length - 1; id >= 1; id--) {
    const c = clusters[id]
    const childTotal = c.children.reduce((sum, child) => sum + total[child], 0)
    if (!c.children.length || c.stability >= childTotal) {
      total[id] = c.stability
      selected.add(id)
      const pending = [...c.children]
      while (pending.length) {
        const x = pending.pop()
        selected.delete(x)
        pending.push(...clusters[x].children)
      }
    } else total[id] = childTotal
  }
  return selected
}

function labelPoints(clusters, selected, n) {
  const labels = new Array(n).fill(-1)
  const index = new Map([...selected].map((id, i) => [id, i]))
  for (const [id, c] of clusters.entries()) {
    let owner = id
    while (owner > 0 && !selected.has(owner)) owner = clusters[owner].parent
    if (owner <= 0) continue
    for (const { point } of c.points) labels[point] = index.get(owner)
  }
  return labels
}
