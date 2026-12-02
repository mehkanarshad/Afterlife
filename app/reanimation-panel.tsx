"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { MAX_USER_TURNS } from "@/lib/reanimate/chat";
import { MODES, Mode, canReanimate, eligibleModes } from "@/lib/reanimate/eligibility";
import type { ReanimateErrorCode } from "@/lib/reanimate/errors";
import type { Triptych } from "@/lib/reanimate/generate";
import type { GhostSession, RewrittenSite } from "@/lib/reanimate/prompts";
import { siteName } from "@/lib/sites";
import { AlertCard } from "./alert-card";
import { REANIMATE, errorCodeOf, reanimateErrorCopy } from "./copy";
import { GhostIcon } from "./icons";
import { ShimmerLine } from "./shimmer";
import type { ResurrectResult } from "./use-resurrect";

// The Reanimation panel: three modes, each loaded on demand (every load costs a
// model call, so a mode is fetched once and kept while the panel is open).

type PanelError = { code: ReanimateErrorCode | "network"; retryAfterSec?: number };
type Slot<T> =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; data: T }
  | { status: "error"; error: PanelError };
interface Slots {
  evolve: Slot<RewrittenSite>;
  triptych: Slot<Triptych>;
  ghost: Slot<GhostSession>;
}

const isString = (v: unknown): v is string => typeof v === "string";
function isSite(v: unknown): v is RewrittenSite {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Record<string, unknown>;
  return (
    isString(o.title) &&
    isString(o.tagline) &&
    isString(o.footer) &&
    Array.isArray(o.sections) &&
    o.sections.every((s) => typeof s === "object" && s !== null && isString((s as RewrittenSite["sections"][0]).heading) && isString((s as RewrittenSite["sections"][0]).body))
  );
}
function isTriptych(v: unknown): v is Triptych {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Record<string, unknown>;
  return isSite(o.era1999) && isSite(o.era2009) && isSite(o.era2026);
}
function isGhost(v: unknown): v is GhostSession {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Record<string, unknown>;
  return isString(o.siteName) && typeof o.archivedYear === "number" && (o.diedYear === null || typeof o.diedYear === "number");
}
const VALID: Record<Mode, (v: unknown) => boolean> = { evolve: isSite, triptych: isTriptych, ghost: isGhost };

type Fetched = { ok: true; data: unknown } | { ok: false; error: PanelError };

/** POSTs to a reanimation endpoint and sorts the outcome into data or a typed error. */
async function post(path: string, body: unknown, signal: AbortSignal): Promise<Fetched> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
  } catch {
    return { ok: false, error: { code: "network" } };
  }
  const data: unknown = await res.json().catch(() => null);
  if (res.ok) return { ok: true, data };
  return {
    ok: false,
    error: {
      code: errorCodeOf(data) ?? "internal",
      retryAfterSec: Number(res.headers.get("retry-after")) || undefined,
    },
  };
}

function PanelAlert({ error, onRetry }: { error: PanelError; onRetry?: () => void }) {
  const copy = reanimateErrorCopy(error.code, error.retryAfterSec);
  const retryable = error.code !== "not_configured" && error.code !== "turn_limit" && error.code !== "rate_limited";
  return (
    <div className="space-y-3">
      <AlertCard message={copy.message} hint={copy.hint} />
      {onRetry && retryable && (
        <button
          type="button"
          onClick={onRetry}
          className="rounded-md border border-neutral-700 px-4 py-1.5 font-mono text-sm text-neutral-300 transition-colors hover:border-ghost/60 hover:text-ghost focus-visible:border-ghost focus-visible:outline-none"
        >
          {REANIMATE.retry}
        </button>
      )}
    </div>
  );
}

