import "./migrate.js"
import { createOutline } from "./boundary.js"
import { createCamera } from "./camera.js"
import { createEffects } from "./effects.js"
import { notionCsv, obsidianFiles } from "./export.js"
import { createLinks, LINKS, pairKey } from "./links.js"
import * as sound from "./sound/sounds.js"
import { centered, sentenceCenter } from "./meaning/center.js"
import { CHECKERS, keyFor, nameGroup, testKey } from "./meaning/checker.js"
import { CONDITIONS, createGroups, GROUPS } from "./groups.js"
import { createMeaning } from "./meaning/meaning.js"
import { approach, clamp, mulberry32 } from "./motion.js"
import { isDesktop, onCapture, openFile, saveFile } from "./platform.js"
import { GROUP_DOTS, render } from "./render.js"
import { createSearch, isSearchKey } from "./search.js"
import { SEED_THOUGHTS } from "./seed.js"
import { boardSnapshot, clearBoard, loadBoard, replaceBoard, saveBoard } from "./storage.js"
import { createSync } from "./sync.js"
import { createPalette } from "./palette.js"
import { DEFAULT_GRADIENTS, loadGradients, saveGradients, setGradient, THEMES } from "./themes.js"
import { CARD, createThoughtFactory, dotProduct, expandIconAt, isTruncated, setExpanded, setLinked, setNeighbors, stepThoughts, unlinkNeighbors } from "./thoughts.js"

const MAX_DT = 1 / 30
/**
 * The writing line: it opens as a `stub`, then springs to `width` (world px, the composer is scaled with the board).
 * Damping below critical (2·√stiffness ≈ 46) gives the small overshoot. Placeholder letters rise `roll` px over `rollMs`.
 */
const COMPOSER = { placeholder: "what are you thinking?", stub: 14, width: 208, stiffness: 540, damping: 26, roll: 9, rollMs: 200 }
const CLICK_SLOP = 4
/** The hand-drawn loop around a focused note and its links is drawn on over this long. */
const OUTLINE_DRAW_SECONDS = 2.2
/** Similarities and links are recomputed this long after the board stops changing. */
const REFRESH_DEBOUNCE_MS = 300
const SAVE_DEBOUNCE_MS = 800
/** A posted note's "checking" lines start once its reading animation has reached out to its closest notes (effects.js). */
const CHECKING_AFTER = 3.6
/** Clicking a note zooms to fit it and its links, between these scales, leaving room for the bar and the hud. */
const ZOOM = { min: 0.6, max: 1.6, margin: 90, searchMin: 0.1 }
const LINK_FADE = { in: 4, out: 3 }
/** Who each note pulls toward gently: see nearestPairs. */
const NEAREST = { count: 5, absolute: 0.15, percentile: 0.9, percentileFrom: 15, floor: 0.06 }

const canvas = document.querySelector("#board")
const ctx = canvas.getContext("2d", { alpha: false })
const composer = document.querySelector("#composer")
const composerInput = document.querySelector("#composer-input")
const statsLines = document.querySelectorAll(".hud .stats")
/** The ticker moves at this many px per second, whatever its length. */
const TICKER_SPEED = 28
/** Running totals for the hud, kept across launches: requests sent to the checker, and thoughts read into numbers. */
const COUNTS_KEY = "loose-threads:counts"
const counts = loadCounts()
const toast = document.querySelector("#toast")
const helpDialog = document.querySelector("#help")
const themeButton = document.querySelector("#theme")
const composerLine = document.querySelector("#composer-line")
const composerGhost = document.querySelector("#composer-ghost")
const clearButton = document.querySelector("#clear")
const emptyHint = document.querySelector("#empty")

await Promise.all([document.fonts.load(`${CARD.fontSize}px "JetBrains Mono"`), document.fonts.load(`500 10px "JetBrains Mono"`)]).catch(() => {})

ctx.font = `${CARD.fontSize}px "JetBrains Mono", monospace`
const charWidth = ctx.measureText("M").width
const createThought = createThoughtFactory(charWidth)

const view = { width: 0, height: 0, dpr: 1 }
const camera = createCamera()
/** `x, y` trail the real cursor (`targetX, targetY`) slightly, and velocity comes from event timestamps, so the fields it drives never jump. */
const pointer = { x: -9999, y: -9999, targetX: -9999, targetY: -9999, vx: 0, vy: 0, presence: 0, movedAt: 0, isInside: false }
const gesture = { mode: "idle", startX: 0, startY: 0, lastX: 0, lastY: 0, card: undefined, samples: [] }
const THEME_KEY = "loose-threads:theme"
const CHECKER_KEYS = {
  checker: "loose-threads:checker",
  keys: { groq: "loose-threads:groq-key", cohere: "loose-threads:cohere-key", gemini: "loose-threads:gemini-key" },
}
loadGradients()
let theme = initialTheme()
let composerAnchor
let composerLineState
let time = 0
/** `drift.debug.isFrozen = true` stops the clock so `drift.advance(s)` can step through an animation exactly. */
const debug = { isFrozen: false }

const model = { stage: "loading", progress: 0 }
const meaning = createMeaning({ onStatus: (status) => Object.assign(model, status), onEmbedded })
const effects = createEffects()
const thoughts = []
const byId = (id) => thoughts.find((t) => t.id === id)
/** Whether a checker is set up and has a key, so unchecked links are worth waiting for. */
let checkerReady = false
const links = createLinks({
  settings: checkerSettings,
  candidatesFor,
  textOf: (id) => byId(id)?.text ?? "",
  onChecked,
  onProblem: showToast,
  onKey: setKeyStatus,
  onCall: () => count("llmCalls"),
})
/** Rare names for tight groups (groups.js); named with the same checker and key as links. */
const groups = createGroups({
  grades: () => links.snapshot().grades,
  strengthOf,
  ids: () => thoughts.map((t) => t.id),
  isReady: () => checkerReady && keyStatus.state !== "rejected",
  isDemo: () => isDemo,
  name: async ({ members, others }) => {
    const { checker, key } = checkerSettings()
    count("llmCalls")
    return nameGroup(checker, await keyFor(checker, key), members.map((id) => byId(id)?.text ?? ""), others)
  },
  onChange: () => scheduleSave(),
})
/**
 * Demo mode, for recording: groups are named as soon as they qualify, without waiting to settle. It's saved with the
 * board, so a demo board brings it along on import. Turn it on or off from the console: `drift.demo(true)`.
 */
let isDemo = false
/** Per group, on screen only: how visible its name and dots are, and when each dot lit (for its pulse). */
const groupLooks = new Map()
/**
 * What's known about the checker's key, shown in the hud and the links dialog: "off", "none" (no key), "testing",
 * "ok", "rejected", "unreachable", "limited" (detail: when checks resume) or "failed" (detail: the error).
 */
