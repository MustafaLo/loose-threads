/**
 * Canvas colors for the two modes: lattice is dark, ledger is light. Opacity is applied with globalAlpha at draw time,
 * so every color here is opaque and no rgba strings are built per frame.
 */
export const THEMES = {
  ledger: {
    name: "ledger",
    bg: "#f2f1ec",
    ink: "#111111",
    cardFill: "#f7f6f2",
    accent: "#e8402a",
    border: 0.42,
    text: 0.86,
    label: 0.6,
    outline: 0.5,
    clusterInk: true,
    cardMark: "none",
    grid: false,
    clusters: { mint: "#1f8a5c", blue: "#2f62d6", amber: "#b7791f", violet: "#7b4fd6", rose: "#c2417a", cyan: "#0e8a9c" },
  },
  lattice: {
    name: "lattice",
    bg: "#07080a",
    ink: "#e8ecf2",
    cardFill: "#0b0d10",
    accent: "#ff3b3b",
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
