import { MODEL_ID } from "./meaning/model.js"

const KEY = "loose-threads:board:v1"

/**
 * The board lives in this browser's localStorage: each thought's text, resting position, embedding and the day it was
 * written, plus the link checker's grades (see links.js), so nothing is checked twice.
 * Embeddings are stored as base64 Float32 so a reload never re-runs the model. Clusters are not stored;
 * they are recomputed from the embeddings on load. Embeddings saved by a different model (see MODEL_ID) are dropped,
 * so those thoughts are read again on load.
 */
export function loadBoard() {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return
    const board = JSON.parse(raw)
    const isSameModel = board.model === MODEL_ID
    return {
      ...board,
      thoughts: board.thoughts.map((t) => ({ ...t, vector: t.vector && isSameModel ? decodeVector(t.vector) : null })),
    }
  } catch {
    return
  }
}

export function saveBoard(thoughts, camera, links, groups, settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(boardSnapshot(thoughts, camera, links, groups, settings)))
  } catch {}
}

/** The board as saved; also what a backup file holds. `settings` travel with the board, like { demo }. */
export function boardSnapshot(thoughts, camera, links, groups, settings = {}) {
  return {
    app: "loose-threads",
    model: MODEL_ID,
    ...settings,
    camera: { x: camera.x, y: camera.y, scale: camera.scale },
    links,
    groups,
    thoughts: thoughts.map((t) => ({
      id: t.id,
      text: t.text,
      x: Math.round(t.homeX),
      y: Math.round(t.homeY),
      vector: t.vector ? encodeVector(t.vector) : null,
      createdAt: t.createdAt ?? undefined,
    })),
  }
}

/** Replaces the saved board with a backup file's text and returns how many thoughts it holds; throws if it isn't a backup. */
export function replaceBoard(text) {
  const board = JSON.parse(text)
  const isBackup = Array.isArray(board?.thoughts) && board.thoughts.every((t) => Number.isFinite(t.id) && typeof t.text === "string")
  if (!isBackup) throw new Error("not a Loose Threads backup")
  localStorage.setItem(KEY, JSON.stringify(board))
  return board.thoughts.length
}

export function clearBoard() {
  try {
    localStorage.removeItem(KEY)
  } catch {}
}

function encodeVector(vector) {
  const bytes = new Uint8Array(new Float32Array(vector).buffer)
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function decodeVector(text) {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new Float32Array(bytes.buffer)
}
