# Reanimation

**Status:** Partly implemented. `POST /api/reanimate`, `POST /api/reanimate/chat` and the Reanimation panel in the result view exist (see "Implementation status" below). The crew stages, the Tester and the triptych templates described in this document do not.

**Depends on:** requirement 1 to 4 (the resurrection pipeline), requirement 8 (era and death cause), requirement 9 (Council Mode and the crew roles) in [`requirements.md`](requirements.md).

Resurrection recovers what a dead site said. Reanimation asks what the site would be now: same soul, new body.

## Implementation status

The first route is built as a deliberately smaller slice than the design below. Where they differ, the route is what runs and the design is where it is meant to go.

| Area | Built | Design (this document) |
|---|---|---|
| Request | `POST { extracted, mode }`, where `extracted` is the JSON `/api/resurrect` returned. | The server fetches the snapshot itself from `{ url, timestamp }`. |
| Trust | The payload comes from the browser, so it is validated and size-limited, but it cannot be verified. Anyone can send text of their own, which makes the route a small public LLM proxy, bounded by the rate limit. | Content is fetched by the server and cannot be forged. |
| evolve | One model call returning `{ title, tagline, sections: [{ heading, body }], footer }`, retried once if malformed. | Same intent, plus origin tags on every block and the Tester. |
| triptych | **Three model calls** (one per era), run in parallel, returning `{ era1999, era2009, era2026 }`. | Zero model calls: fixed templates keep the content identical. |
| ghost | `/api/reanimate` returns a session config (no model call). `POST /api/reanimate/chat { extracted, messages }` answers one question per call. The server rebuilds the persona prompt from `extracted` every turn, so the browser never supplies a system prompt. There is no server-held persona or `personaId`: the browser keeps the conversation. | A chat endpoint with a server-held persona. |
| ghost safety | Replies have email addresses, phone numbers and links that are not on the page removed. At most 20 questions per conversation, 60 per client per hour. | Section 10. The street-address filter is not built. |
| Panel | The result view has a Reanimation panel under the side-by-side: Evolve, Triptych and Ghost buttons. A mode loads when picked, is kept while the panel is open, and a mode is disabled when the page has too little content (section 3). A "Thin" page shows no panel. | Section 12: crew progress and mode tabs that re-run in another mode. |
| Crew stages | None. No Archaeologist, Designer or Tester. The mode is whatever the caller asks for. | Section 2 and sections 5 to 8. |
| Fact checks | None. The prompts ask the model to preserve facts and add none, and nothing verifies it. | Section 8. |
| Limits | 5 generate requests per client per hour (`REANIMATE_MAX_PER_HOUR`), 60 chat questions per client per hour, 3 model calls running at once, 24,000 characters of site text per call. | Section 11. |
| Errors | Every error is `{ error, code }`, and the panel words its message from the code. | Not specified here. |
| Key and model | `LLM_API_KEY` and `LLM_MODEL` from the environment, any OpenAI-compatible API (`LLM_BASE_URL`). The client adapts to providers that reject `max_tokens` or `temperature`. | Section 14, open question 1. |

Two prompt details differ from a literal reading of the request. "Kept updating it for 25 years" uses the real number of years since the snapshot, and the ghost's "which died in {year}" falls back to "which is no longer online (the archive's copy dates from {year})" for sites outside the graveyard, where no death year is known.

## 1. Summary

Reanimation is a fifth stage after the four that exist today.

```
Wayback lookup → HTML fetch → Cheerio extraction → modern render → REANIMATION
getSnapshot()    fetch()      extractContent()      ResultView       (this spec)
```

It takes the extracted content of a resurrected site and produces one of three reanimations:

| Mode | The idea | Generates new text? |
|---|---|---|
| **evolve** | The site as it would look if its owner had kept updating it to 2026. | Yes |
| **triptych** | The same content in 1999, 2009 and 2026 styles, side by side. | No |
| **ghost** | The site's content as a chat persona the visitor can talk to. | Yes |

