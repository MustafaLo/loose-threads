import { CARD, lineCenterY } from "./thoughts.js"
import { easeInOutCubic, easeOutCubic, smoothstep } from "./motion.js"

const FONT = `${CARD.fontSize}px "JetBrains Mono", monospace`
const LABEL_FONT = `500 10px "JetBrains Mono", monospace`
const GRID_BASE = 40
const HALO_RINGS = 4
/** How long a thought's key word stays underlined after embed, and how long its fade at the end takes. */
const KEY_WORD = { keepMs: 20 * 60 * 1000, fadeMs: 2 * 60 * 1000 }
const MAX_SPRITE_DENSITY = 12

/** Draws one frame. World things draw under the camera transform; labels and the grid draw in screen pixels so they stay crisp and sized for reading at any zoom. */
export function render(ctx, { width, height, dpr, camera, pointer, theme, thoughts, clusters, threads, time, focus }) {
  const s = camera.scale
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.globalAlpha = 1
  ctx.fillStyle = theme.bg
  ctx.fillRect(0, 0, width, height)
  if (theme.grid) drawGrid(ctx, width, height, camera, pointer, theme)

  ctx.setTransform(dpr * s, 0, 0, dpr * s, dpr * camera.x, dpr * camera.y)
  ctx.lineJoin = "round"
  ctx.lineCap = "round"
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = "high"

  for (const cluster of clusters) {
    const progress = easeInOutCubic(Math.min(1, cluster.reveal))
    const color = theme.clusterInk ? theme.clusters[cluster.color] : theme.ink
    cluster.outline.draw(ctx, camera, pointer, time, progress, cluster.outlineAlpha * theme.outline * (1 - (focus?.amount ?? 0)), color)
  }

  for (const thread of threads) thread.draw(ctx, camera, time, theme, "line")

  const textAlpha = smoothstep(0.26, 0.5, s)
  ctx.font = FONT
  ctx.textBaseline = "middle"
  ctx.textAlign = "left"
  for (const t of thoughts) drawCard(ctx, t, s, dpr, theme, textAlpha, clusters, focus)

  for (const thread of threads) thread.draw(ctx, camera, time, theme, "marks")

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  drawLabels(ctx, clusters, camera, theme, focus)
}

/** While explaining, cards outside the selection dim, and the selection's unused words are veiled with the card's own fill. */
function drawCard(ctx, t, s, dpr, theme, textAlpha, clusters, focus) {
  const isFocused = focus?.ids.has(t.id)
  const alpha = t.appear * (focus && !isFocused ? 1 - 0.82 * focus.amount : 1)
  if (alpha <= 0.01) return
  ctx.save()
  ctx.translate(t.x, t.y)
  const x = -t.w / 2
  const y = -t.h / 2

  if (t.select > 0.01) {
    ctx.strokeStyle = theme.ink
    ctx.lineWidth = 2.5 / s
    for (let k = 1; k <= HALO_RINGS; k++) {
      const grow = (k * 2.2) / s
      ctx.globalAlpha = alpha * t.select * 0.07 * (1 - k / (HALO_RINGS + 1)) ** 1.6
      ctx.beginPath()
      ctx.roundRect(x - grow, y - grow, t.w + grow * 2, t.h + grow * 2, CARD.radius + grow)
      ctx.stroke()
    }
  }

  ctx.globalAlpha = alpha
  ctx.fillStyle = theme.cardFill
  ctx.beginPath()
  ctx.roundRect(x, y, t.w, t.h, CARD.radius)
  ctx.fill()

  const border = theme.border + Math.max(t.hover * 0.5, t.select) * (0.85 - theme.border)
  ctx.globalAlpha = alpha * border
  ctx.strokeStyle = theme.ink
  ctx.lineWidth = 1 / s
  ctx.stroke()

  const cluster = t.cluster && clusters.find((c) => c.id === t.cluster)
  if (cluster && theme.cardMark !== "none") {
    ctx.globalAlpha = alpha * 0.9
    ctx.fillStyle = theme.clusters[cluster.color]
    if (theme.cardMark === "dot") {
      ctx.beginPath()
      ctx.arc(x + t.w - 7, y + 7, 2, 0, Math.PI * 2)
      ctx.fill()
    } else ctx.fillRect(x, y + 6, 2, t.h - 12)
  }

  if (textAlpha < 1) {
    ctx.globalAlpha = alpha * (1 - textAlpha) * 0.32
    ctx.fillStyle = theme.ink
    for (const [i, line] of t.lines.entries()) {
      ctx.fillRect(x + CARD.padX, lineCenterY(t, i) - 3, line.length * t.charWidth, 6)
    }
  }
  if (textAlpha > 0) {
    ctx.globalAlpha = alpha * textAlpha * (theme.text + Math.max(t.hover, t.select) * (1 - theme.text))
    const sprite = textSprite(t, s * dpr, theme)
    if (sprite) ctx.drawImage(sprite.canvas, x, y, sprite.canvas.width / sprite.density, sprite.canvas.height / sprite.density)
    else {
      ctx.fillStyle = theme.ink
      for (const [i, line] of t.lines.entries()) ctx.fillText(line, x + CARD.padX, lineCenterY(t, i))
    }
    const key = t.keyWord
    const age = key ? Date.now() - key.at : Infinity
    if (key && age < KEY_WORD.keepMs) {
      const grow = Math.min(1, age / 500)
      ctx.globalAlpha = alpha * Math.min(1, (KEY_WORD.keepMs - age) / KEY_WORD.fadeMs)
      ctx.fillStyle = theme.clusters[key.colorKey] ?? theme.accent
      ctx.fillRect(key.span.x - (key.span.w / 2) * grow, key.span.y + CARD.fontSize / 2 + 1.5, key.span.w * grow, 1.6)
    }
    if (isFocused && focus.amount > 0.01) {
      ctx.globalAlpha = alpha * 0.72 * focus.amount
      ctx.fillStyle = theme.cardFill
      for (const span of focus.fillers.get(t.id) ?? []) ctx.fillRect(span.x - span.w / 2 - 1, span.y - span.h / 2, span.w + 2, span.h)
    }
  }
  ctx.restore()
}

