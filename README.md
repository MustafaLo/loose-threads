# Loose Threads

A place to throw down loose thoughts and watch them find each other.

![A group of related thoughts on the Loose Threads board](docs/screenshot.png)

Write a thought anywhere on an endless board. Loose Threads reads what it means and threads it to the earlier thoughts it's really related to. Related thoughts drift together and unrelated ones stay apart, so patterns you didn't plan show up on their own. When a cluster gets tight enough, it gets a name.

**[Try it in your browser →](https://mustafalo.github.io/loose-threads/)**

## How it works

- **Meaning, on your machine.** Each thought is turned into an embedding ([nomic-embed-text v1.5](https://huggingface.co/nomic-ai/nomic-embed-text-v1.5)) right in the browser. The model downloads once, on your first visit.
- **Threads, checked by an LLM.** A new thought's 20 closest thoughts by meaning are sent to an LLM, which keeps only the ones that are really related, as clearly or loosely related. Bring a free key from Groq, Gemini or Cohere, or turn checking off and use meaning alone.
- **Groups.** Tight clusters of thoughts are named automatically.
- **Search.** ⌥K finds thoughts by meaning and by words.
- **Yours.** The board lives in your browser. Export it as JSON or CSV, or sync it to an Obsidian vault as a note per thought.

## Run it locally

```bash
python3 serve.py
```

Then open http://localhost:5183. There's no build step: it's plain HTML and JavaScript modules.

## License

[MIT](LICENSE)
