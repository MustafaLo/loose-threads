import { approach, clamp, mulberry32 } from "./motion.js"

/**
 * `maxLines` is how many lines a collapsed card shows. Every card has a `footer` strip for its date; a longer card also
 * puts its "+N lines" note and expand icon there.
 */
export const CARD = { fontSize: 12, line: 18, padX: 12, padY: 10, maxTextWidth: 208, radius: 5, gap: 18, maxLines: 3, footer: 12 }
/** The expand icon in a long card's bottom-right corner: drawn `size` wide, centered `inset` from the right edge and `lift` up from the bottom. */
export const EXPAND_ICON = { size: 8, inset: 11, lift: 10, hit: 8 }

/**
 * Screen-space feel of the pond: how far the cursor reaches, how much its motion drags items, how stiff the water is.
 * Damping is near critical (2·√stiffness), so a card eases out and back without bouncing.
 */
const POND = { radius: 130, drag: 0.32, push: 0.05, stiffness: 24, damping: 9.5, maxOffset: 12 }
const DRIFT = { amplitude: 6, minPeriod: 12, maxPeriod: 21 }
/**
 * Drawn size only, never layout: a card grows a little under the cursor and dips while pressed, on a slightly
 * springy spring so letting go has a small bounce.
 */
const SIZE = { hover: 1.04, pressed: 0.96, stiffness: 320, damping: 22 }
/** Height while expanding or collapsing: a critically damped spring (damping 2·√stiffness), so it starts gently and settles without overshoot. */
const GROW = { stiffness: 180, damping: 26.8, maxStep: 1 / 120 }
const SEPARATION_RATE = 5
/**
 * Force layout, in world units per second. Similar notes pull together gently (`pull`); linked notes pull hard
 * (`linkPull`, by grade), so a note sits with what it is checked to relate to; pairs the checker rejected do not pull at
 * all. Every note pushes nearby notes away (`push` within `pushRadius`), and past that keeps pushing gently, fading
 * with distance (`farPush`), so unrelated notes spread into open space instead of piling up. Notes that pull on each
 * other skip the close-range push, so a group can pack together while staying clear of everything else (cards still
 * never overlap: see the overlap pass in stepThoughts). A pull between two different groups (`groupKey`, set from
 * groups.js) is weakened to `betweenGroups`, and members of different groups push each other apart over a longer reach
 * (`groupPush` within `groupRadius`), so groups sit apart as islands instead of fusing into one mass. Forces are kept
 * small next to `maxSpeed`, so a note settles instead of being driven at full speed by springs that disagree. A slight pull toward the
 * board's middle (`gravity`) keeps notes with no links from drifting off forever.
 * Speed is capped so moves read as drifting.
 */
export const LAYOUT = {
  pull: 0.06,
  linkPull: { 1: 0.1, 2: 0.18 },
  betweenGroups: 0.1,
  push: 0.03,
  pushRadius: 500,
  farPush: 0.0012,
  groupPush: 0.02,
  groupRadius: 1200,
  gravity: 0.002,
  maxSpeed: 70,
  inertia: 2.5,
}
/** Centered similarity (see meaning/worker.js) below `from` does not pull; at `full` and above it pulls at full strength. */
export const SIMILARITY = { from: 0.04, full: 0.3 }

