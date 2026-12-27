# Architecture — Krikbuzz Live (Phase 3)

## Single-Service Runtime

```text
Single Node.js Process (PORT from env)
   └── http.Server
         ├── Express App
         │     ├── /api/health, /api/auth/*, /api/matches/*
         │     ├── /api/* (JSON 404 handler)
         │     └── /* (static client/dist + SPA fallback)
         └── Native `ws` WebSocketServer (noServer: true, upgrade on /ws)
               ├── ConnectionManager (matchId -> Set<ManagedConnection>)
               ├── BallBroadcaster (pre-serialized fan-out + backpressure disconnect)
               └── replayService (batched PostgreSQL replay + race-free buffer flush)
```

## Persist-Before-Broadcast Ordering

1. Simulator runs pure `processDelivery()` inside `prisma.$transaction`.
2. `tx.ball.create` persists the `Ball` row first (PostgreSQL `SERIAL` assigns monotonic `seq`).
3. `tx.match.update` updates cursor columns.
4. Transaction commits.
5. **Only after commit succeeds**, `simulator.service.ts` invokes the registered post-commit listener (`wsHub.broadcastBall(ball)`).
6. Errors inside broadcasting are caught and logged without corrupting or rolling back committed DB records.

## Race-Free Reconnect Replay Algorithm

```text
Client connects -> /ws?matchId=<id>&since=<seq>
  1. HTTP upgrade validated (path === /ws, matchId format, non-negative safe int since, match exists).
  2. wss.handleUpgrade completes; ConnectionManager.register() runs SYNCHRONOUSLY:
       mode = 'REPLAYING', lastSentSeq = since, buffer = []
  3. Any live committed ball published during replay appends to conn.buffer (never skips ahead).
  4. replayMissedBalls() queries PostgreSQL in bounded ascending batches (batchSize = 500):
       WHERE matchId = ? AND seq > cursor ORDER BY seq ASC LIMIT 500
     Each batch row is serialized and sent in order, advancing cursor & conn.lastSentSeq.
  5. CRITICAL SECTION (no await between steps):
       - Drain conn.buffer and clear it
       - Sort buffered events by seq ASC
       - Skip events with seq <= conn.lastSentSeq (exact-once dedup)
       - Send remaining events in ascending order
       - Set conn.mode = 'LIVE'
```

Because Node.js executes synchronous code without interleaving between `await` points, no committed event can slip between draining the buffer and entering `LIVE` mode.

## Fan-Out, Backpressure & Heartbeats

- **Match-scoped registry:** `Map<string, Set<ManagedConnection>>` ensures broadcasts only visit subscribers for that match. No per-IP connection limits are enforced.
- **Single serialization per ball:** Live fan-out serializes the `BallEvent` JSON once and calls non-blocking `ws.send(serialized, cb)` for all live subscribers.
- **Slow-consumer handling:** If `socket.bufferedAmount > 1 MB`, the server unregisters and closes the socket with code `1013` so the client recovers missed balls cleanly via `?since=<lastSeq>` replay instead of silently dropping events.
- **Heartbeats:** One shared `30 s` interval pings every connection, tracks `pong` responses via `conn.isAlive`, terminates dead sockets, and clears on shutdown.

## Frontend Reconnect Architecture (`client/src/services/matchWebSocket.ts`)

- Tracks `CONNECTING`, `CONNECTED`, `RECONNECTING`, `DISCONNECTED`, and `ERROR` states.
- Builds `ws://` (or `wss://` on HTTPS) `/ws?matchId=<id>&since=<lastSeq>`.
- Persists `lastSeq` per match in `localStorage` (`krikbuzz_last_seq:<matchId>`), updated **only after** `onBall(ball)` succeeds.
- Suppresses malformed JSON, wrong-match messages, duplicates, and older/out-of-order `seq` values (without assuming global sequence contiguity).
- Reconnects with exponential backoff (`500 ms` → `30 s` max) + random jitter; resets attempt counter after opening; suppresses reconnects on intentional `disconnect()`.

## Predictions, Atomic Over Locking & Scoring (Phase 4)

### Schema (`Prediction` → `predictions`)
- `id` (UUID PK), `matchId` (FK → `matches.id`, `ON DELETE RESTRICT`), `userId` (FK → `users.id`, `ON DELETE RESTRICT`), `cycleId`, `innings`, `overNumber`, `bucket` (`PredictionBucket`: `0-5`, `6-10`, `11+`), `points` (default `0`), `actualRuns` (nullable), `scoredAt` (nullable), `createdAt`, `updatedAt`.
- Mandatory constraint: `UNIQUE(userId, matchId, cycleId, innings, overNumber)`.
- Indexes: `(matchId, cycleId, innings, overNumber)`, `(matchId, cycleId, userId)`, `(userId, matchId, cycleId)`.

