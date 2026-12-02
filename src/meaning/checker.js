/**
 * The link checker: given a new note and its closest notes by embedding, an LLM grades each candidate
 * 0 (unrelated), 1 (loosely related) or 2 (clearly related). Candidates are lettered A, B, C… and the reply maps
 * letters to grades, so an answer can never land on the wrong pair.
 * Tested on 120 hand-labelled notes: with Cohere command-a this raised link accuracy from 72% to 88–94%.
 * qwen3.8-27b on Groq agreed with command-a on approve vs reject for 87% of 240 pairs, at about 0.6 s per check.
 * gemini-3.5-flash-lite (17 checks on the demo board) agreed with hand grades on approve vs reject for 88% of 340 pairs,
 * at about 0.7 s per check; it links notes that merely mention each other's topic more readily than the others.
 * `gapMs` paces checks to the provider's free tier: Groq allows this model 1,000 output tokens a minute, and a reply
 * is capped at about 8 tokens per candidate, so one check every ~10 s stays under it.
 */
export const CHECKERS = {
  groq: {
    label: "Groq",
    model: "qwen/qwen3.8-27b",
    link: "https://console.groq.com/keys",
    url: "https://api.groq.com/openai/v1/chat/completions",
    testUrl: "https://api.groq.com/openai/v1/models",
    envKey: "GROQ_API_KEY",
    gapMs: 10000,
  },
  cohere: {
    label: "Cohere",
    model: "command-a-03-2025",
    link: "https://dashboard.cohere.com/api-keys",
    url: "https://api.cohere.com/v2/chat",
    testUrl: "https://api.cohere.com/v1/models",
    envKey: "COHERE_API_KEY",
    gapMs: 3200,
  },
  gemini: {
    label: "Gemini",
    model: "gemini-3.5-flash-lite",
    link: "https://aistudio.google.com/apikey",
    url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    testUrl: "https://generativelanguage.googleapis.com/v1beta/openai/models",
    envKey: "GEMINI_API_KEY",
    gapMs: 4500,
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
  const reply = await askJson(checker, key, { system: SYSTEM_PROMPT, user, maxTokens: 24 + candidates.length * 8, temperature: 0 })
  return letters.map((l) => {
    const g = Number(reply[l])
    return Number.isFinite(g) && reply[l] !== null && reply[l] !== "" ? Math.max(0, Math.min(2, Math.round(g))) : null
  })
}

const NAME_PROMPT =
  'You name a group of short personal notes that share a theme. Reply with only JSON: {"thread": true or false, "name": "..."}. "thread" is false if the notes share no real common theme. The name is 2 to 4 lowercase words, evocative and specific to these notes, like "learning slowly" or "weekend projects", never a generic category like "hobbies", "personal life" or "daily activities". It must differ from every existing name given.'

/** Names a group of notes (texts). Resolves to { thread, name }: thread is false when they share no real theme. */
export async function nameGroup(checker, key, notes, existing) {
  const user = `Notes:\n${notes.map((n) => `- ${n}`).join("\n")}\n\nExisting names: ${existing.length ? existing.join(", ") : "none"}`
  const reply = await askJson(checker, key, { system: NAME_PROMPT, user, maxTokens: 40, temperature: 0.4 })
  const name = typeof reply.name === "string" ? reply.name.toLowerCase().replace(/[^\p{L}\p{N}' -]/gu, "").trim().split(/\s+/).slice(0, 4).join(" ") : ""
  return { thread: reply.thread === true, name }
}

/**
 * One chat request asking for a JSON reply; resolves to the parsed object ({} if unreadable). Rejects with
 * `error.status` set on HTTP errors, and `error.retryAfter` (seconds) when rate limited.
 */
async function askJson(checker, key, { system, user, maxTokens, temperature }) {
  const spec = CHECKERS[checker]
  const response = await fetch(spec.url, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: spec.model,
      temperature,
      max_tokens: maxTokens,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: system },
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
  try {
    return JSON.parse(text ?? "{}") ?? {}
  } catch {
    return {}
  }
}

/**
 * Whether `key` works, without spending tokens: asks the provider to list its models. Resolves to "ok", "rejected"
 * (400/401/403: wrong or revoked key), or "unreachable" (offline, or the provider is down).
 */
export async function testKey(checker, key) {
  try {
    const response = await fetch(CHECKERS[checker].testUrl, { headers: { Authorization: `Bearer ${key}` } })
    if (response.ok) return "ok"
    // Gemini answers a bad key with 400, the others with 401 or 403.
    return [400, 401, 403].includes(response.status) ? "rejected" : "unreachable"
  } catch {
    return "unreachable"
  }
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
