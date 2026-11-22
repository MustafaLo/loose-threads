import { createLoopWobble, easeInOutCubic, easeOutCubic, mulberry32 } from "./motion.js"
import { wordBox } from "./thoughts.js"

const RING_POINTS = 48
const LINE_POINTS = 40
const RING_PAD = { x: 7, y: 5 }
/** The thread bows out sideways by this share of its length. */
const BOW = 0.16
/** Of the reveal: rings draw first, the line follows, the reason fades in last. */
const PHASES = { ring: [0, 0.4], line: [0.3, 0.85], label: [0.75, 1] }

/** A hand-drawn ring around a word in each of two thoughts, joined by a bowed thread with its reason at the middle. Undefined when a word wraps across lines or is missing. */
export function createThread(link, a, b, seed) {
  const rand = mulberry32(seed)
  const boxA = link.boxA ?? wordBox(a, link.a)
  const boxB = link.boxB ?? wordBox(b, link.b)
  if (!boxA || !boxB) return
  const ringWobbles = [createLoopWobble(rand, [2, 3, 4]), createLoopWobble(rand, [2, 3, 4])]
  const lineWobble = createLoopWobble(rand, [1, 2, 3])
  const ringStarts = [rand(), rand()]
  const bowSide = rand() < 0.5 ? -1 : 1
  return { link, a, b, boxA, boxB, color: link.color, progress: 0, draw }

  /** The line draws under the cards, showing only in the gaps between them; the rings and reason draw over them. */
  function draw(ctx, camera, time, theme, layer) {
    const p = this.progress
    if (p <= 0.001) return
    const s = camera.scale
    const ends = [placed(a, boxA), placed(b, boxB)]
    const color = this.color ?? theme.accent
    ctx.strokeStyle = color
    ctx.lineWidth = 1.2 / s

    const ringP = phase(p, PHASES.ring)
    for (const [i, end] of layer === "marks" ? ends.entries() : []) {
      ctx.globalAlpha = Math.min(1, ringP * 3)
      ring(ctx, end, ringWobbles[i], ringStarts[i], easeOutCubic(ringP) * 1.08, time, s)
      ctx.stroke()
    }

    const lineP = easeInOutCubic(phase(p, PHASES.line))
    if (lineP > 0) {
      const [from, to] = ends
      const angle = Math.atan2(to.y - from.y, to.x - from.x)
      const start = edgePoint(from, angle)
      const end = edgePoint(to, angle + Math.PI)
      const length = Math.hypot(end.x - start.x, end.y - start.y)
      const normalX = -(end.y - start.y) / (length || 1)
      const normalY = (end.x - start.x) / (length || 1)
      const controlX = (start.x + end.x) / 2 + normalX * length * BOW * bowSide
      const controlY = (start.y + end.y) / 2 + normalY * length * BOW * bowSide
      ctx.globalAlpha = 0.9
      if (layer === "line") ctx.beginPath()
      const steps = Math.ceil(LINE_POINTS * lineP)
      for (let j = 0; j <= steps; j++) {
        const t = Math.min(j / LINE_POINTS, lineP)
        const wobble = (lineWobble(t * 0.5, time) * 1.6 * Math.sin(Math.PI * t)) / s
        const x = quad(start.x, controlX, end.x, t) + normalX * wobble
        const y = quad(start.y, controlY, end.y, t) + normalY * wobble
        if (layer !== "line") continue
        if (j === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
      if (layer === "line") ctx.stroke()

      const labelP = phase(p, PHASES.label)
      if (labelP > 0 && layer === "marks") {
        const mx = quad(start.x, controlX, end.x, 0.5)
        const my = quad(start.y, controlY, end.y, 0.5)
        ctx.save()
        ctx.setTransform(1, 0, 0, 1, 0, 0)
        const dpr = ctx.canvas.dpr
        ctx.scale(dpr, dpr)
        ctx.globalAlpha = easeOutCubic(labelP)
        ctx.font = `10px "JetBrains Mono", monospace`
        ctx.textAlign = "center"
        ctx.textBaseline = "middle"
        const sx = mx * s + camera.x + normalX * 12 * bowSide
        const sy = my * s + camera.y + normalY * 12 * bowSide - (1 - labelP) * 4
        const width = ctx.measureText(link.reason).width + 10
        ctx.fillStyle = theme.bg
        ctx.fillRect(sx - width / 2, sy - 8, width, 16)
        ctx.fillStyle = color
        ctx.fillText(link.reason, sx, sy)
        ctx.restore()
      }
    }
  }
}

function placed(thought, box) {
  const cos = Math.cos(thought.rot)
  const sin = Math.sin(thought.rot)
  return {
    x: thought.x + box.x * cos - box.y * sin,
    y: thought.y + box.x * sin + box.y * cos,
    rx: box.w / 2 + RING_PAD.x,
    ry: box.h / 2 + RING_PAD.y,
    rot: thought.rot,
  }
}

function ring(ctx, end, wobble, start, span, time, s) {
  ctx.beginPath()
  const steps = Math.ceil(RING_POINTS * span)
  for (let j = 0; j <= steps; j++) {
    const u = Math.min(j / RING_POINTS, span)
    const angle = (start + u) * Math.PI * 2
    const grow = 1 + wobble(u % 1, time) * 0.12 + Math.max(0, u - 1) * 0.8
    const lx = Math.cos(angle) * end.rx * grow
    const ly = Math.sin(angle) * end.ry * grow
    const x = end.x + lx * Math.cos(end.rot) - ly * Math.sin(end.rot)
    const y = end.y + lx * Math.sin(end.rot) + ly * Math.cos(end.rot)
    if (j === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
}

/** Where a ray from the ring's center at `angle` leaves the ellipse. */
function edgePoint(end, angle) {
  const local = angle - end.rot
  const c = Math.cos(local)
  const sn = Math.sin(local)
  const r = 1 / Math.sqrt((c * c) / (end.rx * end.rx) + (sn * sn) / (end.ry * end.ry))
  return { x: end.x + Math.cos(angle) * r, y: end.y + Math.sin(angle) * r }
}

function quad(a, control, b, t) {
  const u = 1 - t
  return u * u * a + 2 * u * t * control + t * t * b
}

function phase(p, [from, to]) {
  return Math.min(1, Math.max(0, (p - from) / (to - from)))
}
