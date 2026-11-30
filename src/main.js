import { createOutline } from "./boundary.js"
import { createCamera } from "./camera.js"
import { createEffects } from "./effects.js"
import { createLinks, LINKS, pairKey } from "./links.js"
import * as sound from "./sound/sounds.js"
import { centered, sentenceCenter } from "./meaning/center.js"
import { CHECKERS, keyFor } from "./meaning/checker.js"
import { createMeaning } from "./meaning/meaning.js"
import { approach, clamp, mulberry32 } from "./motion.js"
import { render } from "./render.js"
import { SEED_THOUGHTS } from "./seed.js"
import { clearBoard, loadBoard, saveBoard } from "./storage.js"
import { THEMES } from "./themes.js"
import { CARD, createThoughtFactory, dotProduct, expandIconAt, isTruncated, setExpanded, setLinked, setNeighbors, SIMILARITY, stepThoughts, unlinkNeighbors } from "./thoughts.js"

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
const ZOOM = { min: 0.6, max: 1.6, margin: 90 }
const LINK_FADE = { in: 4, out: 3 }

const canvas = document.querySelector("#board")
const ctx = canvas.getContext("2d", { alpha: false })
const composer = document.querySelector("#composer")
const composerInput = document.querySelector("#composer-input")
const stats = document.querySelector("#stats")
const toast = document.querySelector("#toast")
const helpDialog = document.querySelector("#help")
const themeButton = document.querySelector("#theme")
const composerLine = document.querySelector("#composer-line")
const composerGhost = document.querySelector("#composer-ghost")
const clearButton = document.querySelector("#clear")

await Promise.all([document.fonts.load(`${CARD.fontSize}px "JetBrains Mono"`), document.fonts.load(`500 10px "JetBrains Mono"`)]).catch(() => {})

ctx.font = `${CARD.fontSize}px "JetBrains Mono", monospace`
const charWidth = ctx.measureText("M").width
const createThought = createThoughtFactory(charWidth)

const view = { width: 0, height: 0, dpr: 1 }
const camera = createCamera()
/** `x, y` trail the real cursor (`targetX, targetY`) slightly, and velocity comes from event timestamps, so the fields it drives never jump. */
const pointer = { x: -9999, y: -9999, targetX: -9999, targetY: -9999, vx: 0, vy: 0, presence: 0, movedAt: 0, isInside: false }
const gesture = { mode: "idle", startX: 0, startY: 0, lastX: 0, lastY: 0, card: undefined, samples: [] }
const THEME_KEY = "thought-drifts:theme"
const CHECKER_KEYS = {
  checker: "thought-drifts:checker",
  keys: { groq: "thought-drifts:groq-key", cohere: "thought-drifts:cohere-key" },
}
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
})
/** Centered sentence vectors, every pair's similarity, and all of them sorted for percentiles; rebuilt by `refresh`. */
let similarity = { vectors: new Map(), pairs: new Map(), sorted: [] }
/** Threads on screen, keyed by pair; each fades toward `target`. */
const drawn = new Map()
/** When each just-posted note's "checking" lines may start. */
const checkingFrom = new Map()
let pinned = null
let hovered = null
let savedCamera
let focusAmount = 0
let focusOutline
let refreshTimer
let saveTimer

const isReset = new URLSearchParams(location.search).has("reset")
if (isReset) clearBoard(), history.replaceState(null, "", location.pathname + location.hash)
const saved = isReset ? undefined : loadBoard()
if (saved) restore(saved)
else seed()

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
for (const t of thoughts) meaning.embed(t.id, t.text)
updateCheckerReady()
setInterval(save, 4000)
addEventListener("pagehide", save)
/** For poking at the board from the console: `drift.similarities()` lists every pair, most similar first; `drift.advance(2)` runs two seconds ahead. */
window.drift = { camera, pointer, thoughts, links, model, similarities, advance, debug, focus: (id) => (id ? pin(byId(id)) : unpin()) }
requestAnimationFrame(start)

/** Runs the board `seconds` ahead in 60 fps steps and draws once: for checking animations without waiting on the screen. */
function advance(seconds) {
  for (let s = 0; s < seconds; s += 1 / 60) {
    time += 1 / 60
    step(1 / 60)
  }
  draw()
  placeComposer()
}

/** Scatters the first-visit thoughts so you can watch them find each other. */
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
}

/**
 * A thought comes back from the model with its sentence vector and one vector per word.
 * Restored thoughts usually had their sentence vector saved and come back only for their word vectors; ones saved by
 * an older model come back with a new vector too, and shimmer instead of replaying the reading animation.
 * A just-posted note plays the reading animation, then has its links checked first in line.
 */