/** Shimmering placeholder in the style of the resurrection ceremony. */
function Reanimating({ mode }: { mode: Mode }) {
  const columns = mode === "triptych" ? 3 : 1;
  return (
    <div role="status" className="rounded-md border border-neutral-800 bg-crypt p-6">
      <p className="mb-5 flex items-center gap-2 font-mono text-sm text-ghost/80">
        <GhostIcon className="h-5 w-5 animate-pulse motion-reduce:animate-none" />
        <span>{REANIMATE.loading}</span>
        <span className="ceremony-caret text-pumpkin" aria-hidden="true">
          ▍
        </span>
      </p>
      <div className={`grid gap-6 ${columns === 3 ? "md:grid-cols-3" : ""}`} aria-hidden="true">
        {Array.from({ length: columns }, (_, i) => (
          <div key={i} className="space-y-3">
            <ShimmerLine width="w-2/3" />
            <ShimmerLine width="w-full" />
            <ShimmerLine width="w-full" />
            <ShimmerLine width="w-3/5" />
            <ShimmerLine width="w-4/5" />
          </div>
        ))}
      </div>
    </div>
  );
}

// ---- evolve ---------------------------------------------------------------

function EvolvePreview({ site, name }: { site: RewrittenSite; name: string }) {
  return (
    <article className="overflow-hidden rounded-lg border border-neutral-700 bg-[#0f1115] shadow-[0_12px_40px_-12px_rgba(0,0,0,0.9)]">
      <div className="flex items-center justify-between gap-3 border-b border-neutral-800 bg-[#171a21] px-4 py-2.5">
        <div className="flex items-center gap-1.5" aria-hidden="true">
          <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
        </div>
        <span className="min-w-0 truncate text-xs text-neutral-400">{name}</span>
        <span className="shrink-0 rounded-full border border-pumpkin/60 bg-pumpkin/10 px-2.5 py-0.5 font-mono text-[0.7rem] uppercase tracking-wider text-pumpkin">
          {REANIMATE.badge(new Date().getFullYear())}
        </span>
      </div>
      <div className="px-6 py-10 font-sans sm:px-12">
        <h4 className="text-3xl font-semibold tracking-tight text-neutral-50 sm:text-4xl">{site.title}</h4>
        {site.tagline && <p className="mt-3 text-lg text-neutral-400">{site.tagline}</p>}
        {site.sections.map((s, i) => (
          <section key={i} className="mt-10">
            {s.heading && <h5 className="text-xl font-semibold text-neutral-100">{s.heading}</h5>}
            <p className="mt-2 whitespace-pre-line leading-7 text-neutral-300">{s.body}</p>
          </section>
        ))}
        {site.footer && <footer className="mt-12 border-t border-neutral-800 pt-4 text-sm text-neutral-500">{site.footer}</footer>}
      </div>
    </article>
  );
}

// ---- triptych -------------------------------------------------------------

function Page1999({ site }: { site: RewrittenSite }) {
  return (
    <div className="h-full border-2 border-white border-b-[#404040] border-r-[#404040] bg-[#c0c0c0] p-3 text-black [font-family:'Times_New_Roman',Times,serif]">
      <div className="h-full border-2 border-[#808080] bg-white p-4">
        <h4 className="text-center text-2xl font-bold text-[#000080]">{site.title}</h4>
        {site.tagline && <p className="mt-1 text-center text-sm italic">{site.tagline}</p>}
        <hr className="my-3 border-t-2 border-[#808080]" />
        {site.sections.map((s, i) => (
          <section key={i} className="mb-3">
            {s.heading && <h5 className="text-base font-bold uppercase text-[#000080] underline">{s.heading}</h5>}
            <p className="mt-1 whitespace-pre-line text-sm leading-snug">{s.body}</p>
          </section>
        ))}
        {site.footer && (
          <>
            <hr className="my-3 border-t-2 border-[#808080]" />
            <p className="text-center text-xs">{site.footer}</p>
          </>
        )}
      </div>
    </div>
  );
}