let keyStatus = { state: "testing" }
/** Centered sentence vectors, every pair's similarity, and all of them sorted for percentiles; rebuilt by `refresh`. */
let similarity = { vectors: new Map(), pairs: new Map(), sorted: [] }
/** Threads on screen, keyed by pair; each fades toward `target`. */
const drawn = new Map()
/** When each just-posted note's "checking" lines may start. */
const checkingFrom = new Map()
let pinned = null
let hovered = null
let savedCamera
/** Where the view was when search first zoomed, so Esc can ease back to it. */
let searchCamera
const search = createSearch({
  bar: document.querySelector("#search"),
  input: document.querySelector("#search-input"),
  count: document.querySelector("#search-count"),
  score: searchScores,
  ids: () => thoughts.map((t) => t.id),
  textOf: (id) => byId(id)?.text ?? "",
  onResults: (ids) => {
    if (!searchCamera) searchCamera = { x: camera.x, y: camera.y, scale: camera.scale }
    fitTo(ids.map(byId).filter(Boolean), ZOOM.searchMin)
  },
  onClose: () => {
    if (searchCamera) easeTo(searchCamera)
    searchCamera = undefined
  },
})
let focusAmount = 0
let focusOutline
let refreshTimer
let saveTimer
/** The background color wheel (palette.js), made in bindPalette. */
let palette
const shownLinks = () => [...drawn.values()].filter((l) => l.target === 1)
const sync = createSync({ files: () => obsidianFiles(thoughts, shownLinks()), onState: showSyncState })
/** Set while a backup replaces the board, so the reload doesn't save the old board over it. */
let isReplacing = false

const isReset = new URLSearchParams(location.search).has("reset")
if (isReset) clearBoard(), history.replaceState(null, "", location.pathname + location.hash)
const saved = isReset ? undefined : loadBoard()
if (saved) restore(saved)

resize()
if (saved?.camera) Object.assign(camera, saved.camera)
else {
  camera.x = view.width / 2
  camera.y = view.height / 2
  camera.scale = 0.72
  camera.centerOn(0, 0, view.width, view.height, 0.9)
}
applyTheme(theme)
bindEvents()
onCapture(postCaptured)
// Restored thoughts already have their saved vectors, so links and pulls are worked out at once. Only thoughts
// without one (first-visit seeds, or ones saved by an older model) are read, which leaves the model free for search.
refresh()
for (const t of thoughts) if (!t.vector) meaning.embed(t.id, t.text)
updateCheckerReady()
setInterval(save, 4000)
addEventListener("pagehide", save)
/** For poking at the board from the console: `drift.similarities()` lists every pair, most similar first; `drift.advance(2)` runs two seconds ahead. */
window.drift = { isDesktop, groups, candidates: candidatesFor, demo: (on = true) => ((isDemo = on), groups.update(), save(), on), camera, pointer, thoughts, links, model, similarities, advance, debug, focus: (id) => (id ? pin(byId(id)) : unpin()) }
requestAnimationFrame(start)

/** Runs the board `seconds` ahead in 60 fps steps and draws once: for checking animations without waiting on the screen. */
function advance(seconds) {
  for (let s = 0; s < seconds; s += 1 / 60) {
    time += 1 / 60
    step(1 / 60)
  }
  draw()
  placeComposer()
  showEmptyHint()
}

/** The example board, on request from the empty board: the starter thoughts, read and checked as if just posted. */
function loadExample() {
  seed()
  for (const t of thoughts) meaning.embed(t.id, t.text)
  camera.centerOn(0, 0, view.width, view.height, 0.9)
  refresh()
  scheduleSave()
}

/** Scatters the starter thoughts so you can watch them find each other. */
function seed() {
  const rand = mulberry32(3)
  for (const [i, text] of SEED_THOUGHTS.entries()) {
    const angle = rand() * Math.PI * 2
    const radius = 120 + rand() * 520
    const thought = createThought({ text, x: Math.cos(angle) * radius * 1.4, y: Math.sin(angle) * radius })
    thought.appear = -i * 0.06
    thought.riseFrom = 10
    thoughts.push(thought)
  }
}

function restore(board) {
  for (const saved of board.thoughts) {
    const thought = createThought({ id: saved.id, text: saved.text, x: saved.x, y: saved.y, createdAt: saved.createdAt ?? null })
    thought.vector = saved.vector
    thought.isRestored = true
    thought.riseFrom = 6
    thoughts.push(thought)
  }
  links.restore(board.links)
  groups.restore(board.groups)
  isDemo = Boolean(board.demo)
}

/**
 * A thought comes back from the model with its sentence vector and one vector per word.
 * Restored thoughts are only read when their vector wasn't saved (or came from an older model); they shimmer instead
 * of replaying the reading animation.
 * A just-posted note plays the reading animation, then has its links checked first in line.
 */
function onEmbedded(id, vector, words, tokens) {
  const thought = byId(id)
  if (!thought) return
  const isNew = !thought.vector
  thought.vector = vector
  if (isNew) count("embeddings")
  if (isNew && tokens && !thought.isRestored) {
    effects.reading(thought, { tokens, vector, targets: closestTo(thought) }, time)
    checkingFrom.set(id, time + CHECKING_AFTER)
    refresh()
    links.request(id, { first: true })
  } else effects.shimmer(thought, time)
  if (isNew) scheduleSave()
  scheduleRefresh()
}

/** The thoughts most like `thought`, centered the way the board is (see meaning/center.js). Up to 3, most similar first. */
function closestTo(thought) {
  const embedded = thoughts.filter((t) => t.vector)
  if (embedded.length < 2) return []
  const center = sentenceCenter(embedded.map((t) => t.vector))
  const own = centered(thought.vector, center)
  return embedded
    .filter((t) => t !== thought)
    .map((t) => ({ thought: t, similarity: dotProduct(own, centered(t.vector, center)) }))
    .filter((c) => c.similarity > 0.05)
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, 3)
}

function scheduleRefresh(delay = REFRESH_DEBOUNCE_MS) {
  clearTimeout(refreshTimer)
  refreshTimer = setTimeout(() => refresh(), delay)
}

/**
 * Rebuilds similarities from scratch, then who pulls whom: each note pulls gently toward its few closest notes (see
 * NEAREST), except ones the checker rejected, and linked pairs pull hard. Queues every note that still needs its links
 * checked, oldest first.
 */
function refresh() {
  clearTimeout(refreshTimer)
  const embedded = thoughts.filter((t) => t.vector)
  const center = embedded.length ? sentenceCenter(embedded.map((t) => t.vector)) : undefined
  const vectors = new Map(embedded.map((t) => [t.id, centered(t.vector, center)]))
  const pairs = new Map()
  for (let i = 0; i < embedded.length; i++)
    for (let j = i + 1; j < embedded.length; j++) pairs.set(pairKey(embedded[i].id, embedded[j].id), dotProduct(vectors.get(embedded[i].id), vectors.get(embedded[j].id)))
  similarity = { vectors, pairs, sorted: [...pairs.values()].sort((a, b) => a - b), center }
  setNeighbors(embedded, nearestPairs(embedded))
  updateLinks()
  for (const t of [...embedded].sort((a, b) => a.id - b.id)) if (!links.isChecked(t.id)) links.request(t.id)
  groups.update()
  for (const t of thoughts) t.groupKey = groups.groupOf(t.id)?.key
}

/**
 * The gentle pulls: each note's `count` most similar notes, if they're really close: similarity of at least `absolute`,
 * or, on a board big enough for it to mean something (`percentileFrom` notes), closer than `percentile` of all pairs.
 * Pairs the checker rejected never pull. Pulls go both ways, so a pair is listed once even if both chose each other.
 * Returns [i, j, similarity] with i, j indexing `embedded`.
 */
function nearestPairs(embedded) {
  const sorted = similarity.sorted
  const byPercentile = embedded.length >= NEAREST.percentileFrom && sorted.length ? sorted[Math.floor(sorted.length * NEAREST.percentile)] : Infinity
  const bar = Math.max(NEAREST.floor, Math.min(NEAREST.absolute, byPercentile))
  const chosen = new Map()
  for (const [i, a] of embedded.entries()) {
    const closest = embedded
      .map((b, j) => ({ j, sim: j === i ? -1 : similarity.pairs.get(pairKey(a.id, b.id)) }))
      .filter(({ j, sim }) => j !== i && sim >= bar && links.gradeOf(a.id, embedded[j].id) !== 0)
      .sort((x, y) => y.sim - x.sim)
      .slice(0, NEAREST.count)
    for (const { j, sim } of closest) chosen.set(pairKey(i, j), [Math.min(i, j), Math.max(i, j), sim])
  }
  return [...chosen.values()]
}

