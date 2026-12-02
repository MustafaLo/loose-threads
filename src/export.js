/**
 * Turns the board into files other apps read. `thoughts` are the board's thoughts; `links` are the threads on screen,
 * [{ a, b, grade, tentative }] (see main.js updateLinks).
 * - Obsidian: one Markdown note per thought, with [[wikilinks]] to its related thoughts, so Obsidian's graph shows the threads.
 * - Notion: one CSV, which Notion's Import → CSV turns into a database (a row per thought).
 */
export const EXPORT_FOLDER = "Loose Threads"

export function obsidianFiles(thoughts, links) {
  const titles = titlesFor(thoughts)
  return thoughts.map((t) => {
    const related = relatedTo(t, links).map(({ other, label }) => `- [[${titles.get(other.id)}]] · ${label}`)
    const lines = ["---", ...(t.createdAt ? [`created: ${day(t.createdAt)}`] : []), "tags: [loose-threads]", "---", "", t.text, ""]
    if (related.length) lines.push("## Related", ...related, "")
    return { name: `${titles.get(t.id)}.md`, text: lines.join("\n") }
  })
}

export function notionCsv(thoughts, links) {
  const titles = titlesFor(thoughts)
  const rows = [["Name", "Thought", "Created", "Related"]]
  for (const t of thoughts) {
    const related = relatedTo(t, links).map(({ other, label }) => `${titles.get(other.id)} (${label})`)
    rows.push([titles.get(t.id), t.text, day(t.createdAt), related.join("; ")])
  }
  return "﻿" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n"
}

/** A thought's linked thoughts, clearly related first. */
function relatedTo(thought, links) {
  return links
    .filter((l) => l.a === thought || l.b === thought)
    .map((l) => ({ other: l.a === thought ? l.b : l.a, grade: l.grade, label: l.tentative ? "maybe related" : l.grade >= 2 ? "clearly related" : "loosely related" }))
    .sort((x, y) => y.grade - x.grade)
}

/** A short, file-safe, unique title per thought: its first words. */
function titlesFor(thoughts) {
  const used = new Set()
  const titles = new Map()
  for (const t of thoughts) {
    const words = t.text.replace(/[\\/:*?"<>|#^[\]\n\r\t]+/g, " ").trim().split(/\s+/)
    let base = ""
    for (const word of words) {
      if (base && (base + " " + word).length > 48) break
      base = base ? `${base} ${word}` : word
    }
    base = base.slice(0, 48).replace(/^[.\s]+|[.,;:!?\s-]+$/g, "") || "thought"
    let title = base
    for (let n = 2; used.has(title.toLowerCase()); n++) title = `${base} ${n}`
    used.add(title.toLowerCase())
    titles.set(t.id, title)
  }
  return titles
}

/** YYYY-MM-DD in local time; thoughts from before dates were kept have none. */
function day(createdAt) {
  if (!createdAt) return ""
  const d = new Date(createdAt)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

function csvCell(value) {
  const text = String(value ?? "")
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}
