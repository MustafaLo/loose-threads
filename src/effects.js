import * as sound from "./sound/sounds.js"
import { charPosition, CARD, lineReveal } from "./thoughts.js"
import { clamp, easeInOutCubic, easeOutCubic, mulberry32 } from "./motion.js"

/**
 * Short animations that show the model at work on a card. All of them draw real data:
 * - reading: when a thought's embedding first arrives. Its tokens get underlines while a sweep recolors them,
 *   then a sample of its 384 numbers streams out in spaced lanes around the card, is absorbed back into it,
 *   and thin lines reach out to the thoughts it is most similar to.
 * - shimmer: a faint sweep when a thought's vectors are recalculated (after a reload).
 * - puff: a few dots that burst from a card when it is selected.
 * Sizes are in screen pixels and divided by the zoom, so the effects read the same at any zoom.
 */
const READING = {
  sweep: [0.1, 0.9],
  tokensOut: 1.1,
  emit: 0.6,
  absorb: [2.25, 2.8],
  glow: [2.7, 3.2],
  lines: [2.85, 3.45],
  linesOut: [4.0, 4.5],
  end: 4.5,
}
/**
 * The orbit shows every `every`-th of the 384 numbers, so each one shown is real and readable as a number.
 * They stream out one after another into `lanes` (screen pixels outside the card), spaced evenly along each lane
 * so none overlap, and all lanes turn at `speed` radians per second.
 */
const ORBIT = { every: 6, lanes: [20, 38, 56], speed: 4.2, font: 10 }
const PUFF = { dots: 12, seconds: 0.55, distance: 26 }
const SHIMMER_SECONDS = 0.7

export function createEffects() {
  const effects = []
  return { reading, shimmer, puff, update, draw }

  /** `targets` are { thought, similarity }, most similar first. */
  function reading(thought, { tokens, vector, targets }, time) {
    const rand = mulberry32(thought.id * 7919)
    effects.push({ kind: "reading", thought, tokens, vector, targets, start: time, phase: rand() * Math.PI * 2, end: READING.end })
  }

  function shimmer(thought, time) {
    effects.push({ kind: "shimmer", thought, start: time, end: SHIMMER_SECONDS })
  }

  function puff(thought, color, time) {
    const rand = mulberry32(Math.floor(time * 1000) + thought.id)
    const dots = Array.from({ length: PUFF.dots }, () => ({ u: rand(), spread: 0.6 + rand() * 0.7, size: 1 + rand() * 1.2 }))
    effects.push({ kind: "puff", thought, color, dots, start: time, end: PUFF.seconds })
  }

  /** Also plays the reading's sounds: faint ticks while numbers orbit, one soft thud as they are absorbed. */
  function update(time, thoughts, camera) {
    for (let i = effects.length - 1; i >= 0; i--) {
      const e = effects[i]
      if (time - e.start > e.end || !thoughts.includes(e.thought)) {
        effects.splice(i, 1)
        continue
      }
      if (e.kind !== "reading" || !camera) continue
      const local = time - e.start
      const x = camera.toScreenX(e.thought.x)
      if (local >= READING.emit && local < READING.absorb[0]) sound.orbitTick(x)
      if (!e.hasAbsorbed && local >= READING.absorb[0]) {
        e.hasAbsorbed = true
        sound.absorb(x)
      }
    }
  }

  /**
   * Called inside the camera transform twice: "under" before the cards, "over" after them.
   * The orbit and the lines go under, so other cards hide them and the numbers slip under their own card when absorbed.
   */
  function draw(ctx, camera, theme, time, layer) {
    for (const e of effects) {
      const local = time - e.start
      if (e.kind === "reading" && layer === "under") drawOrbit(ctx, camera, theme, e, local), drawLines(ctx, camera, theme, e, local)
      if (layer !== "over") continue
      if (e.kind === "reading") drawTokens(ctx, camera, theme, e, local), drawGlow(ctx, camera, theme, e, local)
      else if (e.kind === "shimmer") drawShimmer(ctx, camera, theme, e, local)
      else drawPuff(ctx, camera, e, local)
    }
  }
}

/**
 * A thin underline under every token, with a gap between tokens, so a word split into pieces ("try" "outs") shows
 * as a split underline. A sweep recolors the tokens as it passes. Tokens on lines a collapsed card hides are skipped. A [CLS] tag above the card says how many numbers come out.
 */