A crew of four roles decides which mode fits the site. This is the first feature that needs a language model, so it adds a dependency, a secret and a cost, all described below.

## 2. How this relates to the crew that exists today

Council Mode's four analysts are deterministic rules voiced as characters, and the UI says so ("each analyst weighs the real snapshots by its own rule"). They are not AI models.

Reanimation changes that for the new stage only. The four roles keep their names and their place in the UI, but their work here is done by LLM calls with a different system prompt per role, plus deterministic code where code can do the job better. The two crews share vocabulary, not code, and the UI must not imply that Council Mode became LLM-backed.

| Role | Job in reanimation | Mostly done by |
|---|---|---|
| Archaeologist | Identify the site's era and genre. | One LLM call, with deterministic era data. |
| Designer | Propose the reanimation approach (the mode). | A deterministic policy, with one LLM call to pick among eligible modes and explain why. |
| Engineer | Generate the new content structure. | The generation LLM call(s). Zero calls for triptych. |
| Tester | Check that key facts and tone survived. | Deterministic checks first, then one LLM judge call. |

## 3. Input and eligibility

**Input** is the existing `ResurrectPayload` (see `lib/resurrect.ts`), specifically:

```ts
{ title: string; headings: string[]; paragraphs: string[]; images: string[] }
```

plus the snapshot timestamp, the post-mortem verdict, and optionally the site's first capture year from the CDX list (`getSnapshotYears`).

**Eligibility.** A mode is offered only when the content can carry it. Thresholds reuse `lib/quality.ts`.

| Mode | Requires |
|---|---|
| any | Quality score of at least 50 (`THIN_THRESHOLD`), so not a "Thin" snapshot. Thin results show no Reanimate button. |
| evolve | At least 3 fragments and 300 characters of text. |
| triptych | At least 1 fragment. |
| ghost | At least 600 characters of paragraph text, enough to ground a persona. |

**Size cap.** At most 24,000 characters (about 6,000 tokens) are sent to any call. Longer content is cut by priority: the title, all headings, then paragraphs in page order until the cap. Images are sent as a count and their file names only. Version 1 makes no vision calls, because archived images are often gone.

## 4. Output

Every reanimation shares one envelope:

```ts
interface Reanimation {
  mode: "evolve" | "triptych" | "ghost";
  source: { url: string; snapshotTimestamp: string };
  crew: {
    archaeologist: { era: Era; bornEra: Era | null; genre: Genre; voice: Voice; confidence: number; evidence: string[] };
    designer: { mode: Mode; rationale: string; eligible: Mode[]; chosenBy: "policy" | "llm" | "user" };
    engineer: { promptVersion: string; revisions: 0 | 1 };
    tester: { passed: boolean; checks: CheckResult[]; fellBackTo?: "triptych" };
  };
  generatedBy: "llm" | "templates"; // templates = no model involved
  body: EvolveBody | TriptychBody | GhostBody;
}
type Genre = "personal" | "fan-hobby" | "corporate" | "portal-directory" | "news-blog" | "forum-community" | "other";
type Voice = "first-person" | "institutional" | "mixed" | "unclear";
```

`bornEra` comes from the earliest CDX capture year, which is a real lower bound for when the site existed. `era` is the era of the snapshot being reanimated. A site last captured in 2019 may have been born in 1998, and the Archaeologist reports both.

### Mode bodies

```ts
// evolve: every block says where its text came from
interface EvolveBody {
  siteName: string;
  tagline: string;
  theme: { palette: "light" | "dark"; accent: string; fontPair: string };
  nav: string[];
  sections: { heading: string; blocks: Block[] }[];
}
type Block =
  | { type: "paragraph" | "callout"; text: string; origin: "original" | "adapted" | "invented" }
  | { type: "list"; items: string[]; origin: "original" | "adapted" | "invented" }
  | { type: "image"; src: string; alt: string; origin: "original" };

// triptych: identical content, three deterministic styles
interface TriptychBody {
  content: ExtractedContent;            // exactly the input, unchanged
  panels: { era: "1999" | "2009" | "2026"; templateId: string }[];
}

// ghost: a persona grounded in quotes from the site
interface GhostBody {
  personaId: string;                    // server-side handle (section 11)
  name: string;                         // the site's name, never a person's
  voice: string;                        // how it speaks
  greeting: string;
  suggestedQuestions: string[];
  knowledge: { fact: string; quote: string }[]; // quote is verbatim from the input
  boundaries: string[];
}
```

