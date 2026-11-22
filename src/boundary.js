import { createLoopWobble, mulberry32 } from "./motion.js"

/** A fixed count keeps the smoothing, and so the outline's shape, steady while cards move and the view zooms. */
const MAX_POINTS = 160
const SMOOTHING_PASSES = 6
/** Room around the cards and the title, in world units. */
const PAD = 40
const LABEL_PAD = 14
/** The stroke runs past its start, then curls outward, like a pen closing a loop by hand. */
const OVERSHOOT = 0.07
const CURL = 7
/** Screen pixels. */
const WOBBLE = 3.2
const WOBBLE_SPEED = 0.35
/** The outline gives a little where the cursor is, and only by position, so fast hands never make it twitch. */
const CURSOR = { radius: 150, push: 4.5 }

/**
 * One cluster's outline. `update` rebuilds a smooth hull around the cards every frame;
 * `draw` traces it as a pen stroke whose wobble, start and curl are reseeded each time the cluster is hovered.
 */
export function createOutline(seed) {
  const outline = {
    count: 0,
    x: new Float32Array(MAX_POINTS),
    y: new Float32Array(MAX_POINTS),
    nx: new Float32Array(MAX_POINTS),
    ny: new Float32Array(MAX_POINTS),
    top: 0,
    centerX: 0,
    reseed,
    update,
    contains,
    draw,
  }
  const tmpX = new Float32Array(MAX_POINTS)
  const tmpY = new Float32Array(MAX_POINTS)
  const rand = mulberry32(seed)
  let strokes
  reseed()
  return outline

  function reseed() {
    const start = rand()
    strokes = [
      { wobble: createLoopWobble(rand, undefined, WOBBLE_SPEED), start, offset: 0, delay: 0, width: 1, alpha: 1 },
      { wobble: createLoopWobble(rand, undefined, WOBBLE_SPEED), start: start + 0.05 + rand() * 0.1, offset: 3.5, delay: 0.3, width: 0.75, alpha: 0.4 },
    ]
  }

  /** Follows the cards' calm positions, without the cursor's ripple, so the shape only changes as the cards drift. `label` is a world rect the outline also encloses. */
  function update(cards, label) {
    const corners = []
    const addBox = (cx, cy, hw, hh, cut) =>
      corners.push(
        [cx - hw + cut, cy - hh],
        [cx + hw - cut, cy - hh],
        [cx + hw, cy - hh + cut],
        [cx + hw, cy + hh - cut],
        [cx + hw - cut, cy + hh],
        [cx - hw + cut, cy + hh],
        [cx - hw, cy + hh - cut],
        [cx - hw, cy - hh + cut],
      )
    for (const c of cards) addBox(c.calmX, c.calmY, c.w / 2 + PAD, c.h / 2 + PAD, PAD * 0.7)
    if (label) addBox(label.x, label.y, label.w / 2 + LABEL_PAD, label.h / 2 + LABEL_PAD, LABEL_PAD * 0.7)
    const hull = convexHull(corners)
    resample(hull)
    smooth()
    computeNormals()
    let top = Infinity
    let sum = 0
    for (let i = 0; i < outline.count; i++) {
      top = Math.min(top, outline.y[i])
      sum += outline.x[i]
    }
    outline.top = top
    outline.centerX = sum / outline.count
  }

  /** Even-odd test against the smoothed outline, in world units. */
  function contains(wx, wy) {
    const { x, y, count } = outline
    let inside = false
    for (let i = 0, j = count - 1; i < count; j = i++) {
      if (y[i] > wy !== y[j] > wy && wx < ((x[j] - x[i]) * (wy - y[i])) / (y[j] - y[i]) + x[i]) inside = !inside
    }
    return inside
  }

  function resample(hull) {
    let perimeter = 0
    for (let i = 0; i < hull.length; i++) {
      const [ax, ay] = hull[i]
      const [bx, by] = hull[(i + 1) % hull.length]
      perimeter += Math.hypot(bx - ax, by - ay)
    }
    const count = MAX_POINTS
    const step = perimeter / count
    let edge = 0
    let along = 0
    for (let n = 0; n < count; n++) {
      let target = n * step
      while (true) {
        const [ax, ay] = hull[edge]
        const [bx, by] = hull[(edge + 1) % hull.length]
        const length = Math.hypot(bx - ax, by - ay)
        if (target - along <= length || edge === hull.length - 1) {
          const f = length ? (target - along) / length : 0
          outline.x[n] = ax + (bx - ax) * f
          outline.y[n] = ay + (by - ay) * f
          break
        }
        along += length
        edge++
      }
    }
    outline.count = count
  }

  function smooth() {
    const { x, y, count } = outline
    for (let pass = 0; pass < SMOOTHING_PASSES; pass++) {
      for (let i = 0; i < count; i++) {
        const p = (i - 1 + count) % count
        const n = (i + 1) % count
        tmpX[i] = (x[p] + 2 * x[i] + x[n]) / 4
        tmpY[i] = (y[p] + 2 * y[i] + y[n]) / 4
      }
      x.set(tmpX.subarray(0, count))
      y.set(tmpY.subarray(0, count))
    }
  }

  function computeNormals() {
    const { x, y, nx, ny, count } = outline
    let area = 0
    for (let i = 0; i < count; i++) {
      const n = (i + 1) % count
      area += x[i] * y[n] - x[n] * y[i]
    }
    const sign = area > 0 ? 1 : -1
    for (let i = 0; i < count; i++) {
      const p = (i - 1 + count) % count
      const n = (i + 1) % count
      const tx = x[n] - x[p]
      const ty = y[n] - y[p]
      const length = Math.hypot(tx, ty) || 1
      nx[i] = (sign * ty) / length
      ny[i] = (-sign * tx) / length
    }
  }

  /** `progress` 0 to 1 is how much of the loop is drawn; the canvas is in world units, so screen sizes divide by scale. */
  function draw(ctx, camera, pointer, time, progress, alpha, color) {
    if (progress <= 0 || alpha <= 0 || outline.count < 3) return
    ctx.strokeStyle = color
    for (const stroke of strokes) {
      const local = Math.max(0, (progress - stroke.delay) / (1 - stroke.delay))
      if (local <= 0) continue
      ctx.globalAlpha = alpha * stroke.alpha
      ctx.lineWidth = stroke.width / camera.scale
      trace(ctx, camera, pointer, time, stroke, local * (1 + OVERSHOOT))
      ctx.stroke()
    }
  }

  function trace(ctx, camera, pointer, time, stroke, span) {
    const { count } = outline
    const s = camera.scale
    const steps = Math.max(2, Math.ceil(span * count))
    let previousX = 0
    let previousY = 0
    ctx.beginPath()
    for (let j = 0; j <= steps; j++) {
      const u = Math.min(j / count, span)
      const along = ((stroke.start + u) % 1) * count
      const i = Math.floor(along)
      const f = along - i
      const k = (i + 1) % count
      const { x, y, nx, ny } = outline
      const baseX = x[i] + (x[k] - x[i]) * f
      const baseY = y[i] + (y[k] - y[i]) * f
      const normalX = nx[i] + (nx[k] - nx[i]) * f
      const normalY = ny[i] + (ny[k] - ny[i]) * f
      const curl = Math.max(0, u - 1) / OVERSHOOT
      const offset = (stroke.wobble(u % 1, time) * WOBBLE + stroke.offset + curl * curl * CURL) / s

      let px = baseX + normalX * offset
      let py = baseY + normalY * offset
      const dx = px * s + camera.x - pointer.x
      const dy = py * s + camera.y - pointer.y
      const d = Math.hypot(dx, dy) + 1e-3
      const falloff = Math.exp(-(d * d) / (CURSOR.radius * CURSOR.radius)) * pointer.presence
      px += (falloff * (dx / d) * CURSOR.push) / s
      py += (falloff * (dy / d) * CURSOR.push) / s

      if (j === 0) ctx.moveTo(px, py)
      else ctx.quadraticCurveTo(previousX, previousY, (previousX + px) / 2, (previousY + py) / 2)
      previousX = px
      previousY = py
    }
    ctx.lineTo(previousX, previousY)
  }
}

/** Andrew's monotone chain. */
function convexHull(points) {
  const sorted = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const lower = []
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), p) <= 0) lower.pop()
    lower.push(p)
  }
  const upper = []
  for (const p of sorted.reverse()) {
    while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), p) <= 0) upper.pop()
    upper.push(p)
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1))
}
