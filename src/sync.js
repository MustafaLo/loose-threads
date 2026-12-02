import { EXPORT_FOLDER } from "./export.js"
import { canSync, syncChooseFolder, syncStatus, syncStop, syncWrite } from "./platform.js"

/** Changes are written this long after the board stops changing. */
const SYNC_DEBOUNCE_MS = 2500
/** What was last written, as { note name: hash }, so only changed notes are rewritten and deleted thoughts' notes removed. */
const WRITTEN_KEY = "loose-threads:sync:written"

/**
 * One-way Obsidian sync: the board, as a note per thought (export.js obsidianFiles), kept up to date in a
 * "Loose Threads" folder of a vault you pick. Notes it didn't write are never touched; edits to its own notes are
 * overwritten on the next change.
 * `files()` returns the notes for the board as it is now; `onState(state, folder)` reports
 * "unsupported" | "off" | "on" | "syncing" | "needs-permission" | "error".
 */
export function createSync({ files, onState }) {
  let state = canSync ? "off" : "unsupported"
  let folder
  let timer
  let isWriting = false
  let isQueued = false
  const set = (next, message) => {
    state = next
    onState(state, folder, message)
  }

  return { init, start, changeFolder, stop, syncNow, schedule, get state() { return state } }

  async function init() {
    if (!canSync) return set("unsupported")
    const status = await syncStatus().catch(() => ({}))
    folder = status.folder
    if (!folder) return set("off")
    set(status.needsPermission ? "needs-permission" : "on")
    if (!status.needsPermission) schedule(0)
  }

  /** From a click: picks the vault (or re-allows it in the browser), then writes everything. */
  async function start() {
    if (state === "needs-permission") {
      const status = await syncStatus({ allow: true })
      if (status.needsPermission) return set("needs-permission")
      set("on")
      return syncNow()
    }
    return changeFolder()
  }

  async function changeFolder() {
    const picked = await syncChooseFolder()
    if (!picked) return
    folder = picked
    remember({})
    set("on")
    await syncNow()
  }

  async function stop() {
    clearTimeout(timer)
    await syncStop()
    folder = undefined
    remember({})
    set("off")
  }

  function schedule(delay = SYNC_DEBOUNCE_MS) {
    if (state !== "on" && state !== "error") return
    clearTimeout(timer)
    timer = setTimeout(syncNow, delay)
  }

  async function syncNow() {
    clearTimeout(timer)
    if (state !== "on" && state !== "error" && state !== "syncing") return
    if (isWriting) return void (isQueued = true)
    const notes = files()
    const before = written()
    const after = Object.fromEntries(notes.map((n) => [n.name, hash(n.text)]))
    const changed = notes.filter((n) => before[n.name] !== after[n.name])
    const remove = Object.keys(before).filter((name) => !(name in after))
    if (!changed.length && !remove.length) return state === "error" && set("on")
    isWriting = true
    set("syncing")
    try {
      await syncWrite({ folder: EXPORT_FOLDER, files: changed, remove })
      remember(after)
      set("on")
    } catch (error) {
      console.warn("obsidian sync failed", error)
      const status = await syncStatus().catch(() => ({}))
      if (status.needsPermission) set("needs-permission")
      else set("error", String(error.message ?? error))
    } finally {
      isWriting = false
      if (isQueued) (isQueued = false), schedule()
    }
  }
}

function written() {
  try {
    return JSON.parse(localStorage.getItem(WRITTEN_KEY)) ?? {}
  } catch {
    return {}
  }
}

function remember(map) {
  try {
    localStorage.setItem(WRITTEN_KEY, JSON.stringify(map))
  } catch {}
}

/** A short fingerprint of a note's text (FNV-1a), enough to tell whether it changed. */
function hash(text) {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  return (h >>> 0).toString(36)
}
