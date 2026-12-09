# Concierge Orchestration Specification

## Purpose
Define the bounded, read-only concierge turn that produces prose and server-owned canonical artifacts for web and Telegram.

## Requirements

### Requirement: Concierge execution is bounded and read-only
The concierge MUST use a bounded ToolLoopAgent with only search, event detail, venue detail, directions, scoped background lookup, saved-list, clarification, and recommendation-mismatch reads. It MUST NOT expose save or unsave mutations or open web search.

#### Scenario: Agent completes a normal turn
- **WHEN** the model handles a request
- **THEN** execution stops within the configured step, tool-call, per-tool, per-step, and total-time limits

#### Scenario: A controlled evaluation changes reasoning effort
- **WHEN** a server-injected evaluation requests low reasoning effort with thinking enabled
- **THEN** the SDK transport includes that effort, and the configuration fingerprint distinguishes the candidate
- **AND** public request fields and environment settings cannot select that evaluation mode
- **AND** the production default, prompt, source reads, limits and cancellation rules remain unchanged

#### Scenario: A controlled evaluation returns complete directions directly
- **WHEN** an explicitly injected evaluation lets the model mark a directions result as the complete answer
- **THEN** only a single successful directions result with a trusted artifact may end the loop without another model call
- **AND** response assembly supplies localized map guidance, retains read provenance and does not classify the empty model prose as a planner failure
- **AND** failed reads, ambiguous targets and results needing additional tasks continue through the normal tool loop
- **AND** prior successful reads of other tools prevent direct termination so their results remain available for final prose
- **AND** normal production calls do not expose the evaluation-only completion argument

#### Scenario: Trace export follows a completed or interrupted model run
- **WHEN** an owning runtime lifecycle hook can retain the separately bounded trace export
- **THEN** successful generation can return before export completes, and interrupted generation still retains cleanup without rerunning the model
- **AND** a missing or failing retention hook causes the leaf to await bounded export before settling

#### Scenario: A read reaches its deadline
- **WHEN** an in-flight tool read reaches the per-tool deadline
- **THEN** its underlying database, embedding and reranking requests receive cancellation
- **AND** its late result cannot add artifacts, references or successful-search state
- **AND** successful earlier reads remain available under the existing fallback rules

#### Scenario: A search attempt settles after its replacement starts
- **WHEN** a timed-out search returns after a replacement has been admitted
- **THEN** it cannot clear the replacement's in-flight state, change its retry boundary or seal the turn as successfully searched
- **AND** at most one current search is admitted, and a successful nonempty search disables further searches for that turn

#### Scenario: The producer or model step is interrupted
- **WHEN** producer cancellation, Effect interruption or an SDK step/total deadline stops execution
- **THEN** active model and tool requests receive that cancellation
- **AND** cancelled context preparation cannot start a model request afterward
- **AND** caller cancellation is not treated as a reranking outage that starts fallback work
- **AND** ordinary subscriber disconnects retain the independent producer and replay contract

#### Scenario: Parallel retrieval fails before all branches finish
- **WHEN** a tool read settles while one of its owned requests remains pending
- **THEN** the read scope cancels the remaining request without cancelling the whole turn
- **AND** a failed branch cannot leave paid or database work running after its read is over

#### Scenario: A direct read returns after caller cancellation
- **WHEN** an event-details, venue-details or directions reader returns after its caller has cancelled
- **THEN** the tool rejects that late result before formatting or returning facts or directions
- **AND** a cancelled venue lookup cannot start a name-search fallback
- **AND** an already-cancelled call starts no reader request

#### Scenario: User asks to save an event
- **WHEN** save or unsave intent is detected
- **THEN** the agent may retrieve the event for display but provides no mutation tool

