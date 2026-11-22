/**
 * The main thread's side of the worker: asks for embeddings and clusterings, and reports model status.
 * `onStatus` gets { stage: "loading" | "downloading" | "ready" | "error", progress?, message? }.
 */
export function createMeaning({ onStatus, onEmbedded }) {
  /** A fresh address each load, so the browser never runs a cached copy of an older worker. */
  const worker = new Worker(new URL(`./worker.js?v=${Date.now()}`, import.meta.url), { type: "module" })
  const pending = new Map()
  let nextRequest = 1

  worker.onmessage = ({ data }) => {
    if (data.type === "status") onStatus(data)
    if (data.type === "embedded") onEmbedded(data.id, data.vector, data.words)
    if (data.type === "clustered") settle(data.requestId, { labels: data.labels, links: data.links })
    if (data.type === "named") settle(data.requestId, data.word)
  }
  worker.onerror = (event) => onStatus({ stage: "error", message: event.message })

  return {
    embed: (id, text) => worker.postMessage({ type: "embed", id, text }),
    /** Resolves to { labels, links }: one label per vector (a cluster index, or -1 for noise), and [i, j, similarity] pairs. */
    cluster: (vectors, algorithm) => request({ type: "cluster", vectors, algorithm }),
    /** Resolves to the word among `words` whose meaning is closest to the average of `vectors`. */
    name: (words, vectors) => request({ type: "name", words, vectors }),
  }

  function request(message) {
    const requestId = nextRequest++
    worker.postMessage({ ...message, requestId })
    return new Promise((resolve) => pending.set(requestId, resolve))
  }

  function settle(requestId, value) {
    pending.get(requestId)?.(value)
    pending.delete(requestId)
  }
}