### Atomic Locking (`SELECT ... FOR UPDATE`)
Both `submitPrediction()` and `stepDemoMatch()` acquire an exclusive PostgreSQL row lock on the `matches` row **first** inside `prisma.$transaction`:
- **Submission wins lock:** validates `getOpenPredictionTarget(match, activeCycleBalls)` confirms the target over has `0` committed deliveries, inserts `Prediction`, commits.
- **Simulator wins lock:** commits first delivery of the target over and updates `Match`, releases lock; subsequent prediction submissions observe the committed delivery and reject with `409 OVER_LOCKED`.

### Post-Commit Scoring & Realtime Leaderboard Signal
```text
stepDemoMatch() transaction commits
  ├── 1. wsHub.broadcastBall(ball)          [non-blocking, unchanged ball format]
  └── 2. If legalBallNumber === 6 || inningsEnded || matchEnded:
           scoreCompletedOver() [async, idempotent conditional update: WHERE id = ? AND scoredAt IS NULL]
             └─ if scoredCount > 0 -> wsHub.broadcastLeaderboard(matchId, cycleId)
```
On server startup, `recoverUnscoredCompletedOvers('demo')` scores any previously completed overs that still have `scoredAt IS NULL` predictions.

### Leaderboard Query
`GET /api/matches/:id/leaderboard` aggregates persisted `Prediction` rows for the active `cycleId`, selects only `user.name` (never email/hash), and sorts deterministically by: `totalPoints DESC`, `correctPredictions DESC`, `userId ASC`.

## Fan Chat, Rate Limiting & Moderation (Phase 5)

### Schema (`ChatMessage` → `chat_messages`)
- `id` (UUID PK), `matchId` (FK → `matches.id`, `ON DELETE RESTRICT`), `userId` (FK → `users.id`, `ON DELETE RESTRICT`), `text`, `moderationStatus` (`APPROVED` | `FALLBACK_APPROVED`), `moderationCategory` (nullable), `createdAt`.
- Indexes: `(matchId, createdAt)` and `(userId, createdAt)`. Blocked messages are **never** persisted.

### Processing Pipeline (`POST /api/matches/:id/chat`)
1. `requireAuth` (JWT + DB user lookup)
2. `validateBody(postChatSchema)` (trimmed, 1–500 chars)
3. Match existence check (`404`)
4. `SlidingWindowRateLimiter.consume(userId)` — `5 msgs / 10s / user`, runs **before** LLM (`429` + `Retry-After`)
5. `moderateChatMessage(text)` — Google Gemini (`@google/genai`, structured JSON, prompt-injection delimited, configurable timeout) → deterministic fallback if unavailable (`422` if rejected)
6. Persist approved message (`APPROVED` or `FALLBACK_APPROVED`)
7. Broadcast `{ type: "chat", message }` strictly to that match's subscribers **after** commit (never alters `ball` `seq` or `lastSentSeq`)

### Reconnect & History Synchronization
- Ball replay uses `seq`; chat uses message UUIDs and timestamps.
- On initial connect and every reconnect (`CONNECTED`), the client fetches `GET /api/matches/:id/chat` and merges with live WS `chat` events using `mergeAndSortChatMessages()` (deduplicated by `id`, sorted chronologically).

## AI Commentary & Grounded Ask the Match (Phase 6)

### Durable Commentary Queue (`Commentary` → `commentaries`)
- `id` (UUID PK), `ballId` (UNIQUE FK → `balls.id`, `ON DELETE RESTRICT`), `matchId` (FK → `matches.id`, `ON DELETE RESTRICT`), `ballSeq`, `text` (nullable), `status` (`PENDING` | `PROCESSING` | `GENERATED` | `FALLBACK`), `generationSource` (`GEMINI` | `TEMPLATE`), `attempts`, `lastErrorCode`, `claimedAt`, `generatedAt`, `createdAt`, `updatedAt`.
- Inside `stepMatch()`'s PostgreSQL transaction: `tx.ball.create` → `tx.match.update` → `tx.commentary.create({ status: 'PENDING' })` commit atomically. **No Gemini call ever runs inside the transaction or delays live ball broadcasts.**
- Background worker (`commentaryQueue.ts`, `concurrency=1`) polls `COMMENTARY_POLL_INTERVAL_MS` (`2500 ms`), atomically claims oldest `PENDING` or stale `PROCESSING` (`claimedAt < now - COMMENTARY_STALE_LEASE_MS`) job via conditional `updateMany`, calls Gemini with strict Zod JSON validation (`<= 240` chars, single line), applies bounded retry (`COMMENTARY_MAX_ATTEMPTS`), falls back to factually accurate template commentary (`FALLBACK` / `TEMPLATE`), persists, and emits `{ type: "commentary", matchId, ballId, ballSeq, text, status }` to `LIVE` match subscribers.