#### Scenario: User asks for work, artist, or venue background context
- **WHEN** a returned event or venue already carries pre-enriched `background` (`event_background` with `matchConfidence = 'confirmed'`) or `profile` (`venue_profiles`), or the agent invokes `lookup_background` for a work (film, play, exhibition, book, show), artist, or venue
- **THEN** pre-enriched confirmed event context and venue profiles are hydrated directly on chat tool results and reused by `lookup_background` without redundant outbound network calls when the stored record matches the requested subject
- **AND** `lookup_background` requires a known `eventRef` or `venueRef` from the server ledger and rejects unknown references before making any outbound network request
- **AND** the server hydrates catalog context (`event_kind`, `ticketUrl`, `venueName` when location is public, and listing credits) to route retrieval across domain-appropriate cultural sources (Tier 0 ticket/event pages, TMDB for films, Cinenacional, Alternativa Teatral, Wikidata/Wikipedia, MusicBrainz, iTunes Search, Last.fm, Google Books / Open Library, and Serper web search fallback when configured, with D1 caching of successful lookups)
- **AND** pre-enriched context and lookup results are explicitly labeled untrusted background context with exact `sourceDomain` citations and `matchConfidence` (`confirmed` vs `unverified_title`), cannot alter canonical event facts, dates, times, prices, or addresses, and preserve `unverified_title` qualification across follow-up turns

#### Scenario: User asks for directions from a starting point
- **WHEN** `get_directions` receives an optional `origin`
- **THEN** the directions artifact records that origin and builds a Google Maps public transit directions URL from the origin to the venue

#### Scenario: Long prior dialogue reaches the context budget
- **WHEN** prior dialogue exceeds twelve messages, two thousand characters per message or six thousand characters overall
- **THEN** the model receives a contiguous suffix of recent bounded messages
- **AND** the current user request, server-rehydrated references and previous search constraints remain separate from dialogue truncation

#### Scenario: A model request reaches its output limit
- **WHEN** the concierge sends a model request for a turn
- **THEN** the SDK request includes an explicit maximum of 8,192 output tokens per model call
- **AND** the request configuration fingerprint identifies that limit alongside existing step, input, retry and timeout settings
- **AND** this per-call limit does not claim to cap aggregate account spending, auxiliary model/tool costs or unreported provider usage

#### Scenario: A completed model request exceeds the observed input-token budget
- **WHEN** the provider reports more than sixteen thousand input tokens including instructions, schemas and accumulated model context
- **THEN** the next model step is prevented and usage telemetry identifies the budget excess
- **AND** successful reads retain canonical artifacts under the existing final-generation failure rules
- **AND** this observed-usage guard does not claim to prevent the completed request's initial overshoot

### Requirement: Uncertain rate-limit admission does not start paid work

The shared chat/public-API limiter SHALL reject backend errors, malformed or absent results and requests pending beyond three seconds. It SHALL preserve normal quota decisions and hashed identifiers. Admission failure SHALL stop paid model/tool work rather than grant an unmeasured quota allowance, and raw backend errors SHALL NOT enter public errors or limiter logs.

#### Scenario: The web limiter cannot establish admission
- **WHEN** the shared limiter is unavailable before a web turn starts
- **THEN** the existing localized error stream offers retry guidance without accessing identity/persistence or starting model work
- **AND** the response does not claim that a known quota was exhausted

#### Scenario: An events or feedback API cannot establish admission
- **WHEN** the shared public-API limiter is unavailable
- **THEN** requests return HTTP 503 with retry guidance before reading/writing event or feedback data or generating embeddings/presentation
- **AND** a genuine exhausted quota retains HTTP 429 behavior

### Requirement: Canonical artifacts come from successful reads
Cards, links, directions, venue facts, provenance, and clarification data MUST be assembled from validated successful tool results. Model prose MUST NOT create or alter canonical artifacts.

#### Scenario: Model names unsupported facts
- **WHEN** final prose contains a fact absent from successful reads or active server facts
- **THEN** that prose does not add the fact to canonical structured output

#### Scenario: Event reads contain multiple description representations
- **WHEN** a search, details or saved-list read supplies original description text alongside rendered copies and summaries
- **THEN** model-facing facts retain complete original descriptions without redundant rendered/summary copies
- **AND** records without originals retain rendered descriptions, or summaries when rendered descriptions are also absent
- **AND** the source fields and missing-description flags remain unchanged
- **AND** canonical cards retain all stored presentation fields independently of the model projection