/** A note's candidates: its most similar earlier notes. Undefined until the note and the board's similarities are ready. */
function candidatesFor(id) {
  const thought = byId(id)
  if (!thought?.vector || !similarity.vectors.has(id)) return
  return thoughts
    .filter((t) => t.id < id && similarity.vectors.has(t.id))
    .map((t) => ({ id: t.id, text: t.text, sim: similarity.pairs.get(pairKey(id, t.id)) ?? 0 }))
    .sort((a, b) => b.sim - a.sim)
    .slice(0, LINKS.candidates)
}

/** Share of the board's pairs that are less similar than this one: 0.94 means closer than 94% of pairs. */
function strengthOf(a, b) {
  const sim = similarity.pairs.get(pairKey(a, b))
  const s = similarity.sorted
  if (sim === undefined || !s.length) return 0
  let lo = 0
  let hi = s.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (s[mid] < sim) lo = mid + 1
    else hi = mid
  }
  return lo / s.length
}

/**
 * Which threads to show. A checked note links to its best approved earlier notes, clearly related first.
 * A note not checked yet shows its closest earlier notes as tentative, dotted threads, so the board reads even with no
 * checker; once checked they firm up or fade.
 */
function updateLinks() {
  const wanted = new Map()
  for (const t of thoughts) {
    if (!similarity.vectors.has(t.id)) continue
    const earlier = thoughts
      .filter((o) => o.id < t.id && similarity.vectors.has(o.id))
      .map((o) => ({ o, sim: similarity.pairs.get(pairKey(t.id, o.id)) ?? 0, grade: links.gradeOf(t.id, o.id) }))
    if (links.isChecked(t.id)) {
      for (const { o, grade } of earlier
        .filter((c) => c.grade >= 1)
        .sort((a, b) => b.grade - a.grade || b.sim - a.sim)
        .slice(0, LINKS.perNote))
        wanted.set(pairKey(t.id, o.id), { a: t, b: o, grade, tentative: false })
    } else if (!isBeingChecked(t.id)) {
      for (const { o } of earlier
        .filter((c) => c.sim >= LINKS.tentativeMin)
        .sort((a, b) => b.sim - a.sim)
        .slice(0, LINKS.perNote))
        if (!wanted.has(pairKey(t.id, o.id))) wanted.set(pairKey(t.id, o.id), { a: t, b: o, grade: 1, tentative: true })
    }
  }
  for (const [key, link] of wanted) {
    const existing = drawn.get(key)
    drawn.set(key, { ...link, strength: strengthOf(link.a.id, link.b.id), alpha: existing?.alpha ?? 0, target: 1 })
  }
  for (const [key, link] of drawn) if (!wanted.has(key)) link.target = 0
  setLinked(
    thoughts,
    [...wanted.values()].map(({ a, b, grade }) => ({ a, b, grade })),
  )
}

/** A note's grades are in: its threads firm up or fade, and each new link plays a note, a little apart. */
function onChecked(id) {
  const before = new Set([...drawn].filter(([, l]) => l.target === 1 && !l.tentative).map(([key]) => key))
  checkingFrom.delete(id)
  refresh()
  const added = [...drawn].filter(([key, l]) => l.target === 1 && !l.tentative && !before.has(key) && (l.a.id === id || l.b.id === id))
  const thought = byId(id)
  if (thought && checkingFrom.size === 0) added.forEach((_, i) => setTimeout(() => sound.linkPick(camera.toScreenX(thought.x), i), i * 140))
  scheduleSave()
}

function scheduleSave() {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(save, SAVE_DEBOUNCE_MS)
}

/** Saves the view the user chose, not the zoomed view of a focused note. */
function save() {
  if (isReplacing) return
  sync.schedule()
  saveBoard(thoughts, savedCamera ?? camera, links.snapshot(), groups.snapshot(), { demo: isDemo })
}

function checkerSettings() {
  try {
    const stored = localStorage.getItem(CHECKER_KEYS.checker)
    const checker = stored === "off" ? null : stored in CHECKERS ? stored : "groq"
    return { checker, key: checker ? (localStorage.getItem(CHECKER_KEYS.keys[checker]) ?? "") : "", isOn: Boolean(checker) }
  } catch {
    return { checker: "groq", key: "", isOn: true }
  }
}

/** Finds the key (saved, or .env on the dev server), tests it without spending tokens, then lets checks run. */
async function updateCheckerReady() {
  const { checker, key, isOn } = checkerSettings()
  const resolved = isOn && checker ? await keyFor(checker, key) : ""
  checkerReady = Boolean(resolved)
  if (!isOn) setKeyStatus("off")
  else if (!resolved) setKeyStatus("none")
  else {
    setKeyStatus("testing")
    const result = await testKey(checker, resolved)
    setKeyStatus(result)
    if (result === "ok") links.forgiveKey()
  }
  links.resume()
}

function setKeyStatus(state, detail) {
  keyStatus = { state, detail }
  document.querySelector("#links").dispatchEvent(new Event("keystatus"))
}

/** One line on the key's state, and whether it's a problem to fix. */
function keyStatusText(label = CHECKERS[checkerSettings().checker]?.label ?? "checker") {
  const { state, detail } = keyStatus
  const wait = state === "limited" ? Math.max(0, Math.ceil((detail - Date.now()) / 1000)) : 0
  return {
    off: { text: "checker off: links are unchecked" },
    none: { text: `no ${label} key: links are unchecked, add one in links`, isProblem: true },
    testing: { text: `testing the ${label} key…` },
    ok: { text: `${label} key works` },
    rejected: { text: `${label} rejected the key: fix it in links`, isProblem: true },
    unreachable: { text: `can't reach ${label} (offline?)`, isProblem: true },
    limited: { text: `${label} rate limit: next check in ${wait}s` },
    failed: { text: `${label} check failed, retrying shortly: ${String(detail ?? "").slice(0, 60)}`, isProblem: true },
  }[state]
}

function similarities() {
  const rows = []
  for (const [key, sim] of similarity.pairs) {
    const [a, b] = key.split("-").map(Number)
    rows.push({ similarity: +sim.toFixed(3), grade: links.gradeOf(a, b), a: byId(a)?.text.slice(0, 40), b: byId(b)?.text.slice(0, 40) })
  }
  return rows.sort((x, y) => y.similarity - x.similarity)
}

function start(now) {
  let last = now
  let frames = 0
  let worst = 0
  let windowStart = now
  requestAnimationFrame(function frame(now) {
    const dt = Math.min(MAX_DT, Math.max(0, (now - last) / 1000))
    worst = Math.max(worst, now - last)
    last = now
    frames++
    if (!debug.isFrozen) {
      time += dt
      step(dt)
    }
    draw()
    placeComposer()
    showEmptyHint()
    if (now - windowStart > 500) {
      showStats((frames * 1000) / (now - windowStart), worst)
      frames = 0
      worst = 0
      windowStart = now
    }
    requestAnimationFrame(frame)
  })
}

