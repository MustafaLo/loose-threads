# Thought Drifts

A blank, infinite canvas for thinking. Type a thought anywhere and it drifts toward the thoughts it is related to. Clusters form, get names, and re-form as you add more. Select a few thoughts in a cluster and press **embed** to watch, word by word, why the model thinks they connect.

Everything runs in the browser, with no server-side code. An API key is only needed for LLM cluster names, and it stays in your browser.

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
- **Long thoughts** show 3 lines; click the small icon in a card's corner to expand it, and click it again or press **Esc** to collapse.
- The **sun/moon** button switches between dark and light (it follows your system setting until you choose), the **speaker** mutes sounds, and **?** opens the help. **0** resets the view.
- The **agglomerative** button toggles the clustering algorithm between agglomerative (default) and HDBSCAN.
- **names** opens the cluster-naming settings: paste a Cohere API key to have clusters named by an LLM (see below), or switch it off.
- **clear** empties the board. Add `?reset` to the address to bring back the sample thoughts.

## How it works

| Piece | Where | What it does |
|---|---|---|
| Embeddings | `src/meaning/worker.js` | Runs [bge-small-en-v1.5](https://huggingface.co/Xenova/bge-small-en-v1.5) with [transformers.js](https://github.com/huggingface/transformers.js) in a Web Worker. One run per thought gives a sentence vector (the `[CLS]` token) and one vector per word (its word pieces averaged). |
| Centering | `src/meaning/center.js`, `reference.js` | Raw embeddings all share a large "short English text" part, so every comparison first subtracts an average: a fixed reference (built from 770 varied casual sentences) blended with the board's own average as the board grows. |
| Clustering | `src/meaning/agglomerative.js`, `hdbscan.js` | Groups the centered sentence vectors from scratch on every change: agglomerative by default (merging while groups average 0.14+ similarity), with a check that drops members below 0.1. `src/meaning/clusters.js` keeps cluster identity, names and colors stable between runs. |
| Naming | `src/meaning/namer.js` | With a Cohere key, a small model (`command-r7b-12-2024`) gives clusters short evocative names. A cluster is named when it forms and renamed only when about a third of its members change; requests wait 3 s for the board to settle, batch all clusters into one call, go out at most every 10 s, and are cached by member set. The prompt is `SYSTEM_PROMPT` in that file. Without a key, a stand-in picks a word from the notes. |
| Layout | `src/thoughts.js` `layout` | Force layout: similar thoughts pull together, each cluster gathers toward its middle, and clusters push apart into islands. |
| Explanation | `src/explain/explain.js` | The in-canvas word grid: per-pair strips, the parallel wave, one-to-one picking, shared themes and the key-word underlines. |
| Rendering | `src/render.js`, `src/boundary.js` | One canvas and one `requestAnimationFrame` loop, with time-based easing so motion is the same at any frame rate. |
| Saving | `src/storage.js` | The board (text, positions, sentence vectors, key words) is saved in `localStorage`. Word vectors are recomputed on load. |

### Credits

- Sound engine adapted from [Spaceship](https://github.com/chuanqisun/spaceship) (MIT): synthesized clicks, blips and a small-room reverb, in `src/sound/`. Audition every sound at `/tools/soundboard.html`.
- Click samples from [Mixkit](https://mixkit.co/free-sound-effects/) (Mixkit Sound Effects Free License), in `sounds/`.
- Icons from [Lucide](https://lucide.dev) (ISC license).

### Rebuilding the reference

`src/meaning/reference.js` holds the averages subtracted in centering. To rebuild it (for example after changing the model), open http://localhost:5183/tools/build-reference.html with the dev server running and save its output over that file. It fetches its dataset lines from the Hugging Face datasets server at build time (Synthetic-Persona-Chat and DailyDialog) and adds `tools/reference-thoughts.txt`; only the resulting averages are kept in the repo.

### Debugging from the console

- `drift.similarities()` lists every pair of thoughts, most similar first.
- `drift.debug.isFrozen = true` stops the clock, and `drift.advance(2)` then steps two seconds ahead.
- `drift.debug.fakeWords = true` makes embed use rigged word vectors from `src/explain/fake-vectors.js`.
