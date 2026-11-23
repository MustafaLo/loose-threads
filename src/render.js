import { CARD, EXPAND_ICON, expandIconCenter, expandedHeight, isTruncated, lineCenterY, lineReveal, lineTop, openness } from "./thoughts.js"
import { easeInOutCubic, easeOutCubic, smoothstep } from "./motion.js"

const FONT = `${CARD.fontSize}px "JetBrains Mono", monospace`
const LABEL_FONT = `500 10px "JetBrains Mono", monospace`
const GRID_BASE = 40
const HALO_RINGS = 4
/** How long a cluster label takes to crossfade to a new name. */
const RENAME_FADE_MS = 700
/** How long a thought's key word stays underlined after embed, and how long its fade at the end takes. */
const KEY_WORD = { keepMs: 20 * 60 * 1000, fadeMs: 2 * 60 * 1000 }
const MAX_SPRITE_DENSITY = 12
const NOTE_FONT = `9px "JetBrains Mono", monospace`
/**
 * A collapsed long card fades its last line toward the end: full ink up to `from` of the line's width, then down to
 * `floor`, drawn as `strips` slices of the text bitmap. The fade lifts as the card opens.
 */
const LAST_LINE_FADE = { from: 0.45, floor: 0.08, strips: 14 }
/** The expand icon is faint until the card is hovered. */
const ICON_ALPHA = { rest: 0.3, hover: 0.8 }

/** Draws one frame. World things draw under the camera transform; labels and the grid draw in screen pixels so they stay crisp and sized for reading at any zoom. */
export function render(ctx, { width, height, dpr, camera, pointer, theme, thoughts, clusters, threads, time, focus, effects }) {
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
  effects?.draw(ctx, camera, theme, time, "under")

  const textAlpha = smoothstep(0.26, 0.5, s)
  ctx.font = FONT
  ctx.textBaseline = "middle"
  ctx.textAlign = "left"
  for (const t of thoughts) drawCard(ctx, t, s, dpr, theme, textAlpha, clusters, focus)

  for (const thread of threads) thread.draw(ctx, camera, time, theme, "marks")
  effects?.draw(ctx, camera, theme, time, "over")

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
  if (t.size !== 1) ctx.scale(t.size, t.size)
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

  const isLong = isTruncated(t)
  if (textAlpha < 1) {
    ctx.fillStyle = theme.ink
    for (const [i, line] of t.lines.entries()) {
      const reveal = lineReveal(t, i)
      if (reveal <= 0) break
      ctx.globalAlpha = alpha * (1 - textAlpha) * 0.32 * reveal
      ctx.fillRect(x + CARD.padX, lineCenterY(t, i) - 3, line.length * t.charWidth, 6)
    }
  }
  if (textAlpha > 0) {
    const inkAlpha = alpha * textAlpha * (theme.text + Math.max(t.hover, t.select) * (1 - theme.text))
    ctx.globalAlpha = inkAlpha
    const sprite = textSprite(t, s * dpr, theme)
    if (isLong) drawLongText(ctx, t, x, y, sprite, inkAlpha, theme)
    else if (sprite) ctx.drawImage(sprite.canvas, x, y, sprite.canvas.width / sprite.density, sprite.canvas.height / sprite.density)
    else {
      ctx.fillStyle = theme.ink
      for (const [i, line] of t.lines.entries()) ctx.fillText(line, x + CARD.padX, lineCenterY(t, i))
    }
    const key = t.keyWord
    const age = key ? Date.now() - key.at : Infinity
    const keyReveal = key ? lineReveal(t, key.span.line ?? 0) : 0
    if (key && age < KEY_WORD.keepMs && keyReveal > 0) {
      const grow = Math.min(1, age / 500)
      ctx.globalAlpha = alpha * keyReveal * Math.min(1, (KEY_WORD.keepMs - age) / KEY_WORD.fadeMs)
      ctx.fillStyle = theme.clusters[key.colorKey] ?? theme.accent
      ctx.fillRect(key.span.x - (key.span.w / 2) * grow, key.span.y + CARD.fontSize / 2 + 1.5, key.span.w * grow, 1.6)
    }
    if (isFocused && focus.amount > 0.01) {
      ctx.fillStyle = theme.cardFill
      for (const span of focus.fillers.get(t.id) ?? []) {
        const reveal = lineReveal(t, span.line ?? 0)
        if (reveal <= 0) continue
        ctx.globalAlpha = alpha * 0.72 * focus.amount * reveal
        ctx.fillRect(span.x - span.w / 2 - 1, span.y - span.h / 2, span.w + 2, span.h)
      }
    }
    if (isLong) drawExpandControls(ctx, t, s, dpr, theme, alpha * textAlpha)
  }
  ctx.restore()
}

