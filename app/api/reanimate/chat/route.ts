import { NextRequest } from "next/server";
import { chat, readLlmConfig } from "@/lib/llm";
import { memoryText, parseChatMessages, sanitizeReply } from "@/lib/reanimate/chat";
import { MAX_PROMPT_CHARS, capContent, parseResurrectPayload } from "@/lib/reanimate/input";
import { acquireSlot, clientKey, takeRateToken } from "@/lib/reanimate/limits";
import { ghostSession } from "@/lib/reanimate/prompts";
import { fail, llmFailure, readJsonObject, reply } from "../http";

// POST /api/reanimate/chat  { extracted, messages }
//   extracted  the JSON returned by /api/resurrect
//   messages   the conversation so far: [{ role: "user" | "assistant", content }],
//              ending with the visitor's new question
//   -> { reply }
//
// The ghost's instructions are rebuilt here from `extracted` on every turn.
// The browser never supplies a system prompt, so this can't be used as a
// general-purpose chatbot on the server's model key. There is no session: the
// browser keeps the conversation and sends it back each time.

const MAX_CHAT_PER_HOUR = 60;

export async function POST(request: NextRequest) {
  const read = await readJsonObject(request);
  if (!read.ok) return read.response;

  const parsed = parseResurrectPayload(read.body.extracted);
  if (!parsed.ok) return fail("invalid_request", parsed.error, 400);
  const convo = parseChatMessages(read.body.messages);
  if (!convo.ok) return fail(convo.code, convo.error, convo.code === "turn_limit" ? 429 : 400);

  const { url, year, extracted } = parsed.value;
  const session = ghostSession({
    url,
    year,
    content: capContent(extracted, MAX_PROMPT_CHARS),
    currentYear: new Date().getFullYear(),
  });

  const cfg = readLlmConfig();
  if (!cfg) return fail("not_configured", "Reanimation isn't configured on this server", 503);

  // Chat has its own allowance, separate from generating pages.
  const rate = takeRateToken(`chat:${clientKey((n) => request.headers.get(n))}`, MAX_CHAT_PER_HOUR);
  if (!rate.ok) {
    return fail("rate_limited", "Too many questions. Try again later.", 429, {
      "Retry-After": String(rate.retryAfterSec),
    });
  }
  const release = acquireSlot();
  if (!release) {
    return fail("busy", "The crew is busy right now. Try again in a moment.", 503, { "Retry-After": "10" });
  }

  try {
    const text = await chat(cfg, {
      system: session.systemPrompt,
      history: convo.history,
      user: convo.user,
      temperature: session.temperature,
      maxTokens: session.maxTokens,
    });
    return reply({ reply: sanitizeReply(text, memoryText(extracted)) });
  } catch (err) {
    return llmFailure(err);
  } finally {
    release();
  }
}