function draw() {
  const focusId = pinned ?? hovered
  const focusThought = focusId && byId(focusId)
  const ids = new Set(focusThought ? [focusId, ...linkedTo(focusId)] : [])
  const focus = focusThought ? { id: focusId, ids, amount: focusAmount, thought: focusThought, isChecked: links.isChecked(focusId) || !checkerReady } : focusAmount > 0.01 ? { id: null, ids, amount: focusAmount } : undefined
  const checking = [...checkingFrom]
    .filter(([id, from]) => time >= from && isBeingChecked(id) && byId(id))
    .map(([id, from]) => ({ from: byId(id), to: (candidatesFor(id) ?? []).map((c) => byId(c.id)).filter(Boolean), at: from }))
  const outline = focusOutline && focusOutline.alpha > 0.01 ? focusOutline : undefined
  render(ctx, { ...view, camera, pointer, theme, thoughts, links: [...drawn.values()], checking, focus, outline, effects, groups: groupsOnScreen(focusId), search: search.view, time })
}

/**
 * Groups for render: each sits just above its cards. Its name shows (fading by posts, see groups.js fadeOf); its four
 * condition dots show only while one of its thoughts is hovered or focused, or its name is hovered.
 */
function groupsOnScreen(focusId) {
  const out = []
  const k = approach(6, 1 / 60)
  for (const g of groups.list) {
    const cards = [...g.members].map(byId).filter(Boolean)
    if (cards.length < GROUPS.showSize) continue
    const look = groupLooks.get(g.key) ?? { name: 0, dots: 0, litAt: [], lit: [...g.conditions] }
    groupLooks.set(g.key, look)
    g.conditions.forEach((isLit, i) => {
      if (isLit && !look.lit[i]) look.litAt[i] = time
      look.lit[i] = isLit
    })
    const x = cards.reduce((sum, t) => sum + t.x, 0) / cards.length
    const y = Math.min(...cards.map((t) => t.y - t.h / 2)) - 26
    const box = look.hitBox
    const isNameHovered = box && pointer.isInside && pointer.x >= box.x && pointer.x <= box.x + box.w && pointer.y >= box.y && pointer.y <= box.y + box.h
    const isShown = (focusId && g.members.has(focusId)) || isNameHovered
    look.dots += ((isShown ? 1 : 0) - look.dots) * k
    look.name += ((g.name ? groups.fadeOf(g) : 0) - look.name) * k
    const sx = camera.toScreenX(x)
    const dotsY = camera.toScreenY(y) + (g.name ? GROUP_DOTS.below : 0)
    const left = sx - (GROUP_DOTS.gap * 3) / 2
    const hoverDot = look.dots > 0.5 ? g.conditions.findIndex((_, i) => Math.hypot(pointer.x - (left + i * GROUP_DOTS.gap), pointer.y - dotsY) < 6) : -1
    const shown = { key: g.key, x, y, name: g.name, nameAlpha: look.name, dotsAlpha: look.dots, conditions: g.conditions, litAt: look.litAt }
    if (hoverDot >= 0) Object.assign(shown, { hoverDot, hint: `${CONDITIONS[hoverDot]}${g.conditions[hoverDot] ? "" : " (not yet)"}` })
    Object.defineProperty(shown, "hitBox", { set: (value) => (look.hitBox = value), get: () => look.hitBox })
    out.push(shown)
  }
  return out
}

/** The group name under screen point (x, y), if any. */
function groupNameAt(x, y) {
  for (const g of groups.list) {
    const box = groupLooks.get(g.key)?.hitBox
    if (g.name && box && x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h) return g
  }
}

/** Clicking a group's name edits it in place: Enter or clicking away keeps the text, empty hides the name for good, Esc cancels. */
function renameGroup(group) {
  const box = groupLooks.get(group.key).hitBox
  const input = Object.assign(document.createElement("input"), { value: group.name, className: "group-rename", spellcheck: false, maxLength: 40 })
  Object.assign(input.style, { left: `${box.x + box.w / 2}px`, top: `${box.y + box.h / 2}px` })
  document.body.append(input)
  input.focus()
  input.select()
  let isDone = false
  const finish = (keep) => {
    if (isDone) return
    isDone = true
    if (keep) groups.rename(group.key, input.value)
    input.remove()
  }
  input.addEventListener("keydown", (e) => {
    e.stopPropagation()
    if (e.key === "Enter") finish(true)
    if (e.key === "Escape") finish(false)
  })
  input.addEventListener("blur", () => finish(true))
}

/** A just-posted note whose check is coming: there's a checker with a key and at least one earlier note to compare. */
function isBeingChecked(id) {
  return checkerReady && checkingFrom.has(id) && links.isWaiting(id) && Boolean(candidatesFor(id)?.length)
}

/** The notes a thread from `id` currently leads to. */
function linkedTo(id) {
  const out = []
  for (const l of drawn.values()) if (l.target === 1 && (l.a.id === id || l.b.id === id)) out.push(l.a.id === id ? l.b.id : l.a.id)
  return out
}

function step(dt) {
  camera.update(dt)
  effects.update(time, thoughts, camera)

  const sinceMove = performance.now() - pointer.movedAt
  if (sinceMove > 40) {
    const k = approach(10, dt)
    pointer.vx -= pointer.vx * k
    pointer.vy -= pointer.vy * k
  }
  const follow = approach(22, dt)
  pointer.x += (pointer.targetX - pointer.x) * follow
  pointer.y += (pointer.targetY - pointer.y) * follow
  const isSteering = pointer.isInside && gesture.mode !== "pan" && gesture.mode !== "drag"
  pointer.presence += ((isSteering ? 1 : 0) - pointer.presence) * approach(6, dt)

  const hoveredCard = pointer.isInside && gesture.mode === "idle" ? cardAt(pointer.x, pointer.y) : undefined
  hovered = hoveredCard?.id ?? null
  for (const t of thoughts) {
    t.isHovered = t === hoveredCard || t.isDragging
    t.isSelected = t.id === pinned
  }
  setCursor(gesture.mode === "pan" || gesture.mode === "drag" ? "grabbing" : hoveredCard ? "pointer" : "")

  stepThoughts(thoughts, pointer, camera, dt, time)

  for (const [key, l] of drawn) {
    l.alpha += (l.target - l.alpha) * approach(l.target ? LINK_FADE.in : LINK_FADE.out, dt)
    if (!l.target && l.alpha < 0.01) drawn.delete(key)
  }
  stepFocus(dt)
}

/** Focus fades in and out, and its hand-drawn loop is redrawn from the start whenever the focused group changes. */
function stepFocus(dt) {
  const focusId = pinned ?? hovered
  focusAmount += ((focusId ? 1 : 0) - focusAmount) * approach(8, dt)
  search.step(approach(8, dt))
  const group = focusId ? [focusId, ...linkedTo(focusId)].map(byId).filter(Boolean) : []
  const key = group.length > 1 ? group.map((t) => t.id).sort((a, b) => a - b).join(",") : ""
  if (key && key !== focusOutline?.key) {
    const shape = focusOutline?.shape ?? createOutline(7)
    shape.reseed()
    focusOutline = { key, shape, progress: 0, alpha: focusOutline?.alpha ?? 0 }
  }
  if (!focusOutline) return
  const isShown = key === focusOutline.key
  focusOutline.alpha += ((isShown ? 1 : 0) - focusOutline.alpha) * approach(isShown ? 6 : 5, dt)
  if (isShown) {
    focusOutline.progress = Math.min(1, focusOutline.progress + dt / OUTLINE_DRAW_SECONDS)
    focusOutline.shape.update(group)
  } else if (focusOutline.alpha < 0.01) focusOutline = undefined
}

