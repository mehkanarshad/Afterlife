// A small client for any OpenAI-compatible chat completions API (OpenAI, and
// the many providers and local servers that copy its format). It uses native
// fetch and no SDK, like lib/wayback.ts. Server-only: it reads the API key
// from the environment, and the key must never reach the browser.

const DEFAULT_BASE_URL = "https://api.openai.com/v1";
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_ATTEMPTS = 4;

export interface LlmConfig {
  apiKey: string;
  model: string;
  /** No trailing slash, e.g. https://api.openai.com/v1 */
  baseUrl: string;
  timeoutMs: number;
}

/**
 * Reads the configuration from the environment:
 *   LLM_API_KEY     required, a secret
 *   LLM_MODEL       required, the model name to call
 *   LLM_BASE_URL    optional, defaults to OpenAI's API
 *   LLM_TIMEOUT_MS  optional, per call, 1000 to 120000 (default 30000)
 * Returns null when the key or model is missing, or the base URL is invalid.
 */
export function readLlmConfig(env: Record<string, string | undefined> = process.env): LlmConfig | null {
  const apiKey = env.LLM_API_KEY?.trim();
  const model = env.LLM_MODEL?.trim();
  if (!apiKey || !model) return null;

  const baseUrl = (env.LLM_BASE_URL?.trim() || DEFAULT_BASE_URL).replace(/\/+$/, "");
  try {
    const { protocol } = new URL(baseUrl);
    if (protocol !== "https:" && protocol !== "http:") throw new Error("not http(s)");
  } catch {
    console.error("[llm] LLM_BASE_URL is not a valid http(s) URL");
    return null;
  }

  const timeout = Number(env.LLM_TIMEOUT_MS);
  const timeoutMs = Number.isInteger(timeout) && timeout >= 1000 && timeout <= 120_000 ? timeout : DEFAULT_TIMEOUT_MS;
  return { apiKey, model, baseUrl, timeoutMs };
}

export type LlmErrorKind = "timeout" | "rate_limited" | "auth" | "upstream" | "bad_response";

/** Messages are safe to show to users: they never include provider details or the key. */
export class LlmError extends Error {
  constructor(
    public readonly kind: LlmErrorKind,
    message: string,
    public readonly status?: number
  ) {
    super(message);
    this.name = "LlmError";
  }
}

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface ChatRequest {
  system: string;
  /** Earlier turns of a conversation, oldest first. Sent between the system message and `user`. */
  history?: ChatTurn[];
  user: string;
  temperature: number;
  maxTokens: number;
  /** Ask the provider for a JSON object. The prompt must also say "JSON". */
  json?: boolean;
}

// Providers disagree on a few request fields. The first request uses the most
// widely supported form; if a provider answers 400 naming a field, the request
// is retried without or with a renamed field, and the result is remembered so
// later calls skip the failed attempt. (OpenAI's reasoning models, for example,
// reject `max_tokens` and a custom `temperature`.)
interface Quirks {
  tokenParam: "max_tokens" | "max_completion_tokens";
  temperature: boolean;
  jsonMode: boolean;
}

const store = globalThis as unknown as { __afterlifeLlmQuirks?: Map<string, Quirks> };
const learned = (store.__afterlifeLlmQuirks ??= new Map<string, Quirks>());

function quirksFor(cfg: LlmConfig): Quirks {
  const key = `${cfg.baseUrl}|${cfg.model}`;
  let q = learned.get(key);
  if (!q) {
    q = { tokenParam: "max_tokens", temperature: true, jsonMode: true };
    learned.set(key, q);
  }
  return q;
}

/** Adjusts `quirks` from a 400 response body. Returns true if something changed. */
function adapt(quirks: Quirks, detail: string): boolean {
  if (quirks.tokenParam === "max_tokens" && detail.includes("max_completion_tokens")) {
    quirks.tokenParam = "max_completion_tokens";
    return true;
  }
  if (quirks.temperature && detail.includes("temperature")) {
    quirks.temperature = false;
    return true;
  }
  if (quirks.jsonMode && (detail.includes("response_format") || detail.includes("json_object"))) {
    quirks.jsonMode = false;
    return true;
  }
  return false;
}

function isTimeout(err: unknown): boolean {
  return err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
}

function statusError(status: number): LlmError {
  if (status === 401 || status === 403) return new LlmError("auth", "The model provider rejected this server's credentials", status);
  if (status === 429) return new LlmError("rate_limited", "The model provider is rate limiting this server", status);
  return new LlmError("upstream", `The model provider answered with status ${status}`, status);
}

/**
 * Sends one system message and one user message, and returns the reply text.
 * `fetchImpl` is injectable for tests.
 */
export async function chat(
  cfg: LlmConfig,
  req: ChatRequest,
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  const quirks = quirksFor(cfg);

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const body: Record<string, unknown> = {
      model: cfg.model,
      messages: [
        { role: "system", content: req.system },
        ...(req.history ?? []),
        { role: "user", content: req.user },
      ],
      [quirks.tokenParam]: req.maxTokens,
    };
    if (quirks.temperature) body.temperature = req.temperature;
    if (req.json && quirks.jsonMode) body.response_format = { type: "json_object" };

    let res: Response;
    try {
      res = await fetchImpl(`${cfg.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${cfg.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(cfg.timeoutMs),
      });
    } catch (err) {
      if (isTimeout(err)) throw new LlmError("timeout", "The model took too long to answer");
      throw new LlmError("upstream", "Could not reach the model provider");
    }

    try {
      if (res.ok) {
        const data = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
        const content = data?.choices?.[0]?.message?.content;
        if (typeof content !== "string" || content.trim() === "") {
          throw new LlmError("bad_response", "The model returned an empty answer");
        }
        return content;
      }

      // Only the status is ever logged: provider error bodies can echo a masked key.
      const detail = (await res.text().catch(() => "")).toLowerCase().slice(0, 2000);
      if (res.status === 400 && adapt(quirks, detail)) continue;
      console.error(`[llm] provider answered ${res.status}`);
      throw statusError(res.status);
    } catch (err) {
      if (err instanceof LlmError) throw err;
      if (isTimeout(err)) throw new LlmError("timeout", "The model took too long to answer");
      throw new LlmError("bad_response", "The model returned an unreadable response");
    }
  }
  throw new LlmError("upstream", "No request format the model provider accepts was found");
}

/**
 * Pulls a JSON value out of model text: plain JSON, JSON in a code fence, or
 * JSON with a sentence around it. Returns null when nothing parses.
 */
export function parseJsonObject(text: string): unknown {
  const unfenced = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  try {
    return JSON.parse(unfenced);
  } catch {
    // fall through to the brace search
  }
  const start = unfenced.indexOf("{");
  const end = unfenced.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(unfenced.slice(start, end + 1));
    } catch {
      return null;
    }
  }
  return null;
}
