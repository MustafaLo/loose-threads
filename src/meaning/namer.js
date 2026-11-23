/**
 * Names clusters with an LLM (Cohere), sparingly:
 * - A cluster is named when it first forms, and renamed only when about a third of its members have changed
 *   since it was last named. One new thought joining a big cluster does not trigger a call.
 * - Requests wait for the board to settle (SETTLE_MS after the last change), batch every cluster that needs a
 *   name into one call, and go out at most once per MIN_GAP_MS.
 * - Names are cached by member set and saved, so a reload or a cluster returning to the same members costs nothing.
 * Until a name arrives, or with no key, clusters keep their stand-in names from clusters.js.
 */
const API = "https://api.cohere.com/v2/chat"
const MODEL = "command-r7b-12-2024"
const SETTLE_MS = 3000
const MIN_GAP_MS = 10000
const BACKOFF_MS = { rateLimited: 60000, failed: 30000 }
/** Jaccard overlap below this, between the members now and when last named, means the cluster changed enough to rename. */
const RENAME_BELOW = 2 / 3
const MAX_NOTES = 10
const MAX_NOTE_CHARS = 200
const CACHE_KEY = "thought-drifts:names:v1"
const CACHE_LIMIT = 300

export const SYSTEM_PROMPT = `You name groups of a person's short notes and ideas on a thinking board.
Each group was formed automatically because its notes are similar in meaning.

Give each group an evocative name: a short phrase that captures the feeling or
territory of the group, open to interpretation, more like a chapter title than
a category label. It should leave room for the group to grow and drift.

How to name:
- Capture the mood or territory the notes share, not their literal content.
  Prefer an image or a phrase ("slow mornings", "on the move") over a plain
  category ("coffee", "travel").
- Stay grounded: someone glancing at the name should be able to guess the kind
  of notes inside. Evocative, not abstract.
- Notes are listed from most typical to least typical. Weigh the first ones most.
  The last ones may be loose fits: they should still sit comfortably under the
  name, but do not bend the name toward them.
- Never name the group after a single note, example or specific detail.
- 1 to 3 words, lowercase, everyday words. No punctuation.
- Avoid empty or interchangeable names: "thoughts", "ideas", "misc", "stuff",
  "random", "life", "notes", "reflections", "moments", "musings", "things".
- Names must feel distinct from each other and from the existing group names given.
- If a group already has a name and it still fits, keep it exactly. Only change
  it if the group's territory has clearly shifted.

Examples of the level to aim for:
- espresso broke, cold brew steeps overnight, too much caffeine, sourdough starter
  → "slow mornings"   (not "espresso machine", not "food")
- first 10k, knees hurt, half marathon, new running shoes
  → "the long run"   (not "knee pain", not "health")
- deploy failed, slow dashboard, standups run long, out of time
  → "things breaking"   (not "deploys", not "work")
- booked a flight, forgot the charger, jet lag, train across europe
  → "on the move"   (not "jet lag", not "life")
- what if cities had more parks, why time feels faster, ideas drift together
  → "open questions"   (not "parks", not "ideas")

Reply with only JSON: {"<group id>": "<name>", ...} for every group given.`

/**
 * `settings()` returns { key, isOn }. `notesOf(cluster)` returns its members' texts, most typical first.
 * `onName(cluster, name)` shows a name; `onProblem(message)` reports something the user should fix.
 */
