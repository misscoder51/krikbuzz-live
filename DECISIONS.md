# Technical Decisions & Trade-offs

## Phase 1 Decisions (Retained)
- **npm Workspaces Monorepo:** Single root `package-lock.json` for `client/` and `server/`, simplifying single-service deployment.
- **Single Always-On Node.js Service:** `http.createServer(app)` hosts REST APIs, the future Phase 3 `ws` server, the demo simulator, and built `client/dist`.
- **PostgreSQL + Prisma 6.19.3:** Stable relational schema, typed migrations, and UUID PKs.
- **bcrypt + JWT with DB-Backed RBAC:** Server-enforced `FAN`/`ADMIN` roles resolved from PostgreSQL in `requireAuth`; `HS256` algorithm pinned; all-digit `JWT_EXPIRES_IN` values converted to seconds.
- **Local PostgreSQL Binding:** `docker-compose.yml` binds strictly to `127.0.0.1:5432:5432`.

## Phase 2 Decisions

### 1. Permanent Sequence Number Strategy (`Ball.seq`)
- **Decision:** Use PostgreSQL `SERIAL` (`seq Int @unique @default(autoincrement())`).
- **Rationale:** Monotonically increasing across cycles and restarts, indexed efficiently (`(matchId, seq)`), and serializes cleanly as a JSON integer without `BigInt` conversion bugs.
- **Trade-off:** Gaps can occur when a transaction rolls back (standard PostgreSQL sequence behavior), which is expected and explicitly acceptable. `INTEGER` handles >2.1 billion balls (>170 years at 2.5s/ball).

### 2. Persistent Simulator State + Ball History as Source of Truth
- **Decision:** Store simulator cursor columns on `Match` **and** reconstruct authoritative `MatchEngineState` by replaying the current cycle's `Ball` rows inside each delivery transaction.
- **Rationale:** Prevents cursor drift or double-processed balls after crashes while keeping `GET /api/matches` scorecards 100% reproducible from persisted balls.
- **Trade-off:** Replaying ~65 balls per cycle adds a tiny query per 2.5s tick — negligible for a 5-over format and vastly simpler and safer than dual-state reconciliation.

### 3. Deterministic Per-Innings Delivery Script
- **Decision:** Fixed, documented arrays (`DEMO_INNINGS_1_SCRIPT`, `DEMO_INNINGS_2_SCRIPT`) with fictional teams (`Harbor Strikers` vs `Crestwood Blazers`).
- **Rationale:** Covers every required delivery type (dots, singles, doubles, triples, fours, sixes, wickets, wides, no-ball + batter runs) reproducibly across every cycle and makes automated testing exact.

### 4. Cricket Over Numbering & Illegal Deliveries
- **Decision:** 1-based `overNumber` (`1..5`), 1-based `deliveryNumber` (all deliveries in the over), `legalBallNumber` (`1..6` for legal balls, `null` for wides/no-balls). Overs display in base-6 cricket notation (`0.0`, `0.3`, `1.0`, `1.2`).
- **Rationale:** Matches official cricket scoring and prevents confusion between delivery count and legal ball count.

### 5. Strike Rotation Rules
- **Decision:** Odd batter runs rotate strike; standard 1-run wide/no-ball penalty does **not** rotate strike (only odd extra runs beyond 1 on wides, or odd batter runs on no-balls); wicket replacement puts incoming batter at the dismissed batter's crease after any run crossing; end-of-over swap occurs **only** on the 6th legal ball.
- **Rationale:** Accurately reflects standard cricket laws for the supported delivery types while keeping the helper pure and unit-testable.

### 6. Single-Server Simulator Guard & Limitations
- **Decision:** Process-level singleton guard (`isRunning`, `activeTimer`, `inFlightStep`) plus PostgreSQL transactions for each delivery.
- **Limitation:** A process-level guard protects against duplicate loops within **one** Node.js service (matching the planned single always-on Railway deployment). Running multiple horizontal backend replicas simultaneously would require distributed coordination (e.g., PostgreSQL advisory locks) outside Phase 2 scope.

## Phase 3 Decisions

### 1. Native `ws` Library (No Socket.IO)
- **Decision:** Use native `ws` attached with `noServer: true` on the existing Express `http.Server` at `/ws`.
- **Rationale:** Matches the exact `/ws?matchId=<id>&since=<seq>` contract without proprietary handshakes, extra framing overhead, or client incompatibilities. `noServer: true` allows explicit HTTP `400`/`404` rejection before WebSocket upgrade.

### 2. Database as Source of Truth & Replay Batch Size (500)
- **Decision:** Replay missed deliveries straight from PostgreSQL in ascending batches of `500` using the `(matchId, seq)` index.
- **Rationale:** Avoids loading unbounded ball history into RAM while keeping round-trips minimal. No retention cap or deletion is imposed.