/** Focuses a note: it and its linked notes stay bright, the rest dims, and the camera eases in to fit them. */
function pin(card) {
  if (!card) return
  if (!pinned) savedCamera = { x: camera.x, y: camera.y, scale: camera.scale }
  const previous = pinned && pinned !== card.id && byId(pinned)
  if (previous) setExpanded(previous, false)
  pinned = card.id
  if (isTruncated(card)) setExpanded(card, true)
  effects.puff(card, theme.ink, time)
  sound.select(camera.toScreenX(card.x))
  fitTo([card, ...linkedTo(card.id).map(byId).filter(Boolean)], ZOOM.min)
}

/** Eases the camera to fit `cards`, zooming out no further than `minScale`. */
function fitTo(cards, minScale) {
  const minX = Math.min(...cards.map((t) => t.homeX - t.w / 2)) - ZOOM.margin
  const maxX = Math.max(...cards.map((t) => t.homeX + t.w / 2)) + ZOOM.margin
  const minY = Math.min(...cards.map((t) => t.homeY - t.h / 2)) - ZOOM.margin
  const maxY = Math.max(...cards.map((t) => t.homeY + t.h / 2)) + ZOOM.margin
  const scale = clamp(Math.min(view.width / (maxX - minX), (view.height - 100) / (maxY - minY)), minScale, ZOOM.max)
  camera.centerOn((minX + maxX) / 2, (minY + maxY) / 2, view.width, view.height, scale)
}

/** Eases back to a saved view ({ x, y, scale } as the camera holds them). */
function easeTo({ x, y, scale }) {
  camera.centerOn((view.width / 2 - x) / scale, (view.height / 2 - y) / scale, view.width, view.height, scale)
}

/** Every embedded thought's similarity to `text`, compared the way thoughts are compared with each other. */
async function searchScores(text) {
  const vector = await meaning.query(text)
  if (!vector || !similarity.center) return
  const own = centered(vector, similarity.center)
  return [...similarity.vectors].map(([id, v]) => ({ id, sim: dotProduct(own, v) }))
}

/** Unfocuses, and eases back to where the view was before. */
function unpin() {
  if (!pinned) return
  const card = byId(pinned)
  if (card) setExpanded(card, false)
  pinned = null
  if (savedCamera) {
    easeTo(savedCamera)
    savedCamera = undefined
  }
}

/** A click while searching closes the search: on a match it focuses that thought, keeping the pre-search view to return to. */
function closeSearchFor(card) {
  const before = searchCamera
  const isMatch = card && search.view?.ids.has(card.id)
  if (isMatch) searchCamera = undefined
  search.close()
  if (!isMatch) return
  pin(card)
  if (before) savedCamera = before
}

function cardAt(sx, sy) {
  const wx = camera.toWorldX(sx)
  const wy = camera.toWorldY(sy)
  for (let i = thoughts.length - 1; i >= 0; i--) {
    const t = thoughts[i]
    if (Math.abs(wx - t.x) <= t.w / 2 && Math.abs(wy - t.y) <= t.h / 2) return t
  }
}

function bindEvents() {
  addEventListener("resize", resize)

  canvas.addEventListener("pointerenter", (e) => {
    pointer.x = pointer.targetX = e.clientX
    pointer.y = pointer.targetY = e.clientY
    pointer.movedAt = e.timeStamp
    pointer.isInside = true
  })
  canvas.addEventListener("pointerleave", () => (pointer.isInside = false))

  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return
    canvas.setPointerCapture(e.pointerId)
    camera.stop()
    gesture.mode = "press"
    gesture.startX = gesture.lastX = e.clientX
    gesture.startY = gesture.lastY = e.clientY
    gesture.card = cardAt(e.clientX, e.clientY)
    gesture.isOnExpand = Boolean(gesture.card && isTruncated(gesture.card) && expandIconAt(gesture.card, camera.toWorldX(e.clientX), camera.toWorldY(e.clientY)))
    if (gesture.card && !gesture.isOnExpand) gesture.card.isPressed = true
    gesture.samples = [{ t: e.timeStamp, x: e.clientX, y: e.clientY }]
  })

  canvas.addEventListener("pointermove", (e) => {
    trackPointer(e)
    if (gesture.mode === "idle") return
    const dx = e.clientX - gesture.lastX
    const dy = e.clientY - gesture.lastY
    gesture.lastX = e.clientX
    gesture.lastY = e.clientY
    if (gesture.mode === "press" && Math.hypot(e.clientX - gesture.startX, e.clientY - gesture.startY) > CLICK_SLOP) {
      gesture.mode = gesture.card ? "drag" : "pan"
      if (gesture.card) moveToTop(gesture.card), (gesture.card.isPressed = false)
    }
    if (gesture.mode === "pan") {
      savedCamera = undefined
      camera.panBy(dx, dy)
      gesture.samples.push({ t: e.timeStamp, x: e.clientX, y: e.clientY })
      while (gesture.samples.length > 2 && e.timeStamp - gesture.samples[0].t > 90) gesture.samples.shift()
    } else if (gesture.mode === "drag") {
      gesture.card.isDragging = true
      gesture.card.homeX += dx / camera.scale
      gesture.card.homeY += dy / camera.scale
    }
  })

  canvas.addEventListener("pointerup", (e) => {
    const { mode, card, samples } = gesture
    gesture.mode = "idle"
    gesture.card = undefined
    if (card) (card.isDragging = false), (card.isPressed = false)
    if (mode === "drag") scheduleSave()
    if (mode === "pan") {
      const first = samples[0]
      const span = (e.timeStamp - first.t) / 1000
      if (span > 0 && e.timeStamp - samples.at(-1).t < 60) camera.fling((e.clientX - first.x) / span, (e.clientY - first.y) / span)
      return
    }
    if (mode !== "press") return
    if (search.isOpen) return closeSearchFor(card)
    const named = !card && groupNameAt(e.clientX, e.clientY)
    if (named) return renameGroup(named)
    if (card && gesture.isOnExpand) return setExpanded(card, !card.isExpanded)
    if (card) return pinned === card.id ? unpin() : pin(card)
    if (composerAnchor && composerInput.value.trim()) return commitComposer()
    if (pinned) return unpin()
    sound.addClick(e.clientX)
    openComposer(e.clientX, e.clientY)
  })
  canvas.addEventListener("pointercancel", () => {
    if (gesture.card) (gesture.card.isDragging = false), (gesture.card.isPressed = false)
    gesture.mode = "idle"
    gesture.card = undefined
  })

  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault()
      savedCamera = undefined
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? view.height : 1
      const dy = e.deltaY * unit
      camera.zoomAt(e.clientX, e.clientY, Math.exp(-dy * (e.ctrlKey ? 0.012 : 0.0016)))
    },
    { passive: false },
  )
  let gestureScale = 1
  addEventListener("gesturestart", (e) => (e.preventDefault(), (gestureScale = 1)))
  addEventListener("gesturechange", (e) => {
    e.preventDefault()
    camera.zoomAt(e.clientX, e.clientY, e.scale / gestureScale)
    gestureScale = e.scale
  })

  composerInput.addEventListener("keydown", (e) => {
    if (isSearchKey(e)) return openSearch(e)
    if (e.key === "Enter") commitComposer()
    if (e.key === "Escape") closeComposer({ animate: true })
    e.stopPropagation()
  })

  addEventListener("keydown", (e) => {
    if (isSearchKey(e)) return openSearch(e)
    if (e.metaKey || e.ctrlKey || e.altKey) return
    if (e.key === "?") return helpDialog.showModal()
    if ((e.key === "n" || e.key === "N") && !composerAnchor) {
      e.preventDefault()
      const isOverBoard = pointer.isInside && !cardAt(pointer.targetX, pointer.targetY)
      const [sx, sy] = isOverBoard ? [pointer.targetX, pointer.targetY] : [view.width / 2 - COMPOSER.width * camera.scale / 2, view.height / 2]
      sound.addClick(sx)
      return openComposer(sx, sy)
    }
    if (e.key === "0") (savedCamera = undefined), camera.centerOn(0, 0, view.width, view.height, 1)
    if (e.key === "Escape") {
      const expanded = thoughts.filter((t) => t.isExpanded && t.id !== pinned)
      if (pinned) unpin()
      else for (const t of expanded) setExpanded(t, false)
    }
    if ((e.key === "Backspace" || e.key === "Delete") && pinned) {
      const doomed = byId(pinned)
      unpin()
      removeThoughts([doomed])
    }
  })

  clearButton.addEventListener("click", async () => {
    if (!thoughts.length || !(await ask({ title: "Clear the board?", text: `This deletes all ${thoughts.length} thoughts and their threads. It can't be undone; export a backup first if you might want them back.`, action: "clear everything" }))) return
    unpin()
    removeThoughts([...thoughts])
  })

  const soundButton = document.querySelector("#sound")
  const showSound = () => {
    const label = sound.isMuted() ? "Unmute sounds" : "Mute sounds"
    soundButton.setAttribute("aria-pressed", `${sound.isMuted()}`)
    soundButton.title = label
    soundButton.setAttribute("aria-label", label)
  }
  showSound()
  soundButton.addEventListener("click", () => {
    sound.setMuted(!sound.isMuted())
    showSound()
  })

  themeButton.addEventListener("click", () => {
    applyTheme(theme === THEMES.lattice ? THEMES.ledger : THEMES.lattice)
    try {
      localStorage.setItem(THEME_KEY, theme.name)
    } catch {}
  })

  document.querySelector("#help-button").addEventListener("click", () => helpDialog.showModal())
  emptyHint.querySelector("button").addEventListener("click", loadExample)
  helpDialog.addEventListener("keydown", (e) => e.stopPropagation())
  document.querySelector("#confirm").addEventListener("keydown", (e) => e.stopPropagation())

  composerInput.addEventListener("input", () => (composerGhost.hidden = composerInput.value.length > 0))

  bindLinksDialog()
  bindExportMenu()
  bindSyncMenu()
  bindPalette()
}

