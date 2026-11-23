import { panAt, play, loadSample, playSample } from "./engine.js"

export { isMuted, setMuted } from "./engine.js"

/**
 * Thought Drifts' sounds. Every function takes the screen x the sound comes from, for stereo pan, and is a silent no-op when muted,
 * before the first user gesture, or without Web Audio.
 * The hand's actions use two chosen samples; the model at work speaks in faint ticks and short tones. All pitches share one
 * E-major pentatonic scale, envelopes stay short, and levels stay low so frequent sounds never tire the ear.
 *
 * Adapted from Spaceship's sounds by Sun, https://github.com/chuanqisun/spaceship (MIT License, Copyright (c) 2026 Sun).
 */

const ADD_CLICK_URL = new URL("../../sounds/mixkit-plastic-bubble-click-1124.wav", import.meta.url)
const SELECT_URL = new URL("../../sounds/mixkit-cool-interface-click-tone-2568.wav", import.meta.url)
const ADD_CLICK_GAIN = 0.32
const SELECT_GAIN = 0.26
/** Frequent sounds play at most once per this many milliseconds; calls in between are dropped. */
const ORBIT_TICK_MS = 25
const EMBED_TICK_MS = 35
const ORBIT_TICK_GAIN = 0.018
const EMBED_TICK_GAIN = 0.012
const PENTATONIC = [1, 9 / 8, 5 / 4, 3 / 2, 5 / 3]

/** note(0) = E4, note(5) = E5, note(10) = E6. */
const note = (degree) => 329.63 * 2 ** Math.floor(degree / 5) * PENTATONIC[((degree % 5) + 5) % 5]
const click = (f, gain, more = {}) => ({ filter: "bandpass", f, q: 3, decay: 0.005, gain, ...more })
const at = (x, voices) => play(voices.map((voice) => ({ pan: panAt(x), ...voice })))

/** Decoded now, so the first click after load sounds at once. */
loadSample(ADD_CLICK_URL)
loadSample(SELECT_URL)

let orbitAt = -Infinity
let embedAt = -Infinity

/** The current time if at least `ms` have passed since `last`, else undefined. */
function throttled(last, ms) {
  const now = performance.now()
  return now - last < ms ? undefined : now
}

/** Clicking empty space to start a thought. */
export function addClick(x) {
  playSample(ADD_CLICK_URL, { gain: ADD_CLICK_GAIN, pan: panAt(x), wet: 0.08 })
}

/** Selecting a card, as its dots puff out. */
export function select(x) {
  playSample(SELECT_URL, { gain: SELECT_GAIN, pan: panAt(x), wet: 0.08 })
}

/** The writing line springs open: a soft tick and a short rising tone. */
export function lineOpen(x) {
  at(x, [click(2400, 0.05, { decay: 0.004 }), { f: note(7), to: note(10), glide: 0.06, attack: 0.004, decay: 0.08, gain: 0.035, wet: 0.12 }])
}

/** A thought is posted: a quick downward pop with a little tone after it. */
export function post(x) {
  at(x, [
    { f: 700, to: 240, glide: 0.035, attack: 0.002, decay: 0.05, gain: 0.09 },
    click(1500, 0.05, { decay: 0.004 }),
    { f: note(10), index: 0.8, attack: 0.003, decay: 0.16, gain: 0.03, wet: 0.25, delay: 0.03 },
  ])
}

/** A number orbiting a card ticks. Called often; throttled and barely audible, with pitch varied so it reads as grain, not a beat. */
export function orbitTick(x) {
  const now = throttled(orbitAt, ORBIT_TICK_MS)
  if (now === undefined) return
  orbitAt = now
  at(x, [click(3000 + Math.random() * 2200, ORBIT_TICK_GAIN * (0.6 + Math.random() * 0.4), { q: 4, decay: 0.003 })])
}

/** The numbers are absorbed back into the card: a soft low thud. */
export function absorb(x) {
  at(x, [
    { f: 150, to: 62, glide: 0.08, attack: 0.004, decay: 0.14, gain: 0.13, wet: 0.15 },
    { filter: "lowpass", f: 500, q: 0.7, decay: 0.025, gain: 0.05 },
  ])
}

/** One cell of the embed grid's computing wave: a high, shimmering tick. Called often; throttled. */
export function embedTick(x) {
  const now = throttled(embedAt, EMBED_TICK_MS)
  if (now === undefined) return
  embedAt = now
  const degree = 15 + Math.floor(Math.random() * 5)
  at(x, [{ f: note(degree), index: 0.6, ratio: 2.01, attack: 0.002, decay: 0.035, gain: EMBED_TICK_GAIN, wet: 0.35 }])
}

/** The `index`th link is picked; each steps one note up the scale, so a run of picks climbs. */
export function linkPick(x, index = 0) {
  const degree = 5 + (Math.max(0, Math.floor(index)) % 11)
  at(x, [
    { f: note(degree), index: 1.4, ratio: 2, attack: 0.002, decay: 0.22, gain: 0.045, wet: 0.2 },
    click(2200, 0.03, { decay: 0.003 }),
  ])
}

/** A cluster gets a new name: a short three-note chime resolving upward. */
export function rename(x) {
  at(
    x,
    [10, 12, 15].map((degree, i) => ({ f: note(degree), index: 0.7, ratio: 3.5, attack: 0.003, decay: 0.18 + i * 0.08, gain: 0.03, wet: 0.35, delay: i * 0.06 })),
  )
}