function drawTokens(ctx, camera, theme, e, local) {
  const { thought: t, tokens, vector } = e
  const s = camera.scale
  const fadeOut = 1 - clamp((local - READING.tokensOut) / 0.3, 0, 1)
  const [sweepStart, sweepEnd] = READING.sweep
  const sweep = (local - sweepStart) / (sweepEnd - sweepStart)
  const front = t.x - t.w / 2 + t.w * easeInOutCubic(clamp(sweep, 0, 1))
  const gap = 1 / s

  if (fadeOut > 0) {
    ctx.font = `${CARD.fontSize}px "JetBrains Mono", monospace`
    ctx.textAlign = "left"
    ctx.textBaseline = "middle"
    for (const [k, token] of tokens.entries()) {
      const at = charPosition(t, token.start)
      const shown = fadeOut * lineReveal(t, at.line)
      const appear = easeOutCubic(clamp((local - k * 0.025) / 0.2, 0, 1)) * shown
      if (appear <= 0) continue
      const w = (token.end - token.start) * t.charWidth
      const left = t.x + at.x
      const middle = t.y + at.y
      ctx.globalAlpha = appear * (token.isPiece ? 0.4 : 0.6)
      ctx.fillStyle = theme.ink
      ctx.fillRect(left + gap, middle + CARD.fontSize / 2 + 1.5, w - gap * 2, 1.2 / s)

      const distance = Math.abs(left + w / 2 - front)
      const lit = sweep > 0 && sweep < 1.3 ? clamp(1 - distance / 38, 0, 1) : 0
      if (lit > 0) {
        ctx.globalAlpha = lit * shown
        ctx.fillStyle = theme.accent
        ctx.fillText(token.text, left, middle)
        ctx.fillRect(left + gap, middle + CARD.fontSize / 2 + 1.5, w - gap * 2, 1.2 / s)
      }
    }
  }

  const tag = easeOutCubic(clamp(local / 0.25, 0, 1)) * (1 - clamp((local - READING.absorb[1]) / 0.3, 0, 1))
  if (tag <= 0) return
  ctx.globalAlpha = tag * 0.85
  ctx.fillStyle = theme.accent
  ctx.font = `${9 / s}px "JetBrains Mono", monospace`
  ctx.textAlign = "left"
  ctx.textBaseline = "alphabetic"
  ctx.fillText(`[CLS] → ${vector.length} numbers`, t.x - t.w / 2, t.y - t.h / 2 - 6 / s)
}

/**
 * Every 6th of the thought's real numbers streams out from the card's top-left corner, one after another, and runs
 * around the card in three lanes, evenly spaced so none overlap, until the numbers are absorbed back under the card.
 */
function drawOrbit(ctx, camera, theme, e, local) {
  const [absorbStart, absorbEnd] = READING.absorb
  if (local < READING.emit || local > absorbEnd) return
  const { thought: t, vector } = e
  const s = camera.scale
  const absorb = easeInOutCubic(clamp((local - absorbStart) / (absorbEnd - absorbStart), 0, 1))
  const lanes = ORBIT.lanes.length
  const count = Math.ceil(vector.length / ORBIT.every)
  const perLane = Math.ceil(count / lanes)
  const spacing = (Math.PI * 2) / (perLane + 2)
  const startAngle = Math.atan2(-t.h, -t.w)
  ctx.font = `${ORBIT.font / s}px "JetBrains Mono", monospace`
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.fillStyle = theme.ink
  for (let k = 0; k < count; k++) {
    const lane = k % lanes
    const place = Math.floor(k / lanes)
    const entersAt = READING.emit + lane * 0.07 + (place * spacing) / ORBIT.speed
    const age = local - entersAt
    if (age < 0) continue
    const angle = startAngle + ORBIT.speed * age
    const reach = (ORBIT.lanes[lane] * (1 - absorb)) / s
    const edge = 1 - 0.85 * absorb
    const x = t.x + Math.cos(angle) * (t.w / 2 + reach) * edge
    const y = t.y + Math.sin(angle) * (t.h / 2 + reach * 0.8) * edge
    ctx.globalAlpha = clamp(age / 0.1, 0, 1) * (0.55 + 0.3 * (lane === 0)) * (1 - absorb * absorb)
    ctx.fillText(formatValue(vector[k * ORBIT.every]), x, y)
  }
}

/** The card glows once as the numbers land in it. */
function drawGlow(ctx, camera, theme, e, local) {
  const p = (local - READING.glow[0]) / (READING.glow[1] - READING.glow[0])
  if (p <= 0 || p >= 1) return
  const { thought: t } = e
  const s = camera.scale
  const grow = (easeOutCubic(p) * 10) / s
  ctx.globalAlpha = (1 - p) * 0.5
  ctx.strokeStyle = theme.accent
  ctx.lineWidth = 1.5 / s
  ctx.beginPath()
  ctx.roundRect(t.x - t.w / 2 - grow, t.y - t.h / 2 - grow, t.w + grow * 2, t.h + grow * 2, CARD.radius + grow)
  ctx.stroke()
}

