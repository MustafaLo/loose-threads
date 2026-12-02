import { CHECKERS, grade, keyFor } from "./meaning/checker.js"

/**
 * Which notes link to which. Embeddings propose: a note's candidates are its `candidates` most similar earlier notes.
 * A checker LLM decides: it grades each candidate once (see meaning/checker.js), and the grades are kept for good,
 * so nothing is asked twice and a reload costs nothing. A note links to its best `perNote` approved candidates;
 * later notes can link to it too. Without a checker, the closest `perNote` above `tentativeMin` show as tentative.
 */
export const LINKS = { candidates: 20, perNote: 3, tentativeMin: 0.15, failPauseMs: 20000 }

/**
 * `settings()` returns { checker, key, isOn }. `candidatesFor(id)` returns [{ id, text, sim }] for a note's earlier
 * notes, most similar first, or undefined while it is not ready (not embedded yet).
 * `onChecked(id)` runs after a note's grades arrive; `onProblem(message)` reports something the user should fix.
 * `onKey(state, detail)` reports what each check said about the key: "ok", "rejected", "limited" (detail: when the pause
 * ends, ms since 1970) or "failed" (detail: the error). `onCall()` runs as each request to the checker is sent.
 */
export function createLinks({ settings, candidatesFor, textOf, onChecked, onProblem, onKey, onCall }) {
  const grades = new Map()
  const checked = new Set()
  const queue = []
  let current
  let pausedUntil = 0
  let rejectedKey
  let timer

  return {
    /** Lets a key that was rejected be tried again (after it's changed, or a test says it works). */
    forgiveKey: () => (rejectedKey = undefined),
    gradeOf: (a, b) => grades.get(pairKey(a, b)),
    isChecked: (id) => checked.has(id),
    isWaiting: (id) => current === id || queue.includes(id),
    get checking() {
      return current
    },
    request,
    forget,
    restore,
    snapshot,
    resume: pump,
  }

  /** Queues a note for checking; a just-posted note goes first, so its links come back while you watch. */
  function request(id, { first = false } = {}) {
    if (checked.has(id) || current === id || queue.includes(id)) return
    if (first) queue.unshift(id)
    else queue.push(id)
    pump()
  }

  /** Drops a deleted note's grades and its place in the queue. */
  function forget(id) {
    checked.delete(id)
    const i = queue.indexOf(id)
    if (i >= 0) queue.splice(i, 1)
    for (const key of [...grades.keys()]) {
      const [a, b] = key.split("-").map(Number)
      if (a === id || b === id) grades.delete(key)
    }
  }

  function restore(saved) {
    for (const [key, g] of saved?.grades ?? []) grades.set(key, g)
    for (const id of saved?.checked ?? []) checked.add(id)
  }

  function snapshot() {
    return { grades: [...grades], checked: [...checked] }
  }

  async function pump() {
    clearTimeout(timer)
    if (current !== undefined || !queue.length) return
    const { checker, key: savedKey, isOn } = settings()
    if (!isOn || !checker) return
    const wait = pausedUntil - Date.now()
    if (wait > 0) return void (timer = setTimeout(pump, wait))
    const key = await keyFor(checker, savedKey)
    if (!key || key === rejectedKey) return
    const id = queue[0]
    const candidates = candidatesFor(id)
    if (!candidates) {
      queue.push(queue.shift())
      return void (timer = setTimeout(pump, 1000))
    }
    queue.shift()
    current = id
    try {
      if (candidates.length) {
        onCall()
        const result = await grade(checker, key, textOf(id), candidates.map((c) => c.text))
        candidates.forEach((c, i) => {
          if (result[i] !== null) grades.set(pairKey(id, c.id), result[i])
        })
      }
      checked.add(id)
      current = undefined
      if (candidates.length) onKey("ok")
      onChecked(id)
    } catch (error) {
      current = undefined
      queue.unshift(id)
      if (error.status === 401 || error.status === 403) {
        rejectedKey = key
        onKey("rejected")
        onProblem("The checker rejected the API key. Check it in the links settings.")
      } else {
        pausedUntil = Date.now() + (error.retryAfter ? error.retryAfter * 1000 : LINKS.failPauseMs)
        if (error.status === 429) onKey("limited", pausedUntil)
        else onKey("failed", error.message)
      }
      console.warn("link check failed", error)
    }
    timer = setTimeout(pump, CHECKERS[checker].gapMs)
  }
}

export const pairKey = (a, b) => (a < b ? `${a}-${b}` : `${b}-${a}`)