/**
 * The card's text, drawn once into its own bitmap at about the current device density.
 * Canvas snaps glyphs to whole pixels while the border moves smoothly, so text drawn every frame
 * visibly steps inside its drifting card; a bitmap moves with the card as one piece.
 * Density snaps to quarter octaves, so zooming redraws a sprite only every ~19% of scale.
 * Past MAX_SPRITE_DENSITY, glyphs are big enough that drawing them directly looks fine.
 */
function textSprite(t, deviceScale, theme) {
  const density = 2 ** (Math.round(Math.log2(deviceScale) * 4) / 4)
  if (density > MAX_SPRITE_DENSITY) return
  const key = `${theme.name}|${density}`
  if (t.sprite?.key === key) return t.sprite
  const canvas = t.sprite?.canvas ?? document.createElement("canvas")
  canvas.width = Math.ceil(t.w * density)
  canvas.height = Math.ceil(t.h * density)
  const sctx = canvas.getContext("2d")
  sctx.setTransform(density, 0, 0, density, 0, 0)
  sctx.font = FONT
  sctx.textBaseline = "middle"
  sctx.fillStyle = theme.ink
  for (const [i, line] of t.lines.entries()) sctx.fillText(line, CARD.padX, lineCenterY(t, i) + t.h / 2)
  t.sprite = { key, canvas, density }
  return t.sprite
}

function drawLabels(ctx, clusters, camera, theme, focus) {
  ctx.font = LABEL_FONT
  if ("letterSpacing" in ctx) ctx.letterSpacing = "1.2px"
  ctx.textAlign = "center"
  ctx.textBaseline = "alphabetic"
  for (const cluster of clusters) {
    const alpha = cluster.labelAlpha * (focus && cluster.id !== focus.clusterId ? 1 - 0.85 * focus.amount : 1)
    if (alpha <= 0.01) continue
    const text = cluster.name.toUpperCase()
    const sx = camera.toScreenX(cluster.labelX)
    const sy = camera.toScreenY(cluster.labelY) - (1 - alpha) * 6
    const hot = cluster.hover
    const color = theme.clusters[cluster.color]
    ctx.globalAlpha = alpha * (theme.label + hot * (1 - theme.label))
    ctx.fillStyle = theme.clusterInk ? color : theme.ink
    ctx.fillText(text, sx + 7, sy + 4)
    const width = ctx.measureText(text).width
    ctx.globalAlpha = alpha
    ctx.fillStyle = color
    ctx.fillRect(sx + 7 - width / 2 - 12, sy - 3, 6, 6)
  }
  if ("letterSpacing" in ctx) ctx.letterSpacing = "0px"
}

/**
 * Dots at two powers of ten of world spacing, crossfaded by zoom, so zooming in or out never runs out of grid.
 * Each dot leans away from the cursor like the cards do, without its own spring.
 */
function drawGrid(ctx, width, height, camera, pointer, theme) {
  const s = camera.scale
  const finest = Math.floor(Math.log10(14 / (GRID_BASE * s)))
  ctx.fillStyle = theme.ink
  for (let power = finest; power <= finest + 2; power++) {
    const spacing = GRID_BASE * 10 ** power * s
    const alpha = 0.16 * smoothstep(14, 64, spacing) * (1 - smoothstep(900, 3200, spacing))
    if (alpha <= 0.002) continue
    ctx.globalAlpha = alpha
    const startX = ((camera.x % spacing) + spacing) % spacing
    const startY = ((camera.y % spacing) + spacing) % spacing
    const r2 = 140 * 140
    const strength = pointer.presence * (6 + Math.min(14, Math.hypot(pointer.vx, pointer.vy) * 0.02))
    ctx.beginPath()
    for (let gx = startX; gx < width; gx += spacing) {
      for (let gy = startY; gy < height; gy += spacing) {
        const dx = gx - pointer.x
        const dy = gy - pointer.y
        const d2 = dx * dx + dy * dy
        let ox = 0
        let oy = 0
        if (d2 < r2 * 4) {
          const f = Math.exp(-d2 / r2) * strength
          const d = Math.sqrt(d2) + 1e-3
          ox = (dx / d) * f
          oy = (dy / d) * f
        }
        ctx.rect(gx + ox - 0.75, gy + oy - 0.75, 1.5, 1.5)
      }
    }
    ctx.fill()
  }
}
