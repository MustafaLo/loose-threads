# To do

## Long thoughts
- Done: cards collapse to 3 lines with an expand icon; the embed grid picks each thought's 7 most central words.
- Maybe save expanded state across reloads.
- Thread rings (threads.js) can still draw on a word whose line is hidden; skip them when lineReveal(thought, box.line) is 0.

## Help page
- Write the real content for the help overlay (index.html, dialog#help); it has placeholder sections now.

## Sound
- Tune levels and character by ear on /tools/soundboard.html.

## Cluster names
- Done: LLM names via Cohere (src/meaning/namer.js). Tune the prompt and the rename threshold after real use.
- Names stay automatic: users do not rename clusters, so an LLM rename never overwrites a user's name.
- Show a cluster's name only while the cursor is inside its boundary, instead of always.
- Maybe: an occasional refresh for clusters that drift slowly without crossing the rename threshold.

## Capturing thoughts
- A keyboard shortcut (for example ⌘⇧ plus a key) that opens the writing line at the cursor, or the middle of the view, without clicking empty space first. Works while the site is open and focused.
- Later: a global hotkey to capture a thought from anywhere on the computer (needs a desktop app shell).

## Interface
- Check contrast of the cluster colors on light mode.
- In the post animation, numbers briefly crowd near the card's right side and pass over the [CLS] tag.

## Meaning
- Optional and experimental: let ideas influence each other by re-reading short or ambiguous thoughts once, with the board as context.
- Check clustering and layout speed at hundreds of thoughts. Agglomerative clustering compares every group pair on every pass.

## Embed and the grid
- Test with 4–8 real thoughts at once.
- Zoom is blocked while the grid is open, and thoughts from different clusters cannot be embedded together.
- Rethink or drop the "embeddings view" now that posting shows a thought's numbers.

## Later
- Export thoughts to Notion or Obsidian, or keep them in constant sync. Not a current priority.
- Add the animation demo pages to the repo.
