import { hexToHsl, hslToHex } from "./color.js"

/**
 * The background's color wheel: a hue ring with a dot for each end of the gradient (left and right of the board).
 * Around the ring changes a dot's hue; toward the middle softens it. Each dot keeps its own lightness, so the light
 * theme stays pastel and the dark one stays dark. A line between the dots shows the gradient itself.
 * `get()` returns the current [left, right] colors; `onChange(stops)` runs live while dragging, `onCommit(stops)` when
 * a drag ends, `onReset()` from the reset button.
 */
const SIZE = 132
const RADIUS = SIZE / 2 - 6
/** The wheel is painted at a lightness you can see: the light theme's own, or this much for the dark theme. */
const DARK_WHEEL_LIGHTNESS = 0.36

export function createPalette({ root, get, onChange, onCommit, onReset }) {
  const canvas = root.querySelector(".wheel canvas")
  const marks = root.querySelector(".wheel svg")
  const [line, ...dots] = marks.querySelectorAll("line, circle")
  const stopsGradient = marks.querySelectorAll("stop")
  let paintedFor = ""
  let dragging = -1
  let stops = get()

  canvas.width = canvas.height = SIZE * 2
  canvas.style.width = canvas.style.height = `${SIZE}px`
  marks.setAttribute("viewBox", `0 0 ${SIZE} ${SIZE}`)

  const surface = root.querySelector(".wheel")
  surface.addEventListener("pointerdown", (e) => {
    const point = local(e)
    const distances = stops.map((hex) => Math.hypot(...minus(position(hex), point)))
    dragging = distances[0] <= distances[1] ? 0 : 1
    surface.setPointerCapture(e.pointerId)
    move(point)
  })
  surface.addEventListener("pointermove", (e) => dragging >= 0 && move(local(e)))
  surface.addEventListener("pointerup", () => {
    if (dragging < 0) return
    dragging = -1
    onCommit(stops)
  })
  root.querySelector("[data-reset]").addEventListener("click", () => {
    onReset()
    refresh()
  })

  return { refresh }

  /** Redraws for the current theme and colors (after opening, or a theme switch). */
  function refresh() {
    stops = get()
    const lightness = Math.max(...stops.map((hex) => hexToHsl(hex).l)) > 0.5 ? hexToHsl(stops[0]).l : DARK_WHEEL_LIGHTNESS
    const key = lightness.toFixed(3)
    if (key !== paintedFor) paintWheel(lightness), (paintedFor = key)
    place()
  }

  function move([x, y]) {
    const c = SIZE / 2
    const dx = x - c
    const dy = y - c
    const h = ((Math.atan2(dx, -dy) / (Math.PI * 2)) + 1) % 1
    const s = Math.min(1, Math.hypot(dx, dy) / RADIUS)
    stops = stops.map((hex, i) => (i === dragging ? hslToHex({ h, s, l: hexToHsl(hex).l }) : hex))
    place()
    onChange(stops)
  }

  function place() {
    const points = stops.map(position)
    for (const [i, dot] of dots.entries()) {
      dot.setAttribute("cx", points[i][0].toFixed(1))
      dot.setAttribute("cy", points[i][1].toFixed(1))
      dot.setAttribute("fill", stops[i])
    }
    line.setAttribute("x1", points[0][0])
    line.setAttribute("y1", points[0][1])
    line.setAttribute("x2", points[1][0])
    line.setAttribute("y2", points[1][1])
    const gradient = marks.querySelector("linearGradient")
    gradient.setAttribute("x1", points[0][0])
    gradient.setAttribute("y1", points[0][1])
    gradient.setAttribute("x2", points[1][0])
    gradient.setAttribute("y2", points[1][1])
    stopsGradient[0].setAttribute("stop-color", stops[0])
    stopsGradient[1].setAttribute("stop-color", stops[1])
  }

  function position(hex) {
    const { h, s } = hexToHsl(hex)
    const angle = h * Math.PI * 2
    return [SIZE / 2 + Math.sin(angle) * s * RADIUS, SIZE / 2 - Math.cos(angle) * s * RADIUS]
  }

  /** Hue around, saturation outward, at one lightness; soft-edged so it reads as a disc of light, not a chart. */
  function paintWheel(lightness) {
    const ctx = canvas.getContext("2d")
    const image = ctx.createImageData(canvas.width, canvas.height)
    const c = canvas.width / 2
    const r = RADIUS * 2
    for (let y = 0; y < canvas.height; y++)
      for (let x = 0; x < canvas.width; x++) {
        const dx = x + 0.5 - c
        const dy = y + 0.5 - c
        const d = Math.hypot(dx, dy)
        const alpha = Math.max(0, Math.min(1, r + 1 - d))
        if (!alpha) continue
        const hex = hslToHex({ h: ((Math.atan2(dx, -dy) / (Math.PI * 2)) + 1) % 1, s: Math.min(1, d / r), l: lightness })
        const n = parseInt(hex.slice(1), 16)
        const i = (y * canvas.width + x) * 4
        image.data[i] = n >> 16
        image.data[i + 1] = (n >> 8) & 255
        image.data[i + 2] = n & 255
        image.data[i + 3] = alpha * 255
      }
    ctx.putImageData(image, 0, 0)
  }

  function local(e) {
    const box = surface.getBoundingClientRect()
    return [e.clientX - box.left, e.clientY - box.top]
  }
}

const minus = ([a, b], [c, d]) => [a - c, b - d]