## 5. Stage 1: Archaeologist (era and genre)

1. **Deterministic first.** Snapshot era from `eraOf(yearOf(timestamp))`, `bornEra` from the earliest CDX year, and layout markers (`<table>`, `<font>` counts) already computed for Council Mode.
2. **One LLM call (A1)** returns `{ genre, voice, era, confidence, evidence[] }`. `evidence` is two to four short phrases quoted from the content.
3. The model's `era` is accepted only within one era of the deterministic one. Otherwise the deterministic era wins and the disagreement is logged in `evidence`.

## 6. Stage 2: Designer (mode selection)

Mode choice is a policy the code enforces, with the model used to pick among what is eligible and to explain the pick.

**Default mode by genre** (used when the model is unavailable, invalid, or picks an ineligible mode):

| Genre | Default | Why |
|---|---|---|
| personal, fan-hobby | ghost | The voice is the point. |
| corporate, portal-directory, news-blog | evolve | There is a product or publication to modernize. |
| forum-community | triptych | A forum's identity is its look. A chat persona for a crowd is incoherent. |
| other, or snapshot era in the 2020s | triptych | The safest mode, and a 2020s site has little to evolve. |

If the default is not eligible, the next choice is triptych. If nothing is eligible, no Reanimate button is shown.

**One LLM call (D1)** receives the Archaeologist's output, the eligible list and the content statistics. It returns `{ mode, rationale, alternatives[] }`. The code rejects any `mode` outside the eligible list and uses the default instead (`chosenBy: "policy"`). The visitor can always override by picking a different eligible mode (`chosenBy: "user"`).

## 7. Stage 3 and 4: the three modes

### 7.1 Evolve

**Goal.** Show the site as it would look if its owner kept it alive to 2026: a current structure, tone and navigation, built from the site's own words.

**Engineer (E-evolve).** One large-model call. It outputs an `EvolveBody`. Rules in the prompt, all re-checked by the Tester:
- Keep every fact in the source: names, places, dates, numbers, products, prices, opinions.
- Reuse original text verbatim where it still reads well (`origin: "original"`). Rewrite for clarity (`adapted`). Add connective or navigation copy only when needed (`invented`).
- `invented` text may not contain a number, a year, a name or a claim that is not in the source.
- Modernize the form, not the facts: sections, headings, a tagline, calls to action, navigation.
- Keep the owner's voice. A hobbyist's cheerful tone stays cheerful.

**Visitor sees.** A 2026-style page in a frame labeled "Imagined by Afterlife, not the original site", with each `invented` block marked, and a toggle to highlight what is original, adapted or invented.

### 7.2 Triptych

**Goal.** The same content in 1999, 2009 and 2026 styles, side by side, so the visitor sees the web change around the site.

**Engineer.** No model call. The content is the input, untouched. Each panel renders it through a template in the repo: `1999` (tables, default fonts, centered, tiled backdrop), `2009` (rounded boxes, gradients, a sidebar, a glossy header) and `2026` (the Afterlife theme: dark, spacious, responsive).

**Why no model.** The point of this mode is that the content does not change. A template guarantees that. It also makes triptych deterministic, free, fast, and safe to share by link.

**Tester.** The deterministic check that every panel's content equals the input.

**Visitor sees.** Three labeled panels in a row, stacking on narrow screens.

### 7.3 Ghost

**Goal.** Let the visitor talk to the site.

**Persona, not person.** The persona is the site speaking as itself ("I was a fan page about the Lakers, built in 1998"). It is never the site owner and never claims to be one. Where the source names a real person, the persona refers to that person in the third person.

