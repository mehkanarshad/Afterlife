// In-memory limits for the endpoint that spends money. The project has no
// database and no accounts, so these live in server memory: they reset when
// the server restarts and are per instance on serverless hosting. They stop
// accidents and casual abuse, not a determined attacker.

const WINDOW_MS = 60 * 60 * 1000;
const DEFAULT_PER_HOUR = 5;
const MAX_TRACKED_CLIENTS = 10_000;
export const MAX_CONCURRENT = 3;

const store = globalThis as unknown as {
  __afterlifeRate?: Map<string, number[]>;
  __afterlifeInflight?: { count: number };
};
const hits = (store.__afterlifeRate ??= new Map<string, number[]>());
const inflight = (store.__afterlifeInflight ??= { count: 0 });

/** REANIMATE_MAX_PER_HOUR, a whole number from 1 to 1000. Defaults to 5. */
export function maxPerHour(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.REANIMATE_MAX_PER_HOUR);
  return Number.isInteger(n) && n >= 1 && n <= 1000 ? n : DEFAULT_PER_HOUR;
}

/**
 * Who is calling, as far as the server can tell. X-Forwarded-For is only
 * trustworthy behind a proxy that sets it, so a client talking to the server
 * directly can pick its own bucket. Unrecognized values share one bucket.
 */
export function clientKey(get: (name: string) => string | null): string {
  const looksLikeIp = (v: string) => /^[0-9a-f:.]{3,45}$/i.test(v);
  const forwarded = get("x-forwarded-for")?.split(",")[0].trim();
  if (forwarded && looksLikeIp(forwarded)) return forwarded;
  const real = get("x-real-ip")?.trim();
  if (real && looksLikeIp(real)) return real;
  return "unknown";
}

export type RateResult = { ok: true } | { ok: false; retryAfterSec: number };

/** Counts one request for `key`, or says how long until it may try again. */
export function takeRateToken(key: string, limit: number, now: number = Date.now()): RateResult {
  const recent = (hits.get(key) ?? []).filter((t) => t > now - WINDOW_MS);
  if (recent.length >= limit) {
    hits.set(key, recent);
    return { ok: false, retryAfterSec: Math.max(1, Math.ceil((recent[0] + WINDOW_MS - now) / 1000)) };
  }
  recent.push(now);
  hits.set(key, recent);

  if (hits.size > MAX_TRACKED_CLIENTS) {
    hits.forEach((times, k) => {
      if (times.every((t) => t <= now - WINDOW_MS)) hits.delete(k);
    });
  }
  return { ok: true };
}

/** Takes a concurrency slot. Returns a release function, or null when all are busy. */
export function acquireSlot(max: number = MAX_CONCURRENT): (() => void) | null {
  if (inflight.count >= max) return null;
  inflight.count++;
  let released = false;
  return () => {
    if (!released) {
      released = true;
      inflight.count--;
    }
  };
}

/** Test hook: forget all rate and concurrency state. */
export function resetLimits(): void {
  hits.clear();
  inflight.count = 0;
}
