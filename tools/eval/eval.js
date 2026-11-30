import { pipeline, env } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js"
import { MODEL, readThought } from "../../src/meaning/model.js"
import { centered, sentenceCenter } from "../../src/meaning/center.js"

/**
 * Option 3 ("checked links") against the raw-embedding baseline.
 * - Baseline: a note's links are its LINKS most similar notes above a cutoff.
 * - Option 3: when a note is posted, a checker grades its K closest earlier notes (0 unrelated, 1 loosely, 2 clearly
 *   related). Grades adjust those pairs' scores; pairs never graded keep their embedding score.
 * - Option 1: categories. A posted note is compared with the category descriptions by embedding; only when none fits
 *   (best similarity under `fit`) does the LLM sort it into categories or create one. Each note's vector is then mixed
 *   with its categories: original + dial × confidence × (categories weighted by share). Run once per `fit`, since that
 *   decides which notes reach the LLM.
 * Truth comes from the labels: two notes are related if they share a topic.
 * LLM answers are cached in localStorage per checker, so a rerun costs nothing.
 */
const LINKS = 3
const MAX_K = 20
const KS = [5, 10, 20]
const CUTOFFS = Array.from({ length: 13 }, (_, i) => +(0.0 + i * 0.025).toFixed(3))
const TUNE = (n) => n.id <= 60
const TEST = (n) => n.id > 60
/**
 * How each grade changes a pair's score: veto only removes "unrelated"; graded also rewards "clearly related";
 * checked-only also drops every pair the checker never saw, so a vetoed link can't be replaced by an unchecked one.
 */
const VARIANTS = {
  veto: { grades: { 0: 0, 1: 1, 2: 1 }, unchecked: 1 },
  graded: { grades: { 0: 0, 1: 0.7, 2: 1.3 }, unchecked: 1 },
  "checked only": { grades: { 0: 0, 1: 1, 2: 1.3 }, unchecked: 0 },
}
const CHECKER = { name: "cohere:command-a-03-2025", model: "command-a-03-2025", gapMs: 3200 }
/** Option 1 settings: each `fit` is a separate posting run; dial, floor and cutoff are tuned afterwards without new calls. */
const FITS = [0.2, 0.3]
const DIALS = [0.3, 0.5, 0.8, 1.2]
const FLOORS = [0.05, 0.1, 0.15, 0.2]
const CACHE_KEY = `eval:grades:v3:${CHECKER.name}`

env.allowLocalModels = false
const log = (line) => (document.querySelector("#log").textContent += line + "\n")
window.evalState = { stage: "starting" }

const { notes } = await (await fetch("./notes.json", { cache: "no-store" })).json()
const byId = new Map(notes.map((n) => [n.id, n]))
const related = (a, b) => a.topics.some((t) => b.topics.includes(t))

// ——— embeddings, once ———
log(`embedding ${notes.length} notes with ${MODEL}…`)
const extract = await pipeline("feature-extraction", MODEL, { device: "wasm", dtype: "q8" })
const raw = new Map()
for (const n of notes) raw.set(n.id, (await readThought(extract, n.text)).vector)
const dot = (a, b) => {
  let s = 0
  for (let k = 0; k < a.length; k++) s += a[k] * b[k]
  return s
}
/** Similarities on a board of `ids`, centered the way the app centers that board. */
function similarities(ids) {
  const center = sentenceCenter(ids.map((id) => raw.get(id)))
  const v = new Map(ids.map((id) => [id, centered(raw.get(id), center)]))
  return (a, b) => dot(v.get(a), v.get(b))
}

// ——— checker grades, posted in order ———
const cache = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "{}")
const pairKey = (a, b) => (a < b ? `${a}-${b}` : `${b}-${a}`)
const candidatesAtPost = new Map()
let calls = 0
let checkerMs = 0
const key = await cohereKey()
if (!key) throw log("no Cohere key found in .env or the names dialog"), new Error("no key")

