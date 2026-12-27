# AI Usage Log

## Phase 1: Project Setup, Database Foundation, and Authentication
- **Assistance used:** AI coding assistant helped scaffold the npm-workspaces monorepo, Prisma `User` schema, initial migration SQL, idempotent admin seed, Express auth API, minimal React auth UI, Vitest/Supertest tests, and docs.
- **Phase 1.1 audit:** AI reviewed auth & production config and ran `npm audit --json` (10 advisories documented; 0 forced upgrades applied). Found and fixed all-digit `JWT_EXPIRES_IN` string handling, `HS256` algorithm pinning, and UUID `sub` validation in `server/src/utils/jwt.ts`.

## Phase 2: Cricket Engine, Persistent Data Model, and Demo Simulator
- **Assistance used:** AI coding assistant implemented:
  - `Match` and `Ball` Prisma models + incremental migration (`20261223182500_add_matches_and_balls`) without altering the Phase 1 `User` migration.
  - Pure cricket scoring engine (`server/src/cricket/types.ts`, `demoConfig.ts`, `engine.ts`, `scorecard.ts`).
  - Transactional deterministic demo simulator (`server/src/services/simulator.service.ts`) integrated with graceful server startup/shutdown.
  - Match REST API endpoints (`GET /api/matches`, `GET /api/matches/:id/balls?since=<seq>`, ADMIN-only `POST /api/matches/:id/simulate`).
  - Pure engine tests, mocked-Prisma simulator/sequence tests, and Supertest API tests.
## Phase 2.1: Real PostgreSQL Verification
- **Verification completed:** Docker Desktop + PostgreSQL 16 started via `docker-compose.yml`; both migrations applied; schema, `balls_seq_seq`, and `ON DELETE RESTRICT` verified via `psql`; real signup/login/RBAC/deleted-user checks, live simulator (`seq 1..4`), scorecard-vs-DB match, and graceful restart recovery (`seq 5..6`) passed. Fixed a run-out crossing bug in `server/src/cricket/engine.ts` with 4 regression assertions.

## Phase 3: Realtime WebSocket Hub, Live Broadcast, and Reconnect Replay
- **Assistance used:** AI coding assistant implemented:
  - Native `ws` server modules (`server/src/realtime/types.ts`, `connectionManager.ts`, `ballBroadcaster.ts`, `replayService.ts`, `websocketServer.ts`).
  - Post-commit broadcast hook in `server/src/services/simulator.service.ts` and HTTP server attachment / graceful shutdown in `server/src/server.ts`.
  - Frontend reusable WebSocket client (`client/src/services/matchWebSocket.ts`) and Vite `/ws` proxy.
  - Automated server tests (validation, match isolation, batched replay, 6 race scenarios, backpressure, heartbeats, 50-client fan-out) and client tests (URLs, backoff/jitter, dedup, reconnect, shutdown).
- **Real verification:** Executed against live PostgreSQL + compiled server with 50 simultaneous clients (max 4 ms fan-out spread, 0 missing, 0 duplicates, 0 out-of-order) and reconnect replay checks.

## Phase 4: Prediction Engine, Atomic Locking, Scoring, and Leaderboard
- **Assistance used:** AI coding assistant implemented:
  - `PredictionBucket` enum and `Prediction` model + incremental migration (`20261224031500_add_predictions`).
  - Pure prediction helpers (`server/src/cricket/predictions.ts`).
  - Transactional prediction service with `SELECT ... FOR UPDATE`, idempotent conditional scoring, recovery helper, and active-cycle leaderboard (`server/src/services/prediction.service.ts`).
  - Controller, routes (`POST/GET /api/matches/:id/predictions`, `GET /api/matches/:id/leaderboard`), simulator row lock & post-commit scoring hook, and typed `leaderboard` WS event.
  - Accessible React prediction & leaderboard components (`PredictionPanel`, `PredictionBucketSelector`, `PredictionStatus`, `Leaderboard`, `LeaderboardEntry`).
  - Pure unit, mocked API, and frontend component tests.
- **Real verification:** Applied migration and executed live PostgreSQL concurrency, duplicate, row-lock, over-start locking, auto-scoring, and WS leaderboard event tests (see Phase 4 final report for actual results).

