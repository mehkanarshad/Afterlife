import { NextRequest, NextResponse } from "next/server";
import { LlmError, readLlmConfig } from "@/lib/llm";
import { evolve, triptych } from "@/lib/reanimate/generate";
import { MAX_PROMPT_CHARS, capContent, parseResurrectPayload } from "@/lib/reanimate/input";
import { acquireSlot, clientKey, maxPerHour, takeRateToken } from "@/lib/reanimate/limits";
import { ghostSession } from "@/lib/reanimate/prompts";

// POST /api/reanimate  { extracted, mode }
//   extracted  the JSON returned by /api/resurrect
//   mode       "evolve" | "triptych" | "ghost"
//
//   evolve    -> { title, tagline, sections: [{ heading, body }], footer }
//   triptych  -> { era1999, era2009, era2026 }, each shaped like evolve
//   ghost     -> a chat session config (no model call is made)
//
// evolve and triptych call a model, which costs money, so they need LLM_API_KEY
// and LLM_MODEL in the server's environment, and they are rate limited.

const MODES = ["evolve", "triptych", "ghost"] as const;
type Mode = (typeof MODES)[number];

/** Larger than any real page's extraction; anything bigger is refused unread. */
const MAX_BODY_BYTES = 512 * 1024;

function reply(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

export async function POST(request: NextRequest) {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return reply({ error: "Request body is too large" }, 413);
  }
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return reply({ error: "Request body is too large" }, 413);

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return reply({ error: "Invalid JSON body" }, 400);
  }
  const fields = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};

  const mode = fields.mode;
  if (typeof mode !== "string" || !(MODES as readonly string[]).includes(mode)) {
    return reply({ error: 'mode must be "evolve", "triptych" or "ghost"' }, 400);
  }

  const parsed = parseResurrectPayload(fields.extracted);
  if (!parsed.ok) return reply({ error: parsed.error }, 400);
  const { url, year, extracted } = parsed.value;

  const ctx = {
    url,
    year,
    content: capContent(extracted, MAX_PROMPT_CHARS),
    currentYear: new Date().getFullYear(),
  };

  // The ghost's session config is built from text alone, so it needs no key.
  if ((mode as Mode) === "ghost") return reply(ghostSession(ctx));

  const cfg = readLlmConfig();
  if (!cfg) return reply({ error: "Reanimation isn't configured on this server" }, 503);

  const rate = takeRateToken(clientKey((n) => request.headers.get(n)), maxPerHour());
  if (!rate.ok) {
    return reply({ error: "Too many reanimations. Try again later." }, 429, {
      "Retry-After": String(rate.retryAfterSec),
    });
  }
  const release = acquireSlot();
  if (!release) {
    return reply({ error: "The crew is busy with other reanimations. Try again in a moment." }, 503, {
      "Retry-After": "10",
    });
  }

  try {
    return reply((mode as Mode) === "evolve" ? await evolve(cfg, ctx) : await triptych(cfg, ctx));
  } catch (err) {
    if (err instanceof LlmError) {
      switch (err.kind) {
        case "timeout":
          return reply({ error: "The model took too long to answer" }, 504);
        case "rate_limited":
          return reply({ error: "The model is busy right now. Try again in a moment." }, 503, { "Retry-After": "10" });
        case "bad_response":
          return reply({ error: "The model returned an unusable answer. Try again." }, 502);
        default:
          return reply({ error: "The model provider couldn't complete the request" }, 502);
      }
    }
    console.error("[reanimate] unexpected failure");
    return reply({ error: "Failed to reanimate" }, 500);
  } finally {
    release();
  }
}