/**
 * A long card's text, line by line from its bitmap: each line fades in as the growing card uncovers it, and while
 * collapsed the last shown line fades out toward its end. Nothing past the card's current height is drawn.
 */
function drawLongText(ctx, t, x, y, sprite, inkAlpha, theme) {
  const fade = 1 - smoothstep(0, 0.6, openness(t))
  ctx.fillStyle = theme.ink
  for (const [i, line] of t.lines.entries()) {
    const reveal = lineReveal(t, i)
    if (reveal <= 0) break
    const a = inkAlpha * reveal
    const isFading = i === CARD.maxLines - 1 && fade > 0.001
    if (!sprite) {
      ctx.globalAlpha = isFading ? a * (1 - fade * (1 - LAST_LINE_FADE.floor) * 0.5) : a
      ctx.fillText(line, x + CARD.padX, y + lineTop(i))
      continue
    }
    const d = sprite.density
    const top = Math.max(0, Math.floor((lineTop(i) - CARD.line / 2) * d))
    const height = Math.min(sprite.canvas.height, Math.ceil((lineTop(i) + CARD.line / 2) * d)) - top
    const slice = (left, right, sliceAlpha) => {
      if (right <= left) return
      ctx.globalAlpha = sliceAlpha
      ctx.drawImage(sprite.canvas, left, top, right - left, height, x + left / d, y + top / d, (right - left) / d, height / d)
    }
    if (!isFading) {
      slice(0, sprite.canvas.width, a)
      continue
    }
    const textWidth = line.length * t.charWidth
    const from = Math.round((CARD.padX + textWidth * LAST_LINE_FADE.from) * d)
    const end = Math.min(sprite.canvas.width, Math.ceil((CARD.padX + textWidth) * d) + 1)
    slice(0, from, a)
    for (let k = 0; k < LAST_LINE_FADE.strips; k++) {
      const left = Math.round(from + ((end - from) * k) / LAST_LINE_FADE.strips)
      const right = Math.round(from + ((end - from) * (k + 1)) / LAST_LINE_FADE.strips)
      const dim = (1 - LAST_LINE_FADE.floor) * smoothstep(0, 1, (k + 0.5) / LAST_LINE_FADE.strips)
      slice(left, right, a * (1 - fade * dim))
    }
  }
}

/** The "+N lines" note (collapsed only) and the expand icon in the footer, both riding the card's animating bottom edge. */
function drawExpandControls(ctx, t, s, dpr, theme, alpha) {
  const at = expandIconCenter(t)
  const open = openness(t)
  const hot = ICON_ALPHA.rest + t.hover * (ICON_ALPHA.hover - ICON_ALPHA.rest)
  const noteAlpha = alpha * (1 - smoothstep(0, 0.35, open)) * (0.55 + 0.25 * t.hover)
  if (noteAlpha > 0.01) {
    const right = at.x - EXPAND_ICON.size / 2 - 5
    const note = noteSprite(t, s * dpr, theme)
    ctx.globalAlpha = noteAlpha * theme.text
    if (note) {
      const w = note.canvas.width / note.density
      const h = note.canvas.height / note.density
      ctx.drawImage(note.canvas, right - w, at.y - h / 2, w, h)
    } else {
      ctx.font = NOTE_FONT
      ctx.textAlign = "right"
      ctx.fillStyle = theme.ink
      ctx.fillText(noteText(t), right, at.y)
      ctx.textAlign = "left"
      ctx.font = FONT
    }
  }
  drawExpandIcon(ctx, at.x, at.y, open, theme.ink, alpha * hot)
}

/**
 * Two diagonal arrows. Collapsed, their heads point out to the corners ("maximize"); expanded, they point in to the
 * middle ("minimize"). The shafts stay and the heads crossfade as the card opens, so the glyph turns over with the height.
 */
function drawExpandIcon(ctx, cx, cy, open, color, alpha) {
  if (alpha <= 0.01) return
  const r = EXPAND_ICON.size / 2
  const inner = 1.3
  const head = 2.4
  ctx.strokeStyle = color
  ctx.lineWidth = 1
  const corners = [
    [1, -1],
    [-1, 1],
  ]
  ctx.globalAlpha = alpha
  ctx.beginPath()
  for (const [dx, dy] of corners) {
    ctx.moveTo(cx + dx * inner, cy + dy * inner)
    ctx.lineTo(cx + dx * r, cy + dy * r)
  }
  ctx.stroke()
  for (const [heads, headAlpha] of [
    ["out", 1 - open],
    ["in", open],
  ]) {
    if (headAlpha <= 0.01) continue
    ctx.globalAlpha = alpha * headAlpha
    ctx.beginPath()
    for (const [dx, dy] of corners) {
      const tip = heads === "out" ? r : inner
      const back = heads === "out" ? -head : head
      const px = cx + dx * tip
      const py = cy + dy * tip
      ctx.moveTo(px + dx * back, py)
      ctx.lineTo(px, py)
      ctx.lineTo(px, py + dy * back)
    }
    ctx.stroke()
  }
}

