/**
 * The app was called Thought Drifts, and saved everything under "thought-drifts:" keys. This copies them to the
 * "loose-threads:" keys once, before any other module reads them (main.js imports it first). The Obsidian sync's
 * record of written notes is dropped, since sync now writes to a "Loose Threads" folder and must write every note there.
 */
const OLD = "thought-drifts:"
const NEW = "loose-threads:"

try {
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(OLD)) continue
    const renamed = NEW + key.slice(OLD.length)
    if (key !== `${OLD}sync:written` && localStorage.getItem(renamed) === null) localStorage.setItem(renamed, localStorage.getItem(key))
    localStorage.removeItem(key)
  }
} catch {}
