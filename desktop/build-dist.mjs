// Builds dist/, the only folder the desktop app bundles, from the same files the browser version serves.
// It copies an explicit list, so nothing else in the project (.env above all, but also tools/ and demos/) can end up in
// the app. Edit the browser files at the project root, never dist/: this script replaces it on every build.
// With --site it builds _site/ at the project root instead: the website (GitHub Pages), without the desktop-only files.
import { cpSync, existsSync, readdirSync, rmSync, statSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, "..")
const isSite = process.argv.includes("--site")
const dist = isSite ? join(root, "_site") : join(here, "dist")

/** [from (project root), to (dist), desktop only] */
const COPY = [
  ["index.html", "index.html"],
  ["src", "src"],
  ["sounds", "sounds"],
  ["assets", "assets"],
  ["desktop/capture.html", "capture.html", true],
]

rmSync(dist, { recursive: true, force: true })
for (const [from, to, isDesktopOnly] of COPY) if (!(isSite && isDesktopOnly)) cpSync(join(root, from), join(dist, to), { recursive: true, filter: (path) => !/(^|\/)\.[^/]*$/.test(relative(root, path)) })

const files = walk(dist)
const secrets = files.filter((f) => /(^|\/)\.env/.test(f))
if (secrets.length) throw new Error(`refusing to build: ${secrets.join(", ")} would be bundled`)
console.log(`${relative(root, dist)}/: ${files.length} files`)

function walk(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? walk(path) : [relative(dist, path)]
  })
}
