import { createCamera } from "./camera.js"
import { createEffects } from "./effects.js"
import * as sound from "./sound/sounds.js"
import { createExplainer } from "./explain/explain.js"
import { fakeWordVector } from "./explain/fake-vectors.js"
import { createWordSpace } from "./explain/word-space.js"
import { centered, sentenceCenter } from "./meaning/center.js"
import { createClusterTracker } from "./meaning/clusters.js"
import { createMeaning } from "./meaning/meaning.js"
import { createNamer } from "./meaning/namer.js"
import { approach, easeOutCubic, mulberry32 } from "./motion.js"
import { render } from "./render.js"
import { SEED_THOUGHTS } from "./seed.js"
import { clearBoard, loadBoard, saveBoard } from "./storage.js"
import { THEMES } from "./themes.js"
import { CARD, createThoughtFactory, dotProduct, expandIconAt, isTruncated, setExpanded, setNeighbors, stepThoughts, unlinkNeighbors, wordSpans } from "./thoughts.js"

const MAX_DT = 1 / 30
/**
 * The writing line: it opens as a `stub`, then springs to `width` (world px, the composer is scaled with the board).
 * Damping below critical (2·√stiffness ≈ 46) gives the small overshoot. Placeholder letters rise `roll` px over `rollMs`.
 */
const COMPOSER = { placeholder: "what are you thinking?", stub: 14, width: 208, stiffness: 540, damping: 26, roll: 9, rollMs: 200 }
const CLICK_SLOP = 4
const HOVER_GRACE_MS = 400
const OUTLINE_DRAW_SECONDS = 2.6
/** Screen pixels from the top card to the title's middle. */
const LABEL_GAP = 22
const LABEL_FADE_SECONDS = 1.6
/** Clustering waits for the board to stop changing this long, so a burst of new thoughts costs one pass. */
const CLUSTER_DEBOUNCE_MS = 1200
const SAVE_DEBOUNCE_MS = 800
const LABEL_FONT = `500 10px "JetBrains Mono", monospace`

const canvas = document.querySelector("#board")
const ctx = canvas.getContext("2d", { alpha: false })
const composer = document.querySelector("#composer")
const composerInput = document.querySelector("#composer-input")
const stats = document.querySelector("#stats")
const toast = document.querySelector("#toast")
const helpDialog = document.querySelector("#help")
const themeButton = document.querySelector("#theme")
const embedPill = document.querySelector("#embed")
const composerLine = document.querySelector("#composer-line")
const composerGhost = document.querySelector("#composer-ghost")
const algorithmButton = document.querySelector("#algorithm")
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
let theme = initialTheme()
let composerAnchor
let composerLineState
let time = 0
/**
 * `drift.debug.isFrozen = true` stops the clock so `drift.advance(s)` can step through an animation exactly.
 * `drift.debug.fakeWords = true` makes embed use the rigged word vectors in explain/fake-vectors.js instead of the model's.
 */
const debug = { isFrozen: false, fakeWords: false }
/** Thoughts waiting on their word vectors before embed can start. */
let waitingExplain

const model = { stage: "loading", progress: 0 }
const meaning = createMeaning({ onStatus: (status) => Object.assign(model, status), onEmbedded })
const tracker = createClusterTracker(measureLabel, meaning.name)
const NAMING_KEYS = { key: "thought-drifts:cohere-key", isOn: "thought-drifts:llm-names" }
const namer = createNamer({
  settings: namingSettings,
  notesOf,
  onName: (cluster, name) => {
    if (name !== cluster.name) sound.rename(camera.toScreenX(cluster.labelX))
    tracker.nameFromModel(cluster, name)
  },
  onProblem: showToast,
})
const explainer = createExplainer({ camera, view, onKeyWords: markKeyWords, onClose: clearSelection })
const effects = createEffects()
const clusters = tracker.clusters
const thoughts = []
const threads = []
let algorithm = "agglomerative"
let clusterTimer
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
scheduleClustering(0)
setInterval(save, 4000)
addEventListener("pagehide", save)
/** For poking at the board from the console: `drift.similarities()` lists every pair, most similar first; `drift.advance(2)` runs two seconds ahead. */
window.drift = { camera, pointer, thoughts, clusters, threads, model, similarities, explainer, advance, debug }
requestAnimationFrame(start)

