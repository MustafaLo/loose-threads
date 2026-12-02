import { mixHex } from "./color.js"

/**
 * Canvas colors for the two modes: lattice is dark, ledger is light. Opacity is applied with globalAlpha at draw time,
 * so every color here is opaque and no rgba strings are built per frame.
 * The background is a left-to-right `gradient` (ledger: Petal Air, lattice: Northern Night); `bg` is its middle, for
 * small solid fills like label pills. Cards take the gradient's color where they sit, mixed `cardMix` of the way toward
 * white, so they read as frosted glass over it (see render.js cardFillAt).
 */
export const THEMES = {
  ledger: {
    name: "ledger",
    bg: "#dfd5df",
    gradient: ["#e9b7ce", "#d3f3f1"],
    cardMix: 0.62,
    ink: "#111111",
    accent: "#c2417a",
    border: 0.42,
    text: 0.86,
    label: 0.6,
    outline: 0.5,
    clusterInk: true,
    cardMark: "none",
    grid: true,
    clusters: { mint: "#1f8a5c", blue: "#2f62d6", amber: "#b7791f", violet: "#7b4fd6", rose: "#c2417a", cyan: "#0e8a9c" },
  },
  lattice: {
    name: "lattice",
    bg: "#172a3b",
    gradient: ["#101828", "#1f3b4d"],
    cardMix: 0.05,
    ink: "#e8ecf2",
    accent: "#ff7a9a",
    border: 0.26,
    text: 0.78,
    label: 0.5,
    outline: 0.5,
    clusterInk: true,
    cardMark: "bar",
    grid: true,
    clusters: { mint: "#4fd1a0", blue: "#5b9dff", amber: "#f5b942", violet: "#a78bfa", rose: "#f472b6", cyan: "#38d3e0" },
  },
}

/** Each theme's own gradient, before any changes from the color wheel. */
export const DEFAULT_GRADIENTS = Object.fromEntries(Object.entries(THEMES).map(([name, theme]) => [name, [...theme.gradient]]))
export const GRADIENTS_KEY = "loose-threads:gradients"

/** Sets a theme's gradient (and `bg`, its middle). The desktop popup reads the same saved colors (capture.html). */
export function setGradient(theme, stops) {
  theme.gradient = [...stops]
  theme.bg = mixHex(stops[0], stops[1], 0.5)
}

/** Restores saved gradients from the color wheel. */
export function loadGradients() {
  try {
    const saved = JSON.parse(localStorage.getItem(GRADIENTS_KEY)) ?? {}
    for (const [name, stops] of Object.entries(saved)) if (THEMES[name] && stops?.length === 2) setGradient(THEMES[name], stops)
  } catch {}
}

export function saveGradients() {
  try {
    const custom = Object.fromEntries(Object.entries(THEMES).filter(([name, t]) => t.gradient.join() !== DEFAULT_GRADIENTS[name].join()).map(([name, t]) => [name, t.gradient]))
    localStorage.setItem(GRADIENTS_KEY, JSON.stringify(custom))
  } catch {}
}