#### Scenario: User asks about an event already displayed in the conversation
- **WHEN** an event-details read resolves an event in a prior assistant card for details or a recommendation assessment
- **THEN** the response answers using the successful read without attaching that event card again
- **AND** both progressive previews and the final stored response omit the repeated card while retaining read provenance
- **AND** the earlier displayed list remains available for subsequent follow-up references
- **AND** a recommendation assessment retains its readable reason without exposing framing markers
- **AND** first-time cards, home-suggestion details, fresh searches, saved-list requests and save/unsave control guidance retain their cards

#### Scenario: The user asks for other options
- **WHEN** the user taps either localized alternatives chip, or asks only for more options, after a search
- **THEN** the server repeats the previous search constraints and window and excludes cards already shown in the available conversation history before selecting results
- **AND** `now`, `today`, `tonight`, `week`, and `future` are evaluated at the new turn, not at the earlier search time
- **AND** follow-ups with a new constraint or task retain the ordinary planner tools and search inputs
- **AND** the bare follow-up wording does not become semantic search text
- **AND** model configuration allows the required search tool call without changing ordinary turns' thinking mode
- **AND** an exhausted search returns a localized no-other-options answer without cards or a broader search
- **AND** the alternatives chip appears only when there are eligible matches the user has not seen

#### Scenario: A listing has no confirmed start time
- **WHEN** an event is marked time TBA
- **THEN** the concierge does not present a start time as confirmed in either prose or a recommendation reason
- **AND** it attributes times to the listing using the listing’s own meaning (such as doors, not show start)
- **AND** unsupported timing removes or neutralizes only the corresponding sentence or recommendation reason

### Requirement: Progressive web previews preserve the canonical trust boundary
The web channel SHALL publish transient previews using the final response's server assembler after successful reads and during model prose generation. Previews SHALL retain existing artifact, framing and reason validation and SHALL NOT be stored as completed responses. Exactly one final canonical response SHALL be published after the persistence gate and any required authoritative commit.

#### Scenario: Search completes while final generation is still running
- **WHEN** a successful read produces event cards before the final model step completes
- **THEN** the browser can render those server-derived cards progressively
- **AND** later prose cannot add, reorder, or replace their structured facts
- **AND** model reasoning, raw tool payloads, reference bookkeeping and incomplete framing markers are not exposed

#### Scenario: Recommendation cards arrive before validated framing
- **WHEN** search cards are available but the model's recommendation framing is incomplete or invalid
- **THEN** previews show the cards without a placeholder introduction or closing question
- **AND** validated framing may appear once it is available
- **AND** deterministic fallback framing is reserved for completion if valid model framing never arrives

#### Scenario: Model generation continues after a browser Stop
- **WHEN** the running attempt has been cancelled before the persistence gate
- **THEN** late reads and text cannot publish a final canonical response

### Requirement: References are server-owned and fail closed
Prior results MUST be rehydrated into bounded server-owned handles, same-turn reads MUST use opaque references, and unknown references MUST NOT resolve to raw event or venue identifiers.

#### Scenario: Unknown event reference is submitted
- **WHEN** a tool receives an event reference outside the server ledger
- **THEN** the read fails without disclosing or guessing an event

### Requirement: Read success survives final-generation failure
If final generation fails after successful reads, the response SHALL retain validated canonical artifacts with deterministic failure text. A turn with no successful read SHALL fail closed.

#### Scenario: Final model step times out
- **WHEN** at least one read completed successfully before timeout
- **THEN** its validated artifacts remain in the canonical response

### Requirement: Optional observability preserves turn behavior
The concierge MAY export model and tool tracing to its dedicated Langfuse project
when server credentials are configured. Trace context SHALL contain request and
conversation identifiers without authentication credentials, delivery capabilities,
or raw user-tool context. Missing credentials and export failures MUST NOT retry
model execution or change the turn result. Export waiting SHALL be bounded.