/** Text is monospace, so one character width lays out every line. */
export function createThoughtFactory(charWidth) {
  const rand = mulberry32(11)
  let nextId = 1
  const maxChars = Math.floor(CARD.maxTextWidth / charWidth)

  return function createThought({ id, text, x, y, createdAt = null, born = 0 }) {
    if (id) nextId = Math.max(nextId, id + 1)
    const lines = wrap(text, maxChars)
    const longest = Math.max(...lines.map((line) => line.length))
    const w = Math.ceil(longest * charWidth + CARD.padX * 2)
    const h = heightFor(lines.length, Math.min(lines.length, CARD.maxLines))
    const period = () => DRIFT.minPeriod + rand() * (DRIFT.maxPeriod - DRIFT.minPeriod)
    return {
      id: id ?? nextId++,
      text,
      lines,
      w,
      h,
      hVel: 0,
      isExpanded: false,
      charWidth,
      createdAt,
      homeX: x,
      homeY: y,
      x,
      y,
      calmX: x,
      calmY: y,
      dispX: 0,
      dispY: 0,
      velX: 0,
      velY: 0,
      rot: 0,
      drift: {
        ax: (Math.PI * 2) / period(),
        ay: (Math.PI * 2) / period(),
        bx: (Math.PI * 2) / period(),
        by: (Math.PI * 2) / period(),
        px: rand() * Math.PI * 2,
        py: rand() * Math.PI * 2,
        qx: rand() * Math.PI * 2,
        qy: rand() * Math.PI * 2,
        amp: DRIFT.amplitude * (0.7 + rand() * 0.6),
      },
      vector: null,
      neighbors: [],
      linked: [],
      forceX: 0,
      forceY: 0,
      flowX: 0,
      flowY: 0,
      born,
      appear: 0,
      size: 1,
      sizeVel: 0,
      isPressed: false,
      hover: 0,
      select: 0,
      isSelected: false,
      isDragging: false,
    }
  }
}

/** Center of `word` inside the card, relative to the card center, or undefined when the text lacks it. */
export function wordBox(thought, word) {
  const needle = word.toLowerCase()
  for (const [i, line] of thought.lines.entries()) {
    const column = line.toLowerCase().indexOf(needle)
    if (column === -1) continue
    const width = needle.length * thought.charWidth
    return {
      x: -thought.w / 2 + CARD.padX + column * thought.charWidth + width / 2,
      get y() {
        return lineCenterY(thought, i)
      },
      line: i,
      w: width,
      h: CARD.fontSize + 2,
    }
  }
}

/**
 * Every word on the card with where it sits, relative to the card center. Cached per thought.
 * `word` is the bare lowercase form ("today," → "today"); `x` is the center of the word's letters; `line` is its line index.
 * `y` is read live, because the card's center moves while its height animates.
 */
