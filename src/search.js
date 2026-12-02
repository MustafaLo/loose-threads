/**
 * Search (⌥K): highlights the thoughts that match a query, by meaning and by plain words. No links are drawn.
 * Meaning: the query is embedded like a thought (same "clustering: " prefix; "search_query: " was no better on the demo
 * board) and compared with every thought; a thought counts when it's at least `closeness` similar and within `nearBest`
 * of the best match, so a vague query lights up little or nothing instead of the board's least-bad thoughts. Tuned on
 * 10 queries over the demo board: 28 of 36 on-topic thoughts found, 9 others shown (several fair, like the tomato post
 * for "plants"). Words: a thought whose words start with every word of the query always counts, and
 * those words are highlighted on its card.
 * `score(text)` resolves to [{ id, sim }] for every embedded thought (undefined if the model isn't ready);
 * `textOf(id)` gives a thought's text; `onResults(ids)` and `onClose()` let main.js zoom and restore the view.
 */
export const SEARCH = { closeness: 0.18, nearBest: 0.16, waitMs: 200, minLength: 2 }

export function createSearch({ bar, input, count, score, ids, textOf, onResults, onClose }) {
  const state = { isOpen: false, ids: new Set(), terms: [], amount: 0 }
  let timer
  let asked = 0

  input.addEventListener("input", () => {
    clearTimeout(timer)
    timer = setTimeout(run, SEARCH.waitMs)
  })
  input.addEventListener("keydown", (e) => {
    e.stopPropagation()
    if (e.key === "Escape") close()
    if (e.key === "Enter") clearTimeout(timer), run()
    if (isSearchKey(e)) e.preventDefault(), input.select()
  })

  return {
    open,
    close,
    get isOpen() {
      return state.isOpen
    },
    /** What render needs: the matching ids, the query's words, and how far the board has dimmed (0..1). */
    get view() {
      return state.amount > 0.01 ? state : undefined
    },
    step(k) {
      const target = state.isOpen && state.ids.size ? 1 : 0
      state.amount += (target - state.amount) * k
    },
  }

  function open() {
    if (state.isOpen) return input.select()
    state.isOpen = true
    bar.hidden = false
    input.value = ""
    count.textContent = ""
    input.focus()
  }

  function close() {
    if (!state.isOpen) return
    clearTimeout(timer)
    asked++
    state.isOpen = false
    state.ids = new Set()
    bar.hidden = true
    input.blur()
    onClose()
  }

  async function run() {
    const query = input.value.trim()
    const ask = ++asked
    if (query.length < SEARCH.minLength) {
      state.ids = new Set()
      state.terms = []
      count.textContent = ""
      return
    }
    const terms = query.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? []
    const byWords = ids().filter((id) => hasWords(textOf(id), terms))
    const scores = await score(query)
    if (ask !== asked) return
    const best = Math.max(0, ...(scores ?? []).map((s) => s.sim))
    const byMeaning = (scores ?? []).filter((s) => s.sim >= SEARCH.closeness && s.sim >= best - SEARCH.nearBest).map((s) => s.id)
    state.ids = new Set([...byWords, ...byMeaning])
    state.terms = terms
    count.textContent = scores ? (state.ids.size ? `${state.ids.size} ${state.ids.size === 1 ? "match" : "matches"}` : "no matches") : "reading…"
    if (state.ids.size) onResults([...state.ids])
  }
}

/** ⌥K (Alt+K). Matched by key position, since on a Mac ⌥K types "˚". */
export function isSearchKey(e) {
  return e.altKey && !e.metaKey && !e.ctrlKey && e.code === "KeyK"
}

/** Whether every term starts some word of `text` ("japan" finds "Japanese"). */
function hasWords(text, terms) {
  if (!terms.length) return false
  const words = text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? []
  return terms.every((term) => words.some((w) => w.startsWith(term)))
}