function Page2009({ site }: { site: RewrittenSite }) {
  return (
    <div className="h-full overflow-hidden rounded-lg border border-[#9fb6d3] bg-[#eef3f9] text-[#333] shadow-[0_2px_8px_rgba(0,0,0,0.45)] [font-family:Verdana,Tahoma,sans-serif]">
      <div className="bg-gradient-to-b from-[#3d78b8] to-[#1f4f8f] px-4 py-4 text-white">
        <h4 className="text-xl font-bold [text-shadow:0_1px_1px_rgba(0,0,0,0.5)]">{site.title}</h4>
        {site.tagline && <p className="mt-1 text-xs">{site.tagline}</p>}
      </div>
      <div className="space-y-3 p-3">
        {site.sections.map((s, i) => (
          <section key={i} className="rounded-md border border-[#c4d3e6] bg-white p-3 shadow-sm">
            {s.heading && <h5 className="text-sm font-bold text-[#2a5d9f]">{s.heading}</h5>}
            <p className="mt-1 whitespace-pre-line text-xs leading-relaxed">{s.body}</p>
          </section>
        ))}
      </div>
      {site.footer && <p className="border-t border-[#c4d3e6] bg-[#e1e9f3] px-3 py-2 text-[0.7rem] text-[#5b6b80]">{site.footer}</p>}
    </div>
  );
}

function Page2026({ site }: { site: RewrittenSite }) {
  return (
    <div className="h-full rounded-lg border border-neutral-800 bg-[#0f1115] p-6 font-sans text-neutral-200">
      <h4 className="text-2xl font-semibold tracking-tight text-neutral-50">{site.title}</h4>
      {site.tagline && <p className="mt-2 text-sm text-neutral-400">{site.tagline}</p>}
      {site.sections.map((s, i) => (
        <section key={i} className="mt-6">
          {s.heading && <h5 className="text-base font-semibold text-neutral-100">{s.heading}</h5>}
          <p className="mt-1.5 whitespace-pre-line text-sm leading-6 text-neutral-300">{s.body}</p>
        </section>
      ))}
      {site.footer && <p className="mt-8 border-t border-neutral-800 pt-3 text-xs text-neutral-500">{site.footer}</p>}
    </div>
  );
}

function TriptychView({ data }: { data: Triptych }) {
  const columns = [
    { key: "era1999", label: REANIMATE.eras.era1999, page: <Page1999 site={data.era1999} /> },
    { key: "era2009", label: REANIMATE.eras.era2009, page: <Page2009 site={data.era2009} /> },
    { key: "era2026", label: REANIMATE.eras.era2026, page: <Page2026 site={data.era2026} /> },
  ];
  return (
    <div className="grid gap-5 md:grid-cols-3">
      {columns.map((c) => (
        <figure key={c.key} className="flex flex-col">
          <figcaption className="mb-2 text-center font-display text-xl tracking-[0.3em] text-pumpkin">{c.label}</figcaption>
          {c.page}
        </figure>
      ))}
    </div>
  );
}

// ---- ghost ----------------------------------------------------------------

interface Message {
  role: "user" | "assistant";
  content: string;
}

/**
 * The conversation with the ghost. It lives in the panel, not in the chat view,
 * so switching to another mode and back keeps it, and a question still being
 * answered isn't lost.
 */
function useGhostChat(result: ResurrectResult) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<PanelError | null>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  const userTurns = messages.filter((m) => m.role === "user").length;

  async function ask() {
    const text = draft.trim();
    if (!text || sending || userTurns >= MAX_USER_TURNS) return;

    const before = messages;
    const next: Message[] = [...before, { role: "user", content: text }];
    setMessages(next);
    setDraft("");
    setSending(true);
    setError(null);

    const ctl = new AbortController();
    controller.current = ctl;
    const out = await post("/api/reanimate/chat", { extracted: result, messages: next }, ctl.signal);
    if (ctl.signal.aborted) return;

    setSending(false);
    const reply = out.ok ? (out.data as { reply?: unknown } | null)?.reply : undefined;
    if (typeof reply === "string") {
      setMessages([...next, { role: "assistant", content: reply }]);
    } else {
      // Put the question back so it can be sent again.
      setMessages(before);
      setDraft(text);
      setError(out.ok ? { code: "bad_model_answer" } : out.error);
    }
  }

  return { messages, draft, setDraft, sending, error, userTurns, ask };
}
type GhostChatState = ReturnType<typeof useGhostChat>;