/** Runs the board `seconds` ahead in 60 fps steps and draws once: for checking animations without waiting on the screen. */
function advance(seconds) {
  for (let s = 0; s < seconds; s += 1 / 60) {
    time += 1 / 60
    step(1 / 60)
  }
  render(ctx, { ...view, camera, pointer, theme, thoughts, clusters, threads, time, focus: explainer.focus, effects })
  explainer.draw(ctx, theme, pointer)
  placeComposer()
  placeEmbedPill()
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
    const thought = createThought({ id: saved.id, text: saved.text, x: saved.x, y: saved.y })
    thought.vector = saved.vector
    thought.riseFrom = 6
    if (saved.keyWord) {
      const span = wordSpans(thought).find((s) => s.word === saved.keyWord.word)
      if (span) thought.keyWord = { ...saved.keyWord, span }
    }
    thoughts.push(thought)
  }
}

/** Selected thoughts must share one cluster: links only show inside a cluster, and the animation takes its color. */
function explainSelection() {
  if (explainer.isActive) return explainer.skip()
  const selected = thoughts.filter((t) => t.isSelected)
  const clusterIds = new Set(selected.map((t) => t.cluster))
  if (selected.length < 2 || clusterIds.size !== 1 || clusterIds.has(null)) return showToast("select 2+ thoughts in one cluster, then embed")
  closeComposer()
  if (selected.every((t) => t.wordVectors)) return startExplain(selected)
  waitingExplain = selected
  showToast(model.stage === "ready" ? "reading words…" : "waiting for the model to load…")
  const waitingFor = selected
  const check = () => {
    if (waitingExplain !== waitingFor) return
    if (model.stage !== "ready") return setTimeout(check, 4000)
    waitingExplain = undefined
    showToast("word vectors did not arrive; try a hard refresh (⌘⇧R)")
  }
  setTimeout(check, 8000)
}

function startExplain(selected) {
  const cluster = clusters.find((c) => c.id === selected[0].cluster)
  if (!cluster) return
  const wordVectorOf = debug.fakeWords ? (thought, span) => fakeWordVector(span.word) : createWordSpace(thoughts)
  const started = explainer.start({ thoughts: selected, color: theme.clusters[cluster.color], colorKey: cluster.color, clusterId: cluster.id, wordVectorOf })
  if (!started) showToast("these thoughts have too few meaningful words to compare")
}

/** Underlines each thought's strongest linking word in the cluster color; it stays for a while (see KEY_WORD in render.js). */
function markKeyWords(keyWords) {
  for (const { thought, word, span, colorKey } of keyWords) thought.keyWord = { word, span, colorKey, at: Date.now() }
  scheduleSave()
}

/**
 * A thought comes back from the model with its sentence vector and one vector per word.
 * Restored thoughts already had their sentence vector saved; they come back only for their word vectors.
 */
function onEmbedded(id, vector, words, tokens) {
  const thought = thoughts.find((t) => t.id === id)
  if (!thought) return
  const isNew = !thought.vector
  thought.vector = vector
  thought.wordVectors = words ?? null
  if (isNew && tokens) effects.reading(thought, { tokens, vector, targets: closestTo(thought) }, time)
  else effects.shimmer(thought, time)
  if (isNew) scheduleClustering(), scheduleSave()
  if (waitingExplain && waitingExplain.every((t) => t.wordVectors)) {
    const selection = waitingExplain
    waitingExplain = undefined
    startExplain(selection)
  }
}

/** The thoughts most like `thought`, centered the way clustering sees them (see meaning/center.js). Up to 3, most similar first. */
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

function scheduleClustering(delay = CLUSTER_DEBOUNCE_MS) {
  clearTimeout(clusterTimer)
  clusterTimer = setTimeout(runClustering, delay)
}

