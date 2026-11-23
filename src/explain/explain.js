import * as sound from "../sound/sounds.js"
import { approach, clamp, easeInOutCubic, easeOutCubic } from "../motion.js"
import { dotProduct, lineReveal, wordSpans } from "../thoughts.js"
import { FILLER } from "./word-space.js"

const DIMS = 384

/**
 * Calibrated on a 41-thought test board with reference centering (see meaning/center.js): across 23,362 word pairs
 * the median is −0.01, the 95th percentile 0.19 and the 99th 0.33. Real links land at 0.3–0.7
 * (runs × running 0.67, ran × marathon 0.57, lisbon × europe 0.41, ball × ping 0.37), while unrelated pairs top out
 * around 0.22 (plants × deploy). A link needs 0.25; only links of 0.33 and up chain into a shared theme.
 */
const THRESHOLD = 0.25
const THEME_MIN = 0.33
/** The score that fills a cell with full color. */
const HEAT_FULL = 0.5
const MAX_STRIPS = 12
/** Words per thought on the grid: the ones closest to the thought's own average word, so long thoughts keep their core. */
const MAX_WORDS = 7
const FULL_CELL = 32
const GROUP_GAP = 8

/**
 * Explains why selected thoughts connect, as an animation on the board itself:
 * the camera frames the cards, filler words gray out, a word-by-word grid of every pair computes beside them,
 * the strongest pairs pick their links, and each thought's strongest linking word is underlined on its card.
 * The grid then stays open, with hover readouts, until it is clicked out.
 * Word vectors come from `wordVectorOf`: the model's, centered on the board (see word-space.js), or rigged ones for testing.
 */
