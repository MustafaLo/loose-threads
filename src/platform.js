/**
 * The few things the browser and the desktop app (desktop/, Tauri) do differently: saving and opening files, and the
 * desktop's quick-entry popup. Everything else is the same code in both.
 * In the desktop app the Rust side shows the save/open panels and does the writing (desktop/src-tauri/src/lib.rs), so
 * the page can only write where you pointed it.
 */
const tauri = window.__TAURI__

export const isDesktop = Boolean(tauri)
if (isDesktop) document.documentElement.dataset.desktop = ""

/** Asks where to save one text file, then writes it. Resolves to true when saved, false when cancelled. */
export async function saveFile({ name, text, mime, description }) {
  const extension = name.split(".").pop()
  if (isDesktop) return Boolean(await tauri.core.invoke("save_file", { name, contents: text, filterName: description, extensions: [extension] }))
  if (window.showSaveFilePicker) {
    try {
      const handle = await showSaveFilePicker({ suggestedName: name, id: "loose-threads", types: [{ description, accept: { [mime]: [`.${extension}`] } }] })
      const writable = await handle.createWritable()
      await writable.write(text)
      await writable.close()
      return true
    } catch (error) {
      if (error.name === "AbortError") return false
      throw error
    }
  }
  download(name, new Blob([text], { type: mime }))
  return true
}

/**
 * Obsidian sync's folder: the vault you picked, remembered across launches (desktop: by the app; Chrome and Edge: as a
 * folder handle in IndexedDB). Safari and Firefox can't write to folders, so there's no sync there.
 */
export const canSync = isDesktop || Boolean(window.showDirectoryPicker)

/** Asks for the vault; resolves to its name, or undefined when cancelled. */
export async function syncChooseFolder() {
  if (isDesktop) return (await tauri.core.invoke("sync_choose_folder")) ?? undefined
  let handle
  try {
    handle = await showDirectoryPicker({ id: "loose-threads-vault", mode: "readwrite" })
  } catch (error) {
    if (error.name === "AbortError") return
    throw error
  }
  await handleStore("put", handle)
  return handle.name || "your folder"
}

/**
 * The vault's name if sync is on, and whether the browser needs you to allow it again (Chrome forgets the permission
 * when it restarts; `allow` asks again, and must run from a click).
 */
export async function syncStatus({ allow = false } = {}) {
  if (isDesktop) return { folder: (await tauri.core.invoke("sync_status")) ?? undefined, needsPermission: false }
  const handle = await handleStore("get")
  if (!handle) return { folder: undefined, needsPermission: false }
  let permission = await handle.queryPermission({ mode: "readwrite" })
  if (permission !== "granted" && allow) permission = await handle.requestPermission({ mode: "readwrite" })
  return { folder: handle.name || "your folder", needsPermission: permission !== "granted" }
}

/** Writes `files` ([{ name, text }]) into `folder` inside the vault, and deletes the notes named in `remove`. */
export async function syncWrite({ folder, files, remove }) {
  if (isDesktop) return tauri.core.invoke("sync_write", { folder, files, remove })
  const handle = await handleStore("get")
  if (!handle) throw new Error("Obsidian sync is off")
  const dir = await handle.getDirectoryHandle(folder, { create: true })
  for (const file of files) {
    const writable = await (await dir.getFileHandle(file.name, { create: true })).createWritable()
    await writable.write(file.text)
    await writable.close()
  }
  for (const name of remove) await dir.removeEntry(name).catch(() => {})
}

/** Turns sync off; notes already written stay in the vault. */
export async function syncStop() {
  if (isDesktop) return tauri.core.invoke("sync_stop")
  await handleStore("delete")
}

/** Keeps the browser's vault handle in IndexedDB, the only place a folder handle survives a reload. */
function handleStore(action, handle) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("loose-threads", 1)
    open.onupgradeneeded = () => open.result.createObjectStore("sync")
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const store = open.result.transaction("sync", action === "get" ? "readonly" : "readwrite").objectStore("sync")
      const request = action === "put" ? store.put(handle, "vault") : action === "get" ? store.get("vault") : store.delete("vault")
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    }
  })
}

/** Asks for a file and resolves to its text, or undefined when cancelled. */
export async function openFile({ extensions }) {
  if (isDesktop) return (await tauri.core.invoke("open_file", { extensions })) ?? undefined
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement("input"), { type: "file", accept: extensions.map((e) => `.${e}`).join(",") })
    input.addEventListener("change", () => (input.files[0] ? input.files[0].text().then(resolve) : resolve()))
    input.addEventListener("cancel", () => resolve())
    input.click()
  })
}

/** Desktop only: `handle(text)` runs for each thought typed into the quick-entry popup (⌥Space). */
export function onCapture(handle) {
  if (isDesktop) tauri.event.listen("capture", (event) => handle(String(event.payload ?? "")))
}

function download(name, blob) {
  const url = URL.createObjectURL(blob)
  const a = Object.assign(document.createElement("a"), { href: url, download: name })
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