window.evalState = { stage: "grading", done: 0 }
for (const n of notes) {
  const earlier = notes.filter((m) => m.id < n.id).map((m) => m.id)
  if (!earlier.length) continue
  const sim = similarities([...earlier, n.id])
  const ranked = earlier.sort((a, b) => sim(n.id, b) - sim(n.id, a)).slice(0, MAX_K)
  candidatesAtPost.set(n.id, ranked)
  const missing = ranked.filter((id) => !(pairKey(n.id, id) in cache))
  if (missing.length) {
    const started = performance.now()
    const grades = await grade(n, missing.map((id) => byId.get(id)))
    checkerMs += performance.now() - started
    calls++
    missing.forEach((id, i) => (cache[pairKey(n.id, id)] = grades[i]))
    localStorage.setItem(CACHE_KEY, JSON.stringify(cache))
    await new Promise((r) => setTimeout(r, CHECKER.gapMs))
  }
  window.evalState.done = n.id
  if (n.id % 10 === 0) log(`  graded through note ${n.id}`)
}

// ——— option 1: categories, posted in order ———
const sortRuns = {}
let sortCalls = 0
for (const fit of FITS) {
  const sortKey = `eval:sort:v2:${CHECKER.name}:${fit}`
  const decisions = JSON.parse(localStorage.getItem(sortKey) ?? "{}")
  const categories = []
  const anchors = new Map()
  let runCalls = 0
  window.evalState = { stage: `sorting (fit ${fit})`, done: 0 }
  for (const n of notes) {
    const board = notes.filter((m) => m.id <= n.id).map((m) => m.id)
    const center = sentenceCenter(board.map((id) => raw.get(id)))
    const own = centered(raw.get(n.id), center)
    const best = Math.max(-1, ...categories.map((c) => dot(own, centered(c.vector, center))))
    if (best < fit) {
      if (!(n.id in decisions)) {
        decisions[n.id] = await sort(n, categories)
        localStorage.setItem(sortKey, JSON.stringify(decisions))
        runCalls++
        await new Promise((r) => setTimeout(r, CHECKER.gapMs))
      } else runCalls++
      const { existing, created } = decisions[n.id]
      for (const c of created) {
        if (categories.some((k) => k.name.toLowerCase() === c.name.toLowerCase())) continue
        categories.push({ ...c, born: n.id, vector: (await readThought(extract, `${c.name}: ${c.description}`)).vector })
      }
      const names = [...existing, ...created.map((c) => c.name)].map((x) => x.toLowerCase())
      anchors.set(n.id, categories.flatMap((c, i) => (names.includes(c.name.toLowerCase()) ? [i] : [])))
    }
    window.evalState.done = n.id
  }
  sortRuns[fit] = { categories, anchors, calls: runCalls }
  sortCalls += runCalls
  log(`  option 1, fit ${fit}: ${runCalls} LLM calls, ${categories.length} categories`)
}

/** Each note's mixed vector on a board of `ids`, using the categories that existed by the board's last note. */
function mixedVectors(ids, { fit, dial, floor }) {
  const { categories, anchors } = sortRuns[fit]
  const latest = Math.max(...ids)
  const center = sentenceCenter(ids.map((id) => raw.get(id)))
  const cats = categories.map((c, i) => ({ i, v: centered(c.vector, center), born: c.born })).filter((c) => c.born <= latest)
  const out = new Map()
  for (const id of ids) {
    const own = centered(raw.get(id), center)
    const anchored = anchors.get(id) ?? []
    const shares = cats.map((c) => {
      const s = dot(own, c.v)
      return { c, s: anchored.includes(c.i) ? Math.max(s, fit) : s }
    })
    const weights = shares.map(({ s }) => Math.max(0, s - floor))
    const total = weights.reduce((a, b) => a + b, 0)
    const v = Float32Array.from(own)
    if (total > 0) {
      const confidence = Math.min(1, Math.max(...shares.map((x) => x.s)) / fit)
      shares.forEach(({ c }, k) => {
        const w = (dial * confidence * weights[k]) / total
        for (let d = 0; d < v.length; d++) v[d] += w * c.v[d]
      })
    }
    const length = Math.hypot(...v) || 1
    out.set(id, v.map((x) => x / length))
  }
  return out
}

