import { mulberry32 } from "../motion.js"

/**
 * Rigged word vectors for testing the explanation animation (`drift.debug.fakeWords = true`).
 * Known words mix shared "concept" directions (sport, team, body…) so related words score high;
 * any other word gets its own random direction, so it matches nothing much. Same word, same vector.
 */
export const DIMS = 384

const RECIPES = {
  played: { play: 0.5, sport: 0.3 },
  tennis: { sport: 0.6, racket: 0.45, ball: 0.15 },
  today: { time: 0.6 },
  ball: { ball: 0.65, sport: 0.25 },
  heavier: { body: 0.35, effort: 0.3 },
  felt: { body: 0.3 },
  usual: { time: 0.3 },
  old: { age: 0.6 },
  people: { age: 0.45, team: 0.25 },
  surprisingly: { quality: 0.35 },
  good: { quality: 0.5 },
  ping: { sport: 0.55, racket: 0.4, ball: 0.3 },
  pong: { sport: 0.5, ball: 0.45 },
  signed: { team: 0.3, play: 0.2 },
  badminton: { sport: 0.6, racket: 0.5 },
  league: { team: 0.5, sport: 0.3 },
  friends: { team: 0.55, family: 0.2 },
  bouldering: { sport: 0.5, body: 0.35 },
  gym: { sport: 0.65, body: 0.3 },
  wall: { place: 0.4 },
  friday: { time: 0.55 },
  guitar: { music: 0.7 },
  fingerstyle: { music: 0.6 },
  learn: { learning: 0.6 },
  winter: { time: 0.45 },
  ideas: { thinking: 0.65 },
  drift: { thinking: 0.3, motion: 0.5 },
  clusters: { thinking: 0.4, grouping: 0.5 },
  floating: { motion: 0.6 },
  canvas: { thinking: 0.3, art: 0.45 },
  influenced: { thinking: 0.3, steering: 0.55 },
  steered: { steering: 0.7 },
  spaceship: { steering: 0.4, motion: 0.3 },
  image: { art: 0.6 },
  generation: { art: 0.3, thinking: 0.3 },
  design: { writing: 0.5, thinking: 0.2 },
  doc: { writing: 0.6 },
  sync: { team: 0.4, time: 0.3 },
  alert: { signal: 0.6 },
  fatigue: { body: 0.3, signal: 0.35 },
  labeling: { signal: 0.3, writing: 0.3 },
  threshold: { signal: 0.5 },
  dashboard: { signal: 0.55, writing: 0.2 },
  question: { writing: 0.4, thinking: 0.3 },
  grandma: { family: 0.7 },
  sunday: { time: 0.55, family: 0.2 },
  balcony: { home: 0.6 },
  plants: { home: 0.45, garden: 0.5 },
  pot: { garden: 0.45, cooking: 0.3 },
  ramen: { cooking: 0.65 },
  broth: { cooking: 0.6 },
  scratch: { cooking: 0.3 },
  racket: { racket: 0.7, sport: 0.3 },
  coach: { team: 0.45, sport: 0.3 },
  serve: { sport: 0.45, ball: 0.3, racket: 0.3 },
  faster: { speed: 0.6 },
  run: { speed: 0.45, sport: 0.3, body: 0.2 },
  knees: { body: 0.6 },
}

const rand = mulberry32(2024)
const concepts = new Map()
const cache = new Map()

export function fakeWordVector(word) {
  if (cache.has(word)) return cache.get(word)
  const recipe = RECIPES[word] ?? {}
  const own = unitGaussian(mulberry32(hash(word)))
  const v = new Float32Array(DIMS)
  let used = 0
  for (const [name, weight] of Object.entries(recipe)) {
    if (!concepts.has(name)) concepts.set(name, unitGaussian(rand))
    const concept = concepts.get(name)
    used += weight * weight
    for (let k = 0; k < DIMS; k++) v[k] += weight * concept[k]
  }
  const rest = Math.sqrt(Math.max(0, 1 - used))
  for (let k = 0; k < DIMS; k++) v[k] += rest * own[k]
  const length = Math.hypot(...v)
  for (let k = 0; k < DIMS; k++) v[k] /= length
  cache.set(word, v)
  return v
}

function unitGaussian(random) {
  const v = new Float32Array(DIMS)
  for (let k = 0; k < DIMS; k++) v[k] = Math.sqrt(-2 * Math.log(random() || 1e-9)) * Math.cos(2 * Math.PI * random())
  const length = Math.hypot(...v)
  for (let k = 0; k < DIMS; k++) v[k] /= length
  return v
}

function hash(text) {
  let h = 2166136261
  for (const ch of text) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
  return h >>> 0
}
