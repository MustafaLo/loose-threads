import { hexToRgb } from "./color.js"
import { CARD, EXPAND_ICON, expandIconCenter, expandedHeight, isTruncated, lineCenterY, lineReveal, lineTop, openness, visibleLineCount, wordSpans } from "./thoughts.js"
import { smoothstep } from "./motion.js"

const FONT = `${CARD.fontSize}px "JetBrains Mono", monospace`
const LABEL_FONT = `500 10px "JetBrains Mono", monospace`
const SMALL_FONT = `9px "JetBrains Mono", monospace`
const GRID_BASE = 40
const HALO_RINGS = 4
/**
 * A thread's look: the checker's grade sets its kind (clearly related is heavier than loosely related), and its
 * strength, the share of the board's pairs it is closer than, adds weight within that kind. Widths are screen pixels.
 */
const THREAD = { width: { 1: [0.6, 0.8], 2: [1.1, 1.5] }, alpha: { 1: 0.32, 2: 0.5 }, focusAlpha: { 1: 0.7, 2: 0.95 }, tentative: 0.3 }
const MAX_SPRITE_DENSITY = 12
/** Text bitmaps are redrawn at the exact zoom once it has held still this long (see cachedSprite). */
const ZOOM_SETTLE_MS = 140
const zoom = { scale: 1, changedAt: 0, isSettled: true }
/** The frame's width in CSS px, for picking a card's fill from the background gradient. */
const view = { width: 1 }
const backgrounds = new Map()
const cardFills = new Map()
const CARD_FILL_STEPS = 48
const NOTE_FONT = `9px "JetBrains Mono", monospace`
/**
 * A collapsed long card fades its last line toward the end: full ink up to `from` of the line's width, then down to
 * `floor`, drawn as `strips` slices of the text bitmap. The fade lifts as the card opens.
 */
const LAST_LINE_FADE = { from: 0.45, floor: 0.08, strips: 14 }
/** The expand icon is faint until the card is hovered. */
const ICON_ALPHA = { rest: 0.3, hover: 0.8 }

/**
 * Draws one frame. World things draw under the camera transform; labels and the grid draw in screen pixels so they
 * stay crisp and sized for reading at any zoom.
 * `links` are { a, b, grade, strength, tentative, alpha }; `checking` is { from, to: [thoughts], at } for notes whose
 * links are being checked; `focus` is { id, ids, amount } for the note in focus and its linked notes.
 */
export function render(ctx, { width, height, dpr, camera, pointer, theme, thoughts, links, checking, focus, outline, effects, groups, search, time }) {
  const now = performance.now()
  if (Math.abs(camera.scale / zoom.scale - 1) > 1e-3) Object.assign(zoom, { scale: camera.scale, changedAt: now })
  zoom.isSettled = now - zoom.changedAt > ZOOM_SETTLE_MS
  const s = camera.scale
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.globalAlpha = 1
  ctx.fillStyle = backgroundFor(ctx, theme, width)
  ctx.fillRect(0, 0, width, height)
  view.width = width
  if (theme.grid) drawGrid(ctx, width, height, camera, pointer, theme)

  ctx.setTransform(dpr * s, 0, 0, dpr * s, dpr * camera.x, dpr * camera.y)
  ctx.lineJoin = "round"
  ctx.lineCap = "round"
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = "high"

  if (outline) outline.shape.draw(ctx, camera, pointer, time, outline.progress, outline.alpha * theme.outline, theme.ink)
  drawChecking(ctx, checking, s, theme, time)
  drawThreads(ctx, links, s, theme, focus, search)
  effects?.draw(ctx, camera, theme, time, "under")

  const textAlpha = smoothstep(0.26, 0.5, s)
  ctx.font = FONT
  ctx.textBaseline = "middle"
  ctx.textAlign = "left"
  for (const t of thoughts) drawCard(ctx, t, s, dpr, theme, textAlpha, focus, search)

  effects?.draw(ctx, camera, theme, time, "over")

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  drawLinkLabels(ctx, links, checking, camera, theme, focus)
  drawGroups(ctx, groups, camera, theme, time, 1 - (search?.amount ?? 0))
}

/** Cards that don't match a search fade to this much less than full. */
const SEARCH_DIM = 0.85