// ——— links and scores ———
/** Each note's links on a board of `ids`: top LINKS by (corrected) score above `cutoff`. */
function linksOn(ids, { cutoff, k, variant, fit, dial, floor }) {
  const mixed = fit !== undefined && mixedVectors(ids, { fit, dial, floor })
  const sim = mixed ? (a, b) => dot(mixed.get(a), mixed.get(b)) : similarities(ids)
  const judged = new Map()
  if (variant)
    for (const id of ids) for (const c of (candidatesAtPost.get(id) ?? []).slice(0, k)) if (ids.includes(c)) judged.set(pairKey(id, c), cache[pairKey(id, c)])
  const score = (a, b) => {
    const g = judged.get(pairKey(a, b))
    if (!variant) return sim(a, b)
    return sim(a, b) * (g === undefined || g === null ? VARIANTS[variant].unchecked : VARIANTS[variant].grades[g])
  }
  const links = new Map()
  const top = new Map()
  for (const a of ids) {
    const ranked = ids.filter((b) => b !== a).map((b) => [b, score(a, b)]).sort((x, y) => y[1] - x[1])
    top.set(a, ranked[0]?.[0])
    links.set(a, ranked.filter(([, s]) => s >= cutoff && s > 0).slice(0, LINKS).map(([b]) => b))
  }
  return { links, top }
}

const allIds = notes.map((n) => n.id)
function score(settings, inRange) {
  const { links, top } = linksOn(allIds, settings)
  const range = notes.filter(inRange)
  let drawn = 0
  let good = 0
  let topGood = 0
  let missed = 0
  let couldLink = 0
  for (const n of range) {
    const ls = links.get(n.id)
    drawn += ls.length
    good += ls.filter((id) => related(n, byId.get(id))).length
    if (related(n, byId.get(top.get(n.id)))) topGood++
    if (notes.some((m) => m.id !== n.id && related(n, m))) {
      couldLink++
      if (!ls.some((id) => related(n, byId.get(id)))) missed++
    }
  }
  const linked = (a, b) => links.get(a).includes(b) || links.get(b).includes(a)
  const trapPairs = []
  for (const a of notes) for (const b of notes) if (a.id < b.id && a.trap && a.trap === b.trap) trapPairs.push([a, b])
  const badTraps = trapPairs.filter(([a, b]) => !related(a, b))
  const goodTraps = trapPairs.filter(([a, b]) => related(a, b))
  const accuracy = drawn ? good / drawn : 0
  const coverage = couldLink ? 1 - missed / couldLink : 0
  return {
    accuracy,
    topMatch: topGood / range.length,
    missed: couldLink ? missed / couldLink : 0,
    linksPerNote: drawn / range.length,
    badTrapLinked: badTraps.filter(([a, b]) => linked(a.id, b.id)).length / badTraps.length,
    goodTrapLinked: goodTraps.filter(([a, b]) => linked(a.id, b.id)).length / goodTraps.length,
    f: accuracy + coverage ? (2 * accuracy * coverage) / (accuracy + coverage) : 0,
    trapDetail: trapPairs.map(([a, b]) => ({ a: a.id, b: b.id, trap: a.trap, shouldLink: related(a, b), linked: linked(a.id, b.id) })),
    links,
  }
}

/** How much a note's links at the moment it was posted differ from its links on the finished board (0 = same). */
function churn(settings) {
  const final = linksOn(allIds, settings).links
  let total = 0
  let counted = 0
  for (const n of notes.filter(TEST)) {
    const atPost = linksOn(notes.filter((m) => m.id <= n.id).map((m) => m.id), settings).links.get(n.id)
    if (!atPost.length) continue
    total += 1 - atPost.filter((id) => final.get(n.id).includes(id)).length / atPost.length
    counted++
  }
  return counted ? total / counted : 0
}

function tune(options) {
  let best
  for (const o of options) {
    const s = score(o, TUNE)
    if (!best || s.f > best.s.f) best = { o, s }
  }
  return best.o
}

