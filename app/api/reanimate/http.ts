import { NextRequest, NextResponse } from "next/server";
import { LlmError } from "@/lib/llm";
import type { ReanimateErrorCode } from "@/lib/reanimate/errors";

// Shared by /api/reanimate and /api/reanimate/chat. Not a route: Next.js only
// serves files named route.ts.

/** Larger than any real page's extraction; anything bigger is refused unread. */
const MAX_BODY_BYTES = 512 * 1024;

export function reply(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

/** An error response: a message for people and a code for the UI to switch on. */
export function fail(code: ReanimateErrorCode, message: string, status: number, headers: Record<string, string> = {}) {
  return reply({ error: message, code }, status, headers);
}

export type BodyResult = { ok: true; body: Record<string, unknown> } | { ok: false; response: NextResponse };

/** Reads the request as a JSON object, refusing oversized or malformed bodies. */
export async function readJsonObject(request: NextRequest): Promise<BodyResult> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return { ok: false, response: fail("too_large", "Request body is too large", 413) };
  }
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) {
    return { ok: false, response: fail("too_large", "Request body is too large", 413) };
  }
  try {
    const body: unknown = JSON.parse(raw);
    if (typeof body !== "object" || body === null || Array.isArray(body)) throw new Error("not an object");
    return { ok: true, body: body as Record<string, unknown> };
  } catch {
    return { ok: false, response: fail("invalid_request", "Invalid JSON body", 400) };
  }
}

/** Turns anything thrown while calling the model into a user-safe response. */
export function llmFailure(err: unknown) {
  if (err instanceof LlmError) {
    switch (err.kind) {
      case "timeout":
        return fail("timeout", "The model took too long to answer", 504);
      case "rate_limited":
        return fail("busy", "The model is busy right now. Try again in a moment.", 503, { "Retry-After": "10" });
      case "bad_response":
        return fail("bad_model_answer", "The model returned an unusable answer. Try again.", 502);
      default:
        return fail("provider_error", "The model provider couldn't complete the request", 502);
    }
  }
  console.error("[reanimate] unexpected failure");
  return fail("internal", "Failed to reanimate", 500);
}