/** A soft mark behind each word of the card that starts with a search term, so word matches show why they matched. */
function drawWordMarks(ctx, t, terms, theme, alpha) {
  ctx.fillStyle = theme.accent
  ctx.globalAlpha = alpha * 0.28
  for (const span of wordSpans(t)) {
    if (span.line >= visibleLineCount(t) || !terms.some((term) => span.word.startsWith(term))) continue
    ctx.beginPath()
    ctx.roundRect(span.x - span.w / 2 - 2, span.y - span.h / 2, span.w + 4, span.h, 2)
    ctx.fill()
  }
}

/** A gentle bow, so two threads between nearby notes don't sit on top of each other. */
function bowed(ctx, a, b) {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const length = Math.hypot(dx, dy) || 1
  const bow = Math.min(50, length * 0.08)
  ctx.beginPath()
  ctx.moveTo(a.x, a.y)
  ctx.quadraticCurveTo((a.x + b.x) / 2 - (dy / length) * bow, (a.y + b.y) / 2 + (dx / length) * bow, b.x, b.y)
}

/** While searching, links fade out entirely: search shows only which thoughts match. */
function drawThreads(ctx, links, s, theme, focus, search) {
  const searchFade = 1 - (search?.amount ?? 0)
  if (searchFade <= 0.01) return
  ctx.strokeStyle = theme.ink
  for (const l of links) {
    if (l.alpha <= 0.003) continue
    const inFocus = focus && (l.a.id === focus.id || l.b.id === focus.id)
    const rest = l.tentative ? THREAD.tentative : THREAD.alpha[l.grade]
    const shown = inFocus ? THREAD.focusAlpha[l.grade] : rest * (1 - 0.8 * (focus?.amount ?? 0))
    ctx.globalAlpha = l.alpha * shown * Math.min(l.a.appear, l.b.appear) * searchFade
    const [thin, heavy] = THREAD.width[l.grade]
    ctx.lineWidth = (thin + (heavy - thin) * l.strength ** 2) / s
    ctx.setLineDash(l.tentative ? [3 / s, 5 / s] : [])
    bowed(ctx, l.a, l.b)
    ctx.stroke()
  }
  ctx.setLineDash([])
}

/** While a note's links are being checked, faint dotted lines run to each candidate, drifting along. */
function drawChecking(ctx, checking, s, theme, time) {
  if (!checking?.length) return
  ctx.strokeStyle = theme.ink
  ctx.lineWidth = 0.7 / s
  ctx.setLineDash([2 / s, 6 / s])
  ctx.lineDashOffset = -time * 24 / s
  for (const c of checking) {
    c.to.forEach((other, i) => {
      const shown = Math.min(1, Math.max(0, (time - c.at - i * 0.03) / 0.3))
      if (shown <= 0) return
      ctx.globalAlpha = 0.22 * shown * c.from.appear
      bowed(ctx, c.from, other)
      ctx.stroke()
    })
  }
  ctx.setLineDash([])
  ctx.lineDashOffset = 0
}

/**
 * Screen-space words around the focused note: each of its threads gets a small pill with the strength and the kind
 * ("clearly related"); a checked note with nothing linked says so; a note being checked says that.
 */
