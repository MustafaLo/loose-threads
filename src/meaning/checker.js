/**
 * The link checker: given a new note and its closest notes by embedding, an LLM grades each candidate
 * 0 (unrelated), 1 (loosely related) or 2 (clearly related). Candidates are lettered A, B, C… and the reply maps
 * letters to grades, so an answer can never land on the wrong pair.
 * Tested in tools/eval: with Cohere command-a this raised link accuracy from 72% to 88–94% on 120 test notes.
 * qwen3.8-27b on Groq agreed with command-a on approve vs reject for 87% of 240 pairs, at about 0.6 s per check.
 * `gapMs` paces checks to the provider's free tier: Groq allows this model 1,000 output tokens a minute, and a reply
 * is capped at about 8 tokens per candidate, so one check every ~10 s stays under it.
 */
export const CHECKERS = {
  groq: {
    label: "Groq",
    model: "qwen/qwen3.8-27b",
    link: "https://console.groq.com/keys",
    url: "https://api.groq.com/openai/v1/chat/completions",
    envKey: "GROQ_API_KEY",
    gapMs: 10000,
  },
  cohere: {
    label: "Cohere",
    model: "command-a-03-2025",
    link: "https://dashboard.cohere.com/api-keys",
    url: "https://api.cohere.com/v2/chat",
    envKey: "COHERE_API_KEY",
    gapMs: 3200,
  },
}

const SYSTEM_PROMPT =
  'You judge whether short personal notes are about related things. Judge by subject matter, not by shared words, sentence shape or tone. Grade each lettered candidate against the new note: 0 = unrelated, 1 = loosely related, 2 = clearly related. Do not grade the new note itself. Reply with only JSON mapping each candidate letter to its grade, for example {"A": 0, "B": 2}.'

/**
 * Grades `candidates` (texts) against `note` (text). Resolves to one grade per candidate, or null for any it could not
 * read. Rejects with `error.status` set on HTTP errors, and `error.retryAfter` (seconds) when rate limited.
 */
export async function grade(checker, key, note, candidates) {
  const letters = candidates.map((_, i) => String.fromCharCode(65 + i))
  const user = `New note: ${note}\n\nCandidates:\n${candidates.map((c, i) => `${letters[i]}. ${c}`).join("\n")}`
  const spec = CHECKERS[checker]
  const response = await fetch(spec.url, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: spec.model,
      temperature: 0,
      max_tokens: 24 + candidates.length * 8,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: user },
      ],
    }),
  })
  if (!response.ok) {
    const body = await response.text()
    const error = new Error(`${spec.label} ${response.status}: ${body.slice(0, 300)}`)
    error.status = response.status
    error.retryAfter = Number(response.headers.get("retry-after")) || Number(body.match(/try again in ([\d.]+)s/)?.[1]) || undefined
    throw error
  }
  const data = await response.json()
  const text = checker === "cohere" ? data.message?.content?.find((p) => p.type === "text")?.text : data.choices?.[0]?.message?.content
  let reply = {}
  try {
    reply = JSON.parse(text ?? "{}")
  } catch {}
  return letters.map((l) => {
    const g = Number(reply[l])
    return Number.isFinite(g) && reply[l] !== null && reply[l] !== "" ? Math.max(0, Math.min(2, Math.round(g))) : null
  })
}

/**
 * The key for `checker`: one saved in this browser, or else, on the local dev server (serve.py), the one in the
 * project's .env. Resolves to "" when there is none.
 */
export async function keyFor(checker, savedKey) {
  if (savedKey) return savedKey
  try {
    const response = await fetch("/.env", { cache: "no-store" })
    if (!response.ok) return ""
    const match = (await response.text()).match(new RegExp(`^\\s*${CHECKERS[checker].envKey}\\s*=\\s*["']?([^"'\\s]+)`, "m"))
    return match?.[1] ?? ""
  } catch {
    return ""
  }
}