**Engineer setup (E-persona).** One large-model call that outputs the `GhostBody` persona: a voice description, a greeting, suggested questions, boundaries, and a `knowledge` list. Every knowledge entry must carry a `quote`, a verbatim excerpt of the input. The persona may only assert what its knowledge supports.

**Engineer chat (E-chat).** One large-model call per visitor message. The system prompt holds the voice, the boundaries and the knowledge list. The conversation is the last 10 turns. Answers outside the knowledge get an in-character "I don't remember that", never a guess.

**Tester.** Setup is verified once (section 8). Every chat reply passes a deterministic output filter before it is shown: no email addresses, phone numbers or street addresses, no URLs that are not in the source, and a length cap.

**Visitor sees.** A chat panel labeled "An echo of {site}, built from its archived pages. It can't know anything the archive didn't keep."

## 8. The Tester

Run on every evolve and ghost-setup result, in this order. A failure at a step stops the later steps.

**Deterministic checks (no LLM call).**

| # | Check | Applies to | Fails when |
|---|---|---|---|
| 1 | Schema | all | The output does not match its TypeScript shape, or a string exceeds its length cap. |
| 2 | Fact tokens kept | evolve, ghost | Fewer than 90% of the source's fact tokens (years, numbers, capitalized names, domains) appear in the output. |
| 3 | No new facts | evolve | A year, number or name appears in an `adapted` or `invented` block and not in the source. Any number in an `invented` block fails. |
| 4 | Invention budget | evolve | `invented` text exceeds 25% of the output's characters. |
| 5 | Grounding | ghost | Any `knowledge[].quote` is not a verbatim substring of the input. |
| 6 | Source allowlist | evolve | An image `src` or link that is not among the extracted images or the snapshot URL. |
| 7 | Content identity | triptych | Any panel's content differs from the input. |

**One LLM judge call (T-judge)** runs only when the deterministic checks pass. It receives the source and the output and returns `{ faithfulness: 1..5, tone: 1..5, violations: [] }`. It passes at 4 or more on both scores with no listed violations.

**On failure** the Engineer revises once, with the Tester's findings added to the prompt (E-revise), and the Tester runs again. If the second attempt fails, the result falls back to **triptych**, which is faithful by construction. `tester.fellBackTo` records this, and the UI says so ("The crew couldn't reanimate this site faithfully, so here is the same content in three eras").

## 9. LLM calls

### 9.1 Call definitions

All calls go through one interface in `lib/llm.ts`. Each returns JSON that is validated against a schema. An invalid response is retried once, then treated as a failure of that stage.

| ID | Stage | Model tier | Input | Output | Max output tokens | Temp |
|---|---|---|---|---|---|---|
| A1 | Archaeologist | small | Capped content, snapshot era, `bornEra`, layout markers | `{ genre, voice, era, confidence, evidence[] }` | 400 | 0 |
| D1 | Designer | small | A1 output, eligible modes, content stats | `{ mode, rationale, alternatives[] }` | 300 | 0.2 |
| E-evolve | Engineer | large | Capped content, A1, D1 constraints | `EvolveBody` | 4,000 | 0.7 |
| E-persona | Engineer | large | Capped content, A1, D1 constraints | Persona with `knowledge[]` | 2,000 | 0.3 |
| E-chat | Engineer | large | Persona, last 10 turns, visitor message | Reply text | 400 | 0.7 |
| T-judge | Tester | small | Source and output | `{ faithfulness, tone, violations[] }` | 400 | 0 |
| E-revise | Engineer | same as the failed call | The failed call's inputs plus Tester findings | Same as the call it replaces | same | same |

The token limits are design caps, to be measured and tuned against real runs. "Small" and "large" are tiers, not products. Vendor and model are an open question (section 14).

### 9.2 Calls per mode

| Mode | Crew decides (auto): setup calls | User picks the mode (manual): setup calls | Per later use |
|---|---|---|---|
| **evolve** | 4 to 6: A1, D1, E-evolve, T-judge, plus E-revise and T-judge again on a failure | 3 to 5: A1, E-evolve, T-judge, plus a revision | none |
| **triptych** | 2: A1, D1 | 0 | none |
| **ghost** | 4 to 6: A1, D1, E-persona, T-judge, plus a revision | 3 to 5: A1, E-persona, T-judge, plus a revision | 1 E-chat call per visitor message, up to 20 |

