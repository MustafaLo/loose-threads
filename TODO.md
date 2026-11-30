# To do

## Threads (built)
- Done: clusters and names replaced by checked threads (links.js, meaning/checker.js), focus zoom with strength labels, the hand-drawn loop around a focused thought and its links, dates on cards.
- Groq's free tier allows qwen3.8-27b 1,000 output tokens a minute, so checks are paced ~10 s apart; a backlog (an old board being checked for the first time) delays a new post's check. Consider batching, or skipping clear-cut candidates.
- Maybe: re-check pairs later when a thought is edited (thoughts can't be edited yet).
- Strength labels can crowd when linked cards sit close together.
- Tune the layout forces (LAYOUT in thoughts.js) on a real board: spacing vs keeping linked thoughts close.
- Possibly: a free in-browser checker (WebLLM) for no-key use.

## Long thoughts
- Done: cards collapse to 3 lines with an expand icon.
- Maybe save expanded state across reloads.

## Help page
- Help overlay now describes threads and focus; rewrite it in your own words.

## Sound
- Tune levels and character by ear on /tools/soundboard.html.

## Capturing thoughts
- A keyboard shortcut (for example ⌘⇧ plus a key) that opens the writing line at the cursor, or the middle of the view, without clicking empty space first. Works while the site is open and focused.
- Later: a global hotkey to capture a thought from anywhere on the computer (needs a desktop app shell).

## Interface
- In the post animation, numbers briefly crowd near the card's right side and pass over the [CLS] tag.

## Meaning
- nomic takes about 0.3 s per thought (bge-small took tens of ms), and every load re-reads all thoughts for their word vectors. Fine at 13 thoughts (about 4 s, in the background); at 100+ consider saving word vectors or reading them only when needed.
- Optional and experimental: let ideas influence each other by re-reading short or ambiguous thoughts once, with the board as context.
- Check layout and similarity speed at hundreds of thoughts: both compare every pair.

## Later
- Export thoughts to Notion or Obsidian, or keep them in constant sync. Not a current priority.
- Add the animation demo pages to the repo.
