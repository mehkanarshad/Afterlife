import { THIN_THRESHOLD, qualityScore, fragmentCount } from "../quality";
import type { ExtractedContent } from "../quality";

// Which reanimation modes a page has enough content for. Pure and safe for
// the browser. Thresholds come from .kiro/specs/afterlife/reanimation.md.

export const MODES = ["evolve", "triptych", "ghost"] as const;
export type Mode = (typeof MODES)[number];

const EVOLVE_MIN_FRAGMENTS = 3;
const EVOLVE_MIN_CHARS = 300;
const GHOST_MIN_PARAGRAPH_CHARS = 600;

const textLength = (c: ExtractedContent) =>
  c.title.length + c.headings.join("").length + c.paragraphs.join("").length;

/** False for a "Thin" snapshot: too little survived to reanimate at all. */
export function canReanimate(content: ExtractedContent): boolean {
  return qualityScore(content) >= THIN_THRESHOLD;
}

export function eligibleModes(content: ExtractedContent): Record<Mode, boolean> {
  return {
    evolve: fragmentCount(content) >= EVOLVE_MIN_FRAGMENTS && textLength(content) >= EVOLVE_MIN_CHARS,
    triptych: fragmentCount(content) >= 1,
    ghost: content.paragraphs.join("").length >= GHOST_MIN_PARAGRAPH_CHARS,
  };
}