function drawLinkLabels(ctx, links, checking, camera, theme, focus) {
  ctx.textBaseline = "middle"
  for (const c of checking ?? []) {
    ctx.font = SMALL_FONT
    ctx.textAlign = "left"
    ctx.fillStyle = theme.ink
    ctx.globalAlpha = 0.5 * c.from.appear
    ctx.fillText(`checking ${c.to.length} closest notes…`, camera.toScreenX(c.from.x - c.from.w / 2), camera.toScreenY(c.from.y + c.from.h / 2) + 12)
  }
  if (!focus || focus.amount < 0.02) return
  const own = links.filter((l) => l.a.id === focus.id || l.b.id === focus.id)
  for (const l of own) {
    const ax = camera.toScreenX(l.a.x)
    const ay = camera.toScreenY(l.a.y)
    const bx = camera.toScreenX(l.b.x)
    const by = camera.toScreenY(l.b.y)
    const length = Math.hypot(bx - ax, by - ay) || 1
    const bow = Math.min(50, (length / camera.scale) * 0.08) * camera.scale * 0.5
    const mx = (ax + bx) / 2 - ((by - ay) / length) * bow
    const my = (ay + by) / 2 + ((bx - ax) / length) * bow
    const kind = l.tentative ? "not checked" : l.grade === 2 ? "clearly related" : "loosely related"
    ctx.font = SMALL_FONT
    const w = ctx.measureText(kind).width + 18
    const a = focus.amount * l.alpha
    ctx.globalAlpha = a
    ctx.fillStyle = theme.bg
    ctx.beginPath()
    ctx.roundRect(mx - w / 2, my - 9, w, 18, 9)
    ctx.fill()
    ctx.strokeStyle = theme.ink
    ctx.lineWidth = 0.8
    ctx.globalAlpha = a * 0.3
    ctx.stroke()
    ctx.textAlign = "left"
    ctx.fillStyle = theme.ink
    ctx.font = SMALL_FONT
    ctx.globalAlpha = a * (l.grade === 2 && !l.tentative ? 0.85 : 0.6)
    ctx.fillText(kind, mx - w / 2 + 9, my + 0.5)
  }
  const f = focus.thought
  if (!own.length && f && focus.isChecked) {
    ctx.font = SMALL_FONT
    ctx.textAlign = "center"
    ctx.fillStyle = theme.ink
    ctx.globalAlpha = focus.amount * 0.5
    ctx.fillText("nothing closely related yet", camera.toScreenX(f.x), camera.toScreenY(f.y + f.h / 2) + 14)
  }
  ctx.textAlign = "left"
}