window.evalState = { stage: "scoring" }
const runs = {
  baseline: tune(CUTOFFS.map((cutoff) => ({ cutoff }))),
}
for (const variant of Object.keys(VARIANTS)) runs[`option 3 (${variant})`] = tune(KS.flatMap((k) => CUTOFFS.map((cutoff) => ({ cutoff, k, variant }))))
runs["option 1"] = tune(FITS.flatMap((fit) => DIALS.flatMap((dial) => FLOORS.flatMap((floor) => CUTOFFS.map((cutoff) => ({ cutoff, fit, dial, floor }))))))

const results = {}
for (const [name, settings] of Object.entries(runs)) {
  const s = score(settings, TEST)
  results[name] = { settings, ...s, churn: churn(settings) }
}
const gradeCounts = Object.values(cache).reduce((c, g) => ((c[g] = (c[g] ?? 0) + 1), c), {})

// ——— examples: test-range links option 3 changed ———
const base = results.baseline.links
const best = Object.keys(results).filter((n) => n.startsWith("option 3")).sort((a, b) => results[b].f - results[a].f)[0]
const opt = results[best].links
const changes = { removedWrong: [], removedRight: [], added: [] }
for (const n of notes.filter(TEST)) {
  for (const id of base.get(n.id)) if (!opt.get(n.id).includes(id)) (related(n, byId.get(id)) ? changes.removedRight : changes.removedWrong).push([n.id, id])
  for (const id of opt.get(n.id)) if (!base.get(n.id).includes(id)) changes.added.push([n.id, id, related(n, byId.get(id))])
}

render(results)
/** Every link each method drew for the test notes, with the labels and the checker's grade, for checking by hand. */
const chosenSort = sortRuns[runs["option 1"].fit]
window.evalReport = {
  checker: CHECKER.name,
  option1: {
    fit: runs["option 1"].fit,
    calls: chosenSort.calls,
    categories: chosenSort.categories.map(({ name, description, born }) => ({ name, description, createdBy: born })),
    sortedByLLM: Object.fromEntries([...chosenSort.anchors].map(([id, cats]) => [id, cats.map((i) => chosenSort.categories[i].name)])),
  },
  grades: cache,
  methods: Object.fromEntries(
    Object.entries(results).map(([name, r]) => [
      name,
      {
        settings: r.settings,
        notes: notes.filter(TEST).map((n) => ({
          id: n.id,
          text: n.text,
          topics: n.topics,
          links: r.links.get(n.id).map((id) => ({ id, text: byId.get(id).text, topics: byId.get(id).topics, related: related(n, byId.get(id)), grade: cache[pairKey(n.id, id)] ?? "not checked" })),
        })),
      },
    ]),
  ),
}
window.evalState = {
  stage: "done",
  calls,
  option1Calls: Object.fromEntries(FITS.map((fit) => [fit, sortRuns[fit].calls])),
  option1Categories: Object.fromEntries(FITS.map((fit) => [fit, sortRuns[fit].categories.map((c) => c.name)])),
  secondsPerCall: calls ? +(checkerMs / calls / 1000).toFixed(2) : 0,
  gradeCounts,
  best,
  results: Object.fromEntries(Object.entries(results).map(([k, { links, trapDetail, ...rest }]) => [k, rest])),
  traps: { baseline: results.baseline.trapDetail, [best]: results[best].trapDetail },
  changes,
}
log("done")

function render(results) {
  const pct = (x) => `${Math.round(x * 100)}%`
  const rows = Object.entries(results)
    .map(([name, r]) => `<tr><td>${name}</td><td>${JSON.stringify(r.settings)}</td><td>${pct(r.accuracy)}</td><td>${pct(r.topMatch)}</td><td>${pct(r.missed)}</td><td>${r.linksPerNote.toFixed(1)}</td><td>${pct(r.badTrapLinked)}</td><td>${pct(r.goodTrapLinked)}</td><td>${pct(r.churn)}</td></tr>`)
    .join("")
  document.querySelector("#results").innerHTML =
    `<table><tr><th>method</th><th>settings (tuned on 1–60)</th><th>link accuracy</th><th>top match</th><th>missed</th><th>links/note</th><th>bad trap links</th><th>good trap links</th><th>churn</th></tr>${rows}</table>`
}