/** An empty board says how to start, until a thought is written (or the writing line is open). */
function showEmptyHint() {
  const isEmpty = !thoughts.length && !composerAnchor
  if (emptyHint.hidden === isEmpty) emptyHint.hidden = !isEmpty
}

/** ⌥K, from the board or the writing line: whatever is being written is dropped, like any other way out of it. */
function openSearch(e) {
  e.preventDefault()
  e.stopPropagation()
  if (composerAnchor) closeComposer()
  if (pinned) unpin()
  search.open()
}

/**
 * Asks before something that can't be undone, in the page's own dialog: the desktop app's web view shows no
 * window.confirm, so it would go ahead without asking. Resolves to true only when `action` is clicked.
 */
function ask({ title, text, action }) {
  const dialog = document.querySelector("#confirm")
  dialog.querySelector("h2").textContent = title
  dialog.querySelector("p").textContent = text
  dialog.querySelector("[value=yes]").textContent = action
  dialog.returnValue = ""
  dialog.showModal()
  dialog.querySelector("[value=cancel]").focus()
  return new Promise((resolve) => dialog.addEventListener("close", () => resolve(dialog.returnValue === "yes"), { once: true }))
}

/** The page's own surfaces (bar, dialogs, menus) follow the board's gradient too. */
function applyGradient() {
  const root = document.documentElement.style
  root.setProperty("--bg-gradient", `linear-gradient(90deg, ${theme.gradient[0]}, ${theme.gradient[1]})`)
  root.setProperty("--bg", theme.bg)
}

/** The color wheel: drag its dots to recolor the current theme's gradient, live; reset brings back the default. */
function bindPalette() {
  const menu = document.querySelector("#palette")
  const toggle = document.querySelector("#palette-button")
  const setOpen = (isOpen) => {
    if (isOpen) (menu.dataset.open = ""), palette.refresh()
    else delete menu.dataset.open
    toggle.setAttribute("aria-expanded", `${isOpen}`)
  }
  palette = createPalette({
    root: menu,
    get: () => theme.gradient,
    onChange: (stops) => (setGradient(theme, stops), applyGradient()),
    onCommit: saveGradients,
    onReset: () => (setGradient(theme, DEFAULT_GRADIENTS[theme.name]), applyGradient(), saveGradients()),
  })
  toggle.addEventListener("click", () => setOpen(!("open" in menu.dataset)))
  addEventListener("pointerdown", (e) => "open" in menu.dataset && !menu.contains(e.target) && setOpen(false))
  menu.addEventListener("keydown", (e) => (e.key === "Escape" && setOpen(false), e.stopPropagation()))
}

/** The Obsidian sync button: off, a click picks the vault; on, its choices are sync now, change vault and stop. */
function bindSyncMenu() {
  const menu = document.querySelector("#sync")
  document.querySelector("#sync-button").addEventListener("click", () => {
    if (sync.state === "on" || sync.state === "error") {
      if ("open" in menu.dataset) delete menu.dataset.open
      else menu.dataset.open = ""
      return
    }
    if (sync.state !== "syncing") sync.start().catch((error) => showToast(`Couldn't start syncing: ${error.message ?? error}`))
  })
  menu.addEventListener("pointerleave", () => delete menu.dataset.open)
  const actions = { now: () => sync.syncNow(), folder: () => sync.changeFolder(), stop: () => sync.stop().then(() => showToast("Stopped syncing; your notes stay in the vault")) }
  for (const button of menu.querySelectorAll("[data-sync]"))
    button.addEventListener("click", () => {
      delete menu.dataset.open
      button.blur()
      actions[button.dataset.sync]().catch((error) => showToast(`Sync: ${error.message ?? error}`))
    })
  sync.init()
}

function showSyncState(state, folder, message) {
  const menu = document.querySelector("#sync")
  const button = document.querySelector("#sync-button")
  const wasOff = menu.dataset.state === "off"
  menu.dataset.state = state
  const titles = {
    off: "Sync to Obsidian: pick your vault, and every change is saved there as notes",
    on: `Syncing to ${folder}/Loose Threads`,
    syncing: `Syncing to ${folder}/Loose Threads…`,
    "needs-permission": `Click to allow syncing to ${folder} again`,
    error: `Sync to ${folder} failed: ${message}`,
  }
  button.title = titles[state] ?? ""
  button.setAttribute("aria-label", button.title)
  if (wasOff && state === "syncing") showToast(`Syncing to ${folder}/Loose Threads`)
  if (state === "error") showToast(`Obsidian sync failed: ${message}`)
}

/**
 * The export icon: CSV (for Notion: Import → CSV makes it a database), JSON (a backup of the whole board), or import a
 * backup. Its choices open on hover; a click toggles them too, for touch screens.
 */