/** Thin bowed lines that reach out to the most similar thoughts, a dot leading each one, with the score at the far end. */
function drawLines(ctx, camera, theme, e, local) {
  const [start, reached] = READING.lines
  const [fadeStart, fadeEnd] = READING.linesOut
  if (local < start || local > fadeEnd) return
  const { thought: t, targets } = e
  const s = camera.scale
  const fade = 1 - clamp((local - fadeStart) / (fadeEnd - fadeStart), 0, 1)
  for (const [k, { thought: other, similarity }] of targets.entries()) {
    const p = easeInOutCubic(clamp((local - start - k * 0.12) / (reached - start), 0, 1))
    if (p <= 0) continue
    const from = edgeToward(t, other.x, other.y)
    const to = edgeToward(other, t.x, t.y)
    const dx = to.x - from.x
    const dy = to.y - from.y
    const length = Math.hypot(dx, dy) || 1
    const bow = (k % 2 ? -1 : 1) * Math.min(60, length * 0.18)
    const cx = (from.x + to.x) / 2 - (dy / length) * bow
    const cy = (from.y + to.y) / 2 + (dx / length) * bow
    ctx.globalAlpha = fade * (0.35 + 0.4 * clamp(similarity / 0.3, 0, 1))
    ctx.strokeStyle = theme.ink
    ctx.lineWidth = 1 / s
    ctx.beginPath()
    const steps = 28
    for (let j = 0; j <= steps * p; j++) {
      const u = j / steps
      const x = quad(from.x, cx, to.x, u)
      const y = quad(from.y, cy, to.y, u)
      j ? ctx.lineTo(x, y) : ctx.moveTo(x, y)
    }
    ctx.stroke()
    const hx = quad(from.x, cx, to.x, p)
    const hy = quad(from.y, cy, to.y, p)
    ctx.globalAlpha = fade
    ctx.fillStyle = theme.accent
    ctx.beginPath()
    ctx.arc(hx, hy, 2 / s, 0, Math.PI * 2)
    ctx.fill()
    if (p >= 1) {
      const lx = quad(from.x, cx, to.x, 0.78)
      const ly = quad(from.y, cy, to.y, 0.78)
      ctx.globalAlpha = fade * 0.85
      ctx.fillStyle = theme.accent
      ctx.font = `${9 / s}px "JetBrains Mono", monospace`
      ctx.textAlign = "center"
      ctx.textBaseline = "bottom"
      ctx.fillText(similarity.toFixed(2), lx, ly - 4 / s)
    }
  }
}

function drawShimmer(ctx, camera, theme, e, local) {
  const { thought: t } = e
  const p = local / SHIMMER_SECONDS
  const x = t.x - t.w / 2 + t.w * easeInOutCubic(p)
  const s = camera.scale
  ctx.globalAlpha = 0.3 * Math.sin(Math.PI * p)
  ctx.fillStyle = theme.ink
  ctx.fillRect(x - 1 / s, t.y - t.h / 2 + 3, 2 / s, t.h - 6)
}

function drawPuff(ctx, camera, e, local) {
  const { thought: t, color, dots } = e
  const p = local / PUFF.seconds
  const s = camera.scale
  ctx.fillStyle = color
  for (const dot of dots) {
    const edge = perimeterPoint(t, dot.u)
    const distance = (easeOutCubic(p) * PUFF.distance * dot.spread) / s
    ctx.globalAlpha = (1 - p) * 0.9
    ctx.beginPath()
    ctx.arc(edge.x + edge.nx * distance, edge.y + edge.ny * distance, (dot.size * (1 - p * 0.5)) / s, 0, Math.PI * 2)
    ctx.fill()
  }
}

/** A point on the card's border at fraction `u` of the way around, with the outward direction there. */
function perimeterPoint(t, u) {
  const perimeter = 2 * (t.w + t.h)
  let d = u * perimeter
  const left = t.x - t.w / 2
  const top = t.y - t.h / 2
  if (d < t.w) return { x: left + d, y: top, nx: 0, ny: -1 }
  d -= t.w
  if (d < t.h) return { x: left + t.w, y: top + d, nx: 1, ny: 0 }
  d -= t.h
  if (d < t.w) return { x: left + t.w - d, y: top + t.h, nx: 0, ny: 1 }
  d -= t.w
  return { x: left, y: top + t.h - d, nx: -1, ny: 0 }
}

/** Where a ray from the card's middle toward (x, y) leaves the card. */
function edgeToward(t, x, y) {
  const dx = x - t.x
  const dy = y - t.y
  const k = Math.min(Math.abs(t.w / 2 / (dx || 1e-6)), Math.abs(t.h / 2 / (dy || 1e-6)))
  return { x: t.x + dx * Math.min(1, k), y: t.y + dy * Math.min(1, k) }
}

function quad(a, control, b, u) {
  const v = 1 - u
  return v * v * a + 2 * v * u * control + u * u * b
}

function formatValue(v) {
  return (v < 0 ? "−" : "") + Math.abs(v).toFixed(3).replace(/^0/, "")
}