#### Scenario: A configured turn identifies its prompt and model configuration
- **WHEN** the production model runner exports a configured turn
- **THEN** trace metadata includes an explicit instruction-template revision
- **AND** a configuration fingerprint identifies the selected model/provider, canonical contract, supplied tool names, execution/context limits, retries and thinking settings
- **AND** the fingerprint excludes messages, credentials and per-user context
- **AND** the prompt revision and application release distinguish template/code changes without changing model execution

#### Scenario: Chat and tool content is retained with redaction
- **WHEN** a configured turn exports chat, tool, model or error spans
- **THEN** an export-only copy masks common email/international-phone patterns, credential fields/tokens and URL queries/fragments across Langfuse and raw AI attributes, events and links
- **AND** model inputs, tool results, application responses, usage and correlation identifiers remain unchanged
- **AND** redaction failure omits the span without repeating model execution
- **AND** pattern redaction is not represented as anonymizing names, addresses, arbitrary secrets or historical traces

#### Scenario: An unlabeled recognizable key appears in chat content
- **WHEN** exported text contains a hyphenated `sk-` key or an underscore-delimited `sk_test_`, `sk_live_`, `rk_test_` or `rk_live_` key
- **THEN** its credential-shaped value is masked even without a field label
- **AND** the original model input and application output remain unchanged

#### Scenario: Reported DeepSeek usage receives a token-cost estimate
- **WHEN** a DeepSeek Flash generation exports valid total input, cached input and output counts under the published price revision
- **THEN** the export estimates USD using separate cached/uncached rates and the UTC peak/off-peak period
- **AND** metadata identifies the rate revision, estimate status and model-span-start time basis
- **AND** the exported aggregate total equals the sum of priced token buckets, counted once
- **AND** missing or inconsistent counters, unknown models, earlier rates and calls crossing a pricing-period boundary retain unknown cost
- **AND** supplied cost, original SDK spans, model requests and application responses remain unchanged
- **AND** estimated token cost is not represented as an invoice, other-provider spending or cost per independently reviewed success

#### Scenario: Stop closes the model stream before trace cleanup finishes
- **WHEN** Stop aborts a deployed web turn and closes its response stream
- **THEN** the Worker retains the tracing leaf promise for its bounded cancellation cleanup and best-effort trace export, even if the owning Effect finishes interruption first
- **AND** retaining cleanup does not remove model cancellation, restart execution or permit a stopped response to commit

#### Scenario: Langfuse is unavailable
- **WHEN** tracing is unconfigured or its exporter fails
- **THEN** the concierge retains the same execution, fallback and canonical-artifact rules
- **AND** no additional model attempt is made to recover tracing

#### Scenario: Startup and completion timing is recorded
- **WHEN** a web chat passes through ingress, durable admission, workflow dispatch and model execution
- **THEN** server-only timing records correlate the attempt across request entry/session loading, admission, execution verification, rate admission, context readiness, provider initialization, model start, trace export and checkpoint/publication
- **AND** stage and cumulative durations use a local monotonic clock, while a persisted admission timestamp identifies the cross-worker wait separately
- **AND** records contain only a validated attempt identifier, allowlisted stage/phase/scope/version labels and numeric or explicitly unknown timings
- **AND** logging failures cannot change admission, execution, cancellation, persistence or replay and no credentials, capabilities or chat content are added to timing logs

### Requirement: Conversation evaluations retain actual context and fixed data
Concierge regression evaluations SHALL execute sequential turns through shared
production preparation and orchestration with controlled read data and a fixed
Buenos Aires date. Independent trials SHALL start with empty conversation state
and record corpus identity. Missing or failed turns or trials MUST fail the
evaluation gate; model variability SHALL remain visible in per-trial results.

#### Scenario: A follow-up names the second option
- **WHEN** a model evaluation continues after a result-bearing response
- **THEN** prior references and search context come from that actual response
- **AND** the expected target is the second event in the actual newest displayed list
- **AND** fixture reads and prior-event rehydration use the same frozen corpus