function bindExportMenu() {
  const menu = document.querySelector("#export")
  const toggle = document.querySelector("#export-button")
  const setOpen = (isOpen) => {
    if (isOpen) menu.dataset.open = ""
    else delete menu.dataset.open
    toggle.setAttribute("aria-expanded", `${isOpen}`)
  }
  toggle.addEventListener("click", () => setOpen(!("open" in menu.dataset)))
  menu.addEventListener("pointerleave", () => setOpen(false))
  const stamp = () => new Date().toISOString().slice(0, 10)
  const actions = {
    csv: async () =>
      (await saveFile({ name: `loose-threads-${stamp()}.csv`, text: notionCsv(thoughts, shownLinks()), mime: "text/csv", description: "CSV" })) && "CSV saved. In Notion: Import → CSV",
    json: async () =>
      (await saveFile({ name: `loose-threads-${stamp()}.json`, text: JSON.stringify(boardSnapshot(thoughts, savedCamera ?? camera, links.snapshot(), groups.snapshot(), { demo: isDemo })), mime: "application/json", description: "Loose Threads backup" })) &&
      "Backup saved",
    import: async () => {
      const text = await openFile({ extensions: ["json"] })
      if (!text || !(await ask({ title: "Import this backup?", text: "It replaces every thought on this board. That can't be undone.", action: "replace board" }))) return
      isReplacing = true
      try {
        replaceBoard(text)
      } catch (error) {
        isReplacing = false
        throw error
      }
      location.reload()
    },
  }
  for (const button of menu.querySelectorAll("[data-export]"))
    button.addEventListener("click", async () => {
      setOpen(false)
      button.blur()
      try {
        const done = await actions[button.dataset.export]()
        if (done) showToast(done)
      } catch (error) {
        console.warn("export failed", error)
        showToast(`Couldn't ${button.dataset.export === "import" ? "import" : "export"}: ${error.message ?? error}`)
      }
    })
}

/** The links settings: which checker (or none), and its key. Each checker keeps its own key. */
function bindLinksDialog() {
  const dialog = document.querySelector("#links")
  const form = dialog.querySelector("form")
  const keyRow = dialog.querySelector("#key-row")
  const keyLabel = dialog.querySelector("#key-label")
  const keyLink = dialog.querySelector("#key-link")
  const drafts = {}
  let shown = "groq"
  const keyStatusLine = dialog.querySelector("#key-status")
  const showKeyStatus = (text, tone) => {
    keyStatusLine.textContent = text
    keyStatusLine.toggleAttribute("data-good", tone === "good")
    keyStatusLine.toggleAttribute("data-bad", tone === "bad")
  }
  /** The saved key's last known state, when the dialog shows the checker in use and its key is unchanged. */
  const showSavedStatus = () => {
    const { checker, key } = checkerSettings()
    const isUnchanged = shown === checker && (form.elements.key.value.trim() || "") === (key || "")
    if (!isUnchanged) return showKeyStatus("not tested yet")
    const status = keyStatusText(CHECKERS[shown].label)
    showKeyStatus(status.text, keyStatus.state === "ok" ? "good" : status.isProblem ? "bad" : undefined)
  }
  dialog.addEventListener("keystatus", () => dialog.open && shown in CHECKERS && showSavedStatus())
  form.elements.key.addEventListener("input", showSavedStatus)
  dialog.querySelector("#key-test").addEventListener("click", async () => {
    const checker = shown
    const key = form.elements.key.value.trim() || (await keyFor(checker, ""))
    if (!key) return showKeyStatus("paste a key first", "bad")
    showKeyStatus("testing…")
    const result = await testKey(checker, key)
    if (shown !== checker) return
    if (result === "ok") showKeyStatus(`✓ works with ${CHECKERS[checker].label}`, "good")
    else if (result === "rejected") showKeyStatus(`✗ ${CHECKERS[checker].label} rejected this key`, "bad")
    else showKeyStatus(`can't reach ${CHECKERS[checker].label} right now`, "bad")
  })
  const show = async (checker) => {
    if (shown in CHECKERS) drafts[shown] = form.elements.key.value
    shown = checker
    form.elements.checker.value = checker
    keyRow.hidden = !(checker in CHECKERS)
    if (!(checker in CHECKERS)) return
    form.elements.key.value = drafts[checker] ?? ""
    keyLabel.textContent = `${CHECKERS[checker].label} API key`
    keyLink.href = CHECKERS[checker].link
    keyLink.textContent = `Get one from ${CHECKERS[checker].label} ↗`
    showSavedStatus()
    const fromEnv = !drafts[checker] && (await keyFor(checker, ""))
    form.elements.key.placeholder = fromEnv ? `using ${CHECKERS[checker].envKey} from .env` : "paste your key"
  }
  document.querySelector("#links-button").addEventListener("click", () => {
    const { checker } = checkerSettings()
    for (const name of Object.keys(CHECKERS)) {
      try {
        drafts[name] = localStorage.getItem(CHECKER_KEYS.keys[name]) ?? ""
      } catch {}
    }
    shown = checker ?? "off"
    show(checker ?? "off")
    dialog.showModal()
  })
  for (const radio of form.elements.checker) radio.addEventListener("change", () => show(radio.value))
  dialog.addEventListener("close", () => {
    if (dialog.returnValue !== "save") return
    if (shown in CHECKERS) drafts[shown] = form.elements.key.value
    try {
      localStorage.setItem(CHECKER_KEYS.checker, shown)
      for (const [name, key] of Object.entries(drafts)) localStorage.setItem(CHECKER_KEYS.keys[name], key.trim())
    } catch {}
    updateCheckerReady().then(() => refresh())
  })
  dialog.addEventListener("keydown", (e) => e.stopPropagation())
}

let toastTimer
function showToast(text) {
  toast.textContent = text
  toast.dataset.shown = ""
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => delete toast.dataset.shown, 2200)
}

function trackPointer(e) {
  if (!pointer.isInside) {
    pointer.x = pointer.targetX = e.clientX
    pointer.y = pointer.targetY = e.clientY
    pointer.isInside = true
  }
  const elapsed = Math.max(4, e.timeStamp - pointer.movedAt) / 1000
  if (elapsed < 0.1) {
    const k = approach(14, elapsed)
    pointer.vx += ((e.clientX - pointer.targetX) / elapsed - pointer.vx) * k
    pointer.vy += ((e.clientY - pointer.targetY) / elapsed - pointer.vy) * k
  }
  pointer.targetX = e.clientX
  pointer.targetY = e.clientY
  pointer.movedAt = e.timeStamp
}

function openComposer(sx, sy) {
  composerAnchor = { x: camera.toWorldX(sx), y: camera.toWorldY(sy) - CARD.line / 2 }
  composerInput.value = ""
  composerGhost.hidden = false
  composerGhost.replaceChildren(...[...COMPOSER.placeholder].map((ch) => Object.assign(document.createElement("span"), { textContent: ch })))
  setTimeout(() => sound.lineOpen(sx), 40)
  composerLineState = { width: COMPOSER.stub, velocity: 0, isClosing: false, revealedAt: [...COMPOSER.placeholder].map(() => 0), lastAt: performance.now() }
  composer.hidden = false
  placeComposer()
  composerInput.focus({ preventScroll: true })
}

/** Commit hides the line at once (the card takes its place); cancel lets the line spring back to a stub first. */
function closeComposer({ animate = false } = {}) {
  composerInput.value = ""
  composerInput.blur()
  if (animate && composerLineState && !composer.hidden) {
    composerLineState.isClosing = true
    composerGhost.hidden = true
    return
  }
  composerAnchor = undefined
  composerLineState = undefined
  composer.hidden = true
}

/** The card's first line lands exactly where the typed line was, so posting reads as the text letting go and floating off. */
function commitComposer() {
  const text = composerInput.value.trim()
  if (!text || !composerAnchor) return closeComposer()
  postThought(text, composerAnchor)
  closeComposer()
}