export function createExplainer({ camera, view, onKeyWords, onClose }) {
  let run

  return {
    get isActive() {
      return Boolean(run)
    },
    /** True once the result is in and the grid is waiting to be clicked out. */
    get isHolding() {
      return Boolean(run && !run.closingAt && run.t >= run.board.timeline.hold)
    },
    contains,
    /** What the board needs while explaining: which cards stay lit, how far the rest has dimmed, which words gray out. */
    get focus() {
      if (!run) return
      return { ids: run.ids, amount: run.focus, fillers: run.fillers, clusterId: run.clusterId }
    },
    /** The view from before the explanation framed the cards, for saving the board as the user left it. */
    get restingCamera() {
      if (!run) return
      const { x, y, scale } = run.saved
      return { x: view.width / 2 - x * scale, y: view.height / 2 - y * scale, scale }
    },
    start,
    skip,
    update,
    draw,
  }

  function start({ thoughts, color, colorKey, clusterId, wordVectorOf }) {
    const board = boardFor([...thoughts].sort((a, b) => a.calmY - b.calmY), wordVectorOf)
    if (board.thoughts.length < 2) return false
    const s = camera.scale
    run = {
      board,
      color,
      colorKey,
      clusterId,
      t: 0,
      focus: 0,
      ids: new Set(thoughts.map((t) => t.id)),
      fillers: new Map(board.thoughts.map((bt) => [bt.thought.id, bt.fillers])),
      saved: { x: (view.width / 2 - camera.x) / s, y: (view.height / 2 - camera.y) / s, scale: s },
      hasLanded: false,
      closingAt: 0,
      frame: undefined,
    }
    frameCards()
    return true
  }

  /** While playing, jumps to the finished grid; once finished, closes it. */
  function skip() {
    if (!run) return
    if (run.t < run.board.timeline.hold) run.t = run.board.timeline.hold
    else close()
  }

  function close() {
    if (!run || run.closingAt) return
    run.closingAt = run.t
    camera.centerOn(run.saved.x, run.saved.y, view.width, view.height, run.saved.scale)
  }

  /** Whether a screen point is inside the grid's frame, where clicks should not close it. */
  function contains(x, y) {
    const f = run?.frame
    return Boolean(f && x >= f.x && x <= f.x + f.w && y >= f.y && y <= f.y + f.h)
  }

  /** Shimmering ticks while the grid computes, then a plucked note per link as it is picked, stepping up the scale. */
  function playSounds(before, after) {
    const { timeline, picks } = run.board
    const x = view.width * 0.75
    if (after >= timeline.strips && after < timeline.pick) sound.embedTick(x)
    for (const [i, pick] of picks.entries()) if (before < pick.at && after >= pick.at) sound.linkPick(x, i)
  }

  function update(dt) {
    if (!run) return
    const before = run.t
    run.t += dt
    if (!run.closingAt && dt < 0.25) playSounds(before, run.t)
    const target = run.closingAt ? 0 : 1
    run.focus += (target - run.focus) * approach(target ? 5 : 4, dt)
    if (!run.hasLanded && run.t >= run.board.timeline.hold) {
      run.hasLanded = true
      onKeyWords(keyWordsOf(run.board).map((k) => ({ ...k, colorKey: run.colorKey })))
    }
    if (run.closingAt && run.t - run.closingAt > 0.9) {
      run = undefined
      onClose?.()
    }
  }

  /** Puts the selected cards in the left part of the window, leaving the right part for the grid. */
  function frameCards() {
    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity
    for (const { thought: t } of run.board.thoughts) {
      minX = Math.min(minX, t.calmX - t.w / 2)
      maxX = Math.max(maxX, t.calmX + t.w / 2)
      minY = Math.min(minY, t.calmY - t.h / 2)
      maxY = Math.max(maxY, t.calmY + t.h / 2)
    }
    const region = { x0: 60, x1: regionX0() - 60, y0: 90, y1: view.height - 70 }
    const scale = clamp(Math.min((region.x1 - region.x0) / (maxX - minX + 80), (region.y1 - region.y0) / (maxY - minY + 80)), 0.35, 1.15)
    const centerX = (minX + maxX) / 2 + (view.width / 2 - (region.x0 + region.x1) / 2) / scale
    const centerY = (minY + maxY) / 2 + (view.height / 2 - (region.y0 + region.y1) / 2) / scale
    camera.centerOn(centerX, centerY, view.width, view.height, scale)
  }

  function regionX0() {
    return Math.max(view.width * 0.46, view.width - 720)
  }

  function draw(ctx, theme, pointer) {
    if (!run) return
    const layout = layoutFor(run.board)
    const { t } = run
    const { timeline } = run.board
    const show = ease(clamp01((t - timeline.gridIn) / 0.5)) * (run.closingAt ? 1 - clamp01((t - run.closingAt) / 0.5) : 1)
    ctx.save()
    ctx.textBaseline = "middle"
    drawConnectors(ctx, layout, theme)
    if (show > 0) {
      ctx.globalAlpha = 1
      drawFrame(ctx, layout, theme, show)
      drawAxes(ctx, layout, theme, show)
      for (const cell of run.board.cells) drawCell(ctx, layout, theme, cell, show)
      drawThemeLine(ctx, layout, show)
      drawStrips(ctx, layout, theme)
    }
    drawCounter(ctx, theme)
    drawPickedWords(ctx, theme)
    if (show > 0.5) drawHover(ctx, layout, theme, pointer, show)
    ctx.restore()
  }

  /** The frame hugs the grid, growing down to hold the strips while they run, so it never shows empty space. */
  function drawFrame(ctx, layout, theme, show) {
    const { gridX, gridY, gridW, gridH, x0 } = layout
    const { timeline } = run.board
    const withStrips = easeInOutCubic(clamp01((run.t - timeline.strips + 0.3) / 0.5) * (1 - clamp01((run.t - timeline.stripsEnd) / 0.6)))
    const gridBottom = gridY + gridH + 20
    const stripsBottom = layout.stripsTop + layout.stripCount * layout.stripH
    const bottom = gridBottom + (stripsBottom - gridBottom) * withStrips
    run.frame = { x: x0 - 16, y: layout.y0 - 16, w: layout.x1 - x0 + 32, h: bottom - layout.y0 + 16 }
    ctx.globalAlpha = show * 0.95
    ctx.fillStyle = theme.bg
    ctx.beginPath()
    ctx.roundRect(run.frame.x, run.frame.y, run.frame.w, run.frame.h, 10)
    ctx.fill()
    ctx.globalAlpha = show * 0.35
    ctx.strokeStyle = run.color
    ctx.lineWidth = 1
    ctx.stroke()
    ctx.globalAlpha = show * 0.5
    ctx.fillStyle = theme.ink
    ctx.font = '500 10px "JetBrains Mono", monospace'
    ctx.textAlign = "left"
    letterSpacing(ctx, "1.2px")
    const { board } = run
    ctx.fillText(`WORD × WORD · ${board.thoughts.length} THOUGHTS · ${board.cells.length} PAIRS OF WORDS`, x0, layout.y0)
    letterSpacing(ctx, "0px")
    ctx.globalAlpha = show * 0.12
    ctx.strokeStyle = theme.ink
    ctx.strokeRect(gridX - 0.5, gridY - 0.5, gridW + 1, gridH + 1)
  }

  function drawAxes(ctx, layout, theme, show) {
    const { board } = run
    const { cell, gridX, gridY, rowStart, colStart, isFull } = layout
    const fontSize = isFull ? 11 : clamp(cell - 3, 8, 10)
    ctx.font = `${fontSize}px "JetBrains Mono", monospace`
    for (const bt of board.thoughts.slice(1)) {
      for (const [c, w] of bt.words.entries()) {
        ctx.save()
        ctx.translate(colStart[bt.index] + c * cell + cell / 2 + fontSize / 3, gridY - 8)
        ctx.rotate(isFull ? -Math.PI / 3 : -Math.PI / 2)
        ctx.globalAlpha = show * axisAlpha(bt.index, w.word)
        ctx.fillStyle = axisColor(bt.index, w.word, theme)
        ctx.textAlign = "left"
        ctx.fillText(w.word, 0, 0)
        ctx.restore()
      }
      ctx.globalAlpha = show * 0.3
      ctx.fillStyle = run.color
      ctx.fillRect(colStart[bt.index], layout.y0 + 16, bt.words.length * cell - 2, 1.5)
    }
    ctx.textAlign = "right"
    for (const bt of board.thoughts.slice(0, -1)) {
      for (const [r, w] of bt.words.entries()) {
        ctx.globalAlpha = show * axisAlpha(bt.index, w.word)
        ctx.fillStyle = axisColor(bt.index, w.word, theme)
        ctx.fillText(w.word, gridX - 10, rowStart[bt.index] + r * cell + cell / 2)
      }
      ctx.globalAlpha = show * 0.3
      ctx.fillStyle = run.color
      ctx.fillRect(layout.x0, rowStart[bt.index], 1.5, bt.words.length * cell - 2)
    }
  }

  function drawCell(ctx, layout, theme, cell, show) {
    const { board, t } = run
    const { timeline, picks } = board
    const rect = cellRect(layout, cell)
    const appear = ease(clamp01((t - timeline.gridIn - (cell.block.i + cell.block.j) * 0.05 - (cell.r + cell.c) * 0.012) / 0.4))
    if (appear <= 0) return
    const progress = progressOf(cell)
    const done = progress >= DIMS
    const computing = progress > 0 && !done
    const pick = picks.find((p) => p.cell === cell)
    const isPicked = pick && t >= pick.at
    const isTaken = !isPicked && picks.some((p) => p.block === cell.block && t >= p.at && (p.cell.r === cell.r || p.cell.c === cell.c))
    let alpha = show * appear
    if (isTaken) alpha *= 0.3
    if (t >= timeline.themes && !pick) alpha *= 0.45

    ctx.beginPath()
    ctx.roundRect(rect.x, rect.y, rect.w, rect.h, layout.isFull ? 4 : 2)
    ctx.globalAlpha = alpha * 0.07
    ctx.fillStyle = theme.ink
    ctx.fill()
    let heat = 0
    if (done) heat = Math.max(0, cell.value) / HEAT_FULL
    else if (computing && !layout.isFull) heat = Math.max(0, cell.prefix[Math.floor(progress)]) / HEAT_FULL + flicker(cell) * 0.25
    if (heat > 0) {
      ctx.globalAlpha = alpha * Math.min(1, heat) * 0.75
      ctx.fillStyle = run.color
      ctx.fill()
    }
    if (layout.isFull) {
      ctx.globalAlpha = alpha * (computing ? 0.85 : 0.14)
      ctx.strokeStyle = computing ? run.color : theme.ink
      ctx.lineWidth = 1
      ctx.stroke()
      if (progress > 0) {
        ctx.textAlign = "center"
        ctx.font = `${done ? 500 : 400} ${rect.w >= 40 ? 11 : 10}px "JetBrains Mono", monospace`
        ctx.globalAlpha = alpha * (computing ? 0.75 : 1)
        ctx.fillStyle = theme.ink
        ctx.fillText(fmt(cell.prefix[Math.floor(progress)], 2), rect.x + rect.w / 2, rect.y + rect.h / 2)
      }
    }
    if (isPicked) {
      const p = clamp01((t - pick.at) / 0.8)
      ctx.globalAlpha = show * (1 - p * 0.3)
      ctx.strokeStyle = t < timeline.themes || isInTheme(pick) ? run.color : theme.ink
      ctx.lineWidth = layout.isFull ? 2 : 1.5
      const grow = (1 - ease(p)) * 8 + (layout.isFull ? 2 : 1)
      ctx.beginPath()
      ctx.roundRect(rect.x - grow, rect.y - grow, rect.w + grow * 2, rect.h + grow * 2, 4)
      ctx.stroke()
    }
  }

  /**
   * As in the demo: once picking is done, a dotted line joins the cells that chain into each shared theme,
   * those cells keep the cluster color, and other links turn plain. It stays while the grid is open.
   */
  function drawThemeLine(ctx, layout, show) {
    const { board, t } = run
    const p = ease(clamp01((t - board.timeline.themes) / 0.9))
    if (p <= 0) return
    ctx.strokeStyle = run.color
    ctx.lineWidth = 1
    ctx.setLineDash([3, 3])
    for (const theme of board.themes) {
      const chain = board.picks.filter((pk) => theme.keys.has(`${pk.cell.block.i}:${pk.cell.row}`) && theme.keys.has(`${pk.cell.block.j}:${pk.cell.col}`))
      const centers = chain.map((pk) => cellRect(layout, pk.cell)).sort((a, b) => a.x + a.y - (b.x + b.y))
      ctx.globalAlpha = show * p * 0.75
      ctx.beginPath()
      for (const [i, r] of centers.entries()) (i ? ctx.lineTo : ctx.moveTo).call(ctx, r.x + r.w / 2, r.y + r.h / 2)
      ctx.stroke()
    }
    ctx.setLineDash([])
  }

  /** One small "one cell" walk per pair of thoughts: that pair's strongest word match, multiplied out position by position. */
  function drawStrips(ctx, layout, theme) {
    const { board, t } = run
    const { timeline } = board
    const alpha = ease(clamp01((t - timeline.strips) / 0.4)) * (1 - clamp01((t - timeline.stripsEnd) / 0.5))
    if (alpha <= 0) return
    const { x0, x1, stripsTop, stripH, stripCount } = layout
    const strips = board.strips.slice(0, stripCount)
    const index = stripIndex(t)
    const done = Math.floor(index)
    const fontSize = stripH >= 44 ? 10 : 9
    const line = fontSize + 3
    const hasProducts = stripH >= 52
    const cw = fontSize * 5.6
    const labelW = 18
    const visible = Math.floor((x1 - x0 - labelW) / cw)
    const offset = Math.max(0, Math.min(DIMS - visible, index - 1.5))

    ctx.textAlign = "left"
    ctx.font = '500 10px "JetBrains Mono", monospace'
    letterSpacing(ctx, "1.2px")
    ctx.globalAlpha = alpha * 0.45
    ctx.fillStyle = theme.ink
    ctx.fillText(`STRONGEST MATCH PER PAIR · ${strips.length} OF ${board.blocks.length}`, x0, stripsTop - 14)
    letterSpacing(ctx, "0px")

    for (const [s, cell] of strips.entries()) {
      const y = stripsTop + s * stripH
      const titleY = y + line / 2
      const rowA = titleY + line
      const rowB = rowA + line
      const rowP = rowB + line
      const sum = cell.prefix[Math.min(DIMS, done)]
      ctx.font = `${fontSize}px "JetBrains Mono", monospace`
      ctx.globalAlpha = alpha * 0.95
      ctx.fillStyle = run.color
      ctx.textAlign = "left"
      ctx.fillText(`${cell.row} × ${cell.col}`, x0, titleY)
      ctx.textAlign = "right"
      ctx.font = `500 ${fontSize}px "JetBrains Mono", monospace`
      ctx.fillText(`Σ ${fmt(sum, 3).trim()}`, x1, titleY)
      ctx.textAlign = "left"
      ctx.font = `${fontSize}px "JetBrains Mono", monospace`

      const stripX = x0 + labelW
      ctx.save()
      ctx.beginPath()
      ctx.rect(stripX - 3, rowA - line / 2 - 2, x1 - stripX + 3, (hasProducts ? 3 : 2) * line + 4)
      ctx.clip()
      const first = Math.floor(offset)
      for (let j = first; j < Math.min(DIMS, first + visible + 2); j++) {
        const cx = stripX + (j - offset) * cw
        const settled = t >= timeline.strips + 0.2 + (j - first) * 0.03 + s * 0.02
        const isCurrent = j === done && index < DIMS
        if (isCurrent) {
          ctx.globalAlpha = alpha * 0.9
          ctx.strokeStyle = run.color
          ctx.lineWidth = 1
          ctx.beginPath()
          ctx.roundRect(cx - 3, rowA - line / 2 - 1, cw - 4, (hasProducts ? 3 : 2) * line + 2, 3)
          ctx.stroke()
        }
        ctx.globalAlpha = alpha * (j < done ? 0.32 : isCurrent ? 1 : 0.65)
        ctx.fillStyle = isCurrent ? run.color : theme.ink
        ctx.fillText(settled ? fmt(cell.a[j], 3) : noise(j + s * 17, 0), cx, rowA)
        ctx.fillText(settled ? fmt(cell.b[j], 3) : noise(j + s * 17, 1), cx, rowB)
        if (hasProducts && (j < done || isCurrent)) {
          const p = isCurrent ? ease(clamp01(index - done)) : 1
          ctx.globalAlpha = alpha * (isCurrent ? p : 0.45)
          ctx.fillStyle = run.color
          ctx.fillText(fmt(cell.a[j] * cell.b[j], 4), cx, rowP)
        }
      }
      ctx.restore()

      const r = cellRect(layout, cell)
      ctx.globalAlpha = alpha * 0.2
      ctx.strokeStyle = run.color
      ctx.setLineDash([2, 4])
      ctx.beginPath()
      ctx.moveTo(x0 - 6, titleY)
      ctx.lineTo(r.x, r.y + r.h / 2)
      ctx.stroke()
      ctx.setLineDash([])
    }
  }

  /** The running count of multiplications, at the top of the window while the grid computes. */
  function drawCounter(ctx, theme) {
    const { board, t } = run
    const { timeline } = board
    const alpha = ease(clamp01((t - timeline.strips) / 0.4)) * (1 - clamp01((t - timeline.pick - 0.8) / 0.6))
    if (alpha <= 0) return
    let count = 0
    for (const cell of board.cells) count += Math.floor(progressOf(cell))
    ctx.textAlign = "center"
    ctx.globalAlpha = alpha
    ctx.fillStyle = run.color
    ctx.font = '500 22px "JetBrains Mono", monospace'
    ctx.fillText(count.toLocaleString("en-US"), view.width / 2, 34)
    ctx.globalAlpha = alpha * 0.5
    ctx.fillStyle = theme.ink
    ctx.font = '10px "JetBrains Mono", monospace'
    ctx.fillText(`of ${(board.cells.length * DIMS).toLocaleString("en-US")} multiplications`, view.width / 2, 56)
  }

  /** Faint lines from each kept word on the cards to its label on the grid, so you see where every row and column comes from. */
  function drawConnectors(ctx, layout, theme) {
    const { board, t } = run
    const alpha = ease(clamp01((t - board.timeline.gridIn - 0.2) / 0.6)) * (1 - clamp01((t - board.timeline.strips - 0.6) / 0.8))
    if (alpha <= 0) return
    ctx.strokeStyle = run.color
    ctx.lineWidth = 1
    ctx.globalAlpha = alpha * 0.22
    ctx.beginPath()
    for (const bt of board.thoughts) {
      const isRow = bt.index < board.thoughts.length - 1
      for (const [k, w] of bt.words.entries()) {
        if (lineReveal(bt.thought, w.span.line) <= 0) continue
        const from = wordScreen(bt.thought, w.span)
        const to = isRow ? { x: layout.gridX - 12 - 6 * w.word.length, y: layout.rowStart[bt.index] + k * layout.cell + layout.cell / 2 } : { x: layout.colStart[bt.index] + k * layout.cell + layout.cell / 2, y: layout.gridY - 6 }
        ctx.moveTo(from.x, from.y)
        ctx.lineTo(to.x, to.y)
      }
    }
    ctx.stroke()
  }

  /** Underlines picked words on the cards, from when they are picked until their thread takes over. Words on lines a collapsed card hides are skipped. */
  function drawPickedWords(ctx) {
    const { board, t } = run
    for (const pick of board.picks) {
      const p = ease(clamp01((t - pick.at) / 0.4)) * (1 - clamp01((t - board.timeline.hold) / 0.5))
      if (p <= 0) continue
      for (const [bt, span] of [
        [board.thoughts[pick.cell.block.i], pick.cell.spanA],
        [board.thoughts[pick.cell.block.j], pick.cell.spanB],
      ]) {
        const reveal = lineReveal(bt.thought, span.line)
        if (reveal <= 0) continue
        const at = wordScreen(bt.thought, span)
        const w = span.w * camera.scale
        ctx.globalAlpha = p * reveal
        ctx.fillStyle = run.color
        ctx.fillRect(at.x - (w / 2) * p, at.y + 8 * camera.scale, w * p, 1.5)
      }
    }
  }

  /** Outline and readout for the cell under the cursor; compact cells have no other way to show their number. */
  function drawHover(ctx, layout, theme, pointer, show) {
    if (!pointer?.isInside) return
    const x = pointer.targetX
    const y = pointer.targetY
    const cell = run.board.cells.find((c) => {
      const r = cellRect(layout, c)
      return x >= r.x - 1 && x <= r.x + r.w + 1 && y >= r.y - 1 && y <= r.y + r.h + 1
    })
    if (!cell) return
    const r = cellRect(layout, cell)
    const progress = progressOf(cell)
    ctx.globalAlpha = show
    ctx.strokeStyle = theme.ink
    ctx.lineWidth = 1
    ctx.strokeRect(r.x - 1.5, r.y - 1.5, r.w + 3, r.h + 3)
    const text = `${cell.row} × ${cell.col} = ${progress > 0 ? fmt(cell.prefix[Math.floor(progress)], 3).trim() : "…"}`
    ctx.font = '11px "JetBrains Mono", monospace'
    const w = ctx.measureText(text).width + 16
    const tx = Math.min(view.width - w - 8, r.x + r.w + 8)
    const ty = r.y - 26
    ctx.fillStyle = theme.bg
    ctx.beginPath()
    ctx.roundRect(tx, ty, w, 22, 4)
    ctx.fill()
    ctx.strokeStyle = run.color
    ctx.stroke()
    ctx.fillStyle = theme.ink
    ctx.textAlign = "left"
    ctx.fillText(text, tx + 8, ty + 11)
  }

  function isInTheme(pick) {
    return run.board.themes.some((th) => th.keys.has(`${pick.cell.block.i}:${pick.cell.row}`) && th.keys.has(`${pick.cell.block.j}:${pick.cell.col}`))
  }

  function axisColor(index, word, theme) {
    const { board, t } = run
    const hit = board.picks.some((p) => t >= p.at && ((p.cell.block.i === index && p.cell.row === word) || (p.cell.block.j === index && p.cell.col === word)))
    return hit ? run.color : theme.ink
  }

  function axisAlpha(index, word) {
    const { board, t } = run
    const hit = board.picks.some((p) => t >= p.at && ((p.cell.block.i === index && p.cell.row === word) || (p.cell.block.j === index && p.cell.col === word)))
    return hit ? 1 : t >= board.timeline.themes ? 0.35 : 0.7
  }

  function wordScreen(thought, span) {
    return { x: camera.toScreenX(thought.x + span.x), y: camera.toScreenY(thought.y + span.y) }
  }

  /** The grid sits in the right part of the window at a fixed screen size; strips stack below it. */
  function layoutFor(board) {
    const x0 = regionX0() + 96
    const x1 = view.width - 48
    const y0 = 96
    const y1 = view.height - 60
    const rowThoughts = board.thoughts.slice(0, -1)
    const colThoughts = board.thoughts.slice(1)
    const rowCount = rowThoughts.reduce((s, bt) => s + bt.words.length, 0)
    const colCount = colThoughts.reduce((s, bt) => s + bt.words.length, 0)
    const longest = Math.max(...colThoughts.flatMap((bt) => bt.words.map((w) => w.word.length)))
    const gridMaxH = (y1 - y0) * 0.6
    const fit = (labelH) => clamp(Math.floor(Math.min((x1 - x0 - GROUP_GAP * (colThoughts.length - 1)) / colCount, (gridMaxH - labelH - GROUP_GAP * (rowThoughts.length - 1)) / rowCount)), 10, 46)
    const labelHFor = (isFull) => 30 + longest * (isFull ? 11 * 0.6 * Math.sin(Math.PI / 3) : 10 * 0.6)
    let cell = fit(labelHFor(true))
    const isFull = cell >= FULL_CELL
    if (!isFull) cell = fit(labelHFor(false))
    const labelH = labelHFor(isFull)
    const gridX = x0
    const gridY = y0 + labelH
    const rowStart = []
    const colStart = []
    let y = gridY
    for (const bt of rowThoughts) (rowStart[bt.index] = y), (y += bt.words.length * cell + GROUP_GAP)
    let x = gridX
    for (const bt of colThoughts) (colStart[bt.index] = x), (x += bt.words.length * cell + GROUP_GAP)
    const gridW = x - GROUP_GAP - gridX
    const gridH = y - GROUP_GAP - gridY
    const stripsTop = gridY + gridH + 44
    const room = y1 - stripsTop
    const stripCount = Math.max(1, Math.min(board.strips.length, Math.floor(room / 26)))
    const stripH = clamp(room / stripCount, 26, 62)
    return { x0: x0 - 96, x1, y0, y1, cell, inset: isFull ? 3 : 1.5, isFull, gridX, gridY, gridW, gridH, rowStart, colStart, stripsTop, stripH, stripCount }
  }

  function cellRect(layout, cell) {
    const { cell: size, rowStart, colStart, inset } = layout
    return { x: colStart[cell.block.j] + cell.c * size + inset, y: rowStart[cell.block.i] + cell.r * size + inset, w: size - inset * 2, h: size - inset * 2 }
  }

  function stripIndex(time) {
    const { timeline } = run.board
    const local = time - timeline.strips - 0.4
    if (local <= 0) return 0
    const slow = timeline.slowSteps * timeline.slowStep
    if (local < slow) return (local / slow) * timeline.slowSteps
    return timeline.slowSteps + (DIMS - timeline.slowSteps) * clamp01((local - slow) / timeline.fastSeconds) ** 2.2
  }

  function progressOf(cell) {
    const { board, t } = run
    if (cell.isStrip) return Math.min(DIMS, stripIndex(t))
    const { timeline, rowCount, colCount } = board
    const start = timeline.wave + ((cell.globalRow + cell.globalCol) / (rowCount + colCount)) * timeline.spread
    return DIMS * easeInOutCubic(clamp01((t - start) / timeline.cellSeconds))
  }

  function flicker(cell) {
    return mulberry(cell.r * 31 + cell.c * 17 + cell.block.i * 101 + cell.block.j * 211 + Math.floor(run.t * 20) * 7919)
  }

  function noise(j, lane) {
    return fmt((mulberry(j * 131 + lane * 977 + Math.floor(run.t * 18) * 7919) - 0.5) * 0.2, 3)
  }
}

