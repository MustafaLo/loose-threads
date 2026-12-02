/**
 * Group names: rare, automatic names for tight groups of thoughts.
 * Groups come from the checker's saved grades only: a "clearly related" pair is one tie, "loosely" half a tie, and
 * guesses that were never checked don't count. Each thought joins the group most of its ties point to (label
 * propagation), so a chain of loosely linked thoughts splits instead of becoming one group; then any member tied to
 * fewer than two-thirds of the rest is trimmed off.
 * A group earns a name by meeting four conditions in turn, shown as four dots: big enough, dense, close, settled.
 * Time is counted in posts (thought ids only grow), never in clock time, so a week away changes nothing.
 */
export const GROUPS = {
  /** Smallest group that gets dots at all; naming needs `nameSize`. */
  showSize: 3,
  nameSize: 5,
  /** Each member must be tied to this share of the rest of its group. */
  memberTies: 2 / 3,
  /** Share of the group's pairs rated related, and the share of those that must be "clearly". */
  density: 0.75,
  clearShare: 0.5,
  /** The group's median pair must be closer than this share of all pairs on the board. */
  closeness: 0.9,
  /** Posts elsewhere on the board with no change to the group. */
  settledPosts: 5,
  /** A group keeps its identity (and name) while it keeps this share of its members. */
  sameGroup: 0.6,
  /** A name is dropped (and asked again) once fewer than this share of the members it was given for remain. */
  keepName: 0.5,
  /** Fading: full brightness until this many posts pass without the group growing, gone at `fadeGone`. */
  fadeStart: 15,
  fadeGone: 40,
  /** Thoughts sent to the namer: the most central ones. */
  sendMost: 8,
  /** At most one naming request this often. */
  callGapMs: 10 * 60 * 1000,
}

/** What each dot means, in order. Shown when you hover a dot. */
export const CONDITIONS = [
  `${GROUPS.nameSize} or more thoughts`,
  "dense: most of these relate, many clearly",
  "close: nearer in meaning than almost any other pair",
  "settled: unchanged for a while",
]

/**
 * `grades()` lists the checker's grades as [["a-b", grade]]; `strengthOf(a, b)` is a pair's closeness on this board
 * (0..1, the share of pairs less similar); `ids()` the thoughts that exist; `name(group)` asks the checker for a name
 * and resolves to { thread, name }, or rejects. `isDemo()` (for recording a demo) skips the settled wait and the gap
 * between naming requests, so a group can be named the moment its last member is checked.
 */
