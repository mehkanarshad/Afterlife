import { LlmConfig, LlmError, chat } from "../llm";
import {
  ERAS,
  Prompt,
  PromptContext,
  RewrittenSite,
  eraPrompt,
  evolvePrompt,
  parseRewrittenSite,
} from "./prompts";

const SITE_MAX_TOKENS = 4_000;
const SITE_TEMPERATURE = 0.7;

/**
 * One model call that must return a RewrittenSite. A malformed answer is asked
 * for once more before giving up. Provider errors are not retried: they cost
 * money and rarely fix themselves in a second.
 */
export async function generateSite(
  cfg: LlmConfig,
  prompt: Prompt,
  fetchImpl: typeof fetch = fetch
): Promise<RewrittenSite> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const text = await chat(
      cfg,
      { ...prompt, temperature: SITE_TEMPERATURE, maxTokens: SITE_MAX_TOKENS, json: true },
      fetchImpl
    );
    const site = parseRewrittenSite(text);
    if (site) return site;
  }
  throw new LlmError("bad_response", "The model returned an answer in the wrong format");
}

export function evolve(cfg: LlmConfig, ctx: PromptContext, fetchImpl?: typeof fetch): Promise<RewrittenSite> {
  return generateSite(cfg, evolvePrompt(ctx), fetchImpl);
}

export interface Triptych {
  era1999: RewrittenSite;
  era2009: RewrittenSite;
  era2026: RewrittenSite;
}

/** Three era-specific calls, run in parallel. All three must succeed. */
export async function triptych(cfg: LlmConfig, ctx: PromptContext, fetchImpl?: typeof fetch): Promise<Triptych> {
  // allSettled, not all: a failure must not return while the other calls are
  // still running, or the caller would release its capacity slot too early.
  const settled = await Promise.allSettled(ERAS.map((era) => generateSite(cfg, eraPrompt(ctx, era), fetchImpl)));
  const failed = settled.find((s): s is PromiseRejectedResult => s.status === "rejected");
  if (failed) throw failed.reason;
  const [era1999, era2009, era2026] = settled.map((s) => (s as PromiseFulfilledResult<RewrittenSite>).value);
  return { era1999, era2009, era2026 };
}
