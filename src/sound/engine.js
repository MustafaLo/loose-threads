/**
 * A small Web Audio engine: synthesized voices (filtered-noise clicks, FM and plain tones), decoded WAV samples, and looping noise
 * beds, all panned by screen x and sent through one master gain, a generated "small dark room" reverb and a gentle limiter.
 *
 * Adapted from the sound engine of Spaceship by Sun, https://github.com/chuanqisun/spaceship (MIT License, Copyright (c) 2026 Sun).
 *
 * Sound is feedback, never control: every entry point is a silent no-op when muted, before the first user gesture, or when Web Audio
 * is missing, and failures are logged rather than thrown.
 */

const MASTER_VOLUME = 0.6
/** Beyond this many sounding voices new ones are dropped, so a burst of events cannot pile up work. */
const MAX_VOICES = 48
/** Pan never reaches a hard side. */
const PAN_WIDTH = 0.7
const REVERB_SECONDS = 0.9
const NOISE_SECONDS = 2
const SILENCE = 1e-4
/** Time constant of the fade when a sound is cut short. */
const CUT_SECONDS = 0.012
/** Samples are decoded at import on an offline context (no gesture needed); buffers play on any context. */
const DECODE_SAMPLE_RATE = 48000
const STORAGE_KEY = "thought-drifts:muted"

let graph
let muted = readMuted()
/** Set from a user gesture until the context resumes, so the sound that gesture triggers is not lost. */
let isUnlocking = false
let voiceCount = 0
const samples = new Map()
const loops = new Set()
const SILENT = { stop() {} }

if (typeof window !== "undefined") {
  for (const type of ["pointerdown", "keydown"]) window.addEventListener(type, unlock, { capture: true })
}

export const isMuted = () => muted

/** Remembered across visits. Call from a user gesture, so unmuting can start audio straight away. */
export function setMuted(value) {
  muted = Boolean(value)
  try {
    localStorage.setItem(STORAGE_KEY, muted ? "1" : "0")
  } catch {}
  if (muted) {
    for (const loop of [...loops]) loop.stop()
    safely(() => graph?.context.suspend())
  } else unlock()
}

/** Screen x (CSS pixels) mapped to stereo position, -1 left to 1 right. */
export function panAt(x) {
  if (!Number.isFinite(x) || typeof window === "undefined" || !window.innerWidth) return 0
  return clamp((x / window.innerWidth) * 2 - 1, -1, 1)
}

/**
 * Plays synthesized voices. A voice is a tone (FM when `index` is set) or filtered white noise when `filter` is set:
 * { f, to?, glide?, wave?, filter?, q?, ratio?, index?, delay?, attack?, hold?, decay, gain, pan?, wet? }.
 * Times are seconds from now; the level rises linearly over `attack`, holds, then falls exponentially over `decay`.
 * Returns `{ stop() }` to cut the sound short.
 */
export function play(voices) {
  if (!isPlayable()) return SILENT
  const started = voices.flatMap((voice) => safely(() => startVoice(voice)) ?? [])
  return { stop: () => started.forEach((sound) => safely(() => sound.stop())) }
}

/** Fetches and decodes a WAV once; later calls share the same promise. Resolves to undefined when it cannot load. */
export function loadSample(url) {
  const key = String(url)
  if (!samples.has(key)) {
    const entry = { buffer: undefined, promise: undefined }
    entry.promise = decode(key)
      .then((buffer) => (entry.buffer = buffer))
      .catch((error) => console.error(error))
    samples.set(key, entry)
  }
  return samples.get(key).promise
}

/** Plays a decoded sample at `gain`; dropped if it has not finished loading yet (call `loadSample` early). */
export function playSample(url, { gain = 0.3, pan = 0, rate = 1, wet = 0, delay = 0 } = {}) {
  const buffer = samples.get(String(url))?.buffer
  if (!buffer) loadSample(url)
  if (!buffer || !isPlayable()) return SILENT
  return (
    safely(() => {
      const { context, master, reverb } = graph
      const t0 = context.currentTime + delay
      const source = new AudioBufferSourceNode(context, { buffer, playbackRate: rate })
      const level = new GainNode(context, { gain })
      const panner = new StereoPannerNode(context, { pan: clamp(pan, -1, 1) * PAN_WIDTH })
      const send = wet > 0 ? new GainNode(context, { gain: wet }) : undefined
      source.connect(level).connect(panner).connect(master)
      if (send) panner.connect(send).connect(reverb)
      voiceCount++
      source.onended = () => {
        voiceCount--
        for (const node of [source, level, panner, send]) node?.disconnect()
      }
      source.start(t0)
      return {
        stop() {
          const now = context.currentTime
          holdAt(level.gain, now)
          level.gain.setTargetAtTime(0, now, CUT_SECONDS)
          source.stop(Math.max(now, t0) + CUT_SECONDS * 6)
        },
      }
    }) ?? SILENT
  )
}