export function wordSpans(thought) {
  if (thought.spans) return thought.spans
  const spans = []
  for (const [i, line] of thought.lines.entries()) {
    let column = 0
    for (const raw of line.split(" ")) {
      const letters = raw.match(/[A-Za-z'’-]+/)
      if (letters) {
        const start = column + letters.index
        const w = letters[0].length * thought.charWidth
        spans.push({
          raw,
          word: letters[0].toLowerCase().replace(/[’']/g, "'"),
          x: -thought.w / 2 + CARD.padX + start * thought.charWidth + w / 2,
          get y() {
            return lineCenterY(thought, i)
          },
          line: i,
          w,
          h: CARD.fontSize + 2,
        })
      }
      column += raw.length + 1
    }
  }
  thought.spans = spans
  return spans
}

/**
 * Where the character at `index` of the thought's text sits on the card: its left edge and line middle, relative to the card center.
 * Wrapping only adds or drops spaces, so the k-th non-space character of the text is the k-th non-space character of the lines.
 */
export function charPosition(thought, index) {
  if (!thought.charMap) {
    const map = []
    for (const [i, line] of thought.lines.entries())
      for (let c = 0; c < line.length; c++)
        if (line[c] !== " ")
          map.push({
            x: -thought.w / 2 + CARD.padX + c * thought.charWidth,
            get y() {
              return lineCenterY(thought, i)
            },
            line: i,
          })
    const before = new Int32Array(thought.text.length + 1)
    for (let i = 0; i < thought.text.length; i++) before[i + 1] = before[i] + (/\s/.test(thought.text[i]) ? 0 : 1)
    thought.charMap = { map, before }
  }
  const { map, before } = thought.charMap
  return map[Math.min(map.length - 1, before[Math.min(index, before.length - 1)])]
}

export function lineCenterY(thought, index) {
  return -thought.h / 2 + lineTop(index)
}

/** Middle of line `index`, measured down from the card's top edge; it never moves while the height animates. */
export function lineTop(index) {
  return CARD.padY - (CARD.line - CARD.fontSize) / 2 + CARD.line * (index + 0.5)
}

/** True when the thought has more lines than a collapsed card shows. */
export function isTruncated(thought) {
  return thought.lines.length > CARD.maxLines
}

/** Opens or closes a long card. Only the target changes; `stepThoughts` springs the height there and neighbors make room. */
export function setExpanded(thought, isExpanded) {
  thought.isExpanded = Boolean(isExpanded) && isTruncated(thought)
}

/** The height the card is heading to, and its two resting heights. */
export function targetHeight(thought) {
  return thought.isExpanded ? expandedHeight(thought) : collapsedHeight(thought)
}

export function collapsedHeight(thought) {
  return heightFor(thought.lines.length, Math.min(thought.lines.length, CARD.maxLines))
}

export function expandedHeight(thought) {
  return heightFor(thought.lines.length, thought.lines.length)
}

/** How open a long card is right now, 0 collapsed to 1 expanded, read from its animating height. Short cards are always 1. */
export function openness(thought) {
  if (!isTruncated(thought)) return 1
  const low = collapsedHeight(thought)
  return clamp((thought.h - low) / (expandedHeight(thought) - low), 0, 1)
}

/**
 * How much of line `index` shows at the card's current height, 0 to 1. A line fades in as the growing card uncovers
 * its letters and fades out as it is covered, so lines never pop. Short cards show every line fully.
 */
export function lineReveal(thought, index) {
  if (!isTruncated(thought)) return 1
  const bottom = thought.h - CARD.footer - CARD.padY + 2
  return clamp((bottom - (lineTop(index) - CARD.fontSize / 2)) / CARD.fontSize, 0, 1)
}

/** How many lines are at least half shown; words on later lines are hidden. */
export function visibleLineCount(thought) {
  let count = 0
  while (count < thought.lines.length && lineReveal(thought, count) >= 0.5) count++
  return count
}

/** Middle of the expand icon relative to the card center, or undefined for a short card. */
export function expandIconCenter(thought) {
  if (!isTruncated(thought)) return
  return { x: thought.w / 2 - EXPAND_ICON.inset, y: thought.h / 2 - EXPAND_ICON.lift }
}

/** Whether a world point hits the expand icon, with a generous square around it so it is easy to click. */
export function expandIconAt(thought, wx, wy) {
  const at = expandIconCenter(thought)
  if (!at) return false
  const size = thought.size || 1
  return Math.abs(wx - (thought.x + at.x * size)) <= EXPAND_ICON.hit && Math.abs(wy - (thought.y + at.y * size)) <= EXPAND_ICON.hit
}

function heightFor(lineCount, shownLines) {
  return shownLines * CARD.line + CARD.padY * 2 - (CARD.line - CARD.fontSize) + CARD.footer
}

/**
 * Springs each card's height toward its target. The top edge stays put (the center moves down by half the growth),
 * so the line being read does not jump; a dragged card grows about its middle instead, since the pointer holds it.
 */
function grow(thoughts, dt) {
  for (const t of thoughts) {
    const target = targetHeight(t)
    if (t.h === target && t.hVel === 0) continue
    const before = t.h
    let left = dt
    while (left > 0) {
      const step = Math.min(GROW.maxStep, left)
      t.hVel += (GROW.stiffness * (target - t.h) - GROW.damping * t.hVel) * step
      t.h += t.hVel * step
      left -= step
    }
    if (Math.abs(target - t.h) < 0.02 && Math.abs(t.hVel) < 0.5) {
      t.h = target
      t.hVel = 0
    }
    if (!t.isDragging) t.homeY += (t.h - before) / 2
  }
}

export function stepThoughts(thoughts, pointer, camera, dt, time) {
  const s = camera.scale
  grow(thoughts, dt)
  layout(thoughts, dt)
  separate(thoughts, dt)

  const radius2 = POND.radius * POND.radius
  const speed = Math.hypot(pointer.vx, pointer.vy)
  const hoverK = approach(12, dt)
  const appearK = approach(3.2, dt)

  for (const t of thoughts) {
    const d = t.drift
    const driftX = d.amp * (0.65 * Math.sin(time * d.ax + d.px) + 0.35 * Math.sin(time * d.bx + d.qx))
    const driftY = d.amp * (0.65 * Math.sin(time * d.ay + d.py) + 0.35 * Math.sin(time * d.by + d.qy))

    const sx = (t.homeX + driftX) * s + camera.x
    const sy = (t.homeY + driftY) * s + camera.y
    const dx = sx - pointer.x
    const dy = sy - pointer.y
    const d2 = dx * dx + dy * dy
    const falloff = t.isDragging ? 0 : Math.exp(-d2 / radius2) * pointer.presence
    const distance = Math.sqrt(d2) + 1e-3
    const forceX = falloff * (pointer.vx * POND.drag + (dx / distance) * speed * POND.push)
    const forceY = falloff * (pointer.vy * POND.drag + (dy / distance) * speed * POND.push)

    t.velX += (forceX - POND.stiffness * t.dispX - POND.damping * t.velX) * dt
    t.velY += (forceY - POND.stiffness * t.dispY - POND.damping * t.velY) * dt
    t.dispX += t.velX * dt
    t.dispY += t.velY * dt
    const offset = Math.hypot(t.dispX, t.dispY)
    if (offset > POND.maxOffset) {
      t.dispX *= POND.maxOffset / offset
      t.dispY *= POND.maxOffset / offset
    }

    const sizeTarget = t.isPressed ? SIZE.pressed : t.isHovered && !t.isDragging ? SIZE.hover : 1
    t.sizeVel += (SIZE.stiffness * (sizeTarget - t.size) - SIZE.damping * t.sizeVel) * dt
    t.size += t.sizeVel * dt

    t.appear += (1 - t.appear) * appearK
    t.hover += ((t.isHovered ? 1 : 0) - t.hover) * hoverK
    t.select += ((t.isSelected ? 1 : 0) - t.select) * hoverK

    const rise = (1 - t.appear) * (t.riseFrom ?? 0)
    t.calmX = t.homeX + driftX
    t.calmY = t.homeY + driftY + rise
    t.x = t.calmX + t.dispX / s
    t.y = t.calmY + t.dispY / s
  }
}

/** Pushes overlapping cards apart along the axis that overlaps least, so text never spills onto another card. */
function separate(thoughts, dt) {
  const k = Math.min(1, SEPARATION_RATE * dt)
  for (let i = 0; i < thoughts.length; i++) {
    const a = thoughts[i]
    for (let j = i + 1; j < thoughts.length; j++) {
      const b = thoughts[j]
      const dx = b.homeX - a.homeX
      const dy = b.homeY - a.homeY
      const overlapX = (a.w + b.w) / 2 + CARD.gap - Math.abs(dx)
      const overlapY = (a.h + b.h) / 2 + CARD.gap - Math.abs(dy)
      if (overlapX <= 0 || overlapY <= 0) continue
      const shareA = a.isDragging ? 0 : b.isDragging ? 1 : 0.5
      const shareB = 1 - shareA
      if (overlapX * 0.6 < overlapY) {
        const push = overlapX * k * (dx < 0 || (dx === 0 && a.id > b.id) ? -1 : 1)
        a.homeX -= push * shareA
        b.homeX += push * shareB
      } else {
        const push = overlapY * k * (dy < 0 || (dy === 0 && a.id > b.id) ? -1 : 1)
        a.homeY -= push * shareA
        b.homeY += push * shareB
      }
    }
  }
}

/**
 * Sets who pulls whom gently from centered similarities: `links` holds [i, j, similarity] with i, j indexing `embedded`.
 * Pairs the checker rejected are left out before this is called. Replaced wholesale whenever the board changes.
 */
export function setNeighbors(embedded, links) {
  for (const t of embedded) t.neighbors = []
  for (const [i, j, similarity] of links) {
    const weight = Math.min(1, (similarity - SIMILARITY.from) / (SIMILARITY.full - SIMILARITY.from))
    if (weight <= 0) continue
    embedded[i].neighbors.push({ thought: embedded[j], weight, similarity })
    embedded[j].neighbors.push({ thought: embedded[i], weight, similarity })
  }
}

export function unlinkNeighbors(thought, thoughts) {
  for (const other of thoughts) {
    other.neighbors = other.neighbors.filter((n) => n.thought !== thought)
    other.linked = other.linked.filter((n) => n.thought !== thought)
  }
}

/** Sets the strong pulls: `links` holds { a, b, grade } between thoughts the checker linked (or tentative ones, grade 1). */
export function setLinked(thoughts, links) {
  for (const t of thoughts) t.linked = []
  for (const { a, b, grade } of links) {
    a.linked.push({ thought: b, grade })
    b.linked.push({ thought: a, grade })
  }
}

export function dotProduct(a, b) {
  let sum = 0
  for (let k = 0; k < a.length; k++) sum += a[k] * b[k]
  return sum
}

function layout(thoughts, dt) {
  for (const t of thoughts) t.forceX = t.forceY = 0

  const pull = (a, b, strength) => {
    const dx = b.homeX - a.homeX
    const dy = b.homeY - a.homeY
    const distance = Math.hypot(dx, dy) || 1
    const rest = (a.w + b.w) / 2 + CARD.gap * 2
    if (distance <= rest) return
    const across = a.groupKey && b.groupKey && a.groupKey !== b.groupKey ? LAYOUT.betweenGroups : 1
    const f = (strength * across * (distance - rest)) / distance
    a.forceX += dx * f
    a.forceY += dy * f
    b.forceX -= dx * f
    b.forceY -= dy * f
  }
  const pulling = new Set()
  for (const a of thoughts) {
    for (const { thought: b, weight } of a.neighbors) if (a.id < b.id) pull(a, b, LAYOUT.pull * weight), pulling.add(`${a.id}-${b.id}`)
    for (const { thought: b, grade } of a.linked) if (a.id < b.id) pull(a, b, LAYOUT.linkPull[grade] ?? LAYOUT.linkPull[1]), pulling.add(`${a.id}-${b.id}`)
  }

  for (let i = 0; i < thoughts.length; i++) {
    const a = thoughts[i]
    for (let j = i + 1; j < thoughts.length; j++) {
      const b = thoughts[j]
      const dx = b.homeX - a.homeX
      const dy = b.homeY - a.homeY
      const distance = Math.hypot(dx, dy) || 1
      // Near: strong, falling to nothing at pushRadius. Far: a gentle push that fades as 1/distance.
      const repels = !pulling.has(a.id < b.id ? `${a.id}-${b.id}` : `${b.id}-${a.id}`)
      const apartGroups = a.groupKey && b.groupKey && a.groupKey !== b.groupKey && distance < LAYOUT.groupRadius ? (LAYOUT.groupPush * (LAYOUT.groupRadius - distance)) / distance : 0
      const f =
        apartGroups +
        (distance < LAYOUT.pushRadius
          ? ((repels ? LAYOUT.push * (LAYOUT.pushRadius - distance) : 0) + LAYOUT.farPush * LAYOUT.pushRadius) / distance
          : (LAYOUT.farPush * LAYOUT.pushRadius * LAYOUT.pushRadius) / (distance * distance))
      a.forceX -= dx * f
      a.forceY -= dy * f
      b.forceX += dx * f
      b.forceY += dy * f
    }
  }

  if (thoughts.length) {
    const cx = thoughts.reduce((sum, t) => sum + t.homeX, 0) / thoughts.length
    const cy = thoughts.reduce((sum, t) => sum + t.homeY, 0) / thoughts.length
    for (const t of thoughts) {
      t.forceX -= (t.homeX - cx) * LAYOUT.gravity
      t.forceY -= (t.homeY - cy) * LAYOUT.gravity
    }
  }

  const k = approach(LAYOUT.inertia, dt)
  for (const t of thoughts) {
    if (t.isDragging) {
      t.flowX = t.flowY = 0
      continue
    }
    const speed = Math.hypot(t.forceX, t.forceY)
    const cap = speed > LAYOUT.maxSpeed ? LAYOUT.maxSpeed / speed : 1
    t.flowX += (t.forceX * cap - t.flowX) * k
    t.flowY += (t.forceY * cap - t.flowY) * k
    t.homeX += t.flowX * dt
    t.homeY += t.flowY * dt
  }
}

function wrap(text, maxChars) {
  const lines = []
  let line = ""
  for (const word of text.split(/\s+/).filter(Boolean)) {
    let rest = word
    while (rest.length > maxChars) {
      if (line) lines.push(line), (line = "")
      lines.push(rest.slice(0, maxChars))
      rest = rest.slice(maxChars)
    }
    if (!line) line = rest
    else if (line.length + 1 + rest.length <= maxChars) line += ` ${rest}`
    else lines.push(line), (line = rest)
  }
  if (line) lines.push(line)
  return lines.length ? lines : [""]
}
