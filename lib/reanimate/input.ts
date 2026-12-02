import { yearOf } from "../post-mortem";
import type { ExtractedContent } from "../quality";

// What /api/reanimate accepts: the JSON that /api/resurrect returns, or at
// least the parts of it that matter here.
//
//   { originalUrl, snapshotTimestamp, extracted: { title, headings, paragraphs, images } }
//
// The request comes from the browser, so nothing in it is trusted: every field
// is type-checked and size-limited before it is used.

/** Most characters of site text that are sent to the model (about 6,000 tokens). */
export const MAX_PROMPT_CHARS = 24_000;

const LIMITS = {
  url: 2048,
  title: 1_000,
  headings: 500,
  heading: 1_000,
  paragraphs: 2_000,
  paragraph: 20_000,
  images: 500,
  image: 2_048,
} as const;

export interface ReanimateInput {
  url: string;
  snapshotTimestamp: string;
  /** Year of the archived capture. */
  year: number;
  extracted: ExtractedContent;
}

export type InputResult = { ok: true; value: ReanimateInput } | { ok: false; error: string };

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function stringArray(v: unknown, path: string, maxItems: number, maxLength: number): string[] | string {
  if (!Array.isArray(v)) return `${path} must be an array of strings`;
  if (v.length > maxItems) return `${path} has too many items (limit ${maxItems})`;
  for (const item of v) {
    if (typeof item !== "string") return `${path} must be an array of strings`;
    if (item.length > maxLength) return `${path} has an item longer than ${maxLength} characters`;
  }
  return v as string[];
}

export function parseResurrectPayload(value: unknown): InputResult {
  if (!isRecord(value)) {
    return { ok: false, error: "extracted must be the object returned by /api/resurrect" };
  }

  const { originalUrl, snapshotTimestamp, extracted } = value;
  if (typeof originalUrl !== "string" || originalUrl.trim() === "" || originalUrl.length > LIMITS.url) {
    return { ok: false, error: `extracted.originalUrl must be a non-empty string up to ${LIMITS.url} characters` };
  }
  const year = typeof snapshotTimestamp === "string" ? yearOf(snapshotTimestamp) : null;
  if (typeof snapshotTimestamp !== "string" || year === null || year < 1990 || year > 2100) {
    return { ok: false, error: "extracted.snapshotTimestamp must be a Wayback timestamp such as 20190613084634" };
  }
  if (!isRecord(extracted)) {
    return { ok: false, error: "extracted.extracted must be an object with title, headings, paragraphs and images" };
  }

  if (typeof extracted.title !== "string" || extracted.title.length > LIMITS.title) {
    return { ok: false, error: `extracted.extracted.title must be a string up to ${LIMITS.title} characters` };
  }
  const headings = stringArray(extracted.headings, "extracted.extracted.headings", LIMITS.headings, LIMITS.heading);
  if (typeof headings === "string") return { ok: false, error: headings };
  const paragraphs = stringArray(extracted.paragraphs, "extracted.extracted.paragraphs", LIMITS.paragraphs, LIMITS.paragraph);
  if (typeof paragraphs === "string") return { ok: false, error: paragraphs };
  const images = stringArray(extracted.images, "extracted.extracted.images", LIMITS.images, LIMITS.image);
  if (typeof images === "string") return { ok: false, error: images };

  if (extracted.title.trim() === "" && headings.length === 0 && paragraphs.length === 0) {
    return { ok: false, error: "extracted has no text to reanimate" };
  }

  return {
    ok: true,
    value: {
      url: originalUrl.trim(),
      snapshotTimestamp,
      year,
      extracted: { title: extracted.title, headings, paragraphs, images },
    },
  };
}

export interface CappedContent {
  title: string;
  headings: string[];
  paragraphs: string[];
  /** Images are not sent to the model, only counted. */
  imageCount: number;
  /** True when text was left out to fit the limit. */
  truncated: boolean;
}

/**
 * Fits the content into `maxChars` of text by priority: the title, then every
 * heading, then paragraphs in page order. The paragraph that crosses the limit
 * is cut short if at least 200 characters of room remain; everything after it
 * is left out.
 */
export function capContent(content: ExtractedContent, maxChars: number = MAX_PROMPT_CHARS): CappedContent {
  let used = 0;
  let truncated = false;
  const room = () => maxChars - used;

  const title = content.title.slice(0, Math.max(0, room()));
  used += title.length;
  if (title.length < content.title.length) truncated = true;

  const headings: string[] = [];
  for (const h of content.headings) {
    if (h.length + 1 > room()) {
      truncated = true;
      break;
    }
    headings.push(h);
    used += h.length + 1;
  }

  const paragraphs: string[] = [];
  for (let i = 0; i < content.paragraphs.length; i++) {
    const p = content.paragraphs[i];
    if (p.length + 1 <= room()) {
      paragraphs.push(p);
      used += p.length + 1;
      continue;
    }
    truncated = true;
    if (room() >= 200) paragraphs.push(`${p.slice(0, room() - 2)}…`);
    break;
  }

  return { title, headings, paragraphs, imageCount: content.images.length, truncated };
}
