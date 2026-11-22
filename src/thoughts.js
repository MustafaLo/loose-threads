import { approach, mulberry32 } from "./motion.js"

export const CARD = { fontSize: 12, line: 18, padX: 12, padY: 10, maxTextWidth: 208, radius: 5, gap: 18 }

/**
 * Screen-space feel of the pond: how far the cursor reaches, how much its motion drags items, how stiff the water is.
 * Damping is near critical (2·√stiffness), so a card eases out and back without bouncing.
 */
const POND = { radius: 130, drag: 0.32, push: 0.05, stiffness: 24, damping: 9.5, maxOffset: 12 }
const DRIFT = { amplitude: 6, minPeriod: 12, maxPeriod: 21 }
const SEPARATION_RATE = 5
/**
 * Force layout, in world units per second. Every similar pair pulls together, each cluster gathers toward its middle,
 * and different clusters push apart so they read as separate islands. Speed is capped so moves read as drifting.
 */
const LAYOUT = { pull: 0.5, gather: 0.22, gatherRoom: 95, islandRadius: 460, islandPush: 0.9, maxSpeed: 70, inertia: 2.5 }
/** Centered similarity (see meaning/worker.js) below `from` does not pull; at `full` and above it pulls at full strength. */
export const SIMILARITY = { from: 0.04, full: 0.3 }

/** Text is monospace, so one character width lays out every line. */
export function createThoughtFactory(charWidth) {
  const rand = mulberry32(11)
  let nextId = 1
  const maxChars = Math.floor(CARD.maxTextWidth / charWidth)

  return function createThought({ id, text, x, y, cluster = null, born = 0 }) {
    if (id) nextId = Math.max(nextId, id + 1)
    const lines = wrap(text, maxChars)
    const longest = Math.max(...lines.map((line) => line.length))
    const w = Math.ceil(longest * charWidth + CARD.padX * 2)
    const h = lines.length * CARD.line + CARD.padY * 2 - (CARD.line - CARD.fontSize)
    const period = () => DRIFT.minPeriod + rand() * (DRIFT.maxPeriod - DRIFT.minPeriod)
    return {
      id: id ?? nextId++,
      text,
      lines,
      w,
      h,
      charWidth,
      cluster,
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
      forceX: 0,
      forceY: 0,
      flowX: 0,
      flowY: 0,
      born,
      appear: 0,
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
      y: lineCenterY(thought, i),
      w: width,
      h: CARD.fontSize + 2,
    }
  }
}

/**
 * Every word on the card with where it sits, relative to the card center. Cached per thought.
 * `word` is the bare lowercase form ("today," → "today"); `x` is the center of the word's letters.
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
          y: lineCenterY(thought, i),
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

export function lineCenterY(thought, index) {
  return -thought.h / 2 + CARD.padY - (CARD.line - CARD.fontSize) / 2 + CARD.line * (index + 0.5)
}

export function stepThoughts(thoughts, pointer, camera, dt, time) {
  const s = camera.scale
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
 * Sets who pulls whom from the worker's centered similarities: `links` holds [i, j, similarity] with i, j indexing `embedded`.
 * Replaced wholesale after each clustering pass, so the layout and the clusters always agree.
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
  for (const other of thoughts) other.neighbors = other.neighbors.filter((n) => n.thought !== thought)
}

export function dotProduct(a, b) {
  let sum = 0
  for (let k = 0; k < a.length; k++) sum += a[k] * b[k]
  return sum
}

function layout(thoughts, dt) {
  for (const t of thoughts) t.forceX = t.forceY = 0

  for (const a of thoughts) {
    for (const { thought: b, weight } of a.neighbors) {
      if (a.id > b.id) continue
      const dx = b.homeX - a.homeX
      const dy = b.homeY - a.homeY
      const distance = Math.hypot(dx, dy) || 1
      const rest = (a.w + b.w) / 2 + CARD.gap * 2
      if (distance <= rest) continue
      const f = (LAYOUT.pull * weight * (distance - rest)) / distance
      a.forceX += dx * f
      a.forceY += dy * f
      b.forceX -= dx * f
      b.forceY -= dy * f
    }
  }

  const middles = new Map()
  for (const t of thoughts) {
    if (!t.cluster) continue
    const m = middles.get(t.cluster) ?? { x: 0, y: 0, n: 0 }
    m.x += t.homeX
    m.y += t.homeY
    m.n++
    middles.set(t.cluster, m)
  }
  /** A cluster gathers only thoughts outside its resting room, which grows with the cluster, so a settled cluster is still. */
  for (const t of thoughts) {
    const m = t.cluster && middles.get(t.cluster)
    if (!m) continue
    const dx = m.x / m.n - t.homeX
    const dy = m.y / m.n - t.homeY
    const distance = Math.hypot(dx, dy) || 1
    const room = LAYOUT.gatherRoom * Math.sqrt(m.n)
    if (distance <= room) continue
    const f = (LAYOUT.gather * (distance - room)) / distance
    t.forceX += dx * f
    t.forceY += dy * f
  }

  for (let i = 0; i < thoughts.length; i++) {
    const a = thoughts[i]
    if (!a.cluster) continue
    for (let j = i + 1; j < thoughts.length; j++) {
      const b = thoughts[j]
      if (!b.cluster || b.cluster === a.cluster) continue
      const dx = b.homeX - a.homeX
      const dy = b.homeY - a.homeY
      const distance = Math.hypot(dx, dy) || 1
      if (distance >= LAYOUT.islandRadius) continue
      const f = (LAYOUT.islandPush * (LAYOUT.islandRadius - distance)) / distance
      a.forceX -= dx * f
      a.forceY -= dy * f
      b.forceX += dx * f
      b.forceY += dy * f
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