/** Clusters every embedded thought from scratch in the worker, then lets the tracker carry identities over. */
async function runClustering() {
  const embedded = thoughts.filter((t) => t.vector)
  const { labels, links } = await meaning.cluster(
    embedded.map((t) => t.vector),
    algorithm,
    embedded.map((t) => t.cluster ?? null),
  )
  setNeighbors(embedded, links)
  for (const t of embedded) if (!thoughts.includes(t)) unlinkNeighbors(t, thoughts)
  const present = embedded.map((t, i) => [t, labels[i]]).filter(([t]) => thoughts.includes(t))
  tracker.apply(
    present.map(([t]) => t),
    present.map(([, label]) => label),
    time,
  )
  namer.update(clusters.filter((c) => !c.dyingAt))
}

function scheduleSave() {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(save, SAVE_DEBOUNCE_MS)
}

/** Saves the view the user chose, not the one an explanation is showing. */
function save() {
  saveBoard(thoughts, explainer.restingCamera ?? camera)
}

function namingSettings() {
  try {
    return { key: localStorage.getItem(NAMING_KEYS.key) ?? "", isOn: localStorage.getItem(NAMING_KEYS.isOn) !== "off" }
  } catch {
    return { key: "", isOn: false }
  }
}

/** A cluster's notes for naming, most typical first: closest to the cluster's average meaning, so outliers come last. */
function notesOf(cluster) {
  const members = thoughts.filter((t) => cluster.members.has(t.id) && t.vector)
  if (!members.length) return []
  const center = sentenceCenter(thoughts.filter((t) => t.vector).map((t) => t.vector))
  const vectors = members.map((t) => centered(t.vector, center))
  const middle = new Float32Array(vectors[0].length)
  for (const v of vectors) for (let k = 0; k < v.length; k++) middle[k] += v[k]
  return members
    .map((t, i) => ({ text: t.text, score: dotProduct(vectors[i], middle) }))
    .sort((a, b) => b.score - a.score)
    .map((m) => m.text)
}

function measureLabel(name) {
  ctx.font = LABEL_FONT
  return ctx.measureText(name.toUpperCase()).width + name.length * 1.2 + 14
}

function similarities() {
  const rows = []
  const embedded = thoughts.filter((t) => t.vector)
  for (let i = 0; i < embedded.length; i++)
    for (let j = i + 1; j < embedded.length; j++)
      rows.push({ similarity: +dotProduct(embedded[i].vector, embedded[j].vector).toFixed(3), a: embedded[i].text.slice(0, 40), b: embedded[j].text.slice(0, 40) })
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
    render(ctx, { ...view, camera, pointer, theme, thoughts, clusters, threads, time, focus: explainer.focus, effects })
    explainer.draw(ctx, theme, pointer)
    placeComposer()
    placeEmbedPill()
    if (now - windowStart > 500) {
      showStats((frames * 1000) / (now - windowStart), worst)
      frames = 0
      worst = 0
      windowStart = now
    }
    requestAnimationFrame(frame)
  })
}

function step(dt) {
  camera.update(dt)
  explainer.update(dt)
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
  const isSteering = pointer.isInside && gesture.mode !== "pan" && gesture.mode !== "drag" && !explainer.isActive
  pointer.presence += ((isSteering ? 1 : 0) - pointer.presence) * approach(6, dt)

  const hoveredCard = pointer.isInside && gesture.mode === "idle" && !explainer.isActive ? cardAt(pointer.x, pointer.y) : undefined
  for (const t of thoughts) t.isHovered = t === hoveredCard || t.isDragging
  updateClusterHover(hoveredCard, dt)
  setCursor(gesture.mode === "pan" || gesture.mode === "drag" ? "grabbing" : hoveredCard ? "pointer" : "")

  stepThoughts(thoughts, pointer, camera, dt, time)

  tracker.prune(time, LABEL_FADE_SECONDS / 2)
  for (const cluster of clusters) {
    const members = thoughts.filter((t) => t.cluster === cluster.id)
    if (members.length) cluster.outline.update(members, placeLabel(cluster, members))
    cluster.labelAlpha = cluster.dyingAt
      ? Math.max(0, 1 - (time - cluster.dyingAt) / (LABEL_FADE_SECONDS / 2))
      : easeOutCubic(Math.min(1, (time - cluster.bornAt) / LABEL_FADE_SECONDS))
  }

  for (const thread of threads) {
    const isShown = thread.a.isSelected && thread.b.isSelected && thread.a.cluster && thread.a.cluster === thread.b.cluster
    thread.progress = isShown ? Math.min(1, thread.progress + dt / 1.2) : Math.max(0, thread.progress - dt / 0.35)
  }
}