export function createGroups({ grades, strengthOf, ids, name, isReady, isDemo = () => false, onChange }) {
  let groups = []
  let nextKey = 1
  let lastCallAt = 0
  let isNaming = false

  return { update, restore, snapshot, rename, groupOf, fadeOf, get list() { return groups } }

  /** Recomputes the groups and their conditions, keeps identities and names, and starts a naming request if one is due. */
  function update() {
    const present = new Set(ids())
    const latest = Math.max(0, ...present)
    const ties = tiesFrom(grades(), present)
    const found = findGroups(ties, present)
    const previous = groups
    const used = new Set()
    groups = found.map((members) => {
      let best
      let bestScore = 0
      for (const g of previous) {
        if (used.has(g)) continue
        const score = jaccard(g.members, members)
        if (score > bestScore || (score === bestScore && best && g.key < best.key)) (best = g), (bestScore = score)
      }
      if (!best || bestScore < GROUPS.sameGroup) return fresh(members, latest)
      used.add(best)
      const grew = [...members].some((id) => !best.members.has(id))
      const changed = grew || [...best.members].some((id) => !members.has(id))
      const group = { ...best, members }
      if (changed) group.changedAt = latest
      if (grew) group.grewAt = latest
      if (changed && group.state === "no-thread") group.state = "waiting"
      const isRenewed = overlap(group.namedFor, members) < GROUPS.keepName
      if ((group.name || group.state === "dismissed") && isRenewed) Object.assign(group, { name: "", namedFor: [], state: "waiting" })
      return group
    })
    for (const g of groups) g.conditions = conditionsOf(g, ties, latest)
    maybeName()
    onChange?.()
  }

  function fresh(members, latest) {
    return { key: nextKey++, members, changedAt: latest, grewAt: latest, name: "", namedFor: [], state: "waiting", conditions: [false, false, false, false] }
  }

  /** [size, dense, close, settled]: each only counts once the ones before it are met, so dots light in order. */
  function conditionsOf(group, ties, latest) {
    const members = [...group.members]
    const pairs = []
    for (let i = 0; i < members.length; i++) for (let j = i + 1; j < members.length; j++) pairs.push([members[i], members[j]])
    const rated = pairs.filter(([a, b]) => ties.get(pairKey(a, b)))
    const clear = rated.filter(([a, b]) => ties.get(pairKey(a, b)) === 1)
    const closeness = median(pairs.map(([a, b]) => strengthOf(a, b)))
    const met = [
      members.length >= GROUPS.nameSize,
      rated.length >= pairs.length * GROUPS.density && clear.length >= rated.length * GROUPS.clearShare,
      closeness > GROUPS.closeness,
      isDemo() || latest - group.changedAt >= GROUPS.settledPosts,
    ]
    return met.map((_, i) => met.slice(0, i + 1).every(Boolean))
  }

  async function maybeName() {
    if (isNaming || !isReady() || (!isDemo() && Date.now() - lastCallAt < GROUPS.callGapMs)) return
    const group = groups.find((g) => g.conditions.every(Boolean) && !g.name && g.state === "waiting")
    if (!group) return
    isNaming = true
    lastCallAt = Date.now()
    group.state = "naming"
    onChange?.()
    try {
      const others = groups.filter((g) => g !== group && g.name).map((g) => g.name)
      const result = await name({ members: central(group, tiesFrom(grades(), group.members)), others })
      const current = groups.find((g) => g.key === group.key)
      if (current) {
        if (result.thread && result.name) Object.assign(current, { name: result.name, namedFor: [...current.members], state: "named", grewAt: latestId() })
        else current.state = "no-thread"
      }
    } catch (error) {
      console.warn("group naming failed", error)
      const current = groups.find((g) => g.key === group.key)
      if (current) current.state = "waiting"
    } finally {
      isNaming = false
      onChange?.()
      if (isDemo()) maybeName()
    }
  }

  /** The members most tied to the rest of the group, most central first, up to `sendMost`. */
  function central(group, ties) {
    const score = (id) => [...group.members].reduce((sum, other) => sum + (other === id ? 0 : (ties.get(pairKey(id, other)) ?? 0) + strengthOf(id, other) * 0.1), 0)
    return [...group.members].sort((a, b) => score(b) - score(a)).slice(0, GROUPS.sendMost)
  }

  /** A typed name replaces the group's; an empty one hides it for good, unless the group later changes a lot. */
  function rename(key, text) {
    const group = groups.find((g) => g.key === key)
    if (!group) return
    const name = text.trim()
    Object.assign(group, name ? { name, namedFor: [...group.members], state: "named", grewAt: latestId() } : { name: "", namedFor: [...group.members], state: "dismissed" })
    onChange?.()
  }

  /** The newest thought's id: posts so far. A name counts its fade from when it was given. */
  function latestId() {
    return Math.max(0, ...ids())
  }

  function groupOf(id) {
    return groups.find((g) => g.members.has(id) && g.members.size >= GROUPS.showSize)
  }

  /** How bright a group's name is: 1 until `fadeStart` posts pass without the group growing, 0 at `fadeGone`. */
  function fadeOf(group) {
    const since = latestId() - group.grewAt
    return Math.max(0, Math.min(1, 1 - (since - GROUPS.fadeStart) / (GROUPS.fadeGone - GROUPS.fadeStart)))
  }

  function restore(saved) {
    groups = (saved ?? []).map((g) => ({ ...g, members: new Set(g.members), state: g.state === "naming" ? "waiting" : g.state, conditions: [false, false, false, false] }))
    nextKey = Math.max(1, ...groups.map((g) => g.key + 1))
  }

  function snapshot() {
    return groups.map(({ key, members, changedAt, grewAt, name, namedFor, state }) => ({ key, members: [...members], changedAt, grewAt, name, namedFor, state }))
  }
}