/** Candidates are lettered A, B, C…, and the reply maps each letter to a grade, so answers can't shift onto the wrong pair. */
async function grade(note, candidates) {
  const letters = candidates.map((_, i) => String.fromCharCode(65 + i))
  const list = candidates.map((c, i) => `${letters[i]}. ${c.text}`).join("\n")
  const body = {
    model: CHECKER.model,
    temperature: 0,
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content:
          "You judge whether short personal notes are about related things. Judge by subject matter, not by shared words, sentence shape or tone. Grade each lettered candidate against the new note: 0 = unrelated, 1 = loosely related, 2 = clearly related. Do not grade the new note itself. Reply with only JSON mapping each candidate letter to its grade, for example {\"A\": 0, \"B\": 2}.",
      },
      { role: "user", content: `New note: ${note.text}\n\nCandidates:\n${list}` },
    ],
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await fetch("https://api.cohere.com/v2/chat", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
    if (response.status === 429) {
      await new Promise((r) => setTimeout(r, 15000))
      attempt--
      continue
    }
    if (!response.ok) throw new Error(`Cohere ${response.status}`)
    const data = await response.json()
    const text = data.message?.content?.find((p) => p.type === "text")?.text ?? "{}"
    let reply = {}
    try {
      reply = JSON.parse(text)
    } catch {}
    const grades = letters.map((l) => reply[l])
    if (grades.every((g) => Number.isFinite(Number(g)) && g !== null && g !== "")) return grades.map((g) => Math.max(0, Math.min(2, Math.round(Number(g)))))
    log(`  note ${note.id}: grades missing for ${letters.filter((l, i) => !Number.isFinite(Number(grades[i]))).join("")}, asking again`)
  }
  log(`  note ${note.id}: no usable grades, leaving these pairs unchecked`)
  return candidates.map(() => null)
}

/** Option 1's only LLM call: put a note that fits no category into existing ones, or create new broad ones. */
async function sort(note, categories) {
  const list = categories.length ? categories.map((c) => `- ${c.name}: ${c.description}`).join("\n") : "(none yet)"
  const body = {
    model: CHECKER.model,
    temperature: 0,
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content:
          'You sort a person\'s short notes into broad topic categories. Decide which of the listed categories this note belongs to: only categories it is actually about, at most 2. If none of them fit, create a new category instead. A new category is broad (like "exercise and fitness" or "money"), 1 to 4 words, with a one-line description listing typical things in it. Reply with only JSON: {"belongs_to": [names of listed categories this note is about, often empty], "create": [{"name": "...", "description": "..."}]}. Use "create" only when "belongs_to" is empty.',
      },
      { role: "user", content: `Categories:\n${list}\n\nNote: ${note.text}` },
    ],
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await fetch("https://api.cohere.com/v2/chat", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
    if (response.status === 429) {
      await new Promise((r) => setTimeout(r, 15000))
      attempt--
      continue
    }
    if (!response.ok) throw new Error(`Cohere ${response.status}`)
    const data = await response.json()
    let reply = {}
    try {
      reply = JSON.parse(data.message?.content?.find((p) => p.type === "text")?.text ?? "{}")
    } catch {}
    const known = new Set(categories.map((c) => c.name.toLowerCase()))
    const existing = (Array.isArray(reply.belongs_to) ? reply.belongs_to : []).filter((x) => typeof x === "string" && known.has(x.toLowerCase()))
    const created = (Array.isArray(reply.create) ? reply.create : []).filter((c) => c && typeof c.name === "string" && typeof c.description === "string")
    if (existing.length || created.length) return { existing: existing.slice(0, 2), created: created.slice(0, 2 - Math.min(2, existing.length)) }
    log(`  note ${note.id}: no usable categories, asking again`)
  }
  log(`  note ${note.id}: left unsorted`)
  return { existing: [], created: [] }
}

async function cohereKey() {
  try {
    const text = await (await fetch("/.env", { cache: "no-store" })).text()
    const match = text.match(/^\s*COHERE_API_KEY\s*=\s*["']?([^"'\s]+)/m)
    if (match) return match[1]
  } catch {}
  return localStorage.getItem("thought-drifts:cohere-key") || ""
}