/**
 * A continuous band-passed noise bed, faded in and out so it never clicks. `wobble` lists slow sine LFOs ({ rate, depth })
 * summed onto the level, scaled by `gain`, for an uneven texture. Returns `{ setPan(pan), stop(fadeSeconds) }`.
 */
export function startNoise({ f, q = 1, gain, pan = 0, fadeIn = 0.08, wobble = [], drift = 0 }) {
  if (!isPlayable()) return { setPan() {}, stop() {} }
  return (
    safely(() => {
      const { context, master, noise } = graph
      const now = context.currentTime
      const nodes = []
      const sources = []
      const add = (node) => (nodes.push(node), node)
      const source = add(new AudioBufferSourceNode(context, { buffer: noise, loop: true }))
      const filter = add(new BiquadFilterNode(context, { type: "bandpass", frequency: f, Q: q }))
      const texture = add(new GainNode(context, { gain: 1 - wobble.reduce((sum, w) => sum + w.depth, 0) }))
      const level = add(new GainNode(context, { gain: 0 }))
      const panner = add(new StereoPannerNode(context, { pan: clamp(pan, -1, 1) * PAN_WIDTH }))
      for (const { rate, depth } of wobble) {
        const lfo = add(new OscillatorNode(context, { frequency: rate }))
        lfo.connect(add(new GainNode(context, { gain: depth }))).connect(texture.gain)
        sources.push(lfo)
      }
      if (drift) {
        const lfo = add(new OscillatorNode(context, { frequency: 0.37 }))
        lfo.connect(add(new GainNode(context, { gain: drift }))).connect(filter.frequency)
        sources.push(lfo)
      }
      source.connect(filter).connect(texture).connect(level).connect(panner).connect(master)
      level.gain.setValueAtTime(0, now)
      level.gain.setTargetAtTime(gain, now, fadeIn / 3)
      source.start(now, Math.random() * NOISE_SECONDS)
      for (const lfo of sources) lfo.start(now)
      sources.push(source)
      voiceCount++
      let stopped = false
      const loop = {
        setPan(next) {
          if (!stopped) panner.pan.setTargetAtTime(clamp(next, -1, 1) * PAN_WIDTH, context.currentTime, 0.05)
        },
        stop(fadeOut = 0.15) {
          if (stopped) return
          stopped = true
          loops.delete(loop)
          const at = context.currentTime
          holdAt(level.gain, at)
          level.gain.setTargetAtTime(0, at, fadeOut / 4)
          for (const node of sources) node.stop(at + fadeOut * 2)
          source.onended = () => {
            voiceCount--
            for (const node of nodes) node.disconnect()
          }
        },
      }
      loops.add(loop)
      return loop
    }) ?? { setPan() {}, stop() {} }
  )
}

function readMuted() {
  try {
    return localStorage.getItem(STORAGE_KEY) === "1"
  } catch {
    return false
  }
}

function safely(run) {
  try {
    return run()
  } catch (error) {
    console.error(error)
  }
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value))

/** Freezes a param at its current value so a following ramp starts from where it is (Firefox lacks cancelAndHoldAtTime). */
function holdAt(param, time) {
  if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(time)
  else {
    const value = param.value
    param.cancelScheduledValues(time)
    param.setValueAtTime(value, time)
  }
}

function isPlayable() {
  return graph !== undefined && !muted && (graph.context.state === "running" || isUnlocking) && voiceCount < MAX_VOICES
}

/** Browsers only let a gesture start audio, so the graph is built and resumed on the first pointer or key press. */
function unlock() {
  if (muted || typeof AudioContext === "undefined") return
  if (!graph) graph = safely(createGraph)
  if (!graph || graph.context.state === "running") return
  isUnlocking = true
  graph.context
    .resume()
    .catch(() => {})
    .finally(() => (isUnlocking = false))
}