/**
 * The title sits centered above the cluster's top card. It is drawn at a fixed screen size,
 * so its world rect (for the outline to enclose) grows as the view zooms out, up to the size it has at half zoom.
 */
function placeLabel(cluster, members) {
  let top = Infinity
  let sum = 0
  for (const t of members) {
    top = Math.min(top, t.calmY - t.h / 2)
    sum += t.calmX
  }
  const perPixel = 1 / Math.max(camera.scale, 0.5)
  cluster.labelX = sum / members.length
  cluster.labelY = top - LABEL_GAP * perPixel
  return { x: cluster.labelX, y: cluster.labelY, w: cluster.labelWidth * perPixel, h: 12 * perPixel }
}

function updateClusterHover(hoveredCard, dt) {
  const wx = camera.toWorldX(pointer.x)
  const wy = camera.toWorldY(pointer.y)
  const now = performance.now()
  const canHover = pointer.isInside && (gesture.mode === "idle" || gesture.mode === "press") && !explainer.isActive
  let hovered = hoveredCard?.cluster ? clusters.find((c) => c.id === hoveredCard.cluster) : undefined
  if (!hovered && canHover) hovered = clusters.find((c) => !c.dyingAt && c.outline.count && c.outline.contains(wx, wy))

  for (const cluster of clusters) {
    const isInside = cluster === hovered
    if (isInside) cluster.leftAt = 0
    else if (cluster.isHovered && !cluster.leftAt) cluster.leftAt = now
    const isHovered = isInside || (cluster.isHovered && now - cluster.leftAt < HOVER_GRACE_MS)

    if (isHovered && !cluster.isHovered && cluster.outlineAlpha < 0.05) {
      cluster.outline.reseed()
      cluster.reveal = 0
    }
    cluster.isHovered = isHovered
    if (isHovered) {
      cluster.reveal = Math.min(1, cluster.reveal + dt / OUTLINE_DRAW_SECONDS)
      cluster.outlineAlpha += (1 - cluster.outlineAlpha) * approach(10, dt)
    }
    if (!isHovered) {
      cluster.outlineAlpha += (0 - cluster.outlineAlpha) * approach(5, dt)
      if (cluster.outlineAlpha < 0.01) cluster.reveal = 0
    }
    cluster.hover += ((isHovered ? 1 : 0) - cluster.hover) * approach(10, dt)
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
    if (explainer.isActive) {
      if (!(explainer.isHolding && explainer.contains(e.clientX, e.clientY))) explainer.skip()
      return
    }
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
    if (card) return toggleSelected(card)
    if (composerAnchor && composerInput.value.trim()) return commitComposer()
    if (thoughts.some((t) => t.isSelected)) return clearSelection()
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
      if (explainer.isActive) return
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
    if (e.key === "0") camera.centerOn(0, 0, view.width, view.height, 1)
    if (e.key === "Escape") {
      const expanded = thoughts.filter((t) => t.isExpanded)
      if (explainer.isActive) explainer.skip()
      else if (expanded.length) for (const t of expanded) setExpanded(t, false)
      else clearSelection()
    }
    if (e.key === "e") explainSelection()
    if (e.key === "Backspace" || e.key === "Delete") removeThoughts(thoughts.filter((t) => t.isSelected))
  })

  algorithmButton.addEventListener("click", () => {
    algorithm = algorithm === "agglomerative" ? "hdbscan" : "agglomerative"
    algorithmButton.textContent = algorithm
    scheduleClustering(0)
  })

  clearButton.addEventListener("click", () => {
    if (!confirm("Clear every thought from this board? This cannot be undone.")) return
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

  embedPill.addEventListener("click", explainSelection)

  document.querySelector("#help-button").addEventListener("click", () => helpDialog.showModal())
  helpDialog.addEventListener("keydown", (e) => e.stopPropagation())

  composerInput.addEventListener("input", () => (composerGhost.hidden = composerInput.value.length > 0))

  const namesDialog = document.querySelector("#names")
  const namesForm = namesDialog.querySelector("form")
  document.querySelector("#names-button").addEventListener("click", () => {
    const { key, isOn } = namingSettings()
    namesForm.elements.key.value = key
    namesForm.elements.isOn.checked = isOn
    namesDialog.showModal()
  })
  namesDialog.addEventListener("close", () => {
    if (namesDialog.returnValue !== "save") return
    try {
      localStorage.setItem(NAMING_KEYS.key, namesForm.elements.key.value.trim())
      localStorage.setItem(NAMING_KEYS.isOn, namesForm.elements.isOn.checked ? "on" : "off")
    } catch {}
    namer.update(clusters.filter((c) => !c.dyingAt))
    namer.flush()
  })
  namesDialog.addEventListener("keydown", (e) => e.stopPropagation())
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
  const thought = createThought({ text, x: 0, y: 0 })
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
  }
  for (let i = threads.length - 1; i >= 0; i--) if (!thoughts.includes(threads[i].a) || !thoughts.includes(threads[i].b)) threads.splice(i, 1)
  scheduleClustering(300)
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

/** The embed pill floats just above the selection whenever 2+ thoughts in one cluster are selected. */
function placeEmbedPill() {
  const selected = thoughts.filter((t) => t.isSelected)
  const cluster = selected[0]?.cluster
  const isReady = selected.length >= 2 && cluster && selected.every((t) => t.cluster === cluster) && !explainer.isActive
  if (!isReady) return void (embedPill.dataset.shown !== undefined && delete embedPill.dataset.shown)
  let top = Infinity
  let left = Infinity
  let right = -Infinity
  for (const t of selected) {
    top = Math.min(top, camera.toScreenY(t.y - t.h / 2))
    left = Math.min(left, camera.toScreenX(t.x - t.w / 2))
    right = Math.max(right, camera.toScreenX(t.x + t.w / 2))
  }
  const width = embedPill.offsetWidth
  const x = Math.round(Math.min(view.width - width - 12, Math.max(12, (left + right) / 2 - width / 2)))
  const y = Math.round(Math.max(56, top - 40))
  const transform = `translate3d(${x}px, ${y}px, 0)`
  if (embedPill.style.transform !== transform) embedPill.style.transform = transform
  if (embedPill.dataset.shown === undefined) embedPill.dataset.shown = ""
}

function toggleSelected(card) {
  card.isSelected = !card.isSelected
  if (!card.isSelected) return
  const cluster = clusters.find((c) => c.id === card.cluster)
  effects.puff(card, cluster ? theme.clusters[cluster.color] : theme.ink, time)
  sound.select(camera.toScreenX(card.x))
}

function clearSelection() {
  for (const t of thoughts) t.isSelected = false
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
  const living = clusters.filter((c) => !c.dyingAt).length
  const loose = thoughts.filter((t) => t.vector && !t.cluster).length
  const waiting = thoughts.filter((t) => !t.vector).length
  const modelText = {
    loading: "model loading",
    downloading: `model downloading ${Math.round((model.progress ?? 0) * 100)}%`,
    ready: "",
    error: `model error: ${model.message}`,
  }[model.stage]
  const parts = [
    `<span ${worst > 24 ? "data-warn" : ""}>${Math.round(fps)} fps · worst frame ${worst.toFixed(1)}ms</span>`,
    `zoom ${zoom}x`,
    `${thoughts.length} thoughts · ${living} clusters · ${loose} loose`,
    waiting ? `${waiting} embedding` : "",
    modelText ? `<span data-warn>${modelText}</span>` : "",
  ]
  stats.innerHTML = parts.filter(Boolean).join(" · ")
}
