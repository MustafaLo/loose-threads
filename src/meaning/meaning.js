/**
 * The main thread's side of the worker: asks for embeddings and reports model status.
 * `onStatus` gets { stage: "loading" | "downloading" | "ready" | "error", progress?, message? }.
 */
export function createMeaning({ onStatus, onEmbedded }) {
  /** A fresh address each load, so the browser never runs a cached copy of an older worker. */
  const worker = new Worker(new URL(`./worker.js?v=${Date.now()}`, import.meta.url), { type: "module" })
  worker.onmessage = ({ data }) => {
    if (data.type === "status") onStatus(data)
    if (data.type === "embedded") onEmbedded(data.id, data.vector, data.words, data.tokens)
  }
  // A module that fails to load (often a stale cached copy of one of the worker's imports) gives no message.
  worker.onerror = (event) => onStatus({ stage: "error", message: event.message || "the model's code failed to load; empty the cache and reload (serve.py turns caching off)" })

  return {
    embed: (id, text) => worker.postMessage({ type: "embed", id, text }),
  }
}