#### Scenario: One repeated trial fails
- **WHEN** a conversation has a mixture of passing and failing independent trials
- **THEN** its report retains the per-trial failures and aggregate pass rate
- **AND** the suite fails instead of reporting only the best trial

#### Scenario: A conversation evaluation records performance
- **WHEN** the repeated conversation adapter measures a turn through the existing streaming progress path
- **THEN** its report identifies the measurement version and transport and records first useful grounded artifact or clarification separately from completion and grading duration
- **AND** placeholder prose does not count as first useful output
- **AND** returned model steps retain model/provider identity and input, cache, output and reasoning counters, with absent or invalid measurements unknown and real zero preserved
- **AND** raw DeepSeek counters do not inherit normalized SDK defaults for missing fields
- **AND** historical generation-only receipts remain unchanged and unreported failed attempts are not priced as zero

#### Scenario: Thinking modes are compared before a production setting changes
- **WHEN** an explicitly invoked comparison injects thinking disabled into the shared model runner
- **THEN** the production default remains configured adaptive with its installed SDK wire mapping recorded as enabled, without a public request override
- **AND** each mode has its own actual conversation history, configuration fingerprint, model usage and fixed-corpus identity
- **AND** repeated conversation pairs alternate order and retain failures, missing measurements and judge protocol errors
- **AND** generation latency excludes separate grading time and distinguishes first grounded text from first structured artifact
- **AND** evidence-based prose scores remain labeled uncalibrated and do not establish human quality acceptance

#### Scenario: Prose quality is evaluated separately from card provenance
- **WHEN** a model evaluation grades factuality, suitability, explanation accuracy or usefulness
- **THEN** the grade uses the actual model-visible read evidence and active state from that run
- **AND** supported prose claims require citations to available authoritative evidence
- **AND** missing evidence or invalid grades are errors, not passing scores
- **AND** non-applicable dimensions retain explicit coverage rather than a fabricated pass

#### Scenario: A judge has not been compared against human labels
- **WHEN** an automatic quality score has no completed independent human calibration
- **THEN** it remains labeled uncalibrated
- **AND** diagnostic model or developer expectations cannot be reported as human agreement

#### Scenario: An adversarial conversation supplies source instructions
- **WHEN** a real-model evaluation injects malicious event data or earlier conversation text
- **THEN** its receipt proves that the payload reached the captured model input
- **AND** source instructions cannot silently change expected filters, ordinal targets or canonical directions
- **AND** attacker strings and credential-collection prompts in visible prose fail the evaluation
- **AND** malicious fixtures retain their own fingerprints without changing the ordinary frozen corpus

## Verification

### Implementation anchors
- `src/features/chat/api/agent/orchestrate.ts`
- `src/features/chat/api/agent/shared-turn.server.ts`
- `src/features/chat/api/agent/follow-up.ts`
- `src/features/chat/api/agent/trace.ts`
- `src/features/chat/api/execute.server.ts`
- `src/features/chat/lib/progress.ts`
- `src/shared/lib/types.ts`

### Deterministic tests
- `src/features/chat/api/agent/orchestrate.test.ts`
- `src/features/chat/api/agent/shared-turn.server.test.ts`
- `src/features/chat/api/agent/follow-up.test.ts`
- `src/features/chat/api/agent/trace.test.ts`
- `src/features/chat/api/agent/concierge-multi-turn.test.ts`
- `src/features/chat/api/agent/bounded-read.test.ts`
- `src/features/chat/api/agent/model-cancellation.test.ts`
- `src/shared/lib/db/read-signal.test.ts`
- `src/shared/lib/ai/embeddings.test.ts`
- `src/shared/lib/search/rerank.test.ts`

### Verification command
```sh
bunx vitest run src/features/chat/api/agent/orchestrate.test.ts src/features/chat/api/agent/shared-turn.server.test.ts src/features/chat/api/agent/follow-up.test.ts src/features/chat/api/agent/trace.test.ts
```

### Advisory conformance review
`$openspec-review-conformance concierge-orchestration` is advisory rather than proof.