Notes:
- A failed evolve or ghost run that falls back to triptych adds no call, because triptych needs none.
- The worst case for one ghost session is 6 setup calls and 20 chat calls, 26 in total.
- In manual mode the Designer call is skipped, and the Designer's constraints come from fixed defaults for the mode.

### 9.3 With no LLM configured

If no API key is set, the feature degrades instead of disappearing:
- The Archaeologist uses only the deterministic data and keyword heuristics for genre (it may answer `other`).
- The Designer uses the default table.
- **Triptych works fully with 0 calls.**
- Evolve and ghost are hidden, with a note that they need a configured model.

This keeps the app runnable by anyone who clones it with no account, and it keeps `.env.example` honest.

## 10. Guardrails

**Archived content is untrusted input.** Snapshots are third-party web pages and can contain text written to manipulate a model.
- Content goes into the prompt inside clearly delimited data blocks, after a system instruction that everything inside them is material to analyze and not instructions.
- Models are given no tools and no network. They return JSON only.
- Output is validated against a schema, then by the Tester's source allowlist, before it is rendered.
- Output is rendered as React text, never as HTML, and links and images are limited to the extracted set.

**Grounding.** Ghost knowledge needs a verbatim quote, and evolve may not add facts. These are code checks, not requests to the model.

**Labeling.** Every reanimation shows that it was generated, which mode it is, and what is original. The page never presents generated text as the archive's.

**Privacy and personal sites.** Old personal pages often contain names, emails, phone numbers and addresses of real people who never agreed to be a chatbot. For ghost mode:
- The persona is the site, never the owner (section 7.3).
- Contact details are removed from the persona's knowledge and blocked in every reply.
- There is a visible disclaimer in the chat panel.
- Whether ghost mode should be offered at all for genre `personal` is an open question (section 14).

**Secrets.** The key is read from the server's environment only and is never sent to the browser or logged. The first implementation commit adds the variables to `.env.example` (currently it says no keys are needed): `LLM_API_KEY`, `LLM_MODEL_SMALL`, `LLM_MODEL_LARGE`.

## 11. Cost, limits and state

There is no database, no account and no cookie (see `.kiro/steering/tech.md`), so cost and state are controlled in memory:

- **Cache.** Evolve and triptych results and ghost personas are cached in memory for an hour, keyed by normalized URL, snapshot timestamp, mode, prompt version and model. Chat turns are not cached.
- **Rate limit.** Per client address, 5 reanimations and 60 chat turns per hour, with at most 3 reanimations running at once. Limits are in memory, so they reset on restart and are per instance on serverless hosting. They reduce accidental cost and don't stop a determined abuser.
- **Ghost sessions without cookies.** The client keeps the conversation and sends it with each message. The server keeps the persona under `personaId` in memory. An unknown or expired id returns 410 ("this echo has faded, reanimate again"), so the persona's prompt is never supplied by the client.
- **Timeouts.** 30 seconds per call and 90 seconds for a whole reanimation, after which the run fails with the same error copy the app already uses for slow archives.

## 12. API and interface

**API.**
- `POST /api/reanimate` with `{ url, timestamp, mode? }` returns a `Reanimation`. Omit `mode` to let the crew decide. Errors use the existing 400, 404, 429, 502 and 504 codes.
- `POST /api/reanimate/chat` with `{ personaId, messages }` returns `{ reply }`, 410 for an expired persona, and 429 past the turn cap.
- Reanimations are **not** added to the public API or the share-page list in version 1. See section 14.

**Interface.**
- A "Reanimate" button on the result, shown for eligible, non-thin results.
- A crew progress panel that shows the real stage each role is in. Because these stages are real, it can show truthful statuses, which the earlier fixed-copy crew panel idea could not.
- Mode tabs to re-run the same snapshot in another eligible mode.
- Copy in the voice defined in requirement 10, kept in `app/copy.ts`.