/** Posts a thought whose first line starts at `anchor` (world coordinates). */
function postThought(text, anchor) {
  const thought = createThought({ text, x: 0, y: 0, createdAt: Date.now() })
  thought.homeX = anchor.x + thought.w / 2 - CARD.padX
  thought.homeY = anchor.y - (CARD.padY - (CARD.line - CARD.fontSize) / 2) + thought.h / 2
  thought.appear = 0.55
  thought.riseFrom = 0
  thought.velY = -70
  thoughts.push(thought)
  meaning.embed(thought.id, text)
  sound.post(camera.toScreenX(thought.homeX))
  scheduleSave()
}

/** A thought from the desktop's quick-entry popup lands near the middle of the view, a little off-center so several don't stack. */
function postCaptured(text) {
  text = text.trim().slice(0, composerInput.maxLength)
  if (!text) return
  const angle = Math.random() * Math.PI * 2
  postThought(text, { x: camera.toWorldX(view.width / 2) - 100 + Math.cos(angle) * 60, y: camera.toWorldY(view.height / 2) + Math.sin(angle) * 40 })
}

function removeThoughts(doomed) {
  if (!doomed.length) return
  for (const t of doomed) {
    unlinkNeighbors(t, thoughts)
    thoughts.splice(thoughts.indexOf(t), 1)
    links.forget(t.id)
    checkingFrom.delete(t.id)
  }
  for (const [key, l] of drawn) if (!thoughts.includes(l.a) || !thoughts.includes(l.b)) drawn.delete(key)
  refresh()
  scheduleSave()
}

/**
 * Each frame: the composer follows the board, and its underline springs from a stub to full width with a little
 * overshoot. Each placeholder letter rolls up into place once the line's growing edge passes it.
 * Styles are only written when they change: WebKit restarts the caret's blink on every write, so writing the same
 * transform each frame would leave the caret stuck on.
 */
function placeComposer() {
  if (!composerAnchor) return
  const x = camera.toScreenX(composerAnchor.x)
  const y = camera.toScreenY(composerAnchor.y)
  setStyle(composer, "transform", `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) scale(${camera.scale.toFixed(4)})`)
  const state = composerLineState
  if (!state) return
  const now = performance.now()
  const dt = Math.min(1 / 30, (now - state.lastAt) / 1000)
  state.lastAt = now
  const target = state.isClosing ? 0 : COMPOSER.width
  state.velocity += (COMPOSER.stiffness * (target - state.width) - COMPOSER.damping * state.velocity) * dt
  state.width += state.velocity * dt
  setStyle(composerLine, "transform", `scaleX(${(Math.max(0, state.width) / COMPOSER.width).toFixed(4)})`)
  if (state.isClosing && state.width < 4) return closeComposer()
  if (composerGhost.hidden) return
  for (const [i, span] of [...composerGhost.children].entries()) {
    const edge = (i + 0.6) * charWidth
    if (!state.revealedAt[i] && state.width >= edge) state.revealedAt[i] = now
    const p = state.revealedAt[i] ? Math.min(1, (now - state.revealedAt[i]) / COMPOSER.rollMs) : 0
    const eased = 1 - (1 - p) ** 3
    setStyle(span, "transform", `translateY(${((1 - eased) * COMPOSER.roll).toFixed(2)}px)`)
    setStyle(span, "opacity", eased.toFixed(3))
  }
}

/** Sets a style only when its value changes (see placeComposer). The last value written is kept on the element. */
function setStyle(element, property, value) {
  const written = (element.writtenStyle ??= {})
  if (written[property] === value) return
  written[property] = value
  element.style[property] = value
}

function moveToTop(card) {
  thoughts.splice(thoughts.indexOf(card), 1)
  thoughts.push(card)
}

/** Dark is lattice, light is ledger. A saved choice wins; otherwise the system setting decides. */
function initialTheme() {
  try {
    const saved = localStorage.getItem(THEME_KEY)
    if (saved === "lattice" || saved === "ledger") return THEMES[saved]
  } catch {}
  return matchMedia("(prefers-color-scheme: light)").matches ? THEMES.ledger : THEMES.lattice
}

function applyTheme(next) {
  theme = next
  document.documentElement.dataset.theme = next.name
  applyGradient()
  palette?.refresh()
  const label = next === THEMES.lattice ? "Switch to light mode" : "Switch to dark mode"
  themeButton.title = label
  themeButton.setAttribute("aria-label", label)
}

/** Keeps whatever was at the middle of the window at the middle after the window changes size. */
function resize() {
  requestAnimationFrame(setTickerSpeed)
  if (view.width) camera.panBy((innerWidth - view.width) / 2, (innerHeight - view.height) / 2)
  view.width = innerWidth
  view.height = innerHeight
  view.dpr = Math.min(3, devicePixelRatio || 1)
  canvas.width = Math.round(view.width * view.dpr)
  canvas.height = Math.round(view.height * view.dpr)
  canvas.style.width = `${view.width}px`
  canvas.style.height = `${view.height}px`
  canvas.dpr = view.dpr
}

let cursor = ""
function setCursor(next) {
  if (next === cursor) return
  cursor = next
  if (next) canvas.dataset.cursor = next
  else delete canvas.dataset.cursor
}

function showStats(fps, worst) {
  const zoom = camera.scale >= 10 ? camera.scale.toFixed(0) : camera.scale.toFixed(2)
  const shownLinks = [...drawn.values()].filter((l) => l.target === 1)
  const confirmed = shownLinks.filter((l) => !l.tentative).length
  const waiting = thoughts.filter((t) => links.isWaiting(t.id)).length
  const embedding = thoughts.filter((t) => !t.vector).length
  const keyText = keyStatusText()
  const modelText = {
    loading: "model loading",
    downloading: `model downloading ${Math.round((model.progress ?? 0) * 100)}%`,
    ready: "",
    error: `model error: ${model.message}`,
  }[model.stage]
  const parts = [
    `<span ${worst > 24 ? "data-warn" : ""}>${Math.round(fps)} fps · worst frame ${worst.toFixed(1)}ms</span>`,
    `zoom ${zoom}x`,
    `${thoughts.length} thoughts · ${confirmed} links`,
    `${counts.llmCalls} LLM ${counts.llmCalls === 1 ? "call" : "calls"} · ${counts.embeddings} ${counts.embeddings === 1 ? "embedding" : "embeddings"}`,
    keyText && keyStatus.state !== "ok" ? `<span ${keyText.isProblem ? "data-warn" : ""}>${keyText.text}</span>` : "",
    waiting && checkerReady && keyStatus.state !== "rejected" ? `${waiting} checking` : "",
    embedding ? `${embedding} embedding` : "",
    modelText ? `<span data-warn>${modelText}</span>` : "",
  ]
  const html = parts.filter(Boolean).join(" · ")
  if (html === statsLines[0].innerHTML) return
  for (const line of statsLines) line.innerHTML = html
  const width = document.querySelector(".hud .track").scrollWidth
  if (Math.abs(width - tickerWidth) > tickerWidth * 0.1) (tickerWidth = width), setTickerSpeed()
}

let tickerWidth = 1

function loadCounts() {
  try {
    return { llmCalls: 0, embeddings: 0, ...JSON.parse(localStorage.getItem(COUNTS_KEY)) }
  } catch {
    return { llmCalls: 0, embeddings: 0 }
  }
}

function count(name) {
  counts[name]++
  try {
    localStorage.setItem(COUNTS_KEY, JSON.stringify(counts))
  } catch {}
}

/** The ticker's speed stays the same however long its line is: set from its width when the window changes size. */
function setTickerSpeed() {
  const track = document.querySelector(".hud .track")
  track.parentElement.style.setProperty("--ticker-seconds", `${(track.scrollWidth / 2 / TICKER_SPEED).toFixed(1)}s`)
}