function GhostChat({ session, chat }: { session: GhostSession; chat: GhostChatState }) {
  const { messages, draft, setDraft, sending, error, userTurns, ask } = chat;
  const listRef = useRef<HTMLOListElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const wasSending = useRef(false);

  const finished = userTurns >= MAX_USER_TURNS && !sending;
  const greeting = REANIMATE.ghost.greeting(session.siteName, session.diedYear, session.archivedYear);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, sending]);

  // Once an answer has arrived the input is enabled again: put the cursor back.
  useEffect(() => {
    if (wasSending.current && !sending) inputRef.current?.focus();
    wasSending.current = sending;
  }, [sending]);

  const bubble = "max-w-[85%] rounded-lg border px-4 py-2.5 text-sm leading-relaxed";
  const all: Message[] = [{ role: "assistant", content: greeting }, ...messages];

  return (
    <div className="overflow-hidden rounded-lg border border-neutral-700 bg-[#0f1115]">
      <div className="flex items-center justify-between gap-3 border-b border-neutral-800 bg-[#171a21] px-4 py-2.5">
        <span className="flex items-center gap-2 text-sm text-ghost">
          <GhostIcon className="h-5 w-5" />
          {session.siteName}
        </span>
        <span className="font-mono text-xs text-neutral-500">{REANIMATE.ghost.turnsLeft(MAX_USER_TURNS - userTurns)}</span>
      </div>

      <ol ref={listRef} role="log" aria-live="polite" aria-label={session.siteName} className="max-h-96 space-y-3 overflow-y-auto p-4">
        {all.map((m, i) => (
          <li key={i} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
            <p
              className={`${bubble} whitespace-pre-line ${
                m.role === "user"
                  ? "border-pumpkin/40 bg-pumpkin/10 text-neutral-100"
                  : "border-ghost/30 bg-ghost/10 font-sans text-neutral-100"
              }`}
            >
              <span className="sr-only">{m.role === "user" ? REANIMATE.ghost.youSaid : session.siteName}: </span>
              {m.content}
            </p>
          </li>
        ))}
        {sending && (
          <li className="flex justify-start" role="status">
            <p className={`${bubble} border-ghost/30 bg-ghost/10 text-ghost/80`}>
              {REANIMATE.ghost.thinking}
              <span className="ceremony-caret ml-1 text-pumpkin" aria-hidden="true">
                ▍
              </span>
            </p>
          </li>
        )}
      </ol>

      {error && (
        <div className="px-4 pb-3">
          <PanelAlert error={error} />
        </div>
      )}

      {finished ? (
        <p className="border-t border-neutral-800 px-4 py-3 text-sm text-neutral-400">{REANIMATE.ghost.finished}</p>
      ) : (
        <form
          onSubmit={(e: FormEvent<HTMLFormElement>) => {
            e.preventDefault();
            void ask();
          }}
          className="flex gap-2 border-t border-neutral-800 p-3"
        >
          <input
            ref={inputRef}
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={1000}
            aria-label={REANIMATE.ghost.inputLabel}
            placeholder={REANIMATE.ghost.placeholder}
            disabled={sending}
            className="min-w-0 flex-1 rounded-md border border-neutral-800 bg-crypt px-3 py-2 font-mono text-sm text-neutral-100 caret-pumpkin placeholder:text-neutral-500 focus:border-pumpkin focus:outline-none focus:ring-1 focus:ring-pumpkin/60 disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={sending || draft.trim() === ""}
            className="rounded-md bg-gradient-to-b from-[#ff8a3d] to-pumpkin px-4 py-2 font-mono text-sm font-semibold text-black transition-shadow hover:shadow-[0_0_20px_4px_rgba(255,107,26,0.45)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pumpkin disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none"
          >
            {REANIMATE.ghost.send}
          </button>
        </form>
      )}
    </div>
  );
}