/** While a note is in focus, cards that aren't it or linked to it dim. */
function drawCard(ctx, t, s, dpr, theme, textAlpha, focus, search) {
  const isFocused = focus?.ids.has(t.id)
  const isMatch = search?.ids.has(t.id)
  const alpha = t.appear * (focus && !isFocused ? 1 - 0.8 * focus.amount : 1) * (search && !isMatch ? 1 - SEARCH_DIM * search.amount : 1)
  const lift = isMatch ? search.amount : 0
  if (alpha <= 0.01) return
  ctx.save()
  ctx.translate(t.x, t.y)
  if (t.size !== 1) ctx.scale(t.size, t.size)
  // Cards sit at fractional pixels so their slow drift glides; snapping them to whole pixels made it tick.
  const m = ctx.getTransform()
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
  ctx.fillStyle = cardFillAt(theme, m.e / dpr / view.width)
  ctx.beginPath()
  ctx.roundRect(x, y, t.w, t.h, CARD.radius)
  ctx.fill()

  const border = theme.border + Math.max(t.hover * 0.5, t.select, lift * 0.7) * (0.85 - theme.border)
  ctx.globalAlpha = alpha * border
  ctx.strokeStyle = theme.ink
  ctx.lineWidth = 1 / s
  ctx.stroke()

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
  if (lift > 0.01 && search.terms.length) drawWordMarks(ctx, t, search.terms, theme, alpha * lift)
  if (textAlpha > 0) {
    const inkAlpha = alpha * textAlpha * (theme.text + Math.max(t.hover, t.select, lift) * (1 - theme.text))
    ctx.globalAlpha = inkAlpha
    const sprite = textSprite(t, s * dpr * t.size, theme)
    if (isLong) drawLongText(ctx, t, x, y, sprite, inkAlpha, theme)
    else if (sprite) drawSprite(ctx, sprite, x, y)
    else {
      ctx.fillStyle = theme.ink
      for (const [i, line] of t.lines.entries()) ctx.fillText(line, x + CARD.padX, lineCenterY(t, i))
    }
    drawDate(ctx, t, x, y, s, dpr, theme, alpha * textAlpha)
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
    const note = noteSprite(t, s * dpr * t.size, theme)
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

/** The day a note was written, like "Oct 10" ("Oct 10, 2025" in an earlier year), in the footer's left corner. */
function drawDate(ctx, t, x, y, s, dpr, theme, alpha) {
  if (!t.createdAt || alpha <= 0.01) return
  const sprite = dateSprite(t, s * dpr * t.size, theme)
  const left = x + CARD.padX
  const middle = y + t.h - EXPAND_ICON.lift
  ctx.globalAlpha = alpha * 0.45 * theme.text
  if (sprite) drawSprite(ctx, sprite, left, middle - 6)
  else {
    ctx.font = NOTE_FONT
    ctx.fillStyle = theme.ink
    ctx.fillText(dateText(t), left, middle)
    ctx.font = FONT
  }
}

function dateText(t) {
  const date = new Date(t.createdAt)
  const sameYear = date.getFullYear() === new Date().getFullYear()
  return date.toLocaleDateString("en-US", sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" })
}

function dateSprite(t, deviceScale, theme) {
  const text = dateText(t)
  const w = Math.ceil(text.length * t.charWidth * (9 / CARD.fontSize)) + 2
  return cachedSprite(t, "dateSprite", deviceScale, theme, w, 12, (sctx) => {
    sctx.font = NOTE_FONT
    sctx.textBaseline = "middle"
    sctx.fillStyle = theme.ink
    sctx.fillText(text, 0, 6)
  })
}

function noteText(t) {
  const hidden = t.lines.length - CARD.maxLines
  return `+${hidden} ${hidden === 1 ? "line" : "lines"}`
}

/**
 * The card's text, drawn once into its own bitmap at about the current device density.
 * Canvas snaps glyphs to whole pixels while the border moves smoothly, so text drawn every frame
 * visibly steps inside its drifting card; a bitmap moves with the card as one piece.
 * While zooming, density snaps to quarter octaves, so a sprite is redrawn only every ~19% of scale; once the zoom
 * holds still, it's redrawn at the exact density, because a bitmap drawn even a few percent off its size looks soft.
 * Past MAX_SPRITE_DENSITY, glyphs are big enough that drawing them directly looks fine.
 */
function textSprite(t, deviceScale, theme) {
  return cachedSprite(t, "sprite", deviceScale, theme, t.w, expandedHeight(t), (sctx, density) => {
    sctx.font = FONT
    sctx.textBaseline = "middle"
    sctx.fillStyle = theme.ink
    // Each line's baseline lands on a whole pixel of the bitmap, so horizontal strokes stay one pixel thick.
    for (const [i, line] of t.lines.entries()) sctx.fillText(line, Math.round(CARD.padX * density) / density, Math.round(lineTop(i) * density) / density)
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

/**
 * Draws a sprite with its top-left at (x, y). When the sprite was made for the current scale it's copied at its own
 * size: even a 0.1% resize goes through the browser's smoothing filter, which WebKit makes visibly soft. Otherwise
 * (mid-zoom) it's scaled.
 */
function drawSprite(ctx, sprite, x, y) {
  const m = ctx.getTransform()
  if (m.b === 0 && m.c === 0 && Math.abs(m.a / sprite.density - 1) < 1e-4) {
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.drawImage(sprite.canvas, m.a * x + m.e, m.d * y + m.f)
    ctx.restore()
  } else ctx.drawImage(sprite.canvas, x, y, sprite.canvas.width / sprite.density, sprite.canvas.height / sprite.density)
}

/** A bitmap of `w` × `h` world units kept on the thought under `slot`, redrawn only when the theme or density changes. */
function cachedSprite(t, slot, deviceScale, theme, w, h, paint) {
  const snapped = 2 ** (Math.round(Math.log2(deviceScale) * 4) / 4)
  if (snapped > MAX_SPRITE_DENSITY) return
  const density = zoom.isSettled ? deviceScale : snapped
  const cached = t[slot]
  const isSameTheme = cached?.key.startsWith(`${theme.name}|`)
  const isExact = cached && Math.abs(cached.density / density - 1) < 1e-4
  if (cached && isSameTheme && (isExact || (!zoom.isSettled && Math.abs(Math.log2(cached.density / snapped)) <= 0.25))) return cached
  const key = `${theme.name}|${density}`
  const canvas = cached?.canvas ?? document.createElement("canvas")
  canvas.width = Math.ceil(w * density)
  canvas.height = Math.ceil(h * density)
  const sctx = canvas.getContext("2d")
  sctx.setTransform(density, 0, 0, density, 0, 0)
  paint(sctx, density)
  t[slot] = { key, canvas, density }
  return t[slot]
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

/** The theme's left-to-right background gradient, made once per theme and window width. */
function backgroundFor(ctx, theme, width) {
  const key = `${theme.gradient.join()}|${width}`
  let fill = backgrounds.get(key)
  if (!fill) {
    fill = ctx.createLinearGradient(0, 0, width, 0)
    fill.addColorStop(0, theme.gradient[0])
    fill.addColorStop(1, theme.gradient[1])
    backgrounds.clear()
    backgrounds.set(key, fill)
  }
  return fill
}

/**
 * A card's fill: the background's color where the card sits (`at`, 0 left edge to 1 right edge), mixed toward white,
 * so cards look like frosted glass over the gradient while staying opaque (threads pass under them). Kept in steps.
 */
function cardFillAt(theme, at) {
  const step = Math.round(Math.max(0, Math.min(1, at)) * CARD_FILL_STEPS)
  const key = `${theme.gradient.join()}|${theme.cardMix}|${step}`
  let fill = cardFills.get(key)
  if (!fill) {
    if (cardFills.size > 400) cardFills.clear()
    const [a, b] = theme.gradient.map(hexToRgb)
    const t = step / CARD_FILL_STEPS
    const channel = (i) => Math.round(a[i] + (b[i] - a[i]) * t + (255 - (a[i] + (b[i] - a[i]) * t)) * theme.cardMix)
    fill = `rgb(${channel(0)} ${channel(1)} ${channel(2)})`
    cardFills.set(key, fill)
  }
  return fill
}

const GROUP_NAME_FONT = `italic 12px "JetBrains Mono", monospace`
/** The four condition dots under a group's name (or where it will go): spacing and radius in screen px. */
export const GROUP_DOTS = { gap: 11, radius: 2.6, below: 15 }

/**
 * Group names float above their group, faint; the four condition dots show under them on hover or focus, lighting in
 * order with a small pulse. `groups` (from main.js) hold screen positions; each name's box is written back on the group
 * (`hitBox`) so a click can rename it.
 */
/** `fade` (0..1) dims names and dots together, as search does. */
function drawGroups(ctx, groups, camera, theme, time, fade = 1) {
  if (fade <= 0.01) return
  for (const g of groups ?? []) {
    const x = camera.toScreenX(g.x)
    const y = camera.toScreenY(g.y)
    g.hitBox = undefined
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    if (g.name && g.nameAlpha > 0.01) {
      ctx.font = GROUP_NAME_FONT
      ctx.fillStyle = theme.ink
      ctx.globalAlpha = 0.62 * g.nameAlpha * fade
      ctx.fillText(g.name, x, y)
      const w = ctx.measureText(g.name).width
      g.hitBox = { x: x - w / 2 - 6, y: y - 10, w: w + 12, h: 20 }
    }
    if (g.dotsAlpha <= 0.01) continue
    const dotsY = g.name ? y + GROUP_DOTS.below : y
    const left = x - (GROUP_DOTS.gap * (g.conditions.length - 1)) / 2
    for (const [i, isLit] of g.conditions.entries()) {
      const cx = left + i * GROUP_DOTS.gap
      const pulse = g.litAt?.[i] !== undefined ? Math.exp(-(time - g.litAt[i]) * 5) : 0
      ctx.beginPath()
      ctx.arc(cx, dotsY, GROUP_DOTS.radius * (1 + 0.7 * pulse), 0, Math.PI * 2)
      ctx.globalAlpha = g.dotsAlpha * (isLit ? 0.85 : 0.4) * fade
      if (isLit) (ctx.fillStyle = theme.ink), ctx.fill()
      else (ctx.strokeStyle = theme.ink), (ctx.lineWidth = 1), ctx.stroke()
      if (pulse > 0.02) {
        ctx.beginPath()
        ctx.arc(cx, dotsY, GROUP_DOTS.radius * (1 + 3 * (1 - pulse)), 0, Math.PI * 2)
        ctx.globalAlpha = g.dotsAlpha * 0.35 * pulse * fade
        ctx.strokeStyle = theme.accent
        ctx.stroke()
      }
    }
    if (g.hoverDot !== undefined) {
      ctx.font = SMALL_FONT
      ctx.fillStyle = theme.ink
      ctx.globalAlpha = g.dotsAlpha * 0.75 * fade
      ctx.fillText(g.hint, x, dotsY + 13)
    }
  }
}