## Phase 5: Realtime Fan Chat, Persistent Messages, and AI Moderation
- **Assistance used:** AI coding assistant implemented:
  - `ChatModerationStatus` enum and `ChatMessage` model + incremental migration (`20261224032400_add_chat_messages`).
  - Official `@google/genai` SDK moderation adapter (`server/src/moderation/`), deterministic fallback moderator, and sliding-window per-user rate limiter (`server/src/utils/chatRateLimiter.ts`).
  - Chat service, controller, routes (`POST/GET /api/matches/:id/chat`), WS `chat` broadcast event, and React chat components (`ChatPanel`, `ChatMessageList`, `ChatMessage`, `ChatInput`).
  - Pure unit, mocked API/LLM, WS isolation, and React component tests.
- **Mocked vs real:** Automated LLM moderation tests use mocked responses. Real PostgreSQL persistence, 422/429 enforcement, and WS broadcast were verified against `krikbuzz-postgres`. **Real Gemini API calls were NOT tested** because `GEMINI_API_KEY` is not configured in `.env`.

## Phase 5.2: Real Gemini Structured Moderation Verification
- **Real verification:** Migrated default model to `gemini-3.5-flash-lite`, implemented fail-closed fallback (`422` severe abuse, `503` when LLM unavailable), and verified real Gemini structured JSON approval (`201`, `APPROVED`) and rejection (`422`, not persisted/broadcast) against live PostgreSQL and WebSockets.

## Phase 6: AI Ball-by-Ball Commentary & Grounded Ask the Match
- **Assistance used:** AI coding assistant implemented:
  - `CommentaryStatus` / `CommentarySource` enums and `Commentary` model + incremental migration (`20261227151500_add_commentaries`).
  - Durable PostgreSQL-backed commentary queue, Gemini structured commentary generator, factually grounded template fallback, and `GET /api/matches/:id/commentary`.
  - Gemini 14-intent classifier + pure PostgreSQL-grounded answer builders for `POST /api/matches/:id/ask`.
  - WS `commentary` event and accessible React `CommentaryFeed` / `AskMatchPanel` components.
  - Pure unit, mocked LLM, and React component tests.
- **Real verification:** Verified live migration, 1:1 ball-to-commentary creation, real Gemini commentary (`seq=29`), non-blocking WS ordering (`+3417ms` after ball), stale `PROCESSING` lease recovery via real Gemini, and 5/5 live Gemini Ask the Match calls matching independent DB truth.

## Phase 7: Complete Match Centre UI Integration & Polish
- **Assistance used:** AI coding assistant implemented:
  - `client/src/types/match.ts`, `client/src/services/matchApi.ts`, and `client/src/components/LiveScoreboard.tsx` (live score, chase strip, crease card, current-over pills, expandable innings breakdown).
  - Updated `Header.tsx`, `UserSessionPanel.tsx`, and `HomePage.tsx` (removed Phase 1/upcoming-phase placeholder text, unified match-centre hierarchy, sticky navigation, every-ball scoreboard refresh, session-expiry notices).
  - Polished `CommentaryItem.tsx` / `CommentaryFeed.tsx` (`GEMINI` / `TEMPLATE` badges, over/delivery context, retry), `AskMatchPanel.tsx` / `AskQuestionInput.tsx` (all 12 chips, populate-and-submit, double-click guard), `PredictionPanel.tsx` / `Leaderboard.tsx` (scoring summary, retry, `401` handling), and `ChatPanel.tsx` / `ChatInput.tsx` (char counter, retry, `401`/`503` handling).
  - Added `LiveScoreboard.test.tsx`, updated `CommentaryAndAsk.test.tsx` & `App.test.tsx`, and updated documentation.
- **Real verification:** See Phase 7 final report for actual automated, database, and browser verification results.

## Production Gemini Quota Optimization
- **Assistance used:** AI coding assistant added:
  - `GeminiQuotaUsage` Prisma model + incremental migration (`20261227232000_add_gemini_quota_usage`).
  - Centralized `server/src/ai/` coordinator (`quotaTime.ts`, `errors.ts`, `quotaStore.ts`, `geminiCoordinator.ts`) with SDK retries disabled (`attempts: 1`), global/commentary RPM & daily caps, Pacific midnight resets, shared 429 cooldown/circuit breaker, and `ADMIN`-only `GET /api/metrics/gemini`.
  - Selective notable-event commentary eligibility (`server/src/commentary/eligibility.ts`) routing ordinary balls directly to deterministic `TEMPLATE` commentary and immediately falling back on quota/429.
  - Unit & integration tests (`server/tests/geminiQuota.test.ts`).