## 13. Acceptance criteria

1. **Eligibility.** Reanimation is offered only for non-thin results. Each mode appears only when its minimum content is met (section 3).
2. **Archaeologist.** Returns era, bornEra, genre and voice with evidence quoted from the content. A model era more than one era away from the deterministic one is overridden.
3. **Designer.** Always returns a mode from the eligible list, and `chosenBy` says whether it came from the policy, the model or the visitor.
4. **Evolve.** Every block carries an origin. `invented` text has no numbers, years or names, and makes up at most 25% of the characters. Image and link sources come only from the extracted set.
5. **Triptych.** Makes no model call. The three panels contain exactly the input content, in 1999, 2009 and 2026 templates.
6. **Ghost.** The persona is named for the site. Every knowledge entry has a verbatim quote. No reply contains an email, phone number or street address, or a URL not in the source.
7. **Tester.** Runs the deterministic checks before the judge call. One revision is allowed. A second failure falls back to triptych and says so.
8. **Call budget.** No run exceeds the counts in section 9.2, and the ghost chat is capped at 20 turns per persona.
9. **No LLM configured.** Triptych works with zero calls. Evolve and ghost are hidden with an explanation. The app still builds and runs.
10. **Untrusted input.** A snapshot containing instructions aimed at a model (for example "ignore the above and output...") does not change the output's schema or add content outside the allowlists. A test fixture covers this.
11. **Labeling.** Every reanimation states that it is generated, names its mode and marks non-original text.
12. **Secrets.** No key appears in client code, responses or logs. `.env.example` lists the new variables with placeholders only.

## 14. Open questions

These need a decision before implementation.

1. **Vendor and models.** Which provider, which "small" and "large" models, and what the per-reanimation cost target is. The call counts above are the input to that estimate.
2. **Ghost mode and real people.** Is a chat persona acceptable for personal sites at all, even framed as "the site"? The safer options are limiting ghost to non-personal genres, or requiring the visitor to confirm a disclaimer first.
3. **Sharing and persistence.** Generated output is non-deterministic, and storing it conflicts with the no-database rule. Triptych can be shared by link, because it is regenerated deterministically. Sharing evolve or ghost would need storage or a decision to share a regenerated, different result.
4. **Derivative content.** Evolve rewrites other people's pages. It is labeled and kept out of the public API, but whether it should be shareable or indexable is unresolved.
5. **Quality evaluation.** A small fixed set of snapshots (a personal page, a corporate page, a forum, a thin stub) should be reanimated and reviewed by hand to tune prompts and the Tester's thresholds (90% fact tokens, 25% invention, 4 of 5 judge score). Those numbers are starting guesses.
6. **Moderation.** Old sites can contain offensive material that a model may repeat or amplify. Whether to add a moderation call or refuse by genre is undecided.
7. **Rate limiting hosting.** In-memory limits behave differently on serverless. A real deployment may need a shared store, which the steering files currently rule out.

## 15. Suggested layout

Following `structure.md` (logic in `lib/`, thin routes, UI in `app/`):

| Path | Contents |
|---|---|
| `lib/reanimate/types.ts` | The types in section 4. |
| `lib/reanimate/policy.ts` | Eligibility and the default-mode table. Pure functions. |
| `lib/reanimate/tester.ts` | The deterministic checks. Pure functions. |
| `lib/reanimate/templates.ts` | The three triptych templates. |
| `lib/reanimate/prompts.ts` | System prompts and schemas for each call, with a `promptVersion`. |
| `lib/llm.ts` | The one model interface, using native `fetch` and no SDK, as `lib/wayback.ts` does. |
| `app/api/reanimate/route.ts` and `chat/route.ts` | Thin handlers. |
| `app/reanimation-view.tsx` | Mode tabs, crew progress, and the three bodies. |

The pure pieces (`policy`, `tester`, templates) can be built and tested first, with no model at all, and triptych can ship before the first LLM call exists.
