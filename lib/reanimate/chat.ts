import type { ChatTurn } from "../llm";

// Helpers for the ghost's chat endpoint. Pure functions.

/** Most visitor messages in one conversation. */
export const MAX_USER_TURNS = 20;
/** Most earlier messages sent to the model as history (the last 10 exchanges). */
export const MAX_HISTORY_MESSAGES = 20;
const MAX_USER_CHARS = 1_000;
const MAX_ASSISTANT_CHARS = 2_000;

export type ChatParse =
  | { ok: true; history: ChatTurn[]; user: string; userTurns: number }
  | { ok: false; error: string; code: "invalid_request" | "turn_limit" };

/**
 * Validates the conversation a client sends: a list of { role, content } that
 * ends with a visitor message. Returns the last message and the history
 * before it, trimmed to the most recent exchanges.
 */
export function parseChatMessages(value: unknown): ChatParse {
  // A structural cap only, so a runaway list is refused cheaply. It sits just
  // above what a full conversation needs, so that going over MAX_USER_TURNS is
  // reported as turn_limit and not as a malformed request.
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_USER_TURNS * 2 + 2) {
    return { ok: false, code: "invalid_request", error: "messages must be a short list of messages" };
  }
  const turns: ChatTurn[] = [];
  for (const m of value) {
    if (typeof m !== "object" || m === null) return { ok: false, code: "invalid_request", error: "each message must be an object" };
    const { role, content } = m as Record<string, unknown>;
    if ((role !== "user" && role !== "assistant") || typeof content !== "string") {
      return { ok: false, code: "invalid_request", error: 'each message needs a role of "user" or "assistant" and a string content' };
    }
    const text = content.trim();
    const max = role === "user" ? MAX_USER_CHARS : MAX_ASSISTANT_CHARS;
    if (text === "" || text.length > max) {
      return { ok: false, code: "invalid_request", error: `a ${role} message must be 1 to ${max} characters` };
    }
    turns.push({ role, content: text });
  }
  const last = turns[turns.length - 1];
  if (last.role !== "user") return { ok: false, code: "invalid_request", error: "the last message must be from the user" };

  const userTurns = turns.filter((t) => t.role === "user").length;
  if (userTurns > MAX_USER_TURNS) {
    return { ok: false, code: "turn_limit", error: `A conversation can have at most ${MAX_USER_TURNS} questions` };
  }
  return { ok: true, user: last.content, history: turns.slice(0, -1).slice(-MAX_HISTORY_MESSAGES), userTurns };
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// US-style (555-123-4567, (555) 123-4567) and international (+44 20 7946 0958).
// Dates such as 2001-03-04 and year ranges don't match either shape.
const PHONE = /\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b|\+\d[\d\s().-]{8,}\d/g;
const URL_IN_TEXT = /https?:\/\/[^\s<>"')\]]+/gi;

/**
 * The ghost may only talk about what is in its memory, so a reply is cleaned
 * before it is shown: email addresses and phone numbers are removed, and so is
 * any link that doesn't appear in the page. `memory` is every string from the
 * page, joined.
 */
export function sanitizeReply(reply: string, memory: string): string {
  return reply
    .replace(EMAIL, "[email removed]")
    .replace(PHONE, "[number removed]")
    .replace(URL_IN_TEXT, (url) => {
      const bare = url.replace(/[.,;:!?]+$/, "");
      return memory.includes(bare) ? url : "[link removed]";
    })
    .trim();
}

/** Every string of the page, for sanitizeReply to check links against. */
export function memoryText(content: { title: string; headings: string[]; paragraphs: string[]; images: string[] }): string {
  return [content.title, ...content.headings, ...content.paragraphs, ...content.images].join("\n");
}
