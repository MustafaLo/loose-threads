const KEY = "thought-drifts:board:v1"

/**
 * The board lives in this browser's localStorage: each thought's text, resting position, embedding and underlined key word.
 * Embeddings are stored as base64 Float32 so a reload never re-runs the model. Clusters are not stored;
 * they are recomputed from the embeddings on load.
 */
export function loadBoard() {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return
    const board = JSON.parse(raw)
    return {
      ...board,
      thoughts: board.thoughts.map((t) => ({ ...t, vector: t.vector ? decodeVector(t.vector) : null })),
    }
  } catch {
    return
  }
}

export function saveBoard(thoughts, camera) {
  try {
    const board = {
      camera: { x: camera.x, y: camera.y, scale: camera.scale },
      thoughts: thoughts.map((t) => ({
        id: t.id,
        text: t.text,
        x: Math.round(t.homeX),
        y: Math.round(t.homeY),
        vector: t.vector ? encodeVector(t.vector) : null,
        keyWord: t.keyWord ? { word: t.keyWord.word, colorKey: t.keyWord.colorKey, at: t.keyWord.at } : undefined,
      })),
    }
    localStorage.setItem(KEY, JSON.stringify(board))
  } catch {}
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
