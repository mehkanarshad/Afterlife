// Machine-readable error codes for /api/reanimate and /api/reanimate/chat.
// The UI picks its wording from the code, so server messages can change
// without breaking it. Pure: shared by the routes and the browser.

export const REANIMATE_ERROR_CODES = [
  "invalid_request",
  "too_large",
  "not_configured",
  "rate_limited",
  "busy",
  "turn_limit",
  "timeout",
  "bad_model_answer",
  "provider_error",
  "internal",
] as const;

export type ReanimateErrorCode = (typeof REANIMATE_ERROR_CODES)[number];

export function isReanimateErrorCode(value: unknown): value is ReanimateErrorCode {
  return typeof value === "string" && (REANIMATE_ERROR_CODES as readonly string[]).includes(value);
}