/** Everything about one explanation that does not depend on time: words, pair blocks, cells with running sums, picks, themes, timeline. */
function boardFor(selected, wordVectorOf) {
  const thoughts = selected.map((thought, index) => {
    const spans = wordSpans(thought)
    const words = centralWords(thought, spans, wordVectorOf)
    const kept = new Set(words.map((w) => w.span))
    return { thought, words, fillers: spans.filter((s) => !kept.has(s)) }
  })
    .filter((bt) => bt.words.length)
    .map((bt, index) => ({ ...bt, index }))

  const blocks = []
  const cells = []
  let rowOffset = 0
  for (let i = 0; i < thoughts.length; i++) {
    let colOffset = 0
    for (let j = 1; j < thoughts.length; j++) {
      if (j > i) {
        const block = { i, j, cells: [] }
        for (const [r, wa] of thoughts[i].words.entries())
          for (const [c, wb] of thoughts[j].words.entries()) {
            const a = wa.vector
            const b = wb.vector
            const prefix = new Float64Array(DIMS + 1)
            for (let k = 0; k < DIMS; k++) prefix[k + 1] = prefix[k] + a[k] * b[k]
            const cell = { block, r, c, row: wa.word, col: wb.word, spanA: wa.span, spanB: wb.span, a, b, prefix, value: prefix[DIMS], globalRow: rowOffset + r, globalCol: colOffset + c }
            block.cells.push(cell)
            cells.push(cell)
          }
        blocks.push(block)
      }
      colOffset += thoughts[j].words.length
    }
    rowOffset += thoughts[i].words.length
  }

  for (const block of blocks) block.featured = block.cells.reduce((best, c) => (c.value > best.value ? c : best))
  const strips = [...blocks]
    .sort((a, b) => b.featured.value - a.featured.value)
    .slice(0, MAX_STRIPS)
    .sort((a, b) => blocks.indexOf(a) - blocks.indexOf(b))
    .map((block) => block.featured)
  for (const cell of strips) cell.isStrip = true

  const timeline = { gridIn: 0.5, strips: 1.4, slowSteps: 6, slowStep: 0.25, fastSeconds: 1.8, cellSeconds: 1.2, spread: 1.0 }
  timeline.stripsEnd = timeline.strips + 0.4 + timeline.slowSteps * timeline.slowStep + timeline.fastSeconds
  timeline.wave = timeline.stripsEnd + 0.3
  timeline.pick = timeline.wave + timeline.cellSeconds + timeline.spread + 0.2
  const perBlock = Math.min(0.5, 3 / blocks.length)
  const picks = []
  for (const [b, block] of blocks.entries()) {
    const at = timeline.pick + b * perBlock
    for (const [k, pick] of pickLinks(block.cells).entries()) picks.push({ ...pick, block, at: at + k * Math.min(0.15, perBlock / 3), a: thoughts[block.i].thought, b: thoughts[block.j].thought })
  }
  const themes = themesOf(picks)
  timeline.themes = timeline.pick + blocks.length * perBlock + 0.3
  timeline.hold = timeline.themes + 0.9
  const rowCount = thoughts.slice(0, -1).reduce((s, bt) => s + bt.words.length, 0)
  const colCount = thoughts.slice(1).reduce((s, bt) => s + bt.words.length, 0)
  return { thoughts, blocks, cells, strips, picks, themes, timeline, rowCount, colCount }
}