export function createNamer({ settings, notesOf, onName, onProblem }) {
  const cache = loadCache()
  let clusters = []
  let settleTimer
  let lastCallAt = 0
  let pausedUntil = 0
  let isCalling = false
  let rejectedKey

  return { update, flush }

  /** Called after every clustering pass with the live clusters. */
  function update(liveClusters) {
    clusters = liveClusters
    for (const cluster of clusters) {
      const cached = cache.get(fingerprint(cluster.members))
      if (cached && cached !== cluster.llmName) {
        cluster.namedMembers = new Set(cluster.members)
        onName(cluster, cached)
      }
    }
    if (needingNames().length) {
      clearTimeout(settleTimer)
      settleTimer = setTimeout(flush, SETTLE_MS)
    }
  }

  function needingNames() {
    return clusters.filter((c) => c.members.size >= 2 && (!c.llmName || overlap(c.namedMembers, c.members) < RENAME_BELOW))
  }

  async function flush() {
    const { key, isOn } = settings()
    if (!isOn || !key || key === rejectedKey || isCalling) return
    const now = Date.now()
    const wait = Math.max(pausedUntil, lastCallAt + MIN_GAP_MS) - now
    if (wait > 0) return void (settleTimer = setTimeout(flush, wait))
    const batch = needingNames()
    if (!batch.length) return

    isCalling = true
    lastCallAt = now
    const sent = batch.map((cluster) => ({ cluster, members: new Set(cluster.members) }))
    try {
      const names = await requestNames(key, sent.map((s) => s.cluster))
      for (const { cluster, members } of sent) {
        const name = cleanName(names[cluster.id])
        if (!name) continue
        cache.set(fingerprint(members), name)
        cluster.namedMembers = members
        if (clusters.includes(cluster)) onName(cluster, name)
      }
      saveCache(cache)
    } catch (error) {
      if (error.status === 401 || error.status === 403) {
        rejectedKey = key
        onProblem("Cohere rejected the API key. Check it in the names settings.")
      } else if (error.status === 429) pausedUntil = Date.now() + BACKOFF_MS.rateLimited
      else pausedUntil = Date.now() + BACKOFF_MS.failed
      console.warn("naming failed", error)
    } finally {
      isCalling = false
      if (needingNames().length) settleTimer = setTimeout(flush, MIN_GAP_MS)
    }
  }

  async function requestNames(key, batch) {
    const others = clusters.filter((c) => !batch.includes(c)).map((c) => c.llmName ?? c.name)
    const groups = batch.map((cluster) => {
      const current = cluster.llmName ? `(current name: "${cluster.llmName}")` : "(no name yet)"
      const notes = notesOf(cluster)
        .slice(0, MAX_NOTES)
        .map((text) => `- ${text.length > MAX_NOTE_CHARS ? text.slice(0, MAX_NOTE_CHARS) + "…" : text}`)
      return `Group ${cluster.id} ${current}\n${notes.join("\n")}`
    })
    const user = `${others.length ? `Other groups on the board (keep names distinct from these): ${others.join(", ")}\n\n` : ""}${groups.join("\n\n")}`
    const response = await fetch(API, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: user },
        ],
        response_format: { type: "json_object" },
        temperature: 0.6,
      }),
    })
    if (!response.ok) throw Object.assign(new Error(`Cohere ${response.status}: ${await response.text()}`), { status: response.status })
    const data = await response.json()
    const text = data.message?.content?.find((part) => part.type === "text")?.text ?? "{}"
    return JSON.parse(text)
  }
}

/** Lowercase, at most 3 words, letters, digits, spaces and apostrophes only; undefined if nothing usable is left. */
function cleanName(raw) {
  if (typeof raw !== "string") return
  const words = raw
    .toLowerCase()
    .replace(/[^a-z0-9' ]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  return words.length ? words.slice(0, 3).join(" ") : undefined
}

function fingerprint(members) {
  return [...members].sort().join(",")
}

function overlap(a, b) {
  if (!a) return 0
  let shared = 0
  for (const x of a) if (b.has(x)) shared++
  return shared / (a.size + b.size - shared || 1)
}

function loadCache() {
  try {
    return new Map(JSON.parse(localStorage.getItem(CACHE_KEY) ?? "[]"))
  } catch {
    return new Map()
  }
}

function saveCache(cache) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify([...cache].slice(-CACHE_LIMIT)))
  } catch {}
}