### Grounded Ask the Match (`POST /api/matches/:id/ask`)
```text
Question -> Zod validation -> Match check (404)
         -> Gemini intent classifier (strict 14-intent enum JSON, prompt-injection delimited)
         -> Invalid/unavailable => 503 (never guesses or hallucinates)
         -> Fixed Prisma handler + existing scorecard service
         -> Deterministic { "answer": "..." }
```
LLM never generates SQL, never computes numbers, and never writes final answers.

## Centralized Gemini Quota Coordinator

All outgoing Gemini API calls (`moderation`, `ask`, `commentary`) pass exclusively through `GeminiCoordinator` (`server/src/ai/geminiCoordinator.ts`):

- **No nested SDK retries:** Instantiates `GoogleGenAI` with `httpOptions: { retryOptions: { attempts: 1 } }` so the coordinator owns every HTTP attempt.
- **Persistent daily quota (`gemini_quota_usage`):** Atomic `SELECT ... FOR UPDATE` transactions keyed by `America/Los_Angeles` quota date (`YYYY-MM-DD`, DST-safe) ensure daily usage and active cooldown/RPD blocks survive Railway restarts.
- **Shared RPM & priority headroom:** Global sliding 60s window (`GEMINI_APP_RPM_CAP=8`, `GEMINI_APP_DAILY_CAP=300`) with lower-priority commentary caps (`COMMENTARY_GEMINI_RPM_CAP=2`, `COMMENTARY_GEMINI_DAILY_CAP=100`) and reserved interactive RPM slots for `moderation` (highest) and `ask`.
- **Circuit breaker & error handling:** HTTP `429` (`RATE_LIMIT_RPM`) opens a shared cooldown with exponential backoff + jitter and **never** retries immediately; `RATE_LIMIT_RPD` suspends calls until next Pacific midnight. Only transient `5xx`/network failures retry once for interactive features.
- **Selective commentary:** Ordinary deliveries immediately get deterministic `TEMPLATE` commentary (`0` Gemini calls). Only wickets, 4s, 6s, end-of-over (`legalBallNumber === 6`), and Innings 2 opening deliveries request Gemini.
- **Observability:** `GET /api/metrics/gemini` (`ADMIN` only) exposes non-sensitive counters and cooldown status.

## Match Centre Frontend Architecture (Phase 7)

```text
HomePage (single MatchWebSocketClient instance for matchId="demo")
 ├── Header (sticky nav, WS live status, user name/role + auth controls)
 ├── LiveScoreboard (#scoreboard)
 │     ├── Authoritative state from GET /api/matches (buildMatchScorecard)
 │     ├── Recent deliveries / current over from GET /api/matches/:id/balls + live WS `ball`
 │     └── Expandable innings-wise batting & bowling breakdown
 ├── CommentaryFeed + AskMatchPanel (#commentary)
 │     ├── GET /api/matches/:id/commentary + live WS `commentary` (`GEMINI` / `TEMPLATE`)
 │     └── POST /api/matches/:id/ask (12 suggestion chips, double-submit guard)
 ├── PredictionPanel + Leaderboard (#predictions)
 │     └── GET/POST /api/matches/:id/predictions, GET /api/matches/:id/leaderboard + WS `leaderboard`
 ├── ChatPanel (#chat)
 │     └── GET/POST /api/matches/:id/chat + WS `chat` (422/429/503/401 feedback)
 └── Account Section (#account) -> UserSessionPanel or AuthCard
```

### Key Synchronization Rules
- Every committed WS `ball` event updates `recentBalls` and triggers an immediate `GET /api/matches` refresh so the scoreboard always reflects the backend cricket engine.
- Prediction/leaderboard refreshes run on ball `1`, ball `6`, wickets, cycle changes, WS `leaderboard` signals, submission success, and reconnects (preventing unnecessary bucket-selection flicker mid-over).
- `commentary`, `chat`, and `leaderboard` events never modify ball sequence tracking (`lastSeq`).
- Reconnecting (`CONNECTED`) refreshes `matches`, incremental `balls`, `predictions`, `leaderboard`, `chat`, and `commentary`.