### 3. Synchronous Buffer Drain + `LIVE` Flip
- **Decision:** Register sockets in `REPLAYING` mode before querying PostgreSQL, buffer live committed events, then drain/sort/deduplicate and flip to `LIVE` in one synchronous JS turn with no `await`.
- **Rationale:** Guarantees zero lost events and exact-once ascending delivery even when balls commit mid-replay or between batches.

### 4. Backpressure Handling (`1 MB` `bufferedAmount` Cap)
- **Decision:** Close slow consumers exceeding `1 MB` buffered bytes with code `1013` so they automatically reconnect and replay missed balls.
- **Rationale:** Prevents unbounded server memory growth and avoids silently dropping deliveries while pretending a socket is synchronized.

### 5. Single-Instance Scaling Limitation
- **Decision:** Keep the connection registry in process memory without Redis.
- **Limitation:** Fan-out applies to clients connected to the single always-on Node.js instance; multi-instance horizontal scaling would require a pub/sub backplane (e.g., Redis) in an optional later phase.

## Phase 4 Decisions

### 1. Adjacent Bucket Scoring Interpretation
- **Decision:** Ordered buckets are `0-5` → `6-10` → `11+`. Distance `0` awards `10` pts, distance `1` awards `3` pts (so actual `6-10` awards `3` pts to both `0-5` and `11+`), and distance `2` awards `0` pts.
- **Rationale:** Matches standard ordinal proximity scoring cleanly and deterministically.

### 2. PostgreSQL Row Locking (`SELECT ... FOR UPDATE`)
- **Decision:** Both `submitPrediction()` and `stepDemoMatch()` acquire an exclusive row lock on the `matches` row inside `prisma.$transaction` before reading state or writing.
- **Rationale:** Eliminates the race between a fan submitting a prediction and the simulator committing the first ball of the target over, with zero in-memory lock reliance and consistent single-row lock ordering (deadlock-free).

### 3. Idempotent Conditional Scoring & Recovery
- **Decision:** `scoreCompletedOver()` uses `updateMany({ where: { id, scoredAt: null }, data: { actualRuns, points, scoredAt } })` inside a transaction; `recoverUnscoredCompletedOvers()` runs at startup to recover any completed overs left unscored after a crash or transient error.
- **Rationale:** Guarantees points can never be double-awarded even under concurrent scoring calls, while keeping live ball broadcasting completely non-blocking.

### 4. Active-Cycle Leaderboard Scope
- **Decision:** `GET /api/matches/:id/leaderboard` aggregates strictly from persisted `Prediction` rows matching the active `cycleId`, while old-cycle predictions stay preserved forever.
- **Tie-breaking:** Higher `totalPoints` → higher exact `correctPredictions` (`points === 10`) → ascending `userId`.

### 5. Minimal Realtime Leaderboard Signal
- **Decision:** Broadcast `{ type: "leaderboard", matchId, cycleId }` to `LIVE` subscribers after scoring commits (leaving `{ type: "ball", seq, ... }` 100% unchanged and untouched by replay buffers).
- **Rationale:** Clients fetch authoritative standings from `GET /api/matches/:id/leaderboard` without embedding stale rankings in WS frames.

## Phase 5 Decisions

### 1. LLM Provider Selection: Google Gemini (`@google/genai`)
- **Decision:** Selected Google Gemini via the official `@google/genai` SDK with default model `gemini-2.5-flash-lite` (configurable via `GEMINI_MODEL`).
- **Rationale:** No provider was pre-configured in the repo; Gemini is explicitly approved by the project plan, supports native structured JSON schema output (`responseMimeType` + `responseSchema`), has low latency for short moderation checks, and will carry over cleanly to Phase 6 commentary and Ask the Match.

### 2. Fallback Moderation & Degraded Labeling
- **Decision:** When `GEMINI_API_KEY` is missing, times out (`MODERATION_TIMEOUT_MS = 5000`), fails, or returns invalid structured JSON, fall back to a conservative regex filter (`fallbackModerator.ts`). Passing messages persist with `moderationStatus: FALLBACK_APPROVED` rather than `APPROVED`.
- **Rationale:** Keeps local dev and outages resilient without falsely claiming semantic AI moderation succeeded.

### 3. Per-User Sliding-Window Rate Limiter (5 / 10s)
- **Decision:** Process-local synchronous `SlidingWindowRateLimiter` keyed strictly by authenticated `userId`, running before LLM invocation, counting rejected abusive messages toward quota, with `Retry-After` headers and periodic pruning.
- **Limitation:** Single-instance memory only; horizontal scaling would require a shared limiter (e.g., Redis).

### 4. Separate Chat IDs & No Ball Sequence Consumption
- **Decision:** Chat messages use UUID IDs + `createdAt` cursor pagination (`GET /api/matches/:id/chat`) and never touch `Ball.seq` or `lastSentSeq`.
- **Rationale:** Keeps cricket delivery sequencing and replay strictly isolated from fan chat traffic while preventing duplicates on HTTP + WS echoes via ID-based merging.