/**
 * The thought's meaningful words (no fillers, once each, with a vector), keeping the MAX_WORDS most central:
 * highest dot product with the mean of those words' vectors. They come back in reading order.
 */
function centralWords(thought, spans, wordVectorOf) {
  const seen = new Set()
  const candidates = []
  for (const [k, span] of spans.entries()) {
    if (FILLER.has(span.word) || span.word.length < 2 || seen.has(span.word)) continue
    const vector = wordVectorOf(thought, span, k)
    if (!vector) continue
    seen.add(span.word)
    candidates.push({ word: span.word, span, vector, order: k })
  }
  if (candidates.length <= MAX_WORDS) return candidates.map(({ word, span, vector }) => ({ word, span, vector }))
  const mean = new Float64Array(candidates[0].vector.length)
  for (const { vector } of candidates) for (let d = 0; d < mean.length; d++) mean[d] += vector[d] / candidates.length
  return candidates
    .map((w) => ({ ...w, score: dotProduct(w.vector, mean) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_WORDS)
    .sort((a, b) => a.order - b.order)
    .map(({ word, span, vector }) => ({ word, span, vector }))
}

/** One word per thought: the word in its strongest link. Thoughts without a link get none. */
function keyWordsOf(board) {
  const best = new Map()
  for (const pick of board.picks) {
    for (const [bt, word, span] of [
      [board.thoughts[pick.cell.block.i], pick.cell.row, pick.cell.spanA],
      [board.thoughts[pick.cell.block.j], pick.cell.col, pick.cell.spanB],
    ]) {
      const current = best.get(bt.thought)
      if (!current || pick.value > current.value) best.set(bt.thought, { thought: bt.thought, word, span, value: pick.value })
    }
  }
  return [...best.values()]
}

/** Within one pair: highest cell first, each word once, nothing below the threshold. */
function pickLinks(cells) {
  const used = new Set()
  const chosen = []
  for (const cell of [...cells].sort((a, b) => b.value - a.value)) {
    if (cell.value < THRESHOLD) break
    if (used.has(`r${cell.r}`) || used.has(`c${cell.c}`)) continue
    used.add(`r${cell.r}`)
    used.add(`c${cell.c}`)
    chosen.push({ cell, value: cell.value })
  }
  return chosen
}

/** Words joined by strong links into one group that spans at least three thoughts. */
function themesOf(picks) {
  const parent = new Map()
  const find = (x) => (parent.get(x) === x ? x : (parent.set(x, find(parent.get(x))), parent.get(x)))
  const node = (key) => (parent.has(key) || parent.set(key, key), key)
  for (const { cell, value } of picks) {
    if (value < THEME_MIN) continue
    const a = find(node(`${cell.block.i}:${cell.row}`))
    const b = find(node(`${cell.block.j}:${cell.col}`))
    if (a !== b) parent.set(a, b)
  }
  const groups = new Map()
  for (const key of parent.keys()) {
    const root = find(key)
    if (!groups.has(root)) groups.set(root, [])
    groups.get(root).push(key)
  }
  return [...groups.values()].filter((keys) => new Set(keys.map((k) => k.split(":")[0])).size >= 3).map((keys) => ({ keys: new Set(keys) }))
}

function mulberry(seed) {
  let a = (seed + 0x6d2b79f5) >>> 0
  a = Math.imul(a ^ (a >>> 15), a | 1)
  a ^= a + Math.imul(a ^ (a >>> 7), a | 61)
  return ((a ^ (a >>> 14)) >>> 0) / 4294967296
}

function fmt(value, digits) {
  return (value < 0 ? "−" : " ") + Math.abs(value).toFixed(digits)
}

function letterSpacing(ctx, value) {
  if ("letterSpacing" in ctx) ctx.letterSpacing = value
}

function clamp01(x) {
  return Math.min(1, Math.max(0, x))
}

function ease(x) {
  return easeOutCubic(x)
}
