# Thought Drifts

A blank, infinite canvas for thinking. Type a thought anywhere and it reaches out to the thoughts it relates to. Threads connect it to the ones that are really related, linked thoughts drift together, and unrelated ones stay apart. Click a thought to zoom in on it and its threads.

Everything runs in the browser, with no server-side code. Thoughts are compared by meaning locally; an LLM (Groq or Cohere, with your own key) then checks each new thought's closest matches and keeps only the real links. The key stays in your browser.

## Run it

```bash
python3 serve.py
```

Then open http://localhost:5183. Opening `index.html` straight from disk will not work, because browsers block modules and workers loaded from files.

On first load the embedding model downloads, about 137 MB. The browser caches it after that.

## Using it

- **Click** empty space to write a thought, then press **Enter**. It reads itself (its numbers orbit the card), reaches out to its 20 closest thoughts, and keeps the ones the checker approves as threads.
- **Hover** a thought to see its threads; **click** it to zoom in. Each thread shows its strength, like **94 clearly related**: the checker's verdict, and how close the two are compared with every other pair on the board (closer than 94% of pairs). The hand-drawn loop wraps the thought and its links. **Esc** or clicking empty space zooms back out.
- **Drag** a card to move it, drag empty space to pan, and **scroll** to zoom.
- **Delete** removes the focused thought.
- **Long thoughts** show 3 lines; click the small icon in a card's corner to expand it. A focused thought opens fully.
- Each card shows the day it was written, like "Oct 10".
- **links** picks the checker: Groq (default) or Cohere, with a key (each has a link to get one), or off. On the local dev server the key can also come from `.env` (`GROQ_API_KEY` or `COHERE_API_KEY`). With no checker, threads come from meaning alone and show dotted.
- The **sun/moon** button switches between dark and light (it follows your system setting until you choose), the **speaker** mutes sounds, and **?** opens the help. **0** resets the view.
- **clear** empties the board. Add `?reset` to the address to bring back the sample thoughts.

## How it works

| Piece | Where | What it does |
|---|---|---|
| Embeddings | `src/meaning/model.js`, `worker.js` | Runs [nomic-embed-text v1.5](https://huggingface.co/nomic-ai/nomic-embed-text-v1.5) with [transformers.js](https://github.com/huggingface/transformers.js) in a Web Worker. Every text gets the `clustering: ` prefix, which tells the model to group by subject rather than wording. One run per thought gives a sentence vector (the mean of all token vectors, 768 numbers) and one vector per word (its word pieces averaged). |
| Centering | `src/meaning/center.js`, `reference.js` | Raw embeddings all share a large "short English text" part, so every comparison first subtracts an average: a fixed reference (built from 770 varied casual sentences) blended with the board's own average as the board grows. |
| Links | `src/links.js`, `src/meaning/checker.js` | A new thought's 20 most similar earlier thoughts are graded by an LLM (0 unrelated, 1 loosely, 2 clearly related; candidates lettered A, B, C… so answers can't land on the wrong pair). It links to its best 3 approved ones, and later thoughts can link to it. Grades are saved with the board, so nothing is checked twice. Default checker: Groq `qwen/qwen3.8-27b`, paced to the free tier's 1,000 output tokens a minute. Tested in `tools/eval/` (see `eval-comparison.md`): checking raised link accuracy from 72% to 88–94%. |
| Layout | `src/thoughts.js` `layout` | Force layout: similar thoughts pull together gently (except pairs the checker rejected), linked thoughts pull hard, and every thought pushes nearby ones away so the board spreads out. |
| Rendering | `src/render.js`, `src/boundary.js` | One canvas and one `requestAnimationFrame` loop, with time-based easing so motion is the same at any frame rate. |
| Saving | `src/storage.js` | The board (text, positions, sentence vectors, dates, the checker's grades) is saved in `localStorage`. Word vectors are recomputed on load. |

### Credits

- Sound engine adapted from [Spaceship](https://github.com/chuanqisun/spaceship) (MIT): synthesized clicks, blips and a small-room reverb, in `src/sound/`. Audition every sound at `/tools/soundboard.html`.
- Click samples from [Mixkit](https://mixkit.co/free-sound-effects/) (Mixkit Sound Effects Free License), in `sounds/`.
- Icons from [Lucide](https://lucide.dev) (ISC license).

### Rebuilding the reference

`src/meaning/reference.js` holds the averages subtracted in centering, for the current model. To rebuild it (for example after changing the model), open http://localhost:5183/tools/build-reference.html with the dev server running and save its output over that file. It fetches its dataset lines from the Hugging Face datasets server at build time (Synthetic-Persona-Chat and DailyDialog) and adds `tools/reference-thoughts.txt`; only the resulting averages are kept in the repo.

### Debugging from the console

- `drift.similarities()` lists every pair of thoughts, most similar first.
- `drift.debug.isFrozen = true` stops the clock, and `drift.advance(2)` then steps two seconds ahead.
- `drift.focus(id)` focuses a thought (and `drift.focus()` unfocuses); `drift.links.snapshot()` shows the checker's saved grades.
