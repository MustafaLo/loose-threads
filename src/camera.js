import { approach, clamp } from "./motion.js"

const MIN_SCALE = 0.02
const MAX_SCALE = 80
const ZOOM_RATE = 14
const FLING_DECAY = 4.5

/**
 * Maps world to screen as screen = world * scale + offset.
 * Zoom eases in log space around a fixed anchor, so the point under the cursor stays put for the whole animation.
 * Panning is 1:1 with the hand, then keeps its release velocity and decays.
 */
export function createCamera() {
  const camera = {
    x: 0,
    y: 0,
    scale: 1,
    toScreenX: (wx) => wx * camera.scale + camera.x,
    toScreenY: (wy) => wy * camera.scale + camera.y,
    toWorldX: (sx) => (sx - camera.x) / camera.scale,
    toWorldY: (sy) => (sy - camera.y) / camera.scale,
    zoomAt,
    panBy,
    fling,
    stop,
    centerOn,
    update,
    get isMoving() {
      return isZooming || flight !== undefined || Math.abs(velocityX) + Math.abs(velocityY) > 1
    },
  }

  let targetLogScale = 0
  let isZooming = false
  let anchorWorldX = 0
  let anchorWorldY = 0
  let anchorScreenX = 0
  let anchorScreenY = 0
  let velocityX = 0
  let velocityY = 0
  let flight

  return camera

  function zoomAt(sx, sy, factor) {
    flight = undefined
    anchorWorldX = camera.toWorldX(sx)
    anchorWorldY = camera.toWorldY(sy)
    anchorScreenX = sx
    anchorScreenY = sy
    targetLogScale = clamp((isZooming ? targetLogScale : Math.log(camera.scale)) + Math.log(factor), Math.log(MIN_SCALE), Math.log(MAX_SCALE))
    isZooming = true
  }

  function panBy(dx, dy) {
    flight = undefined
    camera.x += dx
    camera.y += dy
    anchorScreenX += dx
    anchorScreenY += dy
  }

  function fling(vx, vy) {
    velocityX = vx
    velocityY = vy
  }

  function stop() {
    velocityX = 0
    velocityY = 0
  }

  /** Glides to show world point (wx, wy) at the screen center at `scale`. Any zoom or pan cancels the glide. */
  function centerOn(wx, wy, width, height, scale = 1) {
    stop()
    isZooming = false
    flight = { x: width / 2 - wx * scale, y: height / 2 - wy * scale, logScale: Math.log(scale) }
  }

  function update(dt) {
    if (flight) {
      const k = approach(6, dt)
      camera.x += (flight.x - camera.x) * k
      camera.y += (flight.y - camera.y) * k
      const logScale = Math.log(camera.scale)
      camera.scale = Math.exp(logScale + (flight.logScale - logScale) * k)
      if (Math.abs(flight.x - camera.x) + Math.abs(flight.y - camera.y) < 0.3 && Math.abs(flight.logScale - logScale) < 1e-4) flight = undefined
    }
    if (velocityX || velocityY) {
      panBy(velocityX * dt, velocityY * dt)
      const decay = Math.exp(-FLING_DECAY * dt)
      velocityX *= decay
      velocityY *= decay
      if (Math.abs(velocityX) + Math.abs(velocityY) < 2) stop()
    }
    if (!isZooming) return
    let logScale = Math.log(camera.scale)
    logScale += (targetLogScale - logScale) * approach(ZOOM_RATE, dt)
    if (Math.abs(targetLogScale - logScale) < 1e-4) {
      logScale = targetLogScale
      isZooming = false
    }
    camera.scale = Math.exp(logScale)
    camera.x = anchorScreenX - anchorWorldX * camera.scale
    camera.y = anchorScreenY - anchorWorldY * camera.scale
  }
}
