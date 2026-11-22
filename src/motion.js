/** Fraction to move toward a target this frame so the approach takes the same time at 30, 60 or 120 fps. */
export const approach = (rate, dt) => 1 - Math.exp(-rate * dt)

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value))

export const smoothstep = (edge0, edge1, x) => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1)
  return t * t * (3 - 2 * t)
}

export const easeOutCubic = (t) => 1 - (1 - t) ** 3

export const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)

export function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * A smooth wobble around a closed loop, u in [0, 1), that slowly changes over time.
 * Integer harmonics make it seamless where the loop closes; the result is roughly in [-1, 1].
 */
export function createLoopWobble(rand, harmonics = [2, 3, 5, 8], speed = 0.9) {
  const terms = harmonics.map((frequency) => ({
    frequency,
    phase: rand() * Math.PI * 2,
    speed: (rand() - 0.5) * speed,
    weight: 1 / Math.sqrt(frequency),
  }))
  const total = terms.reduce((sum, term) => sum + term.weight, 0)
  return (u, time) => {
    let value = 0
    for (const term of terms) value += term.weight * Math.sin(Math.PI * 2 * term.frequency * u + term.phase + term.speed * time)
    return value / total
  }
}