/** Ties between existing thoughts: clearly related = 1, loosely = 0.5; unrelated and unchecked pairs are absent. */
function tiesFrom(grades, present) {
  const ties = new Map()
  for (const [key, grade] of grades) {
    if (grade < 1) continue
    const [a, b] = key.split("-").map(Number)
    if (present.has(a) && present.has(b)) ties.set(key, grade >= 2 ? 1 : 0.5)
  }
  return ties
}

/**
 * Label propagation over the ties, then trimming; groups of at least `showSize`, as sets of ids.
 * One well-connected thought can spread its label across several themes, making a blob that trimming cuts down to a
 * single tight core. The thoughts trimmed off get another pass among themselves, so a second theme inside the blob
 * still becomes its own group.
 */
function findGroups(ties, present, depth = 0) {
  const neighbors = new Map([...present].map((id) => [id, []]))
  for (const [key, weight] of ties) {
    const [a, b] = key.split("-").map(Number)
    if (!present.has(a) || !present.has(b)) continue
    neighbors.get(a).push([b, weight])
    neighbors.get(b).push([a, weight])
  }
  const label = new Map([...present].map((id) => [id, id]))
  const order = [...present].sort((a, b) => a - b)
  for (let round = 0; round < 20; round++) {
    let moved = false
    for (const id of order) {
      const votes = new Map()
      for (const [other, weight] of neighbors.get(id)) votes.set(label.get(other), (votes.get(label.get(other)) ?? 0) + weight)
      if (!votes.size) continue
      const current = label.get(id)
      let best = current
      let bestVotes = votes.get(current) ?? 0
      for (const [candidate, count] of votes) if (count > bestVotes || (count === bestVotes && candidate < best && best !== current)) (best = candidate), (bestVotes = count)
      if (best !== current) label.set(id, best), (moved = true)
    }
    if (!moved) break
  }
  const byLabel = new Map()
  for (const [id, l] of label) byLabel.set(l, [...(byLabel.get(l) ?? []), id])
  const groups = []
  for (const members of byLabel.values()) {
    const kept = trim(new Set(members), ties)
    if (kept.size >= GROUPS.showSize) groups.push(kept)
    const rest = new Set(members.filter((id) => !kept.has(id)))
    if (rest.size >= GROUPS.showSize && rest.size < members.length && depth < 4) groups.push(...findGroups(ties, rest, depth + 1))
  }
  return groups
}

/** Drops the least-tied member, one at a time, until everyone is tied to at least `memberTies` of the rest. */
function trim(members, ties) {
  for (;;) {
    if (members.size < GROUPS.showSize) return members
    const need = Math.ceil((members.size - 1) * GROUPS.memberTies)
    let worst
    let worstCount = Infinity
    for (const id of members) {
      let count = 0
      for (const other of members) if (other !== id && ties.has(pairKey(id, other))) count++
      if (count < worstCount || (count === worstCount && id > worst)) (worst = id), (worstCount = count)
    }
    if (worstCount >= need) return members
    members.delete(worst)
  }
}

function jaccard(a, b) {
  let shared = 0
  for (const id of a) if (b.has(id)) shared++
  return shared / (a.size + b.size - shared || 1)
}

/** Share of `named` (the members a name was given for) still in `members`. */
function overlap(named, members) {
  if (!named?.length) return 1
  return named.filter((id) => members.has(id)).length / named.length
}

function median(values) {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

const pairKey = (a, b) => (a < b ? `${a}-${b}` : `${b}-${a}`)
