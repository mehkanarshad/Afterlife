import { NextRequest } from "next/server";
import { readLlmConfig } from "@/lib/llm";
import { MODES } from "@/lib/reanimate/eligibility";
import { evolve, triptych } from "@/lib/reanimate/generate";
import { MAX_PROMPT_CHARS, capContent, parseResurrectPayload } from "@/lib/reanimate/input";
import { acquireSlot, clientKey, maxPerHour, takeRateToken } from "@/lib/reanimate/limits";
import { ghostSession } from "@/lib/reanimate/prompts";
import { fail, llmFailure, readJsonObject, reply } from "./http";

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
// Errors are { error, code }; the UI switches on `code`.
// To talk to the ghost, see ./chat/route.ts.

export async function POST(request: NextRequest) {
  const read = await readJsonObject(request);
  if (!read.ok) return read.response;
  const fields = read.body;

  const mode = fields.mode;
  if (typeof mode !== "string" || !(MODES as readonly string[]).includes(mode)) {
    return fail("invalid_request", 'mode must be "evolve", "triptych" or "ghost"', 400);
  }

  const parsed = parseResurrectPayload(fields.extracted);
  if (!parsed.ok) return fail("invalid_request", parsed.error, 400);
  const { url, year, extracted } = parsed.value;

  const ctx = {
    url,
    year,
    content: capContent(extracted, MAX_PROMPT_CHARS),
    currentYear: new Date().getFullYear(),
  };

  // The ghost's session config is built from text alone, so it needs no key.
  if (mode === "ghost") return reply(ghostSession(ctx));

  const cfg = readLlmConfig();
  if (!cfg) return fail("not_configured", "Reanimation isn't configured on this server", 503);

  const rate = takeRateToken(clientKey((n) => request.headers.get(n)), maxPerHour());
  if (!rate.ok) {
    return fail("rate_limited", "Too many reanimations. Try again later.", 429, {
      "Retry-After": String(rate.retryAfterSec),
    });
  }
  const release = acquireSlot();
  if (!release) {
    return fail("busy", "The crew is busy with other reanimations. Try again in a moment.", 503, {
      "Retry-After": "10",
    });
  }

  try {
    return reply(mode === "evolve" ? await evolve(cfg, ctx) : await triptych(cfg, ctx));
  } catch (err) {
    return llmFailure(err);
  } finally {
    release();
  }
}