// ---- the panel ------------------------------------------------------------

export function ReanimationPanel({ result }: { result: ResurrectResult }) {
  const [selected, setSelected] = useState<Mode | null>(null);
  const [slots, setSlots] = useState<Slots>({ evolve: { status: "idle" }, triptych: { status: "idle" }, ghost: { status: "idle" } });
  const controllers = useRef<Partial<Record<Mode, AbortController>>>({});
  const ghostChat = useGhostChat(result);

  useEffect(() => {
    const live = controllers.current;
    return () => Object.values(live).forEach((c) => c?.abort());
  }, []);

  const start = useCallback(
    async (mode: Mode) => {
      controllers.current[mode]?.abort();
      const ctl = new AbortController();
      controllers.current[mode] = ctl;
      setSlots((s) => ({ ...s, [mode]: { status: "loading" } }));

      const out = await post("/api/reanimate", { extracted: result, mode }, ctl.signal);
      if (ctl.signal.aborted) return;

      const slot: Slot<unknown> = !out.ok
        ? { status: "error", error: out.error }
        : VALID[mode](out.data)
          ? { status: "ready", data: out.data }
          : { status: "error", error: { code: "bad_model_answer" } };
      setSlots((s) => ({ ...s, [mode]: slot }));
    },
    [result]
  );

  if (!canReanimate(result.extracted)) return null;
  const eligible = eligibleModes(result.extracted);

  function choose(mode: Mode) {
    setSelected(mode);
    if (slots[mode].status === "idle") void start(mode);
  }

  const slot = selected ? slots[selected] : null;
  const name = siteName(result.originalUrl);

  return (
    <section
      aria-labelledby="reanimation-heading"
      className="mt-10 rounded-b-md rounded-t-2xl border border-pumpkin/30 bg-tomb/60 p-5 sm:p-6"
    >
      <h3 id="reanimation-heading" className="font-display text-xl font-bold tracking-wide text-pumpkin">
        {REANIMATE.heading}
      </h3>
      <p className="mt-1 text-sm text-neutral-400">{REANIMATE.intro}</p>

      <div role="group" aria-label={REANIMATE.heading} className="mt-5 grid gap-3 sm:grid-cols-3">
        {MODES.map((mode) => {
          const on = selected === mode;
          const can = eligible[mode];
          return (
            <button
              key={mode}
              type="button"
              aria-pressed={on}
              disabled={!can}
              onClick={() => choose(mode)}
              className={`rounded-md border px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pumpkin disabled:cursor-not-allowed disabled:opacity-50 ${
                on ? "border-pumpkin bg-pumpkin/10" : "border-neutral-800 bg-crypt hover:border-pumpkin/60"
              }`}
            >
              <span className={`block font-display text-lg font-bold tracking-wide ${on ? "text-pumpkin" : "text-neutral-100"}`}>
                {REANIMATE.modes[mode].label}
              </span>
              <span className="mt-1 block text-xs leading-relaxed text-neutral-400">
                {can ? REANIMATE.modes[mode].hint : REANIMATE.needs[mode]}
              </span>
            </button>
          );
        })}
      </div>

      {selected && slot && (
        <div key={selected} className="mt-6 animate-rise-in motion-reduce:animate-none">
          {slot.status === "loading" && <Reanimating mode={selected} />}
          {slot.status === "error" && <PanelAlert error={slot.error} onRetry={() => void start(selected)} />}
          {slot.status === "ready" && selected === "evolve" && <EvolvePreview site={(slot as Slot<RewrittenSite> & { status: "ready" }).data} name={name} />}
          {slot.status === "ready" && selected === "triptych" && <TriptychView data={(slot as Slot<Triptych> & { status: "ready" }).data} />}
          {slot.status === "ready" && selected === "ghost" && <GhostChat session={(slot as Slot<GhostSession> & { status: "ready" }).data} chat={ghostChat} />}
        </div>
      )}

      <p className="mt-5 text-center text-xs italic text-neutral-500">{REANIMATE.caption}</p>
    </section>
  );
}