function noteText(t) {
  const hidden = t.lines.length - CARD.maxLines
  return `+${hidden} ${hidden === 1 ? "line" : "lines"}`
}

/**
 * The card's text, drawn once into its own bitmap at about the current device density.
 * Canvas snaps glyphs to whole pixels while the border moves smoothly, so text drawn every frame
 * visibly steps inside its drifting card; a bitmap moves with the card as one piece.
 * Density snaps to quarter octaves, so zooming redraws a sprite only every ~19% of scale.
 * Past MAX_SPRITE_DENSITY, glyphs are big enough that drawing them directly looks fine.
 */
function textSprite(t, deviceScale, theme) {
  return cachedSprite(t, "sprite", deviceScale, theme, t.w, expandedHeight(t), (sctx) => {
    sctx.font = FONT
    sctx.textBaseline = "middle"
    sctx.fillStyle = theme.ink
    for (const [i, line] of t.lines.entries()) sctx.fillText(line, CARD.padX, lineTop(i))
  })
}

/** The "+N lines" note, bitmapped for the same reason as the card text. */
function noteSprite(t, deviceScale, theme) {
  const text = noteText(t)
  const w = Math.ceil(text.length * t.charWidth * (9 / CARD.fontSize)) + 2
  return cachedSprite(t, "noteSprite", deviceScale, theme, w, 12, (sctx) => {
    sctx.font = NOTE_FONT
    sctx.textBaseline = "middle"
    sctx.textAlign = "right"
    sctx.fillStyle = theme.ink
    sctx.fillText(text, w, 6)
  })
}

/** A bitmap of `w` × `h` world units kept on the thought under `slot`, redrawn only when the theme or density changes. */
function cachedSprite(t, slot, deviceScale, theme, w, h, paint) {
  const density = 2 ** (Math.round(Math.log2(deviceScale) * 4) / 4)
  if (density > MAX_SPRITE_DENSITY) return
  const key = `${theme.name}|${density}`
  const cached = t[slot]
  if (cached?.key === key) return cached
  const canvas = cached?.canvas ?? document.createElement("canvas")
  canvas.width = Math.ceil(w * density)
  canvas.height = Math.ceil(h * density)
  const sctx = canvas.getContext("2d")
  sctx.setTransform(density, 0, 0, density, 0, 0)
  paint(sctx)
  t[slot] = { key, canvas, density }
  return t[slot]
}

function drawLabels(ctx, clusters, camera, theme, focus) {
  ctx.font = LABEL_FONT
  if ("letterSpacing" in ctx) ctx.letterSpacing = "1.2px"
  ctx.textAlign = "center"
  ctx.textBaseline = "alphabetic"
  for (const cluster of clusters) {
    const alpha = cluster.labelAlpha * (focus && cluster.id !== focus.clusterId ? 1 - 0.85 * focus.amount : 1)
    if (alpha <= 0.01) continue
    const sx = camera.toScreenX(cluster.labelX)
    const sy = camera.toScreenY(cluster.labelY) - (1 - alpha) * 6
    const hot = cluster.hover
    const color = theme.clusters[cluster.color]
    const textAlpha = alpha * (theme.label + hot * (1 - theme.label))
    const swap = cluster.previousName ? Math.min(1, (performance.now() - cluster.renamedAt) / RENAME_FADE_MS) : 1
    ctx.fillStyle = theme.clusterInk ? color : theme.ink
    if (swap < 1) {
      ctx.globalAlpha = textAlpha * (1 - swap)
      ctx.fillText(cluster.previousName.toUpperCase(), sx + 7, sy + 4 - swap * 5)
    }
    const text = cluster.name.toUpperCase()
    ctx.globalAlpha = textAlpha * swap
    ctx.fillText(text, sx + 7, sy + 4 + (1 - swap) * 5)
    const width = ctx.measureText(text).width
    const oldWidth = swap < 1 ? ctx.measureText(cluster.previousName.toUpperCase()).width : width
    ctx.globalAlpha = alpha
    ctx.fillStyle = color
    ctx.fillRect(sx + 7 - (oldWidth + (width - oldWidth) * swap) / 2 - 12, sy - 3, 6, 6)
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