function onEmbedded(id, vector, words, tokens) {
  const thought = byId(id)
  if (!thought) return
  const isNew = !thought.vector
  thought.vector = vector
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
 * Rebuilds similarities from scratch, then who pulls whom: similar pairs pull gently, except pairs the checker rejected,
 * and linked pairs pull hard. Queues every note that still needs its links checked, oldest first.
 */
function refresh() {
  clearTimeout(refreshTimer)
  const embedded = thoughts.filter((t) => t.vector)
  const center = embedded.length ? sentenceCenter(embedded.map((t) => t.vector)) : undefined
  const vectors = new Map(embedded.map((t) => [t.id, centered(t.vector, center)]))
  const pairs = new Map()
  const gentle = []
  for (let i = 0; i < embedded.length; i++)
    for (let j = i + 1; j < embedded.length; j++) {
      const sim = dotProduct(vectors.get(embedded[i].id), vectors.get(embedded[j].id))
      pairs.set(pairKey(embedded[i].id, embedded[j].id), sim)
      if (sim > SIMILARITY.from && links.gradeOf(embedded[i].id, embedded[j].id) !== 0) gentle.push([i, j, sim])
    }
  similarity = { vectors, pairs, sorted: [...pairs.values()].sort((a, b) => a - b) }
  setNeighbors(embedded, gentle)
  updateLinks()
  for (const t of [...embedded].sort((a, b) => a.id - b.id)) if (!links.isChecked(t.id)) links.request(t.id)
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
    } else if (!links.isWaiting(t.id) || !checkingFrom.has(t.id)) {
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
  saveBoard(thoughts, savedCamera ?? camera, links.snapshot())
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

async function updateCheckerReady() {
  const { checker, key, isOn } = checkerSettings()
  checkerReady = Boolean(isOn && checker && (await keyFor(checker, key)))
  links.resume()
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
    .filter(([id, from]) => time >= from && links.isWaiting(id) && byId(id))
    .map(([id, from]) => ({ from: byId(id), to: (candidatesFor(id) ?? []).map((c) => byId(c.id)).filter(Boolean), at: from }))
  const outline = focusOutline && focusOutline.alpha > 0.01 ? focusOutline : undefined
  render(ctx, { ...view, camera, pointer, theme, thoughts, links: [...drawn.values()], checking, focus, outline, effects, time })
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
  const group = [card, ...linkedTo(card.id).map(byId).filter(Boolean)]
  const minX = Math.min(...group.map((t) => t.homeX - t.w / 2)) - ZOOM.margin
  const maxX = Math.max(...group.map((t) => t.homeX + t.w / 2)) + ZOOM.margin
  const minY = Math.min(...group.map((t) => t.homeY - t.h / 2)) - ZOOM.margin
  const maxY = Math.max(...group.map((t) => t.homeY + t.h / 2)) + ZOOM.margin
  const scale = clamp(Math.min(view.width / (maxX - minX), (view.height - 100) / (maxY - minY)), ZOOM.min, ZOOM.max)
  camera.centerOn((minX + maxX) / 2, (minY + maxY) / 2, view.width, view.height, scale)
}

/** Unfocuses, and eases back to where the view was before. */
function unpin() {
  if (!pinned) return
  const card = byId(pinned)
  if (card) setExpanded(card, false)
  pinned = null
  if (savedCamera) {
    const { x, y, scale } = savedCamera
    camera.centerOn((view.width / 2 - x) / scale, (view.height / 2 - y) / scale, view.width, view.height, scale)
    savedCamera = undefined
  }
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
    if (e.key === "Enter") commitComposer()
    if (e.key === "Escape") closeComposer({ animate: true })
    e.stopPropagation()
  })

  addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    if (e.key === "?") return helpDialog.showModal()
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

  clearButton.addEventListener("click", () => {
    if (!confirm("Clear every thought from this board? This cannot be undone.")) return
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
  helpDialog.addEventListener("keydown", (e) => e.stopPropagation())

  composerInput.addEventListener("input", () => (composerGhost.hidden = composerInput.value.length > 0))

  bindLinksDialog()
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
  const thought = createThought({ text, x: 0, y: 0, createdAt: Date.now() })
  thought.homeX = composerAnchor.x + thought.w / 2 - CARD.padX
  thought.homeY = composerAnchor.y - (CARD.padY - (CARD.line - CARD.fontSize) / 2) + thought.h / 2
  thought.appear = 0.55
  thought.riseFrom = 0
  thought.velY = -70
  thoughts.push(thought)
  meaning.embed(thought.id, text)
  sound.post(camera.toScreenX(thought.homeX))
  scheduleSave()
  closeComposer()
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
 */
function placeComposer() {
  if (!composerAnchor) return
  const x = camera.toScreenX(composerAnchor.x)
  const y = camera.toScreenY(composerAnchor.y)
  composer.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${camera.scale})`
  const state = composerLineState
  if (!state) return
  const now = performance.now()
  const dt = Math.min(1 / 30, (now - state.lastAt) / 1000)
  state.lastAt = now
  const target = state.isClosing ? 0 : COMPOSER.width
  state.velocity += (COMPOSER.stiffness * (target - state.width) - COMPOSER.damping * state.velocity) * dt
  state.width += state.velocity * dt
  composerLine.style.transform = `scaleX(${Math.max(0, state.width) / COMPOSER.width})`
  if (state.isClosing && state.width < 4) return closeComposer()
  if (composerGhost.hidden) return
  for (const [i, span] of [...composerGhost.children].entries()) {
    const edge = (i + 0.6) * charWidth
    if (!state.revealedAt[i] && state.width >= edge) state.revealedAt[i] = now
    const p = state.revealedAt[i] ? Math.min(1, (now - state.revealedAt[i]) / COMPOSER.rollMs) : 0
    const eased = 1 - (1 - p) ** 3
    const style = `translateY(${((1 - eased) * COMPOSER.roll).toFixed(2)}px)`
    if (span.style.transform !== style) span.style.transform = style
    span.style.opacity = eased.toFixed(3)
  }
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
  const label = next === THEMES.lattice ? "Switch to light mode" : "Switch to dark mode"
  themeButton.title = label
  themeButton.setAttribute("aria-label", label)
}

/** Keeps whatever was at the middle of the window at the middle after the window changes size. */
function resize() {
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
  const { checker } = checkerSettings()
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
    waiting && checkerReady ? `${waiting} checking` : "",
    !checkerReady ? `links unchecked${checker ? ": add a key in links" : ""}` : "",
    embedding ? `${embedding} embedding` : "",
    modelText ? `<span data-warn>${modelText}</span>` : "",
  ]
  stats.innerHTML = parts.filter(Boolean).join(" · ")
}
