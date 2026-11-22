# Thought Drifts

A blank, infinite canvas for thinking. Type a thought anywhere and it drifts toward the thoughts it is related to. Clusters form, get names, and re-form as you add more. Select a few thoughts in a cluster and press **embed** to watch, word by word, why the model thinks they connect.

Everything runs in the browser: no server-side code and no API keys.

## Run it

```bash
python3 serve.py
```

Then open http://localhost:5183. Opening `index.html` straight from disk will not work, because browsers block modules and workers loaded from files.

On first load the embedding model downloads, about 34 MB. The browser caches it after that.

## Using it

- **Click** empty space to write a thought, then press **Enter**.
- **Drag** empty space to pan, and **scroll** to zoom.
- **Drag** a card to move it.
- **Click** a card to select it. **Delete** removes the selected cards.
- **Hover** a cluster to see its hand-drawn outline.
- **Embed (E)**: select 2+ thoughts in one cluster and press embed. A grid multiplies every word of each thought against every word of the others and picks the strongest links. Each thought's strongest linking word stays underlined for 20 minutes. Hover any cell to read its score. Click outside the grid or press **Esc** to close it.
- **1 / 2 / 3** switch between the signal, ledger and lattice styles. **0** resets the view.
- The **hdbscan** button toggles the clustering algorithm between HDBSCAN and agglomerative.
- **clear** empties the board. Add `?reset` to the address to bring back the sample thoughts.

## How it works

| Piece | Where | What it does |
|---|---|---|
| Embeddings | `src/meaning/worker.js` | Runs [bge-small-en-v1.5](https://huggingface.co/Xenova/bge-small-en-v1.5) with [transformers.js](https://github.com/huggingface/transformers.js) in a Web Worker. One run per thought gives a sentence vector (the `[CLS]` token) and one vector per word (its word pieces averaged). |
| Centering | `worker.js` `centered`, `src/explain/word-space.js` | Subtracts the board's average vector, so similarity reflects what sets thoughts or words apart rather than the direction every sentence shares. |
| Clustering | `src/meaning/hdbscan.js`, `agglomerative.js` | Groups the centered sentence vectors from scratch on every change. `src/meaning/clusters.js` keeps cluster identity, names and colors stable between runs. |
| Layout | `src/thoughts.js` `layout` | Force layout: similar thoughts pull together, each cluster gathers toward its middle, and clusters push apart into islands. |
| Explanation | `src/explain/explain.js` | The in-canvas word grid: per-pair strips, the parallel wave, one-to-one picking, shared themes and the key-word underlines. |
| Rendering | `src/render.js`, `src/boundary.js` | One canvas and one `requestAnimationFrame` loop, with time-based easing so motion is the same at any frame rate. |
| Saving | `src/storage.js` | The board (text, positions, sentence vectors, key words) is saved in `localStorage`. Word vectors are recomputed on load. |

### Debugging from the console

- `drift.similarities()` lists every pair of thoughts, most similar first.
- `drift.debug.isFrozen = true` stops the clock, and `drift.advance(2)` then steps two seconds ahead.
- `drift.debug.fakeWords = true` makes embed use rigged word vectors from `src/explain/fake-vectors.js`.