## Phase 6 Decisions

### 1. PostgreSQL-Backed Durable Commentary Queue (No Redis/BullMQ)
- **Decision:** Insert a `PENDING` `Commentary` row in the same `prisma.$transaction` as `Ball` and process it via a single-instance polling worker (`concurrency=1`) using conditional state transitions and stale-lease recovery (`30 s`).
- **Rationale:** Eliminates the crash window between committing a ball and enqueueing its commentary job, avoids introducing Redis before optional horizontal scaling, and conserves shared Gemini free-tier quota.

### 2. Grounded Template Fallback Commentary
- **Decision:** After bounded transient retries (`COMMENTARY_MAX_ATTEMPTS = 2`) or missing key/auth errors, persist deterministic template commentary with `status: FALLBACK` and `generationSource: TEMPLATE` (never labeling template lines as Gemini-generated).
- **Rationale:** Guarantees every committed ball eventually has accurate commentary without ever blocking the live scoreboard or fabricating facts (run-outs never credit the bowler).

### 3. LLM Intent Classification Only for Ask the Match
- **Decision:** Restrict Gemini strictly to choosing one of 14 allowlisted intents; compute all numbers deterministically in TypeScript from persisted PostgreSQL records via the existing scorecard engine. Return `503` if the classifier fails or returns invalid output.
- **Rationale:** Completely prevents hallucinated statistics and LLM-generated SQL injection.

### 4. Shared Gemini Quota Trade-off
- **Decision:** Keep moderation, commentary, and Ask on `gemini-3.5-flash-lite` with independent timeouts (`5s` / `6s` / `6s`) and `concurrency=1` for commentary.
- **Trade-off:** Under heavy simultaneous usage, commentary gracefully falls back to templates while keeping chat moderation and live ball broadcasts unaffected.

## Phase 7 Decisions

### 1. Backend-Authoritative Scoreboard (No Parallel Frontend Cricket Engine)
- **Decision:** `LiveScoreboard` reads all runs, wickets, overs, run rates, target, required run rate, batter stats, bowler figures, and match result summaries straight from `GET /api/matches` (`buildMatchScorecard()`), refreshing on every incoming WS `ball` event and on reconnect.
- **Rationale:** Guarantees zero score/over/extra drift between React, Ask the Match, and PostgreSQL. `GET /api/matches/:id/balls` + live WS `ball` events drive only the visual current-over / recent deliveries pill strip and over context labels on commentary items.

### 2. Accurate Source Labels (`GEMINI` vs `TEMPLATE`)
- **Decision:** Commentary badges display exact uppercase `GEMINI` and `TEMPLATE` labels rather than generic `AI`.
- **Rationale:** Clearly differentiates real model output from deterministic template fallbacks so users are never misled during provider outages or rate limits.

### 3. Single Shared WebSocket Client & Zero Schema Changes
- **Decision:** Keep one `MatchWebSocketClient` mounted in `HomePage` coordinating all five live sections (`scoreboard`, `commentary`, `predictions`, `leaderboard`, `chat`) with zero database schema changes and no breaking API modifications.
- **Rationale:** Avoids duplicate sockets, preserves race-free replay and `lastSeq` isolation, and keeps Phase 7 focused purely on integration and product polish.

## Production Gemini Quota Optimization Decisions

### 1. Disable SDK-Level Automatic Retries
- **Decision:** Configure `@google/genai` with `httpOptions: { retryOptions: { attempts: 1 } }`.
- **Rationale:** The SDK defaults to `attempts: 5` including HTTP `429`, which multiplied with app-level retries to drive Free-tier spikes (`22/15` RPM, `505/500` RPD).

### 2. PostgreSQL-Backed Daily Quota Accounting (`gemini_quota_usage`)
- **Decision:** Persist daily counters and cooldown timestamps in PostgreSQL keyed by `America/Los_Angeles` date with `SELECT ... FOR UPDATE`.
- **Rationale:** Prevents Railway restarts from resetting daily spend and avoids concurrent double-reservation without introducing Redis.

### 3. Selective Notable-Event Commentary
- **Decision:** Emit instant deterministic `TEMPLATE` commentary for ordinary balls and allow Gemini only for wickets, boundaries (`4`/`6`), end-of-over milestones, and innings transitions within `COMMENTARY_GEMINI_RPM_CAP=2` and `COMMENTARY_GEMINI_DAILY_CAP=100`.
- **Rationale:** Cuts baseline simulator Gemini calls drastically while preserving 100% ball commentary coverage, `GEMINI`/`TEMPLATE` honesty, and reserved quota headroom for fail-closed moderation and interactive Ask.