async function decode(url) {
  if (typeof OfflineAudioContext === "undefined") return undefined
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Sound ${url}: ${response.status}`)
  const bytes = await response.arrayBuffer()
  return new OfflineAudioContext(1, 1, DECODE_SAMPLE_RATE).decodeAudioData(bytes)
}

function startVoice(voice) {
  if (voiceCount >= MAX_VOICES) return
  const { context, master, reverb, noise } = graph
  const { f, to, filter, delay = 0, attack = filter ? 0.001 : 0.002, hold = 0, decay, gain, pan = 0, wet = 0 } = voice
  const t0 = context.currentTime + delay
  const end = t0 + attack + hold + decay
  const glideEnd = t0 + (voice.glide ?? end - t0)
  const nodes = []
  const sources = []
  const add = (node) => (nodes.push(node), node)

  let head
  if (filter) {
    const source = add(new AudioBufferSourceNode(context, { buffer: noise }))
    const shaper = add(new BiquadFilterNode(context, { type: filter, Q: voice.q ?? 2 }))
    shaper.frequency.setValueAtTime(f, t0)
    if (to) shaper.frequency.exponentialRampToValueAtTime(to, glideEnd)
    source.connect(shaper)
    sources.push(source)
    head = shaper
  } else {
    const carrier = add(new OscillatorNode(context, { type: voice.wave ?? "sine" }))
    carrier.frequency.setValueAtTime(f, t0)
    if (to) carrier.frequency.exponentialRampToValueAtTime(to, glideEnd)
    if (voice.index) {
      const ratio = voice.ratio ?? 3.01
      const deviation = voice.index * f * ratio
      const modulator = add(new OscillatorNode(context, { frequency: f * ratio }))
      const depth = add(new GainNode(context))
      depth.gain.setValueAtTime(deviation, t0)
      depth.gain.exponentialRampToValueAtTime(deviation * 0.1 + 1, end)
      if (to) modulator.frequency.exponentialRampToValueAtTime(to * ratio, glideEnd)
      modulator.connect(depth).connect(carrier.frequency)
      sources.push(modulator)
    }
    sources.push(carrier)
    head = carrier
  }

  const level = add(new GainNode(context, { gain: 0 }))
  level.gain.setValueAtTime(0, t0)
  level.gain.linearRampToValueAtTime(gain, t0 + attack)
  if (hold) level.gain.setValueAtTime(gain, t0 + attack + hold)
  level.gain.exponentialRampToValueAtTime(SILENCE, end)
  const panner = add(new StereoPannerNode(context, { pan: clamp(pan, -1, 1) * PAN_WIDTH }))
  head.connect(level).connect(panner).connect(master)
  if (wet > 0) panner.connect(add(new GainNode(context, { gain: wet }))).connect(reverb)

  const offset = Math.random() * (NOISE_SECONDS - 0.5)
  for (const source of sources) {
    if (source instanceof AudioBufferSourceNode) source.start(t0, offset)
    else source.start(t0)
    source.stop(end + 0.02)
  }
  voiceCount++
  sources.at(-1).onended = () => {
    voiceCount--
    for (const node of nodes) node.disconnect()
  }

  return {
    stop() {
      const now = context.currentTime
      holdAt(level.gain, now)
      level.gain.setTargetAtTime(0, now, CUT_SECONDS)
      for (const source of sources) source.stop(Math.max(now, t0) + CUT_SECONDS * 6)
    },
  }
}

function createGraph() {
  const context = new AudioContext({ latencyHint: "interactive" })
  const master = new GainNode(context, { gain: MASTER_VOLUME })
  const limiter = new DynamicsCompressorNode(context, { threshold: -14, knee: 6, ratio: 6, attack: 0.001, release: 0.08 })
  const reverb = new ConvolverNode(context, { buffer: roomOf(context) })
  master.connect(limiter).connect(context.destination)
  reverb.connect(master)
  return { context, master, reverb, noise: noiseOf(context) }
}

function noiseOf(context) {
  const buffer = context.createBuffer(1, context.sampleRate * NOISE_SECONDS, context.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
  return buffer
}

/** A small dark room: decaying noise whose highs die faster than its lows. */
function roomOf(context) {
  const length = Math.floor(context.sampleRate * REVERB_SECONDS)
  const buffer = context.createBuffer(2, length, context.sampleRate)
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel)
    let smoothed = 0
    for (let i = 0; i < length; i++) {
      const progress = i / length
      smoothed += (Math.random() * 2 - 1 - smoothed) * (0.9 - 0.75 * progress)
      data[i] = smoothed * (1 - progress) ** 3
    }
  }
  return buffer
}
